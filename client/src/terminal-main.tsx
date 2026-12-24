// Detached terminal app entry. This is a separate document/PWA from the
// robot canvas: it reuses the terminal window component and backend data
// plane, but none of App.tsx's canvas, avatar, dock, or chat state.
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { queryClient } from "./queryClient";
import { TerminalWindow } from "./terminal-window";
import "./host.css";
import "./theme.css";

const MODE_KEY = "interface-robot.terminal-app.mode";
const CHIP_POS_KEY = "interface-robot.terminal-app.chip-pos";
const CHIP_SIZE = 44;

type ChipPos = { x: number; y: number };

function clampChipPos(x: number, y: number): ChipPos {
  const maxX = Math.max(0, window.innerWidth - CHIP_SIZE - 8);
  const maxY = Math.max(0, window.innerHeight - CHIP_SIZE - 8);
  return {
    x: Math.min(Math.max(8, x), maxX),
    y: Math.min(Math.max(8, y), maxY),
  };
}

function initialChipPos(): ChipPos | null {
  try {
    const raw = window.localStorage.getItem(CHIP_POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<ChipPos>;
    if (typeof p.x !== "number" || typeof p.y !== "number") return null;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return clampChipPos(p.x, p.y);
  } catch {
    return null;
  }
}

function writeLocalChipPos(pos: ChipPos | null): void {
  try {
    if (pos) window.localStorage.setItem(CHIP_POS_KEY, JSON.stringify(pos));
    else window.localStorage.removeItem(CHIP_POS_KEY);
  } catch {}
}

/** small = inset window with header/session tabs/controls,
 *  termux = clean fullscreen (no header/tabs) + extra keys. */
type TerminalDisplayMode = "small" | "termux";

function initialMode(): TerminalDisplayMode {
  // A wide screen is a desktop: start windowed with tabs,
  // header and controls. Phones keep the clean fullscreen.
  const fallback = (): TerminalDisplayMode =>
    window.innerWidth >= 768 ? "small" : "termux";
  // The robot app's >_ chip long-press opens #termux: start clean/black.
  if (window.location.hash === "#termux") return "termux";
  try {
    const saved = window.localStorage.getItem(MODE_KEY);
    // A saved choice is authoritative (including termux on a wide
    // screen: the user asked for fullscreen explicitly).
    if (saved === "termux") return "termux";
    if (saved === "small") return "small";
    // Earlier framed/fullscreen modes migrate to small (controls visible).
    if (saved === "full" || saved === "framed") return "small";
    return fallback();
  } catch {
    return fallback();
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
  const [chipPos, setChipPos] = useState<ChipPos | null>(initialChipPos);
  const [chipDragging, setChipDragging] = useState(false);
  const chipDragRef = useRef<{
    startX: number; startY: number; origX: number; origY: number;
    last: ChipPos; moved: boolean;
  } | null>(null);
  const chipDraggedRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const chipPosRef = useRef(chipPos);
  chipPosRef.current = chipPos;
  // Set when the user toggles mode before the first server read lands,
  // so a slow response never overwrites a fresh tap.
  const modeTouchedRef = useRef(false);
  // Read once at mount (state initializer): how this doc was reached
  // does not change while it lives.
  const [navFromRobot] = useState(arrivedFromRobotSameTab);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
  }, [mode]);

  // The shell layout document owns this page's mode and return-chip
  // position (`terminalPage`); localStorage stays the instant-paint cache.
  // Like chip_arrangement: a device with explicit local choices and NO
  // stored server document yet migrates them up (partial save, never
  // touching main-shell sections); once anything is stored, the server
  // document is the source on every device. Explicit `#termux` on arrival
  // still wins for that opening.
  useEffect(() => {
    let cancelled = false;
    void api
      .getShellLayout({})
      .then((doc) => {
        if (cancelled) return;
        let hasLocalMode = false;
        try {
          const saved = window.localStorage.getItem(MODE_KEY);
          hasLocalMode = saved === "small" || saved === "termux";
        } catch {}
        if (
          !doc.stored &&
          (hasLocalMode || chipPosRef.current !== null) &&
          !modeTouchedRef.current
        ) {
          void api
            .saveShellLayout({
              terminalPage: {
                mode: modeRef.current,
                chipPos: chipPosRef.current,
              },
            })
            .catch(() => {});
          return;
        }
        if (!modeTouchedRef.current) {
          const nextMode: TerminalDisplayMode =
            window.location.hash === "#termux" ? "termux" : doc.terminalPage.mode;
          modeRef.current = nextMode;
          setMode(nextMode);
        }
        const nextPos = doc.terminalPage.chipPos
          ? clampChipPos(doc.terminalPage.chipPos.x, doc.terminalPage.chipPos.y)
          : null;
        chipPosRef.current = nextPos;
        setChipPos(nextPos);
        writeLocalChipPos(nextPos);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const updateMode = (next: TerminalDisplayMode) => {
    modeTouchedRef.current = true;
    setMode(next);
    void api
      .saveShellLayout({ terminalPage: { mode: next } })
      .catch(() => {});
  };

  return (
    <div className="relative h-dvh overflow-hidden bg-black">
      <TerminalWindow
        open
        // Standalone header ⌄ (visible only in small mode): expand
        // to clean fullscreen. In Termux mode the header is hidden
        // and the ⌃ button on top carries the way back to small.
        onPutAway={() => updateMode("termux")}
        onActivity={() => {}}
        clipboardAllowed
        fullscreen={mode !== "small"}
        termuxMode={mode === "termux"}
      />
      {/* Clean-fullscreen exit (replaces the old chip long-press):
          back to the small window with all controls, mirroring the
          ⌄ in the small header that expanded to fullscreen. */}
      {mode === "termux" && (
        <button
          type="button"
          aria-label="Show terminal controls (small window)"
          title="Show controls (small window)"
          onClick={() => updateMode("small")}
          className="fixed right-3 top-3 z-[50] flex h-11 w-11 items-center justify-center rounded-full border border-[var(--accent-dim)] bg-[rgba(0,0,0,0.55)] font-mono text-base font-bold text-[var(--accent)] shadow-lg backdrop-blur-sm"
        >
          <span aria-hidden>⌃</span>
        </button>
      )}
      {/* One chip only, the same in both sizes: tap returns to the
          robot app; drag moves it and the position is saved. The
          PTY session keeps running server-side either way. */}
      <div
        className="fixed z-[50] flex flex-col gap-2"
        style={
          chipPos
            ? { left: chipPos.x, top: chipPos.y }
            : { left: 12, top: "50%", transform: "translateY(-50%)" }
        }
      >
        <button
          type="button"
          aria-label="Terminal chip — tap to return to Interface Robot, drag to move"
          title="Tap: back to app · Drag to move (position saved)"
          className={`flex h-11 w-11 touch-none select-none items-center justify-center rounded-full border border-[var(--accent-dim)] bg-[rgba(0,0,0,0.55)] font-mono text-sm font-bold text-[var(--accent)] shadow-lg backdrop-blur-sm ${chipDragging ? "cursor-grabbing" : "cursor-grab"}`}
          style={{ WebkitTouchCallout: "none" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const orig = chipPos ?? { x: rect.left, y: rect.top };
            chipDragRef.current = {
              startX: e.clientX, startY: e.clientY,
              origX: orig.x, origY: orig.y, last: orig, moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = chipDragRef.current;
            if (!d) return;
            if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) <= 5) return;
            d.moved = true;
            setChipDragging(true);
            d.last = clampChipPos(
              d.origX + (e.clientX - d.startX),
              d.origY + (e.clientY - d.startY),
            );
            setChipPos(d.last);
          }}
          onPointerUp={() => {
            const d = chipDragRef.current;
            chipDragRef.current = null;
            setChipDragging(false);
            if (d?.moved) {
              chipDraggedRef.current = true;
              writeLocalChipPos(d.last);
              void api
                .saveShellLayout({ terminalPage: { chipPos: d.last } })
                .catch(() => {});
            }
          }}
          onPointerCancel={() => {
            chipDragRef.current = null;
            setChipDragging(false);
          }}
          onClick={() => {
            if (chipDraggedRef.current) {
              chipDraggedRef.current = false;
              return; // That pointer-up ended a drag, not a tap.
            }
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

// Guarded to the terminal document itself, like the avatar and canvas
// apps: registering from any other document would put this worker on
// the main app's scope.
if ("serviceWorker" in navigator && document.querySelector("[data-terminal-root]")) {
  window.addEventListener("load", () => {
    const underTerminalPath = window.location.pathname.startsWith("/terminal");
    navigator.serviceWorker
      .register("/terminal-sw.js", {
        scope: underTerminalPath ? "/terminal/" : undefined,
      })
      .catch(() => {});
  });
}
