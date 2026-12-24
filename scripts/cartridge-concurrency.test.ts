// Cartridge registry cross-process concurrency: the sidecar, the main
// server's delegated import, and any future detached host all write
// registry.json through the on-disk file lock (wx + stale break +
// bounded wait). These tests spawn real worker processes against an
// isolated throwaway root and prove no update is lost, same-id races
// never tear, stale locks are taken over, and a wedged holder fails
// loudly instead of hanging.
//
//   SIDECAR_DIR=/tmp/opencode/cartridge-test bun test scripts/cartridge-concurrency.test.ts
//
// (CI sets SIDECAR_DIR for the whole suite; locally pass it or the
// workers still get the isolated root below via their own env.)

import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/cartridge-test-concurrency-";
async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.includes("cartridge-test")) {
    throw new Error(`Refusing to use "${dir}" as a cartridge test root.`);
  }
  return dir;
}

function workerScript(): string {
  return `
    import { writeCartridge } from ${JSON.stringify(join(repoRoot, "server/src/cartridge-store.ts"))};
    const mode = process.env.MODE!;
    const wid = process.env.WORKER_ID ?? "0";
    const rounds = Number(process.env.WRITES ?? "1");
    const slots = (html: string) => ({ html, css: "", js: "" });
    if (mode === "write-many") {
      for (let i = 0; i < rounds; i++) {
        await writeCartridge({
          title: \`W\${wid} Game \${i}\`,
          kind: "game",
          slots: slots(\`<div>w\${wid}-\${i}</div>\`),
          state: { writer: wid, round: i },
          pinned: true,
        });
      }
    } else if (mode === "write-parallel") {
      await Promise.all(
        Array.from({ length: rounds }, (_, i) =>
          writeCartridge({
            title: \`P\${wid} Game \${i}\`,
            kind: "game",
            slots: slots(\`<div>p\${wid}-\${i}</div>\`),
            pinned: true,
          }),
        ),
      );
    } else if (mode === "race-same") {
      for (let r = 0; r < rounds; r++) {
        await writeCartridge({
          id: "race-target",
          title: "Race Target",
          kind: "game",
          slots: slots(\`<div>writer-\${wid}</div>\`),
          state: { writer: wid, round: r },
        });
      }
    } else if (mode === "write-once") {
      await writeCartridge({
        title: "Lock Probe",
        kind: "game",
        slots: slots("<div>probe</div>"),
        pinned: true,
      });
    }
  `;
}

async function spawnWorker(
  dir: string,
  env: Record<string, string>,
): Promise<{ code: number; stderr: string }> {
  const proc = Bun.spawn({
    cmd: [process.execPath, join(dir, "worker.ts")],
    cwd: repoRoot,
    env: { ...process.env, SIDECAR_DIR: dir, ...env },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ]);
  return { code, stderr };
}

async function registryIds(dir: string): Promise<string[]> {
  const raw = await readFile(join(dir, "registry.json"), "utf8");
  const parsed = JSON.parse(raw) as { entries: { id: string }[] };
  return parsed.entries.map((e) => e.id);
}

async function folderIds(dir: string): Promise<string[]> {
  const { stat } = await import("node:fs/promises");
  const names = await readdir(dir);
  const dirs: string[] = [];
  for (const n of names) {
    if (n.startsWith(".")) continue;
    try {
      if ((await stat(join(dir, n))).isDirectory()) dirs.push(n);
    } catch {}
  }
  return dirs.sort();
}

async function setup(): Promise<string> {
  const dir = await tempRoot();
  await writeFile(join(dir, "worker.ts"), workerScript());
  return dir;
}

test("concurrent processes writing distinct cartridges lose nothing", async () => {
  const dir = await setup();
  try {
    const workers = await Promise.all(
      Array.from({ length: 4 }, (_, id) =>
        spawnWorker(dir, { MODE: "write-many", WORKER_ID: String(id), WRITES: "5" }),
      ),
    );
    expect(workers.map((w) => w.code)).toEqual([0, 0, 0, 0]);
    const expected: string[] = [];
    for (let w = 0; w < 4; w++) for (let i = 0; i < 5; i++) expected.push(`w${w}-game-${i}`);
    expect((await registryIds(dir)).sort()).toEqual(expected.sort());
    expect(await folderIds(dir)).toEqual(expected.sort());
    for (const id of expected) {
      const manifest = JSON.parse(
        await readFile(join(dir, id, "manifest.json"), "utf8"),
      ) as { title: string };
      expect(typeof manifest.title).toBe("string");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("same-process parallel writes serialize through the queue", async () => {
  const dir = await setup();
  try {
    const one = await spawnWorker(dir, {
      MODE: "write-parallel", WORKER_ID: "0", WRITES: "8",
    });
    expect(one.code).toBe(0);
    const expected = Array.from({ length: 8 }, (_, i) => `p0-game-${i}`).sort();
    expect((await registryIds(dir)).sort()).toEqual(expected);
    expect(await folderIds(dir)).toEqual(expected);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("same-id races across processes never tear slots against state", async () => {
  const dir = await setup();
  try {
    // Seed the target once so state/slots/manifest all exist.
    const seed = await spawnWorker(dir, { MODE: "write-once", WORKER_ID: "seed" });
    expect(seed.code).toBe(0);
    const racers = await Promise.all(
      Array.from({ length: 3 }, (_, id) =>
        spawnWorker(dir, { MODE: "race-same", WORKER_ID: String(id), WRITES: "4" }),
      ),
    );
    expect(racers.map((w) => w.code)).toEqual([0, 0, 0]);
    const html = await readFile(join(dir, "race-target", "index.html"), "utf8");
    const state = JSON.parse(
      await readFile(join(dir, "race-target", "state.json"), "utf8"),
    ) as { writer: string; round: number };
    const manifest = JSON.parse(
      await readFile(join(dir, "race-target", "manifest.json"), "utf8"),
    ) as { title: string };
    expect(manifest.title).toBe("Race Target");
    // Slots and state from ONE writer's call, never a torn mix.
    expect(html).toBe(`<div>writer-${state.writer}</div>`);
    expect(["0", "1", "2"]).toContain(state.writer);
    expect((await registryIds(dir)).filter((id) => id === "race-target")).toHaveLength(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("a stale registry lock is taken over instead of wedging writers", async () => {
  const dir = await setup();
  try {
    const lockPath = join(dir, ".registry.lock");
    await writeFile(lockPath, "999999\n");
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(lockPath, longAgo, longAgo);
    const started = Date.now();
    const w = await spawnWorker(dir, { MODE: "write-once", WORKER_ID: "0" });
    expect(w.code).toBe(0);
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(await folderIds(dir)).toContain("lock-probe");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("a wedged lock holder fails loudly within the bounded wait", async () => {
  const dir = await setup();
  let refresher: ReturnType<typeof setInterval> | undefined;
  try {
    // Simulate a live-but-stuck holder: lock file kept fresh so the
    // stale break never fires; the waiter must time out, not hang.
    const lockPath = join(dir, ".registry.lock");
    await writeFile(lockPath, "999999\n");
    refresher = setInterval(() => {
      const now = new Date();
      void utimes(lockPath, now, now).catch(() => {});
    }, 1000);
    const started = Date.now();
    const w = await spawnWorker(dir, { MODE: "write-once", WORKER_ID: "0" });
    const elapsed = Date.now() - started;
    expect(w.code).not.toBe(0);
    expect(w.stderr).toContain("registry is busy");
    expect(elapsed).toBeGreaterThanOrEqual(9_000);
    expect(elapsed).toBeLessThan(30_000);
    expect(await folderIds(dir)).not.toContain("lock-probe");
  } finally {
    if (refresher) clearInterval(refresher);
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
