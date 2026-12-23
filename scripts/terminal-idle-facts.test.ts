// Terminal idle-facts tests: the read-only facts a future idle rule would
// read. A throwaway terminal service runs on a scratch port with a temp
// SQLite registry and blobs; it is stopped afterwards. No sleep policy exists
// yet, so nothing here can stop anything.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/terminal-facts-test-";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Facts {
  liveSessions: number;
  attachedSockets: number;
  lastActivityAt: string | null;
}

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function healthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(500) });
    return res.ok;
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

async function getFacts(base: string): Promise<Facts> {
  const res = await fetch(`${base}/internal/terminal/facts`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { facts: Facts };
  return body.facts;
}

async function waitFacts(
  base: string,
  pred: (facts: Facts) => boolean,
  timeoutMs = 8_000,
): Promise<Facts> {
  const deadline = Date.now() + timeoutMs;
  let facts = await getFacts(base);
  while (!pred(facts) && Date.now() < deadline) {
    await sleep(100);
    facts = await getFacts(base);
  }
  return facts;
}

async function postAction(
  base: string,
  action: string,
  args: unknown,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  if (!res.ok) {
    throw new Error(`action ${action} failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

async function waitRegistrySize(
  base: string,
  id: string,
  cols: number,
  rows: number,
  timeoutMs = 8_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await postAction(base, "listTerminalSessions", {});
    const sessions = res.sessions as Array<{
      id: string;
      cols: number;
      rows: number;
    }>;
    const session = sessions.find((s) => s.id === id);
    if (session && session.cols === cols && session.rows === rows) return true;
    await sleep(100);
  }
  return false;
}

test("idle facts are read-only and reflect sessions, sockets, activity", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  await mkdir(join(dir, "db"), { recursive: true });
  await mkdir(join(dir, "blobs"), { recursive: true });
  const port = freePort();
  const service = Bun.spawn({
    cmd: [process.execPath, "run", "terminal"],
    cwd: repoRoot,
    env: {
      ...process.env,
      TERMINAL_PORT: String(port),
      // Throwaway registry and blobs, and a throwaway pidfile dir. Never
      // delegate to a live terminal service via the inherited URL.
      TERMINAL_SERVICE_URL: "",
      DATABASE_URL: `file:${join(dir, "db", "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SUPERVISOR_DIR: join(dir, "run"),
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  let ws: WebSocket | null = null;
  try {
    expect(await waitHealthy(`${base}/health`, 15_000)).toBe(true);

    // Nothing running, nothing attached, nothing seen yet.
    expect(await getFacts(base)).toEqual({
      liveSessions: 0,
      attachedSockets: 0,
      lastActivityAt: null,
    });

    const opened = (await postAction(base, "openTerminalSession", {
      title: "Facts",
      command: "shell",
      cols: 80,
      rows: 24,
    })) as { session: { id: string; state: string } };
    const id = opened.session.id;
    expect(opened.session.state).toBe("running");
    expect((await getFacts(base)).liveSessions).toBe(1);

    // Attach one client socket and send input: one socket, fresh activity.
    ws = new WebSocket(`ws://127.0.0.1:${port}/terminal/${id}`);
    await new Promise<void>((resolve, reject) => {
      if (!ws) return reject(new Error("no socket"));
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("terminal socket failed"));
    });
    ws.send(JSON.stringify({ type: "input", data: "echo facts\n" }));

    const facts = await waitFacts(
      base,
      (f) => f.attachedSockets === 1 && f.lastActivityAt !== null,
    );
    expect(facts.liveSessions).toBe(1);
    expect(facts.attachedSockets).toBe(1);
    expect(typeof facts.lastActivityAt).toBe("string");

    // The size is persisted for relaunch-after-restart.
    ws.send(JSON.stringify({ type: "resize", cols: 100, rows: 30 }));
    expect(await waitRegistrySize(base, id, 100, 30)).toBe(true);
  } finally {
    try {
      ws?.close();
    } catch {}
    try {
      service.kill();
    } catch {}
    await service.exited;
    await rm(dir, { recursive: true, force: true });
  }
});
