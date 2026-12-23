// MCP adapter test: the official SDK client speaks stdio to mcp-server.ts,
// which reads a throwaway SUPERVISOR_DIR through the status CLI. Nothing is
// started, stopped, or restarted; the live data/run is never touched.

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/mcp-supervisor-test-";

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

test("supervisor_status is the only tool and reads the pinned instance", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, {
    SUPERVISOR_DIR: dir,
    PORT: String(freePort()),
    TERMINAL_PORT: String(freePort()),
    SIDECAR_PORT: String(freePort()),
    TERMINAL_SERVICE_URL: "",
    BRAIN_URL: "",
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(repoRoot, "mcp-server.ts")],
    // A deliberately wrong cwd: the server pins the repo root itself.
    cwd: "/",
    env,
  });
  const client = new Client({ name: "supervisor-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toEqual(["supervisor_status"]);

    const result = await client.callTool({
      name: "supervisor_status",
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text?: string }>;
    const report = JSON.parse(content[0]?.text ?? "{}") as {
      version: number;
      pidfiles: string;
      ok: boolean;
      pieces: Array<{ piece: string; state: string }>;
    };
    expect(report.version).toBe(1);
    // The pinned throwaway dir, not the live data/run.
    expect(report.pidfiles).toBe(dir);
    expect(report.ok).toBe(false);
    expect(report.pieces.map((p) => p.state)).toEqual(["down", "down"]);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});
