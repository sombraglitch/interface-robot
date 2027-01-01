// Transcript chromePieces Robot guidance/discoverability fix (uncommitted):
// - relevant transcript size/accent/declare/chrome-piece asks inject the exact
//   layout.chromePieces shape, token meanings (pin = amber accent token, not a
//   pinned position; zone home only), and the current stored declaration;
// - the Robot prompt prefers the declaration over a canvas card;
// - a no-order reply drops canvas/widget substitutions and narrates honestly;
// - a valid layout.chromePieces order lands and applies through shell_layout;
// - strict normalizer/empty-default, host-owned entry actions, input bar,
//   chat page, exact-bare routing, and counts stay unchanged.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_TRANSCRIPT_DECLARATION,
  TRANSCRIPT_CHROME_GUIDE,
  TRANSCRIPT_CHROME_NO_ORDER_LINE,
  chromePiecePromptLines,
  transcriptChromeActionRequest,
  chromePieceRelevant,
} from "../client/src/chrome-piece";
import { classifyLocalInput } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/transcript-chrome-guidance-test-";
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

test("chrome-piece relevance/action predicates cover both live phrases and not questions", () => {
  for (const phrase of [
    "make transcript large/pin accent",
    "Declare transcript chrome piece size lg accent pin, no canvas card",
    "make the transcript taller",
    "set transcript accent to danger",
    "declare a chrome piece",
    "what is the transcript accent?",
  ]) {
    expect(chromePieceRelevant(phrase), phrase).toBe(true);
  }
  for (const phrase of [
    "make a card",
    "make the timer large",
    "what is 2 + 2?",
    "",
  ]) {
    expect(chromePieceRelevant(phrase), phrase).toBe(false);
  }

  for (const phrase of [
    "make transcript large/pin accent",
    "Declare transcript chrome piece size lg accent pin, no canvas card",
    "make transcript lg with pin accent",
    "declare the transcript chrome piece",
  ]) {
    expect(transcriptChromeActionRequest(phrase), phrase).toBe(true);
  }
  for (const phrase of [
    "what size is the transcript?",
    "how do I make transcript large?",
    "does transcript have a pin accent?",
    "what is the transcript accent",
    "transcript?",
    "make a timer large",
  ]) {
    expect(transcriptChromeActionRequest(phrase), phrase).toBe(false);
  }
});

test("chrome prompt lines teach exact shape, token meanings, current state, and honest narration", () => {
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "`chromePieces: [{ kind:'transcript', surface:'shell', accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }]`",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "`pin`=theme amber/orange accent token (NOT a pinned position)",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "`zone:'home'` only (docked above the input bar; there are no other positions)",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "DO NOT build a canvas card, HTML/CSS/JS lookalike, or transcript.toggle button",
  );
  expect(TRANSCRIPT_CHROME_GUIDE).toContain(
    "Never claim the transcript was declared or changed unless you actually returned a valid `layout.chromePieces` order",
  );
  expect(TRANSCRIPT_CHROME_NO_ORDER_LINE).toContain("nothing changed");
  expect(TRANSCRIPT_CHROME_NO_ORDER_LINE).toContain("never a canvas card");

  const custom = [
    {
      kind: "transcript" as const,
      surface: "shell" as const,
      accent: "danger" as const,
      size: "md" as const,
      zone: "home" as const,
    },
  ];
  const lines = chromePiecePromptLines(custom).join("\n");
  expect(lines).toContain(
    "CURRENT TRANSCRIPT CHROME DECLARATION (host truth, exact five fields): transcript · surface=shell · accent=danger · size=md · zone=home",
  );
  expect(chromePiecePromptLines(null).join("\n")).toContain(
    `accent=${DEFAULT_TRANSCRIPT_DECLARATION.accent} · size=${DEFAULT_TRANSCRIPT_DECLARATION.size} · zone=${DEFAULT_TRANSCRIPT_DECLARATION.zone}`,
  );
});

test("source pins: both passes inject guide/state and enforce the no-order guard", async () => {
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  expect(canvas.match(/chromePiecePromptLines\(/g)?.length).toBe(2);
  expect(canvas.match(/chromePieceRelevant\(/g)?.length).toBe(2);
  expect(canvas.match(/chromePieceGuard\(\{/g)?.length).toBe(2);
  expect(canvas).toContain(
    "...chromePrompt,",
  );
  expect(canvas).toContain(
    "const candidateLayout = args.instruction",
  );
  expect(canvas).toContain(
    "userOnlyGuard.blockSlots || chromeGuard.dropSlots",
  );
  expect(canvas).toContain("chromeGuard.dropWidgets");
  expect(canvas).toContain("layout: candidateLayout,");
  // Exact-bare routing is unchanged by this guidance slice.
  expect(classifyLocalInput("mute avatar")).toBe("local");
  expect(classifyLocalInput("show transcript")).toBe("robot");
  expect(classifyLocalInput("make transcript large/pin accent")).toBe("robot");
});

test(
  "mock LLM: both live phrases reach the Robot with guide/state; no-order reply is blocked and honest",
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
            'The user just asked you to put something on their screen: "make transcript large/pin accent"',
          )
        ) {
          // Deliberately wrong surface: paper card in slots, no layout order,
          // false success narration.
reply = {
            narration: "Done — I made the transcript large with a pin accent.",
            voice: "The transcript is now large and pink.",
            slots: {
              html: {
                mode: "replace",
                find: "",
                code: '<div class="fake-transcript"><button data-capability="transcript.toggle">Transcript</button></div>',
              },
              css: { mode: "replace", find: "", code: ".fake-transcript{padding:8px}" },
              js: { mode: "keep", find: "", code: "" },
            },
            annotations: [],
            layout: null,
          };
        } else if (
          isRobot &&
          prompt.includes(
            'The user just asked you to put something on their screen: "Declare transcript chrome piece size lg accent pin, no canvas card"',
          )
        ) {
          reply = {
            narration: "Declared the transcript as size lg with a pin accent on the stage.",
            voice: "",
            slots: KEEP,
            annotations: [],
            layout: {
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
          };
        } else if (
          isRobot &&
          prompt.includes(
            'The user just asked you to put something on their screen: "what size is the transcript?"',
          )
        ) {
          reply = {
            narration: "The transcript is currently md size with a danger accent.",
            voice: "",
            slots: KEEP,
            annotations: [],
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

      // Seed a non-default stored declaration so the prompt's current-state
      // line is distinguishable from defaults.
await post("saveShellLayout", {
        capabilities: {
          chromePieces: [
            {
              kind: "transcript",
              surface: "shell",
              accent: "danger",
              size: "md",
              zone: "home",
            },
          ],
        },
      });

      // ---- Live phrase 1: Robot authors a canvas card with no layout order ----
      const first = await place("make transcript large/pin accent");
      const firstPrompt = prompts.find((p) =>
        p.includes('"make transcript large/pin accent"'),
      ) ?? "";
      expect(firstPrompt).toContain("CONNECTED SLOT BUTTONS");
      expect(firstPrompt).toContain("TRANSCRIPT CHROME PIECE (host-rendered REAL transcript):");
      expect(firstPrompt).toContain("`pin`=theme amber/orange accent token (NOT a pinned position)");
      expect(firstPrompt).toContain("`zone:'home'` only");
      expect(firstPrompt).toContain("DO NOT build a canvas card");
      expect(firstPrompt).toContain(
        "CURRENT TRANSCRIPT CHROME DECLARATION (host truth, exact five fields): transcript · surface=shell · accent=danger · size=md · zone=home",
      );
      expect(first.slots).toEqual(KEEP);
      expect(first.layout).toBeNull();
      expect(first.narration).toBe(TRANSCRIPT_CHROME_NO_ORDER_LINE);
      expect(first.voice).toBe(TRANSCRIPT_CHROME_NO_ORDER_LINE);
      expect(first.slotNotes.join(" ")).toContain("Canvas slot edits dropped");
      expect(first.slotNotes.join(" ")).toContain("layout.chromePieces");
      expect(first.overlayWidgetOps).toBeNull();
      expect((await post("getShellLayout", {})).capabilities.chromePieces).toEqual([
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
      ]);

      // ---- Live phrase 2: Robot emits the valid layout.chromePieces order ----
      const second = await place(
        "Declare transcript chrome piece size lg accent pin, no canvas card",
      );
      const secondPrompt = prompts.find((p) =>
        p.includes('"Declare transcript chrome piece size lg accent pin, no canvas card"'),
      ) ?? "";
      expect(secondPrompt).toContain("CURRENT TRANSCRIPT CHROME DECLARATION");
      expect(secondPrompt).toContain("accent=danger · size=md · zone=home");
      expect(second.slots).toEqual(KEEP);
      expect(second.layout?.chromePieces).toEqual([
        {
          kind: "transcript",
          surface: "shell",
          accent: "pin",
          size: "lg",
          zone: "home",
        },
      ]);
      expect(second.narration).toBe(
        "Declared the transcript as size lg with a pin accent on the stage.",
      );
      // The client applies this layout through saveShellLayout after the pass;
      // the stored declaration round-trips with lg/pin/home.
      const saved = await post("saveShellLayout", {
        capabilities: { chromePieces: second.layout.chromePieces },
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
      expect((await post("getShellLayout", {})).capabilities.chromePieces).toEqual([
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

      // ---- Question-like ask is not overwritten by the action guard ----
      const question = await place("what size is the transcript?");
      expect(question.narration).toBe(
        "The transcript is currently md size with a danger accent.",
      );
      expect(question.slots).toEqual(KEEP);
      expect(question.layout).toBeNull();
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(100);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 60_000 },
);

test("checklist records the 824daf3 live proof closure honestly", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "**Live proof closure (2026-12-31, user-reported):** on deployed green `824daf3`, the user tested `\"make transcript large/pin accent\"`: the real canvas transcript changed to pin/orange with no canvas card (screenshot evidence), while the size max-height was not visibly different with short content.",
  );
  expect(doc).toContain(
    "The user then tested `\"medium/accent\"`, which changed the real transcript back to green.",
  );
  expect(doc).toContain(
    "Scope: this records exactly those reported observations; no transcript hide/show, reload, or visible size-change-with-short-content behavior was reported in this closure.",
  );
  expect(doc).toContain(
    "The builder mock/phone proof above remains the evidence for the `md`/`lg` max-height token mapping (`11rem`/`16rem`), hide/show reload persistence, and host-owned retry/listen controls.",
  );
});