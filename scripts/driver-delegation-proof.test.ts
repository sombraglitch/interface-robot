// R2b proof: delegated builds keep the conversational loop free.
// Phase B (work, delegateBuilds) answers the interface beat
// immediately with visualizer none while a subtask builds; the
// visualizer beat lands later via a completion turn
// (runCompletionTurn) fed by the subtask result — the wake the
// session API's parentID child-completion provides. Fake
// transports only; no live session.
import { describe, expect, test } from "bun:test";
import {
  composeCompletionPrompt,
  composeWorkPrompt,
  runCompletionTurn,
  runStagedDriverTurn,
  type DriverBeat,
  type DriverTransport,
} from "../server/src/driver";

const ackJson = JSON.stringify({
  avatar: {
    line: "Building your snake game — one moment.",
    mode: "stay",
    avatar: {
      form: "orb",
      color: "cyan",
      mood: "excited",
      bubbles: ["On it."],
      dodge: false,
      machine: null,
      idle: null,
    },
  },
});
const workJson = JSON.stringify({
  interface: {
    reply: "Delegated the build — it is underway, and I am right here.",
    showMap: false,
    mapFocus: [],
  },
  visualizer: { kind: "none" },
});
const slotKeep = { mode: "keep", code: "", find: "" };
const completionJson = JSON.stringify({
  visualizer: {
    kind: "placeOverlay",
    response: {
      narration: "Your snake game is ready.",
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
    },
  },
});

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
const base = {
  userText: "build me a snake game",
  guidesText: "GUIDES",
  capabilitySummary: "45 tools",
  sleep: noSleep,
  delegateBuilds: true,
};

describe("delegated-build completion proof (R2b)", () => {
  test("work prompt carries delegation instructions only when asked", () => {
    const withDelegation = composeWorkPrompt(base);
    expect(withDelegation).toContain("DELEGATION:");
    expect(withDelegation).toContain("subtask");
    const without = composeWorkPrompt({ ...base, delegateBuilds: false });
    expect(without).not.toContain("DELEGATION:");
  });

  test("staged turn delegates (visualizer none, conversation free), completion lands the build", async () => {
    const beats: DriverBeat[] = [];
    const onBeat = (b: DriverBeat) => {
      beats.push(b);
    };
    const staged = stagedFake([[ackJson], [workJson]]);
    const turn = await runStagedDriverTurn({
      ...base,
      transport: staged.transport,
      maxAckPolls: 3,
      maxWorkPolls: 3,
      onBeat,
    });
    expect(turn.ok).toBe(true);
    expect(beats.map((b) => b.kind)).toEqual(["avatar", "interface"]);
    if (turn.ok) expect(turn.envelope.visualizer.kind).toBe("none");
    expect(staged.sent[1]).toContain("DELEGATION:");

    // Subtask finishes later; its result wakes the driver session.
    const completionFake = stagedFake([[completionJson]]);
    const completion = await runCompletionTurn({
      transport: completionFake.transport,
      subtaskLabel: "snake-build",
      subtaskResult: "DONE delegations/snake-build slots authored, smoke passed",
      guidesText: "GUIDES",
      capabilitySummary: "45 tools",
      sleep: noSleep,
      maxPolls: 3,
      onBeat,
    });
    expect(completion.ok).toBe(true);
    if (completion.ok) {
      expect(completion.completion.visualizer.kind).toBe("placeOverlay");
    }
    expect(beats.map((b) => b.kind)).toEqual([
      "avatar",
      "interface",
      "visualizer",
    ]);
    expect(completionFake.sent[0]).toContain("snake-build");
    expect(completionFake.sent[0]).toContain("smoke passed");
    expect(completionFake.sent[0]).toContain("Do NOT include avatar");
  });

  test("completion timeout reports phase completion and emits nothing", async () => {
    const beats: DriverBeat[] = [];
    const fake = stagedFake([["still building…"]]);
    const result = await runCompletionTurn({
      transport: fake.transport,
      subtaskLabel: "snake-build",
      subtaskResult: "DONE",
      guidesText: "GUIDES",
      sleep: noSleep,
      maxPolls: 2,
      onBeat: (b) => {
        beats.push(b);
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.phase).toBe("completion");
      expect(result.reason).toBe("timeout");
    }
    expect(beats).toEqual([]);
    expect(composeCompletionPrompt({
      subtaskLabel: "x",
      subtaskResult: "y",
      guidesText: "GUIDES",
    })).toContain("ONLY one JSON object");
  });
});
