// Standard Web Push client helpers: permission (on a user gesture only),
// subscription creation/unsubscribe, and keeping the server's subscription
// row in sync. Uses the one main service worker (/sw.js).
//
// The browser subscription endpoint and auth keys are credentials: they go
// straight to the local server via the typed actions API and are never
// logged or shown.

import { api } from "./api";

export type PushPermissionState =
  | "unsupported"
  | "default"
  | "granted"
  | "denied";

export interface PushStatus {
  supported: boolean;
  permission: PushPermissionState;
  subscribed: boolean;
  configured: boolean;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function sameApplicationServerKey(
  sub: PushSubscription,
  publicKey: string,
): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return true;
  const cur = new Uint8Array(current);
  const want = urlBase64ToUint8Array(publicKey);
  if (cur.length !== want.length) return false;
  for (let i = 0; i < cur.length; i++) {
    if (cur[i] !== want[i]) return false;
  }
  return true;
}

export async function readPushStatus(): Promise<PushStatus> {
  if (!pushSupported()) {
    return {
      supported: false,
      permission: "unsupported",
      subscribed: false,
      configured: false,
    };
  }
  let configured = false;
  try {
    const cfg = await api.getPushPublicKey({});
    configured = cfg.configured === true;
  } catch {
    configured = false;
  }
  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    subscribed = !!sub;
  } catch {
    subscribed = false;
  }
  return {
    supported: true,
    permission: Notification.permission as PushPermissionState,
    subscribed,
    configured,
  };
}

/** Request notification permission (must be called from a tap), subscribe
 *  to Web Push via the main service worker, and store it server-side. */
export async function enablePushNotifications(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  if (!pushSupported()) {
    return {
      ok: false,
      error: "This browser doesn't support Web Push notifications.",
    };
  }
  try {
    const cfg = await api.getPushPublicKey({});
    if (!cfg.publicKey) {
      return {
        ok: false,
        error:
          "Push notifications aren't configured on the server yet (missing VAPID key).",
      };
    }
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
    if (permission !== "granted") {
      return {
        ok: false,
        error: `Notification permission was not granted (${permission}).`,
      };
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameApplicationServerKey(sub, cfg.publicKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }
    const json = sub.toJSON();
    if (!json.keys?.p256dh || !json.keys?.auth) {
      return {
        ok: false,
        error: "The browser did not return push encryption keys.",
      };
    }
    await api.subscribePush({
      endpoint: sub.endpoint,
      expirationTime: sub.expirationTime,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      label: (navigator.userAgent || "").slice(0, 60),
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Couldn't enable push notifications.",
    };
  }
}

/** Unsubscribe this browser and remove its server-side row. */
export async function disablePushNotifications(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  if (!pushSupported()) {
    return {
      ok: false,
      error: "This browser doesn't support Web Push notifications.",
    };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      await api.unsubscribePush({ endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Couldn't turn push notifications off.",
    };
  }
}

/** On app load, if permission is already granted and a subscription exists,
 *  refresh its row on the server (idempotent upsert). Never prompts. */
export async function refreshPushSubscriptionIfGranted(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return false;
    const json = sub.toJSON();
    if (!json.keys?.p256dh || !json.keys?.auth) return false;
    await api.subscribePush({
      endpoint: sub.endpoint,
      expirationTime: sub.expirationTime,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      label: (navigator.userAgent || "").slice(0, 60),
    });
    return true;
  } catch {
    return false;
  }
}
