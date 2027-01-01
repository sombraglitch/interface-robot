// driverReply (capability roadmap P2, registration proof #6):
// the input-bar bridge to the OpenCode driver instance. DEFAULT
// OFF: unless INTERFACE_ROBOT_DRIVER=session, every call answers
// through the seam fallback (today's quickReply pass, envelope-
// shaped) — registering the action changes nothing the client
// does, because no client calls it yet. When enabled, the turn
// runs staged (proof #3/#5 cores) over the structured session
// transport (R1) into a fixed driver session at the repo root,
// with ledger guides for pass-driver + the pointer capability
// summary; any failure falls back to the same seam envelope and
// says why in `note`. Service discovery/auth mirrors
// adapters/opencode.ts (shared-service refactor is owed there —
// deliberately not done inside a registration window).
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { defineAction, type Ctx } from "../sdk-shim";
import { chatActions } from "./chat";
import { terminalActions } from "./terminal";
import { loadGuides } from "./map";
import {
  driverEnvelope,
  runStagedDriverTurn,
  type DriverEnvelope,
} from "../driver";
import {
  driverReplyRequest,
  driverReplyResponse,
  type DriverReplyResponse,
} from "../driver-action";
import {
  createHttpDriverSessionClient,
  createSessionDriverTransport,
  type OpencodeServiceConfig,
} from "../driver-session-transport";
import { buildCapabilitySummary } from "../../../scripts/capability-manifest";
import {
  buildDriverIndexSummary,
  selectGuidesForTurn,
} from "../driver-index";

const DRIVER_SESSION_TITLE = "Interface Robot Driver";
// Adopt-or-create by title+directory (never a client-fixed id:
// live spike proved explicit-id creation lands in
// provider.free-limit empty turns on this service). Per-process
// cache; a restart adopts the same session by lookup.
let cachedDriverSessionId: string | null = null;
async function ensureDriverSession(
  client: ReturnType<typeof createHttpDriverSessionClient>,
): Promise<string> {
  if (cachedDriverSessionId) return cachedDriverSessionId;
  const existing = await client.listSessionsByTitle?.(
    DRIVER_SESSION_TITLE,
    process.cwd(),
  );
  cachedDriverSessionId =
    existing?.[0] ??
    (await client.createSession({
      title: DRIVER_SESSION_TITLE,
      directory: process.cwd(),
      agent: "robot-driver",
    }));
  return cachedDriverSessionId;
}
// Work-phase guides are keyword-selected per turn (driver-index):
// ins-driver core + matched categories only — never the whole
// ledger (the full wired set is ~46k chars; a typical turn now
// carries ~2-8k). The ack phase uses ins-driver alone.

async function resolveService(): Promise<OpencodeServiceConfig> {
  const exec = promisify(execFile);
  let baseUrl = process.env.OPENCODE_SERVICE_URL?.replace(/\/$/, "");
  if (!baseUrl) {
    let stdout: string;
    try {
      ({ stdout } = await exec("opencode", ["service", "status"]));
    } catch (err) {
      if ((err as { code?: unknown })?.code !== "ENOENT") throw err;
      ({ stdout } = await exec(join(homedir(), ".opencode/bin/opencode"), [
        "service",
        "status",
      ]));
    }
    const url = stdout
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.startsWith("http://") || l.startsWith("https://"));
    if (!url) throw new Error("driver: OpenCode service URL not discoverable");
    baseUrl = url.replace(/\/$/, "");
  }
  const configHome = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  const parsed = JSON.parse(
    await readFile(join(configHome, "opencode", "service.json"), "utf8"),
  ) as { password?: unknown };
  if (typeof parsed.password !== "string" || !parsed.password) {
    throw new Error("driver: no OpenCode service password on disk");
  }
  return {
    baseUrl,
    auth:
      "Basic " + Buffer.from(`opencode:${parsed.password}`).toString("base64"),
  };
}

/** The visible proof tab: a terminal session running the
 *  OpenCode TUI attached to the same structured driver session
 *  (`opencode -s <id>`), so the user can watch the driver's
 *  thinking/work in a real terminal while the API does the
 *  turn. Reused by title+command match; failures are silent
 *  (visibility is a nicety, never turn-blocking). */
async function ensureDriverTab(
  ctx: Ctx,
  driverSessionId: string,
): Promise<string | undefined> {
  try {
    const list = await terminalActions.listTerminalSessions.handler(ctx, {});
    const existing = list.sessions.find(
      (s) =>
        (s.title === "Driver" || s.title === "OpenCode Driver") &&
        s.command.includes(driverSessionId),
    );
    if (existing) {
      if (existing.title !== "OpenCode Driver") {
        await terminalActions.renameTerminalSession
          .handler(ctx, { id: existing.id, title: "OpenCode Driver" })
          .catch(() => undefined);
      }
      return existing.id;
    }
    const opened = await terminalActions.openTerminalSession.handler(ctx, {
      title: "OpenCode Driver",
      command: `opencode -s ${driverSessionId}`,
      cwd: process.cwd(),
      owner: "agent",
    });
    return opened.session.id;
  } catch {
    return undefined;
  }
}

/** Today's fast lane, envelope-shaped: intro -> avatar beat,
 *  answer -> interface beat, no visualizer work. */
async function seamFallbackEnvelope(
  ctx: Ctx,
  userText: string,
): Promise<DriverEnvelope> {
  const q = await chatActions.quickReply.handler(ctx, {
    message: userText.trim().slice(0, 1000),
    history: [],
  });
  return driverEnvelope.parse({
    avatar: q.intro,
    interface: {
      reply: q.answer.slice(0, 1500),
      showMap: false,
      mapFocus: [],
    },
    visualizer: { kind: "none" },
  });
}

export const driverActions = {
  driverReply: defineAction({
    description:
      "Capability-roadmap P2 bridge: answers one input-bar turn through the OpenCode driver instance (staged avatar->interface->visualizer envelope, ledger pre-instructions for pass-driver), or — while the driver is disabled (default) or anything in that path fails — through today's seam fast lane, returning the same envelope either way. Registered but client-unwired: no UI calls this yet.",
    request: driverReplyRequest,
    response: driverReplyResponse,
    async handler(ctx, args): Promise<DriverReplyResponse> {
      const enabled = process.env.INTERFACE_ROBOT_DRIVER === "session";
      if (!enabled) {
        return {
          source: "seam-fallback",
          envelope: await seamFallbackEnvelope(ctx, args.userText),
          note: "driver disabled (set INTERFACE_ROBOT_DRIVER=session to enable)",
        };
      }
      try {
        const client = createHttpDriverSessionClient(resolveService);
        const sessionId = await ensureDriverSession(client);
        const driverTabId = await ensureDriverTab(ctx, sessionId);
        const transport = createSessionDriverTransport(client, sessionId);
        const gs = await loadGuides(ctx);
        const guidesText = selectGuidesForTurn(args.userText)
          .flatMap((id) => gs.line("pass-driver", id))
          .join("\n\n");
        const ackGuidesText = gs.line("pass-driver", "ins-driver").join("\n");
        const result = await runStagedDriverTurn({
          transport,
          userText: args.userText,
          contextLines: args.contextLines,
          guidesText,
          ackGuidesText,
          capabilitySummary: `${buildCapabilitySummary()}\n${buildDriverIndexSummary()}`,
          delegateBuilds: true,
          // Live-turn budgets: a cold driver session (agent init +
          // big guide prompt) easily exceeds the proof defaults.
          maxAckPolls: 240,
          maxWorkPolls: 480,
        });
        if (result.ok) {
          return {
            source: "driver",
            envelope: result.envelope,
            driverTabId,
            driverSessionId: sessionId,
          };
        }
        return {
          source: "seam-fallback",
          envelope: await seamFallbackEnvelope(ctx, args.userText),
          note: `staged driver failed phase=${result.phase} reason=${result.reason}`,
          driverTabId,
          driverSessionId: sessionId,
        };
      } catch (e) {
        return {
          source: "seam-fallback",
          envelope: await seamFallbackEnvelope(ctx, args.userText),
          note: `driver setup/transport error: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    },
  }),
};
