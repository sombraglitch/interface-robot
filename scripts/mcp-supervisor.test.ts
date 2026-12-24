// MCP adapter tests: the official SDK client speaks stdio to mcp-server.ts.
// The status test reads a throwaway SUPERVISOR_DIR; the mutating test runs a
// throwaway terminal service and drives elicitation accept/decline. The live
// data/run is never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/mcp-supervisor-test-";

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

/** This process's environment as plain strings (the transport's type). */
function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  return dir;
}

test("supervisor_status reads the pinned instance", async () => {
  const dir = await tempDir();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(repoRoot, "mcp-server.ts")],
    // A deliberately wrong cwd: the server pins the repo root itself.
    cwd: "/",
    env: {
      ...baseEnv(),
      SUPERVISOR_DIR: dir,
      PORT: String(freePort()),
      TERMINAL_PORT: String(freePort()),
      SIDECAR_PORT: String(freePort()),
      FRONT_PORT: String(freePort()),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
    },
  });
  const client = new Client({ name: "supervisor-test", version: "0.0.0" });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "supervisor_ensure",
      "supervisor_restart",
      "supervisor_sleep",
      "supervisor_status",
    ]);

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
    expect(report.pieces.map((p) => p.state)).toEqual(["down", "down", "down"]);
  } finally {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("mutating tools: validated piece, no tick, elicitation accept and decline", async () => {
  const dir = await tempDir();
  const port = freePort();
  await mkdir(join(dir, "db"), { recursive: true });
  await mkdir(join(dir, "blobs"), { recursive: true });
  const env = {
    ...baseEnv(),
    SUPERVISOR_DIR: dir,
    TERMINAL_PORT: String(port),
    DATABASE_URL: `file:${join(dir, "db", "app.db")}`,
    BLOB_DIR: join(dir, "blobs"),
    SUPERVISOR_LOG_DIR: join(dir, "logs"),
    TERMINAL_SERVICE_URL: "",
    BRAIN_URL: "",
  };
  const readPid = async () =>
    (
      JSON.parse(await readFile(join(dir, "terminal.json"), "utf8")) as {
        pid: number;
      }
    ).pid;

  // Start the piece through the CLI, as the supervisor would.
  const start = Bun.spawn({
    cmd: [process.execPath, join(repoRoot, "scripts", "supervisor.ts"), "ensure", "terminal"],
    cwd: repoRoot,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await start.exited).toBe(0);
  const firstPid = await readPid();

  const client = new Client(
    { name: "mutating-test", version: "0.0.0" },
    { capabilities: { elicitation: {} } },
  );
  let mode: "accept" | "decline" = "decline";
  const requests: unknown[] = [];
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    requests.push(request);
    if (mode === "decline") return { action: "decline" };
    return { action: "accept", content: { confirm: true } };
  });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(repoRoot, "mcp-server.ts")],
        cwd: "/",
        env,
      }),
    );
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "supervisor_ensure",
      "supervisor_restart",
      "supervisor_sleep",
      "supervisor_status",
    ]);

    // Decline: nothing restarts.
    const declined = await client.callTool({
      name: "supervisor_restart",
      arguments: { piece: "terminal" },
    });
    expect(declined.isError).toBeFalsy();
    expect(
      (declined.content as Array<{ text?: string }>)[0]?.text ?? "",
    ).toContain("Declined");
    expect(await readPid()).toBe(firstPid);

    // Accept: the restart runs.
    mode = "accept";
    const accepted = await client.callTool({
      name: "supervisor_restart",
      arguments: { piece: "terminal" },
    });
    expect(accepted.isError).toBeFalsy();
    expect(await readPid()).not.toBe(firstPid);
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    expect(requests).toHaveLength(2);

    // An invalid piece never reaches the CLI.
    const before = await readPid();
    const invalid = await client
      .callTool({ name: "supervisor_restart", arguments: { piece: "brain" } })
      .catch(() => ({ isError: true, content: [] }));
    expect(invalid.isError).toBe(true);
    expect(await readPid()).toBe(before);
  } finally {
    await client.close();
    try {
      process.kill(await readPid(), "SIGTERM");
    } catch {}
    for (let i = 0; i < 40; i++) {
      try {
        await fetch(`http://127.0.0.1:${port}/health`, {
          signal: AbortSignal.timeout(200),
        });
      } catch {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    await rm(dir, { recursive: true, force: true });
  }
});
