// Preview-shell composition slice (uncommitted):
// - formal UI Manager host-primitive declaration: kind + surface stage +
//   semantic accent/size/zone only (no label/CSS/HTML/hex/command/x/y);
// - host resolves label, live open state, data dependency, and persists spots
//   in the existing chip_arrangement.preview doc;
// - existing preview open/close descriptors remain; fullscreen/move stay
//   host-fixed command-table actions for the declared kind (no new descriptors);
// - camera preview never wakes/attaches raw feed while blank, terminal preview
//   stays a read-only view;
// - strict normalization rejects unknown kinds/extra keys/hex/invalid tokens.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_PREVIEW_SHELL_DECLARATIONS,
  PREVIEW_CARD_SIZE_TOKENS,
  PREVIEW_PIECE_KINDS,
  PREVIEW_PIECE_ZONES,
  PREVIEW_SHELL_DECLARATION_KEYS,
  PREVIEW_SHELL_LABELS,
  normalizePreviewShellDeclaration,
  previewCardWidthForSize,
  previewShellDeclarationFor,
  previewSpotForDeclaration,
  type PreviewShellDeclaration,
} from "../client/src/preview-piece";
import {
  PREVIEW_CARD_FALLBACK_HEIGHT,
  PREVIEW_KINDS,
  cameraPreviewStatus,
  previewCardWidthFor,
  previewSpotForLabel,
} from "../client/src/preview-drag";
import {
  PREVIEW_COMMANDS,
  PREVIEW_COMMAND_EVENT,
  previewCommandId,
} from "../client/src/preview-commands";
import {
  BUILTIN_CAPABILITY_IDS,
} from "../client/src/capability-catalog";
import { classifyLocalInput } from "../client/src/capability-authoring";
import {
  SHELL_LAYOUT_DEFAULTS,
  normalizeShellLayout,
} from "../server/src/actions/shell";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/preview-shell-piece-test-";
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

const canonical = (kind: "terminal" | "chat" | "camera") => ({
  kind,
  surface: "stage" as const,
  accent: "accent" as const,
  size: "md" as const,
  zone: "home" as const,
});

test("preview piece defaults and normalizer are strict five-field declarations", () => {
  expect(PREVIEW_PIECE_KINDS).toEqual(["terminal", "chat", "camera"]);
  expect(PREVIEW_SHELL_DECLARATION_KEYS).toEqual([
    "kind",
    "surface",
    "accent",
    "size",
    "zone",
  ]);
  expect(DEFAULT_PREVIEW_SHELL_DECLARATIONS).toEqual([
    canonical("terminal"),
    { ...canonical("chat"), accent: "pin" },
    { ...canonical("camera"), accent: "danger" },
  ]);
  expect(PREVIEW_SHELL_LABELS).toEqual({
    terminal: "Terminal",
    chat: "Chat",
    camera: "Camera",
  });
  expect(PREVIEW_PIECE_ZONES).toEqual([
    "home",
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "center",
  ]);

  expect(previewShellDeclarationFor(DEFAULT_PREVIEW_SHELL_DECLARATIONS, "chat")).toEqual(
    { ...canonical("chat"), accent: "pin" },
  );
  expect(normalizePreviewShellDeclaration({
    kind: "chat",
    surface: "canvas",
    accent: "neutral",
    size: "lg",
    zone: "top-right",
  })).toEqual({
    kind: "chat",
    surface: "stage",
    accent: "neutral",
    size: "lg",
    zone: "top-right",
  });
  // Missing semantic fields default safely; kind aliases canonicalize bare.
  expect(normalizePreviewShellDeclaration({ kind: "camera" })).toEqual({
    ...canonical("camera"),
    accent: "danger",
  });
  expect(normalizePreviewShellDeclaration({ kind: "preview.terminal" })).toEqual({
    ...canonical("terminal"),
  });
  expect(normalizePreviewShellDeclaration({ kind: "terminal", size: 56 })).toEqual({
    ...canonical("terminal"),
    size: "lg",
  });

  for (const bad of [
    null,
    "terminal",
    [],
    { kind: "dock" },
    { kind: "preview.dock" },
    { kind: "terminal", surface: "widget" },
    { kind: "terminal", accent: "#ff00ff" },
    { kind: "terminal", size: "24px" },
    { kind: "terminal", size: 24 },
    { kind: "terminal", zone: "anywhere" },
    { kind: "terminal", zone: "middle-left" },
    { kind: "terminal", label: "Chat" },
    { kind: "terminal", html: "<style>body{display:none}</style>" },
    { kind: "terminal", css: "body{display:none}" },
    { kind: "terminal", style: "color:red" },
    { kind: "terminal", color: "#ff00ff" },
    { kind: "terminal", command: "preview.terminal.close" },
    { kind: "terminal", x: 1, y: 2 },
    { kind: "terminal", extra: true },
  ]) {
    expect(normalizePreviewShellDeclaration(bad), JSON.stringify(bad)).toBeNull();
  }
});

test("semantic zones and sizes map onto existing preview spots/widths", () => {
  expect(PREVIEW_CARD_SIZE_TOKENS.md).toEqual({ maxWidth: 320, widthFraction: 0.72 });
  expect(PREVIEW_CARD_SIZE_TOKENS.lg).toEqual({ maxWidth: 360, widthFraction: 0.88 });
  expect(previewCardWidthForSize(390, "md")).toBe(previewCardWidthFor(390));
  expect(previewCardWidthForSize(390, "lg")).toBeCloseTo(343.2, 5);
  expect(previewCardWidthForSize(1280, "md")).toBe(320);
  expect(previewCardWidthForSize(1280, "lg")).toBe(360);

  expect(previewSpotForDeclaration(canonical("chat"), 390, 844)).toBeNull();
  expect(
    previewSpotForDeclaration({ ...canonical("chat"), zone: "top-left" }, 390, 844),
  ).toEqual(previewSpotForLabel("top-left", 390, 844, previewCardWidthFor(390), PREVIEW_CARD_FALLBACK_HEIGHT)!);
  expect(
    previewSpotForDeclaration({ ...canonical("terminal"), size: "lg", zone: "bottom-right" }, 390, 844),
  ).toEqual(
    previewSpotForLabel(
      "bottom-right",
      390,
      844,
      previewCardWidthForSize(390, "lg"),
      PREVIEW_CARD_FALLBACK_HEIGHT,
    )!,
  );
  expect(
    previewSpotForDeclaration({ ...canonical("camera"), zone: "center" }, 390, 844),
  ).toEqual(previewSpotForLabel("center", 390, 844, previewCardWidthFor(390), PREVIEW_CARD_FALLBACK_HEIGHT)!);
});

test("server normalization accepts only canonical preview declarations and is part of shell defaults", () => {
  expect(SHELL_LAYOUT_DEFAULTS.capabilities.previewShells).toEqual([
    ...DEFAULT_PREVIEW_SHELL_DECLARATIONS,
  ]);
  expect(normalizeShellLayout(null).capabilities.previewShells).toEqual([
    ...DEFAULT_PREVIEW_SHELL_DECLARATIONS,
  ]);
  const doc = normalizeShellLayout({
    capabilities: {
      previewShells: [
        canonical("terminal"),
        {
          kind: "chat",
          surface: "stage",
          accent: "#ff00ff",
          size: "md",
          zone: "top-left",
          html: "<style>body{display:none}</style>",
          css: "body{display:none}",
          color: "#ff00ff",
        },
        { ...canonical("chat"), accent: "neutral", size: "lg", zone: "top-right" },
        { ...canonical("terminal"), accent: "danger", size: "lg", zone: "top-right" },
        { kind: "unknown", surface: "stage", accent: "accent", size: "md", zone: "center" },
        { ...canonical("camera"), size: "huge" },
      ],
    },
  });
  expect(doc.capabilities.previewShells).toEqual([
    canonical("terminal"),
    {
      kind: "chat",
      surface: "stage",
      accent: "neutral",
      size: "lg",
      zone: "top-right",
    },
  ]);
  for (const decl of doc.capabilities.previewShells) {
    expect(Object.keys(decl).sort()).toEqual([
      "accent",
      "kind",
      "size",
      "surface",
      "zone",
    ]);
  }
  // Explicit [] is kept: UI Manager may compose zero preview pieces.
  expect(
    normalizeShellLayout({ capabilities: { previewShells: [] } }).capabilities
      .previewShells,
  ).toEqual([]);
});

test("preview fences stay intact: open/close descriptors only, fixed host commands, feed-only camera, read-only terminal", async () => {
  for (const kind of PREVIEW_KINDS) {
    expect(BUILTIN_CAPABILITY_IDS, `${kind}.open`).toContain(
      previewCommandId(kind, "open").replace(/\.open$/, ".open"),
    );
    expect(BUILTIN_CAPABILITY_IDS, `${kind}.close`).toContain(
      previewCommandId(kind, "close"),
    );
    expect(BUILTIN_CAPABILITY_IDS, `${kind}.fullscreen`).not.toContain(
      previewCommandId(kind, "fullscreen"),
    );
    expect(BUILTIN_CAPABILITY_IDS, `${kind}.move`).not.toContain(
      previewCommandId(kind, "move"),
    );
    for (const action of ["open", "close", "fullscreen", "move"] as const) {
      expect(PREVIEW_COMMANDS.some((c) => c.id === previewCommandId(kind, action))).toBe(true);
    }
  }
  expect(PREVIEW_COMMANDS.length).toBe(12);
  expect(PREVIEW_COMMAND_EVENT).toBe("interface-robot:preview-command");

  // Camera preview is feed-only: no feed / hidden feed is blank and never
  // wakes or attaches video.
  expect(cameraPreviewStatus("none", false)).toBe("blank");
  expect(cameraPreviewStatus("camera", true)).toBe("blank");
  expect(cameraPreviewStatus("camera", false)).toBe("camera");
  expect(cameraPreviewStatus("video", false)).toBe("video");
  expect(cameraPreviewStatus("photo", false)).toBe("photo");
  const camera = await readFile(join(repoRoot, "client/src/preview-camera.tsx"), "utf8");
  expect(camera).toContain("cameraPreviewStatus(source, feedHidden)");
  expect(camera).toContain('if (!video || shown === "blank" || shown === "photo") return;');
  for (const forbidden of [
    "getUserMedia",
    "startCamera",
    "requestLookAround",
    "mediaInputRef",
    "setCameraSource",
  ]) {
    expect(camera).not.toContain(forbidden);
  }

  // Terminal preview never writes/reads or opens a session; it only pings the
  // read-only attach socket.
  const terminal = await readFile(join(repoRoot, "client/src/preview-terminal.tsx"), "utf8");
  for (const forbidden of [
    "terminalWrite",
    "terminalRead",
    "openTerminalSession",
    "terminalAction",
    "TERMINAL_COMMAND_EVENT",
  ]) {
    expect(terminal).not.toContain(forbidden);
  }
  expect(terminal).toContain('{ type: "ping" }');

  // Exact-bare routing stays in place: direct mute is local; prose/questions
  // route Robot.
  expect(classifyLocalInput("mute avatar")).toBe("local");
  expect(classifyLocalInput("unmute the avatar")).toBe("local");
  expect(classifyLocalInput("Create avatar mute stage buttons")).toBe("robot");
  expect(classifyLocalInput("what is the library")).toBe("robot");
});

test("App/PreviewShell wire declarations, host-resolved labels/tokens, and chip_arrangement spots", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const shell = await readFile(join(repoRoot, "client/src/preview-shell.tsx"), "utf8");
  const piece = await readFile(join(repoRoot, "client/src/preview-piece.ts"), "utf8");
  expect(app).toContain('from "./preview-piece"');
  expect(app).toContain("shellLayoutQuery.data?.capabilities.previewShells");
  expect(app).toContain("DEFAULT_PREVIEW_SHELL_DECLARATIONS");
  expect(app).toContain("previewShellDeclarationFor(");
  expect(app).toContain("previewSpotForDeclaration(");
  expect(app).toContain("declaration={terminalPreviewDeclaration}");
  expect(app).toContain("declaration={chatPreviewDeclaration}");
  expect(app).toContain("declaration={cameraPreviewDeclaration}");
  expect(app).toContain("terminalPreviewOpen &&\n          introDone &&\n          terminalPreviewDeclaration");
  expect(app).toContain("chatPreviewOpen &&\n          introDone &&\n          chatPreviewDeclaration");
  expect(app).toContain("cameraPreviewOpen &&\n          introDone &&\n          cameraPreviewDeclaration");

  expect(shell).toContain("PREVIEW_SHELL_LABELS[kind]");
  expect(shell).toContain("HOST_SLOT_CSS_VARS[accentToken]");
  expect(shell).toContain("previewCardWidthForSize(viewport.w, sizeToken)");
  expect(shell).toContain('data-preview-accent={accentToken}');
  expect(shell).toContain('data-preview-size={sizeToken}');
  expect(shell).toContain('data-preview-zone={zone ?? "home"}');
  expect(shell).toContain('data-preview-label-source="host"');
  expect(piece).toContain("PREVIEW_SHELL_DECLARATION_KEYS");
  expect(piece).toContain("normalizePreviewShellDeclaration");
  expect(piece).toContain("reject the entry");
});

test(
  "mock LLM: Robot preview asks stay on the Robot pass and never mutate preview composition/spots",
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
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  narration: "Answered.",
                  voice: "",
                  slots: KEEP,
                  annotations: [],
                  capabilityPlacements: null,
                  overlayWidgetOps: null,
                }),
              },
            },
          ],
        });
      },
    });
    const port = freePort();
    const sidecar = freePort();
    const proc = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        SIDECAR_PORT: String(sidecar),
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
      const res = await fetch(`http://127.0.0.1:${port}/actions`, {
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
          up = (await fetch(`http://127.0.0.1:${port}/health`)).ok;
        } catch {}
        if (!up) await sleep(100);
      }
      expect(up).toBe(true);

      const declarations = [
        { kind: "terminal", surface: "stage", accent: "accent", size: "md", zone: "top-left" },
      ];
      await post("saveShellLayout", {
        capabilities: { previewShells: declarations },
      });
      await post("saveChipArrangement", {
        preview: { terminal: { x: 25, y: 40 } },
      });
      const before = await post("getShellLayout", {});
      const beforeChips = await post("getChipArrangement", {});

      const instruction = "open the chat preview";
      expect(classifyLocalInput(instruction)).toBe("robot");
      const res = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction,
      });
      expect(prompts.some((p) => p.includes(instruction))).toBe(true);
      expect(res.slots).toEqual(KEEP);
      expect(res.capabilityPlacements).toBeNull();
      expect(res.overlayWidgetOps).toBeNull();
      expect("previewShells" in res).toBe(false);
      expect((await post("getShellLayout", {})).capabilities.previewShells).toEqual(
        declarations,
      );
      expect((await post("getShellLayout", {})).avatar.muted).toBe(
        before.avatar.muted,
      );
      expect((await post("getChipArrangement", {})).preview).toEqual(
        beforeChips.preview,
      );
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 40_000 },
);

test(
  "UI Manager preview declaration and chip_arrangement spots round-trip; undeclared kinds do not render",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }
    const port = freePort();
    const sidecar = freePort();
    const proc = Bun.spawn({
      cmd: [process.execPath, "server/src/server.ts"],
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        SIDECAR_PORT: String(sidecar),
        SUPERVISOR_DIR: join(dir, "run"),
        DATABASE_URL: `file:${join(dir, "app.db")}`,
        BLOB_DIR: join(dir, "blobs"),
        SIDECAR_DIR: join(dir, "cartridges"),
        TERMINAL_SERVICE_URL: "",
        BRAIN_URL: "",
        IR_STUB_AGENT: "1",
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    const post = async (action: string, args: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/actions`, {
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
          up = (await fetch(`http://127.0.0.1:${port}/health`)).ok;
        } catch {}
        if (!up) await sleep(100);
      }
      expect(up).toBe(true);

      const initial = await post("getShellLayout", {});
      expect(initial.capabilities.previewShells).toEqual(
        DEFAULT_PREVIEW_SHELL_DECLARATIONS,
      );

      const managerDeclarations: PreviewShellDeclaration[] = [
        { kind: "terminal", surface: "stage", accent: "danger", size: "lg", zone: "top-right" },
        { kind: "chat", surface: "stage", accent: "neutral", size: "md", zone: "top-left" },
        { kind: "camera", surface: "stage", accent: "pin", size: "md", zone: "bottom-right" },
      ];
      const saved = await post("saveShellLayout", {
        capabilities: {
          previewShells: [
            {
              kind: "camera",
              surface: "stage",
              accent: "#ff00ff",
              size: "md",
              zone: "center",
              html: "<style>body{display:none}</style>",
              css: "body{display:none}",
            },
            ...managerDeclarations,
            { kind: "preview.nope", surface: "stage", accent: "accent", size: "md", zone: "home" },
            { ...managerDeclarations[0], accent: "pin" },
          ],
        },
      });
      expect(saved.capabilities.previewShells).toEqual(managerDeclarations);
      expect((await post("getShellLayout", {})).capabilities.previewShells).toEqual(
        managerDeclarations,
      );

      // Spots stay in chip_arrangement with their existing shape.
      const chips = await post("saveChipArrangement", {
        preview: {
          terminal: { x: 11, y: 22 },
          chat: { x: 33, y: 44 },
          camera: { x: 55, y: 66 },
        },
      });
      expect(chips.preview).toEqual({
        terminal: { x: 11, y: 22 },
        chat: { x: 33, y: 44 },
        camera: { x: 55, y: 66 },
      });
      expect((await post("getShellLayout", {})).capabilities.previewShells).toEqual(
        managerDeclarations,
      );

      // Partial saves preserve both the declarations and the spots.
      const partial = await post("saveShellLayout", { canvas: { hidden: true } });
      expect(partial.capabilities.previewShells).toEqual(managerDeclarations);
      expect((await post("getChipArrangement", {})).preview).toEqual(
        chips.preview,
      );

      // Explicitly declaring only terminal removes chat/camera composition;
      // their chip_arrangement spots remain untouched for later re-declaring.
      const onlyTerminal = await post("saveShellLayout", {
        capabilities: { previewShells: [managerDeclarations[0]] },
      });
      expect(onlyTerminal.capabilities.previewShells).toEqual([
        managerDeclarations[0],
      ]);
      expect((await post("getChipArrangement", {})).preview).toEqual(
        chips.preview,
      );

      // Explicit [] clears all preview declarations while spots stay stored.
      const cleared = await post("saveShellLayout", {
        capabilities: { previewShells: [] },
      });
      expect(cleared.capabilities.previewShells).toEqual([]);
      expect((await post("getChipArrangement", {})).preview).toEqual(
        chips.preview,
      );
    } finally {
      proc.kill();
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 40_000 },
);

test("checklist records the preview-shell declaration, fences, and proof", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "### Second composition piece: preview-shell host primitive (uncommitted)",
  );
  expect(doc).toContain(
    "`shell_layout.capabilities.previewShells`",
  );
  expect(doc).toContain(
    "the six existing `preview.<kind>.open` / `preview.<kind>.close` descriptors",
  );
  expect(doc).toContain(
    "`fullscreen` and `move` remain fixed host command-table actions",
  );
  expect(doc).toContain(
    "camera preview stays feed-only via `cameraPreviewStatus`",
  );
  expect(doc).toContain(
    "Direct same-origin `/actions` bypass from authored JS remains the later isolation item",
  );
});