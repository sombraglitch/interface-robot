// Overlay page commands (batch six): the captures/history open/close table,
// App's typed handler record, descriptor catalog, and the absence of any
// delete/clear/media-picker descriptor.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  OVERLAY_COMMANDS,
  OVERLAY_COMMAND_EVENT,
  overlayCommandMeta,
} from "../client/src/overlay-commands";
import { BUILTIN_CAPABILITY_IDS } from "../client/src/capability-catalog";
import { AVATAR_OBSERVER_COMMANDS } from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

test("overlay command ids are unique with labels and arias, open/close only", () => {
  expect(OVERLAY_COMMANDS.map((c) => c.id)).toEqual([
    "captures.open",
    "captures.close",
    "history.open",
    "history.close",
  ]);
  const ids = OVERLAY_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of OVERLAY_COMMANDS) {
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
    expect(c.id).toMatch(/^(captures|history)\.(open|close)$/);
  }
  expect(overlayCommandMeta("captures.delete")).toBeUndefined();
  expect(overlayCommandMeta("captures.open")?.id).toBe("captures.open");
  expect(OVERLAY_COMMAND_EVENT).toBe("interface-robot:overlay-command");
});

test("every overlay command has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const overlayCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"((?:captures|history)\.[a-z]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(OVERLAY_COMMANDS.map((c) => c.id).sort());
  expect(src).toContain("overlayCommandMeta(detail.command)");
  expect(src).toContain("setShowCaptures(true)");
  expect(src).toContain("setShowCaptures(false)");
  expect(src).toContain("setShowHistory(true)");
  expect(src).toContain("setShowHistory(false)");
});

test("batch six descriptors exist as pairs with the standard fences, no destructive ids", () => {
  for (const id of [
    "captures.open",
    "captures.close",
    "history.open",
    "history.close",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS).toContain(id);
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(id);
  }
  for (const forbidden of [
    "captures.delete",
    "captures.clear",
    "captures.pick",
    "history.delete",
    "history.clear",
    "media.pick",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS).not.toContain(forbidden);
  }
});
