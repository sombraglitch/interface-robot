// OpenCode notification watcher: follows OpenCode's volatile /api/event SSE
// stream, reconciles pending permission requests on connect/reconnect, and
// turns approval/done/failed events into standard Web Push notifications.
//
// Blue-green ownership: both slots share data/app.db and may both be running.
// Only the ACTIVE slot may watch/notify (otherwise every notification would
// arrive twice): the active pointer is checked continuously, and a SQLite
// write-lock lease at the slots root guarantees a single watcher owner.
//
// Never auto-approves: permission.asked only produces a push whose deep link
// opens the approval surface; the user replies manually there.

import { mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { readActiveSlot, type Slot } from "./slots";
import {
  getOpenCodeSessionTitle,
  isOpenCodeConfigured,
  listOpenCodePermissions,
  openCodeEndpoint,
  type OpenCodePermissionRequest,
} from "./opencode-api";
import { notifyPush, type PushNotifyInput } from "./push";
import { createCtx } from "./ctx";

export const WATCHER_LEASE_FILE = "push-watcher.lock.db";
export const OPENCODE_EVENT_TYPES = [
  "permission.asked",
  "permission.replied",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
] as const;
export const INTERFACE_ROBOT_PASS_TITLE = "interface-robot-pass";

/** Slots root for watcher ownership: main processes are spawned with
 *  SUPERVISOR_DIR=<root>/<slot>; the pointer lives at the root. */
export function watcherSlotsRoot(
  env: Record<string, string | undefined> = process.env,
): string {
  const dir = resolve(env.SUPERVISOR_DIR ?? "data/run");
  const base = basename(dir);
  return base === "blue" || base === "green" ? dirname(dir) : dir;
}

export function watcherSlotName(
  env: Record<string, string | undefined> = process.env,
): Slot | null {
  const base = basename(resolve(env.SUPERVISOR_DIR ?? "data/run"));
  return base === "blue" || base === "green" ? base : null;
}

/** True when this process is allowed to watch (active slot, or legacy/no
 *  pointer layout where only one process runs). */
export function isActiveSlotForWatcher(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const slot = watcherSlotName(env);
  if (!slot) return true;
  const active = readActiveSlot(watcherSlotsRoot(env));
  return active === null || active === slot;
}

/** Single-owner cross-process lease: a SQLite write lock held for as long as
 *  the watcher owns the stream. The kernel releases it if the process dies.
 *  Returns null when another slot already holds the lease. */
export function acquireWatcherLease(
  root: string,
): { release: () => void } | null {
  try {
    mkdirSync(root, { recursive: true });
    const db = new Database(join(root, WATCHER_LEASE_FILE));
    try {
      db.exec("PRAGMA busy_timeout = 0");
      db.exec("BEGIN IMMEDIATE");
    } catch {
      try {
        db.close();
      } catch {}
      return null;
    }
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        try {
          db.exec("ROLLBACK");
        } catch {}
        try {
          db.close();
        } catch {}
      },
    };
  } catch {
    return null;
  }
}

/** Interface Robot's own brain passes are titled exactly this by the
 *  OpenCode adapter (server/src/adapters/opencode.ts); they must not notify. */
export function isInterfaceRobotPassTitle(
  title: string | null | undefined,
): boolean {
  return (title ?? "").trim().toLowerCase() === INTERFACE_ROBOT_PASS_TITLE;
}

/** Parse one SSE chunk buffer into complete data events + leftover text. */
export function parseSseDataBlocks(chunkText: string): {
  events: unknown[];
  rest: string;
} {
  const normalized = chunkText.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: unknown[] = [];
  for (const block of blocks) {
    const dataLines = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice("data:".length).trimStart());
    if (dataLines.length === 0) continue;
    try {
      events.push(JSON.parse(dataLines.join("\n")));
    } catch {
      // malformed event line: ignore, never crash the watcher
    }
  }
  return { events, rest };
}

/** Build the notification for one OpenCode event, or null if not notifiable. */
export function planOpenCodeNotification(
  event: unknown,
): PushNotifyInput | null {
  if (!event || typeof event !== "object") return null;
  const evt = event as {
    type?: unknown;
    data?: Record<string, unknown> | null;
  };
  const data = evt.data ?? {};
  if (evt.type === "permission.asked") {
    const id = typeof data.id === "string" ? data.id : "";
    const sessionID =
      typeof data.sessionID === "string" ? data.sessionID : "";
    if (!id) return null;
    const action =
      typeof data.action === "string" && data.action
        ? data.action
        : "action";
    const resources = Array.isArray(data.resources)
      ? data.resources.filter((x): x is string => typeof x === "string")
      : [];
    const detail =
      resources.length > 0
        ? `${action}: ${resources.slice(0, 2).join(", ")}`
        : action;
    return {
      category: "opencode.approval",
      title: "OpenCode needs approval",
      body: detail.slice(0, 240),
      deepLink: `/?approval=${encodeURIComponent(id)}&session=${encodeURIComponent(sessionID)}`,
      actions: [{ action: "open", title: "Review" }],
      data: { requestID: id, sessionID },
    };
  }
  if (evt.type === "session.execution.succeeded" || evt.type === "session.idle") {
    const sessionID =
      typeof data.sessionID === "string" ? data.sessionID : "";
    if (!sessionID) return null;
    return {
      category: "opencode.done",
      title: "OpenCode finished",
      body: "The OpenCode session finished.",
      deepLink: "/",
      data: { sessionID },
    };
  }
  if (evt.type === "session.execution.failed") {
    const sessionID =
      typeof data.sessionID === "string" ? data.sessionID : "";
    if (!sessionID) return null;
    const error = data.error as { message?: unknown } | null | undefined;
    const message =
      typeof error?.message === "string" && error.message.trim()
        ? error.message.trim()
        : "OpenCode hit an error.";
    return {
      category: "opencode.failed",
      title: "OpenCode failed",
      body: message.slice(0, 240),
      deepLink: "/",
      data: { sessionID },
    };
  }
  return null;
}

/** Per-session/approval dedupe + own-brain-session filter. */
export function createOpenCodeNotificationGate(
  opts: { dedupeWindowMs?: number; now?: () => number } = {},
) {
  const windowMs = opts.dedupeWindowMs ?? 60_000;
  const now = opts.now ?? Date.now;
  const seenApprovals = new Set<string>();
  const lastOutcome = new Map<string, number>();
  return {
    accept(
      event: unknown,
      sessionTitle: string | null | undefined,
    ): PushNotifyInput | null {
      const input = planOpenCodeNotification(event);
      if (!input) return null;
      const sessionID =
        typeof input.data?.sessionID === "string" ? input.data.sessionID : "";
      if (sessionID && isInterfaceRobotPassTitle(sessionTitle)) return null;
      if (input.category === "opencode.approval") {
        const requestID =
          typeof input.data?.requestID === "string"
            ? input.data.requestID
            : "";
        if (!requestID || seenApprovals.has(requestID)) return null;
        seenApprovals.add(requestID);
        return input;
      }
      const key = `${input.category}:${sessionID}`;
      const t = now();
      const last = lastOutcome.get(key);
      if (last !== undefined && t - last < windowMs) return null;
      lastOutcome.set(key, t);
      return input;
    },
  };
}

export interface OpenCodeWatcherOptions {
  env?: Record<string, string | undefined>;
  notify?: (input: PushNotifyInput) => Promise<unknown>;
  fetchFn?: typeof fetch;
  sessionTitleFn?: (sessionID: string) => Promise<string>;
  leaseRetryMs?: number;
  dedupeWindowMs?: number;
  log?: (line: string) => void;
}

export function createOpenCodeWatcher(opts: OpenCodeWatcherOptions = {}) {
  const env = opts.env ?? process.env;
  const log = opts.log ?? ((line: string) => console.log(line));
  const notify =
    opts.notify ?? ((input: PushNotifyInput) => notifyPush(createCtx(), input));
  const fetchFn = opts.fetchFn ?? fetch;
  const sessionTitleFn =
    opts.sessionTitleFn ?? ((id: string) => getOpenCodeSessionTitle(id, env));
  const retryMs = opts.leaseRetryMs ?? 2000;
  const gate = createOpenCodeNotificationGate({
    dedupeWindowMs: opts.dedupeWindowMs,
  });
  const titleCache = new Map<string, string>();
  let stopped = false;
  let lease: { release: () => void } | null = null;
  let abort: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let monitor: ReturnType<typeof setInterval> | null = null;
  let lastLogged = "";

  const logOnce = (line: string) => {
    if (line === lastLogged) return;
    lastLogged = line;
    log(line);
  };

  async function handleEvent(event: unknown): Promise<void> {
    const evt = event as { data?: { sessionID?: unknown } } | null;
    const sessionID =
      evt && typeof evt.data?.sessionID === "string" ? evt.data.sessionID : "";
    let title: string | null = null;
    if (sessionID) {
      if (titleCache.has(sessionID)) {
        title = titleCache.get(sessionID)!;
      } else {
        try {
          title = await sessionTitleFn(sessionID);
          titleCache.set(sessionID, title);
        } catch {
          title = null; // fail open: never drop a real notification on a title lookup error
        }
      }
    }
    const plan = gate.accept(event, title);
    if (!plan) return;
    try {
      await notify(plan);
    } catch (err) {
      logOnce(
        `push watcher: notify failed (${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }

  async function reconcilePending(): Promise<void> {
    try {
      const pending = await listOpenCodePermissions(env);
      for (const req of pending as OpenCodePermissionRequest[]) {
        await handleEvent({ type: "permission.asked", data: req });
      }
    } catch {
      // OpenCode may be offline; the SSE reconnect will retry.
    }
  }

  function scheduleRetry(): void {
    if (stopped) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void runOnce();
    }, retryMs);
  }

  async function runOnce(): Promise<void> {
    if (stopped) return;
    if (!isActiveSlotForWatcher(env)) {
      lease?.release();
      lease = null;
      scheduleRetry();
      return;
    }
    if (!lease) {
      lease = acquireWatcherLease(watcherSlotsRoot(env));
      if (!lease) {
        logOnce("push watcher: waiting for the active-slot watcher lease");
        scheduleRetry();
        return;
      }
    }
    const controller = new AbortController();
    abort = controller;
    try {
      await reconcilePending();
      const endpoint = openCodeEndpoint(env);
      const qs = new URLSearchParams();
      for (const t of OPENCODE_EVENT_TYPES) qs.append("types", t);
      const res = await fetchFn(`${endpoint.baseUrl}/api/event?${qs.toString()}`, {
        headers: {
          authorization: endpoint.authHeader,
          accept: "text/event-stream",
        },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }
      lastLogged = "";
      log(
        `push watcher: connected (slot ${watcherSlotName(env) ?? "legacy"})`,
      );
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!stopped && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseDataBlocks(buffer);
        buffer = parsed.rest;
        for (const evt of parsed.events) {
          await handleEvent(evt);
        }
      }
    } catch (err) {
      if (!stopped && !controller.signal.aborted) {
        logOnce(
          `push watcher: disconnected (${err instanceof Error ? err.message : String(err)}) — retrying`,
        );
      }
    } finally {
      abort = null;
      if (!isActiveSlotForWatcher(env)) {
        lease?.release();
        lease = null;
      }
    }
    if (!stopped) scheduleRetry();
  }

  return {
    start() {
      stopped = false;
      monitor = setInterval(() => {
        if (!isActiveSlotForWatcher(env)) {
          abort?.abort();
          lease?.release();
          lease = null;
        }
      }, 2000);
      void runOnce();
    },
    stop() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (monitor) clearInterval(monitor);
      retryTimer = null;
      monitor = null;
      abort?.abort();
      lease?.release();
      lease = null;
    },
    handleEvent,
  };
}

/** Start the watcher only when OpenCode is configured. Returns a handle with
 *  stop(); a no-op when BRAIN_URL/BRAIN_TOKEN are absent. */
export function startOpenCodeWatcher(
  opts: OpenCodeWatcherOptions = {},
): { stop: () => void } {
  const env = opts.env ?? process.env;
  if (!isOpenCodeConfigured(env)) {
    console.log("push watcher: OpenCode not configured — not watching.");
    return { stop() {} };
  }
  const watcher = createOpenCodeWatcher(opts);
  watcher.start();
  return watcher;
}
