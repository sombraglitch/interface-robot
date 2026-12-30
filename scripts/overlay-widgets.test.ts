// Overlay-widget foundation (slice 1): deterministic target registry,
// slots validation, and the overlay_widgets action surface
// (list/save/hide/remove + caps + server-side capability-id validation)
// through a throwaway server with a temp SQLite DB. Also proves canvas
// replacement independence: replacing or clearing canvas memory, hiding
// the canvas, and a server reload leave widgets untouched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  isOverlayWidgetCapabilityId,
  OVERLAY_WIDGET_CAPABILITY_IDS,
} from "../client/src/overlay-widget-registry";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
} from "../client/src/capability-catalog";
import { CONTROL_REGISTRY } from "../client/src/registry";
import { SLOT_CAPS } from "../server/src/actions/shared";
import {
  assertOverlayWidgetCapabilityId,
  assertOverlayWidgetSlots,
  MAX_OVERLAY_WIDGETS,
} from "../server/src/actions/widgets";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/overlay-widgets-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

const slots = (html = "<div>widget</div>", css = "", js = "") =>
  JSON.stringify({ html, css, js });

type Widget = {
  id: number;
  name: string;
  capabilityId: string;
  slotsJson: string;
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
};

test("deterministic registry: catalog ids + non-stage menu controls, nothing else", () => {
  const expectedCount =
    BUILTIN_CAPABILITY_IDS.length -
    BUILTIN_USER_ONLY_CAPABILITY_IDS.length +
    CONTROL_REGISTRY.filter((def) => def.tab !== "stage").length;
  expect(OVERLAY_WIDGET_CAPABILITY_IDS.length).toBe(expectedCount);
  expect(new Set(OVERLAY_WIDGET_CAPABILITY_IDS).size).toBe(expectedCount);
  for (const id of [
    "panels.show",
    "panels.hide",
    "captures.open",
    "captures.close",
    "history.open",
    "history.close",
    "tracking.off",
    "camera.flashOff",
    "transcript.toggle",
    "terminal.show",
    "panels",
    "saved-captures",
    "history",
  ]) {
    expect(isOverlayWidgetCapabilityId(id), id).toBe(true);
  }
  // Stage-only controls are not targetable (same rule as placements).
  for (const id of [
    "chat-chip",
    "menu-button",
    "dock-chip",
    "camera-chip",
    "terminal-chip",
    "canvas-chip",
    "avatar-chip",
    "input-bar",
    "preview-terminal",
    "robot-tap-talk",
    "voice-commands",
  ]) {
    expect(isOverlayWidgetCapabilityId(id), id).toBe(false);
  }
  // User-only descriptors are stage-placement only, never widget targetable.
  for (const id of BUILTIN_USER_ONLY_CAPABILITY_IDS) {
    expect(isOverlayWidgetCapabilityId(id), id).toBe(false);
  }
  expect(isOverlayWidgetCapabilityId("no.such.control")).toBe(false);
  expect(isOverlayWidgetCapabilityId("")).toBe(false);
});

test("slots + capability validation helpers enforce caps and registry", () => {
  expect(() => assertOverlayWidgetSlots(slots())).not.toThrow();
  expect(() => assertOverlayWidgetSlots("not json")).toThrow(/isn't valid JSON/);
  expect(() =>
    assertOverlayWidgetSlots(JSON.stringify({ html: "<div>" })),
  ).toThrow(/isn't a \{ html, css, js \} snapshot/);
  expect(() =>
    assertOverlayWidgetSlots(JSON.stringify({ html: "", css: "", js: "" })),
  ).toThrow(/at least one non-empty slot/);
  expect(() =>
    assertOverlayWidgetSlots(
      JSON.stringify({
        html: "x".repeat(SLOT_CAPS.html + 1),
        css: "",
        js: "",
      }),
    ),
  ).toThrow(/too big/);
  expect(() => assertOverlayWidgetCapabilityId("panels.show")).not.toThrow();
  expect(() => assertOverlayWidgetCapabilityId("chat-chip")).toThrow(
    /Unknown capability "chat-chip"/,
  );
});

test(
  "overlay widget actions: add/update/hide/remove, caps, validation, canvas replacement independence, reload persistence",
  async () => {
    const dir = await mkdtemp(TEST_PREFIX);
    if (!dir.startsWith(TEST_PREFIX)) {
      throw new Error(`Refusing to use "${dir}" as a test dir.`);
    }
    for (const sub of ["blobs", "cartridges", "run"]) {
      await mkdir(join(dir, sub), { recursive: true });
    }
    const dbPath = join(dir, "app.db");
    const port = freePort();
    const sidecar = freePort();

    const spawnServer = () =>
      Bun.spawn({
        cmd: [process.execPath, "server/src/server.ts"],
        cwd: repoRoot,
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(port),
          SIDECAR_PORT: String(sidecar),
          SUPERVISOR_DIR: join(dir, "run"),
          DATABASE_URL: `file:${dbPath}`,
          BLOB_DIR: join(dir, "blobs"),
          SIDECAR_DIR: join(dir, "cartridges"),
          TERMINAL_SERVICE_URL: "",
          BRAIN_URL: "",
        },
        stdout: "ignore",
        stderr: "ignore",
      });
    const waitHealthy = async () => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        try {
          if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return true;
        } catch {}
        await sleep(100);
      }
      return false;
    };
    type Result = { status: number; body: any };
    const post = async (action: string, args: unknown): Promise<Result> => {
      const res = await fetch(`http://127.0.0.1:${port}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, args }),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };
    const list = async (): Promise<Widget[]> =>
      (await post("listOverlayWidgets", {})).body.widgets;

    let proc = spawnServer();
    try {
      expect(await waitHealthy()).toBe(true);

      // ---- list initially empty ----
      expect(await list()).toEqual([]);

      // ---- add (create) with clamps/defaults/normalization ----
      const created = await post("saveOverlayWidget", {
        name: "  Lab panel  ",
        capabilityId: "panels.show",
        slotsJson: slots("<button>Stop</button>", "button{}", "void 0;"),
        x: 12.346,
        y: 200,
        size: 5,
        color: "#ABCDEF",
        label: "  Stop  ",
      });
      expect(created.status).toBe(200);
      const w1 = created.body as Widget;
      expect(w1.id).toBe(1);
      expect(w1.name).toBe("Lab panel");
      expect(w1.capabilityId).toBe("panels.show");
      expect(w1.x).toBe(12.3);
      expect(w1.y).toBe(100);
      expect(w1.size).toBe(24);
      expect(w1.color).toBe("#abcdef");
      expect(w1.label).toBe("Stop");
      expect(w1.hidden).toBe(false);
      expect(typeof w1.createdAt).toBe("string");
      expect(typeof w1.updatedAt).toBe("string");
      expect((await list()).length).toBe(1);

      // ---- update: preserves hidden + omitted placement fields ----
      const updated = await post("saveOverlayWidget", {
        id: w1.id,
        name: "Lab panel v2",
        capabilityId: "captures.open",
        slotsJson: slots("<p>v2</p>"),
      });
      expect(updated.status).toBe(200);
      const w1b = updated.body as Widget;
      expect(w1b.id).toBe(w1.id);
      expect(w1b.name).toBe("Lab panel v2");
      expect(w1b.capabilityId).toBe("captures.open");
      expect(w1b.x).toBe(w1.x);
      expect(w1b.y).toBe(w1.y);
      expect(w1b.size).toBe(w1.size);
      expect(w1b.color).toBe(w1.color);
      expect(w1b.label).toBe(w1.label);
      expect(w1b.hidden).toBe(false);
      expect(w1b.createdAt).toBe(w1.createdAt);

      // ---- update preserves hidden=true ----
      const hidden = await post("hideOverlayWidget", { id: w1.id });
      expect(hidden.status).toBe(200);
      expect(hidden.body.hidden).toBe(true);
      const updatedAfterHide = await post("saveOverlayWidget", {
        id: w1.id,
        name: "Lab panel v3",
        capabilityId: "history.open",
        slotsJson: slots("<p>v3</p>"),
      });
      expect(updatedAfterHide.status).toBe(200);
      expect(updatedAfterHide.body.hidden).toBe(true);

      // ---- hide/show explicit flag ----
      const shown = await post("hideOverlayWidget", {
        id: w1.id,
        hidden: false,
      });
      expect(shown.status).toBe(200);
      expect(shown.body.hidden).toBe(false);

      // ---- validation errors leave the row untouched ----
      const badCap = await post("saveOverlayWidget", {
        id: w1.id,
        name: "bad",
        capabilityId: "chat-chip",
        slotsJson: slots(),
      });
      expect(badCap.status).toBe(500);
      expect(String(badCap.body.error)).toContain('Unknown capability "chat-chip"');
      const badSlots = await post("saveOverlayWidget", {
        id: w1.id,
        name: "bad slots",
        capabilityId: "panels.show",
        slotsJson: JSON.stringify({ html: "x".repeat(SLOT_CAPS.html + 1), css: "", js: "" }),
      });
      expect(badSlots.status).toBe(500);
      expect(String(badSlots.body.error)).toContain("too big");
      expect((await list())[0]?.name).toBe("Lab panel v3");

      const missingHide = await post("hideOverlayWidget", { id: 999 });
      expect(missingHide.status).toBe(500);
      expect(String(missingHide.body.error)).toContain("No overlay widget with id 999");

      // ---- canvas replacement independence ----
      const widgetBefore = (await list())[0];
      // Replace the canvas creation with different content...
      const saveCanvas = await post("saveCanvasMemory", {
        slots: { html: "<h1>different canvas</h1>", css: "", js: "" },
        summary: "new canvas content",
      });
      expect(saveCanvas.status).toBe(200);
      expect((await list())[0]).toEqual(widgetBefore);
      // ...hide the canvas + rewrite shell layout placements...
      const saveShell = await post("saveShellLayout", {
        canvas: { hidden: true },
        capabilities: {
          placements: [
            {
              capabilityId: "panels.show",
              surface: "canvas",
              x: 5,
              y: 5,
              size: 44,
              color: "#3dff73",
              label: "Panels",
            },
          ],
        },
      });
      expect(saveShell.status).toBe(200);
      expect((await list())[0]).toEqual(widgetBefore);
      // ...and clear canvas memory entirely (deletes canvas_state,
      // canvas_tabs, canvas_creations): the widget ledger is separate.
      const cleared = await post("clearCanvasMemory", {});
      expect(cleared.status).toBe(200);
      expect((await list())[0]).toEqual(widgetBefore);
      const canvasNow = await post("getCanvasMemory", {});
      expect(canvasNow.body.slots).toBeNull();

      // ---- reload persistence: a new server process sees the same widget ----
      proc.kill("SIGTERM");
      await proc.exited;
      proc = spawnServer();
      expect(await waitHealthy()).toBe(true);
      expect((await list())[0]).toEqual(widgetBefore);

      // ---- remove ----
      const removed = await post("removeOverlayWidget", { id: w1.id });
      expect(removed.status).toBe(200);
      expect(removed.body).toEqual({ ok: true });
      expect(await list()).toEqual([]);
      // idempotent
      const removedAgain = await post("removeOverlayWidget", { id: w1.id });
      expect(removedAgain.status).toBe(200);
      expect(removedAgain.body).toEqual({ ok: true });

      // ---- general-purpose widget: capabilityId optional ----
      const general = await post("saveOverlayWidget", {
        name: "Star Catcher Game",
        slotsJson: slots("<canvas id='game'></canvas>", "", "root.dataset.game='x';"),
        x: 40,
        y: 68,
        size: 64,
      });
      expect(general.status).toBe(200);
      expect(general.body.id).toBe(2);
      expect(general.body.capabilityId).toBeNull();
      const generalUpdated = await post("saveOverlayWidget", {
        id: 2,
        name: "Star Catcher Game v2",
        slotsJson: slots("<canvas id='game'></canvas>"),
      });
      expect(generalUpdated.status).toBe(200);
      // Omitted capabilityId preserved (still null = general widget).
      expect(generalUpdated.body.capabilityId).toBeNull();
      expect(generalUpdated.body.x).toBe(40);
      expect(generalUpdated.body.size).toBe(64);
      expect((await list()).length).toBe(1);
      // A present but unregistered capability id is still refused.
      const badGeneral = await post("saveOverlayWidget", {
        id: 2,
        name: "Star Catcher Game v2",
        capabilityId: "not.a.real.capability",
        slotsJson: slots(),
      });
      expect(badGeneral.status).toBe(500);
      expect(String(badGeneral.body.error)).toContain("Unknown capability");
      const generalRemoved = await post("removeOverlayWidget", { id: 2 });
      expect(generalRemoved.status).toBe(200);
      expect(await list()).toEqual([]);

      // ---- cap: MAX_OVERLAY_WIDGETS ----
      for (let i = 1; i <= MAX_OVERLAY_WIDGETS; i++) {
        const r = await post("saveOverlayWidget", {
          name: `w${i}`,
          capabilityId: "panels.show",
          slotsJson: slots(`<div>${i}</div>`),
        });
        expect(r.status, `create ${i}`).toBe(200);
      }
      expect((await list()).length).toBe(MAX_OVERLAY_WIDGETS);
      const overCap = await post("saveOverlayWidget", {
        name: "one too many",
        capabilityId: "panels.show",
        slotsJson: slots(),
      });
      expect(overCap.status).toBe(500);
      expect(String(overCap.body.error)).toContain(
        `Overlay widget limit reached (${MAX_OVERLAY_WIDGETS})`,
      );
      expect((await list()).length).toBe(MAX_OVERLAY_WIDGETS);
    } finally {
      try {
        proc.kill("SIGTERM");
      } catch {}
      await proc.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  180_000,
);
