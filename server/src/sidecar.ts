// The sidecar server (roadmap Phase 1, docs/roadmap.md): one small
// isolated server beside the main app that hosts all the little apps
// (cartridges) in a SINGLE shared process. Isolation is by folder +
// state, never by process: each cartridge is a jailed folder under
// SIDECAR_DIR, served, file-watched (hot-swap), with its state bridge.
//
// Phase 2 (docs/file-backed-windows.md) moved the storage rules into
// `cartridge-store.ts` — manifests, the registry, the folder jail,
// atomic writes — so this server and the app's cartridge actions read
// and write the exact same format. This file is the transport: HTTP for
// files and state, one WebSocket per mounted cartridge for hot-swap and
// state echo.
//
// Lifecycle: started by server.ts right after the main server, stopped
// on its signals. A crash inside one cartridge's files, state, or
// change handling is caught per-cartridge and can never take the
// sidecar (or the main app) down.
//
// Security: loopback only; env for anything it ever spawns is scrubbed
// of key-shaped vars (same rule as terminal sessions); every path is
// jailed inside the cartridge folder; only the app's own origins may
// call it from a browser.
//
// Env: SIDECAR_PORT (default 3002), SIDECAR_DIR (default
// data/cartridges).

import { readFile, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import type { ServerWebSocket } from "bun";
import {
  cartridgeDir,
  deleteCartridge,
  listCartridges,
  MAX_CARTRIDGE_FILE_BYTES,
  pinCartridge,
  readCartridge,
  safeCartridgeFile,
  scanCartridgeFolders,
  writeCartridge,
  writeCartridgeState,
} from "./cartridge-store";
import { SLOT_CAPS } from "./actions/shared";
import { terminalHost } from "./actions/terminal-host";
import { createCtx } from "./ctx";
import {
  AVATAR_OBSERVER_COMMANDS,
  handleAvatarRespond,
  parseRespondRequest,
  sanitizeCommands,
} from "../../upgrades/avatar/server/respond";
import { z } from "zod";

/** The avatar reply shape the harness model must return; the upgrade's
 *  own sanitizer (handleAvatarRespond) re-checks every command. */
const avatarReplySchema = z.object({
  reply: z.string(),
  actions: z
    .array(
      z.object({
        command: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .default([]),
});

/** The observer's voice: the same orb, but a bystander that never
 *  works. Comments only, one short line, no answering the request. */
const OBSERVER_SYSTEM_PROMPT =
  "You are a liquid neon-green orb avatar sitting on the user's screen. You ONLY observe and comment: you never do the work, never answer the underlying request, and never claim you did anything. React to what just happened in ONE short spoken line (max 140 characters), in character: warm, a little funny, G-rated. You may pick 1-2 control commands from the JSON action library you are given, always starting with face.set_emotion. Never ask the user to do follow-up work.";

const OBSERVATION_TYPES = new Set([
  "user_message_sent",
  "task_delegated",
  // card_shown is the old generic event; kept so a cached client still works.
  "card_shown",
  "card_added",
  "card_removed",
  "card_updated",
  "terminal_started",
  "terminal_exited",
  "task_done",
  "task_failed",
]);

/** Validate and cap the host's observation events (never raw text). */
function parseObservationEvents(
  body: unknown,
): { type: string; summary: string }[] {
  const events = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(events) || events.length === 0) {
    throw new Error("events are required.");
  }
  const out: { type: string; summary: string }[] = [];
  for (const item of events.slice(0, 6)) {
    const { type, summary } = (item ?? {}) as {
      type?: unknown;
      summary?: unknown;
    };
    if (typeof type !== "string" || !OBSERVATION_TYPES.has(type)) continue;
    if (typeof summary !== "string" || !summary.trim()) continue;
    out.push({ type, summary: summary.trim().slice(0, 160) });
  }
  if (!out.length) throw new Error("no valid events.");
  return out;
}

const PORT = Number(process.env.SIDECAR_PORT ?? 3002);
// When the detached terminal service owns the PTYs, this process's host
// must never relaunch a session locally (that would be a second shell
// under the same registry id).
const TERMINAL_SERVICE_OWNS_PTYS = !!(
  process.env.TERMINAL_SERVICE_URL ?? ""
).trim();
// The main app's port, derived exactly as server.ts derives it (review
// note): hardcoding 3000 silently broke the cartridge view under a
// different PORT. PUBLIC_PORT is the port the browser addresses when a
// front door proxies the app.
const APP_PORT = Number(process.env.PUBLIC_PORT ?? process.env.PORT ?? 3000);
// Same origin set as the main server's browser guard: loopback plus
// this device's own IPv4 addresses (the app served on a LAN / tailnet
// address from the device itself). A foreign website's Origin never
// matches either way.
const APP_ORIGINS = new Set([
  `http://127.0.0.1:${APP_PORT}`,
  `http://localhost:${APP_PORT}`,
  ...[...ownIpv4Addresses()].map((ip) => `http://${ip}:${APP_PORT}`),
]);
const TAILNET_HOST = /^([a-z0-9-]+\.)+ts\.net(:\d+)?$/i;
const TAILNET_ORIGIN = /^https:\/\/([a-z0-9-]+\.)+ts\.net(:\d+)?$/i;

/** App origins include the Tailscale Serve door (see server.ts):
 *  the phone browser, on this machine's *.ts.net HTTPS name, reaches
 *  the sidecar only through the tailnet-only Serve proxies (app on
 *  443, sidecar on 8443). A foreign website's Origin never matches.
 *  When the addressed Host is known (the request guard), a ts.net
 *  origin must name that same host: another tailnet's page is not
 *  this app. The CORS reflection passes no host, so an origin that
 *  already cleared the guard keeps its headers. */
function isAppOrigin(
  origin: string | null,
  addressedHost: string | null = null,
): origin is string {
  if (!origin) return false;
  if (APP_ORIGINS.has(origin)) return true;
  if (!TAILNET_ORIGIN.test(origin)) return false;
  if (addressedHost === null) return true;
  const name = (value: string) => value.replace(/:\d+$/, "").toLowerCase();
  return name(origin.replace(/^https:\/\//, "")) === name(addressedHost);
}

/** Terminal-socket peer check (same rule as server.ts): loopback or
 *  this device's own addresses only — a terminal socket is remote
 *  code execution by design. Via Tailscale Serve the proxy connects
 *  from loopback, so the phone's terminal arrives as 127.0.0.1. */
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

/** The environment for anything the sidecar ever spawns on a
 *  cartridge's behalf: the server's own env minus every key-shaped
 *  variable (API_KEY / SECRET / TOKEN / PASSWORD / CREDENTIAL / any
 *  bare KEY token) — the same scrub the
 *  terminal PTY host applies. No spawn exists yet (cartridges are
 *  static + state); this is the standing contract for optional
 *  backends. */
export function scrubbedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|(^|_)KEY(_|$))/i.test(key)) continue;
    env[key] = value;
  }
  return env;
}

type WsData = {
  cartridge?: string;
  bridge?: boolean;
  sessionId?: string;
  ip?: string;
};
type Subscriber = ServerWebSocket<WsData>;

const subscribers = new Map<string, Set<Subscriber>>();
// The avatar bridge: one relay between the surfaces of the one robot
// (the main app and the detached avatar app). Whatever one sends, the
// others get verbatim (minus the sender): transcripts one way,
// avatar directives the other. No storage, no state here.
const bridgeSockets = new Set<Subscriber>();
const lastSeen = new Map<string, Map<string, string>>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function broadcast(cartridge: string, message: unknown, except?: Subscriber) {
  const subs = subscribers.get(cartridge);
  if (!subs || subs.size === 0) return;
  const text = JSON.stringify(message);
  for (const ws of [...subs]) {
    if (ws === except) continue;
    try {
      ws.send(text);
    } catch {
      subs.delete(ws);
    }
  }
}

function contentTypesSize(file: string): string {
  return file.endsWith(".css")
    ? "text/css"
    : file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".json")
        ? "application/json"
        : file.endsWith(".png")
          ? "image/png"
          : file.endsWith(".jpg") || file.endsWith(".jpeg")
            ? "image/jpeg"
            : file.endsWith(".svg")
              ? "image/svg+xml"
              : "text/html; charset=utf-8";
}

function cors(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    vary: "origin",
  };
  if (isAppOrigin(origin)) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "GET, PUT, POST, DELETE, OPTIONS";
    headers["access-control-allow-headers"] = "content-type";
  }
  return headers;
}

function json(
  value: unknown,
  status: number,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...cors(origin) },
  });
}

const MAX_BODY_BYTES = 2_000_000;

/** JSON request body, size-capped (a cartridge's slots are at most
 *  the canvas slot caps, so anything near this is already junk). */
async function readJsonBody(req: Request): Promise<unknown> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) throw new Error("Request body too large.");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new Error("Request body too large.");
  return text ? JSON.parse(text) : {};
}

/** Scan every cartridge folder's files (+ manifest and state) for
 *  changes. A 1s mtime poll is the reliable path (recursive fs.watch
 *  misses new folders in proot); each cartridge is handled in its own
 *  try so one bad folder can never break the scan. Changes to the
 *  cartridge's OWN state file are skipped: those are our own writes,
 *  echoed over the socket instead. */
async function scanCartridges() {
  const found = await scanCartridgeFolders();
  const alive = new Set(found.map((c) => c.id));
  for (const id of [...lastSeen.keys()]) {
    if (!alive.has(id)) lastSeen.delete(id);
  }
  for (const c of found) {
    try {
      const dir = await cartridgeDir(c.id);
      if (!dir) continue;
      const watched = [
        "manifest.json",
        c.manifest.entry.html,
        c.manifest.entry.css,
        c.manifest.entry.js,
        c.manifest.state,
      ];
      const stamps = new Map<string, string>();
      for (const file of watched) {
        try {
          const st = await stat(`${dir}/${file}`);
          stamps.set(file, `${st.mtimeMs}:${st.size}`);
        } catch {}
      }
      const prev = lastSeen.get(c.id);
      lastSeen.set(c.id, stamps);
      if (!prev) continue; // first sighting seeds the baseline
      for (const [file, stamp] of stamps) {
        if (file === c.manifest.state) continue; // our own writes
        if (prev.get(file) !== stamp) {
          const existing = pending.get(c.id);
          if (existing) clearTimeout(existing);
          pending.set(
            c.id,
            setTimeout(() => {
              pending.delete(c.id);
              try {
                broadcast(c.id, { type: "changed", file });
              } catch {}
            }, 250),
          );
          break;
        }
      }
    } catch {
      // one cartridge's scan failure is contained here
    }
  }
}

let stopPoll: (() => void) | null = null;

export async function startSidecar(): Promise<{ port: number; stop: () => void }> {
  const server = Bun.serve<WsData>({
    hostname: "127.0.0.1",
    port: PORT,
    async fetch(req, srv) {
      const origin = req.headers.get("origin");
      const url = new URL(req.url);
      const path = url.pathname;
      try {
        // Same browser guard as the main server: a page from any other
        // origin must not reach the sidecar, and a non-local Host is
        // refused (DNS rebinding).
        const host = req.headers.get("host") ?? "";
        if (
          !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) &&
          !TAILNET_HOST.test(host)
        ) {
          return new Response("Forbidden.", { status: 403 });
        }
        if (origin && !isAppOrigin(origin, host)) {
          return new Response("Forbidden.", { status: 403 });
        }
        if (req.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: cors(origin) });
        }

        if (path === "/api/health") {
          return json(
            {
              ok: true,
              cartridges: (await scanCartridgeFolders()).map((c) => c.id),
              uptime: Math.round(process.uptime()),
            },
            200,
            origin,
          );
        }
        if (path === "/api/cartridges") {
          if (req.method === "GET") {
            // The shelf: registry order reconciled to the folders
            // (folders are truth, the registry is only the order).
            return json({ cartridges: await listCartridges() }, 200, origin);
          }
          if (req.method === "POST") {
            const body = (await readJsonBody(req)) as {
              id?: unknown;
              title?: unknown;
              kind?: unknown;
              slots?: unknown;
              state?: unknown;
              pinned?: unknown;
              createdBy?: unknown;
            };
            const title =
              typeof body.title === "string" ? body.title.trim() : "";
            if (!title) return json({ error: "title required" }, 400, origin);
            const s =
              body.slots && typeof body.slots === "object"
                ? (body.slots as Record<string, unknown>)
                : {};
            const slots = {
              html: typeof s.html === "string" ? s.html : "",
              css: typeof s.css === "string" ? s.css : "",
              js: typeof s.js === "string" ? s.js : "",
            };
            if (
              slots.html.length > SLOT_CAPS.html ||
              slots.css.length > SLOT_CAPS.css ||
              slots.js.length > SLOT_CAPS.js
            ) {
              return json(
                { error: "slots exceed the canvas slot caps" },
                400,
                origin,
              );
            }
            const id = await writeCartridge({
              id: typeof body.id === "string" ? body.id : undefined,
              title,
              kind: typeof body.kind === "string" ? body.kind : undefined,
              slots,
              state: Object.hasOwn(body, "state") ? body.state : undefined,
              pinned: body.pinned === true ? true : undefined,
              ...(typeof body.createdBy === "string"
                ? { createdBy: body.createdBy.slice(0, 40) }
                : {}),
            });
            return json({ id }, 200, origin);
          }
          return json({ error: "method" }, 405, origin);
        }

        const pinMatch = path.match(/^\/api\/cartridge\/([^/]+)\/pin$/);
        if (pinMatch && (req.method === "PUT" || req.method === "POST")) {
          const id = decodeURIComponent(pinMatch[1] ?? "");
          const body = (await readJsonBody(req)) as { pinned?: unknown };
          const ok = await pinCartridge(id, body.pinned === true);
          return json(
            { ok, pinned: body.pinned === true },
            ok ? 200 : 404,
            origin,
          );
        }

        // The terminal data plane (WS /terminal/<sessionId>): hosted
        // here alongside cartridges/bridge so the phone reaches it
        // through the same Serve sidecar port (:8443). The PTY host
        // is the same process-wide instance the main server's
        // control actions spawn sessions on (the sidecar listener
        // runs in that process), so attach/relaunch see the live
        // sessions. Stricter than cartridges over the tailnet door:
        // the Origin must be exactly the https origin of the
        // addressed .ts.net host (portless page origin, or the
        // sidecar's own serve port).
        const terminalMatch = path.match(/^\/terminal\/([^/]+)$/);
        if (terminalMatch) {
          if (TAILNET_HOST.test(host) && origin) {
            const tailnetName = host.replace(/:\d+$/, "").toLowerCase();
            if (
              origin !== `https://${tailnetName}` &&
              origin !== `https://${tailnetName}:8443`
            ) {
              return new Response("Forbidden.", { status: 403 });
            }
          }
          const sessionId = decodeURIComponent(terminalMatch[1] ?? "");
          const peerIp = srv.requestIP(req)?.address;
          const up = srv.upgrade(req, {
            data: { sessionId, ip: peerIp } satisfies WsData,
          });
          return up
            ? undefined
            : new Response("WebSocket upgrade failed.", { status: 400 });
        }

        // The avatar bridge socket (see bridgeSockets above).
        if (path === "/api/avatar-bridge") {
          const up = srv.upgrade(req, { data: { bridge: true } satisfies WsData });
          return up
            ? undefined
            : new Response("WebSocket upgrade failed.", { status: 400 });
        }

        const streamMatch = path.match(/^\/api\/cartridge\/([^/]+)\/stream$/);
        if (streamMatch) {
          const id = decodeURIComponent(streamMatch[1] ?? "");
          if (!(await cartridgeDir(id))) {
            return json({ error: "invalid cartridge" }, 400, origin);
          }
          const up = srv.upgrade(req, { data: { cartridge: id } satisfies WsData });
          return up
            ? undefined
            : new Response("WebSocket upgrade failed.", { status: 400 });
        }

        const stateMatch = path.match(/^\/api\/cartridge\/([^/]+)\/state$/);
        if (stateMatch) {
          const id = decodeURIComponent(stateMatch[1] ?? "");
          if (!(await cartridgeDir(id))) {
            return json({ error: "invalid cartridge" }, 400, origin);
          }
          if (req.method === "GET") {
            const c = await readCartridge(id);
            return json({ state: c?.state ?? null }, 200, origin);
          }
          if (req.method === "PUT" || req.method === "POST") {
            const body = (await req.json().catch(() => undefined)) as
              | { state?: unknown }
              | undefined;
            const state = body?.state ?? null;
            const ok = await writeCartridgeState(id, state);
            if (ok) broadcast(id, { type: "state", state });
            return json({ ok }, ok ? 200 : 500, origin);
          }
          return json({ error: "method" }, 405, origin);
        }

        const fileMatch = path.match(/^\/api\/cartridge\/([^/]+)\/file\/(.+)$/);
        if (fileMatch && req.method === "GET") {
          const id = decodeURIComponent(fileMatch[1] ?? "");
          const dir = await cartridgeDir(id);
          if (!dir) return json({ error: "invalid cartridge" }, 400, origin);
          const file = await safeCartridgeFile(
            dir,
            decodeURIComponent(fileMatch[2] ?? ""),
            "read",
          );
          if (!file) return new Response("Not found.", { status: 404 });
          try {
            const st = await stat(file);
            if (!st.isFile() || st.size > MAX_CARTRIDGE_FILE_BYTES) {
              return new Response("Not found.", { status: 404 });
            }
            const bytes = await readFile(file);
            return new Response(bytes, {
              headers: {
                "content-type": contentTypesSize(file),
                ...cors(origin),
              },
            });
          } catch {
            return new Response("Not found.", { status: 404 });
          }
        }

        const cartridgeMatch = path.match(/^\/api\/cartridge\/([^/]+)$/);
        if (cartridgeMatch) {
          const id = decodeURIComponent(cartridgeMatch[1] ?? "");
          if (req.method === "GET") {
            const c = await readCartridge(id);
            return c
              ? json(c, 200, origin)
              : json({ error: "no such cartridge" }, 404, origin);
          }
          if (req.method === "DELETE") {
            const ok = await deleteCartridge(id);
            return json({ ok }, ok ? 200 : 404, origin);
          }
          return json({ error: "method" }, 405, origin);
        }

        if (path === "/api" || path === "/api/") {
          return json(
            {
              sidecar: "interface-robot-sidecar",
              endpoints: [
                "GET /api/health",
                "GET|POST /api/cartridges",
                "GET|DELETE /api/cartridge/:id",
                "PUT /api/cartridge/:id/pin",
                "GET /api/cartridge/:id/file/*path",
                "GET|PUT /api/cartridge/:id/state",
                "WS /api/cartridge/:id/stream",
                "WS /api/avatar-bridge",
              ],
            },
            200,
            origin,
          );
        }
        // The avatar's respond endpoint (upgrades/avatar README): the
        // orb's direct-talk answer. The model call goes through the same
        // harness inference seam as the app, so keys stay server-side and
        // the avatar never gains tools or does work.
        if (path === "/api/avatar/respond" && req.method === "POST") {
          let request: ReturnType<typeof parseRespondRequest>;
          try {
            request = parseRespondRequest(await readJsonBody(req));
          } catch (err) {
            return json(
              { error: err instanceof Error ? err.message : "Bad request" },
              400,
              origin,
            );
          }
          const response = await handleAvatarRespond(request, {
            callModel: async ({ system, prompt }) =>
              createCtx().inference.complete(prompt, {
                schema: avatarReplySchema,
                system,
                timeout_secs: 30,
              }),
          });
          return json(response, 200, origin);
        }

        // The avatar's observe endpoint (observer design): the host
        // reports what happened; the orb reacts in one short line and
        // never works. Same inference seam, no tools.
        if (path === "/api/avatar/observe" && req.method === "POST") {
          let events: { type: string; summary: string }[];
          try {
            events = parseObservationEvents(await readJsonBody(req));
          } catch (err) {
            return json(
              { error: err instanceof Error ? err.message : "Bad request" },
              400,
              origin,
            );
          }
          try {
            const out = await createCtx().inference.complete(
              `Just observed on the user's screen:\n${events
                .map((e) => `- ${e.type}: ${e.summary}`)
                .join("\n")}\n\nReact in one short line as the orb. You did not do this work and must not answer the underlying request. Along with your line, send 1-2 EXPRESSION commands only (face, eyes, body feel, fx, glow — never chips, dock, canvas, chat, camera, skin, size, or position; those are stripped): ${AVATAR_OBSERVER_COMMANDS.join(", ")}.`,
              {
                schema: avatarReplySchema,
                system: OBSERVER_SYSTEM_PROMPT,
                timeout_secs: 20,
              },
            );
            const actions = sanitizeCommands(out.actions, { observer: true });
            const face = actions.find((a) => a.command === "face.set_emotion");
            return json(
              {
                reply: out.reply.trim().slice(0, 280),
                emotion: face?.params?.emotion ?? "curious",
                actions,
              },
              200,
              origin,
            );
          } catch {
            // A failed observer call is dropped (204), never an error
            // card: silence from a bystander is fine.
            return new Response(null, { status: 204, headers: cors(origin) });
          }
        }

        return json({ error: "not found" }, 404, origin);
      } catch (err) {
        // Containment: a bad cartridge payload or a race on its files
        // answers 500 for THIS request only; the sidecar keeps serving.
        return json(
          { error: err instanceof Error ? err.message : "sidecar error" },
          500,
          origin,
        );
      }
    },
    websocket: {
      open(ws) {
        if (ws.data.sessionId) {
          const { sessionId, ip } = ws.data;
          if (!isAllowedTerminalPeer(ip)) {
            ws.close(4403, "terminal sockets are loopback/own-device only");
            return;
          }
          const socket = ws as unknown as Parameters<
            NonNullable<typeof terminalHost.attach>
          >[1];
          void (async () => {
            try {
              let attached = terminalHost.attach?.(sessionId, socket);
              if (!attached && terminalHost.relaunch && !TERMINAL_SERVICE_OWNS_PTYS) {
                const relaunched = await terminalHost
                  .relaunch(sessionId)
                  .catch(() => false);
                if (relaunched) {
                  attached = terminalHost.attach?.(sessionId, socket);
                }
              }
              if (!attached) ws.close(4404, "unknown terminal session");
            } catch {
              // Containment: a throwing attach/relaunch loses this
              // socket only, never the sidecar (or the main app).
              try {
                ws.close(4404, "unknown terminal session");
              } catch {}
            }
          })();
          return;
        }
        if (ws.data.bridge) {
          bridgeSockets.add(ws);
          return;
        }
        const id = ws.data.cartridge;
        if (!id) return;
        let subs = subscribers.get(id);
        if (!subs) {
          subs = new Set();
          subscribers.set(id, subs);
        }
        subs.add(ws);
        void (async () => {
          try {
            const c = await readCartridge(id);
            ws.send(
              JSON.stringify({
                type: "sync",
                manifest: c?.manifest ?? null,
                slots: c?.slots ?? { html: "", css: "", js: "" },
                state: c?.state ?? null,
                files: c?.files ?? [],
              }),
            );
          } catch {}
        })();
      },
      message(ws, message) {
        if (ws.data.sessionId) {
          try {
            terminalHost.handleMessage?.(
              ws.data.sessionId,
              ws as unknown as Parameters<
                NonNullable<typeof terminalHost.handleMessage>
              >[1],
              message,
            );
          } catch {
            // Containment: one bad terminal frame never takes the
            // sidecar (or the main app sharing this process) down.
          }
          return;
        }
        if (ws.data.bridge) {
          // Relay verbatim to the other surfaces. Size-capped: the
          // bridge carries short lines and avatar specs, not files.
          const text = String(message);
          if (text.length > 200_000) return;
          for (const other of bridgeSockets) {
            if (other === ws) continue;
            try {
              other.send(text);
            } catch {
              bridgeSockets.delete(other);
            }
          }
          return;
        }
        const cartridge = ws.data.cartridge;
        if (!cartridge) return;
        // The state bridge: the cartridge view saves its state
        // through the socket; the write is atomic and jailed, and
        // every other view of the same cartridge gets the new state
        // echoed so two mounts never drift apart.
        try {
          const msg = JSON.parse(String(message)) as {
            type?: string;
            state?: unknown;
          };
          if (msg.type === "state") {
            const state = msg.state ?? null;
            // Containment: a failed state write (folder gone, fs
            // error) drops silently — an unhandled rejection here
            // would terminate the shared main+sidecar process.
            void writeCartridgeState(cartridge, state)
              .then((ok) => {
                if (ok) broadcast(cartridge, { type: "state", state }, ws);
              })
              .catch(() => {});
          }
        } catch {
          // malformed message: ignored, never fatal
        }
      },
      close(ws) {
        if (ws.data.sessionId) {
          try {
            terminalHost.detach?.(
              ws.data.sessionId,
              ws as unknown as Parameters<
                NonNullable<typeof terminalHost.detach>
              >[1],
            );
          } catch {}
          return;
        }
        if (ws.data.bridge) {
          bridgeSockets.delete(ws);
          return;
        }
        if (ws.data.cartridge) subscribers.get(ws.data.cartridge)?.delete(ws);
      },
    },
  });

  const poll = setInterval(() => {
    void scanCartridges().catch(() => {});
  }, 1000);
  (poll as unknown as { unref?: () => void }).unref?.();
  stopPoll = () => clearInterval(poll);

  return {
    port: server.port ?? PORT,
    stop: () => {
      stopPoll?.();
      for (const t of pending.values()) clearTimeout(t);
      pending.clear();
      try {
        server.stop(true);
      } catch {}
    },
  };
}
