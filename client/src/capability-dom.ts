// DOM state sync for authored capability buttons.
//
// An authored button is <button data-capability="<id>">…</button>. The host
// owns the state: these helpers write data-capability-active and aria-pressed
// from the descriptor's current state (or a truthful invoke result carrying
// `active`), and fire interface-robot:capability-state so CSS/JS can redraw.
import {
  getCapabilityDescriptor,
  type CapabilityResult,
  type CapabilityState,
} from "./capability-bridge";
import { isUserOnlyCapabilityId } from "./capability-catalog";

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
  // User-only descriptors may only be invoked from the host stage placement.
  // An authored canvas/widget [data-capability] control for one is never
  // presented as a working control: mark it blocked and inactive instead of
  // mirroring live state.
  if (isUserOnlyCapabilityId(id)) {
    const changed =
      el.getAttribute("data-capability-active") !== "false" ||
      el.getAttribute("aria-pressed") !== "false" ||
      el.getAttribute("data-capability-blocked") !== "user-only";
    el.setAttribute("data-capability-active", "false");
    el.setAttribute("aria-pressed", "false");
    el.setAttribute("data-capability-blocked", "user-only");
    el.setAttribute("aria-disabled", "true");
    el.setAttribute("disabled", "");
    if (changed || opts?.force) {
      el.dispatchEvent(
        new CustomEvent("interface-robot:capability-state", {
          detail: {
            capabilityId: id,
            active: false,
            state: null,
            result: result ?? null,
            blocked: "user-only",
          },
        }),
      );
    }
    return;
  }
  const candidate =
    result && result.ok && result.state && typeof result.state === "object"
      ? (result.state as CapabilityState)
      : null;
  // Only trust an invoke result's state when it carries the generic `active`
  // flag; otherwise read the descriptor's current state (never a guessed value).
  const fromResult =
    candidate && typeof candidate.active === "boolean" ? candidate : null;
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
