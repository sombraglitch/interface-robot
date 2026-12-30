// User-only avatar mute batch (uncommitted): avatar.muteOn / avatar.muteOff
// over the existing setAvatarMuted setter with USER_ONLY_PERMISSION and the
// shell_layout.avatar.muted ledger. Canvas, agent, and observer callers are
// refused; only caller "user" may invoke.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_CAPABILITY_SPECS,
  capabilityActive,
  type BuiltinHostState,
} from "../client/src/capability-catalog";
import {
  defineCapability,
  invokeCapability,
  registerCapability,
  unregisterCapability,
} from "../client/src/capability-bridge";
import {
  AVATAR_MUTE_COMMANDS,
  AVATAR_MUTE_COMMAND_EVENT,
  avatarMuteCommandMeta,
} from "../client/src/avatar-mute-commands";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

const baseState: BuiltinHostState = {
  transcriptHidden: true,
  page: "canvas",
  canvasHidden: false,
  menuOpen: false,
  inputBarHidden: false,
  previewTerminalOpen: false,
  previewChatOpen: false,
  previewCameraOpen: false,
  trayHidden: false,
  dockOpen: false,
  dockMode: "windows",
  terminalOpen: false,
  activeTracker: "off",
  torchOn: false,
  deckOpen: false,
  capturesOpen: false,
  historyOpen: false,
  handOcclusion: true,
  autoLabelOn: true,
  voiceOn: false,
  chatAudioOn: false,
  canvasClipboardOn: false,
  chatMapOpen: false,
  feedAvailable: false,
  feedRunning: false,
  avatarMuted: false,
};

test("avatar-mute command table has exactly muteOn/muteOff", () => {
  expect(AVATAR_MUTE_COMMANDS.map((c) => c.id)).toEqual([
    "avatar.muteOn",
    "avatar.muteOff",
  ]);
  expect(AVATAR_MUTE_COMMAND_EVENT).toBe(
    "interface-robot:avatar-mute-command",
  );
  expect(avatarMuteCommandMeta("avatar.muteOn")?.label).toBe("Mute avatar");
  expect(avatarMuteCommandMeta("avatar.muteOff")?.label).toBe("Unmute avatar");
  expect(avatarMuteCommandMeta("avatar.muteToggle")).toBeUndefined();
});

test("catalog specs: USER_ONLY_PERMISSION, shell_layout persisted ledger, paired active semantics", () => {
  const on = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "avatar.muteOn");
  const off = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === "avatar.muteOff");
  expect(on).toBeDefined();
  expect(off).toBeDefined();
  expect(on!.family).toBe("avatar-mute");
  expect(off!.family).toBe("avatar-mute");
  expect(on!.target).toBe("on");
  expect(off!.target).toBe("off");
  for (const spec of [on!, off!]) {
    expect(spec.params).toEqual({});
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset: false,
      robotPasses: [],
    });
    expect(spec.ledger).toEqual({
      table: "shell_layout",
      key: "avatar.muted",
      persisted: true,
    });
    expect(spec.ack).toMatchObject({
      includesState: true,
      includesChanged: true,
    });
  }
  const active = (muted: boolean, id: string) =>
    capabilityActive(
      BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!,
      { ...baseState, avatarMuted: muted },
    );
  expect(active(false, "avatar.muteOn")).toBe(false);
  expect(active(false, "avatar.muteOff")).toBe(true);
  expect(active(true, "avatar.muteOn")).toBe(true);
  expect(active(true, "avatar.muteOff")).toBe(false);

  // No extra mute/toggle ids exist.
  for (const forbidden of ["avatar.muteToggle", "avatar.mute", "avatar.unmute"]) {
    expect(BUILTIN_CAPABILITY_IDS, forbidden).not.toContain(forbidden);
  }
});

test("bridge refuses canvas, agent, and observer callers; caller 'user' works", async () => {
  const onSpec = BUILTIN_CAPABILITY_SPECS.find(
    (s) => s.id === "avatar.muteOn",
  )!;
  const offSpec = BUILTIN_CAPABILITY_SPECS.find(
    (s) => s.id === "avatar.muteOff",
  )!;
  let muted = false;
  let invocations = 0;
  const makeDescriptor = (
    spec: typeof onSpec,
    apply: () => void,
  ) =>
    defineCapability({
      id: spec.id,
      label: spec.label,
      params: spec.params,
      permission: spec.permission,
      stateSemantics: spec.stateSemantics,
      persistence: spec.ledger,
      ack: spec.ack,
      current: () => ({ active: spec.target === "on" ? muted : !muted }),
      invoke: async () => {
        const before = muted;
        apply();
        invocations += 1;
        return {
          ok: true as const,
          changed: before !== muted,
          state: { active: true, avatarMuted: muted },
          ledger: spec.ledger,
        };
      },
    });

  const onDesc = makeDescriptor(onSpec, () => {
    muted = true;
  });
  const offDesc = makeDescriptor(offSpec, () => {
    muted = false;
  });
  registerCapability(onDesc);
  registerCapability(offDesc);
  try {
    for (const id of ["avatar.muteOn", "avatar.muteOff"]) {
      const label = id === "avatar.muteOn" ? "Mute avatar" : "Unmute avatar";
      expect(await invokeCapability(id, {}, { caller: "canvas" })).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: `${label} is not available to canvas-authored controls.`,
        },
      });
      expect(await invokeCapability(id, {}, { caller: "agent" })).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: `${label} is not in the orb's capability subset.`,
        },
      });
      expect(await invokeCapability(id, {}, { caller: "observer" })).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: `${label} cannot run from an observer comment.`,
        },
      });
    }
    expect(invocations).toBe(0);
    expect(muted).toBe(false);

    // Explicit user caller is allowed and mutates through the existing state.
    const mute = await invokeCapability("avatar.muteOn", {}, { caller: "user" });
    expect(mute).toMatchObject({ ok: true, changed: true });
    expect(muted).toBe(true);
    expect(onDesc.current()).toEqual({ active: true });
    // Already muted: changed false, ok true.
    const muteAgain = await invokeCapability(
      "avatar.muteOn",
      {},
      { caller: "user" },
    );
    expect(muteAgain).toMatchObject({ ok: true, changed: false });

    const unmute = await invokeCapability("avatar.muteOff", {}, {
      caller: "user",
    });
    expect(unmute).toMatchObject({ ok: true, changed: true });
    expect(muted).toBe(false);
  } finally {
    unregisterCapability(onDesc);
    unregisterCapability(offDesc);
  }
});

test("observer fence and avatar library stay unchanged", () => {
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
  for (const id of ["avatar.muteOn", "avatar.muteOff"]) {
    expect(AVATAR_OBSERVER_COMMANDS).not.toContain(id);
  }
  const out = sanitizeCommands(
    [{ command: "avatar.muteOn" }, { command: "avatar.muteOff" }],
    { observer: true, explicitAsk: true },
  );
  expect(out.some((a) => String(a.command).startsWith("avatar.mute"))).toBe(false);
});

test("App wiring + checklist pins: existing setter, shell_layout ledger, USER_ONLY", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('from "./avatar-mute-commands"');
  expect(app).toContain("const avatarMutedRef = useRef(avatarMuted);");
  expect(app).toContain("avatarMutedRef.current = avatarMuted;");
  expect(app).toContain('"avatar.muteOn": () => setAvatarMuted(true)');
  expect(app).toContain('"avatar.muteOff": () => setAvatarMuted(false)');
  expect(app).toContain('apply: () => avatarMuteCommandHandlers["avatar.muteOn"]()');
  expect(app).toContain('apply: () => avatarMuteCommandHandlers["avatar.muteOff"]()');
  expect(app).toContain("avatarMuted: avatarMutedRef.current");
  expect(app).toContain("window.addEventListener(AVATAR_MUTE_COMMAND_EVENT, onAvatarMuteCommand)");

  const catalog = await readFile(
    join(repoRoot, "client/src/capability-catalog.ts"),
    "utf8",
  );
  expect(catalog).toContain("id: \"avatar.muteOn\"");
  expect(catalog).toContain("id: \"avatar.muteOff\"");
  expect(catalog).toContain("permission: USER_ONLY_PERMISSION");

  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain("User-only avatar mute");
  expect(doc).toContain("(45 descriptor ids across 26 registry entries");
  expect(doc).toContain("**41 legacy** entries");
  expect(doc).toContain("User-only avatar mute: `avatar.muteOn`, `avatar.muteOff` (row `avatar-mute`) — **descriptor · tested · live-proven**");
  expect(doc).toContain("**descriptor · tested · live-proven** (USER_ONLY_PERMISSION pair; throwaway phone-width stage-placement proof");
  expect(doc).toContain("live proof (2026-12-30, user-reported) on deployed blue `8491efe`");
  expect(doc).toContain("the Robot placed the avatar mute stage buttons and the user confirmed they work");
  expect(doc).toContain("hardcoded control look, expected until freeform host-slot work later");
  expect(doc).not.toContain("not yet proven on the live deployment");
});
