# File-backed windows — cartridges on disk, streamed to the canvas

_Blueprint / suggestion, written 2026-12-17 at the owner's ask. Not built.
Sequencing: this is **Phase 2** in `docs/roadmap.md` — the sidecar
server (Phase 1) is built first and hosts these cartridges; do not
start cartridge/backend work before that foundation is verified.
Detached canvas (Phase 3) and avatar (Phase 4) come after, as
computer builds._
This is the "next step away from being a demo" design: windows (games
first) stop being ephemeral canvas slots and become real files in the
background — own folder, own state, isolated, swappable like
cartridges — streamed onto the canvas as an overlay. the owner's earlier
capsule attempt (Python backend capsules streaming to the canvas)
proved the shape and was rough; this is the structured version._

## The idea in one line

A window is a folder. The canvas is just where it renders. Close the
app, reopen it, the window is still there — same files, same state —
because it was never only in the canvas.

## Why (what this fixes)

- **Demo → product.** Today a build lives in canvas slots / dock rows
  in the database. It works, but it isn't a thing you can open, copy,
  back up, hand to someone, or let OpenCode edit with normal tools.
  A folder is all of those.
- **Agent-native.** OpenCode (or any agent in the environment) already
  knows how to work on files. A game as a folder means "make the
  dragon purple" is an edit to a real file, watched and re-rendered —
  no special slot protocol for the agent to learn.
- **Isolation.** Each window's state lives in its own folder. One
  game's save data, settings, or backend can't corrupt another's.
  Swap windows in and out like cartridges; the registry is just a
  list of folders.
- **Backends become possible.** A window can carry an optional small
  backend process (the capsule idea, structured) for games that need
  real state/logic beyond the page — scores, physics, saves — without
  bolting it onto the main server.

## The cartridge format

One folder per window, under a single root the server owns
(e.g. `data/windows/<id>/`, git-ignored like the rest of `data/`):

```
data/windows/<id>/
  manifest.json     identity + how to run it (see below)
  index.html        markup slot (same contract as today's canvas)
  style.css         style slot
  main.js           script slot
  state.json        the window's own persistent state (its save file)
  assets/           images/sounds the window owns (optional)
  backend/          optional backend process (see below)
```

`manifest.json` — everything optional except identity, nothing
hardcoded in the foundation (the template rule: if the foundation
needs special-case logic for one window, that's the hardcoded smell):

```json
{
  "id": "dragon-game",
  "title": "Dragon Game",
  "kind": "game",
  "version": 1,
  "entry": { "html": "index.html", "css": "style.css", "js": "main.js" },
  "state": "state.json",
  "backend": null,
  "permissions": { "network": false, "backend": false },
  "createdBy": "agent",
  "createdAt": "2026-12-17T00:00:00Z"
}
```

Rules:

- The three slots keep today's canvas contract (including the hard
  rule: slot CSS never positions `#ov-root`). A cartridge is the
  slots, persisted — not a new rendering model.
- `state.json` is the window's alone. The page reads/writes it
  through a small bridge API (below), never by reaching into other
  folders. Writes are atomic (write-temp-then-rename) so a crash
  mid-save can't corrupt a game.
- `backend: null` is the normal case. Most windows are pure
  HTML/CSS/JS + state.

## Optional backend (the capsule, structured)

When a window needs more than the page:

```json
"backend": { "command": ["python3", "backend/main.py"], "protocol": "json-lines" }
```

- The server spawns it as a child process, cwd = the window folder,
  environment scrubbed of `*_API_KEY` / `*_SECRET` / `*_TOKEN` /
  `*_PASSWORD` (same stripping the terminal host already does).
- Page ↔ backend talk over the existing WebSocket transport as
  JSON-lines messages relayed by the server — the backend never
  opens its own port, never touches the network directly unless
  `permissions.network` is granted.
- Lifecycle: backend starts when the window mounts, stops when it
  unmounts (process-tree kill, same as terminal sessions). A crashed
  backend degrades the window to front-end-only with an honest
  notice, it doesn't take the app down.
- Approval gates apply: spawning a backend unasked is an agent
  action, governed by the same toggle as unasked terminal use.
  the owner opening his own window is never gated.

## Registry

One JSON document is the management layer (same pattern as the
terminal session registry): `data/windows/registry.json` — ordered
list of `{ id, title, kind, pinned, lastOpenedAt }`. The folders are
the truth; the registry is the shelf order. If they disagree, the
server reconciles by scanning folders (a folder with a valid
manifest is a window, registry or not — drop a folder in, it
appears; delete the folder, it's gone).

## Streaming to the canvas

The canvas overlay mounts a cartridge instead of holding slot text:

1. Server reads the three slot files + manifest, sends them to the
   client over the existing action/WS transport (mount payload).
2. Server watches the window folder (file-watch). When OpenCode or
   the robot edits a slot file, the server pushes the changed slot;
   the client hot-swaps that slot in place. This is the live-render
   loop the owner already has — "tell the robot, OpenCode builds in the
   background, it renders live" — except the thing being edited is a
   durable file, so the result survives.
3. State bridge: the page calls `window.cartridge.state.get()/set()`
   (injected by the client); the server persists to `state.json`
   and echoes changes so a second view of the same window stays in
   sync.
4. Backend messages ride the same socket, namespaced per window id.

Transport choice: reuse the terminal's WebSocket pattern
(loopback + own-device peers, bounded frames) rather than adding
SSE — input (state writes, backend messages) needs the upstream
channel anyway.

## Dock integration

- The orb dock becomes a view over the registry: pinned cartridges
  are dock windows. Dragging a canvas window into the dock = writing
  its slots to a folder + pinning it (today's dock save, with a
  folder as the storage instead of a DB row).
- Restoring = mounting the folder. Edits while mounted write back
  to the folder, so dock copy and live copy are the same files —
  no sync drift by construction.
- Tabs stay as they are (open windows); a tab now references a
  cartridge id instead of holding slot text.

## Isolation & security

- Folder jail: the server only ever reads/writes inside
  `data/windows/<id>/` for that window; ids are validated
  (`[a-z0-9-]`), no path traversal, symlinks refused.
- Page isolation: cartridge JS runs in the same overlay context as
  today's slots (trusted, agent-authored) — but it can only reach
  its own state bridge and its own backend. No access to other
  windows, the terminal, or the bridge except through the robot.
- Backend sandbox: scrubbed env, cwd jail, no network by default,
  gates govern unasked spawns (above).
- Secrets never enter a cartridge folder; `.env` stays where it is.

## Migration from today

Nothing breaks; this is a storage change under the same UI:

1. `dock_windows` rows → export each to a folder (slots + manifest),
   pin in registry. Keep the table until the folder path is proven,
   then drop it in a migration.
2. Canvas slots: a live build writes to a scratch cartridge
   (`data/windows/_scratch/`) instead of only in-memory state, so
   even unsaved work survives a restart. "Save to dock" = rename
   scratch to a real id + pin.
3. Templates: a template fill produces a cartridge (manifest
   records `template: <id>`), so templated windows gain the same
   persistence for free.
4. Space vs phone: the Space sandbox can hold folders in its own
   storage, but the full version (backends, OpenCode editing files
   live) is the phone/laptop environment — same harness-difference
   pattern as the terminal. The format is identical either way.

## First slice (smallest proof)

1. Server: cartridge store — create/list/read/write slot files +
   state, folder jail, registry scan. Actions mirroring the dock
   actions.
2. Client: mount a cartridge in the canvas overlay; state bridge;
   file-watch hot-swap of changed slots.
3. Proof: ask the robot for a game → it lands as a folder → edit
   `main.js` from a terminal tab (or tell OpenCode to) → canvas
   updates live → close and reopen the app → game and its
   `state.json` are still there. Then swap to a second cartridge
   and back, states intact and separate.

Backends, dock-as-registry, and template fills come after the
slice proves the loop. One folder, one game, live edit, survives
restart — that's the demo line crossed.

## Open questions (the owner's call, later)

- Where cartridges live long-term: `data/windows/` (private, like
  saves) vs a `windows/` folder in the repo (shareable, versioned).
  Probably both: private by default, "publish" copies to the repo.
- Game structure for kids customizing live: does the agent edit the
  cartridge in place, or fork a copy per customization session so
  the original survives? (Fork-on-write is safer; costs disk.)
- Backend language: Python (capsule precedent) vs Bun (one runtime
  for the whole environment). Bun unless a game needs Python libs.
