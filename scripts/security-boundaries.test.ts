// Browser-guard boundaries: /blobs/ and POST /actions are behind the
// same Host/Origin guard (and /actions bodies are capped), and the
// sidecar pins a ts.net Origin to the Host it addressed.
// Throwaway server on scratch ports with a temp SQLite DB, blobs, cartridges,
// and SUPERVISOR_DIR; the live app and data/ are never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/security-boundaries-test-";

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(500) })).ok;
  } catch {
    return false;
  }
}

interface CallOptions {
  method?: string;
  /** Overrides the Host header (the addressed name). */
  host?: string;
  origin?: string;
  body?: string;
}

/** A raw HTTP call so the Host header can be set, as a proxy or a
 *  rebinding page would. */
function call(
  port: number,
  path: string,
  options: CallOptions = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { connection: "close" };
    if (options.host) headers.host = options.host;
    if (options.origin) headers.origin = options.origin;
    if (options.body) {
      headers["content-type"] = "application/json";
      headers["content-length"] = String(Buffer.byteLength(options.body));
    }
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: options.method ?? "GET",
        headers,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test("/blobs/ is guarded and a ts.net Origin must name its Host", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const app = freePort();
  const sidecar = freePort();
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(app),
      SIDECAR_PORT: String(sidecar),
      SUPERVISOR_DIR: join(dir, "run"),
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
      CANVAS_HEARTBEAT_MS: "200",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline) {
      up =
        (await healthy(`http://127.0.0.1:${app}/health`)) &&
        (await healthy(`http://127.0.0.1:${sidecar}/api/health`));
      if (up) break;
      await sleep(100);
    }
    expect(up).toBe(true);

    // A private capture sitting in the throwaway blob store.
    await mkdir(join(dir, "blobs", "region-crops"), { recursive: true });
    await writeFile(join(dir, "blobs", "region-crops", "1-x.jpg"), "JPEGDATA");
    const blobPath = "/blobs/region-crops/1-x.jpg";

    // The app's own origin still gets the image.
    const own = await call(app, blobPath, { host: `127.0.0.1:${app}` });
    expect(own.status).toBe(200);
    expect(own.body).toBe("JPEGDATA");
    // A foreign Host (a rebinding page's own name) is refused.
    const rebound = await call(app, blobPath, { host: `attacker.example:${app}` });
    expect(rebound.status).toBe(403);

    // The sidecar: a tailnet Origin from a page on ANOTHER ts.net host is
    // refused even though the request reached loopback.
    const create = (host: string, origin: string, title: string) =>
      call(sidecar, "/api/cartridges", {
        method: "POST",
        host,
        origin,
        body: JSON.stringify({ title, slots: { html: "<p>x</p>" } }),
      });

    const foreign = await create(
      `127.0.0.1:${sidecar}`,
      "https://attacker.tailnet.ts.net",
      "Foreign",
    );
    expect(foreign.status).toBe(403);
    const list = await call(sidecar, "/api/cartridges", {
      host: `127.0.0.1:${sidecar}`,
    });
    expect(list.body).not.toContain("Foreign");

    // The app's own localhost origin still works...
    const local = await create(
      `127.0.0.1:${sidecar}`,
      `http://127.0.0.1:${app}`,
      "Local",
    );
    expect(local.status).toBe(200);
    // ...and the Serve door works when the origin names the Host.
    const pinned = await create(
      `attacker.tailnet.ts.net:${sidecar}`,
      "https://attacker.tailnet.ts.net",
      "Pinned",
    );
    expect(pinned.status).toBe(200);

    // Through the app's /sidecar proxy the Host is forwarded verbatim, so a
    // tailnet Origin that names it still works: the proxy must never
    // rewrite Host to loopback.
    const viaProxy = await call(app, "/sidecar/api/cartridges", {
      method: "POST",
      host: `foo.ts.net:${app}`,
      origin: "https://foo.ts.net",
      body: JSON.stringify({ title: "ViaProxy", slots: { html: "<p>x</p>" } }),
    });
    expect(viaProxy.status).toBe(200);

    // The actions endpoint itself: a foreign Origin or Host is refused
    // before any action runs; the app's own origin (and origin-less
    // loopback clients like curl) still work.
    const act = (host: string, origin?: string) =>
      call(app, "/actions", {
        method: "POST",
        host,
        origin,
        body: JSON.stringify({ action: "listDockWindows", args: { limit: 1 } }),
      });
    expect((await act(`127.0.0.1:${app}`, "https://evil.example")).status).toBe(403);
    expect((await act(`attacker.example:${app}`)).status).toBe(403);
    expect((await act(`127.0.0.1:${app}`, `http://127.0.0.1:${app}`)).status).toBe(200);
    expect((await act(`127.0.0.1:${app}`)).status).toBe(200);

    // Body cap: over ACTION_BODY_MAX_BYTES (32MiB) is 413 before schema
    // validation; just under it reaches validation (400, not 413).
    const pad = (n: number) =>
      JSON.stringify({
        action: "listDockWindows",
        args: { limit: 1, pad: "x".repeat(n) },
      });
    const over = await call(app, "/actions", {
      method: "POST",
      host: `127.0.0.1:${app}`,
      body: pad(32 * 1024 * 1024),
    });
    expect(over.status).toBe(413);
    const under = await call(app, "/actions", {
      method: "POST",
      host: `127.0.0.1:${app}`,
      body: pad(1024 * 1024),
    });
    expect(under.status).not.toBe(413);

    // Canvas SSE heartbeat: the stream opens with the ready canvas
    // event and beats on the configured cadence (200ms in this spawn),
    // so clients can tell a live-but-idle stream from a half-open one.
    const heard = await new Promise<string>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: app,
          path: "/events/canvas",
          headers: { host: `127.0.0.1:${app}`, connection: "close" },
        },
        (res) => {
          let buf = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => {
            buf += chunk;
            if (buf.includes("event: heartbeat")) {
              req.destroy();
              resolve(buf);
            }
          });
          res.on("end", () => resolve(buf));
        },
      );
      req.on("error", reject);
      req.end();
      setTimeout(() => reject(new Error("no heartbeat within 5s")), 5000).unref?.();
    });
    expect(heard).toContain("event: canvas");
    expect(heard).toContain("event: heartbeat");
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
