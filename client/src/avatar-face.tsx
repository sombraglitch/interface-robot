// The avatar's faces by mood: AvatarFace for the agent's chosen
// forms and IntroBotFace for the intro robot, plus the spiral
// eye both dizzy faces share. Moved verbatim from App.tsx's
// top section (2026-12-14 split).
import { type AvatarSpec } from "./app-shared";

/** An Archimedean spiral as an SVG polyline point list — the
 *  swirly eye of the dizzy face, wound two and a half turns
 *  out from its center. Shared by both face renderers. */
function spiralPoints(cx: number, cy: number, maxR: number): string {
  const pts: string[] = [];
  const steps = 44;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 5;
    const r = 0.8 + (i / steps) * (maxR - 0.8);
    pts.push(
      `${(cx + r * Math.cos(t)).toFixed(1)},${(cy + r * Math.sin(t)).toFixed(1)}`,
    );
  }
  return pts.join(" ");
}

// ---- The avatar's face, by mood ----
// Eyes and a mouth drawn in a 220x220 box whose middle is
// (110, 110); the shape (orb, star, ghost…) sits behind them.
// The ink is a near-black green that reads on every coloration.
export function AvatarFace({ mood }: { mood: AvatarSpec["mood"] }) {
  const ink = "#0b150d";
  const eye = (cx: number, r: number) => (
    <circle cx={cx} cy={102} r={r} fill={ink} />
  );
  const closedEye = (x: number) => (
    <path
      d={`M${x} 100 q9 7 18 0`}
      stroke={ink}
      strokeWidth={5}
      fill="none"
      strokeLinecap="round"
    />
  );
  const smile = (d: string) => (
    <path
      d={d}
      stroke={ink}
      strokeWidth={5}
      fill="none"
      strokeLinecap="round"
    />
  );
  switch (mood) {
    case "excited":
      return (
        <g>
          {eye(88, 9.5)}
          {eye(132, 9.5)}
          <circle cx={85} cy={98} r={3} fill="#fff" opacity={0.85} />
          <circle cx={129} cy={98} r={3} fill="#fff" opacity={0.85} />
          <ellipse cx={110} cy={130} rx={13} ry={10} fill={ink} />
        </g>
      );
    case "silly":
      return (
        <g>
          {eye(88, 7.5)}
          <path
            d="M124 102 q8 -7 16 0"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          {smile("M90 124 q20 15 40 0")}
          <rect x={101} y={133} width={18} height={13} rx={6} fill="#ff7d9c" />
        </g>
      );
    case "proud":
      return (
        <g>
          {closedEye(79)}
          {closedEye(123)}
          {smile("M94 128 q18 9 34 -3")}
        </g>
      );
    case "sleepy":
      return (
        <g>
          {closedEye(79)}
          {closedEye(123)}
          <circle cx={110} cy={129} r={4.5} fill={ink} />
        </g>
      );
    case "curious":
      return (
        <g>
          {eye(88, 7)}
          {eye(132, 9.5)}
          <path
            d="M121 86 q11 -6 21 -1"
            stroke={ink}
            strokeWidth={4.5}
            fill="none"
            strokeLinecap="round"
          />
          <ellipse cx={110} cy={130} rx={6} ry={7.5} fill={ink} />
        </g>
      );
    case "calm":
      return (
        <g>
          {eye(88, 6.5)}
          {eye(132, 6.5)}
          {smile("M96 127 q14 9 28 0")}
        </g>
      );
    case "idle":
      // The at-rest face a state machine starts in: plain dot
      // eyes and a small straight mouth — awake, saying nothing.
      return (
        <g>
          {eye(88, 7)}
          {eye(132, 7)}
          <path
            d="M99 129 h22"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "dancing":
      // Closed happy arcs and an open grin; the music notes
      // float in AvatarFigure, keyed on the same face.
      return (
        <g>
          <path
            d="M79 104 q9 -8 18 0"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M123 104 q9 -8 18 0"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <ellipse cx={110} cy={128} rx={12} ry={9} fill={ink} />
        </g>
      );
    case "dizzy":
      // Spiral eyes and a wavy mouth: the shake reaction's
      // face — the room is spinning.
      return (
        <g>
          <polyline
            points={spiralPoints(88, 102, 10.5)}
            fill="none"
            stroke={ink}
            strokeWidth={4}
            strokeLinecap="round"
          />
          <polyline
            points={spiralPoints(132, 102, 10.5)}
            fill="none"
            stroke={ink}
            strokeWidth={4}
            strokeLinecap="round"
          />
          <path
            d="M90 130 q6.7 -7 13.3 0 q6.7 7 13.3 0 q6.7 -7 13.4 0"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "angry":
      // Brows slanted down toward the middle, hard eyes, and
      // a frown: the tapped-too-many-times face.
      return (
        <g>
          <path
            d="M76 86 l24 8"
            stroke={ink}
            strokeWidth={5.5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M144 86 l-24 8"
            stroke={ink}
            strokeWidth={5.5}
            fill="none"
            strokeLinecap="round"
          />
          {eye(88, 7)}
          {eye(132, 7)}
          <path
            d="M93 139 q17 -13 34 0"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "thinking":
      // Eyes cast up and to one side, one brow raised, a
      // small flat mouth, and a fist tucked under the chin:
      // the thinker — worn while the app works on an ask.
      return (
        <g>
          <circle cx={85} cy={96} r={6.5} fill={ink} />
          <circle cx={129} cy={96} r={6.5} fill={ink} />
          <path
            d="M118 82 q11 -6 21 -1"
            stroke={ink}
            strokeWidth={4.5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M100 126 h16"
            stroke={ink}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <circle cx={124} cy={138} r={8} fill={ink} />
        </g>
      );
    default:
      // happy
      return (
        <g>
          {eye(88, 7.5)}
          {eye(132, 7.5)}
          {smile("M91 125 q19 14 38 0")}
        </g>
      );
  }
}

// ---- The intro robot's face, by mood ----
// The intro robot's face is drawn in its own coloration —
// glowing oval eyes and a smile on its dark head, the way it
// looks in the boot-up intro — not the dark-ink face the filled
// shapes wear. Coordinates sit inside the intro head drawn in
// AvatarFigure (head spans x 50–170, y 62–162; middle ~(110,112)).
export function IntroBotFace({
  mood,
  color,
}: {
  mood: AvatarSpec["mood"];
  color: string;
}) {
  const eye = (cx: number, rx: number, ry: number) => (
    <ellipse cx={cx} cy={104} rx={rx} ry={ry} fill={color} />
  );
  const closedEye = (x: number) => (
    <path
      d={`M${x} 102 q10 8 20 0`}
      stroke={color}
      strokeWidth={5}
      fill="none"
      strokeLinecap="round"
    />
  );
  const smile = (d: string) => (
    <path
      d={d}
      stroke={color}
      strokeWidth={5}
      fill="none"
      strokeLinecap="round"
    />
  );
  switch (mood) {
    case "excited":
      return (
        <g>
          {eye(88, 8, 12.5)}
          {eye(132, 8, 12.5)}
          <circle cx={85} cy={99} r={3} fill="#fff" opacity={0.9} />
          <circle cx={129} cy={99} r={3} fill="#fff" opacity={0.9} />
          <ellipse cx={110} cy={130} rx={11} ry={8.5} fill={color} />
        </g>
      );
    case "silly":
      return (
        <g>
          {eye(88, 7.5, 10.5)}
          <path
            d="M124 102 q8 -7 16 0"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          {smile("M92 124 q18 13 36 0")}
          <rect x={101} y={133} width={18} height={12} rx={6} fill="#ff7d9c" />
        </g>
      );
    case "proud":
      return (
        <g>
          {closedEye(78)}
          {closedEye(122)}
          {smile("M94 128 q18 9 34 -3")}
        </g>
      );
    case "sleepy":
      return (
        <g>
          {closedEye(78)}
          {closedEye(122)}
          <circle cx={110} cy={129} r={4.5} fill={color} />
        </g>
      );
    case "curious":
      return (
        <g>
          {eye(88, 6.5, 8.5)}
          {eye(132, 8, 11.5)}
          <path
            d="M122 84 q11 -6 21 -1"
            stroke={color}
            strokeWidth={4.5}
            fill="none"
            strokeLinecap="round"
          />
          <ellipse cx={110} cy={130} rx={5.5} ry={7} fill={color} />
        </g>
      );
    case "calm":
      return (
        <g>
          {eye(88, 6.5, 9)}
          {eye(132, 6.5, 9)}
          {smile("M96 127 q14 9 28 0")}
        </g>
      );
    case "idle":
      return (
        <g>
          {eye(88, 6.5, 8.5)}
          {eye(132, 6.5, 8.5)}
          <path
            d="M99 129 h22"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "dancing":
      return (
        <g>
          <path
            d="M78 106 q10 -9 20 0"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M122 106 q10 -9 20 0"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <ellipse cx={110} cy={128} rx={11} ry={8.5} fill={color} />
        </g>
      );
    case "dizzy":
      // Glowing spiral eyes and a wavy mouth — the shake
      // reaction, in the robot's own coloration.
      return (
        <g>
          <polyline
            points={spiralPoints(88, 104, 10.5)}
            fill="none"
            stroke={color}
            strokeWidth={4}
            strokeLinecap="round"
          />
          <polyline
            points={spiralPoints(132, 104, 10.5)}
            fill="none"
            stroke={color}
            strokeWidth={4}
            strokeLinecap="round"
          />
          <path
            d="M90 130 q6.7 -7 13.3 0 q6.7 7 13.3 0 q6.7 -7 13.4 0"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "angry":
      // Brows slanted down toward the middle over hard eyes,
      // and a frown: the robot has had enough poking.
      return (
        <g>
          <path
            d="M76 86 l24 8"
            stroke={color}
            strokeWidth={5.5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M144 86 l-24 8"
            stroke={color}
            strokeWidth={5.5}
            fill="none"
            strokeLinecap="round"
          />
          {eye(88, 7, 9.5)}
          {eye(132, 7, 9.5)}
          <path
            d="M93 139 q17 -13 34 0"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
        </g>
      );
    case "thinking":
      // Eyes cast up and to one side, one brow raised, a
      // small flat mouth, and a fist tucked under the chin:
      // the thinker, in the robot's own coloration — worn
      // while the app works on an ask.
      return (
        <g>
          <ellipse cx={85} cy={98} rx={6} ry={8} fill={color} />
          <ellipse cx={129} cy={98} rx={6} ry={8} fill={color} />
          <path
            d="M119 84 q11 -6 21 -1"
            stroke={color}
            strokeWidth={4.5}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M100 126 h16"
            stroke={color}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
          />
          <circle cx={124} cy={138} r={7.5} fill={color} />
        </g>
      );
    default:
      // happy
      return (
        <g>
          {eye(88, 7.5, 10.5)}
          {eye(132, 7.5, 10.5)}
          {smile("M92 126 q18 13 36 0")}
        </g>
      );
  }
}
