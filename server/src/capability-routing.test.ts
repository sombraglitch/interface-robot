import { expect, test } from "bun:test";
import { z } from "zod";
import { capabilityRequest, withCapabilities } from "./capability-routing";
import type { Ctx, InferenceClient } from "./sdk-shim";

test("routes only direct user requests, not chain steps or camera background passes", () => {
  expect(capabilityRequest("chatReply", { message: "Inspect this file" })).toBe("Inspect this file");
  expect(capabilityRequest("placeOverlay", { instruction: "Browse a site" })).toBe("Browse a site");
  expect(capabilityRequest("placeOverlay", { instruction: "Browse", chainStep: 2 })).toBeUndefined();
  expect(capabilityRequest("analyzeFrame", { instruction: "Browse" })).toBeUndefined();
});

test("only dispatches explicit capability decisions and supplies their result", async () => {
  const calls: string[] = [];
  const inference: InferenceClient = {
    async complete(prompt, options) {
      calls.push(prompt);
      if (calls.length === 1) return options.schema.parse({ useOpenCode: true });
      expect(options.system).toContain("Never claim an external action happened");
      return options.schema.parse({ reply: prompt });
    },
  };
  const ctx = { inference } as Ctx;
  const delegated: string[] = [];
  const gatesSeen: boolean[] = [];
  const wrapped = await withCapabilities(
    ctx,
    "Inspect the repo",
    undefined,
    async (task, _model, _signal, gatesEnabled = true) => {
      delegated.push(task);
      gatesSeen.push(gatesEnabled);
      return "Confirmed: the repo exists.";
    },
    async () => ({ enabled: true }),
  );
  const reply = await wrapped.inference.complete("Robot's own prompt", { schema: z.object({ reply: z.string() }) });
  expect(delegated).toEqual(["Inspect the repo"]);
  expect(gatesSeen).toEqual([true]);
  expect(reply.reply).toContain("Confirmed: the repo exists.");
});

test("gates off: dispatch runs with gates disabled and catalog says so", async () => {
  const systems: string[] = [];
  const inference: InferenceClient = {
    async complete(prompt, options) {
      if (options.system) systems.push(options.system);
      if (prompt.startsWith("Decide whether")) return options.schema.parse({ useOpenCode: true });
      return options.schema.parse({ reply: prompt });
    },
  };
  const ctx = { inference } as Ctx;
  const gatesSeen: boolean[] = [];
  const wrapped = await withCapabilities(
    ctx,
    "Edit the file",
    undefined,
    async (_task, _model, _signal, gatesEnabled = true) => {
      gatesSeen.push(gatesEnabled);
      return "Confirmed: edited.";
    },
    async () => ({ enabled: false }),
  );
  await wrapped.inference.complete("Robot's own prompt", { schema: z.object({ reply: z.string() }) });
  expect(gatesSeen).toEqual([false]);
  expect(systems.join("\n")).toContain("approval gates are off");
});

test("ordinary requests do not run OpenCode tools", async () => {
  const inference: InferenceClient = {
    async complete(_prompt, options) {
      return options.schema.parse({ useOpenCode: false });
    },
  };
  await withCapabilities({ inference } as Ctx, "Hello", undefined, async () => {
    throw new Error("unexpected capability dispatch");
  });
});
