// Terminal resize tests against a real (throwaway) PTY host: an early
// resize sent while a session is still launching is kept and applied once,
// and a repeated resize is a no-op. The shell is killed at the end.

import { expect, test } from "bun:test";
import {
  createPtyTerminalHost,
  ptyHooks,
} from "../server/src/adapters/terminal-pty";

test("early resize is kept for the launching session and applied once", async () => {
  const host = createPtyTerminalHost();
  const sizes: Array<[number, number]> = [];
  const previous = ptyHooks.onResize;
  ptyHooks.onResize = (_id, cols, rows) => sizes.push([cols, rows]);
  const id = `resize-${Date.now().toString(36)}`;
  const socket = { send() {}, close() {} };
  try {
    // Arrives while the session is still launching: no runtime yet.
    host.handleMessage?.(
      id,
      socket,
      JSON.stringify({ type: "resize", cols: 100, rows: 30 }),
    );
    expect(sizes).toEqual([]);

    const state = await host.onOpen({
      id,
      title: "Resize",
      command: "shell",
      cwd: "",
      owner: "user",
      state: "starting",
      cols: 80,
      rows: 24,
    });
    expect(state).toBe("running");
    // The early size won over the spawn size, exactly once (the registry
    // write-back is coalesced over a short window, so it lands just after).
    await Bun.sleep(250);
    expect(sizes).toEqual([[100, 30]]);

    // Duplicate: no SIGWINCH, no registry write.
    host.handleMessage?.(
      id,
      socket,
      JSON.stringify({ type: "resize", cols: 100, rows: 30 }),
    );
    expect(sizes).toEqual([[100, 30]]);

    // A real change still applies.
    host.handleMessage?.(
      id,
      socket,
      JSON.stringify({ type: "resize", cols: 90, rows: 20 }),
    );
    await Bun.sleep(250);
    expect(sizes).toEqual([
      [100, 30],
      [90, 20],
    ]);
  } finally {
    ptyHooks.onResize = previous;
    await host.closeAll?.();
  }
});
