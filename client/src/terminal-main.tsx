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

/** True when this terminal page was reached by same-tab navigation
 *  from the robot app (the normal >_ toggle in App.tsx): the robot
 *  page is then the previous history entry in THIS tab. Deliberately
 *  ONLY the sessionStorage flag the robot app sets before navigating
 *  — a legacy window.open'd terminal tab also has the robot page as
 *  its document.referrer, and mistaking that for same-tab arrival
 *  made the chip history.back() into nowhere and then navigate this
 *  tab onto a second robot copy. */
function arrivedFromRobotSameTab(): boolean {
  try {
    return (
      window.sessionStorage.getItem("interface-robot.terminal-nav") === "1"
    );
  } catch {
    return false;
  }
}

function TerminalApp() {
  const [mode, setMode] = useState<TerminalDisplayMode>(initialMode);
  const sizeLongPressRef = useRef<{ timer: number; fired: boolean } | null>(null);
  // Read once at mount (state initializer): how this doc was reached
  // does not change while it lives.
  const [navFromRobot] = useState(arrivedFromRobotSameTab);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
  }, [mode]);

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
            // Toggle back to the robot page in THIS tab instead of
            // spawning a new copy per cycle:
            if (navFromRobot) {
              // Arrived by same-tab navigation from the robot app
              // (the normal >_ toggle): the robot page is the
              // previous history entry in THIS tab — history.back()
              // returns to it (BFCache-served where available), with
              // a timed location fallback if the back navigation
              // stalls.
              try {
                window.sessionStorage.removeItem(
                  "interface-robot.terminal-nav",
                );
              } catch {}
              window.history.back();
              window.setTimeout(() => {
                const p = window.location.pathname;
                if (p === "/terminal.html" || p.startsWith("/terminal/")) {
                  try {
                    window.sessionStorage.setItem(
                      "interface-robot.intro-seen-v1",
                      "1",
                    );
                  } catch {}
                  window.location.href = robotUrl();
                }
              }, 600);
              return;
            }
            // Direct/legacy launch in its own tab: navigate THIS tab
            // to the robot app (same-origin only in effect, so carry
            // the intro-seen flag not to replay the boot intro).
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

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const underTerminalPath = window.location.pathname.startsWith("/terminal");
    navigator.serviceWorker
      .register("/terminal-sw.js", {
        scope: underTerminalPath ? "/terminal/" : undefined,
      })
      .catch(() => {});
  });
}
