// Avatar action-library relevance gating: ordinary talk gets full
// self-expression descriptors + a compact group index; full descriptors for
// other groups appear only when the transcript names that capability.
// Observer fence and explicit-ask sanitizer gates must remain unchanged.

import { expect, test } from "bun:test";
import {
  ACTION_IDS,
  ACTION_LIBRARY,
} from "../upgrades/avatar/action-library";
import {
  AVATAR_OBSERVER_COMMANDS,
  AVATAR_REPLY_JSON_SCHEMA,
  actionGroupsForTranscript,
  actionLibraryLines,
  actionLibraryLinesFor,
  buildRespondPrompt,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

test("ordinary orb talk gets self-expression descriptors plus a compact group index", () => {
  expect([...actionGroupsForTranscript("hello")].sort()).toEqual([
    "body",
    "face",
    "fx",
  ]);
  const lines = actionLibraryLinesFor("hello");
  // Self-expression groups are full descriptors.
  expect(lines).toContain("- face.set_emotion — ");
  expect(lines).toContain("- eyes.look — ");
  expect(lines).toContain("- body.bounce — ");
  expect(lines).toContain("- fx.hearts — ");
  expect(lines).toContain("- glow.pulse — ");
  // Every action id is still discoverable: unselected groups are a
  // compact id index, not full descriptors.
  for (const action of ACTION_LIBRARY) {
    expect(lines).toContain(action.id);
  }
  expect(lines).toContain("Other capability groups (compact index");
  expect(lines).toContain(
    "- camera: camera.command",
  );
  expect(lines).toContain("- widgets: widget.command");
  expect(lines).toContain(
    "- preview: preview.command",
  );
  expect(lines).toContain(
    "- inputbar: inputbar.command",
  );
  expect(lines).toContain(
    "- basket: basket.command",
  );
  expect(lines).toContain(
    "- terminal: terminal.command",
  );
  for (const fullId of [
    "skin.set",
    "chips.move",
    "basket.command",
    "terminal.command",
    "dock.command",
    "canvas.command",
    "camera.command",
    "chat.command",
    "menu.command",
    "preview.command",
    "inputbar.command",
  ]) {
    expect(lines).not.toContain(`- ${fullId} — `);
  }
});

test("naming a capability group loads its full descriptor", () => {
  const cases: Array<[string, string, string]> = [
    ["go retro", "skin.set", "Change your format/skin"],
    ["put the dock chip in the basket", "chips.move", "Move one of the stage chips"],
    ["recolor the basket tray pink", "basket.command", "Control the chip basket tray"],
    ["hide the terminal", "terminal.command", "Run one view-only terminal-window command"],
    ["open the dock", "dock.command", "Raise or put away the orb dock"],
    ["hide the canvas", "canvas.command", "Show, hide, or toggle the canvas creation"],
    ["turn the camera on", "camera.command", "Turn the camera on or off by command id"],
    ["open chat", "chat.command", "Switch pages or show/hide the transcript"],
    ["open the menu", "menu.command", "Open, close, or toggle the app's hamburger menu sheet"],
    ["preview the terminal", "preview.command", "Open, close, expand, or move a PREVIEW"],
    ["move the input bar", "inputbar.command", "Show, hide, move, or recolor the actual INPUT BAR"],
  ];
  for (const [transcript, id, description] of cases) {
    const lines = actionLibraryLinesFor(transcript);
    expect(actionGroupsForTranscript(transcript).size).toBeGreaterThan(3);
    expect(lines).toContain(`- ${id} — ${description}`);
  }
  // A camera preview ask loads both relevant groups; unrelated groups stay
  // compact.
  const cameraPreview = actionLibraryLinesFor("show the camera preview");
  expect(cameraPreview).toContain("- camera.command — ");
  expect(cameraPreview).toContain("- preview.command — ");
  expect(cameraPreview).not.toContain("- terminal.command — ");
});

test("prompt-size regression: ordinary orb talk does not carry the full library", () => {
  const full = actionLibraryLines();
  const ordinaryLines = actionLibraryLinesFor("hello");
  expect(full.length).toBe(9115);
  expect(ordinaryLines.length).toBe(1695);
  expect(ordinaryLines.length).toBeLessThan(full.length / 3);
  const ordinaryPrompt = buildRespondPrompt({ transcript: "hello" });
  expect(ordinaryPrompt.length).toBe(6459);
  expect(ordinaryPrompt.length).toBeLessThan(6600);
  // A relevant ask grows only by the group it names.
  const cameraPrompt = buildRespondPrompt({ transcript: "open the camera please" });
  expect(cameraPrompt.length).toBeGreaterThan(ordinaryPrompt.length);
  expect(cameraPrompt.length).toBeLessThan(7000);
});

test("observer expression-only fence and all explicit-ask subsets stay intact", () => {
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
  const mutations = [
    { command: "chips.move", params: { chip: "dock", spot: "top-left" } },
    { command: "chips.basket", params: { chip: "chat", basket: "put" } },
    { command: "basket.command", params: { basketCommand: "basket.tray.hide" } },
    { command: "terminal.command", params: { terminalCommand: "terminal.show" } },
    { command: "dock.command", params: { dockCommand: "dock.open" } },
    { command: "canvas.command", params: { canvasCommand: "canvas.hide" } },
    { command: "camera.command", params: { cameraCommand: "camera.on" } },
    { command: "chat.command", params: { chatCommand: "chat.show" } },
    { command: "menu.command", params: { menuCommand: "menu.open" } },
    { command: "preview.command", params: { previewCommand: "preview.terminal.open" } },
    { command: "inputbar.command", params: { inputBarCommand: "inputbar.hide" } },
    { command: "skin.set", params: { skin: "retro" } },
    { command: "body.set_size", params: { size: "huge" } },
    { command: "body.move_to", params: { position: "center" } },
  ];
  const observer = sanitizeCommands(mutations, { observer: true });
  expect(observer).toEqual([
    { command: "face.set_emotion", params: { emotion: "curious" } },
  ]);

  // Explicit-ask groups still drop without explicitAsk and pass with it.
  for (const [command, params] of [
    ["camera.command", { cameraCommand: "camera.on" }],
    ["preview.command", { previewCommand: "preview.terminal.move", spot: "top-left" }],
    ["inputbar.command", { inputBarCommand: "inputbar.hide" }],
    ["basket.command", { basketCommand: "basket.tray.hide" }],
  ] as const) {
    expect(
      sanitizeCommands([{ command, params } as never]).filter(
        (a) => a.command === command,
      ),
    ).toEqual([]);
    expect(
      sanitizeCommands([{ command, params } as never], { explicitAsk: true })
        .filter((a) => a.command === command).length,
    ).toBe(1);
  }

  // The JSON schema still lists every command so sanitization, not the
  // prompt index, is the authority on what exists.
  const commandEnum =
    AVATAR_REPLY_JSON_SCHEMA.properties.actions.items.properties.command.enum;
  expect([...commandEnum]).toEqual([...ACTION_IDS]);
});
