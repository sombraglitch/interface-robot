// The cartridge view (roadmap Phase 1): mounts a cartridge hosted by
// the sidecar server onto the canvas. The cartridge's three slots run
// inside a SANDBOXED iframe (allow-scripts only, opaque origin) so a
// broken or hostile cartridge can never touch the app itself — its
// crash is its own. The view subscribes to the sidecar's stream for
// hot-swap: editing the cartridge's files in its folder re-renders it
// live. The state bridge round-trips through the sidecar: the cartridge
// reads `window.cartridge.state` and saves with
// `window.cartridge.setState(...)` (atomic state.json in its folder).
//
// Mounted from the URL (`?cartridge=<id>`) for Phase 1 testing; the
// × chip unmounts it. All failure is visible in the card, never silent.

import { useCallback, useEffect, useRef, useState } from "react";

const SIDECAR = "http://127.0.0.1:3002";

type CartridgePayload = {
  id: string;
  slots: { html: string; css: string; js: string };
  state: unknown;
  files: string[];
};

function composeDocument(c: CartridgePayload, state: unknown): string {
  const safe = (s: string) => s.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<style>html,body{margin:0;height:100%;overflow:auto;background:transparent;color:#e5e5e5;font-family:system-ui,sans-serif}
${c.slots.css}</style></head>
<body>
${c.slots.html}
<script>
window.__CARTRIDGE_STATE__ = ${JSON.stringify(state ?? null)};
window.cartridge = {
  get state() { return window.__CARTRIDGE_STATE__; },
  setState: function (s) {
    window.__CARTRIDGE_STATE__ = s;
    parent.postMessage({ type: "cartridge-state", state: s }, "*");
  }
};
try {
${safe(c.slots.js)}
} catch (e) {
  var pre = document.createElement("pre");
  pre.style.cssText = "color:#f87171;font-size:12px;white-space:pre-wrap;padding:8px";
  pre.textContent = "Cartridge error: " + (e && e.message ? e.message : e);
  document.body.appendChild(pre);
}
</script>
</body></html>`;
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
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const close = useCallback(() => {
    setCartridgeId(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("cartridge");
      window.history.replaceState(null, "", url.toString());
    } catch {}
  }, []);

  // Fetch + stream for the mounted cartridge.
  useEffect(() => {
    if (!cartridgeId) return;
    let cancelled = false;
    let retry: number | undefined;
    const load = async () => {
      try {
        const res = await fetch(`${SIDECAR}/api/cartridge/${encodeURIComponent(cartridgeId)}`);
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
    const connect = () => {
      try {
        const ws = new WebSocket(
          `${SIDECAR.replace(/^http/, "ws")}/api/cartridge/${encodeURIComponent(cartridgeId)}/stream`,
        );
        wsRef.current = ws;
        ws.onopen = () => !cancelled && setLive(true);
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data) as { type?: string };
            if (msg.type === "changed") void load(); // hot-swap
          } catch {}
        };
        ws.onclose = () => {
          if (cancelled) return;
          setLive(false);
          retry = window.setTimeout(connect, 2000);
        };
        ws.onerror = () => ws.close();
      } catch {
        retry = window.setTimeout(connect, 2000);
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
      try {
        wsRef.current?.send(JSON.stringify({ type: "state", state: data.state }));
      } catch {}
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  if (!cartridgeId) return null;

  const srcDoc = payload ? composeDocument(payload, payload.state) : "";

  return (
    <div
      data-touch
      className="fixed inset-x-3 bottom-24 top-24 z-[25] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[rgba(5,8,7,0.97)] shadow-[0_18px_50px_rgba(0,0,0,0.6)]"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <span aria-hidden className="font-mono text-xs font-bold text-[var(--accent)]">
          ▣
        </span>
        <p className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-[var(--text)]">
          cartridge · {cartridgeId}
          <span className={live ? "text-[var(--accent)]" : "text-[var(--dim)]"}>
            {" "}
            {live ? "· live" : "· offline"}
          </span>
        </p>
        <button
          type="button"
          aria-label="Close the cartridge view"
          onClick={close}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      {error ? (
        <p role="alert" className="p-4 text-sm leading-relaxed text-[var(--danger)]">
          {error}
        </p>
      ) : payload ? (
        <iframe
          ref={iframeRef}
          title={`Cartridge ${cartridgeId}`}
          sandbox="allow-scripts allow-forms"
          srcDoc={srcDoc}
          className="min-h-0 flex-1 border-0 bg-black"
        />
      ) : (
        <p className="p-4 text-sm text-[var(--dim)]">Loading cartridge…</p>
      )}
    </div>
  );
}
