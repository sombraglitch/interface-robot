// Detached avatar app (roadmap Phase 4): the robot's avatar as its own
// document/piece, like the canvas and terminal apps. It mounts the same
// perch robot the stage uses (IntroIdleBot) and nothing else of the
// robot's canvas, dock or chat state, so swapping it never touches the
// brain, canvas, or cartridges. Two modes, like the canvas app: solid
// (main) or a transparent overlay whose layer passes touches through
// except the app's own controls.
//
// Bridged, not brainy: the one brain lives in the main app. This app's
// mic sends what it hears through the sidecar's avatar bridge
// (WS /api/avatar-bridge), and the directives the main app publishes
// come back the same way: thinking, the in-place intro performance, and
// reactions. One robot, its face in another window. Reactions are
// preserved: the robot's physical reactions run from its own machine
// untouched, and the chip's react button feeds the same AvatarReaction
// channel the camera-noticing reactions use.
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { IntroIdleBot, type AvatarReaction } from "./intro-idle";
import { AvatarTakeover } from "./avatar-takeover";
import { SIDECAR } from "./cartridge-mount";
import type { AvatarStateDef } from "./avatar";
import { getSRCtor, type SpeechRecognitionLike } from "./voice-input";
import { stopVoice, voiceBus } from "./voice";
import "./host.css";
import "./theme.css";

type Mode = "solid" | "overlay";

type Perform = {
  spec: NonNullable<Parameters<typeof IntroIdleBot>[0]["perform"]>["spec"];
  line: string;
  drift: boolean;
  onDone: () => void;
};

type Spec = Perform["spec"];

/** One directive the main app publishes for its avatar surfaces: the
 *  whole avatar state as JSON, verbatim (spec, line, mode, channels). */
type Directive = {
  type: "directive";
  thinking: boolean;
  avatarShow: {
    spec: Spec;
    line: string;
    mode?: "stay" | "drift" | "stage";
    intro?: boolean;
  } | null;
  closingShow: { spec: Spec; line: string } | null;
  lookHostShow: { spec: Spec; line: string } | null;
  reaction: {
    line: string;
    face: string;
    name: string | null;
    center: { x: number; y: number };
    phase: "noticed" | "named";
    naming: boolean;
  } | null;
};

/** A takeover on screen (a stage intro or a plain reply avatar), with a
 *  key so a local dismiss sticks until the main app changes it. */
type Takeover = { spec: Spec; line: string; intro: boolean; key: string };

const MODE_KEY = "interface-robot.avatar-app.mode";
const BRIDGE_URL = `${SIDECAR.replace(/^http/, "ws")}/api/avatar-bridge`;

function loadMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "overlay"
      ? "overlay"
      : "solid";
  } catch {
    return "solid";
  }
}

// Canned reactions for the chip's react button: the same bubble/face
// channel the camera-noticing reactions use, with no camera here.
const REACTIONS: { face: AvatarStateDef["face"]; line: string }[] = [
  { face: "happy", line: "Hi! I live in my own window now." },
  { face: "curious", line: "What's over there?" },
  { face: "silly", line: "Boop." },
  { face: "proud", line: "Look at me, floating free." },
  { face: "excited", line: "Ooh!" },
  { face: "calm", line: "All quiet." },
  { face: "sleepy", line: "Wake me when it's interesting…" },
  { face: "dancing", line: "Little dance break." },
];

const FACES = new Set<string>([
  "happy", "excited", "silly", "proud", "sleepy", "calm", "curious",
  "idle", "dancing", "dizzy", "angry", "thinking",
]);

/** The detached avatar surface. Standalone (its own document) by
 *  default; embedded on the robot page — mounted once, toggled
 *  show/hide by the ☺ chip — it skips the document-background
 *  restyle and its × hides the surface via onClose instead of
 *  closing a window that was never opened. */
export function AvatarApp({
  embedded = false,
  onClose,
  muted = false,
  onUnmute,
}: {
  embedded?: boolean;
  onClose?: () => void;
  /** Embedded mute (the robot page's ☺ chip): bubble lines are
   *  blanked while muted, and a poke unmutes via onUnmute. */
  muted?: boolean;
  onUnmute?: () => void;
} = {}) {
  const [mode, setMode] = useState<Mode>(loadMode);
  const [reaction, setReaction] = useState<AvatarReaction | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [thinking, setThinking] = useState(false);
  const [perform, setPerform] = useState<Perform | null>(null);
  const [takeover, setTakeover] = useState<Takeover | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [bridgeLive, setBridgeLive] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const micLeaseRef = useRef<(() => void) | null>(null);
  const bridgeRef = useRef<WebSocket | null>(null);
  const reactionSeq = useRef(0);
  // True while the reaction on screen came from a directive, so a
  // directive carrying none may clear it (a local canned one is left
  // to its own timer).
  const bridgeReactionRef = useRef(false);

  const localReaction = useCallback(
    (line: string, face: AvatarStateDef["face"]) => {
      reactionSeq.current += 1;
      bridgeReactionRef.current = false;
      setReaction({
        id: reactionSeq.current,
        line,
        face,
        name: null,
        center: { x: 0.2 + Math.random() * 0.6, y: 0.2 + Math.random() * 0.5 },
        phase: "named",
        naming: false,
      });
    },
    [],
  );

  // ---- the bridge (the sidecar relays it to the main app) ----
  useEffect(() => {
    let closed = false;
    let retry: number | undefined;
    let ws: WebSocket | null = null;
    // The robot page's own originals are retired — completion of a
    // perform/takeover is reported back over the bridge so the App
    // clears its show state (and flushes held reveals) exactly as
    // its local onDone used to.
    const notifyDone = (kind: string) => {
      try {
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: "perform-done", kind }));
        }
      } catch {}
    };
    const connect = () => {
      try {
        ws = new WebSocket(BRIDGE_URL);
        bridgeRef.current = ws;
        ws.onopen = () => !closed && setBridgeLive(true);
        ws.onmessage = (ev) => {
          let msg: Directive;
          try {
            msg = JSON.parse(String(ev.data)) as Directive;
          } catch {
            return;
          }
          if (msg.type !== "directive") return;
          setThinking(msg.thinking === true);
          // Exactly the stage's own split: a stay/drift intro performs
          // in place on the perch robot; anything else with an avatar
          // takes the stage as a takeover (travel to the middle, the
          // spec's form and color, its machine, dodge and all).
          const show = msg.avatarShow;
          const inPlace =
            show != null &&
            show.intro === true &&
            (show.mode === "stay" || show.mode === "drift");
          setTakeover(
            show && !inPlace
              ? {
                  spec: show.spec,
                  line: show.line,
                  intro: show.intro === true,
                  key: `${show.line}\u0000${JSON.stringify(show.spec)}`,
                }
              : null,
          );
          setPerform(
            inPlace && show
              ? {
                  spec: show.spec,
                  line: show.line,
                  drift: show.mode === "drift",
                  onDone: () => {
                    notifyDone("intro");
                    setPerform(null);
                  },
                }
              : msg.closingShow
                ? {
                    spec: msg.closingShow.spec,
                    line: msg.closingShow.line,
                    drift: false,
                    onDone: () => {
                      notifyDone("closing");
                      setPerform(null);
                    },
                  }
                : msg.lookHostShow
                  ? {
                      spec: msg.lookHostShow.spec,
                      line: msg.lookHostShow.line,
                      drift: false,
                      onDone: () => {
                        notifyDone("look");
                        setPerform(null);
                      },
                    }
                  : null,
          );
          if (msg.reaction) {
            reactionSeq.current += 1;
            bridgeReactionRef.current = true;
            setReaction({
              id: reactionSeq.current,
              line: msg.reaction.line,
              face: (FACES.has(msg.reaction.face)
                ? msg.reaction.face
                : "happy") as AvatarStateDef["face"],
              name: msg.reaction.name,
              center: msg.reaction.center ?? { x: 0.5, y: 0.5 },
              phase: msg.reaction.phase === "noticed" ? "noticed" : "named",
              naming: msg.reaction.naming === true,
            });
          } else if (bridgeReactionRef.current) {
            bridgeReactionRef.current = false;
            setReaction(null);
          }
        };
        ws.onclose = () => {
          bridgeRef.current = null;
          if (!closed) setBridgeLive(false);
          if (!closed) retry = window.setTimeout(connect, 3000);
        };
        ws.onerror = () => ws?.close();
      } catch {
        retry = window.setTimeout(connect, 3000);
      }
    };
    connect();
    return () => {
      closed = true;
      if (retry) window.clearTimeout(retry);
      try {
        ws?.close();
      } catch {}
      bridgeRef.current = null;
    };
  }, []);

  // A reaction holds a beat, then the robot is itself again.
  useEffect(() => {
    if (!reaction) return;
    const t = window.setTimeout(() => setReaction(null), 6000);
    return () => window.clearTimeout(t);
  }, [reaction]);

  const send = useCallback((message: unknown) => {
    const ws = bridgeRef.current;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }, []);

  // Tap to talk, exactly like the stage: first tap starts the mic (the
  // listening look, the rings, the bubble), next tap stops. The heard
  // words go over the bridge to the main app's one brain. A browser
  // without speech recognition answers the tap with a wave instead
  // (the figure fires its tap trigger when this returns false).
  const toggleMic = (): boolean => {
    if (listening) {
      micLeaseRef.current?.();
      micLeaseRef.current = null;
      const rec = recRef.current;
      recRef.current = null;
      rec?.stop();
      setListening(false);
      setInterim("");
      return false;
    }
    if (muted) {
      // Poked while muted: unmute — the tap is spent on that
      // (no wave, no mic start until the next poke).
      onUnmute?.();
      return true;
    }
    const Ctor = getSRCtor();
    if (!Ctor) {
      localReaction("Voice input isn't supported in this browser.", "silly");
      return false;
    }
    try {
      const rec = new Ctor();
      rec.lang = "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (e) => {
        if (recRef.current !== rec) return;
        let said = "";
        let heardFinal = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const alt = r?.[0];
          if (!r || !alt) continue;
          if (r.isFinal) heardFinal += alt.transcript;
          else said += alt.transcript;
        }
        if (heardFinal.trim()) {
          const text = heardFinal.trim();
          setInterim("");
          if (!send({ type: "transcript", text })) {
            localReaction(
              "I heard you, but the robot isn't connected right now.",
              "silly",
            );
          }
        } else if (said) {
          setInterim(said);
        }
      };
      rec.onerror = () => {
        if (recRef.current !== rec) return;
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recRef.current = null;
        setListening(false);
        setInterim("");
      };
      rec.onend = () => {
        if (recRef.current !== rec) return;
        micLeaseRef.current?.();
        micLeaseRef.current = null;
        recRef.current = null;
        setListening(false);
        setInterim("");
      };
      recRef.current = rec;
      // One listener across documents: claiming stops any mic in another
      // window of this browser profile.
      micLeaseRef.current?.();
      micLeaseRef.current = voiceBus.claim("listening", () => {
        const cur = recRef.current;
        recRef.current = null;
        try {
          cur?.stop();
        } catch {}
        setListening(false);
        setInterim("");
        stopVoice();
      });
      stopVoice(); // barge-in: never transcribe my own voice
      rec.start();
      setListening(true);
      return true;
    } catch {
      micLeaseRef.current?.();
      micLeaseRef.current = null;
      recRef.current = null;
      setListening(false);
      return false;
    }
  };

  // Leaving (or hot reload) stops the mic and any speech.
  useEffect(() => {
    return () => {
      micLeaseRef.current?.();
      micLeaseRef.current = null;
      try {
        recRef.current?.stop();
      } catch {}
      recRef.current = null;
      stopVoice();
    };
  }, []);

  // The takeover the main app is showing, unless the user already tapped
  // this one away here (a local dismiss lasts until the directive changes).
  const shownTakeover =
    takeover && takeover.key !== dismissedKey ? takeover : null;

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {}
    if (embedded) return; // on the robot page: never restyle its document
    const bg = mode === "solid" ? "#050807" : "transparent";
    document.body.style.background = bg;
    document.documentElement.style.background = bg;
  }, [mode, embedded]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        // Embedded on the robot page the surface always passes
        // touches through except the avatar itself (its inner div
        // re-enables events) — legacy chips/controls stay usable
        // underneath, exactly like the main stage's own overlays.
        pointerEvents: embedded || mode === "overlay" ? "none" : "auto",
      }}
    >
      {/* The avatar itself stays interactive even in overlay mode: it is
          the app's own control, not the page underneath. */}
      <div style={{ pointerEvents: "auto" }}>
        <IntroIdleBot
          pinching={false}
          merged={shownTakeover != null}
          thinking={thinking}
          listening={listening}
          onTapToTalk={toggleMic}
          perform={perform && muted ? { ...perform, line: "" } : perform}
          reaction={reaction && muted ? { ...reaction, line: "" } : reaction}
          onDismissReaction={() => setReaction(null)}
        />
      </div>
      {shownTakeover ? (
        <AvatarTakeover
          spec={shownTakeover.spec}
          line={muted ? "" : shownTakeover.line}
          intro={shownTakeover.intro}
          pinching={false}
          thinking={thinking}
          onDone={() => {
            setDismissedKey(shownTakeover.key);
            try {
              if (bridgeRef.current?.readyState === 1) {
                bridgeRef.current.send(
                  JSON.stringify({ type: "takeover-done" }),
                );
              }
            } catch {}
          }}
        />
      ) : null}

      {interim ? (
        <p
          style={{
            position: "fixed",
            left: "50%",
            bottom: 56,
            transform: "translateX(-50%)",
            margin: 0,
            maxWidth: "70vw",
            color: "#eaffef",
            font: "12px ui-monospace, monospace",
            pointerEvents: "none",
          }}
        >
          “{interim}”
        </p>
      ) : null}

      {/* The little pill bar is the standalone page's own controls.
          Embedded on the robot page the stage chip is the one
          toggle/return — no second bar. */}
      {!embedded && (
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
        <span
          title={bridgeLive ? "Connected to the robot" : "Waiting for the robot"}
          style={{ color: bridgeLive ? "#3dff73" : "#8aa693", alignSelf: "center" }}
        >
          {bridgeLive ? "●" : "○"}
        </span>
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
          onClick={() => {
            const r = REACTIONS[Math.floor(Math.random() * REACTIONS.length)]!;
            localReaction(r.line, r.face);
          }}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
          title="Make the robot react"
        >
          react
        </button>
        <button
          type="button"
          onClick={() => (embedded ? onClose?.() : window.close())}
          aria-label={embedded ? "Close the avatar surface" : "Close the avatar app"}
          style={{ background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer", padding: 4 }}
        >
          ×
        </button>
      </div>
      )}
    </div>
  );
}

// Its own service worker (scope /avatar/), separate from the other apps'.
// Guarded to the avatar document itself: App.tsx also imports AvatarApp
// into the main app's bundle, and registering there would put a second
// worker on the main app's scope (workers claiming one page in turn =
// a controllerchange reload loop in Firefox).
if (
  "serviceWorker" in navigator &&
  document.querySelector("[data-avatar-app-root]")
) {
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
