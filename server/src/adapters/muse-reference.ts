// REFERENCE ONLY — the Muse adapter for the harness seam.
//
// This file documents what the Muse Spaces version of Interface Robot
// would implement through the same seam (`../seam.ts`): each function
// delegates to the Muse platform service the Space's `ctx` provides.
// It cannot run outside Muse — there is no `ctx` here — so every
// method throws a clear error naming what it would call inside a Space.
//
// Why it exists: the one-to-one rule. The Spaces version and the
// standalone version share one codebase (same client, same 30 actions,
// same prompts and schemas); the harness adapter is the single point
// of difference. If the Spaces version ever adopts the seam, it plugs
// this adapter in and nothing else changes — which is what makes
// testing apples-to-apples. See HARNESS.md ("One codebase, two
// harnesses"). The `runtime` member is the Muse wording for the
// platform paragraph and the voice — the standalone seam
// (`../seam.ts`) supplies the standalone wording for the same slots.

import type { Seam } from "../seam";

const NOT_IN_MUSE =
  "The Muse adapter only runs inside a Muse Space, where the platform " +
  "provides ctx.inference.complete, ctx.tool.web_search, ctx.db, " +
  "ctx.blobs, and the host tts CLI. Outside Muse, use the standalone " +
  "adapters (see server/src/adapters/ and HARNESS.md).";

export function createMuseReferenceSeam(): Seam {
  return {
    inference: {
      async complete(): Promise<never> {
        // Inside a Space: return ctx.inference.complete(prompt, options)
        throw new Error(`Muse adapter: inference.complete — ${NOT_IN_MUSE}`);
      },
    },
    search: {
      async web_search(): Promise<never> {
        // Inside a Space: return ctx.tool.web_search(query, options)
        throw new Error(`Muse adapter: web_search — ${NOT_IN_MUSE}`);
      },
    },
    speak: {
      async speak(): Promise<never> {
        // Inside a Space: ctx.executePrivileged(
        //   privileged.synthesizeSpeech, { text })
        throw new Error(`Muse adapter: speak — ${NOT_IN_MUSE}`);
      },
    },
    runtime: {
      platformParagraph:
        "WHAT THE PLATFORM IS: the app is a Space — a small web app that Muse (the user's personal AI agent) built and runs for the user, with its own page, its own server actions, and its own database. Spaces live inside the Muse app alongside the user's chats with Muse. This chat page and the canvas page are two pages of the one Space. Muse the agent is the same Muse across the user's chats and Spaces.",
      voice: "your own default voice",
    },
  };
}
