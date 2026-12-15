import type { SpeakClient } from "./tts";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

export function createOpenAiRealtimeTtsAdapter(env: Record<string, string | undefined>): SpeakClient {
  return {
    async speak(text) {
      const apiKey = env.TTS_API_KEY || env.OPENAI_API_KEY;
      if (!apiKey) throw new Error("OpenAI speech needs TTS_API_KEY or OPENAI_API_KEY.");
      const url = new URL(env.TTS_REALTIME_URL || "wss://api.openai.com/v1/realtime");
      url.searchParams.set("model", env.TTS_MODEL || "gpt-realtime-2.1-mini");

      const audio = await new Promise<Buffer>((resolve, reject) => {
        // The DOM WebSocket types omit Bun's server-side headers option.
        const BunWebSocket = WebSocket as unknown as {
          new (url: string | URL, options: Bun.WebSocketOptions): WebSocket;
        };
        const socket = new BunWebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` } });
        const chunks: Buffer[] = [];
        let size = 0;
        let settled = false;
        const timeout = setTimeout(() => finish(new Error("OpenAI speech timed out.")), 110_000);

        function finish(error?: Error) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          socket.close();
          if (error) return reject(error);
          if (size === 0) return reject(new Error("OpenAI speech returned no audio."));
          resolve(Buffer.concat(chunks, size));
        }

        socket.onopen = () => socket.send(JSON.stringify({
          type: "session.update",
          session: {
            type: "realtime",
            output_modalities: ["audio"],
            audio: { output: { format: { type: "audio/pcm", rate: 24000 }, voice: env.TTS_VOICE || "alloy" } },
            instructions: "Read the user's text aloud exactly as written. Do not answer it or add any words.",
          },
        }));
        socket.onmessage = (message) => {
          try {
            const event = JSON.parse(String(message.data)) as {
              type: string;
              delta?: string;
              error?: { message?: string };
              response?: { status?: string };
            };
            if (event.type === "session.updated") {
              socket.send(JSON.stringify({
                type: "conversation.item.create",
                item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
              }));
              socket.send(JSON.stringify({ type: "response.create", response: { output_modalities: ["audio"] } }));
            }
            if (event.type === "response.output_audio.delta" && event.delta) {
              const chunk = Buffer.from(event.delta, "base64");
              size += chunk.length;
              if (size + 44 > MAX_AUDIO_BYTES) return finish(new Error("OpenAI speech returned too much audio."));
              chunks.push(chunk);
            }
            if (event.type === "error") return finish(new Error(event.error?.message || "OpenAI speech failed."));
            if (event.type === "response.done") {
              return finish(event.response?.status === "completed" ? undefined : new Error("OpenAI speech did not complete."));
            }
          } catch {
            finish(new Error("OpenAI speech returned an invalid response."));
          }
        };
        socket.onerror = () => finish(new Error("Could not connect to OpenAI speech."));
        socket.onclose = () => finish(new Error("OpenAI speech disconnected before completing."));
      });

      // Realtime returns mono 24 kHz PCM; wrap it in WAV for browser playback.
      const header = Buffer.alloc(44);
      header.write("RIFF", 0);
      header.writeUInt32LE(36 + audio.length, 4);
      header.write("WAVEfmt ", 8);
      header.writeUInt32LE(16, 16);
      header.writeUInt16LE(1, 20);
      header.writeUInt16LE(1, 22);
      header.writeUInt32LE(24000, 24);
      header.writeUInt32LE(48000, 28);
      header.writeUInt16LE(2, 32);
      header.writeUInt16LE(16, 34);
      header.write("data", 36);
      header.writeUInt32LE(audio.length, 40);
      return { audioBase64: Buffer.concat([header, audio]).toString("base64"), mimeType: "audio/wav" };
    },
  };
}
