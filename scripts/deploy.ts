// Deploy one blue/green slot: start the inactive copy, gate it on health,
// flip the active pointer, verify, and roll back on failure.
//
//   bun ./scripts/deploy.ts [--slot blue|green]
//
// The target defaults to the inactive slot (blue when the layout is the
// legacy root). Ports: blue app/sidecar 3010/3012, green 3020/3022, overridable
// with BLUE_APP_PORT, BLUE_SIDECAR_PORT, GREEN_APP_PORT, GREEN_SIDECAR_PORT.
// The front door is FRONT_PORT (default 3080) and must be running: the flip
// only moves traffic through it, so a deploy that cannot verify the door
// rolls back.
//
// The terminal service is SHARED: TERMINAL_SERVICE_URL (default
// http://127.0.0.1:3001) is handed to the copy and is never started or stopped
// here. The copy starts with the migration gate closed
// (IR_MIGRATE_ON_START=0): the active copy owns schema migrations, and a flip
// cannot un-migrate. Run `bun run migrate` deliberately before deploying a
// schema change.
//
// The start goes through `supervisor ensure` for the target slot, so its
// safety checks (pidfile, program, port) apply. One deploy at a time: the
// whole sequence runs under the cross-process deploy lock
// (scripts/deploy-lock.ts), and the active pointer is read only after
// acquiring it — a queued deploy acts on the state the deploy ahead of it
// left behind. A deploy that cannot get the lock within
// DEPLOY_LOCK_WAIT_MS (default: the health timeout plus 60s) exits without
// touching anything. Inside the deploy lock it also holds the ACTIVE
// slot's supervisor lock (the lock restart/ensure/sleep/tick take), so
// an operator restart cannot kill the old backend mid-verify or
// mid-rollback; lock order is always deploy → supervisor, and the
// supervisor's own commands never take the deploy lock, so no cycle.
// The ensure child takes the TARGET slot's supervisor lock, a
// different file, so holding the active one cannot deadlock it.

import { isPidAlive, readPidfileAt } from "../server/src/pidfile";
import {
  activeStateDir,
  clearActiveSlot,
  isSlot,
  otherSlot,
  readActiveSlot,
  slotDir,
  slotsRoot,
  writeActiveSlot,
  type Slot,
} from "../server/src/slots";
import { join } from "node:path";
import { DeployBusyError, withDeployLock } from "./deploy-lock";
import {
  pidMatchesPieceProgram,
  withSupervisorLock,
} from "./supervisor-contract";

const repoRoot = join(import.meta.dir, "..");
const FRONT_PORT = Number(process.env.FRONT_PORT ?? 3080);
const TERMINAL_URL = (
  process.env.TERMINAL_SERVICE_URL ?? "http://127.0.0.1:3001"
).replace(/\/+$/, "");
const HEALTH_TIMEOUT_MS = Number(process.env.DEPLOY_HEALTH_TIMEOUT_MS ?? 30_000);

const SLOT_PORTS: Record<Slot, { app: number; sidecar: number }> = {
  blue: {
    app: Number(process.env.BLUE_APP_PORT ?? 3010),
    sidecar: Number(process.env.BLUE_SIDECAR_PORT ?? 3012),
  },
  green: {
    app: Number(process.env.GREEN_APP_PORT ?? 3020),
    sidecar: Number(process.env.GREEN_SIDECAR_PORT ?? 3022),
  },
};

const log = (line: string) => console.log(`deploy: ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function flag(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 ? (process.argv[at + 1] ?? null) : null;
}

async function healthy(url: string, timeoutMs = 700): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })).ok;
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

/** Both the app and its in-process sidecar answer. */
function slotHealthy(ports: { app: number; sidecar: number }, timeoutMs: number) {
  return Promise.all([
    waitHealthy(`http://127.0.0.1:${ports.app}/health`, timeoutMs),
    waitHealthy(`http://127.0.0.1:${ports.sidecar}/api/health`, timeoutMs),
  ]).then(([app, sidecar]) => app && sidecar);
}

async function supervisor(args: string[], env: Record<string, string>) {
  const proc = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "supervisor.ts"), ...args],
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
  return { ok: code === 0, out: `${stdout}${stderr}`.trim() };
}

/** The live main-server port recorded in one state dir (no slot resolution).
 *  Identity is positive: the recorded PID must actually be a main
 *  process (cmdline names server.ts), not merely alive — a recycled
 *  PID whose port happens to answer must never verify a rollback. */
async function recordedPort(dir: string): Promise<number | null> {
  const record = await readPidfileAt(dir, "main");
  if (!record || !isPidAlive(record.pid)) return null;
  if (!(await pidMatchesPieceProgram(record.pid, "main"))) return null;
  return record.port;
}

const LOCK_WAIT_MS = Number(
  process.env.DEPLOY_LOCK_WAIT_MS ?? HEALTH_TIMEOUT_MS + 60_000,
);

// The pointer is read inside the locks (see the header): previous and
// target are computed in deployMain(), not here, so a queued deploy sees
// the state the deploy ahead of it left behind.
async function deployMain(): Promise<number> {
  const root = slotsRoot();
  const previous = readActiveSlot(root);
  const requested = flag("--slot");
  const target: Slot = isSlot(requested)
    ? requested
    : previous
      ? otherSlot(previous)
      : "blue";

  if (previous === target) {
    console.error(`deploy: ${target} is already the active slot.`);
    return 1;
  }

  const ports = SLOT_PORTS[target];
  const targetDir = slotDir(target, root);
  log(
    `active ${previous ?? "legacy root"}; deploying ${target} ` +
      `(app :${ports.app}, sidecar :${ports.sidecar}, shared terminal ${TERMINAL_URL || "none"})`,
  );

  // 1. Start the inactive copy (the supervisor's safety checks apply).
  const started = await supervisor(["ensure", "main"], {
    SUPERVISOR_DIR: targetDir,
    PORT: String(ports.app),
    SIDECAR_PORT: String(ports.sidecar),
    PUBLIC_PORT: String(FRONT_PORT),
    TERMINAL_SERVICE_URL: TERMINAL_URL,
    IR_MIGRATE_ON_START: "0",
  });
  if (started.out) console.log(started.out);
  if (!started.ok) {
    log(`${target} did not start; nothing changed`);
    return 1;
  }

  // 2. Health gate before any traffic moves.
  if (!(await slotHealthy(ports, HEALTH_TIMEOUT_MS))) {
    log(`${target} failed the health gate; nothing changed`);
    return 1;
  }
  log(`health gate ok on ${target}`);

  // 3. Flip.
  await writeActiveSlot(target, root);
  log(`active pointer -> ${target}`);

  // 4. Verify: the pointer stuck, the target is still healthy, and the front
  //    door answers (it resolves the slot per request, so it follows at once).
  const active = readActiveSlot(root);
  const stillHealthy = await slotHealthy(ports, 5_000);
  const doorOk = await waitHealthy(`http://127.0.0.1:${FRONT_PORT}/health`, 5_000);
  if (active === target && stillHealthy && doorOk) {
    log(`verified: ${target} active and healthy, front door on :${FRONT_PORT} answering`);
    return 0;
  }

  // 5. Roll back.
  const reason =
    active !== target
      ? "the pointer did not stick"
      : !stillHealthy
        ? `${target} became unhealthy`
        : `the front door on :${FRONT_PORT} did not answer`;
  log(`verification failed (${reason}); rolling back`);
  if (previous) await writeActiveSlot(previous, root);
  else await clearActiveSlot(root);
  const previousDir = previous ? slotDir(previous, root) : root;
  const previousPort = await recordedPort(previousDir);
  const restored =
    previousPort !== null &&
    (await waitHealthy(`http://127.0.0.1:${previousPort}/health`, 10_000));
  log(
    restored
      ? `rolled back to ${previous ?? "the legacy root"}`
      : `ROLLBACK UNVERIFIED: ${previous ?? "the legacy root"} does not answer`,
  );
  log(`the ${target} copy is left running in ${targetDir} for inspection`);
  return 1;
}

// Under the deploy lock, also hold the active slot's supervisor lock
// for the whole sequence (see the header). The busy error from either
// lock is an honest exit-1 with the pointer untouched.
async function main(): Promise<number> {
  const root = slotsRoot();
  return withSupervisorLock(() => deployMain(), {
    dir: activeStateDir(root),
    waitMs: LOCK_WAIT_MS,
  });
}

const code = await withDeployLock(main, {
  root: slotsRoot(),
  waitMs: LOCK_WAIT_MS,
}).catch((err: unknown) => {
  if (
    err instanceof DeployBusyError ||
    (err instanceof Error && err.message.includes("supervisor is busy"))
  ) {
    console.error(`deploy: ${(err as Error).message}`);
    return 1;
  }
  throw err;
});
process.exit(code);
