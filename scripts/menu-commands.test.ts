// Menu sheet commands: the open/close/toggle table, App's typed handler
// record, the avatar's explicit-ask subset, and sanitizer/executor routing.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MENU_COMMANDS,
  MENU_COMMAND_EVENT,
  menuCommandMeta,
} from "../client/src/menu-commands";
import {
  ACTION_LIBRARY,
  AVATAR_MENU_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import {
  buildRespondPrompt,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

test("menu command ids are unique with labels and arias", () => {
  const ids = MENU_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of MENU_COMMANDS) {
    expect(c.id).toMatch(/^(menu\.(open|close|toggle)|panels\.(show|hide))$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(menuCommandMeta("menu.nope")).toBeUndefined();
  expect(menuCommandMeta("menu.toggle")?.id).toBe("menu.toggle");
  expect(MENU_COMMAND_EVENT).toBe("interface-robot:menu-command");
});

test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const menuCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src
      .slice(start, end)
      .matchAll(/"((?:menu|panels)\.[a-z]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(MENU_COMMANDS.map((c) => c.id).sort());
  expect(src).toContain("menuCommandMeta(detail.command)");
  expect(src).toContain("setMenuOpen(true)");
  expect(src).toContain("setMenuOpen(false)");
  expect(src).toContain("setMenuOpen((open) => !open)");
  expect(src).toContain('runMenuCommandRef.current("menu.toggle")');
});

test("AvatarOrb routes menu commands through the same event seam", async () => {
  const orb = await readFile(
    join(repoRoot, "upgrades/avatar/AvatarOrb.tsx"),
    "utf8",
  );
  expect(orb).toContain("MENU_COMMAND_EVENT");
  expect(orb).toContain("runMenuCommand:");
  expect(orb).toContain("detail: { command }");
});

test("orb menu subset is explicit-ask only and value-checked", async () => {
  expect(AVATAR_MENU_COMMANDS).toEqual([
    "menu.open",
    "menu.close",
    "menu.toggle",
  ]);
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "menu.command");
  expect(descriptor?.params?.menuCommand).toEqual(AVATAR_MENU_COMMANDS);
  for (const id of AVATAR_MENU_COMMANDS) {
    expect(menuCommandMeta(id)?.id).toBe(id);
  }
  const prompt = buildRespondPrompt({ transcript: "open the menu" });
  expect(prompt).toContain("Menu caution");
  expect(prompt).toContain("menu.open / menu.close / menu.toggle");
  expect(prompt).toContain("cannot rearrange, reorder, add, or remove menu controls");
  expect(
    ACTION_LIBRARY.find((a) => a.id === "menu.command")?.description,
  ).toContain("cannot rearrange");

  // Natural rearrange phrasing selects the menu group and states the limit:
  // the orb must not claim it can rearrange the menu.
  const rearrangePrompt = buildRespondPrompt({
    transcript: "move the toggles up/down in each category",
  });
  const { actionGroupsForTranscript } = await import(
    "../upgrades/avatar/server/respond"
  );
  expect(
    actionGroupsForTranscript("move the toggles up/down in each category").has(
      "menu",
    ),
  ).toBe(true);
  expect(rearrangePrompt).toContain("- menu.command — ");
  expect(rearrangePrompt).toContain("cannot rearrange");
  expect(rearrangePrompt).toContain("Interface Robot in the input bar");
  expect(rearrangePrompt).not.toContain("You can rearrange the menu");

  const cmd = (menuCommand: string) =>
    ({ command: "menu.command", params: { menuCommand } }) as never;
  for (const id of AVATAR_MENU_COMMANDS) {
    const cleaned = sanitizeCommands([cmd(id)], { explicitAsk: true }).filter(
      (a) => a.command === "menu.command",
    );
    expect(cleaned.map((a) => a.params?.menuCommand)).toEqual([id]);
  }
  // Without explicit ask / observer / invalid / bare: stripped.
  expect(
    sanitizeCommands([cmd("menu.open")]).filter(
      (a) => a.command === "menu.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([cmd("menu.open")], { observer: true }).filter(
      (a) => a.command === "menu.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([cmd("menu.explode")], { explicitAsk: true }).filter(
      (a) => a.command === "menu.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([{ command: "menu.command" }], { explicitAsk: true }).filter(
      (a) => a.command === "menu.command",
    ),
  ).toEqual([]);

  // Executor routes by id and drops bare commands.
  const seen: string[] = [];
  const noop = () => {};
  const effects: AvatarEffects = {
    setEmotion: noop,
    look: noop,
    spin: noop,
    bounce: noop,
    squish: noop,
    glitch: noop,
    hearts: noop,
    ripple: noop,
    glowPulse: noop,
    setSize: noop,
    moveTo: noop,
    setSkin: noop,
    moveChip: noop,
    recolorChip: noop,
    basketChip: noop,
    runBasketCommand: noop,
    runTerminalCommand: noop,
    runDockCommand: noop,
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop,
    runMenuCommand: (id) => seen.push(id),
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(executeCommand(cmd("menu.toggle") as never, effects)).toBe(true);
  expect(executeCommand({ command: "menu.command" } as never, effects)).toBe(
    false,
  );
  expect(seen).toEqual(["menu.toggle"]);
});
