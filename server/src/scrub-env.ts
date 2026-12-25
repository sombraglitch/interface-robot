// The one env scrub: the server's own env minus every key-shaped
// variable, for anything spawned on a user's behalf (terminal PTY
// sessions; future cartridge backends). One implementation — the
// terminal host and the sidecar previously carried identical copies
// that could drift apart silently.

import { homedir } from "node:os";

const KEY_SHAPED = /(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|(^|_)KEY(_|$))/i;

/** The scrubbed environment. With `forShell`, also pin TERM and
 *  guarantee the bun/opencode bins are on PATH (terminal sessions:
 *  a supervisor restart may not carry the PATH prefix this shell
 *  exports), matching what spawned shells expect. */
export function scrubbedEnv(
  opts: { forShell?: boolean } = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (KEY_SHAPED.test(key)) continue;
    env[key] = value;
  }
  if (!opts.forShell) return env;
  env.TERM = "xterm-256color";
  const currentPath = env.PATH ?? "";
  const extraBins = [`${homedir()}/.bun/bin`, `${homedir()}/.opencode/bin`].filter(
    (p) => !currentPath.split(":").includes(p),
  );
  if (extraBins.length > 0) {
    env.PATH = [...extraBins, ...(currentPath ? [currentPath] : [])].join(":");
  }
  return env;
}
