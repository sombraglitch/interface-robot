// Dock window slot envelope cap: legal SLOT_CAPS windows serialize larger
// than the old 80,000-char envelope and must save/update; per-slot SLOT_CAPS
// stay enforced. Runs against a throwaway server + temp SQLite DB.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  assertDockWindowSlots,
  DOCK_SLOTS_JSON_MAX,
} from "../server/src/actions/dock";
import { SLOT_CAPS } from "../server/src/actions/shared";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/dock-save-test-";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): number {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = s.port;
  s.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

test("assertDockWindowSlots enforces per-slot SLOT_CAPS, and JSON max exceeds them", () => {
  expect(DOCK_SLOTS_JSON_MAX).toBeGreaterThan(
    SLOT_CAPS.html + SLOT_CAPS.css + SLOT_CAPS.js,
  );
  const maxSlots = {
    html: "<div>" + "x".repeat(SLOT_CAPS.html - 11) + "</div>",
    css: "/*" + "y".repeat(SLOT_CAPS.css - 4) + "*/",
    js: "//" + "z".repeat(SLOT_CAPS.js - 2),
  };
  expect(maxSlots.html.length).toBe(SLOT_CAPS.html);
  expect(maxSlots.css.length).toBe(SLOT_CAPS.css);
  expect(maxSlots.js.length).toBe(SLOT_CAPS.js);
  const json = JSON.stringify(maxSlots);
  expect(json.length).toBeGreaterThan(80_000);
  expect(json.length).toBeLessThanOrEqual(DOCK_SLOTS_JSON_MAX);
  expect(() => assertDockWindowSlots(json)).not.toThrow();
  expect(() =>
    assertDockWindowSlots(
      JSON.stringify({ ...maxSlots, html: maxSlots.html + "x" }),
    ),
  ).toThrow(/too big to fit in the dock/);
});

test("saveDockWindow and updateDockWindow accept windows above 80k JSON under SLOT_CAPS", async () => {
  const dir = await mkdtemp(TEST_PREFIX);
  const port = freePort();
  const sidecar = freePort();
  for (const sub of ["blobs", "cartridges", "run"]) {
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
      SUPERVISOR_LOG_DIR: join(dir, "run"),
      DATABASE_URL: `file:${join(dir, "app.db")}`,
      BLOB_DIR: join(dir, "blobs"),
      SIDECAR_DIR: join(dir, "cartridges"),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const postRaw = async (action: string, args: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, body };
  };
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline && !up) {
      try {
        up = (await fetch(`http://127.0.0.1:${port}/health`)).ok;
      } catch {
        await sleep(100);
      }
    }
    expect(up).toBe(true);

    // 1. Full SLOT_CAPS window: ~108k raw -> ~108k JSON (> 80k old cap).
    const maxSlots = {
      html: "<div>" + "a".repeat(SLOT_CAPS.html - 11) + "</div>",
      css: "/*" + "b".repeat(SLOT_CAPS.css - 4) + "*/",
      js: "//" + "c".repeat(SLOT_CAPS.js - 2),
    };
    const saved = await postRaw("saveDockWindow", {
      name: "Max size window",
      list: "windows",
      slotsJson: JSON.stringify(maxSlots),
      thumbGlyph: "▣",
      thumbColor: "#3dff73",
      thumbAnim: "pulse",
    });
    expect(saved.status).toBe(200);
    const id = (saved.body as { id: number }).id;

    // 2. Quote/backslash-heavy slots: raw ~76k chars, JSON >140k after escaping.
    const escapedSlots = {
      html: '<div title="x">' + '\\"'.repeat(12_000) + "</div>",
      css: "/*" + "\\".repeat(20_000) + "*/",
      js: "//" + '"\\'.repeat(14_000),
    };
    expect(escapedSlots.html.length).toBeLessThanOrEqual(SLOT_CAPS.html);
    expect(escapedSlots.css.length).toBeLessThanOrEqual(SLOT_CAPS.css);
    expect(escapedSlots.js.length).toBeLessThanOrEqual(SLOT_CAPS.js);
    const escapedJson = JSON.stringify(escapedSlots);
    expect(escapedJson.length).toBeGreaterThan(120_000);
    expect(escapedJson.length).toBeLessThanOrEqual(DOCK_SLOTS_JSON_MAX);
    const updated = await postRaw("updateDockWindow", {
      id,
      name: "Max size window",
      slotsJson: escapedJson,
      thumbGlyph: "▣",
      thumbColor: "#3dff73",
      thumbAnim: "pulse",
    });
    expect(updated.status).toBe(200);

    // 3. Real per-slot cap still rejected with the friendly message.
    const overSlot = await postRaw("updateDockWindow", {
      id,
      name: "Max size window",
      slotsJson: JSON.stringify({ ...maxSlots, js: "z".repeat(SLOT_CAPS.js + 1) }),
      thumbGlyph: "▣",
      thumbColor: "#3dff73",
      thumbAnim: "pulse",
    });
    expect(overSlot.status).not.toBe(200);
    expect(String(overSlot.body.error)).toContain("too big to fit in the dock");

    // 4. Absurd envelope above DOCK_SLOTS_JSON_MAX still refused by schema.
    const overEnvelope = await postRaw("saveDockWindow", {
      name: "Too much JSON",
      slotsJson: `"${"a".repeat(DOCK_SLOTS_JSON_MAX + 10)}"`,
      thumbGlyph: "▣",
    });
    expect(overEnvelope.status).toBe(400);

    // 5. Only the one row, holding the latest update.
    const list = await postRaw("listDockWindows", { limit: 10 });
    const entries = (list.body as { entries: { id: number; slotsJson: string }[] }).entries;
    expect(entries.length).toBe(1);
    const entry = entries.at(0);
    expect(entry?.id).toBe(id);
    expect(entry?.slotsJson).toBe(escapedJson);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
