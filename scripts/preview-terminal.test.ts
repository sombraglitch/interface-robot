// Terminal preview foundation: the command table, App's handler-records
// pin (menu-registry style), and the pure text-tail shaping the card
// renders. The socket wiring itself is exercised live by the terminal
// attach protocol tests; here we pin the vocabulary and the text path.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PREVIEW_COMMANDS,
  PREVIEW_COMMAND_EVENT,
  previewCommandMeta,
} from "../client/src/preview-commands";
import {
  appendTerminalText,
  stripTerminalAnsi,
  tailText,
} from "../client/src/preview-text";

const repoRoot = join(import.meta.dir, "..");

test("preview command ids are unique with labels and arias", () => {
  const ids = PREVIEW_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of PREVIEW_COMMANDS) {
    expect(c.id).toMatch(/^preview\.terminal\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(previewCommandMeta("preview.nope")).toBeUndefined();
  expect(previewCommandMeta("preview.terminal.open")?.id).toBe(
    "preview.terminal.open",
  );
  expect(PREVIEW_COMMAND_EVENT).toBe("interface-robot:preview-command");
});

// Pin (menu-registry style): every registry row has exactly one handler
// in App's preview handler record, and vice versa.
test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const previewCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"(preview\.[a-z.]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(PREVIEW_COMMANDS.map((c) => c.id).sort());
  // The seam gates on the registry meta before dispatching.
  expect(src).toContain("previewCommandMeta(detail.command)");
});

test("stripTerminalAnsi removes escapes and normalizes line endings", () => {
  const esc = String.fromCharCode(27);
  expect(
    stripTerminalAnsi(`${esc}[31mred${esc}[0m plain\r\nnext\rmid\tend`),
  ).toBe("red plain\nnext\nmid\tend");
  expect(stripTerminalAnsi(`a${esc}]0;title${String.fromCharCode(7)}b`)).toBe(
    "ab",
  );
});

test("appendTerminalText bounds the buffer to the tail", () => {
  expect(appendTerminalText("hello ", "world")).toBe("hello world");
  const big = "x".repeat(5000);
  const out = appendTerminalText(big, "y".repeat(10));
  expect(out.length).toBe(4000);
  expect(out.endsWith("y".repeat(10))).toBe(true);
  expect(tailText("short")).toBe("short");
});

// Open affordances: the voice phrases dispatch through the same seam,
// and the terminal window's 👁 button dispatches preview.terminal.open.
test("open affordances are wired: voice phrases and the window button", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('runPreviewCommandRef.current("preview.terminal.open")');
  expect(app).toContain('runPreviewCommandRef.current("preview.terminal.close")');
  expect(app).toContain('runPreviewCommandRef.current("preview.terminal.fullscreen")');
  const win = await readFile(
    join(repoRoot, "client/src/terminal-window.tsx"),
    "utf8",
  );
  expect(win).toContain('runTerminalCommand("terminal.preview")');
  expect(win).toContain('"preview.terminal.open"');
  expect(win).toContain("PREVIEW_COMMAND_EVENT");
});
