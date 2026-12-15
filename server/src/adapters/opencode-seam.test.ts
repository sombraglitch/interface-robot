import { expect, test } from "bun:test";
import { z } from "zod";
import { createSeam } from "../seam";

test("explicit stub mode does not call OpenCode", async () => {
  const seam = createSeam({ LLM_PROVIDER: "opencode", IR_STUB_AGENT: "1" });
  const result = await seam.inference.complete("Hello", { schema: z.object({ reply: z.string() }) });
  expect(result.reply).toContain("[stub]");
});
