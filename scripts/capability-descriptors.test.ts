// Table-driven capability descriptor contract (checklist:
// invoke/state/ack/persistence/permission/invalid) over the built-in catalog,
// plus pins that App registers the catalog through defineCapability and keeps
// every fence/legacy subset intact.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  defineCapability,
  invokeCapability,
  registerCapability,
  unregisterCapability,
  type CapabilityDescriptor,
} from "../client/src/capability-bridge";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  CAPABILITY_SPECIAL_CASE_ALLOWLIST,
  capabilityActive,
  capabilityHostContext,
  type BuiltinHostState,
} from "../client/src/capability-catalog";
import { CONTROL_REGISTRY } from "../client/src/registry";
import {
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
  AVATAR_INPUTBAR_COMMANDS,
  AVATAR_MENU_COMMANDS,
} from "../upgrades/avatar/action-library";
import { AVATAR_OBSERVER_COMMANDS } from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

const EXPECTED_IDS = [
  "transcript.show",
  "transcript.hide",
  "transcript.toggle",
  "chat.show",
  "chat.hide",
  "canvas.show",
  "canvas.hide",
  "menu.open",
  "menu.close",
  "inputbar.hide",
  "inputbar.show",
];

test("built-in catalog covers the transcript proof + chat/canvas/menu/input batch and preserves subsets", () => {
  expect(BUILTIN_CAPABILITY_IDS).toEqual(EXPECTED_IDS);
  expect(new Set(BUILTIN_CAPABILITY_IDS).size).toBe(EXPECTED_IDS.length);
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(spec.label.length).toBeGreaterThan(0);
    expect(spec.params).toEqual({});
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    });
    expect(["shell_layout", "session"]).toContain(spec.ledger.table);
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(spec.id);
  }
  expect(AVATAR_CHAT_COMMANDS).toEqual([
    "chat.show",
    "chat.hide",
    "transcript.show",
    "transcript.hide",
  ]);
  expect(AVATAR_CANVAS_COMMANDS).toEqual([
    "canvas.show",
    "canvas.hide",
    "canvas.toggle",
  ]);
  expect(AVATAR_MENU_COMMANDS).toEqual([
    "menu.open",
    "menu.close",
    "menu.toggle",
  ]);
  expect(AVATAR_INPUTBAR_COMMANDS).toEqual([
    "inputbar.hide",
    "inputbar.show",
    "inputbar.move",
    "inputbar.recolor",
  ]);
  expect(AVATAR_OBSERVER_COMMANDS).toEqual([
    "face.set_emotion",
    "eyes.look",
    "body.spin",
    "body.bounce",
    "body.squish",
    "body.glitch",
    "fx.hearts",
    "fx.ripple",
    "glow.pulse",
  ]);
});

const stateForFamily = (
  spec: (typeof BUILTIN_CAPABILITY_SPECS)[number],
  familyOn: boolean,
): BuiltinHostState => ({
  transcriptHidden: spec.family === "transcript" ? !familyOn : true,
  page: spec.family === "chat" ? (familyOn ? "chat" : "canvas") : "canvas",
  canvasHidden: spec.family === "canvas" ? !familyOn : false,
  menuOpen: spec.family === "menu" ? familyOn : false,
  inputBarHidden: spec.family === "inputbar" ? !familyOn : false,
});

test("paired descriptors are active only when their own target state is true", () => {
  const offState: BuiltinHostState = {
    transcriptHidden: true,
    page: "canvas",
    canvasHidden: false,
    menuOpen: false,
    inputBarHidden: false,
  };
  const onState: BuiltinHostState = {
    transcriptHidden: false,
    page: "chat",
    canvasHidden: true,
    menuOpen: true,
    inputBarHidden: true,
  };
  const expectedOff: Record<string, boolean> = {
    "transcript.show": false,
    "transcript.hide": true,
    "transcript.toggle": false,
    "chat.show": false,
    "chat.hide": true,
    "canvas.show": true,
    "canvas.hide": false,
    "menu.open": false,
    "menu.close": true,
    "inputbar.hide": false,
    "inputbar.show": true,
  };
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(capabilityActive(spec, offState), spec.id).toBe(expectedOff[spec.id]!);
    expect(capabilityActive(spec, onState), spec.id).toBe(!expectedOff[spec.id]!);
  }
  expect(capabilityHostContext(offState).active).toEqual(expectedOff);
  expect(capabilityHostContext(onState).active).toEqual(
    Object.fromEntries(
      Object.entries(expectedOff).map(([id, active]) => [id, !active]),
    ),
  );
  // The active state is target-specific, not a shared family flag.
  expect(expectedOff["canvas.show"]).toBe(true);
  expect(expectedOff["canvas.hide"]).toBe(false);
  expect(expectedOff["menu.open"]).toBe(false);
  expect(expectedOff["menu.close"]).toBe(true);
  expect(expectedOff["inputbar.hide"]).toBe(false);
  expect(expectedOff["inputbar.show"]).toBe(true);
});

test("every catalog entry passes the shared descriptor contract table", async () => {
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    // Start with this descriptor's target inactive, then invoking it makes
    // its own target active (active=true only when the target is true).
    const initialBase = spec.target === "on" ? false : true;
    let state = stateForFamily(spec, initialBase);
    let active = capabilityActive(spec, state);
    const finalState = stateForFamily(spec, !initialBase);
    const descriptor = defineCapability({
      id: spec.id,
      label: spec.label,
      params: spec.params,
      permission: spec.permission,
      stateSemantics: spec.stateSemantics,
      persistence: spec.ledger,
      ack: spec.ack,
      current: () => ({ active }),
      invoke: async () => {
        state = finalState;
        active = capabilityActive(spec, state);
        return {
          ok: true,
          changed: true,
          state: { active },
          ledger: spec.ledger,
        };
      },
    });
    // Checklist fields present and current() reflects host truth.
    expect(descriptor.id).toBe(spec.id);
    expect(descriptor.params).toEqual(spec.params);
    expect(descriptor.current()).toEqual({ active: false });
    registerCapability(descriptor);
    try {
      // Valid invoke: ack carries post-state + persistence classification.
      const ok = await invokeCapability(spec.id, {}, { caller: "user" });
      expect(ok).toEqual({
        ok: true,
        changed: true,
        state: { active: true },
        ledger: spec.ledger,
      });
      expect(descriptor.current()).toEqual({ active: true });
      // Invalid params are refused by the bridge before the handler runs.
      const invalid = await invokeCapability(spec.id, { __bogus: 1 });
      expect(invalid).toEqual({
        ok: false,
        error: {
          code: "invalid-params",
          message: `Unknown parameter "__bogus" for ${spec.id}.`,
        },
      });
      // Observer fence: none of the catalog is expressible by an observer.
      expect(
        await invokeCapability(spec.id, {}, { caller: "observer" }),
      ).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: `${spec.label} cannot run from an observer comment.`,
        },
      });
      // Agent/canvas callers are allowed for this safe subset.
      expect(
        await invokeCapability(spec.id, {}, { caller: "agent" }),
      ).toMatchObject({ ok: true });
      expect(
        await invokeCapability(spec.id, {}, { caller: "canvas" }),
      ).toMatchObject({ ok: true });
    } finally {
      unregisterCapability(descriptor);
    }
  }
});

test("registerCapability rejects duplicate ids", () => {
  const base: CapabilityDescriptor = {
    id: "test.duplicate",
    label: "Duplicate",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
    persistence: { table: "session", key: "dup", persisted: false },
    ack: {
      includesState: true,
      includesChanged: true,
      errorCodes: ["invalid-params", "forbidden", "failed"],
    },
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  const first = defineCapability(base);
  const second = defineCapability({ ...base, label: "Duplicate 2" });
  registerCapability(first);
  try {
    expect(() => registerCapability(second)).toThrow(
      'Capability "test.duplicate" is already registered.',
    );
  } finally {
    unregisterCapability(first);
  }
});

test("defineCapability rejects a descriptor missing any checklist field", () => {
  const base: CapabilityDescriptor = {
    id: "test.check",
    label: "Check",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
    persistence: { table: "session", key: "check", persisted: false },
    ack: {
      includesState: true,
      includesChanged: true,
      errorCodes: ["invalid-params", "forbidden", "failed"],
    },
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  expect(defineCapability(base).label).toBe("Check");
  expect(() => defineCapability({ ...base, id: " " })).toThrow(
    "non-empty id",
  );
  expect(() => defineCapability({ ...base, label: "" })).toThrow(
    "non-empty label",
  );
  expect(() =>
    defineCapability({
      ...base,
      permission: { ...base.permission, observer: "yes" as never },
    }),
  ).toThrow("permission.observer boolean");
  expect(() =>
    defineCapability({
      ...base,
      stateSemantics: { activeMeans: "", inactiveMeans: "off" },
    }),
  ).toThrow("stateSemantics.activeMeans");
  expect(() =>
    defineCapability({
      ...base,
      persistence: { table: "", persisted: false },
    }),
  ).toThrow("persistence.table");
  expect(() =>
    defineCapability({
      ...base,
      ack: { includesState: false, includesChanged: true, errorCodes: ["failed"] },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({
      ...base,
      ack: { includesState: true, includesChanged: true, errorCodes: [] },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({
      ...base,
      ack: {
        includesState: true,
        includesChanged: true,
        errorCodes: ["not-a-code" as never],
      },
    }),
  ).toThrow("ack.includesState/includesChanged");
  expect(() =>
    defineCapability({ ...base, current: null as never }),
  ).toThrow("current() function");
  expect(() =>
    defineCapability({ ...base, invoke: null as never }),
  ).toThrow("invoke() function");
});

test("App registers every catalog id through defineCapability and existing handlers only", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("BUILTIN_CAPABILITY_SPECS.map((spec) =>");
  expect(app).toContain("defineCapability({");
  expect(app).toContain("for (const descriptor of descriptors) registerCapability(descriptor);");
  expect(app).toContain('chatCommandHandlers["transcript.show"]');
  expect(app).toContain('chatCommandHandlers["transcript.hide"]');
  expect(app).toContain('chatCommandHandlers["transcript.toggle"]');
  expect(app).toContain("chatCommandHandlers[next ? \"chat.show\" : \"chat.hide\"]()");
  expect(app).toContain("runCanvasCommandRef.current(next ? \"canvas.hide\" : \"canvas.show\")");
  expect(app).toContain('menuCommandHandlers["menu.open"]()');
  expect(app).toContain('menuCommandHandlers["menu.close"]()');
  expect(app).toContain('inputBarCommandHandlers["inputbar.hide"]()');
  expect(app).toContain('inputBarCommandHandlers["inputbar.show"]()');
  expect(app).toContain('table: "session"');
  expect(app).toContain("capabilityActive(spec, snapshot)");
  expect(app).toContain("capabilityHostContext({");
});

test("migration checklist covers exactly CONTROL_REGISTRY and marks batch one live-proven", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  const rowIds = [...doc.matchAll(/^\| `([^`]+)` ·/gm)].map((m) => m[1]!);
  expect(rowIds.length).toBe(CONTROL_REGISTRY.length);
  expect([...rowIds].sort()).toEqual(
    CONTROL_REGISTRY.map((def) => def.id).sort(),
  );
  expect(new Set(rowIds).size).toBe(CONTROL_REGISTRY.length);
  const rowFor = (id: string): string =>
    doc.split("\n").find((line) => line.startsWith(`| \`${id}\` ·`)) ?? "";
  expect(rowFor("transcript")).toContain("live-proven");
  for (const id of [
    "chat-chip",
    "canvas-chip",
    "menu-button",
    "input-bar",
  ]) {
    expect(rowFor(id), id).toContain("tested");
    expect(rowFor(id), id).toContain("live-proven");
  }
  // Live proof is representative, not exhaustive: accessible panel
  // buttons were tapped live and paired states flip correctly, but
  // some opposite buttons are inaccessible when the panel/page hides.
  expect(doc).toContain("representative panel proof");
  expect(doc).toContain("not every id was directly tapped");
  expect(doc).not.toContain("all 8 authored panel buttons pressed");
  // The proof process cites the inspected saved-dock Capability Lab
  // panel: attribute-driven state, no cached local on/off, and the
  // TOGGLE / 3× timer triggers re-reading host state per invocation.
  expect(doc).toContain("CAPABILITY LAB / Visibility toggles");
  expect(doc).toContain("dataset.capabilityActive");
  expect(doc).toContain("no cached local on/off variable");
  expect(doc).toContain("api.invokeCapability(id)");
  expect(doc).toContain("api.after(3000");
  // Every catalog id must be present in the checklist (no descriptor drift).
  for (const id of BUILTIN_CAPABILITY_IDS) {
    expect(doc, id).toContain(id);
  }
  const rowForFamily: Record<string, string> = {
    transcript: "transcript",
    chat: "chat-chip",
    canvas: "canvas-chip",
    menu: "menu-button",
    inputbar: "input-bar",
  };
  for (const spec of BUILTIN_CAPABILITY_SPECS) {
    expect(rowFor(rowForFamily[spec.family]!), spec.id).toContain("descriptor");
  }
});

test("registered capabilities have no special-case execution paths outside the explicit allowlist", async () => {
  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  const handlerMapStart = app.indexOf("const handlers: Record<");
  expect(handlerMapStart).toBeGreaterThan(-1);
  const effectStart = app.lastIndexOf("useEffect(() => {", handlerMapStart);
  const regEndMarker =
    "for (const descriptor of descriptors) registerCapability(descriptor);";
  const regEnd = app.indexOf(regEndMarker, handlerMapStart);
  expect(effectStart).toBeGreaterThan(-1);
  expect(regEnd).toBeGreaterThan(handlerMapStart);
  const effectEnd = app.indexOf("}, []);", regEnd);
  expect(effectEnd).toBeGreaterThan(regEnd);
  const outside =
    app.slice(0, effectStart) +
    app.slice(effectEnd + "}, []);".length);
  const registered = new Set(BUILTIN_CAPABILITY_IDS);
  const specialCases = outside
    .split("\n")
    .map((line) => line.trim().replace(/,$/, ""))
    .filter(
      (line) =>
        /(?:chatCommandHandlers|menuCommandHandlers|canvasCommandHandlers|inputBarCommandHandlers)\s*\[/
          .test(line) ||
        /runCanvasCommandRef\.current\(/.test(line),
    )
    .filter((line) =>
      [...registered].some((id) => line.includes(`"${id}"`)),
    );
  expect(specialCases).toEqual([...CAPABILITY_SPECIAL_CASE_ALLOWLIST]);
});

test("prompt and API docs list the exact descriptor-backed ids", async () => {
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  const api = await readFile(join(repoRoot, "API.md"), "utf8");
  for (const id of EXPECTED_IDS) {
    expect(canvas).toContain(id);
    expect(api).toContain(id);
  }
  expect(canvas).toContain("Unknown capability");
  expect(api).toContain("Unknown capability");
});
