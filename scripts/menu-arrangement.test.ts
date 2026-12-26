// Menu arrangement (the UI Manager's first document): normalization enforces
// protected controls, and the document round-trips through a throwaway server
// with a temp SQLite DB. Nothing live is touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { CONTROL_GROUPS, CONTROL_REGISTRY } from "../client/src/registry";
import { normalizeMenuArrangement } from "../server/src/actions/menu";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/menu-arrangement-test-";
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

test("normalization enforces protected controls and keeps every control", () => {
  const base = normalizeMenuArrangement(null);
  for (const group of CONTROL_GROUPS) {
    expect(base.tabs[group]).toEqual(
      CONTROL_REGISTRY.filter((def) => def.tab === group).map((def) => def.id),
    );
  }

  // Reorder, duplicate, unknown id, and try to remove protected entries.
  const arranged = normalizeMenuArrangement({
    version: 1,
    tabs: {
      camera: ["look", "look", "nope", "media"],
      stage: ["capture-still"],
      settings: ["how-it-works"],
    },
  });
  // Named ids lead, deduped, unknown dropped...
  expect(arranged.tabs.camera.slice(0, 3)).toEqual([
    "camera-power",
    "look",
    "media",
  ]);
  // ...but a protected control keeps its registry position whatever was sent.
  expect(arranged.tabs.camera[0]).toBe("camera-power");
  expect(arranged.tabs.stage.slice(0, 2)).toEqual(["chat-chip", "menu-button"]);
  // Nothing is ever lost.
  for (const group of CONTROL_GROUPS) {
    const all = CONTROL_REGISTRY.filter((def) => def.tab === group)
      .map((def) => def.id)
      .sort();
    expect([...arranged.tabs[group]].sort()).toEqual(all);
  }
  // Malformed input normalizes to the default, never throws.
  expect(normalizeMenuArrangement("garbage")).toEqual(base);
  expect(normalizeMenuArrangement({ tabs: { camera: "not-a-list" } })).toEqual(
    base,
  );
  expect(normalizeMenuArrangement({ tabs: { nope: ["x"] } })).toEqual(base);
});

test("the passes carry a menu order field", async () => {
  const { drawResponse, placeResponse } = await import(
    "../server/src/actions/canvas"
  );
  for (const schema of [drawResponse, placeResponse]) {
    expect(schema.shape.menu.safeParse(null).success).toBe(true);
    expect(
      schema.shape.menu.safeParse({ tabs: { controls: ["transcript"] } })
        .success,
    ).toBe(true);
    // Junk is rejected by the same normalization schema the action uses.
    expect(schema.shape.menu.safeParse({ tabs: { controls: "nope" } }).success).toBe(
      false,
    );
  }
});

test("a partial named group keeps omitted ids in their stored relative order", () => {
  const current = normalizeMenuArrangement({
    version: 1,
    tabs: {
      controls: ["panels", "transcript", "live-ai", "tracker"],
      camera: [
        "camera-power",
        "media",
        "look",
        "selfie-flip",
        "pause-resume",
        "flashlight",
        "hide-feed",
        "restart-camera",
        "live-camera-return",
        "restart-video",
      ],
    },
  });
  const partial = normalizeMenuArrangement(
    { tabs: { controls: ["tracker"] } },
    current,
  );
  // Named id leads; the omitted Controls ids keep panels -> transcript ->
  // live-ai (their stored relative order), not registry order.
  expect(partial.tabs.controls).toEqual([
    "tracker",
    "panels",
    "transcript",
    "live-ai",
  ]);
  // Untouched groups keep their stored order.
  expect(partial.tabs.camera).toEqual(current.tabs.camera);

  // A named group with an empty list keeps the stored order unchanged.
  expect(
    normalizeMenuArrangement({ tabs: { controls: [] } }, current).tabs.controls,
  ).toEqual(["panels", "transcript", "live-ai", "tracker"]);
  // Protected camera-power stays first even when another id is named first.
  expect(
    normalizeMenuArrangement(
      { tabs: { camera: ["media"] } },
      current,
    ).tabs.camera.slice(0, 3),
  ).toEqual(["camera-power", "media", "look"]);
});

test("the arrangement round-trips through the running server", async () => {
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
  type Doc = { version: 1; tabs: Record<string, string[]> };
  const ids = (doc: Doc, group: string): string[] => doc.tabs[group] ?? [];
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

    // Nothing stored: the registry's own order.
    const initial = await post("getMenuArrangement", {});
    expect(ids(initial, "camera")[0]).toBe("camera-power");

    // The agent reorders: stored, normalized, and read back.
    const saved = await post("saveMenuArrangement", {
      tabs: { controls: ["transcript"] },
    });
    expect(ids(saved, "controls")[0]).toBe("transcript");
    expect(await post("getMenuArrangement", {})).toEqual(saved);

    // A later partial save named only for another group keeps the stored
    // order of every unnamed group (regression: it used to reset them to
    // registry order).
    const partial = await post("saveMenuArrangement", {
      tabs: { camera: ["media"] },
    });
    expect(ids(partial, "controls")[0]).toBe("transcript");
    expect(ids(partial, "camera").slice(0, 2)).toEqual([
      "camera-power",
      "media",
    ]);
    const roundTripped = await post("getMenuArrangement", {});
    expect(ids(roundTripped, "controls")[0]).toBe("transcript");
    expect(ids(roundTripped, "camera").slice(0, 2)).toEqual([
      "camera-power",
      "media",
    ]);

    // Protected entries survive even an empty list on the wire; an empty
    // named group is a partial list with no named ids, so it preserves the
    // stored order (media stays first after locked camera-power) instead of
    // resetting to registry order.
    const enforced = await post("saveMenuArrangement", {
      tabs: { camera: [], stage: [] },
    });
    expect(ids(enforced, "camera")[0]).toBe("camera-power");
    expect(ids(enforced, "camera")[1]).toBe("media");
    expect(ids(enforced, "controls")[0]).toBe("transcript");
    expect(ids(enforced, "stage").slice(0, 2)).toEqual([
      "chat-chip",
      "menu-button",
    ]);

    // A complete affected-tab order is stored exactly as sent (the agent's
    // full-tab contract / the drag UI's persistence shape).
    const fullControls = ["panels", "transcript", "live-ai", "tracker"];
    const fullSaved = await post("saveMenuArrangement", {
      tabs: { controls: fullControls },
    });
    expect(ids(fullSaved, "controls")).toEqual(fullControls);
    expect(ids(await post("getMenuArrangement", {}), "controls")).toEqual(
      fullControls,
    );
    // A partial save within that touched tab preserves the omitted ids in
    // their stored relative order (panels -> transcript -> live-ai).
    const partialInTab = await post("saveMenuArrangement", {
      tabs: { controls: ["tracker"] },
    });
    expect(ids(partialInTab, "controls")).toEqual([
      "tracker",
      "panels",
      "transcript",
      "live-ai",
    ]);
  } finally {
    try {
      proc.kill("SIGTERM");
    } catch {}
    await proc.exited;
    await rm(dir, { recursive: true, force: true });
  }
}, 60_000);
