# Phone setup — Android + Termux + Ubuntu + OpenCode

Run Interface Robot entirely on your Android phone: the app server and the
OpenCode coding agent live in a Linux environment on the device, and you
open the app in the phone's own browser. No laptop, no cloud server.

```
Android phone
└── Termux (Android terminal app)
    └── Ubuntu (proot-distro — a full Linux userland inside Termux)
        ├── this repo + Bun server        → http://localhost:3000
        ├── OpenCode background service    → the app's AI brain (optional)
        └── your phone browser             → the app UI + camera
```

Everything below is scriptable: `scripts/phone-setup.sh` detects where it
is, checks/install-tools (opt-in), creates your local `.env` from the
example (never overwriting, never printing it), installs dependencies and
builds the client. `scripts/phone-start.sh` makes sure the
supervisor (`scripts/phone-supervisor.sh`) is running; the
supervisor health-checks and relaunches the server and bridge.

> **Secrets rule:** keys and auth live only in files that are git-ignored
> (`.env`, `data/`, your OpenCode config directory). This branch contains
> examples with placeholders only — see the checklist at the end.

## 1. Install Termux

Use the current Termux build from F-Droid (the Play Store build is old).
Then, in Termux:

```sh
pkg update && pkg upgrade -y
pkg install -y git curl unzip proot-distro
termux-wake-lock        # optional: keeps the CPU awake while you work
```

## 2. Install Ubuntu inside Termux

```sh
proot-distro install ubuntu
proot-distro login ubuntu
```

You are now in Ubuntu. Everything after this runs **inside** Ubuntu unless
noted. (To leave: `exit`. To come back: `proot-distro login ubuntu`.)

```sh
apt-get update
apt-get install -y git curl unzip ca-certificates
```

## 3. Install Bun and OpenCode

```sh
# Bun (the app's runtime + package manager)
curl -fsSL https://bun.sh/install | bash
export PATH="$HOME/.bun/bin:$PATH"   # add to ~/.bashrc to keep it

# OpenCode (the coding agent; also usable as the app's brain, below)
curl -fsSL https://opencode.ai/install | bash
```

Either tool can also be installed for you:
`./scripts/phone-setup.sh --install-tools` (run after step 4's clone)
does the Termux/Ubuntu package installs plus the two curl installs above.

### Sign in to OpenCode (your account, on your device only)

```sh
opencode auth login     # interactive — your credentials, never committed
opencode models         # pick a model you actually have access to
```

Auth is stored by OpenCode under your home config directory
(`~/.config/opencode/`). That directory must never be copied into this
repo or committed — it is not part of the project.

If you want the app's brain to run through OpenCode (no LLM API key
needed), also start its background service once:

```sh
opencode service start
opencode service status   # shows the local service URL the app discovers
```

## 4. Get the code and run the setup script

```sh
git clone <your-fork-or-this-repo-url> interface-robot
cd interface-robot
./scripts/phone-setup.sh            # checks tools, creates .env, installs, builds
./scripts/phone-setup.sh --check-only   # just report what's missing
```

The script finds the repo root from its own location — nothing in this
setup hardcodes a username or a folder path, so clone it anywhere.

### Configure `.env` (created from `phone-setup.env.example`)

Two ways to power the brain — pick one:

- **OpenCode brain (no LLM key):** leave `LLM_PROVIDER=opencode` in
  `.env`. Inference is routed to the local OpenCode service started
  above; the model is the one configured for OpenCode (override with
  `OPENCODE_BRAIN_MODEL=provider/model` in `.env`).
- **Direct API:** set `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (any
  OpenAI-compatible endpoint with an image-capable model), and remove or
  comment out `LLM_PROVIDER`.

Optional but recommended on the phone: `TERMINAL_HOST=pty` turns the
app's terminal window from remembered tabs into live PTY sessions
(bash / OpenCode tabs run in the browser window; sockets accept only
loopback and this device's own addresses). `SEARCH_API_KEY` (Brave) and
`TTS_API_KEY` unlock web lookups and spoken replies.

Edit `.env` in a terminal editor on the device. Never paste keys into
chat, issues, or commits. The setup script sets `.env` to mode `600`.

## 5. Start the app

```sh
./scripts/phone-start.sh     # launches the supervisor if needed
```

On a phone set up with Termux:Boot + the native `~/.bashrc` hook
(see `docs/environment-improvements.md`), opening Termux — at boot
or any time after — auto-launches the supervisor in a detached
container session; `phone-start.sh` is then just a status check.
Never foreground-start the server (`bun run start` in a login
session): proot's `--kill-on-exit` kills it when that session
exits. To restart the server, kill its PID and the supervisor
revives it within seconds.

Then open **http://localhost:3000** in the phone browser (same device).
Allow camera/mic when asked. The terminal window (chip on the stage)
opens live shell/OpenCode tabs because `TERMINAL_HOST=pty` is set.

Keep Termux (and the Ubuntu session) running in the background while you
use the app; `termux-wake-lock` helps if Android naps the process.

### Headless smoke test (no keys, no OpenCode service needed)

```sh
IR_STUB_AGENT=1 bun ./scripts/smoke-test.ts http://localhost:3000
```

against a server started with `IR_STUB_AGENT=1`. Stub replies are marked
`[stub]` — they prove the plumbing, not live agent quality.

## 6. Daily rhythm + updates

```sh
proot-distro login ubuntu
cd interface-robot
git pull
bun install && bun run build
# restart the running server by PID (supervisor revives it):
kill "$(pgrep -f 'server[.]ts' | head -1)"
./scripts/phone-start.sh   # status check / supervisor launch if down
```

Code changes made with the in-app terminal or OpenCode tabs land in the
working tree like any other edit — review with `git status` /
`git diff` before committing, same as on a desktop.

## Security checklist

- [ ] `.env`, `data/`, `~/.config/opencode/`, logs and databases are
      git-ignored (verify with `git status` before every commit).
- [ ] Keys were entered on the device, never in chat or a commit.
- [ ] Approval gates left **on** (Menu → Settings) unless you
      deliberately want the robot to type into your terminal tabs —
      the gates block the robot's terminal actions while on; your own
      typing is never gated.
- [ ] Terminal sockets are loopback / own-device only by design, but a
      terminal is remote code execution: don't expose port 3000 to
      other networks.
- [ ] Before open-sourcing a fork, grep your diff for keys, tokens,
      emails, and absolute home paths (e.g. `/data/data/com.termux/…`
      or `/home/<you>/…`) — examples here use `$HOME`/`$PREFIX` and
      repo-relative paths only.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `bun: command not found` | `export PATH="$HOME/.bun/bin:$PATH"` (setup script checks this for you) |
| App loads, AI says a key is missing | `.env` has no usable brain configured: either start `opencode service` with `LLM_PROVIDER=opencode`, or fill `LLM_API_KEY` (direct mode) |
| Terminal tabs say unavailable | `TERMINAL_HOST=pty` missing in `.env`, or server started before the change — restart the server |
| Terminal tab stuck after server restart | Tap the tab: remembered sessions relaunch on connect |
| Port 3000 busy | Another server is running: stop it, or set `PORT=3001` in `.env` |
| Keyboard won't open in terminal | Tap inside the black terminal area, or use the “Type a command…” field at the window's bottom |
| Android killed the session | Reopen native Termux — its `~/.bashrc` hook relaunches the supervisor (server+bridge revive in seconds); never foreground-start the server. Consider `termux-wake-lock` |
