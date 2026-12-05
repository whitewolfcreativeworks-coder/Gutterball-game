import { Vector3 } from 'three';
import type { Track } from '../track/track';

/**
 * ORBS (v20): the game in the gutter.
 *
 * (Founder, 2026-12-04: "we have to turn this into a fun playable game ...
 * there has to be some sort of element that makes it more fun, perhaps like
 * there's little orbs that you have to try to collect along the way and stay
 * on track.")
 *
 * Strings of glowing orbs mark a racing line down every open stretch of
 * gutter. The line rides high on the outside of turns (where a fast ball
 * wants to be anyway), and on the straights it moves from lane to lane across
 * the wide floor and up onto the curve of the walls, so following it is a
 * matter of tilting and carving, never a twitch: the line never moves across
 * faster than ORBS.maxRate metres per metre travelled.
 *
 *  - STREAK: catch orbs back to back and the multiplier climbs (x2 after 5,
 *    x3 after 10 ... x5). Miss one and it starts again.
 *  - FLOW: every orb fills the flow meter (faster on a big multiplier). Full,
 *    you hit FLOW: a few seconds of extra top speed, the orbs pull in from
 *    further away, the fractals go wild and the sound swells. Orbs caught in
 *    FLOW keep it going a little longer. It's a reward: nothing is taken away.
 *
 * Everything here is rendering-agnostic (the Run drives it, tests can too).
 * The orbs are laid once per gutter when the course is built; which ones are
 * taken is per run.
 */
export const ORBS = {
  /** Metres between orbs in a string (the ball runs 50-120 m/s: ~6-12 orbs a second). */
  spacing: 10,
  /** Orbs per string (it varies between these). */
  perMin: 5, perMax: 9,
  /** Clear gutter between strings, metres. */
  gapMin: 40, gapMax: 90,
  /** Caught when the ball's centre passes within this of an orb's centre (m). */
  catchR: 2.6,
  /** ...and in FLOW (the orbs pull in from further). */
  flowCatchR: 4,
  /** Fastest the line moves across the gutter: metres sideways per metre along (at 70 m/s, ~3 m/s). */
  maxRate: 0.045,
  /** The speed the line is drawn for: on a turn the orbs sit where a ball going this fast rides up the outside wall. */
  lineSpeed: 60,
  /** ...but never higher round the wall than this (radians; a firm tilt can sit the ball here at any speed). */
  maxPhi: 1.2,
  /**
   * No orbs where the line is higher than this (the ball's centre, m above the
   * floor): up on the curve of the wall a tilt still moves the ball round it,
   * but up the straight wall above, how high you ride is down to how you came in.
   */
  maxY: 6.5,
  /** Orbs per multiplier step, and the top multiplier. */
  multEvery: 5, multMax: 5,
  /** Points per orb (times the multiplier). */
  points: 10,
  /**
   * Flow meter per orb at x1 (more on a bigger multiplier: see flowFill()).
   * About 100 orbs at x1, 33 at x5: a clean run hits FLOW 3-4 times a course.
   */
  flowBase: 0.01,
  /** FLOW: seconds, a little more per orb caught in it (a string keeps it going, gaps wear it down), the most it can reach. */
  flowSeconds: 4, flowExtend: 0.06, flowMaxSeconds: 6,
  /** No orbs in the first / last metres of a gutter. */
  startAfter: 45, endBefore: 85,
  /** Star for orbs: catch at least this share of the orbs on your route. */
  starShare: 0.9,
};

/** Meter fill for one orb at this multiplier. */
export function flowFill(mult: number) { return ORBS.flowBase * (1 + 0.5 * (mult - 1)); }

/**
 * Where the ball's centre is when it rolls at surface position q across the
 * gutter (q: signed distance along the cross-section from the floor centre;
 * the floor is |q| <= a, then the fillet curving up into the wall).
 */
export function ballCentreAt(q: number, a: number, rc: number, r: number, out: { x: number; y: number }) {
  const sg = q < 0 ? -1 : 1, aq = Math.abs(q);
  if (aq <= a) { out.x = q; out.y = r; return out; }
  const phi = Math.min(Math.PI / 2, (aq - a) / rc);
  out.x = sg * (a + (rc - r) * Math.sin(phi));
  out.y = rc - (rc - r) * Math.cos(phi);
  if (aq > a + rc * Math.PI / 2) out.y += aq - a - rc * Math.PI / 2; // up the straight wall
  return out;
}

const hash = (i: number, seed: number) => { const v = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453; return v - Math.floor(v); };

/** The orbs of one gutter. */
export class OrbTrail {
  readonly n: number;
  /** Arc length, local x and y (the ball's centre), and world position of each orb. */
  readonly s: Float32Array;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly pos: Float32Array;
  /** Which string each orb belongs to. */
  readonly string: Uint16Array;
  readonly strings: number;
  /** The line itself, per track sample (ball-centre x and y): what the strings sit on. */
  readonly lineX: Float32Array;
  readonly lineY: Float32Array;
  /** Per track sample: 1 where the line is the turn's own (let the ball ride), 0 where you steer to it. */
  readonly free: Uint8Array;
  readonly ds: number;
  /** Per run: taken (1), passed without taking (missed: 1). */
  readonly taken: Uint8Array;
  readonly missed: Uint8Array;
  /** The first orb not yet resolved (taken or missed) in order along the gutter. */
  next = 0;
  constructor(s: number[], x: number[], y: number[], pos: number[], str: number[], lineX: Float32Array, lineY: Float32Array, free: Uint8Array, ds: number) {
    this.n = s.length;
    this.s = Float32Array.from(s); this.x = Float32Array.from(x); this.y = Float32Array.from(y);
    this.pos = Float32Array.from(pos); this.string = Uint16Array.from(str);
    this.strings = str.length ? str[str.length - 1] + 1 : 0;
    this.lineX = lineX; this.lineY = lineY; this.free = free; this.ds = ds;
    this.taken = new Uint8Array(this.n); this.missed = new Uint8Array(this.n);
  }
  reset() { this.taken.fill(0); this.missed.fill(0); this.next = 0; }
  /** The line's x at arc length s (interpolated). */
  lineXAt(s: number) {
    const f = Math.max(0, Math.min(this.lineX.length - 1.001, s / this.ds)), i = Math.floor(f), u = f - i;
    return this.lineX[i] + (this.lineX[i + 1] - this.lineX[i]) * u;
  }
  lineYAt(s: number) {
    const f = Math.max(0, Math.min(this.lineY.length - 1.001, s / this.ds)), i = Math.floor(f), u = f - i;
    return this.lineY[i] + (this.lineY[i + 1] - this.lineY[i]) * u;
  }
  isFree(s: number) { return this.free[Math.max(0, Math.min(this.free.length - 1, Math.round(s / this.ds)))] === 1; }
  /** First orb at or past arc length s. */
  firstFrom(s: number) {
    let lo = 0, hi = this.n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.s[m] < s) lo = m + 1; else hi = m; }
    return lo;
  }
  /** The next orb still to catch ahead of s (index), or -1. */
  aheadOf(s: number, within = 1e9) {
    for (let k = Math.max(this.next, this.firstFrom(s - 1)); k < this.n && this.s[k] < s + within; k++) if (!this.taken[k] && !this.missed[k]) return k;
    return -1;
  }
}

/**
 * A line recorded from a reference ride (tools/orb-lines.test.ts): per track
 * sample, where the ball's centre went (x, y), whether that was a turn it was
 * left to ride on its own (free), and where it wasn't rolling on the gutter
 * (off: in the air, or never reached), where no orb goes.
 */
export interface RecordedLine { x: Float32Array; y: Float32Array; free: Uint8Array; off: Uint8Array }

/**
 * Lay the orbs on one gutter. `exclude`: stretches (arc length) to leave
 * clear, where gutters split and merge. `seed` varies the lanes per gutter.
 * `rec`: the recorded racing line, if there is one; otherwise the line is
 * worked out from the gutter's shape (lanes on the straights, the outside of
 * the turns at lineSpeed), which is also what the reference ride steers by.
 */
export function layOrbs(tr: Track, exclude: [number, number][] = [], seed = 1, radius = 1.15, rec: RecordedLine | null = null): OrbTrail {
  const n = tr.n, ds = tr.ds, P = tr.profile;
  const T = tr.T, R = tr.R;
  // ---- where orbs may go: ordinary open gutter ----
  const ok = new Uint8Array(n);
  const near = (m: number) => Math.round(m / ds);
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    if (s < ORBS.startAfter || s > tr.length - ORBS.endBefore) continue;
    // (worked out from the gutter's shape, only ordinary open gutter; a recorded line also
    // runs through the pipes, up the chain lifts and round the bowls, wherever the ball rolled)
    if (!rec && (tr.tubeK[i] > 0.02 || tr.lift[i] > 0)) continue;
    if (!rec && Math.abs(tr.widen[i] - tr.openWidenAt(i)) > 0.03) continue; // (a designed bowl or funnel)
    ok[i] = 1;
  }
  // nothing within 14 m of a gap, a loop or an inversion (or, with no recorded line, steep or
  // steeply banked gutter); nor near obstacles; nor in a split or merge
  const clear = (from: number, to: number) => { for (let i = Math.max(0, from); i <= Math.min(n - 1, to); i++) ok[i] = 0; };
  for (let i = 0; i < n; i++) {
    if (tr.gap[i]) clear(i - near(60), i + near(14)); // (line up for the jump in peace)
    if (tr.U[i * 3 + 1] < (rec ? 0.3 : 0.85)) clear(i - near(14), i + near(14));
    if (rec && rec.off[i]) clear(i - near(8), i + near(8));
  }
  for (const o of tr.obstacles) clear(near(o.s - 12), near(o.s + 12));
  for (const [a, b] of exclude) clear(near(a - 15), near(b + 15));

  // ---- the line (surface position q across the gutter, per sample) ----
  // Where a ball at lineSpeed settles across the gutter: the heavy cross-gravity
  // (the game's 2.2 g across the gutter) minus the turn's centripetal pull, seen in
  // the gutter's own frame. On a banked turn they balance near the middle; on a
  // flat one the ball rides up the outside wall. phi: its angle round the wall.
  const U = tr.U;
  const kap = new Float32Array(n);  // signed angle round the wall (+ = right wall)
  const kk = near(8), v2 = ORBS.lineSpeed * ORBS.lineSpeed, cross = 2.2;
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - kk), i1 = Math.min(n - 1, i + kk);
    const L = (i1 - i0) * ds || 1;
    const kx = (T[i1 * 3] - T[i0 * 3]) / L, ky = (T[i1 * 3 + 1] - T[i0 * 3 + 1]) / L, kz = (T[i1 * 3 + 2] - T[i0 * 3 + 2]) / L;
    const tY = T[i * 3 + 1];
    // gravity with its along-track part taken out, made heavy; minus v^2 x curvature
    const gx = -(-9.81 * tY) * T[i * 3] * cross - v2 * kx;
    const gy = (-9.81 - (-9.81 * tY) * tY) * cross - v2 * ky;
    const gz = -(-9.81 * tY) * T[i * 3 + 2] * cross - v2 * kz;
    const gR = gx * R[i * 3] + gy * R[i * 3 + 1] + gz * R[i * 3 + 2];
    const gU = gx * U[i * 3] + gy * U[i * 3 + 1] + gz * U[i * 3 + 2];
    kap[i] = gU < 0 ? Math.atan2(gR, -gU) : 0;
  }
  const smooth = (src: Float32Array, win: number) => {
    const out = new Float32Array(n), w = near(win);
    let acc = 0, cnt = 0;
    for (let i = -w; i < n + w; i++) {
      const add = i + w, rem = i - w - 1;
      if (add >= 0 && add < n) { acc += src[add]; cnt++; }
      if (rem >= 0 && rem < n) { acc -= src[rem]; cnt--; }
      if (i >= 0 && i < n) out[i] = acc / Math.max(1, cnt);
    }
    return out;
  };
  const kapS = smooth(kap, 10);
  const lane = lanePlan(n, ds, seed);
  let q = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = P.a * tr.widen[i];
    const ph = Math.min(ORBS.maxPhi, Math.abs(kapS[i]));
    const turnQ = Math.sign(kapS[i]) * (a + P.rc * ph); // where the turn carries the ball
    // (a gentle lean is no turn: a tilt holds any lane there; from ~10 degrees the turn takes over)
    const w0 = Math.max(0, Math.min(1, (ph - 0.14) / 0.2));
    const w = w0 * w0 * (3 - 2 * w0);
    // (in a pipe or a bowl the line drifts home to the middle)
    const home = ok[i] ? 1 : 0.0;
    q[i] = home * (lane[i] * a * (1 - w) + turnQ * w);
  }
  q = smooth(smooth(q, 12), 12);
  // never faster across than maxRate: limit forwards, then backwards
  const r = ORBS.maxRate * ds;
  for (let i = 1; i < n; i++) q[i] = Math.max(q[i - 1] - r, Math.min(q[i - 1] + r, q[i]));
  for (let i = n - 2; i >= 0; i--) q[i] = Math.max(q[i + 1] - r, Math.min(q[i + 1] + r, q[i]));
  let lineX: Float32Array = new Float32Array(n), lineY: Float32Array = new Float32Array(n);
  let free: Uint8Array = new Uint8Array(n);
  const c = { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    const a = P.a * tr.widen[i];
    ballCentreAt(q[i], a, P.rc, radius, c);
    lineX[i] = c.x; lineY[i] = c.y;
    free[i] = Math.min(ORBS.maxPhi, Math.abs(kapS[i])) > 0.24 && ok[i] ? 1 : 0;
  }
  if (rec) {
    lineX = rec.x; lineY = rec.y; free = rec.free;
    // (and never up at the very lip of a wall)
    for (let i = 0; i < n; i++) { const w = lineX[i] < 0 ? tr.wallL[i] : tr.wallR[i]; if (lineY[i] > w - 0.4) ok[i] = 0; }
  }
  for (let i = 0; i < n; i++) if (lineY[i] > ORBS.maxY) ok[i] = 0;

  // ---- strings of orbs on the line, with clear gutter between ----
  const S: number[] = [], X: number[] = [], Y: number[] = [], W: number[] = [], G: number[] = [];
  const Pv = new Vector3(), Tv = new Vector3(), Uv = new Vector3(), Rv = new Vector3();
  let s = ORBS.startAfter, g = 0;
  while (s < tr.length - ORBS.endBefore) {
    const count = ORBS.perMin + Math.floor(hash(g * 3 + 17, seed) * (ORBS.perMax - ORBS.perMin + 1));
    const span = (count - 1) * ORBS.spacing;
    let fits = true;
    for (let q2 = s; q2 <= s + span + 1e-6 && fits; q2 += ds) if (!ok[Math.min(n - 1, near(q2))]) fits = false;
    if (!fits) { s += 5; continue; }
    for (let j = 0; j < count; j++) {
      const sj = s + j * ORBS.spacing, i = Math.min(n - 1, near(sj));
      const x = lineX[i], y = lineY[i];
      tr.frameAtS(sj, Pv, Tv, Uv, Rv);
      Pv.addScaledVector(Rv, x).addScaledVector(Uv, y);
      S.push(sj); X.push(x); Y.push(y); W.push(Pv.x, Pv.y, Pv.z); G.push(g);
    }
    g++;
    s += span + ORBS.gapMin + hash(g * 5 + 29, seed) * (ORBS.gapMax - ORBS.gapMin);
  }
  return new OrbTrail(S, X, Y, W, G, lineX, lineY, free, ds);
}

/**
 * The lane plan for the straights, per sample (a share of the floor's
 * half-width, signed): a new lane every 110-190 m, always a real move from the
 * last, never the dead centre (a lane is somewhere you have to steer to).
 */
export function lanePlan(n: number, ds: number, seed: number): Float32Array {
  const LANES = [-1.3, -1, -0.7, 0.7, 1, 1.3];
  const lane = new Float32Array(n);
  let i = 0, k = 0, prev = 0;
  while (i < n) {
    const len = Math.round((110 + 80 * hash(k + 101, seed)) / ds);
    let pick = LANES[Math.floor(hash(k + 7, seed) * LANES.length)];
    for (let t = 0; t < 6 && Math.abs(pick - prev) < 0.5; t++) pick = LANES[Math.floor(hash(k * 13 + t + 3, seed) * LANES.length)];
    for (let j = i; j < Math.min(n, i + len); j++) lane[j] = pick;
    prev = pick; i += len; k++;
  }
  return lane;
}

/** What one run has done with the orbs. */
export class OrbScore {
  caught = 0;
  missed = 0;
  streak = 0;
  bestStreak = 0;
  mult = 1;
  points = 0;
  /** 0..1 */
  meter = 0;
  flows = 0;
  reset() { this.caught = 0; this.missed = 0; this.streak = 0; this.bestStreak = 0; this.mult = 1; this.points = 0; this.meter = 0; this.flows = 0; }
  /** Share of the orbs you've reached that you caught (0..1); 1 before any. */
  get share() { const t = this.caught + this.missed; return t ? this.caught / t : 1; }
}
