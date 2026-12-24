// Cross-process registry lock: concurrent writers must not lose updates.
// Throwaway dirs and DBs under /tmp/opencode; the live app is never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/registry-lock-test-";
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

function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

test("concurrent processes never lose an update inside the lock", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  try {
    const counter = join(dir, "counter");
    const worker = join(dir, "worker.ts");
    await writeFile(
      worker,
      `
      import { withRegistryLock } from ${JSON.stringify(join(repoRoot, "server/src/registry-lock.ts"))};
      const file = process.env.COUNTER!;
      const runs = Number(process.env.RUNS);
      for (let i = 0; i < runs; i++) {
        await withRegistryLock(async () => {
          let n = 0;
          try { n = Number(await Bun.file(file).text()); } catch {}
          // Widen the race window between read and write on purpose.
          await Bun.sleep(5);
          await Bun.write(file, String(n + 1));
        });
      }
      `,
    );
    await writeFile(counter, "0");
    const runs = 15;
    const copies = 4;
    const workers = Array.from({ length: copies }, () =>
      Bun.spawn({
        cmd: [process.execPath, worker],
        cwd: repoRoot,
        env: {
          ...baseEnv(),
          DATABASE_URL: `file:${join(dir, "lock.db")}`,
          COUNTER: counter,
          RUNS: String(runs),
        },
        stdout: "ignore",
        stderr: "pipe",
      }),
    );
    const codes = await Promise.all(workers.map((w) => w.exited));
    expect(codes).toEqual(Array(copies).fill(0));
    expect(Number(await Bun.file(counter).text())).toBe(copies * runs);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("two server copies opening tabs at once keep every tab", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  await mkdir(join(dir, "blobs"), { recursive: true });
  await mkdir(join(dir, "cartridges"), { recursive: true });
  const dbPath = join(dir, "shared.db");
  const portA = freePort();
  const portB = freePort();
  const copies: Array<ReturnType<typeof Bun.spawn>> = [];
  const start = async (tag: string, port: number) => {
    const proc = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: {
        ...baseEnv(),
        PORT: String(port),
        SIDECAR_PORT: String(freePort()),
        HOST: "127.0.0.1",
        SUPERVISOR_DIR: join(dir, `run-${tag}`),
        DATABASE_URL: `file:${dbPath}`,
        BLOB_DIR: join(dir, "blobs"),
        SIDECAR_DIR: join(dir, "cartridges"),
        TERMINAL_SERVICE_URL: "",
        TERMINAL_HOST: "",
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    copies.push(proc);
    expect(await waitHealthy(`http://127.0.0.1:${port}/health`, 20_000)).toBe(true);
    return proc;
  };
  const post = (port: number, action: string, args: unknown) =>
    fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
  try {
    // Sequential starts: one copy migrates before the other shares the DB.
    await start("a", portA);
    await start("b", portB);

    // Four concurrent opens on each copy, all at the same time (max 8 tabs).
    const responses = await Promise.all([
      ...Array.from({ length: 4 }, (_, i) =>
        post(portA, "openTerminalSession", { title: `A${i}`, command: "shell" }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        post(portB, "openTerminalSession", { title: `B${i}`, command: "shell" }),
      ),
    ]);
    expect(responses.map((r) => r.status)).toEqual(Array(8).fill(200));

    const listed = (await (
      await post(portA, "listTerminalSessions", {})
    ).json()) as { sessions: Array<{ title: string }> };
    expect(listed.sessions).toHaveLength(8);
    expect(listed.sessions.map((s) => s.title).sort()).toEqual(
      ["A0", "A1", "A2", "A3", "B0", "B1", "B2", "B3"].sort(),
    );
  } finally {
    for (const proc of copies) {
      try {
        proc.kill("SIGTERM");
      } catch {}
      await proc.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("waiting on the lock never blocks the event loop", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const lockDb = `${join(dir, "app.db")}.terminal-registry.lock.db`;
  const marker = join(dir, "held");
  const holder = join(dir, "holder.ts");
  await writeFile(
    holder,
    `
    import { Database } from "bun:sqlite";
    import { writeFileSync } from "node:fs";
    const db = new Database(process.env.LOCK_DB!);
    db.exec("BEGIN IMMEDIATE");
    writeFileSync(process.env.MARKER!, "held");
    await Bun.sleep(4000);
    db.exec("ROLLBACK");
    db.close();
    `,
  );
  const prevUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${join(dir, "app.db")}`;
  const proc = Bun.spawn({
    cmd: [process.execPath, holder],
    env: { ...baseEnv(), LOCK_DB: lockDb, MARKER: marker },
    stdout: "ignore",
    stderr: "ignore",
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        if ((await Bun.file(marker).text()) === "held") break;
      } catch {}
      await sleep(50);
    }
    const { withRegistryLock } = await import("../server/src/registry-lock");
    let ticks = 0;
    timer = setInterval(() => {
      ticks += 1;
    }, 10);
    const started = Date.now();
    await withRegistryLock(async () => "ran");
    clearInterval(timer);
    timer = undefined;
    // The holder keeps the lock ~4s; a synchronous busy-wait would freeze
    // the interval entirely. Yielding retries let it tick hundreds of times.
    expect(Date.now() - started).toBeGreaterThanOrEqual(3000);
    expect(ticks).toBeGreaterThan(50);
  } finally {
    if (timer) clearInterval(timer);
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited.catch(() => {});
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
