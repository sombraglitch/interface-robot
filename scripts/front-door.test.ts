// Front door: one stable port flips between blue and green.
//
// One throwaway door process, two fake app copies - each a real `server.ts`
// process on a scratch port, so the door's PID/program check holds - a temp
// SUPERVISOR_DIR, and no live service or data.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { browserRequestAllowed } from "../server/src/browser-guard";
import { writeActiveSlot } from "../server/src/slots";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/front-door-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function deadPid(): Promise<number> {
  const child = Bun.spawn({ cmd: ["true"], stdout: "ignore", stderr: "ignore" });
  await child.exited;
  return child.pid;
}

/** A fake app copy: HTTP echoes name:host:origin, WS sends the handshake
 *  identity then echoes name:message. */
const BACKEND_CODE = `
const port = Number(process.env.PORT);
const name = process.env.NAME ?? "?";
Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch(req, srv) {
    const host = req.headers.get("host");
    const origin = req.headers.get("origin");
    if (srv.upgrade(req, { data: { host, origin } })) return;
    return new Response(name + ":" + host + ":" + (origin ?? "-"));
  },
  websocket: {
    open(ws) { ws.send(name + "-ws:" + ws.data.host + ":" + (ws.data.origin ?? "-")); },
    message(ws, message) { ws.send(name + ":" + String(message)); },
    close() {},
  },
});
`;

async function startBackend(
  script: string,
  name: string,
): Promise<{ proc: ReturnType<typeof Bun.spawn>; port: number }> {
  const port = freePort();
  const proc = Bun.spawn({
    cmd: [process.execPath, script],
    env: { ...process.env, PORT: String(port), NAME: name },
    stdout: "ignore",
    stderr: "ignore",
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) })).ok) break;
    } catch {}
    await sleep(50);
  }
  return { proc, port };
}

/** A WS client with an inbox so messages can be awaited in order. */
function wsClient(url: string, origin: string) {
  const messages: string[] = [];
  const waiters: ((m: string) => void)[] = [];
  const ws = new WebSocket(url, {
    headers: { origin },
  } as unknown as string[]);
  ws.onmessage = (event) => {
    const msg = typeof event.data === "string" ? event.data : "";
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else messages.push(msg);
  };
  const open = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("ws failed"));
  });
  const next = () =>
    new Promise<string>((resolve, reject) => {
      const queued = messages.shift();
      if (queued !== undefined) return resolve(queued);
      const timer = setTimeout(() => reject(new Error("ws timeout")), 5_000);
      waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  return { ws, open, next };
}

test("the browser guard honors the public (front door) port", () => {
  const req = (origin: string) =>
    new Request("http://127.0.0.1:3010/actions", {
      headers: { host: "127.0.0.1:3010", origin },
    });
  // The browser addressed the front door, not the copy.
  expect(browserRequestAllowed(req("http://127.0.0.1:3080"), 3080)).toBe(true);
  expect(browserRequestAllowed(req("http://127.0.0.1:3010"), 3080)).toBe(false);
  // A foreign origin never matches, whichever port is public.
  expect(browserRequestAllowed(req("http://evil.example"), 3080)).toBe(false);
});

test("the stable port flips between slots and keeps sockets on their backend", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const script = join(dir, "server.ts");
  await writeFile(script, BACKEND_CODE);
  const front = freePort();
  const a = await startBackend(script, "A");
  const b = await startBackend(script, "B");
  const record = (pid: number, port: number) =>
    JSON.stringify({ piece: "main", pid, port, startedAt: new Date(0).toISOString() });
  // Legacy layout first: the root pidfile names A.
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: { ...process.env, FRONT_PORT: String(front), SUPERVISOR_DIR: dir },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${front}`;
  const get = (host = `127.0.0.1:${front}`, org = origin) =>
    fetch(`http://127.0.0.1:${front}/x`, { headers: { host, origin: org } });
  try {
    // Wait for the door.
    let up = false;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      try {
        up = (await get()).status === 200;
      } catch {}
      if (up) break;
      await sleep(50);
    }
    expect(up).toBe(true);

    // Host and Origin reach the backend verbatim.
    const first = await (await get()).text();
    expect(first).toBe(`A:127.0.0.1:${front}:${origin}`);

    // An open socket stays on its backend across the flip.
    const old = wsClient(`ws://127.0.0.1:${front}/terminal/one`, origin);
    await old.open;
    expect(await old.next()).toBe(`A-ws:127.0.0.1:${front}:${origin}`);

    // Flip: green becomes active.
    await mkdir(join(dir, "green"), { recursive: true });
    await writeFile(join(dir, "green", "main.json"), record(b.proc.pid, b.port));
    await writeActiveSlot("green", dir);

    expect(await (await get()).text()).toBe(`B:127.0.0.1:${front}:${origin}`);
    const fresh = wsClient(`ws://127.0.0.1:${front}/terminal/two`, origin);
    await fresh.open;
    expect(await fresh.next()).toBe(`B-ws:127.0.0.1:${front}:${origin}`);

    old.ws.send("hello");
    expect(await old.next()).toBe("A:hello");
    fresh.ws.send("hello");
    expect(await fresh.next()).toBe("B:hello");
    old.ws.close();
    fresh.ws.close();

    // The door is the guard: a foreign Host or Origin is refused here.
    expect((await get("attacker.example", origin)).status).toBe(403);
    expect((await get(`127.0.0.1:${front}`, "https://evil.example")).status).toBe(403);

    // A pointer to a slot with no live piece fails loudly, not to a stranger.
    const dead = await deadPid();
    await writeFile(join(dir, "green", "main.json"), record(dead, b.port));
    const missing = await get();
    expect(missing.status).toBe(503);
    expect(await missing.text()).toContain("not running");
  } finally {
    try {
      door.kill("SIGTERM");
    } catch {}
    await door.exited;
    for (const backend of [a, b]) {
      try {
        backend.proc.kill("SIGTERM");
      } catch {}
      await backend.proc.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
