// Drizzle schema for this space.
//
// region_questions: one row per question the user asked about a tracked
// camera region. The crop image itself lives in ctx.blobs; only its key
// is stored here.

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const regionQuestions = sqliteTable("region_questions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  label: text("label").notNull(),
  imageBlobKey: text("image_blob_key"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// captures: one row per still the user told the scanner to capture and
// save ("capture rectangle one and save it"). The image lives in
// ctx.blobs; only its key is stored here.
export const captures = sqliteTable("captures", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  label: text("label").notNull(),
  note: text("note").notNull(),
  imageBlobKey: text("image_blob_key"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// canvas_state: the agent's canvas memory — a single row (id = 1)
// holding the overlay's current three code slots (HTML, CSS, JS)
// as the agent last left them, so the canvas it built survives the
// app closing and reopening instead of starting from empty slots.
// dock_window_id is the canvas window's DOCK LINK, stored with
// the canvas so it survives the app closing and reopening too:
// when the window on the canvas was restored from a dock_windows
// row, this holds that row's id, and edits to the window keep
// updating that row by themselves. Null when the window on the
// canvas was never saved to the dock (or has left the canvas).
export const canvasState = sqliteTable("canvas_state", {
  id: integer("id").primaryKey(),
  html: text("html").notNull(),
  css: text("css").notNull(),
  js: text("js").notNull(),
  dockWindowId: integer("dock_window_id"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// canvas_tabs: the tab strip's memory — a single row (id = 1)
// holding every OPEN window as a tab: each tab's id, name, three
// overlay code slots (serialized as JSON, the same snapshot
// shape the dock stores per window), its dock link (the
// dock_windows row it was restored from, or null) and its
// library app id (when the tab is a library app), plus which
// tab is active. The strip restores from this on load, so the
// windows the user left open — and which one they were looking
// at — come back when the app reopens. The ACTIVE tab's slots
// also live in canvas_state (the canvas memory above); this
// table is what remembers the OTHER tabs.
export const canvasTabs = sqliteTable("canvas_tabs", {
  id: integer("id").primaryKey(),
  tabsJson: text("tabs_json").notNull(),
  activeTabId: text("active_tab_id"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// canvas_creations: the agent's build log — one row per thing it
// created or changed on the canvas (a placement, a rebuild, a
// patch), newest kept. The recent entries ride along in the
// drawing/placement prompts as the agent's memory of what it made,
// across passes and across app sessions.
export const canvasCreations = sqliteTable("canvas_creations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  summary: text("summary").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// wallpaper_state: the customizable wallpapers — a single row
// (id = 1) holding the agent-authored wallpaper config for each
// of the app's two wallpaper surfaces, serialized as JSON (the
// same { style, count, color, speed } shape the agent returns
// in a pass's `wallpaper` order): intro_json for the boot-up
// intro's backdrop, canvas_json for the blank canvas's. Null
// on a surface = that surface's DEFAULT wallpaper (raining
// ones and zeros on the intro, a wireframe 3D space on the
// blank canvas) — the defaults play until the user asks the
// agent to restyle a surface, and asking for the default back
// clears the column to null again.
export const wallpaperState = sqliteTable("wallpaper_state", {
  id: integer("id").primaryKey(),
  introJson: text("intro_json"),
  canvasJson: text("canvas_json"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// dock_windows: the orb dock's saved windows — one row per window
// the user put away into the slot machine. A window is a JSON
// snapshot: its name, its three overlay code slots (HTML/CSS/JS)
// exactly as they were when saved, and its animated thumbnail
// (glyph, color, animation) — pre-generated from the window's own
// content when the window was created, so it was ready to save
// from the moment the window existed — which the slot machine
// shows while the user scrolls the saved windows. Restoring a
// window re-applies its slots to the canvas from this JSON.
// `list` says which of the dock's two lists the window was filed
// into: "windows" — the saved-windows list, dropped on the orb —
// or "library" — the general-purpose library, dropped on the
// tool (the orb's tool form); library-filed windows ride the
// library feed beside the built-in apps.
// map_doc: the wiring map that lives in chat mode — a single
// row (id = 1) holding the whole diagram as one JSON document
// ({ version, nodes, edges, positions }): every instruction
// set, brain pass, sense, tool, foundation piece and storage
// table, and how they connect. The JSON is the source of truth
// the user edits — in the diagram (drag, rename, connect) or raw
// in the JSON panel, both inside chat. Since 2026-12-12 it is
// also the robot's instruction ledger: instruction pieces
// (and library tools) carry their actual guide text in the
// document and every brain pass loads its guides from here,
// so editing the map edits what the robot runs. Seeded once
// from the extracted robot map (robotMapSeed.ts); never
// overwritten by seeding after that.
export const mapDoc = sqliteTable("map_doc", {
  id: integer("id").primaryKey(),
  json: text("json").notNull(),
  version: integer("version").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// approval_gate_state: the approval-gates toggle — a single
// row (id = 1) holding whether the agent must ask before
// external / computer actions (edits, shell, web, browser —
// the capability layer that lives on the laptop branch).
// ON is the default: no row yet means the gates are up, and
// the row only exists once the user flips the Settings
// toggle. Stored server-side (not just on the device) so
// the standalone server / capability routing can read the
// same state the toggle shows — see loadApprovalGates in
// actions/settings.ts, the one read every gate check uses.
export const approvalGateState = sqliteTable("approval_gate_state", {
  id: integer("id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// menu_arrangement: the UI Manager's first document - a single
// row (id = 1) holding the menu's arrangement as one JSON
// document ({ version, tabs: { <group>: [controlId, ...] } }).
// The control registry (client/src/registry.ts) is the default;
// this document reorders it per group and the client renders
// from it. Protected controls (chat chip, menu button, camera
// off) are normalized to always be present at their registry
// position, so no stored document can remove them. No row =
// the registry's own order.
export const menuArrangement = sqliteTable("menu_arrangement", {
  id: integer("id").primaryKey(),
  arrangementJson: text("arrangement_json"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// shell_layout: the whole shell's composition in one stored
// document - a single row (id = 1) holding one JSON document
// ({ version, chat, canvas, terminal, dock, avatar }): which page
// the app opens on, transcript/canvas visibility, the terminal
// window's mode and font/cwd, the dock's list mode, and the
// avatar's skin/scale/mute. Menu and chip arrangements keep their
// own documents and coexist; this one carries the state that was
// session-only or per-device localStorage. No row = defaults;
// the client keeps its localStorage values as the instant-paint
// cache and migrates them up on first read.
export const shellLayout = sqliteTable("shell_layout", {
  id: integer("id").primaryKey(),
  layoutJson: text("layout_json"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// chip_arrangement: the stage chips' stored arrangement - a
// single row (id = 1) holding one JSON document
// ({ version, spots: { <chip>: {x, y} | null }, basket: [...],
//  trayHidden, basketTray, preview, inputBar }).
// A spot is a chip's center as percents of the stage (null =
// its fixed home); the basket lists the chips put away in the
// tray (every stage chip, chat included, may be basketed). No
// row = home spots, empty basket; the client keeps its
// localStorage spots as an instant-paint cache and migrates them
// up on first read.
export const chipArrangement = sqliteTable("chip_arrangement", {
  id: integer("id").primaryKey(),
  arrangementJson: text("arrangement_json"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// terminal_registry: the terminal window's session registry —
// a single row (id = 1) holding the whole registry as one JSON
// document ({ version, sessions: [{ id, title, command, cwd,
// owner, state, cols, rows }] }), the same JSON-document shape
// as map_doc. The registry is session METADATA only: which
// terminal tabs exist, what each runs, whose it is. The live
// PTY processes and their scrollback never live here — they
// belong to the terminal host on the user's laptop (see
// actions/terminal-host.ts), scrollback is memory-only there,
// and in the Space (no host) these rows are simply the
// remembered tabs, ready to relaunch on the computer version.
export const terminalRegistry = sqliteTable("terminal_registry", {
  id: integer("id").primaryKey(),
  json: text("json").notNull(),
  version: integer("version").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const dockWindows = sqliteTable("dock_windows", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slotsJson: text("slots_json").notNull(),
  thumbGlyph: text("thumb_glyph").notNull(),
  thumbColor: text("thumb_color").notNull(),
  thumbAnim: text("thumb_anim").notNull(),
  list: text("list", { enum: ["windows", "library"] })
    .notNull()
    .default("windows"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// overlay_widgets: persistent overlay widgets that live ABOVE canvas
// creations and the captures/history modals. Deliberately a separate
// table from canvas_state / canvas_tabs (the canvas creation storage)
// and from shell_layout (the UI Manager settings doc), so a widget
// survives canvas replacement, a hidden canvas, open modals, and a
// reload until it is explicitly hidden or removed. One row per widget:
// its name, the deterministic target capability id it presents (a
// registered descriptor id or a non-stage menu control id), its authored
// slots JSON ({html,css,js}, capped by SLOT_CAPS), its viewport
// placement (x/y percents 0-100, size 24-80 px, hex color, label), and
// its hidden flag. Migration 0018 is expand-only; older copies simply
// ignore the table.
export const overlayWidgets = sqliteTable("overlay_widgets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  capabilityId: text("capability_id").notNull(),
  slotsJson: text("slots_json").notNull(),
  x: real("x").notNull().default(20),
  y: real("y").notNull().default(40),
  size: integer("size").notNull().default(44),
  color: text("color").notNull().default("#3dff73"),
  label: text("label").notNull().default(""),
  hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});


// push_subscriptions: standard Web Push (VAPID) subscriptions for this PWA.
// One row per browser/device subscription. Shared by both blue/green slots
// (the shared data/app.db); the active slot is the only sender.
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  expirationTime: integer("expiration_time"),
  label: text("label").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
