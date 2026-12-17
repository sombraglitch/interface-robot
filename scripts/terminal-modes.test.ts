// Code-only regressions for replay input-mode restoration. These never
// connect to the running app, open a PTY, or interact with a user session.
import { describe, expect, test } from "bun:test";
import { TerminalInputModes } from "../server/src/adapters/terminal-modes";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (value: Uint8Array) => new TextDecoder().decode(value);

describe("terminal replay input modes", () => {
  test("restores mouse protocol and SGR encoding after the startup bytes leave the ring", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?1002;1006h\x1b[?1049h"));
    // The 1049 alternate-screen switch must not be part of restoration.
    expect(text(modes.restore())).toContain("\x1b[?1002h");
    expect(text(modes.restore())).toContain("\x1b[?1006h");
    expect(text(modes.restore())).not.toContain("1049");
  });

  test("uses the latest protocol and encoding when a TUI changes them", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?1000;1006h\x1b[?1003;1016h"));
    const restored = text(modes.restore());
    expect(restored).toContain("\x1b[?1003h");
    expect(restored).toContain("\x1b[?1016h");
    expect(restored).not.toContain("\x1b[?1000h");
  });

  test("disabling mouse tracking clears the restored protocol", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?1000;1006h\x1b[?1000l"));
    const restored = text(modes.restore());
    expect(restored).toContain("\x1b[?9;1000;1002;1003;1006;1016l");
    expect(restored.endsWith("\x1b[?1006h")).toBe(true);
  });

  test("tracks modes split across PTY chunks", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?100"));
    modes.write(bytes("2;1006h"));
    expect(text(modes.restore())).toContain("\x1b[?1002h");
  });

  test("ignores fake DECSET text inside OSC/DCS strings", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b]8;;http://example.invalid/\x1b[?1000h\x07"));
    modes.write(bytes("\x1bPz\x1b[?1003h\x1b\\"));
    expect(text(modes.restore())).not.toContain("\x1b[?1000h");
    expect(text(modes.restore())).not.toContain("\x1b[?1003h");
  });

  test("full reset clears mouse state", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?1000;1006h\x1bc"));
    const restored = text(modes.restore());
    expect(restored).not.toContain("\x1b[?1000h");
    expect(restored).not.toContain("\x1b[?1006h");
  });

  test("restores application cursor, keypad, focus, and bracketed paste", () => {
    const modes = new TerminalInputModes();
    modes.write(bytes("\x1b[?1;1004;2004h\x1b="));
    const restored = text(modes.restore());
    expect(restored).toContain("\x1b[?1h");
    expect(restored).toContain("\x1b=");
    expect(restored).toContain("\x1b[?1004h");
    expect(restored).toContain("\x1b[?2004h");
  });
});
