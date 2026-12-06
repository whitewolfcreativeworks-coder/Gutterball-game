/**
 * THE COLONY (v23): levels of tubes under the course, like an ant colony.
 *
 * Founder, 2026-12-05: "there needs to be more pitfalls, more ways to slip down
 * into other tubes ... like three times as many ... think about zooming back and
 * looking at the whole course almost like you're looking at an ant colony ... if
 * you stay in the upper tubes, you get the faster time, and if you fall down in
 * the lower tubes it takes you a longer route ... three or four different levels.
 * The highest levels are the hardest. They get easier as you go down, so the
 * highest levels would have the most pitfalls. And then when you get to the
 * bottom level, there is no pitfall. You're just riding out the slowest course
 * ... if you take the right path, there's always a chance to get back to an
 * upper course, or the next course above you."
 *
 * So under the main course run three LEVELS, each a whole course of its own
 * down to its own finish line: deeper is slower (a slower current) and easier
 * (fewer sinkholes); the bottom level has none. A SINKHOLE in a level's floor
 * opens into a CHUTE that plunges to the level below and merges into it from
 * the side (the first sinkhole into a level is that level's own start). A
 * RISER is a fork off a lower level: keep to its side and it climbs back up
 * and merges into the level above.
 *
 * Geometry. Everything is laid out over the main course's own arc length t:
 *  - the SPINE is the main course's centreline with its loops, rolls, lift
 *    hills and helixes bridged over and then smoothed (a level is a calm,
 *    sweeping version of the course above it);
 *  - level k runs `depth` m straight down from the spine (world vertical, so
 *    no bend above can pinch it), weaving its own line from side to side, and
 *    deeper still wherever anything else on the course passes close above it;
 *  - a chute or a riser is a blend between the gutter it leaves and the one it
 *    joins, both known at every t, so it always starts and ends exactly on
 *    them, however either one bends.
 */
import { Vector3 } from 'three';
import { tubeTop, type GutterProfile } from './profile';
import type { Track } from './track';

export const COLONY = {
  /** The colony's tubes: narrower than the gutter, so a sinkhole is narrower than the floor round it. */
  profile: { a: 2.4, rc: 3.6, H: 4.4, th: 0.32, lip: 0.45 } as GutterProfile,
  /** A sinkhole: the floor sags `lip` m over `lipLen` m, then the chute plunges, reaching the level below `dive` m along. */
  lip: 12, lipLen: 70, dive: 170,
  /** A chute runs on `settle` m at the level below, out to the side, then merges in from the side over `merge` m (sharing the hollow for the last `junction`). */
  settle: 40, out: 24, merge: 120, junction: 80,
  /** A riser swings out over `swing` m, climbs over riseK x the height it gains, then merges into the level above. */
  swing: 100, riseK: 6.25,
  /** The spine: the course above, smoothed (m) side to side and up and down. */
  spineSigma: 40, heightSigma: 80,
  /** How far a level weaves either side (m) and how long one weave is. */
  weave: 18, wave: 380,
  /** Clearance under anything else on the course (m), and the steepest a level is pushed deeper (rise/run). */
  clear: 4, grade: 0.07, maxSlope: 0.8,
};

export interface ColonyLevelSpec {
  id: string; name: string;
  /** Metres below the spine. */
  depth: number;
  /** Its slow current: top speed (m/s). */
  cap: number;
  weave?: number; wave?: number; phase?: number;
}
/** A sinkhole in level `from` (0 = the main course), dropping to level from + 1; at main-course label + metres. */
export interface ColonySinkSpec { id: string; name: string; from: number; at: string; s: number; side?: 1 | -1 }
/** A riser leaving level `from` (1..), climbing to level from - 1, keeping to `side`. */
export interface ColonyRiserSpec { id: string; name: string; from: number; at: string; s: number; side: 1 | -1 }
export interface ColonySpec {
  levels: ColonyLevelSpec[];
  sinks: ColonySinkSpec[];
  risers: ColonyRiserSpec[];
  /** Extra stretches the levels don't follow under (main-course segment labels, or '#k' by index), besides loops, rolls, lifts and helixes. */
  bridges?: string[];
  /** How steeply the levels may dive deeper to pass under something, and their steepest slope (defaults: COLONY.grade, COLONY.maxSlope). */
  grade?: number;
  maxSlope?: number;
}

/** A colony tube's path, finely sampled over main-course metres (Track.buildGuide turns it into a gutter). */
export interface GuidePath {
  kind: 'level' | 'chute' | 'riser';
  id: string; name: string;
  /** The level it is, drops into, or climbs to. */
  level: number;
  /** The level it leaves (a chute's or a level's entry: the one above; a riser: the one below). */
  from: number;
  t0: number; t1: number;
  pts: Vector3[]; ups: Vector3[];
  /** Main-course metres at each point. */
  parS: number[];
  /** Arc length at each point. */
  cum: number[];
  /** Bank (degrees, for anything that reads a gutter's angles) and pipe closure (0..1) at each point. */
  bank: number[]; tube: number[];
  /** Main-course metres where the hole in the floor above closes (chutes and level entries; else t0). */
  holeT: number;
  side: 1 | -1;
  cap: number;
}

const ss = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * v * (v * (v * 6 - 15) + 10); };
const UP = new Vector3(0, 1, 0);

/** A gutter's floor centre and frame at main-course metres t. */
export interface FrameAt { P: Vector3; T: Vector3; U: Vector3; R: Vector3; bank: number; tube: number }
const mkFrame = (): FrameAt => ({ P: new Vector3(), T: new Vector3(), U: new Vector3(), R: new Vector3(), bank: 0, tube: 1 });

/** The main course's centreline with its loops and helixes bridged and its wiggles smoothed out. */
export class Spine {
  readonly n: number;
  readonly L: number;
  readonly P: Float64Array;
  constructor(main: Track, bridges: [number, number][]) {
    this.L = main.length;
    this.n = Math.floor(this.L) + 1;
    const n = this.n, P = new Float64Array(n * 3);
    const a = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    for (let i = 0; i < n; i++) { main.frameAtS(Math.min(i, this.L), a, T, U, R); P[i * 3] = a.x; P[i * 3 + 1] = a.y; P[i * 3 + 2] = a.z; }
    // bridge the stretches a level can't follow under: a smooth curve from just before to just after
    const P0 = new Vector3(), P1 = new Vector3(), T0 = new Vector3(), T1 = new Vector3();
    for (const [z0, z1] of bridges) {
      const i0 = Math.max(1, Math.floor(z0)), i1 = Math.min(n - 2, Math.ceil(z1));
      if (i1 <= i0 + 2) continue;
      main.frameAtS(i0, P0, T0, U, R); main.frameAtS(i1, P1, T1, U, R);
      const c = P0.distanceTo(P1);
      for (let i = i0; i <= i1; i++) {
        const u = (i - i0) / (i1 - i0), u2 = u * u, u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        for (let d = 0; d < 3; d++) {
          const p0 = d === 0 ? P0.x : d === 1 ? P0.y : P0.z, p1 = d === 0 ? P1.x : d === 1 ? P1.y : P1.z;
          const t0 = d === 0 ? T0.x : d === 1 ? T0.y : T0.z, t1 = d === 0 ? T1.x : d === 1 ? T1.y : T1.z;
          P[i * 3 + d] = h00 * p0 + h10 * c * t0 + h01 * p1 + h11 * c * t1;
        }
      }
    }
    // smooth: gently side to side, more up and down (a level has no humps to fly off)
    this.P = new Float64Array(n * 3);
    const blur = (d: number, sigma: number) => {
      const r = Math.ceil(sigma * 3), w: number[] = [];
      for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
      for (let i = 0; i < n; i++) {
        let acc = 0, ws = 0;
        for (let k = -r; k <= r; k++) {
          const j = i + k;
          // (mirror the ends about the end point, so the line keeps its heading there)
          const v = j < 0 ? 2 * P[d] - P[-j * 3 + d] : j >= n ? 2 * P[(n - 1) * 3 + d] - P[(2 * (n - 1) - j) * 3 + d] : P[j * 3 + d];
          acc += v * w[k + r]; ws += w[k + r];
        }
        this.P[i * 3 + d] = acc / ws;
      }
    };
    blur(0, COLONY.spineSigma); blur(2, COLONY.spineSigma); blur(1, COLONY.heightSigma);
    // its own arc length: over a bridged loop or helix the course above runs on while the
    // spine cuts straight across, so the colony measures its plunges and climbs in this
    this.tau = new Float64Array(n);
    for (let i = 1; i < n; i++) this.tau[i] = this.tau[i - 1] + Math.hypot(this.P[i * 3] - this.P[i * 3 - 3], this.P[i * 3 + 1] - this.P[i * 3 - 2], this.P[i * 3 + 2] - this.P[i * 3 - 1]);
  }
  readonly tau: Float64Array;
  /** Spine arc length at main-course metres t. */
  tauAt(t: number) {
    const f = Math.max(0, Math.min(this.n - 1.0001, t)), i = Math.floor(f);
    return this.tau[i] + (this.tau[i + 1] - this.tau[i]) * (f - i);
  }
  /** Main-course metres where the spine has run `tau` m. */
  tAtTau(tau: number) {
    const a = this.tau;
    if (tau <= 0) return 0;
    if (tau >= a[this.n - 1]) return this.n - 1;
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= tau) lo = m; else hi = m; }
    return lo + (tau - a[lo]) / Math.max(1e-9, a[hi] - a[lo]);
  }
  /** Point on the spine at t (linear between metres). */
  at(t: number, out: Vector3) {
    const f = Math.max(0, Math.min(this.n - 1.0001, t)), i = Math.floor(f), u = f - i, k = i * 3;
    return out.set(this.P[k] + (this.P[k + 3] - this.P[k]) * u, this.P[k + 1] + (this.P[k + 4] - this.P[k + 1]) * u, this.P[k + 2] + (this.P[k + 5] - this.P[k + 2]) * u);
  }
}

/** Main-course metres of a label + offset. */
export function mainT(main: Track, at: string, s: number) {
  const g = main.segmentStarts.find((x) => x.label === at);
  if (!g) throw new Error(`Colony: unknown main-course label ${at}`);
  return g.s + s;
}

/** Stretches of the main course the levels don't follow under: loops, rolls, lift hills, helixes (plus any named). */
export function colonyBridges(main: Track, extra: string[] = []): [number, number][] {
  const out: [number, number][] = [];
  const segs = main.layout.segments;
  let dropAfterLift = false;
  segs.forEach((sg, k) => {
    const a = main.segmentStarts[k].s, b = k + 1 < main.segmentStarts.length ? main.segmentStarts[k + 1].s : main.length;
    // (a lift hill takes its drop with it: over the crest, down the plunge and the pull-out after)
    if (sg.lift) dropAfterLift = true;
    else if (dropAfterLift) { out.push([a - 40, b + 40]); if (!(sg.openSky || (sg.pitch ?? 0) <= -25)) dropAfterLift = false; return; }
    // (a tight helix: a level 45 m under one would meet its next turn; a wide sweeping one it follows round)
    // (a funnel bowl's two 252° halves count: together they're a tight 500° helix)
    const helix = Math.abs(sg.yaw ?? 0) >= 240 && (b - a) / (Math.abs(sg.yaw ?? 0) * Math.PI / 180) < 70;
    // (`extra` names segments by label, or by index as '#k')
    // (a helix, or a stretch named by index, with a longer run-in and run-out: the levels drop
    // what it drops over a longer straight line, not down a cliff)
    if (helix || extra.includes(`#${k}`)) out.push([a - 60, b + 60]);
    else if (sg.loop || sg.roll || sg.lift || (sg.label && extra.includes(sg.label))) out.push([a - 40, b + 40]);
  });
  // merge overlapping stretches
  out.sort((p, q) => p[0] - q[0]);
  const m: [number, number][] = [];
  for (const z of out) { const l = m[m.length - 1]; if (l && z[0] <= l[1] + 30) l[1] = Math.max(l[1], z[1]); else m.push([...z]); }
  return m;
}

interface LevelInfo extends ColonyLevelSpec { k: number; tStart: number; calm: [number, number][] }

export class Colony {
  readonly spine: Spine;
  readonly levels: LevelInfo[];
  /** Extra depth (m) every metre of t: deeper wherever something else passes close above. */
  readonly extra: Float64Array;
  readonly sinks: (ColonySinkSpec & { t: number; entry: boolean })[];
  readonly risers: (ColonyRiserSpec & { t: number })[];
  readonly bridges: [number, number][];
  private tmp = new Vector3(); private tmp2 = new Vector3();

  constructor(readonly main: Track, readonly spec: ColonySpec, others: Track[]) {
    this.bridges = colonyBridges(main, spec.bridges);
    this.spine = new Spine(main, this.bridges);
    this.sinks = spec.sinks.map((p) => ({ ...p, t: mainT(main, p.at, p.s), entry: false })).sort((a, b) => a.t - b.t);
    this.risers = spec.risers.map((r) => ({ ...r, t: mainT(main, r.at, r.s) })).sort((a, b) => a.t - b.t);
    this.levels = spec.levels.map((l, i) => {
      const k = i + 1;
      const first = this.sinks.find((p) => p.from === k - 1);
      if (!first) throw new Error(`Colony: nothing drops into level ${k} (${l.name})`);
      first.entry = true;
      const calm: [number, number][] = [[first.t, first.t + 260], [main.length - 260, main.length + 10]];
      for (const p of this.sinks) if (p.from === k) calm.push([p.t - 220, p.t + 70]);
      for (const r of this.risers) if (r.from === k) calm.push([r.t - 130, r.t + COLONY.swing]);
      return { ...l, k, tStart: first.t, calm };
    });
    for (const p of this.sinks) if (p.from >= this.levels.length) throw new Error(`Colony: sinkhole ${p.id} is on the bottom level (the bottom level has none)`);
    // the main course must be itself (no loop, lift or helix) where a tube leaves or joins it
    const sp = this.spine;
    for (const p of this.sinks) if (p.from === 0 && this.bridged(p.t - 100, sp.tAtTau(sp.tauAt(p.t) + COLONY.dive + 30))) throw new Error(`Colony: sinkhole ${p.id} at ${p.t.toFixed(0)} m is too near a loop, lift or helix on the course above`);
    for (const r of this.risers) {
      if (r.from !== 1) continue;
      const L = COLONY.swing + COLONY.riseK * this.levels[0].depth + COLONY.merge, tau0 = sp.tauAt(r.t);
      if (this.bridged(sp.tAtTau(tau0 + COLONY.swing - 20), sp.tAtTau(tau0 + L) + 30)) throw new Error(`Colony: riser ${r.id} at ${r.t.toFixed(0)} m climbs into a loop, lift or helix on the course above`);
    }
    for (const r of this.risers) if (r.from < 1 || r.from > this.levels.length) throw new Error(`Colony: riser ${r.id} leaves level ${r.from}`);
    this.extra = new Float64Array(this.spine.n);
    this.fitDepth(others);
  }

  /** How far level k weaves to the right of the spine at t. */
  weave(k: number, t: number) {
    const l = this.levels[k - 1];
    let env = 1;
    for (const [a, b] of l.calm) env *= 1 - ss((t - (a - 90)) / 90) * (1 - ss((t - b) / 90));
    return (l.weave ?? COLONY.weave) * Math.sin((2 * Math.PI * (this.spine.tauAt(t) - (l.phase ?? 0))) / (l.wave ?? COLONY.wave)) * env;
  }
  private extraAt(t: number) {
    const f = Math.max(0, Math.min(this.spine.n - 1.0001, t)), i = Math.floor(f), u = f - i;
    return this.extra[i] + (this.extra[i + 1] - this.extra[i]) * u;
  }
  /** Level k's floor centre (deep part) at t. */
  levelPoint(k: number, t: number, out: Vector3) {
    const S = this.spine.at(t, out), a = this.spine.at(t - 1, this.tmp), b = this.spine.at(t + 1, this.tmp2);
    const T = b.sub(a).normalize(), R = T.cross(UP).normalize();
    return S.addScaledVector(R, this.weave(k, t)).addScaledVector(UP, -(this.levels[k - 1].depth + this.extraAt(t)));
  }
  private q0 = new Vector3(); private q1 = new Vector3();
  /** Level k's deep frame at t (de-banked: its up is as near world up as its slope allows). */
  levelFrame(k: number, t: number, f: FrameAt) {
    this.levelPoint(k, t, f.P);
    this.levelPoint(k, t - 0.5, this.q0); this.levelPoint(k, t + 0.5, this.q1);
    f.T.copy(this.q1).sub(this.q0).normalize();
    f.R.copy(f.T).cross(UP).normalize();
    f.U.copy(f.R).cross(f.T).normalize();
    f.bank = 0; f.tube = 1;
    return f;
  }
  /** Gutter `level`'s frame at t: the main course itself (banked, as built), or a level's deep frame. */
  frame(level: number, t: number, f: FrameAt) {
    if (level === 0) {
      this.main.frameAtS(t, f.P, f.T, f.U, f.R);
      f.bank = this.main.angles[this.main.idx(t) * 3 + 2]; f.tube = this.main.tubeAt(t);
      return f;
    }
    return this.levelFrame(level, t, f);
  }

  /**
   * Push every level deeper wherever anything else on the course (the main gutter and its
   * branches, anywhere along them) passes within reach above or just below it.
   */
  private fitDepth(others: Track[]) {
    const cell = 25, grid = new Map<string, number[]>(), pts: number[] = [];
    for (const tr of others) for (let s = 0; s <= tr.length; s += 2) {
      const i = tr.idx(s), x = tr.P[i * 3], y = tr.P[i * 3 + 1], z = tr.P[i * 3 + 2];
      const id = pts.length / 3; pts.push(x, y, z);
      const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
      (grid.get(key) ?? grid.set(key, []).get(key)!).push(id);
    }
    const reach = 12 + 7 + COLONY.clear;     // gutter half-width (+walls) + tube half-width + clearance
    const above = 14, below = 2, tubeH = tubeTop(COLONY.profile) + 1;
    const n = this.spine.n, raw = new Float64Array(n), Q = new Vector3(), grade = this.spec.grade ?? COLONY.grade;
    this.limitSlope();
    for (let iter = 0; iter < 4; iter++) {
      raw.fill(0);
      for (let t = 0; t < n; t += 3) {
        for (const l of this.levels) {
          if (t < l.tStart + COLONY.dive) continue;
          this.levelPoint(l.k, t, Q);
          const cx = Math.floor(Q.x / cell), cz = Math.floor(Q.z / cell);
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            for (const id of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
              const px = pts[id * 3], py = pts[id * 3 + 1], pz = pts[id * 3 + 2];
              if ((px - Q.x) ** 2 + (pz - Q.z) ** 2 > reach * reach) continue;
              // it (from `below` under its floor to `above` over it) against this tube (from 1 under to tubeH over)
              if (py + above + COLONY.clear < Q.y - 1) continue;           // well below this tube
              const push = Q.y + tubeH + COLONY.clear - (py - below);        // down until this tube's top clears its bottom
              if (push > 0) raw[t] = Math.max(raw[t], this.extra[t] + push + 1.5);
            }
          }
        }
      }
      let any = false;
      for (let t = 0; t < n; t++) if (raw[t] > this.extra[t] + 0.01) { any = true; break; }
      if (!any) break;
      // ramp it in and out no steeper than `grade`, then round it off
      const e = new Float64Array(n);
      for (let t = 0; t < n; t++) e[t] = Math.max(raw[t], this.extra[t]);
      for (let t = 1; t < n; t++) e[t] = Math.max(e[t], e[t - 1] - grade);
      for (let t = n - 2; t >= 0; t--) e[t] = Math.max(e[t], e[t + 1] - grade);
      const r = 30, sm = new Float64Array(n);
      for (let t = 0; t < n; t++) { let a = 0, c = 0; for (let k = -r; k <= r; k++) { const j = Math.max(0, Math.min(n - 1, t + k)); a += e[j]; c++; } sm[t] = a / c; }
      for (let t = 0; t < n; t++) this.extra[t] = Math.max(sm[t], e[t] - 0.5);
      this.limitSlope();
    }
  }
  /**
   * No level climbs or drops steeper than COLONY.maxSlope along its own length (where the
   * course above drops faster, round a bridged helix say, the levels start down sooner and
   * run deeper): the levels' common height, the spine less the extra depth, is lowered to
   * its slope-limited lower envelope over the spine's run on the map.
   */
  private limitSlope() {
    const n = this.spine.n, H = new Float64Array(n), sp = this.spine, Q = this.tmp, g = this.spec.maxSlope ?? COLONY.maxSlope;
    // (over the spine's run on the map: a bridge across a helix can drop steeply in a short way)
    const run = new Float64Array(n), P = sp.P;
    for (let t = 1; t < n; t++) run[t] = Math.max(0.05, Math.hypot(P[t * 3] - P[t * 3 - 3], P[t * 3 + 2] - P[t * 3 - 1]));
    for (let t = 0; t < n; t++) H[t] = sp.at(t, Q).y - this.extra[t];
    for (let t = 1; t < n; t++) H[t] = Math.min(H[t], H[t - 1] + g * run[t]);
    for (let t = n - 2; t >= 0; t--) H[t] = Math.min(H[t], H[t + 1] + g * run[t + 1]);
    for (let t = 0; t < n; t++) this.extra[t] = Math.max(this.extra[t], sp.at(t, Q).y - H[t]);
  }

  // ---- the paths ----

  private sample(kind: GuidePath['kind'], meta: Omit<GuidePath, 'kind' | 'pts' | 'ups' | 'parS' | 'cum' | 'bank' | 'tube'>, step: number,
    at: (t: number, P: Vector3, Up: Vector3) => { bank: number; tube: number }): GuidePath {
    const pts: Vector3[] = [], ups: Vector3[] = [], parS: number[] = [], bank: number[] = [], tube: number[] = [], cum: number[] = [];
    for (let t = meta.t0; t <= meta.t1 + 1e-6; t += step) {
      const P = new Vector3(), Up = new Vector3();
      const r = at(Math.min(t, meta.t1), P, Up);
      if (pts.length) cum.push(cum[cum.length - 1] + P.distanceTo(pts[pts.length - 1])); else cum.push(0);
      pts.push(P); ups.push(Up.normalize()); parS.push(Math.min(t, meta.t1)); bank.push(r.bank); tube.push(r.tube);
    }
    unkink(pts, cum);
    return { kind, ...meta, pts, ups, parS, cum, bank, tube };
  }

  /** Like sample, but stepping along the spine's own length from main-course metres t0 for L m. */
  private sampleTau(kind: GuidePath['kind'], meta: Omit<GuidePath, 'kind' | 'pts' | 'ups' | 'parS' | 'cum' | 'bank' | 'tube' | 't1'>, L: number, step: number,
    at: (t: number, u: number, P: Vector3, Up: Vector3) => { bank: number; tube: number }): GuidePath {
    const pts: Vector3[] = [], ups: Vector3[] = [], parS: number[] = [], bank: number[] = [], tube: number[] = [], cum: number[] = [];
    const tau0 = this.spine.tauAt(meta.t0);
    for (let u = 0; u <= L + 1e-6; u += step) {
      const uu = Math.min(u, L), t = this.spine.tAtTau(tau0 + uu);
      const P = new Vector3(), Up = new Vector3();
      const r = at(t, uu, P, Up);
      if (pts.length) cum.push(cum[cum.length - 1] + P.distanceTo(pts[pts.length - 1])); else cum.push(0);
      pts.push(P); ups.push(Up.normalize()); parS.push(t); bank.push(r.bank); tube.push(r.tube);
    }
    unkink(pts, cum);
    return { kind, ...meta, t1: parS[parS.length - 1], pts, ups, parS, cum, bank, tube };
  }
  /** Spine metres between main-course metres a and b. */
  private span(a: number, b: number) { return this.spine.tauAt(b) - this.spine.tauAt(a); }
  /** Does [a, b] (main-course metres) touch a bridged stretch? */
  private bridged(a: number, b: number) { return this.bridges.some(([x, y]) => b > x && a < y); }

  private fa = mkFrame(); private fb = mkFrame();
  /** The plunge out of gutter `from` at t0 (u m in): its floor sags, then it blends down onto `target`. Returns the blend weight. */
  private plunge(from: number, t0: number, t: number, target: (f: FrameAt) => Vector3, P: Vector3, Up: Vector3) {
    const u = this.span(t0, t), A = this.frame(from, t, this.fa);
    const lipV = -COLONY.lip * ss(u / COLONY.lipLen), w = ss((u - 45) / (COLONY.dive - 45));
    const tgt = target(this.fb);
    P.copy(A.P).addScaledVector(A.U, lipV).multiplyScalar(1 - w).addScaledVector(tgt, w);
    Up.copy(A.U).multiplyScalar(1 - w).addScaledVector(this.fb.U, w);
    return { w, A };
  }

  /** Where a plunge out of gutter `from` at t0 stops cutting its floor (main-course metres). */
  private holeEnd(from: number, t0: number, path: GuidePath) {
    const top = tubeTop(COLONY.profile) + COLONY.profile.th, A = mkFrame(), d = new Vector3();
    for (let k = 0; k < path.pts.length; k++) {
      const t = path.parS[k];
      this.frame(from, t, A);
      if (d.copy(path.pts[k]).sub(A.P).dot(A.U) + top <= -0.3) return t;
    }
    return path.t1;
  }

  /** Level k all the way: in from its first sinkhole, then deep, to the end of the course. */
  levelPath(k: number): GuidePath {
    const l = this.levels[k - 1], t0 = l.tStart, t1 = this.main.length - 1;
    const p = this.sample('level', { id: l.id, name: l.name, level: k, from: k - 1, t0, t1, holeT: t0, side: 1, cap: l.cap }, 0.5, (t, P, Up) => {
      if (this.span(t0, t) < COLONY.dive) {
        const { w, A } = this.plunge(k - 1, t0, t, (f) => this.levelFrame(k, t, f).P, P, Up);
        return { bank: A.bank * (1 - w), tube: 1 };
      }
      const f = this.levelFrame(k, t, this.fb);
      P.copy(f.P); Up.copy(f.U);
      return { bank: 0, tube: 1 };
    });
    p.holeT = this.holeEnd(k - 1, t0, p);
    return p;
  }

  /** A sinkhole's chute from level `from` at t0 down into level from + 1, merging in from the side. */
  chutePath(sk: ColonySinkSpec & { t: number }): GuidePath {
    const k = sk.from + 1, t0 = sk.t, L = COLONY.dive + COLONY.settle + COLONY.merge, side = sk.side ?? 1;
    const cap = this.levels[k - 1].cap;
    const p = this.sampleTau('chute', { id: sk.id, name: sk.name, level: k, from: sk.from, t0, holeT: t0, side, cap }, L, 0.25, (t, u, P, Up) => {
      const off = side * COLONY.out * (1 - ss((u - (L - COLONY.merge)) / COLONY.merge));
      const { w, A } = this.plunge(sk.from, t0, t, (f) => { this.levelFrame(k, t, f); return f.P.addScaledVector(f.R, off); }, P, Up);
      return { bank: A.bank * (1 - w), tube: 1 };
    });
    p.holeT = this.holeEnd(sk.from, t0, p);
    return p;
  }

  /** A riser off level `from` at t0: out to its side, up, and in from the side to level from - 1. */
  riserPath(r: ColonyRiserSpec & { t: number }): GuidePath {
    const up = r.from - 1, t0 = r.t;
    const rise = COLONY.riseK * (this.levels[r.from - 1].depth - (up ? this.levels[up - 1].depth : 0));
    const L = COLONY.swing + rise + COLONY.merge;
    const cap = up ? this.levels[up - 1].cap : this.levels[0].cap;
    const B = mkFrame(), A = mkFrame(), a = new Vector3(), b = new Vector3();
    return this.sampleTau('riser', { id: r.id, name: r.name, level: up, from: r.from, t0, holeT: t0, side: r.side, cap }, L, 0.25, (t, u, P, Up) => {
      this.levelFrame(r.from, t, B); this.frame(up, t, A);
      const sB = r.side * COLONY.out * ss(u / COLONY.swing), sA = r.side * COLONY.out * (1 - ss((u - (L - COLONY.merge)) / COLONY.merge));
      const w = ss((u - COLONY.swing) / rise);
      a.copy(B.P).addScaledVector(B.R, sB); b.copy(A.P).addScaledVector(A.R, sA);
      P.copy(a).multiplyScalar(1 - w).addScaledVector(b, w);
      Up.copy(B.U).multiplyScalar(1 - w).addScaledVector(A.U, w);
      // into an open gutter it opens up as the main course's own walls do
      const tube = up === 0 && u > L - COLONY.merge * 0.6 ? (A.tube > 0.5 ? 1 : 0) : 1;
      return { bank: A.bank * w, tube };
    });
  }
}

/**
 * (v26.1) NO CORNERS. Where the course above turns tighter than a tube runs out from under it,
 * the tube's path (the course's, moved out and down) folds back and turns a corner in a metre or
 * two (its points, each a step of the course above, crowd together there). The
 * pipe's rings there cross each other, and the lining stood in the tube's own hollow, where the
 * ball rolled through it. Each corner is rounded off (the path averaged over a few metres
 * round it, a little wider each pass) until every bend has a radius of at least `minR`, leaving
 * the first and last `keep` metres exactly as they were (where the tube meets the gutters it
 * joins). Only the corners move; `cum` (the running length) is measured afresh.
 */
export function unkink(pts: Vector3[], cum: number[], minR = 7, keep = 14) {
  const n = pts.length;
  if (n < 24) return;
  const a = new Vector3(), b = new Vector3(), q = new Vector3();
  const at = (src: Vector3[], c: number[], s: number, out: Vector3) => {
    const L = c[c.length - 1];
    if (s <= 0) return out.copy(src[0]);
    if (s >= L) return out.copy(src[src.length - 1]);
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    return out.copy(src[lo]).lerp(src[hi], (s - c[lo]) / Math.max(1e-9, c[hi] - c[lo]));
  };
  // (only where the path turns back on itself: there its points, a step of the course above
  // apart, crowd into a few centimetres. A bend that's just tight is the course's own shape)
  const gaps = pts.slice(1).map((p, i) => p.distanceTo(pts[i])).sort((x, y) => x - y), typical = gaps[gaps.length >> 1];
  const crowd = new Uint8Array(n);
  for (let i = 4; i < n - 4; i++) if (cum[i + 4] - cum[i - 4] < 8 * typical * 0.4) for (let q = i - 24; q <= i + 24; q++) if (q >= 0 && q < n) crowd[q] = 1;
  for (let pass = 0; pass < 10; pass++) {
    const L = cum[n - 1], mark: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!crowd[i] || cum[i] < keep || cum[i] > L - keep) continue;
      at(pts, cum, cum[i] - 2, a); at(pts, cum, cum[i] + 2, b);
      a.sub(pts[i]).negate(); b.sub(pts[i]);
      const la = a.length(), lb = b.length();
      if (la < 0.5 || lb < 0.5) { mark.push(cum[i]); continue; }
      const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b) / (la * lb))));
      if (ang > 1e-4 && (la + lb) / 2 / ang < minR) mark.push(cum[i]);
    }
    if (!mark.length) return;
    const h = 3 + 1.5 * pass, src = pts.map((p) => p.clone()), c0 = cum.slice();
    let m = 0;
    for (let i = 0; i < n; i++) {
      const s = c0[i];
      if (s < keep || s > L - keep) continue;
      while (m < mark.length - 1 && mark[m] < s - 2 * h) m++;
      if (Math.abs(mark[m] - s) > 2 * h) continue;
      // (the averaging window narrows to nothing at the kept ends, so they don't move)
      const w = Math.min(h, s - keep + 1, L - keep + 1 - s);
      if (w <= 0.25) continue;
      let sw = 0; pts[i].set(0, 0, 0);
      for (let u = -w; u <= w + 1e-6; u += 0.25) { const f = w + 0.25 - Math.abs(u); pts[i].addScaledVector(at(src, c0, s + u, q), f); sw += f; }
      pts[i].multiplyScalar(1 / sw);
    }
    cum[0] = 0;
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + pts[i].distanceTo(pts[i - 1]);
  }
}
