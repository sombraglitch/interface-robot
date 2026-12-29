// Persistent overlay-widget layer: renders visible rows from the
// overlay_widgets ledger as App-root floating widgets. Fixed inset-0 z-[65],
// pointer-events-none on the layer (children pointer-events-auto), above the
// captures/history overlays and the menu (z-[60]), below the orb/avatar
// surface (z-[70]). Each widget gets a unique data-ov-root="widget-<id>" and
// never claims id="ov-root" (that id belongs to the active canvas tab).
//
// Authored slot scripts run through the shared slot-script runner with the
// base api only (no tracks/body/media/chains), and every authored
// [data-capability] button goes through the App's canvas-authored handler
// (caller "canvas" only). Host-written data-capability-active is the only
// source of button state; nothing here guesses local on/off.
//
// Positions are clamped so the whole widget (frame + fixed handle) stays
// inside the viewport at the current scale: dragged widgets clamp live, and
// a stored off-screen row renders rescued/clamped WITHOUT changing the row.
// The row only changes when the user actually drags (pointerup persists).

import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { OV_BASE_CSS, scopeOvCss } from "./dock";
import { syncCapabilityElements } from "./capability-dom";
import { createSlotApi, runSlotScript } from "./slot-script-runner";
import {
  clampWidgetPosition,
  dragWidgetPosition,
  parseWidgetSlots,
  WIDGET_BASE_WIDTH_CSS,
  WIDGET_DRAG_THRESHOLD_PX,
  WIDGET_HANDLE_SIZE,
  widgetScale,
  type OverlayWidgetRecord,
} from "./overlay-widget-math";

interface WidgetBox {
  width: number;
  height: number;
}
interface ViewportSize {
  width: number;
  height: number;
}

function measuredBox(
  boxes: Record<number, WidgetBox>,
  widget: OverlayWidgetRecord,
  viewport: ViewportSize,
): WidgetBox {
  const measured = boxes[widget.id];
  if (measured) return measured;
  // Pre-measure fallback (first paint only): known frame width at this
  // scale, conservative chrome height. ResizeObserver replaces it at once.
  const baseWidth = Math.min(viewport.width * 0.5, 220);
  return {
    width: baseWidth * widgetScale(widget.size),
    height: WIDGET_HANDLE_SIZE + 12,
  };
}

function OverlayWidgetView({
  widget,
  x,
  y,
  clamped,
  onSayClick,
  onError,
  onMeasure,
  onDragPointerDown,
  onDragPointerMove,
  onDragPointerEnd,
}: {
  widget: OverlayWidgetRecord;
  x: number;
  y: number;
  clamped: boolean;
  onSayClick: (ev: ReactMouseEvent<HTMLDivElement>) => void;
  onError: (message: string) => void;
  onMeasure: (id: number, box: WidgetBox) => void;
  onDragPointerDown: (
    e: React.PointerEvent<HTMLButtonElement>,
    widget: OverlayWidgetRecord,
  ) => void;
  onDragPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onDragPointerEnd: (
    e: React.PointerEvent<HTMLButtonElement>,
    cancelled: boolean,
  ) => void;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const slots = parseWidgetSlots(widget.slotsJson);
  const scopeId = `widget-${widget.id}`;
  // size is the whole-widget scale (44 = 1x, clamped 24-80 -> 0.55x-1.82x).
  // It scales the authored frame/content together; the drag handle below
  // stays a fixed WIDGET_HANDLE_SIZE touch target.
  const scale = widgetScale(widget.size);
  const accentColor = /^#[0-9a-fA-F]{3,8}$/.test(widget.color || "")
    ? widget.color
    : "#3dff73";

  // Report the frame's real rendered box so the host can clamp the whole
  // widget (including its handle) inside the viewport at this scale.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const report = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width > 0 && height > 0) onMeasure(widget.id, { width, height });
    };
    report();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(report);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [widget.id, onMeasure, scale, slots.html, slots.css]);

  // Scoped CSS: OV_BASE_CSS plus this widget's CSS, rewritten from
  // #ov-root to [data-ov-root="widget-<id>"] so widget styles can never
  // leak into the canvas (and vice versa). Never touches id="ov-root".
  useEffect(() => {
    const styleEl = styleRef.current;
    if (!styleEl) return;
    const text = scopeOvCss(`${OV_BASE_CSS}\n${slots.css}`, scopeId);
    if (styleEl.textContent !== text) styleEl.textContent = text;
  }, [slots.css, scopeId]);

  // HTML + JS slots through the shared slot runner.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.innerHTML = slots.html;
    const cleanups: Array<() => void> = [];
    const apiForSlot = createSlotApi({
      root,
      cleanups,
      onFail: (e) => {
        onError(
          `Overlay widget "${widget.name}" script error: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      },
    });
    const stageKey = `__ov_widget_${widget.id}`;
    const { started } = runSlotScript({
      root,
      js: slots.js,
      stageKey,
      api: apiForSlot as unknown as Record<string, unknown>,
    });
    if (!started && slots.js.trim()) {
      onError(
        `Overlay widget "${widget.name}" script never ran — it has a syntax error.`,
      );
    }
    // Host-written capability attributes land after the HTML and script settle.
    syncCapabilityElements(root);
    return () => {
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch {
          // one throwing cleanup must not stop the rest
        }
      }
    };
  }, [slots.html, slots.js, widget.id]);

  // Keep authored [data-capability] buttons in step whenever the host
  // re-renders (capability state changes, query refresh, drag commit).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    syncCapabilityElements(root);
  });

  return (
    <div
      ref={frameRef}
      data-overlay-widget={widget.id}
      data-capability-id={widget.capabilityId ?? undefined}
      data-widget-scale={scale}
      data-widget-position-clamped={clamped ? "true" : "false"}
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: `calc(${WIDGET_BASE_WIDTH_CSS} * ${scale})`,
      }}
      className="pointer-events-auto absolute flex flex-col gap-1"
    >
      <div
        className="pointer-events-auto flex w-full items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/90 px-2 py-1 shadow-lg backdrop-blur-sm"
        style={{ borderColor: accentColor }}
      >
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--dim)]">
          {widget.name}
        </span>
        <button
          type="button"
          data-widget-drag-handle={widget.id}
          aria-label={`Drag widget ${widget.name}`}
          onPointerDown={(e) => onDragPointerDown(e, widget)}
          onPointerMove={onDragPointerMove}
          onPointerUp={(e) => onDragPointerEnd(e, false)}
          onPointerCancel={(e) => onDragPointerEnd(e, true)}
          style={{
            width: WIDGET_HANDLE_SIZE,
            height: WIDGET_HANDLE_SIZE,
            borderColor: accentColor,
            color: accentColor,
          }}
          className="flex shrink-0 touch-none select-none items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] font-mono text-base active:cursor-grabbing cursor-grab"
        >
          ⠿
        </button>
      </div>
      {/* Authored content shell: fixed logical width, zoomed by the ledger's
          size scale. The root is width:100% so authored HTML/CSS fills the
          frame at phone width instead of shrink-wrapping. */}
      <div
        data-widget-content-shell={widget.id}
        className="pointer-events-auto relative"
        style={
          {
            width: WIDGET_BASE_WIDTH_CSS,
            zoom: scale,
          } as CSSProperties
        }
      >
        <div
          ref={rootRef}
          data-ov-root={scopeId}
          data-overlay-widget-root={widget.id}
          onClick={onSayClick}
          className="relative w-full"
          style={{ pointerEvents: "auto" }}
        />
      </div>
      <style ref={styleRef} />
    </div>
  );
}

export function OverlayWidgetLayer({
  onSayClick,
  onError,
}: {
  /** The App's authored-button handler (caller "canvas" only). */
  onSayClick: (ev: ReactMouseEvent<HTMLDivElement>) => void;
  onError: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const widgetsQuery = useQuery({
    queryKey: ["overlayWidgets"],
    queryFn: () => api.listOverlayWidgets({}),
    // Backup only: Robot passes invalidate this query immediately via
    // App's applyOverlayWidgetResult when a response carries widget ops.
    refetchInterval: 15_000,
  });
  const [livePos, setLivePos] = useState<
    Record<number, { x: number; y: number }>
  >({});
  const [widgetBoxes, setWidgetBoxes] = useState<Record<number, WidgetBox>>({});
  const [viewport, setViewport] = useState<ViewportSize>(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 390,
    height: typeof window !== "undefined" ? window.innerHeight : 844,
  }));
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const onMeasure = useCallback((id: number, box: WidgetBox) => {
    setWidgetBoxes((prev) => {
      const cur = prev[id];
      if (
        cur &&
        Math.abs(cur.width - box.width) < 0.5 &&
        Math.abs(cur.height - box.height) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [id]: box };
    });
  }, []);

  const widgets = widgetsQuery.data?.widgets ?? [];
  const storedPos = (widget: OverlayWidgetRecord) =>
    livePos[widget.id] ?? { x: widget.x, y: widget.y };
  const displayPos = (widget: OverlayWidgetRecord) =>
    clampWidgetPosition(
      storedPos(widget),
      measuredBox(widgetBoxes, widget, viewport),
      viewport,
    );

  const dragRef = useRef<{
    id: number;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    box: WidgetBox;
    moved: boolean;
    x: number;
    y: number;
  } | null>(null);

  const onDragPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    widget: OverlayWidgetRecord,
  ) => {
    if (dragRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const current = displayPos(widget);
    dragRef.current = {
      id: widget.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: current.x,
      originY: current.y,
      box: measuredBox(widgetBoxes, widget, viewportRef.current),
      moved: false,
      x: current.x,
      y: current.y,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // pointer capture is best-effort; move/up still bubble while pressed
    }
  };

  const onDragPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) <= WIDGET_DRAG_THRESHOLD_PX) {
      return;
    }
    drag.moved = true;
    const raw = dragWidgetPosition(
      { x: drag.originX, y: drag.originY },
      dx,
      dy,
      viewportRef.current,
    );
    // Clamp the WHOLE widget/handle inside the viewport at its scale.
    const next = clampWidgetPosition(raw, drag.box, viewportRef.current);
    drag.x = next.x;
    drag.y = next.y;
    setLivePos((prev) => ({ ...prev, [drag.id]: next }));
  };

  const onDragPointerEnd = (
    e: React.PointerEvent<HTMLButtonElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // already released
    }
    if (!drag.moved) return;
    if (cancelled) {
      setLivePos((prev) => {
        const next = { ...prev };
        delete next[drag.id];
        return next;
      });
      return;
    }
    const widget = (widgetsQuery.data?.widgets ?? []).find(
      (w) => w.id === drag.id,
    );
    if (!widget) return;
    const { x, y } = drag;
    void api
      .saveOverlayWidget({
        id: widget.id,
        name: widget.name,
        capabilityId: widget.capabilityId,
        slotsJson: widget.slotsJson,
        x,
        y,
        size: widget.size,
        color: widget.color,
        label: widget.label,
      })
      .then((saved) => {
        queryClient.setQueryData(
          ["overlayWidgets"],
          (old: { widgets: OverlayWidgetRecord[] } | undefined) =>
            old
              ? {
                  widgets: old.widgets.map((w) =>
                    w.id === saved.id ? saved : w,
                  ),
                }
              : old,
        );
        setLivePos((prev) => {
          const next = { ...prev };
          delete next[saved.id];
          return next;
        });
      })
      .catch((err: unknown) => {
        onError(
          err instanceof Error
            ? err.message
            : "Couldn't save the widget's new position.",
        );
        setLivePos((prev) => {
          const next = { ...prev };
          delete next[drag.id];
          return next;
        });
      });
  };

  return (
    <div
      data-overlay-widget-layer
      className="fixed inset-0 z-[65]"
      style={{ pointerEvents: "none" }}
    >
      {widgets
        .filter((w) => !w.hidden)
        .map((widget) => {
          const pos = displayPos(widget);
          const stored = storedPos(widget);
          const clamped =
            Math.abs(pos.x - stored.x) > 0.05 ||
            Math.abs(pos.y - stored.y) > 0.05;
          return (
            <OverlayWidgetView
              key={widget.id}
              widget={widget}
              x={pos.x}
              y={pos.y}
              clamped={clamped}
              onSayClick={onSayClick}
              onError={onError}
              onMeasure={onMeasure}
              onDragPointerDown={onDragPointerDown}
              onDragPointerMove={onDragPointerMove}
              onDragPointerEnd={onDragPointerEnd}
            />
          );
        })}
    </div>
  );
}
