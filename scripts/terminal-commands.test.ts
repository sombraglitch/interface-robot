// Terminal command table: stable unique ids for every window button/key,
// with labels and arias the renderers use. Pure data test.

import { expect, test } from "bun:test";
import {
  TERMINAL_COMMANDS,
  TERMINAL_COMMAND_EVENT,
  terminalCommandMeta,
} from "../client/src/terminal-commands";

test("every terminal command has a unique id, label, and aria", () => {
  const ids = TERMINAL_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of TERMINAL_COMMANDS) {
    expect(c.id).toMatch(/^terminal\.[a-z][a-zA-Z]*$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
});

test("the dispatch seam's core commands exist and unknown ids miss", () => {
  for (const id of [
    "terminal.show",
    "terminal.putAway",
    "terminal.search",
    "terminal.clip",
    "terminal.copy",
    "terminal.esc",
    "terminal.enter",
    "terminal.openOpenCode",
  ] as const) {
    expect(terminalCommandMeta(id)?.id).toBe(id);
  }
  expect(terminalCommandMeta("terminal.nope")).toBeUndefined();
  expect(TERMINAL_COMMAND_EVENT).toBe("interface-robot:terminal-command");
});
