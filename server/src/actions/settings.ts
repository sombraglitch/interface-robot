// Server-held settings the capability layer must be able to
// read without the client in the loop. First (and so far
// only) one: the approval gates.
//
// The gates themselves — deny-by-default capability checks
// that ask before edits / shell / web / browser actions —
// live on the laptop-setup branch, not here. What lives
// here is the toggle's persisted state, so the choice
// survives sessions AND the standalone server can read it:
// the branch's capability routing calls loadApprovalGates
// (or the getApprovalGates action) before deciding whether
// to ask. ON is the default — no stored row means the gates
// are up; turning them off is always an explicit user flip
// of the Settings toggle (or "approval gates off").

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";

export const approvalGatesResponse = z.object({
  // True = the agent asks before external / computer
  // actions; false = it runs without asking.
  enabled: z.boolean(),
});

/**
 * The approval gates as they stand. This is THE read for
 * capability routing: when `enabled` is false, skip the
 * approval prompt and run; when true, ask first. Defaults
 * to true (ask) until the user turns the toggle off.
 */
export async function loadApprovalGates(
  ctx: Ctx,
): Promise<z.infer<typeof approvalGatesResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.approvalGateState)
    .where(eq(schema.approvalGateState.id, 1))
    .limit(1);
  return { enabled: rows[0]?.enabled ?? true };
}

export const settingsActions = {
  getApprovalGates: defineAction({
    description:
      "Returns the approval-gates setting as it stands: enabled true (the default) means the agent asks for approval before external / computer actions (edits, shell, web, browser); enabled false means it runs those without asking. The Settings toggle flips it, the choice is saved server-side, and capability routing reads this before deciding whether to ask.",
    request: z.object({}),
    response: approvalGatesResponse,
    async handler(ctx): Promise<z.infer<typeof approvalGatesResponse>> {
      return loadApprovalGates(ctx);
    },
  }),

  setApprovalGates: defineAction({
    description:
      "Saves the approval-gates setting from the Settings toggle: enabled true restores asking before external / computer actions, enabled false lets the agent run them without asking. Persisted server-side so the choice survives sessions and the standalone server / capability routing reads the same state.",
    request: z.object({ enabled: z.boolean() }),
    response: approvalGatesResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof approvalGatesResponse>> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      await db
        .insert(schema.approvalGateState)
        .values({ id: 1, enabled: args.enabled, updatedAt: now })
        .onConflictDoUpdate({
          target: schema.approvalGateState.id,
          set: { enabled: args.enabled, updatedAt: now },
        });
      ctx.invalidateQueries();
      return { enabled: args.enabled };
    },
  }),
};
