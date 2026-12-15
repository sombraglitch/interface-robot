import { Rpc } from "@opencode/plugin";
import { z } from "zod";

export const RobotInference = Rpc.define({
  id: "interface-robot-inference",
  methods: {
    complete: {
      input: z.object({
        prompt: z.string(),
        system: z.string().optional(),
        schema: z.unknown(),
        images: z.array(z.object({
          dataBase64: z.string(),
          mimeType: z.enum(["image/jpeg", "image/png"]).optional(),
          filename: z.string().optional(),
          caption: z.string().optional(),
        })),
        model: z.object({ providerID: z.string(), id: z.string() }).optional(),
      }),
      output: z.object({ text: z.string() }),
      errors: {
        inference_failed: z.object({ message: z.string() }),
      },
    },
  },
  events: {},
});
