// Cross-process deploy lock: concurrent holders serialize, a waiter past
// its budget gets DeployBusyError, and a killed holder's lock is released
// by the kernel. Throwaway dirs under /tmp/opencode; no live state touched.

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const LOCK_MODULE = join(repoRoot, "scripts/deploy-lock.ts");
const TEST_PREFIX = "/tmp/opencode/deploy-lock-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  return dir;
}

function spawnWorker(
  script: string,
  env: Record<string, string>,
): ReturnType<typeof Bun.spawn> {
  return Bun.spawn({
    cmd: [process.execPath, script],
    cwd: repoRoot,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function output(proc: ReturnType<typeof Bun.spawn>): Promise<string> {
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return `${stdout}${stderr}`;
}

async function waitForFile(path: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await readFile(path, "utf8");
      return true;
    } catch {
      await sleep(50);
    }
  }
  return false;
}

test("concurrent processes serialize inside the deploy lock", async () => {
  const dir = await tempDir();
  try {
    const counter = join(dir, "counter");
    const worker = join(dir, "worker.ts");
    await writeFile(
      worker,
      `
      import { withDeployLock } from ${JSON.stringify(LOCK_MODULE)};
      const file = process.env.COUNTER!;
      const runs = Number(process.env.RUNS);
      for (let i = 0; i < runs; i++) {
        await withDeployLock(async () => {
          let n = 0;
          try { n = Number(await Bun.file(file).text()); } catch {}
          // Widen the race window between read and write on purpose.
          await Bun.sleep(5);
          await Bun.write(file, String(n + 1));
        }, { root: process.env.DEPLOY_ROOT!, waitMs: 30_000 });
      }
      `,
    );
    await writeFile(counter, "0");
    const runs = 10;
    const copies = 3;
    const workers = Array.from({ length: copies }, () =>
      spawnWorker(worker, {
        DEPLOY_ROOT: join(dir, "run"),
        COUNTER: counter,
        RUNS: String(runs),
      }),
    );
    const codes = await Promise.all(workers.map((w) => w.exited));
    expect(codes).toEqual(Array(copies).fill(0));
    expect(Number(await Bun.file(counter).text())).toBe(copies * runs);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("a waiter past its budget gets DeployBusyError; a killed holder frees the lock", async () => {
  const dir = await tempDir();
  const holder = join(dir, "holder.ts");
  const waiter = join(dir, "waiter.ts");
  await writeFile(
    holder,
    `
    import { withDeployLock } from ${JSON.stringify(LOCK_MODULE)};
    await withDeployLock(async () => {
      await Bun.write(process.env.HOLDING!, "holding");
      await Bun.sleep(60_000);
    }, { root: process.env.DEPLOY_ROOT!, waitMs: 30_000 });
    `,
  );
  await writeFile(
    waiter,
    `
    import { DeployBusyError, withDeployLock } from ${JSON.stringify(LOCK_MODULE)};
    try {
      await withDeployLock(async () => {
        console.log("acquired");
      }, { root: process.env.DEPLOY_ROOT!, waitMs: Number(process.env.WAIT_MS) });
    } catch (err) {
      if (err instanceof DeployBusyError) {
        console.log("BUSY");
        process.exit(3);
      }
      throw err;
    }
    `,
  );
  const env = {
    DEPLOY_ROOT: join(dir, "run"),
    HOLDING: join(dir, "holding"),
  };
  const holderProc = spawnWorker(holder, env);
  try {
    expect(await waitForFile(env.HOLDING, 15_000)).toBe(true);

    // The second deploy times out honestly instead of queueing forever.
    const impatient = spawnWorker(waiter, { ...env, WAIT_MS: "400" });
    const impatientCode = await impatient.exited;
    expect(impatientCode).toBe(3);
    expect(await output(impatient)).toContain("BUSY");

    // Kill the holder mid-deploy: the kernel releases the SQLite lock, so
    // the next deploy acquires without waiting out the old holder.
    holderProc.kill("SIGKILL");
    await holderProc.exited;
    const started = Date.now();
    const patient = spawnWorker(waiter, { ...env, WAIT_MS: "10_000" });
    expect(await patient.exited).toBe(0);
    expect(await output(patient)).toContain("acquired");
    expect(Date.now() - started).toBeLessThan(10_000);
  } finally {
    try {
      holderProc.kill("SIGKILL");
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
