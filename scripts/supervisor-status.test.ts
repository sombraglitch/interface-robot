// Supervisor status projection: getSupervisorStatus returns the typed
// report and writes nothing. Throwaway server on scratch ports with a temp
// DB, blobs, cartridges, and SUPERVISOR_DIR; the live app is never touched.

import { expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { supervisorReportSchema } from "./supervisor-contract";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/supervisor-status-test-";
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

async function snapshot(dir: string): Promise<string> {
  const names = (await readdir(dir)).sort();
  const parts: string[] = [];
  for (const name of names) {
    parts.push(`${name}:${await readFile(join(dir, name), "utf8")}`);
  }
  return parts.join("\n");
}

test("getSupervisorStatus returns the typed report and writes nothing", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const port = freePort();
  const sidecar = freePort();
  const terminal = freePort();
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      SIDECAR_PORT: String(sidecar),
      TERMINAL_PORT: String(terminal),
      SUPERVISOR_DIR: join(dir, "run"),
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
      OPENCODE_SERVICE_URL: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline) {
      up =
        (await healthy(`http://127.0.0.1:${port}/health`)) &&
        (await healthy(`http://127.0.0.1:${sidecar}/api/health`));
      if (up) break;
      await sleep(100);
    }
    expect(up).toBe(true);

    const before = await snapshot(join(dir, "run"));
    const res = await fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "getSupervisorStatus", args: {} }),
    });
    expect(res.status).toBe(200);
    const report = supervisorReportSchema.parse(await res.json());
    expect(report.version).toBe(1);
    expect(report.pidfiles).toBe(join(dir, "run"));
    expect(report.pieces.map((p) => p.piece)).toEqual([
      "main",
      "terminal",
      "frontdoor",
    ]);
    expect(report.pieces.find((p) => p.piece === "main")?.state).toBe("ok");
    expect(report.pieces.find((p) => p.piece === "terminal")?.state).toBe("down");
    expect(report.sidecar.status).toBe(200);
    expect(report.brain).toEqual({ configured: false });
    expect(report.ok).toBe(false);

    // Read-only: the supervisor state dir is byte-identical afterwards.
    expect(await snapshot(join(dir, "run"))).toBe(before);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

// Regression: the Settings status list labeled EVERY non-main piece
// "Terminal", so the front door rendered as a duplicate Terminal row
// beside the real one (and, pre-root-pidfile, a "no pidfile" Terminal
// beside it). Each piece now has its own name.
test("status UI names each piece distinctly (no duplicate Terminal)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf('case "supervisor-status"');
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf('case "', start + 10);
  const region = src.slice(start, end);
  expect(region).toContain('main: "App"');
  expect(region).toContain('terminal: "Terminal"');
  expect(region).toContain('frontdoor: "Front door"');
  expect(region).not.toContain('? "App" : "Terminal"');
});

// Regression: after a flip, the ACTIVE slot's main process runs with
// SUPERVISOR_DIR=<root>/blue. Shared pidfiles (terminal, front door)
// live at the root, so resolution from inside the slot process must
// still find them — previously slotsRoot() returned the slot dir and
// the status UI showed both shared pieces as "no pidfile" while
// their ports answered 200.
test("getSupervisorStatus resolves shared pidfiles from a slot-dir process", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const root = join(dir, "run");
  const blueDir = join(root, "blue");
  await mkdir(blueDir, { recursive: true });
  await writeFile(join(root, "active"), "blue\n");
  const app = freePort();
  const sidecar = freePort();
  const termPort = freePort();
  const frontPort = freePort();
  const termHealth = Bun.serve({
    port: termPort,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const frontHealth = Bun.serve({
    port: frontPort,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const termFake = Bun.spawn({ cmd: ["sleep", "30"], stdout: "ignore", stderr: "ignore" });
  const frontFake = Bun.spawn({ cmd: ["sleep", "30"], stdout: "ignore", stderr: "ignore" });
  const record = (piece: string, pid: number, port: number) =>
    `${JSON.stringify({ piece, pid, port, startedAt: new Date(0).toISOString() })}\n`;
  await writeFile(join(root, "terminal.json"), record("terminal", termFake.pid, termPort));
  await writeFile(join(root, "frontdoor.json"), record("frontdoor", frontFake.pid, frontPort));
  // The slot main process: SUPERVISOR_DIR is its slot dir, as deploy/
  // supervisor spawn it.
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(app),
      SIDECAR_PORT: String(sidecar),
      TERMINAL_PORT: String(termPort),
      SUPERVISOR_DIR: blueDir,
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
      OPENCODE_SERVICE_URL: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline) {
      up =
        (await healthy(`http://127.0.0.1:${app}/health`)) &&
        (await healthy(`http://127.0.0.1:${sidecar}/api/health`));
      if (up) break;
      await sleep(100);
    }
    expect(up).toBe(true);

    const res = await fetch(`http://127.0.0.1:${app}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "getSupervisorStatus", args: {} }),
    });
    expect(res.status).toBe(200);
    const report = supervisorReportSchema.parse(await res.json());
    const terminal = report.pieces.find((p) => p.piece === "terminal");
    const frontdoor = report.pieces.find((p) => p.piece === "frontdoor");
    // The shared pidfiles at the root resolve from the slot process:
    // pids recorded, ports recorded, health reachable — not "no
    // pidfile" beside an answering port.
    expect(terminal?.pid).toBe(termFake.pid);
    expect(terminal?.port).toBe(termPort);
    expect(terminal?.health.reachable).toBe(true);
    expect(frontdoor?.pid).toBe(frontFake.pid);
    expect(frontdoor?.port).toBe(frontPort);
    expect(frontdoor?.health.reachable).toBe(true);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    try {
      termFake.kill();
      frontFake.kill();
    } catch {}
    termHealth.stop(true);
    frontHealth.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
