// Startup warning for the env-over-.env trap: Bun's .env autoload
// never overrides a variable already exported in the process
// environment, so an agent/CI shell that inherited yesterday's
// OPENCODE_BRAIN_MODEL silently beats an edited repo .env (observed
// live: a brain-model switch restarted onto the old paid model with
// no error anywhere). This module only REPORTS divergence for the
// two non-secret brain selectors — it never changes precedence,
// never reads or prints tokens, and never fails startup.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The only keys checked (and the only values ever printed). */
export const DIVERGENCE_CHECKED_KEYS = [
  "OPENCODE_BRAIN_MODEL",
  "BRAIN_URL",
] as const;

/** Minimal .env parser: KEY=VALUE lines, blanks/comments ignored,
 *  surrounding quotes stripped, last definition wins. No expansion. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** One warning per checked key present (non-empty) in BOTH sources
 *  with different values. The process-environment value is what the
 *  server will actually use — the warning says so, and how the
 *  divergence most likely happened. */
export function envDivergenceWarnings(
  processEnv: Record<string, string | undefined>,
  fileEnv: Record<string, string | undefined>,
): string[] {
  const warnings: string[] = [];
  for (const key of DIVERGENCE_CHECKED_KEYS) {
    const fromEnv = processEnv[key];
    const fromFile = fileEnv[key];
    if (!fromEnv || !fromFile || fromEnv === fromFile) continue;
    warnings.push(
      `[env] warning: ${key} differs between the process environment ` +
        `("${fromEnv}") and the repo .env ("${fromFile}"); the ` +
        `process-environment value wins (Bun .env autoload never ` +
        `overrides exported vars). Unset it in the launching shell ` +
        `or fix .env to silence.`,
    );
  }
  return warnings;
}

/** Compare this process's env against the repo .env (anchored at
 *  this checkout, server/src -> repo root — never cwd). Any read
 *  failure (no .env file, e.g. tests/scratch runs) yields no
 *  warnings: divergence is only knowable when both sides speak. */
export function repoEnvDivergenceWarnings(
  processEnv: Record<string, string | undefined> = process.env,
): string[] {
  try {
    const text = readFileSync(
      join(import.meta.dir, "..", "..", ".env"),
      "utf8",
    );
    return envDivergenceWarnings(processEnv, parseEnvText(text));
  } catch {
    return [];
  }
}
