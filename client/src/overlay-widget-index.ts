// Deterministic overlay-widget index and search (slice 3).
//
// Pure data, no browser APIs: used by the server to build the Robot's
// compact current-widgets line and to resolve widget names/ids
// deterministically, and by tests. Ordering is always ascending id —
// there is no runtime discovery and no fuzzy scoring.

export interface OverlayWidgetLike {
  id: number;
  name: string;
  label: string;
  /** null/empty = general-purpose widget with no capability (game, timer…). */
  capabilityId: string | null;
  x: number;
  y: number;
  size: number;
  hidden: boolean;
}

/** The exact compact projection injected into Robot passes:
 *  `{ id, name, label, capabilityId, x, y, size, hidden }`. General
 *  widgets carry `capabilityId: null` honestly (never a borrowed id). */
export interface CompactOverlayWidget {
  id: number;
  name: string;
  label: string;
  capabilityId: string | null;
  x: number;
  y: number;
  size: number;
  hidden: boolean;
}

export function compactOverlayWidget(w: OverlayWidgetLike): CompactOverlayWidget {
  return {
    id: w.id,
    name: w.name,
    label: w.label,
    capabilityId: w.capabilityId ? w.capabilityId : null,
    x: w.x,
    y: w.y,
    size: w.size,
    hidden: w.hidden,
  };
}

/** The compact list, deterministically ordered by id ascending. */
export function compactOverlayWidgets(
  widgets: readonly OverlayWidgetLike[],
): CompactOverlayWidget[] {
  return [...widgets].sort((a, b) => a.id - b.id).map(compactOverlayWidget);
}

/** Deterministic widget search: case-insensitive substring match against
 *  the widget id, name, label, or capability id (general widgets have
 *  none, so they match id/name/label only). An empty/blank query returns
 *  every widget; results are always id-ascending. */
export function searchOverlayWidgets<T extends OverlayWidgetLike>(
  widgets: readonly T[],
  query?: string | null,
): T[] {
  const q = (query ?? "").trim().toLowerCase();
  const sorted = [...widgets].sort((a, b) => a.id - b.id);
  if (!q) return sorted;
  return sorted.filter(
    (w) =>
      String(w.id) === q ||
      w.name.toLowerCase().includes(q) ||
      w.label.toLowerCase().includes(q) ||
      (w.capabilityId ?? "").toLowerCase().includes(q),
  );
}

/** Find the single widget a Robot edit request names, deterministically:
 *  an explicit numeric id wins; otherwise exact case-insensitive match on
 *  name, then label, then capabilityId (never matches a missing/null
 *  capability id); ties resolve to the lowest id. */
export function findNamedOverlayWidget<T extends OverlayWidgetLike>(
  widgets: readonly T[],
  ref: string | number | null | undefined,
): T | undefined {
  if (ref === null || ref === undefined) return undefined;
  const sorted = [...widgets].sort((a, b) => a.id - b.id);
  if (typeof ref === "number") {
    return sorted.find((w) => w.id === ref);
  }
  const q = ref.trim().toLowerCase();
  if (!q) return undefined;
  if (/^\d+$/.test(q)) {
    const byId = sorted.find((w) => w.id === Number(q));
    if (byId) return byId;
  }
  const cap = (w: T) => (w.capabilityId ?? "").toLowerCase();
  return (
    sorted.find((w) => w.name.toLowerCase() === q) ??
    sorted.find((w) => w.label.toLowerCase() === q) ??
    sorted.find((w) => cap(w) !== "" && cap(w) === q)
  );
}
