# Queued tasks — waiting on Wi‑Fi / home

_Active memory file (created 2026-12-16). These are the tasks that need
home Wi‑Fi, a browser login, credits, or a setup step we deliberately
parked. Work them in order when back home; check boxes off and update
status lines in place as they complete. Everything here is local to
this phone — no computer required except where noted._

## How to use this file

- One task = one sitting. Finish its **Verify** step before checking it.
- Update the **Status** line when a task is done, blocked, or changed.
- If a step fails, write the exact error next to the task instead of
  starting a new chat thread — the next session picks up here.

---

## 1. Push `phone-setup` to GitHub

Status: **waiting** — branch ready locally (`ahead 5` at last count:
merge + endgame docs), `main` and `laptop-setup` deliberately untouched.

Needs: GitHub auth for this container. Two routes, pick either:

**Route A — deploy key (computer or phone browser):**
1. Generate/keep the on-device key at `~/.ssh/id_ed25519` in the
   container (public key already generated; see `docs/endgame.md` history).
2. Repo → Settings → Deploy keys → Add deploy key, title `phone-push`,
   tick **Allow write access**, paste the public key.
   Direct page: `github.com/sombraglitch/interface-robot/settings/keys`

**Route B — `gh` device flow (phone browser):**
```sh
gh auth login --web --hostname github.com --git-protocol https
# open the printed URL in a browser, enter the one-time code, authorize
gh auth setup-git
```

Then push **phone-setup only** (the `git push` approval prompt is
intentional):
```sh
cd /root/interface-robot-phone-setup
git remote set-url origin https://github.com/sombraglitch/interface-robot.git  # only for Route B
git push origin phone-setup
git status -sb   # expect: ## phone-setup...origin/phone-setup (clean)
```

Verify: branch on GitHub shows merge commit `5adf801` + endgame docs.

## 2. Activate Shizuku (one-time, home Wi‑Fi)

Status: **waiting** — Shizuku APK already downloaded from F‑Droid
(Apache-2.0 upstream: RikkaApps/Shizuku).

1. Settings → System → Developer options → **Wireless debugging** ON
2. Open Shizuku → **Start via Wireless debugging** → pair with the
   6-digit code from Developer options (Shizuku's notification flow)
3. Confirm the Shizuku service shows running; note it stops on reboot
   and pairs per-boot via the same flow

Verify: Shizuku app shows “Running”; `rish` step below works.

## 3. Install `rish` in Termux and verify shell access

Status: **waiting on 2**.

1. Get `rish` + `rish_shizuku.dex` (Shizuku app's rish export, or the
   GitHub release) into the Termux home; `chmod +x rish`
2. `./rish -c id` → expect `uid=2000(shell)`
3. Smoke: `./rish -c 'input tap 500 500'` or `uiautomator dump` to a file

Verify: uid 2000 shell from Termux with no network involved.

## 4. Device automation bridge (repo scripts)

Status: **waiting on 2–3**. Design already decided:

- Small localhost HTTP bridge running in **native Termux** (outside the
  repo's js server; the script itself lives in `scripts/` on this branch)
  wrapping `rish -c` calls: `/tap`, `/text`, `/key`, `/screenshot`, `/ui`
- Container/robot reaches it at `http://127.0.0.1:<port>` — same device,
  zero external network
- Chrome: forward `chrome_devtools_remote` (via adb once paired, or
  `socat` from the rish shell) for DOM-level browser automation

Verify: from the container, `curl` the bridge `/ui` and get a hierarchy
dump; tap opens an app the robot can then read back.

## 5. OpenAI credits → switch brain to GPT‑6 Luna (and API voice)

Status: **waiting** — TTS key already copied from the LLM key in `.env`;
both are blocked only by the zero credit balance.

1. Top up at `platform.openai.com/settings/organization/billing`
2. Confirm exact model id (`gpt-6-luna` expected) via the API model list
3. In `/root/interface-robot/.env`: remove/empty `LLM_PROVIDER=opencode`,
   set `LLM_MODEL=<id>`; restart the app server
4. Re-run the benchmark：“hello” quickReply, snake-game build,
   terminal delegation ask, voice reply

Verify: `speakReply` returns audio (not 429/missing-key), snake builds
in one pass, delegation answers land within the quiet waits.

## 6. tmux persistence (apt install + host evaluation)

Status: **waiting on network** — candidate `tmux 3.6a` available in the
container's apt repos. Evaluate as the persistence layer behind
`TerminalHost` (Phase 3 in `docs/endgame.md`); keep Bun PTY primary
unless tmux clearly wins on restart survival.

## 7. Pinned/source-built Shizuku (Phase 4/5)

Status: **waiting on 2–4** — once the bridge works against the F‑Droid
build, pin an upstream Shizuku tag + checksum in `phone-setup.sh`, or
build from source (Gradle in container), per `docs/endgame.md` Phase 4.

---

## Parked locally (no Wi‑Fi needed, do anytime)

- [ ] Split view for the terminal window (two tabs side by side)
- [ ] Docs sweep: action counts (actual = 44), API.md terminal section
- [ ] Extract duplicated session-creation logic in `terminal.ts`
- [ ] Remove stray `EMPTY` + `.tsbuildinfo` droppings in the main worktree
