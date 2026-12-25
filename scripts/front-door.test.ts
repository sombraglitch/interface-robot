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
 *  identity then echoes name:message, /sse streams name-sse events. */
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
    if (new URL(req.url).pathname === "/sse") {
      const enc = new TextEncoder();
      let timer;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(enc.encode("data: " + name + "-sse-0\\n\\n"));
          timer = setInterval(() => {
            try { controller.enqueue(enc.encode("data: " + name + "-sse-tick\\n\\n")); } catch {}
          }, 120);
        },
        cancel() { clearInterval(timer); },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    }
    if (new URL(req.url).pathname === "/sse-finite") {
      const enc = new TextEncoder();
      const NL = String.fromCharCode(10);
      const stream = new ReadableStream({
        start(controller) {
          for (let i = 0; i < 3; i++) {
            controller.enqueue(enc.encode("data: " + name + "-finite-" + i + NL + NL));
          }
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    }
    if (new URL(req.url).pathname === "/sse-error") {
      const enc = new TextEncoder();
      const NL = String.fromCharCode(10);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(enc.encode("data: " + name + "-error-0" + NL + NL));
          setTimeout(() => controller.error(new Error("backend boom")), 300);
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    }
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

/** An SSE reader yielding one `data:` event at a time from a stream body. */
function eventReader(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  return {
    cancel: () => reader.cancel().catch(() => {}),
    next: async (): Promise<string> => {
      const deadline = Date.now() + 10_000;
      for (;;) {
        const at = buf.indexOf("\n\n");
        if (at >= 0) {
          const ev = buf.slice(0, at);
          buf = buf.slice(at + 2);
          return ev;
        }
        if (Date.now() > deadline) throw new Error("sse timeout, buffered: " + buf);
        const { done, value } = await reader.read();
        if (done) throw new Error("sse stream ended");
        buf += decoder.decode(value, { stream: true });
      }
    },
  };
}

/** A WS client with an inbox so messages can be awaited in order. */
function wsClient(url: string, origin: string) {
  const messages: string[] = [];
  const waiters: ((m: string) => void)[] = [];
  const ws = new WebSocket(url, {
    headers: { origin },
  } as unknown as string[]);
  const closed = new Promise<{ code: number; reason: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("ws did not close")), 5_000);
    ws.onclose = (event) => {
      clearTimeout(timer);
      resolve({ code: event.code, reason: event.reason });
    };
  });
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
  return { ws, open, next, closed };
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

test("the stable port flips between slots and drains pinned sockets after the grace", async () => {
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
    env: {
      ...process.env,
      FRONT_PORT: String(front),
      SUPERVISOR_DIR: dir,
      FRONT_DOOR_DRAIN_GRACE_MS: "800",
    },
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
    // Drain: after the grace, the door closes the old backend's pinned
    // socket with 1012 (clients reconnect onto the new backend).
    const drained = await old.closed;
    expect(drained.code).toBe(1012);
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

// SSE: a stream forwards through the door event-by-event (not buffered
// to completion), an already-open stream keeps reading from its backend
// inside the drain grace and is terminated after it, and a stream
// opened after the flip reads from the new backend.
test("SSE streams forward through the door and drain after a flip grace", async () => {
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
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: {
      ...process.env,
      FRONT_PORT: String(front),
      SUPERVISOR_DIR: dir,
      FRONT_DOOR_DRAIN_GRACE_MS: "800",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${front}`;
  const openStream = async () => {
    const res = await fetch(`http://127.0.0.1:${front}/sse`, {
      headers: { host: `127.0.0.1:${front}`, origin },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    return eventReader(res.body!);
  };
  let first: ReturnType<typeof eventReader> | undefined;
  let second: ReturnType<typeof eventReader> | undefined;
  try {
    // Wait for the door via a proxied request.
    const deadline = Date.now() + 15_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${front}/x`, {
          headers: { host: `127.0.0.1:${front}`, origin },
        })).status === 200;
      } catch {}
      if (!up) await sleep(50);
    }
    expect(up).toBe(true);

    first = await openStream();
    expect(await first.next()).toContain("A-sse-0");

    // Flip while the stream is open.
    await mkdir(join(dir, "green"), { recursive: true });
    await writeFile(join(dir, "green", "main.json"), record(b.proc.pid, b.port));
    await writeActiveSlot("green", dir);

    // The open stream keeps reading from A; a fresh stream reads from B.
    expect(await first.next()).toContain("A-sse-tick");
    second = await openStream();
    expect(await second.next()).toContain("B-sse-0");
    // Drain: after the grace the old backend's stream is terminated by
    // the door (its reader ends/errors); a reconnect would land on B.
    let terminated = false;
    const termDeadline = Date.now() + 5000;
    while (Date.now() < termDeadline && !terminated) {
      try {
        await first.next();
      } catch {
        terminated = true;
      }
    }
    expect(terminated).toBe(true);
  } finally {
    await first?.cancel();
    await second?.cancel();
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

// SSE lifecycle: tracked streams are removed on EVERY termination path
// — natural end, upstream error, and downstream cancellation — proven
// via the door's /healthz tracked counts returning to zero.
test("SSE stream tracking cleans up on end, error, and client cancel", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const script = join(dir, "server.ts");
  await writeFile(script, BACKEND_CODE);
  const front = freePort();
  const a = await startBackend(script, "A");
  const record = (pid: number, port: number) =>
    JSON.stringify({ piece: "main", pid, port, startedAt: new Date(0).toISOString() });
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: {
      ...process.env,
      FRONT_PORT: String(front),
      SUPERVISOR_DIR: dir,
      FRONT_DOOR_DRAIN_GRACE_MS: "800",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${front}`;
  const headers = { host: `127.0.0.1:${front}`, origin };
  const streamCount = async (): Promise<number> => {
    const res = await fetch(`http://127.0.0.1:${front}/healthz`);
    const body = (await res.json()) as { streams?: number };
    return body.streams ?? -1;
  };
  const waitStreamCount = async (want: number): Promise<boolean> => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if ((await streamCount().catch(() => -1)) === want) return true;
      await sleep(100);
    }
    return false;
  };
  try {
    // Wait for the door via a proxied request.
    const deadline = Date.now() + 15_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${front}/x`, { headers })).status === 200;
      } catch {}
      if (!up) await sleep(50);
    }
    expect(up).toBe(true);
    expect(await streamCount()).toBe(0);

    // Natural end: finite stream runs to completion.
    const finite = await fetch(`http://127.0.0.1:${front}/sse-finite`, { headers });
    expect(finite.status).toBe(200);
    expect(await finite.text()).toContain("A-finite-2");
    expect(await waitStreamCount(0)).toBe(true);

    // Upstream error: first event arrives, then the stream errors.
    const failing = await fetch(`http://127.0.0.1:${front}/sse-error`, { headers });
    expect(failing.status).toBe(200);
    const failingReader = eventReader(failing.body!);
    expect(await failingReader.next()).toContain("A-error-0");
    let failingDone = false;
    try {
      await failingReader.next();
    } catch {
      failingDone = true;
    }
    expect(failingDone).toBe(true);
    expect(await waitStreamCount(0)).toBe(true);

    // Downstream cancellation: read one event, then close the whole
    // fetch (what a real EventSource.close() does — reader.cancel()
    // alone doesn't reliably close the socket under Bun 1.3.x).
    const ac = new AbortController();
    const infinite = await fetch(`http://127.0.0.1:${front}/sse`, {
      headers,
      signal: ac.signal,
    });
    expect(infinite.status).toBe(200);
    const reader = eventReader(infinite.body!);
    expect(await reader.next()).toContain("A-sse-0");
    expect(await waitStreamCount(1)).toBe(true);
    ac.abort();
    expect(await waitStreamCount(0)).toBe(true);
  } finally {
    try {
      door.kill("SIGTERM");
    } catch {}
    await door.exited;
    try {
      a.proc.kill("SIGTERM");
    } catch {}
    await a.proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

// Drain trigger without traffic: flipping the pointer while no further
// requests arrive must still drain the old backend's pinned sockets
// (the door observes the pointer file; it does not wait for a request).
test("a flip with no following traffic still drains pinned sockets", async () => {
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
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: {
      ...process.env,
      FRONT_PORT: String(front),
      SUPERVISOR_DIR: dir,
      FRONT_DOOR_DRAIN_GRACE_MS: "800",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${front}`;
  try {
    const deadline = Date.now() + 15_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${front}/x`, {
          headers: { host: `127.0.0.1:${front}`, origin },
        })).status === 200;
      } catch {}
      if (!up) await sleep(50);
    }
    expect(up).toBe(true);

    const pinned = wsClient(`ws://127.0.0.1:${front}/terminal/one`, origin);
    await pinned.open;
    expect(await pinned.next()).toContain("A-ws:");

    // Flip the pointer and then make NO further requests: the drain
    // must still fire (pointer observation), closing the socket 1012
    // after the grace. The wsClient close watchdog is 5s.
    await mkdir(join(dir, "green"), { recursive: true });
    await writeFile(join(dir, "green", "main.json"), record(b.proc.pid, b.port));
    await writeActiveSlot("green", dir);
    const drained = await pinned.closed;
    expect(drained.code).toBe(1012);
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

// /sidecar proxy: the door forwards /sidecar/* to the ACTIVE slot's
// sidecar (prefix stripped), flipping with the pointer — while
// /sidecar/terminal/* stays on the main path (the B echo, not a
// sidecar identity, proves it never reached the sidecar backends).
test("the door proxies /sidecar to the active slot's sidecar", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const script = join(dir, "server.ts");
  await writeFile(script, BACKEND_CODE);
  const front = freePort();
  const a = await startBackend(script, "A");
  const b = await startBackend(script, "B");
  const sideA = await startBackend(script, "SA");
  const sideB = await startBackend(script, "SB");
  const record = (pid: number, port: number) =>
    JSON.stringify({ piece: "main", pid, port, startedAt: new Date(0).toISOString() });
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: {
      ...process.env,
      FRONT_PORT: String(front),
      SUPERVISOR_DIR: dir,
      FRONT_DOOR_DRAIN_GRACE_MS: "800",
      BLUE_SIDECAR_PORT: String(sideA.port),
      GREEN_SIDECAR_PORT: String(sideB.port),
      SIDECAR_PORT: String(sideA.port),
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const origin = `http://127.0.0.1:${front}`;
  const headers = { host: `127.0.0.1:${front}`, origin };
  const get = async (path: string) =>
    (await fetch(`http://127.0.0.1:${front}${path}`, { headers })).text();
  try {
    const deadline = Date.now() + 15_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${front}/x`, { headers })).status === 200;
      } catch {}
      if (!up) await sleep(50);
    }
    expect(up).toBe(true);

    // Legacy layout: /sidecar reaches A's sidecar (SA identity echo,
    // with the door's Host forwarded verbatim).
    expect(await get("/sidecar/api/cartridges")).toContain(`SA:127.0.0.1:${front}:${origin}`);

    // Flip to green: the same path now lands on B's sidecar.
    await mkdir(join(dir, "green"), { recursive: true });
    await writeFile(join(dir, "green", "main.json"), record(b.proc.pid, b.port));
    await writeActiveSlot("green", dir);
    expect(await get("/sidecar/api/cartridges")).toContain("SB:");

    // A fresh stream socket after the flip also lands on SB.
    const ws = wsClient(`ws://127.0.0.1:${front}/sidecar/api/cartridge/x/stream`, origin);
    await ws.open;
    expect(await ws.next()).toContain("SB-ws:");
    ws.ws.close();

    // Terminal exception: /sidecar/terminal/* stays on the MAIN path
    // (B's identity, not SB's) — the main proxy owns the peer rule
    // and the detached-service wake.
    expect(await get("/sidecar/terminal/abc")).toContain("B:");
  } finally {
    try {
      door.kill("SIGTERM");
    } catch {}
    await door.exited;
    for (const backend of [a, b, sideA, sideB]) {
      try {
        backend.proc.kill("SIGTERM");
      } catch {}
      await backend.proc.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);

// Regression: a browser on the Serve sidecar mount sends Origin
// https://<host>:8443 — the door must accept it when it names the
// addressed host (the 8443 repoint depended on this), and refuse
// ported origins naming any other host.
test("the door accepts ported ts.net origins naming its host", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const script = join(dir, "server.ts");
  await writeFile(script, BACKEND_CODE);
  const front = freePort();
  const a = await startBackend(script, "A");
  const record = (pid: number, port: number) =>
    JSON.stringify({ piece: "main", pid, port, startedAt: new Date(0).toISOString() });
  await writeFile(join(dir, "main.json"), record(a.proc.pid, a.port));
  const door = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "front-door.ts")],
    cwd: repoRoot,
    env: { ...process.env, FRONT_PORT: String(front), SUPERVISOR_DIR: dir },
    stdout: "ignore",
    stderr: "ignore",
  });
  const get = async (host: string, origin: string) => {
    const res = await fetch(`http://127.0.0.1:${front}/x`, {
      headers: { host, origin },
    });
    return { status: res.status, text: await res.text() };
  };
  try {
    const deadline = Date.now() + 15_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await get(`doorport.ts.net:${front}`, "https://doorport.ts.net")).status === 200;
      } catch {}
      if (!up) await sleep(50);
    }
    expect(up).toBe(true);

    const ported = await get(`doorport.ts.net:${front}`, "https://doorport.ts.net:8443");
    expect(ported.status).toBe(200);
    expect(ported.text).toContain("https://doorport.ts.net:8443");

    const foreign = await get(`doorport.ts.net:${front}`, "https://other.ts.net:8443");
    expect(foreign.status).toBe(403);
  } finally {
    try {
      door.kill("SIGTERM");
    } catch {}
    await door.exited;
    try {
      a.proc.kill("SIGTERM");
    } catch {}
    await a.proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
