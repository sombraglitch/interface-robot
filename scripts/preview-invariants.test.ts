// Preview invariants fix (uncommitted):
// 1. One camera viewpoint: while the declared host camera preview is mounted,
//    the stage feed is suppressed; fullscreen closes preview before canvas.
// 2. Explicit "don't turn the camera on" wording deterministically suppresses
//    every camera-wake order from the Robot pass; direct preview asks may still
//    return camera:"on" and are announced honestly.
// 3. Robot emissive liquid-interface cards remain possible; exact-bare routing,
//    preview declarations/descriptors, terminal read-only, user-only and
//    approval fences are unchanged.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  gatedCameraOrder,
  instructionForbidsCameraOn,
} from "../server/src/actions/shared";
import {
  cameraPreviewOwnsViewpoint,
  stageFeedSuppressedForCameraPreview,
} from "../client/src/preview-piece";
import { classifyLocalInput } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/preview-invariants-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const s = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("ok"),
  });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

test("instructionForbidsCameraOn catches explicit no-camera wording and not direct asks", () => {
  for (const phrase of [
    "open the camera preview, but don't turn the camera on",
    "open the camera preview without turning the camera on",
    "open the camera preview and do not turn on the camera",
    "open the camera preview, never turn on the camera",
    "open the camera preview, keep the camera off",
    "open the camera preview; the camera stays off",
    "open the camera preview, camera off",
    "open the camera preview without the camera",
    "open the camera preview without turning it on",
    "open the camera preview, don't wake the camera",
    "open the camera preview, don't start the camera",
    "open the camera preview, no camera",
  ]) {
    expect(instructionForbidsCameraOn(phrase), phrase).toBe(true);
  }
  for (const phrase of [
    "open the camera preview",
    "open the chat preview",
    "create avatar mute stage buttons",
    "camera on",
    "turn the camera on",
    "what is in the camera preview?",
    "",
  ]) {
    expect(instructionForbidsCameraOn(phrase), phrase).toBe(false);
  }
  expect(instructionForbidsCameraOn(undefined)).toBe(false);
  expect(instructionForbidsCameraOn(null)).toBe(false);
});

test("gatedCameraOrder strips wake orders on a don't-turn-on instruction only", () => {
  const forbid = "open the camera preview, but don't turn the camera on";
  for (const order of ["on", "selfie", "rear", "look", "hideFeed", "showFeed", "flashOn"] as const) {
    expect(gatedCameraOrder(order, true, forbid), order).toBe("none");
  }
  expect(gatedCameraOrder("off", true, forbid)).toBe("off");
  expect(gatedCameraOrder("none", true, forbid)).toBe("none");

  // Direct preview ask without the qualifier may count as explicit camera-on
  // (live observed) and keeps the existing instructed pass order.
  const direct = "open the camera preview";
  expect(gatedCameraOrder("on", true, direct)).toBe("on");
  expect(gatedCameraOrder("selfie", true, direct)).toBe("selfie");
  expect(gatedCameraOrder("look", true, direct)).toBe("look");
  // Automatic passes still drop every order.
  expect(gatedCameraOrder("on", false, direct)).toBe("none");
  expect(gatedCameraOrder("on", false, forbid)).toBe("none");
  expect(gatedCameraOrder(undefined, true, direct)).toBe("none");
});

test("camera viewpoint helpers enforce one or other, never both", () => {
  const base = {
    cameraPreviewOpen: true,
    declared: true,
    introDone: true,
    avatarTakeover: false,
  };
  expect(cameraPreviewOwnsViewpoint(base)).toBe(true);
  expect(cameraPreviewOwnsViewpoint({ ...base, cameraPreviewOpen: false })).toBe(false);
  expect(cameraPreviewOwnsViewpoint({ ...base, declared: false })).toBe(false);
  expect(cameraPreviewOwnsViewpoint({ ...base, introDone: false })).toBe(false);
  expect(cameraPreviewOwnsViewpoint({ ...base, avatarTakeover: true })).toBe(false);

  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: true,
    source: "camera",
    feedHidden: false,
  })).toBe(true);
  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: true,
    source: "video",
    feedHidden: false,
  })).toBe(true);
  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: true,
    source: "photo",
    feedHidden: false,
  })).toBe(true);
  // No stage picture to suppress: camera off or mirror mode already hides it.
  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: true,
    source: "none",
    feedHidden: false,
  })).toBe(false);
  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: true,
    source: "camera",
    feedHidden: true,
  })).toBe(false);
  expect(stageFeedSuppressedForCameraPreview({
    cameraPreviewVisible: false,
    source: "camera",
    feedHidden: false,
  })).toBe(false);
});

test("source pins: deterministic camera gate, host suppression, fullscreen handoff", async () => {
  const canvas = await readFile(join(repoRoot, "server/src/actions/canvas.ts"), "utf8");
  expect(canvas).toContain("export const CAMERA_PREVIEW_HONESTY_LINE =");
  expect(canvas).toContain("CAMERA PREVIEW vs CAMERA POWER:");
  expect(canvas).toContain(
    "If the user says not to turn the camera on, without turning it on, keep the camera off, or similar, NEVER return a camera order",
  );
  expect(canvas).toContain(
    "If the user asks to open the camera preview WITHOUT forbidding camera power, you may treat that as an explicit request to see the camera and return camera:'on'",
  );
  expect(canvas.match(/CAMERA_PREVIEW_HONESTY_LINE/g)?.length).toBe(3);
  expect(canvas).toContain(
    "camera: gatedCameraOrder(\n          result.camera ?? \"none\",\n          !!args.instruction,\n          args.instruction,\n        ),",
  );
  expect(canvas).toContain(
    "gatedCameraOrder(\n                result.camera ?? \"none\",\n                !((result.intro && !args.chainStep) || result.failed),\n                args.instruction ?? args.chainOriginal,\n              ),",
  );

  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("cameraPreviewOwnsViewpoint({");
  expect(app).toContain("stageFeedSuppressedForCameraPreview({");
  expect(app).toContain('data-stage-feed-suppressed={');
  expect(app).toContain("feedHiddenActive || stageFeedSuppressedByPreview");
  expect(app).toContain("Camera preview open · stage feed hidden");
  expect(app).toContain("const expandCameraPreview = useCallback(() => {\n    setCameraPreviewOpen(false);\n    runChatCommandRef.current(\"chat.hide\");\n  }, []);");
  // The Robot card pattern stays possible: no authored-preview block was added.
  expect(classifyLocalInput("Open the camera preview")).toBe("robot");
  expect(classifyLocalInput("open the camera preview, but don't turn the camera on")).toBe("robot");
  expect(classifyLocalInput("mute avatar")).toBe("local");
  expect(classifyLocalInput("unmute avatar")).toBe("local");
  expect(classifyLocalInput("Create avatar mute stage buttons")).toBe("robot");
});

test(
  "mock LLM: explicit don't-turn-on forces camera none; direct preview may return camera on",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }
    const prompts: string[] = [];
    const KEEP = {
      html: { mode: "keep", code: "", find: "" },
      css: { mode: "keep", code: "", find: "" },
      js: { mode: "keep", code: "", find: "" },
    };
    const mock = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const body = (await req.json()) as {
          messages?: Array<{ content?: unknown }>;
        };
        const content = body?.messages?.[1]?.content;
        const parts = Array.isArray(content)
          ? (content as Array<{ type?: string; text?: string }>)
          : [];
        const prompt =
          parts.find((p) => p?.type === "text")?.text ??
          (typeof content === "string" ? content : "");
        prompts.push(prompt);
        const wantsCamera =
          prompt.includes('"open the camera preview, but don\'t turn the camera on"') ||
          prompt.includes('"open the camera preview"');
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  narration: wantsCamera
                    ? "Opening the camera preview."
                    : "Okay.",
                  voice: "",
                  slots: KEEP,
                  annotations: [],
                  camera: wantsCamera ? "on" : "none",
                }),
              },
            },
          ],
        });
      },
    });
    const appPort = freePort();
    const sidecarPort = freePort();
    const proc = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(appPort),
        SIDECAR_PORT: String(sidecarPort),
        SUPERVISOR_DIR: join(dir, "run"),
        DATABASE_URL: `file:${join(dir, "app.db")}`,
        BLOB_DIR: join(dir, "blobs"),
        SIDECAR_DIR: join(dir, "cartridges"),
        TERMINAL_SERVICE_URL: "",
        BRAIN_URL: "",
        IR_STUB_AGENT: "",
        LLM_PROVIDER: "",
        LLM_API_KEY: "test-key",
        LLM_BASE_URL: `http://127.0.0.1:${mock.port}/v1`,
        LLM_MODEL: "test-model",
        LLM_FALLBACK_MODELS: "",
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    const post = async (action: string, args: unknown) => {
      const res = await fetch(`http://127.0.0.1:${appPort}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, args }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${action} -> ${res.status}: ${JSON.stringify(body)}`);
      return body as Record<string, any>;
    };
    const place = (instruction: string) =>
      post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction,
      });
    try {
      const deadline = Date.now() + 25_000;
      let up = false;
      while (Date.now() < deadline && !up) {
        try {
          up = (await fetch(`http://127.0.0.1:${appPort}/health`)).ok;
        } catch {}
        if (!up) await sleep(100);
      }
      expect(up).toBe(true);

      const qualify = "open the camera preview, but don't turn the camera on";
      const refused = await place(qualify);
      expect(refused.camera).toBe("none");
      expect(refused.slots).toEqual(KEEP);
      expect((await post("getShellLayout", {})).avatar.muted).toBe(false);
      const refusedPrompt =
        prompts.find((p) => p.includes(qualify)) ?? "";
      expect(refusedPrompt).toContain("CAMERA PREVIEW vs CAMERA POWER:");
      expect(refusedPrompt).toContain(
        "the server forces it to 'none', the preview opens blank ('No camera feed')",
      );

      const direct = await place("open the camera preview");
      expect(direct.camera).toBe("on");
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 40_000 },
);

test("checklist records the preview invariants and their scope", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain("### Preview invariants fix");
  expect(doc).not.toContain("### Preview invariants fix (uncommitted)");
  expect(doc).toContain(
    "_No descriptor, permission, registry, or action count changes: still 45 descriptor ids across 26 registry entries, 67 registry controls, and 62 actions._",
  );
  expect(doc).toContain("One camera viewpoint:");
  expect(doc).toContain("data-stage-feed-suppressed=\"camera-preview\"");
  expect(doc).toContain("Camera preview open · stage feed hidden");
  expect(doc).toContain("Explicit don't-turn-on honored:");
  expect(doc).toContain("instructionForbidsCameraOn");
  expect(doc).toContain("CAMERA_PREVIEW_HONESTY_LINE");
  expect(doc).toContain(
    "direct preview ask without that qualifier keeps existing instructed-pass behavior",
  );
  expect(doc).toContain(
    "**Live proof closure (2026-12-30, user-reported):** the user tested deployed blue `23cb3d7` (green rollback `981070e`) and reported both behaviors worked live: blank camera preview with explicit don't-turn-camera-on / no camera-on, and one camera viewpoint only (never fullscreen/stage plus preview duplicate).",
  );
  expect(doc).toContain(
    "Scope: this records exactly those two reported behaviors; no separate tap, reload, or phrase-variant details were reported for this closure.",
  );
});
