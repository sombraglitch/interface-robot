// Privileged host handlers for Edge Tracker.
//
// The portable action bundle cannot spawn processes, so anything that
// needs a host binary lives here. Today that is one thing: speech
// synthesis in Muse's own default voice, via the host `tts` CLI.
// The client used to speak replies with the device's built-in
// speech-synthesis voice; the user asked for Muse's voice instead.
// The `speakReply` action declares the `synthesizeSpeech` contract
// below and calls it through ctx.executePrivileged; this handler runs
// the CLI, streaming mode (raw MP3 bytes on stdout), and returns the
// audio base64-encoded for the client to play.

import { spawn } from "node:child_process";
import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "@hatch/space-sdk";

export const privileged = definePrivilegedContracts({
  synthesizeSpeech: {
    request: z.object({ text: z.string().min(1).max(1500) }),
    response: z.object({
      audioBase64: z.string().min(1),
      mimeType: z.string(),
    }),
    // The CLI's own HTTP timeout defaults to 120s; allow a reply of a
    // few sentences to finish rendering.
    timeoutMs: 120_000,
  },
});

const TTS_BIN = "/opt/hatch/bin/tts";
// A spoken reply is a few sentences at most; anything past this is a
// runaway render, not an answer.
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

function runTts(text: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // No --voice flag: the CLI default is Muse's own speaking voice.
    const child = spawn(TTS_BIN, ["speak", "--text-stdin", "--stream"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let stderr = "";
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_AUDIO_BYTES) {
        child.kill("SIGKILL");
        fail(new Error("Speech synthesis returned too much audio."));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", fail);
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(
          new Error(
            `Speech synthesis failed (exit ${code ?? "unknown"}): ${stderr.slice(0, 300)}`,
          ),
        );
      }
    });
    child.stdin.end(text, "utf8");
  });
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  synthesizeSpeech: async (args) => {
    const audio = await runTts(args.text);
    if (audio.length === 0) {
      throw new Error("Speech synthesis returned no audio.");
    }
    return { audioBase64: audio.toString("base64"), mimeType: "audio/mpeg" };
  },
});
