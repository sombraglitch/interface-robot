// Deterministic registry of capability ids an overlay widget may present:
// every canvas/agent-invokable registered capability descriptor id (the
// capability catalog minus user-only descriptors, which may only run from a
// host stage placement) plus every non-stage control in the menu registry —
// the same closed set the capability placement ledger allows for authored
// controls (API.md). Plain data, no browser APIs, importable from server code
// and tests alike. There is no runtime discovery: adding a descriptor or a
// non-stage menu control is the only way to extend this list.

import {
  BUILTIN_CAPABILITY_IDS,
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
} from "./capability-catalog";
import { CONTROL_REGISTRY } from "./registry";

export const OVERLAY_WIDGET_CAPABILITY_IDS: readonly string[] = [
  ...BUILTIN_CAPABILITY_IDS.filter(
    (id) => !BUILTIN_USER_ONLY_CAPABILITY_IDS.includes(id),
  ),
  ...CONTROL_REGISTRY.filter((def) => def.tab !== "stage").map((def) => def.id),
];

const OVERLAY_WIDGET_CAPABILITY_SET = new Set(OVERLAY_WIDGET_CAPABILITY_IDS);

/** Whether `id` is a registered descriptor id or a non-stage menu control id. */
export function isOverlayWidgetCapabilityId(id: string): boolean {
  return OVERLAY_WIDGET_CAPABILITY_SET.has(id.trim());
}
