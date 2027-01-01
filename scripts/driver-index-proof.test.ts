// Driver index proof: categories partition the seed instruction
// set exactly once; keyword selection unlocks the right guides
// per turn (avatar ask -> avatar guide, terminal ask -> terminal
// guide, plain hi -> core only); the index summary stays pointer-
// size; and a typical work prompt shrinks from the old ~46k-char
// fixed subset to a few thousand chars.
import { describe, expect, test } from "bun:test";
import { SEED_NODES } from "../server/src/robotMapSeed";
import {
  buildDriverIndexSummary,
  GUIDE_CATEGORIES,
  selectGuidesForTurn,
} from "../server/src/driver-index";
import { guideSetFromMap, robotMapSchema } from "../server/src/actions/map";
import { buildSeedMap } from "../server/src/robotMapSeed";
import { composeWorkPrompt } from "../server/src/driver";

describe("driver guide index", () => {
  test("categories partition every seed instruction exactly once", () => {
    const seeded = SEED_NODES.filter((n) => n.kind === "instruction").map(
      (n) => n.id,
    );
    const categorized = Object.values(GUIDE_CATEGORIES).flat();
    expect(([...categorized] as string[]).sort()).toEqual([...seeded].sort());
    expect(new Set(categorized).size).toBe(categorized.length);
  });

  test("keyword selection: avatar ask unlocks avatar guide + core, not slot", () => {
    const ids = selectGuidesForTurn(
      "make the avatar blue and give it a new dance",
    );
    expect(ids[0]).toBe("ins-driver");
    expect(ids).toContain("ins-avatar");
    expect(ids).not.toContain("ins-slot");
  });

  test("keyword selection: terminal and weather asks unlock their guides", () => {
    expect(
      selectGuidesForTurn("open a terminal and run ls in bash"),
    ).toContain("ins-terminal");
    const weather = selectGuidesForTurn("what is the weather outside today?");
    expect(weather).toContain("ins-sense");
    expect(weather).toContain("ins-library");
  });

  test("plain greeting stays core-only; hello unlocks quick-intro", () => {
    expect(selectGuidesForTurn("hi there")).toEqual(["ins-driver"]);
    expect(selectGuidesForTurn("hello there")).toContain("ins-quick-intro");
  });

  test("selection is capped", () => {
    const ids = selectGuidesForTurn(
      "camera track hands build draw avatar dance terminal opencode shell video watch calculator timer weather paint explain detail show perform hello map",
      { maxGuides: 4 },
    );
    expect(ids.length).toBeLessThanOrEqual(4);
    expect(ids[0]).toBe("ins-driver");
  });

  test("index summary is pointer-size and names categories", () => {
    const summary = buildDriverIndexSummary();
    expect(summary.length).toBeLessThan(900);
    for (const cat of Object.keys(GUIDE_CATEGORIES)) {
      expect(summary).toContain(cat);
    }
    expect(summary).toContain("ins-driver");
  });

  test("work prompt with selection is a fraction of the old fixed subset", () => {
    const gs = guideSetFromMap(robotMapSchema.parse(buildSeedMap()));
    const textsFor = (ids: string[]) =>
      ids.flatMap((id) => gs.line("pass-driver", id)).join("\n\n");
    const oldSubset = textsFor([
      "ins-driver",
      "ins-sense",
      "ins-charter",
      "ins-slot",
      "ins-balance",
      "ins-show",
      "ins-avatar",
      "ins-terminal",
    ]);
    const userText = "make the avatar blue and give it a new dance";
    const selected = textsFor(selectGuidesForTurn(userText));
    const prompt = composeWorkPrompt({
      userText,
      guidesText: selected,
      delegateBuilds: true,
    });
    expect(selected.length).toBeLessThan(oldSubset.length * 0.4);
    const oldPrompt = composeWorkPrompt({
      userText,
      guidesText: oldSubset,
      delegateBuilds: true,
    });
    expect(prompt.length).toBeLessThan(oldPrompt.length * 0.35);
  });
});
