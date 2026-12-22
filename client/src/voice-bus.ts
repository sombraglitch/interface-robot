// Cross-document voice/mic lease.
//
// The in-window locks (`window.__irVoiceLock` and the
// `interface-robot:mic-claimed` event) only coordinate the surfaces that
// share one document. The main app, the detached canvas, the detached dock,
// and the detached avatar are separate windows, so each had its own lock and
// could speak or listen over another. This module is the missing shared
// layer: two leases ("speaking" and "listening") carried over a
// BroadcastChannel, which reaches every same-origin document in this browser
// profile (it does not cross devices, and it cannot: a mic is a device).
//
// Semantics are deliberately the same as the window lock: a new claim
// PREEMPTS the previous holder (claiming cancels it) rather than waiting.
// Each holder heartbeats every couple of seconds; a lease whose heartbeat
// stops (a window closed or crashed) expires after a few seconds, so a dead
// document can never leave a lease looking held forever.
//
// The API is installed on `window.__irVoiceBus` because the avatar upgrade
// is an isolated folder (upgrades/avatar) that must not import app modules;
// it reads the bus the same way it already read `window.__irVoiceLock`.

export type VoiceLeaseKind = "speaking" | "listening";

export interface VoiceLeaseApi {
  /** This document's lease identity (stable for the document's life). */
  readonly owner: string;
  /**
   * Take `kind` for this document. The previous local holder and any
   * remote holder are cancelled. Returns a release function that is a
   * no-op once this claim is no longer the current one (preempted or
   * released) — safe to call from a late callback.
   */
  claim(kind: VoiceLeaseKind, cancel: () => void): () => void;
  /** Who holds `kind` right now (an owner id), or null. Expired remote
   *  leases read as null. */
  holder(kind: VoiceLeaseKind): string | null;
  /** Silence whoever holds `kind`: preempt exactly like a claim, then let
   *  go at once. The previous holder's own cancel callback stops its
   *  engine, so no caller reaches into another surface's playback. */
  silence(kind: VoiceLeaseKind): void;
}

interface ClaimMessage {
  type: "claim";
  kind: VoiceLeaseKind;
  owner: string;
  at: number;
}
interface HeartbeatMessage {
  type: "heartbeat";
  kind: VoiceLeaseKind;
  owner: string;
  at: number;
}
interface ReleaseMessage {
  type: "release";
  kind: VoiceLeaseKind;
  owner: string;
}
type LeaseMessage = ClaimMessage | HeartbeatMessage | ReleaseMessage;

interface Held {
  cancel: () => void;
  at: number;
  timer: number | null;
}
interface Remote {
  owner: string;
  expires: number;
}

const CHANNEL_NAME = "interface-robot:voice-lease";
const HEARTBEAT_MS = 2000;
const LEASE_TTL_MS = 6000;

function makeOwnerId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/** Lexicographic (time, owner) order: the newer claim wins, and an exact
 *  timestamp tie is broken deterministically so both documents agree. */
function newer(
  aAt: number,
  aOwner: string,
  bAt: number,
  bOwner: string,
): boolean {
  if (aAt !== bAt) return aAt > bAt;
  return aOwner > bOwner;
}

/**
 * Install (once per document) the BroadcastChannel-backed lease and return
 * it. Without BroadcastChannel it degrades to a local-only lease, which is
 * exactly the old window-lock behavior.
 */
export function installVoiceBus(): VoiceLeaseApi {
  const w = window as Window & { __irVoiceBus?: VoiceLeaseApi };
  if (w.__irVoiceBus) return w.__irVoiceBus;

  const OWNER = makeOwnerId();
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CHANNEL_NAME)
      : null;
  const held = new Map<VoiceLeaseKind, Held>();
  const remote = new Map<VoiceLeaseKind, Remote>();

  const post = (message: LeaseMessage): void => {
    try {
      channel?.postMessage(message);
    } catch {
      // A closing channel is not worth failing speech over.
    }
  };

  const prune = (): void => {
    const now = Date.now();
    for (const [kind, lease] of remote) {
      if (lease.expires <= now) remote.delete(kind);
    }
  };

  const dropLocal = (kind: VoiceLeaseKind): void => {
    const cur = held.get(kind);
    if (!cur) return;
    held.delete(kind);
    if (cur.timer != null) window.clearInterval(cur.timer);
    try {
      cur.cancel();
    } catch {
      // A cancel that throws still gave up the lease.
    }
  };

  const claim = (kind: VoiceLeaseKind, cancel: () => void): (() => void) => {
    dropLocal(kind);
    const entry: Held = { cancel, at: Date.now(), timer: null };
    held.set(kind, entry);
    post({ type: "claim", kind, owner: OWNER, at: entry.at });
    entry.timer = window.setInterval(() => {
      if (held.get(kind) !== entry) return;
      post({ type: "heartbeat", kind, owner: OWNER, at: entry.at });
    }, HEARTBEAT_MS);
    return () => {
      if (held.get(kind) !== entry) return;
      held.delete(kind);
      if (entry.timer != null) window.clearInterval(entry.timer);
      post({ type: "release", kind, owner: OWNER });
    };
  };

  const holder = (kind: VoiceLeaseKind): string | null => {
    if (held.has(kind)) return OWNER;
    prune();
    return remote.get(kind)?.owner ?? null;
  };

  const silence = (kind: VoiceLeaseKind): void => {
    // A claim preempts the holder (local or remote) through its registered
    // cancel callback; releasing at once leaves the lease free for the
    // next speaker.
    const release = claim(kind, () => {});
    release();
  };

  const onMessage = (event: MessageEvent<LeaseMessage>): void => {
    const msg = event.data;
    if (!msg || msg.owner === OWNER) return;
    if (msg.type === "release") {
      if (remote.get(msg.kind)?.owner === msg.owner) remote.delete(msg.kind);
      return;
    }
    remote.set(msg.kind, {
      owner: msg.owner,
      expires: Date.now() + LEASE_TTL_MS,
    });
    if (msg.type !== "claim") return;
    const cur = held.get(msg.kind);
    if (!cur) return;
    if (newer(cur.at, OWNER, msg.at, msg.owner)) {
      // Our claim is newer: re-announce it so the other document yields.
      post({ type: "claim", kind: msg.kind, owner: OWNER, at: cur.at });
      return;
    }
    // The remote claim wins: stand down exactly like a local preemption.
    dropLocal(msg.kind);
  };

  channel?.addEventListener("message", onMessage as EventListener);
  // A window that goes away releases at once when it can; the heartbeat
  // expiry is the fallback for a crash.
  window.addEventListener("pagehide", () => {
    for (const kind of [...held.keys()]) {
      dropLocal(kind);
      post({ type: "release", kind, owner: OWNER });
    }
  });
  // Keep expired remote leases from lingering even when nobody asks.
  window.setInterval(prune, HEARTBEAT_MS);

  const api: VoiceLeaseApi = { owner: OWNER, claim, holder, silence };
  w.__irVoiceBus = api;
  return api;
}
