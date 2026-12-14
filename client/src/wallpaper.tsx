// The wallpapers: the intro's and the blank canvas's animated
// backdrops — their specs, defaults, the frame painter, and
// the layer component. Moved verbatim from App.tsx's top
// section (2026-12-14 split).
import {
  useEffect,
  useRef,
} from "react";
import {
  api,
  type ApiResponse,
} from "./api";
import {
  DRAW_COLORS,
  particleRand,
} from "./app-shared";

// ---- The wallpapers: intro + blank canvas ----
// Two surfaces wear a wallpaper behind everything: the
// boot-up intro's backdrop and the blank canvas (the stage
// with no feed picture and no window up). Each has a default
// set out of the box — raining ones and zeros on the intro, a
// wireframe 3D space on the blank canvas — and the defaults
// play until the USER asks the agent for a change. The agent
// restyles a surface only on that ask, returning a `wallpaper`
// order in its pass (the same JSON shape as the avatar's idle
// field: style, count, color, speed); the client persists it
// through setWallpaper, so the look survives reopening, and
// "default" in an order clears a surface back to its default.
// Nothing restyles a wallpaper automatically. The layer is a
// plain canvas under the surface's own content, painted at
// ~30fps, frozen on one frame when the speed is "still" or
// the system asks for reduced motion.
export type WallpaperSpec = NonNullable<
  ApiResponse<typeof api, "getWallpaper">["intro"]
>;
export type WallpaperOrder = NonNullable<
  ApiResponse<typeof api, "placeOverlay">["wallpaper"]
>;
export const DEFAULT_INTRO_WALLPAPER: WallpaperSpec = {
  style: "binary-rain",
  count: 30,
  color: null,
  speed: "steady",
};
export const DEFAULT_CANVAS_WALLPAPER: WallpaperSpec = {
  style: "wireframe",
  count: 18,
  color: null,
  speed: "slow",
};
const WALLPAPER_SPEED: Record<WallpaperSpec["speed"], number> = {
  still: 0,
  slow: 0.45,
  steady: 1,
  fast: 1.9,
};

function wallpaperRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Paint one wallpaper frame. `t` is speed-scaled seconds. */
function drawWallpaper(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  spec: WallpaperSpec,
): void {
  const hex = spec.color ? DRAW_COLORS[spec.color] : DRAW_COLORS.green;
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  if (spec.style === "binary-rain") {
    // Columns of falling ones and zeros, each with a bright
    // head and a fading trail — the intro's default rain.
    const cols = Math.max(
      6,
      Math.min(72, Math.round((spec.count * w) / 420)),
    );
    const colW = w / cols;
    ctx.font = "600 14px ui-monospace, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < cols; i++) {
      const fall = 55 + particleRand(i, 11) * 90;
      const headY =
        ((particleRand(i, 12) * (h + 180) + t * fall) % (h + 180)) - 90;
      const trail = 13 + Math.floor(particleRand(i, 13) * 13);
      const dim = 0.5 + particleRand(i, 14) * 0.5;
      for (let j = 0; j < trail; j++) {
        // Wrapped, so a column leaving the bottom re-enters
        // at the top with its trail behind it — the rain
        // fills the whole screen instead of thinning out
        // toward the bottom.
        const raw = headY - j * 16;
        const y = (((raw % (h + 32)) + h + 32) % (h + 32)) - 16;
        const bit =
          particleRand(i * 31 + j, Math.floor(t * 3) + 40) > 0.5
            ? "1"
            : "0";
        ctx.fillStyle =
          j === 0
            ? wallpaperRgba("#eaffef", 0.92 * dim)
            : wallpaperRgba(hex, 0.68 * dim * (1 - j / trail));
        ctx.fillText(bit, i * colW + colW / 2, y);
      }
    }
    return;
  }
  if (spec.style === "wireframe" || spec.style === "grid") {
    // A wireframe 3D space: perspective grid planes and
    // tunnel rings receding to a vanishing point, the rings
    // drifting toward the viewer; the wireframe style adds
    // floating wireframe cubes turning in the space, the
    // grid style keeps only the floor under a horizon glow.
    const cy = spec.style === "wireframe" ? h * 0.46 : h * 0.58;
    const glow = ctx.createRadialGradient(
      cx,
      cy,
      0,
      cx,
      cy,
      Math.min(w, h) * 0.6,
    );
    glow.addColorStop(0, wallpaperRgba(hex, 0.15));
    glow.addColorStop(1, wallpaperRgba(hex, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = 1;
    const spokes = 7 + Math.round(spec.count / 3);
    ctx.strokeStyle = wallpaperRgba(hex, 0.17);
    ctx.beginPath();
    for (let i = -spokes; i <= spokes; i++) {
      const xEdge = cx + i * w * 0.16;
      ctx.moveTo(cx, cy);
      ctx.lineTo(xEdge, h);
      if (spec.style === "wireframe") {
        ctx.moveTo(cx, cy);
        ctx.lineTo(xEdge, 0);
      }
    }
    ctx.stroke();
    // Rings / cross-lines travelling out of the vanishing
    // point, spacing opening up as they near (perspective).
    const rings = 8;
    for (let k = 0; k < rings; k++) {
      const p = (k / rings + t * 0.045) % 1;
      const s = Math.pow(p, 2.1);
      if (s < 0.004) continue;
      ctx.strokeStyle = wallpaperRgba(hex, 0.05 + 0.3 * s);
      if (spec.style === "wireframe") {
        const halfW = w * 0.64 * s;
        const halfH = h * 0.64 * s;
        ctx.strokeRect(cx - halfW, cy - halfH, halfW * 2, halfH * 2);
      } else {
        const y = cy + (h - cy) * s;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = wallpaperRgba(hex, 0.28);
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.stroke();
    if (spec.style === "wireframe") {
      const cubes = 3 + Math.round(spec.count / 6);
      for (let i = 0; i < cubes; i++) {
        const size = 20 + particleRand(i, 21) * 44;
        const x = particleRand(i, 22) * w;
        const y =
          particleRand(i, 23) * h +
          Math.sin(t * 0.7 + i * 1.7) * 7;
        const rot = t * (0.14 + particleRand(i, 24) * 0.22) + i;
        const off = size * 0.38;
        const corner = (dx: number, dy: number): [number, number] => [
          x + dx * Math.cos(rot) - dy * Math.sin(rot),
          y + dx * Math.sin(rot) + dy * Math.cos(rot),
        ];
        const half = size / 2;
        const front: Array<[number, number]> = [
          corner(-half, -half),
          corner(half, -half),
          corner(half, half),
          corner(-half, half),
        ];
        const back = front.map(
          ([px, py]): [number, number] => [px + off, py - off],
        );
        ctx.strokeStyle = wallpaperRgba(hex, 0.36);
        ctx.beginPath();
        for (const face of [front, back]) {
          face.forEach(([px, py], idx) => {
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
        }
        front.forEach(([px, py], idx) => {
          const b = back[idx];
          if (!b) return;
          ctx.moveTo(px, py);
          ctx.lineTo(b[0], b[1]);
        });
        ctx.stroke();
      }
    }
    return;
  }
  if (spec.style === "starfield") {
    const stars = 40 + spec.count * 5;
    for (let i = 0; i < stars; i++) {
      const x = particleRand(i, 31) * w;
      const drift = 5 + particleRand(i, 32) * 22;
      const y = (particleRand(i, 33) * h + t * drift) % h;
      const r = 0.6 + particleRand(i, 34) * 1.7;
      const tw =
        0.25 +
        0.65 *
          Math.abs(Math.sin(t * (0.5 + particleRand(i, 35)) + i * 1.3));
      ctx.fillStyle = wallpaperRgba(hex, tw);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (r > 2) {
        ctx.strokeStyle = wallpaperRgba(hex, tw * 0.6);
        ctx.beginPath();
        ctx.moveTo(x - r * 3, y);
        ctx.lineTo(x + r * 3, y);
        ctx.moveTo(x, y - r * 3);
        ctx.lineTo(x, y + r * 3);
        ctx.stroke();
      }
    }
    return;
  }
  if (spec.style === "motes") {
    const motes = Math.max(4, spec.count * 2);
    ctx.shadowColor = hex;
    ctx.shadowBlur = 9;
    for (let i = 0; i < motes; i++) {
      const rise = 9 + particleRand(i, 41) * 20;
      const y = h - ((particleRand(i, 42) * h + t * rise) % (h + 30));
      const x =
        particleRand(i, 43) * w +
        Math.sin(t * 0.6 + i * 2.1) * 14;
      const r = 1.4 + particleRand(i, 44) * 2.8;
      const a = 0.22 + particleRand(i, 45) * 0.5;
      ctx.fillStyle = wallpaperRgba(hex, a);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    return;
  }
  if (spec.style === "waves") {
    const lines = 4 + Math.round(spec.count / 4);
    ctx.lineWidth = 1.4;
    for (let i = 0; i < lines; i++) {
      const baseY = (h * (i + 1)) / (lines + 1);
      const amp = 12 + particleRand(i, 51) * 26;
      const freq = 0.008 + particleRand(i, 52) * 0.01;
      ctx.strokeStyle = wallpaperRgba(hex, 0.13 + 0.3 * (i / lines));
      ctx.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const y =
          baseY +
          Math.sin(x * freq + t * 1.4 + i * 1.15) * amp +
          Math.sin(x * freq * 2.7 - t * 0.9 + i) * amp * 0.35;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
  // "none": the plain dark stage — nothing painted.
}

/** One surface's wallpaper layer: a canvas filling its
 *  (positioned) parent, behind the surface's own content. */
export function WallpaperLayer({ spec }: { spec: WallpaperSpec }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const speed = WALLPAPER_SPEED[spec.speed];
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let raf = 0;
    let last = 0;
    const start = performance.now();
    const paint = (t: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWallpaper(ctx, w, h, t, spec);
    };
    if (speed === 0 || reduced || spec.style === "none") {
      // One settled frame (a mid-animation moment, so the
      // still form reads as the style, not its first tick).
      paint(12);
      const ro = new ResizeObserver(() => paint(12));
      ro.observe(canvas);
      return () => ro.disconnect();
    }
    const frame = (now: number) => {
      raf = window.requestAnimationFrame(frame);
      if (now - last < 33) return;
      last = now;
      paint(((now - start) / 1000) * speed);
    };
    raf = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(raf);
  }, [spec]);
  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      data-wallpaper={spec.style}
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
