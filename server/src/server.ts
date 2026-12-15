// Standalone server entry: serves the built client, the 26 actions at
// `POST /actions`, and blob files at `GET /blobs/*`.
//
// Run from the repo root: `bun run start` (after `bun run build`).
// Migrations replay automatically on start (idempotent).

import { Actions } from "./actions";
import { getBlobStore } from "./blobs";
import { createCtx } from "./ctx";
import { migrateDb } from "./db";
import { listCapabilityPermissions, replyCapabilityPermission } from "./capabilities";
import { capabilityRequest, withCapabilities } from "./capability-routing";
import {
  attachTerminal,
  detachTerminal,
  killAllTerminals,
  terminalClientFrame,
} from "./actions/terminal-host";
import { loadTerminalRegistry } from "./actions/terminal";
import { z } from "zod";

const PORT = Number(process.env.PORT ?? 3000);
const CLIENT_DIR = "./client/dist";
const CAPABILITIES = process.env.OPENCODE_CAPABILITIES === "1" && process.env.LLM_PROVIDER === "opencode";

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
    const request = CAPABILITIES ? capabilityRequest(name, parsedArgs.data) : undefined;
    const ctx = request ? await withCapabilities(createCtx(), request, req.signal) : createCtx();
    result = await definition.handler(ctx, parsedArgs.data as never);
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

type TerminalWsData = {
  id: string;
  loopback: boolean;
  sub?: { send(data: string | Uint8Array): void };
};
const server = Bun.serve<TerminalWsData>({
  port: PORT,
  hostname: process.env.LLM_PROVIDER === "opencode" ? "127.0.0.1" : undefined,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (CAPABILITIES && url.pathname === "/harness/capabilities.js" && req.method === "GET") {
      return new Response(Bun.file("./server/src/capability-approval.js"), {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      });
    }
    if (CAPABILITIES && url.pathname === "/harness/permissions" && req.method === "GET") {
      return Response.json(await listCapabilityPermissions());
    }
    if (CAPABILITIES && url.pathname === "/harness/permissions/reply" && req.method === "POST") {
      if (req.headers.get("origin") !== url.origin) return new Response("Forbidden", { status: 403 });
      const body = z.object({
        sessionID: z.string(),
        requestID: z.string(),
        decision: z.enum(["once", "reject"]),
      }).safeParse(await req.json().catch(() => null));
      if (!body.success) return new Response("Invalid request", { status: 400 });
      try {
        await replyCapabilityPermission(body.data.sessionID, body.data.requestID, body.data.decision);
        return Response.json({ ok: true });
      } catch {
        return new Response("Approval request is no longer active", { status: 404 });
      }
    }
    if (url.pathname.startsWith("/terminal/")) {
      const id = decodeURIComponent(url.pathname.slice("/terminal/".length));
      const ip = srv.requestIP(req)?.address ?? "";
      const loopback =
        ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
      const upgraded = srv.upgrade(req, {
        data: { id, loopback },
      });
      if (upgraded) return undefined;
      return new Response("WebSocket upgrade required", { status: 426 });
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
    if (CAPABILITIES && rel === "/index.html") {
      const html = await Bun.file(`${CLIENT_DIR}/index.html`).text();
      return new Response(html.replace("</body>", '<script src="/harness/capabilities.js"></script></body>'), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    const file = Bun.file(`${CLIENT_DIR}${rel}`);
    if (await file.exists()) return new Response(file);
    return new Response(Bun.file(`${CLIENT_DIR}/index.html`));
  },
  websocket: {
    async open(ws) {
      const { id, loopback } = ws.data;
      if (!loopback) {
        ws.close(4403, "Terminal is localhost only");
        return;
      }
      const sub = {
        send(data: string | Uint8Array) {
          ws.send(data);
        },
      };
      ws.data.sub = sub;
      const ctx = createCtx();
      const ok = await attachTerminal(
        id,
        sub,
        async () => {
          const doc = await loadTerminalRegistry(ctx);
          return doc.sessions.find((s) => s.id === id) ?? null;
        },
        ctx,
      );
      if (!ok) ws.close(4404, "Unknown terminal session");
    },
    message(ws, message) {
      const { id, sub } = ws.data;
      if (sub && typeof message === "string") {
        terminalClientFrame(id, message, sub);
      }
    },
    close(ws) {
      const { id, sub } = ws.data;
      if (sub) detachTerminal(id, sub);
    },
  },
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    killAllTerminals();
    process.exit(0);
  });
}

console.log(
  `Interface Robot listening on http://localhost:${server.port} ` +
    `(client: ${CLIENT_DIR}, actions: POST /actions, blobs: GET /blobs/*)`,
);
