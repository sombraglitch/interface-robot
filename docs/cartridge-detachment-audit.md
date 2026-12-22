# Cartridge detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), Bun server on
127.0.0.1:3000, sidecar loopback on 127.0.0.1:3002 proxied at `/sidecar`, phone
as the display over the tailnet door per the roadmap. Read-only audit: no code
changed. The tree was reviewed first; `scripts/privacy-check.sh` is clean on
the tracked files. `data/cartridges/` exists with real cartridge folders.

The question, from `docs/roadmap.md` and `AGENTS.md`: cartridges are one of the
pieces that will separate. Before the shell, each piece gets a seam audit:
what it owns, which copies are live, and the smallest next slice.

## TL;DR

- **The folder is the truth.** A cartridge is a directory under
  `data/cartridges/<id>/` (`manifest.json`, entry slots, `state.json`).
  `registry.json` is only shelf order and the pinned flags, reconciled from
  the folders on every list. The storage rules live in one place,
  `server/src/cartridge-store.ts`.
- **The sidecar is the host, the client is the view.** `sidecar.ts` serves
  files, state, and one WebSocket stream per mounted cartridge, watches the
  folders (1s mtime poll), and broadcasts hot-swap and state. The client
  (`cartridge-mount.tsx`) renders the slots in a sandboxed iframe
  (`allow-scripts` only) and bridges `setState` back over the socket.
- **One copy on disk, many copies in memory.** Every mounted view owns an
  iframe, a socket, and its own live state object; the sidecar echoes state
  between them. The dock keeps a cached pinned list, and the same saved
  windows still exist as dock rows, canvas memory, and cartridge folders.
- **The biggest detachment seam is write ownership.** The sidecar writes
  cartridges, but `canvas-state.ts` (the delegated-build import) imports
  `writeCartridge` and writes them from the main server path too. Both run in
  the same Bun process today, so the in-process registry lock hides it. A
  real process split needs **one writer** or a cross-process lock.
- **Second seam: the dock migration.** `dock_windows` rows and cartridge
  folders are two saved-window stores at once, and linked-window updates only
  touch the row. That is the drift the roadmap says to migrate after the
  slice proves.
- **Smallest slice:** make the sidecar the only cartridge writer (route the
  delegated-build write through its HTTP API), then give `registry.json` a
  cross-process-safe lock. After that, starting the sidecar in its own process
  is a mechanical split.

## 1. Ownership map

| Piece | Owner today | Where | Live copies |
| --- | --- | --- | --- |
| Cartridge files (manifest, slots, state) | the folder | `data/cartridges/<id>/` | 1 on disk |
| Shelf order + pinned flags | `registry.json` | `data/cartridges/registry.json` | 1 on disk, reconciled in memory |
| Folder jail, id validation, atomic writes | `cartridge-store.ts` | `server/src/cartridge-store.ts` | 1 module |
| HTTP/WS cartridge host | sidecar | `server/src/sidecar.ts` | 1 listener (loopback 3002) |
| Hot-swap watcher | sidecar poll | `sidecar.ts` (`scanCartridges`, 1s) | 1 |
| State bridge (persist + echo) | sidecar WS | `sidecar.ts` (`message`, `broadcast`) | 1 writer, N subscribers |
| Same-origin proxy | main server | `server/src/server.ts` (`/sidecar`) | 1 |
| Cartridge view / iframe | client mount | `client/src/cartridge-mount.tsx` | 1 per mounted surface |
| Shelf + save-canvas UI | cartridge view | `cartridge-mount.tsx` | 1 per mount |
| Pinned cartridges in the dock | `use-dock.ts` | fetch of `/api/cartridges` | 1 cached list per document |
| Saved windows (parallel store) | `dock_windows` SQL | `server/src/schema.ts`, `use-dock.ts` | 1 row set |
| Canvas memory (same build) | `canvas_state` SQL | `server/src/actions/canvas-state.ts` | 1 row set |
| Delegated-build cartridge write | main server action | `canvas-state.ts` → `writeCartridge` | same process as the sidecar today |
| Cartridge backend | declared, not hosted | `manifest.backend`, `permissions.backend` | 0 processes |
| Cartridge network permission | declared, not enforced | `manifest.permissions.network` | not a control |

## 2. Data flow

1. **Create.** A delegated build imports its slots (`canvas-state.ts`), or the
   cartridge view saves the canvas (`POST /api/cartridges`), or the dock's
   drag-to-dock writes a pinned copy (`use-dock.ts`). All end in
   `writeCartridge`: folder + slots + state + manifest, then a registry entry.
2. **List.** `GET /api/cartridges` → `listCartridges` → scan folders, reconcile
   `registry.json` (folders are truth), return summaries in registry order.
   The dock filters `pinned`; the cartridge view shows the shelf.
3. **Mount.** `?cartridge=<id>` or the dock's `MOUNT_CARTRIDGE_EVENT` selects an
   id in the mount. It fetches `GET /api/cartridge/:id`, composes one HTML
   document (`composeDocument`) and puts it in a sandboxed iframe; it opens
   `WS /api/cartridge/:id/stream`.
4. **State.** The cartridge's `setState` posts a message to the parent, which
   sends `{type:"state"}` over the socket. The sidecar writes `state.json`
   atomically and broadcasts `{type:"state"}` to the other mounts, which post
   it into their iframes (`cartridge-state-sync`). There is no schema per
   cartridge and no version.
5. **Hot swap.** The 1s poll compares mtimes of manifest, entry slots, and
   state. A change (except the state file's own writes) debounces 250ms and
   broadcasts `changed`; every mount refetches the whole payload and
   recomposes its iframe.
6. **Delete / pin.** `DELETE /api/cartridge/:id` removes the folder and the
   registry entry; `PUT /api/cartridge/:id/pin` sets the dock flag.

## 3. Render paths

| Surface | What it shows | Source |
| --- | --- | --- |
| Cartridge view (main app) | fixed card: header, shelf select, pin, save-canvas, iframe | `cartridge-mount.tsx`, mounted in `main.tsx` |
| Cartridge view (detached canvas) | the same component inside `canvas.html` when not embedded | `canvas-main.tsx` |
| Dock cartridge cards | pinned cartridges beside saved windows | `use-dock.ts` → `dock-app.tsx` |
| Terminal / delegation notes | "also a cartridge …" lines | `terminal.ts`, `canvas-state.ts` |
| Cartridge itself | its own HTML/CSS/JS in an opaque-origin iframe | `composeDocument` |

## 4. Which copy is live

| Copy | Live? | Notes |
| --- | --- | --- |
| Folder files | yes, the truth | registry can be lost and the shelf still rebuilds |
| `registry.json` | yes, order + pins only | rewritten by reconcile and by writes |
| `state.json` | yes, persisted state | last writer wins |
| Iframe `__CARTRIDGE_STATE__` | yes, per mount | synced by broadcast, not merged |
| Sidecar `subscribers` | yes, per socket | in-memory only |
| Dock `pinnedCartridges` | cached | refreshed when the dock opens |
| Dock SQL rows | yes, parallel | the same window can exist here and as a folder |
| Canvas memory | yes, parallel | the delegated build is the same content in both |
| Cartridge backend | no | declared in the manifest, no spawn exists |

The rule a detachment must preserve: the folder is the only durable truth; every
other copy is a cache or a live view that can be rebuilt from it.

## 5. Seams and invariants

- **Folder jail.** Ids are validated and every path resolves inside the
  cartridge folder; symlinks are refused for the folder and for files.
- **Atomic writes.** Slots, manifest, and state go through temp-file + rename.
- **One format.** `manifest.json` names entries; legacy `slots.*` folders still
  read through a synthesized manifest.
- **Single-writer assumption.** `withRegistryLock` is an in-process promise
  chain. It is correct only while every registry writer shares one process.
- **Origin guard.** The sidecar refuses non-local Hosts and foreign Origins;
  the main server proxies it so the browser never talks to :3002 directly.
- **Sandbox.** The iframe is `allow-scripts` only (opaque origin), so a
  cartridge cannot touch the app, its storage, or its DOM.
- **Caps.** Cartridge files are capped at 1 MB by the store; slot caps are
  checked by the HTTP create route.
- **No backend yet.** `manifest.backend` and `permissions.backend` are stored
  but nothing spawns them.

## 6. Findings, ranked

1. **Two writers to `registry.json` under one in-process lock (high for
   detachment).** `sidecar.ts` and `canvas-state.ts` both call the store. Split
   them into two processes and the lock no longer serializes; order/pins can be
   lost or interleaved.
2. **The dock is a second saved-window store (high, roadmap-known).**
   `dock_windows` rows and cartridge folders both hold the same window; a
   linked-window update writes only the row, so the folder drifts. The dock is
   deliberately not migrated yet.
3. **Manifest permissions are declarative only (medium).** `network` and
   `backend` are read and stored, but the iframe has no CSP and can fetch
   anything; the backend is never spawned. The manifest currently promises
   more than the host enforces.
4. **Concurrent mounts are last-writer-wins (medium).** Two views of one
   cartridge run two scripts and can clobber each other's state; the broadcast
   keeps them near-synced but has no version or merge. A hot swap can also
   recompose from an older on-disk state while a view has newer unsaved state.
5. **The sidecar address is a loopback port, not a URL (medium).** The main
   server proxies to `127.0.0.1:$SIDECAR_PORT`. Running the cartridge host on
   another machine would need an explicit sidecar URL, not just a port.
6. **`touchCartridge` is never called (low).** `lastOpenedAt` is always null,
   so the shelf cannot sort by recency.
7. **The watch poll is mtime-based (low).** Fine on this machine; the state
   file is deliberately skipped so the app's own writes do not echo as
   external changes.
8. **Backend-per-window remains unbuilt (by design).** The manifest shape is
   ready; the process, env scrub, and gates are not.

## 7. Smallest slice

**Slice A (recommended): one cartridge writer.**

- Route the delegated-build import (`canvas-state.ts`) through the sidecar's
  existing `POST /api/cartridges` instead of importing `writeCartridge`.
- Keep the sidecar as the only process that touches `registry.json` and the
  folders.
- Add a file-based lock (or an exclusive lock file) around registry
  read-modify-write as the belt-and-braces for any future second writer.
- Exit check: with a temp `SIDECAR_DIR`, a delegated build and a manual save
  racing still produce one valid registry with both entries.

**Slice B (next): start the sidecar as its own process.** With Slice A in
place this is mostly an entrypoint plus `SIDECAR_URL` instead of
`SIDECAR_PORT` in the proxy. The state bridge and mounts are already
process-agnostic.

**Slice C (roadmap phase): migrate the dock to the registry.** Bigger: the
dock's saved windows become views over pinned cartridges, and the SQL rows
retire. Only after the slice proves.

**Not a slice yet:** cartridge backends (Phase 2's last item, gates first) and
enforcing `permissions.network` (a security decision about CSP and what
cartridges may load).

## 8. What must not change

The folder-as-truth rule; the id/folder jail; atomic writes; the manifest +
legacy slot format; the 1 MB file cap and canvas slot caps; the sandbox
(`allow-scripts` only); the state-bridge message shapes; the origin guard; the
sidecar staying loopback behind the same-origin proxy; no backend spawn before
the gates.

## 9. Verification plan for Slice A

1. Temp `SIDECAR_DIR` and temp DB; start the app.
2. Save a cartridge from the canvas and import a delegated build at the same
   time; assert both folders exist and `registry.json` lists both exactly once.
3. Kill a writer mid-write; assert the registry still parses and the folder
   scan reconciles it.
4. Mount two views of one cartridge; assert state echo still works and a
   stopped view does not strand the other's state.
5. `bun run typecheck`, `bun run build`, `scripts/privacy-check.sh`.
