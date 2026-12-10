// LLM / vision adapter for `inference.complete`: any OpenAI-compatible
// chat-completions endpoint. The app's prompts and Zod schemas are the
// contract; this adapter only carries them to a model and validates the
// reply against the schema. Structured output is requested as a JSON
// object and enforced locally by the Zod parse — so the adapter works
// with providers that do not support strict `json_schema` mode.
//
// Env: LLM_API_KEY (required for live replies), LLM_BASE_URL
// (default https://api.openai.com/v1), LLM_MODEL (default gpt-4o-mini).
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

  return {
    async complete<T extends z.ZodType>(
      prompt: string,
      options: InferenceCompleteOptions<T>,
    ): Promise<z.infer<T>> {
      const timeoutMs = (options.timeout_secs ?? 60) * 1000;
      const system = [
        options.system,
        "Respond with a single JSON object matching the requested shape. " +
          "Do not include any other text.",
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
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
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
    },
  };
}
