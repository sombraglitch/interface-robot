// Generic renderer for a capability placed on the freeform canvas.
//
// It has no per-capability branches: the placement names a capabilityId, this
// component looks up that descriptor in the host bridge, reads current state
// through descriptor.current(), and invokes the same id through
// invokeCapability() on tap. The transcript toggle is one registration in the
// bridge, not a special renderer case.
import { useState } from "react";
import {
  getCapabilityDescriptor,
  invokeCapability,
  type CapabilityPlacement,
  type CapabilityResult,
  type CapabilityState,
} from "./capability-bridge";

/** Push a capability's current state onto one authored DOM element
 *  (`<button data-capability="…">`) so its CSS/JS can redraw it. Sets
 *  data-capability-active + aria-pressed and fires the capability-state event
 *  when the state changed (or when forced after an invoke). */
export function updateCapabilityElement(
  el: HTMLElement,
  id: string,
  result?: CapabilityResult,
  opts?: { force?: boolean },
): void {
  const descriptor = getCapabilityDescriptor(id);
  const fromResult =
    result &&
    result.ok &&
    result.state &&
    typeof result.state === "object"
      ? (result.state as CapabilityState)
      : null;
  const state = fromResult ?? descriptor?.current() ?? null;
  const active = state?.active === true;
  const next = active ? "true" : "false";
  const changed =
    el.getAttribute("data-capability-active") !== next ||
    el.getAttribute("aria-pressed") !== next;
  el.setAttribute("data-capability-active", next);
  el.setAttribute("aria-pressed", next);
  if (changed || opts?.force) {
    el.dispatchEvent(
      new CustomEvent("interface-robot:capability-state", {
        detail: {
          capabilityId: id,
          active,
          state,
          result: result ?? null,
        },
      }),
    );
  }
}

/** Sync every authored [data-capability] element under a scope to its
 *  descriptor's current state (used after slot render and on host redraws). */
export function syncCapabilityElements(scope: ParentNode): void {
  scope
    .querySelectorAll<HTMLElement>("[data-capability]")
    .forEach((el) => {
      const id = (el.getAttribute("data-capability") ?? "").trim();
      if (id) updateCapabilityElement(el, id);
    });
}

export function CapabilityPlacementControl({
  placement,
  onError,
}: {
  placement: CapabilityPlacement;
  onError?: (message: string) => void;
}) {
  const descriptor = getCapabilityDescriptor(placement.capabilityId);
  const [pending, setPending] = useState(false);
  if (!descriptor) return null;

  const state = descriptor.current();
  const active = state.active === true;
  const label = placement.label.trim() || descriptor.label;
  const size = Math.min(80, Math.max(24, Math.round(placement.size || 44)));
  const color = /^#[0-9a-fA-F]{3,8}$/.test(placement.color || "")
    ? placement.color
    : "#3dff73";
  const switchW = Math.max(36, Math.round(size * 1.25));
  const switchH = Math.max(18, Math.round(size * 0.55));
  const thumb = Math.max(12, switchH - 6);

  const toggle = async () => {
    if (pending) return;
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

  return (
    <div
      data-capability-placement={placement.capabilityId}
      data-capability-surface={placement.surface ?? "canvas"}
      data-capability-active={active ? "true" : "false"}
      style={{
        left: `${placement.x}%`,
        top: `${placement.y}%`,
        minHeight: size,
        borderColor: color,
      }}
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
        onClick={() => void toggle()}
        style={{
          width: switchW,
          height: switchH,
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
            backgroundColor: active ? "#04140a" : color,
            transform: active
              ? `translateX(${switchW - thumb - 6}px)`
              : "translateX(0px)",
          }}
        />
      </button>
    </div>
  );
}
