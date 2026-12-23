// Stdio MCP adapter for the supervisor.
//
// Read-only status is always safe. The mutating tools (ensure/restart/sleep)
// are gated twice: OpenCode's per-tool `ask` permission rules in
// opencode.jsonc, and a server-side elicitation confirmation here for the
// destructive ones (restart/sleep) so a client without that permission
// engine still asks a human. There is deliberately no `tick` tool: the cron
// tick owns the timer.
//
// The instance is pinned here, never taken from a tool argument: a client
// may spawn this process from any cwd, and a model-supplied directory
// would let it point at another app's state.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import {
  isSupervisedPiece,
  SUPERVISED_PIECES,
  type SupervisedPiece,
} from "./server/src/pidfile";

const REPO_ROOT = resolve(import.meta.dir);
const rawDir = process.env.SUPERVISOR_DIR;
const SUPERVISOR_DIR = rawDir
  ? isAbsolute(rawDir)
    ? rawDir
    : resolve(REPO_ROOT, rawDir)
  : join(REPO_ROOT, "data", "run");

/** Run one supervisor CLI command with the pinned instance. */
async function runSupervisor(
  command: string,
  piece?: string,
  extra: string[] = [],
): Promise<{ text: string; ok: boolean }> {
  if (piece !== undefined && !isSupervisedPiece(piece)) {
    return { text: `Unknown supervisor piece "${piece}".`, ok: false };
  }
  const proc = Bun.spawn({
    cmd: [
      process.execPath,
      join(REPO_ROOT, "scripts", "supervisor.ts"),
      command,
      ...(piece === undefined ? [] : [piece]),
      ...extra,
    ],
    // Pinned: the CLI resolves relative state and .env from the repo root.
    cwd: REPO_ROOT,
    env: { ...process.env, SUPERVISOR_DIR },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const text = `${stdout}${stderr}`.trim();
  return {
    text: text || `supervisor ${command} exited ${exitCode}`,
    ok: exitCode === 0,
  };
}

const textResult = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  ...(isError ? { isError: true } : {}),
});

const server = new McpServer({
  name: "interface-robot-supervisor",
  version: "0.1.0",
});

const pieceSchema = z.enum(SUPERVISED_PIECES);

server.registerTool(
  "supervisor_status",
  {
    title: "Supervisor status",
    description:
      "Read-only status of the Interface Robot supervised pieces (main, terminal), the sidecar and the brain, as the typed supervisor report. Never starts, stops, or restarts anything.",
    annotations: { readOnlyHint: true },
  },
  async () => {
    const result = await runSupervisor("status", undefined, ["--json"]);
    if (!result.ok && !result.text.trim().startsWith("{")) {
      return textResult(result.text, true);
    }
    // A nonzero status still carries a valid report (ok: false).
    try {
      const report = JSON.parse(result.text) as unknown;
      return textResult(JSON.stringify(report, null, 2));
    } catch {
      return textResult(result.text, true);
    }
  },
);

server.registerTool(
  "supervisor_ensure",
  {
    title: "Supervisor ensure",
    description:
      "Start a supervised piece only when it is genuinely absent (no-op when healthy; refuses an orphan port, a mismatched PID, or an unhealthy process).",
    inputSchema: { piece: pieceSchema },
    annotations: { destructiveHint: false },
  },
  async ({ piece }) => {
    const result = await runSupervisor("ensure", piece);
    return textResult(result.text, !result.ok);
  },
);

/** Ask the user before a destructive command. Returns null when confirmed,
 *  or the refusal text. The confirmation is a form with an explicit boolean,
 *  not a bare accept. */
async function confirmDestructive(
  command: "restart" | "sleep",
  piece: SupervisedPiece,
): Promise<{ text: string; isError: boolean } | null> {
  const consequence =
    command === "restart"
      ? piece === "terminal"
        ? "Live PTY sessions end; remembered tabs relaunch when a terminal view reconnects."
        : "The app server and its sidecar restart; in-flight passes are interrupted."
      : "It stops only with zero live sessions and sockets, after the idle grace window. Remembered tabs are parked and relaunch on wake.";
  try {
    const answer = await server.server.elicitInput({
      message: `Run supervisor ${command} on "${piece}"?\n${consequence}`,
      requestedSchema: {
        type: "object" as const,
        properties: {
          confirm: {
            type: "boolean" as const,
            title: "Confirm",
            description: `Yes, ${command} ${piece}.`,
            default: false,
          },
        },
        required: ["confirm"],
      },
    });
    if (answer.action !== "accept") {
      return { text: `Declined (${answer.action}); nothing changed.`, isError: false };
    }
    if (answer.content?.confirm !== true) {
      return { text: "Not confirmed; nothing changed.", isError: false };
    }
    return null;
  } catch {
    return {
      text: "This client cannot confirm destructive supervisor actions; use the approval-gated shell instead.",
      isError: true,
    };
  }
}

server.registerTool(
  "supervisor_restart",
  {
    title: "Supervisor restart",
    description:
      "Restart one supervised piece (main or terminal). Destructive: asks for confirmation first. Terminal PTY sessions end; main restarts the app and sidecar.",
    inputSchema: { piece: pieceSchema },
    annotations: { destructiveHint: true },
  },
  async ({ piece }) => {
    const refusal = await confirmDestructive("restart", piece);
    if (refusal) return textResult(refusal.text, refusal.isError);
    const result = await runSupervisor("restart", piece);
    return textResult(result.text, !result.ok);
  },
);

server.registerTool(
  "supervisor_sleep",
  {
    title: "Supervisor sleep",
    description:
      "Stop the terminal piece if the strict idle rule allows it. Destructive: asks for confirmation first. Remembered tabs are parked and relaunch on wake.",
    inputSchema: { piece: pieceSchema },
    annotations: { destructiveHint: true },
  },
  async ({ piece }) => {
    const refusal = await confirmDestructive("sleep", piece);
    if (refusal) return textResult(refusal.text, refusal.isError);
    const result = await runSupervisor("sleep", piece);
    return textResult(result.text, !result.ok);
  },
);

// stdout belongs to the protocol: diagnostics must never go there.
await server.connect(new StdioServerTransport());
