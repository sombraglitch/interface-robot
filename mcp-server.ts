// Stdio MCP adapter for the supervisor: one read-only tool for now.
//
// Mutating supervisor commands (ensure/restart/sleep/tick) stay on the
// approval-gated shell until a real user-facing gate exists for MCP tool
// calls. This server only reads the typed status report through the CLI,
// so it can never start, stop, or restart anything.
//
// The instance is pinned here, never taken from a tool argument: a client
// may spawn this process from any cwd, and a model-supplied directory
// would let it point at another app's state.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { isAbsolute, join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir);
const rawDir = process.env.SUPERVISOR_DIR;
const SUPERVISOR_DIR = rawDir
  ? isAbsolute(rawDir)
    ? rawDir
    : resolve(REPO_ROOT, rawDir)
  : join(REPO_ROOT, "data", "run");

/** Run the read-only status CLI and return its typed report. */
async function supervisorStatus(): Promise<unknown> {
  const proc = Bun.spawn({
    cmd: [
      process.execPath,
      join(REPO_ROOT, "scripts", "supervisor.ts"),
      "status",
      "--json",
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
  if (!stdout.trim()) {
    throw new Error(
      stderr.trim() || `supervisor status exited ${exitCode} with no report`,
    );
  }
  // A nonzero exit still carries a valid report (ok: false): parse it.
  return JSON.parse(stdout) as unknown;
}

const server = new McpServer({
  name: "interface-robot-supervisor",
  version: "0.1.0",
});

server.registerTool(
  "supervisor_status",
  {
    title: "Supervisor status",
    description:
      "Read-only status of the Interface Robot supervised pieces (main, terminal), the sidecar and the brain, as the typed supervisor report. Never starts, stops, or restarts anything.",
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const report = await supervisorStatus();
      return {
        content: [
          { type: "text" as const, text: JSON.stringify(report, null, 2) },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  },
);

// stdout belongs to the protocol: diagnostics must never go there.
await server.connect(new StdioServerTransport());
