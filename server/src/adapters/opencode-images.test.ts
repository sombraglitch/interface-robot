import { describe, expect, test } from "bun:test";
import { attachOpenCodeImages } from "./opencode-images";

describe("OpenCode image requests", () => {
  test("adds each caption immediately before its image", async () => {
    const request = new Request("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: [{ role: "user", content: [{ type: "input_text", text: "Look" }] }] }),
    });
    const result = await attachOpenCodeImages(request, [
      { dataBase64: "YWJj", mimeType: "image/png", caption: "First" },
      { dataBase64: "ZGVm", caption: "Last" },
    ]);
    expect(await result.json()).toEqual({
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: "Look" },
          { type: "input_text", text: "First" },
          { type: "input_image", image_url: "data:image/png;base64,YWJj" },
          { type: "input_text", text: "Last" },
          { type: "input_image", image_url: "data:image/jpeg;base64,ZGVm" },
        ],
      }],
    });
  });

  test("rejects unsupported request formats", async () => {
    const wrongEndpoint = new Request("https://example.com/chat/completions", { method: "POST", body: "{}" });
    const wrongBody = new Request("https://example.com/responses", { method: "POST", body: "{}" });
    await expect(attachOpenCodeImages(wrongEndpoint, [])).rejects.toThrow("OpenAI Responses");
    await expect(attachOpenCodeImages(wrongBody, [])).rejects.toThrow("compatible image request");
  });
});
