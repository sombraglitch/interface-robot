// The shared preview-card shell: chrome + corner-drag + persisted
// spot, used by the terminal and chat preview cards. The shell owns
// position state (session pixels while dragging, persisted percent
// spot on drop); each card supplies only its title/status and body
// content. Dragging is from the corner grip ONLY — header buttons
// and the body tap-to-expand are untouched by it. Pure drag math
// lives in preview-drag.ts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  dragPreviewPosition,
  previewPositionFromSpot,
  previewSpotFromPosition,
  type PreviewPosition,
  type PreviewSpot,
} from "./preview-drag";

export function PreviewShell({
  kind,
  title,
  statusText,
  expandAria,
  closeAria,
  bodyAria,
  moveAria,
  spot,
  onSpotChange,
  onClose,
  onExpand,
  children,
}: {
  kind: "terminal" | "chat" | "camera";
  title: string;
  statusText: string;
  expandAria: string;
  closeAria: string;
  bodyAria: string;
  moveAria: string;
  /** Persisted spot (left/top percents); null = default anchor. */
  spot?: PreviewSpot | null;
  /** Called on drag end with the new persisted spot. */
  onSpotChange?: (spot: PreviewSpot) => void;
  onClose: () => void;
  onExpand: () => void;
  children: ReactNode;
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
  // with the card's measured size, clamped on screen). A new spot that
  // arrives after the user has dragged this session does not move the
  // card again — the live drag wins until reopen. Clearing the spot
  // (the reset action) does return the open card to its default anchor.
  const appliedSpotRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cardRef.current) return;
    if (!spot) {
      appliedSpotRef.current = null;
      if (pos) setPos(null);
      return;
    }
    if (pos) return;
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
      // Persist the resting spot (percent form) — the chip-arrangement
      // doc owns it from here; this session keeps the pixel position.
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

  return (
    <div
      ref={cardRef}
      data-preview-card={kind}
      style={pos ? { left: pos.left, top: pos.top, bottom: "auto" } : undefined}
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
          aria-label={expandAria}
          onClick={onExpand}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--accent)]"
        >
          ⤢
        </button>
        <button
          type="button"
          aria-label={closeAria}
          onClick={onClose}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      <button
        type="button"
        aria-label={bodyAria}
        onClick={onExpand}
        className="block h-36 w-full overflow-hidden px-3 py-2 text-left"
      >
        {children}
      </button>
      {/* Corner grab point: the ONLY drag surface — header buttons and
          the body tap-to-expand are untouched by dragging. */}
      <button
        type="button"
        aria-label={moveAria}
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
