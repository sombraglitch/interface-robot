// Shadow-copy check: start a second main+sidecar on scratch ports with its
// own SUPERVISOR_DIR while the active copy keeps serving. The shadow never
// takes traffic: it is health-checked on both endpoints, a light DB write
// lock and a blob write are attempted against the shared data, and then it is
// stopped. The active copy's supervisor records are compared byte for byte.
//
// Run from the repo root (env like the running app):
//   bun ./scripts/shadow-check.ts
// Exit: 0 when the shadow was healthy, the shared writes worked, and the
// active copy's records and health are unchanged; 1 otherwise.

import { mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { readPidfile, supervisorDir } from "../server/src/pidfile";

const REPO_ROOT = resolve(import.meta.dir, "..");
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
    const res = await fetch(url, { signal: AbortSignal.timeout(700) });
    return res.ok;
  } catch {
    return false;
  }
}

/** A local libsql path (relative ones resolve from the repo root). */
function databaseFile(url: string): string | null {
  if (!url.startsWith("file:")) return null;
  return resolve(REPO_ROOT, url.slice("file:".length));
}

/** Top-level regular files of a supervisor dir (the shadow subdir is skipped). */
async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    out[entry.name] = await readFile(join(dir, entry.name), "utf8");
  }
  return out;
}

const activeDir = supervisorDir();
const active = await readPidfile("main");
const activePort = active?.port ?? Number(process.env.PORT ?? 3000);
const activeUrl = `http://127.0.0.1:${activePort}`;
const databaseUrl = process.env.DATABASE_URL ?? "file:./data/app.db";
const blobDir = resolve(REPO_ROOT, process.env.BLOB_DIR ?? "data/blobs");
const shadowDir = join(activeDir, "shadow");

const before = await snapshotDir(activeDir);
const activeHealthyBefore = await healthy(`${activeUrl}/health`);
if (!activeHealthyBefore) {
  console.error(`shadow: the active copy is not healthy at ${activeUrl}; refusing.`);
  process.exit(1);
}

const appPort = freePort();
const sidecarPort = freePort();
await rm(shadowDir, { recursive: true, force: true });
await mkdir(shadowDir, { recursive: true });

const shadow = Bun.spawn({
  cmd: [process.execPath, "server/src/server.ts"],
  cwd: REPO_ROOT,
  env: {
    ...process.env,
    PORT: String(appPort),
    SIDECAR_PORT: String(sidecarPort),
    HOST: "127.0.0.1",
    // Own identity, shared data: the point of the slice.
    SUPERVISOR_DIR: shadowDir,
    DATABASE_URL: databaseUrl,
    BLOB_DIR: blobDir,
    // Never reach the live terminal or brain from a shadow.
    TERMINAL_SERVICE_URL: "",
    // Never migrate the shared schema from a shadow: the active copy owns it.
    IR_MIGRATE_ON_START: "0",
  },
  stdout: "pipe",
  stderr: "pipe",
});

let appOk = false;
let sidecarOk = false;
const deadline = Date.now() + 20_000;
while (Date.now() < deadline) {
  appOk = await healthy(`http://127.0.0.1:${appPort}/health`);
  sidecarOk = await healthy(`http://127.0.0.1:${sidecarPort}/api/health`);
  if (appOk && sidecarOk) break;
  if (shadow.exitCode !== null) break;
  await sleep(250);
}

// Light write #1: the SQLite write lock, taken and released with no change.
let dbWrite = "skipped";
const dbFile = databaseFile(databaseUrl);
if (dbFile) {
  try {
    const db = new Database(dbFile);
    try {
      db.exec("PRAGMA busy_timeout = 3000");
      db.exec("BEGIN IMMEDIATE");
      db.exec("COMMIT");
      dbWrite = "ok";
    } finally {
      db.close();
    }
  } catch (err) {
    dbWrite = `FAILED ${err instanceof Error ? err.message : String(err)}`;
  }
}

// Light write #2: one uniquely named blob in the shared store, then removed.
let blobWrite = "FAILED";
const probe = join(blobDir, `.shadow-probe-${process.pid}-${Date.now()}`);
try {
  await mkdir(blobDir, { recursive: true });
  await writeFile(probe, "shadow-probe");
  const back = await readFile(probe, "utf8");
  await unlink(probe);
  blobWrite = back === "shadow-probe" ? "ok" : "FAILED (read back mismatch)";
} catch (err) {
  blobWrite = `FAILED ${err instanceof Error ? err.message : String(err)}`;
}

// Stop the shadow by its own PID (never a pattern kill).
try {
  shadow.kill("SIGTERM");
} catch {}
const stopped = await Promise.race([
  shadow.exited.then(() => true),
  sleep(8_000).then(() => false),
]);
if (!stopped) {
  try {
    shadow.kill("SIGKILL");
  } catch {}
  await shadow.exited;
}
for (let i = 0; i < 40; i++) {
  if (
    !(await healthy(`http://127.0.0.1:${appPort}/health`)) &&
    !(await healthy(`http://127.0.0.1:${sidecarPort}/api/health`))
  ) {
    break;
  }
  await sleep(150);
}
const [shadowOut] = await Promise.all([
  new Response(shadow.stdout).text(),
  // Drain stderr too so a chatty failure can never block on the pipe.
  new Response(shadow.stderr).text(),
]);
const migrationsSkipped = shadowOut.includes("migrations: skipped");

const after = await snapshotDir(activeDir);
const recordsUntouched = JSON.stringify(before) === JSON.stringify(after);
const activeHealthyAfter = await healthy(`${activeUrl}/health`);
const ok =
  appOk &&
  sidecarOk &&
  dbWrite === "ok" &&
  blobWrite === "ok" &&
  migrationsSkipped &&
  recordsUntouched &&
  activeHealthyAfter;

await rm(shadowDir, { recursive: true, force: true });

console.log(
  `shadow: app ${appOk ? "ok" : "FAIL"} · sidecar ${sidecarOk ? "ok" : "FAIL"} · ` +
    `db ${dbWrite} · blob ${blobWrite} · ` +
    `migrations ${migrationsSkipped ? "skipped" : "RAN (unexpected)"} · ` +
    `blue-record ${recordsUntouched ? "untouched" : "CHANGED"} · ` +
    `blue-health ${activeHealthyAfter ? "ok" : "FAIL"}`,
);
process.exit(ok ? 0 : 1);
