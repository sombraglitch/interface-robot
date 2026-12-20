// Detached avatar app (roadmap Phase 4): the robot's avatar as its own
// document/piece, like the canvas and terminal apps. It mounts the same
// perch robot the stage uses (IntroIdleBot) and nothing else of the
// robot's state, so swapping it never touches the brain, canvas, or
// cartridges. Two modes, like the canvas app: solid (main) or a
// transparent overlay whose layer passes touches through except the
// app's own controls.
//
// Reactions are preserved: the robot's own physical reactions (drag,
// shake, poke frenzy) come from its machine untouched, and the camera-
// notice channel is fed here by taps and the chip's react button with
// the same AvatarReaction shape the stage gives it.
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { IntroIdleBot, type AvatarReaction } from "./intro-idle";
import type { AvatarStateDef } from "./avatar";
import "./host.css";
import "./theme.css";

type Mode = "solid" | "overlay";

const MODE_KEY = "interface-robot.avatar-app.mode";

function loadMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "overlay"
      ? "overlay"
      : "solid";
  } catch {
    return "solid";
  }
}

// What the robot reacts with here: the same bubble/face channel the
// camera-noticing reactions use on the stage, with no camera to notice
// for it (honestly: these are reactions to the user, not to a scene).
const REACTIONS: { face: AvatarStateDef["face"]; line: string }[] = [
  { face: "happy", line: "Hi! I live in my own window now." },
  { face: "curious", line: "What's over there?" },
  { face: "silly", line: "Boop." },
  { face: "proud", line: "Look at me, floating free." },
  { face: "excited", line: "Ooh, a poke!" },
  { face: "calm", line: "All quiet." },
  { face: "sleepy", line: "Wake me when it's interesting…" },
  { face: "dancing", line: "Little dance break." },
];

function AvatarApp() {
  const [mode, setMode] = useState<Mode>(loadMode);
  const [reaction, setReaction] = useState<AvatarReaction | null>(null);

  const react = useCallback(() => {
    setReaction((prev) => {
      const n = (prev?.id ?? 0) % REACTIONS.length;
      const r = REACTIONS[n]!;
      return {
        id: (prev?.id ?? 0) + 1,
        line: r.line,
        face: r.face,
        name: null,
        // Somewhere on the screen to turn toward.
        center: { x: 0.2 + Math.random() * 0.6, y: 0.2 + Math.random() * 0.5 },
        phase: "named",
        naming: false,
      };
    });
  }, []);

  // A reaction holds a beat, then the robot is itself again.
  useEffect(() => {
    if (!reaction) return;
    const t = window.setTimeout(() => setReaction(null), 6000);
    return () => window.clearTimeout(t);
  }, [reaction]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
    const bg = mode === "solid" ? "#050807" : "transparent";
    document.body.style.background = bg;
    document.documentElement.style.background = bg;
  }, [mode]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        pointerEvents: mode === "overlay" ? "none" : "auto",
      }}
    >
      {/* The avatar itself stays interactive even in overlay mode: it is
          the app's own control, not the page underneath. */}
      <div style={{ pointerEvents: "auto" }}>
        <IntroIdleBot
          pinching={false}
          merged={false}
          thinking={false}
          listening={false}
          onTapToTalk={() => {
            react();
            return false;
          }}
          reaction={reaction}
          onDismissReaction={() => setReaction(null)}
        />
      </div>
      <div
        style={{
          position: "fixed",
          left: 12,
          bottom: 12,
          zIndex: 50,
          display: "flex",
          gap: 6,
          padding: "6px 8px",
          borderRadius: 999,
          border: "1px solid #2b3a2e",
          background: "rgba(6,10,7,0.92)",
          color: "#eaffef",
          font: "11px ui-monospace, monospace",
          pointerEvents: "auto",
        }}
      >
        <span style={{ color: "#3dff73", alignSelf: "center" }}>●</span>
        <button
          type="button"
          onClick={() => setMode((m) => (m === "solid" ? "overlay" : "solid"))}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
          title="Switch between the solid main screen and the transparent pass-through overlay"
        >
          {mode === "solid" ? "overlay" : "solid"}
        </button>
        <button
          type="button"
          onClick={react}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
          title="Make the robot react"
        >
          react
        </button>
        <button
          type="button"
          onClick={() => window.close()}
          aria-label="Close the avatar app"
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
        >
          ×
        </button>
      </div>
    </div>
  );
}

// Its own service worker (scope /avatar/), separate from the other apps'.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const underAvatarPath = window.location.pathname.startsWith("/avatar");
    navigator.serviceWorker
      .register("/avatar-sw.js", {
        scope: underAvatarPath ? "/avatar/" : undefined,
      })
      .catch(() => {});
  });
}

const rootEl = document.querySelector<HTMLElement>("[data-avatar-app-root]");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <AvatarApp />
    </StrictMode>,
  );
}
