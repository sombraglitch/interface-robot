// Input-bar host primitive (chromePieces slice 2, uncommitted):
// - same closed five-field declaration: kind=inputbar, surface=shell,
//   accent in {accent,pin,danger,neutral}, size in {md,lg}, zone=home;
// - both transcript and inputbar are mandatory: missing/empty/invalid-only/
//   duplicate declarations normalize to both defaults, and a declaration can
//   never remove the input bar;
// - host owns text/send/voice/routing/focus/keyboard/menu behavior; legacy
//   chip_arrangement spot/tint, transparent background, drag and recolor stay;
// - Robot layout.chromePieces carries inputbar too, with guide/current-state
//   injection and honest no-order narration.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHROME_PIECE_KINDS,
  DEFAULT_CHROME_PIECE_DECLARATIONS,
  DEFAULT_INPUTBAR_DECLARATION,
  DEFAULT_TRANSCRIPT_DECLARATION,
  INPUTBAR_CHROME_NO_ORDER_LINE,
  TRANSCRIPT_CHROME_GUIDE,
  inputBarChromeActionRequest,
  inputBarChromeRelevant,
  inputBarTintToAccent,
  chromePieceRelevant,
  chromePiecePromptLines,
  normalizeChromePieceDeclaration,
  normalizeChromePieceDeclarations,
  requestedChromeKinds,
} from "../client/src/chrome-piece";
import { inputBarWidthFor } from "../client/src/preview-drag";
import { BUILTIN_CAPABILITY_SPECS } from "../client/src/capability-catalog";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/inputbar-chrome-piece-test-";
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

const inputPinLg = {
  kind: "inputbar" as const,
  surface: "shell" as const,
  accent: "pin" as const,
  size: "lg" as const,
  zone: "home" as const,
};
const transcriptDangerLg = {
  kind: "transcript" as const,
  surface: "shell" as const,
  accent: "danger" as const,
  size: "lg" as const,
  zone: "home" as const,
};

test("inputbar declaration normalizes the same closed five-field token contract", () => {
  expect(CHROME_PIECE_KINDS).toEqual(["transcript", "inputbar"]);
  expect(DEFAULT_CHROME_PIECE_DECLARATIONS).toEqual([
    DEFAULT_TRANSCRIPT_DECLARATION,
    DEFAULT_INPUTBAR_DECLARATION,
  ]);
  expect(DEFAULT_INPUTBAR_DECLARATION).toEqual({
    kind: "inputbar",
    surface: "shell",
    accent: "accent",
    size: "md",
    zone: "home",
  });
  expect(normalizeChromePieceDeclaration({ kind: "inputbar" })).toEqual(
    DEFAULT_INPUTBAR_DECLARATION,
  );
  expect(normalizeChromePieceDeclaration(inputPinLg)).toEqual(inputPinLg);

  for (const bad of [
    { ...inputPinLg, html: "<div>fake</div>" },
    { ...inputPinLg, css: "background:red" },
    { ...inputPinLg, js: "alert(1)" },
    { ...inputPinLg, style: "color:red" },
    { ...inputPinLg, color: "#ff00ff" },
    { ...inputPinLg, accent: "#ff00ff" },
    { ...inputPinLg, accent: "purple" },
    { ...inputPinLg, size: "sm" },
    { ...inputPinLg, size: "320px" },
    { ...inputPinLg, zone: "top-left" },
    { ...inputPinLg, surface: "stage" },
    { ...inputPinLg, label: "My input bar" },
    { ...inputPinLg, text: "Type here" },
    { ...inputPinLg, x: 1, y: 2 },
    { ...inputPinLg, extra: true },
    { kind: "unknown", surface: "shell", accent: "accent", size: "md", zone: "home" },
  ]) {
    expect(normalizeChromePieceDeclaration(bad), JSON.stringify(bad)).toBeNull();
  }
});

test("both chrome pieces are mandatory: missing/empty/invalid-only/duplicate normalize to defaults and first valid per kind", () => {
  const bothDefaults = [
    DEFAULT_TRANSCRIPT_DECLARATION,
    DEFAULT_INPUTBAR_DECLARATION,
  ];
  expect(normalizeChromePieceDeclarations([])).toEqual(bothDefaults);
  expect(normalizeChromePieceDeclarations("garbage")).toEqual(bothDefaults);
  expect(
    normalizeChromePieceDeclarations([
      { kind: "inputbar", html: "<style>body{display:none}</style>" },
      { kind: "transcript", accent: "#ff00ff" },
    ]),
  ).toEqual(bothDefaults);
  // One declared kind still fills the other mandatory kind with its default.
  expect(normalizeChromePieceDeclarations([inputPinLg])).toEqual([
    DEFAULT_TRANSCRIPT_DECLARATION,
    inputPinLg,
  ]);
  expect(normalizeChromePieceDeclarations([transcriptDangerLg])).toEqual([
    transcriptDangerLg,
    DEFAULT_INPUTBAR_DECLARATION,
  ]);
  // Duplicate kind: first valid declaration wins.
  expect(
    normalizeChromePieceDeclarations([
      inputPinLg,
      { ...inputPinLg, accent: "danger", size: "md" },
      transcriptDangerLg,
    ]),
  ).toEqual([transcriptDangerLg, inputPinLg]);
});

test("inputbar guidance predicates, exact shape, and mandatory wording", () => {
  for (const phrase of [
    "make input bar large/pin accent",
    "Declare input bar chrome piece size lg accent pin, no canvas card",
    "make the input bar wider",
    "set input bar accent to danger",
  ]) {
    expect(inputBarChromeRelevant(phrase), phrase).toBe(true);
    expect(inputBarChromeActionRequest(phrase), phrase).toBe(true);
    expect(chromePieceRelevant(phrase), phrase).toBe(true);
  }
  for (const phrase of [
    "what size is the input bar?",
    "how do I move the input bar",
    "is the input bar hidden?",
    "",
  ]) {
    expect(inputBarChromeActionRequest(phrase), phrase).toBe(false);
  }
  expect(requestedChromeKinds("make input bar large/pin accent")).toEqual([
    "inputbar",
  ]);
  expect(
    requestedChromeKinds(
      "make transcript large and input bar small",
    ),
  ).toEqual(["transcript", "inputbar"]);
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "INPUT BAR CHROME PIECE (host-rendered REAL input bar):",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "the input bar is mandatory and cannot be removed.",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "`size:'md'` is the current width (560px, max 92vw) and `size:'lg'` is wider (680px, max 96vw)",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "`pin` is the amber/orange accent token, NOT a pinned position",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "NEVER build a canvas card or lookalike for the input bar.",
  );
  const lines = chromePiecePromptLines([
    DEFAULT_TRANSCRIPT_DECLARATION,
    inputPinLg,
  ]).join("\n");
  expect(lines).toContain(
    "CURRENT TRANSCRIPT CHROME DECLARATION (host truth, exact five fields): transcript · surface=shell · accent=accent · size=md · zone=home",
  );
  expect(lines).toContain(
    "CURRENT INPUT BAR CHROME DECLARATION (host truth, exact five fields): inputbar · surface=shell · accent=pin · size=lg · zone=home",
  );
  expect(INPUTBAR_CHROME_NO_ORDER_LINE).toContain("input bar declaration");
  expect(INPUTBAR_CHROME_NO_ORDER_LINE).toContain("mandatory");
  expect(INPUTBAR_CHROME_NO_ORDER_LINE).toContain("never a canvas card");
});

test("inputbar width token keeps md = 560/92vw and adds lg = 680/96vw", () => {
  expect(inputBarWidthFor(390)).toBeCloseTo(Math.min(560, 390 * 0.92), 5);
  expect(inputBarWidthFor(390, "md")).toBeCloseTo(390 * 0.92, 5);
  expect(inputBarWidthFor(390, "lg")).toBeCloseTo(390 * 0.96, 5);
  expect(inputBarWidthFor(1280, "md")).toBe(560);
  expect(inputBarWidthFor(1280, "lg")).toBe(680);
  // Legacy recolor names map onto the closed semantic accent tokens.
  expect(inputBarTintToAccent("default")).toBe("accent");
  expect(inputBarTintToAccent("green")).toBe("accent");
  expect(inputBarTintToAccent("amber")).toBe("pin");
  expect(inputBarTintToAccent("pink")).toBe("danger");
  expect(inputBarTintToAccent("blue")).toBe("neutral");
});

test("App renders the inputbar primitive from declaration tokens with declaration accent precedence", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('chromePieceDeclarationFor(chromePieces, "inputbar")');
  expect(app).toContain("DEFAULT_INPUTBAR_DECLARATION");
  expect(app).toContain('"data-chrome-piece": "inputbar"');
  expect(app).toContain("inputBarWidthFor(inputBarViewport.w, inputBarDeclaration.size)");
  expect(app).toContain("HOST_SLOT_COLOR_HEX[inputBarDeclaration.accent]");
  expect(app).toContain("inputBarAccentStyle(inputBarColorHex)");
  expect(app).not.toContain("backgroundColor: inputBarColorHex");
  expect(app).toContain(
    "const inputBarColorHex = HOST_SLOT_COLOR_HEX[inputBarDeclaration.accent];",
  );
  expect(app).not.toContain("inputBarLegacyColorHex");
  expect(app).toContain("recolorInputBarDeclarationRef.current(name);");
  expect(app).toContain("inputBarTintToAccent(tint)");
  expect(app).toContain(
    "saveChipArrangementMutateRef.current({ inputBar: { color: null } });",
  );
  expect(app).toContain('id="chat-question"');
  expect(app).toContain('aria-label="Send question or command"');
  expect(app).toContain('aria-label="Show input bar"');
  expect(app).toContain('"Listening… say a command"');
  expect(app).toContain('runCommand(question, false)');
  expect(app).toContain('runCommand(finalText, true)');
  expect(app).toContain("onInputBarGripDown");
  expect(app).toContain("CHIP_SPOT_PRESETS");
  expect(app).toContain("saveChipArrangementMutateRef.current({ inputBar: patch })");
  // Hiding remains session/descriptor state, not declaration removal.
  expect(app).toContain("{!inputBarHidden && (");
  expect(app).toContain("{inputBarHidden && (");
  const hide = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "inputbar.hide")!;
  const show = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "inputbar.show")!;
  expect(hide.ledger).toEqual({
    table: "session",
    key: "inputBarHidden",
    persisted: false,
  });
  expect(show.ledger).toEqual({
    table: "session",
    key: "inputBarHidden",
    persisted: false,
  });
  expect(hide.permission.avatarSubset).toBe(true);
  expect(show.permission.avatarSubset).toBe(true);
});

test(
  "mock LLM: inputbar declaration reaches Robot with guidance; valid order lands and no-order is honest",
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
          ?
(content as Array<{ type?: string; text?: string }>)
          : [];
        const prompt =
          parts.find((p) => p?.type === "text")?.text ??
          (typeof content === "string" ?
content : "");
        prompts.push(prompt);
        const isRobot = prompt.includes("CONNECTED SLOT BUTTONS");
        let reply: Record<string, unknown> = {
          narration: "Okay.",
          voice: "",
          slots: KEEP,
          annotations: [],
        };
        if (
          isRobot &&
          prompt.includes(
            'The user just asked you to put something on their screen: "make input bar large/pin accent"',
          )
        ) {
          reply = {
            narration: "Declared input bar large pin.",
            voice: "",
            slots: KEEP,
            annotations: [],
            layout: {
              chromePieces: [
                {
                  kind: "inputbar",
                  surface: "shell",
                  accent: "pin",
                  size: "lg",
                  zone: "home",
                },
              ],
            },
          };
        } else if (
          isRobot &&
          prompt.includes(
            'The user just asked you to put something on their screen: "make input bar medium accent neutral"',
          )
        ) {
          reply = {
            narration: "Done — input bar is now medium and neutral.",
            voice: "The input bar changed.",
            slots: {
              html: {
                mode: "replace",
                find: "",
                code: '<div class="fake-inputbar"><button data-capability="inputbar.hide">FAKE</button></div>',
              },
              css: { mode: "replace", find: "", code: ".fake-inputbar{padding:4px}" },
              js: { mode: "keep", find: "", code: "" },
            },
            annotations: [],
            layout: null,
          };
        }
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
      const initial = await post("getShellLayout", {});
      expect(initial.capabilities.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
        {
          kind: "inputbar",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
      ]);

      // Saving only one declaration still returns both mandatory kinds.
      const onlyInput = await post("saveShellLayout", {
        capabilities: { chromePieces: [inputPinLg] },
      });
      expect(onlyInput.capabilities.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
        inputPinLg,
      ]);
      const empty = await post("saveShellLayout", {
        capabilities: { chromePieces: [] },
      });
      expect(empty.capabilities.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
        {
          kind: "inputbar",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
      ]);
      // Malicious inputbar declaration dropped; transcript fallback stays.
      const invalid = await post("saveShellLayout", {
        capabilities: {
          chromePieces: [
            {
              kind: "transcript",
              surface: "shell",
              accent: "danger",
              size: "lg",
              zone: "home",
            },
            {
              kind: "inputbar",
              surface: "shell",
              accent: "#ff00ff",
              size: "lg",
              zone: "home",
              html: "<style>body{display:none}</style>",
              color: "#ff00ff",
              label: "Fake",
            },
          ],
        },
      });
      expect(invalid.capabilities.chromePieces).toEqual([
        transcriptDangerLg,
        {
          kind: "inputbar",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
      ]);

      // Valid Robot order for inputbar.
      const placed = await place("make input bar large/pin accent");
      const placedPrompt =
        prompts.find((p) =>
          p.includes('"make input bar large/pin accent"'),
        ) ?? "";
      expect(placedPrompt).toContain("INPUT BAR CHROME PIECE (host-rendered REAL input bar):");
      expect(placedPrompt).toContain("the input bar is mandatory and cannot be removed.");
      expect(placedPrompt).toContain(
        "CURRENT INPUT BAR CHROME DECLARATION (host truth, exact five fields): inputbar · surface=shell · accent=accent · size=md · zone=home",
      );
      expect(placedPrompt).toContain("NEVER build a canvas card or lookalike for the input bar.");
      expect(placed.layout?.chromePieces).toEqual([inputPinLg]);
      expect(placed.narration).toBe("Declared input bar large pin.");

      // Save that valid order, then verify a bad no-order inputbar reply
      // cannot substitute a canvas card or overwrite the declaration.
      await post("saveShellLayout", {
        capabilities: { chromePieces: placed.layout.chromePieces },
      });
      const noOrder = await place("make input bar medium accent neutral");
      expect(noOrder.slots).toEqual(KEEP);
      expect(noOrder.layout).toBeNull();
      expect(noOrder.narration).toBe(INPUTBAR_CHROME_NO_ORDER_LINE);
      expect(noOrder.voice).toBe(INPUTBAR_CHROME_NO_ORDER_LINE);
      expect(noOrder.slotNotes.join(" ")).toContain("transcript/input bar chrome");
      const after = await post("getShellLayout", {});
      expect(after.capabilities.chromePieces).toContainEqual(inputPinLg);
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 60_000 },
);
