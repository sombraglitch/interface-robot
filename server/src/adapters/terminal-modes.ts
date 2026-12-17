// Input modes outlive the bounded scrollback ring. A reconnect must restore
// them even when the TUI's startup DECSET sequences were trimmed long ago.
// Only input modes are restored: replaying alternate-screen or cursor-state
// switches after the screen bytes would erase/move the reconstructed display.
export class TerminalInputModes {
  private decoder = new TextDecoder();
  private state: "ground" | "esc" | "csi" | "string" | "stringEsc" = "ground";
  private osc = false;
  private csi = "";
  private cursor = false;
  private keypad = false;
  private focus = false;
  private paste = false;
  private mouse = 0;
  private encoding = 0;

  write(bytes: Uint8Array): void {
    for (const char of this.decoder.decode(bytes, { stream: true })) {
      // CAN/SUB abort escape/control strings, as in xterm's parser.
      if (char === "\x18" || char === "\x1a") {
        this.state = "ground";
        continue;
      }
      if (this.state === "string" || this.state === "stringEsc") {
        if (char === "\x9c" || (this.osc && char === "\x07") ||
            (this.state === "stringEsc" && char === "\\")) {
          this.state = "ground";
        } else this.state = char === "\x1b" ? "stringEsc" : "string";
        continue;
      }
      if (char === "\x1b") {
        this.state = "esc";
        continue;
      }
      if (char === "\x9b") {
        this.state = "csi";
        this.csi = "";
        continue;
      }
      if (char === "\x90" || char === "\x98" || char === "\x9d" ||
          char === "\x9e" || char === "\x9f") {
        this.osc = char === "\x9d";
        this.state = "string";
        continue;
      }
      if (this.state === "esc") {
        this.state = "ground";
        if (char === "[") {
          this.state = "csi";
          this.csi = "";
        } else if (["]", "P", "X", "^", "_"].includes(char)) {
          this.state = "string";
          this.osc = char === "]";
        } else if (char === "=") this.keypad = true;
        else if (char === ">") this.keypad = false;
        else if (char === "c") this.reset();
        continue;
      }
      if (this.state !== "csi") continue;
      if (char >= "\x40" && char <= "\x7e") {
        this.applyCsi(this.csi, char);
        this.state = "ground";
      } else if (char >= "\x20" && char <= "\x3f" && this.csi.length < 128) {
        this.csi += char;
      } else if (char >= "\x20") this.state = "ground";
    }
  }

  private reset() {
    this.cursor = this.keypad = this.focus = this.paste = false;
    this.mouse = this.encoding = 0;
  }

  private applyCsi(params: string, final: string) {
    if (/^[0-9;]*!$/.test(params) && final === "p") {
      // xterm DECSTR resets keyboard/focus/paste but not CoreMouseService.
      this.cursor = this.keypad = this.focus = this.paste = false;
      return;
    }
    if (!/^\?[0-9;]+$/.test(params) || (final !== "h" && final !== "l")) return;
    const enabled = final === "h";
    for (const mode of params.slice(1).split(";").map(Number)) {
      switch (mode) {
        case 1: this.cursor = enabled; break;
        case 66: this.keypad = enabled; break;
        case 1004: this.focus = enabled; break;
        case 2004: this.paste = enabled; break;
        case 9:
        case 1000:
        case 1002:
        case 1003:
          this.mouse = enabled ? mode : 0;
          break;
        case 1006:
        case 1016:
          this.encoding = enabled ? mode : 0;
          break;
      }
    }
  }

  restore(): Uint8Array {
    const mode = (id: number, enabled: boolean) => `\x1b[?${id}${enabled ? "h" : "l"}`;
    // CAN exits any escape sequence cut by the ring boundary. Reset before
    // selecting one mouse protocol/encoding; the last mouse reset wins.
    const text = "\x18" +
      mode(1, this.cursor) + (this.keypad ? "\x1b=" : "\x1b>") +
      mode(1004, this.focus) + mode(2004, this.paste) +
      "\x1b[?9;1000;1002;1003;1006;1016l" +
      (this.encoding ? mode(this.encoding, true) : "") +
      (this.mouse ? mode(this.mouse, true) : "");
    return new TextEncoder().encode(text);
  }
}
