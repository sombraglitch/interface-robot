// Batch seven: stop-direction singles only —
// tracking.handOcclusionOff, tracking.autoLabelOff, voice.canvasOff,
// voice.chatOff. Existing handlers, no on/enable counterparts, observer
// cannot mutate, orb subset gains nothing.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  capabilityActive,
  type BuiltinHostState,
} from "../client/src/capability-catalog";
import { CAMERA_COMMANDS } from "../client/src/camera-commands";
import { VOICE_COMMANDS } from "../client/src/voice-commands";
import {
  ACTION_LIBRARY,
  AVATAR_BASKET_COMMANDS,
  AVATAR_CAMERA_COMMANDS,
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
  AVATAR_DOCK_COMMANDS,
  AVATAR_INPUTBAR_COMMANDS,
  AVATAR_MENU_COMMANDS,
  AVATAR_PREVIEW_COMMANDS,
  AVATAR_TERMINAL_COMMANDS,
  AVATAR_WIDGET_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

const BATCH7_IDS = [
  "tracking.handOcclusionOff",
  "tracking.autoLabelOff",
  "voice.canvasOff",
  "voice.chatOff",
] as const;

const FORBIDDEN_ON_IDS = [
  "tracking.handOcclusionOn",
  "tracking.autoLabelOn",
  "voice.canvasOn",
  "voice.chatOn",
] as const;

test("batch-7 command tables carry exactly the four stop ids and no on/enable counterparts", () => {
  const cameraIds: string[] = CAMERA_COMMANDS.map((c) => c.id);
  expect(cameraIds).toContain("tracking.handOcclusionOff");
  expect(cameraIds).toContain("tracking.autoLabelOff");
  expect(VOICE_COMMANDS.map((c) => c.id)).toEqual([
    "voice.canvasOff",
    "voice.chatOff",
  ]);
  for (const id of BATCH7_IDS) {
    expect(BUILTIN_CAPABILITY_IDS).toContain(id);
    expect(cameraIds.includes(id) || VOICE_COMMANDS.some((c) => c.id === id)).toBe(true);
  }
  for (const id of FORBIDDEN_ON_IDS) {
    expect(BUILTIN_CAPABILITY_IDS, id).not.toContain(id);
    expect(cameraIds, id).not.toContain(id);
    expect(VOICE_COMMANDS.map((c) => c.id) as string[], id).not.toContain(id);
  }
});

test("batch-7 catalog specs are stop-direction, session-only, observer false, standard ack", () => {
  for (const id of BATCH7_IDS) {
    const spec = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id);
    expect(spec, id).toBeDefined();
    expect(spec!.target).toBe("off");
    expect(spec!.params).toEqual({});
    expect(spec!.permission.observer).toBe(false);
    expect(spec!.permission.explicitAsk).toBe(false);
    expect(spec!.ledger).toMatchObject({
      table: "session",
      persisted: false,
    });
    expect(spec!.ack).toMatchObject({
      includesState: true,
      includesChanged: true,
    });
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(id);
  }
});

test("batch-7 active semantics: active only when the feature is OFF", () => {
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
    feedRunning: false,
    avatarMuted: false,
  };
  const activeOf = (state: BuiltinHostState, id: string) =>
    capabilityActive(
      BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!,
      state,
    );
  // Defaults: hand occlusion ON, auto labels ON, voice OFF, chat voice OFF.
  expect(activeOf(base, "tracking.handOcclusionOff")).toBe(false);
  expect(activeOf(base, "tracking.autoLabelOff")).toBe(false);
  expect(activeOf(base, "voice.canvasOff")).toBe(true);
  expect(activeOf(base, "voice.chatOff")).toBe(true);
  // Stop directions flip active to true.
  expect(
    activeOf({ ...base, handOcclusion: false }, "tracking.handOcclusionOff"),
  ).toBe(true);
  expect(activeOf({ ...base, autoLabelOn: false }, "tracking.autoLabelOff")).toBe(
    true,
  );
  // Turning the voices on makes their stop descriptors inactive.
  expect(activeOf({ ...base, voiceOn: true }, "voice.canvasOff")).toBe(false);
  expect(
    activeOf({ ...base, chatAudioOn: true }, "voice.chatOff"),
  ).toBe(false);
});

test("observer/avatar fences: no batch-7 id is usable by the orb, observer strips widget/shell attempts", () => {
  expect(AVATAR_OBSERVER_COMMANDS).not.toContain("widget.command");
  for (const id of BATCH7_IDS) {
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(id);
  }
  for (const list of [
    AVATAR_CAMERA_COMMANDS,
    AVATAR_MENU_COMMANDS,
    AVATAR_CHAT_COMMANDS,
    AVATAR_CANVAS_COMMANDS,
    AVATAR_DOCK_COMMANDS,
    AVATAR_PREVIEW_COMMANDS,
    AVATAR_INPUTBAR_COMMANDS,
    AVATAR_BASKET_COMMANDS,
    AVATAR_TERMINAL_COMMANDS,
    AVATAR_WIDGET_COMMANDS,
  ]) {
    for (const id of BATCH7_IDS) {
      expect(list as readonly string[], id).not.toContain(id);
    }
  }
  // Observer commands are exactly the 9 self-expression ids; any shell op is stripped.
  expect(AVATAR_OBSERVER_COMMANDS.length).toBe(9);
  const observerOut = sanitizeCommands(
    [
      { command: "face.set_emotion", params: { emotion: "happy" } },
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide", widgetId: "Transcript Toggle Widget" },
      },
    ],
    { observer: true, explicitAsk: true },
  );
  expect(observerOut.some((a) => a.command === "widget.command")).toBe(false);
  expect(observerOut[0]).toEqual({
    command: "face.set_emotion",
    params: { emotion: "happy" },
  });
});

test("App wires batch-7 descriptors to existing handlers with no on/enable path", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");

  // Camera-command branch: stop direction only.
  const camStart = app.indexOf("const runCameraCommand = useCallback(");
  const camEnd = app.indexOf("const runCameraCommandRef = useRef(runCameraCommand);", camStart);
  expect(camStart).toBeGreaterThan(-1);
  expect(camEnd).toBeGreaterThan(camStart);
  const camBlock = app.slice(camStart, camEnd);
  expect(camBlock).toContain('if (id === "tracking.handOcclusionOff") {\n        setHandOcclusion(false);');
  expect(camBlock).toContain('if (id === "tracking.autoLabelOff") {\n        setAutoLabelOn(false);');
  expect(camBlock).not.toContain("setHandOcclusion(true)");
  expect(camBlock).not.toContain("setAutoLabelOn(true)");

  // Voice command handlers: stop direction only.
  const voiceStart = app.indexOf("const voiceCommandHandlers: Record<VoiceCommandId, () => void> = {");
  const voiceEnd = app.indexOf("const runVoiceCommandRef", voiceStart);
  expect(voiceStart).toBeGreaterThan(-1);
  expect(voiceEnd).toBeGreaterThan(voiceStart);
  const voiceBlock = app.slice(voiceStart, voiceEnd);
  expect(voiceBlock).toContain('"voice.canvasOff": () => setVoice(false)');
  expect(voiceBlock).toContain('"voice.chatOff": () => setChatAudio(false)');
  expect(voiceBlock).not.toContain("setVoice(true)");
  expect(voiceBlock).not.toContain("setChatAudio(true)");

  // Capability handlers exist for exactly the four ids, through existing handlers.
  for (const id of BATCH7_IDS) {
    expect(app).toContain(`"${id}": () =>`);
  }
  expect(app).toContain('apply: () => runCameraCommand("tracking.handOcclusionOff")');
  expect(app).toContain('apply: () => runCameraCommand("tracking.autoLabelOff")');
  expect(app).toContain('apply: () => voiceCommandHandlers["voice.canvasOff"]()');
  expect(app).toContain('apply: () => voiceCommandHandlers["voice.chatOff"]()');

  // The avatar action library has no on/enable widget-independent voice/tracker commands.
  expect(
    ACTION_LIBRARY.some((a) =>
      ["tracking.handOcclusionOn", "tracking.autoLabelOn", "voice.canvasOn", "voice.chatOn"].includes(a.id),
    ),
  ).toBe(false);
});
