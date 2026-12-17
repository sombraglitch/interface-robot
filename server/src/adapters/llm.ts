// LLM / vision adapter for `inference.complete`: any OpenAI-compatible
// chat-completions endpoint. The app's prompts and Zod schemas are the
// contract; this adapter only carries them to a model and validates the
// reply against the schema. Structured output is requested as a JSON
// object and enforced locally by the Zod parse — so the adapter works
// with providers that do not support strict `json_schema` mode.
//
// Env: LLM_API_KEY (required for live replies), LLM_BASE_URL
// (default https://api.openai.com/v1), LLM_MODEL (default gpt-4o-mini).
// Fallback chain: LLM_FALLBACK_MODELS (comma-separated) is tried in
// order when the primary model request fails, against
// LLM_FALLBACK_BASE_URL (default https://opencode.ai/zen/v1) with
// LLM_FALLBACK_API_KEY (default OPENCODE_API_KEY, then LLM_API_KEY).
// Without a key: throws a clear error, unless IR_STUB_AGENT=1, which
// returns deterministic "[stub]"-marked responses (see ./stub.ts).

import { z } from "zod";
import {
  InferenceSchemaError,
  type InferenceClient,
  type InferenceCompleteOptions,
} from "../sdk-shim";
import { createStubInferenceClient } from "./stub";

const MISSING_KEY_MESSAGE =
  "LLM_API_KEY is not set — the agent's brain needs an LLM/vision API key. " +
  "Copy .env.example to .env and set LLM_API_KEY (and LLM_MODEL if you want " +
  "a different model), or set IR_STUB_AGENT=1 for clearly-marked stub " +
  "replies while smoke-testing the UI. See HARNESS.md.";

type Env = Record<string, string | undefined>;

export function createLlmAdapter(env: Env): InferenceClient {
  const apiKey = env.LLM_API_KEY;
  if (!apiKey) {
    if (env.IR_STUB_AGENT === "1") return createStubInferenceClient();
    return {
      async complete(): Promise<never> {
        throw new Error(MISSING_KEY_MESSAGE);
      },
    };
  }

  const baseUrl = (env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const model = env.LLM_MODEL ?? "gpt-4o-mini";
  const fallbackModels = (env.LLM_FALLBACK_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m && m !== model);
  const fallbackBaseUrl = (
    env.LLM_FALLBACK_BASE_URL ?? "https://opencode.ai/zen/v1"
  ).replace(/\/$/, "");
  const fallbackApiKey =
    env.LLM_FALLBACK_API_KEY ?? env.OPENCODE_API_KEY ?? apiKey;
  const modelChain: { model: string; baseUrl: string; apiKey: string }[] = [
    { model, baseUrl, apiKey },
    ...fallbackModels.map((m) => ({
      model: m,
      baseUrl: fallbackBaseUrl,
      apiKey: fallbackApiKey,
    })),
  ];

  async function completeOnce<T extends z.ZodType>(
    prompt: string,
    options: InferenceCompleteOptions<T>,
    jsonSchema: unknown,
    correction: string | undefined,
    timeoutMs: number,
    target: { model: string; baseUrl: string; apiKey: string },
  ): Promise<z.infer<T>> {
    const system = [
      options.system,
      "Respond with a single JSON object matching the requested shape. " +
        "Do not include any other text.",
      jsonSchema
        ? "Your JSON object MUST conform exactly to this JSON Schema. Include EVERY required property: use \"\" for an unused string, [] for an unused array, mode \"keep\" for an unused slot edit, and null ONLY where the schema allows null. Schema:\n" +
          JSON.stringify(jsonSchema)
        : undefined,
      correction
        ? `CORRECTION: your previous reply failed validation — ${correction}. Return the complete object again with every required property present.`
        : undefined,
    ]
      .filter(Boolean)
      .join("\n");

    const userContent: unknown[] = [{ type: "text", text: prompt }];
    for (const image of options.images ?? []) {
      userContent.push({
        type: "image_url",
        image_url: {
          url: `data:${image.mimeType ?? "image/jpeg"};base64,${image.dataBase64}`,
        },
      });
    }

    let res: Response;
    try {
      res = await fetch(`${target.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${target.apiKey}`,
        },
        body: JSON.stringify({
          model: target.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: userContent },
          ],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(
        `LLM request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `LLM request failed (HTTP ${res.status}): ${detail.slice(0, 300)}`,
      );
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string | unknown } }[];
    };
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("LLM returned an empty reply.");
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new Error(
        `LLM did not return JSON (first 200 chars): ${text.slice(0, 200)}`,
      );
    }
    const parsed = options.schema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new InferenceSchemaError(parsed.error.issues);
    }
    return parsed.data;
  }

  return {
    async complete<T extends z.ZodType>(
      prompt: string,
      options: InferenceCompleteOptions<T>,
    ): Promise<z.infer<T>> {
      const timeoutMs = (options.timeout_secs ?? 60) * 1000;
      const deadline = Date.now() + timeoutMs;
      let jsonSchema: unknown;
      try {
        jsonSchema = z.toJSONSchema(options.schema);
        if (jsonSchema && typeof jsonSchema === "object") {
          delete (jsonSchema as Record<string, unknown>).$schema;
        }
      } catch {
        jsonSchema = undefined;
      }
      // Per model: one corrective retry on a schema miss (some models
      // read "leave the slots alone" literally and omit the whole
      // required slots object; naming the missing property and asking
      // once more fixes that class). On any other failure — transport,
      // HTTP error, empty/non-JSON reply — move to the next model in
      // the fallback chain (LLM_FALLBACK_MODELS) while time remains.
      let lastError: unknown;
      for (const target of modelChain) {
        let correction = "";
        for (let attempt = 0; ; attempt++) {
          try {
            return await completeOnce(
              prompt,
              options,
              jsonSchema,
              attempt > 0 ? correction : undefined,
              Math.max(1000, deadline - Date.now()),
              target,
            );
          } catch (err) {
            lastError = err;
            if (attempt === 0 && InferenceSchemaError.is(err)) {
              correction = err.message;
              continue;
            }
            break;
          }
        }
      }
      throw lastError instanceof Error
        ? lastError
        : new Error("LLM request failed on all configured models.");
    },
  };
}
