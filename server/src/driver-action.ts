// P2 proof #5 (capability roadmap): the driverReply handler core
// + the real terminal-transport adapter, UNWIRED (not registered
// in Actions, no live PTY touched). The handler composes the
// ledger guides for pass-driver (caller-supplied via
// loadGuidesText), runs one driver turn over the injected
// transport (proof #3's core), and on ANY driver-side failure —
// timeout, invalid envelope, transport refusal — falls back to
// the injected seam pass, which must itself return a valid
// envelope; the caller therefore always gets today's shapes.
// Registering this as the `driverReply` action (and the client
// half) is the next proof, at a planned restart window.
import { z } from "zod";
import {
  driverEnvelope,
  runDriverTurn,
  type DriverBeat,
  type DriverEnvelope,
  type DriverTransport,
} from "./driver";
import type { TerminalHost, TerminalSessionMeta } from "./actions/terminal-host";

export const driverReplyRequest = z.object({
  userText: z.string().trim().min(1).max(4000),
  contextLines: z.array(z.string().max(2000)).max(20).optional(),
});

export const driverReplyResponse = z.object({
  source: z.enum(["driver", "seam-fallback"]),
  envelope: driverEnvelope,
  note: z.string().optional(),
  /** Visible proof of background work: the terminal tab running
   *  `opencode -s <driverSessionId>` (TUI attached to the same
   *  structured session), when the driver path ensured one. */
  driverTabId: z.string().optional(),
  driverSessionId: z.string().optional(),
});
export type DriverReplyResponse = z.infer<typeof driverReplyResponse>;

/** Adapt a terminal host session to the driver transport: send =
 *  the host's capability `write` (approval gating lives in the
 *  actions layer above this, per the host contract), readScreen =
 *  `snapshot`. The submit key framing (typed vs bracketed paste
 *  into the OpenCode input box) is a wiring-phase concern; the
 *  adapter appends the submit key the caller names. */
export function createTerminalDriverTransport(
  host: TerminalHost,
  sessionId: string,
  opts: { submitKey?: string } = {},
): DriverTransport {
  const submitKey = opts.submitKey ?? "\r";
  return {
    async send(prompt: string) {
      const ok = host.write?.(sessionId, prompt + submitKey);
      if (!ok) {
        throw new Error(
          `driver transport: terminal write refused for session ${sessionId}`,
        );
      }
    },
    async readScreen() {
      return host.snapshot?.(sessionId, 8000) ?? "";
    },
  };
}

/** Open (or reuse, per host semantics) the driver session from its
 *  registry meta, then bind a transport to it. */
export async function ensureTerminalDriverTransport(
  host: TerminalHost,
  meta: TerminalSessionMeta,
  opts: { submitKey?: string } = {},
): Promise<DriverTransport> {
  await host.onOpen(meta);
  return createTerminalDriverTransport(host, meta.id, opts);
}

export interface DriverActionDeps {
  transport: DriverTransport;
  /** Ledger guides for pass-driver, composed by the caller (the
   *  future action: guideSetFromMap(loadGuides).line/extras). */
  loadGuidesText: () => Promise<string>;
  capabilitySummary: string;
  /** Today's seam pass, adapted to return a driver envelope. The
   *  unwired wiring maps quickReply/chatReply/place results into
   *  envelope beats; here it is injected whole. */
  fallback: (userText: string) => Promise<unknown>;
  onBeat?: (beat: DriverBeat) => void | Promise<void>;
  pollMs?: number;
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function handleDriverTurn(
  input: { userText: string; contextLines?: string[] },
  deps: DriverActionDeps,
): Promise<DriverReplyResponse> {
  const userText = driverReplyRequest.parse(input).userText;
  let note: string | undefined;
  try {
    const guidesText = await deps.loadGuidesText();
    const result = await runDriverTurn({
      transport: deps.transport,
      guidesText,
      capabilitySummary: deps.capabilitySummary,
      userText,
      contextLines: input.contextLines,
      onBeat: deps.onBeat,
      pollMs: deps.pollMs,
      maxPolls: deps.maxPolls,
      sleep: deps.sleep,
    });
    if (result.ok) {
      return { source: "driver", envelope: result.envelope };
    }
    note = result.reason;
  } catch (e) {
    note = `transport-error: ${e instanceof Error ? e.message : String(e)}`;
  }
  // Seam fallback: today's passes answer exactly as they do now.
  // Parsed here so a broken fallback fails loudly instead of
  // handing the client a shape it cannot perform.
  const envelope = driverEnvelope.parse(await deps.fallback(userText));
  return {
    source: "seam-fallback",
    envelope,
    ...(note ? { note } : {}),
  };
}

export type { DriverEnvelope };
