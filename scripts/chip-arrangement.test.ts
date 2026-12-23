// Chip arrangement: normalization protects the chat chip, and the document
// round-trips through a throwaway server with a temp SQLite DB. Nothing live.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { CHIP_IDS, normalizeChipArrangement } from "../server/src/actions/chips";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/chip-arrangement-test-";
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

test("normalization clamps spots, drops unknowns, and never baskets chat", () => {
  const base = normalizeChipArrangement(null);
  for (const id of CHIP_IDS) expect(base.spots[id]).toBeNull();
  expect(base.basket).toEqual([]);

  const doc = normalizeChipArrangement({
    version: 1,
    spots: {
      dock: { x: 120, y: -5 },
      camera: null,
      nope: { x: 1, y: 1 },
      chat: { x: 50, y: 50 },
    },
    basket: ["terminal", "chat", "terminal", "nope", "dock"],
  });
  expect(doc.spots.dock).toEqual({ x: 100, y: 0 });
  expect(doc.spots.camera).toBeNull();
  expect(doc.spots.chat).toEqual({ x: 50, y: 50 });
  expect(doc.spots.terminal).toBeNull();
  // Deduped, unknown dropped, chat (protected) always stripped.
  expect(doc.basket).toEqual(["terminal", "dock"]);

  // Malformed input normalizes to defaults, never throws.
  expect(normalizeChipArrangement("garbage")).toEqual(base);
  expect(normalizeChipArrangement({ spots: { dock: { x: "a" } } })).toEqual(base);
});

test("the chip arrangement round-trips through the running server", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const port = freePort();
  const sidecar = freePort();
  for (const sub of ["blobs", "cartridges"]) {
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
  type Doc = {
    version: 1;
    spots: Record<string, { x: number; y: number } | null>;
    basket: string[];
    stored: boolean;
  };
  const post = async (action: string, args: unknown): Promise<Doc> => {
    const res = await fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Doc;
  };
  try {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !(await healthy(`http://127.0.0.1:${port}/health`))) {
      await sleep(100);
    }

    // Nothing stored yet.
    const initial = await post("getChipArrangement", {});
    expect(initial.stored).toBe(false);
    expect(initial.spots.dock).toBeNull();
    expect(initial.basket).toEqual([]);

    // Save a move + a basket that tries to hide the chat chip.
    const saved = await post("saveChipArrangement", {
      spots: { dock: { x: 10, y: 12 }, chat: { x: 90, y: 50 } },
      basket: ["terminal", "chat"],
    });
    expect(saved.stored).toBe(true);
    expect(saved.spots.dock).toEqual({ x: 10, y: 12 });
    expect(saved.spots.chat).toEqual({ x: 90, y: 50 });
    expect(saved.basket).toEqual(["terminal"]);
    expect(await post("getChipArrangement", {})).toEqual(saved);

    // Partial saves merge: moving one chip home keeps the rest.
    const merged = await post("saveChipArrangement", {
      spots: { dock: null },
    });
    expect(merged.spots.dock).toBeNull();
    expect(merged.spots.chat).toEqual({ x: 90, y: 50 });
    expect(merged.basket).toEqual(["terminal"]);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
