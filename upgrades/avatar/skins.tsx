// Skin renderers for the registry in action-library.ts (SKIN_REGISTRY).
//
// Every skin reads the exact same state the liquid orb reads — emotion,
// blink, look direction, speaking/listening/thinking, squish, glitch,
// glow, spin/bounce keys — because every skin implements the same JSON
// action library. Only the renderer changes:
//   orb   -> the CSS liquid body + SVG Face in App.tsx
//   retro -> RetroFace below (pixel blocks) on the .skin-retro-body
//   3d    -> ThreeAvatar below (real Three.js WebGL sphere)
//
// In the Interface Robot repo package this file ships as skins.tsx
// beside AvatarOrb.tsx; the 3d skin needs the `three` package there.

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Emotion } from "./action-library";

export interface SkinFaceProps {
  emotion: Emotion;
  blink: boolean;
  look: { x: number; y: number };
  speaking: boolean;
  listening: boolean;
  thinking: boolean;
  /** 0 round -> 1 fully squished against the screen. */
  squish: number;
  /** Live speech amplitude, 0-1 (drives the talking mouth). */
  level: number;
  glitching: boolean;
  glowPulsing: boolean;
  spinKey: number;
  bounceKey: number;
}

/* ---------------- retro pixel face ---------------- */

const PX = 10; // one pixel block in the 200x200 viewBox

function Block({
  x,
  y,
  w = 1,
  h = 1,
  fill = "#04331a",
  opacity,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  fill?: string;
  opacity?: number;
}) {
  return (
    <rect
      x={x * PX}
      y={y * PX}
      width={w * PX}
      height={h * PX}
      fill={fill}
      opacity={opacity}
    />
  );
}

/** Chunky pixel face: same emotions/look/blink, drawn in blocks. */
export function RetroFace({
  emotion,
  blink,
  look,
  speaking,
  listening,
  thinking,
  squish,
  level,
}: SkinFaceProps) {
  const dx = Math.round(look.x); // pupils step one block, no smoothing
  const dy = Math.round(look.y) + (thinking ? -1 : 0);
  const closed = blink || emotion === "sleepy";
  const strained = squish > 0.4;

  const eye = (cx: number) => {
    if (emotion === "love") {
      // pixel heart
      return (
        <g fill="#0b5c2a" transform={`translate(${dx * PX * 0.5} ${dy * PX * 0.5})`}>
          <Block x={cx - 1.5} y={8.5} fill="#0b5c2a" />
          <Block x={cx + 0.5} y={8.5} fill="#0b5c2a" />
          <Block x={cx - 1.5} y={9.5} w={3} fill="#0b5c2a" />
          <Block x={cx - 0.5} y={10.5} fill="#0b5c2a" />
        </g>
      );
    }
    if (emotion === "happy" || emotion === "excited") {
      // ^ ^ happy pixel eyes
      return (
        <g transform={`translate(${dx * PX * 0.5} ${dy * PX * 0.5})`}>
          <Block x={cx - 1.5} y={10} />
          <Block x={cx - 0.5} y={9} />
          <Block x={cx + 0.5} y={10} />
        </g>
      );
    }
    if (emotion === "glitch") {
      // X_X
      return (
        <g>
          <Block x={cx - 1.5} y={8.5} />
          <Block x={cx + 0.5} y={8.5} />
          <Block x={cx - 0.5} y={9.5} />
          <Block x={cx - 1.5} y={10.5} />
          <Block x={cx + 0.5} y={10.5} />
        </g>
      );
    }
    if (closed) {
      return <Block x={cx - 1.5} y={10} w={3} h={0.6} />;
    }
    const tall = listening ? 3.4 : emotion === "annoyed" ? 1.6 : 2.8;
    return (
      <g>
        <Block x={cx - 1} y={10 - tall / 2} w={2} h={tall * (1 - squish * 0.3)} />
        <Block x={cx + dx * 0.5} y={8.6 + dy * 0.5} w={0.7} h={0.7} fill="#eafff0" />
        {emotion === "annoyed" && (
          <>
            <Block x={cx < 10 ? cx - 1.5 : cx + 0.5} y={7.4} />
            <Block x={cx - 0.5} y={8} />
          </>
        )}
      </g>
    );
  };

  const mouth = (() => {
    if (speaking) {
      const open = 0.7 + level * 2.2;
      return (
        <g>
          <Block x={8.8} y={14.2 - open / 2} w={2.4} h={open} />
          <Block
            x={9.4}
            y={14.2 - open / 2 + 0.3}
            w={1.2}
            h={Math.max(0.3, open * 0.35)}
            fill="#ff9db0"
            opacity={0.8}
          />
        </g>
      );
    }
    if (strained && (emotion === "curious" || emotion === "happy")) {
      return (
        <g>
          <Block x={7.5} y={13.4} />
          <Block x={8.5} y={12.8} />
          <Block x={9.5} y={13.4} />
          <Block x={10.5} y={12.8} />
          <Block x={11.5} y={13.4} />
        </g>
      );
    }
    switch (emotion) {
      case "happy":
      case "love":
        return (
          <g>
            <Block x={7.8} y={12.8} />
            <Block x={8.8} y={13.6} />
            <Block x={9.5} y={13.9} />
            <Block x={10.4} y={13.6} />
            <Block x={11.4} y={12.8} />
          </g>
        );
      case "excited":
        return <Block x={8.8} y={12.8} w={2.4} h={2.6} />;
      case "annoyed":
        return (
          <g>
            <Block x={8} y={13.8} />
            <Block x={9} y={13.2} />
            <Block x={10} y={13.2} />
            <Block x={11} y={13.8} />
          </g>
        );
      case "sleepy":
        return <Block x={9.4} y={13.2} w={1.2} h={1.4} opacity={0.75} />;
      case "glitch":
        return (
          <g>
            <Block x={7.8} y={13.4} w={1.4} h={0.7} />
            <Block x={9.2} y={12.8} w={0.8} h={0.7} />
            <Block x={10} y={13.6} w={0.8} h={0.7} />
            <Block x={10.8} y={13} w={1.4} h={0.7} />
          </g>
        );
      default:
        return (
          <g>
            <Block x={8.4} y={13.2} />
            <Block x={9.4} y={13.7} />
            <Block x={10.4} y={13.2} />
          </g>
        );
    }
  })();

  return (
    <svg
      viewBox="0 0 200 200"
      className="pointer-events-none relative z-10 w-[78%]"
      aria-hidden
      shapeRendering="crispEdges"
      style={{
        transform: `translate(${dx * 4}px, ${dy * 3}px)`,
        transition: "transform 90ms steps(2, end)",
      }}
    >
      {/* square ear nubs */}
      <Block x={0.6} y={9.4} w={1.2} h={2.4} fill="#0a9c3c" />
      <Block x={18.2} y={9.4} w={1.2} h={2.4} fill="#0a9c3c" />
      {eye(6.6)}
      {eye(13.4)}
      {(emotion === "happy" || emotion === "love" || emotion === "excited" || strained) && (
        <>
          <Block x={3.4} y={12.2} w={2.2} h={1.1} fill="#ff9db0" opacity={0.65} />
          <Block x={14.4} y={12.2} w={2.2} h={1.1} fill="#ff9db0" opacity={0.65} />
        </>
      )}
      {mouth}
      {thinking && (
        <g fill="#04331a" opacity={0.7}>
          <Block x={15.6} y={5.2} w={0.7} h={0.7} fill="#04331a" />
          <Block x={16.8} y={4} w={0.9} h={0.9} fill="#04331a" />
          <Block x={18.1} y={2.6} w={1.1} h={1.1} fill="#04331a" />
        </g>
      )}
    </svg>
  );
}

/* ---------------- 3D (Three.js) avatar ---------------- */

/**
 * Real 3D skin: a lit, glossy green sphere with a face built in 3D
 * space. It reads the same props as every other skin — look turns the
 * head, emotion reshapes eyes/mouth/color, speaking works the mouth,
 * glitch jitters the mesh, glow.pulse flares the scene light, spin
 * does a full 3D yaw. Pinch/drag/mic/bubble stay outside, untouched.
 */
export function ThreeAvatar(props: SkinFaceProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const spinStartRef = useRef(0);
  const bounceStartRef = useRef(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (props.spinKey > 0) spinStartRef.current = performance.now();
  }, [props.spinKey]);
  useEffect(() => {
    if (props.bounceKey > 0) bounceStartRef.current = performance.now();
  }, [props.bounceKey]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.setAttribute("aria-hidden", "true");
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
    camera.position.set(0, 0.15, 4.6);
    camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.5;

    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(2.5, 3.5, 4);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x39ff6a, 1.6);
    rim.position.set(-3.5, 1.5, -2.5);
    scene.add(rim);
    const glowLight = new THREE.PointLight(0x39ff6a, 0, 9);
    glowLight.position.set(0, 0.4, 2.2);
    scene.add(glowLight);
    scene.add(new THREE.AmbientLight(0xbfffd4, 0.35));

    const head = new THREE.Group();
    scene.add(head);

    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0x10b845,
      roughness: 0.32,
      metalness: 0,
      clearcoat: 0.85,
      clearcoatRoughness: 0.35,
      emissive: 0x063d1a,
      emissiveIntensity: 0.4,
    });
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.28, 64, 48), bodyMat);
    head.add(body);

    // Ear nubs, same as the orb face.
    const earMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a9c3c,
      roughness: 0.4,
      clearcoat: 0.5,
    });
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), earMat);
      ear.position.set(side * 1.24, -0.05, 0);
      ear.scale.set(0.55, 1, 0.8);
      head.add(ear);
    }

    const inkMat = new THREE.MeshStandardMaterial({ color: 0x04331a, roughness: 0.35 });
    const eyeMatL = inkMat.clone();
    const eyeMatR = inkMat.clone();
    const shineMat = new THREE.MeshBasicMaterial({ color: 0xeafff0 });
    const eyes: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 0.44, 0.22, 1.12);
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 28, 22),
        side < 0 ? eyeMatL : eyeMatR,
      );
      eye.scale.set(0.85, 1.25, 0.55);
      eyeGroup.add(eye);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), shineMat);
      shine.position.set(0.05, 0.08, 0.1);
      eyeGroup.add(shine);
      head.add(eyeGroup);
      eyes.push(eyeGroup);
    }

    // Annoyed brows.
    const brows: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.07), inkMat);
      brow.position.set(side * 0.44, 0.58, 1.14);
      brow.rotation.z = side * -0.5;
      brow.visible = false;
      head.add(brow);
      brows.push(brow);
    }

    // Mouth variants: smile arc, open mouth, flat line.
    const smile = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.045, 12, 40, Math.PI),
      inkMat,
    );
    smile.position.set(0, -0.3, 1.18);
    smile.rotation.z = Math.PI;
    head.add(smile);
    const openMouth = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 18), inkMat);
    openMouth.position.set(0, -0.46, 1.14);
    openMouth.scale.set(0.85, 1.15, 0.5);
    openMouth.visible = false;
    head.add(openMouth);
    const flatMouth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.07, 0.07), inkMat);
    flatMouth.position.set(0, -0.46, 1.18);
    flatMouth.visible = false;
    head.add(flatMouth);

    // Blush cheeks.
    const cheekMat = new THREE.MeshStandardMaterial({
      color: 0xff9db0,
      roughness: 0.7,
      transparent: true,
      opacity: 0.75,
    });
    const cheeks: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), cheekMat);
      cheek.position.set(side * 0.78, -0.28, 1.0);
      cheek.scale.set(1.25, 0.65, 0.4);
      cheek.visible = false;
      head.add(cheek);
      cheeks.push(cheek);
    }

    // Listening ring — amber torus orbiting the head.
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.62, 0.035, 12, 90),
      new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.9 }),
    );
    ring.rotation.x = Math.PI / 2.4;
    ring.visible = false;
    scene.add(ring);

    const resize = () => {
      const w = Math.max(mount.clientWidth, 2);
      const h = Math.max(mount.clientHeight, 2);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(mount);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moodColors: Record<Emotion, { body: number; emissive: number }> = {
      curious: { body: 0x10b845, emissive: 0x063d1a },
      happy: { body: 0x14cc4e, emissive: 0x0a5c2a },
      excited: { body: 0x1fdd57, emissive: 0x0d7a38 },
      love: { body: 0x14cc4e, emissive: 0x14532d },
      annoyed: { body: 0x0d9c3c, emissive: 0x3d2a06 },
      sleepy: { body: 0x0a7a34, emissive: 0x04240f },
      glitch: { body: 0x1fdd57, emissive: 0x3d0640 },
    };
    const tmpColor = new THREE.Color();
    let raf = 0;
    const started = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const p = propsRef.current;
      const t = (now - started) / 1000;

      // Head turn = eyes.look, in real 3D. Idle sway keeps it alive.
      const sway = reduced ? 0 : Math.sin(t * 0.7) * 0.06;
      let yaw = p.look.x * 0.55 + sway;
      const pitch = -p.look.y * 0.34 + (p.thinking ? -0.18 : 0);
      // body.spin: one full 3D yaw over ~0.85s.
      const spinAge = (now - spinStartRef.current) / 850;
      if (spinStartRef.current > 0 && spinAge < 1) {
        const eased = 1 - Math.pow(1 - spinAge, 3);
        yaw += eased * Math.PI * 2;
      }
      head.rotation.y += (yaw - head.rotation.y) * 0.16;
      head.rotation.x += (pitch - head.rotation.x) * 0.16;
      head.position.y = reduced ? 0 : Math.sin(t * 1.6) * 0.045;

      // Squish + bounce squash-and-stretch on the mesh itself.
      let scaleY = 1 - p.squish * 0.22;
      let scaleX = 1 + p.squish * 0.14;
      const bounceAge = (now - bounceStartRef.current) / 720;
      if (bounceStartRef.current > 0 && bounceAge < 1) {
        const squash = Math.sin(bounceAge * Math.PI * 2) * (1 - bounceAge) * 0.14;
        scaleY -= squash;
        scaleX += squash * 0.7;
      }
      if (p.listening) {
        const pulse = 1 + Math.sin(t * 6) * 0.015;
        scaleX *= pulse;
        scaleY *= pulse;
      }
      head.scale.set(scaleX, scaleY, 1);

      // Glitch: mesh jitter + emissive strobe (kept under flash limits).
      if (p.glitching) {
        head.position.x = (Math.random() - 0.5) * 0.14;
        head.rotation.z = (Math.random() - 0.5) * 0.1;
        bodyMat.emissive.setHex(Math.random() > 0.5 ? 0x3d0640 : 0x063d5c);
      } else {
        head.position.x = 0;
        head.rotation.z = 0;
        tmpColor.setHex(moodColors[p.emotion].emissive);
        bodyMat.emissive.lerp(tmpColor, 0.12);
      }
      tmpColor.setHex(moodColors[p.emotion].body);
      bodyMat.color.lerp(tmpColor, 0.1);
      bodyMat.emissiveIntensity = p.glowPulsing ? 1.4 : 0.4;
      glowLight.intensity += ((p.glowPulsing ? 26 : 0) - glowLight.intensity) * 0.25;

      // Eyes: blink, emotion shapes, love-pink.
      const closed = p.blink || p.emotion === "sleepy";
      const happyEyes = p.emotion === "happy" || p.emotion === "excited";
      const eyeScaleY = closed ? 0.1 : happyEyes ? 0.32 : p.listening ? 1.18 : 1;
      for (const eyeGroup of eyes) {
        eyeGroup.scale.y += (eyeScaleY - eyeGroup.scale.y) * 0.35;
        eyeGroup.position.y = 0.22 + (happyEyes ? 0.05 : 0);
      }
      const eyeColor = p.emotion === "love" ? 0x0b5c2a : 0x04331a;
      eyeMatL.color.setHex(eyeColor);
      eyeMatR.color.setHex(eyeColor);
      for (const brow of brows) brow.visible = p.emotion === "annoyed";
      const blush =
        p.emotion === "happy" || p.emotion === "love" || p.emotion === "excited";
      for (const cheek of cheeks) cheek.visible = blush;

      // Mouth: speaking works it, emotions pick the variant.
      if (p.speaking) {
        smile.visible = false;
        flatMouth.visible = false;
        openMouth.visible = true;
        const talk = 0.35 + p.level * 1.5;
        openMouth.scale.set(0.85, talk, 0.5);
      } else if (p.emotion === "excited" || p.emotion === "sleepy") {
        smile.visible = false;
        flatMouth.visible = false;
        openMouth.visible = true;
        openMouth.scale.set(0.85, p.emotion === "excited" ? 1.15 : 0.7, 0.5);
      } else if (p.emotion === "annoyed" || p.emotion === "glitch") {
        smile.visible = p.emotion === "annoyed";
        smile.rotation.z = 0; // frown arc
        smile.position.y = -0.54;
        flatMouth.visible = p.emotion === "glitch";
        openMouth.visible = false;
      } else {
        smile.visible = true;
        smile.rotation.z = Math.PI;
        smile.position.y = -0.3;
        flatMouth.visible = false;
        openMouth.visible = false;
      }

      ring.visible = p.listening;
      if (p.listening) {
        ring.rotation.z = t * 1.4;
        const s = 1 + Math.sin(t * 5) * 0.04;
        ring.scale.set(s, s, 1);
      }

      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      pmrem.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  if (failed) {
    return (
      <div className="relative z-10 flex h-full w-full items-center justify-center px-6 text-center text-sm text-[#7fae8d]">
        3D couldn't start on this browser — switch back to Orb or Retro below.
      </div>
    );
  }
  return (
    <div
      ref={mountRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10"
      style={{ filter: "drop-shadow(0 0 42px rgba(57,255,106,0.35))" }}
    />
  );
}
