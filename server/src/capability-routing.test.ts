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
  const wrapped = await withCapabilities(ctx, "Inspect the repo", undefined, async (task) => {
    delegated.push(task);
    return "Confirmed: the repo exists.";
  });
  const reply = await wrapped.inference.complete("Robot's own prompt", { schema: z.object({ reply: z.string() }) });
  expect(delegated).toEqual(["Inspect the repo"]);
  expect(reply.reply).toContain("Confirmed: the repo exists.");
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
