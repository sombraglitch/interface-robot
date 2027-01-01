// P2 proof: driver-core composition against the EXISTING pass
// schemas (introSpec / chatReplyInference / placeResponse), with a
// fake OpenCode transport — no live PTY, no live server. Proves:
// prompt framing carries ledger guides + user text; envelope
// extraction from a noisy PTY screen; zod validation against the
// schemas the client already consumes; beats emit in the
// owner-ordered avatar -> interface -> visualizer sequence;
// invalid/timeout outcomes report honestly for seam fallback.
import { describe, expect, test } from "bun:test";
import {
  composeDriverPrompt,
  extractDriverEnvelope,
  runDriverTurn,
  type DriverBeat,
  type DriverTransport,
} from "../server/src/driver";

const avatarSpecFixture = {
  form: "orb",
  color: "green",
  mood: "happy",
  bubbles: ["On it."],
  dodge: false,
  machine: null,
  idle: null,
};

const slotKeep = { mode: "keep", code: "", find: "" };
const placePayload = {
  narration: "Built it.",
  voice: "",
  camera: "none",
  offer: null,
  tracking: null,
  tracker: null,
  targeting: null,
  avatar: null,
  dockThumb: null,
  dockOpenId: null,
  dockSave: null,
  libraryOpenId: null,
  libraryAction: null,
  terminalAction: null,
  wallpaper: null,
  template: null,
  annotations: [],
  slots: { html: slotKeep, css: slotKeep, js: slotKeep },
  chainSteps: [],
  stepFailed: false,
  intro: null,
  closing: null,
};

const envelopeFixture = {
  avatar: { line: "On it — building that now.", mode: "stay", avatar: avatarSpecFixture },
  interface: { reply: "Here is the thing you asked for.", showMap: false, mapFocus: [] },
  visualizer: { kind: "placeOverlay", response: placePayload },
};

function fakeTransport(screens: string[]) {
  const sent: string[] = [];
  let read = 0;
  const transport: DriverTransport = {
    send: async (prompt) => {
      sent.push(prompt);
    },
    readScreen: async () =>
      screens[Math.min(read++, screens.length - 1)] ?? "",
  };
  return { transport, sent };
}

const noSleep = async () => {};

describe("driver core proof (P2, unwired)", () => {
  test("prompt framing carries guides, capabilities, context, and user text in order", () => {
    const prompt = composeDriverPrompt({
      userText: "draw a snake game",
      guidesText: "GUIDE-TEXT pass-driver pre-instructions",
      capabilitySummary: "CAP-SUMMARY 45 tools (read=9 …)",
      contextLines: ["camera: off"],
    });
    expect(prompt).toContain("GUIDE-TEXT pass-driver pre-instructions");
    expect(prompt).toContain("CAP-SUMMARY 45 tools");
    expect(prompt).toContain("camera: off");
    expect(prompt).toContain("draw a snake game");
    expect(prompt).toContain("ONLY one JSON object");
    const avatarAt = prompt.indexOf("1. avatar");
    const interfaceAt = prompt.indexOf("2. interface");
    const visualizerAt = prompt.indexOf("3. visualizer");
    expect(avatarAt).toBeGreaterThan(-1);
    expect(avatarAt).toBeLessThan(interfaceAt);
    expect(interfaceAt).toBeLessThan(visualizerAt);
  });

  test("happy path: envelope extracted from noisy screen, beats in avatar/interface/visualizer order", async () => {
    const screen = [
      "╭─ OpenCode ───────────────────────────────╮",
      "❯ draw a snake game",
      JSON.stringify(envelopeFixture, null, 2),
      "▸ tokens 1.2k · done",
    ].join("\n");
    const { transport, sent } = fakeTransport([
      "thinking…",
      "still working…",
      screen,
    ]);
    const beats: DriverBeat[] = [];
    const result = await runDriverTurn({
      transport,
      userText: "draw a snake game",
      guidesText: "GUIDES",
      sleep: noSleep,
      maxPolls: 5,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0] ?? "").toContain("draw a snake game");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.polls).toBe(3);
      expect(result.envelope.interface.reply).toBe(
        "Here is the thing you asked for.",
      );
      expect(result.envelope.visualizer.kind).toBe("placeOverlay");
    }
    expect(beats.map((b) => b.kind)).toEqual([
      "avatar",
      "interface",
      "visualizer",
    ]);
    const firstBeat = beats[0];
    if (firstBeat?.kind === "avatar") {
      expect(firstBeat.intro.line).toBe("On it — building that now.");
    }
  });

  test("timeout: no envelope ever lands -> ok:false reason timeout, no beats", async () => {
    const { transport } = fakeTransport(["thinking… forever"]);
    const beats: DriverBeat[] = [];
    const result = await runDriverTurn({
      transport,
      userText: "hi",
      guidesText: "GUIDES",
      sleep: noSleep,
      maxPolls: 3,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("timeout");
      expect(result.polls).toBe(3);
      expect(result.lastScreenTail).toContain("thinking");
    }
    expect(beats).toEqual([]);
  });

  test("invalid envelope: JSON present but schema-wrong -> reason invalid with issues, no beats", async () => {
    const bad = {
      avatar: envelopeFixture.avatar,
      interface: { showMap: true }, // reply missing
      visualizer: { kind: "none" },
    };
    const { transport } = fakeTransport([JSON.stringify(bad)]);
    const beats: DriverBeat[] = [];
    const result = await runDriverTurn({
      transport,
      userText: "hi",
      guidesText: "GUIDES",
      sleep: noSleep,
      maxPolls: 2,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid");
      expect(result.errors?.join(" ")).toContain("reply");
    }
    expect(beats).toEqual([]);
  });

  test("extraction ignores unrelated JSON braces in the screen", () => {
    const screen = `config {"theme":"dark"} then partial {"avatar": then ${JSON.stringify(envelopeFixture)}`;
    const { envelope } = extractDriverEnvelope(screen);
    expect(envelope?.avatar.line).toBe("On it — building that now.");
  });
});
