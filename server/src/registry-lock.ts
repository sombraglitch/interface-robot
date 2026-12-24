// Cross-process lock for the terminal registry document.
//
// The registry is one JSON document mutated by load -> change -> save from
// two processes: the main server's terminal actions and the terminal
// service's PTY state/size write-backs (and its park endpoint). An
// in-process queue serializes one process only, so one save could overwrite
// the other's whole document and drop tabs. This adds a SQLite write lock on
// a dedicated file beside the app database: the same BEGIN IMMEDIATE pattern
// as the supervisor lock, with the kernel releasing it if a holder dies.
//
// The lock file is separate from the app database on purpose: the mutation
// already writes on the app connection, so taking the app database's write
// lock from a second connection would deadlock against ourselves.

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Database } from "bun:sqlite";

export const REGISTRY_LOCK_WAIT_MS = 25_000;

/** One queue per process, so local callers never fight over the busy wait. */
let queue: Promise<unknown> = Promise.resolve();

/** The lock database beside the app database, or null for a non-local URL
 *  (a remote database has no local cross-process lock to share). */
function lockPath(): string | null {
  const url = process.env.DATABASE_URL ?? "file:./data/app.db";
  if (!url.startsWith("file:")) return null;
  return `${resolve(url.slice("file:".length))}.terminal-registry.lock.db`;
}

/** Run `fn` as one cross-process critical section. */
export function withRegistryLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(
    () => locked(fn),
    () => locked(fn),
  );
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const LOCK_ATTEMPT_WAIT_MS = 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function locked<T>(fn: () => Promise<T>): Promise<T> {
  const path = lockPath();
  if (!path) return fn();
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  let acquired = false;
  try {
    // Short per-attempt busy wait + async retry: bun:sqlite exec is
    // synchronous, so a long busy_timeout would freeze this process's
    // event loop for the whole wait (the terminal service wedged exactly
    // this way during spawn write-backs). Yielding between attempts keeps
    // health checks, signals, and sockets alive while still bounding the
    // total wait at REGISTRY_LOCK_WAIT_MS.
    db.exec(`PRAGMA busy_timeout = ${LOCK_ATTEMPT_WAIT_MS}`);
    const deadline = Date.now() + REGISTRY_LOCK_WAIT_MS;
    for (;;) {
      try {
        db.exec("BEGIN IMMEDIATE");
        acquired = true;
        break;
      } catch (err) {
        const busy =
          (err as { code?: string }).code === "SQLITE_BUSY" ||
          /locked|busy/i.test(String(err));
        if (!busy || Date.now() >= deadline) throw err;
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
