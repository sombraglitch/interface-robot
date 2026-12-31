// The terminal preview card: a small live view beside the orb into an
// existing terminal session — a second socket attach to the same
// session (the host replays scrollback on attach, then streams live),
// rendered as a bounded plain-text tail. It is a VIEW, not a second
// owner: it never sends resize or input frames (the real window owns
// the PTY size and the typing), and expanding hands off to the real
// terminal window via the existing terminal.show seam. Closing just
// detaches this socket; the session keeps running.
import { useEffect, useRef, useState } from "react";
import { SIDECAR } from "./cartridge-mount";
import { TerminalScreen } from "./preview-text";
import { PreviewShell } from "./preview-shell";
import type { PreviewCommandId } from "./preview-commands";
import type { PreviewSpot } from "./preview-drag";
import type { PreviewShellDeclaration } from "./preview-piece";

type PreviewStatus = "connecting" | "live" | "exited" | "gone" | "refused";

export function TerminalPreviewCard({
  sessionId,
  title,
  cols,
  rows,
  spot,
  declaration,
  onSpotChange,
  onCommand,
}: {
  sessionId: string | null;
  title: string;
  /** The session's own PTY size — the preview renders at it without
   *  sending resize frames (which would resize the shared PTY). */
  cols?: number;
  rows?: number;
  /** Persisted spot (left/top percents) from the chip arrangement;
   *  null = the default anchor beside the orb. */
  spot?: PreviewSpot | null;
  /** UI Manager host-primitive declaration (kind + tokens only). */
  declaration?: PreviewShellDeclaration;
  /** Called on drag end with the new persisted spot. */
  onSpotChange?: (spot: PreviewSpot) => void;
  /** Runs a preview command by id (close / fullscreen / move). */
  onCommand: (id: PreviewCommandId, value?: string) => void;
}) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<PreviewStatus>("connecting");
  const decoderRef = useRef(new TextDecoder());
  const screenRef = useRef(new TerminalScreen(cols ?? 80, rows ?? 24));
  useEffect(() => {
    if (!sessionId) {
      setStatus("gone");
      return;
    }
    let disposed = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;
    decoderRef.current = new TextDecoder();
    screenRef.current = new TerminalScreen(cols ?? 80, rows ?? 24);
    setText("");

    const schedule = () => {
      if (disposed) return;
      const backoff = Math.min(8000, 500 * 2 ** attempt) + Math.random() * 250;
      attempt += 1;
      retryTimer = window.setTimeout(connect, backoff);
    };
    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(
        `${SIDECAR.replace(/^http/, "ws")}/terminal/${encodeURIComponent(sessionId)}`,
      );
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        attempt = 0;
        pingTimer = window.setInterval(() => {
          try {
            ws?.send(JSON.stringify({ type: "ping" }));
          } catch {}
        }, 25_000);
      };
      ws.onmessage = (ev: MessageEvent) => {
        if (typeof ev.data === "string") {
          let msg: { type?: string; state?: string };
          try {
            msg = JSON.parse(ev.data) as typeof msg;
          } catch {
            return;
          }
          if (msg.type === "replay-start") {
            screenRef.current.reset();
            setText("");
          } else if (msg.type === "replay-end") {
            setStatus("live");
          } else if (msg.type === "state" && msg.state === "exited") {
            setStatus("exited");
          }
          return;
        }
        if (ev.data instanceof ArrayBuffer) {
          const decoded = decoderRef.current.decode(
            new Uint8Array(ev.data),
            { stream: true },
          );
          if (decoded) {
            screenRef.current.feed(decoded);
            setText(screenRef.current.renderTail(14));
          }
        }
      };
      ws.onclose = (ev: CloseEvent) => {
        if (pingTimer != null) window.clearInterval(pingTimer);
        pingTimer = null;
        ws = null;
        if (disposed) return;
        // Refused/gone are final for a preview (the real window owns
        // relaunch retries); anything else reconnects with backoff.
        if (ev.code === 4403) setStatus("refused");
        else if (ev.code === 4404) setStatus("gone");
        else schedule();
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {}
      };
    };
    connect();
    return () => {
      disposed = true;
      if (pingTimer != null) window.clearInterval(pingTimer);
      if (retryTimer != null) window.clearTimeout(retryTimer);
      try {
        ws?.close();
      } catch {}
    };
  }, [sessionId, cols, rows]);

  const statusText =
    status === "live"
      ? "● live"
      : status === "connecting"
        ? "connecting…"
        : status === "exited"
          ? "session exited"
          : status === "refused"
            ? "refused"
            : "session gone";

  return (
    <PreviewShell
      kind="terminal"
      title={title}
      statusText={statusText}
      spot={spot}
      accent={declaration?.accent}
      size={declaration?.size}
      zone={declaration?.zone}
      onSpotChange={onSpotChange}
      onCommand={onCommand}
    >
      <pre className="h-full overflow-hidden whitespace-pre-wrap break-all font-mono text-[10px] leading-tight text-[var(--text)]">
        {sessionId
          ? text || "…"
          : "No terminal session yet — tap to open the terminal."}
      </pre>
    </PreviewShell>
  );
}
