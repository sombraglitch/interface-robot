# Capability migration checklist

Read-only inventory derived from `client/src/registry.ts` (66 `CONTROL_REGISTRY`
entries: 46 rendered menu controls + 20 stage inventory rows), the command
tables, and the capability bridge. Last updated 2026-12-27.

## Legend

| Field | Values |
| --- | --- |
| **Permission** | `user` = local UI / local typed command; `U+desc` = user and capability descriptor; `orb` = direct-talk orb action (subset noted); `explicit` = server sanitizer requires `explicitAsk`; `P` = protected menu-arrangement position; `R-pass` = main Robot pass order; `RO` = read-only info |
| **Risk** | `low` = cosmetic/read-only/session toggle; `med` = changes camera/overlay/UI state or starts work; `high` = camera hardware/privacy, code execution, destructive reset, or security gates |
| **Status** | `legacy` = real handler through the menu/command table only, no capability descriptor; `descriptor` = registered in `client/src/capability-catalog.ts` and bridge; `tested` = covered by shared/unit + throwaway authored-button checks; `live-proven` = exercised end-to-end on the live deployment at phone width (390×844) |
| **Ledger** | `shell_layout` = UI Manager server document; `session` = React/session only; `canvas_state` = persisted canvas memory; `chip_arrangement` = chip/preview/input ledger |

## Summary

- **Total registry controls:** 66 (Controls 4, Camera 10, Windows 11, Settings 21, Stage 20).
- **Descriptor-backed now (25 descriptor ids across 12 registry entries + 1 extra toggle id):**
  - `transcript.toggle` plus `transcript.show` / `transcript.hide` (registry row `transcript`) — **live-proven**
  - Batch one: `chat.show` / `chat.hide` (row `chat-chip`), `canvas.show` / `canvas.hide` (row `canvas-chip`), `menu.open` / `menu.close` (row `menu-button`), `inputbar.hide` / `inputbar.show` (row `input-bar`) — **live-proven** by representative panel proof (2026-12-26: accessible authored panel buttons pressed live on the deployment and working, and the paired buttons' active states flip correctly from `data-capability-active`; some opposite buttons become inaccessible when the panel/page hides, so not every id was directly tapped)
  - Batch two: `preview.terminal.open`, `preview.terminal.close` (row `preview-terminal`), `preview.chat.open`, `preview.chat.close` (row `preview-chat`), `preview.camera.open`, `preview.camera.close` (row `preview-camera`), `basket.tray.hide`, `basket.tray.show` (row `chip-basket`) — **live-proven** (2026-12-26: the visible batch-two preview terminal/chat/camera and basket rows were live-tested on the deployment; all work). `dock.open`, `dock.close` (row `window-dock`) — **live-proven** (robot-tester full run passed on the deployment, including dock open/close; see the robot-tester pattern in step 6). `dock.windows` (row `window-dock`), `dock.library` (row `tool-library`) — **descriptor · tested** only, fenced and not canvas-proven unless separately tested on a user surface. `dock.library`/`dock.windows` are user-surface only (`avatarSubset: false`): the orb subset stays `dock.open`/`dock.close`, so canvas-authored taps on the list pair are refused by the bridge while stage placements (caller `"user"`) invoke them.
  - Batch three: `terminal.show`, `terminal.putAway` (row `terminal`) — **descriptor · tested · live-proven** (2026-12-27: owner-reported 3× both-sides run on the live app; Robot-authored toggles worked. An earlier automated robot-tester recreation was inconsistent, but a fresh automated robot-tester run across capabilities also worked. The reusable tester template remains the required proof path—not lucky generation). See the batch‑three audit notes for the full terminal/library classifications.
- **Legacy UI-only controls:** 54 registry entries (still real handlers through `renderMenuControl`, command events, or gestures).
- **Paired descriptor semantics:** for every descriptor, `active=true` only when that descriptor's own target state is true. Examples: `transcript.hide` is active when the transcript is hidden, `chat.hide` when the canvas page is active, `canvas.hide` when the canvas is hidden, `menu.close` when the menu is closed, `dock.library` only when the dock is open on the library list (and `dock.windows` only when open on saved windows — both inactive when the dock is closed). `transcript.toggle` keeps `active=true` = transcript shown/ON and `active=false` = hidden/OFF.
- **Observer hard fence:** `AVATAR_OBSERVER_COMMANDS` is exactly these 9 ids: `face.set_emotion`, `eyes.look`, `body.spin`, `body.bounce`, `body.squish`, `body.glitch`, `fx.hearts`, `fx.ripple`, `glow.pulse`.

## Controls tab

| Control (id · label) | Handler | State meaning | Permission | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| `live-ai` · Live AI | `toggleLive()` → `applyTrackingOrder("on"/"off")`; menu `MenuSwitch` | ON: Live AI/tracking watching (`liveMode`, `trackingOn`, `activeTracker`); OFF: only asks | user; R-pass tracking gate | med | legacy |
| `tracker` · Tracker | `setActiveTracker(id)` (`TRACKER_CYCLE`: off/objects/hands/body) | Active tracker one at a time (`activeTracker`); availability `feed` | user; R-pass `tracker` | med | legacy |
| `panels` · Panels | `setDeckOpen(o => !o)` | `deckOpen`: inspector/controls deck shown | user | low | legacy |
| `transcript` · Transcript | Menu switch → `runChatCommandRef.current("transcript.toggle")`; descriptors `transcript.toggle/show/hide` | ON: transcript shown (`shell_layout.chat.transcriptHidden=false`); OFF: transcript hidden (`true`, default) | U+desc; orb subset show/hide; observer fence strips; explicitAsk false | low | **descriptor · tested · live-proven** |

## Camera tab

| Control (id · label) | Handler | State meaning | Permission | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| `camera-power` · Camera | `stopCamera()` / `startCamera({keepChat:true})` | ON: `source !== "none"` (camera/video/photo feed up); OFF: no feed, chat/canvas live | user; P; orb `camera.on/off` explicit; R-pass camera order (instruction-gated) | high | legacy |
| `selfie-flip` · Selfie camera | `setFacingAndRestart(facing === "user" ? "environment" : "user", true)` | ON: front/selfie (`facing="user"`); OFF: rear | user; R-pass `camera:"selfie"/"rear"` | med | legacy |
| `look` · Look | `requestLookAround()` | One hidden-camera look (`looking`); feed stays hidden | user; R-pass `camera:"look"` (gated) | med | legacy |
| `media` · Media | `mediaInputRef.current?.click()` | Picks local photo/video as the feed (`source="photo"/"video"`) | user only (device picker) | med | legacy |
| `pause-resume` · Pause feed | `toggleRunning()` | ON: feed paused (`running=false`); availability `feed` | user | low | legacy |
| `flashlight` · Flashlight | `setTorch(!torchOn)` | ON: phone torch on (`torchOn`); availability `live-camera` | user; R-pass `flashOn/flashOff` | med | legacy |
| `hide-feed` · Hide feed | `applyFeedHidden(!feedHidden)` | ON: feed hidden from screen while camera keeps running (`feedHidden`); availability `live-camera` | user; R-pass `hideFeed/showFeed` | med | legacy |
| `restart-camera` · Restart camera / Use camera | `startCamera()` | Restarts live stream or leaves media feed; availability `feed` | user; R-pass `camera:"on"` | med | legacy |
| `live-camera-return` · Back to live camera | `startCamera({keepChat:true})` | Leaves picked photo/video for live camera; availability `media-source` | user | low | legacy |
| `restart-video` · Restart video | `restartSimulated()` | Replays picked video from start; availability `video-source` | user | low | legacy |

## Windows tab

| Control (id · label) | Handler | State meaning | Permission | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| `window-dock` · Window dock | closes menu; `dispatchDockCommand("dock.open")`; descriptors `dock.open`, `dock.close`, `dock.windows` | Raises orb dock (`dockOpen`); `dock.windows` raises it on the saved-windows list (`shell_layout.dock.mode`) | U+desc open/close (orb subset); `dock.windows` user-only descriptor; orb subset open/close only | low | **descriptor · tested · live-proven** (dock.open/close robot-tester full run passed; dock.windows fenced user-only, not canvas-proven) |
| `tool-library` · Tool library | closes menu; `dispatchDockCommand("dock.library")`; descriptor `dock.library` | Raises orb dock on library list (`dockOpen` + `shell_layout.dock.mode=library`) | U+desc user-only (`avatarSubset: false`); orb cannot switch lists | low | **descriptor · tested** (dock.library fenced user-only, not canvas-proven unless separately tested) |
| `saved-captures` · Saved captures | closes menu; `setShowCaptures(true)` | Saved captures overlay open | user | low | legacy |
| `history` · History | closes menu; `setShowHistory(true)` | Asked-regions history overlay open | user | low | legacy |
| `new-tab` · New tab | closes menu; `openNewTab()` | Adds a blank canvas tab (max 12; `canvas_tabs`) | user | low | legacy |
| `terminal` · Terminal | closes menu; `toggleTerminalSurface()`; descriptors `terminal.show`, `terminal.putAway` → `openTerminalSurface()` / `putTerminalAway()` | Terminal window open/away (`terminalOpen`, session; shell_layout terminal keys hold mode/font) | U+desc show/putAway (orb subset); other terminal commands stay command-table only (see audit notes) | med | **descriptor · tested · live-proven** (owner-reported 3× both-sides run; Robot-authored toggles worked; fresh automated robot-tester run across capabilities also worked; reusable template required) |
| `canvas-app` · Canvas app | closes menu; `setCanvasHidden(v => !v)` | Button says Hide/Show; toggles canvas creation visibility (`shell_layout.canvas.hidden`) | user | low | legacy |
| `clear-overlay` · Clear overlay | `clearOverlay()` — closes active tab or empties slots with explicit-empty save | Clears current canvas creation; saved dock copies stay | user; R-pass clear only when asked | high | legacy |
| `overlay-code` · Overlay code slots | textareas write `setSlots` (HTML/CSS/JS) | Current slots, persisted in `canvas_state`; errors shown from `ovError` | user; R-pass slot edits | high | legacy (info/editor) |
| `canvas-memory` · Canvas memory | shows `creations`; “Forget my canvas memory” → `clearMemoryRef.current()` | Build-log rows in `canvas_creations` | user; R-pass canvas memory | high | legacy (info) |
| `targeting-config` · Targeting config (JSON) | read-only JSON of `targeting` | Current targeting config (`active`, up to 3 targets) | user; R-pass targeting field | low | legacy (RO) |

## Settings tab

| Control (id · label) | Handler | State meaning | Permission | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| `approval-gates` · Approval gates | `setApprovalGates(next)` → server `approval_gate_state` + localStorage mirror | ON: agent asks before external/computer actions; OFF: runs without asking | user only; R-pass cannot flip mute, no gate in order | high | legacy (persisted) |
| `voice-canvas` · Voice replies · canvas | `toggleVoice()` / `setVoice` | ON: canvas answers speak aloud (`voiceOn`, session) | user; local voice phrases | low | legacy |
| `voice-chat` · Voice replies · chat | `setChatAudio(!chatAudioOn)` | ON: chat-page replies speak automatically (session) | user; chat page header shortcut | low | legacy |
| `react` · React | `setReactOn(next)` → localStorage `interface-robot.react-to-camera.v1` | ON: notices and reacts to camera events (`reactOn`, default true) | user; robot cannot toggle | med | legacy (persisted) |
| `auto-label` · Auto label | `setAutoLabelOn(o => !o)` | ON: detector labels on targeting lock-ons (session, default true) | user | low | legacy |
| `hand-occlusion` · Hand occlusion | `setHandOcclusion(v => !v)` | ON: tracked hand occludes overlays (session, default true) | user | low | legacy |
| `canvas-clipboard` · Canvas clipboard | `setCanvasClipboardOn(on => !on)` | ON: native select/copy/paste menu on canvas/terminal (session) | user | low | legacy |
| `sections` · Section analysis | `setAnalysisMode(next)`; `saveSectionSettings` | ON: Live AI reads 10s sections; OFF: single frames (localStorage key) | user; R-pass cannot force mode? | med | legacy (persisted) |
| `section-length` · Section length | `setSectionSecs(-1/+1)`; `saveSectionSettings` | Seconds per section, 3–15 (default 10) | user | low | legacy (persisted) |
| `edge-threshold` · Edge threshold | `setThreshold(range 30–140)` | Edge-detection sensitivity (session) | user | low | legacy |
| `wallpaper-intro` · Intro wallpaper | `applyWallpaperResult({intro})`; Ask robot prefills bar; Reset clears to default | Saved intro wallpaper in `wallpaper_state.intro`; default binary rain | user; R-pass `wallpaper` order only on ask | low | legacy (persisted) |
| `wallpaper-canvas` · Canvas wallpaper | same for `wallpaper_state.canvas`; default wireframe space | Saved canvas wallpaper | user; R-pass `wallpaper` order only on ask | low | legacy (persisted) |
| `dock-opens-as` · Dock opens as | `setDockMode("windows"|"library")` | Dock form: orb = windows, tool = library (`shell_layout.dock.mode`, localStorage cache) | user; R-pass `layout.dock.mode` | low | legacy (persisted) |
| `avatar-skin` · Avatar skin | `setAvatarSkin(skin)` + `interface-robot:set-avatar-skin` | Orb/Retro/3D (`shell_layout.avatar.skin`, localStorage) | user; R-pass `layout.avatar.skin` | low | legacy (persisted) |
| `avatar-mute` · Avatar mute | `setAvatarMuted(v => !v)` | ON: orb quiet (`shell_layout.avatar.muted`); poke can unmute | user only; no pass order | low | legacy (persisted) |
| `orb-voice` · Orb voice | `setOrbVoice("api"|"synth")`; localStorage `interface-robot.orb-voice-source.v1` | API TTS vs local eSpeak NG voice | user | low | legacy (persisted) |
| `supervisor-status` · Supervisor status | `getSupervisorStatus({})` query; Refresh button | Read-only typed supervisor report | user; RO | low | legacy (RO) |
| `chip-basket` · Chip basket | per-chip `putBasketTargets` / `takeBasketTargets`; descriptors `basket.tray.hide`, `basket.tray.show` → `persistBasketTrayHidden` | Basket contents + `trayHidden` in `chip_arrangement`; all chips incl. chat allowed | U+desc hide/show; orb `chips.basket` + `basket.command` (observer strips; explicitAsk false in descriptor, legacy sanitizer branch true) | low | **descriptor · tested · live-proven** (hide/show live-tested 2026-12-26; move/recolor legacy command-table only) |
| `chip-positions-reset` · Reset chip positions | resets chip spots/basket/preview/input/tray through `saveChipArrangement` | Resets `chip_arrangement` positions/tray; does not reset settings | user | low | legacy (persisted) |
| `reset-all-settings` · Reset all settings | two-tap `resetAllSettings()` | Resets listed settings/chip positions/wallpaper; saved windows/captures/canvas remain | user only | high | legacy |
| `how-it-works` · How it works | static details text | No state | user; RO | low | legacy (RO) |

## Stage inventory (not rendered in the menu sheet)

| Control (id · label) | Handler | State meaning | Permission | Risk | Status |
| --- | --- | --- | --- | --- | --- |
| `chat-chip` · Chat / canvas chip | Stage & chat-page button → `runChatCommandRef.current("chat.toggle")` | Current page: canvas or chat (`shell_layout.chat.page`) | U+desc `chat.show/hide`; legacy `chat.toggle` user-only; orb subset show/hide | low | **descriptor · tested · live-proven**; toggle legacy |
| `menu-button` · Menu button | Input-bar menu button → `runMenuCommandRef.current("menu.toggle")` | Menu sheet open/closed (`menuOpen`, session) | U+desc `menu.open/close`; legacy `menu.toggle`; orb subset open/close/toggle | low | **descriptor · tested · live-proven**; toggle legacy |
| `dock-chip` · Dock chip | `toggleDockChip()` (useDock); drag handlers | Dock raised/hidden (`dockOpen`); form from `dockMode` | user | low | legacy |
| `camera-chip` · Camera chip | camera chip wrapper/dropdown → `camera.*` handlers | Same camera state as Camera tab; availability-independent chip | user; orb camera.on/off explicit; R-pass camera order | med | legacy |
| `terminal-chip` · Terminal chip | `TerminalChip` → `toggleTerminalSurface()`; long press `openTerminalSurface({fullscreen:true})`; descriptors `terminal.show`, `terminal.putAway` | Terminal window visibility; sessions in `terminal_registry` | U+desc show/putAway (orb subset); orb view-only terminal.command otherwise | med | **descriptor · tested · live-proven** (same owner-reported 3× both-sides run; fresh cross-capability tester run also worked; reusable template remains required) |
| `canvas-chip` · Canvas chip | Stage button → `setCanvasHidden(v => !v)` | Canvas creation hidden/shown (`shell_layout.canvas.hidden`) | U+desc `canvas.show/hide`; orb subset show/hide/toggle | low | **descriptor · tested · live-proven**; toggle/clear legacy |
| `avatar-chip` · Avatar chip | Stage button → `setAvatarMuted(v => !v)` | Orb muted (`shell_layout.avatar.muted`) | user only | low | legacy |
| `robot-tap-talk` · Tap robot to talk | Perch robot → `toggleMic()` | Voice recognition listening state (`listening`) | user gesture; not a command id | low | legacy (gesture) |
| `input-bar` · Input bar | Form; grip drag; descriptors `inputbar.hide/show/move/recolor`; `interface-robot:inputbar-command` | `inputBarHidden` (session); spot/tint in `chip_arrangement.inputBar` | U+desc hide/show; orb subset hide/show/move/recolor; explicitAsk false in descriptor, legacy sanitizer branch true | low | **descriptor · tested · live-proven**; move/recolor legacy |
| `preview-terminal` · Terminal preview | `PreviewShell`; descriptors `preview.terminal.open`, `preview.terminal.close`; runtime placement hidden unless requested | Preview open (session) + `chip_arrangement.preview.terminal` spot | U+desc open/close; orb subset 12 preview commands; explicitAsk false in descriptor, legacy sanitizer branch true | low | **descriptor · tested · live-proven** (open/close live-tested 2026-12-26; fullscreen/move legacy command-table only) |
| `preview-chat` · Chat preview | `PreviewShell`; descriptors `preview.chat.open`, `preview.chat.close` | Preview open (session) + `chip_arrangement.preview.chat` spot | same | low | **descriptor · tested · live-proven** (open/close live-tested 2026-12-26; fullscreen/move legacy command-table only) |
| `preview-camera` · Camera preview | `PreviewShell`; descriptors `preview.camera.open`, `preview.camera.close` (preview card only — never camera power) | Preview open (session) + `chip_arrangement.preview.camera` spot | same | low | **descriptor · tested · live-proven** (open/close live-tested 2026-12-26; fullscreen/move legacy command-table only) |
| `chat-map` · Wiring map (chat mode) | Chat page Map button → `setChatMapOpen`; `lightChatMap`; no stage control or command id | `chatMapOpen`/`chatMapExpanded`/`chatMapFocus` session | user; chatReply `showMap`/`mapFocus` | low | legacy (no command id) |
| `swipe-orb-flip` · Swipe up on orb / tool | useDock orb swipe → `flipOrbForm()` | Flips `dockMode` windows ↔ library; persist `shell_layout.dock.mode` | user gesture | low | legacy (gesture) |
| `drag-chips` · Drag chips anywhere | chip pointer handlers → `saveChipSpots` + `saveChipArrangement` | Chip spots in `chip_arrangement.spots` (+ localStorage cache) | user gesture | low | legacy (gesture) |
| `pinch-window-icon` · Pinch window to icon / drag to orb | useDock pinch detection → `windowIsIcon`; drag icon to orb → dock save | Window shrunk to icon, then saved in `dock_windows` | user gesture | med | legacy (gesture) |
| `pinch-zoom-pan` · Pinch zoom / pan overlay | stage pointer/wheel handlers (`viewRef`, `viewScalePct`) | Overlay scale 0.25–4 and pan, session | user gesture | low | legacy (gesture) |
| `tap-rectangle` · Tap a rectangle | stage pointer selection | `selectedId` / `zoomId`, session; availability `feed` | user gesture; R-pass `focusTrackId` | low | legacy (gesture) |
| `capture-still` · Capture & save still | `captureTrack(track)` from zoom/selection sheet or local command | Row in `captures` + image blob | user; R-pass `saveCapture` only when asked | med | legacy |
| `voice-commands` · Voice commands | Tap robot → `toggleMic()`; Web Speech recognition; local command interpreter | `listening` + `question` transcript | user | low | legacy |

## Repeatable process for the next capability

1. **Inventory first.** Add the control to this checklist with its existing handler, state meaning, permission/fence, risk, and status `legacy`.
2. **Keep the command table as the vocabulary.** Use the existing id from `client/src/*-commands.ts` (never invent a second id) and make sure it is in the typed `Record<*CommandId, handler>` in the App/hook.
3. **Register a spec in `client/src/capability-catalog.ts`.** Set `label` from the command meta, `family`, `target` (`"on"` or `"off"`), `stateSemantics: { activeMeans, inactiveMeans }`, `params` (`{}` for a boolean/action, enum params for selectors), `permission` (`explicitAsk`, `observer: false`, `avatarSubset` only if the orb may call it), `ledger` (`shell_layout` key or `session`), and `ack` (`includesState`, `includesChanged`, `errorCodes`). Every value is required: `defineCapability` throws if any is missing.
4. **Register via `defineCapability` in App.** Supply only:
   - `current()` reading live React state/ledger (returns `{ active: boolean, ... }`);
   - `invoke()` calling the existing handler (never duplicate logic).
   - For persisted shell booleans use `commitShellBoolean` so local state, the awaited `saveShellLayout` call, rollback, notice, and ack (`{ ok, changed, state, ledger }`) stay truthful.
5. **Shared tests and consistency guards cover it automatically.** `scripts/capability-descriptors.test.ts` iterates the catalog and checks valid invoke, current state, ack, ledger/persistence class, observer/agent/canvas permissions, invalid params, duplicate-id rejection, checklist/catalog drift, and that registered ids have no special-case execution paths outside `CAPABILITY_SPECIAL_CASE_ALLOWLIST`. Add any control-specific assertions if needed. Run `bun test scripts/capability-descriptors.test.ts`, then the full suite, `bun run typecheck`, and `scripts/privacy-check.sh`.
6. **Verify authored HTML + reload.** Put a real `<button data-capability="<id>">…</button>` in the HTML slot and confirm:
   - initial `aria-pressed` / `data-capability-active` match state;
   - user tap changes state and both the canvas and menu row redraw;
   - an external `interface-robot:*` command changes it again;
   - reload preserves both the descriptor state and the placement ledger;
   - observer/agent/canvas fences still refuse where expected.
   - Worked example — the saved dock panel headed “CAPABILITY LAB / Visibility toggles” (inspected in its stored slots, 2026-12-26): five rows (transcript, chat, canvas, menu, input bar), each with a SHOW/HIDE `data-capability` pair (`transcript.show/hide`, `chat.show/hide`, `canvas.show/hide`, `menu.open/close`, `inputbar.show/hide` — menu's pair is labeled SHOW/HIDE), plus a TOGGLE trigger and a 3× timer trigger per row. Its CSS renders each pair's state solely from `[data-capability-active="true"/"false"]` (with `aria-pressed` as the same-value mirror). Its JS keeps **no cached local on/off variable**: TOGGLE and each timer flip re-read the row's SHOW button (`dataset.capabilityActive` / `aria-pressed`) at invocation time, pick the opposite id, and call `api.invokeCapability(id)`; the 3× button flips three times three seconds apart (`api.after(3000, …)`), re-reading the attribute before every flip and re-enabling only after the third — that is the repeated-trigger proof that external invocations stay in step with host state. The TOGGLE/3× triggers themselves carry no active styling; the pair buttons are the state readout. (If a panel listens for `interface-robot:capability-state`, the host event detail is `{ capabilityId, active, state, result }` dispatched on the button element — read those fields from the element, not a guessed local.)
   - Record the proof honestly as *representative* when some buttons cannot be tapped: a paired opposite button can become inaccessible when its own action hides the panel/page (e.g. `canvas.hide` hides the panel, `chat.show` leaves the canvas page, `menu.open` covers the panel). Live-proven then means the accessible buttons were tapped live, the paired states were seen flipping correctly in `data-capability-active`, and the record says not every id was directly tapped.
   - Fresh window per batch: each new batch gets its own fresh isolated editable Lab window for its proof — do not keep growing the previous batch's proven panel/list (keep proven rows as the historical record; give the new batch a clean panel so its visible buttons and state flips are unambiguous).
   - Scrollbar rule: any long panel needs a functional scrollbar (the panel scrolls at phone width so every row is reachable; rows trapped below the fold with no way to scroll to them do not count as visible or tested).
   - Robot-tester pattern: one press walks the buttons in order — the tester hovers the activated control (the one whose `data-capability-active` is true), flips it on/off, confirms the pair flipped, then moves to the next button. A single press thus covers the whole panel without a manual tap per button; this is how dock open/close passed its full run. The saved dock tester is the reusable reference: it follows the timer's 3× trigger pattern, but is slightly fancier because it re-reads host state and verifies the paired side after each flip. For a repeatable proof, use a stable authored tester template that performs three complete cycles in both directions, waits for the host state event/settled render, and asserts both sides after every invocation; do not recreate a tester ad hoc and treat a lucky generation as the template. The terminal live run recorded that Robot-authored toggles worked; an earlier recreation was inconsistent, while a fresh automated robot-tester run across capabilities also worked. Canvas-fenced ids (`dock.library`/`dock.windows`) cannot be proven this way from the canvas and stay not canvas-proven unless separately tested on a user surface.
7. **Update status.** Move the row from `legacy` → `descriptor` → `tested` after shared/unit + throwaway authored-button checks, and to `live-proven` only after verification on the live deployment at phone width (record the exact evidence).

## Batch-three audit notes (terminal + library)

Audit classifications (2026-12-26) for every terminal-window command (`terminal-commands.ts`) and library op (`library-commands.ts`). `Safe descriptor now` = registrable today under the batch conventions (existing handler, truthful App‑side `current()`, paired semantics where applicable); `explicit-ask only` = a descriptor would need `permission.explicitAsk: true` (canvas-authored calls carry no explicit ask, so panel proof is impossible by design — keep them on the instructed-pass/orb channels); `user-only fenced` = user callers/placements only, or state/handler not yet App‑liftable; `never canvas` = no descriptor at all, existing gated channel only. Observer stays `false` for everything (the 9‑id self‑expression fence is unchanged).

- **Safe descriptor now (this batch, pair only):** `terminal.show` / `terminal.putAway` — App handlers `openTerminalSurface()` / `putTerminalAway()`, session state `terminalOpen`, `{}` params, orb‑subset permission with the standard descriptor explicit pattern. Deferred safe‑next: `weather.check` / `weather.refresh` / `weather.read` (public, read‑only) once exec‑read ack plumbing exists (results arrive via `libraryResult` today, not an invoke ack).
- **Explicit-ask only:** calculator `calculate` (`expression` required) and `clear`; notes `append`/`note` (`text` required, persisted pad); timer `start`/`set` (`seconds` required), `stopwatch`, `pause`, `reset`, `read`; media `load` (`url` required, host‑validated embeds), `stop`, `analyze`, `ask` (`text` required), `read`. All stay on the instructed‑pass `libraryAction` channel (`cleanLibraryResult` validation); a timer `chain` field must never become a descriptor param.
- **User-only fenced:** terminal `search`/`clip` (window‑local toggle state — no App‑side truthful `current()` yet), `fontSmaller`/`fontLarger` (incremental numeric, persisted `shell_layout.terminal.fontSize`, no boolean pair), `keyboard` (window‑handle state, not in the orb subset); media `open` (device file picker is a user gesture by design); `dock.library`/`dock.windows` (already fenced, §above).
- **Never canvas:** terminal keystrokes `enter`/`esc`/`tab`/`ctrl`/`left`/`up`/`down`/`right` and `copyCmd` (typed into a live PTY), `copy` (clipboard), `reset` (window controls reset, action‑only), and session spawn `openShell`/`openOpenCode`/`openAgent`; notes `read` (returns pad contents to the invoker), `replace`, `clear`, and internal `appendProof`/`updateProof`; timer internal `armChain`/`disarmChain`. No keystroke, spawn, delete/rename/move, or internal‑op id gets a descriptor.
- **Terminal lifecycle fence:** terminal-service **kill/shutdown/restart/sleep** are supervisor-owned, **approval-gated** host operations (supervisor CLI/MCP elicitation; UI Manager boundary — the UI never signals processes). The gate sits at the **host gate outside canvas**: canvas-authored buttons/scripts invoke them **never direct** — no descriptor, no exec/spawn shortcut, no exception through the library or terminal windows.
- **Live proof record (2026-12-27):** `terminal.show` / `terminal.putAway` are now **descriptor · tested · live-proven** from an owner-reported 3× both-sides run. Robot-authored toggles worked. An earlier automated robot-tester recreation was inconsistent, but a fresh automated robot-tester run across capabilities also worked. The saved dock example is the reusable tester reference, with the timer-style 3× trigger plus host-state re-read and paired assertions. A reusable tester template remains required before treating generated testers as reliable proof; this is not lucky generation.

## Security limits (non-negotiable)

- `AVATAR_OBSERVER_COMMANDS` stays exactly the 9 self-expression ids; no descriptor may set `observer: true` for a stage/shell mutation.
- The direct-talk explicit-ask gates in `upgrades/avatar/server/respond.ts` and `gatedCameraOrder` in `server/src/actions/shared.ts` stay authoritative. The capability bridge is an additional client-side fence, not a replacement.
- Canvas-authored buttons/scripts invoke the bridge as caller `"canvas"`: they obey `avatarSubset` and `explicitAsk`; they never get trusted `"user"` behavior.
- A descriptor may only invoke the existing typed handler; it may not spawn processes or bypass the UI Manager/supervisor boundary.
- Terminal-service kill/shutdown/restart/sleep are supervisor-owned and approval-gated at the host gate outside canvas — never direct from canvas-authored code, and never capabilities (see the batch-three audit notes).
- Protected menu positions (`chat-chip`, `menu-button`, `camera-power`) stay fixed; placement coordinates/size/color/label are validated and clamped.
- Unknown/legacy placement ids render nothing; legacy placements remain readable and are never silently rewritten by unrelated shell saves.
