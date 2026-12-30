// Standard Web Push (VAPID) foundation: payload/category validation, push
// service endpoint allowlist, subscription storage, and fan-out sending.
//
// Security:
//  - VAPID private key + OpenCode token stay server-side only; never log
//    them or full subscription endpoints.
//  - Subscription endpoints are SSRF-sensitive because the server POSTs to
//    them: only HTTPS URLs on known push-service hosts are accepted.
//  - Deep links are same-origin paths only.
//  - Categories are extensible (PUSH_CATEGORIES); the first three cover
//    OpenCode approval waiting, done, and failed.
//  - Notifications are navigation-only: no approve/deny action ids exist.

import { asc, eq, inArray } from "drizzle-orm";
import { sendNotification, setVapidDetails } from "web-push";
import * as schema from "./schema";
import type { Ctx } from "./sdk-shim";

export const PUSH_CATEGORIES = [
  "opencode.approval",
  "opencode.done",
  "opencode.failed",
] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];

export const isPushCategory = (value: unknown): value is PushCategory =>
  typeof value === "string" &&
  (PUSH_CATEGORIES as readonly string[]).includes(value);

export const MAX_PUSH_SUBSCRIPTIONS = 10;
export const PUSH_ENDPOINT_MAX = 2048;
export const PUSH_DEEP_LINK_MAX = 500;
export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 240;
export const PUSH_DATA_MAX = 1500;

/** Push services the server is allowed to POST to (SSRF allowlist). */
const ALLOWED_PUSH_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
];

export function isAllowedPushEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string") return false;
  const value = endpoint.trim();
  if (!value || value.length > PUSH_ENDPOINT_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some((allowed) =>
    allowed.startsWith(".") ? host.endsWith(allowed) : host === allowed,
  );
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function vapidConfig(
  env: Record<string, string | undefined> = process.env,
): VapidConfig | null {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? "").trim();
  const subject = (
    env.VAPID_SUBJECT ?? "mailto:interface-robot@localhost"
  ).trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

/** Public VAPID key for the browser, or null when not configured. */
export function getPushPublicKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  return vapidConfig(env)?.publicKey ?? null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
  label?: string;
}

export interface CleanPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  p256dh: string;
  auth: string;
  label: string;
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

export function validatePushSubscription(
  input: PushSubscriptionInput,
): CleanPushSubscription {
  const endpoint = typeof input?.endpoint === "string" ? input.endpoint.trim() : "";
  if (!isAllowedPushEndpoint(endpoint)) {
    throw new Error(
      "Push endpoint must be an HTTPS URL from a supported push service (Chrome/FCM, Mozilla, Apple, or Windows).",
    );
  }
  const p256dh =
    typeof input?.keys?.p256dh === "string" ? input.keys.p256dh.trim() : "";
  const auth =
    typeof input?.keys?.auth === "string" ? input.keys.auth.trim() : "";
  if (
    p256dh.length < 40 ||
    p256dh.length > 200 ||
    !BASE64URL_RE.test(p256dh)
  ) {
    throw new Error("Push subscription key p256dh is invalid.");
  }
  if (auth.length < 8 || auth.length > 100 || !BASE64URL_RE.test(auth)) {
    throw new Error("Push subscription key auth is invalid.");
  }
  let expirationTime: number | null = null;
  if (
    input.expirationTime !== undefined &&
    input.expirationTime !== null
  ) {
    if (
      !Number.isFinite(input.expirationTime) ||
      input.expirationTime < 0
    ) {
      throw new Error("Push subscription expirationTime must be a non-negative number or null.");
    }
    expirationTime = Math.trunc(input.expirationTime);
  }
  return {
    endpoint,
    expirationTime,
    p256dh,
    auth,
    label:
      typeof input.label === "string"
        ? input.label.trim().slice(0, 60)
        : "",
  };
}

export interface PushActionInput {
  action: string;
  title: string;
}

export interface PushNotifyInput {
  category: PushCategory;
  title?: string;
  body?: string;
  deepLink?: string;
  actions?: PushActionInput[];
  data?: Record<string, unknown>;
}

export interface PushPayload {
  category: PushCategory;
  title: string;
  body: string;
  deepLink: string;
  tag: string;
  actions: PushActionInput[];
  data: Record<string, unknown>;
}

const DEFAULT_TITLES: Record<PushCategory, string> = {
  "opencode.approval": "OpenCode needs approval",
  "opencode.done": "OpenCode finished",
  "opencode.failed": "OpenCode failed",
};
const DEFAULT_BODIES: Record<PushCategory, string> = {
  "opencode.approval": "Tap to review the request.",
  "opencode.done": "The OpenCode session finished.",
  "opencode.failed": "OpenCode hit an error.",
};
const DEFAULT_DEEP_LINKS: Record<PushCategory, string> = {
  "opencode.approval": "/?approval=pending",
  "opencode.done": "/",
  "opencode.failed": "/",
};
const DEFAULT_ACTIONS: Record<PushCategory, PushActionInput[]> = {
  "opencode.approval": [{ action: "open", title: "Review" }],
  "opencode.done": [],
  "opencode.failed": [],
};

const FORBIDDEN_NOTIFICATION_ACTIONS = new Set([
  "allow",
  "approve",
  "accept",
  "deny",
  "reject",
  "always",
  "once",
]);

/** Same-origin path only: must start with one "/" and never "//" or a scheme. */
export function validatePushDeepLink(
  raw: string | null | undefined,
  fallback = "/",
): string {
  const value = (raw ?? "").trim();
  if (!value) return fallback;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.length > PUSH_DEEP_LINK_MAX ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error(
      "deepLink must be a same-origin path starting with a single / (max 500 chars).",
    );
  }
  return value;
}

export function validatePushPayload(input: PushNotifyInput): PushPayload {
  if (!isPushCategory(input?.category)) {
    throw new Error(
      `Unknown push category — use one of: ${PUSH_CATEGORIES.join(", ")}.`,
    );
  }
  const category = input.category;
  const title =
    typeof input.title === "string" && input.title.trim()
      ? input.title.trim().slice(0, PUSH_TITLE_MAX)
      : DEFAULT_TITLES[category];
  const body =
    typeof input.body === "string" && input.body.trim()
      ? input.body.trim().slice(0, PUSH_BODY_MAX)
      : DEFAULT_BODIES[category];
  const deepLink = validatePushDeepLink(
    input.deepLink,
    DEFAULT_DEEP_LINKS[category],
  );
  const rawActions =
    input.actions === undefined ? DEFAULT_ACTIONS[category] : input.actions;
  if (!Array.isArray(rawActions) || rawActions.length > 2) {
    throw new Error("actions must be an array of at most 2 entries.");
  }
  const actions: PushActionInput[] = [];
  for (const a of rawActions) {
    const action = typeof a?.action === "string" ? a.action.trim() : "";
    const actionTitle = typeof a?.title === "string" ? a.title.trim() : "";
    if (!/^[a-z0-9_-]{1,24}$/i.test(action)) {
      throw new Error("Each notification action id must be 1-24 letters/digits/_-.");
    }
    if (!actionTitle || actionTitle.length > 30) {
      throw new Error("Each notification action title must be 1-30 chars.");
    }
    if (FORBIDDEN_NOTIFICATION_ACTIONS.has(action.toLowerCase())) {
      throw new Error(
        "Notification actions cannot approve or deny; they only open the approval surface.",
      );
    }
    actions.push({ action, title: actionTitle });
  }
  const data =
    input.data && typeof input.data === "object" && !Array.isArray(input.data)
      ? input.data
      : {};
  if (JSON.stringify(data).length > PUSH_DATA_MAX) {
    throw new Error(`data is too large (${PUSH_DATA_MAX} chars max).`);
  }
  const ref =
    typeof data.requestID === "string"
      ? data.requestID
      : typeof data.sessionID === "string"
        ? data.sessionID
        : "";
  const tag = `ir:${category}${ref ? ":" + ref : ""}`.slice(0, 80);
  return { category, title, body, deepLink, tag, actions, data };
}

export type PushSender = (
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: PushPayload,
) => Promise<{ statusCode: number }>;

export function defaultPushSender(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: PushPayload,
): Promise<{ statusCode: number }> {
  const cfg = vapidConfig();
  if (!cfg) {
    return Promise.reject(
      new Error(
        "Push notifications aren't configured — set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT.",
      ),
    );
  }
  setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  const isApproval = payload.category === "opencode.approval";
  return sendNotification(
    {
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    },
    JSON.stringify(payload),
    {
      TTL: isApproval ? 300 : 600,
      urgency: isApproval ? "high" : "normal",
    },
  ).then((res) => ({
    statusCode: typeof res.statusCode === "number" ? res.statusCode : 201,
  }));
}

export async function listPushSubscriptions(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  return await db
    .select()
    .from(schema.pushSubscriptions)
    .orderBy(asc(schema.pushSubscriptions.id));
}

export async function upsertPushSubscription(
  ctx: Ctx,
  input: PushSubscriptionInput,
): Promise<number> {
  const clean = validatePushSubscription(input);
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select({ id: schema.pushSubscriptions.id })
    .from(schema.pushSubscriptions)
    .where(eq(schema.pushSubscriptions.endpoint, clean.endpoint))
    .limit(1);
  const now = new Date();
  if (existing[0]) {
    await db
      .update(schema.pushSubscriptions)
      .set({
        p256dh: clean.p256dh,
        auth: clean.auth,
        expirationTime: clean.expirationTime,
        label: clean.label,
        updatedAt: now,
      })
      .where(eq(schema.pushSubscriptions.id, existing[0].id));
    return existing[0].id;
  }
  const rows = await db
    .select({ id: schema.pushSubscriptions.id })
    .from(schema.pushSubscriptions);
  if (rows.length >= MAX_PUSH_SUBSCRIPTIONS) {
    throw new Error(
      `Push subscription limit reached (${MAX_PUSH_SUBSCRIPTIONS}) — remove a device before adding another.`,
    );
  }
  const inserted = await db
    .insert(schema.pushSubscriptions)
    .values({
      endpoint: clean.endpoint,
      p256dh: clean.p256dh,
      auth: clean.auth,
      expirationTime: clean.expirationTime,
      label: clean.label,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.pushSubscriptions.id });
  const row = inserted[0];
  if (!row) throw new Error("Could not save that push subscription. Try again.");
  return row.id;
}

export async function removePushSubscription(
  ctx: Ctx,
  endpoint: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .delete(schema.pushSubscriptions)
    .where(eq(schema.pushSubscriptions.endpoint, endpoint));
}

export async function notifyPush(
  ctx: Ctx,
  input: PushNotifyInput,
  deps: { sender?: PushSender } = {},
): Promise<{ sent: number; failed: number; pruned: number }> {
  const payload = validatePushPayload(input);
  if (!deps.sender && !vapidConfig()) {
    throw new Error(
      "Push notifications aren't configured — set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT.",
    );
  }
  const sender = deps.sender ?? defaultPushSender;
  const subs = await listPushSubscriptions(ctx);
  let sent = 0;
  let failed = 0;
  const pruneIds: number[] = [];
  for (const sub of subs) {
    try {
      const res = await sender(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        payload,
      );
      if (res.statusCode === 404 || res.statusCode === 410) {
        pruneIds.push(sub.id);
      } else if (res.statusCode >= 200 && res.statusCode < 300) {
        sent += 1;
      } else {
        failed += 1;
      }
    } catch (err) {
      const code = (err as { statusCode?: number } | null)?.statusCode;
      if (code === 404 || code === 410) pruneIds.push(sub.id);
      else failed += 1;
    }
  }
  if (pruneIds.length > 0) {
    const db = ctx.db<typeof schema>();
    await db
      .delete(schema.pushSubscriptions)
      .where(inArray(schema.pushSubscriptions.id, pruneIds));
  }
  return { sent, failed, pruned: pruneIds.length };
}
