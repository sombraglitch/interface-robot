// Standalone server entry: serves the built client, the actions at
// `POST /actions`, and blob files at `GET /blobs/*`.
//
// Run from the repo root: `bun run start` (after `bun run build`).
// Migrations replay automatically on start (idempotent).

import { watch } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  browserRequestAllowed,
  isAllowedTerminalPeer,
} from "./browser-guard";
import { hopFreeHeaders } from "./proxy-headers";
import { subscribeCanvasChanges } from "./canvas-events";
import {
  importDelegationSlots,
  isDelegationTaskDir,
} from "./actions/canvas-state";
import { Actions } from "./actions";
import { terminalHost } from "./actions/terminal-host";
import { getBlobStore } from "./blobs";
import { createCtx } from "./ctx";
import { configureDb, migrateDb } from "./db";
import { startSidecar } from "./sidecar";
import { removePidfile, writePidfile } from "./pidfile";
import { repoEnvDivergenceWarnings } from "./env-divergence";
import { ensureTerminalForDemand } from "./terminal-wake";
import { startOpenCodeWatcher } from "./opencode-watcher";

const PORT = Number(process.env.PORT ?? 3000);
// The port the browser actually addresses: a front door's stable port when
// one proxies this copy, else this copy's own port. The browser guard's
// allowed origins are built from it.
const PUBLIC_PORT = Number(process.env.PUBLIC_PORT ?? PORT);
// Bind address. Default stays loopback; HOST=0.0.0.0 exposes the app
// on every interface (LAN / Tailscale) at the owner's request.
const HOST = process.env.HOST ?? "127.0.0.1";
// The sidecar's loopback port (same env derivation as sidecar.ts): the
// /sidecar/* proxy forwards here, so the browser never talks to :3002
// directly and the sidecar stays loopback-only.
const SIDECAR_PORT = Number(process.env.SIDECAR_PORT ?? 3002);
// The detached terminal service (`bun run terminal`, port 3001): when
// set, it is the SOLE PTY owner and the browser's terminal sockets are
// proxied to it, so restarting this app leaves shells/agents alive.
const TERMINAL_SERVICE_URL = (process.env.TERMINAL_SERVICE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");
const TERMINAL_SERVICE_WS = TERMINAL_SERVICE_URL.replace(/^http/, "ws");
const CLIENT_DIR = "./client/dist";

// Migration gate: only the active copy migrates. A shadow/green copy starts
// with IR_MIGRATE_ON_START=0 so it can never change the shared schema while
// the active copy is serving; the swap owns migrations.
const MIGRATE_ON_START = (process.env.IR_MIGRATE_ON_START ?? "1") !== "0";
// WAL and the busy timeout apply to every copy, migrating or not.
await configureDb();
if (MIGRATE_ON_START) {
  await migrateDb();
} else {
  console.log(
    "migrations: skipped (IR_MIGRATE_ON_START=0; only the active copy migrates)",
  );
}

type ActionBody = { action?: unknown; args?: unknown };

// Body cap for /actions: the largest legitimate request carries five
// base64 stills at the schema's 4,000,000-char ceiling (~20MB) plus
// history and JSON overhead; 32MiB leaves headroom while bounding what
// a local or LAN-exposed (HOST=0.0.0.0) caller can make us buffer.
const ACTION_BODY_MAX_BYTES = 32 * 1024 * 1024;

// Canvas SSE heartbeat cadence (see the /events/canvas handler).
const CANVAS_HEARTBEAT_MS =
  Number(process.env.CANVAS_HEARTBEAT_MS ?? 15_000) > 0
    ? Number(process.env.CANVAS_HEARTBEAT_MS ?? 15_000)
    : 15_000;

async function handleAction(req: Request): Promise<Response> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > ACTION_BODY_MAX_BYTES) {
    return Response.json(
      { error: "Request body too large." },
      { status: 413 },
    );
  }
  let body: ActionBody;
  try {
    const raw = await req.arrayBuffer();
    if (raw.byteLength > ACTION_BODY_MAX_BYTES) {
      return Response.json(
        { error: "Request body too large." },
        { status: 413 },
      );
    }
    body = JSON.parse(new TextDecoder().decode(raw)) as ActionBody;
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const name = typeof body.action === "string" ? body.action : "";
  const definition = (Actions as Record<string, unknown>)[name] as
    | {
        request: { safeParse: (v: unknown) => unknown };
        response: { safeParse: (v: unknown) => unknown };
        handler: (
          ctx: ReturnType<typeof createCtx>,
          args: never,
        ) => Promise<unknown>;
      }
    | undefined;
  if (!definition) {
    return Response.json(
      { error: `Unknown action "${name}".` },
      { status: 404 },
    );
  }
  const parsedArgs = (
    definition.request.safeParse as (
      v: unknown,
    ) => { success: boolean; data?: unknown; error?: { issues: unknown[] } }
  )(body.args ?? {});
  if (!parsedArgs.success) {
    // Name the offending fields: a bare "invalid arguments" left
    // the user (and us) unable to tell which payload field broke
    // — e.g. one over-long chat-bar message locking the place
    // pass out with no hint which limit it crossed.
    const issues = (
      parsedArgs.error?.issues ?? []
    ) as { path: (string | number)[]; message: string }[];
    const detail = issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ")
      .slice(0, 300);
    return Response.json(
      {
        error: `Invalid arguments for action "${name}"${detail ? `: ${detail}` : ""}`,
        issues: parsedArgs.error?.issues ?? [],
      },
      { status: 400 },
    );
  }
  let result: unknown;
  try {
    result = await definition.handler(createCtx(), parsedArgs.data as never);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Action failed.";
    return Response.json({ error: message }, { status: 500 });
  }
  const parsedResponse = (
    definition.response.safeParse as (
      v: unknown,
    ) => { success: boolean; data?: unknown }
  )(result);
  if (!parsedResponse.success) {
    return Response.json(
      { error: `Action "${name}" returned an invalid response.` },
      { status: 500 },
    );
  }
  return Response.json(parsedResponse.data);
}

async function handleBlob(pathname: string): Promise<Response> {
  const key = decodeURIComponent(pathname.slice("/blobs/".length));
  if (!key || key.includes("..")) {
    return new Response("Not found.", { status: 404 });
  }
  const found = await getBlobStore().read(key);
  if (!found) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(found.bytes), {
    headers: { "content-type": found.contentType },
  });
}

/** Forward one HTTP request to the loopback sidecar. The browser guard
 *  in fetch() has already pinned Host/Origin, and Host is forwarded
 *  verbatim (proxy-headers.ts), so the sidecar can stay loopback-only
 *  while every interface the app is served on (LAN IP, tailnet IP,
 *  Tailscale Serve https) reaches it through this origin. */
async function proxyToSidecar(req: Request, target: string): Promise<Response> {
  const headers = hopFreeHeaders(req.headers);
  const init: RequestInit = { method: req.method, headers, redirect: "manual" };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }
  try {
    const res = await fetch(target, init);
    return new Response(res.body, {
      status: res.status,
      headers: hopFreeHeaders(res.headers),
    });
  } catch {
    return new Response("Sidecar unreachable.", { status: 502 });
  }
}

// The browser guard (browser-guard.ts) pins Host/Origin for the
// browser-reachable surfaces (actions, the canvas event stream, terminal
// sockets); the terminal peer rule lives beside it.

type TerminalWsData = { kind: "terminal"; sessionId: string; ip?: string };
/** A WebSocket on its way to the sidecar: the proxy relays it to the
 *  loopback sidecar socket for `path` (queued until the backend opens). */
type ProxyWsData = {
  kind: "proxy";
  path: string;
  /** Backend origin, e.g. ws://127.0.0.1:3002 (sidecar) or the
   *  detached terminal service. Defaults to the sidecar. */
  base?: string;
  backend?: WebSocket;
  queue?: (string | Uint8Array)[];
};
type WsData = TerminalWsData | ProxyWsData;

const server = Bun.serve<WsData>({
  // Loopback by default: the app, bridge, and terminals are consumed
  // on this machine. Set HOST=0.0.0.0 to expose it on the LAN /
  // Tailscale (the owner's call); the browser guard below still
  // rejects foreign Host/Origin headers either way.
  hostname: HOST,
  port: PORT,
  // The /events/canvas SSE stream is deliberately long-lived;
  // Bun's default 10s idle timeout would kill it (the client
  // auto-reconnects, but churn is waste). Local app: disable.
  idleTimeout: 0,
  websocket: {
    async open(ws) {
      if (ws.data.kind === "proxy") {
        // Relay to the sidecar: open the backend socket and pipe both
        // ways. Messages sent before the backend opens are queued.
        const data = ws.data;
        data.queue = [];
        if (data.base) {
          // Terminal demand: wake the detached service if it is asleep.
          // Bounded inside; a failed wake closes the socket honestly.
          const awake = await ensureTerminalForDemand({
            terminalUrl: data.base,
          });
          if (!awake) {
            try {
              ws.close(1011, "terminal service unavailable");
            } catch {}
            return;
          }
        }
        const backend = new WebSocket(
          `${data.base ?? `ws://127.0.0.1:${SIDECAR_PORT}`}${data.path}`,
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
        return;
      }
      const { sessionId, ip } = ws.data;
      if (!isAllowedTerminalPeer(ip)) {
        ws.close(4403, "terminal sockets are loopback/own-device only");
        return;
      }
      const socket = ws as unknown as Parameters<
        NonNullable<typeof terminalHost.attach>
      >[1];
      try {
        let attached = terminalHost.attach?.(sessionId, socket);
        if (!attached && terminalHost.relaunch) {
          // Remembered tab, dead process (server restarted since):
          // relaunch it from the registry, then attach. Unknown or
          // exited ids still fall through to 4404 below.
          const relaunched = await terminalHost
            .relaunch(sessionId)
            .catch(() => false);
          if (relaunched) attached = terminalHost.attach?.(sessionId, socket);
        }
        if (!attached) ws.close(4404, "unknown terminal session");
      } catch {
        // Containment: a throwing attach loses this socket only.
        try {
          ws.close(4404, "unknown terminal session");
        } catch {}
      }
    },
    message(ws, message) {
      if (ws.data.kind === "proxy") {
        const data = ws.data;
        const backend = data.backend;
        if (backend && backend.readyState === WebSocket.OPEN) {
          backend.send(message);
        } else {
          data.queue?.push(
            typeof message === "string" ? message : new Uint8Array(message),
          );
        }
        return;
      }
      const { sessionId } = ws.data;
      try {
        terminalHost.handleMessage?.(
          sessionId,
          ws as unknown as Parameters<
            NonNullable<typeof terminalHost.handleMessage>
          >[1],
          message,
        );
      } catch {
        // Containment: one bad terminal frame never takes the
        // main app (and its in-process sidecar) down.
      }
    },
    close(ws) {
      if (ws.data.kind === "proxy") {
        try {
          ws.data.backend?.close();
        } catch {}
        return;
      }
      const { sessionId } = ws.data;
      terminalHost.detach?.(
        sessionId,
        ws as unknown as Parameters<
          NonNullable<typeof terminalHost.detach>
        >[1],
      );
    },
  },
  async fetch(req): Promise<Response | undefined> {
    const url = new URL(req.url);
    if (
      (url.pathname.startsWith("/actions") ||
        url.pathname === "/events/canvas" ||
        url.pathname.startsWith("/terminal/") ||
        url.pathname.startsWith("/blobs/") ||
        url.pathname === "/sidecar" ||
        url.pathname.startsWith("/sidecar/")) &&
      !browserRequestAllowed(req, PUBLIC_PORT)
    ) {
      return new Response("Forbidden.", { status: 403 });
    }
    // The sidecar behind the same origin: /sidecar/* is forwarded to
    // the loopback sidecar (HTTP and WebSocket alike), so cartridges,
    // the avatar bridge, and terminal sockets work from every origin
    // the app is served on without ever exposing :3002.
    if (url.pathname === "/sidecar" || url.pathname.startsWith("/sidecar/")) {
      const targetPath = url.pathname.slice("/sidecar".length) || "/";
      if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
        // Terminal sockets keep their peer rule through the proxy too:
        // a terminal socket is remote code execution by design.
        if (
          targetPath.startsWith("/terminal/") &&
          !isAllowedTerminalPeer(server.requestIP(req)?.address)
        ) {
          return new Response("Forbidden.", { status: 403 });
        }
        // Terminal sockets go to the detached service when it owns the
        // PTYs (never to the sidecar's local host then — that would
        // attach to nothing and relaunch a second shell).
        const terminalBase =
          TERMINAL_SERVICE_URL && targetPath.startsWith("/terminal/")
            ? TERMINAL_SERVICE_WS
            : undefined;
        const upgraded = server.upgrade(req, {
          data: {
            kind: "proxy",
            path: `${targetPath}${url.search}`,
            ...(terminalBase ? { base: terminalBase } : {}),
          } satisfies ProxyWsData,
        });
        return upgraded
          ? undefined
          : new Response("WebSocket upgrade failed.", { status: 400 });
      }
      return proxyToSidecar(
        req,
        `http://127.0.0.1:${SIDECAR_PORT}${targetPath}${url.search}`,
      );
    }
    if (/^\/terminal\/[^/]+$/.test(url.pathname)) {
      const sessionId = decodeURIComponent(url.pathname.slice("/terminal/".length));
      const peerIp = server.requestIP(req)?.address;
      if (TERMINAL_SERVICE_URL) {
        // The detached terminal service owns every PTY: relay here.
        if (!isAllowedTerminalPeer(peerIp)) {
          return new Response("Forbidden.", { status: 403 });
        }
        const upgraded = server.upgrade(req, {
          data: {
            kind: "proxy",
            path: `/terminal/${encodeURIComponent(sessionId)}`,
            base: TERMINAL_SERVICE_WS,
          } satisfies ProxyWsData,
        });
        return upgraded
          ? undefined
          : new Response("WebSocket upgrade failed.", { status: 400 });
      }
      const upgraded = server.upgrade(req, {
        data: { kind: "terminal", sessionId, ip: peerIp } satisfies TerminalWsData,
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed.", { status: 400 });
    }
    if (url.pathname === "/events/canvas") {
      // Server-sent canvas change events: the client refetches
      // canvas memory on each event (delegated imports land
      // live this way, including mid-authoring previews).
      const encoder = new TextEncoder();
      let unsubscribe = () => {};
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (reason: string, card?: unknown) => {
            try {
              controller.enqueue(
                encoder.encode(
                  `event: canvas\ndata: ${JSON.stringify({
                    reason,
                    ...(card ? { card } : {}),
                  })}\n\n`,
                ),
              );
            } catch {}
          };
          send("ready");
          unsubscribe = subscribeCanvasChanges(send);
          // Heartbeat: named events, so clients can tell a live-but-idle
          // stream from a half-open one (no FIN ever arrives through
          // the Serve proxy) and reconnect when heartbeats stop. The
          // traffic also keeps intermediaries from idle-killing it.
          heartbeat = setInterval(() => {
            try {
              controller.enqueue(encoder.encode("event: heartbeat\ndata: {}\n\n"));
            } catch {}
          }, CANVAS_HEARTBEAT_MS);
          req.signal.addEventListener("abort", () => {
            unsubscribe();
            if (heartbeat) clearInterval(heartbeat);
            try {
              controller.close();
            } catch {}
          });
        },
        cancel() {
          unsubscribe();
          if (heartbeat) clearInterval(heartbeat);
        },
      });
      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      });
    }
    if (url.pathname === "/actions" && req.method === "POST") {
      return handleAction(req);
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }
    if (url.pathname.startsWith("/blobs/")) {
      return handleBlob(url.pathname);
    }
    // Detached terminal app shell (also served at "/" by the standalone
    // terminal service on its own port).
    if (url.pathname === "/terminal" || url.pathname === "/terminal/") {
      return new Response(Bun.file(`${CLIENT_DIR}/terminal.html`));
    }
    // Detached canvas app (roadmap Phase 3): the canvas as its own
    // document, like the terminal app above.
    if (url.pathname === "/canvas" || url.pathname === "/canvas/") {
      return new Response(Bun.file(`${CLIENT_DIR}/canvas.html`));
    }
    // Detached avatar app (roadmap Phase 4): the avatar as its own
    // document, like the canvas and terminal apps.
    if (url.pathname === "/avatar" || url.pathname === "/avatar/") {
      return new Response(Bun.file(`${CLIENT_DIR}/avatar.html`));
    }
    // Detached dock: the same DockApp the app embeds, its own document.
    if (url.pathname === "/dock" || url.pathname === "/dock/") {
      return new Response(Bun.file(`${CLIENT_DIR}/dock.html`));
    }
    // Static client: exact file when it exists, else the app shell.
    const rel = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = Bun.file(`${CLIENT_DIR}${rel}`);
    if (await file.exists()) {
      // Service-worker scripts must revalidate every load, or a
      // browser can sit on a stale SW (and its stale cached shell)
      // indefinitely across deploys — the zombie-page failure.
      if (rel.endsWith("-sw.js") || rel === "/sw.js") {
        return new Response(file, { headers: { "cache-control": "no-cache" } });
      }
      return new Response(file);
    }
    return new Response(Bun.file(`${CLIENT_DIR}/index.html`));
  },
});

// Delegation hot-reload: watch delegations/<task-id>/ — slot
// file writes become preview imports (canvas updates while the
// coding agent authors), DONE becomes the final import (backup
// + build log). Debounced per task; failures are silent here
// (mid-write partial files are normal) and surface only if a
// later explicit import/read asks.
//
// The recursive fs.watch alone is NOT enough: on Linux it
// watches the directories that exist when the watch starts, so
// a delegation folder created afterwards (the normal case —
// the coding agent creates delegations/<task-id>/ fresh) is
// never seen and its build silently never imports. A 1s poll
// of the slot files' mtimes is the safety net that catches new
// folders; the watch keeps pre-existing folders instant. The
// poll seeds its baseline at startup without importing, so a
// restart never clobbers the canvas with an old delegation.
try {
  const delegationsRoot = resolve(process.cwd(), "delegations");
  await mkdir(delegationsRoot, { recursive: true });
  const pending = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; final: boolean }
  >();
  const lastFinalAt = new Map<string, number>();
  const scheduleImport = (taskId: string, final: boolean) => {
    if (final) {
      // The watch and the poll can both spot the same DONE;
      // import it once, not twice (a second final import would
      // add a duplicate build-log entry).
      const last = lastFinalAt.get(taskId) ?? 0;
      if (Date.now() - last < 5000) return;
      lastFinalAt.set(taskId, Date.now());
    }
    const existing = pending.get(taskId);
    if (existing) clearTimeout(existing.timer);
    const isFinal = final || existing?.final === true;
    pending.set(taskId, {
      final: isFinal,
      timer: setTimeout(() => {
        pending.delete(taskId);
        void importDelegationSlots(
          createCtx(),
          taskId,
          isFinal ? {} : { preview: true },
        ).catch(() => {});
      }, 600),
    });
  };
  const SLOT_FILES = ["slots.html", "slots.css", "slots.js", "DONE"] as const;
  const seen = new Map<string, Map<string, string>>();
  // Delegation folders only — backup-* snapshots are excluded by
  // isDelegationTaskDir so the importer's own backups can never
  // be re-imported (the backup loop behind the 2026-12-26
  // incident: thousands of backup folders, inotify ENOSPC).
  const scanDelegations = async (seedOnly: boolean) => {
    let entries;
    try {
      entries = await readdir(delegationsRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !isDelegationTaskDir(entry.name)) continue;
      const cur = new Map<string, string>();
      for (const file of SLOT_FILES) {
        try {
          const st = await stat(join(delegationsRoot, entry.name, file));
          cur.set(file, `${st.mtimeMs}:${st.size}`);
        } catch {}
      }
      if (!cur.size) continue;
      const prev = seen.get(entry.name);
      seen.set(entry.name, cur);
      if (seedOnly) continue;
      if (!prev) {
        // Folder first seen after startup — the case fs.watch
        // misses. Import whatever state it is already in.
        scheduleImport(entry.name, cur.has("DONE"));
        continue;
      }
      if (cur.get("DONE") && cur.get("DONE") !== prev.get("DONE")) {
        scheduleImport(entry.name, true);
        continue;
      }
      const slotChanged = SLOT_FILES.slice(0, 3).some(
        (f) => cur.get(f) !== prev.get(f),
      );
      if (slotChanged) scheduleImport(entry.name, false);
    }
  };
  await scanDelegations(true);
  const poll = setInterval(() => {
    void scanDelegations(false);
  }, 1000);
  (poll as unknown as { unref?: () => void }).unref?.();
  (watch as (path: string, opts: { recursive: boolean }, fn: (event: string, filename: string | null) => void) => unknown)(
    delegationsRoot,
    { recursive: true },
    (_event, filename) => {
    if (!filename) return;
    const parts = filename.split(sep);
    if (parts.length < 2) return;
    const [taskId, file] = parts;
    if (!taskId || !file) return;
    if (!isDelegationTaskDir(taskId)) return;
    if (
      file !== "slots.html" &&
      file !== "slots.css" &&
      file !== "slots.js" &&
      file !== "DONE"
    ) {
      return;
    }
    scheduleImport(taskId, file === "DONE");
  });
} catch {
  // Watching is best-effort live sugar; imports still work on demand.
}

// The sidecar (roadmap Phase 1): one small isolated server beside the
// main app hosting all the little apps (cartridges). It starts with
// the main server and stops with it; a sidecar failure is logged and
// never prevented the main app from serving.
const sidecar = await startSidecar().catch((err: unknown) => {
  console.error(
    "sidecar failed to start (main app unaffected):",
    err instanceof Error ? err.message : err,
  );
  return null;
});
if (sidecar) {
  console.log(
    `Sidecar listening on http://127.0.0.1:${sidecar.port} (cartridges: GET /api/cartridges)`,
  );
}

// OpenCode push watcher: active-slot only (single lease); a no-op when
// BRAIN_URL/BRAIN_TOKEN aren't configured. Starts before the signal loop so
// shutdown can stop it.
const openCodeWatcher = startOpenCodeWatcher();

// No orphan shells: terminal sessions die with the server.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    try {
      openCodeWatcher?.stop();
    } catch {}
    try {
      sidecar?.stop();
    } catch {}
    void Promise.allSettled([
      Promise.resolve(terminalHost.closeAll?.()),
      removePidfile("main"),
    ]).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref?.();
  });
}

// Owned process identity for the supervisor (read-only status reads it).
await writePidfile("main", server.port ?? PORT).catch(() => {});

// Brain-selector divergence (env export vs repo .env): log-only, the
// process environment keeps winning exactly as Bun autoload leaves
// it — this exists so the trap is visible in the startup log instead
// of surfacing as a silently wrong brain. See env-divergence.ts.
for (const warning of repoEnvDivergenceWarnings()) {
  console.warn(warning);
}

console.log(
  `Interface Robot listening on http://${HOST}:${server.port} ` +
    `(client: ${CLIENT_DIR}, actions: POST /actions, blobs: GET /blobs/*)`,
);
