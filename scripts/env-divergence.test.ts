// Env-vs-.env divergence warning (cleanup slice 2B): an exported
// shell var silently beats the repo .env under Bun autoload. The
// warning covers only the two non-secret brain selectors, changes
// no precedence, and must never surface a token.

import { expect, test } from "bun:test";
import {
  envDivergenceWarnings,
  parseEnvText,
} from "../server/src/env-divergence";

test("parseEnvText handles comments, quotes, blanks, and last-wins", () => {
  expect(
    parseEnvText(
      [
        "# comment",
        "",
        "OPENCODE_BRAIN_MODEL=opencode/muse-ember-1.1-free",
        'BRAIN_URL="http://127.0.0.1:49374"',
        "  SPACED = value ",
        "NOEQUALS",
        "OPENCODE_BRAIN_MODEL=opencode/other-free",
      ].join("\n"),
    ),
  ).toEqual({
    OPENCODE_BRAIN_MODEL: "opencode/other-free",
    BRAIN_URL: "http://127.0.0.1:49374",
    SPACED: "value",
  });
});

test("divergence warns only when both sides define a checked key differently", () => {
  const file = {
    OPENCODE_BRAIN_MODEL: "opencode/muse-ember-1.1-free",
    BRAIN_URL: "http://127.0.0.1:49374",
  };
  // Identical: silent.
  expect(envDivergenceWarnings({ ...file }, file)).toEqual([]);
  // One-sided definitions: silent (nothing to diverge from).
  expect(envDivergenceWarnings({}, file)).toEqual([]);
  expect(envDivergenceWarnings(file, {})).toEqual([]);
  expect(
    envDivergenceWarnings(
      { OPENCODE_BRAIN_MODEL: "opencode/muse-ember-1.1-free" },
      file,
    ),
  ).toEqual([]);
  // The observed trap: stale export beats the edited .env.
  const warnings = envDivergenceWarnings(
    { OPENCODE_BRAIN_MODEL: "openai/gpt-5.6-luna" },
    file,
  );
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("OPENCODE_BRAIN_MODEL");
  expect(warnings[0]).toContain("openai/gpt-5.6-luna");
  expect(warnings[0]).toContain("opencode/muse-ember-1.1-free");
  expect(warnings[0]).toContain("process-environment value wins");
});

test("tokens are never checked or printed", () => {
  const warnings = envDivergenceWarnings(
    {
      BRAIN_TOKEN: "env-token-value",
      OPENCODE_BRAIN_MODEL: "opencode/muse-ember-1.1-free",
    },
    {
      BRAIN_TOKEN: "file-token-value",
      OPENCODE_BRAIN_MODEL: "opencode/muse-ember-1.1-free",
    },
  );
  expect(warnings).toEqual([]);
  expect(warnings.join("\n")).not.toContain("env-token-value");
  expect(warnings.join("\n")).not.toContain("file-token-value");
  expect(warnings.join("\n")).not.toContain("BRAIN_TOKEN");
});
