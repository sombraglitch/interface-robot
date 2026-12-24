// Wiring-map save concurrency guard: a stale baseVersion is rejected
// with nothing written, a current one lands and bumps the version,
// and omitting baseVersion keeps the old unconditional write.
// Throwaway server + temp DB under /tmp/opencode; live data untouched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/map-save-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

test("saveMap rejects a stale baseVersion and writes nothing", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const port = freePort();
  const sidecar = freePort();
  for (const sub of ["blobs", "cartridges", "run"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  const proc = Bun.spawn({
    cmd: [process.execPath, "server/src/server.ts"],
    cwd: repoRoot,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      SIDECAR_PORT: String(sidecar),
      SUPERVISOR_DIR: join(dir, "run"),
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const postRaw = async (action: string, args: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${port}/health`)).ok;
      } catch {
        await sleep(100);
      }
    }
    expect(up).toBe(true);

    const before = await postRaw("getMap", {});
    expect(before.body.version).toBe(0);
    expect(before.body.map).toBeNull();

    const seeded = await postRaw("seedMap", {});
    expect(seeded.status).toBe(200);
    expect(seeded.body.version).toBe(1);
    const seedMap = seeded.body.map;
    const nodeId = seedMap.nodes[0].id as string;

    const edited = (label: string) => ({
      ...seedMap,
      nodes: seedMap.nodes.map((n: any, i: number) =>
        i === 0 ? { ...n, label } : n,
      ),
    });

    // Current baseVersion lands and bumps.
    const first = await postRaw("saveMap", {
      map: edited("First Edit"),
      baseVersion: 1,
    });
    expect(first.status).toBe(200);
    expect(first.body.version).toBe(2);

    // Stale baseVersion (another tab saving from version 1) rejects
    // and writes nothing.
    const stale = await postRaw("saveMap", {
      map: edited("Stale Edit"),
      baseVersion: 1,
    });
    expect(stale.status).not.toBe(200);
    expect(String(stale.body.error)).toContain("changed since you loaded");
    const after = await postRaw("getMap", {});
    expect(after.body.version).toBe(2);
    expect(
      after.body.map.nodes.find((n: any) => n.id === nodeId)?.label,
    ).toBe("First Edit");

    // The current version lands again.
    const second = await postRaw("saveMap", {
      map: edited("Second Edit"),
      baseVersion: 2,
    });
    expect(second.status).toBe(200);
    expect(second.body.version).toBe(3);

    // Omitting baseVersion keeps the old unconditional write.
    const unguarded = await postRaw("saveMap", { map: edited("Unguarded") });
    expect(unguarded.status).toBe(200);
    expect(unguarded.body.version).toBe(4);
    expect(nodeId).toBeTruthy();
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
