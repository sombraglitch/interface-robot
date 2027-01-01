// OpenCode harness adapter for `inference.complete`: routes the app's
// passes through the local OpenCode service (the `opencode` background
// service on this machine) instead of a direct LLM API. Selected only
// when LLM_PROVIDER=opencode (see seam.ts); the direct OpenAI-compatible
// adapter in ./llm.ts remains the default. The app's prompts and Zod
// schemas stay the contract — this adapter carries them to an OpenCode
// session (tools denied: the brain only answers) and validates the
// reply against the schema, exactly like ./llm.ts.
//
// Env: LLM_PROVIDER=opencode, OPENCODE_SERVICE_URL (optional override;
// default discovered via `opencode service status`). Auth is the
// service password from ~/.config/opencode/service.json, sent as HTTP
// Basic `opencode:<password>` — read from disk, never logged.

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  InferenceSchemaError,
  type InferenceClient,
  type InferenceCompleteOptions,
} from "../sdk-shim";

type Env = Record<string, string | undefined>;

type JsonSchema = Record<string, unknown>;

function resolveRef(root: JsonSchema, schema: JsonSchema): JsonSchema {
  const ref = schema.$ref;
  if (typeof ref !== "string" || !ref.startsWith("#/")) return schema;
  let cur: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    if (typeof cur !== "object" || cur === null) return schema;
    cur = (cur as Record<string, unknown>)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return typeof cur === "object" && cur !== null ? (cur as JsonSchema) : schema;
}

function allowsNull(schema: JsonSchema, root: JsonSchema): boolean {
  const s = resolveRef(root, schema);
  if (s.type === "null") return true;
  if (Array.isArray(s.type) && s.type.includes("null")) return true;
  const variants = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  return !!variants?.some((v) => allowsNull(v, root));
}

function defaultFor(schema: JsonSchema, root: JsonSchema, depth = 0): unknown {
  const s = resolveRef(root, schema);
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
  const variants = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (variants) {
    const nonNull = variants.find((v) => !allowsNull(v, root));
    if (nonNull) return defaultFor(nonNull, root, depth);
  }
  switch (s.type) {
    case "string": {
      const min = typeof s.minLength === "number" ? s.minLength : 0;
      return min > 0 ? "x".repeat(min) : "";
    }
    case "number":
    case "integer":
      return typeof s.minimum === "number" ? s.minimum : 0;
    case "boolean":
      return false;
    case "array": {
      const minItems = typeof s.minItems === "number" ? s.minItems : 0;
      return Array.from({ length: minItems }, () =>
        defaultFor((s.items as JsonSchema) ?? {}, root, depth + 1),
      );
    }
    case "object": {
      // Fill nested defaults (e.g. a missing `slots` object becomes
      // {html:{mode:"keep",...}}) instead of {} — a bare {} still fails
      // the nested required keys. Depth-capped for recursive schemas.
      if (depth > 4) return {};
      const out: Record<string, unknown> = {};
      for (const [key, prop] of Object.entries((s.properties ?? {}) as Record<string, JsonSchema>)) {
        out[key] = defaultFor(prop, root, depth + 1);
      }
      return out;
    }
    default:
      return "";
  }
}

/**
 * Conservative structural repair of weak-model output against the
 * response JSON schema: fill required fields the model omitted or
 * null-filled with type defaults, and truncate strings over their
 * maxLength. Semantics stay the model's; Zod remains the authority.
 */
function repair(value: unknown, schema: JsonSchema, root: JsonSchema): unknown {
  const s = resolveRef(root, schema);
  if (value === undefined || (value === null && !allowsNull(s, root))) {
    return defaultFor(s, root);
  }
  const variants = (s.anyOf ?? s.oneOf) as JsonSchema[] | undefined;
  if (variants && s.type === undefined) {
    const match = variants.find((v) => repair(value, v, root) !== undefined && matchesType(value, resolveRef(root, v)));
    return match ? repair(value, match, root) : value;
  }
  if (s.type === "object" && typeof value === "object" && value !== null && !Array.isArray(value)) {
    const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    const props = (s.properties ?? {}) as Record<string, JsonSchema>;
    const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
    for (const [key, propSchema] of Object.entries(props)) {
      if (out[key] === undefined && !required.has(key)) continue;
      out[key] = repair(out[key], propSchema, root);
    }
    return out;
  }
  if (s.type === "array" && Array.isArray(value)) {
    const itemSchema = (s.items as JsonSchema) ?? {};
    return value.map((item) => repair(item, itemSchema, root));
  }
  if (s.type === "string" && typeof value === "string") {
    if (Array.isArray(s.enum) && !s.enum.includes(value)) {
      const ci = s.enum.find(
        (e) => typeof e === "string" && e.toLowerCase() === value.toLowerCase(),
      );
      return ci ?? defaultFor(s, root);
    }
    if (typeof s.maxLength === "number" && value.length > s.maxLength) {
      return value.slice(0, s.maxLength);
    }
  }
  return value;
}

function matchesType(value: unknown, schema: JsonSchema): boolean {
  switch (schema.type) {
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
    case "integer":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

function toJsonSchema(schema: z.ZodType): JsonSchema | undefined {
  // Transforms (capped strings, trimmed chain steps) cannot be
  // represented exactly; retry with unrepresentable:"any" so the model
  // still gets the surrounding shape and repair() can fill defaults,
  // instead of dropping schema guidance entirely.
  for (const opts of [undefined, { unrepresentable: "any" as const }]) {
    try {
      const out = z.toJSONSchema(schema, opts) as JsonSchema;
      delete out.$schema;
      return out;
    } catch {
      // try the next representation
    }
  }
  return undefined;
}

const DENY_TOOLS = [
  { action: "edit", resource: "*", effect: "deny" },
  { action: "shell", resource: "*", effect: "deny" },
  { action: "read", resource: "*", effect: "deny" },
];

function serviceConfigPath(env: Env): string {
  const configHome =
    env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  return join(configHome, "opencode", "service.json");
}

async function discoverBaseUrl(env: Env): Promise<string> {
  if (env.OPENCODE_SERVICE_URL) return env.OPENCODE_SERVICE_URL.replace(/\/$/, "");
  const exec = promisify(execFile);
  let stdout: string;
  try {
    ({ stdout } = await exec("opencode", ["service", "status"]));
  } catch (err) {
    // Boot-detached / non-login shells may not carry ~/.opencode/bin
    // on PATH (verified 2026-12-18: boot-started robot server lost
    // the Muse fallback to ENOENT). Retry the well-known location.
    if ((err as { code?: unknown })?.code !== "ENOENT") throw err;
    ({ stdout } = await exec(join(homedir(), ".opencode", "bin", "opencode"), [
      "service",
      "status",
    ]));
  }
  const url = stdout
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("http://") || line.startsWith("https://"));
  if (!url) {
    throw new Error(
      "OpenCode brain: could not discover the OpenCode service URL. " +
        "Is the OpenCode background service running, or set OPENCODE_SERVICE_URL.",
    );
  }
  return url.replace(/\/$/, "");
}

async function readPassword(env: Env): Promise<string> {
  const path = serviceConfigPath(env);
  let parsed: { password?: unknown };
  try {
    parsed = JSON.parse(await readFile(path, "utf8")) as { password?: unknown };
  } catch {
    throw new Error(
      `OpenCode brain: cannot read the OpenCode service config at ${path}. ` +
        "Is OpenCode installed and has its background service run at least once?",
    );
  }
  if (typeof parsed.password !== "string" || !parsed.password) {
    throw new Error(
      `OpenCode brain: no service password in ${path} — cannot authenticate to the local OpenCode service.`,
    );
  }
  return parsed.password;
}

export function createOpencodeAdapter(env: Env): InferenceClient {
  let cached: Promise<{ baseUrl: string; auth: string }> | undefined;
  const service = () =>
    (cached ??= (async () => {
      const baseUrl = await discoverBaseUrl(env);
      const password = await readPassword(env);
      const auth =
        "Basic " +
        Buffer.from(`opencode:${password}`).toString("base64");
      return { baseUrl, auth };
    })());

  async function call(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 15_000,
  ): Promise<unknown> {
    const { baseUrl, auth } = await service();
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: auth,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(
        `OpenCode brain request failed (${method} ${path}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `OpenCode brain request failed (HTTP ${res.status}, ${method} ${path}): ${detail.slice(0, 300)}`,
      );
    }
    const text = await res.text();
    return text.trim() ? JSON.parse(text) : {};
  }

  return {
    async complete<T extends z.ZodType>(
      prompt: string,
      options: InferenceCompleteOptions<T>,
    ): Promise<z.infer<T>> {
      const timeoutMs = (options.timeout_secs ?? 60) * 1000;
      const deadline = Date.now() + timeoutMs;
      const jsonSchema = toJsonSchema(options.schema);
      const system = [
        options.system,
        "Respond with a single JSON object matching the requested shape. Do not include any other text. Do not use any tools.",
        jsonSchema
          ? "Your JSON object MUST conform exactly to this JSON Schema. Include EVERY required property: use \"\" for an unused string, [] for an unused array, and null ONLY where the schema allows null. Respect string length limits. Schema:\n" +
            JSON.stringify(jsonSchema)
          : undefined,
      ]
        .filter(Boolean)
        .join("\n");

      const brainModel = env.OPENCODE_BRAIN_MODEL
        ? (() => {
            const slash = env.OPENCODE_BRAIN_MODEL.indexOf("/");
            if (slash <= 0) {
              throw new Error(
                "OpenCode brain: OPENCODE_BRAIN_MODEL must be in provider/model form.",
              );
            }
            return {
              providerID: env.OPENCODE_BRAIN_MODEL.slice(0, slash),
              id: env.OPENCODE_BRAIN_MODEL.slice(slash + 1),
            };
          })()
        : undefined;
      const created = (await call("POST", "/api/session", {
        title: "interface-robot-pass",
        permissions: DENY_TOOLS,
        ...(brainModel ? { model: brainModel } : {}),
      })) as { id?: string; data?: { id?: string } };
      const sessionId = created.id ?? created.data?.id;
      if (!sessionId) {
        throw new Error("OpenCode brain: session creation returned no id.");
      }

      try {
        await call(
          "POST",
          `/api/session/${sessionId}/prompt`,
          {
            text: `${system}\n\n${prompt}`,
            files: (options.images ?? []).map((image) => ({
              uri: `data:${image.mimeType ?? "image/jpeg"};base64,${image.dataBase64}`,
              source: { type: "inline" },
            })),
          },
          // The prompt POST is queued async on this service, but
          // honor the pass's own timeout budget if a deployment
          // blocks until generation completes — the 15s default
          // would abort passes that asked for 60–90s.
          Math.max(15_000, deadline - Date.now()),
        );

        let reply = "";
        let completed = false;
        while (Date.now() < deadline) {
          const body = (await call(
            "GET",
            `/api/session/${sessionId}/message`,
          )) as { data?: Array<Record<string, unknown>> };
          // A provider failure (quota, auth, upstream) lands as
          // a finished assistant/idle message carrying `error`
          // with empty content — surface THAT, not a fake
          // timeout: the caller (and the user) need the real
          // reason and any retry-after the provider sent.
          const errored = (body.data ?? []).find(
            (m) =>
              (m.type === "assistant" && m.finish && m.error) ||
              (m.type === "idle" && m.outcome === "failed" && m.error),
          );
          if (errored) {
            const err = errored.error as {
              message?: unknown;
              status?: unknown;
              retryAfterMs?: unknown;
            };
            const parts = [
              `OpenCode brain: model provider error: ${
                typeof err.message === "string" && err.message
                  ? err.message
                  : "the model returned no reply"
              }`,
            ];
            if (typeof err.status === "number")
              parts.push(`(HTTP ${err.status})`);
            if (typeof err.retryAfterMs === "number" && err.retryAfterMs > 0)
              parts.push(
                `retry in ~${Math.ceil(err.retryAfterMs / 60_000)} min`,
              );
            throw new Error(parts.join(" "));
          }
          const finished = (body.data ?? []).filter(
            (m) => m.type === "assistant" && m.finish,
          );
          const last = finished[finished.length - 1];
          if (last) {
            const content = Array.isArray(last.content) ? last.content : [];
            reply = content
              .filter(
                (p): p is { type: "text"; text: string } =>
                  typeof p === "object" &&
                  p !== null &&
                  (p as { type?: unknown }).type === "text" &&
                  typeof (p as { text?: unknown }).text === "string",
              )
              .map((p) => p.text)
              .join("");
            completed = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
        if (!reply.trim()) {
          throw new Error(
            completed
              ? "OpenCode brain: the model completed with no text (empty reply)."
              : `OpenCode brain: no completed reply within ${Math.round(timeoutMs / 1000)}s.`,
          );
        }

        const jsonText = reply
          .trim()
          .replace(/^```(?:json)?\s*\n?/, "")
          .replace(/\n?```$/, "");
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(jsonText);
        } catch {
          throw new Error(
            `OpenCode brain did not return JSON (first 200 chars): ${jsonText.slice(0, 200)}`,
          );
        }
        const repaired = jsonSchema
          ? repair(parsedJson, jsonSchema, jsonSchema)
          : parsedJson;
        const parsed = options.schema.safeParse(repaired);
        if (!parsed.success) {
          throw new InferenceSchemaError(parsed.error.issues);
        }
        return parsed.data;
      } finally {
        await call("DELETE", `/api/session/${sessionId}`).catch(() => {});
      }
    },
  };
}
