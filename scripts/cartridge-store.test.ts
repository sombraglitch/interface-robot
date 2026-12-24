// Cartridge store tests (roadmap Phase 2). Run isolated from the app's
// real cartridges:
//
//   SIDECAR_DIR=/tmp/opencode/cartridge-test bun test scripts/cartridge-store.test.ts
//
// The store resolves its root at import time from SIDECAR_DIR, so the
// env var must be set on the command line.

import { test, expect } from "bun:test";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CARTRIDGE_ROOT,
  deleteCartridge,
  listCartridges,
  pinCartridge,
  readCartridge,
  safeCartridgeFile,
  writeCartridge,
  writeCartridgeState,
} from "../server/src/cartridge-store";

const root = CARTRIDGE_ROOT;

// Safety gate BEFORE anything touches the disk (review note): these
// tests wipe their root, and the store resolves it from SIDECAR_DIR at
// import time. Without the env var that root is the app's real
// data/cartridges — refuse to run rather than delete real cartridges.
if (!process.env.SIDECAR_DIR || !root.includes("cartridge-test")) {
  throw new Error(
    `Refusing to run: cartridge root resolved to "${root}". ` +
      "Set SIDECAR_DIR to an isolated test dir, e.g. " +
      "SIDECAR_DIR=/tmp/opencode/cartridge-test bun test scripts/cartridge-store.test.ts",
  );
}

test("root is the isolated test dir", async () => {
  // Assert first, delete second (review note): prove this is the
  // throwaway dir before the rm can wipe anything.
  expect(root).not.toBe(`${process.cwd()}/data/cartridges`);
  expect(root.includes("cartridge-test")).toBe(true);
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
});

test("write creates a real folder: manifest, entry slots, state", async () => {
  const id = await writeCartridge({
    title: "Dragon Game",
    kind: "game",
    slots: {
      html: "<h1>dragon</h1>",
      css: "h1 { color: purple; }",
      js: "window.cartridge.setState({ score: 1 });",
    },
    state: { score: 7, level: 2 },
  });
  expect(id).toBe("dragon-game");
  const manifest = JSON.parse(
    await readFile(join(root, id, "manifest.json"), "utf8"),
  );
  expect(manifest.title).toBe("Dragon Game");
  expect(manifest.entry).toEqual({
    html: "index.html",
    css: "style.css",
    js: "main.js",
  });
  expect(await readFile(join(root, id, "main.js"), "utf8")).toContain(
    "setState",
  );
  const back = await readCartridge(id);
  expect(back?.slots.html).toBe("<h1>dragon</h1>");
  expect(back?.state).toEqual({ score: 7, level: 2 });
});

test("update in place keeps state unless given, bumps version", async () => {
  await writeCartridge({
    id: "dragon-game",
    title: "Dragon Game",
    slots: { html: "<h1>dragon v2</h1>", css: "", js: "" },
  });
  const back = await readCartridge("dragon-game");
  expect(back?.slots.html).toBe("<h1>dragon v2</h1>");
  expect(back?.state).toEqual({ score: 7, level: 2 });
  expect(back?.manifest.version).toBe(2);
});

test("two cartridges keep separate states", async () => {
  await writeCartridge({
    id: "game-a",
    title: "Game A",
    slots: { html: "a", css: "", js: "" },
    state: { who: "a" },
  });
  await writeCartridge({
    id: "game-b",
    title: "Game B",
    slots: { html: "b", css: "", js: "" },
    state: { who: "b" },
  });
  await writeCartridgeState("game-a", { who: "a", changed: true });
  expect((await readCartridge("game-a"))?.state).toEqual({
    who: "a",
    changed: true,
  });
  expect((await readCartridge("game-b"))?.state).toEqual({ who: "b" });
});

test("folders are truth: a dropped-in folder appears, a deleted one goes", async () => {
  const dir = join(root, "dropped-in");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({ title: "Dropped In", kind: "game" }),
  );
  await writeFile(join(dir, "index.html"), "<p>hello</p>");
  let shelf = await listCartridges();
  expect(shelf.some((c) => c.id === "dropped-in")).toBe(true);
  await rm(dir, { recursive: true, force: true });
  shelf = await listCartridges();
  expect(shelf.some((c) => c.id === "dropped-in")).toBe(false);
});

test("registry keeps shelf order and pins", async () => {
  const before = (await listCartridges()).map((c) => c.id);
  await pinCartridge("game-b", true);
  const shelf = await listCartridges();
  expect(shelf.find((c) => c.id === "game-b")?.pinned).toBe(true);
  // Pinning never reorders the shelf.
  expect(shelf.map((c) => c.id)).toEqual(before);
});

test("legacy Phase 1 folder (slots.*, no manifest) still reads", async () => {
  const dir = join(root, "legacy");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "slots.html"), "<p>old</p>");
  await writeFile(join(dir, "slots.js"), "1;");
  const back = await readCartridge("legacy");
  expect(back?.manifest.entry.html).toBe("slots.html");
  expect(back?.slots.html).toBe("<p>old</p>");
  expect((await listCartridges()).some((c) => c.id === "legacy")).toBe(true);
});

test("folder jail: bad ids, traversal and symlinks are refused", async () => {
  expect(await readCartridge("../etc")).toBeNull();
  expect(await readCartridge("a/b")).toBeNull();
  expect(await readCartridge("..")).toBeNull();
  const dir = join(root, "dragon-game");
  expect(await safeCartridgeFile(dir, "../manifest.json", "read")).toBeNull();
  expect(await safeCartridgeFile(dir, "/etc/passwd", "read")).toBeNull();
  // A symlinked cartridge folder is not a cartridge.
  const outside = join(root, "..", "outside-target");
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, "index.html"), "outside");
  await symlink(outside, join(root, "linked"));
  expect(await readCartridge("linked")).toBeNull();
  // A symlinked file inside a cartridge is not readable through it.
  await symlink(join(outside, "index.html"), join(dir, "escape.html"));
  expect(await safeCartridgeFile(dir, "escape.html", "read")).toBeNull();
});

test("scratch ids stay off the shelf", async () => {
  await writeCartridge({
    id: "_scratch",
    title: "Scratch",
    slots: { html: "scratch", css: "", js: "" },
  });
  expect((await listCartridges()).some((c) => c.id === "_scratch")).toBe(false);
  expect((await readCartridge("_scratch"))?.slots.html).toBe("scratch");
});

test("writeCartridgeState never rejects: bad state or gone folder is false", async () => {
  const { writeCartridgeState } = await import("../server/src/cartridge-store");
  // Unknown id and circular state resolve false instead of throwing —
  // socket handlers fire this in the shared main+sidecar process.
  expect(await writeCartridgeState("no-such-cartridge", { a: 1 })).toBe(false);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  expect(await writeCartridgeState("game-a", circular)).toBe(false);
  // Folder deleted under a live socket: still false, not a rejection.
  await deleteCartridge("game-a").catch(() => {});
  expect(await writeCartridgeState("game-a", { a: 1 })).toBe(false);
});

test("delete removes folder and shelf entry", async () => {
  expect(await deleteCartridge("game-b")).toBe(true);
  expect(await readCartridge("game-b")).toBeNull();
  expect((await listCartridges()).some((c) => c.id === "game-b")).toBe(false);
  expect(await deleteCartridge("game-b")).toBe(false);
});
