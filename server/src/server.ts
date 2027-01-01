// Standalone server entry: serves the built client, the 26 actions at
// `POST /actions`, and blob files at `GET /blobs/*`.
//
// Run from the repo root: `bun run start` (after `bun run build`).
// Migrations replay automatically on start (idempotent).

import { watch } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve, sep } from "node:path";
import { subscribeCanvasChanges } from "./canvas-events";
import { importDelegationSlots } from "./actions/canvas-state";
import { Actions } from "./actions";
import { terminalHost } from "./actions/terminal-host";
import { createMcpHandler } from "./mcp";
import { getBlobStore } from "./blobs";
import { createCtx } from "./ctx";
import { migrateDb } from "./db";
import { startSidecar } from "./sidecar";

const PORT = Number(process.env.PORT ?? 3000);
const CLIENT_DIR = "./client/dist";

await migrateDb();

type ActionBody = { action?: unknown; args?: unknown };

async function handleAction(req: Request): Promise<Response> {
  let body: ActionBody;
  try {
    body = (await req.json()) as ActionBody;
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

// MCP attach surface (capability roadmap P1a wiring): tools are
// generated from the Actions registry; dispatch is read-class
// only (enforced in mcp.ts via the manifest classes) and runs the
// same zod-validated handlers as POST /actions.
const handleMcp = createMcpHandler(async (name, args) => {
  const definition = (Actions as Record<string, unknown>)[name] as
    | {
        request: { safeParse: (v: unknown) => unknown };
        handler: (
          ctx: ReturnType<typeof createCtx>,
          args: never,
        ) => Promise<unknown>;
      }
    | undefined;
  if (!definition) throw new Error(`Unknown tool "${name}".`);
  const parsed = definition.request.safeParse(args) as {
    success: boolean;
    data?: unknown;
    error?: { issues: unknown[] };
  };
  if (!parsed.success) {
    throw new Error(`Invalid arguments for "${name}".`);
  }
  return definition.handler(createCtx(), parsed.data as never);
});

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

/** This device's own IPv4 addresses — terminal sockets are
 *  accepted from loopback and from the device itself (the phone
 *  browsing its own server over its LAN address), never from
 *  other machines. A terminal socket is remote code execution
 *  by design; see actions/terminal-host.ts. */
function ownIpv4Addresses(): Set<string> {
  const out = new Set<string>();
  for (const addrs of Object.values(networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && !addr.internal) out.add(addr.address);
    }
  }
  return out;
}

function isAllowedTerminalPeer(ip: string | undefined): boolean {
  if (!ip) return false;
  const bare = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  return (
    bare === "127.0.0.1" ||
    bare === "::1" ||
    ownIpv4Addresses().has(bare)
  );
}

/** Localhost-service guard for the browser-reachable surfaces
 *  (actions, the canvas event stream, terminal sockets): reject
 *  cross-origin browser requests and non-local Host headers.
 *  Without this, any website the user visits while the server runs
 *  could fire-and-forget POSTs at 127.0.0.1:3000 (the request
 *  executes server-side even though SOP hides the response) —
 *  spending credits or wiping canvas state. Non-browser clients
 *  (curl, the harness) send no Origin and pass via the Host check. */
function browserRequestAllowed(req: Request): boolean {
  const host = req.headers.get("host") ?? "";
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  return (
    origin === `http://127.0.0.1:${PORT}` ||
    origin === `http://localhost:${PORT}` ||
    origin === `http://[::1]:${PORT}`
  );
}

type TerminalWsData = { sessionId: string; ip?: string };

const server: ReturnType<typeof Bun.serve> = Bun.serve({
  // Loopback only: the app, bridge, and terminals are all consumed
  // on this phone. Binding every interface would expose the robot
  // (and its API credits) to the whole LAN.
  hostname: "127.0.0.1",
  port: PORT,
  // The /events/canvas SSE stream is deliberately long-lived;
  // Bun's default 10s idle timeout would kill it (the client
  // auto-reconnects, but churn is waste). Local app: disable.
  idleTimeout: 0,
  websocket: {
    async open(ws) {
      const { sessionId, ip } = ws.data as unknown as TerminalWsData;
      if (!isAllowedTerminalPeer(ip)) {
        ws.close(4403, "terminal sockets are loopback/own-device only");
        return;
      }
      const socket = ws as unknown as Parameters<
        NonNullable<typeof terminalHost.attach>
      >[1];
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
    },
    message(ws, message) {
      const { sessionId } = ws.data as unknown as TerminalWsData;
      terminalHost.handleMessage?.(
        sessionId,
        ws as unknown as Parameters<
          NonNullable<typeof terminalHost.handleMessage>
        >[1],
        message,
      );
    },
    close(ws) {
      const { sessionId } = ws.data as unknown as TerminalWsData;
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
        url.pathname === "/mcp" ||
        url.pathname === "/events/canvas" ||
        url.pathname.startsWith("/terminal/")) &&
      !browserRequestAllowed(req)
    ) {
      return new Response("Forbidden.", { status: 403 });
    }
    if (/^\/terminal\/[^/]+$/.test(url.pathname)) {
      const sessionId = decodeURIComponent(url.pathname.slice("/terminal/".length));
      const peerIp = server.requestIP(req)?.address;
      const upgraded = server.upgrade(req, {
        data: { sessionId, ip: peerIp } satisfies TerminalWsData,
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
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (reason: string) => {
            try {
              controller.enqueue(
                encoder.encode(
                  `event: canvas\ndata: ${JSON.stringify({ reason })}\n\n`,
                ),
              );
            } catch {}
          };
          send("ready");
          unsubscribe = subscribeCanvasChanges(send);
          req.signal.addEventListener("abort", () => {
            unsubscribe();
            try {
              controller.close();
            } catch {}
          });
        },
        cancel() {
          unsubscribe();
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
    if (url.pathname === "/mcp") {
      return handleMcp(req);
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
    // Static client: exact file when it exists, else the app shell.
    const rel = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = Bun.file(`${CLIENT_DIR}${rel}`);
    if (await file.exists()) return new Response(file);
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
  const TASK_DIR = /^[A-Za-z0-9_-]{1,60}$/;
  const scanDelegations = async (seedOnly: boolean) => {
    let entries;
    try {
      entries = await readdir(delegationsRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !TASK_DIR.test(entry.name)) continue;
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

// No orphan shells: terminal sessions die with the server.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    try {
      sidecar?.stop();
    } catch {}
    void Promise.resolve(terminalHost.closeAll?.()).finally(() =>
      process.exit(0),
    );
    setTimeout(() => process.exit(0), 1500).unref?.();
  });
}

console.log(
  `Interface Robot listening on http://localhost:${server.port} ` +
    `(client: ${CLIENT_DIR}, actions: POST /actions, blobs: GET /blobs/*)`,
);
