// The harness seam: the small interface the app calls instead of Muse's
// `ctx`. Each function is one replaceable adapter, chosen from the
// environment (see `.env.example`). A harness — OpenCode, or anything
// else — plugs in here: it owns the model/search/voice calls, the app
// owns the prompts and the JSON schemas.
//
// Nothing here invents a live reply. When a key is missing, the
// adapter throws a clear error naming the key — except the inference
// and search adapters, which under the explicit opt-in `IR_STUB_AGENT=1`
// return deterministic, "[stub]"-marked responses so the UI can be
// smoke-tested without keys. The stub is off by default.

import type {
  InferenceClient,
  RuntimeDescription,
  SpaceToolClient,
} from "./sdk-shim";
import { createLlmAdapter } from "./adapters/llm";
import { createOpencodeAdapter } from "./adapters/opencode";
import { createStubInferenceClient } from "./adapters/stub";
import { createSearchAdapter } from "./adapters/search";
import { createTtsAdapter, type SpeakClient } from "./adapters/tts";

export interface Seam {
  readonly inference: InferenceClient;
  readonly search: SpaceToolClient;
  readonly speak: SpeakClient;
  /**
   * Harness-provided wording about the runtime the app runs on.
   * The shared prompt code in `server/src/actions.ts` composes the
   * "WHAT THE PLATFORM IS" paragraph and the voice description from
   * this; the Muse adapter (`adapters/muse-reference.ts`) supplies
   * the Space wording, so the prompt stays one-to-one.
   */
  readonly runtime: RuntimeDescription;
}

export type SeamEnv = Record<string, string | undefined>;

export function createSeam(env: SeamEnv): Seam {
  return {
    // Default brain: the direct OpenAI-compatible adapter. With
    // LLM_PROVIDER=opencode the local OpenCode service is the brain
    // instead (see adapters/opencode.ts) — same seam, same schemas.
    // IR_STUB_AGENT=1 outranks both: stub mode is the smoke-test
    // opt-in and must stay deterministic whatever brain is set.
    inference:
      env.IR_STUB_AGENT === "1"
        ? createStubInferenceClient()
        : env.LLM_PROVIDER === "opencode"
          ? createOpencodeAdapter(env)
          : createLlmAdapter(env),
    search: createSearchAdapter(env),
    speak: createTtsAdapter(env),
    runtime: {
      platformParagraph:
        env.LLM_PROVIDER === "opencode" && env.IR_STUB_AGENT !== "1"
          ? "WHAT THE PLATFORM IS: the app runs on a standalone server — its own small web server with its own server actions and its own database — not inside the Muse app. This chat page and the canvas page are two pages of the one app. The agent answering here runs through the local OpenCode service configured for this project (the brain model named by OPENCODE_BRAIN_MODEL)."
          : "WHAT THE PLATFORM IS: the app runs on a standalone server — its own small web server with its own server actions and its own database — not inside the Muse app. This chat page and the canvas page are two pages of the one app. The agent answering here is Muse, the same Muse as in the user's chats.",
      voice: "the configured text-to-speech voice",
    },
  };
}

let seam: Seam | undefined;

/** Lazily built process-wide seam (reads `process.env` once). */
export function getSeam(): Seam {
  if (!seam) seam = createSeam(process.env);
  return seam;
}
