// The chat preview card: a small live read view beside the orb into
// the chat page's conversation (the same session-only entry list the
// chat page renders). It is a VIEW, not a second conversation: it
// sends nothing (the input bar belongs to the Interface Robot), and
// expanding hands off to the real chat page via chat.show. Dragging
// (corner grab point only) and spot persistence mirror the terminal
// preview card exactly — same helpers, same chip-arrangement doc.
import { useEffect, useRef, useState } from "react";
import {
  dragPreviewPosition,
  previewPositionFromSpot,
  previewSpotFromPosition,
  type PreviewPosition,
  type PreviewSpot,
} from "./preview-drag";

export interface ChatPreviewEntry {
  question: string;
  answer?: string;
  status: "pending" | "answered" | "failed";
  error?: string;
}

export function ChatPreviewCard({
  entries,
  spot,
  onSpotChange,
  onClose,
  onExpand,
}: {
  entries: readonly ChatPreviewEntry[];
  /** Persisted spot (left/top percents); null = default anchor. */
  spot?: PreviewSpot | null;
  /** Called on drag end with the new persisted spot. */
  onSpotChange?: (spot: PreviewSpot) => void;
  onClose: () => void;
  onExpand: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<PreviewPosition | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPos: PreviewPosition;
    cardW: number;
    cardH: number;
  } | null>(null);

  // Apply the persisted spot once when it first arrives (converted
  // with the card's measured size, clamped on screen).
  const appliedSpotRef = useRef<string | null>(null);
  useEffect(() => {
    if (!spot || pos || !cardRef.current) return;
    const key = `${spot.x},${spot.y}`;
    if (appliedSpotRef.current === key) return;
    appliedSpotRef.current = key;
    const rect = cardRef.current.getBoundingClientRect();
    setPos(
      previewPositionFromSpot(
        spot,
        window.innerWidth,
        window.innerHeight,
        rect.width,
        rect.height,
      ),
    );
  }, [spot, pos]);

  const onHandlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const card = cardRef.current;
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = card.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPos: pos ?? { left: rect.left, top: rect.top },
      cardW: rect.width,
      cardH: rect.height,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };
  const onHandlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setPos(
      dragPreviewPosition(
        drag.startPos,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        window.innerWidth,
        window.innerHeight,
        drag.cardW,
        drag.cardH,
      ),
    );
  };
  const endDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      onSpotChange?.(
        previewSpotFromPosition(
          dragPreviewPosition(
            drag.startPos,
            e.clientX - drag.startX,
            e.clientY - drag.startY,
            window.innerWidth,
            window.innerHeight,
            drag.cardW,
            drag.cardH,
          ),
          window.innerWidth,
          window.innerHeight,
        ),
      );
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const tail = entries.slice(-3);

  return (
    <div
      ref={cardRef}
      data-preview-card="chat"
      style={pos ? { left: pos.left, top: pos.top, bottom: "auto" } : undefined}
      className="fixed bottom-14 left-[7.5rem] z-[36] w-[min(320px,72vw)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--text)]">
          Chat
        </span>
        <span className="shrink-0 font-mono text-[10px] text-[var(--dim)]">
          {entries.length === 0
            ? "empty"
            : `${entries.length} exchange${entries.length === 1 ? "" : "s"}`}
        </span>
        <button
          type="button"
          aria-label="Expand the chat preview"
          onClick={onExpand}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--accent)]"
        >
          ⤢
        </button>
        <button
          type="button"
          aria-label="Close the chat preview"
          onClick={onClose}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      <button
        type="button"
        aria-label="Expand the chat preview to the chat page"
        onClick={onExpand}
        className="block h-36 w-full overflow-hidden px-3 py-2 text-left"
      >
        {tail.length === 0 ? (
          <p className="font-mono text-[10px] leading-tight text-[var(--dim)]">
            No conversation yet — tap to open chat.
          </p>
        ) : (
          <div className="flex h-full flex-col gap-1.5 overflow-hidden">
            {tail.map((entry, i) => (
              <div key={i} className="min-w-0">
                <p className="break-words text-[11px] leading-snug text-[var(--dim)]">
                  {entry.question}
                </p>
                <p className="break-words text-[11px] leading-snug text-[var(--text)]">
                  {entry.status === "answered"
                    ? (entry.answer ?? "")
                    : entry.status === "failed"
                      ? (entry.error ?? "Failed")
                      : "…"}
                </p>
              </div>
            ))}
          </div>
        )}
      </button>
      {/* Corner grab point: the ONLY drag surface — header buttons and
          the body tap-to-expand are untouched by dragging. */}
      <button
        type="button"
        aria-label="Move preview"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute right-1 bottom-1 z-10 flex h-6 w-6 cursor-grab touch-none items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] font-mono text-xs text-[var(--dim)] active:cursor-grabbing"
      >
        ⠿
      </button>
    </div>
  );
}
