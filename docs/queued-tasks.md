# Queued tasks — branch-local additions

NOTE: the canonical queued-tasks file lives on the `phone-setup`
branch (`git show phone-setup:docs/queued-tasks.md`). This copy was
created on `feat/cartridge-chat-guide` during the 2026-12-31 terminal
typing audit, while the phone's live checkout could not switch
branches. Fold these entries into the canonical file at the next
branch sync, then delete this file.

## Terminal typing/render follow-ups (audit 2026-12-31)

Done in that sitting (step 1, typing feel): shell tap raises the
keyboard in Termux mode; sticky Ctrl/Alt apply to the first character
of IME word commits; keystrokes queue (bounded, 8K chars) across
reconnects instead of dropping; hold-to-repeat (~400ms/80ms) on
extra-key/arrows; trailing 120ms debounce on PTY resize.

### 1. WebGL renderer trial

Status: implemented locally 2026-12-31, **pending on-device
verification**. `@xterm/addon-webgl` (^0.19.0) now lazy-loads in
`terminal-window.tsx` with DOM fallback and `onContextLoss`
dispose (upstream README pattern); `@xterm/addon-unicode11`
(^0.9.0) activated for emoji/CJK width rules. Output also
coalesces per animation frame via `createTerminalOutputBatcher`
(user-visible write backpressure-lite; true PTY pause would need
a server protocol frame).

Verify on the phone: fast-output test (build log / `yes`) stays
responsive; background/foreground cycles don't blank the
terminal; if WebGL misbehaves in this WebView, the DOM fallback
path is the removal of the lazy import block.

### 2. Upstream Android IME fixes (xterm.js)

Status: queued, blocked upstream. Open issues against xterm 6.0.0
(the pinned version; fixed 2025-12-22, issues filed after):

- xtermjs/xterm.js#6009 — Android WebView input not forwarded
  immediately (keyCode 229 / `_keyDownSeen`).
- xtermjs/xterm.js#6259 — IME commit dropped after textarea-diff
  timeout.
- xtermjs/xterm.js#6289 — IME replacement omits DELs.
- xtermjs/xterm.js#3600 — jumbled/duplicate chars with Gboard;
  CodeMirror's domobserver is the referenced workaround pattern.

Options when unblocked: bump xterm when a release carries the
fixes, or evaluate a CodeMirror-style textarea-change observer in
`terminal-input.ts`. Test matrix: Gboard vs Samsung keyboard.

Local mitigation (2026-12-31, same day): `createTerminalTextareaJanitor`
in `client/src/terminal-input.ts` clears xterm's hidden textarea
after each sent burst (never mid-composition), removing the
accumulation half of #6078 that caused prompt duplication on
space/dictation. The commit-drop races (#6259/#6009) and IME
replacement DEL omission (#6289) remain upstream.

### 3. Human typing: native Termux vs web terminal

Status: queued (decision). The web terminal reimplements Termux
(empty keyboard-summon dance, extra-keys row, touch scroll,
selection). Termux's native app solves IME/touch at OS level.

- Decide: keep web terminal for agent-observed sessions only and
  use native Termux for human typing, or keep investing in the web
  one (pinch-zoom font, selection handles, momentum scroll —
  upstream xtermjs/xterm.js#5377 covers the touch gaps).

### 4. Smaller terminal cleanups from the same audit

Status: queued.

- Write backpressure: DONE locally 2026-12-31 (per-frame coalescing
  in `createTerminalOutputBatcher`). Still open: a client→host
  flow-control frame so the PTY pauses when the client is behind.
- Server-side headless xterm per session costs phone CPU on every
  byte even when no snapshot is taken — make it lazy/on-demand.
- Reconnect replay capped at the server's 256 KB ring while the
  client scrollback is 5000 lines — history truncates on reconnect.
- Bundled monospace/Nerd Font for TUI glyphs instead of system
  `ui-monospace` fallback (width jitter/tofu in OpenCode TUI).

## 5. Sessions drawer for Termux mode (tab surface)

Status: implemented locally 2026-12-31, pending on-device
verification. Termux mode hides the tab strip; a TABS button in
the extra-keys row now opens a bottom-sheet sessions drawer
(switch / rename / two-tap Kill? / + Shell · OpenCode · Agent
with folder picker), reusing the strip's handlers. Research
shadow: VS Code's always-visible tab list + profiles, Termux's
drawer discoverability failures (termux-app#931, #1325).

Still open from that research: next/prev-tab keys, drag reorder
(needs a server-side order field), close-active-session key.
