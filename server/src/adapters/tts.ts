// Text-to-speech adapter for `speakReply`: any OpenAI-compatible
// `/audio/speech` endpoint. Contract: "text in, MP3/base64 out".
// The voice is the owner's later call — the default below is only a
// starting point, not Muse's voice (which cannot be reproduced
// outside Muse).
//
// Env: TTS_API_KEY (required), TTS_BASE_URL (default
// https://api.openai.com/v1), TTS_MODEL (default tts-1), TTS_VOICE
// (default alloy). Without a key the adapter throws a clear error;
// there is no stub audio — a spoken reply either plays real audio
// or fails honestly.

export interface SpeakClient {
  speak(text: string): Promise<{ audioBase64: string; mimeType: string }>;
}

const MISSING_KEY_MESSAGE =
  "TTS_API_KEY is not set — spoken replies need a text-to-speech API key. " +
  "Copy .env.example to .env and set TTS_API_KEY (and TTS_VOICE for the " +
  "voice). See HARNESS.md.";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

type Env = Record<string, string | undefined>;

export function createTtsAdapter(env: Env): SpeakClient {
  const apiKey = env.TTS_API_KEY;
  if (!apiKey) {
    return {
      async speak(): Promise<never> {
        throw new Error(MISSING_KEY_MESSAGE);
      },
    };
  }

  const baseUrl = (env.TTS_BASE_URL ?? "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const model = env.TTS_MODEL ?? "tts-1";
  const voice = env.TTS_VOICE ?? "alloy";

  return {
    async speak(text: string) {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/audio/speech`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            voice,
            input: text,
            response_format: "mp3",
          }),
          signal: AbortSignal.timeout(120_000),
        });
      } catch (err) {
        throw new Error(
          `Speech synthesis failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `Speech synthesis failed (HTTP ${res.status}): ${detail.slice(0, 300)}`,
        );
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length === 0) {
        throw new Error("Speech synthesis returned no audio.");
      }
      if (bytes.length > MAX_AUDIO_BYTES) {
        throw new Error("Speech synthesis returned too much audio.");
      }
      return { audioBase64: bytes.toString("base64"), mimeType: "audio/mpeg" };
    },
  };
}
