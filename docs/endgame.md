# Endgame — the whole environment in one open-source repo

_Memory doc, written 2026-12-16 (on the phone, from Termux). This is the
“return to it” note for the long arc of this project: Interface Robot stops
depending on third-party binaries (F-Droid apps, opaque installers) and
becomes a single public repo that can recreate its entire development
environment on a phone — clone it, run the setup script, and everything
(brain, terminal, device control, companion app) is built from source in
the repo or fetched as a documented, pinned download._

## Vision

One repo turns a stock Android phone into a self-hosting dev machine:

1. **Interface Robot is the harness.** It owns user interaction, context,
   memory (canvas, dock, tabs, wiring-map ledger), and delegation.
2. **OpenCode is the external coding agent.** The robot delegates real
   coding work to OpenCode sessions/terminal tabs; OpenCode inspects the
   repo and executes tools. The two are never merged — the robot talks to
   agents through seams (`terminalAction`, the `inference.complete`
   adapter), so other agents can plug in behind the same seam later.
3. **The phone is the machine.** Server, database, coding agent, build
   toolchain, and test device are all on-device (Termux + proot Ubuntu).
   No laptop, no cloud IDE required.

## Architecture today (the seams that must survive)

- **App seam** (`server/src/seam.ts`): `inference.complete`, `web_search`,
  `db`, `blobs`, `speak`, plus `runtime` wording. Brain selection by env:
  `LLM_PROVIDER=opencode` (local OpenCode service, tools denied per pass,
  fresh session per pass) or direct OpenAI-compatible (`LLM_*`).
  `IR_STUB_AGENT=1` outranks both for smoke tests.
- **Terminal seam** (`server/src/actions/terminal-host.ts`):
  `TerminalHost` interface — stub (default) or PTY host
  (`TERMINAL_HOST=pty`, `server/src/adapters/terminal-pty.ts`): Bun PTY,
  key-scrubbed env, bounded scrollback ring + headless-xterm screen
  reconstruction for snapshots, WS `/terminal/:id` (loopback +
  own-device LAN peers only). Registry actions (`terminal.ts`) manage
  session metadata; the robot channel (`terminalAction`
  write/read/open) executes server-side with wait-for-quiet readback
  and re-runs the pass with the outcome (≤3 rounds per ask).
- **Approval gates** (`approval_gate_state`): default **OFF** since
  2026-12-15; toggle in hamburger → Settings, persisted server-side.
  Gates refuse unasked terminal writes/reads and lock agent-owned
  terminal tabs; the owner's own typing is never gated. A user ask that
  names terminal work (or an open terminal window = standing context)
  is its own approval for that job.
- **Background watcher** (`client/src/use-terminal-watch.ts`): delegated
  writes register a pending task; cheap screen polls detect
  change-then-quiet and the robot reports unprompted through the
  avatar (narration + voice), queued behind any in-flight response
  (`isVoiceSpeaking()` in `voice.ts`). Baseline-hash dedupe prevents
  double-reporting work already reported in-ask.
- **Standing context**: while the terminal window is open, build passes
  carry `terminalOpen` — terminal instructions + live session list load
  without the ask naming the terminal. Canvas builds stay canvas work;
  simple replies stay avatar replies. Pinch zoom is disabled while the
  terminal is open so touch gestures belong to the terminal.

## What already exists in the repo

- `scripts/phone-setup.sh` — portable bootstrap: detects
  Termux / proot-Ubuntu / generic Linux, installs git/curl/proot-distro,
  Bun, OpenCode; creates `.env` from `phone-setup.env.example`
  (mode 600, never overwrites); `bun install` + client build;
  `--check-only` / `--install-tools` / `--skip-install` modes.
- `scripts/phone-start.sh` — starts the app on the phone.
- `docs/phone-setup.md` — the phone walkthrough.
- The full app: React client + Bun server, 44 actions, wiring-map
  instruction ledger, tool library, tab chains, look action, terminal
  window (tabs = PTY sessions, rename, cwd picker, scrollback search,
  font controls, copy, screen-accurate snapshots for the robot).
- OpenCode project config (`opencode.jsonc`): default model for this
  environment, `build` primary agent, `robot-driver` specialist,
  least-privilege shell (ask-by-default; `git push` asks, `rm`/`sudo`
  deny).

## Endgame phases (in order)

### Phase 1 — Device tools in setup *(next home session)*
- `phone-setup.sh --install-device-tools`: `adb`, `gh`, `tmux` via apt in
  the container; verify-only detection in native Termux.
- Document the **Shizuku activation** walkthrough in `docs/phone-setup.md`
  (one-time, at home on Wi‑Fi; per-app authorization; stoppable service).
  APK itself stays a download for now — see Phase 4.

### Phase 2 — Automation bridge in-repo
- A small localhost bridge (Python or Bun, in `scripts/`) running in
  **native Termux**, wrapping Shizuku/rish (`input`, `uiautomator dump`,
  `screencap`) behind HTTP endpoints on `127.0.0.1`
  (`/tap`, `/text`, `/key`, `/screenshot`, `/ui`, `/open`).
- The robot harness calls it like any other seam — device control
  becomes a documented, replaceable adapter, not ad-hoc shell commands.
- Chrome: forward the DevTools socket (`chrome_devtools_remote`) via
  the same bridge for DOM-level browser automation when needed.

### Phase 3 — tmux persistence
- Sessions/processes survive app-server restarts (tmux daemon in the
  container); snapshots can come from `capture-pane` as an alternative
  transport behind `TerminalHost.snapshot`.
- Decision point: keep the Bun-PTY + emulator path as primary (works,
  zero deps) and treat tmux as the persistence layer only.

### Phase 4 — Companion app from source *(the independence step)*
- **Shizuku is open source** (Apache-2.0, RikkaApps/Shizuku on GitHub) —
  verified 2026-12-16, and already downloaded from F‑Droid for the
  interim. That makes the device layer *source-available end to end*:
  we can pin an upstream release tag + checksum in setup, build it
  from source with Gradle in the container, or fork/trim it down to
  only what the bridge needs.
- End state options, in escalating independence: (a) pinned upstream
  release fetched by `phone-setup.sh`, (b) built from upstream source
  at setup time, (c) our own Shizuku-class companion APK (small Kotlin
  app) vendored in this repo.
- Until then Shizuku-from-F‑Droid is a documented, acknowledged
  external step — the only one. Everything else already comes from
  source or pinned upstreams.

### Phase 5 — Reproducible bootstrap & hardening
- Pin installer versions + checksums (Bun/OpenCode/`gh` currently float
  on “latest” curl installers).
- One-command fresh-phone path: Termux → `pkg install git` → clone →
  `./scripts/phone-setup.sh --install-tools` → `./scripts/phone-start.sh`
  → Shizuku activation (guided) → bridge verify.
- Offline/low-trust fallbacks documented; `--check-only` stays the
  audit mode.

## Independence principles

1. **Repo is the environment definition.** If it isn't in `scripts/`,
   `docs/`, or a pinned package manifest, it isn't part of the setup.
2. **Secrets never enter the repo.** `.env` (mode 600) and `data/` are
   git-ignored; keys are entered on-device (e.g. the hidden-prompt
   helper), never printed, never committed.
3. **External binaries are transitional.** Each one (Bun, OpenCode, gh,
   Shizuku) is either an upstream installer with a documented purpose or
   a Phase‑4 replacement candidate. No F‑Droid binary is load-bearing in
   the end state.
4. **Portable by construction.** No hardcoded usernames/paths; detect
   Termux vs proot vs generic Linux (the existing setup-script pattern).
5. **Seams stay modular.** Brain, terminal host, device bridge, and
   future agents are adapters behind the existing interfaces
   (`InferenceClient`, `TerminalHost`, `terminalAction`) — swap
   implementations without touching prompts/schemas/handlers.

## Pending home checklist (as of 2026-12-16)

- [ ] **Git push auth**: add the on-device SSH public key as a repo
      deploy key (write access) at
      `github.com/sombraglitch/interface-robot/settings/keys`, or use
      the `gh` device flow from a browser. Then push **only**
      `phone-setup` (ahead 3 + this doc). `main` and `laptop-setup`
      stay untouched.
- [ ] **Shizuku activation** on home Wi‑Fi (see Phase 1/2). Already
      downloaded from F‑Droid (2026-12-16); Apache-2.0 upstream
      (RikkaApps/Shizuku) — pin/build-from-source is Phase 4.
- [ ] **OpenAI credits**: top up, then flip the brain to
      `gpt-6-luna` direct (`LLM_PROVIDER` unset, `LLM_MODEL=gpt-6-luna`;
      key already in `.env` for LLM + TTS). Astra 6.3 is the heavy
      option (~80× Luna's price) — Luna is the daily driver by design.
- [ ] **Split view** for the terminal window (presentation; after the
      bridge/tmux foundations if sequencing by value).

## Known debts (accepted, documented)

- `bun.lock` is rewritten whenever the pinned Bun (1.3.10) installs —
  lockfile-version churn; regenerate deliberately sometime.
- Docs still quote older action counts (36/38/41) in places; actual
  registry is 44 (`renameTerminalSession` was the latest). AGENTS.md's
  “36 actions” line should be swept first when docs are next touched.
- Duplicate session-creation code paths in `terminal.ts` (action-open
  vs registry-open) — extract when next touched, not before.
- `.gitignore` doesn't cover `client/.tsbuildinfo.*` /
  `server/.tsbuildinfo.*` droppings (and a stray `EMPTY` log file sits
  untracked in the main worktree).

## How to resume

1. Read this file.
2. `git -C /root/interface-robot-phone-setup status` +
   `git -C /root/interface-robot status` (worktrees: phone branch lives
   in `interface-robot-phone-setup`, daily work in `interface-robot`).
3. `./scripts/phone-setup.sh --check-only` to see what's present.
4. Pick up the pending checklist above, or the next endgame phase.
