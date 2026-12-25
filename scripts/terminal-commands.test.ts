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
    "terminal.copyCmd",
    "terminal.esc",
    "terminal.enter",
    "terminal.openOpenCode",
  ] as const) {
    expect(terminalCommandMeta(id)?.id).toBe(id);
  }
  expect(terminalCommandMeta("terminal.nope")).toBeUndefined();
  expect(TERMINAL_COMMAND_EVENT).toBe("interface-robot:terminal-command");
});

// Pin (menu-registry style): every table row has exactly one handler in
// the window's handler record, and vice versa. The
// Record<TerminalCommandId, …> already makes a missing handler a compile
// error; this pin also catches a handler key with no registry row.
test("every registry id has exactly one handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/terminal-window.tsx"), "utf8");
  const recordAt = src.indexOf("const terminalCommandHandlers");
  expect(recordAt).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };\n", recordAt);
  expect(end).toBeGreaterThan(recordAt);
  const handlerIds = [
    ...src.slice(recordAt, end).matchAll(/"(terminal\.[a-zA-Z]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(
    TERMINAL_COMMANDS.map((c) => c.id).sort(),
  );
});

// The /copy shortcut: the phone key row carries it right after the
// keyboard toggle, and the handler types the command text (with
// Enter) into the session rather than copying a selection.
test("the /copy shortcut is wired in the phone row and types the command", async () => {
  const src = await readFile(join(repoRoot, "client/src/terminal-window.tsx"), "utf8");
  expect(src).toContain('id: "terminal.copyCmd"');
  expect(src).toContain('"terminal.copyCmd": () => sendKey("/copy\\r")');
  const keyboardAt = src.indexOf('id: "terminal.keyboard"');
  const copyCmdAt = src.indexOf('id: "terminal.copyCmd"');
  expect(keyboardAt).toBeGreaterThan(-1);
  expect(copyCmdAt).toBeGreaterThan(keyboardAt);
});
