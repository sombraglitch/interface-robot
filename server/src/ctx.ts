// Standalone per-request context: the same `Ctx` shape the Space
// actions were written against, backed by the local seam instead of
// Muse's platform services.
//
// - `db` -> local Drizzle + SQLite (`./db.ts`)
// - `blobs` -> filesystem store (`./blobs.ts`)
// - `inference` / `tool.web_search` / `speak` -> the seam (`./seam.ts`)
// - `executePrivileged` -> runs the matching privileged handler
//   in-process (no separate privileged bundle standalone)
// - `invalidateQueries` -> no-op; the client invalidates its own
//   queries explicitly after every mutation
// - `agent` -> unavailable standalone; every method throws

import { randomUUID } from "node:crypto";
import { getBlobStore } from "./blobs";
import { getDb } from "./db";
import { privilegedHandlers } from "./privileged";
import { getSeam } from "./seam";
import type {
  Ctx,
  PrivilegedContract,
  PrivilegedRequest,
  PrivilegedResponse,
} from "./sdk-shim";

const AGENT_UNAVAILABLE =
  "Background agent tasks are a Muse-only capability and are not " +
  "available in the standalone server. The app's actions never call them.";

export function createCtx(): Ctx {
  const seam = getSeam();
  return {
    slug: "interface-robot",
    invocationId: randomUUID(),
    spaceDir: process.cwd(),
    db: () => getDb(),
    blobs: getBlobStore(),
    inference: seam.inference,
    runtime: seam.runtime,
    tool: {
      web_search: (query, options) =>
        seam.search.web_search(query, options),
    },
    async executePrivileged<C extends PrivilegedContract>(
      contract: C,
      args: PrivilegedRequest<C>,
    ): Promise<PrivilegedResponse<C>> {
      const entry = privilegedHandlers.entries.find(
        (e) => e.contract.name === contract.name,
      );
      if (!entry) {
        throw new Error(
          `No standalone handler for privileged contract "${contract.name}".`,
        );
      }
      const result = await (
        entry.handler as (
          args: unknown,
        ) => Promise<unknown> | unknown
      )(args);
      return result as PrivilegedResponse<C>;
    },
    emit: () => {},
    invalidateQueries: () => {},
    agent: {
      async spawnTask(): Promise<never> {
        throw new Error(AGENT_UNAVAILABLE);
      },
      async send(): Promise<never> {
        throw new Error(AGENT_UNAVAILABLE);
      },
      async status(): Promise<never> {
        throw new Error(AGENT_UNAVAILABLE);
      },
    },
  };
}
