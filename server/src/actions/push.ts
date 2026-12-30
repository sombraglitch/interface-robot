// Web Push notification actions: VAPID public key, subscription
// register/unregister, the general notify API, and the server-side proxy for
// the OpenCode approval surface (list pending + reply manually).
//
// No action auto-approves anything; replyOpenCodePermission forwards exactly
// the decision the user tapped (once / always / reject) to OpenCode.

import { defineAction, z } from "../sdk-shim";
import { okResponse } from "./shared";
import {
  getPushPublicKey,
  notifyPush,
  removePushSubscription,
  upsertPushSubscription,
} from "../push";
import {
  listOpenCodePermissions,
  openCodePermissionRequestSchema,
  permissionDecisionSchema,
  replyOpenCodePermission,
} from "../opencode-api";

const pushActionSchema = z.object({
  action: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .regex(/^[a-z0-9_-]+$/i),
  title: z.string().trim().min(1).max(30),
});

const pushPublicKeyResponse = z.object({
  publicKey: z.string().nullable(),
  configured: z.boolean(),
});

const subscribePushResponse = z.object({
  ok: z.literal(true),
  id: z.number().int(),
});

const notifyResponse = z.object({
  ok: z.literal(true),
  sent: z.number().int(),
  failed: z.number().int(),
  pruned: z.number().int(),
});

const listOpenCodeApprovalsResponse = z.object({
  requests: z.array(openCodePermissionRequestSchema),
});

export const pushActions = {
  getPushPublicKey: defineAction({
    description:
      "Returns this deployment's VAPID public key for Web Push subscription (base64url), or null when push isn't configured. Never returns the private key.",
    request: z.object({}),
    response: pushPublicKeyResponse,
    async handler(): Promise<z.infer<typeof pushPublicKeyResponse>> {
      const publicKey = getPushPublicKey();
      return { publicKey, configured: publicKey !== null };
    },
  }),

  subscribePush: defineAction({
    description:
      "Registers or renews one browser Web Push subscription (endpoint + p256dh/auth keys). The endpoint must be an HTTPS URL from a supported push service (Chrome/FCM, Mozilla, Apple, Windows). Upserts by endpoint; capped at 10 subscriptions.",
    request: z.object({
      endpoint: z.string().min(1).max(2048),
      expirationTime: z.number().finite().nullable().optional(),
      keys: z.object({
        p256dh: z.string().min(1).max(200),
        auth: z.string().min(1).max(100),
      }),
      label: z.string().max(60).optional(),
    }),
    response: subscribePushResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof subscribePushResponse>> {
      const id = await upsertPushSubscription(ctx, args);
      ctx.invalidateQueries();
      return { ok: true as const, id };
    },
  }),

  unsubscribePush: defineAction({
    description:
      "Removes the stored Web Push subscription for one endpoint (called when the user turns notifications off or the browser rotates a subscription).",
    request: z.object({ endpoint: z.string().min(1).max(2048) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await removePushSubscription(ctx, args.endpoint);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  notify: defineAction({
    description:
      "Sends one Web Push notification to every stored subscription. category is an extensible enum (first three: opencode.approval, opencode.done, opencode.failed). title/body are capped, deepLink must be a same-origin path, actions are at most 2 navigation-only buttons (never approve/deny). Returns counts; 404/410 subscriptions are pruned. Never carries secrets.",
    request: z.object({
      category: z.enum(["opencode.approval", "opencode.done", "opencode.failed"]),
      title: z.string().max(200).optional(),
      body: z.string().max(600).optional(),
      deepLink: z.string().max(500).optional(),
      actions: z.array(pushActionSchema).max(2).optional(),
      data: z.record(z.string(), z.unknown()).optional(),
    }),
    response: notifyResponse,
    async handler(ctx, args): Promise<z.infer<typeof notifyResponse>> {
      const result = await notifyPush(ctx, args);
      return { ok: true as const, ...result };
    },
  }),

  listOpenCodeApprovals: defineAction({
    description:
      "Lists the real pending OpenCode permission requests (read-only proxy to OpenCode GET /api/permission/request). Used by the approval surface opened from a notification deep link.",
    request: z.object({}),
    response: listOpenCodeApprovalsResponse,
    async handler(): Promise<z.infer<typeof listOpenCodeApprovalsResponse>> {
      const requests = await listOpenCodePermissions();
      return { requests };
    },
  }),

  replyOpenCodePermission: defineAction({
    description:
      "Sends a manual decision to OpenCode for one pending permission request: decision 'once' (approve this request), 'always' (approve and save the proposed durable rule), or 'reject' (reject this and all other pending permission requests in that session). Proxies OpenCode POST /api/session/{sessionID}/permission/{requestID}/reply. Never auto-approves; only called from an explicit user tap.",
    request: z.object({
      sessionID: z.string().min(1).max(120),
      requestID: z.string().min(1).max(120),
      decision: permissionDecisionSchema,
      message: z.string().max(500).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await replyOpenCodePermission(args);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
};
