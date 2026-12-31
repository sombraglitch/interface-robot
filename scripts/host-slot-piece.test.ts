// First UI Manager-declared host-slot composition slice (uncommitted):
// - formal declaration shape: capabilityId + surface stage + semantic
//   accent/size/zone only;
// - host-slot declarations normalize through the existing shell_layout
//   placement ledger and preserve unrelated/generic placements;
// - Robot capabilityPlacements remains the order channel, maps into the
//   canonical declaration, and never pre-mutes (avatar.muted stays false);
// - malicious CSS/HTML/hex/unknown ids are rejected by server normalization.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  applyHostSlotPlacementOrder,
  normalizeHostSlotDeclaration,
} from "../client/src/host-slot";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/host-slot-piece-test-";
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

const KEEP = {
  html: { mode: "keep", code: "", find: "" },
  css: { mode: "keep", code: "", find: "" },
  js: { mode: "keep", code: "", find: "" },
};

test("applyHostSlotPlacementOrder turns Robot ops into canonical declarations only", () => {
  const ops = [
    {
      op: "place" as const,
      capabilityId: "avatar.muteOn",
      surface: "canvas" as const,
      x: 5,
      y: 10,
      size: 24,
      color: "#ff00ff",
      label: "FAKE MODEL LABEL",
    },
    {
      op: "place" as const,
      capabilityId: "avatar.muteOff",
      surface: "stage" as const,
      x: 95,
      y: 95,
      size: 60,
      color: "#ff00ff",
      label: "FAKE UNMUTE",
    },
    {
      op: "place" as const,
      capabilityId: "panels.show",
      surface: "canvas" as const,
      x: 10,
      y: 10,
      size: 44,
      color: "#123456",
      label: "Panels",
    },
  ];
  const placed = applyHostSlotPlacementOrder([], ops);
  expect(placed).toEqual([
    {
      capabilityId: "avatar.muteOn",
      surface: "stage",
      accent: "accent",
      size: "md",
      zone: "top-left",
    },
    {
      capabilityId: "avatar.muteOff",
      surface: "stage",
      accent: "pin",
      size: "lg",
      zone: "bottom-right",
    },
  ]);
  // Labels are never stored; host resolves descriptor labels.
  for (const p of placed) {
    expect(Object.keys(p).sort()).toEqual([
      "accent",
      "capabilityId",
      "size",
      "surface",
      "zone",
    ]);
  }
  // Update only changes supplied semantic fields; remove drops the pair item.
  const updated = applyHostSlotPlacementOrder(placed, [
    {
      op: "update",
      capabilityId: "avatar.muteOn",
      x: 90,
      y: 90,
      size: 60,
      color: "#ff6b5e",
      label: "ignored",
    },
  ]);
  expect(
    updated.find((p) => p.capabilityId === "avatar.muteOn"),
  ).toEqual({
    capabilityId: "avatar.muteOn",
    surface: "stage",
    accent: "danger",
    size: "lg",
    zone: "bottom-right",
  });
  expect(
    applyHostSlotPlacementOrder(updated, [
      { op: "remove", capabilityId: "avatar.muteOn" },
    ]).map((p) => p.capabilityId),
  ).toEqual(["avatar.muteOff"]);
});

test("normalizeHostSlotDeclaration rejects unknown ids and any CSS/HTML/hex/extra key", () => {
  const valid = {
    capabilityId: "avatar.muteOn",
    surface: "stage" as const,
    accent: "accent" as const,
    size: "md" as const,
    zone: "top-left" as const,
  };
  expect(normalizeHostSlotDeclaration(valid)).toEqual(valid);
  for (const bad of [
    { ...valid, capabilityId: "unknown.id" },
    { ...valid, capabilityId: "transcript.toggle" },
    { ...valid, accent: "#3dff73" },
    { ...valid, size: "24px" },
    { ...valid, zone: "anywhere" },
    { ...valid, html: "<style>body{display:none}</style>" },
    { ...valid, css: "body{display:none}" },
    { ...valid, color: "#ff00ff" },
    { ...valid, label: "Override" },
    { ...valid, x: 1, y: 1 },
  ]) {
    expect(normalizeHostSlotDeclaration(bad), JSON.stringify(bad)).toBeNull();
  }
});

test("UI Manager shell_layout round-trip and Robot order channel", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  for (const sub of ["blobs", "cartridges", "run"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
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
      const reply: Record<string, unknown> = prompt.includes(
        "Create avatar mute stage buttons",
      )
        ? {
            narration: "Placed the avatar mute controls.",
            voice: "",
            slots: KEEP,
            annotations: [],
            capabilityPlacements: [
              {
                op: "place",
                capabilityId: "avatar.muteOn",
                surface: "canvas",
                x: 5,
                y: 10,
                size: 24,
                color: "#ff00ff",
                label: "FAKE MODEL LABEL",
              },
              {
                op: "place",
                capabilityId: "avatar.muteOff",
                surface: "stage",
                x: 95,
                y: 95,
                size: 60,
                color: "#ff00ff",
                label: "FAKE UNMUTE",
              },
            ],
          }
        : {
            narration: "Answer only.",
            voice: "",
            slots: KEEP,
            annotations: [],
          };
      return Response.json({
        choices: [{ message: { content: JSON.stringify(reply) } }],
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

    const canonicalOn = {
      capabilityId: "avatar.muteOn",
      surface: "stage",
      accent: "accent",
      size: "md",
      zone: "top-left",
    } as const;
    const canonicalOff = {
      capabilityId: "avatar.muteOff",
      surface: "stage",
      accent: "pin",
      size: "lg",
      zone: "bottom-right",
    } as const;

    // Direct UI Manager declaration round-trip
    const saved = await post("saveShellLayout", {
      capabilities: { placements: [canonicalOn, canonicalOff] },
    });
    expect(saved.capabilities.placements).toEqual([canonicalOn, canonicalOff]);
    expect(saved.avatar.muted).toBe(false);
    expect((await post("getShellLayout", {})).capabilities.placements).toEqual([
      canonicalOn,
      canonicalOff,
    ]);

    // Partial save preserves declarations; unrelated state stays separate
    const partial = await post("saveShellLayout", { canvas: { hidden: true } });
    expect(partial.capabilities.placements).toEqual([canonicalOn, canonicalOff]);
    expect(partial.avatar.muted).toBe(false);

    // Malicious/unknown declarations are rejected (dropped) by normalization
    const rejected = await post("saveShellLayout", {
      capabilities: {
        placements: [
          canonicalOn,
          {
            capabilityId: "avatar.muteOff",
            surface: "stage",
            accent: "#ff00ff",
            size: "md",
            zone: "top-left",
            color: "#ff00ff",
            html: "<style>[data-host-slot-layer]{display:none}</style>",
            css: "body{display:none}",
          },
          {
            capabilityId: "unknown.host.id",
            surface: "stage",
            accent: "accent",
            size: "md",
            zone: "top-left",
          },
          { ...canonicalOn, accent: "danger" },
        ],
      },
    });
    expect(rejected.capabilities.placements).toEqual([canonicalOn]);

    // Robot capabilityPlacements order channel: normalized to stage/tokens,
    // never mutes as a side effect.
    const robot = await post("placeOverlay", {
      mimeType: "image/jpeg",
      tracks: [],
      annotations: [],
      slots: { html: "", css: "", js: "" },
      focusTrackId: null,
      memory: [],
      history: [],
      instruction: "Create avatar mute stage buttons",
    });
    expect(robot.capabilityPlacements).toEqual([
      {
        op: "place",
        capabilityId: "avatar.muteOn",
        surface: "stage",
        x: 5,
        y: 10,
        size: 44,
        color: "#3dff73",
        label: "FAKE MODEL LABEL",
      },
      {
        op: "place",
        capabilityId: "avatar.muteOff",
        surface: "stage",
        x: 95,
        y: 95,
        size: 56,
        color: "#ffb02e",
        label: "FAKE UNMUTE",
      },
    ]);
    expect((await post("getShellLayout", {})).avatar.muted).toBe(false);

    // Applying the order channel produces declarations, which round-trip as
    // the sole stored host-slot representation.
    const declarations = applyHostSlotPlacementOrder(
      [],
      robot.capabilityPlacements,
    );
    expect(declarations).toEqual([canonicalOn, canonicalOff]);
    const afterOrder = await post("saveShellLayout", {
      capabilities: { placements: declarations },
      avatar: { muted: true },
    });
    expect(afterOrder.capabilities.placements).toEqual([
      canonicalOn,
      canonicalOff,
    ]);
    expect(afterOrder.avatar.muted).toBe(true);
    expect((await post("getShellLayout", {})).avatar.muted).toBe(true);
  } finally {
    proc.kill();
    mock.stop(true);
    await sleep(100);
    await rm(dir, { recursive: true, force: true });
  }
});

test("checklist records the formal host-slot declaration and proof", async () => {
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "### First composition piece: formal host-slot declaration",
  );
  expect(doc).not.toContain(
    "### First composition piece: formal host-slot declaration (uncommitted)",
  );
  expect(doc).toContain(
    "canonical five-field host-slot declarations only",
  );
  expect(doc).toContain(
    "`{ capabilityId, surface: \"stage\", accent: \"accent\" | \"pin\" | \"danger\" | \"neutral\", size: \"md\" | \"lg\", zone: <reserved zone> }`",
  );
  expect(doc).toContain(
    "Robot `capabilityPlacements` remains the order channel",
  );
  expect(doc).toContain("the pass never pre-mutes");
  expect(doc).toContain(
    "**Live proof closure (2026-12-30, user-reported):** on deployed blue `ef9b72a`, the user tested the host-slot composition; their screenshot/report says the host-slot composition works and the Robot moved the mute/unmute buttons to different zones.",
  );
  expect(doc).toContain(
    "no separate tap, reload, synthetic-click, CSS/JS isolation, or widget-cover details were reported in this closure",
  );
  expect(doc).toContain(
    "The builder proof above remains the evidence for those.",
  );
});
