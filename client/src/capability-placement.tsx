// Generic renderer for a capability placed on the freeform canvas or the
// host stage layer.
//
// It has no per-capability branches: the placement names a capabilityId, this
// component looks up that descriptor in the host bridge, reads current state
// through descriptor.current(), and invokes the same id through
// invokeCapability() on tap. The transcript toggle is one registration in the
// bridge, not a special renderer case.
//
// User-only descriptors (USER_ONLY_PERMISSION) are rendered by the App-root
// host layer as trusted, token-constrained controls: token palette/size,
// clamped to reserved viewport bounds, 44px minimum touch target, and only a
// trusted user gesture may activate them (a synthetic `.click()` is ignored).
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  getCapabilityDescriptor,
  invokeCapability,
  type CapabilityPlacement,
} from "./capability-bridge";
import { isUserOnlyCapabilityId } from "./capability-catalog";
import {
  HOST_SLOT_CSS_VARS,
  HOST_SLOT_EDGE_MARGIN,
  HOST_SLOT_MIN_TOUCH,
  clampHostSlotPosition,
  hostSlotAccentFor,
  hostSlotSize,
} from "./host-slot";

export function CapabilityPlacementControl({
  placement,
  onError,
}: {
  placement: CapabilityPlacement;
  onError?: (message: string) => void;
}) {
  const descriptor = getCapabilityDescriptor(placement.capabilityId);
  const userOnly = isUserOnlyCapabilityId(placement.capabilityId);
  const [pending, setPending] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 390,
    height: typeof window !== "undefined" ? window.innerHeight : 844,
  }));
  const [controlBox, setControlBox] = useState({ width: 0, height: 0 });
  const slotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!userOnly) return;
    const update = () =>
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [userOnly]);

  useEffect(() => {
    if (!userOnly) return;
    const el = slotRef.current;
    if (!el) return;
    const report = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      if (width <= 0 || height <= 0) return;
      setControlBox((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      );
    };
    report();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [userOnly]);

  if (!descriptor) return null;

  const state = descriptor.current();
  const active = state.active === true;
  const label = placement.label.trim() || descriptor.label;
  const size = userOnly
    ? hostSlotSize(placement.size)
    : Math.min(80, Math.max(24, Math.round(placement.size || 44)));
  const rawColor = /^#[0-9a-fA-F]{3,8}$/.test(placement.color || "")
    ? placement.color
    : "#3dff73";
  const accent = hostSlotAccentFor(placement.capabilityId, placement.color);
  const color = userOnly ? HOST_SLOT_CSS_VARS[accent] : rawColor;
  const switchW = userOnly
    ? Math.max(HOST_SLOT_MIN_TOUCH, Math.round(size * 1.25))
    : Math.max(36, Math.round(size * 1.25));
  const switchH = userOnly
    ? Math.max(HOST_SLOT_MIN_TOUCH, Math.round(size * 0.55))
    : Math.max(18, Math.round(size * 0.55));
  const thumb = Math.max(12, switchH - 6);
  const position = userOnly
    ? clampHostSlotPosition(
        placement.x,
        placement.y,
        viewport,
        {
          width:
            controlBox.width ||
            Math.max(
              HOST_SLOT_MIN_TOUCH,
              Math.min(size * 4, viewport.width - HOST_SLOT_EDGE_MARGIN * 2),
            ),
          height: controlBox.height || size,
        },
      )
    : null;

  const toggle = async () => {
    if (pending) return;
    if (
      isUserOnlyCapabilityId(placement.capabilityId) &&
      placement.surface !== "stage"
    ) {
      onError?.(
        `${descriptor.label} is user-only and can only be used from a stage placement.`,
      );
      return;
    }
    setPending(true);
    try {
      const result = await invokeCapability(
        placement.capabilityId,
        {},
        { caller: "user" },
      );
      if (!result.ok && result.error.code !== "save-failed") {
        onError?.(result.error.message);
      }
    } finally {
      setPending(false);
    }
  };

  const onActivate = (ev: ReactMouseEvent<HTMLButtonElement>) => {
    // Real taps/clicks and keyboard activation produce trusted events;
    // authored JS calling `.click()` or dispatching a MouseEvent does not.
    if (ev.nativeEvent.isTrusted !== true) {
      onError?.(
        `Ignored ${descriptor.label}: only a real user tap can activate this control.`,
      );
      return;
    }
    void toggle();
  };

  return (
    <div
      ref={slotRef}
      data-capability-placement={placement.capabilityId}
      data-capability-surface={placement.surface ?? "canvas"}
      data-capability-active={active ? "true" : "false"}
      data-host-slot={userOnly ? "true" : undefined}
      data-host-slot-token={userOnly ? accent : undefined}
      data-host-slot-clamped={position?.clamped ? "true" : "false"}
      style={
        userOnly && position
          ? {
              left: position.left,
              top: position.top,
              minHeight: size,
              minWidth: HOST_SLOT_MIN_TOUCH,
              maxWidth: Math.max(
                0,
                viewport.width - HOST_SLOT_EDGE_MARGIN * 2,
              ),
              borderColor: color,
            }
          : {
              left: `${placement.x}%`,
              top: `${placement.y}%`,
              minHeight: size,
              borderColor: color,
            }
      }
      className="pointer-events-auto absolute z-[19] flex select-none items-center gap-2 rounded-full border bg-[var(--surface)]/95 px-3 py-1 shadow-lg backdrop-blur-sm"
    >
      <span
        className="font-mono font-bold"
        style={{
          color,
          fontSize: Math.max(10, Math.round(size * 0.3)),
        }}
      >
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={`${label}: ${active ? "on" : "off"}`}
        disabled={pending}
        onClick={onActivate}
        style={{
          width: switchW,
          height: switchH,
          minWidth: userOnly ? HOST_SLOT_MIN_TOUCH : undefined,
          minHeight: userOnly ? HOST_SLOT_MIN_TOUCH : undefined,
          borderColor: color,
          backgroundColor: active ? color : "transparent",
        }}
        className="relative flex shrink-0 items-center rounded-full border px-[2px] transition-colors disabled:opacity-60"
      >
        <span
          aria-hidden
          className="block rounded-full transition-transform"
          style={{
            width: thumb,
            height: thumb,
            backgroundColor: active ? "var(--on-accent)" : color,
            transform: active
              ? `translateX(${switchW - thumb - 6}px)`
              : "translateX(0px)",
          }}
        />
      </button>
    </div>
  );
}
