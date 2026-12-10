// Privileged host handlers for Interface Robot.
//
// In the Space, the portable action bundle could not spawn processes,
// so speech synthesis lived here behind the host `tts` CLI. Standalone
// there is no separate privileged bundle: `speakReply` still declares
// the `synthesizeSpeech` contract below and calls it through
// `ctx.executePrivileged`, but the handler runs in-process and calls
// the seam's TTS adapter (see `./seam.ts` / `./adapters/tts.ts`) —
// text in, MP3 out — in a voice chosen by `TTS_VOICE`, not Muse's
// default voice, which cannot be reproduced outside Muse.

import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "./sdk-shim";
import { getSeam } from "./seam";

export const privileged = definePrivilegedContracts({
  synthesizeSpeech: {
    request: z.object({ text: z.string().min(1).max(1500) }),
    response: z.object({
      audioBase64: z.string().min(1),
      mimeType: z.string(),
    }),
    // A spoken reply is a few sentences at most; allow a reply of
    // that size to finish rendering.
    timeoutMs: 120_000,
  },
});

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  synthesizeSpeech: async (args) => {
    const result = await getSeam().speak.speak(args.text);
    if (!result.audioBase64) {
      throw new Error("Speech synthesis returned no audio.");
    }
    return {
      audioBase64: result.audioBase64,
      mimeType: result.mimeType,
    };
  },
});
