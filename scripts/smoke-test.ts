// Smoke test: exercises all 41 actions over HTTP against a running
// standalone server and checks each returns a schema-valid response
// (the server validates responses, so HTTP 200 + no `error` field
// means the round-trip held).
//
// Request payloads are generated from the actions' own Zod request
// schemas (via the stub's schema filler), with overrides where the
// schema alone isn't enough (real image bytes, JSON-string fields,
// the hex-color regex). Run with the stub agent for the AI actions:
//
//   IR_STUB_AGENT=1 bun ./scripts/smoke-test.ts [baseUrl]
//
// Without IR_STUB_AGENT=1 (and without keys) the AI actions fail
// honestly and the test reports that as EXPECTED-FAIL, not a failure.
// speakReply always needs a real TTS key and is checked for the
// honest missing-key error when no key is set.
//
// Usage: bun ./scripts/smoke-test.ts [http://localhost:3000]
// Exit code 0 when every check passes (or fails only as expected).

import { Actions } from "../server/src/actions";
import { fillSchema } from "../server/src/adapters/stub";
import type { z } from "zod";

const BASE = process.argv[2] ?? "http://localhost:3000";
const STUB_MODE = process.env.IR_STUB_AGENT === "1";

// A real 32x32 gradient PNG (2,396 chars, passes min(100)).
const PNG_1X1 =
  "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";
const SLOTS_JSON = JSON.stringify({ html: "<p>hi</p>", css: "", js: "" });
const ELEMENTS_JSON = JSON.stringify([{ kind: "card", text: "hi" }]);

type Check = { action: string; ok: boolean; note: string };
const checks: Check[] = [];

function record(action: string, ok: boolean, note: string): void {
  checks.push({ action, ok, note });
  console.log(`${ok ? "PASS" : "FAIL"} ${action} — ${note}`);
}

function fixPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fixPayload);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "imageBase64") out[k] = PNG_1X1;
      else if (k === "dataBase64") out[k] = PNG_1X1;
      else if (k === "mimeType") out[k] = "image/png";
      else if (k === "thumbColor") out[k] = "#3dff73";
      else if (k === "slotsJson") out[k] = SLOTS_JSON;
      else if (k === "elementsJson") out[k] = ELEMENTS_JSON;
      else out[k] = fixPayload(v);
    }
    return out;
  }
  return value;
}

function payloadFor(action: string): unknown {
  const def = (Actions as Record<string, { request: z.ZodType }>)[
    action
  ];
  if (!def) throw new Error(`No action named ${action}`);
  return fixPayload(fillSchema(def.request));
}

async function call(
  action: string,
  args: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const body = (await res.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  return { status: res.status, body };
}

async function expectOk(
  action: string,
  args: unknown,
): Promise<Record<string, unknown> | null> {
  const { status, body } = await call(action, args);
  if (status === 200 && !body.error) {
    record(action, true, "200, schema-valid response");
    return body;
  }
  record(
    action,
    false,
    `HTTP ${status}: ${String(body.error ?? JSON.stringify(body)).slice(0, 200)}`,
  );
  return null;
}

async function expectHonestError(
  action: string,
  args: unknown,
  mustMention: string,
): Promise<void> {
  const { status, body } = await call(action, args);
  const message = String(body.error ?? "");
  if (
    status === 500 &&
    message.toLowerCase().includes(mustMention.toLowerCase())
  ) {
    record(action, true, `honest error naming ${mustMention}`);
  } else {
    record(
      action,
      false,
      `expected honest error naming ${mustMention}, got HTTP ${status}: ${message.slice(0, 200)}`,
    );
  }
}

const AI_ACTIONS = [
  "chatReply",
  "quickReply",
  "askAboutRegion",
  "askAboutScene",
  "analyzeFrame",
  "analyzeSection",
  "analyzeMedia",
  "identifyItem",
  "reactToNoticed",
  "drawFrame",
  "placeOverlay",
  "webSearch",
  "saveCapture",
];

async function main(): Promise<void> {
  // Server up?
  const health = await fetch(`${BASE}/health`).catch(() => null);
  if (!health?.ok) {
    console.log(`FAIL server — ${BASE}/health did not answer`);
    process.exit(1);
  }
  console.log(`Server OK at ${BASE}`);

  // --- Dock round-trip ---
  const saved = await expectOk("saveDockWindow", payloadFor("saveDockWindow"));
  const dockId =
    typeof saved?.id === "number" ? (saved.id as number) : undefined;
  if (dockId !== undefined) {
    await expectOk("updateDockWindow", {
      ...(payloadFor("updateDockWindow") as Record<string, unknown>),
      id: dockId,
    });
    await expectOk("updateDockWindowThumb", {
      ...(payloadFor("updateDockWindowThumb") as Record<string, unknown>),
      id: dockId,
    });
    const listed = await expectOk("listDockWindows", { limit: 60 });
    const entries = listed?.entries as unknown[] | undefined;
    record(
      "listDockWindows",
      Array.isArray(entries) && entries.length === 1,
      Array.isArray(entries)
        ? `${entries.length} entr${entries.length === 1 ? "y" : "ies"}`
        : "no entries array",
    );
  }

  // --- Canvas memory round-trip (linked to the dock row) ---
  const memArgs = payloadFor("saveCanvasMemory") as Record<string, unknown>;
  memArgs.slots = { html: "<p>hi</p>", css: "", js: "" };
  if (dockId !== undefined) memArgs.dockWindowId = dockId;
  const mem = await expectOk("saveCanvasMemory", memArgs);
  if (mem) {
    const slots = mem.slots as { html?: string } | null;
    const linkOk =
      slots?.html === "<p>hi</p>" && mem.dockWindowId === dockId;
    record(
      "saveCanvasMemory",
      linkOk,
      linkOk ? "slots + dock link stored" : "slots/link mismatch",
    );
  }
  await expectOk("getCanvasMemory", {});

  // --- Tab strip round-trip ---
  // The schema filler leaves `tabs` empty (a valid empty strip), so
  // save one real tab explicitly.
  const tabArgs = {
    tabs: [
      {
        id: "tab-smoke",
        name: "Smoke tab",
        slots: { html: "<p>hi</p>", css: "", js: "" },
        dockWindowId: null,
        libraryId: null,
      },
    ],
    activeTabId: "tab-smoke",
  };
  const savedTabs = await expectOk("saveCanvasTabs", tabArgs);
  if (savedTabs) {
    const tabs = savedTabs.tabs as unknown[] | undefined;
    const activeTabId = savedTabs.activeTabId as string | null;
    record(
      "saveCanvasTabs",
      Array.isArray(tabs) && tabs.length > 0 && typeof activeTabId === "string",
      Array.isArray(tabs)
        ? `${tabs.length} tab(s), active ${activeTabId}`
        : "no tabs array",
    );
    const reloaded = await expectOk("getCanvasTabs", {});
    const reloadedTabs = reloaded?.tabs as unknown[] | undefined;
    record(
      "getCanvasTabs",
      Array.isArray(reloadedTabs) &&
        reloadedTabs.length === (tabs?.length ?? -1),
      "strip persists across reads",
    );
  }

  // --- Interfaces ---
  const iface = await expectOk("saveInterface", payloadFor("saveInterface"));
  const ifaceId =
    typeof iface?.id === "number" ? (iface.id as number) : undefined;
  await expectOk("listInterfaces", { limit: 60 });
  if (ifaceId !== undefined) {
    await expectOk("deleteInterface", { id: ifaceId });
  }

  // --- AI actions (stub or honest failure) ---
  for (const action of AI_ACTIONS) {
    // analyzeMedia needs at least one still or the handler refuses;
    // the schema filler leaves `frames` empty, so supply one.
    const args =
      action === "analyzeMedia"
        ? {
            kind: "image",
            fileName: "test-photo.png",
            frames: [{ dataBase64: PNG_1X1, mimeType: "image/png" }],
            history: [],
          }
        : payloadFor(action);
    if (STUB_MODE) {
      const res = await expectOk(action, args);
      if (res && action === "askAboutRegion") {
        const id = res.id;
        if (typeof id === "number") {
          await expectOk("deleteHistoryEntry", { id });
        }
      }
      if (res && action === "saveCapture") {
        const id = res.id;
        if (typeof id === "number") {
          await expectOk("deleteCapture", { id });
        }
      }
    } else {
      await expectHonestError(action, args, "LLM_API_KEY");
    }
  }
  // analyzeMedia on an audio file: no inference runs — the action
  // returns the honest no-listen answer with the measured file facts.
  const audioRes = await expectOk("analyzeMedia", {
    kind: "audio",
    fileName: "test-song.mp3",
    frames: [],
    history: [],
    audioFacts: { durationSec: 187, format: "audio/mpeg" },
  });
  if (audioRes) {
    const answer = String(audioRes.answer ?? "");
    record(
      "analyzeMedia-audio",
      answer.includes("can't listen") && answer.includes("3:07"),
      "audio returns honest no-listen answer with measured length",
    );
  }
  await expectOk("listHistory", { limit: 30 });
  await expectOk("listCaptures", { limit: 60 });

  // --- Wallpaper round-trip (defaults -> restyle -> default) ---
  const wp0 = await expectOk("getWallpaper", {});
  if (wp0) {
    record("getWallpaper", wp0.intro === null && wp0.canvas === null, "both surfaces on their defaults");
  }
  const wp1 = await expectOk("setWallpaper", {
    intro: null,
    canvas: { style: "starfield", count: 20, color: "cyan", speed: "slow" },
  });
  if (wp1) {
    const c = wp1.canvas as { style?: string } | null;
    record("setWallpaper", c?.style === "starfield", "canvas restyled, intro untouched");
  }
  const wp2 = await expectOk("setWallpaper", { intro: null, canvas: "default" });
  if (wp2) {
    record("setWallpaper-default", wp2.canvas === null, "canvas back to its default");
  }

  // --- Wiring map round-trip (the instruction ledger) ---
  await expectOk("getMap", {});
  const seeded = await expectOk("seedMap", {});
  const seededMap = seeded?.map as
    | { nodes?: Array<{ id: string; text?: string }>; edges?: unknown[] }
    | null
    | undefined;
  if (seededMap?.nodes) {
    record(
      "seedMap-nodes",
      seededMap.nodes.length >= 60 && (seededMap.edges?.length ?? 0) >= 80,
      `${seededMap.nodes.length} pieces, ${seededMap.edges?.length ?? 0} wires`,
    );
    const chatPiece = seededMap.nodes.find((n) => n.id === "ins-chat");
    record(
      "seedMap-guide-text",
      typeof chatPiece?.text === "string" && chatPiece.text.length > 100,
      "instruction pieces carry their actual guide text",
    );
    const savedMap = await expectOk("saveMap", { map: seededMap });
    record(
      "saveMap-roundtrip",
      savedMap !== null &&
        ((savedMap.map as { nodes?: unknown[] } | null)?.nodes?.length ??
          0) === seededMap.nodes.length,
      "edited document saves and reads back",
    );
  }
  await expectOk("resetMap", {});

  // --- Look / proof captures (no inference; stored stills) ---
  const lookCap = await expectOk(
    "saveLookCapture",
    payloadFor("saveLookCapture"),
  );
  const proofCap = await expectOk(
    "saveProofCapture",
    payloadFor("saveProofCapture"),
  );
  const capId =
    typeof lookCap?.id === "number" ? (lookCap.id as number) : undefined;
  if (capId !== undefined) {
    await expectOk("updateCaptureLabel", { id: capId, label: "smoke look" });
    await expectOk("deleteCapture", { id: capId });
  }
  const proofId =
    typeof proofCap?.id === "number" ? (proofCap.id as number) : undefined;
  if (proofId !== undefined) {
    await expectOk("deleteCapture", { id: proofId });
  }

  // --- Script repair (runs on the stored slots) ---
  await expectOk("repairSavedScripts", {});

  // --- speakReply: needs a real TTS key; check the honest error ---
  await expectHonestError(
    "speakReply",
    { text: "Hello from the smoke test." },
    "TTS_API_KEY",
  );

  // --- History caps: an over-long remembered turn is trimmed for
  // the prompt, never rejected (the 1200-character lockout fix).
  // A 2500-char remembered answer + 600-char question must not
  // fail request validation (400); stub answers, no-keys fails
  // honestly on the missing key instead. ---
  const longHistory = await call("chatReply", {
    message: "That's complicated",
    history: [
      { question: "q".repeat(600), answer: "a".repeat(2500) },
    ],
  });
  record(
    "history-trim",
    longHistory.status !== 400,
    `HTTP ${longHistory.status} (not a validation rejection)`,
  );

  // --- Error paths ---
  const unknown = await call("noSuchAction", {});
  record(
    "unknown-action",
    unknown.status === 404,
    `HTTP ${unknown.status}`,
  );
  const badArgs = await call("listDockWindows", { limit: "not-a-number" });
  record(
    "invalid-args",
    badArgs.status === 400,
    `HTTP ${badArgs.status}`,
  );

  // --- Cleanup ---
  await expectOk("clearCanvasMemory", {});
  if (dockId !== undefined) {
    await expectOk("deleteDockWindow", { id: dockId });
    const listed = await expectOk("listDockWindows", { limit: 60 });
    const entries = listed?.entries as unknown[] | undefined;
    record(
      "dock-cleanup",
      Array.isArray(entries) && entries.length === 0,
      "dock empty again",
    );
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(
    `\n${checks.length - failed.length}/${checks.length} checks passed.`,
  );
  if (failed.length > 0) {
    console.log(`Failed: ${failed.map((f) => f.action).join(", ")}`);
    process.exit(1);
  }
}

await main();
