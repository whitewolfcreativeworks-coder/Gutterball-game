import { Quaternion, Vector3 } from 'three';
import { DEFAULT_PROFILE, GutterProfile, shellSDF, channelDepth } from './profile';
import { layOrbs, type OrbTrail } from '../game/orbs';
import { recordedLine } from '../game/orbLines';

/**
 * Game-wide switches. (v20, founder 2026-12-04: "get rid of the obstacles for
 * now until they make more sense" ... "widen out the gutter, having more room to
 * traverse back and forth is more fun".) Flip obstacles back on to bring every
 * course's blocks, posts, sliders and their trigger pads back; tests that are
 * about obstacles switch them on for themselves. `orbs`: the strings of orbs
 * to catch along the racing line (game/orbs.ts).
 */
export const GAME = { obstacles: false, openWiden: 6.0 / 2.8, orbs: true, recordedOrbLines: true };

/**
 * Track construction by "turtle" integration.
 *
 * The centreline is integrated from heading (yaw about world up), pitch
 * (about the local right axis) and bank (roll about the forward axis). Every
 * angle is eased with smootherstep inside its segment, so curvature and bank
 * rate are continuous at segment boundaries — no kinks, no snag points.
 *
 * Because orientation is built from stored angles rather than re-derived from
 * vectors, frames never accumulate twist, and pitching through 360 degrees
 * produces a correct inverted loop.
 *
 * Local frame per sample:  T = forward, U = gutter "up" (floor normal),
 * R = right.  Coordinates: Three.js, world +Y up, default forward = -Z.
 */

export interface Segment {
  len: number;
  yaw?: number;       // total heading change in degrees (+ = left)
  pitch?: number;     // pitch at end of segment, degrees (- = downhill)
  bank?: number;      // bank at end of segment, degrees (+ = tilt toward left)
  loop?: boolean;     // add a full 360-degree pitch rotation through the segment
  roll?: number;      // add whole 360-degree rolls around the path (heartline/inline roll; + = to the left)
  shift?: number;     // lateral offset applied smoothly across segment (metres, + = right)
  tunnel?: boolean;   // closed roof
  gap?: boolean;      // no gutter here (must be jumped)
  openSky?: boolean;  // containment walls stop above the rim (fly-off-course zone)
  tube?: boolean;     // the walls curl over and close into a full pipe
  lift?: number;      // chain lift: carries the ball uphill at this speed (m/s)
  wall?: { L?: number; R?: number }; // extra wall height (m) on each side here (vert walls)
  widen?: number;     // the floor widens by this factor (funnel bowls; eased in and out)
  exact?: boolean;    // keep this segment exactly as written (solved geometry): no flow limits
  steep?: boolean;    // a deliberate plunge (lift-hill drops) may go past the normal steepness limit
  warp?: number;      // top speed the tube's air current pushes you to here (m/s; default: full warp)
  /**
   * Fractal motion for this section (visual only):
   *  flow  +1 = streams WITH you at your speed (feels locked to the ball),
   *        -1 = streams AGAINST you (rushes toward you), 0 = none;
   *  pulse 0..1 push-pull breathing (the pattern zooms in and out);
   *  twist  spin around the gutter (+/- direction, ~1 = moderate).
   */
  fx?: { flow?: number; pulse?: number; twist?: number };
  label?: string;
}

export interface ObstacleSpec {
  at?: string;        // optional segment label; s is then relative to that segment's start
  s: number;          // arc length of centre
  x: number;          // lateral centre
  y?: number;         // bottom height above floor (default 0)
  ls: number;         // length along track
  w: number;          // width
  h: number;          // height
  kind?: 'block' | 'barrier' | 'gate' | 'post';
  /** Moving obstacle: slides side to side, x = x0 + amp * sin(2π t / period + phase). */
  move?: { amp: number; period: number; phase?: number };
}

/**
 * A trigger pad: a glowing panel high on one wall. Roll over it and the
 * obstacles in the stretch just after it turn into holograms, which you can
 * roll straight through for a speed boost. The pad itself has no physical
 * effect (no bump, no drag), just a sound.
 */
export interface TriggerPad {
  s: number;          // arc length of the pad's centre
  side: 1 | -1;       // +1 right wall, -1 left wall
  y: number;          // centre height above the floor (on the vertical part of the wall)
  len: number;        // length along the course
  tall: number;       // height up the wall
  obs: number[];      // indices of the obstacles it turns into holograms
}

/**
 * THE SAFETY NET: a wide, shallow, glowing net strung under the course. Fall
 * off the gutter and you land in it; a tractor beam then lifts you back up
 * over the rim into the gutter and the run carries on. It sits NET_DEPTH
 * below the floor (closer above low ground), wherever the course runs
 * fairly level and open below (not in loops, rolls, tight spirals, or where
 * another part of the course passes underneath).
 */
export const NET = { half: 24, depth: 10, curve: 0.005, lip: 2.5 };

/** A hint shown as you pass. `obstacle`: about an obstacle, so not shown while they're off (GAME.obstacles). */
export interface HintSpec { at?: string; s: number; text: string; obstacle?: boolean; }

export interface CourseLayout {
  id: string;
  name: string;
  segments: Segment[];
  obstacles: ObstacleSpec[];
  hints: HintSpec[];
  checkpointEvery?: number;
  profile?: GutterProfile;
  startPos?: [number, number, number];
  /** Starting heading/pitch/bank in degrees (branches inherit these from their fork). */
  startAngles?: [number, number, number];
  /** Open ends have no end wall (branches you jump into / drop out of). */
  openStart?: boolean;
  openEnd?: boolean;
  /** Signs over the track (fork arches): label text at a segment-relative position. */
  signs?: { at: string; s: number; text: string }[];
  /** This gutter ends at its own finish line (the main course, and alternate routes). */
  finishLine?: boolean;
  /** Alternative routes that leave this course (and rejoin it, or run to their own finish). */
  branches?: BranchSpec[];
  /** (v21) Pitfalls on this gutter: jump the break, or drop to the route below. */
  pits?: PitSpec[];
  /** (v21) Top speed on this gutter, m/s (a lower level's slow current); none by default. */
  speedCap?: number;
  /** (v21) A lower route built by following another gutter's path (made by the Course from a PitSpec). */
  follow?: FollowSpec;
}

/**
 * PITFALLS (v21). Founder, 2026-12-04/05: "having the new tube drop out from
 * underneath you, like in a pit ... to avoid that you've got to jump up over
 * it. Otherwise you fall, you go down in the down tunnel ... There needs to be
 * many more pitfalls ... you fall down the tube to the lower levels if you
 * don't do good."
 *
 * A pit is a break in the gutter, `len` metres long, whose far side carries on
 * `rise` metres higher (a smooth bump that comes back down after, so the rest
 * of the course doesn't move): you have to JUMP to make it across. Miss and you
 * drop into the LOWER ROUTE waiting `drop` metres below: an open catch gutter
 * straight under the pit, which swings out to one side and closes into a pipe,
 * climbs back up beside the course and merges in from the side `span` metres
 * further on. It follows the course above it, so it always closes exactly. A
 * lower level runs a slow current (`cap` m/s): easier, and a real loss of time.
 * Pits on a lower route drop you to the level below that.
 */
export interface PitSpec {
  /** The lower route's id and name ("The Underburrow"). */
  id: string;
  name: string;
  /** Where the break starts on this gutter (segment label + metres). */
  at: string;
  s: number;
  /** Break length (m), how much higher its far side is (m), how far below the lower route runs (m). */
  len?: number;
  rise?: number;
  drop?: number;
  /** The side the lower route swings out to (+1 right, -1 left). */
  side?: 1 | -1;
  /** Metres along this gutter from the pit to where the lower route has merged back in. */
  span?: number;
  /** The lower route's top speed (m/s). */
  cap?: number;
  /** Pits on the lower route: down a further level. */
  pits?: PitSpec[];
}
export const PIT = {
  /** The break's length: in a pipe, and in an open gutter (shorter: the lid caps a jump's height there). */
  lenTube: 45, lenOpen: 35,
  /** How much higher the far side is, in a pipe and in an open gutter. */
  riseTube: 2.5, riseOpen: 1.4,
  /** Over an open pit (and the 40 m before it) the lid stands this much higher, so a jump has its full arc. */
  lidLift: 1.5,
  drop: 11, span: 400, cap: 48,
  /**
   * The lower route runs straight under the gutter above (in its frame: banked with
   * it, `drop` below it), then at the end swings out to the side (`swing` m, `out` m
   * across), climbs to the same level (`climb` m) and comes back in from the side
   * (`merge` m), sharing the hollow for the last `junction` m.
   */
  swing: 100, out: 22, climb: 80, merge: 120, junction: 80,
};
/** Where a lower route `L` m long starts climbing back up (m along its parent): the start of its tail. */
export const climbFrom = (L: number) => L - PIT.merge - PIT.climb;
/** ...and where it starts swinging out to the side (the climb begins 60% of the way out). */
const swingFrom = (L: number) => climbFrom(L) - PIT.swing * 0.6;

/** How a lower route follows its parent gutter (made by the Course from a PitSpec). */
export interface FollowSpec {
  parent: Track;
  /** Parent arc length where it starts (just before the pit) and how far along the parent it runs. */
  s0: number;
  span: number;
  drop: number;
  side: 1 | -1;
  /** Pits on this lower route, at metres along the PARENT from s0 (resolved by the Course). */
  pits: { t: number; len: number; rise: number }[];
}

/** A lower route's path, finely sampled (see Track.buildFollow). */
export interface FollowPath { pts: Vector3[]; parS: number[]; cum: number[]; off: (t: number) => [number, number]; }
export function followPath(f: FollowSpec): FollowPath {
  const ss = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * v * (v * (v * 6 - 15) + 10); };
  const L = f.span, out = PIT.out * f.side, s0 = swingFrom(L), c0 = climbFrom(L), m0 = L - PIT.merge;
  // the offset (dx across, dy up, in the parent's own banked frame) at t metres along the parent from s0
  const off = (t: number): [number, number] => {
    const dx = out * ss((t - s0) / PIT.swing) * (1 - ss((t - m0) / PIT.merge));
    let dy = -f.drop * (1 - ss((t - c0) / PIT.climb));
    for (const p of f.pits) dy += p.rise * pitBump(t - p.t, p.len);
    return [dx, dy];
  };
  const pts: Vector3[] = [], parS: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  // the parent's own pit bumps are smoothed out of the lower route (a level, easy run under them)
  const bumps = f.parent.pitsAt.filter((p) => p.s0 + p.len + 100 > f.s0 && p.s0 < f.s0 + L);
  for (let t = 0; t <= L + 1e-6; t += 0.25) {
    f.parent.frameAtS(f.s0 + t, P, T, U, R);
    let [dx, dy] = off(t);
    for (const b of bumps) dy -= b.rise * pitBump(f.s0 + t - b.s0, b.len);
    // (rigid in the parent's frame, bank and all: the two cross-sections never overlap,
    // however the gutter above banks and twists; the swing out and the climb back up are
    // set on a level stretch, so a sideways offset doesn't tip the route up or down)
    pts.push(P.clone().addScaledVector(R, dx).addScaledVector(U, dy));
    parS.push(t);
  }
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + pts[k].distanceTo(pts[k - 1]));
  return { pts, parS, cum, off };
}

/** The smooth bump a pit puts in its gutter: 0 before, rising to 1 across the break, back to 0 over the next 100 m. */
export function pitBump(x: number, len: number): number {
  const ss = (u: number) => { const v = Math.max(0, Math.min(1, u)); return v * v * v * (v * (v * 6 - 15) + 10); };
  if (x <= 0) return 0;
  if (x < len) return ss(x / len);
  return 1 - ss((x - len) / 100);
}

/** A branch gutter that starts near a point on the main course, offset in that point's frame. */
export interface BranchSpec {
  id: string;
  name: string;
  at: string;               // segment label on the parent course
  /** Parent route (branch id) this one forks from; default: the main course. */
  from?: string;
  /** An alternate ROUTE: never rejoins, runs all the way to its own finish line. */
  toFinish?: boolean;
  s: number;                // offset from that segment's start
  offset: [number, number]; // [right, up] metres from the main floor centre
  /** Extra pitch (degrees) at the branch start relative to the main course. */
  pitchOffset?: number;
  /** Extra heading (degrees, + = left) at the branch start relative to the main course. */
  yawOffset?: number;
  /** Start pitch / bank in world terms (degrees), instead of the main course's at the fork (sky lines aim along a flight). */
  startPitch?: number;
  startBank?: number;
  /** Only the far end merges as a Y-junction (a sky line you fly into has no fork). */
  mergeOnly?: boolean;
  segments: Segment[];
  obstacles?: ObstacleSpec[];
  hints?: HintSpec[];
  /**
   * Y-junction length (metres). At a joined end the branch and the main course
   * share one hollow for this distance, so you can roll from one into the other
   * (a tube that splits in two, or two tubes that merge back into one).
   */
  junction?: number | 'auto';
  /** Snap the branch's end onto this main-course point: the branch merges back in. */
  rejoin?: { at: string; s: number } | 'auto';
}

/** A stretch where two tracks share their hollow (free space is the union of both). */
export interface Junction { a: number; b: number; aS: [number, number]; bS: [number, number]; }

export interface Obstacle extends ObstacleSpec { y: number; kind: 'block' | 'barrier' | 'gate' | 'post'; }

export class Track {
  readonly ds = 0.5;
  readonly n: number;
  readonly length: number;
  readonly profile: GutterProfile;
  // Packed per-sample data
  readonly P: Float64Array; // positions
  readonly T: Float64Array; // forward
  readonly U: Float64Array; // up
  readonly R: Float64Array; // right
  readonly tunnel: Uint8Array;
  /** yaw, pitch, bank in degrees per sample (lets branches inherit orientation). */
  readonly angles: Float64Array;
  readonly gap: Uint8Array;
  readonly openSky: Uint8Array;
  /** 0 = open gutter .. 1 = closed tube, eased over ~24 m at each end. */
  readonly tubeK: Float32Array;
  /** Per-sample tube current top speed (0 = default warp). */
  readonly warpCap: Float32Array;
  /** Per-sample chain-lift speed (0 = none). */
  readonly lift: Float32Array;
  /** Wall height (m above the floor) on the left and right, per sample: raised on the outside of corners. */
  readonly wallL: Float32Array;
  /** Explicit extra wall height per sample (from Segment.wall). */
  private wallXL: Float32Array; private wallXR: Float32Array;
  /** Floor-width factor per sample (1 = the standard gutter). */
  readonly widen: Float32Array;
  /** The widths the course was designed with (funnel bowls), before the game's wider open gutter. */
  private baseWiden!: Float32Array;
  /** 0 = the full wide open gutter .. 1 = back to the designed width (in and approaching pipes, splits and merges). */
  private narrowK!: Float32Array;
  readonly wallR: Float32Array;
  /** Per-sample fractal motion [flow, pulse, twist], smoothed between sections. */
  readonly fxMode: Float32Array;
  readonly obstacles: Obstacle[];
  /** Trigger pads, and per-obstacle hologram state (1 = hologram; holoUsed: its boost has been taken). */
  readonly pads: TriggerPad[] = [];
  readonly padHit: Uint8Array;
  readonly ghost: Uint8Array;
  readonly holoUsed: Uint8Array;
  /** Safety net: 1 where there is one; its height (local y, negative) under the floor. */
  readonly netOn: Uint8Array;
  readonly netY: Float32Array;
  readonly hints: HintSpec[];
  readonly checkpoints: number[];
  readonly segmentStarts: { s: number; label?: string }[] = [];
  readonly layout: CourseLayout;
  /** (v20) The orbs to catch on this gutter (laid by its Course; null for a bare Track). */
  orbs: OrbTrail | null = null;
  /** (v21) The pitfalls on this gutter: where each break starts (m), how long it is, how much higher its far side. */
  readonly pitsAt: { s0: number; len: number; rise: number }[] = [];

  constructor(layout: CourseLayout) {
    this.layout = { ...layout, segments: applyFlowLimits(layout.segments) };
    layout = this.layout;
    this.profile = layout.profile ?? DEFAULT_PROFILE;
    const fp = layout.follow ? followPath(layout.follow) : null;
    const total = fp ? fp.cum[fp.cum.length - 1] : layout.segments.reduce((a, s) => a + s.len, 0);
    this.n = Math.floor(total / this.ds) + 1;
    this.length = (this.n - 1) * this.ds;
    this.P = new Float64Array(this.n * 3);
    this.T = new Float64Array(this.n * 3);
    this.U = new Float64Array(this.n * 3);
    this.R = new Float64Array(this.n * 3);
    this.tunnel = new Uint8Array(this.n);
    this.angles = new Float64Array(this.n * 3);
    this.gap = new Uint8Array(this.n);
    this.openSky = new Uint8Array(this.n);
    this.fxMode = new Float32Array(this.n * 3);
    this.tubeK = new Float32Array(this.n);
    this.warpCap = new Float32Array(this.n);
    this.lift = new Float32Array(this.n);
    this.wallXL = new Float32Array(this.n); this.wallXR = new Float32Array(this.n);
    this.widen = new Float32Array(this.n).fill(1);
    if (fp && layout.follow) this.buildFollow(layout.follow, fp); else this.build();
    {
      // the walls curl closed gradually: box filter (+-12 m), then ease
      const src = this.tubeK.slice();
      const win = 24;
      for (let i = 0; i < this.n; i++) {
        let a = 0, w = 0;
        for (let j = i - win; j <= i + win; j++) { a += src[Math.max(0, Math.min(this.n - 1, j))]; w++; }
        const k = a / w;
        this.tubeK[i] = k < 0.002 ? 0 : k > 0.998 ? 1 : k * k * (3 - 2 * k);
      }
    }
    this.wallL = new Float32Array(this.n).fill(this.profile.H);
    this.wallR = new Float32Array(this.n).fill(this.profile.H);
    // ease the floor width in and out over ~30 m
    {
      const src = this.widen.slice(), win = Math.round(15 / this.ds);
      for (let i = 0; i < this.n; i++) {
        let a = 0, c = 0;
        for (let j = Math.max(0, i - win); j <= Math.min(this.n - 1, i + win); j++) { a += src[j]; c++; }
        this.widen[i] = a / c;
      }
    }
    this.baseWiden = this.widen.slice();
    this.applyGameWidth();
    this.raiseCornerWalls();
    // blend fractal motion across ~16 m so sections morph into each other
    {
      const src = this.fxMode.slice();
      const win = 16;
      for (let i = 0; i < this.n; i++) {
        let a = 0, b = 0, c = 0, w = 0;
        for (let j = Math.max(0, i - win); j <= Math.min(this.n - 1, i + win); j++) { a += src[j * 3]; b += src[j * 3 + 1]; c += src[j * 3 + 2]; w++; }
        this.fxMode[i * 3] = a / w; this.fxMode[i * 3 + 1] = b / w; this.fxMode[i * 3 + 2] = c / w;
      }
    }
    const base = (label?: string) => {
      if (!label) return 0;
      const seg = this.segmentStarts.find((g) => g.label === label);
      if (!seg) throw new Error(`Unknown segment label ${label}`);
      return seg.s;
    };
    // every obstacle drifts at least a little, side to side and very slowly, so a
    // ball can never sit wedged against one (sliders keep their own motion)
    // (v20) Obstacles are switched off for now (GAME.obstacles): the courses keep
    // their obstacle data, and the trigger pads go with them.
    this.obstacles = (GAME.obstacles ? layout.obstacles : []).map((o, k) => ({
      ...o, s: base(o.at) + o.s, y: o.y ?? 0, kind: o.kind ?? 'block',
      move: o.move ?? { amp: 0.35, period: 9 + (k % 5) * 1.3, phase: k * 1.7 },
    }));
    this.netOn = new Uint8Array(this.n);
    this.netY = new Float32Array(this.n).fill(-NET.depth);
    this.placeNet([]);
    this.ghost = new Uint8Array(this.obstacles.length);
    this.holoUsed = new Uint8Array(this.obstacles.length);
    this.placePads();
    this.padHit = new Uint8Array(this.pads.length);
    this.hints = layout.hints.filter((h) => GAME.obstacles || !h.obstacle).map((h) => ({ ...h, s: base(h.at) + h.s })).sort((a, b) => a.s - b.s);
    const every = layout.checkpointEvery ?? 160;
    this.checkpoints = [6];
    for (let s = every; s < this.length - 40; s += every) {
      // never place a checkpoint inside a gap, loop or tunnel-roofed section start
      let c = s;
      while (c < this.length - 40 && (this.gap[this.idx(c)] || this.isSteepOrInverted(c))) c += 5;
      if (c < this.length - 40) this.checkpoints.push(c);
    }
  }

  /**
   * One trigger pad before every stretch of obstacles. Obstacles closer than
   * 90 m together form one stretch; the pad sits 20-300 m (ideally 60-140 m) before its first
   * obstacle, on an ordinary open stretch of wall (no tubes, tunnels, gaps,
   * loops or bowls), high on the vertical part of the wall, so reaching it
   * takes a deliberate climb. Side and height vary from stretch to stretch.
   */
  private placePads() {
    const order = this.obstacles.map((_, k) => k).sort((a, b) => this.obstacles[a].s - this.obstacles[b].s);
    const groups: number[][] = [];
    for (const k of order) {
      const g = groups[groups.length - 1];
      if (g && this.obstacles[k].s - this.obstacles[g[g.length - 1]].s < 90) g.push(k); else groups.push([k]);
    }
    let prevEnd = -1e9;
    const p = this.profile;
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const first = this.obstacles[g[0]].s, last = this.obstacles[g[g.length - 1]].s;
      const hash = Math.abs(Math.sin((first + 1) * 12.9898) * 43758.5453) % 1;
      const side: 1 | -1 = (gi + (hash > 0.5 ? 1 : 0)) % 2 === 0 ? 1 : -1;
      const y = p.rc - 0.1 + hash * 0.6;  // (v17: low on the wall, where a firm tilt sits the heavy ball; always fits under a standard wall top)
      const len = 5, tall = 2.2;
      const ok = (c: number) => {
        if (c < 15 || c - len < prevEnd + 10) return false;
        for (let q = c - len; q <= c + len; q += this.ds) {
          const i = this.idx(q);
          if (this.tubeK[i] > 0 || this.tunnel[i] || this.gap[i] || this.widen[i] > this.openWidenAt(i) + 0.001 || this.isSteepOrInverted(q)) return false;
          const wall = side > 0 ? this.wallR[i] : this.wallL[i];
          if (wall < y + tall / 2 + 0.3) return false;
        }
        return true;
      };
      // best 60-140 m ahead (time to see the holograms coming), else as close
      // as 20 m or as far back as 300 m (past a tube or a drop)
      let at = -1;
      for (let d = 70; d <= 140 && at < 0; d += 5) if (ok(first - d)) at = first - d;
      for (let d = 65; d >= 40 && at < 0; d -= 5) if (ok(first - d)) at = first - d;
      for (let d = 145; d <= 300 && at < 0; d += 5) if (ok(first - d)) at = first - d;
      for (let d = 35; d >= 20 && at < 0; d -= 5) if (ok(first - d)) at = first - d;
      prevEnd = last + 5;
      if (at < 0) continue;
      this.pads.push({ s: at, side, y, len, tall, obs: g });
    }
  }

  /**
   * Where the safety net goes. `others` are the other gutters of the course:
   * the net is left out wherever any gutter (this one elsewhere, or another)
   * passes through the space under the course.
   */
  placeNet(others: Track[]) {
    const n = this.n, ds = this.ds;
    const ok = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      if (this.U[k + 1] < 0.85) continue;
      // tight turns: the space beside the gutter would fold over itself
      const j0 = Math.max(0, i - 8), j1 = Math.min(n - 1, i + 8);
      const dTx = this.T[j1 * 3] - this.T[j0 * 3], dTz = this.T[j1 * 3 + 2] - this.T[j0 * 3 + 2], dTy = this.T[j1 * 3 + 1] - this.T[j0 * 3 + 1];
      const kappa = Math.hypot(dTx, dTy, dTz) / ((j1 - j0) * ds || 1);
      if (kappa > 1 / (NET.half + 12)) continue;
      ok[i] = 1;
    }
    // anything passing through the net's space? (a spatial hash of every gutter, every 3 m)
    const cell = 20, grid = new Map<string, { t: Track; i: number }[]>();
    const add = (t: Track) => {
      for (let i = 0; i < t.n; i += 6) {
        const key = `${Math.floor(t.P[i * 3] / cell)},${Math.floor(t.P[i * 3 + 2] / cell)}`;
        let l = grid.get(key); if (!l) grid.set(key, (l = [])); l.push({ t, i });
      }
    };
    add(this); for (const o of others) add(o);
    const reach = NET.half + 6;
    for (let i = 0; i < n; i += 4) {
      if (!ok[i]) continue;
      const k = i * 3;
      const px = this.P[k], py = this.P[k + 1], pz = this.P[k + 2];
      const cx = Math.floor(px / cell), cz = Math.floor(pz / cell);
      let hit = false;
      for (let a = -2; a <= 2 && !hit; a++) for (let b = -2; b <= 2 && !hit; b++) {
        for (const q of grid.get(`${cx + a},${cz + b}`) ?? []) {
          if (q.t === this && Math.abs(q.i - i) * ds < 60) continue;
          const qk = q.i * 3;
          const dx = q.t.P[qk] - px, dy = q.t.P[qk + 1] - py, dz = q.t.P[qk + 2] - pz;
          const al = dx * this.T[k] + dy * this.T[k + 1] + dz * this.T[k + 2];
          const lx = dx * this.R[k] + dy * this.R[k + 1] + dz * this.R[k + 2];
          const ly = dx * this.U[k] + dy * this.U[k + 1] + dz * this.U[k + 2];
          if (Math.abs(al) < 14 && Math.abs(lx) < reach && ly < 3 && ly > this.netY[i] - 8) { hit = true; break; }
        }
      }
      if (hit) for (let j = Math.max(0, i - 24); j < Math.min(n, i + 24); j++) ok[j] = 0;
    }
    // only keep runs of 40 m or more, pulled in 6 m at each end
    this.netOn.fill(0);
    let st = -1;
    for (let i = 0; i <= n; i++) {
      const v = i < n && ok[i] === 1;
      if (v && st < 0) st = i;
      if (!v && st >= 0) {
        const a = st + Math.round(6 / ds), b = i - 1 - Math.round(6 / ds);
        if ((b - a) * ds >= 40) for (let j = a; j <= b; j++) this.netOn[j] = 1;
        st = -1;
      }
    }
  }
  /** Set the net's height under the floor from the ground below (keeps it above ground). */
  fitNetToGround(groundHeight: (x: number, z: number) => number) {
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      const clear = this.P[k + 1] - groundHeight(this.P[k], this.P[k + 2]);
      this.netY[i] = -Math.min(NET.depth, Math.max(1.4, clear - 0.8));
    }
    // smooth it along the course (a step would be a wall to a rolling ball)
    const tmp = Float32Array.from(this.netY);
    for (let pass = 0; pass < 3; pass++) for (let i = 1; i < this.n - 1; i++) tmp[i] = (tmp[i - 1] + 2 * tmp[i] + tmp[i + 1]) / 4;
    for (let i = 0; i < this.n; i++) this.netY[i] = Math.max(this.netY[i], tmp[i]);
  }
  netAt(s: number) { return this.netOn[this.idx(s)] === 1; }
  netYAt(s: number) {
    const f = Math.max(0, Math.min(this.n - 1.001, s / this.ds));
    const i = Math.floor(f), u = f - i;
    return this.netY[i] + (this.netY[i + 1] - this.netY[i]) * u;
  }
  /** Height of the net surface across the course at lateral x (local y). */
  netSurface(s: number, x: number) {
    const ax = Math.min(Math.abs(x), NET.half);
    const edge = Math.max(0, ax - (NET.half - 3)) / 3;
    return this.netYAt(s) + NET.curve * ax * ax + NET.lip * edge * edge;
  }

  /** Back to solid obstacles and unlit pads (a new run). */
  resetHolograms() { this.ghost.fill(0); this.holoUsed.fill(0); this.padHit.fill(0); }

  /** The pad the ball (local s, x, y, radius r) is rolling over, or -1. */
  padAt(s: number, x: number, y: number, r: number): number {
    for (let k = 0; k < this.pads.length; k++) {
      const pd = this.pads[k];
      if (Math.abs(s - pd.s) > pd.len / 2 + r) continue;
      if (x * pd.side <= 0 || Math.abs(y - pd.y) > pd.tall / 2 + r * 0.5) continue;
      if (Math.abs(Math.abs(x) - (this.halfWidthAt(s) - r)) > 0.7) continue;
      return k;
    }
    return -1;
  }
  /** Light a pad: its obstacles become holograms. */
  triggerPad(k: number) {
    this.padHit[k] = 1;
    for (const o of this.pads[k].obs) this.ghost[o] = 1;
  }
  /** An untaken hologram the ball is passing through, or -1. */
  hologramAt(s: number, x: number, y: number, r: number): number {
    for (let o = 0; o < this.obstacles.length; o++) {
      if (!this.ghost[o] || this.holoUsed[o]) continue;
      const ob = this.obstacles[o];
      const ds = s - ob.s;
      if (ds > ob.ls + 2 || ds < -ob.ls - 2) continue;
      if (boxSDF(ds, x - this.obstacleX(ob), y - (ob.y + ob.h / 2), ob.ls / 2, ob.w / 2, ob.h / 2, 0.06) < r) return o;
    }
    return -1;
  }

  /**
   * Bank the corners like a racing line: in a turn of radius R a ball at
   * cruising speed v rides up the wall to the angle where tan(theta) = v^2 / (gR).
   * Where that is steep, the OUTSIDE wall (and its lip) is built up so you
   * can carry your speed high round the corner instead of hitting the rim.
   */
  private raiseCornerWalls() {
    // sized for thumb-push speeds (~245 km/h): the line a fast ball takes round each bend
    // (a pitfall's lower route: sized for its own slow current, and kept low, so its
    // walls never reach up beside the gutter above)
    const low = !!this.layout.follow;
    const n = this.n, ds = this.ds, v = low ? this.layout.speedCap ?? 48 : 68, g = 9.81, maxExtra = low ? 2.5 : 12;
    const extraL = new Float32Array(n), extraR = new Float32Array(n);
    for (let i = 2; i < n - 2; i++) {
      if (this.tubeK[i] > 0.02 || this.tunnel[i] || this.gap[i]) continue;
      const dyaw = (this.angles[(i + 2) * 3] - this.angles[(i - 2) * 3]) / (4 * ds);   // deg per metre (+ = left)
      if (Math.abs(dyaw) < 0.05) continue;
      const kappa = Math.abs(dyaw) * Math.PI / 180;
      const theta = Math.atan(v * v * kappa / g) * 180 / Math.PI;
      const bankHelp = this.angles[i * 3 + 2] * Math.sign(dyaw);                          // bank tilted toward the inside helps
      const e = Math.max(0, Math.min(1, (theta - bankHelp - 40) / 30)) * maxExtra;
      if (dyaw > 0) extraR[i] = e; else extraL[i] = e;                                     // left turn: ball is flung right
    }
    // build up ahead of and after each corner (max over +-14 m), then taper smoothly (box +-10 m)
    const spread = (src: Float32Array) => {
      const m = new Float32Array(n), out = new Float32Array(n), w1 = 28, w2 = 20;
      for (let i = 0; i < n; i++) { let mx = 0; for (let j = Math.max(0, i - w1); j <= Math.min(n - 1, i + w1); j++) mx = Math.max(mx, src[j]); m[i] = mx; }
      for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let j = Math.max(0, i - w2); j <= Math.min(n - 1, i + w2); j++) { a += m[j]; c++; } out[i] = a / c; }
      return out;
    };
    // explicit walls (vert walls) win where they are taller
    for (let i = 0; i < n; i++) { extraL[i] = Math.max(extraL[i], this.wallXL[i]); extraR[i] = Math.max(extraR[i], this.wallXR[i]); }
    const sl = spread(extraL), sr = spread(extraR);
    // (v21, founder 2026-12-05: "there can't be any high walls before you go into
    // tunnels ... it sends the ball outside of the tunnel ... bring down any wall well
    // before the tunnels") Every raised wall is back to standard height 35 m before
    // any pipe or covered tunnel, easing down over the 60 m before that, so the ball
    // comes off the wall and rolls in through the mouth, never over the top.
    const ahead = new Float32Array(n).fill(1e9);
    for (let i = n - 1; i >= 0; i--) ahead[i] = this.tubeK[i] > 0.02 || this.tunnel[i] ? 0 : i < n - 1 ? ahead[i + 1] + ds : 1e9;
    for (let i = 0; i < n; i++) {
      const open = 1 - Math.min(1, this.tubeK[i] * 20);                                   // never inside or entering tubes
      if (this.tunnel[i]) continue;
      const u = Math.max(0, Math.min(1, (ahead[i] - 35) / 60)), before = u * u * (3 - 2 * u);
      this.wallL[i] = this.profile.H + sl[i] * open * before;
      this.wallR[i] = this.profile.H + sr[i] * open * before;
    }
  }

  /**
   * THE WIDE GUTTER (v20, v21). The open gutter's floor is GAME.openWiden times
   * the profile's: 12 m of floor, 19 m wall to wall (it was 5.6 and 12.8: room to
   * carve, room to race side by side). Approaching a pipe, a split or a merge it
   * narrows back to its designed width, gently, over about 60 m, so the pipes
   * and their solved junctions keep exactly the shape they had and a ball near
   * the wall is eased in, never knocked. A funnel bowl wider still keeps its own
   * width. `narrow`: extra stretches to come back to the designed width (the
   * Course passes the splits and merges once it knows them).
   */
  applyGameWidth(narrow: [number, number][] = []) {
    const n = this.n, D = 60 / this.ds;
    const hard = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (this.tubeK[i] > 0.98) hard[i] = 1;
    for (const [a, b] of narrow) for (let i = Math.max(0, this.idx(a)); i <= Math.min(n - 1, this.idx(b)); i++) hard[i] = 1;
    // distance (in samples) to the nearest closed pipe / split, both ways
    const d = new Float32Array(n).fill(1e9);
    for (let i = 0; i < n; i++) d[i] = hard[i] ? 0 : i > 0 ? d[i - 1] + 1 : 1e9;
    for (let i = n - 2; i >= 0; i--) d[i] = Math.min(d[i], d[i + 1] + 1);
    this.narrowK = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = Math.max(0, Math.min(1, 1 - d[i] / D));
      this.narrowK[i] = Math.max(this.tubeK[i], u * u * (3 - 2 * u));
      this.widen[i] = Math.max(this.baseWiden[i], this.openWidenAt(i));
    }
  }
  /** The open gutter's standing width factor at sample i (1 inside pipes and splits). */
  openWidenAt(i: number): number { return 1 + (GAME.openWiden - 1) * (1 - (this.narrowK ? this.narrowK[i] : this.tubeK[i])); }
  /** The cross-section at arc length s (wider in funnel bowls). */
  profileAt(s: number): GutterProfile {
    const w = this.widenAt(s);
    if (w < 1.0005) return this.profile;
    return { ...this.profile, a: this.profile.a * w };
  }
  /**
   * Floor-width factor at s, interpolated linearly between samples. It must be
   * continuous along the course: any step in the width is a tiny wall across
   * the track to the collision normal, and a fast ball would run into it.
   */
  widenAt(s: number): number {
    const f = Math.max(0, Math.min(this.n - 1.001, s / this.ds));
    const i = Math.floor(f), u = f - i;
    return this.widen[i] + (this.widen[i + 1] - this.widen[i]) * u;
  }
  private profScratch: GutterProfile = { ...DEFAULT_PROFILE };
  /** Same as profileAt, without allocating (for the hot collision path). */
  private profileAtFast(s: number): GutterProfile {
    const w = this.widenAt(s);
    if (w < 1.0005) return this.profile;
    const p = this.profScratch;
    p.a = this.profile.a * w; p.rc = this.profile.rc; p.H = this.profile.H; p.th = this.profile.th; p.lip = this.profile.lip;
    return p;
  }
  /** Half-width of the channel at arc length s. */
  halfWidthAt(s: number) { const p = this.profileAt(s); return p.a + p.rc; }

  /** Visible wall heights [left, right] at arc length s. */
  wallsAt(s: number): [number, number] { return [this.wallAt(this.wallL, s), this.wallAt(this.wallR, s)]; }
  /** Wall height interpolated along the course (a stepped wall top is a row of tiny ledges to the collision normal). */
  private wallAt(arr: Float32Array, s: number) {
    const f = Math.max(0, Math.min(this.n - 1.001, s / this.ds));
    const i = Math.floor(f), u = f - i;
    return arr[i] + (arr[i + 1] - arr[i]) * u;
  }

  idx(s: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.round(s / this.ds)));
  }

  isSteepOrInverted(s: number): boolean {
    const i = this.idx(s);
    return this.U[i * 3 + 1] < 0.85;
  }

  private build() {
    const qYaw = new Quaternion();
    const qPitch = new Quaternion();
    const qRoll = new Quaternion();
    const q = new Quaternion();
    const Y = new Vector3(0, 1, 0);
    const X = new Vector3(1, 0, 0);
    const Z = new Vector3(0, 0, 1);
    const t = new Vector3();
    const u = new Vector3();
    const r = new Vector3();
    const pos = new Vector3(...(this.layout.startPos ?? [0, 0, 0]));
    let [yaw, pitch, bank] = this.layout.startAngles ?? [0, 0, 0];
    let shiftPrev = 0;
    let sGlobal = 0;
    let i = 0;
    const ss = (x: number) => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep

    let curOpen = false;
    let curFx: [number, number, number] = [0, 0, 0];
    const writeSample = (k: number, tunnel: boolean, gap: boolean) => {
      this.openSky[k] = curOpen ? 1 : 0;
      this.fxMode[k * 3] = curFx[0]; this.fxMode[k * 3 + 1] = curFx[1]; this.fxMode[k * 3 + 2] = curFx[2];
      this.angles[k * 3] = curYaw; this.angles[k * 3 + 1] = curPitch; this.angles[k * 3 + 2] = curBank;
      this.P[k * 3] = pos.x; this.P[k * 3 + 1] = pos.y; this.P[k * 3 + 2] = pos.z;
      this.T[k * 3] = t.x; this.T[k * 3 + 1] = t.y; this.T[k * 3 + 2] = t.z;
      this.U[k * 3] = u.x; this.U[k * 3 + 1] = u.y; this.U[k * 3 + 2] = u.z;
      this.R[k * 3] = r.x; this.R[k * 3 + 1] = r.y; this.R[k * 3 + 2] = r.z;
      this.tunnel[k] = tunnel ? 1 : 0;
      this.gap[k] = gap ? 1 : 0;
    };
    let curYaw = yaw, curPitch = pitch, curBank = bank;
    const frameAt = (yw: number, pt: number, bk: number) => {
      curYaw = yw; curPitch = pt; curBank = bk;
      const d = Math.PI / 180;
      qYaw.setFromAxisAngle(Y, yw * d);
      qPitch.setFromAxisAngle(X, pt * d);
      qRoll.setFromAxisAngle(Z, bk * d);
      q.copy(qYaw).multiply(qPitch).multiply(qRoll);
      t.set(0, 0, -1).applyQuaternion(q);
      u.set(0, 1, 0).applyQuaternion(q);
      r.set(1, 0, 0).applyQuaternion(q);
    };

    // (v21) PITFALLS on this gutter: where each break is, so the turtle can lift its far side
    const pitsHere = this.pitsAt;
    {
      const starts = new Map<string, number>();
      let acc = 0;
      for (const sg of this.layout.segments) { if (sg.label && !starts.has(sg.label)) starts.set(sg.label, acc); acc += sg.len; }
      for (const p of this.layout.pits ?? []) {
        const b = starts.get(p.at);
        if (b === undefined) throw new Error(`Unknown pit anchor ${p.at}`);
        // (a pipe has no lid, so its far side can be higher; in the open the lid caps the jump)
        let acc2 = 0, seg = this.layout.segments[0];
        for (const sg of this.layout.segments) { if (acc2 + sg.len > b + p.s) { seg = sg; break; } acc2 += sg.len; }
        pitsHere.push({ s0: b + p.s, len: p.len ?? (seg.tube ? PIT.lenTube : PIT.lenOpen), rise: p.rise ?? (seg.tube ? PIT.riseTube : PIT.riseOpen) });
      }
    }
    // the bump's slope at arc length s, in degrees of extra pitch
    const bumpPitch = (s: number) => {
      let a = 0;
      for (const p of pitsHere) { const e = 0.25; a += p.rise * (pitBump(s - p.s0 + e, p.len) - pitBump(s - p.s0 - e, p.len)) / (2 * e); }
      return Math.atan(a) * 180 / Math.PI;
    };
    frameAt(yaw, pitch, bank);
    writeSample(0, false, false);
    this.tubeK[0] = this.layout.segments[0]?.tube ? 1 : 0;
    i = 1;
    for (const seg of this.layout.segments) {
      this.segmentStarts.push({ s: sGlobal, label: seg.label });
      const y0 = yaw, p0 = pitch, b0 = bank;
      const dy = seg.yaw ?? 0;
      const p1 = seg.pitch ?? pitch;
      const b1 = seg.bank ?? bank;
      const loopAdd = seg.loop ? 360 : 0;
      const rollAdd = (seg.roll ?? 0) * 360;
      const shift = seg.shift ?? 0;
      shiftPrev = 0;
      const steps = Math.round(seg.len / this.ds);
      for (let k = 1; k <= steps && i < this.n; k++) {
        const uu = k / steps;
        const um = (k - 0.5) / steps;
        // midpoint orientation for integration accuracy
        const sMid = sGlobal + this.ds * 0.5, sEnd = sGlobal + this.ds;
        frameAt(y0 + dy * ss(um), p0 + (p1 - p0 + loopAdd) * ss(um) + (pitsHere.length ? bumpPitch(sMid) : 0), b0 + (b1 - b0 + rollAdd) * ss(um));
        // Integrate along the un-banked forward direction (bank does not change path)
        pos.addScaledVector(t, this.ds);
        const sh = shift * ss(uu);
        pos.addScaledVector(r, sh - shiftPrev);
        shiftPrev = sh;
        frameAt(y0 + dy * ss(uu), p0 + (p1 - p0 + loopAdd) * ss(uu) + (pitsHere.length ? bumpPitch(sEnd) : 0), b0 + (b1 - b0 + rollAdd) * ss(uu));
        curOpen = !!seg.openSky || !!this.layout.openStart;
        curFx = [seg.fx?.flow ?? 0, seg.fx?.pulse ?? 0, seg.fx?.twist ?? 0];
        this.tubeK[i] = seg.tube ? 1 : 0;
        this.warpCap[i] = seg.warp ?? 0;
        this.lift[i] = seg.lift ?? 0;
        this.wallXL[i] = seg.wall?.L ?? 0; this.wallXR[i] = seg.wall?.R ?? 0;
        this.widen[i] = seg.widen ?? 1;
        writeSample(i, !!seg.tunnel, !!seg.gap || pitsHere.some((p) => sEnd >= p.s0 && sEnd <= p.s0 + p.len));
        i++;
        sGlobal += this.ds;
      }
      yaw = y0 + dy;
      pitch = p1; // loops return to same pitch modulo 360
      bank = b1;
    }
    // Fill any remaining (rounding) samples
    for (; i < this.n; i++) {
      pos.addScaledVector(t, this.ds);
      this.tubeK[i] = this.tubeK[i - 1];
      writeSample(i, false, false);
    }
  }

  /**
   * A LOWER ROUTE (v21): this gutter follows `f.parent`'s path from f.s0 for
   * f.span metres, offset in the parent's frame: straight under the pit (an open
   * catch gutter), out to one side as it closes into a pipe, back up level, then
   * in from the side to merge exactly onto the parent. Its own pits lift it the
   * same way the turtle lifts a parent's.
   */
  private buildFollow(f: FollowSpec, fp: FollowPath) {
    const par = f.parent, ds = this.ds, L = f.span, mg = PIT.merge;
    const { pts, parS, cum } = fp;
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    let k = 0;
    const tmp = new Vector3(), uu = new Vector3(), tt = new Vector3(), rr = new Vector3();
    let yawPrev = NaN;
    for (let i = 0; i < this.n; i++) {
      const s = Math.min(i * ds, cum[cum.length - 1]);
      while (k < cum.length - 2 && cum[k + 1] < s) k++;
      const a = (s - cum[k]) / Math.max(1e-9, cum[k + 1] - cum[k]);
      tmp.copy(pts[k]).lerp(pts[k + 1], a);
      const tPar = parS[k] + (parS[k + 1] - parS[k]) * a;
      // forward from the path; up from the parent's up, squared off against it
      const k0 = Math.max(0, k - 2), k1 = Math.min(pts.length - 1, k + 3);
      tt.copy(pts[k1]).sub(pts[k0]).normalize();
      par.frameAtS(f.s0 + tPar, P, T, U, R);
      uu.copy(U).addScaledVector(tt, -U.dot(tt)).normalize();
      rr.copy(tt).cross(uu).normalize();
      this.P[i * 3] = tmp.x; this.P[i * 3 + 1] = tmp.y; this.P[i * 3 + 2] = tmp.z;
      this.T[i * 3] = tt.x; this.T[i * 3 + 1] = tt.y; this.T[i * 3 + 2] = tt.z;
      this.U[i * 3] = uu.x; this.U[i * 3 + 1] = uu.y; this.U[i * 3 + 2] = uu.z;
      this.R[i * 3] = rr.x; this.R[i * 3 + 1] = rr.y; this.R[i * 3 + 2] = rr.z;
      // angles (for the corner walls and anything that branches off this)
      let yawD = Math.atan2(-tt.x, -tt.z) * 180 / Math.PI;
      if (Number.isFinite(yawPrev)) { while (yawD - yawPrev > 180) yawD -= 360; while (yawD - yawPrev < -180) yawD += 360; }
      yawPrev = yawD;
      const pi = par.idx(f.s0 + tPar);
      this.angles[i * 3] = yawD; this.angles[i * 3 + 1] = Math.asin(Math.max(-1, Math.min(1, tt.y))) * 180 / Math.PI; this.angles[i * 3 + 2] = par.angles[pi * 3 + 2];
      // what it is here: an open catch gutter under the pit, a pipe once it's well out
      // to the side, and at the merge the same as the gutter it's merging into
      // what it is here: an open gutter under the one above (a pipe's top would reach up
      // into it), a pipe once it's out to the side and climbing beside it, and through the
      // merge the same as the gutter it's merging into
      const merging = tPar > L - mg * 0.6;
      this.tubeK[i] = merging ? (par.tubeK[pi] > 0.5 ? 1 : 0) : tPar > climbFrom(L) && Math.abs(fp.off(tPar)[0]) >= 18 ? 1 : 0;
      this.warpCap[i] = this.layout.speedCap ?? 0;
      this.fxMode[i * 3] = par.fxMode[pi * 3]; this.fxMode[i * 3 + 1] = par.fxMode[pi * 3 + 1]; this.fxMode[i * 3 + 2] = par.fxMode[pi * 3 + 2];
      this.gap[i] = f.pits.some((p) => tPar >= p.t && tPar <= p.t + p.len) ? 1 : 0;
    }
    // its own pits, in its own metres
    for (const p of f.pits) {
      const first = (() => { for (let i = 0; i < this.n; i++) if (this.gap[i] && (i === 0 || !this.gap[i - 1]) && Math.abs(i * ds - this.sOfT(fp, p.t)) < 30) return i; return -1; })();
      if (first < 0) continue;
      let last = first;
      while (last < this.n - 1 && this.gap[last + 1]) last++;
      this.pitsAt.push({ s0: first * ds, len: (last - first) * ds, rise: p.rise });
    }
    // labels for hints and for pits further down
    this.segmentStarts.push({ s: 0, label: 'catch' });
    this.segmentStarts.push({ s: this.sOfT(fp, climbFrom(L)), label: 'climb' });
    this.segmentStarts.push({ s: this.sOfT(fp, L - mg), label: 'merge' });
  }

  /** A lower route's own arc length where it is `t` metres along its parent. */
  private sOfT(fp: FollowPath, t: number) {
    let k = 0;
    while (k < fp.parS.length - 2 && fp.parS[k + 1] < t) k++;
    return fp.cum[k];
  }

  /** Read sample vectors into targets. */
  sample(i: number, P: Vector3, T?: Vector3, U?: Vector3, R?: Vector3) {
    const k = Math.max(0, Math.min(this.n - 1, i)) * 3;
    P.set(this.P[k], this.P[k + 1], this.P[k + 2]);
    T?.set(this.T[k], this.T[k + 1], this.T[k + 2]);
    U?.set(this.U[k], this.U[k + 1], this.U[k + 2]);
    R?.set(this.R[k], this.R[k + 1], this.R[k + 2]);
  }

  /** Interpolated frame at arc length s. */
  frameAtS(s: number, P: Vector3, T: Vector3, U: Vector3, R: Vector3) {
    const f = Math.max(0, Math.min(this.n - 1.0001, s / this.ds));
    const i = Math.floor(f);
    const a = f - i;
    const k0 = i * 3, k1 = (i + 1) * 3;
    const L = (arr: Float64Array, out: Vector3) =>
      out.set(arr[k0] + (arr[k1] - arr[k0]) * a, arr[k0 + 1] + (arr[k1 + 1] - arr[k0 + 1]) * a, arr[k0 + 2] + (arr[k1 + 2] - arr[k0 + 2]) * a);
    L(this.P, P); L(this.T, T).normalize(); L(this.U, U).normalize(); L(this.R, R).normalize();
  }

  isTunnel(s: number) { return this.tunnel[this.idx(s)] === 1; }
  /** Tube closure 0..1 at arc length s (interpolated). */
  tubeAt(s: number) {
    const f = Math.max(0, Math.min(this.n - 1.0001, s / this.ds));
    const i = Math.floor(f), a = f - i;
    return this.tubeK[i] + (this.tubeK[i + 1] - this.tubeK[i]) * a;
  }
  isTube(s: number) { return this.tubeAt(s) > 0.7; }
  /** Depth inside the open channel (> 0 inside), or -1e6 off this track. */
  channelDepthLocal(s: number, x: number, y: number): number {
    const s0 = this.layout.openStart ? 0 : -2, s1 = this.layout.openEnd ? this.length : this.length + 2;
    if (s < s0 || s > s1) return -1e6;
    return channelDepth(x, y, this.profileAtFast(s), this.tubeAt(s));
  }
  isGap(s: number) { return this.gap[this.idx(s)] === 1; }
  /** (v21) Over a pitfall's break, or in the 40 m run-up to it (where you jump). */
  inPitZone(s: number) {
    for (const p of this.pitsAt) if (s > p.s0 - 40 && s < p.s0 + p.len) return true;
    return false;
  }

  /**
   * Signed distance of a point given in track-local coordinates (s, x, y) to
   * the gutter shell plus obstacles. Returns positive outside material.
   */
  /** Simulation clock for moving obstacles (advanced by the ball physics). */
  time = 0;
  /** Lateral centre of an obstacle at time t (default: now). */
  obstacleX(ob: ObstacleSpec, t = this.time): number {
    return ob.move ? ob.x + ob.move.amp * Math.sin((2 * Math.PI * t) / ob.move.period + (ob.move.phase ?? 0)) : ob.x;
  }
  /** Lateral velocity of an obstacle now (m/s along R). */
  obstacleVX(ob: ObstacleSpec): number {
    if (!ob.move) return 0;
    const w = (2 * Math.PI) / ob.move.period;
    return ob.move.amp * w * Math.cos(w * this.time + (ob.move.phase ?? 0));
  }
  /** Lateral velocity of the obstacle nearest a local point (0 for static ones). */
  nearestObstacleVX(s: number, x: number, y: number): number {
    let d = 1e6, vx = 0;
    for (let o = 0; o < this.obstacles.length; o++) {
      if (this.ghost[o]) continue;
      const ob = this.obstacles[o];
      const ds = s - ob.s;
      if (Math.abs(ds) > ob.ls + 3) continue;
      const dd = boxSDF(ds, x - this.obstacleX(ob), y - (ob.y + ob.h / 2), ob.ls / 2, ob.w / 2, ob.h / 2, 0.06);
      if (dd < d) { d = dd; vx = this.obstacleVX(ob); }
    }
    return vx;
  }

  sdfLocal(s: number, x: number, y: number, includeObstacles = true, visibleOnly = false): number {
    let d = 1e6;
    const s0 = this.layout.openStart ? 0 : -2, s1 = this.layout.openEnd ? this.length : this.length + 2;
    if (s >= s0 && s <= s1 && !this.isGap(s)) { const ii = this.idx(s); d = shellSDF(x, y, this.profileAtFast(s), this.isTunnel(s), visibleOnly, this.openSky[ii] === 1, this.tubeAt(s), this.wallAt(this.wallL, s), this.wallAt(this.wallR, s)); }
    else if (!visibleOnly && s >= s0 && s <= s1 && this.isGap(s)) {
      // Over a gap there is no floor, but the invisible side walls continue:
      // you can fall into a gap, never escape sideways out of the course.
      const pw = this.profileAtFast(s), W = pw.a + pw.rc;
      d = Math.max(Math.abs(x) - (W + this.profile.th), W - Math.abs(x));
    }
    // End caps: a wall at the very start so the ball cannot roll backwards off
    const pw0 = this.profileAtFast(Math.max(0, Math.min(this.length, s))), W0 = pw0.a + pw0.rc + 0.8;
    if (!this.layout.openStart && s < 0.5) d = Math.min(d, Math.max(s - 0.5, -s - 2, Math.abs(x) - W0, y - 4));
    // ...and a soft end wall after the run-out
    if (!this.layout.openEnd && s > this.length - 0.5) d = Math.min(d, Math.max(this.length - 0.5 - s, s - this.length - 2, Math.abs(x) - W0, y - 4));
    // the safety net (a thin sheet; never in the visible-only pass)
    if (!visibleOnly && s >= 0 && s <= this.length && this.netOn[this.idx(s)] === 1) {
      const ax = Math.abs(x);
      if (ax <= NET.half) {
        const yN = this.netSurface(s, x);
        const slope = 2 * NET.curve * ax + (ax > NET.half - 3 ? (2 * NET.lip * (ax - (NET.half - 3))) / 9 : 0);
        d = Math.min(d, Math.abs(y - yN) / Math.sqrt(1 + slope * slope) - 0.2);
      } else {
        d = Math.min(d, Math.hypot(ax - NET.half, y - this.netSurface(s, NET.half)) - 0.2);
      }
    }
    if (includeObstacles) {
      for (let o = 0; o < this.obstacles.length; o++) {
        if (this.ghost[o]) continue; // a hologram: no collision
        const ob = this.obstacles[o];
        const ds = s - ob.s;
        if (ds > ob.ls + 2 || ds < -ob.ls - 2) continue;
        d = Math.min(d, boxSDF(ds, x - this.obstacleX(ob), y - (ob.y + ob.h / 2), ob.ls / 2, ob.w / 2, ob.h / 2, 0.06));
      }
    }
    return d;
  }

  /** Index of the obstacle the local point is closest to (for material/audio). */
  nearestObstacleDist(s: number, x: number, y: number): number {
    let d = 1e6;
    for (let o = 0; o < this.obstacles.length; o++) {
      if (this.ghost[o]) continue;
      const ob = this.obstacles[o];
      const ds = s - ob.s;
      if (Math.abs(ds) > ob.ls + 3) continue;
      d = Math.min(d, boxSDF(ds, x - this.obstacleX(ob), y - (ob.y + ob.h / 2), ob.ls / 2, ob.w / 2, ob.h / 2, 0.06));
    }
    return d;
  }
}

/** Rounded box SDF (half extents hx, hy, hz, rounding r). */
export function boxSDF(px: number, py: number, pz: number, hx: number, hy: number, hz: number, r: number): number {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  const qz = Math.abs(pz) - hz + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/**
 * Tracks the ball's projection onto the centreline. Keeps a hint index so
 * the search is local (essential where the track passes near itself, e.g.
 * through loops).
 */
export class TrackProjector {
  hint = 0;
  readonly P = new Vector3();
  readonly T = new Vector3();
  readonly U = new Vector3();
  readonly R = new Vector3();
  s = 0; x = 0; y = 0; along = 0;
  private c = new Vector3();
  private t = new Vector3();
  constructor(private track: Track) {}

  reset(s: number) { this.hint = Math.round(s / this.track.ds); }
  /** Take over another projector's state (same track). */
  copyFrom(o: TrackProjector) {
    this.hint = o.hint; this.s = o.s; this.x = o.x; this.y = o.y; this.along = o.along;
    this.P.copy(o.P); this.T.copy(o.T); this.U.copy(o.U); this.R.copy(o.R);
  }

  /** Global (coarse) search for the nearest sample — used when the ball teleports. */
  relocate(px: number, py: number, pz: number) {
    const tr = this.track;
    let best = 0, bd = Infinity;
    for (let i = 0; i < tr.n; i += 4) {
      const k = i * 3;
      const d = (px - tr.P[k]) ** 2 + (py - tr.P[k + 1]) ** 2 + (pz - tr.P[k + 2]) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    this.hint = best;
  }

  /** Project world point p; fills s, x, y and the interpolated frame. */
  project(px: number, py: number, pz: number) {
    const tr = this.track;
    const along = (i: number) => {
      const k = i * 3;
      return (px - tr.P[k]) * tr.T[k] + (py - tr.P[k + 1]) * tr.T[k + 1] + (pz - tr.P[k + 2]) * tr.T[k + 2];
    };
    let i = Math.max(0, Math.min(tr.n - 2, this.hint));
    let guard = 0;
    while (i > 0 && along(i) < 0 && guard++ < 400) i--;
    guard = 0;
    while (i < tr.n - 2 && along(i + 1) > 0 && guard++ < 400) i++;
    const a0 = along(i);
    const a1 = along(i + 1);
    let f = a0 - a1 !== 0 ? a0 / (a0 - a1) : 0;
    // Beyond the ends we extrapolate linearly
    if (i === 0 && a0 < 0) f = a0 / tr.ds;
    if (i === tr.n - 2 && a1 > 0) f = 1 + a1 / tr.ds;
    const fc = Math.max(0, Math.min(1, f));
    this.hint = i;
    this.s = (i + f) * tr.ds;
    tr.frameAtS((i + fc) * tr.ds, this.P, this.T, this.U, this.R);
    this.c.set(px, py, pz).sub(this.P);
    this.along = this.c.dot(this.T);
    this.x = this.c.dot(this.R);
    this.y = this.c.dot(this.U);
  }

  /** World point from local (s,x,y) using the current frame (valid near current s). */
  toWorld(dsAlong: number, x: number, y: number, out: Vector3) {
    return out.copy(this.P).addScaledVector(this.T, dsAlong).addScaledVector(this.R, x).addScaledVector(this.U, y);
  }
}

/**
 * GRADUAL TUBE SPLITS. Where one pipe splits into two (or two merge into
 * one), the plain union of the two hollows makes the divider appear from
 * the middle: a ridge rises from the floor AND a fin hangs down from the
 * roof, and they meet halfway, leaving the choice to the last moment.
 * Instead the divider grows from the FLOOR only: a low ridge first, rising
 * gradually as the pipes draw apart until it reaches the roof. Above the
 * ridge the two pipes share one wide hollow (their stadium-shaped hull), so
 * there's nothing hanging from the roof and you can see the split coming.
 *
 * Returns the extra hollow's depth at (x, y) in pipe A's frame (positive =
 * free space) and its gradient, or null where it doesn't apply (not both
 * pipes). `start`/`full`: centre separations (m) where the ridge starts to
 * rise and where it reaches the roof.
 */
export const SPLIT = { start: 1.5, full: 13.5 };
const sfP = new Vector3(), sfT = new Vector3(), sfU = new Vector3(), sfR = new Vector3();
const sfQ = new Vector3(), sfQT = new Vector3(), sfQU = new Vector3(), sfQR = new Vector3();
export function splitFill(A: Track, sA: number, B: Track, sB: number, x: number, y: number): { d: number; gx: number; gy: number; hs: number; bx: number; by: number } | null {
  if (A.tubeAt(sA) < 0.5 || B.tubeAt(sB) < 0.5) return null;
  const pa = A.profileAt(sA), pb = B.profileAt(sB);
  const H = pa.H, W = pa.a + pa.rc;
  A.frameAtS(sA, sfP, sfT, sfU, sfR);
  B.frameAtS(sB, sfQ, sfQT, sfQU, sfQR);
  // B's pipe centre in A's cross-section
  const cx = sfQ.x + sfQU.x * pb.H - sfP.x, cy = sfQ.y + sfQU.y * pb.H - sfP.y, cz = sfQ.z + sfQU.z * pb.H - sfP.z;
  const bx = cx * sfR.x + cy * sfR.y + cz * sfR.z, by = cx * sfU.x + cy * sfU.y + cz * sfU.z;
  const ox = Math.hypot(bx, by - H);
  const k = Math.max(0, Math.min(1, (ox - SPLIT.start) / (SPLIT.full - SPLIT.start)));
  const hs = H - W + 2 * W * k * k * (3 - 2 * k);
  if (hs >= H + W - 0.01) return null;
  // the hull: a capsule round the segment between the two centres
  const ax = 0, ay = H, dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
  const qx = x - (ax + dx * t), qy = y - (ay + dy * t);
  const ql = Math.hypot(qx, qy);
  const inCap = W - ql;          // depth inside the hull
  const above = y - hs;          // height above the ridge
  if (inCap < above) {
    const l = ql > 1e-6 ? ql : 1;
    return { d: inCap, gx: -qx / l, gy: -qy / l, hs, bx, by };
  }
  return { d: above, gx: 0, gy: 1, hs, bx, by };
}

/** A course = the main gutter plus any branch gutters. */
export class Course {
  readonly main: Track;
  readonly branches: Track[] = [];
  readonly all: Track[];
  readonly junctions: Junction[] = [];
  /** Distance (m) each rejoining branch had to be nudged to meet the main course exactly. */
  readonly rejoinError: number[] = [];
  /** Distance along the course from the start to where each gutter begins (0 for the main course). */
  readonly startS: number[] = [0];
  /** (v21) Every pitfall: the gutter it's on, where the break starts and how long it is, the lower route it drops you to (indices into `all`), its level (1 = off the main line). */
  readonly pits: { gutter: number; s0: number; len: number; rise: number; route: number; level: number; mergeS: number }[] = [];
  /** Nets clear of every other gutter, then fitted above the ground (call once the world exists). */
  fitNets(groundHeight?: (x: number, z: number) => number) {
    for (const t of this.all) {
      if (groundHeight) t.fitNetToGround(groundHeight);
      t.placeNet(this.all.filter((o) => o !== t));
    }
  }
  constructor(layout: CourseLayout) {
    this.main = new Track({ ...layout, finishLine: true });
    for (const b of layout.branches ?? []) {
      // the parent gutter: the main course, or another route (splits can split again)
      const pi = b.from ? this.branches.findIndex((t) => t.layout.id === b.from) + 1 : 0;
      if (b.from && pi === 0) throw new Error(`Unknown parent route ${b.from} (list parents before their children)`);
      const parent = pi === 0 ? this.main : this.branches[pi - 1];
      const seg = parent.segmentStarts.find((g) => g.label === b.at);
      if (!seg) throw new Error(`Unknown branch anchor ${b.at}`);
      const s = seg.s + b.s;
      const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
      parent.frameAtS(s, P, T, U, R);
      const i = Math.round(s / parent.ds) * 3;
      const ang = parent.angles;
      const start = P.clone().addScaledVector(R, b.offset[0]).addScaledVector(U, b.offset[1]);
      const br = new Track({
        id: b.id, name: b.name, segments: b.segments, obstacles: b.obstacles ?? [], hints: b.hints ?? [],
        startPos: [start.x, start.y, start.z], startAngles: [ang[i] + (b.yawOffset ?? 0), b.startPitch ?? ang[i + 1] + (b.pitchOffset ?? 0), b.startBank ?? ang[i + 2]],
        openStart: true, openEnd: !b.toFinish, finishLine: !!b.toFinish, checkpointEvery: b.toFinish ? 220 : 1e9,
      });
      const bi = this.branches.length + 1;
      this.startS.push(this.startS[pi] + s);
      if (b.toFinish) {
        // where a route runs alongside, the parent gutter is open above its walls
        // too, so a big air can carry you across from one to the other
        for (let i = Math.round(s / parent.ds); i < Math.min(parent.n, Math.round((s + 420) / parent.ds)); i++) if (parent.tubeK[i] === 0 && !parent.tunnel[i]) parent.openSky[i] = 1;
      }
      let sEnd = -1;
      if (b.rejoin && !b.toFinish) {
        // Merge: spread a tiny correction along the branch so its end lands
        // exactly on the main course (the layout is designed to close to within
        // a few metres; the correction is a fraction of a degree of slope).
        if (b.rejoin === 'auto') {
          // the main-course point nearest the branch's end (searched downstream of the fork)
          const k0 = (br.n - 1) * 3;
          let bestD = Infinity;
          for (let i = Math.round(s / parent.ds) + 20; i < parent.n; i++) {
            const d = (parent.P[i * 3] - br.P[k0]) ** 2 + (parent.P[i * 3 + 1] - br.P[k0 + 1]) ** 2 + (parent.P[i * 3 + 2] - br.P[k0 + 2]) ** 2;
            if (d < bestD) { bestD = d; sEnd = i * parent.ds; }
          }
        } else {
          const rj = b.rejoin;
          const rs = parent.segmentStarts.find((g) => g.label === rj.at);
          if (!rs) throw new Error(`Unknown rejoin anchor ${rj.at}`);
          sEnd = rs.s + rj.s;
        }
        parent.frameAtS(sEnd, P, T, U, R);
        const k = (br.n - 1) * 3;
        const dx = P.x - br.P[k], dy = P.y - br.P[k + 1], dz = P.z - br.P[k + 2];
        this.rejoinError.push(Math.hypot(dx, dy, dz));
        for (let j = 0; j < br.n; j++) {
          const u = j / (br.n - 1);
          const w = u * u * u * (u * (u * 6 - 15) + 10);
          br.P[j * 3] += dx * w; br.P[j * 3 + 1] += dy * w; br.P[j * 3 + 2] += dz * w;
        }
      }
      if (b.junction) {
        let J0: number, J1: number;
        if (b.junction === 'auto') {
          // share the hollow until the two gutters have fully separated (centrelines > ~15 m apart)
          const sep = (i: number) => {
            let best = Infinity;
            const k = i * 3, from = Math.max(0, Math.round(s / parent.ds) - 40);
            for (let j = from; j < parent.n; j += 2) {
              const d = (parent.P[j * 3] - br.P[k]) ** 2 + (parent.P[j * 3 + 1] - br.P[k + 1]) ** 2 + (parent.P[j * 3 + 2] - br.P[k + 2]) ** 2;
              if (d < best) best = d;
            }
            return Math.sqrt(best);
          };
          let i0 = 0; while (i0 < br.n - 1 && sep(i0) < 15) i0 += 4;
          let i1 = br.n - 1; while (i1 > 0 && sep(i1) < 15) i1 -= 4;
          if (b.toFinish) i1 = br.n - 1;
          J0 = Math.min(br.length * 0.45, i0 * br.ds + 4);
          J1 = Math.min(br.length * 0.45, (br.n - 1 - i1) * br.ds + 4);
        } else { J0 = J1 = b.junction; }
        if (!b.mergeOnly) this.junctions.push({ a: pi, b: bi, aS: [s - 2, s + J0 + 2], bS: [0, J0] });
        if (sEnd >= 0) this.junctions.push({ a: pi, b: bi, aS: [sEnd - J1 - 2, sEnd + 2], bS: [br.length - J1, br.length] });
      }
      this.branches.push(br);
    }
    // (v21) PITFALLS: each one's lower route, and the pits on those, a level further down
    const addPits = (pi: number, parent: Track, specs: PitSpec[] | undefined, level: number) => {
      (specs ?? []).forEach((p, k) => {
        const at = parent.pitsAt[k];
        if (!at) throw new Error(`Pit ${p.id} isn't on its gutter`);
        const span = p.span ?? PIT.span, s0 = at.s0 - 4;
        if (s0 + span > parent.length - 5) throw new Error(`Pit ${p.id}: its lower route runs past the end of ${parent.layout.id}`);
        const labelT = (l: string) => l === 'catch' ? 0 : l === 'climb' ? climbFrom(span) : l === 'merge' ? span - PIT.merge : NaN;
        const subs = (p.pits ?? []).map((q) => {
          const t = labelT(q.at) + q.s;
          if (!Number.isFinite(t)) throw new Error(`Pit ${q.id}: anchor ${q.at} (a lower route has catch, climb, merge)`);
          // (a lower route is an open gutter wherever it's under the one above)
          return { t, len: q.len ?? PIT.lenOpen, rise: q.rise ?? PIT.riseOpen };
        });
        const tr = new Track({
          id: p.id, name: p.name, segments: [], obstacles: [], hints: [], openStart: true, openEnd: true, checkpointEvery: 1e9,
          speedCap: p.cap ?? (level === 1 ? PIT.cap : PIT.cap - 10),
          follow: { parent, s0, span, drop: p.drop ?? PIT.drop, side: p.side ?? 1, pits: subs },
        });
        const bi = this.branches.length + 1, sEnd = s0 + span;
        this.startS.push(this.startS[pi] + s0);
        // it closes exactly (it follows its parent), give or take the resampling
        const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
        parent.frameAtS(sEnd, P, T, U, R);
        const e = (tr.n - 1) * 3;
        this.rejoinError.push(Math.hypot(P.x - tr.P[e], P.y - tr.P[e + 1], P.z - tr.P[e + 2]));
        this.junctions.push({ a: pi, b: bi, aS: [sEnd - PIT.junction - 2, sEnd + 2], bS: [tr.length - PIT.junction, tr.length] });
        // the warning, a couple of seconds out (or, if another hint is up just then, once
        // that one has had a moment, and never later than ~45 m before the break)
        let hs = at.s0 - 150;
        for (const h of parent.hints) if (h.s > at.s0 - 150 && h.s < at.s0) hs = Math.max(hs, Math.min(h.s + 60, at.s0 - 45));
        parent.hints.push({ s: hs, text: level === 1 ? 'PITFALL AHEAD — JUMP to stay on the fast line!' : 'PITFALL — JUMP, or drop another level!' });
        parent.hints.sort((a, b) => a.s - b.s);
        tr.hints.push({ s: 12, text: level === 1 ? `Down to ${p.name}: the long way round` : `${p.name}: down another level` });
        this.branches.push(tr);
        this.pits.push({ gutter: pi, s0: at.s0, len: at.len, rise: at.rise, route: bi, level, mergeS: sEnd });
        addPits(bi, tr, p.pits, level + 1);
      });
    };
    addPits(0, this.main, layout.pits, 1);
    this.all = [this.main, ...this.branches];
    this.fitNets();
    // (v21) back to the designed width through every split and merge
    this.all.forEach((t, k) => {
      const ex: [number, number][] = [];
      for (const j of this.junctions) { if (j.a === k) ex.push(j.aS); if (j.b === k) ex.push(j.bS); }
      if (ex.length) t.applyGameWidth(ex);
    });
    // (v20) the orbs, clear of every split and merge
    if (GAME.orbs) this.all.forEach((t, k) => {
      const ex: [number, number][] = [];
      for (const j of this.junctions) { if (j.a === k) ex.push(j.aS); if (j.b === k) ex.push(j.bS); }
      // (none where you land in a pitfall's lower route: you come down anywhere across it)
      if (t.layout.follow) ex.push([0, 180]);
      t.orbs = layOrbs(t, ex, k + 1, 1.15, GAME.recordedOrbLines ? recordedLine(this.main.layout.id, t) : null);
    });
  }
}


/**
 * FLOW LIMITS: the course should flow like a pinball tube, not jolt like a
 * coaster's quick jinks. Every segment is checked against limits a fast ball
 * can carry speed through, and stretched where it is tighter:
 *
 *  - turns: the sharpest point of a turn (the turtle's easing makes the
 *    middle ~1.875x tighter than average) is at least FLOW.turnR
 *  - crests (nose going down): radius at least FLOW.crestR, so you float
 *    rather than get flung; sags (nose coming up): at least FLOW.sagR
 *  - bank: changes no faster than FLOW.bankRate degrees per metre
 *  - loops: at least FLOW.loopLen metres round (~30 m radius); rolls at
 *    least FLOW.rollLen metres per full turn, so the world sweeps round you
 *  - steepness: no steeper than FLOW.maxDown degrees, except deliberate
 *    `steep` plunges (lift-hill drops)
 *
 * Loops, rolls and `exact` (solved) segments are left exactly as written.
 */
export const FLOW = { turnR: 45, crestR: 60, sagR: 40, bankRate: 2.0, maxDown: -55, peak: 1.875, loopLen: 190, rollLen: 160 };

export function applyFlowLimits(segs: Segment[]): Segment[] {
  const D = Math.PI / 180;
  let pitch = 0, bank = 0;
  return segs.map((seg) => {
    const p1raw = seg.pitch ?? pitch;
    const out: Segment = { ...seg };
    // (v10) loops and rolls get room to breathe: a tight one just spins the
    // picture; a long arc lets you feel the inertia sweep you round
    if (!seg.exact && seg.loop) out.len = Math.max(seg.len, FLOW.loopLen);
    if (!seg.exact && seg.roll) out.len = Math.max(seg.len, FLOW.rollLen * Math.abs(seg.roll));
    if (!seg.loop && !seg.roll && !seg.exact) {
      const p1 = seg.steep ? p1raw : Math.max(FLOW.maxDown, p1raw);
      out.pitch = seg.pitch === undefined ? undefined : p1;
      const dp = p1 - pitch;
      const b1 = seg.bank ?? bank;
      const need = Math.max(
        FLOW.peak * Math.abs(seg.yaw ?? 0) * D * FLOW.turnR,
        FLOW.peak * Math.abs(dp) * D * (dp < 0 ? FLOW.crestR : FLOW.sagR),
        Math.abs(b1 - bank) / FLOW.bankRate,
      );
      if (need > seg.len) out.len = Math.ceil(need);
    }
    pitch = out.pitch ?? pitch;
    bank = seg.bank ?? bank;
    return out;
  });
}
