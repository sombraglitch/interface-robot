// Overlay-widget Robot awareness + edit ops (slice 3):
// one mock-LLM app server, one temp DB:
//  - prompts carry compact CURRENT OVERLAY WIDGETS JSON and the
//    canvas-creation-vs-overlay-widget guide;
//  - an instructed pass edits the seeded Panels Lab Widget in place
//    (bigger + recolored + rewritten buttons, same id, no duplicate,
//    canvas untouched);
//  - "create a game widget" creates a new overlay_widgets row (never
//    the canvas);
//  - invalid capability ids are refused per op with an honest report;
//  - automatic draw passes, intro-only passes, and failed steps cannot
//    mutate widgets.
// Throwaway DB under /tmp/opencode; the live app is never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { applyWidgetSlotEdits } from "../server/src/actions/widgets";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/overlay-widget-ops-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

const KEEP_SLOTS = {
  html: { mode: "keep", code: "", find: "" },
  css: { mode: "keep", code: "", find: "" },
  js: { mode: "keep", code: "", find: "" },
};

const baseReply = {
  narration: "Done.",
  voice: "",
  slots: KEEP_SLOTS,
  annotations: [],
};

const editedSlots = JSON.stringify({
  html:
    '<button data-capability="panels.show">BIG SHOW</button><button data-capability="panels.hide">BIG HIDE</button>',
  css: ".big{font-size:20px}",
  js: "root.dataset.robotEdited = 'yes';",
});

const gameSlots = JSON.stringify({
  html: '<canvas id="game" width="200" height="160"></canvas><button id="start">START</button><span id="score">Score 0</span>',
  css: "#game{border:1px solid #22d3ee}",
  js: "root.dataset.game = 'ready';",
});

test("applyWidgetSlotEdits: patch/replace one slot, preserve others, refuse stale/ambiguous", () => {
  const original = JSON.stringify({
    html: "<div id=\"a\"><b>Hi</b><span>x</span></div>",
    css: ".a{color:red}",
    js: "window.game = { score: 0 };",
  });
  const patched = applyWidgetSlotEdits(original, {
    html: { mode: "patch", find: "<b>Hi</b>", code: "<b>Hello</b>" },
    css: { mode: "replace", code: ".a{color:blue}" },
    js: { mode: "keep", code: "", find: "" },
  });
  const p = JSON.parse(patched);
  expect(p.html).toBe('<div id="a"><b>Hello</b><span>x</span></div>');
  expect(p.css).toBe(".a{color:blue}");
  expect(p.js).toBe("window.game = { score: 0 };");

  // Omitted slots are preserved too.
  const htmlOnly = JSON.parse(
    applyWidgetSlotEdits(original, {
      html: { mode: "patch", find: "<span>x</span>", code: "<span>y</span>" },
    }),
  );
  expect(htmlOnly.css).toBe(".a{color:red}");
  expect(htmlOnly.js).toBe("window.game = { score: 0 };");

  expect(() =>
    applyWidgetSlotEdits(original, {
      html: { mode: "patch", find: "MISSING", code: "x" },
    }),
  ).toThrow('slot "html" patch did not match: snippet not found (stale patch)');
  expect(() =>
    applyWidgetSlotEdits(original, {
      html: { mode: "patch", find: "<", code: "x" },
    }),
  ).toThrow('slot "html" patch is ambiguous: snippet matches more than once');
  expect(() =>
    applyWidgetSlotEdits(original, {
      css: { mode: "patch", find: "", code: "x" },
    }),
  ).toThrow('slot "css" patch needs a non-empty find snippet');
  // Patch that empties all slots is refused by the existing slot validator.
  expect(() =>
    applyWidgetSlotEdits(
      JSON.stringify({ html: "<b>x</b>", css: "", js: "" }),
      { html: { mode: "replace", code: "" } },
    ),
  ).toThrow(/at least one non-empty slot/);
});

test(
  "Robot pass sees compact widgets and performs create/update/hide/remove with server-side validation and pass gates",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }

    const capturedPrompts: string[] = [];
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
        capturedPrompts.push(prompt);

        let reply: Record<string, unknown> = { ...baseReply };
        if (prompt.includes("EDIT-PANELS")) {
          reply = {
            ...baseReply,
            narration: "Made the Panels Lab Widget bigger and magenta.",
            overlayWidgetOps: [
              {
                op: "update",
                id: 1,
                size: 72,
                color: "#ff00aa",
                slotsJson: editedSlots,
              },
            ],
          };
        } else if (prompt.includes("CREATE-GAME")) {
          reply = {
            ...baseReply,
            narration: "Created a Star Catcher game widget.",
            overlayWidgetOps: [
              {
                op: "create",
                name: "Star Catcher Game",
                // General-purpose widget: no capabilityId at all.
                slotsJson: gameSlots,
                x: 35,
                y: 15,
                size: 64,
                color: "#22d3ee",
                label: "Game",
              },
            ],
          };
        } else if (prompt.includes("PATCH-GAME")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "update",
                id: 2,
                slots: {
                  html: { mode: "patch", find: "Score 0", code: "Points 0" },
                  css: {
                    mode: "replace",
                    code: ".gamebox{outline:1px solid red}",
                  },
                },
              },
            ],
          };
        } else if (prompt.includes("STALE-PATCH")) {
          reply = {
            ...baseReply,
            narration: "Done — the game patch applied.",
            voice: "All patched up.",
            overlayWidgetOps: [
              {
                op: "update",
                id: 2,
                slots: {
                  html: { mode: "patch", find: "NOT PRESENT", code: "x" },
                },
              },
            ],
          };
        } else if (prompt.includes("PARTIAL-EDIT")) {
          reply = {
            ...baseReply,
            narration: "Updated both widget settings.",
            voice: "Both done.",
            overlayWidgetOps: [
              { op: "update", id: 2, size: 50 },
              {
                op: "update",
                id: 2,
                capabilityId: "not.a.real.capability",
              },
            ],
          };
        } else if (prompt.includes("CANVAS-DUP")) {
          reply = {
            ...baseReply,
            narration: "Done — I updated the Star Catcher Game widget.",
            voice: "Updated it.",
            slots: {
              html: {
                mode: "replace",
                code: '<div class="gamebox">CANVAS COPY</div>',
                find: "",
              },
              css: { mode: "keep", code: "", find: "" },
              js: { mode: "keep", code: "", find: "" },
            },
            overlayWidgetOps: null,
          };
        } else if (prompt.includes("AMBIGUOUS-PATCH")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "update",
                id: 2,
                slots: {
                  html: { mode: "patch", find: "id=\"", code: "ID=\"" },
                },
              },
            ],
          };
        } else if (prompt.includes("BOTH-PATCH")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "update",
                id: 2,
                slotsJson: gameSlots,
                slots: {
                  html: { mode: "patch", find: "Score 0", code: "Points 0" },
                },
              },
            ],
          };
        } else if (prompt.includes("BAD-CREATE")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "create",
                name: "Bad Cap Widget",
                capabilityId: "not.a.real.capability",
                slotsJson: editedSlots,
              },
            ],
          };
        } else if (prompt.includes("BAD-CAP")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "update",
                id: 1,
                capabilityId: "not.a.real.capability",
              },
            ],
          };
        } else if (prompt.includes("DUP-CREATE")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [
              {
                op: "create",
                name: "Panels Lab Widget",
                capabilityId: "panels.show",
                slotsJson: editedSlots,
              },
            ],
          };
        } else if (prompt.includes("HIDE-ONE")) {
          reply = {
            ...baseReply,
            // Named targeting: no id, exact widget name only.
            overlayWidgetOps: [{ op: "hide", name: "Star Catcher Game" }],
          };
        } else if (prompt.includes("REMOVE-MISSING")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [{ op: "remove", name: "No Such Widget" }],
          };
        } else if (prompt.includes("REMOVE-GAME")) {
          reply = {
            ...baseReply,
            // Named targeting: no id, exact widget name only.
            overlayWidgetOps: [{ op: "remove", name: "Star Catcher Game" }],
          };
        } else if (prompt.includes("AUTO-OP")) {
          reply = {
            ...baseReply,
            overlayWidgetOps: [{ op: "update", id: 1, size: 24 }],
          };
        } else if (prompt.includes("FAIL-OP")) {
          reply = {
            ...baseReply,
            failed: true,
            overlayWidgetOps: [{ op: "update", id: 1, size: 24 }],
          };
        } else if (prompt.includes("INTRO-OP")) {
          reply = {
            ...baseReply,
            intro: {
              line: "Hi!",
              mode: "stay",
              avatar: {
                form: "orb",
                color: "green",
                mood: "happy",
                bubbles: [],
                dodge: false,
                machine: null,
                idle: null,
              },
            },
            overlayWidgetOps: [{ op: "update", id: 1, size: 24 }],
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
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };
    const list = async () =>
      (await post("listOverlayWidgets", {})).body.widgets as Array<{
        id: number;
        name: string;
        label: string;
        capabilityId: string;
        slotsJson: string;
        size: number;
        color: string;
        x: number;
        y: number;
        hidden: boolean;
      }>;
    const canvasSlots = async () =>
      (await post("getCanvasMemory", {})).body.slots;

    try {
      // ---- wait for app ----
      const deadline = Date.now() + 25_000;
      let up = false;
      while (Date.now() < deadline && !up) {
        try {
          up = (await fetch(`http://127.0.0.1:${appPort}/health`)).ok;
        } catch {}
        if (!up) await sleep(100);
      }
      expect(up).toBe(true);

      // ---- seed the Panels Lab Widget (as slice 2 left it) ----
      const seedSlots = JSON.stringify({
        html:
          '<button data-capability="panels.show">SHOW PANELS</button><button data-capability="panels.hide">HIDE PANELS</button>',
        css: ".wg{padding:8px}",
        js: "root.dataset.widgetReady = 'yes';",
      });
      const seeded = await post("saveOverlayWidget", {
        name: "Panels Lab Widget",
        capabilityId: "panels.show",
        slotsJson: seedSlots,
        x: 2,
        y: 2,
        size: 44,
        color: "#3dff73",
        label: "Panels Lab",
      });
      expect(seeded.status).toBe(200);
      expect(seeded.body.id).toBe(1);
      expect(await canvasSlots()).toBeNull();

      // ---- instructed placeOverlay: Robot edits the seeded widget ----
      const edit = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction:
          "EDIT-PANELS: make the Panels Lab Widget bigger, recolor it magenta, and rewrite its buttons",
      });
      expect(edit.status).toBe(200);
      expect(edit.body.overlayWidgetOps).toEqual([
        { op: "update", id: 1, ok: true },
      ]);

      const editPrompt = capturedPrompts[capturedPrompts.length - 1] ?? "";
      expect(editPrompt).toContain("CURRENT OVERLAY WIDGETS");
      expect(editPrompt).toContain(
        '[{"id":1,"name":"Panels Lab Widget","label":"Panels Lab","capabilityId":"panels.show","x":2,"y":2,"size":44,"hidden":false}]',
      );
      expect(editPrompt).toContain("OVERLAY WIDGETS vs CANVAS CREATION");
      expect(editPrompt).toContain("NEVER rebuild an existing widget as a canvas creation");
      expect(editPrompt).toContain("Only use op 'create' when the user asks for a brand-new overlay widget");
      // Slice 6: the model gets color + exact current slotsJson (never guesses).
      expect(editPrompt).toContain("CURRENT OVERLAY WIDGET CODE");
      expect(editPrompt).toContain("color #3dff73 (chrome/handle accent only)");
      expect(editPrompt).toContain("slotsJson: " + seeded.body.slotsJson);
      expect(editPrompt).toContain("SHOW PANELS");
      expect(editPrompt).toContain("`color` ONLY sets the widget's chrome/title-bar border and drag-handle accent");
      expect(editPrompt).toContain("Default to changing the BODY/CONTENT");
      // General-purpose widgets may have no capabilityId; size is a scale.
      expect(editPrompt).toContain("needs NO capabilityId");
      expect(editPrompt).toContain("44 = 1x");
      expect(editPrompt).toContain("the drag handle stays a fixed usable size");

      const afterEdit = await list();
      expect(afterEdit.length).toBe(1);
      expect(afterEdit[0]).toMatchObject({
        id: 1,
        name: "Panels Lab Widget",
        label: "Panels Lab",
        capabilityId: "panels.show",
        x: 2,
        y: 2,
        size: 72,
        color: "#ff00aa",
        hidden: false,
      });
      expect(JSON.parse(afterEdit[0]!.slotsJson).html).toContain("BIG SHOW");
      expect(JSON.parse(afterEdit[0]!.slotsJson).js).toContain("robotEdited");
      // No canvas duplicate: the canvas creation stays untouched/empty.
      expect(await canvasSlots()).toBeNull();

      // ---- "create a game widget": a NEW overlay_widgets row, never canvas ----
      const createGame = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "CREATE-GAME: create a game widget",
      });
      expect(createGame.status).toBe(200);
      expect(createGame.body.overlayWidgetOps).toEqual([
        { op: "create", id: 2, ok: true },
      ]);
      const afterCreate = await list();
      expect(afterCreate.length).toBe(2);
      expect(afterCreate[1]).toMatchObject({
        id: 2,
        name: "Star Catcher Game",
        label: "Game",
        capabilityId: null,
        x: 35,
        y: 15,
        size: 64,
        color: "#22d3ee",
        hidden: false,
      });
      expect(JSON.parse(afterCreate[1]!.slotsJson).html).toContain('id="game"');
      expect(await canvasSlots()).toBeNull();
      const gameJsBefore = JSON.parse(afterCreate[1]!.slotsJson).js as string;

      // ---- granular slot patch: patch html snippet + replace css slot only,
      // preserving the JS slot and every other widget field ----
      const patchGame = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "PATCH-GAME",
      });
      expect(patchGame.status).toBe(200);
      expect(patchGame.body.overlayWidgetOps).toEqual([
        { op: "update", id: 2, ok: true },
      ]);
      const afterPatch = (await list())[1]!;
      const patched = JSON.parse(afterPatch.slotsJson);
      expect(patched.html).toContain("Points 0");
      expect(patched.html).not.toContain("Score 0");
      expect(patched.html).toContain('<canvas id="game"');
      expect(patched.css).toBe(".gamebox{outline:1px solid red}");
      // The JS slot is byte-identical: the game definition/state survives.
      expect(patched.js).toBe(gameJsBefore);
      expect(afterPatch).toMatchObject({
        id: 2,
        name: "Star Catcher Game",
        label: "Game",
        capabilityId: null,
        x: 35,
        y: 15,
        size: 64,
        color: "#22d3ee",
        hidden: false,
      });

      // ---- stale patch fails honestly, row untouched, never whole rewrite ----
      const stale = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "STALE-PATCH",
      });
      expect(stale.status).toBe(200);
      expect(stale.body.overlayWidgetOps[0]).toMatchObject({
        op: "update",
        id: 2,
        ok: false,
      });
      expect(String(stale.body.overlayWidgetOps[0].error)).toContain(
        'slot "html" patch did not match',
      );
      expect((await list())[1]!.slotsJson).toBe(afterPatch.slotsJson);
      // Honest narration/voice replace the model's false success claim.
      expect(String(stale.body.narration)).toContain(
        "I couldn't change the widget — nothing changed.",
      );
      expect(String(stale.body.narration)).toContain(
        'slot "html" patch did not match',
      );
      expect(String(stale.body.narration)).not.toContain(
        "game patch applied",
      );
      expect(String(stale.body.voice)).toContain(
        "I couldn't change the widget — nothing changed.",
      );
      expect(String(stale.body.voice)).not.toContain("All patched up");

      // ---- ambiguous patch fails honestly, row untouched ----
      const ambiguous = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "AMBIGUOUS-PATCH",
      });
      expect(ambiguous.status).toBe(200);
      expect(ambiguous.body.overlayWidgetOps[0]).toMatchObject({
        op: "update",
        id: 2,
        ok: false,
      });
      expect(String(ambiguous.body.overlayWidgetOps[0].error)).toContain(
        'slot "html" patch is ambiguous',
      );
      expect((await list())[1]!.slotsJson).toBe(afterPatch.slotsJson);

      // ---- whole slotsJson + granular slots together is refused ----
      const both = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "BOTH-PATCH",
      });
      expect(both.status).toBe(200);
      expect(both.body.overlayWidgetOps[0].ok).toBe(false);
      expect(String(both.body.overlayWidgetOps[0].error)).toContain(
        "either slotsJson (whole) or slots (granular), not both",
      );
      expect((await list())[1]!.slotsJson).toBe(afterPatch.slotsJson);

      // ---- partial success: model reply qualified honestly, successes kept ----
      const partial = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "PARTIAL-EDIT",
      });
      expect(partial.status).toBe(200);
      expect(partial.body.overlayWidgetOps).toHaveLength(2);
      expect(partial.body.overlayWidgetOps[0]).toMatchObject({
        op: "update",
        id: 2,
        ok: true,
      });
      expect(partial.body.overlayWidgetOps[1]).toMatchObject({
        op: "update",
        id: 2,
        ok: false,
      });
      expect((await list())[1]!.size).toBe(50);
      expect(String(partial.body.narration)).toContain(
        "some widget changes didn't apply:",
      );
      expect(String(partial.body.narration)).toContain("Updated both widget settings.");
      expect(String(partial.body.voice)).toContain(
        "some widget changes didn't apply:",
      );

      // ---- canvas duplicate guard: named existing widget + canvas edits only ----
      const dupCanvas = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "CANVAS-DUP change the Star Catcher Game widget",
      });
      expect(dupCanvas.status).toBe(200);
      expect(dupCanvas.body.overlayWidgetOps).toBeNull();
      expect(dupCanvas.body.slots.html.mode).toBe("keep");
      expect(dupCanvas.body.slots.css.mode).toBe("keep");
      expect(dupCanvas.body.slots.js.mode).toBe("keep");
      expect(
        dupCanvas.body.slotNotes.some((n: string) =>
          n.includes("Dropped canvas slot edits"),
        ),
      ).toBe(true);
      expect(
        dupCanvas.body.slotNotes.some((n: string) =>
          n.includes('"Star Catcher Game" (id 2)'),
        ),
      ).toBe(true);
      expect(String(dupCanvas.body.narration)).toContain(
        "I didn't edit the canvas:",
      );
      expect(String(dupCanvas.body.voice)).toContain("I didn't edit the canvas:");
      expect(String(dupCanvas.body.narration)).not.toContain("updated the Star Catcher Game widget");
      expect(await canvasSlots()).toBeNull();

      // ---- duplicate create refused, existing row unchanged ----
      const dup = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "DUP-CREATE",
      });
      expect(dup.status).toBe(200);
      expect(dup.body.overlayWidgetOps[0].ok).toBe(false);
      expect(String(dup.body.overlayWidgetOps[0].error)).toContain(
        "already exists (id 1)",
      );
      expect((await list()).length).toBe(2);

      // ---- invalid capability id on create refused server-side ----
      const badCreate = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "BAD-CREATE",
      });
      expect(badCreate.status).toBe(200);
      expect(badCreate.body.overlayWidgetOps[0]).toMatchObject({
        op: "create",
        ok: false,
      });
      expect(String(badCreate.body.overlayWidgetOps[0].error)).toContain(
        'Unknown capability "not.a.real.capability"',
      );
      expect((await list()).length).toBe(2);

      // ---- invalid capability id refused server-side, row unchanged ----
      const badCap = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "BAD-CAP",
      });
      expect(badCap.status).toBe(200);
      expect(badCap.body.overlayWidgetOps[0]).toMatchObject({
        op: "update",
        id: 1,
        ok: false,
      });
      expect(String(badCap.body.overlayWidgetOps[0].error)).toContain(
        'Unknown capability "not.a.real.capability"',
      );
      expect((await list())[0]).toMatchObject({
        id: 1,
        size: 72,
        color: "#ff00aa",
        capabilityId: "panels.show",
      });

      // ---- hide / remove ops ----
      const hide = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "HIDE-ONE",
      });
      expect(hide.body.overlayWidgetOps).toEqual([{ op: "hide", id: 2, ok: true }]);
      let afterHide = await list();
      expect(afterHide.length).toBe(2);
      expect(afterHide[1]!.hidden).toBe(true);
      expect(afterHide[1]!.name).toBe("Star Catcher Game");

      // Unknown widget name: honest failure, nothing removed or hidden.
      const removeMissing = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "REMOVE-MISSING",
      });
      expect(removeMissing.status).toBe(200);
      expect(removeMissing.body.overlayWidgetOps[0]).toMatchObject({
        op: "remove",
        ok: false,
      });
      expect(String(removeMissing.body.overlayWidgetOps[0].error)).toContain(
        "needs an existing id or an exact widget name",
      );
      expect((await list()).length).toBe(2);

      const remove = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "REMOVE-GAME",
      });
      expect(remove.body.overlayWidgetOps).toEqual([
        { op: "remove", id: 2, ok: true },
      ]);
      expect((await list()).map((w) => w.id)).toEqual([1]);

      // ---- automatic drawFrame (no instruction) cannot mutate widgets ----
      const tinyImage = Buffer.from("x".repeat(200)).toString("base64");
      const auto = await post("drawFrame", {
        imageBase64: tinyImage,
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
      });
      expect(auto.status).toBe(200);
      expect(auto.body.overlayWidgetOps).toBeNull();
      // ...but the automatic pass still SAW the current widgets.
      expect(capturedPrompts[capturedPrompts.length - 1]).toContain(
        "CURRENT OVERLAY WIDGETS",
      );
      expect(capturedPrompts[capturedPrompts.length - 1]).toContain(
        '"name":"Panels Lab Widget"',
      );
      expect((await list())[0]!.size).toBe(72);

      // ---- failed pass cannot mutate widgets ----
      const failed = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "FAIL-OP",
      });
      expect(failed.status).toBe(200);
      expect(failed.body.stepFailed).toBe(true);
      expect(failed.body.overlayWidgetOps).toBeNull();
      expect((await list())[0]!.size).toBe(72);

      // ---- intro-only pass cannot mutate widgets ----
      const intro = await post("placeOverlay", {
        mimeType: "image/jpeg",
        tracks: [],
        annotations: [],
        slots: { html: "", css: "", js: "" },
        focusTrackId: null,
        memory: [],
        history: [],
        instruction: "INTRO-OP",
      });
      expect(intro.status).toBe(200);
      expect(intro.body.intro).toBeTruthy();
      expect(intro.body.overlayWidgetOps).toBeNull();
      expect((await list())[0]!.size).toBe(72);
    } finally {
      try {
        proc.kill("SIGTERM");
      } catch {}
      await proc.exited;
      mock.stop(true);
      await rm(dir, { recursive: true, force: true });
    }
  },
  180_000,
);
