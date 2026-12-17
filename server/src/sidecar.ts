// The sidecar server (roadmap Phase 1, docs/roadmap.md): one small
// isolated server beside the main app that hosts all the little apps
// (cartridges) in a SINGLE shared process. Isolation is by folder +
// state, never by process: each cartridge is a jailed folder under
// SIDECAR_DIR, served, file-watched (hot-swap), with its state bridge.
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

import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { ServerWebSocket } from "bun";

const PORT = Number(process.env.SIDECAR_PORT ?? 3002);
const ROOT = resolve(process.env.SIDECAR_DIR ?? "data/cartridges");
const APP_ORIGINS = new Set([
  "http://127.0.0.1:3000",
  "http://localhost:3000",
]);
const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const MAX_FILE_BYTES = 1_000_000;
const SLOT_FILES = ["slots.html", "slots.css", "slots.js"] as const;

/** The environment for anything the sidecar ever spawns on a
 *  cartridge's behalf: the server's own env minus every key-shaped
 *  variable (API_KEY / SECRET / TOKEN / PASSWORD) — the same scrub the
 *  terminal PTY host applies. No spawn exists in Phase 1 (cartridges
 *  are static + state); this is the standing contract for Phase 2's
 *  optional backends. */
export function scrubbedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/(API_KEY|SECRET|TOKEN|PASSWORD)/i.test(key)) continue;
    env[key] = value;
  }
  return env;
}

type WsData = { cartridge: string };
type Subscriber = ServerWebSocket<WsData>;

const subscribers = new Map<string, Set<Subscriber>>();
const lastSeen = new Map<string, Map<string, string>>();
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function notify(cartridge: string, file: string) {
  const subs = subscribers.get(cartridge);
  if (!subs || subs.size === 0) return;
  const msg = JSON.stringify({ type: "changed", file });
  for (const ws of [...subs]) {
    try {
      ws.send(msg);
    } catch {
      subs.delete(ws);
    }
  }
}

/** Cartridge id → directory, jailed under ROOT (or null when the id
 *  is malformed or escapes the root). */
function cartridgeDir(id: string): string | null {
  if (!ID_RE.test(id)) return null;
  const dir = resolve(ROOT, id);
  return dir.startsWith(ROOT + sep) ? dir : null;
}

/** A path inside a cartridge folder, jailed (or null when it escapes). */
function jailedFile(dir: string, rel: string): string | null {
  const clean = rel.replace(/^\/+/, "");
  if (!clean || clean.includes("\0")) return null;
  const file = resolve(dir, clean);
  return file.startsWith(dir + sep) ? file : null;
}

async function listCartridges(): Promise<
  { id: string; files: string[]; modified: number }[]
> {
  let entries;
  try {
    entries = await readdir(ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: { id: string; files: string[]; modified: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const dir = join(ROOT, entry.name);
    let files: string[] = [];
    let modified = 0;
    try {
      files = (await readdir(dir)).filter((f) => !f.startsWith(".")).sort();
      const st = await stat(dir);
      modified = st.mtimeMs;
    } catch {}
    out.push({ id: entry.name, files, modified });
  }
  return out;
}

async function readCartridge(id: string): Promise<{
  id: string;
  slots: { html: string; css: string; js: string };
  state: unknown;
  files: string[];
} | null> {
  const dir = cartridgeDir(id);
  if (!dir) return null;
  try {
    const st = await stat(dir);
    if (!st.isDirectory()) return null;
  } catch {
    return null;
  }
  const read = async (name: string) => {
    try {
      const file = join(dir, name);
      const st = await stat(file);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) return "";
      return await readFile(file, "utf8");
    } catch {
      return "";
    }
  };
  let state: unknown = null;
  try {
    state = JSON.parse(await read("state.json"));
  } catch {
    state = null;
  }
  let files: string[] = [];
  try {
    files = (await readdir(dir)).filter((f) => !f.startsWith(".")).sort();
  } catch {}
  return {
    id,
    slots: {
      html: await read("slots.html"),
      css: await read("slots.css"),
      js: await read("slots.js"),
    },
    state,
    files,
  };
}

/** Atomic state write: temp file in the same folder, then rename. */
async function writeState(id: string, state: unknown): Promise<boolean> {
  const dir = cartridgeDir(id);
  if (!dir) return false;
  try {
    const st = await stat(dir);
    if (!st.isDirectory()) return false;
    const text = JSON.stringify(state ?? null).slice(0, MAX_FILE_BYTES);
    const tmp = join(dir, `.state.${process.pid}.${Date.now()}.tmp`);
    await writeFile(tmp, text, "utf8");
    await rename(tmp, join(dir, "state.json"));
    return true;
  } catch {
    return false;
  }
}

function cors(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    vary: "origin",
  };
  if (origin && APP_ORIGINS.has(origin)) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "GET, PUT, POST, OPTIONS";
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

/** Scan every cartridge folder's slot files (+ state) for changes.
 *  A 1s mtime poll is the reliable path (recursive fs.watch misses
 *  new folders in proot); each cartridge is handled in its own try
 *  so one bad folder can never break the scan. */
async function scanCartridges() {
  for (const c of await listCartridges()) {
    try {
      const dir = join(ROOT, c.id);
      const stamps = new Map<string, string>();
      for (const file of [...SLOT_FILES, "state.json"]) {
        try {
          const st = await stat(join(dir, file));
          stamps.set(file, `${st.mtimeMs}:${st.size}`);
        } catch {}
      }
      const prev = lastSeen.get(c.id);
      lastSeen.set(c.id, stamps);
      if (!prev) continue; // first sighting seeds the baseline
      for (const [file, stamp] of stamps) {
        if (file === "state.json") continue; // our own writes
        if (prev.get(file) !== stamp) {
          const existing = pending.get(c.id);
          if (existing) clearTimeout(existing);
          pending.set(
            c.id,
            setTimeout(() => {
              pending.delete(c.id);
              try {
                notify(c.id, file);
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
  await mkdir(ROOT, { recursive: true });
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
        if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
          return new Response("Forbidden.", { status: 403 });
        }
        if (origin && !APP_ORIGINS.has(origin)) {
          return new Response("Forbidden.", { status: 403 });
        }
        if (req.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: cors(origin) });
        }

        if (path === "/api/health") {
          return json(
            {
              ok: true,
              cartridges: (await listCartridges()).map((c) => c.id),
              uptime: Math.round(process.uptime()),
            },
            200,
            origin,
          );
        }
        if (path === "/api/cartridges" && req.method === "GET") {
          return json({ cartridges: await listCartridges() }, 200, origin);
        }

        const streamMatch = path.match(/^\/api\/cartridge\/([^/]+)\/stream$/);
        if (streamMatch) {
          const id = decodeURIComponent(streamMatch[1] ?? "");
          if (!cartridgeDir(id)) {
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
          if (!cartridgeDir(id)) {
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
            const ok = await writeState(id, body?.state ?? null);
            return json({ ok }, ok ? 200 : 500, origin);
          }
          return json({ error: "method" }, 405, origin);
        }

        const fileMatch = path.match(/^\/api\/cartridge\/([^/]+)\/file\/(.+)$/);
        if (fileMatch && req.method === "GET") {
          const id = decodeURIComponent(fileMatch[1] ?? "");
          const dir = cartridgeDir(id);
          if (!dir) return json({ error: "invalid cartridge" }, 400, origin);
          const file = jailedFile(dir, decodeURIComponent(fileMatch[2] ?? ""));
          if (!file) return new Response("Not found.", { status: 404 });
          try {
            const st = await stat(file);
            if (!st.isFile() || st.size > MAX_FILE_BYTES) {
              return new Response("Not found.", { status: 404 });
            }
            const bytes = await readFile(file);
            const type = file.endsWith(".css")
              ? "text/css"
              : file.endsWith(".js")
                ? "text/javascript"
                : file.endsWith(".json")
                  ? "application/json"
                  : file.endsWith(".png")
                    ? "image/png"
                    : file.endsWith(".jpg") || file.endsWith(".jpeg")
                      ? "image/jpeg"
                      : "text/html; charset=utf-8";
            return new Response(bytes, {
              headers: { "content-type": type, ...cors(origin) },
            });
          } catch {
            return new Response("Not found.", { status: 404 });
          }
        }

        const cartridgeMatch = path.match(/^\/api\/cartridge\/([^/]+)$/);
        if (cartridgeMatch && req.method === "GET") {
          const id = decodeURIComponent(cartridgeMatch[1] ?? "");
          const c = await readCartridge(id);
          return c
            ? json(c, 200, origin)
            : json({ error: "no such cartridge" }, 404, origin);
        }

        if (path === "/api" || path === "/api/") {
          return json(
            {
              sidecar: "interface-robot-sidecar",
              endpoints: [
                "GET /api/health",
                "GET /api/cartridges",
                "GET /api/cartridge/:id",
                "GET /api/cartridge/:id/file/*path",
                "GET|PUT /api/cartridge/:id/state",
                "WS /api/cartridge/:id/stream",
              ],
            },
            200,
            origin,
          );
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
        const id = ws.data.cartridge;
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
                slots: c?.slots ?? { html: "", css: "", js: "" },
                state: c?.state ?? null,
                files: c?.files ?? [],
              }),
            );
          } catch {}
        })();
      },
      message(ws, message) {
        // The state bridge: the cartridge view saves its state
        // through the socket; the write is atomic and jailed.
        try {
          const msg = JSON.parse(String(message)) as {
            type?: string;
            state?: unknown;
          };
          if (msg.type === "state") {
            void writeState(ws.data.cartridge, msg.state ?? null);
          }
        } catch {
          // malformed message: ignored, never fatal
        }
      },
      close(ws) {
        subscribers.get(ws.data.cartridge)?.delete(ws);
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

/** Test-only convenience: remove a cartridge's temp leftovers. */
export async function cleanupTmp(dir: string) {
  try {
    for (const f of await readdir(dir)) {
      if (f.startsWith(".state.") && f.endsWith(".tmp")) {
        await unlink(join(dir, f)).catch(() => {});
      }
    }
  } catch {}
}
