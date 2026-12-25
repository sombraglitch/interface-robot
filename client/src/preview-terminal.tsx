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

type PreviewStatus = "connecting" | "live" | "exited" | "gone" | "refused";

export function TerminalPreviewCard({
  sessionId,
  title,
  cols,
  rows,
  onClose,
  onExpand,
}: {
  sessionId: string | null;
  title: string;
  /** The session's own PTY size — the preview renders at it without
   *  sending resize frames (which would resize the shared PTY). */
  cols?: number;
  rows?: number;
  onClose: () => void;
  onExpand: () => void;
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
    <div
      data-preview-card="terminal"
      className="fixed bottom-14 left-[7.5rem] z-[36] w-[min(320px,72vw)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--text)]">
          {title}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-[var(--dim)]">
          {statusText}
        </span>
        <button
          type="button"
          aria-label="Expand the terminal preview"
          onClick={onExpand}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--accent)]"
        >
          ⤢
        </button>
        <button
          type="button"
          aria-label="Close the terminal preview"
          onClick={onClose}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      <button
        type="button"
        aria-label="Expand the terminal preview to the full window"
        onClick={onExpand}
        className="block h-36 w-full overflow-hidden px-3 py-2 text-left"
      >
        <pre className="h-full overflow-hidden whitespace-pre-wrap break-all font-mono text-[10px] leading-tight text-[var(--text)]">
          {sessionId
            ? text || "…"
            : "No terminal session yet — tap to open the terminal."}
        </pre>
      </button>
    </div>
  );
}
