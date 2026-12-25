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

import { watch } from "node:fs";
import {
  isPidAlive,
  readPidfile,
  removePidfile,
  writePidfile,
} from "../server/src/pidfile";
import { readActiveSlot, slotsRoot } from "../server/src/slots";
import {
  browserRequestAllowed,
  isAllowedTerminalPeer,
} from "../server/src/browser-guard";
import { hopFreeHeaders } from "../server/src/proxy-headers";
import { PIECE_PROGRAMS, processCmdline } from "./supervisor-contract";

const FRONT_PORT = Number(process.env.FRONT_PORT ?? 3080);

// Drain grace: when the resolved target changes (a flip, or the backend
// becoming unresolvable), connections pinned to the old backend are
// closed this long after the change — long enough for in-flight work
// to finish, short enough that clients visibly reconnect to the new
// backend (their own reconnect paths own the rest).
const DRAIN_GRACE_MS =
  Number(process.env.FRONT_DOOR_DRAIN_GRACE_MS ?? 5000) > 0
    ? Number(process.env.FRONT_DOOR_DRAIN_GRACE_MS ?? 5000)
    : 5000;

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

/** Live proxied connections by backend port: upgraded websockets and
 *  SSE response streams. Finite HTTP requests are not tracked (they
 *  complete on whichever backend they started, which is correct). */
const liveSockets = new Map<
  number,
  Set<{ close(code?: number, reason?: string): void }>
>();
const liveStreams = new Map<number, Set<AbortController>>();

function trackSocket(port: number, ws: { close(code?: number, reason?: string): void }): void {
  let set = liveSockets.get(port);
  if (!set) {
    set = new Set();
    liveSockets.set(port, set);
  }
  set.add(ws);
}

function untrackSocket(port: number, ws: { close(code?: number, reason?: string): void }): void {
  const set = liveSockets.get(port);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) liveSockets.delete(port);
}

function untrackStream(port: number, controller: AbortController): void {
  const set = liveStreams.get(port);
  if (!set) return;
  set.delete(controller);
  if (set.size === 0) liveStreams.delete(port);
}

/** Tracked-connection totals for the native /healthz answer (ops
 *  visibility, and the proof that finished streams are untracked). */
function trackedCounts(): { websockets: number; streams: number } {
  let websockets = 0;
  for (const set of liveSockets.values()) websockets += set.size;
  let streams = 0;
  for (const set of liveStreams.values()) streams += set.size;
  return { websockets, streams };
}

function drainPort(port: number): void {
  const sockets = liveSockets.get(port);
  if (sockets) {
    for (const ws of sockets) {
      try {
        ws.close(1012, "slot draining");
      } catch {}
    }
    liveSockets.delete(port);
  }
  const streams = liveStreams.get(port);
  if (streams) {
    for (const c of streams) c.abort();
    liveStreams.delete(port);
  }
}

/** Target changes are detected here (per proxied request, the pointer
 *  watch, and the 1s poll): the old port's pinned connections drain
 *  after the grace, unless the flap reverses and it becomes the target
 *  again in the meantime. Main and sidecar ports drain independently —
 *  a flip changes both. */
const lastTargets: Record<"main" | "sidecar", number | null> = {
  main: null,
  sidecar: null,
};
function noteTarget(kind: "main" | "sidecar", target: number | null): void {
  if (target === lastTargets[kind]) return;
  const previous = lastTargets[kind];
  lastTargets[kind] = target;
  if (previous === null) return;
  setTimeout(() => {
    if (previous !== lastTargets[kind]) drainPort(previous);
  }, DRAIN_GRACE_MS);
}

/** Note both resolved targets from one main resolution (the sidecar
 *  follows the main's liveness — see resolveSidecarPort). */
function noteResolved(mainTarget: number | null): void {
  noteTarget("main", mainTarget);
  noteTarget("sidecar", mainTarget === null ? null : resolveSidecarPort());
}

/** The active slot's sidecar port, by the same env convention deploy
 *  uses (BLUE_SIDECAR_PORT/GREEN_SIDECAR_PORT, defaults 3012/3022; the
 *  legacy layout uses SIDECAR_PORT, default 3002). The sidecar runs
 *  in-process with its slot's main, so a dead main means a dead
 *  sidecar: null when no main target resolves. */
function resolveSidecarPort(): number | null {
  const slot = readActiveSlot(slotsRoot());
  if (slot === "blue") return Number(process.env.BLUE_SIDECAR_PORT ?? 3012);
  if (slot === "green") return Number(process.env.GREEN_SIDECAR_PORT ?? 3022);
  return Number(process.env.SIDECAR_PORT ?? 3002);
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
      trackSocket(data.port, ws);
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
      untrackSocket(ws.data.port, ws);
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
      return Response.json({ ok: true, target, ...trackedCounts() });
    }
    // Ported ts.net origins allowed (name-pinned to the addressed
    // host): browsers reach the door through Serve on 443 and on the
    // sidecar mount's 8443, and an origin naming this device's own
    // tailnet host is the same trust class on either port. A foreign
    // or other-tailnet origin still never matches the name pin.
    if (!browserRequestAllowed(req, FRONT_PORT, { tailnetOriginPort: true })) {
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
    // The sidecar runs in-process with its slot's main: a dead main
    // means a dead sidecar, so its target follows the main's liveness.
    const sidecarTarget = target === null ? null : resolveSidecarPort();
    noteResolved(target);
    if (target === null || sidecarTarget === null) {
      return new Response("The active slot is not running.", { status: 503 });
    }
    // /sidecar/* forwards to the active slot's sidecar with the prefix
    // stripped (the same-origin path browsers already use through the
    // main proxy) — EXCEPT /sidecar/terminal/*, which stays on the main
    // path: terminal sockets keep the main proxy's peer rule and
    // detached-service wake semantics byte-for-byte.
    const sidecarPath = url.pathname.slice("/sidecar".length) || "/";
    const isSidecarRoute =
      (url.pathname === "/sidecar" || url.pathname.startsWith("/sidecar/")) &&
      !sidecarPath.startsWith("/terminal/");
    const forwardPort = isSidecarRoute ? sidecarTarget : target;
    const path = isSidecarRoute
      ? `${sidecarPath}${url.search}`
      : `${url.pathname}${url.search}`;
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const upgraded = srv.upgrade(req, {
        data: {
          port: forwardPort,
          path,
          host: req.headers.get("host"),
          origin: req.headers.get("origin"),
        },
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed.", { status: 400 });
    }
    const streamController = new AbortController();
    const init: RequestInit = {
      method: req.method,
      headers: hopFreeHeaders(req.headers),
      redirect: "manual",
      signal: streamController.signal,
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      init.body = await req.arrayBuffer();
    }
    try {
      const res = await fetch(`http://127.0.0.1:${forwardPort}${path}`, init);
      let body = res.body;
      if (res.headers.get("content-type")?.includes("text/event-stream") && res.body) {
        let set = liveStreams.get(forwardPort);
        if (!set) {
          set = new Set();
          liveStreams.set(forwardPort, set);
        }
        set.add(streamController);
        // Client disconnect detection that does not depend on the
        // response-stream cancel reaching us: the request signal
        // aborts when the client goes away.
        req.signal.addEventListener("abort", () => {
          untrackStream(forwardPort, streamController);
          try {
            streamController.abort();
          } catch {}
        });
        // Pump through an explicit stream so EVERY termination path
        // untracks: natural end (done), upstream error (read rejects),
        // and downstream cancellation (cancel()). Without this the
        // controller lingers in liveStreams until the next drain.
        const reader = res.body.getReader();
        body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            // Downstream gone but cancel() never delivered (seen on
            // Bun 1.3.x): desiredSize goes null after cancellation —
            // stop pumping and untrack instead of enqueueing forever.
            if (controller.desiredSize === null) {
              untrackStream(forwardPort, streamController);
              return;
            }
            try {
              const { done, value } = await reader.read();
              if (done) {
                untrackStream(forwardPort, streamController);
                controller.close();
              } else {
                controller.enqueue(value);
              }
            } catch (err) {
              untrackStream(forwardPort, streamController);
              controller.error(err);
            }
          },
          cancel() {
            untrackStream(forwardPort, streamController);
            void reader.cancel().catch(() => {});
          },
        });
      }
      return new Response(body, {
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
// Flip observation: noteTarget otherwise only runs on proxied
// requests, so a manual `slots set` (or a deploy flip) while traffic
// is idle would leave pinned connections on the old backend until
// the next request happened along. Watching the pointer file makes
// the drain trigger at flip time; the grace + flap-reversal logic in
// noteTarget is unchanged. A failed watch only loses the early
// trigger — requests still drive noteTarget as before.
try {
  // Unfiltered: rename events on some filesystems (overlayfs in CI)
  // report the temp name, not the destination. Re-resolving is cheap
  // and noteTarget is idempotent for an unchanged target.
  watch(slotsRoot(), () => {
    void activeTarget()
      .then((t) => noteResolved(t))
      .catch(() => {});
  });
} catch (err) {
  console.error(
    "front door: pointer watch failed (drain triggers on next request):",
    err instanceof Error ? err.message : err,
  );
}
// Belt and suspenders for the watch: re-resolve once a second regardless
// of traffic, so a flip (or a backend death) while idle still drains
// within ~1s + grace even if a watch event is ever missed. The cost is
// one pidfile read + one /proc read per second.
const targetPoll = setInterval(() => {
  void activeTarget()
    .then((t) => noteResolved(t))
    .catch(() => {});
}, 1000);
(targetPoll as unknown as { unref?: () => void }).unref?.();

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
