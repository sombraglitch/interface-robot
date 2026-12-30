// Detached canvas app (roadmap Phase 3, computer build). A separate
// document from the robot app: it renders the canvas window's slots
// (the same canvas memory the main app saves) and nothing else of the
// robot's state, and it can mount a cartridge too (?cartridge=<id>),
// unchanged. Same pattern as the detached terminal (terminal-main.tsx).
//
// Two modes, the roadmap's "one layer, two modes":
//  - solid: the main screen when nothing is behind it (dark backdrop).
//  - overlay: transparent, pointer-events pass through everything
//    except the app's own controls (the chip). In a browser window
//    that means pass-through to the page underneath the layer; true
//    click-through to other desktop apps needs a native shell later.
//
// It talks to the same server: POST /actions for the slots, the
// /events/canvas SSE stream for live updates (a delegated import, an
// edit in the main app), so the canvas stays one shared truth.
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { OV_BASE_CSS } from "./dock";
import { stripAuthoredHtmlStyles } from "./css-scope";
import { CartridgeMount } from "./cartridge-mount";
import { speakVoice, stopVoice } from "./voice";
import "./host.css";
import "./theme.css";

type Slots = { html: string; css: string; js: string };
type Mode = "solid" | "overlay";

const MODE_KEY = "interface-robot.canvas-app.mode";
const CHIP_KEY = "interface-robot.canvas-app.chip-pos";
const EMPTY: Slots = { html: "", css: "", js: "" };

function loadMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "overlay"
      ? "overlay"
      : "solid";
  } catch {
    return "solid";
  }
}

function loadChip(): { x: number; y: number } | null {
  try {
    const raw = window.localStorage.getItem(CHIP_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof p.x !== "number" || typeof p.y !== "number") return null;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return { x: p.x, y: p.y };
  } catch {
    return null;
  }
}

/** Clamp a chip spot from the server document into this viewport
 *  (same bounds the drag handler uses). */
function clampChip(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(4, Math.min(window.innerWidth - 48, x)),
    y: Math.max(4, Math.min(window.innerHeight - 48, y)),
  };
}

/** The window's slots, running exactly as the main app runs one tab's
 *  overlay: html is the root's innerHTML, css is its own style sheet,
 *  js is a classic script handed `root` and `api`. The api here is the
 *  honest detached subset: no camera, so no tracks or body parts. */
function OverlayWindow({
  slots,
  onError,
  embedded = false,
}: {
  slots: Slots;
  onError: (message: string | null) => void;
  /** On the robot page the root passes touches through like the
   *  main app's own tab overlays: only interactive descendants
   *  (OV_BASE_CSS: button/input/[data-touch]/[data-say]…) capture. */
  embedded?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLStyleElement | null>(null);

  useEffect(() => {
    if (!styleRef.current) return;
    styleRef.current.textContent = `${OV_BASE_CSS}\n${slots.css}`;
  }, [slots.css]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.innerHTML = stripAuthoredHtmlStyles(slots.html);
    const cleanups: Array<() => void> = [];
    const appApi = {
      root,
      // No camera in this detached window: an honest empty scene.
      tracks: () => [],
      body: () => ({ face: null, hands: [] }),
      every: (ms: number, fn: () => void) => {
        const id = window.setInterval(fn, ms);
        cleanups.push(() => window.clearInterval(id));
        return id;
      },
      after: (ms: number, fn: () => void) => {
        const id = window.setTimeout(fn, ms);
        cleanups.push(() => window.clearTimeout(id));
        return id;
      },
      onCleanup: (fn: () => void) => {
        cleanups.push(fn);
      },
      speak: (text: unknown) => speakVoice(String(text ?? "")),
      stopSpeak: () => stopVoice(),
      analyzeMedia: () =>
        Promise.reject(
          new Error("Media analysis belongs to the main app window."),
        ),
      taskDone: () => {},
      armChain: () => {},
      disarmChain: () => {},
      __fail: (e: unknown) => {
        onError(e instanceof Error ? e.message : String(e));
      },
    };
    const stage = window as unknown as {
      __canvasApp?: { root: HTMLDivElement; api: typeof appApi; started: boolean };
    };
    stage.__canvasApp = { root, api: appApi, started: false };
    onError(null);
    const scriptEl = document.createElement("script");
    scriptEl.textContent = `(function (root, api) { window.__canvasApp.started = true; try {\n${slots.js}\n} catch (e) { api.__fail(e); } })(window.__canvasApp.root, window.__canvasApp.api);`;
    document.body.appendChild(scriptEl);
    scriptEl.remove();
    if (!stage.__canvasApp?.started && slots.js.trim()) {
      onError(
        "the script never ran — it has a syntax error, so none of its controls respond.",
      );
    }
    const onSay = (ev: MouseEvent) => {
      const el = (ev.target as HTMLElement | null)?.closest?.("[data-say]");
      if (el) speakVoice(el.getAttribute("data-say") ?? "");
    };
    root.addEventListener("click", onSay);
    return () => {
      root.removeEventListener("click", onSay);
      for (const fn of cleanups) {
        try {
          fn();
        } catch {}
      }
    };
  }, [slots.html, slots.js, onError]);

  return (
    <>
      <style ref={styleRef} />
      <div
        id="ov-root"
        ref={rootRef}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: embedded ? "none" : undefined,
        }}
      />
    </>
  );
}

/** The separated canvas surface. Standalone (its own document) by
 *  default; embedded on the robot page — mounted once, toggled
 *  show/hide by the ▣ chip — it skips the document-background
 *  restyle, leaves the cartridge mount to the main page's own, and
 *  its × hides the surface via onClose instead of window.close(). */
export function CanvasApp({
  embedded = false,
  onClose,
}: {
  embedded?: boolean;
  onClose?: () => void;
} = {}) {
  const [slots, setSlots] = useState<Slots>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(loadMode);
  const [chip, setChip] = useState<{ x: number; y: number } | null>(loadChip);
  const [live, setLive] = useState(false);
  const chipDragRef = useRef<{
    pointerId: number;
    dx: number;
    dy: number;
  } | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const chipRef = useRef(chip);
  chipRef.current = chip;
  // Set when the user toggles mode before the first server read
  // lands, so a slow response never overwrites a fresh tap.
  const modeTouchedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const memory = await api.getCanvasMemory({});
      setSlots(memory.slots ?? EMPTY);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    // Heartbeat watchdog (see App.tsx): an OPEN stream silent for 45s+
    // is half-open — replace it; native EventSource reconnect owns
    // the CONNECTING state in between. This view has no poll fallback,
    // so the watchdog is its only staleness recovery.
    let events: EventSource;
    let lastSeen = Date.now();
    const attach = (s: EventSource) => {
      s.onopen = () => {
        lastSeen = Date.now();
        setLive(true);
      };
      s.onerror = () => setLive(false);
      s.addEventListener("heartbeat", () => {
        lastSeen = Date.now();
      });
      s.addEventListener("canvas", () => {
        lastSeen = Date.now();
        void load();
      });
    };
    events = new EventSource("/events/canvas");
    attach(events);
    const watchdog = window.setInterval(() => {
      if (
        events.readyState === EventSource.OPEN &&
        Date.now() - lastSeen > 45_000
      ) {
        events.close();
        lastSeen = Date.now();
        events = new EventSource("/events/canvas");
        attach(events);
      }
    }, 5_000);
    return () => {
      window.clearInterval(watchdog);
      events.close();
    };
  }, [load]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
    if (embedded) return; // on the robot page: never restyle its document
    document.body.style.background =
      mode === "solid" ? "#050807" : "transparent";
    document.documentElement.style.background =
      mode === "solid" ? "#050807" : "transparent";
  }, [mode, embedded]);

  // The shell layout document owns this page's mode and chip spot
  // (`canvasPage`), like terminalPage on the terminal page:
  // localStorage stays the instant-paint cache. A device with
  // explicit local choices and NO stored server document yet
  // migrates them up (partial save, never touching other shell
  // sections); once anything is stored, the server document is
  // the source on every device. Standalone document only — the
  // embedded variant never writes the layout doc.
  useEffect(() => {
    if (embedded) return;
    let cancelled = false;
    void api
      .getShellLayout({})
      .then((doc) => {
        if (cancelled) return;
        let hasLocal = false;
        try {
          const saved = window.localStorage.getItem(MODE_KEY);
          hasLocal =
            saved === "solid" ||
            saved === "overlay" ||
            window.localStorage.getItem(CHIP_KEY) != null;
        } catch {}
        if (!doc.stored && hasLocal && !modeTouchedRef.current) {
          void api
            .saveShellLayout({
              canvasPage: {
                mode: modeRef.current,
                chipPos: chipRef.current,
              },
            })
            .catch(() => {});
          return;
        }
        if (!modeTouchedRef.current) {
          modeRef.current = doc.canvasPage.mode;
          setMode(doc.canvasPage.mode);
        }
        const nextChip = doc.canvasPage.chipPos
          ? clampChip(doc.canvasPage.chipPos.x, doc.canvasPage.chipPos.y)
          : null;
        chipRef.current = nextChip;
        setChip(nextChip);
        try {
          if (nextChip) window.localStorage.setItem(CHIP_KEY, JSON.stringify(nextChip));
          else window.localStorage.removeItem(CHIP_KEY);
        } catch {}
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [embedded]);

  const updateMode = (next: Mode) => {
    modeTouchedRef.current = true;
    setMode(next);
    if (!embedded) {
      void api.saveShellLayout({ canvasPage: { mode: next } }).catch(() => {});
    }
  };

  const onChipDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Buttons in the chip keep their own clicks: capturing the
    // pointer here would retarget the release (and its click) to
    // this div, and the × would never fire.
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    chipDragRef.current = {
      pointerId: e.pointerId,
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top,
    };
  };
  const onChipMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = chipDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setChip({
      x: Math.max(4, Math.min(window.innerWidth - 48, e.clientX - drag.dx)),
      y: Math.max(4, Math.min(window.innerHeight - 48, e.clientY - drag.dy)),
    });
  };
  const onChipUp = () => {
    chipDragRef.current = null;
    setChip((c) => {
      if (c) {
        try {
          window.localStorage.setItem(CHIP_KEY, JSON.stringify(c));
        } catch {}
        if (!embedded) {
          void api.saveShellLayout({ canvasPage: { chipPos: c } }).catch(() => {});
        }
      }
      return c;
    });
  };

  const hasWindow = !!(slots.html || slots.css || slots.js);

  return (
    <>
      {/* The canvas layer. In overlay mode it takes no touches at all
          (pass-through); the chip below re-enables its own. */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: embedded || mode === "overlay" ? "none" : "auto",
        }}
      >
        <OverlayWindow slots={slots} onError={setError} embedded={embedded} />
      </div>

      {mode === "solid" && !hasWindow ? (
        <p
          style={{
            position: "fixed",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#8aa693",
            font: "12px ui-monospace, monospace",
            pointerEvents: "none",
          }}
        >
          nothing on the canvas yet
        </p>
      ) : null}

      {error && mode === "solid" ? (
        <p
          role="alert"
          style={{
            position: "fixed",
            left: 12,
            right: 12,
            bottom: 60,
            color: "#f87171",
            font: "12px ui-monospace, monospace",
            pointerEvents: "none",
          }}
        >
          {error}
        </p>
      ) : null}

      {/* The app's own controls: the only interactive part in overlay
          mode. Drag it anywhere; it remembers its spot. Embedded on
          the robot page the stage chip is the one toggle/return —
          no second little bar. */}
      {!embedded && (
      <div
        onPointerDown={onChipDown}
        onPointerMove={onChipMove}
        onPointerUp={onChipUp}
        style={{
          position: "fixed",
          left: chip?.x ?? 12,
          top: chip?.y ?? undefined,
          bottom: chip ? undefined : 12,
          zIndex: 50,
          display: "flex",
          gap: 6,
          padding: "6px 8px",
          borderRadius: 999,
          border: "1px solid #2b3a2e",
          background: "rgba(6,10,7,0.92)",
          color: "#eaffef",
          font: "11px ui-monospace, monospace",
          touchAction: "none",
          cursor: "grab",
          userSelect: "none",
        }}
      >
        <span style={{ color: live ? "#3dff73" : "#8aa693", alignSelf: "center" }}>
          {live ? "●" : "○"}
        </span>
        <button
          type="button"
          onClick={() => updateMode(mode === "solid" ? "overlay" : "solid")}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
          title="Switch between the solid main screen and the transparent pass-through overlay"
        >
          {mode === "solid" ? "overlay" : "solid"}
        </button>
        <button
          type="button"
          onClick={() => void load()}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
        >
          ↻
        </button>
        <button
          type="button"
          onClick={() => (embedded ? onClose?.() : window.close())}
          aria-label={embedded ? "Close the canvas surface" : "Close the canvas app"}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
        >
          ×
        </button>
      </div>
      )}

      {/* A cartridge mounts inside the detached canvas unchanged.
          Embedded on the robot page the main page's own mount is
          already live — never a second one. */}
      {!embedded && <CartridgeMount />}
    </>
  );
}

// Its own service worker (scope /canvas/), separate from the robot app's and
// the terminal's: the canvas app installs as its own window.
// Guarded to the canvas document itself: App.tsx also imports CanvasApp
// into the main app's bundle, and registering there would put a second
// worker on the main app's scope (workers claiming one page in turn =
// a controllerchange reload loop in Firefox).
if (
  "serviceWorker" in navigator &&
  document.querySelector("[data-canvas-app-root]")
) {
  window.addEventListener("load", () => {
    const underCanvasPath = window.location.pathname.startsWith("/canvas");
    navigator.serviceWorker
      .register("/canvas-sw.js", {
        scope: underCanvasPath ? "/canvas/" : undefined,
      })
      .catch(() => {});
  });
}

const rootEl = document.querySelector<HTMLElement>("[data-canvas-app-root]");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <CanvasApp />
    </StrictMode>,
  );
}
