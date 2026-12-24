// Illusion pins: an illusion is an instructed pass building a slot-HTML
// lookalike of a real surface (a mock menu, a fake terminal, a rebuilt
// calculator…) instead of firing the real registry mechanism. There is
// no server-side detection of lookalike slots — the guide prohibitions
// plus the mechanism fields are the control surface — so this registry
// pins each covered surface to its exact prohibition phrase AND its
// mechanism phrase in the built-in guide constants: wording cannot
// silently rot away, and a row is added here when a new surface gets
// covered. Known uncovered spots (surfaces with no robot field at
// all, like opening Saved Captures — no mechanism exists to fire) are
// deliberately absent until a mechanism or wording covers them.

import { expect, test } from "bun:test";
import {
  CAMERA_CHARTER,
  DOCK_GUIDE,
  LIBRARY_GUIDE,
  LOOK_GUIDE,
  MENU_GUIDE,
  SLOT_GUIDE,
  TERMINAL_FULL_GUIDE,
} from "../server/src/actions/guides";

const GUIDES = {
  MENU_GUIDE,
  DOCK_GUIDE,
  LIBRARY_GUIDE,
  TERMINAL_FULL_GUIDE,
  LOOK_GUIDE,
  CAMERA_CHARTER,
  SLOT_GUIDE,
} as const;

type GuideName = keyof typeof GUIDES;

interface IllusionSpot {
  /** The lookalike the robot must NOT build in the slots. */
  surface: string;
  /** The built-in guide constant carrying the prohibition. */
  guide: GuideName;
  /** The real registry mechanism to use instead. */
  mechanism: string;
  /** Exact prohibition phrase in that guide. */
  phrase: string;
  /** Exact phrase naming the mechanism in that guide. */
  mechanismPhrase: string;
}

const ILLUSION_SPOTS: readonly IllusionSpot[] = [
  {
    surface: "mock menu",
    guide: "MENU_GUIDE",
    mechanism: "menu order",
    phrase: "NEVER build a mock menu",
    mechanismPhrase: "return the `menu` order",
  },
  {
    surface: "shell-layout lookalike (chat page, transcript, dock mode…)",
    guide: "MENU_GUIDE",
    mechanism: "layout order",
    phrase: "THE SHELL LAYOUT — SAME RULE",
    mechanismPhrase: "return the `layout` order",
  },
  {
    surface: "fake terminal",
    guide: "TERMINAL_FULL_GUIDE",
    mechanism: "terminalAction",
    phrase: "NEVER build a fake terminal",
    mechanismPhrase: "terminalAction",
  },
  {
    surface: "rebuilt library app (calculator, notes, timer, weather, media)",
    guide: "LIBRARY_GUIDE",
    mechanism: "libraryOpenId / libraryAction",
    phrase: "never rebuild a library app in the slots",
    mechanismPhrase: "libraryOpenId",
  },
  {
    surface: "rebuilt saved window",
    guide: "DOCK_GUIDE",
    mechanism: "dockOpenId",
    phrase: "never rebuild a saved window in the slots when you were asked to open it",
    mechanismPhrase: "dockOpenId",
  },
  {
    surface: "invented look photo",
    guide: "LOOK_GUIDE",
    mechanism: "data-look-photo hydration",
    phrase: "Never invent an image URL",
    mechanismPhrase: "data-look-photo",
  },
  {
    surface: "fake camera feed",
    guide: "CAMERA_CHARTER",
    mechanism: "camera order",
    phrase: "never build a fake camera feed in the slots",
    mechanismPhrase: "return the camera order",
  },
  {
    surface: "fake dock save (dock strip lookalike in the slots)",
    guide: "DOCK_GUIDE",
    mechanism: "dockSave",
    phrase: "Never draw a fake dock in the slots",
    mechanismPhrase: "return dockSave",
  },
  {
    surface: "dead or fake control in the slots",
    guide: "SLOT_GUIDE",
    mechanism: "js-slot wiring (or app-wired data-touch / data-say)",
    phrase: "Every control you render must work",
    mechanismPhrase: "wired in the js slot",
  },
];

test("the illusion registry covers each surface once, under a known guide", () => {
  const surfaces = ILLUSION_SPOTS.map((s) => s.surface);
  expect(new Set(surfaces).size).toBe(surfaces.length);
  for (const spot of ILLUSION_SPOTS) {
    expect(GUIDES[spot.guide], spot.surface).toBeTypeOf("string");
    expect(GUIDES[spot.guide].length, spot.surface).toBeGreaterThan(0);
  }
});

test("every covered surface keeps its prohibition and mechanism phrases", () => {
  for (const spot of ILLUSION_SPOTS) {
    const text = GUIDES[spot.guide];
    expect(
      text.includes(spot.phrase),
      `${spot.surface} — prohibition phrase missing from ${spot.guide}: ${spot.phrase}`,
    ).toBe(true);
    expect(
      text.includes(spot.mechanismPhrase),
      `${spot.surface} — mechanism (${spot.mechanism}) phrase missing from ${spot.guide}: ${spot.mechanismPhrase}`,
    ).toBe(true);
  }
});
