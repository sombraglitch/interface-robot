// Detached terminal app entry. This is a separate document/PWA from the
// robot canvas: it reuses the terminal window component and backend data
// plane, but none of App.tsx's canvas, avatar, dock, or chat state.
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { queryClient } from "./queryClient";
import { TerminalWindow } from "./terminal-window";
import "./host.css";
import "./theme.css";

const MODE_KEY = "interface-robot.terminal-app.mode";

/** Composed onto the robot app page (same-origin iframe, toggled
 *  by the robot's >_ chip): the ⌗ chip posts "back" to the parent
 *  instead of navigating, the parent can ask for Termux mode by
 *  postMessage, and the terminal service worker stays unregistered
 *  (the parent document's worker already owns this scope). */
const EMBEDDED_IN_ROBOT = (() => {
  try {
    return (
      new URLSearchParams(window.location.search).has("embedded") ||
      window.parent !== window.self
    );
  } catch {
    return false;
  }
})();

/** small = inset window with header/session tabs/controls,
 *  termux = clean fullscreen (no header/tabs) + extra keys. */
type TerminalDisplayMode = "small" | "termux";

function initialMode(): TerminalDisplayMode {
  // The robot app's >_ chip long-press opens #termux: start clean/black.
  if (window.location.hash === "#termux") return "termux";
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === "small") return "small";
    // Earlier framed/fullscreen modes migrate to small (controls visible);
    // anything else starts in the clean fullscreen the user asked for.
    if (saved === "full" || saved === "framed") return "small";
    return "termux";
  } catch {
    return "termux";
  }
}

function robotUrl(): string {
  if (!window.location.port || window.location.port === "3000") return "/";
  return `${window.location.protocol}//${window.location.hostname}:3000/`;
}

function TerminalApp() {
  const [mode, setMode] = useState<TerminalDisplayMode>(initialMode);
  const sizeLongPressRef = useRef<{ timer: number; fired: boolean } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
  }, [mode]);

  const [focusRequest, setFocusRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);

  // Parent (robot app) messages while composed: mode asks
  // (chip/stage long-press = Termux mode) and goto-tab (a driver
  // turn's proof tab — switch sessions to it).
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const data = ev.data as {
        type?: unknown;
        mode?: unknown;
        sessionId?: unknown;
      } | null;
      if (
        data?.type === "interface-terminal:set-mode" &&
        (data.mode === "termux" || data.mode === "small")
      ) {
        setMode(data.mode);
      }
      if (
        data?.type === "interface-terminal:goto-tab" &&
        typeof data.sessionId === "string"
      ) {
        setFocusRequest({ id: data.sessionId, nonce: Date.now() });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // The one chip: tap returns to the robot app; long-press toggles
  // clean fullscreen (Termux: no header/tabs) <-> small window with
  // all controls.
  const toggleCleanFullscreen = () =>
    setMode((m) => (m === "termux" ? "small" : "termux"));

  const clearSizeTimer = () => {
    const lp = sizeLongPressRef.current;
    if (lp) window.clearTimeout(lp.timer);
  };

  return (
    <div className="relative h-dvh overflow-hidden bg-black">
      <TerminalWindow
        open
        // Standalone header ⌄ (visible only in small mode): expand
        // to clean fullscreen. In Termux mode the header is hidden
        // and the ⌗ chip below carries the same switching.
        onPutAway={() => setMode("termux")}
        onActivity={() => {}}
        clipboardAllowed
        fullscreen={mode !== "small"}
        termuxMode={mode === "termux"}
        focusRequest={focusRequest}
      />
      {/* One chip only, the same in both sizes: tap returns to the
          robot app; long-press toggles clean fullscreen <-> small.
          The PTY session keeps running server-side either way. */}
      <div className="fixed left-3 top-1/2 z-[50] flex -translate-y-1/2 flex-col gap-2">
        <button
          type="button"
          aria-label="Terminal chip — tap to return to Interface Robot, long-press to toggle clean fullscreen or small window"
          title="Tap: back to app · Long-press: clean fullscreen/small"
          className="flex h-11 w-11 touch-none select-none items-center justify-center rounded-full border border-[var(--accent-dim)] bg-[rgba(0,0,0,0.55)] font-mono text-sm font-bold text-[var(--accent)] shadow-lg backdrop-blur-sm"
          style={{ WebkitTouchCallout: "none" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            clearSizeTimer();
            const timer = window.setTimeout(() => {
              if (sizeLongPressRef.current) sizeLongPressRef.current.fired = true;
              try {
                navigator.vibrate?.(30);
              } catch {}
              toggleCleanFullscreen();
            }, 550);
            sizeLongPressRef.current = { timer, fired: false };
          }}
          onPointerUp={clearSizeTimer}
          onPointerLeave={clearSizeTimer}
          onPointerCancel={() => {
            clearSizeTimer();
            sizeLongPressRef.current = null;
          }}
          onClick={() => {
            const lp = sizeLongPressRef.current;
            sizeLongPressRef.current = null;
            if (lp?.fired) return; // Long-press already toggled size.
            // Composed onto the robot page: toggle back by message,
            // no navigation and no new page.
            if (EMBEDDED_IN_ROBOT) {
              try {
                window.parent.postMessage(
                  { type: "interface-terminal:back" },
                  window.location.origin,
                );
              } catch {}
              return;
            }
            // Carry the robot intro-seen flag (same-origin only in
            // effect) so returning does not replay the boot intro.
            try {
              window.sessionStorage.setItem("interface-robot.intro-seen-v1", "1");
            } catch {}
            window.location.href = robotUrl();
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          ⌗
        </button>
      </div>
    </div>
  );
}

const rootEl = document.querySelector<HTMLElement>("[data-terminal-root]");
if (!rootEl) throw new Error("missing terminal root element");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <TerminalApp />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);

if ("serviceWorker" in navigator && !EMBEDDED_IN_ROBOT) {
  window.addEventListener("load", () => {
    const underTerminalPath = window.location.pathname.startsWith("/terminal");
    navigator.serviceWorker
      .register("/terminal-sw.js", {
        scope: underTerminalPath ? "/terminal/" : undefined,
      })
      .catch(() => {});
  });
}
