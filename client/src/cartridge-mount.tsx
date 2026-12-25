// The cartridge view (roadmap Phases 1–2): mounts a file-backed window
// hosted by the sidecar server onto the canvas. A cartridge is a folder
// under data/cartridges/ (manifest.json + its HTML/CSS/JS entry files +
// its own state.json); the view renders its three slots inside a
// SANDBOXED iframe (allow-scripts only, opaque origin) so a broken or
// hostile cartridge can never touch the app itself — its crash is its
// own.
//
// - Hot-swap: the view subscribes to the sidecar's stream for the
//   mounted cartridge; editing its files in the folder (an editor, a
//   terminal, OpenCode) re-renders it live.
// - State bridge: the cartridge reads `window.cartridge.state` and saves
//   with `window.cartridge.setState(...)`; the sidecar persists it
//   atomically to the cartridge's own state.json and echoes it to every
//   other view of the same cartridge, so two mounts never drift apart.
// - The shelf: every cartridge on disk, listed under the header; tapping
//   one swaps the view (each cartridge keeps its own files and state).
// - Save canvas: the window currently on the canvas becomes a cartridge
//   folder (POST /api/cartridges on the sidecar) with one tap from
//   this view. A failed save reports in the save row only — it never
//   blanks the mounted cartridge behind a full-face error.
//
// Mounted from the URL (`?cartridge=<id>`) as well as from the shelf;
// the × chip unmounts it. All failure is visible in the card, never
// silent.

import { useCallback, useEffect, useRef, useState } from "react";
import { CartridgeStreamSync } from "./cartridge-stream";

/** Sidecar base URL: same-origin `/sidecar`, which the main server
 *  proxies to the loopback sidecar (server.ts). One base for every way
 *  the app is opened — localhost, LAN IP, tailnet IP, Tailscale Serve
 *  https — so the browser never talks to :3002 directly (no mixed
 *  content on an https page, no dead 127.0.0.1 from another device). */
export const SIDECAR = (() => {
  try {
    return `${window.location.origin}/sidecar`;
  } catch {}
  return "http://127.0.0.1:3002";
})();

/** Dock taps mount a cartridge by dispatching this event (detail is
 *  the cartridge id); the mount view is the one listener. */
export const MOUNT_CARTRIDGE_EVENT = "ir:mount-cartridge";

type CartridgePayload = {
  id: string;
  manifest?: {
    title?: string;
    kind?: string;
    entry?: { html?: string; css?: string; js?: string };
  } | null;
  slots: { html: string; css: string; js: string };
  state: unknown;
  files: string[];
};

type ShelfEntry = {
  id: string;
  title: string;
  kind: string;
  pinned?: boolean;
};

function composeDocument(c: CartridgePayload, state: unknown): string {
  const safe = (s: string) => s.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<style>html,body{margin:0;height:100%;overflow:auto;background:#050807;color:#e5e5e5;font-family:system-ui,sans-serif}
${c.slots.css}</style></head>
<body>
${c.slots.html}
<script>
window.__CARTRIDGE_STATE__ = ${JSON.stringify(state ?? null)};
window.cartridge = {
  get state() { return window.__CARTRIDGE_STATE__; },
  getState: function () { return window.__CARTRIDGE_STATE__; },
  setState: function (s) {
    window.__CARTRIDGE_STATE__ = s;
    parent.postMessage({ type: "cartridge-state", state: s }, "*");
  }
};
window.addEventListener("message", function (e) {
  if (e.data && e.data.type === "cartridge-state-sync") {
    window.__CARTRIDGE_STATE__ = e.data.state;
    try {
      window.dispatchEvent(new CustomEvent("cartridge:state", { detail: e.data.state }));
    } catch (_) {}
  }
});
// The slot-script contract: the cartridge's JS runs with root and api
// in scope (same as the canvas overlay's slots). root is the cartridge
// document itself; api carries the state bridge.
var root = document.body;
var api = {
  root: root,
  getState: function () { return window.cartridge.state; },
  setState: function (s) { window.cartridge.setState(s); }
};
try {
  (function (root, api) {
${safe(c.slots.js)}
  })(root, api);
} catch (e) {
  var pre = document.createElement("pre");
  pre.style.cssText = "color:#f87171;font-size:12px;white-space:pre-wrap;padding:8px";
  pre.textContent = "Cartridge error: " + (e && e.message ? e.message : e);
  document.body.appendChild(pre);
}
</script>
</body></html>`;
}

/** Call one of the app's own actions (same origin as this view). */
async function callAction<T>(action: string, args: unknown): Promise<T> {
  const res = await fetch("/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || body.error) {
    throw new Error(body.error ?? `action ${action} answered ${res.status}`);
  }
  return body;
}

export function CartridgeMount() {
  const [cartridgeId, setCartridgeId] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get("cartridge");
    } catch {
      return null;
    }
  });
  const [payload, setPayload] = useState<CartridgePayload | null>(null);
  const [shelf, setShelf] = useState<ShelfEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveTitle, setSaveTitle] = useState<string | null>(null);
  // Hidden with the canvas (the ▣ chip on the robot page): the view
  // stays mounted and its stream stays connected, it just stops
  // painting. Seeded from the shared flag so mounting while hidden
  // stays hidden.
  const [canvasHidden, setCanvasHidden] = useState(
    () =>
      (window as unknown as { __irCanvasHidden?: unknown }).__irCanvasHidden ===
      true,
  );
  useEffect(() => {
    const onHidden = (event: Event) =>
      setCanvasHidden((event as CustomEvent<unknown>).detail === true);
    window.addEventListener("interface-robot:canvas-hidden", onHidden);
    return () =>
      window.removeEventListener("interface-robot:canvas-hidden", onHidden);
  }, []);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  // Stream resync policy (cartridge-stream.ts): pending local edits win
  // on reconnect, otherwise the server snapshot is applied. Reset per
  // cartridge in the stream effect below.
  const streamSyncRef = useRef<CartridgeStreamSync>(new CartridgeStreamSync());

  const select = useCallback((id: string | null) => {
    setCartridgeId(id);
    setPayload(null);
    setError(null);
    setSaveError(null);
    setNotice(null);
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("cartridge", id);
      else url.searchParams.delete("cartridge");
      window.history.replaceState(null, "", url.toString());
    } catch {}
  }, []);

  const refreshShelf = useCallback(async () => {
    try {
      const res = await fetch(`${SIDECAR}/api/cartridges`);
      if (!res.ok) return;
      const body = (await res.json()) as { cartridges?: ShelfEntry[] };
      setShelf(
        (body.cartridges ?? []).filter((c) => !c.id.startsWith("_")),
      );
    } catch {
      // Sidecar down: the shelf is simply empty; the error card says so.
    }
  }, []);

  useEffect(() => {
    void refreshShelf();
  }, [refreshShelf]);

  // Mount requests from the dock (tap a cartridge card there): the
  // dock sets the URL param too, but only this view's state changes
  // what is mounted without a page reload.
  useEffect(() => {
    const onMount = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id === "string" && id) select(id);
    };
    window.addEventListener(MOUNT_CARTRIDGE_EVENT, onMount);
    return () => window.removeEventListener(MOUNT_CARTRIDGE_EVENT, onMount);
  }, [select]);

  // Fetch + stream for the mounted cartridge.
  useEffect(() => {
    if (!cartridgeId) return;
    let cancelled = false;
    let retry: number | undefined;
    const load = async () => {
      try {
        const res = await fetch(
          `${SIDECAR}/api/cartridge/${encodeURIComponent(cartridgeId)}`,
        );
        if (!res.ok) throw new Error(`sidecar answered ${res.status}`);
        const body = (await res.json()) as CartridgePayload;
        if (!cancelled) {
          setPayload(body);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(
            `Cartridge "${cartridgeId}" didn't load from the sidecar (${e instanceof Error ? e.message : String(e)}). Is the sidecar running (port 3002)?`,
          );
        }
      }
    };
    void load();
    // Fresh resync state per cartridge: pending edits from a previously
    // mounted cartridge must never push into this one's state.json.
    const sync = new CartridgeStreamSync();
    streamSyncRef.current = sync;
    let attempt = 0;
    const schedule = () => {
      if (cancelled) return;
      const backoff = Math.min(8000, 500 * 2 ** attempt) + Math.random() * 250;
      attempt += 1;
      retry = window.setTimeout(connect, backoff);
    };
    const connect = () => {
      try {
        const ws = new WebSocket(
          `${SIDECAR.replace(/^http/, "ws")}/api/cartridge/${encodeURIComponent(cartridgeId)}/stream`,
        );
        wsRef.current = ws;
        ws.onopen = () => {
          attempt = 0;
          if (!cancelled) setLive(true);
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data) as { type?: string; state?: unknown };
            if (msg.type === "changed") void load(); // hot-swap
            if (msg.type === "sync") {
              // Connect-time snapshot: push edits made while the stream
              // was down, or catch up from the server's state.
              const decision = sync.onSync(msg.state);
              if ("push" in decision) {
                try {
                  ws.send(JSON.stringify({ type: "state", state: decision.push }));
                } catch {}
              } else {
                iframeRef.current?.contentWindow?.postMessage(
                  { type: "cartridge-state-sync", state: decision.apply },
                  "*",
                );
              }
            }
            if (msg.type === "state") {
              // Another view saved: keep this one in sync without a reload.
              sync.remoteApplied(msg.state);
              iframeRef.current?.contentWindow?.postMessage(
                { type: "cartridge-state-sync", state: msg.state },
                "*",
              );
            }
          } catch {}
        };
        ws.onclose = () => {
          if (cancelled) return;
          setLive(false);
          schedule();
        };
        ws.onerror = () => ws.close();
      } catch {
        schedule();
      }
    };
    connect();
    return () => {
      cancelled = true;
      if (retry) window.clearTimeout(retry);
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
    };
  }, [cartridgeId]);

  // The state bridge: the cartridge's setState lands here and is
  // saved through the sidecar socket (atomic write in its folder).
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || ev.source !== frame.contentWindow) return;
      const data = ev.data as { type?: string; state?: unknown } | null;
      if (data?.type !== "cartridge-state") return;
      // Recorded for reconnect resync: if the stream is down the edit
      // stays dirty and is pushed back on the next sync (see above).
      const ws = wsRef.current;
      let sentNow = false;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "state", state: data.state }));
          sentNow = true;
        } catch {}
      }
      streamSyncRef.current.localPosted(data.state, sentNow);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Save the window currently on the canvas as a cartridge folder.
  // Failures land in saveError (the save row), never in the mounting
  // error, so a failed save cannot blank the cartridge on screen.
  const saveCanvas = async () => {
    const title = (saveTitle ?? "").trim();
    if (saving) return;
    if (!title) {
      setSaveError("Give the cartridge a title first.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const memory = await callAction<{
        slots: { html: string; css: string; js: string } | null;
      }>("getCanvasMemory", {});
      if (!memory.slots || (!memory.slots.html && !memory.slots.css && !memory.slots.js)) {
        throw new Error("The canvas is empty — build a window first.");
      }
      const res = await fetch(`${SIDECAR}/api/cartridges`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          kind: "window",
          slots: memory.slots,
          pinned: true,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        error?: string;
      };
      if (!res.ok || !body.id) {
        throw new Error(body.error ?? `sidecar answered ${res.status}`);
      }
      setSaveTitle(null);
      await refreshShelf();
      // Select first, notice after: select() clears notices, so the
      // confirmation must be set second or it is wiped unseen.
      select(body.id);
      setNotice(`Saved the canvas as cartridge “${body.id}”.`);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  if (!cartridgeId) return null;

  const srcDoc = payload ? composeDocument(payload, payload.state) : "";
  const title = payload?.manifest?.title ?? cartridgeId;
  const pinned = shelf.find((s) => s.id === cartridgeId)?.pinned === true;

  // The computer-friendly way into the dock: pin or unpin this
  // cartridge there with one button (a pin is what puts it in the
  // dock's feed; the folder itself always stays on the shelf).
  const togglePin = async () => {
    try {
      const res = await fetch(
        `${SIDECAR}/api/cartridge/${encodeURIComponent(cartridgeId ?? "")}/pin`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pinned: !pinned }),
        },
      );
      if (!res.ok) throw new Error(`sidecar answered ${res.status}`);
      await refreshShelf();
      setNotice(
        pinned
          ? "Took it out of the dock — its folder and state stay on the sidecar."
          : "Pinned to the dock — find its card in the orb dock any time.",
      );
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : "Couldn't update the dock pin.",
      );
    }
  };

  return (
    <div
      data-touch
      style={canvasHidden ? { display: "none" } : undefined}
      className="fixed inset-x-3 bottom-24 top-24 z-[25] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[rgba(5,8,7,0.97)] shadow-[0_18px_50px_rgba(0,0,0,0.6)]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <span aria-hidden className="font-mono text-xs font-bold text-[var(--accent)]">
          ▣
        </span>
        <p className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-[var(--text)]">
          {title}
          <span className="text-[var(--dim)]"> · {cartridgeId}</span>
          <span className={live ? "text-[var(--accent)]" : "text-[var(--dim)]"}>
            {" "}
            {live ? "· live" : "· offline"}
          </span>
        </p>
        {shelf.length > 1 ? (
          <select
            aria-label="Swap cartridge"
            value={cartridgeId}
            onChange={(e) => select(e.target.value)}
            className="max-w-28 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-xs text-[var(--dim)]"
          >
            {shelf.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          aria-label={
            pinned
              ? "Take this cartridge out of the dock"
              : "Pin this cartridge to the dock"
          }
          title={
            pinned
              ? "In the dock — tap to take it out"
              : "Pin to the dock"
          }
          onClick={() => void togglePin()}
          className={`h-9 w-9 shrink-0 rounded-full border bg-[var(--bg)] font-mono text-sm font-bold ${
            pinned
              ? "border-[var(--accent)] text-[var(--accent)]"
              : "border-[var(--border)] text-[var(--dim)]"
          }`}
        >
          ⌂
        </button>
        <button
          type="button"
          aria-label="Save the canvas as a cartridge"
          title="Save the canvas as a cartridge"
          onClick={() => {
            if (saveTitle === null) setSaveError(null);
            setSaveTitle(saveTitle === null ? "" : null);
          }}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--dim)]"
        >
          ⇩
        </button>
        <button
          type="button"
          aria-label="Close the cartridge view"
          onClick={() => select(null)}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      {saveTitle !== null ? (
        <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
          <input
            autoFocus
            disabled={saving}
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !saving) void saveCanvas();
              if (e.key === "Escape" && !saving) setSaveTitle(null);
            }}
            placeholder="cartridge title"
            className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 font-mono text-xs text-[var(--text)] outline-none"
          />
          <button
            type="button"
            disabled={saving || !saveTitle.trim()}
            onClick={() => void saveCanvas()}
            className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 font-mono text-xs text-[var(--accent)] disabled:opacity-50"
          >
            {saving ? "saving…" : "save"}
          </button>
        </div>
      ) : null}
      {saveError ? (
        <p role="alert" className="border-b border-[var(--border)] px-3 py-1 text-xs text-[var(--danger)]">
          {saveError}
        </p>
      ) : null}
      {notice ? (
        <p className="border-b border-[var(--border)] px-3 py-1 text-xs text-[var(--accent)]">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="p-4 text-sm leading-relaxed text-[var(--danger)]">
          {error}
        </p>
      ) : payload ? (
        <iframe
          ref={iframeRef}
          title={`Cartridge ${cartridgeId}`}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          className="min-h-0 flex-1 border-0 bg-black"
        />
      ) : (
        <p className="p-4 text-sm text-[var(--dim)]">Loading cartridge…</p>
      )}
    </div>
  );
}
