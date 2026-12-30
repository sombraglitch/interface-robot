// Table-driven capability descriptor contract (checklist:
// invoke/state/ack/persistence/permission/invalid) over the built-in catalog,
// plus pins that App registers the catalog through defineCapability and keeps
// every fence/legacy subset intact.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  defineCapability,
  invokeCapability,
  registerCapability,
  unregisterCapability,
  type CapabilityDescriptor,
} from "../client/src/capability-bridge";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  CAPABILITY_SPECIAL_CASE_ALLOWLIST,
  capabilityActive,
  capabilityHostContext,
  type BuiltinHostState,
} from "../client/src/capability-catalog";
import { CONTROL_REGISTRY } from "../client/src/registry";
import {
  AVATAR_BASKET_COMMANDS,
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
  AVATAR_DOCK_COMMANDS,
  AVATAR_INPUTBAR_COMMANDS,
  AVATAR_MENU_COMMANDS,
  AVATAR_PREVIEW_COMMANDS,
  AVATAR_TERMINAL_COMMANDS,
} from "../upgrades/avatar/action-library";
import { AVATAR_OBSERVER_COMMANDS } from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

const EXPECTED_IDS = [
  "transcript.show",
  "transcript.hide",
  "transcript.toggle",
  "chat.show",
  "chat.hide",
  "canvas.show",
  "canvas.hide",
  "menu.open",
  "menu.close",
  "inputbar.hide",
  "inputbar.show",
  "preview.terminal.open",
  "preview.terminal.close",
  "preview.chat.open",
  "preview.chat.close",
  "preview.camera.open",
  "preview.camera.close",
  "basket.tray.hide",
  "basket.tray.show",
  "dock.open",
  "dock.close",
  "dock.library",
  "dock.windows",
  "terminal.show",
  "terminal.putAway",
  "tracking.off",
  "camera.flashOff",
  "panels.show",
  "panels.hide",
  "captures.open",
  "captures.close",
  "history.open",
  "history.close",
  "tracking.handOcclusionOff",
  "tracking.autoLabelOff",
  "voice.canvasOff",
  "voice.chatOff",
  "clipboard.on",
  "clipboard.off",
  "chatmap.show",
  "chatmap.hide",
  "feed.pause",
  "feed.resume",
  "avatar.muteOn",
  "avatar.muteOff",
];

test("built-in catalog covers the transcript proof + chat/canvas/menu/input batch and preserves subsets", () => {
  expect(BUILTIN_CAPABILITY_IDS).toEqual(EXPECTED_IDS);
  expect(new Set(BUILTIN_CAPABILITY_IDS).size).toBe(EXPECTED_IDS.length);
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(spec.label.length).toBeGreaterThan(0);
    expect(spec.params).toEqual({});
    // Every descriptor is observer-fenced and carries the batch-one
    // explicitAsk convention (the orb sanitizer's explicit-ask
    // branches for preview/basket stay authoritative); avatarSubset
    // mirrors AVATAR_* membership exactly — dock list switching
    // (dock.library/dock.windows) is deliberately NOT in the subset.
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset:
        spec.id !== "dock.library" &&
        spec.id !== "dock.windows" &&
        spec.id !== "avatar.muteOn" &&
        spec.id !== "avatar.muteOff",
      robotPasses: [],
    });
    expect(["shell_layout", "session", "chip_arrangement"]).toContain(
      spec.ledger.table,
    );
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(spec.id);
  }
  expect(AVATAR_CHAT_COMMANDS).toEqual([
    "chat.show",
    "chat.hide",
    "transcript.show",
    "transcript.hide",
  ]);
  expect(AVATAR_CANVAS_COMMANDS).toEqual([
    "canvas.show",
    "canvas.hide",
    "canvas.toggle",
  ]);
  expect(AVATAR_MENU_COMMANDS).toEqual([
    "menu.open",
    "menu.close",
    "menu.toggle",
  ]);
  expect(AVATAR_INPUTBAR_COMMANDS).toEqual([
    "inputbar.hide",
    "inputbar.show",
    "inputbar.move",
    "inputbar.recolor",
  ]);
  expect(AVATAR_PREVIEW_COMMANDS).toEqual([
    "preview.terminal.open",
    "preview.terminal.close",
    "preview.terminal.fullscreen",
    "preview.terminal.move",
    "preview.chat.open",
    "preview.chat.close",
    "preview.chat.fullscreen",
    "preview.chat.move",
    "preview.camera.open",
    "preview.camera.close",
    "preview.camera.fullscreen",
    "preview.camera.move",
  ]);
  expect(AVATAR_BASKET_COMMANDS).toEqual([
    "basket.tray.hide",
    "basket.tray.show",
    "basket.tray.move",
    "basket.tray.recolor",
  ]);
  // List switching stays off the orb subset (user/robot surfaces only).
  expect(AVATAR_DOCK_COMMANDS).toEqual(["dock.open", "dock.close"]);
  // Only the view pair is descriptor-backed; keystrokes and session
  // openers stay off the orb subset (and off the descriptor surface).
  expect(AVATAR_TERMINAL_COMMANDS).toEqual([
    "terminal.show",
    "terminal.putAway",
    "terminal.search",
    "terminal.fontSmaller",
    "terminal.fontLarger",
    "terminal.clip",
  ]);
  expect(AVATAR_OBSERVER_COMMANDS).toEqual([
    "face.set_emotion",
    "eyes.look",
    "body.spin",
    "body.bounce",
    "body.squish",
    "body.glitch",
    "fx.hearts",
    "fx.ripple",
    "glow.pulse",
  ]);
});

const stateForFamily = (
  spec: (typeof BUILTIN_CAPABILITY_SPECS)[number],
  familyOn: boolean,
): BuiltinHostState => ({
  transcriptHidden: spec.family === "transcript" ? !familyOn : true,
  page: spec.family === "chat" ? (familyOn ? "chat" : "canvas") : "canvas",
  canvasHidden: spec.family === "canvas" ? !familyOn : false,
  menuOpen: spec.family === "menu" ? familyOn : false,
  inputBarHidden: spec.family === "inputbar" ? !familyOn : false,
  previewTerminalOpen:
    spec.family === "preview-terminal" ? familyOn : false,
  previewChatOpen: spec.family === "preview-chat" ? familyOn : false,
  previewCameraOpen:
    spec.family === "preview-camera" ? familyOn : false,
  trayHidden: spec.family === "basket" ? !familyOn : false,
  dockOpen:
    spec.family === "dock" ||
    spec.family === "dock-library" ||
    spec.family === "dock-windows"
      ? familyOn
      : false,
  dockMode:
    spec.family === "dock-library"
      ? "library"
      : spec.family === "dock-windows"
        ? "windows"
        : "windows",
  terminalOpen: spec.family === "terminal-window" ? familyOn : false,
  activeTracker:
    spec.family === "tracking" ? (familyOn ? "objects" : "off") : "off",
  torchOn: spec.family === "camera-flash" ? familyOn : false,
  deckOpen: spec.family === "panels" ? familyOn : false,
  capturesOpen: spec.family === "saved-captures" ? familyOn : false,
  historyOpen: spec.family === "history" ? familyOn : false,
  handOcclusion: spec.family === "hand-occlusion" ? familyOn : true,
  autoLabelOn: spec.family === "auto-label" ? familyOn : true,
  voiceOn: spec.family === "voice-canvas" ? familyOn : false,
  chatAudioOn: spec.family === "voice-chat" ? familyOn : false,
  canvasClipboardOn: spec.family === "canvas-clipboard" ? familyOn : false,
  chatMapOpen: spec.family === "chat-map" ? familyOn : false,
  feedAvailable: true,
  feedRunning: spec.family === "feed" ? familyOn : false,
  avatarMuted: spec.family === "avatar-mute" ? familyOn : false,
});

test("paired descriptors are active only when their own target state is true", () => {
  const offState: BuiltinHostState = {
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
    feedRunning: false,
    avatarMuted: false,
  };
  const onState: BuiltinHostState = {
    ...offState,
    transcriptHidden: false,
    page: "chat",
    canvasHidden: true,
    menuOpen: true,
    inputBarHidden: true,
    previewTerminalOpen: true,
    previewChatOpen: true,
    previewCameraOpen: true,
    trayHidden: true,
    dockOpen: true,
    dockMode: "library",
    terminalOpen: true,
    activeTracker: "objects",
    torchOn: true,
    deckOpen: true,
    capturesOpen: true,
    historyOpen: true,
    handOcclusion: false,
    autoLabelOn: false,
    voiceOn: true,
    chatAudioOn: true,
    canvasClipboardOn: true,
    chatMapOpen: true,
    feedAvailable: true,
    feedRunning: true,
    avatarMuted: true,
  };
  const expectedOff: Record<string, boolean> = {
    "transcript.show": false,
    "transcript.hide": true,
    "transcript.toggle": false,
    "chat.show": false,
    "chat.hide": true,
    "canvas.show": true,
    "canvas.hide": false,
    "menu.open": false,
    "menu.close": true,
    "inputbar.hide": false,
    "inputbar.show": true,
    "preview.terminal.open": false,
    "preview.terminal.close": true,
    "preview.chat.open": false,
    "preview.chat.close": true,
    "preview.camera.open": false,
    "preview.camera.close": true,
    "basket.tray.hide": false,
    "basket.tray.show": true,
    "dock.open": false,
    "dock.close": true,
    "dock.library": false,
    "dock.windows": false,
    "terminal.show": false,
    "terminal.putAway": true,
    "tracking.off": true,
    "camera.flashOff": true,
    "panels.show": false,
    "panels.hide": true,
    "captures.open": false,
    "captures.close": true,
    "history.open": false,
    "history.close": true,
    "tracking.handOcclusionOff": false,
    "tracking.autoLabelOff": false,
    "voice.canvasOff": true,
    "voice.chatOff": true,
    "clipboard.on": false,
    "clipboard.off": true,
    "chatmap.show": false,
    "chatmap.hide": true,
    "feed.pause": true,
    "feed.resume": false,
    "avatar.muteOn": false,
    "avatar.muteOff": true,
  };
  // Explicit per-state expectations (not a blanket negation):
  // onState has every family on AND the dock open on the library
  // list, so dock.windows is inactive there while dock.library is.
  const expectedOn: Record<string, boolean> = {
    ...Object.fromEntries(
      Object.entries(expectedOff).map(([id, active]) => [id, !active]),
    ),
    "dock.windows": false,
  };
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(capabilityActive(spec, offState), spec.id).toBe(expectedOff[spec.id]!);
    expect(capabilityActive(spec, onState), spec.id).toBe(expectedOn[spec.id]!);
  }
  expect(capabilityHostContext(offState).active).toEqual(expectedOff);
  expect(capabilityHostContext(onState).active).toEqual(expectedOn);
  // The active state is target-specific, not a shared family flag.
  expect(expectedOff["canvas.show"]).toBe(true);
  expect(expectedOff["canvas.hide"]).toBe(false);
  expect(expectedOff["menu.open"]).toBe(false);
  expect(expectedOff["menu.close"]).toBe(true);
  expect(expectedOff["inputbar.hide"]).toBe(false);
  expect(expectedOff["inputbar.show"]).toBe(true);
  expect(expectedOff["preview.terminal.close"]).toBe(true);
  expect(expectedOff["basket.tray.show"]).toBe(true);
  expect(expectedOn["dock.library"]).toBe(true);
  expect(expectedOn["dock.windows"]).toBe(false);
  // Explicit off-feed rule: both feed descriptors are inactive when no feed.
  const feedPause = BUILTIN_CAPABILITY_SPECS.find((x) => x.id === "feed.pause")!;
  const feedResume = BUILTIN_CAPABILITY_SPECS.find((x) => x.id === "feed.resume")!;
  for (const base of [offState, onState]) {
    const noFeed = { ...base, feedAvailable: false };
    expect(capabilityActive(feedPause, noFeed)).toBe(false);
    expect(capabilityActive(feedResume, noFeed)).toBe(false);
  }
});

test("every catalog entry passes the shared descriptor contract table", async () => {
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    // Start with this descriptor's target inactive, then invoking it makes
    // its own target active (active=true only when the target is true).
    const initialBase = spec.target === "on" ? false : true;
    let state = stateForFamily(spec, initialBase);
    let active = capabilityActive(spec, state);
    const finalState = stateForFamily(spec, !initialBase);
    const descriptor = defineCapability({
      id: spec.id,
      label: spec.label,
      params: spec.params,
      permission: spec.permission,
      stateSemantics: spec.stateSemantics,
      persistence: spec.ledger,
      ack: spec.ack,
      current: () => ({ active }),
      invoke: async () => {
        state = finalState;
        active = capabilityActive(spec, state);
        return {
          ok: true,
          changed: true,
          state: { active },
          ledger: spec.ledger,
        };
      },
    });
    // Checklist fields present and current() reflects host truth.
    expect(descriptor.id).toBe(spec.id);
    expect(descriptor.params).toEqual(spec.params);
    expect(descriptor.current()).toEqual({ active: false });
    registerCapability(descriptor);
    try {
      // Valid invoke: ack carries post-state + persistence classification.
      const ok = await invokeCapability(spec.id, {}, { caller: "user" });
      expect(ok).toEqual({
        ok: true,
        changed: true,
        state: { active: true },
        ledger: spec.ledger,
      });
      expect(descriptor.current()).toEqual({ active: true });
      // Invalid params are refused by the bridge before the handler runs.
      const invalid = await invokeCapability(spec.id, { __bogus: 1 });
      expect(invalid).toEqual({
        ok: false,
        error: {
          code: "invalid-params",
          message: `Unknown parameter "__bogus" for ${spec.id}.`,
        },
      });
      // Observer fence: none of the catalog is expressible by an observer.
      expect(
        await invokeCapability(spec.id, {}, { caller: "observer" }),
      ).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: `${spec.label} cannot run from an observer comment.`,
        },
      });
      // Agent/canvas callers are allowed only inside the orb subset;
      // user-only descriptors (dock list switching) refuse both.
      if (spec.permission.avatarSubset) {
        expect(
          await invokeCapability(spec.id, {}, { caller: "agent" }),
        ).toMatchObject({ ok: true });
        expect(
          await invokeCapability(spec.id, {}, { caller: "canvas" }),
        ).toMatchObject({ ok: true });
      } else {
        expect(
          await invokeCapability(spec.id, {}, { caller: "agent" }),
        ).toMatchObject({ ok: false, error: { code: "forbidden" } });
        expect(
          await invokeCapability(spec.id, {}, { caller: "canvas" }),
        ).toMatchObject({ ok: false, error: { code: "forbidden" } });
      }
    } finally {
      unregisterCapability(descriptor);
    }
  }
});

test("registerCapability rejects duplicate ids", () => {
  const base: CapabilityDescriptor = {
    id: "test.duplicate",
    label: "Duplicate",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
    persistence: { table: "session", key: "dup", persisted: false },
    ack: {
      includesState: true,
      includesChanged: true,
      errorCodes: ["invalid-params", "forbidden", "failed"],
    },
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  const first = defineCapability(base);
  const second = defineCapability({ ...base, label: "Duplicate 2" });
  registerCapability(first);
  try {
    expect(() => registerCapability(second)).toThrow(
      'Capability "test.duplicate" is already registered.',
    );
  } finally {
    unregisterCapability(first);
  }
});

test("defineCapability rejects a descriptor missing any checklist field", () => {
  const base: CapabilityDescriptor = {
    id: "test.check",
    label: "Check",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
    persistence: { table: "session", key: "check", persisted: false },
    ack: {
      includesState: true,
      includesChanged: true,
      errorCodes: ["invalid-params", "forbidden", "failed"],
    },
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  expect(defineCapability(base).label).toBe("Check");
  expect(() => defineCapability({ ...base, id: " " })).toThrow(
    "non-empty id",
  );
  expect(() => defineCapability({ ...base, label: "" })).toThrow(
    "non-empty label",
  );
  expect(() =>
    defineCapability({
      ...base,
      permission: { ...base.permission, observer: "yes" as never },
    }),
  ).toThrow("permission.observer boolean");
  expect(() =>
    defineCapability({
      ...base,
      stateSemantics: { activeMeans: "", inactiveMeans: "off" },
    }),
  ).toThrow("stateSemantics.activeMeans");
  expect(() =>
    defineCapability({
      ...base,
      persistence: { table: "", persisted: false },
    }),
  ).toThrow("persistence.table");
  expect(() =>
    defineCapability({
      ...base,
      ack: { includesState: false, includesChanged: true, errorCodes: ["failed"] },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({
      ...base,
      ack: { includesState: true, includesChanged: true, errorCodes: [] },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({
      ...base,
      ack: {
        includesState: true,
        includesChanged: true,
        errorCodes: ["not-a-code" as never],
      },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({ ...base, current: null as never }),
  ).toThrow("current() function");
  expect(() =>
    defineCapability({ ...base, invoke: null as never }),
  ).toThrow("invoke() function");
});

test("App registers every catalog id through defineCapability and existing handlers only", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("BUILTIN_CAPABILITY_SPECS.map((spec) =>");
  expect(app).toContain("defineCapability({");
  expect(app).toContain("for (const descriptor of descriptors) registerCapability(descriptor);");
  expect(app).toContain('chatCommandHandlers["transcript.show"]');
  expect(app).toContain('chatCommandHandlers["transcript.hide"]');
  expect(app).toContain('chatCommandHandlers["transcript.toggle"]');
  expect(app).toContain("chatCommandHandlers[next ? \"chat.show\" : \"chat.hide\"]()");
  expect(app).toContain("runCanvasCommandRef.current(next ? \"canvas.hide\" : \"canvas.show\")");
  expect(app).toContain('menuCommandHandlers["menu.open"]()');
  expect(app).toContain('menuCommandHandlers["menu.close"]()');
  expect(app).toContain('inputBarCommandHandlers["inputbar.hide"]()');
  expect(app).toContain('inputBarCommandHandlers["inputbar.show"]()');
  expect(app).toContain('previewCommandHandlers["preview.terminal.open"]()');
  expect(app).toContain('previewCommandHandlers["preview.terminal.close"]()');
  expect(app).toContain('previewCommandHandlers["preview.chat.open"]()');
  expect(app).toContain('previewCommandHandlers["preview.chat.close"]()');
  expect(app).toContain('previewCommandHandlers["preview.camera.open"]()');
  expect(app).toContain('previewCommandHandlers["preview.camera.close"]()');
  expect(app).toContain('basketCommandHandlers["basket.tray.hide"]()');
  expect(app).toContain('basketCommandHandlers["basket.tray.show"]()');
  expect(app).toContain('dispatchDockCommand("dock.open")');
  expect(app).toContain('dispatchDockCommand("dock.close")');
  expect(app).toContain('dispatchDockCommand("dock.library")');
  expect(app).toContain('dispatchDockCommand("dock.windows")');
  expect(app).toContain("apply: () => openTerminalSurface()");
  expect(app).toContain("apply: () => putTerminalAway()");
  expect(app).toContain("terminalOpen: terminalOpenRef.current");
  // Batch four: stop-direction only, through the existing camera
  // command handler (tracking) and the existing torch handler awaited
  // for a truthful ack (flashOff) — never applyCameraAction orders.
  expect(app).toContain('runCameraCommand("tracking.off")');
  expect(app).toContain('prevActive: activeTrackerRef.current === "off"');
  expect(app).toContain("await setTorch(false)");
  expect(app).toContain("activeTracker: activeTrackerRef.current");
  expect(app).toContain("torchOn: torchOnRef.current");
  // Batch five: panels pair through the menu command handlers, with
  // ref-backed deckOpen truth (never a stale render closure).
  // Batch seven: stop-direction singles through existing handlers only.
  expect(app).toContain('runCameraCommand("tracking.handOcclusionOff")');
  expect(app).toContain('runCameraCommand("tracking.autoLabelOff")');
  expect(app).toContain('voiceCommandHandlers["voice.canvasOff"]()');
  expect(app).toContain('voiceCommandHandlers["voice.chatOff"]()');
  expect(app).toContain("handOcclusion: handOcclusionRef.current");
  expect(app).toContain("autoLabelOn: autoLabelOnRef.current");
  expect(app).toContain("voiceOn: voiceOnRef.current");
  expect(app).toContain("chatAudioOn: chatAudioOnRef.current");
  // Batch nine: feed pause/resume through the existing running setter only,
  // with the explicit off-feed no-op rule.
  expect(app).toContain('feedCommandHandlers["feed.pause"]()');
  expect(app).toContain('feedCommandHandlers["feed.resume"]()');
  expect(app).toContain('"feed.pause": () => {');
  expect(app).toContain("setRunningBoth(false)");
  expect(app).toContain("setRunningBoth(true)");
  expect(app).toContain("feedAvailable: sourceRef.current !== \"none\"");
  expect(app).toContain("feedRunning: runningRef.current");
  // Batch eight: paired session toggles over existing setters.
  expect(app).toContain('clipboardCommandHandlers["clipboard.on"]()');
  expect(app).toContain('clipboardCommandHandlers["clipboard.off"]()');
  expect(app).toContain('chatmapCommandHandlers["chatmap.show"]()');
  expect(app).toContain('chatmapCommandHandlers["chatmap.hide"]()');
  expect(app).toContain("canvasClipboardOn: canvasClipboardOnRef.current");
  expect(app).toContain("chatMapOpen: chatMapOpenRef.current");
  // User-only avatar mute pair (USER_ONLY_PERMISSION, shell_layout ledger).
  expect(app).toContain('avatarMuteCommandHandlers["avatar.muteOn"]()');
  expect(app).toContain('avatarMuteCommandHandlers["avatar.muteOff"]()');
  expect(app).toContain("avatarMuted: avatarMutedRef.current");
  expect(app).toContain("const avatarMutedRef = useRef(avatarMuted);");
  for (const forbidden of [
    "tracking.handOcclusionOn",
    "tracking.autoLabelOn",
    "voice.canvasOn",
    "voice.chatOn",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
  expect(app).toContain('menuCommandHandlers["panels.show"]()');
  expect(app).toContain('menuCommandHandlers["panels.hide"]()');
  expect(app).toContain("deckOpen: deckOpenRef.current");
  // Batch six: captures/history open/close through the overlay command
  // handlers, ref-backed truth, no delete/clear/media-picker ids.
  expect(app).toContain('overlayCommandHandlers["captures.open"]()');
  expect(app).toContain('overlayCommandHandlers["captures.close"]()');
  expect(app).toContain('overlayCommandHandlers["history.open"]()');
  expect(app).toContain('overlayCommandHandlers["history.close"]()');
  expect(app).toContain("capturesOpen: showCapturesRef.current");
  expect(app).toContain("historyOpen: showHistoryRef.current");
  for (const forbidden of [
    "captures.delete",
    "captures.clear",
    "captures.pick",
    "history.delete",
    "history.clear",
    "media.pick",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
  // No wake/hide/watch/look descriptor exists in the catalog at all.
  for (const forbidden of [
    "camera.on",
    "camera.off",
    "camera.selfie",
    "camera.rear",
    "camera.flashOn",
    "camera.hideFeed",
    "camera.showFeed",
    "camera.look",
    "tracker.objects",
    "tracker.hands",
    "tracker.body",
    "tracking.on",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
  expect(app).toContain("runTargetedCapability({");
  expect(app).toContain('table: "session"');
  expect(app).toContain('table: "chip_arrangement"');
  expect(app).toContain("capabilityActive(spec, snapshot)");
  expect(app).toContain("capabilityHostContext({");
});

test("migration checklist covers exactly CONTROL_REGISTRY and marks batch one through batch-three live proof, dock list tested", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  const rowIds = [...doc.matchAll(/^\| `([^`]+)` ·/gm)].map((m) => m[1]!);
  expect(rowIds.length).toBe(CONTROL_REGISTRY.length);
  expect([...rowIds].sort()).toEqual(
    CONTROL_REGISTRY.map((def) => def.id).sort(),
  );
  expect(new Set(rowIds).size).toBe(CONTROL_REGISTRY.length);
  const rowFor = (id: string): string =>
    doc.split("\n").find((line) => line.startsWith(`| \`${id}\` ·`)) ?? "";
  expect(rowFor("transcript")).toContain("live-proven");
  for (const id of [
    "chat-chip",
    "canvas-chip",
    "menu-button",
    "input-bar",
  ]) {
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  // Batch two preview + basket rows were live-tested on the
  // deployment (visible rows, all work) and are live-proven; dock
  // open/close passed the robot-tester full run and are live-proven,
  // while the fenced dock list ids stay not canvas-proven.
  for (const id of [
    "preview-terminal",
    "preview-chat",
    "preview-camera",
    "chip-basket",
  ]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  expect(rowFor("window-dock")).toContain("descriptor");
  expect(rowFor("window-dock")).toContain("tested");
  expect(rowFor("window-dock")).toContain("live-proven");
  expect(rowFor("window-dock")).toContain("not canvas-proven");
  expect(rowFor("tool-library")).toContain("descriptor");
  expect(rowFor("tool-library")).toContain("tested");
  expect(rowFor("tool-library")).not.toContain("live-proven");
  expect(rowFor("tool-library")).toContain("not canvas-proven");
  // Batch three is now live-proven from a user-reported 3×
  // both-sides run.
  // The run proves the host pair and Robot-authored toggles, but
  // the checklist also records an earlier inconsistent recreation
  // and a fresh successful cross-capability tester run.
  for (const id of ["terminal", "terminal-chip"]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  // Batch four: stop-direction singles only. Live-proven from the
  // user proof on the deployed blue slot (Robot authored the panel
  // himself after the routing fix; the user manually turned
  // tracking/flash on; authored stop buttons worked), on top of the
  // earlier isolated scratch-instance proof.
  for (const id of ["live-ai", "flashlight"]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  expect(doc).toContain("Robot authored the panel himself");
  expect(doc).toContain("the user manually turned tracking");
  expect(doc).not.toContain("owner");
  // Batch five: panels pair, descriptor · tested · live-proven from
  // the user's live proof (Robot recreated the Lab panel from
  // scratch; pair, TOGGLE, 3× worked; direct show/hide panels
  // understood by the Robot).
  expect(rowFor("panels")).toContain("descriptor");
  expect(rowFor("panels")).toContain("tested");
  expect(rowFor("panels")).toContain("live-proven");
  expect(doc).toContain("Batch five");
  expect(doc).toContain("Robot recreated the panels.show/hide Lab panel from scratch");
  expect(doc).toContain("direct \"show panels\"/\"hide panels\" requests were understood by the Robot");
  // Batch six: captures/history open/close pairs, descriptor · tested
  // · live-proven from the user's live proof (Robot-created Lab panel,
  // captures/history open/close exercised, Look scenario used to fill
  // saved captures); no destructive or media-picker ids exist.
  for (const id of ["saved-captures", "history"]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  expect(doc).toContain("Batch-six audit");
  expect(doc).toContain("creating a Look scenario to fill saved captures");
  expect(doc).toContain("captures.open");
  expect(doc).toContain("captures.close");
  expect(doc).toContain("history.open");
  expect(doc).toContain("history.close");
  expect(doc).toContain("No delete/clear/media-picker action is exposed");
  // Batch seven: four stop-direction singles, descriptor · tested ·
  // live-proven from the user's live proof (canvas-authored after the Robot
  // chose a canvas version instead of a widget; the widget-layer choice seam
  // is noted honestly; the side readout being unreadable is cosmetic).
  for (const id of ["voice-canvas", "voice-chat", "auto-label", "hand-occlusion"]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  expect(doc).toContain("Batch seven");
  expect(doc).toContain("turned canvas voice, chat voice, auto label, and hand occlusion ON");
  expect(doc).toContain("Robot authored the canvas version instead of an overlay widget");
  expect(doc).toContain("canvas-authored");
  expect(doc).toContain("widget-layer choice seam");
  expect(doc).toContain("side readout was unreadable");
  expect(doc).toContain("cosmetic only");
  // Batch eight: clipboard + chat map pairs, descriptor · tested ·
  // live-proven from the user's live test on deployed green.
  for (const id of ["canvas-clipboard", "chat-map"]) {
    expect(rowFor(id), id).toContain("descriptor");
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  expect(doc).toContain("Batch eight");
  expect(doc).toContain("clipboard.on");
  expect(doc).toContain("clipboard.off");
  expect(doc).toContain("chatmap.show");
  expect(doc).toContain("chatmap.hide");
  expect(doc).toContain(
    "the user live-tested `clipboard.on`/`clipboard.off` and `chatmap.show`/`chatmap.hide` and said works perfectly",
  );
  expect(doc).toContain("2026-12-29 user live proof on the deployed green");
  expect(doc).not.toContain("not yet proven live");
  // Batch nine: feed pair, descriptor · tested · live-proven from the user's
  // live proof (paused/unpaused while the camera was rolling); the camera-off
  // inactive behavior was the builder's Lab proof, not separately user-reported.
  expect(rowFor("pause-resume")).toContain("descriptor");
  expect(rowFor("pause-resume")).toContain("tested");
  expect(rowFor("pause-resume")).toContain("live-proven");
  expect(doc).toContain("the user paused and unpaused the feed while the camera was rolling");
  expect(doc).toContain("camera-off inactive/no-op behavior was proven by the builder's isolated Lab widget proof, not separately user-reported");
  expect(doc).toContain("User-only avatar mute");
  expect(rowFor("avatar-mute")).toContain("descriptor");
  expect(rowFor("avatar-mute")).toContain("tested");
  expect(rowFor("avatar-mute")).toContain("live-proven");
  expect(rowFor("avatar-mute")).toContain(
    "user live proof 2026-12-30 on deployed blue `8491efe`: Robot placed the avatar mute stage buttons and they work",
  );
  expect(doc).toContain(
    "hardcoded look expected until freeform host-slot later",
  );
  expect(doc).toContain("Batch nine");
  expect(doc).toContain("feed.pause");
  expect(doc).toContain("feed.resume");
  expect(doc).toContain('source === "none"');
  expect(doc).toContain("honest no-op");
  expect(doc).toContain("tracking.handOcclusionOff");
  expect(doc).toContain("tracking.autoLabelOff");
  expect(doc).toContain("voice.canvasOff");
  expect(doc).toContain("voice.chatOff");
  expect(doc).toContain("no on/enable counterparts");
  expect(doc).toContain("Batch-four audit");
  expect(doc).toContain("tracking.off");
  expect(doc).toContain("camera.flashOff");
  expect(doc).toContain("no tracker is running");
  expect(doc).toContain("wakes a sleeping camera");
  expect(doc).toContain("never camera power");
  // Batch-three audit classifications are recorded in the checklist,
  // including the supervisor-owned terminal lifecycle fence.
  expect(doc).toContain("Batch-three audit");
  expect(doc).toContain("kill/shutdown/restart/sleep");
  expect(doc).toContain("approval-gated");
  expect(doc).toContain("never direct");
  // Proof-process rules: a fresh isolated editable Lab window per
  // batch (never grow the old proven list), and a functional
  // scrollbar on any long panel.
  expect(doc).toContain("fresh isolated editable Lab window");
  expect(doc).toContain("functional scrollbar");
  // Robot-tester pattern: one press walks the buttons, hovers the
  // activated control, flips it on/off; fenced list ids stay
  // not canvas-proven unless separately tested.
  expect(doc).toContain("Robot-tester pattern");
  expect(doc).toContain("one press walks the buttons");
  expect(doc).toContain("hovers the activated control");
  expect(doc).toContain("flips it on/off");
  expect(doc).toContain("not canvas-proven unless separately tested");
  // Live proof is representative, not exhaustive: accessible panel
  // buttons were tapped live and paired states flip correctly, but
  // some opposite buttons are inaccessible when the panel/page hides.
  expect(doc).toContain("representative panel proof");
  expect(doc).toContain("not every id was directly tapped");
  expect(doc).not.toContain("all 8 authored panel buttons pressed");
  // The proof process cites the inspected saved-dock Capability Lab
  // panel: attribute-driven state, no cached local on/off, and the
  // TOGGLE / 3× timer triggers re-reading host state per invocation.
  expect(doc).toContain("CAPABILITY LAB / Visibility toggles");
  expect(doc).toContain("dataset.capabilityActive");
  expect(doc).toContain("no cached local on/off variable");
  expect(doc).toContain("api.invokeCapability(id)");
  expect(doc).toContain("api.after(3000");
  expect(doc).toContain("user-reported");
  expect(doc).toContain("3× both-sides run");
  expect(doc).toContain("Robot-authored toggles worked");
  expect(doc).toContain("fresh automated robot-tester run across capabilities also worked");
  expect(doc).toContain("earlier automated robot-tester recreation was inconsistent");
  expect(doc).toContain("reusable tester template");
  expect(doc).toContain("lucky generation");
  // Every catalog id must be present in the checklist (no descriptor drift).
  for (const id of BUILTIN_CAPABILITY_IDS) {
    expect(doc, id).toContain(id);
  }
  const rowForFamily: Record<string, string> = {
    transcript: "transcript",
    chat: "chat-chip",
    canvas: "canvas-chip",
    menu: "menu-button",
    inputbar: "input-bar",
    "preview-terminal": "preview-terminal",
    "preview-chat": "preview-chat",
    "preview-camera": "preview-camera",
    basket: "chip-basket",
    dock: "window-dock",
    "dock-library": "tool-library",
    "dock-windows": "window-dock",
    "terminal-window": "terminal",
    tracking: "live-ai",
    "camera-flash": "flashlight",
    panels: "panels",
    "saved-captures": "saved-captures",
    history: "history",
    "hand-occlusion": "hand-occlusion",
    "auto-label": "auto-label",
    "voice-canvas": "voice-canvas",
    "voice-chat": "voice-chat",
    "canvas-clipboard": "canvas-clipboard",
    "chat-map": "chat-map",
    feed: "pause-resume",
    "avatar-mute": "avatar-mute",
  };
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(rowFor(rowForFamily[spec.family]!), spec.id).toContain("descriptor");
  }
});

test("registered capabilities have no special-case execution paths outside the explicit allowlist", async () => {
  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  const handlerMapStart = app.indexOf("const handlers: Record<");
  expect(handlerMapStart).toBeGreaterThan(-1);
  const effectStart = app.lastIndexOf("useEffect(() => {", handlerMapStart);
  const regEndMarker =
    "for (const descriptor of descriptors) registerCapability(descriptor);";
  const regEnd = app.indexOf(regEndMarker, handlerMapStart);
  expect(effectStart).toBeGreaterThan(-1);
  expect(regEnd).toBeGreaterThan(handlerMapStart);
  const effectEnd = app.indexOf("}, []);", regEnd);
  expect(effectEnd).toBeGreaterThan(regEnd);
  const outside =
    app.slice(0, effectStart) +
    app.slice(effectEnd + "}, []);".length);
  const registered = new Set(BUILTIN_CAPABILITY_IDS);
  const specialCases = outside
    .split("\n")
    .map((line) => line.trim().replace(/,$/, ""))
    .filter(
      (line) =>
        /(?:chatCommandHandlers|menuCommandHandlers|canvasCommandHandlers|inputBarCommandHandlers)\s*\[/
          .test(line) ||
        /runCanvasCommandRef\.current\(/.test(line),
    )
    .filter((line) =>
      [...registered].some((id) => line.includes(`"${id}"`)),
    );
  expect(specialCases).toEqual([...CAPABILITY_SPECIAL_CASE_ALLOWLIST]);
});

test("prompt and API docs list the exact descriptor-backed ids", async () => {
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  const { CONNECTED_SLOT_BUTTONS_LINE } = await import(
    "../server/src/actions/canvas"
  );
  const api = await readFile(join(repoRoot, "API.md"), "utf8");
  for (const id of EXPECTED_IDS) {
    expect(CONNECTED_SLOT_BUTTONS_LINE).toContain(id);
    expect(api).toContain(id);
  }
  expect(canvas).toContain("Unknown capability");
  expect(api).toContain("Unknown capability");
});
