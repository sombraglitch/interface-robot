// Proof #5 (capability roadmap P2): driverReply handler core +
// terminal-transport adapter against a FAKE terminal host — no
// live PTY, not registered in Actions. Proves: adapter submit/
// snapshot/refusal semantics; ensure opens by meta; handler happy
// path (driver source, ordered beats); seam fallback on timeout
// and on transport refusal (note carried); broken fallback fails
// loudly instead of returning an unperformable shape.
import { describe, expect, test } from "bun:test";
import {
  createTerminalDriverTransport,
  ensureTerminalDriverTransport,
  handleDriverTurn,
} from "../server/src/driver-action";
import type {
  TerminalHost,
  TerminalSessionMeta,
} from "../server/src/actions/terminal-host";
import type { DriverTransport } from "../server/src/driver";

const envelopeFixture = {
  avatar: {
    line: "Blue and dancing — watch this.",
    mode: "stay",
    avatar: {
      form: "orb",
      color: "cyan",
      mood: "excited",
      bubbles: ["Blue now."],
      dodge: false,
      machine: null,
      idle: null,
    },
  },
  interface: {
    reply: "Made it blue and taught it a new dance.",
    showMap: false,
    mapFocus: [],
  },
  visualizer: { kind: "none" },
};

function fakeHost(screens: string[], writable = true) {
  const opened: TerminalSessionMeta[] = [];
  const writes: Array<[string, string]> = [];
  let reads = 0;
  const host: TerminalHost = {
    status: () => ({ available: true, reason: null, shell: "bash" }),
    onOpen: async (meta) => {
      opened.push(meta);
      return "running";
    },
    onClose: async () => {},
    write: (id, data) => {
      writes.push([id, data]);
      return writable;
    },
    snapshot: () => screens[Math.min(reads++, screens.length - 1)] ?? "",
  };
  return { host, opened, writes };
}

const meta: TerminalSessionMeta = {
  id: "driver-1",
  title: "Driver",
  command: "opencode",
  cwd: "",
  owner: "agent",
  state: "starting",
  cols: 80,
  rows: 24,
};

function fakeTransport(screens: string[], sendThrows = false): DriverTransport {
  let reads = 0;
  return {
    send: async () => {
      if (sendThrows) throw new Error("pty gone");
    },
    readScreen: async () =>
      screens[Math.min(reads++, screens.length - 1)] ?? "",
  };
}

const noSleep = async () => {};
const fallbackOk = async (userText: string) => ({
  ...envelopeFixture,
  interface: { ...envelopeFixture.interface, reply: `Seam: ${userText}` },
});

describe("driver adapter + handler proof (#5)", () => {
  test("adapter: send appends submit key, refusal throws, reads snapshot", async () => {
    const { host, writes } = fakeHost(["screen-a"]);
    const t = createTerminalDriverTransport(host, "driver-1");
    await t.send("hello");
    expect(writes).toEqual([["driver-1", "hello\r"]]);
    expect(await t.readScreen()).toBe("screen-a");

    const refused = createTerminalDriverTransport(
      fakeHost([], false).host,
      "driver-1",
    );
    await expect(refused.send("x")).rejects.toThrow(/refused/);
  });

  test("ensure opens the session by meta and binds the transport", async () => {
    const { host, opened, writes } = fakeHost(["ok"]);
    const t = await ensureTerminalDriverTransport(host, meta);
    expect(opened).toEqual([meta]);
    await t.send("prompt");
    expect(writes).toEqual([["driver-1", "prompt\r"]]);
  });

  test("handler happy path: driver source, beats in owner order", async () => {
    const screen = `opencode ui\n${JSON.stringify(envelopeFixture)}\ndone`;
    const beats: string[] = [];
    const res = await handleDriverTurn(
      { userText: "make the avatar blue and give it a new dance" },
      {
        transport: fakeTransport([screen]),
        loadGuidesText: async () => "GUIDES",
        capabilitySummary: "45 tools",
        fallback: fallbackOk,
        sleep: noSleep,
        maxPolls: 3,
        onBeat: (b) => {
          beats.push(b.kind);
        },
      },
    );
    expect(res.source).toBe("driver");
    expect(res.envelope.interface.reply).toContain("blue");
    expect(beats).toEqual(["avatar", "interface", "visualizer"]);
  });

  test("handler falls back to seam on timeout, note carried, fallback called once", async () => {
    let fallbackCalls = 0;
    const res = await handleDriverTurn(
      { userText: "hello seam" },
      {
        transport: fakeTransport(["thinking…"]),
        loadGuidesText: async () => "GUIDES",
        capabilitySummary: "45 tools",
        fallback: async (t) => {
          fallbackCalls++;
          return fallbackOk(t);
        },
        sleep: noSleep,
        maxPolls: 2,
      },
    );
    expect(res.source).toBe("seam-fallback");
    expect(res.note).toBe("timeout");
    expect(res.envelope.interface.reply).toBe("Seam: hello seam");
    expect(fallbackCalls).toBe(1);
  });

  test("handler falls back on transport refusal with transport-error note", async () => {
    const res = await handleDriverTurn(
      { userText: "hi" },
      {
        transport: fakeTransport([""], true),
        loadGuidesText: async () => "GUIDES",
        capabilitySummary: "45 tools",
        fallback: fallbackOk,
        sleep: noSleep,
        maxPolls: 2,
      },
    );
    expect(res.source).toBe("seam-fallback");
    expect(res.note).toContain("transport-error");
    expect(res.note).toContain("pty gone");
  });

  test("broken fallback fails loudly instead of returning a bad shape", async () => {
    await expect(
      handleDriverTurn(
        { userText: "hi" },
        {
          transport: fakeTransport(["thinking…"]),
          loadGuidesText: async () => "GUIDES",
          capabilitySummary: "45 tools",
          fallback: async () => ({ nope: true }),
          sleep: noSleep,
          maxPolls: 1,
        },
      ),
    ).rejects.toThrow();
  });
});
