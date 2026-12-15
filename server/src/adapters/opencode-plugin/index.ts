import { Message, SystemPart } from "@opencode/ai/effect";
import { Plugin } from "@opencode/plugin";
import { attachOpenCodeImages } from "../opencode-images";
import { RobotInference } from "../opencode-rpc";

export default Plugin.define({
  id: "interface-robot-inference",
  async setup(ctx) {
    const pending = new Map<string, {
      prompt: string;
      system?: string;
      schema: unknown;
      images: readonly {
        dataBase64: string;
        mimeType?: "image/jpeg" | "image/png";
        filename?: string;
        caption?: string;
      }[];
    }>();
    const imagesBySession = new Map<string, {
      images: {
        dataBase64: string;
        mimeType?: "image/jpeg" | "image/png";
        caption?: string;
      }[];
      sent: boolean;
    }>();

    await ctx.session.hook("generate", (event) => {
      const message = event.messages.at(-1);
      if (message?.role !== "user" || message.content.length !== 1) return;
      const part = message.content[0];
      if (part?.type !== "text") return;
      const input = pending.get(part.text);
      if (!input) return;

      event.system = [
        SystemPart.make([
          input.system,
          "Return only a JSON object matching this JSON Schema:",
          JSON.stringify(input.schema),
        ].filter(Boolean).join("\n")),
      ];
      event.tools = {};
      event.messages = [Message.user(input.prompt)];
    });

    await ctx.session.hook("http.request", async (event) => {
      const input = imagesBySession.get(event.sessionID);
      if (event.kind !== "generate" || !input?.images.length) return;
      if (event.model.providerID !== "openai") {
        throw new Error("OpenCode image input currently requires an OpenAI Responses model.");
      }
      // Session generation has no public image input. Add images only to the
      // outgoing request, after OpenCode has built its normal Responses body.
      event.request = await attachOpenCodeImages(event.request, input.images);
      input.sent = true;
    });

    await ctx.rpc.register(RobotInference, {
      complete: async (input, context) => {
        const session = await ctx.session.create({
          title: "Interface Robot inference",
          location: { directory: ctx.location.directory },
          model: input.model,
        }, { signal: context.signal });
        const key = `interface-robot:${crypto.randomUUID()}`;
        pending.set(key, input);
        const images = { images: input.images, sent: false };
        imagesBySession.set(session.id, images);
        try {
          const result = await ctx.session.generate(
            { sessionID: session.id, prompt: key },
            { signal: context.signal },
          );
          if (images.images.length && !images.sent) {
            throw new Error("OpenCode did not send the camera image to the model.");
          }
          return { text: result.text };
        } catch (error) {
          return context.error("inference_failed", "OpenCode inference failed", {
            message: error instanceof Error ? error.message : String(error),
          });
        } finally {
          pending.delete(key);
          imagesBySession.delete(session.id);
          await ctx.session.remove({ sessionID: session.id });
        }
      },
    });
  },
});
