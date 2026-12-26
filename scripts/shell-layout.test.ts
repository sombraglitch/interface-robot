// Shell layout document: normalization (closed enums, clamps, defaults)
// and the stored round-trip through a throwaway server with a temp DB.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  cleanLayoutOrder,
  layoutOrder,
  normalizeShellLayout,
  SHELL_LAYOUT_DEFAULTS,
} from "../server/src/actions/shell";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/shell-layout-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(500) })).ok;
  } catch {
    return false;
  }
}

test("normalization defaults, clamps, and closes the enums", () => {
  expect(normalizeShellLayout(null)).toEqual(SHELL_LAYOUT_DEFAULTS);
  expect(normalizeShellLayout("garbage")).toEqual(SHELL_LAYOUT_DEFAULTS);

  const doc = normalizeShellLayout({
    version: 1,
    chat: { page: "chat", transcriptHidden: false },
    canvas: { hidden: true },
    terminal: { fullscreen: true, termux: false, fontSize: 99, cwd: "/tmp/x" },
    dock: { mode: "library" },
    avatar: { skin: "retro", scale: 99, muted: true },
  });
  expect(doc.chat).toEqual({ page: "chat", transcriptHidden: false });
  expect(doc.canvas.hidden).toBe(true);
  expect(doc.terminal).toEqual({
    fullscreen: true,
    termux: false,
    fontSize: 20,
    cwd: "/tmp/x",
  });
  expect(doc.dock.mode).toBe("library");
  expect(doc.avatar.skin).toBe("retro");
  expect(doc.avatar.scale).toBeLessThanOrEqual(2.8);
  expect(doc.avatar.muted).toBe(true);

  // Invalid enum values fall back to defaults, never through.
  const bad = normalizeShellLayout({
    chat: { page: "mars" },
    dock: { mode: "shelf" },
    avatar: { skin: "hologram", scale: -5 },
  });
  expect(bad.chat.page).toBe("canvas");
  expect(bad.dock.mode).toBe("windows");
  expect(bad.avatar.skin).toBe("orb");
  expect(bad.avatar.scale).toBeGreaterThanOrEqual(0.16);
});

test("capability placements normalize the {capabilityId,x,y,size,color,label} contract", () => {
  expect(SHELL_LAYOUT_DEFAULTS.capabilities.placements).toEqual([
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
  const doc = normalizeShellLayout({
    capabilities: {
      placements: [
        {
          capabilityId: " transcript.toggle ",
          x: 150,
          y: -5,
          size: 999,
          color: "not-a-color",
          label: " Transcript ",
        },
        {
          capabilityId: "transcript.toggle",
          surface: "stage",
          x: 30,
          y: 40,
          size: 44,
          color: "#ff6bd6",
          label: "Stage",
        },
      ],
    },
  });
  expect(doc.capabilities.placements).toEqual([
    {
      capabilityId: "transcript.toggle",
      surface: "canvas",
      x: 100,
      y: 0,
      size: 80,
      color: "#3dff73",
      label: "Transcript",
    },
    {
      capabilityId: "transcript.toggle",
      surface: "stage",
      x: 30,
      y: 40,
      size: 44,
      color: "#ff6bd6",
      label: "Stage",
    },
  ]);
  expect(
    normalizeShellLayout({ capabilities: { placements: [] } }).capabilities
      .placements,
  ).toEqual([]);
});

test("terminalPage normalization: closed mode, clamped chip position", () => {
  expect(SHELL_LAYOUT_DEFAULTS.terminalPage).toEqual({
    mode: "small",
    chipPos: null,
  });
  expect(normalizeShellLayout(null).terminalPage).toEqual({
    mode: "small",
    chipPos: null,
  });
  expect(
    normalizeShellLayout({
      terminalPage: { mode: "termux", chipPos: { x: -12.4, y: 88.6 } },
    }).terminalPage,
  ).toEqual({ mode: "termux", chipPos: { x: 0, y: 89 } });
  // Bad enum mode falls back to default; null chipPos stays null.
  expect(
    normalizeShellLayout({
      terminalPage: { mode: "full", chipPos: null },
    }).terminalPage,
  ).toEqual({ mode: "small", chipPos: null });
});

test("canvasPage normalization: closed mode, clamped chip position", () => {
  expect(SHELL_LAYOUT_DEFAULTS.canvasPage).toEqual({
    mode: "solid",
    chipPos: null,
  });
  expect(normalizeShellLayout(null).canvasPage).toEqual({
    mode: "solid",
    chipPos: null,
  });
  expect(
    normalizeShellLayout({
      canvasPage: { mode: "overlay", chipPos: { x: -3.6, y: 44.4 } },
    }).canvasPage,
  ).toEqual({ mode: "overlay", chipPos: { x: 0, y: 44 } });
  expect(
    normalizeShellLayout({
      canvasPage: { mode: "floaty", chipPos: null },
    }).canvasPage,
  ).toEqual({ mode: "solid", chipPos: null });
  // The pass layout order carries no canvasPage: detached pages own it.
  expect(
    "canvasPage" in layoutOrder.parse({ canvasPage: { mode: "overlay" } }),
  ).toBe(false);
});

test("a pass layout order can never carry a mute flip", async () => {
  // The order schema has no muted field: zod strips it.
  const parsed = layoutOrder.safeParse({
    avatar: { skin: "retro", muted: true },
    chat: { page: "chat" },
  });
  expect(parsed.success).toBe(true);
  if (parsed.success) {
    expect(parsed.data.avatar).toEqual({ skin: "retro" });
    expect("muted" in (parsed.data.avatar ?? {})).toBe(false);
  }
  // The handler cleaner strips it again and drops empty sections.
  expect(
    cleanLayoutOrder({ avatar: { skin: "retro" } } as never),
  ).toEqual({ avatar: { skin: "retro" } });
  expect(cleanLayoutOrder(null)).toBeNull();
  expect(cleanLayoutOrder({} as never)).toBeNull();

  // And the pass response schema carries the same muted-free shape.
  const { drawResponse } = await import("../server/src/actions/canvas");
  const shape = drawResponse.shape.layout.safeParse({
    avatar: { skin: "3d", muted: true },
  });
  expect(shape.success).toBe(true);
  if (shape.success) {
    expect(shape.data).toEqual({ avatar: { skin: "3d" } });
  }
});

test("the shell layout round-trips through the running server", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  const port = freePort();
  const sidecar = freePort();
  for (const sub of ["blobs", "cartridges"]) {
    await mkdir(join(dir, sub), { recursive: true });
  }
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
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  type Doc = typeof SHELL_LAYOUT_DEFAULTS & { stored: boolean };
  const post = async (action: string, args: unknown): Promise<Doc> => {
    const res = await fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Doc;
  };
  try {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !(await healthy(`http://127.0.0.1:${port}/health`))) {
      await sleep(100);
    }

    const initial = await post("getShellLayout", {});
    expect(initial.stored).toBe(false);
    expect(initial.chat.page).toBe("canvas");

    const saved = await post("saveShellLayout", {
      chat: { page: "chat" },
      terminal: { fontSize: 16, cwd: "/tmp/opencode" },
      avatar: { skin: "3d", muted: true },
    });
    expect(saved.stored).toBe(true);
    expect(saved.chat).toEqual({ page: "chat", transcriptHidden: true });
    expect(saved.terminal.fontSize).toBe(16);
    expect(saved.terminal.cwd).toBe("/tmp/opencode");
    expect(saved.avatar.skin).toBe("3d");
    expect(saved.avatar.muted).toBe(true);
    expect(await post("getShellLayout", {})).toEqual(saved);

    // Partial saves merge: touching canvas keeps the rest - including a
    // mute set through the direct save path, which pass orders omit.
    const merged = await post("saveShellLayout", { canvas: { hidden: true } });
    expect(merged.canvas.hidden).toBe(true);
    expect(merged.chat.page).toBe("chat");
    expect(merged.avatar.skin).toBe("3d");
    expect(merged.avatar.muted).toBe(true);

    // Detached terminal page keys persist independently: a partial save
    // of terminalPage never touches the main shell sections, and a main
    // shell save that omits terminalPage never clobbers them.
    const pageSaved = await post("saveShellLayout", {
      terminalPage: { mode: "termux", chipPos: { x: 120.4, y: -5 } },
    });
    expect(pageSaved.terminalPage).toEqual({
      mode: "termux",
      chipPos: { x: 120, y: 0 },
    });
    expect(pageSaved.terminal.fontSize).toBe(16);
    expect(pageSaved.chat.page).toBe("chat");

    const mainSaved = await post("saveShellLayout", {
      chat: { page: "canvas" },
      terminal: { fullscreen: true },
    });
    expect(mainSaved.terminalPage).toEqual(pageSaved.terminalPage);
    expect(await post("getShellLayout", {})).toEqual(mainSaved);

    // Detached canvas page keys persist independently the same way:
    // a canvasPage save never touches the main shell sections, and a
    // main shell save that omits canvasPage never clobbers them.
    const canvasSaved = await post("saveShellLayout", {
      canvasPage: { mode: "overlay", chipPos: { x: 300.6, y: -2 } },
    });
    expect(canvasSaved.canvasPage).toEqual({
      mode: "overlay",
      chipPos: { x: 301, y: 0 },
    });
    expect(canvasSaved.terminal.fontSize).toBe(16);
    expect(canvasSaved.terminalPage).toEqual(pageSaved.terminalPage);

    const mainSaved2 = await post("saveShellLayout", {
      canvas: { hidden: true },
    });
    expect(mainSaved2.canvasPage).toEqual(canvasSaved.canvasPage);
    expect(await post("getShellLayout", {})).toEqual(mainSaved2);

    // Capability placements persist in shell_layout and are preserved by
    // unrelated partial shell saves.
    const placed = await post("saveShellLayout", {
      capabilities: {
        placements: [
          {
            capabilityId: "transcript.toggle",
            surface: "canvas",
            x: 20,
            y: 30,
            size: 52,
            color: "#ff6bd6",
            label: "Transcript",
          },
        ],
      },
    });
    expect(placed.capabilities.placements).toEqual([
      {
        capabilityId: "transcript.toggle",
        surface: "canvas",
        x: 20,
        y: 30,
        size: 52,
        color: "#ff6bd6",
        label: "Transcript",
      },
    ]);
    const afterPlacement = await post("saveShellLayout", {
      canvas: { hidden: false },
    });
    expect(afterPlacement.capabilities.placements).toEqual(
      placed.capabilities.placements,
    );
    expect((await post("getShellLayout", {})).capabilities.placements).toEqual(
      placed.capabilities.placements,
    );

    // Removing ALL placements persists an explicit []: the default transcript
    // placement must not come back on read or after an unrelated partial save.
    const emptied = await post("saveShellLayout", {
      capabilities: { placements: [] },
    });
    expect(emptied.capabilities.placements).toEqual([]);
    expect(
      (await post("getShellLayout", {})).capabilities.placements,
    ).toEqual([]);
    const afterEmptyPartial = await post("saveShellLayout", {
      canvas: { hidden: true },
    });
    expect(afterEmptyPartial.capabilities.placements).toEqual([]);
    expect(
      (await post("getShellLayout", {})).capabilities.placements,
    ).toEqual([]);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
