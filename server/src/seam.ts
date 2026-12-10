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
  SpaceToolClient,
} from "./sdk-shim";
import { createLlmAdapter } from "./adapters/llm";
import { createSearchAdapter } from "./adapters/search";
import { createTtsAdapter, type SpeakClient } from "./adapters/tts";

export interface Seam {
  readonly inference: InferenceClient;
  readonly search: SpaceToolClient;
  readonly speak: SpeakClient;
}

export type SeamEnv = Record<string, string | undefined>;

export function createSeam(env: SeamEnv): Seam {
  return {
    inference: createLlmAdapter(env),
    search: createSearchAdapter(env),
    speak: createTtsAdapter(env),
  };
}

let seam: Seam | undefined;

/** Lazily built process-wide seam (reads `process.env` once). */
export function getSeam(): Seam {
  if (!seam) seam = createSeam(process.env);
  return seam;
}
