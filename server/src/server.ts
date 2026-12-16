// Standalone server entry: serves the built client, the 26 actions at
// `POST /actions`, and blob files at `GET /blobs/*`.
//
// Run from the repo root: `bun run start` (after `bun run build`).
// Migrations replay automatically on start (idempotent).

import { networkInterfaces } from "node:os";
import { Actions } from "./actions";
import { terminalHost } from "./actions/terminal-host";
import { getBlobStore } from "./blobs";
import { createCtx } from "./ctx";
import { migrateDb } from "./db";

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

type TerminalWsData = { sessionId: string; ip?: string };

const server: ReturnType<typeof Bun.serve> = Bun.serve({
  port: PORT,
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
    if (url.pathname.startsWith("/terminal/")) {
      const sessionId = decodeURIComponent(url.pathname.slice("/terminal/".length));
      const peerIp = server.requestIP(req)?.address;
      const upgraded = server.upgrade(req, {
        data: { sessionId, ip: peerIp } satisfies TerminalWsData,
      });
      return upgraded
        ? undefined
        : new Response("WebSocket upgrade failed.", { status: 400 });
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
    // Static client: exact file when it exists, else the app shell.
    const rel = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = Bun.file(`${CLIENT_DIR}${rel}`);
    if (await file.exists()) return new Response(file);
    return new Response(Bun.file(`${CLIENT_DIR}/index.html`));
  },
});

// No orphan shells: terminal sessions die with the server.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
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
