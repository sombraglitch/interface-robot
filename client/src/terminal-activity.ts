// Terminal activity → one observation per session per burst.
//
// Raw PTY output arrives in many small chunks; reporting each one made the
// avatar comment over and over about "terminal activity". This small state
// machine announces a session once on the leading edge, stays quiet until
// the session has been silent for `quietMs`, and announces an exit exactly
// once per session life (a relaunch clears it). Plain and timer-based so it
// can be tested without a terminal.

export type TerminalActivityKind = "output" | "exited";

export class TerminalActivityAnnouncer {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private announced = new Set<string>();
  private exited = new Set<string>();

  constructor(
    private readonly quietMs: number,
    private readonly onActivity: (id: string, what: TerminalActivityKind) => void,
  ) {}

  /** A chunk of output arrived for `id`. */
  output(id: string): void {
    if (!this.announced.has(id)) {
      this.announced.add(id);
      this.onActivity(id, "output");
    }
    const prev = this.timers.get(id);
    if (prev) clearTimeout(prev);
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.announced.delete(id);
      }, this.quietMs),
    );
  }

  /** The session's connection/PTY state changed. */
  status(id: string, status: string): void {
    if (status !== "exited") {
      // A relaunched session may exit again later.
      this.exited.delete(id);
      return;
    }
    if (this.exited.has(id)) return;
    this.exited.add(id);
    this.onActivity(id, "exited");
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.announced.clear();
    this.exited.clear();
  }
}
