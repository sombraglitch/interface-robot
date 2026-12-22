// The observation feed (upgrades/avatar README, "The observation
// feed"): the host reports small events the avatar MAY comment on.
// The avatar does no work with them — the sidecar turns an event (or
// a coalesced few) into one short observer line, and the orb shows it
// in its bubble (speaking it only when unmuted).
//
// Rules kept here:
// - muted means no comment is even produced (the request is never sent);
// - bursts coalesce into one request and a minimum gap separates
//   comments, so the bystander never becomes a heckler;
// - a failed or slow observer call is dropped: silence is fine.

import { SIDECAR } from "./cartridge-mount";

export type ObservationType =
  | "user_message_sent"
  | "task_delegated"
  | "card_added"
  | "card_removed"
  | "card_updated"
  | "terminal_started"
  | "terminal_exited"
  | "task_done"
  | "task_failed";

type Observation = { type: ObservationType; summary: string; at: number };

/** One comment per burst: the gap between two observer requests. */
const MIN_GAP_MS = 8000;
/** A burst folds into at most this many events. */
const EVENT_CAP = 4;

let muted = false;
let pending: Observation[] = [];
let timer: number | undefined;
let lastSentAt = 0;

/** The avatar's mute: while set, nothing is queued or sent. */
export function setObservationMuted(next: boolean): void {
  muted = next;
  if (!muted) return;
  pending = [];
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
}

/** Report one thing that happened. Cheap and fire-and-forget. */
export function emitObservation(
  type: ObservationType,
  summary: string,
): void {
  if (muted) return;
  pending.push({ type, summary: summary.slice(0, 160), at: Date.now() });
  if (pending.length > EVENT_CAP) pending = pending.slice(-EVENT_CAP);
  if (timer !== undefined) return;
  const wait = Math.max(0, lastSentAt + MIN_GAP_MS - Date.now());
  timer = window.setTimeout(() => {
    timer = undefined;
    void sendObservation();
  }, wait);
}

async function sendObservation(): Promise<void> {
  const events = pending;
  pending = [];
  if (!events.length || muted) return;
  lastSentAt = Date.now();
  try {
    const res = await fetch(`${SIDECAR}/api/avatar/observe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ events }),
    });
    if (!res.ok) return;
    const body = (await res.json()) as {
      reply?: unknown;
      emotion?: unknown;
      actions?: unknown;
    };
    if (muted) return;
    if (typeof body.reply !== "string" || !body.reply.trim()) return;
    window.dispatchEvent(
      new CustomEvent("interface-robot:avatar-observe", { detail: body }),
    );
  } catch {
    // Dropped: the bystander stays quiet and the work carries on.
  }
}
