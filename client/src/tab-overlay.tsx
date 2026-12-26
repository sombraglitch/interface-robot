// One open tab's overlay, mounted and running: TabOverlay
// renders every open tab's window (background tabs stay alive),
// runs its script against the live tracks/body parts, and
// portals placed avatars into the piece. Moved verbatim from
// App.tsx's top section (2026-12-14 split).
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  speakVoice,
  stopVoice,
} from "./voice";
import {
  type AvatarSpec,
  DRAW_COLORS,
  type DrawColorName,
  type MediaAnalysisPayload,
  type OverlaySlots,
} from "./app-shared";
import { type TaskDoneReport } from "./tab-chains";
import {
  OV_BASE_CSS,
  scopeOvCss,
} from "./dock";
import {
  PlacedAvatar,
  placedAvatarSpec,
} from "./placed-avatar";
import { introBotHTML } from "./avatar-takeover";
import { invokeCapability as invokeHostCapability } from "./capability-bridge";
import { syncCapabilityElements } from "./capability-placement";

// ---- One open tab's overlay, mounted and running ----
// Every open tab renders one of these for as long as the tab
// exists — the displayed tab and the background tabs alike.
// Only the active tab's wrapper is visible (and carries the
// pinch transform, the ov-root id, and an enabled stylesheet);
// a background tab's wrapper is visibility:hidden and inert,
// so it cannot be seen, tapped, or tabbed into, but its DOM
// keeps its layout, its script closure keeps its state, and
// its timers keep firing: a countdown started in one tab
// keeps counting — and finishes, beep and all — while the
// user works in another. Switching tabs therefore never
// rebuilds a window or re-runs its script; the window the
// user comes back to is the very DOM they left, mid-count,
// mid-note, mid-game. The script re-runs only when its own
// tab's html/js slots change (an agent pass or code edit on
// the active tab), and its timers/listeners are cleaned up
// only then or when the tab closes. The CSS slot lives in the
// tab's own <style>, scoped to its root (scopeOvCss) and
// disabled while the tab is in the background, so a
// background window's styles can never leak onto the window
// on screen; a CSS-only edit still never rebuilds the DOM or
// restarts the script.
export function TabOverlay({
  tabId,
  slots,
  active,
  mirrored,
  windowIsIcon,
  pinching,
  thinking,
  registerRoot,
  registerView,
  buildTracks,
  buildBody,
  analyzeMedia,
  onError,
  onRunCleanup,
  onSayClick,
  onTaskDone,
  onArmChain,
  onDisarmChain,
  lookPhotos,
  capabilityLayer,
}: {
  tabId: string;
  slots: OverlaySlots;
  /** Saved look stills by captures id → image URL: the pictures
   *  this window's data-look-photo pieces hydrate from. */
  lookPhotos: ReadonlyMap<number, string>;
  active: boolean;
  mirrored: boolean;
  /** The active window pinched down to its dock icon: the
   *  window leaves the stage, its icon card stands for it. */
  windowIsIcon: boolean;
  pinching: boolean;
  thinking: boolean;
  registerRoot: (tabId: string, el: HTMLDivElement | null) => void;
  registerView: (el: HTMLDivElement | null) => void;
  buildTracks: () => Array<{
    id: number;
    num: number;
    label: string | null;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
  buildBody: () => unknown;
  analyzeMedia: (payload: MediaAnalysisPayload) => Promise<unknown>;
  onError: (tabId: string, message: string | null) => void;
  onRunCleanup: (root: HTMLDivElement) => void;
  onSayClick: (ev: ReactMouseEvent<HTMLDivElement>) => void;
  /** A tab reporting its little task complete (the autonomous
   *  chain's trigger — see TabChain). */
  onTaskDone: (tabId: string, report: TaskDoneReport) => void;
  /** A tab arming / withdrawing its own chain by hand (the
   *  Timer card's "When done → Notes + proof" toggle). */
  onArmChain: (tabId: string, sourceAppId: string, targetAppId: string) => void;
  onDisarmChain: (tabId: string, sourceAppId: string) => void;
  /** Host-rendered canvas-surface capability controls: above the HTML
   *  creation, clipped to the canvas bounds, in canvas coordinates, and
   *  moving/hiding with the canvas's transform and visibility. */
  capabilityLayer?: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  // Avatars placed on this tab's canvas as pieces: the runner
  // finds each avatar placeholder in the HTML slot and records
  // it here; the render below portals a PlacedAvatar into each
  // placeholder, so the piece runs the state-machine runtime
  // live, inside the overlay — in the background too, unseen.
  const [avatarMounts, setAvatarMounts] = useState<
    Array<{ key: number; el: HTMLElement; spec: AvatarSpec }>
  >([]);

  useEffect(() => {
    registerRoot(tabId, rootRef.current);
    return () => registerRoot(tabId, null);
  }, [tabId, registerRoot]);

  // The displayed tab's wrapper is THE pinch-view wrapper: the
  // gesture code writes its transform there. Registering on
  // activation hands the current pinch view to the incoming
  // window exactly as the single overlay used to inherit it.
  useEffect(() => {
    if (active) registerView(viewRef.current);
  }, [active, registerView]);

  // Leaving a tab drops any focus inside it (a half-typed note
  // keeps its text; the keyboard does not stay up over the
  // window that took the stage).
  useEffect(() => {
    if (active) return;
    const ae = document.activeElement;
    if (ae instanceof HTMLElement && rootRef.current?.contains(ae)) {
      ae.blur();
    }
  }, [active]);

  // The CSS slot, scoped to this tab's root and enabled only
  // while the tab is displayed. Toggling `active` flips the
  // sheet without rewriting it, so coming forward never
  // restarts the window — only its styles switch back on.
  useEffect(() => {
    const styleEl = styleRef.current;
    if (!styleEl) return;
    const text = scopeOvCss(`${OV_BASE_CSS}\n${slots.css}`, tabId);
    if (styleEl.textContent !== text) styleEl.textContent = text;
    if (styleEl.sheet) styleEl.sheet.disabled = !active;
  }, [slots.css, active, tabId]);

  // The HTML + JS slots: the markup is the root's innerHTML,
  // the script runs against that real DOM. Keyed on this tab's
  // own html/js only — a tab switch changes neither, so the
  // script (and every timer it set) rides straight through.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.innerHTML = slots.html;
    // Avatar placeholders: an element the agent marked as an
    // avatar becomes one, live, as a canvas piece. Two marks:
    // `data-avatar` (any form, with data-avatar-color /
    // data-avatar-mood / data-avatar-machine companions) and
    // the older `data-intro-bot`. A placeholder carrying a
    // programmed machine — and every `data-avatar` placeholder
    // — is mounted as a React PlacedAvatar (recorded here, the
    // portals render below), so it runs the state-machine
    // runtime exactly like a takeover avatar. A data-intro-bot
    // placeholder WITHOUT a machine keeps the original static
    // hydration: introBotHTML fills it with the robot itself,
    // awake and bobbing (see introBotHTML). Either way it
    // happens here, before the JS slot runs, so the script can
    // find and move the piece like any other, and so the
    // composite snapshot the agent sees shows the avatar, not
    // an empty box.
    const mounts: Array<{ key: number; el: HTMLElement; spec: AvatarSpec }> =
      [];
    root
      .querySelectorAll<HTMLElement>("[data-avatar], [data-intro-bot]")
      .forEach((el) => {
        const spec = placedAvatarSpec(el);
        if (spec && (el.hasAttribute("data-avatar") || spec.machine)) {
          mounts.push({ key: mounts.length + 1, el, spec });
          return;
        }
        if (el.hasAttribute("data-intro-bot")) {
          const name = el.getAttribute("data-intro-bot") as DrawColorName | null;
          const hex = (name && DRAW_COLORS[name]) || DRAW_COLORS.green;
          el.innerHTML = introBotHTML(hex);
        }
      });
    setAvatarMounts(mounts);
    const cleanups: Array<() => void> = [];
    const api = {
      root,
      // Live scene data, in the same 0-1000 frame grid the
      // agent's passes use (divide by 10 for CSS percentages).
      // `label` is normalized to null here (the pass payload
      // omits it when the detector doesn't know the thing), so
      // scripts can rely on the key always being present.
      tracks: () => buildTracks(),
      body: () => buildBody(),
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
      // Media analysis: the Media library app calls this with
      // the stills it grabbed from the user's opened file (plus
      // their question, if any) and gets the analysis back as a
      // promise. Analysis happens only when the app calls it —
      // i.e. only when the user asked.
      analyzeMedia: (payload: MediaAnalysisPayload) =>
        analyzeMedia(payload),
      // Per-card audio for scripts: speak any text aloud in the
      // app's voice — for a button that reads a LIVE value (a
      // score, a countdown's remaining seconds). A card that
      // only reads its own fixed words needs no script at all:
      // a [data-say] button in the html slot is wired by the
      // root's click delegation. (The step guides' sayBtn
      // speaks this way.) A background tab speaking is the
      // point of background running: a timer that finishes
      // behind another window can say so.
      speak: (text: unknown) => {
        speakVoice(String(text ?? ""));
      },
      stopSpeak: () => stopVoice(),
      // Invoke a registered host capability from a slot script (the same
      // bridge a [data-capability] button uses). Validated by the host.
      invokeCapability: (id: unknown, params?: unknown) => {
        const capabilityId = typeof id === "string" ? id.trim() : "";
        if (!capabilityId) {
          return Promise.resolve({
            ok: false as const,
            error: {
              code: "invalid-params" as const,
              message: "capabilityId is required.",
            },
          });
        }
        const p =
          params && typeof params === "object" && !Array.isArray(params)
            ? (params as Record<string, unknown>)
            : {};
        return invokeHostCapability(capabilityId, p, { caller: "canvas" });
      },
      // Autonomous tab chains: a tab whose little task just
      // completed reports it here, with the result facts. The
      // host holds the delegation registry — if a chain was
      // delegated to this tab, the host minimizes it into the
      // strip and hands the result to the next tab; with no
      // chain delegated, the report is a no-op and the tab
      // simply finished, as tabs always have.
      taskDone: (report: TaskDoneReport) => {
        if (report && typeof report.appId === "string") {
          onTaskDone(tabId, report);
        }
      },
      // Arming a chain from inside the tab (the Timer card's
      // toggle): the host registers the delegation so the
      // finish above can find it.
      armChain: (a: { sourceAppId?: string; targetAppId?: string }) => {
        if (a?.sourceAppId && a?.targetAppId) {
          onArmChain(tabId, a.sourceAppId, a.targetAppId);
        }
      },
      disarmChain: (a: { sourceAppId?: string }) => {
        if (a?.sourceAppId) onDisarmChain(tabId, a.sourceAppId);
      },
      // A script that throws reports here instead of failing
      // silently; the deck's code panel shows the message for
      // whichever tab is displayed.
      __fail: (e: unknown) => {
        onError(tabId, e instanceof Error ? e.message : String(e));
      },
    };
    // The script runs as a classic script element in page
    // scope, wrapped in an IIFE that hands it `root` and
    // `api` (staged on a per-tab window slot, so two tabs'
    // scripts can never be handed each other's root) and
    // catches its errors.
    const stageKey = `__ov_${tabId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const stage = window as unknown as Record<
      string,
      { root: HTMLDivElement; api: typeof api; started: boolean }
    >;
    stage[stageKey] = { root, api, started: false };
    onError(tabId, null);
    const scriptEl = document.createElement("script");
    scriptEl.textContent = `(function (root, api) { window.${stageKey}.started = true; try {\n${slots.js}\n} catch (e) { api.__fail(e); } })(window.${stageKey}.root, window.${stageKey}.api);`;
    document.body.appendChild(scriptEl);
    scriptEl.remove();
    // A script with a syntax error never executes at all — not
    // even the wrapper's first line — so `started` staying false
    // means the whole slot was dead on arrival: no handlers
    // bound, every button on the piece inert, and the try/catch
    // powerless (it can only catch errors in code that runs).
    // Say so in the code panel instead of leaving dead controls
    // with no explanation.
    if (!stage[stageKey]?.started && slots.js.trim()) {
      onError(
        tabId,
        "the script never ran — it has a syntax error (a missing or extra bracket is the usual cause), so none of its buttons respond. Ask me to fix the script and I'll repair it.",
      );
    }
    // Hydrate authored capability buttons after the HTML and script settle.
    syncCapabilityElements(root);
    return () => {
      // The placeholders are about to be wiped with the root's
      // innerHTML (or the tab is closing); their PlacedAvatar
      // portals go with them. The parent drops the speaking
      // marker if it was riding an element in this root.
      onRunCleanup(root);
      setAvatarMounts([]);
      for (const c of cleanups) {
        try {
          c();
        } catch {
          // A cleanup that throws must not stop the others.
        }
      }
    };
  }, [
    slots.html,
    slots.js,
    tabId,
    buildTracks,
    buildBody,
    analyzeMedia,
    onError,
    onRunCleanup,
    onTaskDone,
    onArmChain,
    onDisarmChain,
  ]);

  // Keep authored [data-capability] buttons in step whenever the host
  // re-renders (menu row, placement, agent event, or save rollback).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    syncCapabilityElements(root);
  });

  // Look photos (declared after the slot runner so it runs on
  // the fresh markup): a window may carry a photograph the robot took
  // on a look, written into the HTML slot by reference —
  // <img data-look-photo="12">, the captures id, no src. The app
  // hydrates the picture from captures storage here, the same
  // way it hydrates an avatar placeholder, so the window docks
  // and restores with its photograph and the slots never carry
  // image bytes. Runs whenever the markup or the photo map
  // changes (a still saved a moment ago resolves the piece the
  // look pass just built; a dock restore resolves once captures
  // load). A piece whose still is gone (deleted from Saved)
  // hides itself instead of standing as a broken image; its alt
  // text stays in the markup for the agent to read.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root
      .querySelectorAll<HTMLImageElement>("img[data-look-photo]")
      .forEach((img) => {
        const id = Number(img.getAttribute("data-look-photo"));
        const url = Number.isFinite(id) ? lookPhotos.get(id) : undefined;
        if (url) {
          if (img.getAttribute("src") !== url) img.setAttribute("src", url);
          img.style.removeProperty("display");
        } else if (!img.getAttribute("src")) {
          img.style.display = "none";
        }
      });
  }, [slots.html, lookPhotos]);

  return (
    <>
      <div
        ref={viewRef}
        className="absolute inset-0 z-[15]"
        inert={!active}
        style={{
          transformOrigin: "0 0",
          willChange: active ? "transform" : undefined,
          pointerEvents: "none",
          // Background tabs and the pinched-to-icon active
          // window are visibility:hidden — nothing paints and
          // nothing is hit-testable, but layout, DOM state,
          // and every timer keep running underneath.
          visibility:
            !active || windowIsIcon ? "hidden" : undefined,
        }}
      >
        <style ref={styleRef} />
        <div
          ref={rootRef}
          id={active ? "ov-root" : undefined}
          data-ov-root={tabId}
          className={`absolute inset-0 overflow-hidden${mirrored ? " ov-mirrored" : ""}`}
          style={{
            pointerEvents: "none",
            transform: mirrored ? "scaleX(-1)" : undefined,
          }}
          onPointerDown={(ev) => {
            // Taps on real controls inside the overlay (a
            // notepad, a poke button) belong to the overlay,
            // not to the stage's tap-to-select.
            if (
              (ev.target as HTMLElement).closest(
                "button, input, textarea, select, a, [data-touch]",
              )
            ) {
              ev.stopPropagation();
            }
          }}
          onClick={onSayClick}
        />
        {capabilityLayer ? (
          <div
            data-canvas-capability-layer
            onClick={onSayClick}
            className="absolute inset-0 z-[1] overflow-hidden"
            style={{ pointerEvents: "none" }}
          >
            {capabilityLayer}
          </div>
        ) : null}
      </div>
      {/* Placed avatars: a PlacedAvatar portal per avatar
          placeholder the runner found in this tab's HTML slot,
          rendered INTO the placeholder element itself — so the
          piece lives in the overlay DOM (the JS slot can move
          it, the snapshot composites it) while React runs its
          state machine, background tabs included. */}
      {avatarMounts.map((m) =>
        createPortal(
          <PlacedAvatar
            spec={m.spec}
            pinching={pinching}
            thinking={thinking}
          />,
          m.el,
          m.key,
        ),
      )}
    </>
  );
}
