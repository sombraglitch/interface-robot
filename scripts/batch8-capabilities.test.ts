// Batch eight: paired session-only toggles over existing setters —
// clipboard.on/clipboard.off (canvas-clipboard) and chatmap.show/chatmap.hide
// (chat-map). Safe UI permissions, observer false, orb gains nothing, no
// server action/migration, standard ack, paired active semantics.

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
  CLIPBOARD_COMMANDS,
  CLIPBOARD_COMMAND_EVENT,
  clipboardCommandMeta,
} from "../client/src/clipboard-commands";
import {
  CHATMAP_COMMANDS,
  CHATMAP_COMMAND_EVENT,
  chatmapCommandMeta,
} from "../client/src/chatmap-commands";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";
import {
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
} from "../upgrades/avatar/action-library";

const repoRoot = join(import.meta.dir, "..");
const BATCH8_IDS = [
  "clipboard.on",
  "clipboard.off",
  "chatmap.show",
  "chatmap.hide",
] as const;

test("clipboard and chatmap command tables carry exact ids and events", () => {
  expect(CLIPBOARD_COMMANDS.map((c) => c.id)).toEqual([
    "clipboard.on",
    "clipboard.off",
  ]);
  expect(CHATMAP_COMMANDS.map((c) => c.id)).toEqual([
    "chatmap.show",
    "chatmap.hide",
  ]);
  for (const c of [...CLIPBOARD_COMMANDS, ...CHATMAP_COMMANDS]) {
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(CLIPBOARD_COMMAND_EVENT).toBe("interface-robot:clipboard-command");
  expect(CHATMAP_COMMAND_EVENT).toBe("interface-robot:chatmap-command");
  expect(clipboardCommandMeta("clipboard.on")?.id).toBe("clipboard.on");
  expect(clipboardCommandMeta("clipboard.toggle")).toBeUndefined();
  expect(chatmapCommandMeta("chatmap.show")?.id).toBe("chatmap.show");
  expect(chatmapCommandMeta("chatmap.toggle")).toBeUndefined();
});

test("batch-8 catalog specs: paired, session-only, SAFE_UI, observer false, standard ack", () => {
  const pairs: Array<{
    family: "canvas-clipboard" | "chat-map";
    key: string;
    onId: string;
    offId: string;
  }> = [
    {
      family: "canvas-clipboard",
      key: "canvasClipboardOn",
      onId: "clipboard.on",
      offId: "clipboard.off",
    },
    {
      family: "chat-map",
      key: "chatMapOpen",
      onId: "chatmap.show",
      offId: "chatmap.hide",
    },
  ];
  for (const pair of pairs) {
    const onSpec = BUILTIN_CAPABILITY_SPECS.find((x) => x.id === pair.onId);
    const offSpec = BUILTIN_CAPABILITY_SPECS.find((x) => x.id === pair.offId);
    expect(onSpec, pair.onId).toBeDefined();
    expect(offSpec, pair.offId).toBeDefined();
    expect(onSpec!.family).toBe(pair.family);
    expect(offSpec!.family).toBe(pair.family);
    expect(onSpec!.target).toBe("on");
    expect(offSpec!.target).toBe("off");
    for (const spec of [onSpec!, offSpec!]) {
      expect(spec.params).toEqual({});
      expect(spec.permission).toEqual({
        explicitAsk: false,
        observer: false,
        avatarSubset: true,
        robotPasses: [],
      });
      expect(spec.ledger).toEqual({
        table: "session",
        key: pair.key,
        persisted: false,
      });
      expect(spec.ack).toMatchObject({
        includesState: true,
        includesChanged: true,
      });
      expect(AVATAR_OBSERVER_COMMANDS).not.toContain(spec.id);
    }
  }
  for (const forbidden of [
    "clipboard.toggle",
    "chatmap.toggle",
    "chatmap.expand",
  ]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
});

test("paired active semantics: on/off are opposites; defaults are clipboard off, map hidden", () => {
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
  const active = (state: BuiltinHostState, id: string) =>
    capabilityActive(BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!, state);
  expect(active(base, "clipboard.on")).toBe(false);
  expect(active(base, "clipboard.off")).toBe(true);
  expect(active(base, "chatmap.show")).toBe(false);
  expect(active(base, "chatmap.hide")).toBe(true);
  const flipped = { ...base, canvasClipboardOn: true, chatMapOpen: true };
  expect(active(flipped, "clipboard.on")).toBe(true);
  expect(active(flipped, "clipboard.off")).toBe(false);
  expect(active(flipped, "chatmap.show")).toBe(true);
  expect(active(flipped, "chatmap.hide")).toBe(false);
});

test("fences: no avatar subset membership; observer strips new ids and widget commands", () => {
  for (const list of [
    AVATAR_CANVAS_COMMANDS,
    AVATAR_CHAT_COMMANDS,
  ]) {
    for (const id of BATCH8_IDS) {
      expect(list as readonly string[], id).not.toContain(id);
    }
  }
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
  const observer = sanitizeCommands(
    [
      { command: "face.set_emotion", params: { emotion: "happy" } },
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide", widgetId: "Lab" },
      },
    ],
    { observer: true, explicitAsk: true },
  );
  expect(observer.some((a) => a.command === "widget.command")).toBe(false);
  expect(observer[0]).toEqual({
    command: "face.set_emotion",
    params: { emotion: "happy" },
  });
});

test("App wires batch-8 descriptors through existing setters and refs only (no server writes)", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('from "./clipboard-commands"');
  expect(app).toContain('from "./chatmap-commands"');

  const cbStart = app.indexOf("const clipboardCommandHandlers");
  const cbEnd = app.indexOf("const runClipboardCommandRef", cbStart);
  expect(cbStart).toBeGreaterThan(-1);
  expect(cbEnd).toBeGreaterThan(cbStart);
  const cbBlock = app.slice(cbStart, cbEnd);
  expect(cbBlock).toContain('"clipboard.on": () => setCanvasClipboardOn(true)');
  expect(cbBlock).toContain('"clipboard.off": () => setCanvasClipboardOn(false)');
  expect(cbBlock).not.toContain("saveShellLayout");
  expect(cbBlock).not.toContain("saveChipArrangement");

  const cmStart = app.indexOf("const chatmapCommandHandlers");
  const cmEnd = app.indexOf("const runChatmapCommandRef", cmStart);
  expect(cmStart).toBeGreaterThan(-1);
  expect(cmEnd).toBeGreaterThan(cmStart);
  const cmBlock = app.slice(cmStart, cmEnd);
  expect(cmBlock).toContain('"chatmap.show": () => setChatMapOpen(true)');
  expect(cmBlock).toContain('"chatmap.hide": () => setChatMapOpen(false)');
  expect(cmBlock).not.toContain("saveShellLayout");

  // Ref mirrors for truthful current().
  expect(app).toContain("const canvasClipboardOnRef = useRef(canvasClipboardOn);");
  expect(app).toContain("canvasClipboardOnRef.current = canvasClipboardOn;");
  expect(app).toContain("const chatMapOpenRef = useRef(chatMapOpen);");
  expect(app).toContain("chatMapOpenRef.current = chatMapOpen;");

  // Capability handlers use runSessionCapability with the existing handlers.
  expect(app).toContain('() => clipboardCommandHandlers["clipboard.on"]()');
  expect(app).toContain('() => clipboardCommandHandlers["clipboard.off"]()');
  expect(app).toContain('() => chatmapCommandHandlers["chatmap.show"]()');
  expect(app).toContain('() => chatmapCommandHandlers["chatmap.hide"]()');
  expect(app).toContain("canvasClipboardOn: canvasClipboardOnRef.current");
  expect(app).toContain("chatMapOpen: chatMapOpenRef.current");

  // Event seams.
  expect(app).toContain("window.addEventListener(CLIPBOARD_COMMAND_EVENT, onClipboardCommand)");
  expect(app).toContain("window.addEventListener(CHATMAP_COMMAND_EVENT, onChatmapCommand)");
});
