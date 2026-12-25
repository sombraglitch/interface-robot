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
import { TerminalScreen } from "../client/src/preview-text";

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

const ESC = String.fromCharCode(27);

test("screen renders plain lines and ignores styling escapes", () => {
  const s = new TerminalScreen(80, 24);
  s.feed(`${ESC}[31mred${ESC}[0m plain\r\nnext line`);
  expect(s.renderTail(14)).toBe("red plain\nnext line");
});

test("carriage return overwrites in place instead of appending", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("hello\rbye");
  expect(s.renderTail(14)).toBe("byelo");
});

test("cursor-up redraw composes (the TUI repaint pattern)", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("aaaa\r\nbbbb\r\n");
  s.feed(`${ESC}[1AXX${ESC}[K`);
  expect(s.renderTail(14)).toBe("aaaa\nXX");
});

test("absolute cursor positioning overwrites the addressed cells", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("one\r\ntwo\r\n");
  s.feed(`${ESC}[1;1HONE`);
  expect(s.renderTail(14)).toBe("ONE\ntwo");
});

test("erase-display clears, then new output renders clean", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("one\r\ntwo\r\n");
  s.feed(`${ESC}[2J${ESC}[1;1Hnew`);
  expect(s.renderTail(14)).toBe("new");
});

test("alt-screen content never leaks into the normal buffer", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("normal\n");
  s.feed(`${ESC}[?1049hALT${ESC}[?1049l`);
  s.feed("\nback");
  const out = s.renderTail(14);
  expect(out).toContain("normal");
  expect(out).toContain("back");
  expect(out).not.toContain("ALT");
});

test("escape sequences split across chunks still compose", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("ab\r\ncd\r\n");
  s.feed(`${ESC}[1`);
  s.feed(`AXX${ESC}[K`);
  expect(s.renderTail(14)).toBe("ab\nXX");
});

test("renderTail bounds output to the last rows", () => {
  const s = new TerminalScreen(80, 24);
  for (let i = 0; i < 30; i++) s.feed(`line-${i}\r\n`);
  expect(s.renderTail(3)).toBe("line-27\nline-28\nline-29");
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
