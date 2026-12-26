// Chip arrangement: normalization (including the basket and tray spot) and
// the document round-trips through a throwaway server with a temp SQLite DB.
// Nothing live.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { CHIP_IDS, normalizeChipArrangement } from "../server/src/actions/chips";
import {
  centerPositionFromSpot,
  hasShellPositionsToReset,
} from "../client/src/preview-drag";
import {
  CHIP_BASKET_IDS,
  putChipsInBasket,
  takeChipsFromBasket,
} from "../client/src/chip-basket";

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

test("normalization clamps spots, drops unknowns, and allows chat in the basket", () => {
  const base = normalizeChipArrangement(null);
  for (const id of CHIP_IDS) expect(base.spots[id]).toBeNull();
  expect(base.basket).toEqual([]);
  expect(base.trayHidden).toBe(false);
  expect(base.basketTray).toBeNull();
  expect(base.basketTrayColor).toBeNull();
  expect(normalizeChipArrangement({ trayHidden: true }).trayHidden).toBe(true);
  expect(
    normalizeChipArrangement({ basketTray: { x: 150, y: -5 } }).basketTray,
  ).toEqual({ x: 100, y: 0 });
  expect(
    normalizeChipArrangement({ basketTrayColor: "pink" }).basketTrayColor,
  ).toBe("pink");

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
  // Deduped, unknown dropped; every stage chip (including chat) is allowed.
  expect(doc.basket).toEqual(["terminal", "chat", "dock"]);

  // Malformed input normalizes to defaults, never throws.
  expect(normalizeChipArrangement("garbage")).toEqual(base);
  expect(normalizeChipArrangement({ spots: { dock: { x: "a" } } })).toEqual(base);

  // The preview spot defaults null, clamps like chip spots, and
  // malformed values fall back to null.
  expect(base.preview).toEqual({ terminal: null, chat: null, camera: null });
  expect(
    normalizeChipArrangement({ preview: { terminal: { x: 150, y: -5 } } })
      .preview,
  ).toEqual({ terminal: { x: 100, y: 0 }, chat: null, camera: null });
  expect(
    normalizeChipArrangement({ preview: { terminal: "junk" } }).preview,
  ).toEqual({ terminal: null, chat: null, camera: null });
  expect(normalizeChipArrangement({ preview: {} }).preview).toEqual({
    terminal: null,
    chat: null,
    camera: null,
  });
  // Legacy carry-over: a doc stored before the rename keeps its spot
  // under preview.canvas; normalization migrates it to preview.camera.
  expect(
    normalizeChipArrangement({ preview: { canvas: { x: 15, y: 55 } } })
      .preview.camera,
  ).toEqual({ x: 15, y: 55 });

  // The input bar piece defaults both fields null, clamps its spot,
  // and only accepts known tint names.
  expect(base.inputBar).toEqual({ spot: null, color: null });
  expect(
    normalizeChipArrangement({
      inputBar: { spot: { x: 150, y: -5 }, color: "pink" },
    }).inputBar,
  ).toEqual({ spot: { x: 100, y: 0 }, color: "pink" });
  // An unknown tint fails the whole request parse, so — like every
  // other field — the document falls back to defaults wholesale.
  expect(
    normalizeChipArrangement({
      inputBar: { spot: { x: 10, y: 10 }, color: "magenta" },
    }).inputBar,
  ).toEqual({ spot: null, color: null });
});

test("reset chip positions sees every chip, basket entry, preview card, and the input bar", () => {
  const empty = {
    spots: {
      dock: null,
      camera: null,
      chat: null,
      terminal: null,
      canvas: null,
      avatar: null,
    },
    basket: [],
    preview: { terminal: null, chat: null, camera: null },
    inputBar: { spot: null, color: null },
  };
  expect(hasShellPositionsToReset(empty)).toBe(false);
  for (const id of CHIP_IDS) {
    expect(
      hasShellPositionsToReset({
        ...empty,
        spots: { ...empty.spots, [id]: { x: 10, y: 12 } },
      }),
    ).toBe(true);
  }
  expect(hasShellPositionsToReset({ ...empty, basket: ["terminal"] })).toBe(
    true,
  );
  for (const kind of ["terminal", "chat", "camera"] as const) {
    expect(
      hasShellPositionsToReset({
        ...empty,
        preview: { ...empty.preview, [kind]: { x: 10, y: 12 } },
      }),
    ).toBe(true);
  }
  expect(
    hasShellPositionsToReset({
      ...empty,
      inputBar: { spot: { x: 10, y: 12 }, color: null },
    }),
  ).toBe(true);
  expect(
    hasShellPositionsToReset({
      ...empty,
      inputBar: { spot: null, color: "pink" },
    }),
  ).toBe(true);
  expect(hasShellPositionsToReset({ ...empty, trayHidden: true })).toBe(true);
  expect(
    hasShellPositionsToReset({
      ...empty,
      basketTray: { x: 20, y: 30 },
    }),
  ).toBe(true);
  expect(
    hasShellPositionsToReset({ ...empty, basketTrayColor: "pink" }),
  ).toBe(true);
});

test("basket helpers allow chat, dedupe, preserve order, and restore ids", () => {
  expect([...CHIP_BASKET_IDS].sort()).toEqual([...CHIP_IDS].sort());
  expect(putChipsInBasket([], ["terminal", "chat", "dock", "terminal"])).toEqual([
    "terminal",
    "chat",
    "dock",
  ]);
  expect(putChipsInBasket(["terminal"], ["dock", "terminal"])).toEqual([
    "terminal",
    "dock",
  ]);
  expect(takeChipsFromBasket(["terminal", "dock", "canvas"], ["dock"])).toEqual([
    "terminal",
    "canvas",
  ]);
  expect(takeChipsFromBasket(["terminal", "chat"], ["chat"])).toEqual([
    "terminal",
  ]);
});

test("basket tray position clamps to the viewport on restore", () => {
  expect(centerPositionFromSpot({ x: 0, y: 0 }, 390, 844, 72, 40)).toEqual({
    left: 8,
    top: 8,
  });
  expect(centerPositionFromSpot({ x: 100, y: 100 }, 390, 844, 72, 40)).toEqual({
    left: 310,
    top: 796,
  });
  expect(centerPositionFromSpot({ x: 50, y: 50 }, 1280, 800, 72, 40)).toEqual({
    left: 604,
    top: 380,
  });
});

test("the reset action clears every chip, preview card, and the input bar", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(join(import.meta.dir, "..", "client/src/App.tsx"), "utf8");
  expect(src).toContain("hasShellPositionsToReset({");
  expect(src).toContain("setTerminalPreviewSpot(null)");
  expect(src).toContain("setChatPreviewSpot(null)");
  expect(src).toContain("setCameraPreviewSpot(null)");
  expect(src).toContain("setInputBarSpot(null)");
  expect(src).toContain("setInputBarColor(null)");
  expect(src).toContain(
    "preview: { terminal: null, chat: null, camera: null }",
  );
  expect(src).toContain("inputBar: { spot: null, color: null }");
  expect(src).toContain("basketTray: null");
  expect(src).toContain("basketTrayColor: null");
});

test("the basket has a visible registry control, a hideable/draggable tray, and avatar put/take", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(join(import.meta.dir, "..", "client/src/App.tsx"), "utf8");
  const registry = await readFile(
    join(import.meta.dir, "..", "client/src/registry.ts"),
    "utf8",
  );
  const serverChips = await readFile(
    join(import.meta.dir, "..", "server/src/actions/chips.ts"),
    "utf8",
  );
  expect(registry).toContain('id: "chip-basket"');
  expect(src).toContain('case "chip-basket":');
  expect(src).toContain('aria-label="Hide chip basket tray"');
  expect(src).toContain('aria-label="Show chip basket tray"');
  expect(src).toContain('aria-label="Move chip basket tray"');
  expect(src).toContain("onPointerDown={startBasketTrayDrag}");
  expect(src).toContain("persistBasketTrayHidden");
  expect(src).toContain("persistBasketTraySpot");
  expect(src).toContain("putBasketTargets(targets)");
  expect(src).toContain("takeBasketTargets(targets)");
  // Every chip, chat included, can be basketed and retrieved now.
  expect(src).not.toContain('id !== "chat"');
  expect(serverChips).not.toContain("PROTECTED_CHIP");
  expect(src).not.toContain("always visible");
  // The tray renders above the chat page so a basketed chat chip is
  // retrievable there too.
  expect(src).toContain('z-[50] flex flex-col');
  // Avatar basket commands are not gated on the tray being visible.
  const start = src.indexOf('detail.op === "basket"');
  const end = src.indexOf(
    'window.addEventListener("interface-robot:chip-command"',
    start,
  );
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  expect(src.slice(start, end)).not.toContain("chipBasketTrayHidden");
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
    preview: {
      terminal: { x: number; y: number } | null;
      chat: { x: number; y: number } | null;
      camera: { x: number; y: number } | null;
    };
    inputBar: {
      spot: { x: number; y: number } | null;
      color: string | null;
    };
    trayHidden: boolean;
    basketTray: { x: number; y: number } | null;
    basketTrayColor: string | null;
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
    expect(initial.trayHidden).toBe(false);
    expect(initial.basketTray).toBeNull();
    expect(initial.basketTrayColor).toBeNull();

    // Save a move + a basket that includes the chat chip (now allowed).
    const saved = await post("saveChipArrangement", {
      spots: { dock: { x: 10, y: 12 }, chat: { x: 90, y: 50 } },
      basket: ["terminal", "chat"],
    });
    expect(saved.stored).toBe(true);
    expect(saved.spots.dock).toEqual({ x: 10, y: 12 });
    expect(saved.spots.chat).toEqual({ x: 90, y: 50 });
    expect(saved.basket).toEqual(["terminal", "chat"]);
    expect(await post("getChipArrangement", {})).toEqual(saved);

    // Partial saves merge: moving one chip home keeps the rest.
    const merged = await post("saveChipArrangement", {
      spots: { dock: null },
    });
    expect(merged.spots.dock).toBeNull();
    expect(merged.spots.chat).toEqual({ x: 90, y: 50 });
    expect(merged.basket).toEqual(["terminal", "chat"]);
    expect(merged.preview).toEqual({ terminal: null, chat: null, camera: null });

    // The preview spot merges the same way in both directions: saving
    // it keeps spots/basket, and a spots-only save keeps it.
    const withPreview = await post("saveChipArrangement", {
      preview: { terminal: { x: 25, y: 40 } },
    });
    expect(withPreview.preview.terminal).toEqual({ x: 25, y: 40 });
    expect(withPreview.spots.chat).toEqual({ x: 90, y: 50 });
    expect(withPreview.basket).toEqual(["terminal", "chat"]);
    const afterPreview = await post("saveChipArrangement", {
      spots: { dock: { x: 5, y: 5 } },
    });
    expect(afterPreview.preview.terminal).toEqual({ x: 25, y: 40 });
    const cleared = await post("saveChipArrangement", {
      preview: { terminal: null },
    });
    expect(cleared.preview.terminal).toBeNull();

    // The chat preview spot merges independently of the terminal spot.
    const withChat = await post("saveChipArrangement", {
      preview: { chat: { x: 33, y: 44 } },
    });
    expect(withChat.preview.chat).toEqual({ x: 33, y: 44 });
    expect(withChat.preview.terminal).toBeNull();
    const afterChat = await post("saveChipArrangement", {
      preview: { terminal: { x: 10, y: 10 } },
    });
    expect(afterChat.preview.chat).toEqual({ x: 33, y: 44 });
    expect(afterChat.preview.terminal).toEqual({ x: 10, y: 10 });

    // The camera preview spot merges independently the same way.
    const withCanvas = await post("saveChipArrangement", {
      preview: { camera: { x: 15, y: 55 } },
    });
    expect(withCanvas.preview.camera).toEqual({ x: 15, y: 55 });
    expect(withCanvas.preview.chat).toEqual({ x: 33, y: 44 });
    expect(withCanvas.preview.terminal).toEqual({ x: 10, y: 10 });
    const cameraCleared = await post("saveChipArrangement", {
      preview: { camera: null },
    });
    expect(cameraCleared.preview.camera).toBeNull();
    expect(cameraCleared.preview.chat).toEqual({ x: 33, y: 44 });

    // The input bar piece merges per field, like the preview spots:
    // saving its spot+tint leaves everything else untouched, and a
    // later spots-only save keeps both.
    const withBar = await post("saveChipArrangement", {
      inputBar: { spot: { x: 50, y: 92 }, color: "amber" },
    });
    expect(withBar.inputBar).toEqual({
      spot: { x: 50, y: 92 },
      color: "amber",
    });
    expect(withBar.preview.chat).toEqual({ x: 33, y: 44 });
    const recolored = await post("saveChipArrangement", {
      inputBar: { color: "blue" },
    });
    expect(recolored.inputBar).toEqual({
      spot: { x: 50, y: 92 },
      color: "blue",
    });
    const barCleared = await post("saveChipArrangement", {
      inputBar: { spot: null, color: null },
    });
    expect(barCleared.inputBar).toEqual({ spot: null, color: null });

    // Hiding the tray is its own field: it persists, keeps the basket and
    // every other field, and can be restored independently.
    const trayHidden = await post("saveChipArrangement", {
      trayHidden: true,
    });
    expect(trayHidden.trayHidden).toBe(true);
    expect(trayHidden.basket).toEqual(["terminal", "chat"]);
    expect(trayHidden.preview.chat).toEqual({ x: 33, y: 44 });
    const trayStays = await post("saveChipArrangement", {
      spots: { dock: null },
    });
    expect(trayStays.trayHidden).toBe(true);
    expect(trayStays.basket).toEqual(["terminal", "chat"]);
    const trayShown = await post("saveChipArrangement", {
      trayHidden: false,
    });
    expect(trayShown.trayHidden).toBe(false);
    expect(trayShown.basket).toEqual(["terminal", "chat"]);

    // The tray's persisted spot merges the same way and can be cleared.
    const withTraySpot = await post("saveChipArrangement", {
      basketTray: { x: 50, y: 60 },
    });
    expect(withTraySpot.basketTray).toEqual({ x: 50, y: 60 });
    expect(withTraySpot.basket).toEqual(["terminal", "chat"]);
    const afterTraySpot = await post("saveChipArrangement", {
      trayHidden: true,
    });
    expect(afterTraySpot.basketTray).toEqual({ x: 50, y: 60 });
    const traySpotCleared = await post("saveChipArrangement", {
      basketTray: null,
    });
    expect(traySpotCleared.basketTray).toBeNull();

    // The tray tint merges independently and clears with null.
    const trayColored = await post("saveChipArrangement", {
      basketTrayColor: "pink",
    });
    expect(trayColored.basketTrayColor).toBe("pink");
    expect(trayColored.basket).toEqual(["terminal", "chat"]);
    const trayColorKept = await post("saveChipArrangement", {
      trayHidden: false,
    });
    expect(trayColorKept.basketTrayColor).toBe("pink");
    const trayColorCleared = await post("saveChipArrangement", {
      basketTrayColor: null,
    });
    expect(trayColorCleared.basketTrayColor).toBeNull();
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
