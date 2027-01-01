// Transcript host primitive (chromePieces slice 1, uncommitted):
// - closed five-field declaration: kind=transcript, surface=shell,
//   accent in {accent,pin,danger,neutral}, size in {md,lg}, zone=home only;
// - strict normalizer rejects extra keys/html/css/hex/unknown/duplicate;
// - missing legacy defaults to transcript/accent/md/home;
// - shell_layout persists declarations, chat.transcriptHidden persists
//   visibility, chatLog stays session-only (12 cap), entry actions stay host;
// - Robot layout order carries strict chromePieces and automatic passes drop it;
// - input bar, chat page, descriptors, exact-bare routing and layering stay
//   unchanged.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHROME_PIECE_ACCENTS,
  CHROME_PIECE_KINDS,
  CHROME_PIECE_MAX_HEIGHT,
  CHROME_PIECE_SIZES,
  CHROME_PIECE_SURFACES,
  CHROME_PIECE_ZONES,
  DEFAULT_CHROME_PIECE_DECLARATIONS,
  DEFAULT_INPUTBAR_DECLARATION,
  DEFAULT_TRANSCRIPT_DECLARATION,
  chromePieceDeclarationFor,
  normalizeChromePieceDeclaration,
  normalizeChromePieceDeclarations,
} from "../client/src/chrome-piece";
import {
  SHELL_LAYOUT_DEFAULTS,
  cleanLayoutOrder,
  normalizeShellLayout,
} from "../server/src/actions/shell";
import { classifyLocalInput } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/chrome-piece-test-";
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

test("chrome piece constants and strict normalizer: transcript+inputbar/shell/tokens only", () => {
  expect(CHROME_PIECE_KINDS).toEqual(["transcript", "inputbar"]);
  expect(CHROME_PIECE_SURFACES).toEqual(["shell"]);
  expect(CHROME_PIECE_ACCENTS).toEqual([
    "accent",
    "pin",
    "danger",
    "neutral",
  ]);
  expect(CHROME_PIECE_SIZES).toEqual(["md", "lg"]);
  expect(CHROME_PIECE_ZONES).toEqual(["home"]);
  expect(CHROME_PIECE_MAX_HEIGHT).toEqual({ md: "11rem", lg: "16rem" });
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
  expect(DEFAULT_TRANSCRIPT_DECLARATION).toEqual({
    kind: "transcript",
    surface: "shell",
    accent: "accent",
    size: "md",
    zone: "home",
  });

  expect(normalizeChromePieceDeclaration(DEFAULT_TRANSCRIPT_DECLARATION)).toEqual(
    DEFAULT_TRANSCRIPT_DECLARATION,
  );
  expect(
    normalizeChromePieceDeclaration({
      kind: "transcript",
      surface: "shell",
      accent: "pin",
      size: "lg",
      zone: "home",
    }),
  ).toEqual({
    kind: "transcript",
    surface: "shell",
    accent: "pin",
    size: "lg",
    zone: "home",
  });
  // Missing legacy fields default to transcript/accent/md/home.
  expect(normalizeChromePieceDeclaration({})).toEqual(
    DEFAULT_TRANSCRIPT_DECLARATION,
  );
  expect(normalizeChromePieceDeclaration({ kind: "transcript" })).toEqual(
    DEFAULT_TRANSCRIPT_DECLARATION,
  );
  expect(normalizeChromePieceDeclaration({ kind: "inputbar" })).toEqual(
    DEFAULT_INPUTBAR_DECLARATION,
  );
  expect(
    normalizeChromePieceDeclaration({
      kind: "inputbar",
      surface: "shell",
      accent: "pin",
      size: "lg",
      zone: "home",
    }),
  ).toEqual({
    kind: "inputbar",
    surface: "shell",
    accent: "pin",
    size: "lg",
    zone: "home",
  });

  for (const bad of [
    null,
    "transcript",
    [],
    { kind: "unknown" },
    { surface: "stage" },
    { surface: "canvas" },
    { accent: "#ff00ff" },
    { accent: "purple" },
    { size: "sm" },
    { size: 44 },
    { size: "320px" },
    { zone: "top-left" },
    { zone: "center" },
    { label: "My transcript" },
    { text: "Hello" },
    { html: "<div>fake</div>" },
    { css: "color:red" },
    { js: "alert(1)" },
    { style: "color:red" },
    { color: "#ff00ff" },
    { x: 1, y: 2 },
    { extra: true },
  ]) {
    expect(normalizeChromePieceDeclaration(bad), JSON.stringify(bad)).toBeNull();
  }
});

test("declaration list rejects invalid/duplicate kinds and keeps the first valid transcript", () => {
  expect(
    normalizeChromePieceDeclarations([
      {
        kind: "transcript",
        surface: "shell",
        accent: "pin",
        size: "lg",
        zone: "home",
      },
      {
        kind: "transcript",
        surface: "shell",
        accent: "danger",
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
      {
        kind: "transcript",
        surface: "shell",
        accent: "#ff00ff",
        size: "md",
        zone: "home",
        html: "<style>body{display:none}</style>",
      },
    ]),
  ).toEqual([
    {
      kind: "transcript",
      surface: "shell",
      accent: "pin",
      size: "lg",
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
  expect(normalizeChromePieceDeclarations([])).toEqual([
    DEFAULT_TRANSCRIPT_DECLARATION,
    DEFAULT_INPUTBAR_DECLARATION,
  ]);
  expect(normalizeChromePieceDeclarations("garbage")).toEqual([
    DEFAULT_TRANSCRIPT_DECLARATION,
    DEFAULT_INPUTBAR_DECLARATION,
  ]);
  expect(
    normalizeChromePieceDeclarations([
      { kind: "transcript", css: "body{display:none}" },
    ]),
  ).toEqual([DEFAULT_TRANSCRIPT_DECLARATION, DEFAULT_INPUTBAR_DECLARATION]);
  expect(
    chromePieceDeclarationFor(DEFAULT_CHROME_PIECE_DECLARATIONS, "transcript"),
  ).toEqual(DEFAULT_TRANSCRIPT_DECLARATION);
});

test("shell layout defaults and normalization keep transcriptHidden separate from chrome declarations", () => {
  expect(SHELL_LAYOUT_DEFAULTS.capabilities.chromePieces).toEqual([
    ...DEFAULT_CHROME_PIECE_DECLARATIONS,
  ]);
  const initial = normalizeShellLayout(null);
  expect(initial.capabilities.chromePieces).toEqual([
    ...DEFAULT_CHROME_PIECE_DECLARATIONS,
  ]);
  expect(initial.chat.transcriptHidden).toBe(true);

  const custom = normalizeShellLayout({
    chat: { transcriptHidden: false },
    capabilities: {
      chromePieces: [
        {
          kind: "transcript",
          surface: "shell",
          accent: "pin",
          size: "lg",
          zone: "home",
        },
      ],
    },
  });
  expect(custom.chat.transcriptHidden).toBe(false);
  expect(custom.capabilities.chromePieces).toEqual([
    {
      kind: "transcript",
      surface: "shell",
      accent: "pin",
      size: "lg",
      zone: "home",
    },
    DEFAULT_INPUTBAR_DECLARATION,
  ]);

  // Malicious/invalid extras are rejected, not stripped into a usable entry.
  const rejected = normalizeShellLayout({
    capabilities: {
      chromePieces: [
        {
          kind: "transcript",
          surface: "shell",
          accent: "danger",
          size: "md",
          zone: "home",
          html: "<style>[data-chrome-piece]{display:none}</style>",
          css: "body{display:none}",
          color: "#ff00ff",
          label: "Fake",
        },
        {
          kind: "inputbar",
          surface: "shell",
          accent: "accent",
          size: "md",
          zone: "home",
        },
      ],
    },
  });
  expect(rejected.capabilities.chromePieces).toEqual([
    DEFAULT_TRANSCRIPT_DECLARATION,
    DEFAULT_INPUTBAR_DECLARATION,
  ]);
  expect(rejected.chat.transcriptHidden).toBe(true);
  expect(
    normalizeShellLayout({ capabilities: { chromePieces: [] } }).capabilities
      .chromePieces,
  ).toEqual([DEFAULT_TRANSCRIPT_DECLARATION, DEFAULT_INPUTBAR_DECLARATION]);
});

test("Robot layout order carries strict chromePieces and drops invalid entries", () => {
  const cleaned = cleanLayoutOrder({
    chat: { transcriptHidden: false },
    chromePieces: [
      {
        kind: "transcript",
        surface: "shell",
        accent: "danger",
        size: "lg",
        zone: "home",
      },
      {
        kind: "transcript",
        surface: "shell",
        accent: "#ff00ff",
        size: "md",
        zone: "home",
        html: "<div>nope</div>",
      },
    ],
  });
  expect(cleaned).toEqual({
    chat: { transcriptHidden: false },
    chromePieces: [
      {
        kind: "transcript",
        surface: "shell",
        accent: "danger",
        size: "lg",
        zone: "home",
      },
    ],
  });
  expect(
    cleanLayoutOrder({ chromePieces: [{ kind: "transcript", css: "x" }] }),
  ).toBeNull();
  expect(cleanLayoutOrder({ chromePieces: [] })).toBeNull();
  expect(
    cleanLayoutOrder({
      chat: { transcriptHidden: false },
      chromePieces: [{ kind: "transcript", css: "x" }],
    }),
  ).toEqual({ chat: { transcriptHidden: false } });
  expect(cleanLayoutOrder({})).toBeNull();
  expect(cleanLayoutOrder(null)).toBeNull();
});

test("App renders the transcript primitive from declaration tokens and keeps actions host-owned", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const shell = await readFile(
    join(repoRoot, "server/src/actions/shell.ts"),
    "utf8",
  );
  expect(app).toContain("DEFAULT_CHROME_PIECE_DECLARATIONS");
  expect(app).toContain("chromePieceDeclarationFor(");
  expect(app).toContain("CHROME_PIECE_MAX_HEIGHT");
  expect(app).toContain("HOST_SLOT_CSS_VARS[transcriptDeclaration.accent]");
  expect(app).toContain("{transcriptDeclaration && chatLog.length > 0 && !fullyMinimized && (");
  expect(app).toContain('data-chrome-piece="transcript"');
  expect(app).toContain("data-chrome-piece-surface={transcriptDeclaration.surface}");
  expect(app).toContain("data-chrome-piece-accent={transcriptDeclaration.accent}");
  expect(app).toContain("data-chrome-piece-size={transcriptDeclaration.size}");
  expect(app).toContain("data-chrome-piece-zone={transcriptDeclaration.zone}");
  expect(app).toContain("style={{ maxHeight: transcriptMaxHeight }}");
  expect(app).toContain('"--chrome-accent": transcriptAccentVar');
  // Entry status/sources/retry/listen remain host-rendered and host-wired.
  expect(app).toContain("onClick={() => retryChatEntry(entry)}");
  expect(app).toContain('speakVoice(`${entry.label ?? ""}. ${entry.answer ?? ""}`)');
  expect(app).toContain("<AnswerSources sources={entry.sources} />");
  expect(app).toContain('entry.status === "pending"');
  expect(app).toContain('entry.status === "answered"');
  expect(app).toContain('entry.status === "failed"');

  // Input bar host primitive: declaration tokens, legacy tint override,
  // transparent background, and host-owned text/send/menu/voice behavior.
  expect(app).toContain('chromePieceDeclarationFor(chromePieces, "inputbar")');
  expect(app).toContain("DEFAULT_INPUTBAR_DECLARATION");
  expect(app).toContain('"data-chrome-piece": "inputbar"');
  expect(app).toContain("{...inputBarChromeAttrs}");
  expect(app).toContain("inputBarWidthFor(inputBarViewport.w, inputBarDeclaration.size)");
  expect(app).toContain("HOST_SLOT_COLOR_HEX[inputBarDeclaration.accent]");
  expect(app).toContain("inputBarAccentStyle(inputBarColorHex)");
  expect(app).not.toContain("backgroundColor: inputBarColorHex");
  expect(app).toContain('id="chat-question"');
  expect(app).toContain("<form");
  expect(app).toContain('aria-label="Send question or command"');
  expect(app).toContain('"Listening… say a command"');
  expect(app).toContain('aria-label="Show input bar"');
  // Chat page stays separate.
  expect(app).toContain('id="page-chat-input"');
  expect(app).toContain("sendPageChat(");
  // Exact-bare routing unchanged.
  expect(classifyLocalInput("mute avatar")).toBe("local");
  expect(classifyLocalInput("show transcript")).toBe("robot");
  expect(classifyLocalInput("hide input bar")).toBe("robot");
  expect(shell).toContain("chromePieces: z.array(chromePieceDeclarationSchema)");
  expect(shell).toContain('chromePieces: z.array(z.unknown()).max(2).optional()');
});

test(
  "mock LLM: Robot layout chromePieces lands in shell_layout and automatic draw drops layout",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }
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
        const isPlace = prompt.includes("You are the Interface Robot");
        // Both instructed place and automatic draw get a layout chrome order;
        // only the instructed pass is allowed to keep it.
        const layout = {
          chromePieces: [
            {
              kind: "transcript",
              surface: "shell",
              accent: "danger",
              size: "lg",
              zone: "home",
            },
            {
              kind: "transcript",
              surface: "shell",
              accent: "#ff00ff",
              size: "md",
              zone: "home",
              html: "<style>body{display:none}</style>",
            },
          ],
        };
        const reply: Record<string, unknown> = {
          narration: "Ordered.",
          voice: "",
          slots: KEEP,
          annotations: [],
          ...(isPlace ? { layout } : { layout }),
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

      // Instructed place: strict chromePieces lands on the layout order.
      const placed = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "CHROME ORDER",
      });
      expect(placed.layout?.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "danger",
          size: "lg",
          zone: "home",
        },
      ]);
      expect(JSON.stringify(placed.layout)).not.toContain("html");
      expect(JSON.stringify(placed.layout)).not.toContain("#ff00ff");

      // Automatic drawFrame (no instruction) drops the whole layout order.
      const auto = await post("drawFrame", {
        imageBase64: Buffer.from("x".repeat(200)).toString("base64"),
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
      });
      expect(auto.layout).toBeNull();

      // UI Manager save round-trip: valid declaration persists, invalid
      // extras are dropped, unrelated partial saves preserve it.
      const saved = await post("saveShellLayout", {
        capabilities: {
          chromePieces: [
            {
              kind: "transcript",
              surface: "shell",
              accent: "pin",
              size: "lg",
              zone: "home",
            },
            {
              kind: "transcript",
              surface: "shell",
              accent: "#ff00ff",
              size: "md",
              zone: "home",
              html: "<style>body{display:none}</style>",
              color: "#ff00ff",
              label: "Fake",
            },
          ],
        },
      });
      expect(saved.capabilities.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "pin",
          size: "lg",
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
      const partial = await post("saveShellLayout", { canvas: { hidden: true } });
      expect(partial.capabilities.chromePieces).toEqual(
        saved.capabilities.chromePieces,
      );
      const readBack = await post("getShellLayout", {});
      expect(readBack.capabilities.chromePieces).toEqual(
        saved.capabilities.chromePieces,
      );
      expect(readBack.chat.transcriptHidden).toBe(true);

      // Empty and invalid-only declarations normalize back to the default
      // transcript piece; the core piece is not deletable.
      const emptySaved = await post("saveShellLayout", {
        capabilities: { chromePieces: [] },
      });
      expect(emptySaved.capabilities.chromePieces).toEqual([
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
      const invalidSaved = await post("saveShellLayout", {
        capabilities: {
          chromePieces: [
            {
              kind: "transcript",
              surface: "shell",
              accent: "#ff00ff",
              size: "md",
              zone: "home",
              html: "<style>body{display:none}</style>",
            },
            {
              kind: "inputbar",
              surface: "shell",
              accent: "accent",
              size: "md",
              zone: "home",
            },
          ],
        },
      });
      expect(invalidSaved.capabilities.chromePieces).toEqual([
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
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 50_000 },
);