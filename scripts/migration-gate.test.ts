// Migration gate: a copy started with IR_MIGRATE_ON_START=0 must not touch the
// shared schema, and the active copy must still migrate. Throwaway temp DB,
// blobs, cartridges and SUPERVISOR_DIR; the live app is never touched.

import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/migration-gate-test-";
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

interface Copy {
  proc: ReturnType<typeof Bun.spawn>;
  appPort: number;
  output: () => Promise<string>;
}

async function startCopy(
  dir: string,
  skipMigrations: boolean,
): Promise<Copy> {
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
    DATABASE_URL: `file:${join(dir, "app.db")}`,
    BLOB_DIR: join(dir, "blobs"),
    SIDECAR_DIR: join(dir, "cartridges"),
    TERMINAL_SERVICE_URL: "",
    TERMINAL_HOST: "",
    ...(skipMigrations ? { IR_MIGRATE_ON_START: "0" } : {}),
  });
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await healthy(`http://127.0.0.1:${appPort}/health`)) break;
    if (proc.exitCode !== null) break;
    await sleep(100);
  }
  return {
    proc,
    appPort,
    output: async () =>
      `${await new Response(proc.stdout).text()}${await new Response(proc.stderr).text()}`,
  };
}

async function stop(copy: Copy): Promise<string> {
  try {
    copy.proc.kill("SIGTERM");
  } catch {}
  await copy.proc.exited;
  return copy.output();
}

test("only the active copy migrates; a green copy skips with a clear log", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  await mkdir(join(dir, "run"), { recursive: true });
  const dbPath = join(dir, "app.db");
  const tables = () => {
    let db: Database;
    try {
      db = new Database(dbPath, { readonly: true });
    } catch {
      // No file at all: nothing opened the database.
      return [];
    }
    try {
      return (
        db
          .query("select name from sqlite_master where type = 'table'")
          .all() as Array<{ name: string }>
      ).map((t) => t.name);
    } finally {
      db.close();
    }
  };
  try {
    // Green/shadow copy: serves, but never migrates.
    const skipped = await startCopy(dir, true);
    expect(await healthy(`http://127.0.0.1:${skipped.appPort}/health`)).toBe(true);
    const skippedLog = await stop(skipped);
    expect(skippedLog).toContain(
      "migrations: skipped (IR_MIGRATE_ON_START=0; only the active copy migrates)",
    );
    expect(tables()).not.toContain("__drizzle_migrations");

    // Active copy: migrates as usual.
    const active = await startCopy(dir, false);
    expect(await healthy(`http://127.0.0.1:${active.appPort}/health`)).toBe(true);
    const activeLog = await stop(active);
    expect(activeLog).not.toContain("migrations: skipped");
    expect(tables()).toContain("__drizzle_migrations");
    expect(tables()).toContain("terminal_registry");
    expect(tables()).toContain("overlay_widgets");
    expect(tables()).toContain("push_subscriptions");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
