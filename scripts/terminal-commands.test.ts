// Terminal command table: stable unique ids for every window button/key,
// with labels and arias the renderers use. Pure data test.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TERMINAL_COMMANDS,
  TERMINAL_COMMAND_EVENT,
  terminalCommandMeta,
} from "../client/src/terminal-commands";

const repoRoot = join(import.meta.dir, "..");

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

// Pin (menu-registry style): every table row has exactly one case in the
// window's dispatch switch, and vice versa — a row without a case would
// pass the meta gate and then silently do nothing.
test("every registry id has exactly one dispatch case (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/terminal-window.tsx"), "utf8");
  const switchAt = src.indexOf("switch (id)");
  expect(switchAt).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };\n", switchAt);
  expect(end).toBeGreaterThan(switchAt);
  const caseIds = [...src.slice(switchAt, end).matchAll(/case "([^"]+)":/g)].map(
    (m) => m[1]!,
  );
  expect(new Set(caseIds).size).toBe(caseIds.length);
  expect([...caseIds].sort()).toEqual(
    TERMINAL_COMMANDS.map((c) => c.id).sort(),
  );
});
