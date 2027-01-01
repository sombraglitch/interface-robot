// P1a proof: the MCP surface composes from the capability
// manifest over real HTTP on an ephemeral port (never the live
// server). Read-only dispatch is injected by the test; write and
// destructive tools must be refused by the gate.
import { afterAll, describe, expect, test } from "bun:test";
import { Actions } from "../server/src/actions";
import { createMcpHandler } from "../server/src/mcp";

const dispatched: Array<[string, Record<string, unknown>]> = [];
const server = Bun.serve({
  port: 0,
  fetch: createMcpHandler(async (name, args) => {
    dispatched.push([name, args]);
    return { echo: name, args };
  }),
});
const base = `http://127.0.0.1:${server.port}/mcp`;
afterAll(() => server.stop(true));

async function rpc(body: unknown) {
  const res = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

describe("MCP P1a proof", () => {
  test("initialize negotiates and declares tools", async () => {
    const r = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(r.status).toBe(200);
    expect(r.json.result.protocolVersion).toBe("2025-06-18");
    expect(r.json.result.capabilities.tools.listChanged).toBe(false);
    expect(r.json.result.serverInfo.name).toBe("interface-robot");
  });

  test("notifications/initialized gets 202 no body", async () => {
    const r = await rpc({
      jsonrpc: "2.0",
      method: "notifications/initialized",
      params: {},
    });
    expect(r.status).toBe(202);
    expect(r.json).toBeNull();
  });

  test("tools/list derives every action mechanically", async () => {
    const r = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = r.json.result.tools as Array<{
      name: string;
      description: string;
      inputSchema: unknown;
      annotations: { readOnlyHint: boolean; destructiveHint: boolean };
    }>;
    expect(tools.map((t) => t.name).sort()).toEqual(
      Object.keys(Actions).sort(),
    );
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(0);
      expect(typeof t.inputSchema).toBe("object");
    }
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("listTerminalSessions")?.annotations.readOnlyHint).toBe(true);
    expect(byName.get("deleteCapture")?.annotations.destructiveHint).toBe(true);
    expect(byName.get("chatReply")?.annotations.readOnlyHint).toBe(false);
  });

  test("tools/call dispatches read-class only; writes refused", async () => {
    const ok = await rpc({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "listTerminalSessions", arguments: {} },
    });
    expect(ok.json.result.isError).toBe(false);
    expect(ok.json.result.content[0].type).toBe("text");
    expect(dispatched).toEqual([["listTerminalSessions", {}]]);

    const refused = await rpc({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "deleteCapture", arguments: { id: 1 } },
    });
    expect(refused.json.error.code).toBe(-32001);
    expect(refused.json.error.message).toContain("read-only");
    expect(dispatched).toHaveLength(1);

    const unknown = await rpc({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    });
    expect(unknown.json.error.code).toBe(-32602);
  });

  test("ping and unknown methods", async () => {
    const ping = await rpc({ jsonrpc: "2.0", id: 6, method: "ping" });
    expect(ping.json.result).toEqual({});
    const bad = await rpc({ jsonrpc: "2.0", id: 7, method: "nope/nope" });
    expect(bad.json.error.code).toBe(-32601);
  });
});
