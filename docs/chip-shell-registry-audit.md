# Chip shell / registry audit (2026-12-25)

Environment: a Linux computer (details discovered locally), Bun server on
`127.0.0.1`, client served from `client/dist/`. Read-only audit: no application
code was changed for it. The tree was reviewed first; `bun run typecheck` is
green on this tree, and the six relevant test files pass (34 pass / 0 fail:
`menu-registry`, `menu-arrangement`, `chip-arrangement`, `shell-layout`,
`preview-terminal`, `inputbar-commands`).

The question, from `docs/roadmap.md` ("Before the shell: audits of each
piece's seams (render paths, who owns the state, which copy is live), like the
canvas chip audit"): the shell is the last piece, so its chip surface,
preview shell, input-bar piece, control registry, and the UI Manager's three
stored documents are audited here so the shell is wired to known-good pieces.

Live probes were run against a throwaway server (temp SQLite DB, temp blobs,
temp cartridge dir, `IR_STUB_AGENT=1`, ports 3190/3192) with headless Chromium
at 390×844 and 1280×800. Nothing live was touched.

## TL;DR

- **The chip shell is one client document (the main app) over three
  server-owned JSON rows.** The stage chips, preview cards, and input bar all
  live in `client/src/App.tsx`; `chip_arrangement` stores chip spots/basket,
  preview-card spots, and input-bar spot/tint; `menu_arrangement` stores menu
  order; `shell_layout` stores the page/visibility/avatar composition. The
  client's localStorage copies are explicitly only instant-paint caches
  (chip spots, dock mode, terminal font/cwd, avatar scale/skin).
- **The preview cards are views, not second owners.** Terminal is a second
  read-only WebSocket attach to the same session (`/sidecar/terminal/:id`,
  which the front door deliberately keeps on the main path); chat reads the
  chat page's `pageChat` list; camera clones only the stage feed stream (blank
  when the stage is blank). Expanding routes through the existing surface
  command seams.
- **The command tables are present and their App handler records are pinned;
  the registry inventory drift is fixed (2026-12-25, §6.4).** The canvas chip,
  avatar chip, all three preview cards, and the input-bar piece now have
  `CONTROL_REGISTRY` rows, and the three stale `persisted` flags (including
  avatar mute, which `shell_layout` saves and restores) are corrected and
  pinned by a test.
- **Five concrete seam defects were verified** (detailed in §6):
  1. `saveMenuArrangement` is not a merge: a partial save resets every other
     group to registry order (fixed 2026-12-25 — see §6.1).
  2. The four corner presets for `inputbar.move` (and restoring any saved
     off-centre spot) put the input bar partly off-screen; measured 140–152 px
     off the left/right edge at both 390×844 and 1280×800 (fixed 2026-12-25 —
     see §6.2).
  3. "Reset chip positions" ignores the canvas and avatar chips, preview
     spots, and the input bar, and is disabled ("Nothing to reset") when only
     one of those moved (fixed 2026-12-25 — see §6.3).
  4. Opening more than one preview without moving them stacks all cards
     exactly on the same anchor; only the last card (camera) receives pointer
     events (fixed 2026-12-25 — see §6.5).
  5. The default preview anchor overflows narrow viewports (at 390×844 the
     card ended at x = 401, 11 px off-screen) (fixed 2026-12-25 — see §6.5).
- **The wiring map and API.md drifted from the registry documents (fixed
  2026-12-25, §6.7).** The seed map now carries `menu_arrangement`,
  `chip_arrangement`, `shell_layout`, the preview shell, and the input-bar
  piece (72 nodes / 115 edges, version 12, with v11/v12 upgrades for stored
  maps), and `API.md`'s chip-arrangement contract documents the preview spots
  and input-bar fields.

## 1. Ownership map

| Piece | Owner today | Where | Live copies |
| --- | --- | --- | --- |
| Stage chips (dock, camera, chat, terminal, canvas, avatar) | `App.tsx` | `App.tsx` 10474–10716 (`TerminalChip` in `terminal-window.tsx` 2225–2342) | 1, in the main app document |
| Chip drag/click routing | `App.tsx` | `chipPointerDown/Move/End` `App.tsx` 908–990; bounds choose stage or chat page 903–906 | 1 |
| Chip wrangler (`chips.*`) | `App.tsx` + orb | `App.tsx` 801–874 on `interface-robot:chip-command`; orb dispatches at `AvatarOrb.tsx` 833 | 1 listener; colors are session-only (App 689–691, 877–880) |
| Chip spots + basket + preview spots + input-bar spot/tint | Server document `chip_arrangement` (UI Manager) | Schema `server/src/actions/chips.ts` 51–92; normalize 117–172; actions 193–279; client cache `App.tsx` 698–761 | 1 server row; localStorage only for chip spots (`settings.ts` 32–75) |
| Chip arrangement client state | `App.tsx` | `chipSpots`, `chipBasket`, `chipColors` 655–691; persistence funnel 728–736 | 1 per main document |
| Preview command table | `client/src/preview-commands.ts` | 12 ids (open/close/fullscreen/move per kind), event `interface-robot:preview-command`; drives both shell buttons and external commands | 1 table; App handler record; orb duplicates the allowed subset in `upgrades/avatar/action-library.ts` |
| Preview card shell | `client/src/preview-shell.tsx` | chrome, corner grip, spot apply 17–193; pure drag math `preview-drag.ts` | 1 shared component, rendered by 3 cards |
| Terminal preview | `client/src/preview-terminal.tsx` | WS second attach 65–134; `/sidecar/terminal/:id` 67–68; ping only 73–77 | 1 WebSocket per open preview |
| Chat preview | `client/src/preview-chat.tsx` | last 3 entries of `pageChat` 33–76 | read-only view of `useChat` |
| Camera preview | `client/src/preview-camera.tsx` | `cameraPreviewStatus`, `getFeedStream` 44–54; `preview-drag.ts` 108–118 | second `<video>` on the stage's `MediaStream` (or the photo URL) |
| Input-bar piece | `App.tsx` | state and handlers 1468–1625; render 12035–12172; command table `inputbar-commands.ts` 10–26; event `interface-robot:inputbar-command` | 1, the real bar (no preview copy) |
| Control registry / menu sheet | `client/src/registry.ts` | `CONTROL_REGISTRY` 114–634, `MENU_TABS` 91–112, `orderedControls` 647–662; renderer `App.tsx` 8080–9326; sheet 11824–11901 | 1 plain-data table, rendered once |
| Menu arrangement | Server document `menu_arrangement` (UI Manager) | `server/src/actions/menu.ts` 24–119 | 1 server row; React Query cache, fetched when the sheet opens (App 1114–1118) |
| Shell layout | Server document `shell_layout` (UI Manager) | `server/src/actions/shell.ts` 25–303; main App 2494–2721; detached pages `terminal-main.tsx` 123–256, `canvas-main.tsx` 262–352 | 1 server row; localStorage instant-paint cache |
| Avatar subset of shell commands | `upgrades/avatar/action-library.ts` | chip 251–276, terminal/dock/canvas/camera/chat/preview/inputbar 277–363 and 491–507; gated in `server/respond.ts` 315–347; dispatched in `action-executor.ts` 167–189 and `AvatarOrb.tsx` 905–956 | Duplicate vocabularies, pinned against the client tables by tests for preview/inputbar |
| Wiring map seed | server | `server/src/robotMapSeed.ts` 63 (`ins-menu`), 112–124 (storage nodes) | 1 seed, stored in `map_doc` after first seed |
| Server tables | SQLite | `server/src/schema.ts` 170–176 (`menu_arrangement`), 188–194 (`shell_layout`), 207–213 (`chip_arrangement`) | One row (`id = 1`) each |

The important line: **the UI Manager's server rows are the source of truth for
arrangement; the main App is the only live owner of the rendered chip/preview/
input-bar state, and localStorage is a cache.** Detached terminal/canvas pages
write only `shell_layout.terminalPage` / `shell_layout.canvasPage`; no detached
page renders the stage chips or preview cards.

## 2. Render paths

| Surface | Reads | Writes / dispatch | Notes |
| --- | --- | --- | --- |
| Stage chips | `chipSpots`, `chipBasket`, `chipColors`, `chipDragging` | Drag saves spots (App 964–982); tap toggles its own surface; chat chip calls `chat.toggle` (1002–1016) | All six chips are stage children; terminal chip is `TerminalChip`, the rest are inline buttons |
| Chip basket tray | `chipBasket` | Tap takes one out; tray/restore pill draggable with persisted `basketTray` (2026-12-25) | Floats above the chat page (z-50) so a basketed chat chip stays retrievable; every chip including chat can be basketed |
| Terminal preview | `previewSession` = first running session, else first session (App 1626–1629); `terminalSessionsQuery` | `previewCommandHandlers` → local open/close or `terminal.show` (1630–1650) | Never sends resize/input, only `ping` every 25 s |
| Chat preview | `pageChat` from `useChat` | `preview.chat.fullscreen` closes preview and dispatches `chat.show` (1436–1439) | Not the stage `chatLog`; it is the chat page's conversation |
| Camera preview | `source`, `feedHiddenActive`, `mirrored`, `photoUrl`, `videoRef.current.srcObject` | `preview.camera.fullscreen` closes preview and dispatches `chat.hide` (1454–1457) | Blank card whenever stage is blank/hidden, including mirror mode |
| Input bar | `question`, `inputBarHidden`, `inputBarSpot`, `inputBarColor`, `inputBarDragPos` | Submit runs `runCommand`; grip drag persists centre percent; hidden pill restores; command event runs 1500–1537 | `inputBarStyle` uses fixed left/top percentages and `translate(-50%,-50%)` 1613–1622 |
| Menu sheet | `orderedControls(menuTab, menuArrangementQuery.data?.tabs[menuTab])` (11850–11857); `renderMenuControl` (8161–9326) | Each row's handler mutates live state; only menu order itself is persisted through `saveMenuArrangement` | `stage` group is inventory only and never rendered (test `menu-registry.test.ts` 24–42) |
| Supervisor status row | `getSupervisorStatus` only when Settings tab is open (App 1122–1126) | Read-only; lifecycle stays in gated shell/MCP per `docs/ui-manager-boundary.md` | No process signalling in the registry handlers |
| Avatar host context | `chipSpots`, `chipColors`, `chipBasket`, card summary, terminal counts (App 9728–9764) | Read-only snapshot; orb can then send chip commands only | Previews, input bar, and shell layout are **not** in the orb's host context |
| Wiring map | `map_doc` via seed/reset | Chat edits stored in `map_doc` | Seed is stale relative to the new UI documents (§6.8) |

## 3. Which copy is live

- **One main-app copy** of the stage chips, preview cards, and input bar. They
  are not duplicated in the detached terminal (`terminal-main.tsx`), canvas
  (`canvas-main.tsx`), or avatar (`avatar-main.tsx`) documents.
- **Three server-owned arrangement documents**, one row each, read/written
  through `POST /actions`:
  - `getChipArrangement` / `saveChipArrangement` — all six chip spots, basket,
    preview spots (`preview.terminal/chat/camera`), input bar (`inputBar.spot`
    centre percent, `inputBar.color`).
  - `getMenuArrangement` / `saveMenuArrangement` — per-group control order.
  - `getShellLayout` / `saveShellLayout` — page, transcript/canvas visibility,
    terminal mode/font/cwd, detached page keys, dock mode, avatar
    skin/scale/mute.
- **localStorage is a cache, and only for some pieces:** `interface-robot.chip-spots.v1`
  (chip spots only), `interface-robot.dock-mode.v1`, terminal font/cwd,
  avatar scale/skin. Preview spots and input-bar spot/tint are server-only; the
  input bar shows its default until the document arrives.
- **Terminal preview is a second socket attach to the same server session.**
  The browser connects to `${SIDECAR}/terminal/<id>`; `SIDECAR` is same-origin
  `/sidecar` (`cartridge-mount.tsx` 35–40). Through the active stack's front
  door, `/sidecar` proxies to the active slot's sidecar **except**
  `/sidecar/terminal/*`, which stays on the main path for the peer rule and
  detached-service wake (`scripts/front-door.ts` 262–274; `server/src/server.ts`
  347–410). This is the same path the full terminal window uses
  (`terminal-window.tsx` 419–420), so the preview and the window share one PTY
  and one session owner.
- **Command tables are duplicated only where the orb crosses documents:**
  `PREVIEW_COMMANDS`/`INPUTBAR_COMMANDS` vs `AVATAR_PREVIEW_COMMANDS`/
  `AVATAR_INPUTBAR_COMMANDS` (tests pin equality:
  `scripts/preview-terminal.test.ts` 138–180 and
  `scripts/inputbar-commands.test.ts` 66–110). `CHIP_IDS` exists in three
  places (`client/src/settings.ts` 23–29, `server/src/actions/chips.ts` 19–28,
  `upgrades/avatar/action-library.ts` 251–262) and `CHIP_COLORS`/`
  CHIP_COLOR_HEX` in three, without a shared import.

## 4. Invariants and seams

- **Basket retrieval is always available across pages (2026-12-25):** every
  stage chip, including the chat chip, may be basketed; the tray/restore pill
  floats above the chat page (z-50) and is draggable with a persisted
  `chip_arrangement.basketTray` spot clamped to the viewport. Chat-chip menu
  protection still keeps the chat chip at its menu arrangement slot.
- **Protected menu controls keep their registry position.** `menu.ts` 52–58
  rebuilds each group with protected entries in their original index;
  `menu-registry.test.ts` pins exactly `chat-chip`, `menu-button`, `camera-power`.
- **Previews are read-only views.** Terminal preview sends no input/resize frames
  (only `{type:"ping"}`); chat preview has no input; camera preview only reads the
  stage stream and never starts the camera. Expanding delegates to `terminal.show`
  / `chat.show` / `chat.hide`.
- **The input bar is the real bar.** There is no preview copy; hide/show/move/
  recolor all mutate the live form or its chip-arrangement row (App 1500–1625).
  Its handler record is typed by `InputBarCommandId`, so a table row without a
  handler is a compile error.
- **Registry rows and menu cases are pinned** for non-stage rows
  (`menu-registry.test.ts` 24–42), and preview/inputbar handler records are
  pinned against their tables (`preview-terminal.test.ts` 35–48,
  `inputbar-commands.test.ts` 29–42).
- **UI Manager never drives processes.** The menu/chip/shell handlers only read/
  write JSON documents; supervisor lifecycle stays behind `getSupervisorStatus`,
  shell, and MCP (`docs/ui-manager-boundary.md`).
- **Normalization guards stored data:** chip coordinates clamp 0–100 and unknown
  ids drop (`chips.ts` 107–172); shell enums are closed, font clamps 10–20,
  orb scale uses `clampOrbScale`, and pass `layout` orders carry no
  `avatar.muted` (`shell.ts` 120–164, 182–236).

## 5. Live checks (throwaway server, temp DB)

- **Registry/menu render:** all 34 tests in the six shell/registry test files
  pass.
- **Persistence, 390×844 and 1280×800:** after saving `avatar.muted=true`,
  `chip_arrangement.inputBar={spot:{50,50},color:"pink"}` and
  `preview.terminal={x:50,y:20}` through `POST /actions`, a fresh page load
  showed the avatar chip as "Unmute avatar" pressed, the input bar centred and
  pink (`rgb(255, 107, 214)`), and the terminal preview applied at its saved
  spot. Persistence and restore work; the defects below are in specific write/
  placement paths, not the storage round-trip.
- **Menu partial save:** saving `tabs.controls=["transcript"]` then
  concurrently or afterwards saving `tabs.camera=["media"]` leaves camera
  `["camera-power","media",…]` but resets controls to the registry default
  `["live-ai","tracker","panels","transcript"]` (see §6.1).
- **Input-bar presets, 390×844:**

  | Preset | Measured box (left, right) | On screen |
  | --- | --- | --- |
  | top-left | −140, 218 | no |
  | top-right | 172, 530 | no |
  | bottom-left | −140, 218 | no |
  | bottom-right | 172, 530 | no |
  | center | 16, 374 | yes |
  | home | 12, 378 | yes |

- **Input-bar presets, 1280×800:** top-left −152..408; top-right 872..1432;
  bottom-left −152..408; bottom-right 872..1432 (all off-screen); center
  360..920 and home 12..1268 on-screen.
- **Preview stacking:** opening terminal, chat, and camera together at 390×844
  produced three cards at `left 120, top 597, 281×191`; at 1280×800, three at
  `left 120, top 553, 320×191`. A drag aimed at the terminal grip moved only
  the camera card (the last DOM child, topmost).
- **Reset row:** moving the canvas chip to top-left and opening Settings →
  "Reset chip positions" rendered `disabled: true` with row text
  `Reset chip positionsNothing to resetReset`.
- **Avatar mute wording:** the same Settings page rendered
  `Avatar muteOrb speaks and comments · This session onlyOFF` even though
  `shell_layout` restores `avatar.muted=true` on a fresh load.

## 6. Findings, ranked

### 6.1 Menu partial save replaces every unnamed group with registry order — fixed 2026-12-25

**Fixed in the follow-up slice:** `saveMenuArrangement` now loads the stored
document, overlays only the requested groups, and normalizes the result;
`scripts/menu-arrangement.test.ts` pins a second partial save preserving the
first group's order and API.md matches. The original audit record follows.

`saveMenuArrangement` (`server/src/actions/menu.ts` 98–118) calls
`normalizeMenuArrangement(args)` and writes the result; it never loads the
current row. `normalizeMenuArrangement` fills every group the request did not
name from `CONTROL_REGISTRY` (38–60). So a caller that names only `controls`
silently resets a previously stored `camera` order (and every other group).

This contradicts the pass guide's contract (`server/src/actions/guides.ts`
line 16: "naming only the groups you change; ids you leave out keep their
place after the named ones") and the intuitive "partial" contract; `API.md`
680–683 and the `menu.ts` comment currently describe the replacement
behaviour, so the fix must pick one contract — merging with the current stored
document, as `chips.ts` and `shell.ts` already do, is the consistent choice.
`scripts/menu-arrangement.test.ts` only tests single saves and never saves one
group after another.

### 6.2 Input-bar corner presets and restored spots put the bar off-screen — fixed 2026-12-25

**Fixed in the follow-up slice:** `preview-drag.ts` now exports
`inputBarWidthFor` and `inputBarPositionFromSpot`; `App.tsx` clamps every
stored/preset centre spot against the viewport and the bar's measured width/
height on render (and re-clamps on resize), while keeping the stored centre
percent semantics. `scripts/inputbar-commands.test.ts` pins all presets at
390×844 and 1280×800 plus a wiring check. The original audit record follows.

`CHIP_SPOT_PRESETS` (`App.tsx` 671–678) is shared by the chips and the input
bar. It was sized for 40 px chips; the input bar is `min(560px, 92vw)` wide and
is positioned by its **centre** (`translate(-50%,-50%)`, App 1613–1622). A
`10%`/`90%` centre therefore overflows the viewport by roughly half the bar's
width. `inputbar.move` (1506–1510) and the orb's `inputbar.command` both route
through these presets.

Restoring a saved input-bar spot also applies the raw percentage with no
clamp (1614–1622), unlike preview cards, which convert and clamp through
`previewPositionFromSpot` (`preview-drag.ts` 78–92). A spot saved by dragging
on one viewport can therefore leave the viewport after rotation or resize, and
the four presets always do. A pure clamp/placement helper and a test at
390×844 and 1280×800 would close both paths.

### 6.3 "Reset chip positions" ignores newer chips and the preview/input-bar pieces — fixed 2026-12-25

**Fixed in the follow-up slice:** `preview-drag.ts` exports
`hasShellPositionsToReset`; the row now checks all six chip spots, the basket,
all three preview spots, and the input bar's spot and tint, and its handler
clears all of them on the server document and in live state. Clearing a
preview spot also returns an already-open preview card to its default anchor
(`preview-shell.tsx`). `scripts/chip-arrangement.test.ts` pins the coverage
and the App reset wiring. The original audit record follows.

`renderMenuControl`'s `"chip-positions-reset"` branch (`App.tsx` 9221–9254)
computes `moved` from `chipSpots.dock/camera/chat/terminal` and `chipBasket`
only. It omits `canvas`, `avatar`, all three preview spots, and the input bar's
spot/color; its handler resets only chip spots + basket. Consequently:

- moving only the canvas or avatar chip leaves the button disabled with
  "Nothing to reset";
- moving a preview card or the input bar, then asking reset, leaves them
  moved;
- the sub-line and aria label still name only "dock, camera, chat, terminal"
  (9234, 9239), and the registry row (`registry.ts` 479–486) matches the old
  chip list.

`resetAllSettings` (`App.tsx` 8134–8159) likewise resets chip spots/basket,
approval gates, voice, transcript-adjacent toggles, section settings, orb
voice, dock mode, and wallpapers, but not preview spots, input-bar spot/color,
avatar skin/scale/mute, transcript/canvas visibility, or terminal modes. The
"Defaults for everything above" label overpromises.

### 6.4 Control registry inventory and metadata have drifted — fixed 2026-12-25

**Fixed in the follow-up slice:** `CONTROL_REGISTRY` now carries stage rows for
`canvas-chip`, `avatar-chip`, `input-bar` (replacing the old `ask-bar` row), and
`preview-terminal` / `preview-chat` / `preview-camera`; `transcript`,
`canvas-app`, and `avatar-mute` carry `persisted: true`.
`scripts/menu-registry.test.ts` pins the stage shell control ids and the exact
persisted set, and `scripts/avatar-self-commands.test.ts` now asserts the
persisted mute row. The original audit record follows.

`client/src/registry.ts`'s opening rule is that the registry is the whole
inventory and "nothing exists only as a gesture or a chip" (1–25, 504–506).
Today:

- **Missing rows:** `canvas` chip, `avatar` chip, `preview.terminal` /
  `preview.chat` / `preview.camera` open/close/expand, and the input-bar piece
  have no `CONTROL_REGISTRY` entry. The stage group (507–633) lists only the
  dock, camera, chat, and terminal chips. Opening previews and hiding the
  input bar are reachable only by voice or the orb's explicit-ask subset; the
  input bar's only on-screen affordances are its drag grip and, once hidden,
  the restore pill.
- **Stale `persisted` flags:** `transcript` (registry 141–147), `canvas-app`
  (287–293), and `avatar-mute` (454–460) are all restored from `shell_layout`
  (`App.tsx` 2572–2579, `server/src/actions/shell.ts` 84–111), but none
  carries `persisted: true` — and `avatar-mute`'s test explicitly asserts the
  flag is absent. `App.tsx` 8163 turns `def.persisted` into "Saved" vs "This
  session only", so the Settings row visibly says "This session only" for
  avatar mute while the value survives reload (verified live).
  `scripts/avatar-self-commands.test.ts` 79–82 pins the stale claim rather
  than the implementation.
- **Unused registry metadata:** `shortcuts` (registry 76–79) has no consumer in
  the client or server (`grep` finds only its declaration and data), and tests
  do not check registry completeness or `persisted` against the shell-layout
  fields.

### 6.5 Multiple preview cards stack exactly on top of each other — fixed 2026-12-25

**Fixed in the follow-up slice:** `preview-drag.ts` exports
`previewDefaultPosition`; each preview kind gets a fixed slot in the stack
(terminal keeps the original bottom-left anchor, chat and camera stack above
it with an 8px gap, compressing on short viewports) and every default clamps
fully on screen with an 8px margin. `PreviewShell` applies the clamped default
when no spot is saved, re-applies clamped saved spots on viewport resize, and
still returns to the default on reset.
`scripts/preview-terminal.test.ts` pins distinctness, clamping, and non-overlap
at 390×844 and 1280×800 plus the compressed short-viewport case. The original
audit record follows.

All three cards default to the same `PreviewShell` anchor
(`fixed bottom-14 left-[7.5rem] z-[36]`, `preview-shell.tsx` 144), and the
shell has no per-kind offset. Opening more than one without dragging leaves
only the last rendered card (camera) clickable; the terminal and chat cards
are underneath it. The live probe confirmed all three at identical rectangles
and that a drag aimed at the terminal grip moved the camera card.

The default anchor is also not clamped: at 390 px width the card is 281 px
wide starting at 120 px, ending at 401 px (11 px past the right edge); at
320 px it overflows by about 30 px. The clamped path only exists when a spot
is loaded or a drag ends.

### 6.6 Preview session/copy nuance: terminal preview picks the first running session

`previewSession` is `terminalSessions.find(s => s.state === "running") ??
terminalSessions[0] ?? null` (App 1626–1629), while the full terminal window
tracks its own active tab (`terminal-window.tsx` 1046–1048). With two live
sessions, the preview can show a different session than the active terminal
tab; there is no selector or follow-the-active-tab link. Chat preview reads the
chat page's `pageChat`, while the stage's `chatLog` is a separate list — which
is correct for the named "chat preview", but worth recording because "chat"
is two stores.

### 6.7 API.md and the wiring-map seed are out of step with the documents — fixed 2026-12-25

**Fixed in the follow-up slice:** `API.md`'s chip-arrangement section now
documents `preview.{terminal,chat,camera}`, `inputBar.{spot,color}`, partial
merge semantics, and the full request/response shapes.
`server/src/robotMapSeed.ts` now carries `store-menu`, `store-chips`,
`store-shell`, `found-preview`, and `found-inputbar` (72 nodes / 115 edges,
version 12), updates `ins-menu` to name the shell layout, and
`server/src/actions/map.ts` upgrades stored v10 maps to those pieces once
(v11) and refreshes the stored legacy `ins-menu` text to the current guide
(v12). README/ARCHITECTURE/HARNESS counts are synced.
`scripts/map-seed-docs.test.ts` pins the new nodes, edges, current version,
the upgrades' idempotence, API.md fields, and the matching schema tables. The original audit record follows.

- `API.md` 693–728 documents `getChipArrangement` / `saveChipArrangement` as
  `{ version, spots, basket, stored }` only. The real schema (`chips.ts`
  51–99) also carries `preview.{terminal,chat,camera}` (left/top percents) and
  `inputBar.{spot,color}` (centre percent + tint). The response in a live probe
  contains both; the doc does not.
- `server/src/robotMapSeed.ts` still builds 67 nodes. Its storage group
  (112–124) has no `menu_arrangement`, `chip_arrangement`, or `shell_layout`
  nodes, its foundation group has no preview-shell or input-bar piece, and
  `ins-menu` (63) still describes only the menu arrangement, not the shell
  layout document. `AGENTS.md` says the seed map stays one-to-one with the
  code's composition; it currently predates the UI Manager documents.
- `API.md` 680–683 and `guides.ts` line 16 describe different partial-save
  semantics for the menu (finding 6.1).

### 6.8 Duplicated vocabularies are only partly pinned

`PREVIEW_COMMANDS` and `INPUTBAR_COMMANDS` are pinned against the avatar's
`AVATAR_*` lists by tests, and the App handler records are pinned against the
client tables. But `CHIP_IDS` (client settings, server chips, avatar library)
and `CHIP_COLORS`/`CHIP_COLOR_HEX` (App, server chips, avatar library) are
three-way copies with no shared import or equality test; adding a chip or
colour requires three edits. The chip command seam (`interface-robot:chip-command`)
also has no shared client table with a meta validator, unlike the other
command families.

## 7. Smallest slice (recommended order)

**Slice A — fix the persisted-document and placement defects without changing
architecture:**

1. **(done 2026-12-25)** Make `saveMenuArrangement` merge named groups into
   the current stored document (load current under the same action, overlay
   requested groups, normalize), and add a regression test that saves one group
   after another and asserts the first group's order survives. Align `API.md`
   and the guide wording with that contract.
2. **(done 2026-12-25)** Add a pure input-bar placement helper in
   `preview-drag.ts` (clamp the measured bar inside the viewport) and use it
   both for `CHIP_SPOT_PRESETS` on `inputbar.move` and for restoring a saved
   `inputBar.spot`; add unit tests for 390×844 and 1280×800. Alternatively give
   the input bar its own safe presets computed from the bar width; the clamp is
   still needed on restore.
3. **(done 2026-12-25)** Extend `"chip-positions-reset"` to count and reset
   `canvas`, `avatar`, `preview.*`, and `inputBar.*` (and update its wording/
   aria label), or split a separate "reset card positions" button if the owner
   prefers the old meaning. Decide the same for "Reset all settings".

**Slice B — sync the registry and documentation:**

4. **(done 2026-12-25)** Add registry rows (and menu handling if they should
   be user-visible) for the canvas/avatar chips, the three preview cards, and
   the input-bar piece; correct `persisted` on `transcript`, `canvas-app`, and
   `avatar-mute`; update the stale test assertion in
   `avatar-self-commands.test.ts`; add a registry completeness/metadata test.
5. **(done 2026-12-25)** De-duplicate the preset/overlap default (give each
   preview kind a distinct default anchor or offset, and clamp the default
   anchor on narrow viewports).
6. **(done 2026-12-25)** Add the three UI documents, preview shell, and
   input-bar piece to `server/src/robotMapSeed.ts`; update `API.md`'s
   chip-arrangement section and the `ins-menu` detail.

**Not a slice:** moving the preview cards or input bar into a detached window,
or letting a brain pass command previews/input bar (only the local voice
matcher and the orb's explicit-ask subset drive them today). Those are
product/architecture decisions, not seam fixes.

## 8. What must not change

- A basketed chat chip stays retrievable from the tray/restore pill on both pages
  (2026-12-25 change; previously the chat chip was basket-protected). The
  protected menu controls (`chat-chip`, `menu-button`, `camera-power`) stay at
  their registry positions in the menu arrangement whatever a stored document
  says.
- The preview contracts: terminal is a read-only second attach (no input or
  resize frames to the shared PTY), chat sends nothing, camera never wakes or
  starts the camera and stays blank when the stage is blank/hidden.
- The input bar remains the actual bar, not a preview copy; hiding it leaves
  the restore pill.
- The 52 action names and their zod schemas; the 0–1000 coordinate grid and
  the 3-target/3-track caps; slot size caps and edit modes; per-session
  conversation memory.
- The UI Manager / supervisor split (`docs/ui-manager-boundary.md`): document
  writes only, no process lifecycle in the registry/menu/chip actions.
- The current protected/command-table ids and event names (`interface-robot:preview-command`,
  `interface-robot:inputbar-command`, `interface-robot:chip-command`) unless
  a later slice deliberately migrates them with tests.

## 9. Verification plan for the follow-up slice

1. Unit: new menu merge test (two sequential partial saves, both groups
   preserved; protected controls still fixed); pure input-bar clamp tests at
   390×844 and 1280×800; registry completeness/persisted-flag test; existing
   six test files stay green.
2. Throwaway Playwright (same setup as this audit): every `inputbar.move`
   preset's bounding box inside the viewport; saved corner spot remains
   on-screen after reload; moving only canvas/avatar/preview/input bar enables
   Reset chip positions and reset returns all to home/anchor; opening all
   three previews gives three distinct non-overlapping cards; fresh load shows
   "Saved" for avatar mute (or whatever the chosen label is) and restores it.
3. HTTP: `saveMenuArrangement` partial calls preserve unnamed groups;
   `getChipArrangement` response matches the updated `API.md` shape; docs and
   seed map node counts updated together.
