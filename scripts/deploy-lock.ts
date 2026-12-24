// Cross-process lock for deploys.
//
// Two deploy processes racing is not a theoretical worry: both read the
// active pointer, both start the "inactive" copy, and their flips and
// rollbacks interleave — one deploy can roll the pointer back over the
// other's verified flip. The deploy sequence therefore runs as one
// critical section under this lock: a SQLite write transaction
// (`BEGIN IMMEDIATE`) on a dedicated file at the slots root, the same
// pattern as the supervisor and terminal-registry locks. The kernel
// releases it if a holder dies, so there is no stale lock file to break
// over.
//
// The lock file lives at the slots ROOT (never inside a slot dir): the
// pointer it guards is the root's own, and a queued deploy re-reads the
// pointer only after acquiring, so it always acts on fresh state.
//
// Short per-attempt busy waits with async retries between them: bun:sqlite
// exec is synchronous, so one long busy_timeout would freeze this
// process's event loop for the whole wait.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { slotsRoot } from "../server/src/slots";

export const DEPLOY_LOCK_FILE = "deploy.lock.db";

export interface DeployLockOptions {
  /** Slots root holding the lock file; defaults to SUPERVISOR_DIR. */
  root?: string;
  /** How long to wait behind another deploy before giving up. */
  waitMs?: number;
}

/** Another deploy holds the lock past the wait budget. */
export class DeployBusyError extends Error {}

const LOCK_ATTEMPT_WAIT_MS = 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run `fn` as one cross-process deploy critical section. Throws
 *  DeployBusyError when another deploy holds the lock past `waitMs`
 *  (the caller then exits without touching the pointer). */
export async function withDeployLock<T>(
  fn: () => Promise<T>,
  opts: DeployLockOptions = {},
): Promise<T> {
  const waitMs = opts.waitMs ?? 120_000;
  const root = opts.root ?? slotsRoot();
  await mkdir(root, { recursive: true });
  const db = new Database(join(root, DEPLOY_LOCK_FILE));
  let acquired = false;
  try {
    db.exec(`PRAGMA busy_timeout = ${LOCK_ATTEMPT_WAIT_MS}`);
    const deadline = Date.now() + waitMs;
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        acquired = true;
        break;
      } catch (err) {
        const busy =
          (err as { code?: string }).code === "SQLITE_BUSY" ||
          /locked|busy/i.test(String(err));
        if (!busy) throw err;
        if (Date.now() >= deadline) {
          throw new DeployBusyError(
            "another deploy is running; try again when it finishes.",
          );
        }
        await sleep(25);
      }
    }
    return await fn();
  } finally {
    if (acquired) {
      try {
        db.exec("ROLLBACK");
      } catch {}
    }
    db.close();
  }
}
