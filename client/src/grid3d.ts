// The 3D room grid: a Three.js layer that hangs a desktop-like
// grid off the tracked markers (see markers.ts for detection and
// pose). HTML cards stay screen-locked as always; this layer is
// only for objects that live IN the room.
//
// Frame model:
//  - The world frame is the anchor marker's own frame: the grid
//    lies in the marker's plane (its paper), x right, y up on the
//    paper, z out of the paper toward the viewer. Objects stand
//    on the paper, so walking around the marker shows their other
//    faces for real.
//  - One marker anchors the grid. When several markers are visible
//    together, each one's transform relative to the anchor is
//    recorded; three or four spread through the room at different
//    depths thereby define the room frame.
//  - Freeze-and-reattach: while no known marker is in view, the
//    world matrix simply stops updating — the grid freezes where
//    it was instead of drifting or guessing. The moment any known
//    marker (the anchor, or another with a recorded relative
//    transform) comes back into view, the grid re-attaches live
//    through that marker. A marker never seen with the anchor
//    snaps the grid to itself (a visible jump, honestly reported
//    in the status as a fresh anchor).
//
// The desktop: objects placed on the grid are its icons. Plain
// shapes (cube / sphere / pyramid) are decoration; an "icon"
// object is linked to a saved interface (a set of HTML overlay
// pieces stored as JSON on the server). Tapping an icon on the
// feed re-opens — regenerates — that interface on screen.
//
// The grid-object channel: every object carries REAL grid
// coordinates (gx, gy in marker units on the paper plane — the
// paper is 1 unit wide at the center and the grid runs -2.5..2.5
// on both axes — plus gz, height above the paper). Objects the
// user adds from the deck get their coordinates from the fixed
// placement slots; objects the AI modes place (a 'point' marking
// a spot, a cube in a corner) arrive with their own coordinates
// through the drawFrame / placeOverlay / analyzeFrame actions,
// and syncObjects moves an existing object when its coordinates
// change — place, move, and remove all work by id.
//
// Coordinates: poses arrive in OpenCV camera space (x right,
// y down, z forward). C = diag(1, -1, -1) converts between that
// and Three.js space (x right, y up, z toward the viewer):
// M_three = C · M_cv · C. The camera sits at the origin with a
// projection built from the same approximate intrinsics the pose
// solver used, mapped through the stage's cover-fit so the grid
// registers with the displayed video.

import * as THREE from "three";

export type WorldObjectKind = "cube" | "sphere" | "pyramid" | "point" | "icon";

export interface WorldObjectSpec {
  id: string;
  kind: WorldObjectKind;
  color: string;
  /** Stable placement slot on the grid (spiral order). */
  slot: number;
  /**
   * Real grid coordinates, in marker units on the paper plane:
   * gx left (-) to right (+), gy near/bottom (-) to far/top (+),
   * the paper itself spanning -0.5..0.5 around the center and the
   * grid -2.5..2.5. User-placed objects derive these from their
   * slot; AI-placed objects carry their own.
   */
  gx: number;
  gy: number;
  /** Height above the paper, in marker units (0 = resting on it). */
  gz?: number;
  /** For icons: the saved interface's display name, drawn as a label. */
  label?: string;
}

export type GridState = "searching" | "attached" | "frozen";

export interface GridStatus {
  state: GridState;
  anchorId: number | null;
  /** Markers visible in the latest round. */
  markers: number;
}

export interface GridDims {
  procW: number;
  procH: number;
  srcW: number;
  srcH: number;
  stageW: number;
  stageH: number;
}

const C = new THREE.Matrix4().makeScale(1, -1, -1);

function cvToThree(cv: number[]): THREE.Matrix4 {
  const m = new THREE.Matrix4().fromArray(cv);
  return new THREE.Matrix4().multiplyMatrices(C, m).multiply(C.clone());
}

// Placement slots on the paper plane, in marker units, spiral
// order — objects spread across the grid instead of stacking.
const SLOTS: [number, number][] = [
  [0, 0],
  [0.85, 0],
  [-0.85, 0],
  [0, 0.85],
  [0, -0.85],
  [0.85, 0.85],
  [-0.85, -0.85],
  [0.85, -0.85],
  [-0.85, 0.85],
  [1.7, 0],
  [-1.7, 0],
  [0, 1.7],
];

/** The grid coordinates a fixed placement slot maps to. */
export function slotXY(slot: number): [number, number] {
  const n = SLOTS.length;
  return SLOTS[((slot % n) + n) % n] ?? [0, 0];
}

/** Resting height of an object's center above the paper, per kind. */
function baseZFor(kind: WorldObjectKind): number {
  switch (kind) {
    case "sphere":
      return 0.21;
    case "pyramid":
      return 0.22;
    case "icon":
      return 0.24;
    case "point":
      return 0.07;
    default:
      return 0.17;
  }
}

function makeLabelSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 96;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "rgba(6,10,7,0.88)";
    g.strokeStyle = color;
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(6, 14, 308, 68, 30);
    g.fill();
    g.stroke();
    g.fillStyle = "#e8f5e9";
    g.font = "700 34px ui-monospace, Menlo, monospace";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const shown = text.length > 16 ? `${text.slice(0, 15)}…` : text;
    g.fillText(shown, 160, 50);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.95, 0.285, 1);
  return sprite;
}

export class Grid3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private world = new THREE.Group();
  private objectsGroup = new THREE.Group();
  private outlines = new Map<number, THREE.LineLoop>();
  private meshes = new Map<string, THREE.Group>();
  private raycaster = new THREE.Raycaster();
  private raf = 0;
  private disposed = false;
  private dims: GridDims | null = null;
  private anchorId: number | null = null;
  /** Marker poses in anchor-local (world) space, recorded while co-visible. */
  private rel = new Map<number, THREE.Matrix4>();
  private currentWorld = new THREE.Matrix4();
  private hasWorld = false;
  private status: GridStatus = { state: "searching", anchorId: null, markers: 0 };
  private startedAt = performance.now();

  constructor(
    private canvas: HTMLCanvasElement,
    private onStatus: (s: GridStatus) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
    this.camera.matrixAutoUpdate = false;
    this.camera.matrix.identity();

    const ambient = new THREE.AmbientLight(0xffffff, 1.1);
    this.scene.add(ambient);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1.5, -2, 3.5);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fd8ff, 0.7);
    fill.position.set(-2.5, 1.5, 2);
    this.scene.add(fill);

    // The desktop surface: a grid in the anchor paper's plane,
    // 5 marker-units across, plus the paper itself outlined.
    const gridMat = new THREE.LineBasicMaterial({
      color: 0x3dff73,
      transparent: true,
      opacity: 0.4,
    });
    const pts: number[] = [];
    for (let i = -5; i <= 5; i++) {
      const v = i * 0.5;
      pts.push(-2.5, v, 0, 2.5, v, 0);
      pts.push(v, -2.5, 0, v, 2.5, 0);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.world.add(new THREE.LineSegments(gridGeo, gridMat));
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0x3dff73,
        transparent: true,
        opacity: 0.07,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.world.add(paper);
    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.5, -0.5, 0),
      new THREE.Vector3(0.5, -0.5, 0),
      new THREE.Vector3(0.5, 0.5, 0),
      new THREE.Vector3(-0.5, 0.5, 0),
    ]);
    const border = new THREE.LineLoop(
      borderGeo,
      new THREE.LineBasicMaterial({ color: 0x3dff73, transparent: true, opacity: 0.9 }),
    );
    this.world.add(border);
    this.world.add(this.objectsGroup);
    this.world.matrixAutoUpdate = false;
    this.world.matrix.copy(this.currentWorld);
    this.scene.add(this.world);

    this.loop();
  }

  private setStatus(next: GridStatus) {
    if (
      next.state === this.status.state &&
      next.anchorId === this.status.anchorId &&
      next.markers === this.status.markers
    ) {
      return;
    }
    this.status = next;
    this.onStatus(next);
  }

  /**
   * Diff the object set: create meshes for new specs, drop gone
   * ones, and MOVE kept ones whose grid coordinates changed — the
   * grid-object channel works by id, so the AI can slide a point
   * across the paper without the object being rebuilt.
   */
  syncObjects(specs: WorldObjectSpec[]): void {
    const wanted = new Set(specs.map((s) => s.id));
    for (const [id, grp] of this.meshes) {
      if (!wanted.has(id)) {
        this.objectsGroup.remove(grp);
        this.meshes.delete(id);
      }
    }
    for (const spec of specs) {
      const floatZ = baseZFor(spec.kind) + (spec.gz ?? 0);
      const existing = this.meshes.get(spec.id);
      if (existing) {
        existing.position.set(spec.gx, spec.gy, floatZ);
        existing.userData.baseZ = floatZ;
        // A floating point's ground ring and stem track its height.
        for (const child of existing.children) {
          if (child.userData.isGroundRing) {
            child.position.z = -floatZ + 0.012;
          } else if (child.userData.isStem) {
            child.scale.z = Math.max(0.001, floatZ);
            child.visible = floatZ > 0.15;
          }
        }
        continue;
      }
      const grp = new THREE.Group();
      const color = new THREE.Color(spec.color);
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.35,
        metalness: 0.15,
        emissive: color,
        emissiveIntensity: spec.kind === "icon" ? 0.45 : 0.08,
      });
      let mesh: THREE.Mesh;
      if (spec.kind === "sphere") {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.21, 28, 20), mat);
      } else if (spec.kind === "pyramid") {
        mesh = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.44, 4), mat);
        mesh.rotation.z = Math.PI / 4;
      } else if (spec.kind === "point") {
        // A point: a small glowing dot marking one exact spot,
        // with a ring on the paper under it and — when it floats —
        // a thin stem down to the spot it marks.
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.07, 18, 14),
          new THREE.MeshBasicMaterial({ color }),
        );
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.12, 0.014, 8, 28),
          new THREE.MeshBasicMaterial({ color }),
        );
        ring.position.z = -floatZ + 0.012;
        ring.userData.isGroundRing = true;
        grp.add(ring);
        const stemGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, -1),
          new THREE.Vector3(0, 0, 0),
        ]);
        const stem = new THREE.Line(
          stemGeo,
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity: 0.55,
          }),
        );
        stem.scale.z = Math.max(0.001, floatZ);
        stem.visible = floatZ > 0.15;
        stem.userData.isStem = true;
        grp.add(stem);
        if (spec.label) {
          const label = makeLabelSprite(spec.label, spec.color);
          label.position.z = 0.24;
          grp.add(label);
        }
      } else if (spec.kind === "icon") {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.26, 0.022, 10, 36),
          new THREE.MeshBasicMaterial({ color }),
        );
        ring.position.z = -0.2;
        grp.add(ring);
        if (spec.label) {
          const label = makeLabelSprite(spec.label, spec.color);
          label.position.z = 0.52;
          grp.add(label);
        }
      } else {
        mesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), mat);
      }
      mesh.userData.objectId = spec.id;
      grp.add(mesh);
      grp.position.set(spec.gx, spec.gy, floatZ);
      grp.userData = {
        kind: spec.kind,
        baseZ: floatZ,
        phase: (spec.slot % 7) * 0.9,
        pulseMesh: spec.kind === "point" ? mesh : null,
      };
      this.objectsGroup.add(grp);
      this.meshes.set(spec.id, grp);
    }
  }

  /**
   * One tracking round: the currently visible markers' CV poses
   * plus the frame/stage geometry. Applies freeze-and-reattach.
   */
  update(poses: { id: number; cv: number[] }[], dims: GridDims): void {
    this.dims = dims;
    const three = new Map<number, THREE.Matrix4>();
    for (const p of poses) {
      const m = cvToThree(p.cv);
      // A degenerate pose (marker at the camera, NaN creep) must
      // never poison the world matrix.
      if (m.elements.every((v) => Number.isFinite(v))) three.set(p.id, m);
    }

    let target: THREE.Matrix4 | null = null;
    const anchorPose =
      this.anchorId != null ? three.get(this.anchorId) : undefined;
    if (this.anchorId != null && anchorPose) {
      target = anchorPose;
      // Record every co-visible marker's place in the room frame.
      const inv = anchorPose.clone().invert();
      for (const [id, m] of three) {
        if (id === this.anchorId) continue;
        this.rel.set(id, new THREE.Matrix4().multiplyMatrices(inv, m));
      }
    } else if (this.anchorId != null) {
      // Anchor out of view: re-attach through any marker whose
      // place in the room frame is already known.
      for (const [id, m] of three) {
        const r = this.rel.get(id);
        if (r) {
          target = new THREE.Matrix4().multiplyMatrices(m, r.clone().invert());
          break;
        }
      }
    }
    if (!target && three.size > 0) {
      // A marker we have never seen with the anchor (or the very
      // first marker): it becomes the anchor and the grid snaps
      // to it — the honest handoff when no relative transform is
      // known yet.
      const first = three.entries().next().value as
        | [number, THREE.Matrix4]
        | undefined;
      if (first) {
        this.anchorId = first[0];
        this.rel.clear();
        target = first[1];
      }
    }

    if (target) {
      if (!this.hasWorld) {
        this.currentWorld.copy(target);
        this.hasWorld = true;
      } else {
        // Ease toward the live pose: markers jitter a few pixels
        // frame to frame, and the grid should glide, not shake.
        const tp = new THREE.Vector3();
        const tq = new THREE.Quaternion();
        const ts = new THREE.Vector3();
        target.decompose(tp, tq, ts);
        const cp = new THREE.Vector3();
        const cq = new THREE.Quaternion();
        const cs = new THREE.Vector3();
        this.currentWorld.decompose(cp, cq, cs);
        cp.lerp(tp, 0.5);
        cq.slerp(tq, 0.5);
        cs.lerp(ts, 0.5);
        this.currentWorld.compose(cp, cq, cs);
      }
      this.world.matrix.copy(this.currentWorld);
      this.setStatus({
        state: "attached",
        anchorId: this.anchorId,
        markers: three.size,
      });
    } else {
      // No known marker in view: freeze. The world matrix is left
      // exactly where it was — the grid hangs in the room until a
      // marker re-attaches it.
      this.setStatus({
        state: this.hasWorld ? "frozen" : "searching",
        anchorId: this.anchorId,
        markers: 0,
      });
    }

    // Marker outlines in world space: the anchor sits at the
    // origin; the others ride their recorded (or live-computed)
    // transforms so the user can see the room frame's extent.
    const seen = new Set<number>();
    if (this.hasWorld) {
      const invWorld = this.currentWorld.clone().invert();
      const ids = new Set<number>([...this.rel.keys(), ...three.keys()]);
      if (this.anchorId != null) ids.add(this.anchorId);
      for (const id of ids) {
        let outline = this.outlines.get(id);
        if (!outline) {
          const geo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-0.5, -0.5, 0),
            new THREE.Vector3(0.5, -0.5, 0),
            new THREE.Vector3(0.5, 0.5, 0),
            new THREE.Vector3(-0.5, 0.5, 0),
          ]);
          outline = new THREE.LineLoop(
            geo,
            new THREE.LineBasicMaterial({
              color: id === this.anchorId ? 0x3dff73 : 0x38e1ff,
              transparent: true,
              opacity: 0.85,
            }),
          );
          outline.matrixAutoUpdate = false;
          this.world.add(outline);
          this.outlines.set(id, outline);
        }
        let wm: THREE.Matrix4 | null = null;
        if (id === this.anchorId) {
          wm = new THREE.Matrix4();
        } else if (three.has(id)) {
          wm = new THREE.Matrix4().multiplyMatrices(
            invWorld,
            three.get(id) as THREE.Matrix4,
          );
        } else {
          wm = this.rel.get(id) ?? null;
        }
        if (wm) {
          outline.matrix.copy(wm);
          outline.visible = true;
          seen.add(id);
        }
      }
    }
    for (const [id, outline] of this.outlines) {
      if (!seen.has(id)) outline.visible = false;
    }
  }

  /**
   * Raycast a tap (stage CSS pixels, already un-mirrored into
   * image space) against the placed objects. Returns the hit
   * object's spec id, or null.
   */
  pick(x: number, y: number, stageW: number, stageH: number): string | null {
    if (!this.hasWorld || stageW === 0 || stageH === 0) return null;
    const ndc = new THREE.Vector2(
      (x / stageW) * 2 - 1,
      1 - (y / stageH) * 2,
    );
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.objectsGroup.children,
      true,
    );
    for (const hit of hits) {
      let o: THREE.Object3D | null = hit.object;
      while (o) {
        const id = o.userData.objectId as string | undefined;
        if (id) return id;
        o = o.parent;
      }
    }
    return null;
  }

  /** Forget the room frame (new scene): anchor, relatives, world. */
  reset(): void {
    this.anchorId = null;
    this.rel.clear();
    this.hasWorld = false;
    this.currentWorld.identity();
    this.world.matrix.copy(this.currentWorld);
    for (const outline of this.outlines.values()) outline.visible = false;
    this.setStatus({ state: "searching", anchorId: null, markers: 0 });
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const d = this.dims;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!d || w === 0 || h === 0 || d.stageW === 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (
      this.canvas.width !== Math.round(w * dpr) ||
      this.canvas.height !== Math.round(h * dpr)
    ) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }
    // Projection from the pose solver's intrinsics, mapped through
    // the cover-fit the stage applies to the video: the displayed
    // image is the source scaled by fitScale and centered, so the
    // principal point lands at the displayed image's center.
    const fitScale = Math.max(d.stageW / d.srcW, d.stageH / d.srcH);
    const dispW = d.srcW * fitScale;
    const dispH = d.srcH * fitScale;
    const ox = (d.stageW - dispW) / 2;
    const oy = (d.stageH - dispH) / 2;
    const fProc = d.procW * 1.0; // matches poseFromCorners
    const fx = fProc * (d.srcW / d.procW) * fitScale;
    const fy = fProc * (d.srcH / d.procH) * fitScale;
    const cx = ox + dispW / 2;
    const cy = oy + dispH / 2;
    const W = d.stageW;
    const H = d.stageH;
    const near = 0.05;
    const far = 100;
    // Row-major (Matrix4.set order): maps camera-space points
    // (x right, y up, z toward the viewer) to clip space so they
    // land on the same pixels the pose solver saw.
    this.camera.projectionMatrix.set(
      (2 * fx) / W, 0, 1 - (2 * cx) / W, 0,
      0, (2 * fy) / H, (2 * cy) / H - 1, 0,
      0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
      0, 0, -1, 0,
    );
    this.camera.projectionMatrixInverse
      .copy(this.camera.projectionMatrix)
      .invert();
    // Idle life: shapes slowly turn on the paper's normal so their
    // faces read as 3D; icons bob gently above their ring; points
    // breathe — only the dot pulses, so its ground ring and stem
    // stay planted on the spot it marks.
    const t = (performance.now() - this.startedAt) / 1000;
    for (const grp of this.meshes.values()) {
      const kind = grp.userData.kind as WorldObjectKind;
      const baseZ = grp.userData.baseZ as number;
      const phase = grp.userData.phase as number;
      if (kind === "icon") {
        grp.position.z = baseZ + Math.sin(t * 1.6 + phase) * 0.03;
      } else if (kind === "point") {
        const dot = grp.userData.pulseMesh as THREE.Mesh | null;
        if (dot) {
          const s = 1 + Math.sin(t * 2.6 + phase) * 0.18;
          dot.scale.set(s, s, s);
        }
      } else {
        grp.rotation.z = t * 0.5 + phase;
      }
    }
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
  }
}
