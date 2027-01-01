// P1a proof (capability roadmap): a minimal MCP (Model Context
// Protocol) surface over the derived capability manifest —
// initialize / tools/list / ping / tools/call, JSON-RPC over HTTP
// POST (streamable-HTTP without the SSE leg; sufficient for a
// same-machine attach proof). tools/list is generated mechanically
// from the Actions registry via scripts/capability-manifest.ts —
// no hand-mapped tool list. tools/call is READ-ONLY in this proof:
// only `read`-class actions dispatch, and only when the host
// injects a dispatcher; write/inference/destructive calls are
// refused with a JSON-RPC error naming the gate. NOT wired into
// the live server yet — wiring (and approval-gate classes) is the
// next proof, deliberately not a live-swap.
import {
  buildCapabilityManifest,
  type CapabilityClass,
} from "../../scripts/capability-manifest";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: unknown;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
  };
}

export function buildMcpTools(): McpToolDefinition[] {
  return buildCapabilityManifest().actions.map((a) => ({
    name: a.name,
    description: a.description,
    inputSchema: a.inputSchema,
    annotations: {
      readOnlyHint: a.class === "read",
      destructiveHint: a.class === "destructive",
    },
  }));
}

type JsonRpcId = string | number;
type CallDispatch = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>;
type ToolClassLookup = (name: string) => CapabilityClass | undefined;

const defaultClassLookup: ToolClassLookup = (name) =>
  buildCapabilityManifest().actions.find((a) => a.name === name)?.class;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: JsonRpcId;
  method?: unknown;
  params?: Record<string, unknown>;
}

function result(id: JsonRpcId | null, value: unknown) {
  return { jsonrpc: "2.0", id, result: value };
}
function error(id: JsonRpcId | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/** Handle one JSON-RPC message. Returns null for notifications
 *  (no response owed). */
export async function handleMcpMessage(
  msg: JsonRpcRequest,
  dispatch?: CallDispatch,
  classLookup: ToolClassLookup = defaultClassLookup,
): Promise<unknown> {
  const isNotification = msg.id === undefined;
  const id = (msg.id ?? null) as JsonRpcId;
  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      return result(id, {
        protocolVersion:
          typeof requested === "string" ? requested : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "interface-robot", version: "0.1.0-p1a" },
      });
    }
    case "notifications/initialized":
      return null;
    case "ping":
      return isNotification ? null : result(id, {});
    case "tools/list":
      return isNotification ? null : result(id, { tools: buildMcpTools() });
    case "tools/call": {
      const name = msg.params?.name;
      if (typeof name !== "string") {
        return error(id, -32602, "tools/call requires params.name (string).");
      }
      const cls = classLookup(name);
      if (cls === undefined) {
        return error(id, -32602, `Unknown tool "${name}".`);
      }
      if (cls !== "read" || !dispatch) {
        return error(
          id,
          -32001,
          `P1a proof is read-only: "${name}" (class ${cls}) is not dispatched.`,
        );
      }
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const out = await dispatch(name, args);
        return result(id, {
          content: [{ type: "text", text: JSON.stringify(out) }],
          isError: false,
        });
      } catch (e) {
        return result(id, {
          content: [
            {
              type: "text",
              text: e instanceof Error ? e.message : String(e),
            },
          ],
          isError: true,
        });
      }
    }
    default:
      return isNotification
        ? null
        : error(id, -32601, `Method not found: ${String(msg.method)}`);
  }
}

/** Bun/standard fetch handler: POST JSON-RPC in, JSON out;
 *  notifications get 202 with no body. */
export function createMcpHandler(dispatch?: CallDispatch) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") {
      return new Response("Method Not Allowed (POST JSON-RPC only).", {
        status: 405,
      });
    }
    let msg: JsonRpcRequest;
    try {
      msg = (await req.json()) as JsonRpcRequest;
    } catch {
      return Response.json(error(null, -32700, "Parse error."), {
        status: 400,
      });
    }
    const response = await handleMcpMessage(msg, dispatch);
    if (response === null) return new Response(null, { status: 202 });
    return Response.json(response);
  };
}
