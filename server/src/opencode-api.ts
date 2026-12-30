// Minimal OpenCode HTTP client for the push watcher and approval surface:
// pending permissions, permission replies, and session titles.
//
// Credentials come from BRAIN_URL (or OPENCODE_SERVICE_URL) and BRAIN_TOKEN
// (or OPENCODE_SERVICE_PASSWORD), the same env the OpenCode adapter uses
// (server/src/adapters/opencode.ts). The token is sent as HTTP Basic
// `opencode:<token>` and is never logged or returned to the browser.

import { z } from "./sdk-shim";

export interface OpenCodeEndpoint {
  baseUrl: string;
  authHeader: string;
}

export function openCodeEndpoint(
  env: Record<string, string | undefined> = process.env,
): OpenCodeEndpoint {
  const raw = (env.BRAIN_URL ?? env.OPENCODE_SERVICE_URL ?? "").trim();
  if (!raw) {
    throw new Error(
      "OpenCode isn't configured — set BRAIN_URL (or OPENCODE_SERVICE_URL).",
    );
  }
  const token = (
    env.BRAIN_TOKEN ??
    env.OPENCODE_SERVICE_PASSWORD ??
    ""
  ).trim();
  if (!token) {
    throw new Error(
      "OpenCode isn't configured — set BRAIN_TOKEN (or OPENCODE_SERVICE_PASSWORD).",
    );
  }
  return {
    baseUrl: raw.replace(/\/+$/, ""),
    authHeader: "Basic " + Buffer.from(`opencode:${token}`).toString("base64"),
  };
}

export function isOpenCodeConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    openCodeEndpoint(env);
    return true;
  } catch {
    return false;
  }
}

/** Fetch with OpenCode Basic auth and a bounded timeout. Errors never carry
 *  the Authorization header or token. */
export async function openCodeFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
  env: Record<string, string | undefined> = process.env,
): Promise<Response> {
  const { baseUrl, authHeader } = openCodeEndpoint(env);
  const headers = new Headers(init.headers);
  headers.set("authorization", authHeader);
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** OpenCode's Permission.Request (from its OpenAPI schema). */
export const openCodePermissionRequestSchema = z.object({
  id: z.string().min(1).max(120),
  sessionID: z.string().min(1).max(120),
  action: z.string().min(1).max(120),
  resources: z.array(z.string()).max(50),
  save: z.array(z.string()).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  source: z.unknown().optional(),
  message: z.string().optional(),
});
export type OpenCodePermissionRequest = z.infer<
  typeof openCodePermissionRequestSchema
>;

/** GET /api/permission/request → pending permission requests (read-only). */
export async function listOpenCodePermissions(
  env: Record<string, string | undefined> = process.env,
): Promise<OpenCodePermissionRequest[]> {
  const res = await openCodeFetch("/api/permission/request", {}, 10_000, env);
  if (!res.ok) {
    throw new Error(`OpenCode permission list failed (HTTP ${res.status}).`);
  }
  const body = (await res.json()) as { data?: unknown };
  return z.array(openCodePermissionRequestSchema).parse(body.data ?? []);
}

export const permissionDecisionSchema = z.enum(["once", "always", "reject"]);
export type PermissionDecision = z.infer<typeof permissionDecisionSchema>;

export interface PermissionReplyInput {
  sessionID: string;
  requestID: string;
  decision: PermissionDecision;
  message?: string;
}

/** POST /api/session/{sessionID}/permission/{requestID}/reply.
 *  Manual user decision only — callers must never auto-fill a decision. */
export async function replyOpenCodePermission(
  input: PermissionReplyInput,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const sessionID = typeof input.sessionID === "string" ? input.sessionID.trim() : "";
  const requestID = typeof input.requestID === "string" ? input.requestID.trim() : "";
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(sessionID)) {
    throw new Error("sessionID is invalid.");
  }
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(requestID)) {
    throw new Error("requestID is invalid.");
  }
  const decision = permissionDecisionSchema.parse(input.decision);
  const message =
    typeof input.message === "string" && input.message.trim()
      ? input.message.trim().slice(0, 500)
      : null;
  const res = await openCodeFetch(
    `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision, message }),
    },
    15_000,
    env,
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `OpenCode refused the permission reply (HTTP ${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`,
    );
  }
}

/** GET /api/session/{sessionID} → the session title (used to ignore the
 *  Interface Robot's own `interface-robot-pass` brain sessions). */
export async function getOpenCodeSessionTitle(
  sessionID: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const res = await openCodeFetch(
    `/api/session/${encodeURIComponent(sessionID)}`,
    {},
    8_000,
    env,
  );
  if (!res.ok) return "";
  const body = (await res.json()) as { data?: { title?: unknown } };
  return typeof body.data?.title === "string" ? body.data.title : "";
}
