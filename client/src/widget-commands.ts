// Overlay-widget commands the avatar may run — explicit ask only:
// move, hide, show, resize, recolor, and remove-from-screen (which
// HIDES the row, never deletes it). The avatar dispatches these ids on
// interface-robot:widget-command; the App resolves the named widget
// against the overlay_widgets ledger and changes the INSTANCE only.
// Definitions (slots, target capability id) and creation/deletion are the
// Interface Robot's alone. Pure data — no imports.
//
// Follows the basket/inputbar command tables: App listens for the event and
// runs a compile-enforced Record keyed by WidgetCommandId.

export const WIDGET_COMMANDS = [
  {
    id: "widget.move",
    label: "Move widget",
    aria: "Move an overlay widget to a named spot",
  },
  {
    id: "widget.hide",
    label: "Hide widget",
    aria: "Hide an overlay widget",
  },
  {
    id: "widget.show",
    label: "Show widget",
    aria: "Show an overlay widget",
  },
  {
    id: "widget.resize",
    label: "Resize widget",
    aria: "Resize an overlay widget",
  },
  {
    id: "widget.recolor",
    label: "Recolor widget",
    aria: "Recolor an overlay widget",
  },
  {
    id: "widget.removeFromScreen",
    label: "Remove widget from screen",
    aria: "Remove an overlay widget from the screen (hides it)",
  },
] as const;

export type WidgetCommandId = (typeof WIDGET_COMMANDS)[number]["id"];

export const WIDGET_COMMAND_EVENT = "interface-robot:widget-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function widgetCommandMeta(
  id: string,
): (typeof WIDGET_COMMANDS)[number] | undefined {
  return WIDGET_COMMANDS.find((c) => c.id === id);
}

/** Named spots for widget.move (same vocabulary as the stage chips). */
export const WIDGET_SPOT_POSITIONS: Record<string, { x: number; y: number }> = {
  home: { x: 2, y: 2 },
  "top-left": { x: 2, y: 2 },
  "top-right": { x: 50, y: 2 },
  "bottom-left": { x: 2, y: 55 },
  "bottom-right": { x: 50, y: 55 },
  center: { x: 25, y: 30 },
};

/** Named sizes for widget.resize, mapped onto the ledger's 24–80 scale
 *  input (44 = 1×). */
export const WIDGET_SIZE_BY_LABEL: Record<string, number> = {
  tiny: 24,
  small: 32,
  normal: 44,
  big: 60,
  huge: 80,
};

/** Named colors for widget.recolor, mapped onto ledger hex values. */
export const WIDGET_COLOR_HEX: Record<string, string> = {
  default: "#3dff73",
  green: "#3dff73",
  amber: "#f59e0b",
  pink: "#ec4899",
  blue: "#3b82f6",
};
