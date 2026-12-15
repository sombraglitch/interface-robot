import { expect, test } from "bun:test";
import { createOpenAiRealtimeTtsAdapter } from "./openai-realtime-tts";

test("returns WAV audio from a realtime response", async () => {
  const messages: Record<string, unknown>[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      expect(request.headers.get("authorization")).toBe("Bearer test-key");
      expect(new URL(request.url).searchParams.get("model")).toBe("test-model");
      if (server.upgrade(request)) return;
      return new Response("upgrade required", { status: 426 });
    },
    websocket: {
      message(socket, message) {
        const event = JSON.parse(String(message)) as Record<string, unknown>;
        messages.push(event);
        if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
        if (event.type === "response.create") {
          socket.send(JSON.stringify({ type: "response.output_audio.delta", delta: Buffer.from([1, 2, 3, 4]).toString("base64") }));
          socket.send(JSON.stringify({ type: "response.done", response: { status: "completed" } }));
        }
      },
    },
  });
  try {
    const voice = createOpenAiRealtimeTtsAdapter({
      TTS_API_KEY: "test-key",
      TTS_MODEL: "test-model",
      TTS_REALTIME_URL: `ws://127.0.0.1:${server.port}/realtime`,
    });
    const result = await voice.speak("Hello!");
    const bytes = Buffer.from(result.audioBase64, "base64");
    expect(result.mimeType).toBe("audio/wav");
    expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
    expect(bytes.subarray(8, 12).toString()).toBe("WAVE");
    expect(bytes.readUInt32LE(24)).toBe(24000);
    expect(bytes.readUInt32LE(40)).toBe(4);
    expect([...bytes.subarray(44)]).toEqual([1, 2, 3, 4]);
    expect(messages.map((event) => event.type)).toEqual(["session.update", "conversation.item.create", "response.create"]);
    expect(JSON.stringify(messages)).toContain("Hello!");
  } finally {
    server.stop(true);
  }
});

test("requires an API key", async () => {
  const voice = createOpenAiRealtimeTtsAdapter({});
  await expect(voice.speak("Hello!")).rejects.toThrow("OPENAI_API_KEY");
});

test("reports failed realtime responses", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response("upgrade required", { status: 426 });
    },
    websocket: {
      message(socket) {
        socket.send(JSON.stringify({ type: "error", error: { message: "voice unavailable" } }));
      },
    },
  });
  try {
    const voice = createOpenAiRealtimeTtsAdapter({
      TTS_API_KEY: "test-key",
      TTS_REALTIME_URL: `ws://127.0.0.1:${server.port}/realtime`,
    });
    await expect(voice.speak("Hello!")).rejects.toThrow("voice unavailable");
  } finally {
    server.stop(true);
  }
});
