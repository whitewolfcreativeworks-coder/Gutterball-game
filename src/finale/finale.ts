import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CircleGeometry, Color, Curve, CylinderGeometry, DoubleSide, EdgesGeometry, Group, InstancedMesh, LatheGeometry,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Quaternion, Scene,
  ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three';
import { swirlMaterial } from '../render/swirl';
import type { BallPhysics } from '../physics/ball';
import type { Track } from '../track/track';
import type { AudioEngine } from '../audio/audioEngine';

/**
 * FINISH CONTRAPTIONS: after the finish line the player lets go and watches
 * a little chain-reaction machine at the end of the run-out. Five kinds:
 *
 *  plinko   — a giant peg board; the ball rattles down into a points slot
 *  dominoes — the ball tips a curving domino run; the last one fires a
 *             seesaw that flips a gold ball into a bucket and rings the bell
 *  hoop     — the ball lands on a seesaw that launches a gold ball through a hoop
 *  chimes   — the ball bounces down a xylophone stair playing a tune, then a bell
 *  funnel   — a wishing-well coin funnel: round and round, faster and faster, in
 *
 * Everything is scripted or simulated here (small 2-D physics for Plinko), in
 * a local frame at the end of the course: x right, y up, z forward (level).
 *
 * (v26) THE FINISH IS PART OF THE RIDE. Founder: "you have these amazing 3-D graphics ... and
 * then at the end you have this 2-D rudimentary ending ... you get spat out into what almost
 * feels like a different game ... Why can't we bring some of that tubular experience to the
 * end as well". The run-out now leads into the mouth of a giant chamber, a tube lined with
 * the coupler's swirl (render/swirl.ts); a vortex, a corkscrew tube in the same swirl with
 * warp rings rushing past, carries the ball down into the machine; and the machines are
 * holograms: dark glass glowing in neon, every edge a line of light, the funnel itself
 * a swirl. Inside, everything else (the land, the sky, the course) is hidden.
 */
export type FinaleKind = 'plinko' | 'dominoes' | 'hoop' | 'chimes' | 'funnel';
export const FINALE_FOR_WORLD: Record<string, FinaleKind> = {
  wood: 'plinko', rubber: 'plinko', grating: 'plinko',
  concrete: 'dominoes', stone: 'dominoes', sand: 'dominoes',
  metal: 'hoop', mud: 'hoop',
  glass: 'chimes', ice: 'chimes',
  water: 'funnel', snow: 'funnel',
};

const G = 16; // a touch more than real gravity: snappier toy physics
const PLINKO_VALUES = [100, 500, 1000, 2500, 10000, 2500, 1000, 500, 100];
// "Mary Had a Little Lamb" (traditional, 1830s): E D C D E E E, D D D, E G G
const TUNE = [659.3, 587.3, 523.3, 587.3, 659.3, 659.3, 659.3, 587.3, 587.3, 587.3, 659.3, 784, 784];

export class Finale {
  readonly group = new Group();
  done = false;
  score = 0;
  private t = 0;
  private phase: 'rollout' | 'vortex' | 'machine' | 'celebrate' = 'rollout';
  /** In the chamber (past the end of the run-out): the game hides everything else. */
  get inside() { return this.phase !== 'rollout'; }
  private vortex!: { curve: VortexCurve; L: number; s: number; v0: number; exit: Vector3 };
  private swirls: ShaderMaterial[] = [];
  private fovWant = 62;
  private O = new Vector3(); private X = new Vector3(); private Y = new Vector3(0, 1, 0); private Z = new Vector3();
  private s = 0; private v = 14;
  private ballPos = new Vector3();            // local
  private ballVel = new Vector3();            // local
  private camPos = new Vector3(); private camLook = new Vector3();
  private camFrom = new Vector3(); private lookFrom = new Vector3(); private camBlend = 0;
  private celebrateT = 0;
  private confetti: Confetti;
  private r: number;
  private st: any = {};
  private confettiMesh?: InstancedMesh;

  constructor(private scene: Scene, private track: Track, private ball: BallPhysics, readonly kind: FinaleKind, private audio: AudioEngine, private colors: { a: number; b: number }) {
    this.r = ball.tune.radius;
    // local frame at the end of the run-out, levelled
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    track.frameAtS(track.length - 3, P, T, U, R);
    this.Z.set(T.x, 0, T.z).normalize();
    this.X.crossVectors(this.Y, this.Z).normalize(); // right-handed (x, y, z) so objects rotate rather than mirror
    this.O.copy(P);
    this.s = ball.mainProj.s;
    // ((v26) at the speed you crossed the line, near enough: the run-out was a slow 9 s roll)
    this.v = Math.max(24, Math.min(40, ball.v.length()));
    this.confetti = new Confetti(this.group);
    this.confettiMesh = this.confetti.mesh;
    this.group.name = 'finale';
    scene.add(this.group);
    this.build();
    this.buildChamber();
    this.buildVortex();
    this.clearGround();
  }

  /** The chamber: a giant tube round the machine, lined with the swirl, its far end closed. */
  private buildChamber() {
    const R = 46, z0 = -36, z1 = 88, cy = -14;
    const wall = swirlMaterial(this.colors.a, this.colors.b, { rings: 7, dim: 0.35, scale: 0.08 });
    this.swirls.push(wall);
    const cyl = new Mesh(new CylinderGeometry(R, R, z1 - z0, 72, 1, true), wall);
    cyl.rotation.x = Math.PI / 2;
    const g = new Group(); g.add(cyl);
    this.place(g, 0, cy, (z0 + z1) / 2, false);
    const cap = new Mesh(new CircleGeometry(R, 72), wall);
    cap.rotation.y = Math.PI;
    const gc = new Group(); gc.add(cap);
    this.place(gc, 0, cy, z1, false);
  }

  /** Where the vortex hands the ball to the machine, and which way it's going. */
  private exitDir(): Vector3 {
    switch (this.kind) {
      case 'plinko': return new Vector3(0, -1, 0.05).normalize();
      case 'dominoes': return new Vector3(0, 0, 1);
      case 'hoop': return new Vector3(0, -0.6, 0.8).normalize();
      case 'chimes': return new Vector3(0, -0.7, 0.7).normalize();
      default: return new Vector3(-1, -0.15, 0).normalize();
    }
  }

  /** The vortex: from the end of the run-out, corkscrewing down into the machine's entry. */
  private buildVortex() {
    const e = this.st.entry as Vector3, exit = this.exitDir();
    const curve = new VortexCurve(new Vector3(0, this.r - Finale.MY, -Finale.MZ), new Vector3(0, 0, 1), e.clone(), exit, 2.2, 8);
    const L = curve.getLength();
    const mat = swirlMaterial(this.colors.a, this.colors.b, { rings: Math.max(8, Math.round(L / 6)), fade: [0.78, 0.97], scale: 0.16, dim: 0.6 });
    this.swirls.push(mat);
    const tube = new Mesh(new TubeGeometry(curve, Math.max(120, Math.round(L * 3)), 3.6, 28, false), mat);
    const g = new Group(); g.add(tube);
    this.place(g, 0, 0, 0, false);
    this.vortex = { curve, L, s: 0, v0: this.v, exit };
  }

  /**
   * The machines hang well below the end of the course; make sure the ground
   * (and any trees) doesn't swallow them: dig a valley under the contraption.
   */
  private clearGround() {
    const centre = this.W(0, 0, 32);
    const floorY = this.O.y - 110, R0 = 60, R1 = 120;
    const m4 = new Matrix4(), pos = new Vector3(), q = new Quaternion(), sc = new Vector3();
    this.scene.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.name === 'terrain' && mesh.geometry) {
        const p = mesh.geometry.attributes.position;
        let changed = false;
        for (let i = 0; i < p.count; i++) {
          const d = Math.hypot(p.getX(i) - centre.x, p.getZ(i) - centre.z);
          if (d > R1) continue;
          const k = d < R0 ? 1 : 1 - (d - R0) / (R1 - R0);
          const target = floorY;
          const y = p.getY(i);
          if (y > target) { p.setY(i, y + (target - y) * k * k * (3 - 2 * k)); changed = true; }
        }
        if (changed) { p.needsUpdate = true; mesh.geometry.computeVertexNormals(); }
      } else if ((o as InstancedMesh).isInstancedMesh) {
        const im = o as InstancedMesh;
        if (im.parent?.name !== 'scenery') return; // trees and rocks only (never the track's ribs)
        let changed = false;
        for (let i = 0; i < im.count; i++) {
          im.getMatrixAt(i, m4); m4.decompose(pos, q, sc);
          if (Math.hypot(pos.x - centre.x, pos.z - centre.z) < R1 && pos.y > floorY - 5 && pos.y < this.O.y + 5) { m4.compose(pos, q, sc.set(0, 0, 0)); im.setMatrixAt(i, m4); changed = true; }
        }
        if (changed) im.instanceMatrix.needsUpdate = true;
      }
    });
  }

  // ----------------------------------------------------------------- helpers
  /** local -> world */
  // ((v26) the machine sits 30 m further on and 20 m lower than it did, so the vortex has room to wind down to it)
  private static readonly MY = -20; private static readonly MZ = 30;
  W(x: number, y: number, z: number, out = new Vector3()) {
    return out.copy(this.O).addScaledVector(this.X, x).addScaledVector(this.Y, y + Finale.MY).addScaledVector(this.Z, z + Finale.MZ);
  }
  private place(o: Object3D, x: number, y: number, z: number, edges = true) {
    this.W(x, y, z, o.position);
    const m = new Matrix4().makeBasis(this.X, this.Y, this.Z);
    o.quaternion.setFromRotationMatrix(m);
    this.group.add(o);
    // (v26) every edge a line of light: the hologram look
    if (edges) {
      const meshes: Mesh[] = [];
      o.traverse((c) => { const mm = c as Mesh; if (mm.isMesh && mm.userData.holo) meshes.push(mm); });
      for (const mm of meshes) {
        const line = new LineSegments(new EdgesGeometry(mm.geometry, 28), new LineBasicMaterial({ color: mm.userData.holo as Color, transparent: true, opacity: 0.9, toneMapped: false }));
        mm.add(line);
      }
    }
    return o;
  }
  /** (v26) Hologram: dark glass, glowing from within in its colour (its edges drawn in light by place()). */
  private mat(c: number | Color, emissive = 0) {
    const col = new Color(c);
    const m = new MeshStandardMaterial({ color: col.clone().multiplyScalar(0.12), roughness: 0.2, metalness: 0.5, emissive: col, emissiveIntensity: 0.35 + emissive, transparent: true, opacity: 0.82 });
    m.userData.holo = col.clone().lerp(new Color(0xffffff), 0.25).multiplyScalar(1.6);
    return m;
  }
  /** A mesh in a hologram material, flagged so place() draws its edges. */
  private holo(geo: ConstructorParameters<typeof Mesh>[0], c: number | Color, emissive = 0) {
    const m = this.mat(c, emissive), mesh = new Mesh(geo, m);
    mesh.userData.holo = m.userData.holo;
    return mesh;
  }
  private toyColor(i: number) { return new Color().setHSL((i * 0.13 + 0.02) % 1, 1, 0.55); }
  private platform(x: number, y: number, z: number, w: number, d: number) {
    // (v26) a slab of light floating in the chamber, no legs
    return this.place(this.holo(new BoxGeometry(w, 0.8, d), this.colors.b, 0.1), x, y - 0.4, z);
  }
  private label(text: string, color = '#ffffff', scale = 6): Object3D {
    if (typeof document === 'undefined') return new Group(); // (headless tests)
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const c = cv.getContext('2d')!;
    c.font = 'bold 84px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    // (v26) neon: a glow in its colour round a white-hot core
    c.shadowColor = color; c.shadowBlur = 22; c.fillStyle = color; c.fillText(text, 128, 66);
    c.shadowBlur = 8; c.fillStyle = '#ffffff'; c.fillText(text, 128, 66);
    const tex = new CanvasTexture(cv); tex.colorSpace = SRGBColorSpace;
    const sp = new Sprite(new SpriteMaterial({ map: tex, depthTest: false, transparent: true, blending: AdditiveBlending, toneMapped: false }));
    sp.scale.set(scale, scale / 2, 1);
    sp.renderOrder = 10;
    return sp;
  }

  // ----------------------------------------------------------------- build
  private build() {
    const k = this.kind;
    if (k === 'plinko') this.buildPlinko();
    else if (k === 'dominoes') this.buildDominoes();
    else if (k === 'hoop') this.buildHoop();
    else if (k === 'chimes') this.buildChimes();
    else this.buildFunnel();
  }

  private buildPlinko() {
    const zb = 30, top = -4, rows = 9, dx = 4.0, dy = 3.4;
    const board = this.holo(new BoxGeometry(40, rows * dy + 12, 0.6), this.colors.b, -0.25); (board.material as MeshStandardMaterial).opacity = 0.92;
    this.place(board, 0, top - (rows * dy) / 2 - 3, zb + 0.6);
    const pegs: Vector2[] = [];
    for (let i = 0; i < rows; i++) {
      const pegMat = this.mat(this.toyColor(i + 3), 1.1); // (v26) each row its own neon
      const n = i % 2 ? 8 : 9;
      for (let j = 0; j < n; j++) {
        const x = (j - (n - 1) / 2) * dx, y = top - 2 - i * dy;
        pegs.push(new Vector2(x, y));
        const peg = new Mesh(new CylinderGeometry(0.35, 0.35, 2.4, 10), pegMat); peg.userData.holo = pegMat.userData.holo;
        peg.rotation.x = Math.PI / 2;
        const holder = new Group(); holder.add(peg);
        this.place(holder, x, y, zb - 0.6);
      }
    }
    const slotTop = top - 2 - rows * dy - 0.5, floor = slotTop - 4;
    const dividers: number[] = [];
    for (let j = 0; j <= 9; j++) {
      const x = (j - 4.5) * dx;
      dividers.push(x);
      this.place(this.holo(new BoxGeometry(0.3, 4, 2.4), 0xdfe6ef), x, slotTop - 2, zb - 0.6);
    }
    this.place(this.holo(new BoxGeometry(9 * dx + 0.4, 0.5, 2.4), 0xdfe6ef), 0, floor - 0.25, zb - 0.6);
    const slots: Mesh[] = [];
    PLINKO_VALUES.forEach((v, j) => {
      const glow = this.holo(new BoxGeometry(dx - 0.4, 3.8, 0.2), this.toyColor(j), 0.15);
      this.place(glow, (j - 4) * dx, slotTop - 2, zb + 0.2);
      slots.push(glow);
      const lb = this.label(v >= 1000 ? `${v / 1000}K` : String(v), '#ffffff', 3.2);
      this.place(lb, (j - 4) * dx, floor - 2.2, zb - 1.5);
    });
    // side rails
    for (const sx of [-(4.5 * dx + 0.3), 4.5 * dx + 0.3]) this.place(this.holo(new BoxGeometry(0.6, rows * dy + 8, 2.4), 0xdfe6ef), sx, top - (rows * dy) / 2 - 2, zb - 0.6);
    this.st = { zb, top, dx, pegs, dividers, slotTop, floor, slots, still: 0, lastClink: 0, landed: -1 };
    this.entry(new Vector3((Math.random() - 0.5) * 3, top + 1.5, zb - 1.5));
  }

  private buildDominoes() {
    const y = -6;
    this.platform(0, y, 40, 30, 60);
    // the domino path: an S-curve
    const pts: Vector3[] = [];
    let prev = new Vector3(0, y, 22), acc = 0;
    pts.push(prev.clone());
    for (let u = 0; u <= 1; u += 0.0005) {
      const p = new Vector3(8 * Math.sin(u * Math.PI * 2), y, 22 + u * 34);
      acc += p.distanceTo(prev); prev = p;
      if (acc >= 2.1) { pts.push(p.clone()); acc = 0; }
    }
    const dominoes: { m: Group; dir: Vector3; t0: number; fallen: boolean; q0: Quaternion }[] = [];
    pts.forEach((p, i) => {
      const nxt = pts[Math.min(pts.length - 1, i + 1)], prv = pts[Math.max(0, i - 1)];
      const dir = new Vector3().subVectors(nxt, prv).normalize();
      const piv = new Group();
      const d = this.holo(new BoxGeometry(2.2, 3.4, 0.45), this.toyColor(i));
      d.position.set(0, 1.7, -0.22); // pivot at the front-bottom edge, so it tips forward onto the next
      piv.add(d);
      this.place(piv, p.x, p.y, p.z);
      piv.rotateY(Math.atan2(dir.x, dir.z));
      dominoes.push({ m: piv, dir, t0: -1, fallen: false, q0: piv.quaternion.clone() });
    });
    // seesaw at the end with a gold ball, and the bucket with its bell
    const last = pts[pts.length - 1];
    const sawPivot = new Vector3(last.x, y + 0.9, last.z + 4.5);
    const saw = new Group();
    const plank = this.holo(new BoxGeometry(2, 0.4, 9), 0xffcc33);
    saw.add(plank);
    this.place(saw, sawPivot.x, sawPivot.y, sawPivot.z);
    saw.rotateX(0.25); // near end up (where the last domino lands), far end down under the gold ball
    this.place(this.holo(new CylinderGeometry(0.2, 0.9, 1.8, 3), 0x444a58), sawPivot.x, y + 0.1, sawPivot.z);
    const gold = new Mesh(new SphereGeometry(0.7, 20, 14), new MeshStandardMaterial({ color: 0xffd34a, metalness: 0.9, roughness: 0.2, emissive: 0xffaa22, emissiveIntensity: 0.6 }));
    const goldStart = new Vector3(sawPivot.x, sawPivot.y + 0.9 - 4.2 * Math.sin(0.25) + 0.0, sawPivot.z + 4.2);
    this.place(gold, goldStart.x, goldStart.y, goldStart.z);
    const bucketPos = new Vector3(sawPivot.x * 0.3, y + 2, sawPivot.z + 16);
    const bucket = this.holo(new CylinderGeometry(2.4, 1.8, 3.2, 20, 1, true), 0x3a8cff, 0.2); (bucket.material as MeshStandardMaterial).side = DoubleSide;
    this.place(bucket, bucketPos.x, bucketPos.y, bucketPos.z);
    const bell = this.makeBell(1.6);
    this.place(bell, bucketPos.x, bucketPos.y + 6, bucketPos.z + 0.5);
    this.st = { y, pts, dominoes, saw, sawPivot, gold, goldStart, bucketPos, bell, knocked: false, launched: -1 };
    this.entry(new Vector3(0, y + this.r, 12));
  }

  private makeBell(size: number) {
    const prof: Vector2[] = [];
    for (let i = 0; i <= 12; i++) { const u = i / 12; prof.push(new Vector2(size * (0.35 + 0.65 * Math.pow(u, 2.2)) + (i === 12 ? size * 0.12 : 0), size * 2 * (1 - u))); }
    const g = new Group();
    const b = new Mesh(new LatheGeometry(prof, 24), new MeshStandardMaterial({ color: 0xe8b84a, metalness: 0.95, roughness: 0.25, side: DoubleSide, emissive: 0xffb030, emissiveIntensity: 0.45 }));
    b.position.y = -size * 2;
    g.add(b);
    return g;
  }

  private buildHoop() {
    const y = -8;
    this.platform(0, y, 30, 18, 46);
    const piv = new Vector3(0, y + 1.2, 18);
    const saw = new Group();
    saw.add(this.holo(new BoxGeometry(2.4, 0.5, 14), 0xff5a7a));
    this.place(saw, piv.x, piv.y, piv.z);
    saw.rotateX(0.28); // near end up for the ball to land on, far end down under the gold ball
    this.place(this.holo(new CylinderGeometry(0.2, 1.1, 2, 3), 0x444a58), piv.x, y + 0.2, piv.z);
    const gold = new Mesh(new SphereGeometry(0.75, 20, 14), new MeshStandardMaterial({ color: 0xffd34a, metalness: 0.9, roughness: 0.2, emissive: 0xffaa22, emissiveIntensity: 0.6 }));
    const goldStart = new Vector3(0, piv.y + 0.95 - 6.3 * Math.sin(0.28), piv.z + 6.3);
    this.place(gold, goldStart.x, goldStart.y, goldStart.z);
    const basket = new Vector3(0, y + 4, 44);
    // hoop at the top of the gold ball's arc, on a pole
    const apex = new Vector3(0, y + 17, (goldStart.z + basket.z) / 2);
    const hoop = this.holo(new TorusGeometry(2.2, 0.18, 10, 32), 0xff7a1a, 0.4);
    this.place(hoop, apex.x, apex.y, apex.z);
    this.place(this.holo(new CylinderGeometry(0.2, 0.2, apex.y - y, 8), 0xdfe6ef), 3.2, (apex.y + y) / 2, apex.z);
    const bk = this.holo(new CylinderGeometry(2.2, 1.6, 2.6, 20, 1, true), 0x48e07a, 0.2); (bk.material as MeshStandardMaterial).side = DoubleSide;
    this.place(bk, basket.x, basket.y, basket.z);
    this.place(this.holo(new CylinderGeometry(0.2, 0.2, 4, 8), 0xdfe6ef), 0, y + 2, basket.z);
    this.st = { y, piv, saw, gold, goldStart, basket, apex, hoop, landed: false, launchT: -1 };
    this.entry(new Vector3(0, piv.y + 0.95 + 6.3 * Math.sin(0.28) + this.r - 0.3, piv.z - 6.3));
  }

  private buildChimes() {
    const n = TUNE.length;
    const bars: { m: Mesh; p: Vector3; glow: number }[] = [];
    for (let k = 0; k < n; k++) {
      const p = new Vector3((k % 2 ? 1.4 : -1.4), -3 - k * 1.7, 9 + k * 3.1);
      const m = this.holo(new BoxGeometry(5.2 - k * 0.15, 0.45, 2.2), this.toyColor(k), 0.25);
      this.place(m, p.x, p.y, p.z);
      // little posts
      for (const sx of [-1, 1]) this.place(this.holo(new CylinderGeometry(0.12, 0.12, 1.2, 6), 0xdfe6ef), p.x + sx * (2.2 - k * 0.07), p.y - 0.8, p.z);
      bars.push({ m, p, glow: 0 });
    }
    const last = bars[n - 1].p;
    const bellPos = new Vector3(0, last.y - 1.5, last.z + 6);
    const bell = this.makeBell(2.2);
    this.place(bell, bellPos.x, bellPos.y + 4.4, bellPos.z);
    this.platform(0, last.y - 6, last.z + 2, 16, 70);
    this.st = { bars, k: -1, hopT: 0, bell, bellPos, rung: false };
    this.entry(new Vector3(bars[0].p.x, bars[0].p.y + 0.22 + this.r, bars[0].p.z));
  }

  private buildFunnel() {
    const c = new Vector3(0, -12, 32), R = 16, rh = 2.2, depth = 9;
    const prof: Vector2[] = [];
    for (let i = 0; i <= 24; i++) { const u = i / 24; const r = rh + (R - rh) * u; prof.push(new Vector2(r, -depth * Math.pow(1 - u, 1.8))); }
    const fm = swirlMaterial(this.colors.a, this.colors.b, { rings: 6, scale: 0.22 }); this.swirls.push(fm);
    const funnel = new Mesh(new LatheGeometry(prof, 64), fm);
    this.place(funnel, c.x, c.y, c.z);
    const rim = this.holo(new TorusGeometry(R, 0.4, 10, 64), 0xffd34a, 0.3);
    rim.rotation.x = Math.PI / 2;
    const rh2 = new Group(); rh2.add(rim); this.place(rh2, c.x, c.y, c.z);
    this.platform(c.x, c.y - depth - 2, c.z, 10, 10);
    const R0 = R - this.r - 0.3;
    this.st = { c, R, rh, depth, R0, theta: Math.PI, rr: R0, L: 15 * R0, t: 0, fell: false };
    // enter at the rim, on the near side
    this.entry(new Vector3(c.x - 0.01, c.y + this.r * 0.7, c.z - R0));
  }

  /** Aim the flight from the end of the run-out so it lands exactly at `e` (local). */
  private entry(e: Vector3) { this.st.entry = e.clone(); }

  // ----------------------------------------------------------------- update
  update(dt: number) {
    this.t += dt;
    const b = this.ball;
    if (this.phase === 'rollout') {
      // roll on along the run-out, slowing a little, to the end of the gutter
      this.s += this.v * dt;
      this.v = Math.max(20, this.v - 1.2 * dt);
      const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
      this.track.frameAtS(Math.min(this.s, this.track.length - 3), P, T, U, R);
      b.p.copy(P).addScaledVector(U, this.r);
      b.v.copy(T).multiplyScalar(this.v);
      if (this.s >= this.track.length - 3) {
        this.phase = 'vortex';
        this.vortex.s = 0; this.vortex.v0 = this.v;
        this.audio.whoosh?.(1);
      }
    } else if (this.phase === 'vortex') {
      // down the corkscrew: rushing faster in the middle, easing into the machine at the end
      const vx = this.vortex, u0 = Math.min(1, vx.s / vx.L);
      const v = vx.v0 + (13 - vx.v0) * u0 + 16 * Math.sin(Math.PI * u0);
      vx.s = Math.min(vx.L, vx.s + v * dt);
      const u = vx.s / vx.L;
      vx.curve.getPointAt(u, this.ballPos);
      // (riding the tube's floor, not its axis: but on the axis at both ends, where it meets the gutter and the machine)
      const T = vx.curve.getTangentAt(u, new Vector3());
      const down = new Vector3(0, -1, 0).addScaledVector(T, T.y).normalize();
      this.ballPos.addScaledVector(down, (3.6 - this.r - 0.15) * Math.pow(Math.sin(Math.PI * u), 0.6));
      this.ballVel.copy(T).multiplyScalar(v);
      for (const m of this.swirls) m.uniforms.uRush.value = v * 0.12;
      this.audio.whir?.(Math.min(1, v / 30));
      if (vx.s >= vx.L) {
        this.ballPos.copy(this.st.entry as Vector3);
        this.ballVel.copy(vx.exit).multiplyScalar(12);
        this.phase = 'machine';
        this.camFrom.copy(this.camPos); this.lookFrom.copy(this.camLook); this.camBlend = 0;
        this.machineStart();
      }
    } else if (this.phase === 'machine') {
      this.machine(dt);
    } else {
      this.celebrateT += dt;
      if (this.celebrateT > 2.6) this.done = true;
    }
    if (this.phase !== 'rollout') {
      this.W(this.ballPos.x, this.ballPos.y, this.ballPos.z, b.p);
      b.v.set(0, 0, 0).addScaledVector(this.X, this.ballVel.x).addScaledVector(this.Y, this.ballVel.y).addScaledVector(this.Z, this.ballVel.z);
    }
    // spin the ball with its motion
    const sp = b.v.length();
    if (sp > 0.05) {
      const axis = new Vector3().crossVectors(this.Y, b.v).normalize();
      if (axis.lengthSq() > 0.5) b.q.premultiply(new Quaternion().setFromAxisAngle(axis, (sp / this.r) * dt));
    }
    b.magnetActive = false; b.magnetHasTarget = false;
    for (const m of this.swirls) m.uniforms.uTime.value = this.t;
    this.confetti.update(dt);
    this.updateCamera(dt);
  }

  private toLocal(w: Vector3, out: Vector3) {
    const d = new Vector3().subVectors(w, this.O);
    return out.set(d.dot(this.X), d.dot(this.Y) - Finale.MY, d.dot(this.Z) - Finale.MZ);
  }
  private celebrate(at: Vector3, big = true) {
    this.phase = 'celebrate';
    this.celebrateT = 0;
    const w = this.W(at.x, at.y, at.z);
    this.confetti.burst(w, big ? 260 : 120, this.Y);
    this.audio.fanfare();
    this.audio.pop(true);
    setTimeout(() => { this.confetti.burst(this.W(at.x - 4, at.y + 6, at.z), 120, this.Y); this.audio.pop(); }, 350);
    setTimeout(() => { this.confetti.burst(this.W(at.x + 4, at.y + 7, at.z), 120, this.Y); this.audio.pop(); }, 650);
  }

  private machineStart() {
    this.audio.clink(Math.min(1, this.ballVel.length() / 14));
    if (this.kind === 'plinko') this.ballVel.set(this.ballVel.x * 0.3 + (Math.random() - 0.5) * 2, -2, 0);
    if (this.kind === 'dominoes') this.ballVel.set(0, 0, 9);
    if (this.kind === 'chimes') { this.st.k = 0; this.st.hopT = 0; this.hitBar(0); }
    if (this.kind === 'hoop') { this.st.landed = true; this.st.launchT = 0; this.audio.clack2(1); }
  }

  private machine(dt: number) {
    const st = this.st;
    switch (this.kind) {
      case 'plinko': {
        // small 2-D physics in the board plane, substepped
        const n = 6, h = dt / n, rr = this.r + 0.35;
        for (let i = 0; i < n; i++) {
          this.ballVel.y -= G * 2.0 * h; // brisk: a chip falls fast between pegs
          this.ballPos.x += this.ballVel.x * h; this.ballPos.y += this.ballVel.y * h;
          for (const pg of st.pegs as Vector2[]) {
            const dx = this.ballPos.x - pg.x, dy = this.ballPos.y - pg.y, d = Math.hypot(dx, dy);
            if (d < rr && d > 1e-4) {
              const nx = dx / d, ny = dy / d;
              this.ballPos.x += nx * (rr - d); this.ballPos.y += ny * (rr - d);
              const vn = this.ballVel.x * nx + this.ballVel.y * ny;
              if (vn < 0) {
                this.ballVel.x -= 1.6 * vn * nx; this.ballVel.y -= 1.6 * vn * ny;
                this.ballVel.x += (Math.random() - 0.5) * 1.2 + (Math.abs(nx) < 0.15 ? (Math.random() < 0.5 ? -1.5 : 1.5) : 0); // never balance on a peg
                if (this.t - st.lastClink > 0.06) { st.lastClink = this.t; this.audio.clink(Math.min(1, -vn / 10)); }
              }
            }
          }
          // rails, dividers, floor
          { const rail = 4.5 * st.dx; if (Math.abs(this.ballPos.x) > rail - this.r) { this.ballPos.x = Math.sign(this.ballPos.x) * (rail - this.r); this.ballVel.x *= -0.5; } }
          if (this.ballPos.y < st.slotTop) {
            for (const xd of st.dividers as number[]) {
              const dx = this.ballPos.x - xd;
              if (Math.abs(dx) < this.r + 0.15) { this.ballPos.x = xd + Math.sign(dx || 1) * (this.r + 0.15); this.ballVel.x *= -0.4; }
            }
          }
          if (this.ballPos.y < st.floor + this.r) {
            this.ballPos.y = st.floor + this.r;
            if (this.ballVel.y < -2) this.audio.clink(Math.min(1, -this.ballVel.y / 12));
            this.ballVel.y *= -0.35; this.ballVel.x *= 0.8;
          }
        }
        // wedged above the slots (against a rail or balanced on a peg): give the board a tap
        const slow = Math.hypot(this.ballVel.x, this.ballVel.y) < 1.2 && this.ballPos.y > st.slotTop;
        st.stall = slow ? (st.stall ?? 0) + dt : 0;
        if (st.stall > 0.3) { st.stall = 0; this.ballVel.set(-Math.sign(this.ballPos.x || 1) * (3 + Math.random() * 2), 3, 0); this.audio.clink(0.3); }
        const still = Math.hypot(this.ballVel.x, this.ballVel.y) < 0.6 && this.ballPos.y < st.floor + this.r + 0.2;
        st.still = still ? st.still + dt : 0;
        if (st.still > 0.4 || this.t > 30) {
          const j = Math.max(0, Math.min(8, Math.floor(this.ballPos.x / st.dx + 4.5)));
          this.score = PLINKO_VALUES[j];
          (st.slots[j].material as MeshStandardMaterial).emissiveIntensity = 2.5;
          const lb = this.label(`+${this.score}`, '#ffe14a', 10);
          this.place(lb, (j - 4) * st.dx, st.slotTop + 6, st.zb - 3);
          this.ballVel.set(0, 0, 0);
          this.celebrate(new Vector3((j - 4) * st.dx, st.slotTop + 2, st.zb - 3), this.score >= 2500);
        }
        break;
      }
      case 'dominoes': {
        // the ball rolls along the table to the first domino and stops against it
        const first = (st.pts as Vector3[])[0];
        if (!st.knocked) {
          this.ballPos.addScaledVector(this.ballVel, dt);
          this.ballPos.y = st.y + this.r;
          if (this.ballPos.z > first.z - this.r - 0.3) { st.knocked = true; st.wave = 0; this.ballVel.set(0, 0, 0); this.audio.clink(0.6); }
        }
        if (st.knocked) {
          st.wave += dt;
          const doms = st.dominoes as { m: Group; dir: Vector3; t0: number; fallen: boolean; q0: Quaternion }[];
          doms.forEach((d, i) => {
            const t0 = i * 0.085;
            if (st.wave >= t0) {
              if (d.t0 < 0) { d.t0 = st.wave; this.audio.clack2(0.5 + 0.5 * Math.random()); }
              const u = Math.min(1, (st.wave - d.t0) / 0.22);
              d.m.quaternion.copy(d.q0); // tip forward about its front edge
              d.m.rotateX(1.25 * u * u);
            }
          });
          const lastT = (doms.length - 1) * 0.085 + 0.22;
          if (st.wave > lastT && st.launched < 0) {
            st.launched = 0;
            st.saw.rotateX(-0.5); // the far end flips up
            this.audio.clack2(1);
            const from = st.goldStart as Vector3, to = (st.bucketPos as Vector3).clone().add(new Vector3(0, 1, 0));
            const T = 1.3;
            st.goldVel = to.clone().sub(from).addScaledVector(new Vector3(0, 1, 0), 0.5 * G * T * T).multiplyScalar(1 / T);
            st.goldT = T;
          }
          if (st.launched >= 0) {
            st.launched += dt;
            const t = Math.min(st.goldT, st.launched);
            const p = (st.goldStart as Vector3).clone().addScaledVector(st.goldVel, t).add(new Vector3(0, -0.5 * G * t * t, 0));
            this.W(p.x, p.y, p.z, st.gold.position);
            st.goldLocal = p;
            if (st.launched >= st.goldT && !st.rung) {
              st.rung = true;
              this.audio.bell(392);
              st.bellSwing = 1;
              this.celebrate(st.bucketPos.clone().add(new Vector3(0, 4, 0)));
            }
          }
        }
        break;
      }
      case 'hoop': {
        st.launchT += dt;
        // plank flips (near end down, far end up), the gold ball flies through the hoop into the basket
        const u = Math.min(1, st.launchT / 0.15);
        st.saw.rotation.set(0, 0, 0);
        const m = new Matrix4().makeBasis(this.X, this.Y, this.Z); st.saw.quaternion.setFromRotationMatrix(m);
        st.saw.rotateX(0.28 - 0.56 * u);
        this.ballPos.y = st.piv.y + 0.95 + 6.3 * Math.sin(0.28 - 0.56 * u) + this.r - 0.3;
        if (!st.goldVel) {
          const from = st.goldStart as Vector3, to = (st.basket as Vector3).clone().add(new Vector3(0, 0.6, 0));
          const ap = st.apex as Vector3;
          // pick the flight time so the arc's top passes through the hoop
          const vy = Math.sqrt(2 * G * (ap.y - from.y));
          const tUp = vy / G, tDown = Math.sqrt(2 * Math.max(0.1, ap.y - to.y) / G);
          st.goldT = tUp + tDown;
          st.goldVel = new Vector3(0, vy, (to.z - from.z) / st.goldT);
          this.audio.clack2(1);
        }
        const t = Math.min(st.goldT, Math.max(0, st.launchT - 0.08));
        const p = (st.goldStart as Vector3).clone().addScaledVector(st.goldVel, t).add(new Vector3(0, -0.5 * G * t * t, 0));
        this.W(p.x, p.y, p.z, st.gold.position);
        if (!st.swished && p.z > (st.apex as Vector3).z) { st.swished = true; this.audio.pop(); (st.hoop.material as MeshStandardMaterial).emissiveIntensity = 2; }
        if (t >= st.goldT) this.celebrate((st.basket as Vector3).clone().add(new Vector3(0, 3, 0)));
        break;
      }
      case 'chimes': {
        const bars = st.bars as { m: Mesh; p: Vector3; glow: number }[];
        for (const br of bars) { br.glow = Math.max(0, br.glow - dt * 2); (br.m.material as MeshStandardMaterial).emissiveIntensity = 0.25 + br.glow * 2; }
        const hop = 0.36;
        st.hopT += dt;
        const k = st.k as number;
        const from = bars[k].p.clone().add(new Vector3(0, 0.22 + this.r, 0));
        const last = k >= bars.length - 1;
        const to = last ? (st.bellPos as Vector3).clone().add(new Vector3(0, 0.5, -1.4)) : bars[k + 1].p.clone().add(new Vector3(0, 0.22 + this.r, 0));
        const T = last ? 0.55 : hop;
        const u = Math.min(1, st.hopT / T);
        const vel = to.clone().sub(from).add(new Vector3(0, 0.5 * G * T * T, 0)).multiplyScalar(1 / T);
        const tt = u * T;
        this.ballPos.copy(from).addScaledVector(vel, tt).add(new Vector3(0, -0.5 * G * tt * tt, 0));
        this.ballVel.copy(vel).add(new Vector3(0, -G * tt, 0));
        if (u >= 1) {
          if (last) {
            if (!st.rung) { st.rung = true; this.audio.bell(262); this.celebrate((st.bellPos as Vector3).clone().add(new Vector3(0, 6, 0))); this.ballVel.set(0, 0, 0); }
          } else { st.k = k + 1; st.hopT = 0; this.hitBar(k + 1); }
        }
        break;
      }
      case 'funnel': {
        // a coin funnel: angular momentum is kept, so the orbit speeds up as it shrinks
        st.t += dt;
        const c = st.c as Vector3;
        if (!st.fell) {
          st.rr = Math.max(st.rh, st.rr - (1.7 + 30 / (st.rr * st.rr)) * dt);
          const w = st.L / (st.rr * st.rr);
          st.theta += w * dt;
          const u = (st.rr - st.rh) / (st.R - st.rh);
          const y = c.y - st.depth * Math.pow(1 - u, 1.8) + this.r * 0.7;
          const px = c.x + Math.sin(st.theta) * st.rr, pz = c.z + Math.cos(st.theta) * st.rr;
          this.ballVel.set((px - this.ballPos.x) / dt, (y - this.ballPos.y) / dt, (pz - this.ballPos.z) / dt);
          this.ballPos.set(px, y, pz);
          this.audio.whir(1 - u);
          if (st.rr <= st.rh + 0.05) { st.fell = true; st.fallT = 0; this.audio.clink(0.8); }
        } else {
          st.fallT += dt;
          this.ballVel.set(0, -G * st.fallT, 0);
          this.ballPos.addScaledVector(this.ballVel, dt);
          if (st.fallT > 0.5 && this.phase === 'machine') {
            this.celebrate(new Vector3(c.x, c.y + 4, c.z));
            // fireworks over the funnel
            for (let i = 0; i < 4; i++) setTimeout(() => { this.confetti.burst(this.W(c.x + (Math.random() - 0.5) * 20, c.y + 18 + Math.random() * 8, c.z + (Math.random() - 0.5) * 10), 160, this.Y, true); this.audio.pop(true); }, 200 + i * 300);
          }
        }
        break;
      }
    }
  }

  private hitBar(k: number) {
    const st = this.st;
    st.bars[k].glow = 1;
    this.audio.chime(TUNE[k % TUNE.length]);
  }

  // ----------------------------------------------------------------- camera
  private ballCamPos() {
    const b = this.ball;
    return b.p.clone().addScaledVector(this.Z, -9).addScaledVector(this.Y, 3.5);
  }
  private machineCam(pos: Vector3, look: Vector3) {
    const st = this.st;
    const bp = this.ballPos;
    switch (this.kind) {
      case 'plinko': {
        // in front of the end of the gutter (so it never cuts across the view), following the ball
        const fy = Math.max(st.floor + 4, Math.min(st.top - 3, bp.y));
        const fx = Math.max(-12, Math.min(12, bp.x * 0.85));
        this.W(fx, fy + 3, st.zb - 26, pos); this.W(fx, fy - 1, st.zb, look); break;
      }
      case 'dominoes': {
        const doms = st.dominoes as { m: Group; t0: number }[];
        let idx = 0; for (let i = 0; i < doms.length; i++) if (doms[i].t0 >= 0) idx = i;
        const p = st.launched >= 0 && st.goldLocal ? st.goldLocal as Vector3 : (st.pts as Vector3[])[Math.min(idx + 2, st.pts.length - 1)];
        this.W(p.x - 14, st.y + 12, p.z - 14, pos); this.W(p.x, st.y + 1, p.z, look); break;
      }
      case 'hoop': this.W(-17, st.y + 14, st.piv.z - 10, pos); this.W(0, st.y + 10, (st.piv.z + st.basket.z) / 2 + 2, look); break; // three-quarter view: see the shot go through the hoop
      case 'chimes': this.W(-16, bp.y + 7, bp.z - 12, pos); this.W(0, bp.y - 2, bp.z + 4, look); break;
      case 'funnel': this.W(0, st.c.y + 24, st.c.z - 26, pos); this.W(0, st.c.y - 3, st.c.z, look); break;
    }
  }
  private updateCamera(dt: number) {
    const want = new Vector3(), look = new Vector3();
    if (this.phase === 'rollout') { want.copy(this.ballCamPos()); look.copy(this.ball.p).addScaledVector(this.Z, 6); this.camBlend = 0; this.fovWant = 70; }
    else if (this.phase === 'vortex') {
      // inside the vortex, on its axis a few metres behind the ball, looking down it past the ball
      const vx = this.vortex;
      vx.curve.getPointAt(Math.max(0, (vx.s - 7) / vx.L), want);
      vx.curve.getPointAt(Math.min(1, (vx.s + 8) / vx.L), look);
      this.W(want.x, want.y, want.z, want); this.W(look.x, look.y, look.z, look);
      look.lerp(this.ball.p, 0.65);
      if (this.camPos.lengthSq() === 0) { this.camPos.copy(want); this.camLook.copy(look); }
      const k = Math.min(1, dt * 12);
      this.camPos.lerp(want, k); this.camLook.lerp(look, k);
      this.fovWant = 80;
      return;
    } else {
      this.fovWant = 62;
      this.camBlend = Math.min(1, this.camBlend + dt / 1.4);
      const e = this.camBlend * this.camBlend * (3 - 2 * this.camBlend);
      this.machineCam(want, look);
      want.lerpVectors(this.camFrom, want, e);
      look.lerpVectors(this.lookFrom, look, e);
    }
    if (this.camPos.lengthSq() === 0) { this.camPos.copy(want); this.camLook.copy(look); }
    const k = Math.min(1, dt * 5);
    this.camPos.lerp(want, k); this.camLook.lerp(look, k);
  }
  applyCamera(cam: PerspectiveCamera) {
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.camLook);
    if (Math.abs(cam.fov - this.fovWant) > 0.1) { cam.fov += (this.fovWant - cam.fov) * 0.1; cam.updateProjectionMatrix(); }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mt of mats) { (mt as any).map?.dispose?.(); mt.dispose(); }
    });
  }
}

/**
 * (v26) The vortex's line, in the finale's local frame: a smooth curve from the end of the
 * run-out (along its direction) to the machine's entry (along the way the machine wants the
 * ball), with a corkscrew wound round it that's widest in the middle and nothing at either end.
 */
class VortexCurve extends Curve<Vector3> {
  private m0: Vector3; private m1: Vector3;
  constructor(private p0: Vector3, t0: Vector3, private p1: Vector3, t1: Vector3, private turns: number, private radius: number) {
    super();
    const L = p0.distanceTo(p1) * 1.2 + 25;
    this.m0 = t0.clone().normalize().multiplyScalar(L);
    this.m1 = t1.clone().normalize().multiplyScalar(L);
  }
  private base(u: number, out: Vector3) {
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    return out.copy(this.p0).multiplyScalar(h00).addScaledVector(this.m0, h10).addScaledVector(this.p1, h01).addScaledVector(this.m1, h11);
  }
  getPoint(u: number, out = new Vector3()) {
    const a = this.base(Math.max(0, u - 1e-3), new Vector3()), b = this.base(Math.min(1, u + 1e-3), new Vector3());
    const t = b.sub(a).normalize();
    // a frame round the line: "right" kept level where it can be
    const n1 = new Vector3(1, 0, 0).addScaledVector(t, -t.x);
    if (n1.lengthSq() < 0.05) n1.set(0, 1, 0).addScaledVector(t, -t.y);
    n1.normalize();
    const n2 = new Vector3().crossVectors(t, n1);
    const r = this.radius * Math.sin(Math.PI * u), ph = this.turns * Math.PI * 2 * u;
    return this.base(u, out).addScaledVector(n1, r * Math.cos(ph)).addScaledVector(n2, r * Math.sin(ph));
  }
}

/** Confetti and firework sparks: one instanced mesh of little tumbling cards. */
class Confetti {
  readonly mesh: InstancedMesh;
  private parts: { p: Vector3; v: Vector3; r: Vector3; w: Vector3; life: number; spark: boolean }[] = [];
  private m = new Matrix4(); private q = new Quaternion(); private s = new Vector3();
  private readonly max = 900;
  constructor(parent: Group) {
    const geo = new PlaneGeometry(0.5, 0.3);
    this.mesh = new InstancedMesh(geo, new MeshBasicMaterial({ side: DoubleSide, toneMapped: false, blending: AdditiveBlending, depthWrite: false, transparent: true }), this.max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    const c = new Color();
    for (let i = 0; i < this.max; i++) this.mesh.setColorAt(i, c.setHSL(Math.random(), 1, 0.6));
    parent.add(this.mesh);
  }
  burst(at: Vector3, n: number, up: Vector3, spark = false) {
    for (let i = 0; i < n && this.parts.length < this.max; i++) {
      const dir = new Vector3(Math.random() - 0.5, Math.random() * (spark ? 1 : 0.8) + (spark ? -0.5 : 0.6), Math.random() - 0.5).normalize();
      this.parts.push({ p: at.clone(), v: dir.multiplyScalar((spark ? 14 : 10) * (0.5 + Math.random())).addScaledVector(up, spark ? 0 : 4), r: new Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), w: new Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4), life: spark ? 1.6 : 3.5, spark });
    }
  }
  update(dt: number) {
    this.parts = this.parts.filter((p) => (p.life -= dt) > 0);
    this.parts.forEach((p, i) => {
      p.v.y -= (p.spark ? 9 : 6) * dt;
      p.v.multiplyScalar(1 - (p.spark ? 0.6 : 1.6) * dt);
      p.p.addScaledVector(p.v, dt);
      p.r.addScaledVector(p.w, dt);
      this.q.setFromAxisAngle(this.s.copy(p.r).normalize(), p.r.length());
      const sc = Math.min(1, p.life * 2) * (p.spark ? 0.7 : 1);
      this.m.compose(p.p, this.q, this.s.set(sc, sc, sc));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.count = this.parts.length;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
