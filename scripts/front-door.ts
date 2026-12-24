// The stable front door for blue/green: one loopback port in front of
// whichever slot is active.
//
//   bun ./scripts/front-door.ts        # FRONT_PORT, default 3080
//
// Every HTTP request, SSE stream, and WebSocket upgrade is forwarded to the
// active slot's main server, resolved per request from its pidfile
// (slots.ts + pidfile.ts): a flip is `slots.ts set blue|green`, no restart
// of the door and no Tailscale Serve change - Serve keeps pointing here.
//
// Host and Origin are forwarded verbatim, so the app's own browser guard
// still validates the origin the browser actually addressed. The door runs
// the same guard (browser-guard.ts) and the terminal peer rule first,
// because the backend only ever sees the door's loopback connection.
//
// The door owns no state and never starts or stops a piece.

import {
  isPidAlive,
  readPidfile,
  removePidfile,
  writePidfile,
} from "../server/src/pidfile";
import {
  browserRequestAllowed,
  isAllowedTerminalPeer,
} from "../server/src/browser-guard";
import { hopFreeHeaders } from "../server/src/proxy-headers";
import { PIECE_PROGRAMS, processCmdline } from "./supervisor-contract";

const FRONT_PORT = Number(process.env.FRONT_PORT ?? 3080);

/** Terminal sockets get the peer rule (they are remote code execution by
 *  design): the app's path or the sidecar proxy's path. */
const TERMINAL_PATH = /^\/(?:sidecar\/)?terminal\//;

interface DoorData {
  /** Backend port of the active slot's main server. */
  port: number;
  path: string;
  host: string | null;
  origin: string | null;
  backend?: WebSocket;
  queue?: (string | Uint8Array)[];
}

/** The active slot's main-server port, or null when it is not running.
 *  The recorded PID must still be the app's program (a recycled PID is
 *  never trusted). */
async function activeTarget(): Promise<number | null> {
  const record = await readPidfile("main");
  if (!record || !isPidAlive(record.pid)) return null;
  const line = await processCmdline(record.pid);
  if (!line.includes(PIECE_PROGRAMS.main)) return null;
  return record.port;
}

const server = Bun.serve<DoorData>({
  hostname: "127.0.0.1",
  port: FRONT_PORT,
  idleTimeout: 0,
  websocket: {
    open(ws) {
      const data = ws.data;
      data.queue = [];
      const headers: Record<string, string> = {};
      if (data.host) headers.host = data.host;
      if (data.origin) headers.origin = data.origin;
      const options: Bun.WebSocketOptions = { headers };
      // Bun's runtime takes an options object here; the DOM lib's
      // WebSocket type only declares `protocols`.
      const backend = new WebSocket(
        `ws://127.0.0.1:${data.port}${data.path}`,
        options as unknown as string[],
      );
      backend.binaryType = "arraybuffer";
      data.backend = backend;
      backend.onopen = () => {
        for (const msg of data.queue ?? []) backend.send(msg);
        data.queue = [];
      };
      backend.onmessage = (event) => {
        const msg = event.data;
        if (typeof msg === "string") ws.send(msg);
        else if (msg instanceof ArrayBuffer) ws.send(new Uint8Array(msg));
        else if (msg instanceof Blob) {
          void msg.arrayBuffer().then((buf) => ws.send(new Uint8Array(buf)));
        }
      };
      backend.onclose = () => {
        try {
          ws.close();
        } catch {}
      };
      backend.onerror = () => {
        try {
          backend.close();
        } catch {}
      };
    },
    message(ws, message) {
      const data = ws.data;
      if (data.backend && data.backend.readyState === WebSocket.OPEN) {
        data.backend.send(message);
      } else {
        data.queue?.push(
          typeof message === "string" ? message : new Uint8Array(message),
        );
      }
    },
    close(ws) {
      try {
        ws.data.backend?.close();
      } catch {}
    },
  },
  async fetch(req, srv) {
    // Native liveness (the supervisor's frontdoor health probe):
    // answered by the door itself, never proxied, so a dead backend
    // still reads as a live door with no target.
    if (new URL(req.url).pathname === "/healthz") {
      let target: number | null = null;
      try {
        target = await activeTarget();
      } catch {}
      return Response.json({ ok: true, target });
    }
    if (!browserRequestAllowed(req, FRONT_PORT)) {
      return new Response("Forbidden.", { status: 403 });
    }
    const url = new URL(req.url);
    if (
      TERMINAL_PATH.test(url.pathname) &&
      !isAllowedTerminalPeer(srv.requestIP(req)?.address)
    ) {
      return new Response("Forbidden.", { status: 403 });
    }
    const target = await activeTarget();
    if (target === null) {
      return new Response("The active slot is not running.", { status: 503 });
    }
    const path = `${url.pathname}${url.search}`;
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const upgraded = srv.upgrade(req, {
        data: {
          port: target,
          path,
          host: req.headers.get("host"),
          origin: req.headers.get("origin"),
        },
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed.", { status: 400 });
    }
    const init: RequestInit = {
      method: req.method,
      headers: hopFreeHeaders(req.headers),
      redirect: "manual",
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = await req.arrayBuffer();
    }
    try {
      const res = await fetch(`http://127.0.0.1:${target}${path}`, init);
      return new Response(res.body, {
        status: res.status,
        headers: hopFreeHeaders(res.headers),
      });
    } catch {
      return new Response("The active slot did not answer.", { status: 502 });
    }
  },
});

// Supervised identity: the pidfile lives at the slots root (this
// process is slot-agnostic), written before serving starts so the
// supervisor's status/ensure/tick can see and own it. A failed
// write logs but never blocks serving.
try {
  await writePidfile("frontdoor", server.port ?? FRONT_PORT);
} catch (err) {
  console.error(
    "front door: pidfile write failed (status will not see this door):",
    err instanceof Error ? err.message : err,
  );
}
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    void (async () => {
      try {
        await removePidfile("frontdoor");
      } catch {}
      try {
        server.stop(true);
      } catch {}
      process.exit(0);
    })();
  });
}

console.log(
  `front door listening on http://127.0.0.1:${server.port} ` +
    "(forwards to the active slot's main server)",
);
