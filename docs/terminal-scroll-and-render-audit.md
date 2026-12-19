# Terminal scroll + render audit (2026-12-19)

Environment: a Linux computer (discover details locally), Bun server on 127.0.0.1:3000,
xterm.js 6.0.0 in the detached terminal app (`/terminal.html`).
All probes below were read-only against a throwaway terminal session
(opened through `POST /actions`, closed afterwards).

## TL;DR

- **The shell scrolls to the top because it runs in xterm's normal
  buffer**, which keeps scrollback (5000 lines here).
- **OpenCode can't, because it owns the alternate screen**, and xterm's
  alternate buffer has no scrollback by design. What scrolls inside
  OpenCode is OpenCode's own transcript view, not the terminal.
- **"Rendering is off after Enter; a refresh fixes it"** points at a
  renderer/state desync after a large repaint, not at lost output. At
  rest the client's emulator state matched the server's reference
  screen, and no WebGL context loss was observed in a stress pass.
  It is not reproduced deterministically yet; section 3 lists the exact
  diagnostics to capture next time.

## 1. Why the shell scrolls and OpenCode doesn't

Measured with a headless Chromium probe against the live sessions:

| | Shell session | OpenCode TUI session |
|---|---|---|
| xterm buffer | normal | alternate |
| scrollback (`baseY`) | > 0, grows with output | 0 |
| vertical scrollbar thumb | smaller than track | fills the whole track (561/561 px) |
| wheel / shift+wheel | moves the viewport | does not move the viewport |
| who scrolls | xterm viewport | OpenCode's transcript view |

xterm keeps a scrollback only for the normal buffer. A fullscreen app
(OpenCode, `less`, `vim`, `htop`) switches to the alternate buffer,
which holds just the current screen. The shell's history is still
preserved underneath and comes back when the app exits.

OpenCode's own scrolling lives in its keybinds (`cli.json`):

- `session.page.up/down`: `pageup` / `pagedown`, `ctrl+alt+b/f`
- `session.half.page.up/down`: `ctrl+alt+u/d`
- `session.line.up/down`: `ctrl+alt+y/e`
- `session.first`: `ctrl+g`, `home`, `alt+home`
- `session.last`: `ctrl+alt+g`, `end`

The terminal-side scrollback is capped at 5000 lines
(`scrollback: 5000` in `client/src/terminal-window.tsx`), so even the
shell can't reach output older than that; that is a normal bound, not
a bug.

## 2. The refresh/rendering symptom

User report: after pressing Enter with input in OpenCode the rendering
is off; refreshing the page makes it look better.

What was measured:

- **Client vs server screen, at rest**: the client's rows matched the
  server's headless-xterm snapshot (only trailing whitespace and the
  animated spinner differed). The emulator is not persistently
  diverging.
- **Reload**: reloading the terminal page against the live OpenCode
  session replayed the screen byte-identically (26 rows before and
  after).
- **WebGL stress** (12 wheel scrolls + 8 PageUp/PageDown across the
  session): 5 canvases, 2 live WebGL contexts, **no**
  `webglcontextlost` events. Console carried only driver perf
  warnings (`GPU stall due to ReadPixels`) under headless software GL,
  which does not represent the real GPU.

Ranked hypotheses for "bad after Enter, fixed by refresh":

1. **Renderer desync on a large repaint.** A turn submission triggers a
   big full-frame redraw; if the renderer (WebGL or DOM) misses rows,
   the screen looks wrong while the buffer is correct. Refresh creates
   fresh contexts/renderers. This is consistent with everything
   measured so far.
2. **Synchronized output (DEC 2026) left open.** OpenCode wraps frames
   in sync-output markers; a frame interrupted before its close marker
   leaves the terminal holding stale rows until the next complete
   frame. Refresh resets the mode.
3. **Stale shell bundle via the service worker.** The PWA serves a
   cached client until the new worker activates, so a "refresh" may
   actually swap to a different bundle. Cache names are versioned
   (`interface-robot-v14`, `interface-terminal-v15`), so this is
   checkable.

Not supported: persistent emulator-state divergence (measured
matching), and lost PTY output (the WS stream is ordered and lossless).

Next time it happens, capture:

- Browser console: any `webglcontextlost`, xterm errors, or warnings.
- Does pressing **Reset** (desktop header) fix it? (state reset)
- Does switching to another tab and back fix it? (renderer repaint)
- Does it still happen with the DOM renderer? (disable WebGL for a run)
- The terminal app's current service-worker script URL and cache name.

## 3. xterm settings comparison

Desktop `main` vs the phone checkout (`feat/cartridge-chat-guide`,
commit `641723d` in the proot Ubuntu rootfs):

| Setting | Desktop `main` | Phone checkout `641723d` |
|---|---|---|
| `@xterm/xterm` | ^6.0.0 | same package family |
| `scrollback` | 5000 | 5000 |
| `cursorBlink` | true | true |
| `lineHeight` | 1.15 | 1.15 |
| `scrollOnUserInput` | set: `false` on touch, default on desktop | not set (xterm default) |
| Scroll keeper | gated to touch devices | **absent** (`createTerminalScrollKeeper` not in the file) |
| WebGL addon | loaded (falls back on context loss) | not verified this round |
| Last terminal change | `f6438ea` | `2338b66` |

Phone SSH (the phone SSH address the user configured (discover it from their setup; never hardcode it)) worked earlier in the session but
was refused during this audit (sshd no longer listening), so the phone
column uses what was captured before it dropped. Note the phone ran
stock xterm behavior with no keeper, on a much smaller grid, which is
why it felt smoother there.

## 4. Recommendations

- Keep the TUI scroll expectations with OpenCode's own bindings; the
  terminal cannot scroll the alternate screen.
- Treat the post-Enter glitch as a renderer bug until disproven: the
  diagnostics above decide between renderer desync, sync-output, and a
  stale bundle.
- If it reproduces with the DOM renderer too, add a "redraw" recovery
  (a full `term.refresh()` plus a PTY resize nudge that forces the TUI
  to repaint), rather than requiring a page refresh.
