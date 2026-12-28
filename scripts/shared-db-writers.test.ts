// Shared database with two copies: WAL plus a busy timeout means a second
// writer waits for the lock instead of failing with SQLITE_BUSY. Throwaway
// DB under /tmp/opencode; the live data/app.db is never touched.

import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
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

// The removed shadow-check's core guarantee, as a regression test:
// a second REAL copy (own SUPERVISOR_DIR, scratch ports, migration
// gate closed, no live terminal/brain reach) runs concurrently on
// the SHARED database and blob dir, writes through both, and stops
// — while the active copy's supervisor records stay byte-identical
// and its health never breaks. (Isolation/flip traffic itself is
// covered stronger by deploy.test/front-door.test; the migration
// gate by migration-gate.test; lock-waiting by the test above.)
test(
  "second real copy writes shared DB+blobs while active serves; active records untouched",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    const dbPath = join(dir, "app.db");
    const blobDir = join(dir, "blobs");
    const runA = join(dir, "run-a");
    const runB = join(dir, "run-b");
    await mkdir(runA, { recursive: true });
    await mkdir(runB, { recursive: true });
    await mkdir(blobDir, { recursive: true });
    await mkdir(join(dir, "cartridges"), { recursive: true });

    const envFor = (
      appPort: number,
      sidecarPort: number,
      runDir: string,
      migrate: boolean,
    ): Record<string, string> => {
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined) env[key] = value;
      }
      Object.assign(env, {
        PORT: String(appPort),
        SIDECAR_PORT: String(sidecarPort),
        HOST: "127.0.0.1",
        SUPERVISOR_DIR: runDir,
        DATABASE_URL: `file:${dbPath}`,
        BLOB_DIR: blobDir,
        SIDECAR_DIR: join(dir, "cartridges"),
        // Never reach the live terminal or brain from the second copy.
        TERMINAL_SERVICE_URL: "",
        TERMINAL_HOST: "",
        IR_MIGRATE_ON_START: migrate ? "1" : "0",
      });
      return env;
    };
    const snapshotTopLevel = async (
      d: string,
    ): Promise<Record<string, string>> => {
      const out: Record<string, string> = {};
      for (const entry of await readdir(d, { withFileTypes: true })) {
        if (entry.isFile()) {
          out[entry.name] = await readFile(join(d, entry.name), "utf8");
        }
      }
      return out;
    };
    const waitDown = async (url: string, timeoutMs: number) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (!(await healthy(url))) return true;
        await sleep(150);
      }
      return !(await healthy(url));
    };

    const activeApp = freePort();
    const activeSidecar = freePort();
    const secondApp = freePort();
    const secondSidecar = freePort();
    const active = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: envFor(activeApp, activeSidecar, runA, true),
      stdout: "ignore",
      stderr: "ignore",
    });
    let second: ReturnType<typeof Bun.spawn> | undefined;
    try {
      expect(
        await waitHealthy(`http://127.0.0.1:${activeApp}/health`, 20_000),
      ).toBe(true);
      // The active copy's own pidfile exists before we snapshot it.
      for (let i = 0; i < 50; i++) {
        try {
          await stat(join(runA, "main.json"));
          break;
        } catch {
          await sleep(100);
        }
      }
      const before = await snapshotTopLevel(runA);

      second = Bun.spawn({
        cmd: [process.execPath, "server/src/server.ts"],
        cwd: repoRoot,
        env: envFor(secondApp, secondSidecar, runB, false),
        stdout: "ignore",
        stderr: "ignore",
      });
      // Both real copies healthy at once on the shared data.
      expect(
        await waitHealthy(`http://127.0.0.1:${secondApp}/health`, 20_000),
      ).toBe(true);
      expect(
        await waitHealthy(
          `http://127.0.0.1:${secondSidecar}/api/health`,
          20_000,
        ),
      ).toBe(true);
      expect(await healthy(`http://127.0.0.1:${activeApp}/health`)).toBe(true);

      // Shared DB write THROUGH the second copy lands for both.
      const write = await fetch(`http://127.0.0.1:${secondApp}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "setApprovalGates",
          args: { enabled: false },
        }),
      });
      expect(write.status).toBe(200);
      const check = new Database(dbPath, { readonly: true });
      expect(
        check.query("select enabled from approval_gate_state where id = 1").get(),
      ).toEqual({ enabled: 0 });
      check.close();

      // Blob write THROUGH the second copy's actual server/blob
      // path (saveLookCapture stores into the shared blob store with
      // no inference pass), then read back THROUGH THE ACTIVE copy:
      // one shared store, whichever copy wrote. No direct directory
      // write counts as proof here.
      const jpegB64 =
        "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAQABADAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==";
      const captureRes = await fetch(`http://127.0.0.1:${secondApp}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "saveLookCapture",
          args: {
            imageBase64: jpegB64,
            mimeType: "image/jpeg",
            label: "second-copy blob probe",
            note: "shared blob store proof via the second server",
          },
        }),
      });
      expect(captureRes.status).toBe(200);
      const captured = (await captureRes.json()) as {
        imageUrl?: string;
        data?: { imageUrl?: string };
      };
      const imageUrl = captured.imageUrl ?? captured.data?.imageUrl;
      expect(typeof imageUrl).toBe("string");
      const viaActive = await fetch(
        `http://127.0.0.1:${activeApp}/${(imageUrl as string).replace(/^\.?\//, "")}`,
      );
      expect(viaActive.status).toBe(200);
      const bytes = Buffer.from(await viaActive.arrayBuffer());
      expect(bytes.equals(Buffer.from(jpegB64, "base64"))).toBe(true);

      // Stop the second copy by its own PID; the active copy must be
      // undisturbed: same health, byte-identical supervisor records.
      second.kill("SIGTERM");
      await second.exited;
      expect(
        await waitDown(`http://127.0.0.1:${secondApp}/health`, 10_000),
      ).toBe(true);
      expect(await snapshotTopLevel(runA)).toEqual(before);
      expect(await healthy(`http://127.0.0.1:${activeApp}/health`)).toBe(true);
    } finally {
      try {
        second?.kill("SIGTERM");
      } catch {}
      try {
        active.kill("SIGTERM");
      } catch {}
      await active.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
