// Preview text shaping: a minimal terminal-screen model for the
// preview tail. Raw PTY output from a full-screen TUI is a stream of
// cursor movements and partial-line redraws — appending it as text
// (even ANSI-stripped) yields overlapping fragments. This model instead
// applies the stream to a row buffer (printable writes, CR/LF, cursor
// addressing, erase in line/display, alt-screen switch) and renders
// the final visible rows, which is what makes the preview readable.
//
// Deliberately a subset: SGR and other styling are consumed and
// ignored; insert/delete lines are handled, wide-char widths are
// approximated. Incremental parsing survives escape sequences split
// across chunks. Pure — no DOM, no sockets — unit tested directly.

const MAX_NORMAL_ROWS = 500;

type ParseState = "ground" | "esc" | "csi" | "osc" | "oscEsc" | "charset";

function charWidth(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x300 && cp <= 0x36f) return 0; // combining marks
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp >= 0x2e80 ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  ) {
    return 2;
  }
  return 1;
}

export class TerminalScreen {
  private cols: number;
  private rows: number;
  private normal: string[] = [];
  private alt: string[] = [];
  private altActive = false;
  private savedCursor = { r: 0, c: 0 };
  private r = 0;
  private c = 0;
  private state: ParseState = "ground";
  private csiParams = "";
  private csiPrivate = false;

  constructor(cols = 80, rows = 24) {
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);
  }

  reset(): void {
    this.normal = [];
    this.alt = [];
    this.altActive = false;
    this.savedCursor = { r: 0, c: 0 };
    this.r = 0;
    this.c = 0;
    this.state = "ground";
    this.csiParams = "";
    this.csiPrivate = false;
  }

  feed(text: string): void {
    for (const ch of text) this.step(ch);
  }

  /** The visible rows: last `maxRows`, trailing blank rows dropped,
   *  each line right-trimmed. */
  renderTail(maxRows: number): string {
    const rows = this.activeRows();
    let end = rows.length;
    while (end > 0 && (rows[end - 1] ?? "").trim() === "") end -= 1;
    const slice = rows.slice(Math.max(0, end - maxRows), end);
    return slice.map((row) => row.replace(/ +$/, "")).join("\n");
  }

  private activeRows(): string[] {
    return this.altActive ? this.alt : this.normal;
  }

  private ensureRow(r: number): void {
    const rows = this.activeRows();
    while (rows.length <= r) rows.push("");
    if (!this.altActive && rows.length > MAX_NORMAL_ROWS) {
      const drop = rows.length - MAX_NORMAL_ROWS;
      rows.splice(0, drop);
      this.r = Math.max(0, this.r - drop);
    }
  }

  private lineFeed(): void {
    if (this.altActive) {
      if (this.r >= this.rows - 1) {
        this.alt.shift();
        this.alt.push("");
        this.r = this.rows - 1;
      } else {
        this.r += 1;
      }
      return;
    }
    this.r += 1;
    this.ensureRow(this.r);
  }

  private setCell(r: number, c: number, ch: string, width: number): void {
    this.ensureRow(r);
    const rows = this.activeRows();
    let row = rows[r] ?? "";
    if (row.length <= c) row = row.padEnd(c, " ");
    row = row.slice(0, c) + ch + row.slice(c + (width === 2 ? 1 : 1));
    // A wide char occupies c and c+1: blank the second cell when the
    // replacement lands as a single code unit.
    if (width === 2 && row.length > c + 1) {
      row = row.slice(0, c + 1) + " " + row.slice(c + 2);
    }
    rows[r] = row;
  }

  private writeChar(ch: string): void {
    const w = charWidth(ch);
    if (w === 0) return;
    this.setCell(this.r, this.c, ch, w);
    this.c += w;
    if (this.c >= this.cols) {
      this.c = 0;
      this.lineFeed();
    }
  }

  private step(ch: string): void {
    switch (this.state) {
      case "ground": {
        if (ch === "\x1b") this.state = "esc";
        else if (ch === "\n") this.lineFeed();
        else if (ch === "\r") this.c = 0;
        else if (ch === "\b") this.c = Math.max(0, this.c - 1);
        else if (ch === "\t") this.c = Math.min(this.cols - 1, (Math.floor(this.c / 8) + 1) * 8);
        else if (ch < " ") return;
        else this.writeChar(ch);
        return;
      }
      case "esc": {
        if (ch === "[") {
          this.state = "csi";
          this.csiParams = "";
          this.csiPrivate = false;
        } else if (ch === "]" || ch === "P" || ch === "X" || ch === "^" || ch === "_") {
          this.state = "osc";
        } else if (ch === "(" || ch === ")" || ch === "*" || ch === "#") {
          this.state = "charset";
        } else {
          this.state = "ground";
        }
        return;
      }
      case "charset":
        this.state = "ground";
        return;
      case "osc":
        if (ch === "\x07") this.state = "ground";
        else if (ch === "\x1b") this.state = "oscEsc";
        return;
      case "oscEsc":
        this.state = "ground";
        return;
      case "csi": {
        const code = ch.codePointAt(0) ?? 0;
        if (code >= 0x40 && code <= 0x7e) {
          this.dispatchCsi(this.csiParams, this.csiPrivate, ch);
          this.state = "ground";
        } else if (ch === "?") {
          this.csiPrivate = true;
        } else if (code >= 0x30 && code <= 0x3f) {
          this.csiParams += ch;
        }
        return;
      }
    }
  }

  private dispatchCsi(raw: string, priv: boolean, final: string): void {
    const parts = raw === "" ? [] : raw.split(";").map((p) => (p === "" ? 0 : Number.parseInt(p, 10) || 0));
    const p0 = parts[0] || 0;
    const p1 = parts[1] || 0;
    if (priv && (final === "h" || final === "l")) {
      for (const mode of parts) {
        if (mode === 1049 || mode === 47 || mode === 1047) {
          if (final === "h") this.enterAlt(mode === 1049);
          else this.exitAlt(mode === 1049);
        }
      }
      return;
    }
    const rows = this.activeRows();
    switch (final) {
      case "A":
        this.r = Math.max(0, this.r - (p0 || 1));
        break;
      case "B":
        this.r += p0 || 1;
        this.ensureRow(this.r);
        break;
      case "C":
        this.c = Math.min(this.cols - 1, this.c + (p0 || 1));
        break;
      case "D":
        this.c = Math.max(0, this.c - (p0 || 1));
        break;
      case "E":
        this.r += p0 || 1;
        this.c = 0;
        this.ensureRow(this.r);
        break;
      case "F":
        this.r = Math.max(0, this.r - (p0 || 1));
        this.c = 0;
        break;
      case "G":
        this.c = Math.max(0, Math.min(this.cols - 1, (p0 || 1) - 1));
        break;
      case "d":
        this.r = Math.max(0, (p0 || 1) - 1);
        this.ensureRow(this.r);
        break;
      case "H":
      case "f":
        this.r = Math.max(0, (p0 || 1) - 1);
        this.c = Math.max(0, Math.min(this.cols - 1, (p1 || 1) - 1));
        this.ensureRow(this.r);
        break;
      case "J":
        this.eraseDisplay(p0);
        break;
      case "K":
        this.eraseLine(p0);
        break;
      case "S":
        this.scrollUp(p0 || 1);
        break;
      case "T":
        this.scrollDown(p0 || 1);
        break;
      case "@": {
        this.ensureRow(this.r);
        const rowAt = rows[this.r] ?? "";
        rows[this.r] =
          rowAt.slice(0, this.c) +
          " ".repeat(p0 || 1) +
          rowAt.slice(this.c);
        break;
      }
      case "P": {
        this.ensureRow(this.r);
        const rowP = rows[this.r] ?? "";
        rows[this.r] = rowP.slice(0, this.c) + rowP.slice(this.c + (p0 || 1));
        break;
      }
      case "L":
        rows.splice(this.r, 0, ...Array.from({ length: p0 || 1 }, () => ""));
        break;
      case "M":
        rows.splice(this.r, p0 || 1);
        break;
      default:
        break;
    }
  }

  private enterAlt(saveCursor: boolean): void {
    if (this.altActive) return;
    if (saveCursor) this.savedCursor = { r: this.r, c: this.c };
    this.alt = [];
    this.altActive = true;
    this.r = 0;
    this.c = 0;
  }

  private exitAlt(restoreCursor: boolean): void {
    if (!this.altActive) return;
    this.altActive = false;
    this.alt = [];
    if (restoreCursor) {
      this.r = this.savedCursor.r;
      this.c = this.savedCursor.c;
    }
  }

  private eraseLine(mode: number): void {
    this.ensureRow(this.r);
    const rows = this.activeRows();
    const row = rows[this.r] ?? "";
    if (mode === 0) rows[this.r] = row.slice(0, this.c);
    else if (mode === 1) rows[this.r] = " ".repeat(this.c + 1) + row.slice(this.c + 1);
    else if (mode === 2) rows[this.r] = "";
  }

  private eraseDisplay(mode: number): void {
    const rows = this.activeRows();
    if (mode === 2 || mode === 3) {
      rows.length = 0;
      return;
    }
    this.eraseLine(0);
    if (mode === 0) {
      rows.length = this.r + 1;
    } else if (mode === 1) {
      for (let i = 0; i < this.r; i++) rows[i] = "";
    }
  }

  private scrollUp(n: number): void {
    const rows = this.activeRows();
    for (let i = 0; i < n; i++) {
      rows.shift();
      rows.push("");
    }
    this.r = Math.max(0, this.r - n);
  }

  private scrollDown(n: number): void {
    const rows = this.activeRows();
    for (let i = 0; i < n; i++) {
      rows.unshift("");
      if (!this.altActive) rows.pop();
    }
    this.r = Math.min(rows.length - 1, this.r + n);
  }
}
