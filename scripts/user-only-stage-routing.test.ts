// User-only stage-routing fix (uncommitted):
// - the authoring guide tells the Robot to place user-only descriptors with
//   capabilityPlacements surface:'stage', never canvas slot/widget HTML/JS;
// - canvas/widget authored data-capability / invokeCapability for user-only ids
//   is detected and blocked with an honest nothing-changed narration;
// - user-only placement orders are normalized to the stage surface;
// - the permissions fence is unchanged (canvas/agent/observer refused).
// Throwaway DB under /tmp/opencode; the live app is never touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
// rm is used by the throwaway-DB cleanup below.
import { join } from "node:path";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
  isUserOnlyCapabilityId,
} from "../client/src/capability-catalog";
import { userOnlyCapabilityIdsInCode } from "../client/src/capability-authoring";
import {
  forceUserOnlyStagePlacements,
  userOnlyCapabilityIdsInSlotEdits,
  userOnlyCapabilityIdsInWidgetOps,
  userOnlyStagePlacementGuide,
  userOnlyStagePlacementIds,
} from "../server/src/actions/capability-guard";
import {
  assertOverlayWidgetCapabilityId,
  assertOverlayWidgetSlots,
  OVERLAY_WIDGET_OPS_GUIDE,
} from "../server/src/actions/widgets";
import { menuArrangementLines, normalizeMenuArrangement } from "../server/src/actions/menu";
import { capabilityStateLines } from "../server/src/actions/capability-index";
import { CONNECTED_SLOT_BUTTONS_LINE } from "../server/src/actions/canvas";
import { normalizeShellLayout } from "../server/src/actions/shell";
import { updateCapabilityElement } from "../client/src/capability-dom";
import {
  defineCapability,
  registerCapability,
  unregisterCapability,
} from "../client/src/capability-bridge";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/user-only-stage-routing-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

test("user-only descriptors are exactly the avatarSubset:false catalog entries", () => {
  expect(BUILTIN_USER_ONLY_CAPABILITY_IDS).toEqual([
    "dock.library",
    "dock.windows",
    "avatar.muteOn",
    "avatar.muteOff",
  ]);
  for (const id of BUILTIN_USER_ONLY_CAPABILITY_IDS) {
    expect(isUserOnlyCapabilityId(id), id).toBe(true);
  }
  expect(isUserOnlyCapabilityId("panels.show")).toBe(false);
  expect(isUserOnlyCapabilityId("transcript.toggle")).toBe(false);
  expect(isUserOnlyCapabilityId("not.real")).toBe(false);
  // The permission record itself stays untouched: explicitAsk:false, observer:false.
  for (const id of BUILTIN_USER_ONLY_CAPABILITY_IDS) {
    const spec = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!;
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset: false,
      robotPasses: [],
    });
  }
});

test("authored code scanner catches data-capability and invokeCapability forms for user-only ids only", () => {
  expect(
    userOnlyCapabilityIdsInCode(
      '<button data-capability="avatar.muteOn">Mute</button>',
    ),
  ).toEqual(["avatar.muteOn"]);
  expect(
    userOnlyCapabilityIdsInCode(
      '<div data-capability=\'avatar.muteOff\'></div>',
    ),
  ).toEqual(["avatar.muteOff"]);
  expect(
    userOnlyCapabilityIdsInCode('el.setAttribute("data-capability", "avatar.muteOn")'),
  ).toEqual(["avatar.muteOn"]);
  expect(
    userOnlyCapabilityIdsInCode('el.dataset.capability = "dock.library"'),
  ).toEqual(["dock.library"]);
  expect(
    userOnlyCapabilityIdsInCode(
      'root.innerHTML = "<button data-capability=\\"avatar.muteOn\\">Mute</button>";',
    ),
  ).toEqual(["avatar.muteOn"]);
  expect(
    userOnlyCapabilityIdsInCode(
      'api.invokeCapability("avatar.muteOn", {}); invokeCapability("dock.windows");',
    ),
  ).toEqual(["dock.windows", "avatar.muteOn"]);
  // Safe descriptors and ordinary text are untouched.
  expect(
    userOnlyCapabilityIdsInCode(
      '<button data-capability="transcript.toggle">T</button> api.invokeCapability("panels.show")',
    ),
  ).toEqual([]);
  expect(
    userOnlyCapabilityIdsInCode(
      "<p>avatar.muteOn is mentioned without an authored control</p>",
    ),
  ).toEqual([]);

  expect(
    userOnlyCapabilityIdsInSlotEdits({
      html: { mode: "replace", code: '<button data-capability="avatar.muteOn">Mute</button>' },
      js: { mode: "keep", code: 'api.invokeCapability("avatar.muteOff")' },
    }),
  ).toEqual(["avatar.muteOn"]);
  expect(
    userOnlyCapabilityIdsInSlotEdits({
      html: { mode: "keep", code: '<button data-capability="avatar.muteOn">Mute</button>' },
      js: { mode: "patch", code: 'api.invokeCapability("avatar.muteOff")' },
    }),
  ).toEqual(["avatar.muteOff"]);
  expect(
    userOnlyCapabilityIdsInWidgetOps([
      {
        capabilityId: "avatar.muteOn",
        slotsJson: JSON.stringify({
          html: '<button data-capability="avatar.muteOff">Unmute</button>',
          css: "",
          js: 'api.invokeCapability("dock.library")',
        }),
      },
    ]),
  ).toEqual(["dock.library", "avatar.muteOn", "avatar.muteOff"]);
});

test("placement orders are normalized to stage and stage placements are recognized", () => {
  const ops = forceUserOnlyStagePlacements([
    { op: "place" as const, capabilityId: "avatar.muteOn", x: 10, y: 20 },
    { op: "place" as const, capabilityId: "avatar.muteOff", surface: "canvas" as const, x: 10, y: 30 },
    { op: "place" as const, capabilityId: "transcript.toggle", surface: "canvas" as const, x: 5, y: 5 },
    { op: "update" as const, capabilityId: "dock.library" },
  ])!;
  expect(ops.map((o) => [o.capabilityId, o.surface])).toEqual([
    ["avatar.muteOn", "stage"],
    ["avatar.muteOff", "stage"],
    ["transcript.toggle", "canvas"],
    ["dock.library", "stage"],
  ]);
  expect(userOnlyStagePlacementIds(ops)).toEqual([
    "dock.library",
    "avatar.muteOn",
    "avatar.muteOff",
  ]);
  expect(
    userOnlyStagePlacementIds([
      { op: "remove", capabilityId: "avatar.muteOn", surface: "stage" },
    ]),
  ).toEqual([]);
});

test("stage-routing checklist records the live proof closure with its scope", async () => {
  const doc = await (await import("node:fs/promises")).readFile(
    join(import.meta.dir, "..", "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "The stage-routing fix and the avatar mute pair are **live-proven** with this scope",
  );
  expect(doc).toContain(
    "on deployed blue `8491efe`, the user tested the deployed build: the Robot placed the avatar mute stage buttons and they work",
  );
  expect(doc).toContain(
    "built-in/hardcoded look, expected until freeform host-slot work later",
  );
  expect(doc).not.toContain("Not yet proven on the live deployment");
});

test("stored/requested placements keep canonical host declarations on the stage", () => {
  const doc = normalizeShellLayout({
    capabilities: {
      placements: [
        {
          capabilityId: "avatar.muteOn",
          surface: "canvas",
          accent: "accent",
          size: "md",
          zone: "top-left",
        },
        {
          capabilityId: "transcript.toggle",
          surface: "canvas",
          x: 6,
          y: 18,
          size: 44,
          color: "#3dff73",
          label: "Transcript",
        },
      ],
    },
  });
  expect(doc.capabilities.placements).toEqual([
    {
      capabilityId: "avatar.muteOn",
      surface: "stage",
      accent: "accent",
      size: "md",
      zone: "top-left",
    },
    {
      capabilityId: "transcript.toggle",
      surface: "canvas",
      x: 6,
      y: 18,
      size: 44,
      color: "#3dff73",
      label: "Transcript",
    },
  ]);
});

test("guides list user-only ids as stage-only and keep them out of the canvas-invokable list", () => {
  expect(CONNECTED_SLOT_BUTTONS_LINE).toContain(
    "USER-ONLY DESCRIPTORS (dock.library, dock.windows, avatar.muteOn, avatar.muteOff)",
  );
  expect(CONNECTED_SLOT_BUTTONS_LINE).toContain(
    "return capabilityPlacements with surface:'stage'",
  );
  expect(CONNECTED_SLOT_BUTTONS_LINE).toContain(
    "Only the user tapping the host stage placement invokes them",
  );
  const invokable = CONNECTED_SLOT_BUTTONS_LINE.split("Descriptor-backed ids invokable from canvas slots and overlay widgets are currently: ")[1]!.split(". USER-ONLY DESCRIPTORS")[0]!;
  for (const id of BUILTIN_USER_ONLY_CAPABILITY_IDS) {
    expect(invokable, id).not.toContain(id);
  }
  for (const id of BUILTIN_CAPABILITY_IDS) {
    if (!BUILTIN_USER_ONLY_CAPABILITY_IDS.includes(id)) {
      expect(invokable, id).toContain(id);
    }
  }
  expect(
    capabilityStateLines({ transcriptHidden: true }).join("\n"),
  ).toContain("USER-ONLY DESCRIPTORS (dock.library, dock.windows, avatar.muteOn, avatar.muteOff)");
  expect(
    menuArrangementLines(normalizeMenuArrangement(null)).join("\n"),
  ).toContain("surface:'stage'");
  expect(OVERLAY_WIDGET_OPS_GUIDE).toContain("USER-ONLY DESCRIPTORS");
  expect(userOnlyStagePlacementGuide()).toContain("NEVER build them as canvas slot HTML/JS buttons");
});

test("widget validator refuses user-only capabilityId and authored user-only controls", () => {
  expect(() => assertOverlayWidgetCapabilityId("panels.show")).not.toThrow();
  expect(() => assertOverlayWidgetCapabilityId("avatar.muteOn")).toThrow(
    /user-only.*stage placement/i,
  );
  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: '<button data-capability="avatar.muteOn">Mute</button>',
        css: "",
        js: "",
      }),
    ),
  ).toThrow(/User-only capability control\(s\) avatar\.muteOn/);
  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: "",
        css: "",
        js: 'api.invokeCapability("avatar.muteOff")',
      }),
    ),
  ).toThrow(/User-only capability control\(s\) avatar\.muteOff/);
  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: '<button data-capability="panels.show">Panels</button>',
        css: "",
        js: "",
      }),
    ),
  ).not.toThrow();
});

test("authored DOM buttons for user-only ids are marked blocked/inactive, never working", () => {
  const attrs = new Map<string, string>();
  const events: string[] = [];
  const el = {
    getAttribute: (key: string) => attrs.get(key) ?? null,
    setAttribute: (key: string, value: string) => {
      attrs.set(key, value);
    },
    dispatchEvent: (event: Event) => {
      events.push(event.type);
      return true;
    },
  } as unknown as HTMLElement;
  updateCapabilityElement(el, "avatar.muteOn", undefined, { force: true });
  expect(attrs.get("data-capability-active")).toBe("false");
  expect(attrs.get("aria-pressed")).toBe("false");
  expect(attrs.get("data-capability-blocked")).toBe("user-only");
  expect(attrs.get("aria-disabled")).toBe("true");
  expect(attrs.get("disabled")).toBe("");
  expect(events).toEqual(["interface-robot:capability-state"]);
  // Safe descriptors still mirror host state normally.
  const safeDescriptor = defineCapability({
    id: "test.user-only-proof.safe",
    label: "Safe probe",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
    persistence: { table: "session", key: "safe", persisted: false },
    ack: {
      includesState: true,
      includesChanged: true,
      errorCodes: ["invalid-params", "forbidden", "failed"],
    },
    current: () => ({ active: true }),
    invoke: async () => ({ ok: true, changed: false }),
  });
  registerCapability(safeDescriptor);
  try {
    const safeAttrs = new Map<string, string>();
    const safeEl = {
      getAttribute: (key: string) => safeAttrs.get(key) ?? null,
      setAttribute: (key: string, value: string) => {
        safeAttrs.set(key, value);
      },
      dispatchEvent: () => true,
    } as unknown as HTMLElement;
    updateCapabilityElement(safeEl, "test.user-only-proof.safe", undefined, {
      force: true,
    });
    expect(safeAttrs.get("data-capability-active")).toBe("true");
    expect(safeAttrs.get("data-capability-blocked")).toBeUndefined();
  } finally {
    unregisterCapability(safeDescriptor);
  }
});

test(
  "Robot canvas/widget user-only output is blocked honestly; stage placements pass through as stage",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }

    const capturedPrompts: string[] = [];
    const KEEP = {
      html: { mode: "keep", code: "", find: "" },
      css: { mode: "keep", code: "", find: "" },
      js: { mode: "keep", code: "", find: "" },
    };
    const baseReply = {
      narration: "Done.",
      voice: "",
      slots: KEEP,
      annotations: [],
    };
    const muteHtml =
      '<button data-capability="avatar.muteOn">Mute</button><button data-capability="avatar.muteOff">Unmute</button>';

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
        if (prompt.includes("ROUTING-CANVAS-ONLY")) {
          reply = {
            ...baseReply,
            narration: "Added mute and unmute buttons.",
            voice: "Added mute and unmute buttons.",
            slots: {
              html: { mode: "replace", code: muteHtml, find: "" },
              css: { mode: "keep", code: "", find: "" },
              js: { mode: "keep", code: "", find: "" },
            },
            capabilityPlacements: null,
          };
        } else if (prompt.includes("ROUTING-INVOKE-ONLY")) {
          reply = {
            ...baseReply,
            narration: "Wired mute through JavaScript.",
            voice: "Wired mute through JavaScript.",
            slots: {
              html: { mode: "keep", code: "", find: "" },
              css: { mode: "keep", code: "", find: "" },
              js: {
                mode: "replace",
                code: 'root.addEventListener("click", () => api.invokeCapability("avatar.muteOn", {}));',
                find: "",
              },
            },
            capabilityPlacements: null,
          };
        } else if (prompt.includes("ROUTING-STAGE-PLUS-CANVAS")) {
          reply = {
            ...baseReply,
            narration: "Added mute controls.",
            voice: "Added mute controls.",
            slots: {
              html: { mode: "replace", code: muteHtml, find: "" },
              css: { mode: "keep", code: "", find: "" },
              js: { mode: "keep", code: "", find: "" },
            },
            capabilityPlacements: [
              {
                op: "place",
                capabilityId: "avatar.muteOn",
                surface: "stage",
                x: 20,
                y: 40,
                label: "Mute",
              },
              {
                op: "place",
                capabilityId: "avatar.muteOff",
                surface: "canvas",
                x: 20,
                y: 55,
                label: "Unmute",
              },
            ],
          };
        } else if (prompt.includes("ROUTING-WIDGET-ONLY")) {
          reply = {
            ...baseReply,
            narration: "Created the mute widget.",
            voice: "Created the mute widget.",
            overlayWidgetOps: [
              {
                op: "create",
                name: "Avatar Mute Widget",
                slotsJson: JSON.stringify({
                  html: muteHtml,
                  css: "",
                  js: "",
                }),
              },
            ],
          };
        } else if (prompt.includes("ROUTING-SAFE")) {
          reply = {
            ...baseReply,
            narration: "Added the transcript button.",
            slots: {
              html: {
                mode: "replace",
                code: '<button data-capability="transcript.toggle">Transcript</button>',
                find: "",
              },
              css: { mode: "keep", code: "", find: "" },
              js: { mode: "keep", code: "", find: "" },
            },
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
    const listWidgets = async () =>
      (await post("listOverlayWidgets", {})).body.widgets as Array<{
        id: number;
        name: string;
        slotsJson: string;
        capabilityId: string;
      }>;
    const canvasSlots = async () =>
      (await post("getCanvasMemory", {})).body.slots as {
        html: string;
        css: string;
        js: string;
      } | null;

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

      // ---- 1. canvas-only HTML for user-only ids: blocked, nothing changed ----
      const canvasOnly = await place("ROUTING-CANVAS-ONLY: place avatar mute controls");
      expect(canvasOnly.status).toBe(200);
      expect(canvasOnly.body.slots).toEqual(KEEP);
      expect(canvasOnly.body.capabilityPlacements).toBeNull();
      expect(canvasOnly.body.narration).toContain("nothing changed");
      expect(canvasOnly.body.narration).toContain("avatar.muteOn");
      expect(canvasOnly.body.narration).toContain("surface:'stage'");
      expect(canvasOnly.body.narration).not.toContain("Added mute");
      expect(canvasOnly.body.voice).not.toContain("Added mute");
      expect(canvasOnly.body.slotNotes.join(" ")).toContain(
        "Canvas slot edits dropped",
      );
      expect(await canvasSlots()).toBeNull();
      const prompt = capturedPrompts[capturedPrompts.length - 1] ?? "";
      expect(prompt).toContain(
        "USER-ONLY DESCRIPTORS (dock.library, dock.windows, avatar.muteOn, avatar.muteOff)",
      );
      expect(prompt).toContain("return capabilityPlacements with surface:'stage'");
      expect(prompt).toContain("Only the user tapping the host stage placement invokes them");

      // ---- 2. JS invokeCapability for a user-only id is blocked too ----
      const invokeOnly = await place(
        "ROUTING-INVOKE-ONLY: wire the avatar mute control",
      );
      expect(invokeOnly.status).toBe(200);
      expect(invokeOnly.body.slots).toEqual(KEEP);
      expect(invokeOnly.body.capabilityPlacements).toBeNull();
      expect(invokeOnly.body.narration).toContain("nothing changed");
      expect(await canvasSlots()).toBeNull();

      // ---- 3. stage placement + offending canvas HTML: stage placement lands,
      //         canvas HTML is dropped, canvas surface is normalized to stage ----
      const stagePlusCanvas = await place(
        "ROUTING-STAGE-PLUS-CANVAS: place avatar mute controls on the stage",
      );
      expect(stagePlusCanvas.status).toBe(200);
      expect(stagePlusCanvas.body.slots).toEqual(KEEP);
      expect(stagePlusCanvas.body.capabilityPlacements).toEqual([
        {
          op: "place",
          capabilityId: "avatar.muteOn",
          surface: "stage",
          x: 20,
          y: 40,
          label: "Mute",
        },
        {
          op: "place",
          capabilityId: "avatar.muteOff",
          surface: "stage",
          x: 20,
          y: 55,
          label: "Unmute",
        },
      ]);
      expect(stagePlusCanvas.body.narration).toContain("on the stage");
      expect(stagePlusCanvas.body.narration).toContain("canvas is unchanged");
      expect(await canvasSlots()).toBeNull();

      // ---- 4. widget-only HTML for user-only ids: refused, no widget saved ----
      const widgetOnly = await place(
        "ROUTING-WIDGET-ONLY: make a widget with avatar mute buttons",
      );
      expect(widgetOnly.status).toBe(200);
      expect(widgetOnly.body.slots).toEqual(KEEP);
      expect(widgetOnly.body.capabilityPlacements).toBeNull();
      expect(widgetOnly.body.narration).toContain("nothing changed");
      expect(await listWidgets()).toEqual([]);

      // ---- 5. safe descriptor still authors normally ----
      const safe = await place("ROUTING-SAFE: add a transcript button");
      expect(safe.status).toBe(200);
      expect(safe.body.slots.html).toEqual({
        mode: "replace",
        code: '<button data-capability="transcript.toggle">Transcript</button>',
        find: "",
      });
      expect(safe.body.narration).toBe("Added the transcript button.");
      // The safe pass authored slots normally (the client persists them on
      // landing; this server-side proof checks the returned edit).
      expect(safe.body.slotNotes).toEqual([]);
      expect(await canvasSlots()).toBeNull();
    } finally {
      proc.kill();
      mock.stop(true);
      await sleep(50);
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 60_000 },
);
