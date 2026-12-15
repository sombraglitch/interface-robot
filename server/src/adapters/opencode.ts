import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import { z } from "zod";
import { InferenceSchemaError, type InferenceClient } from "../sdk-shim";
import { RobotInference } from "./opencode-rpc";

export function createOpenCodeAdapter(env: Record<string, string | undefined>): InferenceClient {
  return {
    async complete(prompt, options) {
      const endpoint = await Service.discover();
      if (!endpoint) {
        throw new Error("OpenCode's local service is not running. Start OpenCode and try again.");
      }
      const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
      const [providerID, ...modelID] = (env.OPENCODE_MODEL ?? "").split("/");
      const model = providerID && modelID.length ? { providerID, id: modelID.join("/") } : undefined;
      let result: { text: string };
      try {
        result = await client.rpc(RobotInference).complete({
          prompt,
          system: options.system,
          schema: z.toJSONSchema(options.schema, { io: "output", unrepresentable: "any" }),
          images: [...options.images ?? []],
          model,
        }, {
          location: { directory: process.cwd() },
          signal: AbortSignal.timeout((options.timeout_secs ?? 60) * 1000),
        });
      } catch (error) {
        if (typeof error === "object" && error !== null && "data" in error) {
          const data = z.object({ message: z.string() }).safeParse(error.data);
          if (data.success) throw new Error(data.data.message);
        }
        throw new Error("OpenCode inference failed. Check that OpenCode and the Interface Robot plugin are running.");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(result.text);
      } catch {
        throw new Error("OpenCode did not return a JSON response.");
      }
      const checked = options.schema.safeParse(parsed);
      if (!checked.success) throw new InferenceSchemaError(checked.error.issues);
      return checked.data;
    },
  };
}
