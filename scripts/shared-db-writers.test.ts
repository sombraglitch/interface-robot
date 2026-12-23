// Shared database with two copies: WAL plus a busy timeout means a second
// writer waits for the lock instead of failing with SQLITE_BUSY. Throwaway
// DB under /tmp/opencode; the live data/app.db is never touched.

import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/shared-db-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(500) })).ok;
  } catch {
    return false;
  }
}

async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthy(url)) return true;
    await sleep(100);
  }
  return false;
}

test(
  "shared DB runs WAL with a busy timeout: a second writer waits",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    await mkdir(join(dir, "run"), { recursive: true });
    const dbPath = join(dir, "app.db");
    const appPort = freePort();
    const sidecarPort = freePort();
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) env[key] = value;
    }
    Object.assign(env, {
      PORT: String(appPort),
      SIDECAR_PORT: String(sidecarPort),
      HOST: "127.0.0.1",
      SUPERVISOR_DIR: join(dir, "run"),
      DATABASE_URL: `file:${dbPath}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      TERMINAL_HOST: "",
    });
    const server = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env,
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      expect(
        await waitHealthy(`http://127.0.0.1:${appPort}/health`, 20_000),
      ).toBe(true);

      // WAL is on for the shared file.
      const probe = new Database(dbPath, { readonly: true });
      expect(probe.query("PRAGMA journal_mode").get()).toEqual({
        journal_mode: "wal",
      });
      probe.close();

      // Another process holds the write lock for a while; the app's write
      // must wait on the busy timeout instead of failing with SQLITE_BUSY.
      const held = join(dir, "held");
      const holder = Bun.spawn({
        cmd: [
          process.execPath,
          "-e",
          `
          import { Database } from "bun:sqlite";
          import { writeFileSync } from "node:fs";
          const db = new Database(process.env.PROBE_DB);
          db.exec("PRAGMA busy_timeout = 5000");
          db.exec("BEGIN IMMEDIATE");
          writeFileSync(process.env.PROBE_MARK, "held");
          await Bun.sleep(600);
          db.exec("COMMIT");
          db.close();
          `,
        ],
        env: { ...process.env, PROBE_DB: dbPath, PROBE_MARK: held },
        stdout: "ignore",
        stderr: "pipe",
      });
      for (let i = 0; i < 100; i++) {
        try {
          await stat(held);
          break;
        } catch {
          await sleep(20);
        }
      }

      const started = Date.now();
      const res = await fetch(`http://127.0.0.1:${appPort}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "setApprovalGates",
          args: { enabled: true },
        }),
      });
      const elapsed = Date.now() - started;
      expect(res.status).toBe(200);
      // It waited for the holder's lock instead of failing fast.
      expect(elapsed).toBeGreaterThan(200);
      await holder.exited;

      const check = new Database(dbPath, { readonly: true });
      expect(
        check.query("select enabled from approval_gate_state where id = 1").get(),
      ).toEqual({ enabled: 1 });
      check.close();
    } finally {
      try {
        server.kill("SIGTERM");
      } catch {}
      await server.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
