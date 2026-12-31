// The shared preview-card shell: chrome + corner-drag + persisted
// spot, used by the terminal, chat, and camera preview cards. The shell owns
// position state (session pixels while dragging, persisted percent
// spot on drop); each card supplies only its title/status and body
// content. Dragging is from the corner grip ONLY — header buttons
// and the body tap-to-expand are untouched by it. Pure drag math
// lives in preview-drag.ts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  previewCommandId,
  previewCommandMeta,
  type PreviewCommandId,
} from "./preview-commands";
import {
  dragPreviewPosition,
  PREVIEW_CARD_FALLBACK_HEIGHT,
  previewDefaultPosition,
  previewPositionFromSpot,
  previewSpotFromPosition,
  type PreviewKind,
  type PreviewPosition,
  type PreviewSpot,
} from "./preview-drag";
import {
  HOST_SLOT_CSS_VARS,
  type HostSlotAccent,
  type HostSlotSizeToken,
} from "./host-slot";
import {
  PREVIEW_SHELL_LABELS,
  previewCardWidthForSize,
  type PreviewPieceZone,
} from "./preview-piece";

export function PreviewShell({
  kind,
  title,
  statusText,
  spot,
  accent,
  size,
  zone,
  onSpotChange,
  onCommand,
  children,
}: {
  kind: PreviewKind;
  /** Optional override; otherwise the host resolves the label from `kind`. */
  title?: string;
  statusText: string;
  /** Persisted spot (left/top percents); null = default anchor. */
  spot?: PreviewSpot | null;
  accent?: HostSlotAccent;
  size?: HostSlotSizeToken;
  zone?: PreviewPieceZone;
  /** Called on drag end with the new persisted spot. */
  onSpotChange?: (spot: PreviewSpot) => void;
  /** Runs a preview command by its registry id (close / fullscreen / move). */
  onCommand: (id: PreviewCommandId, value?: string) => void;
  children: ReactNode;
}) {
  const resolvedTitle = title ?? PREVIEW_SHELL_LABELS[kind];
  const accentToken: HostSlotAccent = accent ?? "neutral";
  const sizeToken: HostSlotSizeToken = size ?? "md";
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

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Apply the persisted spot when it arrives (converted with the card's
  // measured size, clamped on screen); with no spot, place the card at
  // its kind's distinct, clamped default anchor. A new named spot (the
  // move command or another device's save) moves the open card; a drag's
  // own persisted spot matches what is already on screen. Clearing the
  // spot (the reset action) returns the open card to its default anchor.
  const appliedSpotRef = useRef<string | null>(null);
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    if (!spot) {
      appliedSpotRef.current = null;
      const next = previewDefaultPosition(
        kind,
        viewport.w,
        viewport.h,
        rect.width || previewCardWidthForSize(viewport.w, sizeToken),
        rect.height || PREVIEW_CARD_FALLBACK_HEIGHT,
      );
      setPos((prev) =>
        prev && prev.left === next.left && prev.top === next.top
          ? prev
          : next,
      );
      return;
    }
    const key = `${spot.x},${spot.y}`;
    if (appliedSpotRef.current === key) return;
    appliedSpotRef.current = key;
    const next = previewPositionFromSpot(
      spot,
      viewport.w,
      viewport.h,
      rect.width,
      rect.height,
    );
    setPos((prev) =>
      prev && prev.left === next.left && prev.top === next.top ? prev : next,
    );
  }, [spot, kind, sizeToken, viewport.w, viewport.h]);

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
      const finalSpot = previewSpotFromPosition(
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
      );
      appliedSpotRef.current = `${finalSpot.x},${finalSpot.y}`;
      onSpotChange?.(finalSpot);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const expandId = previewCommandId(kind, "fullscreen");
  const closeId = previewCommandId(kind, "close");
  const moveId = previewCommandId(kind, "move");
  const expandMeta = previewCommandMeta(expandId);
  const closeMeta = previewCommandMeta(closeId);
  const moveMeta = previewCommandMeta(moveId);
  const expandAria = expandMeta?.aria ?? `Expand the ${kind} preview`;
  const bodyAria = expandMeta?.bodyAria ?? expandAria;
  const closeAria = closeMeta?.aria ?? `Close the ${kind} preview`;
  const moveAria = moveMeta?.aria ?? `Move ${kind} preview`;

  return (
    <div
      ref={cardRef}
      data-preview-card={kind}
      data-preview-accent={accentToken}
      data-preview-size={sizeToken}
      data-preview-zone={zone ?? "home"}
      data-preview-label-source="host"
      style={{
        ...(pos ? { left: pos.left, top: pos.top, bottom: "auto" } : {}),
        width: previewCardWidthForSize(viewport.w, sizeToken),
        borderColor: HOST_SLOT_CSS_VARS[accentToken],
      }}
      className="fixed bottom-14 left-[7.5rem] z-[36] w-[min(320px,72vw)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--text)]">
          {resolvedTitle}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-[var(--dim)]">
          {statusText}
        </span>
        <button
          type="button"
          data-preview-command={expandId}
          aria-label={expandAria}
          onClick={() => onCommand(expandId)}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--accent)]"
        >
          ⤢
        </button>
        <button
          type="button"
          data-preview-command={closeId}
          aria-label={closeAria}
          onClick={() => onCommand(closeId)}
          className="shrink-0 rounded-full px-1.5 font-mono text-xs text-[var(--dim)]"
        >
          ×
        </button>
      </div>
      <button
        type="button"
        data-preview-command={expandId}
        aria-label={bodyAria}
        onClick={() => onCommand(expandId)}
        className="block h-36 w-full overflow-hidden px-3 py-2 text-left"
      >
        {children}
      </button>
      {/* Corner grab point: the ONLY drag surface — header buttons and
          the body tap-to-expand are untouched by dragging. Freeform drag
          saves the spot directly; named-spot moves run through the
          preview.<kind>.move registry command. */}
      <button
        type="button"
        data-preview-command={moveId}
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
