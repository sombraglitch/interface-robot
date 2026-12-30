// Batch nine: feed.pause / feed.resume only.
// Paired active semantics over the existing running setter, session ledger,
// standard ack, observer false, and the explicit off-feed rule: with
// source === "none" both descriptors are inactive and invoke is an honest
// no-op that never wakes the camera or starts a feed.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  capabilityActive,
  type BuiltinHostState,
} from "../client/src/capability-catalog";
import {
  FEED_COMMANDS,
  FEED_COMMAND_EVENT,
  feedCommandMeta,
} from "../client/src/feed-commands";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

test("feed command table has exactly feed.pause/feed.resume", () => {
  expect(FEED_COMMANDS.map((c) => c.id)).toEqual([
    "feed.pause",
    "feed.resume",
  ]);
  expect(FEED_COMMAND_EVENT).toBe("interface-robot:feed-command");
  expect(feedCommandMeta("feed.pause")?.id).toBe("feed.pause");
  expect(feedCommandMeta("feed.resume")?.id).toBe("feed.resume");
  expect(feedCommandMeta("feed.toggle")).toBeUndefined();
  for (const c of FEED_COMMANDS) {
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
});

test("feed catalog specs: paired, session-only, SAFE_UI, observer false, no on-only extras", () => {
  const pause = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "feed.pause");
  const resume = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "feed.resume");
  expect(pause).toBeDefined();
  expect(resume).toBeDefined();
  expect(pause!.family).toBe("feed");
  expect(resume!.family).toBe("feed");
  expect(pause!.target).toBe("off");
  expect(resume!.target).toBe("on");
  for (const spec of [pause!, resume!]) {
    expect(spec.params).toEqual({});
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    });
    expect(spec.ledger).toEqual({
      table: "session",
      key: "running",
      persisted: false,
    });
    expect(spec.ack).toMatchObject({
      includesState: true,
      includesChanged: true,
    });
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(spec.id);
  }
  for (const forbidden of ["feed.toggle", "feed.on", "feed.enable"]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
});

test("active semantics: live running = resume active, paused = pause active, no feed = both inactive", () => {
  const base: BuiltinHostState = {
    transcriptHidden: true,
    page: "canvas",
    canvasHidden: false,
    menuOpen: false,
    inputBarHidden: false,
    previewTerminalOpen: false,
    previewChatOpen: false,
    previewCameraOpen: false,
    trayHidden: false,
    dockOpen: false,
    dockMode: "windows",
    terminalOpen: false,
    activeTracker: "off",
    torchOn: false,
    deckOpen: false,
    capturesOpen: false,
    historyOpen: false,
    handOcclusion: true,
    autoLabelOn: true,
    voiceOn: false,
    chatAudioOn: false,
    canvasClipboardOn: false,
    chatMapOpen: false,
    feedAvailable: true,
    feedRunning: true,
    avatarMuted: false,
  };
  const active = (state: BuiltinHostState, id: string) =>
    capabilityActive(BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!, state);

  // Running feed: resume active, pause inactive.
  expect(active(base, "feed.resume")).toBe(true);
  expect(active(base, "feed.pause")).toBe(false);
  // Paused feed: pause active, resume inactive.
  const paused = { ...base, feedRunning: false };
  expect(active(paused, "feed.pause")).toBe(true);
  expect(active(paused, "feed.resume")).toBe(false);
  // Off-feed: both inactive whatever running says.
  for (const running of [false, true]) {
    const offFeed = { ...base, feedAvailable: false, feedRunning: running };
    expect(active(offFeed, "feed.pause")).toBe(false);
    expect(active(offFeed, "feed.resume")).toBe(false);
  }
});

test("fences: observer unchanged and feed ids never reach the orb action library", () => {
  expect(AVATAR_OBSERVER_COMMANDS.length).toBe(9);
  for (const id of ["feed.pause", "feed.resume"]) {
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(id);
  }
  const out = sanitizeCommands(
    [{ command: "feed.pause" }, { command: "feed.resume" }],
    { explicitAsk: true },
  );
  expect(out.some((a) => String(a.command).startsWith("feed."))).toBe(false);
});

test("App wires feed descriptors through setRunningBoth and enforces the off-feed no-op", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('from "./feed-commands"');
  expect(app).toContain("const runningRef = useRef(running);");
  expect(app).toContain("runningRef.current = running;");

  const cbStart = app.indexOf("const feedCommandHandlers");
  const cbEnd = app.indexOf("const runFeedCommandRef", cbStart);
  expect(cbStart).toBeGreaterThan(-1);
  expect(cbEnd).toBeGreaterThan(cbStart);
  const cbBlock = app.slice(cbStart, cbEnd);
  expect(cbBlock).toContain('if (sourceRef.current === "none") return;');
  expect(cbBlock).toContain("setRunningBoth(false)");
  expect(cbBlock).toContain("setRunningBoth(true)");
  expect(cbBlock).not.toContain("startCamera");
  expect(cbBlock).not.toContain("camera.on");

  // Capability handlers: off-feed returns an honest inactive no-op before
  // runTargetedCapability, and never calls the setter.
  const hpStart = app.indexOf('"feed.pause": () => {');
  const hrStart = app.indexOf('"feed.resume": () => {', hpStart);
  const nextAfterResume = app.indexOf('"clipboard.on": () =>', hrStart);
  expect(hpStart).toBeGreaterThan(-1);
  expect(hrStart).toBeGreaterThan(hpStart);
  expect(nextAfterResume).toBeGreaterThan(hrStart);
  for (const block of [
    app.slice(hpStart, hrStart),
    app.slice(hrStart, nextAfterResume),
  ]) {
    expect(block).toContain('if (sourceRef.current === "none") {');
    expect(block).toContain("ok: true,");
    expect(block).toContain("changed: false,");
    expect(block).toContain("active: false,");
    expect(block).toContain("feedAvailable: false,");
    expect(block).not.toContain("startCamera");
    expect(block).not.toContain("setRunningBoth");
  }
  expect(app).toContain('apply: () => feedCommandHandlers["feed.pause"]()');
  expect(app).toContain('apply: () => feedCommandHandlers["feed.resume"]()');
  expect(app).toContain("window.addEventListener(FEED_COMMAND_EVENT, onFeedCommand)");
  expect(app).toContain('feedAvailable: sourceRef.current !== "none"');
  expect(app).toContain("feedRunning: runningRef.current");

  // setRunningBoth must read live sourceRef, not the source captured when
  // the mount-time capability registration effect first built the handler.
  const camera = await readFile(join(repoRoot, "client/src/use-camera.ts"), "utf8");
  const srbStart = camera.indexOf("const setRunningBoth = useCallback(");
  const srbEnd = camera.indexOf("const toggleRunning", srbStart);
  expect(srbStart).toBeGreaterThan(-1);
  expect(srbEnd).toBeGreaterThan(srbStart);
  const srbBlock = camera.slice(srbStart, srbEnd);
  expect(srbBlock).toContain('sourceRef.current === "camera"');
  expect(srbBlock).not.toContain('source === "camera"');
  expect(srbBlock).toContain("[]");
});
