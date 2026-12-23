// Shadow-copy proof against a throwaway "blue": a temp SQLite DB, temp
// blobs, and a temp SUPERVISOR_DIR. The live app is never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/shadow-check-test-";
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
    const res = await fetch(url, { signal: AbortSignal.timeout(500) });
    return res.ok;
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
  "a shadow copy starts beside blue, writes shared data, and leaves blue untouched",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    const dbDir = join(dir, "db");
    const blobDir = join(dir, "blobs");
    const blueRun = join(dir, "run");
    await mkdir(dbDir, { recursive: true });
    await mkdir(blobDir, { recursive: true });
    await mkdir(blueRun, { recursive: true });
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
      SUPERVISOR_DIR: blueRun,
      DATABASE_URL: `file:${join(dbDir, "app.db")}`,
      BLOB_DIR: blobDir,
      TERMINAL_SERVICE_URL: "",
      TERMINAL_HOST: "",
    });

    const blue = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env,
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      expect(await waitHealthy(`http://127.0.0.1:${appPort}/health`, 20_000)).toBe(true);
      expect(await waitHealthy(`http://127.0.0.1:${sidecarPort}/api/health`, 20_000)).toBe(true);
      const blueRecord = await readFile(join(blueRun, "main.json"), "utf8");

      const check = Bun.spawn({
        cmd: [process.execPath, "scripts/shadow-check.ts"],
        cwd: repoRoot,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(check.stdout).text(),
        new Response(check.stderr).text(),
        check.exited,
      ]);
      expect(err).not.toContain("refusing");
      expect(out).toContain("db ok");
      expect(out).toContain("blob ok");
      expect(out).toContain("blue-record untouched");
      expect(out).toContain("blue-health ok");
      expect(code).toBe(0);

      // Blue still serves, its record is byte-identical, and the shadow's
      // own supervisor dir is gone.
      expect((await fetch(`http://127.0.0.1:${appPort}/health`)).status).toBe(200);
      expect(await readFile(join(blueRun, "main.json"), "utf8")).toBe(blueRecord);
      await expect(readFile(join(blueRun, "shadow", "main.json"))).rejects.toThrow();
    } finally {
      try {
        blue.kill("SIGTERM");
      } catch {}
      await blue.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
