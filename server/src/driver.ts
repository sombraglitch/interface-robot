// P2 proof (capability roadmap): the input-bar -> OpenCode driver
// core, UNWIRED. Composes the framed prompt (pre-instructions +
// caller-supplied ledger guides for pass-driver + capability
// summary), talks to an injected terminal transport, extracts the
// structured envelope from the PTY screen, and validates it
// against the SAME schemas today's passes return (introSpec,
// chatReplyInference, drawResponse/placeResponse) — so a wired
// driverReply action can hand the client exactly what a seam pass
// returns today. Beats emit in the owner-ordered sequence:
// avatar first (the intro lands instantly), then interface, then
// visualizer. Any failure returns ok:false with a reason; the
// future caller falls back to the seam pass on !ok. Nothing here
// is registered as an action and nothing touches a live PTY.
import { z } from "zod";
import { introSpec } from "./actions/avatar";
import { chatReplyInference } from "./actions/chat";
import { drawResponse, placeResponse } from "./actions/canvas";

export const driverVisualizer = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("drawFrame"), response: drawResponse }),
  z.object({ kind: z.literal("placeOverlay"), response: placeResponse }),
]);

export const driverEnvelope = z.object({
  avatar: introSpec,
  interface: chatReplyInference,
  visualizer: driverVisualizer,
});

export type DriverEnvelope = z.infer<typeof driverEnvelope>;
export type DriverVisualizer = z.infer<typeof driverVisualizer>;

export type DriverBeat =
  | { kind: "avatar"; intro: DriverEnvelope["avatar"] }
  | { kind: "interface"; reply: DriverEnvelope["interface"] }
  | { kind: "visualizer"; visualizer: DriverVisualizer };

/** The live OpenCode instance, as the driver core sees it. The
 *  wired version adapts the terminal host (send = terminalWrite
 *  into the driver session, readScreen = terminalRead/snapshot);
 *  tests inject a fake. send() delivers the whole prompt as one
 *  submission (the adapter owns submit-key framing). */
export interface DriverTransport {
  send(prompt: string): Promise<void>;
  readScreen(): Promise<string>;
}

/** R2b delegation (owner direction): most build work goes to
 *  subtasks/subagents so the user keeps talking to the avatar
 *  while things are built. The work prompt then instructs the
 *  driver to delegate the visualizer build and answer the
 *  interface beat immediately; the visualizer beat arrives later
 *  through a completion turn (runCompletionTurn) when the
 *  subtask's result wakes the session — the session API's
 *  parentID child-completion wake is the proven mechanism. */
export interface DriverPromptInput {
  /** Instruct the driver to delegate build work to subtasks and
   *  answer the interface beat without blocking on the build. */
  delegateBuilds?: boolean;
  userText: string;
  /** Ledger guide text for pass-driver, composed by the caller via
   *  loadGuides — the "pre-instruction" the driver instance runs
   *  under. Editable in chat like every other guide. */
  guidesText: string;
  /** Pointer-style capability summary (manifest classes/names),
   *  never the full manifest dump — progressive disclosure, the
   *  library-catalog pattern. */
  capabilitySummary?: string;
  /** Extra scene/context lines (camera state, canvas snapshot
   *  pointers) the future action splices in per turn. */
  contextLines?: string[];
}

export function composeDriverPrompt(input: DriverPromptInput): string {
  const parts = [
    "You are the driver instance for Interface Robot. You handle one user turn through the app's capability actions (POST /actions, {action, args} — see the capabilities summary). Compose your response in THREE beats, in this order, because the app performs them in sequence and the first beat is what makes the reply feel instant:",
    "1. avatar — an intro beat: a short spoken line plus an avatar movement plan (introSpec shape).",
    "2. interface — the reply text (chatReply shape: reply, showMap, mapFocus node ids from the wiring map).",
    "3. visualizer — the canvas/sense work this turn needs: none, a drawFrame response, or a placeOverlay response (exact existing schemas).",
    "Respond with ONLY one JSON object, no prose outside it:",
    '{"avatar":{"line":"short spoken line","mode":"stay|drift|stage","avatar":{"form":"orb|robot|blob|star|ghost|heart|intro","color":"green|amber|cyan|magenta|red|white","mood":"happy|excited|silly|proud|sleepy|calm|curious|idle|dancing","bubbles":["short"],"dodge":false,"machine":null,"idle":null}},"interface":{"reply":"the answer text","showMap":false,"mapFocus":[]},"visualizer":{"kind":"none"}}',
    "--- INSTRUCTIONS (from the wiring-map ledger) ---",
    input.guidesText,
  ];
  if (input.capabilitySummary) {
    parts.push("--- CAPABILITIES (summary) ---", input.capabilitySummary);
  }
  if (input.contextLines?.length) {
    parts.push("--- CONTEXT ---", ...input.contextLines);
  }
  parts.push("--- USER ---", input.userText);
  return parts.join("\n");
}

interface Extraction {
  envelope: DriverEnvelope | null;
  /** Zod issues when a JSON candidate looked like an envelope but
   *  failed validation (distinguishes "invalid" from "absent"). */
  invalidErrors: string[] | null;
}

/** Phase A/B halves of the staged envelope (R2 two-phase
 *  protocol): the ack turn answers with ONLY the avatar beat —
 *  emitted to the user the moment it validates, which is what
 *  makes the reply feel instant — and the work turn answers with
 *  interface+visualizer only. Assembled, they are exactly a
 *  DriverEnvelope, so downstream consumption is unchanged. */
export const driverAck = z.object({ avatar: introSpec });
export const driverWork = z.object({
  interface: chatReplyInference,
  visualizer: driverVisualizer,
});
export type DriverAck = z.infer<typeof driverAck>;
export type DriverWork = z.infer<typeof driverWork>;

export function composeAckPrompt(input: DriverPromptInput): string {
  const parts = [
    "You are the driver instance for Interface Robot, phase 1 of 2. The user just said something and is waiting — your avatar beat is what they see first, so make it land fast and honest.",
    'Respond with ONLY one JSON object, no prose outside it: {"avatar":{"line":"short spoken line","mode":"stay|drift|stage","avatar":{"form":"orb|robot|blob|star|ghost|heart|intro","color":"green|amber|cyan|magenta|red|white","mood":"happy|excited|silly|proud|sleepy|calm|curious|idle|dancing","bubbles":["short"],"dodge":false,"machine":null,"idle":null}}}',
    "The line is what you say right now, before any work happens: acknowledge what they asked and what you are about to do — never claim a result you have not produced yet.",
    "--- INSTRUCTIONS (from the wiring-map ledger) ---",
    input.guidesText,
  ];
  if (input.capabilitySummary) {
    parts.push("--- CAPABILITIES (summary) ---", input.capabilitySummary);
  }
  parts.push("--- USER ---", input.userText);
  return parts.join("\n");
}

export function composeWorkPrompt(input: DriverPromptInput): string {
  const parts = [
    "You are the driver instance for Interface Robot, phase 2 of 2. Your avatar intro beat has already landed. Now do the actual work of the turn — call capability actions where the turn needs them — and answer with the remaining beats.",
    'Respond with ONLY one JSON object, no prose outside it: {"interface":{"reply":"answer text","showMap":false,"mapFocus":[]},"visualizer":{"kind":"none"}}',
    'visualizer is {"kind":"none"}, or {"kind":"drawFrame","response":{...drawResponse...}}, or {"kind":"placeOverlay","response":{...placeResponse...}} — the exact existing pass schemas. Do NOT include an avatar field this phase; it already landed.',
    ...(input.delegateBuilds
      ? [
          "DELEGATION: if this turn needs a build (visualizer work beyond a trivial keep), delegate it to a subtask/subagent instead of blocking on it — spawn the subtask with everything it needs (the ask, the relevant instructions, the delegation folder if one was given), then answer THIS interface beat right away saying what is being built and that you will present it when it lands; set visualizer to none for now. The user keeps talking to you while the subtask works — short follow-ups are answered from this same session between delegation and completion. When the subtask finishes you will be woken with its result and will answer with the visualizer beat then (phase 3), never claim a build result you have not been handed.",
        ]
      : []),
    "--- INSTRUCTIONS (from the wiring-map ledger) ---",
    input.guidesText,
  ];
  if (input.capabilitySummary) {
    parts.push("--- CAPABILITIES (summary) ---", input.capabilitySummary);
  }
  if (input.contextLines?.length) {
    parts.push("--- CONTEXT ---", ...input.contextLines);
  }
  parts.push("--- USER ---", input.userText);
  return parts.join("\n");
}

function extractCandidate<S>(
  screen: string,
  requiredKeys: string[],
  schema: z.ZodType<S>,
): { value: S | null; invalidErrors: string[] | null } {
  let invalidErrors: string[] | null = null;
  const ends: number[] = [];
  for (let j = screen.lastIndexOf("}"); j >= 0; j = screen.lastIndexOf("}", j - 1)) {
    ends.push(j);
    if (j === 0) break;
  }
  let attempts = 0;
  for (let i = screen.lastIndexOf("{"); i >= 0; ) {
    let parsed: unknown = undefined;
    let parsedOk = false;
    for (const end of ends) {
      if (end <= i) break;
      if (++attempts > 500) return { value: null, invalidErrors };
      try {
        parsed = JSON.parse(screen.slice(i, end + 1));
        parsedOk = true;
        break;
      } catch {
        // Try the next-shorter ending.
      }
    }
    if (
      parsedOk &&
      typeof parsed === "object" &&
      parsed !== null &&
      requiredKeys.every((k) => k in parsed)
    ) {
      const checked = schema.safeParse(parsed);
      if (checked.success) return { value: checked.data, invalidErrors: null };
      invalidErrors = checked.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      );
    }
    if (i === 0) break;
    i = screen.lastIndexOf("{", i - 1);
  }
  return { value: null, invalidErrors };
}

export function extractDriverAck(screen: string): {
  ack: DriverAck | null;
  invalidErrors: string[] | null;
} {
  const { value, invalidErrors } = extractCandidate(screen, ["avatar"], driverAck);
  return { ack: value, invalidErrors };
}

export function extractDriverWork(screen: string): {
  work: DriverWork | null;
  invalidErrors: string[] | null;
} {
  const { value, invalidErrors } = extractCandidate(
    screen,
    ["interface", "visualizer"],
    driverWork,
  );
  return { work: value, invalidErrors };
}

export type StagedDriverTurnResult =
  | {
      ok: true;
      envelope: DriverEnvelope;
      ackPolls: number;
      workPolls: number;
    }
  | {
      ok: false;
      phase: "ack" | "work";
      reason: "timeout" | "invalid";
      errors?: string[];
      polls: number;
      lastScreenTail: string;
    };

export interface StagedDriverTurnDeps extends DriverPromptInput {
  transport: DriverTransport;
  /** Ack-phase-only guide text. The ack prompt is deliberately
   *  small (live spike: the full guide set + summary pushed the
   *  free-tier model into provider.free-limit empty turns):
   *  the avatar beat needs the driver pre-instructions, not the
   *  whole ledger. Falls back to guidesText when unset. */
  ackGuidesText?: string;
  /** Ack-phase capability summary; omitted by default (the ack
   *  beat needs no capability knowledge to land fast). */
  ackCapabilitySummary?: string;
  pollMs?: number;
  /** Ack budget: the avatar beat is worthless if it arrives late;
   *  default 40 polls (~10s at 250ms). On ack failure the caller
   *  falls back to the seam whole-turn. */
  maxAckPolls?: number;
  maxWorkPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  onBeat?: (beat: DriverBeat) => void | Promise<void>;
}

/** Two-phase turn: ack (avatar only, emitted on validation) then
 *  work (interface+visualizer). Ack failure aborts before any
 *  beat lands; work failure after a landed ack returns
 *  ok:false phase:work with the avatar beat already delivered —
 *  the caller decides how to reconcile (seam fallback must not
 *  re-emit the avatar beat). */
export async function runStagedDriverTurn(
  deps: StagedDriverTurnDeps,
): Promise<StagedDriverTurnResult> {
  const pollMs = deps.pollMs ?? 250;
  const sleep = deps.sleep ?? defaultSleep;

  await deps.transport.send(
    composeAckPrompt({
      ...deps,
      guidesText: deps.ackGuidesText ?? deps.guidesText,
      capabilitySummary: deps.ackCapabilitySummary,
    }),
  );
  let ack: DriverAck | null = null;
  let ackErrors: string[] | null = null;
  let ackLast = "";
  const maxAckPolls = deps.maxAckPolls ?? 40;
  let ackPolls = 0;
  while (ackPolls < maxAckPolls) {
    ackPolls++;
    ackLast = await deps.transport.readScreen();
    const found = extractDriverAck(ackLast);
    if (found.ack) {
      ack = found.ack;
      break;
    }
    if (found.invalidErrors) ackErrors = found.invalidErrors;
    if (ackPolls < maxAckPolls) await sleep(pollMs);
  }
  if (!ack) {
    return {
      ok: false,
      phase: "ack",
      reason: ackErrors ? "invalid" : "timeout",
      ...(ackErrors ? { errors: ackErrors } : {}),
      polls: ackPolls,
      lastScreenTail: ackLast.slice(-500),
    };
  }
  await deps.onBeat?.({ kind: "avatar", intro: ack.avatar });

  await deps.transport.send(composeWorkPrompt(deps));
  let work: DriverWork | null = null;
  let workErrors: string[] | null = null;
  let workLast = "";
  const maxWorkPolls = deps.maxWorkPolls ?? 120;
  let workPolls = 0;
  while (workPolls < maxWorkPolls) {
    workPolls++;
    workLast = await deps.transport.readScreen();
    const found = extractDriverWork(workLast);
    if (found.work) {
      work = found.work;
      break;
    }
    if (found.invalidErrors) workErrors = found.invalidErrors;
    if (workPolls < maxWorkPolls) await sleep(pollMs);
  }
  if (!work) {
    return {
      ok: false,
      phase: "work",
      reason: workErrors ? "invalid" : "timeout",
      ...(workErrors ? { errors: workErrors } : {}),
      polls: workPolls,
      lastScreenTail: workLast.slice(-500),
    };
  }
  await deps.onBeat?.({ kind: "interface", reply: work.interface });
  // Delegated builds: a none visualizer at work phase means
  // "building, nothing to present yet" — no beat fires; the
  // completion turn owns the real visualizer beat when the
  // subtask result wakes the session.
  if (!(deps.delegateBuilds && work.visualizer.kind === "none")) {
    await deps.onBeat?.({ kind: "visualizer", visualizer: work.visualizer });
  }
  return {
    ok: true,
    envelope: {
      avatar: ack.avatar,
      interface: work.interface,
      visualizer: work.visualizer,
    },
    ackPolls,
    workPolls,
  };
}

/** Phase 3 (completion): after a delegated subtask finishes and
 *  its result wakes the driver session, the driver answers with
 *  ONLY the visualizer beat. The avatar beat from phase A and
 *  the interface beat from phase B already landed; this turn
 *  must not re-emit them. */
export const driverCompletion = z.object({
  visualizer: driverVisualizer,
});
export type DriverCompletion = z.infer<typeof driverCompletion>;

export function composeCompletionPrompt(input: {
  subtaskLabel: string;
  subtaskResult: string;
  guidesText: string;
  capabilitySummary?: string;
}): string {
  const parts = [
    `Your delegated subtask "${input.subtaskLabel}" has finished. Present its result on screen now.`,
    'Respond with ONLY one JSON object, no prose outside it: {"visualizer":{"kind":"none"}} — or with a drawFrame/placeOverlay response in the exact existing schemas when the subtask produced screen work.',
    "Do NOT include avatar or interface fields this phase; both already landed. Ground the visualizer strictly in the subtask result below — never invent a build outcome it does not report.",
    "--- INSTRUCTIONS (from the wiring-map ledger) ---",
    input.guidesText,
  ];
  if (input.capabilitySummary) {
    parts.push("--- CAPABILITIES (summary) ---", input.capabilitySummary);
  }
  parts.push("--- SUBTASK RESULT ---", input.subtaskResult);
  return parts.join("\n");
}

export function extractDriverCompletion(screen: string): {
  completion: DriverCompletion | null;
  invalidErrors: string[] | null;
} {
  const { value, invalidErrors } = extractCandidate(
    screen,
    ["visualizer"],
    driverCompletion,
  );
  return { completion: value, invalidErrors };
}

export type DriverCompletionResult =
  | { ok: true; completion: DriverCompletion; polls: number }
  | {
      ok: false;
      phase: "completion";
      reason: "timeout" | "invalid";
      errors?: string[];
      polls: number;
      lastScreenTail: string;
    };

export async function runCompletionTurn(deps: {
  transport: DriverTransport;
  subtaskLabel: string;
  subtaskResult: string;
  guidesText: string;
  capabilitySummary?: string;
  pollMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  onBeat?: (beat: DriverBeat) => void | Promise<void>;
}): Promise<DriverCompletionResult> {
  const pollMs = deps.pollMs ?? 250;
  const maxPolls = deps.maxPolls ?? 120;
  const sleep = deps.sleep ?? defaultSleep;
  await deps.transport.send(composeCompletionPrompt(deps));
  let errors: string[] | null = null;
  let lastScreen = "";
  let polls = 0;
  while (polls < maxPolls) {
    polls++;
    lastScreen = await deps.transport.readScreen();
    const { completion, invalidErrors } = extractDriverCompletion(lastScreen);
    if (completion) {
      await deps.onBeat?.({
        kind: "visualizer",
        visualizer: completion.visualizer,
      });
      return { ok: true, completion, polls };
    }
    if (invalidErrors) errors = invalidErrors;
    if (polls < maxPolls) await sleep(pollMs);
  }
  return {
    ok: false,
    phase: "completion",
    reason: errors ? "invalid" : "timeout",
    ...(errors ? { errors } : {}),
    polls,
    lastScreenTail: lastScreen.slice(-500),
  };
}

export function extractDriverEnvelope(screen: string): Extraction {
  const { value, invalidErrors } = extractCandidate(
    screen,
    ["avatar", "interface"],
    driverEnvelope,
  );
  return { envelope: value, invalidErrors };
}

export type DriverTurnResult =
  | { ok: true; envelope: DriverEnvelope; polls: number }
  | {
      ok: false;
      reason: "timeout" | "invalid";
      errors?: string[];
      polls: number;
      lastScreenTail: string;
    };

export interface DriverTurnDeps extends DriverPromptInput {
  transport: DriverTransport;
  pollMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
  onBeat?: (beat: DriverBeat) => void | Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runDriverTurn(
  deps: DriverTurnDeps,
): Promise<DriverTurnResult> {
  const pollMs = deps.pollMs ?? 250;
  const maxPolls = deps.maxPolls ?? 120;
  const sleep = deps.sleep ?? defaultSleep;
  await deps.transport.send(composeDriverPrompt(deps));
  let lastScreen = "";
  let invalidErrors: string[] | null = null;
  for (let poll = 1; poll <= maxPolls; poll++) {
    lastScreen = await deps.transport.readScreen();
    const { envelope, invalidErrors: errors } =
      extractDriverEnvelope(lastScreen);
    if (envelope) {
      // Owner-ordered staged delivery: avatar, interface, visualizer.
      await deps.onBeat?.({ kind: "avatar", intro: envelope.avatar });
      await deps.onBeat?.({ kind: "interface", reply: envelope.interface });
      await deps.onBeat?.({
        kind: "visualizer",
        visualizer: envelope.visualizer,
      });
      return { ok: true, envelope, polls: poll };
    }
    if (errors) invalidErrors = errors;
    if (poll < maxPolls) await sleep(pollMs);
  }
  return {
    ok: false,
    reason: invalidErrors ? "invalid" : "timeout",
    ...(invalidErrors ? { errors: invalidErrors } : {}),
    polls: maxPolls,
    lastScreenTail: lastScreen.slice(-500),
  };
}
