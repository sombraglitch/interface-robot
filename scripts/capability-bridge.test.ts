// Capability bridge: generic descriptor validation/permissions plus the
// transcript.show/hide host registration that makes the menu toggle and the
// agent's chat.command use the same capability id and ledger key.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  getCapabilityDescriptor,
  invokeCapability,
  isRegisteredCapability,
  listCapabilities,
  registerCapability,
  unregisterCapability,
  type CapabilityDescriptor,
} from "../client/src/capability-bridge";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";
import {
  capabilityAuthoringRelevant,
  capabilityStateLines,
} from "../server/src/actions/capability-index";
import { updateCapabilityElement } from "../client/src/capability-dom";

const repoRoot = join(import.meta.dir, "..");

const TEST_META = {
  stateSemantics: { activeMeans: "on", inactiveMeans: "off" },
  persistence: { table: "session", key: "test", persisted: false },
  ack: {
    includesState: true,
    includesChanged: true,
    errorCodes: ["invalid-params", "forbidden", "failed"] as const,
  },
};

test("invokeCapability validates id, params, and caller permission with truthful results", async () => {
  let hidden = true;
  const descriptor: CapabilityDescriptor = {
    id: "test.probe.set",
    label: "Probe",
    params: {
      mode: { type: "enum", values: ["on", "off"], required: true },
    },
    permission: {
      explicitAsk: true,
      observer: false,
      avatarSubset: false,
      robotPasses: [],
    },
    ...TEST_META,
    current: () => ({ active: !hidden, hidden }),
    invoke: async (params) => {
      if (params.mode === "on") hidden = false;
      else hidden = true;
      return {
        ok: true,
        changed: true,
        state: { hidden },
        ledger: { table: "shell_layout", key: "test", persisted: true },
      };
    },
  };
  registerCapability(descriptor);
  expect(isRegisteredCapability(descriptor.id)).toBe(true);
  expect(listCapabilities().some((d) => d.id === descriptor.id)).toBe(true);
  expect(getCapabilityDescriptor(descriptor.id)?.label).toBe("Probe");

  expect(await invokeCapability("test.missing")).toEqual({
    ok: false,
    error: {
      code: "not-found",
      message: 'Unknown capability "test.missing".',
    },
  });
  expect(await invokeCapability(descriptor.id, {})).toEqual({
    ok: false,
    error: {
      code: "invalid-params",
      message: 'Missing required parameter "mode" for test.probe.set.',
    },
  });
  expect(await invokeCapability(descriptor.id, { mode: "on", extra: 1 })).toEqual({
    ok: false,
    error: {
      code: "invalid-params",
      message: 'Unknown parameter "extra" for test.probe.set.',
    },
  });
  expect(
    await invokeCapability(descriptor.id, { mode: "on" }, { caller: "observer" }),
  ).toEqual({
    ok: false,
    error: {
      code: "forbidden",
      message: "Probe cannot run from an observer comment.",
    },
  });
  expect(
    await invokeCapability(descriptor.id, { mode: "on" }, { caller: "agent" }),
  ).toEqual({
    ok: false,
    error: {
      code: "forbidden",
      message: "Probe is not in the orb's capability subset.",
    },
  });

  const ok = await invokeCapability(descriptor.id, { mode: "on" });
  expect(ok).toEqual({
    ok: true,
    changed: true,
    state: { hidden: false },
    ledger: { table: "shell_layout", key: "test", persisted: true },
  });
  expect(descriptor.current()).toEqual({ active: true, hidden: false });

  unregisterCapability(descriptor);
  expect(isRegisteredCapability(descriptor.id)).toBe(false);
});

test("explicit-ask descriptors refuse non-user calls without an explicit ask", async () => {
  const descriptor: CapabilityDescriptor = {
    id: "test.explicit",
    label: "Explicit only",
    params: {},
    permission: {
      explicitAsk: true,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    ...TEST_META,
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  registerCapability(descriptor);
  try {
    for (const caller of ["agent", "canvas"] as const) {
      expect(await invokeCapability(descriptor.id, {}, { caller })).toEqual({
        ok: false,
        error: {
          code: "forbidden",
          message: "Explicit only needs an explicit ask before it can run.",
        },
      });
    }
    expect(
      await invokeCapability(descriptor.id, {}, { caller: "observer" }),
    ).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message: "Explicit only cannot run from an observer comment.",
      },
    });
    expect(
      await invokeCapability(
        descriptor.id,
        {},
        { caller: "agent", explicitAsk: true },
      ),
    ).toEqual({ ok: true, changed: false });
    expect(
      await invokeCapability(
        descriptor.id,
        {},
        { caller: "canvas", explicitAsk: true },
      ),
    ).toEqual({ ok: true, changed: false });
    // User taps on trusted host UI are not blocked by the explicit-ask gate;
    // canvas-authored code must never be able to claim that trust level.
    expect(await invokeCapability(descriptor.id, {}, { caller: "user" })).toEqual(
      { ok: true, changed: false },
    );
  } finally {
    unregisterCapability(descriptor);
  }
});

test("canvas caller obeys subset and observer fences", async () => {
  const userOnly: CapabilityDescriptor = {
    id: "test.useronly",
    label: "User only",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: false,
      robotPasses: [],
    },
    ...TEST_META,
    current: () => ({ active: false }),
    invoke: async () => ({ ok: true, changed: false }),
  };
  registerCapability(userOnly);
  try {
    expect(
      await invokeCapability(userOnly.id, {}, { caller: "canvas" }),
    ).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message: "User only is not available to canvas-authored controls.",
      },
    });
    expect(
      await invokeCapability(userOnly.id, {}, { caller: "observer" }),
    ).toEqual({
      ok: false,
      error: {
        code: "forbidden",
        message: "User only cannot run from an observer comment.",
      },
    });
  } finally {
    unregisterCapability(userOnly);
  }
});

test("App registers transcript.show/hide through the existing handler and real menu row", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const catalog = await readFile(
    join(repoRoot, "client/src/capability-catalog.ts"),
    "utf8",
  );
  expect(app).toContain('from "./capability-bridge"');
  expect(app).toContain("BUILTIN_CAPABILITY_SPECS.map((spec) =>");
  expect(app).toContain("defineCapability({");
  expect(catalog).toContain('id: "transcript.show"');
  expect(catalog).toContain('id: "transcript.hide"');
  expect(catalog).toContain('id: "transcript.toggle"');
  expect(catalog).toContain('observer: false');
  expect(catalog).toContain('avatarSubset: true');
  expect(app).toContain('chatCommandHandlers["transcript.show"]');
  expect(app).toContain('chatCommandHandlers["transcript.hide"]');
  expect(app).toContain('chatCommandHandlers["transcript.toggle"]');
  // The real menu row toggles through the same capability id as the
  // placed canvas control and the agent event.
  expect(app).toContain('runChatCommandRef.current("transcript.toggle")');
  expect(app).not.toContain("onToggle={() => setTranscriptHidden((h) => !h)}");
  expect(app).toContain("stageCapabilityPlacements.map(renderPlacementControl)");
  expect(app).toContain("capabilityLayer={canvasCapabilityPlacements.map(");
  expect(app).toContain("<CapabilityPlacementControl");
  // Host context exposes each descriptor's own active state to the model.
  expect(app).toContain(
    "capabilities: capabilityHostContext({\n                transcriptHidden,\n                page,\n                canvasHidden,\n                menuOpen,\n                inputBarHidden,\n                previewTerminalOpen: terminalPreviewOpenRef.current,\n                previewChatOpen: chatPreviewOpenRef.current,\n                previewCameraOpen: cameraPreviewOpenRef.current,\n                trayHidden: chipBasketTrayHidden,\n                dockOpen,\n                dockMode,\n                terminalOpen,\n                activeTracker: activeTrackerRef.current,\n                torchOn: torchOnRef.current,\n                deckOpen: deckOpenRef.current,\n                capturesOpen: showCapturesRef.current,\n                historyOpen: showHistoryRef.current,\n                handOcclusion: handOcclusionRef.current,\n                autoLabelOn: autoLabelOnRef.current,\n                voiceOn: voiceOnRef.current,\n                chatAudioOn: chatAudioOnRef.current,\n                canvasClipboardOn: canvasClipboardOnRef.current,\n                chatMapOpen: chatMapOpenRef.current,\n                feedAvailable: sourceRef.current !== \"none\",\n                feedRunning: runningRef.current,\n                avatarMuted: avatarMutedRef.current,\n              }),",
  );
  // Truthful save-failure ack + local notice.
  expect(app).toContain('code: "save-failed"');
  expect(app).toContain("didn't change — saving failed:");
  expect(app).toContain('label: "transcript"');
  expect(app).toContain('ledgerKey: "chat.transcriptHidden"');
  expect(app).toContain("skipShellAutoSaveRef.current = true");
});

test("the canvas placement renderer is generic over descriptors and uses every placement field", async () => {
  const renderer = await readFile(
    join(repoRoot, "client/src/capability-placement.tsx"),
    "utf8",
  );
  expect(renderer).toContain("getCapabilityDescriptor(placement.capabilityId)");
  expect(renderer).toContain("descriptor.current()");
  expect(renderer).toContain("invokeCapability(");
  expect(renderer).toContain("placement.capabilityId");
  expect(renderer).toContain("data-capability-placement={placement.capabilityId}");
  expect(renderer).toContain("placement.x");
  expect(renderer).toContain("placement.y");
  expect(renderer).toContain("placement.size");
  expect(renderer).toContain("placement.color");
  expect(renderer).toContain("placement.label");
  // No transcript-only branch: registration is the only transcript-specific part.
  expect(renderer).not.toContain('capabilityId === "transcript');
  expect(renderer).not.toContain('"transcript.toggle"');
  expect(renderer).not.toContain('"transcript.show"');
});

test("updateCapabilityElement prefers a descriptor's real active state over a state-less result", async () => {
  let active = true;
  const descriptor: CapabilityDescriptor = {
    id: "test.state",
    label: "State probe",
    params: {},
    permission: {
      explicitAsk: false,
      observer: false,
      avatarSubset: true,
      robotPasses: [],
    },
    ...TEST_META,
    current: () => ({ active }),
    invoke: async () => ({ ok: true, changed: true }),
  };
  registerCapability(descriptor);
  try {
    const attrs = new Map<string, string>();
    const events: Array<{ type: string; detail: unknown }> = [];
    const el = {
      getAttribute: (key: string) => attrs.get(key) ?? null,
      setAttribute: (key: string, value: string) => {
        attrs.set(key, value);
      },
      dispatchEvent: (event: Event) => {
        events.push({
          type: event.type,
          detail: (event as CustomEvent).detail,
        });
        return true;
      },
    } as unknown as HTMLElement;
    updateCapabilityElement(
      el,
      descriptor.id,
      { ok: true, changed: true, state: { transcriptHidden: false } },
      { force: true },
    );
    expect(attrs.get("data-capability-active")).toBe("true");
    expect(attrs.get("aria-pressed")).toBe("true");
    expect(events[0]?.type).toBe("interface-robot:capability-state");
    expect((events[0]?.detail as { active?: boolean })?.active).toBe(true);
  } finally {
    unregisterCapability(descriptor);
  }
});

test("capability authoring prompt states exact transcript.toggle semantics and CSS pattern", () => {
  expect(
    capabilityAuthoringRelevant("make a button that toggles the transcript"),
  ).toBe(true);
  expect(capabilityAuthoringRelevant("add an interactive control")).toBe(true);
  expect(capabilityAuthoringRelevant("put a yellow star on my head")).toBe(
    false,
  );
  const shown = capabilityStateLines({
    transcriptHidden: false,
    page: "canvas",
    canvasHidden: false,
  }).join("\n");
  expect(shown).toContain(
    "transcript.toggle active=true means transcript shown/ON; false means hidden/OFF",
  );
  expect(shown).toContain("Current: active=true, chat.transcriptHidden=false");
  expect(shown).toContain("transcript.show active=true (transcript shown)");
  expect(shown).toContain("transcript.hide active=false (transcript hidden)");
  expect(shown).toContain("canvas.show active=true (canvas visible)");
  expect(shown).toContain("canvas.hide active=false (canvas hidden)");
  expect(shown).toContain(
    "preview.terminal.open active=terminal preview open",
  );
  expect(shown).toContain(
    "basket.tray.hide active=basket tray hidden",
  );
  expect(shown).toContain(
    "dock.library active=dock open on the tool library list",
  );
  expect(shown).toContain("Current dock list mode=windows");
  expect(shown).toContain("dock.library/dock.windows are user-surface only");
  expect(shown).toContain(
    "terminal.show active=terminal window open",
  );
  expect(shown).toContain(
    "terminal.putAway active=terminal window put away",
  );
  expect(shown).toContain("never canvas capabilities");
  expect(shown).toContain('[data-capability-active="true"]');
  expect(shown).toContain('[data-capability-active="false"]');
  expect(shown).toContain("aria-pressed");
  expect(shown).toContain("interface-robot:capability-state");
  expect(shown).toContain("never a local");
  const hidden = capabilityStateLines({
    transcriptHidden: true,
    page: "chat",
    canvasHidden: true,
  }).join("\n");
  expect(hidden).toContain("Current: active=false, chat.transcriptHidden=true");
  expect(hidden).toContain("chat.hide active=false (canvas page active)");
  expect(hidden).toContain("canvas.hide active=true (canvas hidden)");
});

test("observer and orb subset fences remain intact", () => {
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
  const out = sanitizeCommands(
    [
      { command: "chat.command", params: { chatCommand: "transcript.hide" } },
      { command: "camera.command", params: { cameraCommand: "camera.on" } },
      { command: "preview.command", params: { previewCommand: "preview.chat.open" } },
      { command: "inputbar.command", params: { inputBarCommand: "inputbar.hide" } },
      { command: "basket.command", params: { basketCommand: "basket.tray.hide" } },
      { command: "face.set_emotion", params: { emotion: "happy" } },
    ],
    { observer: true },
  );
  expect(out).toEqual([
    { command: "face.set_emotion", params: { emotion: "happy" } },
  ]);
});
