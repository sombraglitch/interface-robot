// Avatar overlay-widget control (slice 4): deterministic widget index in the
// avatar hostContext, explicit-ask-only widget.command operations (move,
// hide, show, resize, recolor, remove-from-screen = hide), observer fence,
// executor routing, and host-side App/AvatarOrb/sidecar wiring pins.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ACTION_LIBRARY,
  AVATAR_WIDGET_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  AVATAR_OBSERVER_COMMANDS,
  actionGroupsForTranscript,
  actionLibraryLinesFor,
  buildRespondPrompt,
  handleAvatarRespond,
  sanitizeCommands,
  sanitizeCommandsReport,
} from "../upgrades/avatar/server/respond";
import { executeCommand, type AvatarEffects } from "../upgrades/avatar/action-executor";
import {
  WIDGET_COLOR_HEX,
  WIDGET_COMMANDS,
  WIDGET_COMMAND_EVENT,
  WIDGET_SIZE_BY_LABEL,
  WIDGET_SPOT_POSITIONS,
  widgetCommandMeta,
} from "../client/src/widget-commands";
import { compactOverlayWidgets } from "../client/src/overlay-widget-index";

const repoRoot = join(import.meta.dir, "..");
const noop = () => {};

test("widget command table and avatar subset match, instance-only (no create/edit/delete)", () => {
  expect(WIDGET_COMMANDS.map((c) => c.id)).toEqual([
    "widget.move",
    "widget.hide",
    "widget.show",
    "widget.resize",
    "widget.recolor",
    "widget.removeFromScreen",
  ]);
  expect([...AVATAR_WIDGET_COMMANDS]).toEqual(WIDGET_COMMANDS.map((c) => c.id));
  expect(WIDGET_COMMAND_EVENT).toBe("interface-robot:widget-command");
  expect(widgetCommandMeta("widget.move")?.id).toBe("widget.move");
  expect(widgetCommandMeta("widget.explode")).toBeUndefined();
  for (const forbidden of [
    "widget.create",
    "widget.update",
    "widget.edit",
    "widget.delete",
    "widget.remove",
    "widget.clear",
  ]) {
    expect(AVATAR_WIDGET_COMMANDS as readonly string[]).not.toContain(forbidden);
  }
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "widget.command");
  expect(descriptor?.params?.widgetCommand).toEqual(AVATAR_WIDGET_COMMANDS);
  expect(descriptor?.description).toContain("ONLY when the user explicitly asked");
  expect(descriptor?.description).toContain("only the Interface Robot");
  expect(descriptor?.description).toContain("never deletes it");
  // Every spot/size/color label used by the host exists in the maps.
  for (const spot of ["home", "top-left", "top-right", "bottom-left", "bottom-right", "center"]) {
    expect(WIDGET_SPOT_POSITIONS[spot], spot).toBeDefined();
  }
  for (const size of ["tiny", "small", "normal", "big", "huge"]) {
    expect(WIDGET_SIZE_BY_LABEL[size], size).toBeGreaterThanOrEqual(24);
    expect(WIDGET_SIZE_BY_LABEL[size], size).toBeLessThanOrEqual(80);
  }
  for (const color of ["default", "green", "amber", "pink", "blue"]) {
    expect(WIDGET_COLOR_HEX[color], color).toMatch(/^#[0-9a-f]{6}$/);
  }
});

test("avatar prompt carries compact widgets in hostContext and the Widget caution", () => {
  const widgets = compactOverlayWidgets([
    {
      id: 1,
      name: "Panels Lab",
      label: "Panels Lab",
      capabilityId: "panels.show",
      x: 2,
      y: 2,
      size: 44,
      hidden: false,
    },
  ]);
  const prompt = buildRespondPrompt({
    transcript: "move the Panels Lab widget to the top right",
    hostContext: { widgets },
  });
  expect(prompt).toContain(
    '"widgets":[{"id":1,"name":"Panels Lab","label":"Panels Lab","capabilityId":"panels.show","x":2,"y":2,"size":44,"hidden":false}]',
  );
  expect(prompt).toContain("Widget caution: widget.command");
  expect(prompt).toContain("never in observer comments");
  expect(prompt).toContain("You never create widgets, edit their HTML/CSS/JS definition, or permanently delete them");
  expect(actionGroupsForTranscript("move the Panels Lab widget").has("widgets")).toBe(true);
  expect(actionLibraryLinesFor("move the Panels Lab widget")).toContain(
    "- widget.command — ",
  );
  expect(actionLibraryLinesFor("hello")).toContain("- widgets: widget.command");
});

const cmd = (widgetCommand: string, extra: Record<string, unknown> = {}) =>
  ({
    command: "widget.command",
    params: { widgetCommand, ...extra },
  }) as never;

test("sanitizer: widget.command is explicit-ask only and needs target/values", () => {
  // Valid explicit asks pass.
  for (const [id, extra] of [
    ["widget.move", { widgetId: "Panels Lab", spot: "top-right" }],
    ["widget.hide", { widgetId: "1" }],
    ["widget.show", { widgetId: "Panels Lab" }],
    ["widget.resize", { widgetId: "Panels Lab", size: "big" }],
    ["widget.recolor", { widgetId: "Panels Lab", color: "pink" }],
    ["widget.removeFromScreen", { widgetId: "Panels Lab" }],
  ] as Array<[string, Record<string, unknown>]>) {
    const cleaned = sanitizeCommands([cmd(id, extra)], { explicitAsk: true }).filter(
      (a) => a.command === "widget.command",
    );
    expect(cleaned.length, id).toBe(1);
    expect(String(cleaned[0]!.params?.widgetCommand)).toBe(String(id));
    expect(cleaned[0]!.params?.widgetId).toBe(String(extra.widgetId));
  }

  // No explicit ask → stripped; observer → stripped even with explicitAsk.
  for (const ops of [{}, { observer: true }, { explicitAsk: true, observer: true }]) {
    const kept = sanitizeCommands(
      [cmd("widget.hide", { widgetId: "Panels Lab" })],
      ops,
    ).filter((a) => a.command === "widget.command");
    expect(kept, JSON.stringify(ops)).toEqual([]);
  }

  // Missing target or required value → stripped, never defaulted.
  for (const bad of [
    cmd("widget.move", { spot: "top-right" }),
    cmd("widget.move", { widgetId: "Panels Lab" }),
    cmd("widget.hide", {}),
    cmd("widget.show", {}),
    cmd("widget.resize", { widgetId: "Panels Lab" }),
    cmd("widget.recolor", { widgetId: "Panels Lab" }),
    cmd("widget.removeFromScreen", {}),
    cmd("widget.explode", { widgetId: "Panels Lab" }),
  ]) {
    const kept = sanitizeCommands([bad], { explicitAsk: true }).filter(
      (a) => a.command === "widget.command",
    );
    expect(kept).toEqual([]);
  }
});

test("executor routes widget.command with values; bare ops drop; observer list unchanged", () => {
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
  const seen: Array<[string, string, string | undefined]> = [];
  const effects: AvatarEffects = {
    setEmotion: noop, look: noop, spin: noop, bounce: noop, squish: noop,
    glitch: noop, hearts: noop, ripple: noop, glowPulse: noop, setSize: noop,
    moveTo: noop, setSkin: noop, moveChip: noop, recolorChip: noop,
    basketChip: noop, runBasketCommand: noop, runTerminalCommand: noop,
    runDockCommand: noop, runCanvasCommand: noop, runCameraCommand: noop,
    runChatCommand: noop, runMenuCommand: noop, runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: (command, widgetId, value) =>
      seen.push([command, widgetId, value]),
  };
  expect(executeCommand(cmd("widget.move", { widgetId: "Panels Lab", spot: "center" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.hide", { widgetId: "1" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.show", { widgetId: "1" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.resize", { widgetId: "1", size: "huge" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.recolor", { widgetId: "1", color: "amber" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.removeFromScreen", { widgetId: "1" }), effects)).toBe(true);
  expect(executeCommand(cmd("widget.move", { widgetId: "1" }), effects)).toBe(false);
  expect(executeCommand(cmd("widget.resize", { widgetId: "1" }), effects)).toBe(false);
  expect(executeCommand(cmd("widget.recolor", { widgetId: "1" }), effects)).toBe(false);
  expect(executeCommand(cmd("widget.hide", {}), effects)).toBe(false);
  expect(executeCommand({ command: "widget.command", params: {} } as never, effects)).toBe(false);
  expect(seen).toEqual([
    ["widget.move", "Panels Lab", "center"],
    ["widget.hide", "1", undefined],
    ["widget.show", "1", undefined],
    ["widget.resize", "1", "huge"],
    ["widget.recolor", "1", "amber"],
    ["widget.removeFromScreen", "1", undefined],
  ]);
});

test("App/AvatarOrb/sidecar wiring pins: hostContext index, event seam, hide-not-delete, observer sees only", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const orb = await readFile(
    join(repoRoot, "upgrades/avatar/AvatarOrb.tsx"),
    "utf8",
  );
  const sidecar = await readFile(
    join(repoRoot, "server/src/sidecar.ts"),
    "utf8",
  );

  // Compact widget index in the avatar hostContext, same query the layer uses.
  expect(app).toContain("widgets: compactOverlayWidgets(overlayWidgetsRef.current),");
  expect(app).toContain("widgets={overlayWidgets}");

  // The six handlers exist and use only instance-level actions.
  const handlersStart = app.indexOf("const widgetCommandHandlers");
  expect(handlersStart).toBeGreaterThan(-1);
  const handlersEnd = app.indexOf("const runWidgetCommandRef", handlersStart);
  expect(handlersEnd).toBeGreaterThan(handlersStart);
  const handlersBlock = app.slice(handlersStart, handlersEnd);
  for (const id of [
    '"widget.move"',
    '"widget.hide"',
    '"widget.show"',
    '"widget.resize"',
    '"widget.recolor"',
    '"widget.removeFromScreen"',
  ]) {
    expect(handlersBlock, id).toContain(id);
  }
  expect(handlersBlock).toContain("saveWidgetInstance(");
  expect(handlersBlock).toContain("api\n        .hideOverlayWidget({ id: widget.id, hidden: true })");
  expect(handlersBlock).toContain("api\n        .hideOverlayWidget({ id: widget.id, hidden: false })");
  expect(handlersBlock).not.toContain("removeOverlayWidget");
  expect(handlersBlock).toContain("resolveWidgetForCommand(widgetId)");
  expect(app).toContain("findNamedOverlayWidget(overlayWidgetsRef.current, widgetId)");

  // Event seam: App listens, AvatarOrb dispatches, detail carries all three.
  expect(app).toContain("window.addEventListener(WIDGET_COMMAND_EVENT, onWidgetCommand)");
  expect(app).toContain("widgetCommandMeta(detail.command)");
  expect(orb).toContain("WIDGET_COMMAND_EVENT");
  expect(orb).toContain("detail: { command, widgetId, value }");

  // Observer prompt carries widgets but stays outside the observer fence.
  expect(sidecar).toContain("Current overlay widgets (compact JSON");
  expect(sidecar).toContain("compactOverlayWidgets(");
  expect(AVATAR_OBSERVER_COMMANDS).not.toContain("widget.command");
});


const transcriptWidget = {
  id: 6,
  name: "Transcript Toggle",
  label: "Transcript",
  capabilityId: "transcript.toggle",
  x: 8,
  y: 18.5,
  size: 56,
  hidden: false,
};

test("non-empty hostContext widgets load the full widgets descriptor even when the user names the widget without the word widget", () => {
  const hostContext = { widgets: [transcriptWidget] };
  for (const transcript of [
    "move the transcript toggle to the top right",
    "hide Transcript",
    "resize transcript.toggle",
    "put widget 6 somewhere else",
    "hello",
  ]) {
    expect(
      actionGroupsForTranscript(transcript, hostContext).has("widgets"),
      transcript,
    ).toBe(true);
    const lib = actionLibraryLinesFor(transcript, hostContext);
    expect(lib).toContain("- widget.command — ");
    expect(lib).toContain(
      "spot: home|top-left|top-right|bottom-left|bottom-right|center",
    );
    expect(lib).toContain("size: tiny|small|normal|big|huge");
    expect(lib).toContain("color: default|green|amber|pink|blue");
  }

  // No widgets (or no hostContext): exactly the previous relevance, no
  // full widget descriptor for "transcript toggle", and identical no-widget
  // prompt lengths.
  expect(
    actionGroupsForTranscript(
      "move the transcript toggle to the top right",
    ).has("widgets"),
  ).toBe(false);
  expect(
    actionLibraryLinesFor(
      "move the transcript toggle to the top right",
    ),
  ).not.toContain("- widget.command — ");
  expect(actionLibraryLinesFor("hello")).toBe(
    actionLibraryLinesFor("hello", { widgets: [] }),
  );
  expect(actionLibraryLinesFor("hello").length).toBe(1695);
  expect(buildRespondPrompt({ transcript: "hello" }).length).toBe(6459);
});

test("numeric widgetId is normalized to string; spot/size/color enums stay strict; fences unchanged", () => {
  const normalized = sanitizeCommands(
    [
      {
        command: "widget.command",
        params: { widgetCommand: "widget.move", widgetId: 6, spot: "top-right" },
      },
    ],
    { explicitAsk: true },
  ).filter((a) => a.command === "widget.command");
  expect(normalized.length).toBe(1);
  expect(normalized[0]!.params?.widgetId).toBe("6");
  expect(normalized[0]!.params?.spot).toBe("top-right");

  // Strict enums: natural-language/numeric values still drop the op.
  for (const bad of [
    { widgetCommand: "widget.move", widgetId: 6, spot: "top right" },
    { widgetCommand: "widget.move", widgetId: 6, spot: "right" },
    { widgetCommand: "widget.resize", widgetId: 6, size: "large" },
    { widgetCommand: "widget.recolor", widgetId: 6, color: "purple" },
    { widgetCommand: "widget.hide" },
  ]) {
    expect(
      sanitizeCommands(
        [{ command: "widget.command", params: bad }],
        { explicitAsk: true },
      ).filter((a) => a.command === "widget.command"),
      JSON.stringify(bad),
    ).toEqual([]);
  }
  // Explicit-ask and observer fences unchanged.
  expect(
    sanitizeCommands([
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide", widgetId: "6" },
      },
    ]).filter((a) => a.command === "widget.command"),
  ).toEqual([]);
  expect(
    sanitizeCommands(
      [
        {
          command: "widget.command",
          params: { widgetCommand: "widget.hide", widgetId: "6" },
        },
      ],
      { observer: true, explicitAsk: true },
    ).filter((a) => a.command === "widget.command"),
  ).toEqual([]);
});

test("sanitizeCommandsReport names each dropped widget/shell command with its reason", () => {
  const report = sanitizeCommandsReport(
    [
      {
        command: "widget.command",
        params: { widgetCommand: "widget.move", widgetId: 6, spot: "top right" },
      },
      {
        command: "widget.command",
        params: { widgetCommand: "widget.resize", widgetId: 6, size: "large" },
      },
      {
        command: "widget.command",
        params: { widgetCommand: "widget.recolor", widgetId: 6 },
      },
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide" },
      },
      { command: "not.a.real.command" },
    ],
    { explicitAsk: true },
  );
  expect(report.actions.some((a) => a.command === "widget.command")).toBe(false);
  expect(report.dropped).toContainEqual({
    command: "widget.command",
    reason: "missing or invalid spot for widget move",
  });
  expect(report.dropped).toContainEqual({
    command: "widget.command",
    reason: "missing or invalid size for widget resize",
  });
  expect(report.dropped).toContainEqual({
    command: "widget.command",
    reason: "missing or invalid color for widget recolor",
  });
  expect(report.dropped).toContainEqual({
    command: "widget.command",
    reason: "missing widgetId",
  });
  expect(report.dropped).toContainEqual({
    command: "not.a.real.command",
    reason: "unknown command",
  });

  // Explicit-ask gate reports the dropped shell-mutating commands too.
  const noAsk = sanitizeCommandsReport(
    [
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide", widgetId: 6 },
      },
      { command: "camera.command", params: { cameraCommand: "camera.on" } },
      { command: "menu.command", params: { menuCommand: "menu.open" } },
    ],
    {},
  );
  for (const command of ["widget.command", "camera.command", "menu.command"]) {
    expect(noAsk.dropped).toContainEqual({
      command,
      reason: "requires an explicit ask",
    });
  }

  const observer = sanitizeCommandsReport(
    [
      {
        command: "widget.command",
        params: { widgetCommand: "widget.hide", widgetId: 6 },
      },
    ],
    { observer: true, explicitAsk: true },
  );
  expect(observer.dropped).toContainEqual({
    command: "widget.command",
    reason: "not allowed in observer comments",
  });
});

test("handleAvatarRespond replaces a false claim with an honest nothing-changed reply when a widget command drops", async () => {
  const request = {
    transcript: "move the transcript toggle to the top right",
    hostContext: { widgets: [transcriptWidget] },
  };
  const dropped = await handleAvatarRespond(request, {
    callModel: async () => ({
      reply: "Moved the Transcript Toggle to the top right, boss.",
      actions: [
        { command: "face.set_emotion", params: { emotion: "happy" } },
        {
          command: "widget.command",
          params: {
            widgetCommand: "widget.move",
            widgetId: "Transcript Toggle",
            spot: "top right",
          },
        },
      ],
    }),
  });
  expect(dropped.actions.some((a) => a.command === "widget.command")).toBe(false);
  expect(dropped.reply).toBe(
    "I couldn't change that widget — the command wasn't valid, so nothing changed.",
  );
  expect(dropped.reply).not.toContain("Moved");

  // A valid numeric widgetId normalizes and keeps the model's claim.
  const valid = await handleAvatarRespond(request, {
    callModel: async () => ({
      reply: "Moved the Transcript Toggle to the top right, boss.",
      actions: [
        { command: "face.set_emotion", params: { emotion: "happy" } },
        {
          command: "widget.command",
          params: {
            widgetCommand: "widget.move",
            widgetId: 6,
            spot: "top-right",
          },
        },
      ],
    }),
  });
  expect(valid.reply).toBe("Moved the Transcript Toggle to the top right, boss.");
  expect(
    valid.actions.find((a) => a.command === "widget.command")?.params
      ?.widgetId,
  ).toBe("6");
});
