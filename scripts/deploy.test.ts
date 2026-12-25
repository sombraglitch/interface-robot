// Deploy sequence: start the inactive slot, gate it on health, flip, verify,
// roll back on failure.
//
// Throwaway app copies on scratch ports, a temp SQLite DB / blobs /
// cartridges / slot root, and a real front door. Nothing live is touched.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readActiveSlot, writeActiveSlot } from "../server/src/slots";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/deploy-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  // stop() releases the listening socket asynchronously in effect: under
  // CI load the just-released port can still answer for a moment, and the
  // supervisor then (correctly) refuses it as an orphan. Hand the port
  // over only once nothing answers on it any more.
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      await fetch(`http://127.0.0.1:${port}/`, {
        signal: AbortSignal.timeout(200),
      });
    } catch {
      return port;
    }
    if (Date.now() >= deadline) {
      throw new Error(`port ${port} never stopped answering`);
    }
    await sleep(25);
  }
}

async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(700) })).ok;
  } catch {
    return false;
  }
}

async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthy(url)) return true;
    await sleep(200);
  }
  return false;
}

async function waitDown(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await healthy(`http://127.0.0.1:${port}/health`))) return true;
    await sleep(200);
  }
  return false;
}

async function run(
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn({
    cmd: [process.execPath, ...args],
    cwd: repoRoot,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out: `${stdout}${stderr}` };
}

test("deploy flips to the healthy slot and rolls back a failed verify", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  for (const sub of ["db", "blobs", "cartridges"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  // Ports are allocated just before their first use (blue/front now,
  // green right before the deploy below): an allocated-but-unused
  // ephemeral port is a window for something else to answer on it, which
  // the supervisor rightly refuses as an orphan.
  const blue = { app: await freePort(), sidecar: await freePort() };
  const front = await freePort();
  const baseEnv: Record<string, string> = {
    SUPERVISOR_DIR: root,
    DATABASE_URL: `file:${join(dir, "db", "app.db")}`,
    BLOB_DIR: join(dir, "blobs"),
    SIDECAR_DIR: join(dir, "cartridges"),
    TERMINAL_SERVICE_URL: "",
    BRAIN_URL: "",
    FRONT_PORT: String(front),
    BLUE_APP_PORT: String(blue.app),
    BLUE_SIDECAR_PORT: String(blue.sidecar),
    DEPLOY_HEALTH_TIMEOUT_MS: "30000",
  };
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: { ...process.env, ...baseEnv },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    // Blue is active first (a fresh DB: this copy migrates).
    await writeActiveSlot("blue", root);
    const started = await run(["scripts/supervisor.ts", "ensure", "main"], {
      ...baseEnv,
      SUPERVISOR_DIR: join(root, "blue"),
      PORT: String(blue.app),
      SIDECAR_PORT: String(blue.sidecar),
      PUBLIC_PORT: String(front),
    });
    expect(started.code).toBe(0);
    expect(await waitHealthy(`http://127.0.0.1:${blue.app}/health`, 30_000)).toBe(true);
    expect(await waitHealthy(`http://127.0.0.1:${blue.sidecar}/api/health`, 30_000)).toBe(true);
    expect(await waitHealthy(`http://127.0.0.1:${front}/health`, 10_000)).toBe(true);

    // Happy path: deploy the inactive slot (green's ports allocated now,
    // at their first use — see the allocation note above).
    const green = { app: await freePort(), sidecar: await freePort() };
    const greenEnv = {
      GREEN_APP_PORT: String(green.app),
      GREEN_SIDECAR_PORT: String(green.sidecar),
    };
    const deployed = await run(["scripts/deploy.ts"], {
      ...baseEnv,
      ...greenEnv,
    });
    expect(deployed.out).toContain("health gate ok");
    expect(deployed.out).toContain("verified");
    expect(deployed.code).toBe(0);
    expect(readActiveSlot(root)).toBe("green");
    expect(await healthy(`http://127.0.0.1:${green.app}/health`)).toBe(true);
    expect(await healthy(`http://127.0.0.1:${green.sidecar}/api/health`)).toBe(true);
    // The old copy keeps running (rollback stays possible).
    expect(await healthy(`http://127.0.0.1:${blue.app}/health`)).toBe(true);
    // The door really proxies to the new slot — a POST /actions the door
    // itself could never answer. This is the user-visible flip.
    const postActionsViaDoor = () =>
      fetch(`http://127.0.0.1:${front}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "listDockWindows", args: { limit: 1 } }),
      });
    expect((await postActionsViaDoor()).status).toBe(200);

    // The door now serves green: stopping blue must not disturb it.
    const blueRecord = JSON.parse(
      await readFile(join(root, "blue", "main.json"), "utf8"),
    ) as { pid: number };
    process.kill(blueRecord.pid, "SIGTERM");
    expect(await waitDown(blue.app, 10_000)).toBe(true);
    expect(await waitHealthy(`http://127.0.0.1:${front}/health`, 10_000)).toBe(true);
    // ...and the door still proxies to green with blue gone.
    expect((await postActionsViaDoor()).status).toBe(200);

    // Rollback path: with no door, the flip happens but verify fails and the
    // pointer goes back to the previous slot.
    door.kill("SIGTERM");
    await door.exited;
    const failed = await run(["scripts/deploy.ts"], { ...baseEnv, ...greenEnv });
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("rolling back");
    expect(failed.out).toContain("rolled back to green");
    expect(readActiveSlot(root)).toBe("green");

    // Deploy lock: with a (simulated) deploy already running, this one
    // refuses within its wait budget and touches nothing.
    const holderScript = join(dir, "lock-holder.ts");
    await writeFile(
      holderScript,
      `
      import { withDeployLock } from ${JSON.stringify(join(repoRoot, "scripts/deploy-lock.ts"))};
      await withDeployLock(async () => {
        await Bun.write(${JSON.stringify(join(dir, "holding"))}, "holding");
        await Bun.sleep(60_000);
      }, { root: ${JSON.stringify(root)}, waitMs: 30_000 });
      `,
    );
    const holder = Bun.spawn({
      cmd: [process.execPath, holderScript],
      cwd: repoRoot,
      env: { ...process.env },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      const deadline = Date.now() + 15_000;
      let holding = false;
      while (Date.now() < deadline && !holding) {
        holding = await readFile(join(dir, "holding"), "utf8")
          .then(() => true)
          .catch(() => false);
        if (!holding) await sleep(100);
      }
      expect(holding).toBe(true);
      const refused = await run(["scripts/deploy.ts"], {
        ...baseEnv,
        ...greenEnv,
        DEPLOY_LOCK_WAIT_MS: "1000",
      });
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("another deploy is running");
      expect(readActiveSlot(root)).toBe("green");
    } finally {
      holder.kill("SIGKILL");
      await holder.exited.catch(() => {});
    }

    // Queued deploy recomputes after acquiring the lock: two deploys race
    // for the same explicit target. The winner flips and verifies; the
    // loser reads the pointer only after acquiring, finds its target
    // already active, and exits 1 without touching anything. (With a
    // stale pre-lock read the loser would redeploy blue and exit 0.)
    const door2 = Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
      cwd: repoRoot,
      env: { ...process.env, ...baseEnv },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      expect(await waitHealthy(`http://127.0.0.1:${front}/health`, 10_000)).toBe(true);
      // Blue was stopped above; bring it back so both deploys have a
      // healthy copy to flip to.
      const blueAgain = await run(["scripts/supervisor.ts", "ensure", "main"], {
        ...baseEnv,
        SUPERVISOR_DIR: join(root, "blue"),
        PORT: String(blue.app),
        SIDECAR_PORT: String(blue.sidecar),
        PUBLIC_PORT: String(front),
      });
      expect(blueAgain.code).toBe(0);
      expect(await waitHealthy(`http://127.0.0.1:${blue.app}/health`, 10_000)).toBe(true);

      const spawnDeploy = () => {
        const proc = Bun.spawn({
          cmd: [process.execPath, "scripts/deploy.ts", "--slot", "blue"],
          cwd: repoRoot,
          env: { ...process.env, ...baseEnv, ...greenEnv },
          stdout: "pipe",
          stderr: "pipe",
        });
        const out = Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]).then(([a, b]) => a + b);
        return { code: proc.exited, out };
      };
      const d1 = spawnDeploy();
      const d2 = spawnDeploy();
      const codes = (await Promise.all([d1.code, d2.code])).sort();
      expect(codes).toEqual([0, 1]);
      const outs = await Promise.all([d1.out, d2.out]);
      expect(outs.some((o) => o.includes("verified"))).toBe(true);
      expect(outs.some((o) => o.includes("already the active slot"))).toBe(true);
      expect(readActiveSlot(root)).toBe("blue");
    } finally {
      door2.kill("SIGTERM");
      await door2.exited.catch(() => {});
    }
  } finally {
    for (const slot of ["blue", "green"]) {
      try {
        const record = JSON.parse(
          await readFile(join(root, slot, "main.json"), "utf8"),
        ) as { pid: number };
        process.kill(record.pid, "SIGTERM");
      } catch {}
    }
    try {
      door.kill("SIGTERM");
    } catch {}
    await door.exited.catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}, 180_000);

// Branch: explicit --slot naming the already-active slot refuses before
// anything is started (no slot dir is even created).
test("deploy refuses the already-active slot without starting anything", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  try {
    await writeActiveSlot("blue", root);
    const refused = await run(["scripts/deploy.ts", "--slot", "blue"], {
      SUPERVISOR_DIR: root,
    });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("already the active slot");
    expect(readActiveSlot(root)).toBe("blue");
    // Nothing was started: no pidfile in the slot dir (the supervisor
    // lock's mkdir of the dir itself is fine).
    expect(existsSync(join(root, "blue", "main.json"))).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

// Branch: the target copy cannot start (its app port is held by a
// foreign server, so the supervisor's ensure refuses it as an orphan) —
// deploy exits 1 and the pointer is untouched.
test("deploy exits without touching the pointer when the target cannot start", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  const dummy = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  try {
    await writeActiveSlot("green", root);
    const refused = await run(["scripts/deploy.ts", "--slot", "blue"], {
      SUPERVISOR_DIR: root,
      FRONT_PORT: String(await freePort()),
      BLUE_APP_PORT: String(dummy.port),
      BLUE_SIDECAR_PORT: String(await freePort()),
      GREEN_APP_PORT: String(await freePort()),
      GREEN_SIDECAR_PORT: String(await freePort()),
    });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("did not start; nothing changed");
    expect(readActiveSlot(root)).toBe("green");
  } finally {
    dummy.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

// Branch: deploying from the legacy layout (no pointer) flips to blue,
// verify fails with no front door answering, and rollback CLEARS the
// pointer back to the legacy root — unverified here because the legacy
// copy was stopped first (its recorded pid is dead).
test("deploy from the legacy root rolls back to no pointer when verify fails", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  for (const sub of ["db", "blobs", "cartridges"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  const legacy = { app: await freePort(), sidecar: await freePort() };
  const blue = { app: await freePort(), sidecar: await freePort() };
  const front = await freePort();
  const baseEnv: Record<string, string> = {
    SUPERVISOR_DIR: root,
    DATABASE_URL: `file:${join(dir, "db", "app.db")}`,
    BLOB_DIR: join(dir, "blobs"),
    SIDECAR_DIR: join(dir, "cartridges"),
    TERMINAL_SERVICE_URL: "",
    BRAIN_URL: "",
    FRONT_PORT: String(front),
    BLUE_APP_PORT: String(blue.app),
    BLUE_SIDECAR_PORT: String(blue.sidecar),
    GREEN_APP_PORT: String(await freePort()),
    GREEN_SIDECAR_PORT: String(await freePort()),
    DEPLOY_HEALTH_TIMEOUT_MS: "30000",
  };
  try {
    // The legacy copy at the root migrates the fresh DB, then stops.
    const started = await run(["scripts/supervisor.ts", "ensure", "main"], {
      ...baseEnv,
      PORT: String(legacy.app),
      SIDECAR_PORT: String(legacy.sidecar),
      PUBLIC_PORT: String(front),
    });
    expect(started.code).toBe(0);
    expect(await waitHealthy(`http://127.0.0.1:${legacy.app}/health`, 30_000)).toBe(true);
    const legacyRecord = JSON.parse(
      await readFile(join(root, "main.json"), "utf8"),
    ) as { pid: number };
    process.kill(legacyRecord.pid, "SIGTERM");
    expect(await waitDown(legacy.app, 10_000)).toBe(true);

    // No front door is running, so post-flip verification must fail.
    const failed = await run(["scripts/deploy.ts"], baseEnv);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("active pointer -> blue");
    expect(failed.out).toContain("rolling back");
    expect(failed.out).toContain("ROLLBACK UNVERIFIED");
    expect(failed.out).toContain("left running in");
    expect(readActiveSlot(root)).toBeNull();
    // The blue copy is left running for inspection.
    expect(await healthy(`http://127.0.0.1:${blue.app}/health`)).toBe(true);
  } finally {
    try {
      const record = JSON.parse(
        await readFile(join(root, "blue", "main.json"), "utf8"),
      ) as { pid: number };
      process.kill(record.pid, "SIGTERM");
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 180_000);

// Branch: while the active slot's supervisor lock is held (an operator
// restart/ensure in flight), deploy waits within its budget and then
// refuses without touching the pointer — the two locks serialize
// deploys against supervisor lifecycle commands on the active slot.
test("deploy refuses while the active slot's supervisor lock is held", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  const holdingFile = join(dir, "holding");
  const holderScript = join(dir, "supervisor-holder.ts");
  await writeFile(
    holderScript,
    `
    import { withSupervisorLock } from ${JSON.stringify(join(repoRoot, "scripts/supervisor-contract.ts"))};
    await withSupervisorLock(async () => {
      await Bun.write(${JSON.stringify(holdingFile)}, "holding");
      await Bun.sleep(60_000);
    }, { dir: ${JSON.stringify(join(root, "blue"))}, waitMs: 30_000 });
    `,
  );
  const holder = Bun.spawn({
    cmd: [process.execPath, holderScript],
    cwd: repoRoot,
    env: { ...process.env },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    await writeActiveSlot("blue", root);
    const deadline = Date.now() + 15_000;
    let holding = false;
    while (Date.now() < deadline && !holding) {
      holding = await readFile(holdingFile, "utf8")
        .then(() => true)
        .catch(() => false);
      if (!holding) await sleep(100);
    }
    expect(holding).toBe(true);

    const refused = await run(["scripts/deploy.ts"], {
      SUPERVISOR_DIR: root,
      DEPLOY_LOCK_WAIT_MS: "1500",
    });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("supervisor is busy");
    expect(readActiveSlot(root)).toBe("blue");
  } finally {
    holder.kill("SIGKILL");
    await holder.exited.catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
