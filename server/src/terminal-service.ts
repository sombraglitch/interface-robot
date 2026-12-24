// Detached terminal service: its own loopback process/port for the
// standalone terminal PWA. It intentionally reuses the existing terminal
// registry actions and PTY host implementation, but exposes only the
// terminal control plane plus the /terminal/:sessionId data plane.
//
// Run from the repo root after `bun run build`:
//   bun run terminal
// Environment: TERMINAL_PORT (default 3001), TERMINAL_HOST=pty (set by the
// package script), DATABASE_URL as in db.ts. The robot server proxies its
// delegation calls here when TERMINAL_SERVICE_URL is set on that process;
// these internal endpoints call this process's PTY host directly.
import { networkInterfaces } from "node:os";
import { Actions } from "./actions";
import {
  loadTerminalRegistry,
  setTerminalSessionState,
} from "./actions/terminal";
import {
  terminalHost,
  type TerminalSessionMeta,
} from "./actions/terminal-host";
import { createCtx } from "./ctx";
import { migrateDb } from "./db";
import { removePidfile, writePidfile } from "./pidfile";

const PORT = Number(process.env.TERMINAL_PORT ?? 3001);
const CLIENT_DIR = "./client/dist";

const ALLOWED_ACTIONS = new Set([
  "listTerminalSessions",
  "openTerminalSession",
  "closeTerminalSession",
  "renameTerminalSession",
  "terminalWrite",
  "terminalRead",
]);

await migrateDb();

// Preload xterm now, at boot, when the PTY host will need it: the adapter
// lazy-loads it on first spawn, and that module evaluation stalls the
// event loop (health included) mid-spawn. Bun caches the module, so the
// adapter's later import is free.
if (process.env.TERMINAL_HOST === "pty") {
  await import("@xterm/xterm").catch(() => {});
}

type ActionBody = { action?: unknown; args?: unknown };

async function handleAction(req: Request): Promise<Response> {
  let body: ActionBody;
  try {
    body = (await req.json()) as ActionBody;
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const name = typeof body.action === "string" ? body.action : "";
  // Demand cancels a pending sleep: the user is opening a tab.
  if (name === "openTerminalSession") cancelDrain();
  if (!ALLOWED_ACTIONS.has(name)) {
    return Response.json(
      { error: `Action "${name}" is not available in the detached terminal service.` },
      { status: 404 },
    );
  }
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
    return Response.json({ error: `Unknown action "${name}".` }, { status: 404 });
  }
  const parsedArgs = (
    definition.request.safeParse as (
      v: unknown,
    ) => { success: boolean; data?: unknown; error?: { issues: unknown[] } }
  )(body.args ?? {});
  if (!parsedArgs.success) {
    return Response.json(
      {
        error: `Invalid arguments for action "${name}".`,
        issues: parsedArgs.error?.issues ?? [],
      },
      { status: 400 },
    );
  }
  let result: unknown;
  try {
    result = await definition.handler(createCtx(), parsedArgs.data as never);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Action failed." },
      { status: 500 },
    );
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

/** Robot-server -> terminal-service capability proxy. Loopback/no-Origin
 *  only (enforced by the fetch guard plus the Origin check here); the main
 *  server enforces approval gates before write/read, and this service's
 *  public /actions handlers enforce them again for browser callers. */
async function handleInternal(
  req: Request,
  pathname: string,
): Promise<Response> {
  if (req.headers.get("origin")) {
    return new Response("Forbidden.", { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  switch (pathname) {
    case "/internal/terminal/status":
      return Response.json({ host: terminalHost.status() });
    case "/internal/terminal/open": {
      const raw = body.session as Partial<TerminalSessionMeta> | undefined;
      if (!raw || typeof raw.id !== "string" || !raw.id) {
        return Response.json({ error: "session.id is required." }, { status: 400 });
      }
      const session: TerminalSessionMeta = {
        id: raw.id,
        title: typeof raw.title === "string" && raw.title ? raw.title : "Shell",
        command: typeof raw.command === "string" && raw.command ? raw.command : "shell",
        cwd: typeof raw.cwd === "string" ? raw.cwd : "",
        owner: raw.owner === "agent" ? "agent" : "user",
        state: "starting",
        cols: Number.isFinite(raw.cols) ? Math.min(300, Math.max(20, Number(raw.cols))) : 80,
        rows: Number.isFinite(raw.rows) ? Math.min(100, Math.max(5, Number(raw.rows))) : 24,
      };
      let state: TerminalSessionMeta["state"];
      try {
        state = await terminalHost.onOpen(session);
      } catch {
        state = "exited";
      }
      return Response.json({ state });
    }
    case "/internal/terminal/close":
      if (!id) return Response.json({ error: "id is required." }, { status: 400 });
      await terminalHost.onClose(id);
      return Response.json({ ok: true });
    case "/internal/terminal/relaunch":
      if (!id) return Response.json({ error: "id is required." }, { status: 400 });
      return Response.json({
        relaunched: terminalHost.relaunch
          ? await terminalHost.relaunch(id).catch(() => false)
          : false,
      });
    case "/internal/terminal/drain": {
      // The sleep command's gate. Demand (a tab open or a socket attach)
      // cancels it; the epoch lets sleep notice that before it stops.
      const op = typeof body.op === "string" ? body.op : "status";
      if (op === "begin") {
        const d = beginDrain(
          typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
        );
        return Response.json({
          draining: true,
          epoch: d.epoch,
          since: d.since,
          expiresAt: d.expiresAt,
        });
      }
      if (op === "cancel") return Response.json({ canceled: cancelDrain() });
      if (op === "status") {
        const d = activeDrain();
        return Response.json({
          draining: !!d,
          epoch: d?.epoch ?? null,
          since: d?.since ?? null,
          expiresAt: d?.expiresAt ?? null,
        });
      }
      return Response.json(
        { error: "op must be begin, cancel, or status." },
        { status: 400 },
      );
    }
    case "/internal/terminal/park": {
      // An intentional sleep parks remembered tabs: an exited tab is
      // otherwise refused by the relaunch lookup, so a wake would drop it.
      // Only the supervisor calls this, and only with zero live sessions.
      const ctx = createCtx();
      const doc = await loadTerminalRegistry(ctx);
      const exited = doc.sessions.filter((s) => s.state === "exited");
      for (const s of exited) {
        await setTerminalSessionState(ctx, s.id, "idle");
      }
      return Response.json({ parked: exited.length });
    }
    case "/internal/terminal/write":
      if (!id || typeof body.data !== "string") {
        return Response.json({ error: "id and data are required." }, { status: 400 });
      }
      return Response.json({ written: !!terminalHost.write?.(id, body.data) });
    case "/internal/terminal/read": {
      if (!id) return Response.json({ error: "id is required." }, { status: 400 });
      const maxChars = Number.isFinite(body.maxChars)
        ? Math.min(20_000, Math.max(200, Number(body.maxChars)))
        : 6000;
      return Response.json({ text: terminalHost.snapshot?.(id, maxChars) ?? null });
    }
    default:
      return Response.json({ error: "Unknown internal endpoint." }, { status: 404 });
  }
}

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

// Drain gate: the supervisor's sleep asks the service to hold new work, and
// demand cancels the request. In-memory (it is gone with the process),
// bounded (a crashed supervisor cannot leave it stuck), and advisory: the
// sleep command re-reads facts and the epoch before it stops anything.
const DRAIN_TIMEOUT_MS = 10_000;
const DRAIN_MAX_TIMEOUT_MS = 60_000;
interface DrainState {
  epoch: number;
  since: number;
  expiresAt: number;
}
let drain: DrainState | null = null;
let drainEpoch = 0;

function activeDrain(): DrainState | null {
  if (drain && Date.now() >= drain.expiresAt) drain = null;
  return drain;
}

function beginDrain(timeoutMs?: number): DrainState {
  const current = activeDrain();
  if (current) return current;
  const bounded = Math.min(
    DRAIN_MAX_TIMEOUT_MS,
    Math.max(
      500,
      typeof timeoutMs === "number" && Number.isFinite(timeoutMs)
        ? timeoutMs
        : DRAIN_TIMEOUT_MS,
    ),
  );
  drain = { epoch: ++drainEpoch, since: Date.now(), expiresAt: Date.now() + bounded };
  return drain;
}

function cancelDrain(): boolean {
  const was = activeDrain() !== null;
  drain = null;
  return was;
}

type TerminalWsData = { sessionId: string; ip?: string };

const server: ReturnType<typeof Bun.serve> = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  idleTimeout: 0,
  websocket: {
    async open(ws) {
      const { sessionId, ip } = ws.data as unknown as TerminalWsData;
      if (!isAllowedTerminalPeer(ip)) {
        ws.close(4403, "terminal sockets are loopback/own-device only");
        return;
      }
      // Demand cancels a pending sleep: a client is attaching.
      cancelDrain();
      const socket = ws as unknown as Parameters<
        NonNullable<typeof terminalHost.attach>
      >[1];
      let attached = terminalHost.attach?.(sessionId, socket);
      if (!attached && terminalHost.relaunch) {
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
      (url.pathname === "/actions" ||
        url.pathname.startsWith("/internal/terminal/") ||
        /^\/terminal\/[^/]+$/.test(url.pathname)) &&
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
    if (url.pathname.startsWith("/internal/terminal/") && req.method === "POST") {
      return handleInternal(req, url.pathname);
    }
    // Read-only idle facts (no policy, no sleep): what a future idle rule
    // would read, so it can be audited before it can act.
    if (url.pathname === "/internal/terminal/facts" && req.method === "GET") {
      return Response.json({
        ok: true,
        service: "interface-terminal",
        facts: terminalHost.facts?.() ?? {
          liveSessions: 0,
          attachedSockets: 0,
          lastActivityAt: null,
        },
      });
    }
    if (url.pathname === "/actions" && req.method === "POST") {
      return handleAction(req);
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "interface-terminal" });
    }
    if (url.pathname === "/" || url.pathname === "/terminal" || url.pathname === "/terminal/") {
      return new Response(Bun.file(`${CLIENT_DIR}/terminal.html`));
    }
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad path.", { status: 400 });
    }
    if (rel.includes("..")) return new Response("Not found.", { status: 404 });
    const file = Bun.file(`${CLIENT_DIR}${rel}`);
    if (await file.exists()) {
      if (rel.endsWith("-sw.js") || rel === "/sw.js") {
        return new Response(file, { headers: { "cache-control": "no-cache" } });
      }
      return new Response(file);
    }
    return new Response(Bun.file(`${CLIENT_DIR}/terminal.html`));
  },
});

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    void Promise.allSettled([
      Promise.resolve(terminalHost.closeAll?.()),
      removePidfile("terminal"),
    ]).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref?.();
  });
}

// Owned process identity for the supervisor (read-only status reads it).
await writePidfile("terminal", server.port ?? PORT).catch(() => {});

console.log(
  `Interface Terminal listening on http://127.0.0.1:${server.port} ` +
    `(terminal host: ${process.env.TERMINAL_HOST === "pty" ? "pty" : "unavailable — set TERMINAL_HOST=pty"})`,
);
