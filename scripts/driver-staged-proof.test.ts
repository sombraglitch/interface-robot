// R2 proof: two-phase staged protocol. Phase A (ack) lands the
// avatar beat alone and emits it on validation; phase B (work)
// lands interface+visualizer. Ack failure aborts before any beat
// and before the work prompt is ever sent; work failure after a
// landed ack reports phase:"work" with ONLY the avatar beat
// delivered — the partial-delivery semantics the future caller
// must reconcile against seam fallback. Fake transport only.
import { describe, expect, test } from "bun:test";
import {
  composeAckPrompt,
  composeWorkPrompt,
  runStagedDriverTurn,
  type DriverBeat,
  type DriverTransport,
} from "../server/src/driver";

const ackJson = JSON.stringify({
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
});
const workJson = JSON.stringify({
  interface: {
    reply: "Made it blue and taught it a new dance.",
    showMap: false,
    mapFocus: [],
  },
  visualizer: { kind: "none" },
});

/** Two-phase fake: each send() moves to the next phase's screen
 *  script and resets its read index, like the real transports. */
function stagedFake(phaseScreens: string[][]) {
  const sent: string[] = [];
  let phase = 0;
  let reads = 0;
  const transport: DriverTransport = {
    send: async (prompt) => {
      sent.push(prompt);
      phase = sent.length - 1;
      reads = 0;
    },
    readScreen: async () => {
      const screens = phaseScreens[phase] ?? [];
      return screens[Math.min(reads++, screens.length - 1)] ?? "";
    },
  };
  return { transport, sent };
}

const noSleep = async () => {};
const baseDeps = {
  userText: "make the avatar blue and give it a new dance",
  guidesText: "GUIDES",
  capabilitySummary: "45 tools",
  sleep: noSleep,
};

describe("two-phase staged driver proof (R2)", () => {
  test("prompt composers split the phases and carry the user turn", () => {
    const ack = composeAckPrompt(baseDeps);
    const work = composeWorkPrompt(baseDeps);
    expect(ack).toContain("phase 1 of 2");
    expect(ack).toContain("make the avatar blue");
    expect(work).toContain("phase 2 of 2");
    expect(work).toContain("Do NOT include an avatar field");
    expect(work).toContain("make the avatar blue");
  });

  test("happy path: avatar beat lands from ack alone, then interface+visualizer", async () => {
    const { transport, sent } = stagedFake([
      ["thinking…", `ui chrome\n${ackJson}\ntrailing`],
      ["working…", `more ui\n${workJson}\ndone`],
    ]);
    const beats: DriverBeat[] = [];
    const result = await runStagedDriverTurn({
      ...baseDeps,
      transport,
      maxAckPolls: 5,
      maxWorkPolls: 5,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ackPolls).toBe(2);
      expect(result.envelope.avatar.line).toContain("Blue");
      expect(result.envelope.interface.reply).toContain("blue");
      expect(result.envelope.visualizer.kind).toBe("none");
    }
    expect(beats.map((b) => b.kind)).toEqual([
      "avatar",
      "interface",
      "visualizer",
    ]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("phase 1");
    expect(sent[1]).toContain("phase 2");
  });

  test("ack timeout aborts before any beat and before the work prompt", async () => {
    const { transport, sent } = stagedFake([["never answers"]]);
    const beats: DriverBeat[] = [];
    const result = await runStagedDriverTurn({
      ...baseDeps,
      transport,
      maxAckPolls: 3,
      maxWorkPolls: 3,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.phase).toBe("ack");
      expect(result.reason).toBe("timeout");
      expect(result.polls).toBe(3);
    }
    expect(sent).toHaveLength(1);
    expect(beats).toEqual([]);
  });

  test("work invalid after landed ack: phase work, ONLY avatar delivered", async () => {
    const badWork = JSON.stringify({
      interface: { showMap: true }, // reply missing
      visualizer: { kind: "none" },
    });
    const { transport } = stagedFake([[ackJson], [badWork]]);
    const beats: DriverBeat[] = [];
    const result = await runStagedDriverTurn({
      ...baseDeps,
      transport,
      maxAckPolls: 3,
      maxWorkPolls: 2,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.phase).toBe("work");
      expect(result.reason).toBe("invalid");
      expect(result.errors?.join(" ")).toContain("reply");
    }
    expect(beats.map((b) => b.kind)).toEqual(["avatar"]);
  });
});
