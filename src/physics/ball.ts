import { Quaternion, Vector3 } from 'three';
import type { RollingState, SensoryEvent, SensoryState } from '../core/events';
import { BALLS, WEIGHT, buoyancyFor, knockVsSteel, knockSharpness, type BallKind } from './balls';
import { PIT, Track, TrackProjector, splitFill, type Junction } from '../track/track';
import { tubeTop } from '../track/profile';
import { halfWidth } from '../track/profile';
import type { MaterialProfile } from './materials';

/**
 * Ball dynamics.
 *
 * A rigid sphere (I = 2/5 m r^2) integrated with semi-implicit Euler at a
 * fixed 240 Hz step. Contact is resolved against the analytic track SDF:
 *   1. positional projection out of penetration,
 *   2. a normal impulse (restitution above a speed threshold),
 *   3. a Coulomb friction impulse at the contact point that couples linear
 *      and angular velocity. If the impulse needed to make the contact point
 *      stick exceeds mu_s * N the ball slides with mu_k * N instead.
 *
 * Rolling vs sliding therefore *emerges* from the simulation — it is not an
 * animation state. Visual spin, audio and haptics read the same numbers.
 *
 * Gameplay fiction (documented in docs/PHYSICS.md): the ball contains a
 * "gyro core" — an internal reaction-wheel that can apply torque to the
 * shell. Steering and propulsion work through that torque, so they act
 * *through traction*: on ice the core spins the ball and it drifts; on rubber
 * it bites. A small direct "field" force (35%) keeps low-grip worlds
 * playable. The track carries a magnetically responsive under-layer, which
 * is what the magnet attracts — the same fiction on every material.
 */

/** (v26.3) The most AUTO's creep slows the ball (m/s²): enough to hold it on a drop, gently. */
const HOLD_DECEL = 12;
/** The hand's hold, if it's holding (and a number). A finger on the ball holds it to nothing. */
const holdOf = (input: BallInput): number => (input.stop ? 0 : input.hold !== undefined && Number.isFinite(input.hold) ? input.hold : Infinity);
/** (v26.5) A finger held on the ball slows it at up to this (m/s², more the faster it's going), then holds it still. */
const STOP_DECEL = 12, STOP_DECEL_PER = 0.6, STOP_DECEL_MAX = 38;

export interface BallInput {
  steer: number;        // -1..1 (right positive)
  magnet: boolean;
  jump: boolean;        // edge-triggered request
  driveLevel: number;   // 0 coast, 1 cruise, 2 push
  push?: number;        // 0..1 strength of a swipe-up push this frame (edge)
  brake?: number;       // 0..1 strength of a swipe-back brake this frame (edge)
  /** A sideways swipe this frame (edge): -1..1 across the gutter (+ = right), scaled by strength. */
  nudge?: number;
  /** (v26.3) AUTO creeping: a gentle hand on the ball holds it to no faster than this (m/s) while it rolls. */
  hold?: number;
  /** (v26.5) A finger held on the ball: it comes to a stop and stays there until you let go. */
  stop?: boolean;
}

export interface BallTuning {
  radius: number;
  mass: number;
  gravity: number;
  steerAccel: number;
  steerDirectFrac: number;
  airSteerAccel: number;
  driveAccel: [number, number, number];
  driveCap: [number, number, number];
  airDrag: number;          // k in a = -k|v|v
  airWeight: number;        // extra pull toward the floor when off the surface, in g at full speed (see WEIGHT)
  landBounce: number;       // share of the material's bounce kept when landing from the air (see WEIGHT)
  crossWeight: number;      // extra gravity across the gutter while rolling, in g (see HEAVY BALL)
  tiltMax: number;          // a full tilt leans that gravity over by this many degrees (see HEAVY BALL)
  groundWeight: number;     // extra press into the gutter floor while rolling, in g at speed (see WEIGHT)
  rollBounce: number;       // share of the material's bounce kept on bumps while rolling (see WEIGHT)
  hugReach: number;         // ...while the floor is within this many metres (see WEIGHT)
  hugWeight: number;        // pull back onto the floor just after a pop off a crest, in g (see WEIGHT)
  jumpWeight: number;       // share of the air weight on a flight you launched yourself (see WEIGHT)
  jumpSpeed: number;
  jumpCooldown: number;
  coyoteTime: number;
  magnetPressG: number;     // extra normal acceleration in contact, in g
  magnetBoostAccel: number; // forward push while the magnet is held on the track
  magnetBoostCap: number;   // boost fades out approaching this speed
  magnetAccel: number;      // max airborne attraction m/s^2
  magnetRange: number;      // metres
  magnetDrain: number;      // energy per second (energy 0..1)
  magnetRegen: number;
  magnetMinRestart: number;
  tubeFlowAccel: number;    // pneumatic push inside tubes (m/s^2)
  tubeFlowCap: number;      // ...fading out near this speed
  gutterCruise: number;     // open-gutter speed above which you ease back down (after a tube)
  turboDuration: number;    // seconds of turbo
  turboChargeTime: number;  // seconds holding the booster (with a full combo) to arm turbo
  maxSpeed: number;         // hard ceiling (m/s): keeps the simulation sane at extreme speeds
}

/**
 * INSANE physics (Auto Ball's INSANE mode only): the throttle turned way
 * up and the speed governors opened right out, for the most spectacular
 * runs the gutter can carry. Never used for a counted run.
 */
export const INSANE_TUNING: Partial<BallTuning> = {
  magnetBoostAccel: 58, magnetBoostCap: 180, magnetDrain: 0.035, magnetRegen: 0.6,
  gutterCruise: 150, tubeFlowCap: 160, tubeFlowAccel: 50,
  driveAccel: [0, 6, 10], driveCap: [0, 70, 110], jumpSpeed: 11, magnetAccel: 160, maxSpeed: 260,
};

export const DEFAULT_TUNING: BallTuning = {
  radius: 1.15,
  mass: 1,
  gravity: 9.81,
  steerAccel: 20,
  steerDirectFrac: 0.72,
  airSteerAccel: 13,
  driveAccel: [0, 2.6, 3.6],
  driveCap: [0, 30, 38],
  airDrag: 0.0006,
  airWeight: 2.0,
  landBounce: 0.3,
  crossWeight: 1.2,
  tiltMax: 65,
  groundWeight: 1.8,
  hugWeight: 10,
  hugReach: 2.2,
  rollBounce: 0.35,
  jumpWeight: 0.15,
  jumpSpeed: 8.6,
  jumpCooldown: 0.55,
  coyoteTime: 0.12,
  magnetPressG: 4.2,
  magnetBoostAccel: 30,   // (v9/v11) the beam on the track is your throttle: give it gas
  magnetBoostCap: 115,    // ~415 km/h: what a real ripper can reach
  magnetAccel: 115,
  magnetRange: 60,
  magnetDrain: 0.1,
  magnetRegen: 0.45,
  magnetMinRestart: 0.05,
  tubeFlowAccel: 24,
  tubeFlowCap: 72,
  gutterCruise: 62,
  turboDuration: 7,
  turboChargeTime: 1.0,
  maxSpeed: 160,
};

const tmpA = new Vector3();
const cP = new Vector3(), cT0 = new Vector3(), cT1 = new Vector3(), cU = new Vector3(), cR = new Vector3();
const tmpB = new Vector3();
const tmpC = new Vector3();
const jTmp = new Vector3();
const tmpQv = new Vector3();
const tmpQv2 = new Vector3();
const jA = new Vector3();
const jB = new Vector3();
// scratch vectors for the hot path (240 Hz, and many look-ahead steps a frame: no garbage)
const sA1 = new Vector3(), sA2 = new Vector3(), sA3 = new Vector3(), sA4 = new Vector3(), sA5 = new Vector3(), sA6 = new Vector3(), sA7 = new Vector3(), sA8 = new Vector3();
const tmpQ = new Quaternion();
/** Airborne tractor beam aims at this fraction of your sideways offset (0 = dead centre of the gutter). */
const AIR_BEAM_CENTRE = 0.2;
const WORLD_UP = new Vector3(0, 1, 0);

export class BallPhysics {
  readonly p = new Vector3();
  readonly v = new Vector3();
  readonly w = new Vector3();
  readonly q = new Quaternion();
  readonly tune: BallTuning;
  /** Projector for the gutter the ball is currently on (main course or a branch). */
  proj: TrackProjector;
  /** The gutter the ball is currently on. */
  track: Track;
  readonly tracks: Track[];
  readonly projs: TrackProjector[];
  /** Where two tracks share one hollow (tube splits / merges). */
  junctions: Junction[] = [];
  /** (v21) The pitfalls (from the Course): which gutter, where the break starts, which lower route. */
  pits: { gutter: number; s0: number; len: number; route: number }[] = [];
  /** Projection onto the main course (progress, checkpoints, finish). */
  get mainProj() { return this.projs[0]; }
  activeIndex = 0;
  // ---- Turbo combo: 3 swipes, hold the magnet booster, flick again ----
  pushCombo = 0;          // swipes in the current combo (0..3)
  comboTimer = 0;         // the combo fades if you stop swiping
  turboCharge = 0;        // seconds the booster has been held with a full combo
  turboArmed = false;
  turboArmTimer = 0;      // window to fire once armed
  turboTime = 0;          // seconds of turbo remaining
  /** (v20) Seconds of FLOW left (a full orb meter, game/orbs.ts), and the speed it carries you up to. */
  flowTime = 0;
  flowTarget = 0;
  /** (v21) Seconds of float left from a double jump: under the rim lid it stretches a jump, it can't lift it higher. */
  floatTime = 0;
  material: MaterialProfile;

  // Contact state
  readonly n = new Vector3(0, 1, 0);     // last contact normal (world)
  contact = false;
  contactSource: 'track' | 'obstacle' = 'track';
  sinceContact = 1;
  airborne = true;
  airborneTime = 0;
  normalAccel = 0;
  /** The share of normalAccel that's the heavy-ball extra (rolling resistance ignores it). */
  extraLoad = 0;
  slipSpeed = 0;
  private spinPrevN = new Vector3();
  private spinPrevValid = false;
  private lastClack = -1;
  private steerSmooth = 0;
  rollingState: RollingState = 'airborne';
  jumpTimer = 0;
  // Magnet
  magnetActive = false;
  magnetEngaged = false; // wanted & energy
  magnetEnergy = 1;
  magnetForce = 0;
  readonly magnetTarget = new Vector3();
  /** Caught by the safety net: the beam is lifting you back into the gutter. */
  netLift = false;
  private netTime = 0;
  private liftTime = 0;
  private liftSide = 1;
  magnetHasTarget = false;
  magnetSuppress = 0;
  boosting = false;
  pushTimer = 0;
  /** Speed still to take off from swipe-back brakes (m/s), and seconds since the last one. */
  brakeLeft = 0;
  nudgeTimer = 0;
  sinceBrake = 99;
  /** (v26.5) Brought to a stop by a finger on it, and not rolled on since: not stuck, just parked. */
  parked = false;
  private parkK = -1; private parkS = 0; private stopping = false;
  airJumpsLeft = 0;
  /** This flight was launched by the player's own jump (it keeps a long, light arc). */
  ownFlight = false;
  private magnetRamp = 0;
  wasMagnetAirborne = false;
  // Medium
  submersion = 0;
  inTunnel = false;
  lastSeamIndex = -1;
  driveLevel = 1;
  t = 0;
  events: SensoryEvent[] = [];
  readonly I: number;
  /** What the ball is made of (balls.ts). Steel is the tuned reference: every trait is 1 for it. */
  kind: BallKind = BALLS.steel;

  constructor(tracks: Track | Track[] | { all: Track[]; junctions?: Junction[]; pits?: { gutter: number; s0: number; len: number; route: number }[] }, material: MaterialProfile, tune: Partial<BallTuning> = {}) {
    this.tune = { ...DEFAULT_TUNING, ...tune };
    this.material = material;
    if (tracks instanceof Track) this.tracks = [tracks];
    else if (Array.isArray(tracks)) this.tracks = tracks;
    else { this.tracks = tracks.all; this.junctions = tracks.junctions ?? []; this.pits = tracks.pits ?? []; }
    this.projs = this.tracks.map((t) => new TrackProjector(t));
    this.track = this.tracks[0];
    this.proj = this.projs[0];
    this.I = 0.4 * this.tune.mass * this.tune.radius * this.tune.radius;
    this.near = this.tracks.map(() => true);
    // (v23) a course with a colony under it has dozens of gutters: a coarse grid of where each
    // one runs, so the ball only measures itself against the ones near it
    if (this.tracks.length > 6) {
      const C = BallPhysics.NEAR_CELL, cells = new Map<number, Set<number>>();
      this.tracks.forEach((tr, i) => {
        for (let s = 0; s <= tr.length + 15; s += 15) {
          const k = tr.idx(Math.min(s, tr.length)) * 3, cx = Math.floor(tr.P[k] / C), cz = Math.floor(tr.P[k + 2] / C);
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const key = (cx + dx) * 100003 + (cz + dz);
            (cells.get(key) ?? cells.set(key, new Set()).get(key)!).add(i);
          }
        }
      });
      this.nearCells = new Map([...cells].map(([k, v]) => [k, [...v]]));
    }
  }
  /** (v23) Gutters near the ball (all of them on a small course). */
  near: boolean[] = [];
  private nearCells: Map<number, number[]> | null = null;
  private static readonly NEAR_CELL = 60;
  private static readonly NONE: number[] = [];
  private nearMark: boolean[] = [];
  /** Mark which gutters are near the ball now; a gutter coming near is found afresh (its projector may be far behind). */
  private updateNear() {
    if (!this.nearCells) return;
    const C = BallPhysics.NEAR_CELL, list = this.nearCells.get(Math.floor(this.p.x / C) * 100003 + Math.floor(this.p.z / C)) ?? BallPhysics.NONE;
    const m = this.nearMark;
    for (let i = 0; i < this.tracks.length; i++) m[i] = false;
    for (const i of list) m[i] = true;
    m[this.activeIndex] = true;
    for (let i = 0; i < this.tracks.length; i++) {
      if (m[i] === this.near[i]) continue;
      this.near[i] = m[i];
      if (m[i]) this.projs[i].relocate(this.p.x, this.p.y, this.p.z);
      else this.projs[i].along = 1e9; // (far away: nothing reads it as close)
    }
    // the main course and its colony all run on the main course's metres: deep down a tube, aim
    // the others at the same metres (a projector left behind would lock onto a loop overhead)
    const at = this.track, t = at.layout.guide || this.activeIndex === 0 ? at.tAtS(this.proj.s) : NaN;
    if (Number.isFinite(t)) for (let i = 0; i < this.tracks.length; i++) {
      if (i === this.activeIndex || !this.near[i]) continue;
      const tr = this.tracks[i], g = tr.layout.guide;
      if (i === 0 || (g && t >= g.t0 && t <= g.t1)) this.projs[i].hint = Math.round(tr.sAtT(t) / tr.ds);
    }
    // (v26.1) but where the gutter you're on runs through another one (a junction, designed or
    // not), aim that one at its own part of it: the same metres above can be somewhere else
    const ai = this.activeIndex, sA = this.proj.s;
    for (const j of this.junctions) {
      if (j.a === j.b) continue;
      const o = j.a === ai && sA >= j.aS[0] - 4 && sA <= j.aS[1] + 4 ? j.b : j.b === ai && sA >= j.bS[0] - 4 && sA <= j.bS[1] + 4 ? j.a : -1;
      if (o < 0 || !this.near[o]) continue;
      const r = o === j.b ? j.bS : j.aS, pj = this.projs[o], tr = this.tracks[o], s0 = pj.hint * tr.ds;
      if (s0 < r[0] - 4 || s0 > r[1] + 4) pj.hint = Math.round(Math.max(r[0], Math.min(r[1], s0)) / tr.ds);
    }
  }

  /**
   * A look-ahead ball (Auto Ball's racing line): it simulates where the ball
   * is going but never changes the course, so no pads light and no hologram
   * boosts are used up. The caller restores the obstacle clock afterwards.
   */
  predict = false;
  private static readonly NO_COPY = new Set(['tracks', 'projs', 'proj', 'track', 'tune', 'material', 'I', 'events', 'junctions', 'predict', 'nearCells', 'nearMark', 'jProjs']);
  /** Become an exact copy of another ball on the same course (for look-ahead). */
  copyStateFrom(o: BallPhysics) {
    const self = this as unknown as Record<string, unknown>, src = o as unknown as Record<string, unknown>;
    for (const k of Object.keys(src)) {
      if (BallPhysics.NO_COPY.has(k)) continue;
      const a = src[k], b = self[k];
      if (a instanceof Vector3 && b instanceof Vector3) b.copy(a);
      else if (a instanceof Quaternion && b instanceof Quaternion) b.copy(a);
      else if (Array.isArray(a)) self[k] = a.map((x) => (Array.isArray(x) ? [...x] : x));
      else if (a === null || typeof a !== 'object') self[k] = a;
    }
    o.projs.forEach((pj, i) => this.projs[i].copyFrom(pj));
    this.track = this.tracks[this.activeIndex];
    this.proj = this.projs[this.activeIndex];
    this.events.length = 0;
  }

  /** Place the ball at rest (or with a speed) on the floor at arc length s. */
  placeAt(s: number, speed = 0, x = 0, trackIndex = 0) {
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    this.activeIndex = Math.min(trackIndex, this.tracks.length - 1);
    this.track = this.tracks[this.activeIndex]; this.proj = this.projs[this.activeIndex];
    this.track.frameAtS(s, P, T, U, R);
    this.p.copy(P).addScaledVector(U, this.tune.radius + 0.002).addScaledVector(R, x);
    this.v.copy(T).multiplyScalar(speed);
    // rolling without slipping: w = (n x v) / r
    this.w.copy(U).cross(this.v).multiplyScalar(1 / this.tune.radius);
    this.n.copy(U);
    this.netLift = false; this.netTime = 0; this.recalling = false; this.ownFlight = false;
    this.proj.reset(s);
    this.proj.project(this.p.x, this.p.y, this.p.z);
    for (let i = 0; i < this.projs.length; i++) { if (i === this.activeIndex) continue; this.projs[i].relocate(this.p.x, this.p.y, this.p.z); this.projs[i].project(this.p.x, this.p.y, this.p.z); }
    this.near = this.tracks.map(() => true);
    this.updateNear();
    this.contact = true;
    this.airborne = false;
    this.sinceContact = 0;
    this.airborneTime = 0;
    this.magnetEnergy = 1;
    this.magnetActive = false;
    this.magnetEngaged = false;
    this.jumpTimer = 0;
    this.lastSeamIndex = -1;
    this.rollingState = 'rolling';
    this.spinPrevValid = false;
    this.steerSmooth = 0;
    this.brakeLeft = 0; this.sinceBrake = 99; this.parked = false; this.stopping = false;
    this.pushCombo = 0; this.comboTimer = 0; this.turboCharge = 0; this.turboArmed = false; this.turboTime = 0;
    this.flowTime = 0; this.floatTime = 0;
  }

  /**
   * Top-speed multiplier: 2x during turbo, easing back over its last second;
   * FLOW adds 40% (both at once tops out at 2.2x).
   */
  turboMul() { return Math.min(2.2, 1 + Math.min(1, this.turboTime) + 0.4 * Math.min(1, this.flowTime)); }

  /**
   * FLOW (v20): the orb meter is full. For `seconds` the ball surges about 40%
   * faster than it was going (at least 10 m/s more, at most 28), every top
   * speed rises to let it, and the booster refills. A reward: no control is
   * taken away, and it eases off over its last second.
   */
  startFlow(seconds: number) {
    const v0 = Math.max(0, this.v.dot(this.proj.T));
    if (this.flowTime <= 0) {
      this.flowTarget = Math.min(140, Math.max(v0 * 1.4, v0 + 10), v0 + 28);
      if (this.contact && v0 > 0) this.v.addScaledVector(this.proj.T, 4);
      this.emit('FLOW_START', 1, v0);
    }
    this.flowTime = Math.max(this.flowTime, seconds);
  }

  private emit(type: SensoryEvent['type'], intensity: number, magnitude?: number, source?: string, sharpness?: number) {
    this.events.push({ type, t: this.t, intensity: Math.max(0, Math.min(1, intensity)), magnitude, source, material: this.material.id, ball: this.kind.id, sharpness });
  }

  /**
   * Local SDF and world-space normal at the ball centre. Inside a junction
   * the hollow is the union of both tracks' hollows (max of the two SDFs), so
   * a tube can split in two and you roll into whichever side you steer for.
   */
  private sdfAndNormal(out: Vector3, includeObstacles = true, visibleOnly = false): number {
    const d = this.sdfTrack(this.activeIndex, out, includeObstacles, visibleOnly);
    if (!this.junctions.length) return d;
    const ai = this.activeIndex, sA = this.proj.s;
    for (const j of this.junctions) {
      let other = -1, oS: [number, number] | null = null;
      if (j.a === ai && sA >= j.aS[0] && sA <= j.aS[1]) { other = j.b; oS = j.bS; }
      else if (j.b === ai && sA >= j.bS[0] && sA <= j.bS[1]) { other = j.a; oS = j.aS; }
      if (other < 0 || !oS) continue;
      const po = this.junctionProj(j, other);
      // (v26.1) look for it from inside its own part of the junction (as the lining is cut away,
      // trackMesh.ts): a winding tube can pass by itself, and a stale search would settle there
      if (po.s < oS[0] - 4 || po.s > oS[1] + 4) po.reset(Math.max(oS[0], Math.min(oS[1], po.s)));
      po.project(this.p.x, this.p.y, this.p.z);
      const tl = this.tracks[other].length;
      if (po.s < Math.max(0.3, oS[0]) || po.s > Math.min(tl - 0.3, oS[1]) || Math.abs(po.along) > 3) continue;
      // Junction solid = (walls of A minus hollow of B) + (walls of B minus hollow of A):
      //   sdf = min( max(dA, cB), max(dB, cA) ),  c = depth inside a hollow.
      // ((v26.1) where two stretches merely run through each other, only the hollow you can see
      // counts: an open gutter's ends at its rims, as its lining is cut, trackMesh.ts)
      // ((v26.1) where they only graze: no shared hollow, just the other's walls where they bulge in)
      if (j.solid) {
        const dB = this.sdfTrack(other, jTmp, includeObstacles, true, po);
        if (dB < d) { out.copy(jTmp); return dB; }
        return d;
      }
      const vis = !!j.overlap;
      const cA = this.depthTrack(ai, jA, false, this.proj, vis), cB = this.depthTrack(other, jB, false, po, vis);
      const dB = this.sdfTrack(other, jTmp, includeObstacles, visibleOnly, po);
      const t1 = Math.max(d, cB), t2 = Math.max(dB, cA);
      let res: number;
      if (t1 <= t2) {
        if (cB > d) this.depthTrack(other, out, true, po, vis);
        res = t1;
      } else {
        if (cA > dB) this.depthTrack(ai, out, true, this.proj, vis); else out.copy(jTmp);
        res = t2;
      }
      if (j.overlap) return res;
      // a tube split: the divider grows up from the floor; above it the two pipes share one hollow
      const fill = splitFill(this.tracks[ai], sA, this.tracks[other], po.s, this.proj.x, this.proj.y);
      if (fill) {
        if (fill.d > res) {
          out.set(0, 0, 0).addScaledVector(this.proj.R, fill.gx).addScaledVector(this.proj.U, fill.gy).normalize();
          res = fill.d;
        }
        // (v22) and the shared hollow's own skin wherever it runs outside both gutters' hollows
        // (its roof from crown to crown, over the cusp where the two pipes meet): a ball riding
        // the roof through a merge stays in, it doesn't go out through the top
        const th = this.track.profile.th, skin = Math.max(fill.d, -fill.d - th, cA, cB);
        if (skin < res) {
          const sg = fill.d > -th / 2 ? 1 : -1;
          out.set(0, 0, 0).addScaledVector(this.proj.R, sg * fill.gx).addScaledVector(this.proj.U, sg * fill.gy).normalize();
          res = skin;
        }
      }
      return res;
    }
    return d;
  }

  /** (v26.1) The projector for the far side of a junction: the gutter's own, or, where one
   * gutter runs through itself (a loop's way out beside its way in), one of the junction's own. */
  private jProjs = new Map<Junction, TrackProjector>();
  private junctionProj(j: Junction, other: number): TrackProjector {
    if (j.a !== j.b) return this.projs[other];
    let p = this.jProjs.get(j);
    if (!p) { p = new TrackProjector(this.tracks[other]); p.reset(j.a === this.activeIndex && this.proj.s >= j.aS[0] && this.proj.s <= j.aS[1] ? j.bS[0] : j.aS[0]); this.jProjs.set(j, p); }
    return p;
  }

  /** Depth inside a track's hollow; optional world gradient (points deeper inside). */
  private depthTrack(index: number, grad: Vector3, withGrad: boolean, pj?: TrackProjector, visible = false): number {
    const pr = pj ?? this.projs[index], tr = this.tracks[index];
    const f = visible ? (a: number, b: number, c: number) => tr.visibleDepthLocal(a, b, c) : (a: number, b: number, c: number) => tr.channelDepthLocal(a, b, c);
    const d = f(pr.s, pr.x, pr.y);
    if (!withGrad) return d;
    const e = 0.01;
    const gs = (f(pr.s + e, pr.x, pr.y) - f(pr.s - e, pr.x, pr.y)) / (2 * e);
    const gx = (f(pr.s, pr.x + e, pr.y) - f(pr.s, pr.x - e, pr.y)) / (2 * e);
    const gy = (f(pr.s, pr.x, pr.y + e) - f(pr.s, pr.x, pr.y - e)) / (2 * e);
    grad.set(0, 0, 0).addScaledVector(pr.T, gs).addScaledVector(pr.R, gx).addScaledVector(pr.U, gy);
    const l = grad.length();
    if (l > 1e-6) grad.multiplyScalar(1 / l); else grad.copy(pr.U);
    return d;
  }

  private sdfTrack(index: number, out: Vector3, includeObstacles: boolean, visibleOnly: boolean, pj?: TrackProjector): number {
    const pr = pj ?? this.projs[index];
    const tr = this.tracks[index];
    const s = pr.s, x = pr.x, y = pr.y;
    const f = (a: number, b: number, c: number) => tr.sdfLocal(a, b, c, includeObstacles, visibleOnly);
    const d = f(s, x, y);
    const e = 0.01;
    const gs = (f(s + e, x, y) - f(s - e, x, y)) / (2 * e);
    const gx = (f(s, x + e, y) - f(s, x - e, y)) / (2 * e);
    const gy = (f(s, x, y + e) - f(s, x, y - e)) / (2 * e);
    out.set(0, 0, 0).addScaledVector(pr.T, gs).addScaledVector(pr.R, gx).addScaledVector(pr.U, gy);
    const len = out.length();
    if (len > 1e-6) out.multiplyScalar(1 / len);
    else out.copy(pr.U);
    return d;
  }

  step(dt: number, input: BallInput) {
    for (const t of this.tracks) t.time += dt; // (a look-ahead ball's caller puts the clock back)
    if (this.recalling) { this.recallStep(dt); return; }
    const tu = this.tune;
    const m = tu.mass;
    const r = tu.radius;
    const mat = this.material;
    this.t += dt;
    this.driveLevel = input.driveLevel;
    this.selectTrack();
    const pr = this.proj;
    const grounded = this.sinceContact <= tu.coyoteTime;

    // ---- Tunnel enter/exit events (acoustics) ----
    const tun = (this.track.isTunnel(pr.s) || this.track.isTube(pr.s)) && Math.abs(pr.x) < this.track.halfWidthAt(pr.s) + 0.5;
    if (tun !== this.inTunnel) { this.emit(tun ? 'TUNNEL_ENTER' : 'TUNNEL_EXIT', 1); this.inTunnel = tun; }

    // ---- Forces -> velocity ----
    const acc = tmpA.set(0, -tu.gravity, 0);
    // Air drag (game-scaled)
    const sp = this.v.length();
    acc.addScaledVector(this.v, -tu.airDrag * this.kind.air * sp); // (a light ball feels the air more)

    // ---- WEIGHT: a heavy steel ball comes back down on its own ----
    // Real gravity alone lets a fast ball skim a long way off every crest (a
    // ball at 100 m/s leaves any crest gentler than a kilometre in radius, and
    // then hangs). So once it's off the surface the ball gets heavier: extra
    // pull toward the gutter floor, growing with speed and easing in over the
    // first moment (a hop still feels like a hop). No beam needed to come down.
    // (the beam, when held, does its own controlled pulling: no doubling up)
    // (v21) a double jump's float: under the rim it can't take you higher, so it holds
    // you up instead, nearly weightless for a moment: a short jump stretched over a pit
    if (this.floatTime > 0) {
      this.floatTime -= dt;
      if (this.contact) this.floatTime = 0;
      else acc.addScaledVector(WORLD_UP, tu.gravity * 0.8 * Math.min(1, this.floatTime / 0.15 + 0.2));
    }
    if (!this.netLift && !this.magnetActive && this.floatTime <= 0 && this.sinceContact > tu.coyoteTime && tu.airWeight > 0) {
      // (v23, founder: "the ball just leaves the ground too easily ... it needs more weight ...
      // a very smooth, fun, fast ride": in a pipe too, wherever its floor faces up; a colony
      // tube's own pull (colonyHold) does it there)
      const piped = this.track.tubeAt(pr.s) > 0.5;
      // (in a pipe: back onto the surface it came off (floor or wall), never up onto a roof)
      const skip = piped && (!!this.track.layout.guide || this.n.y < 0.2);
      // (a designed gap jump keeps the flight it was built for)
      let nearGap = false;
      for (let d = -30; d <= 30 && !nearGap; d += 6) if (this.track.isGap(pr.s + d)) nearGap = true;
      if (!skip && !nearGap && pr.U.y > 0.25) {
        // a pop off a bump comes straight back down; your own jump eases in and
        // stays light, so a long jump still carries to the far side ((v26.2) and the 15% more
        // weight leaves your own jumps as they were: a double jump still clears a sinkhole)
        const ramp = this.ownFlight ? tu.jumpWeight * Math.min(1, (this.sinceContact - tu.coyoteTime) / 0.18) : 1;
        // heavier still the higher it gets above the floor: it never hangs up there
        const k = tu.airWeight * this.kind.heft * (this.ownFlight ? 1 : WEIGHT.all) * (0.45 + Math.max(0, Math.min(1, (sp - 18) / 45))) * (1 + 0.35 * Math.max(0, Math.min(4, pr.y - 1.5)));
        // toward the floor of the gutter below (on a banked track that's not quite straight down)
        acc.addScaledVector(piped ? this.n : pr.U, -tu.gravity * k * ramp);
      }
    }

    // ...and while it rolls it's heavy too: pressed into the gutter floor, so it
    // holds its line over bumps and crests at speed instead of skipping along
    // (full on the floor, fading to nothing up a vertical wall, so wall rides
    // still work; not in pipes, not on a kicker into a gap, not under the beam)
    // A pop off a crest at speed (not your jump) is hugged straight back down
    // while the floor is still right under it: the ball follows the hump
    // instead of skipping off it. Higher than that it's in the air (WEIGHT above).
    if (tu.groundWeight > 0 && !this.netLift && !this.magnetActive && this.sinceContact < 0.5 && !(this.ownFlight && this.sinceContact >= 0.03)) {
      const nU = this.n.dot(pr.U);
      // ((v23) in a pipe too, on its floor: not up its walls or over its roof, where you ride it)
      const piped = this.track.tubeAt(pr.s) > 0.5;
      if (nU > (piped ? 0.75 : 0) && (!piped || pr.U.y > 0.25)) {
        let nearGap = false;
        for (let d = 0; d <= 36 && !nearGap; d += 6) if (this.track.isGap(pr.s + d)) nearGap = true;
        if (!nearGap) {
          const fast = Math.max(0, Math.min(1, (sp - 15) / 35));
          let k = 0;
          // (only at speed, where it skips: a slow roll keeps its natural pace)
          if (this.sinceContact < 0.03) k = tu.groundWeight * this.kind.heft * WEIGHT.all * fast;
          else if (this.sdfAndNormal(sA8) - r < tu.hugReach) k = tu.hugWeight * this.kind.heft * WEIGHT.all * (0.3 + 0.7 * fast);
          acc.addScaledVector(this.n, -tu.gravity * k * nU);
        }
      }
    }

    // ---- HEAVY BALL: the gutter in your hands ----
    // Gravity across the gutter (down the walls and into the floor) is heavier
    // than gravity along it. Tilting a hand-held gutter rolls a heavy ball over
    // and it sits up the wall; level it and the ball swings back to the middle
    // and settles. Downhill speed (the along-track part) is untouched, so the
    // courses keep their pace. Rolling only: in the air the WEIGHT rules apply.
    let extraIn = 0;
    let tiltG = 0; // the heavy cross-gravity here, for tilt steering (0 = not in an open gutter)
    if (tu.crossWeight > 0 && this.sinceContact < 0.03 && !this.netLift && pr.U.y > 0.25 && this.track.tubeAt(pr.s) <= 0.5) {
      let nearGap = false;
      for (let d = 0; d <= 36 && !nearGap; d += 6) if (this.track.isGap(pr.s + d)) nearGap = true;
      if (!nearGap) {
        // gravity minus its along-track part, scaled up
        const gT = -tu.gravity * pr.T.y;
        // Full everywhere, except up a built-up wall (a vert ramp, the outside of
        // a fast corner): those are made for riding high, so there it fades out
        // as the wall steepens. (Not under water: buoyancy carries it there.)
        const nU = this.n.dot(pr.U);
        const myWall = this.track.wallsAt(pr.s)[pr.x > 0 ? 1 : 0];
        const builtUp = myWall > this.track.profile.H + 1;
        const k = tu.crossWeight * this.kind.heft * (builtUp ? Math.max(0, Math.min(1, (nU - 0.35) / 0.4)) : 1) * (this.submersion > 0.05 ? 0 : 1);
        const gx = -pr.T.x * gT, gy = -tu.gravity - pr.T.y * gT, gz = -pr.T.z * gT;
        acc.x += gx * k; acc.y += gy * k; acc.z += gz * k;
        extraIn = -(gx * this.n.x + gy * this.n.y + gz * this.n.z) * k;
        tiltG = Math.hypot(gx, gy, gz) * (1 + k);
      }
    }
    this.extraLoad += (Math.max(0, extraIn) - this.extraLoad) * Math.min(1, dt * 30);
    this.colonyHold(acc);

    // Medium: water (buoyancy, drag toward flow)
    this.updateMedium(acc, dt);

    // Tangent-plane axes from last contact normal
    const n = this.n;
    const Tt = tmpB.copy(pr.T).addScaledVector(n, -pr.T.dot(n));
    if (Tt.lengthSq() < 1e-6) Tt.copy(pr.T);
    Tt.normalize();
    const Rt = tmpC.copy(pr.R).addScaledVector(n, -pr.R.dot(n));
    if (Rt.lengthSq() < 1e-6) Rt.copy(pr.R);
    Rt.normalize();
    // Inside a tube the camera rolls with you, so "right" is always to your
    // right around the pipe: steering carries you up the wall and over the top.
    if (this.track.tubeAt(pr.s) > 0.5) { Rt.copy(Tt).cross(n); if (Rt.lengthSq() < 1e-6) Rt.copy(pr.R); Rt.normalize(); }

    if (grounded) {
      // Steering through the gyro core (torque) + direct field component
      // steering stops adding sideways speed past ~12 m/s, so a held tilt
      // carries you up a wall instead of spinning you round a pipe like a centrifuge
      const vlat = this.v.dot(Rt);
      // Steering authority grows with speed (like a car's grip): at cruising and
      // turbo speeds you need much more sideways force to place the ball.
      const speedK = 1 + Math.max(0, Math.min(1.6, (sp - 18) / 28));
      // ...and the sideways speed it can add grows too (still capped, so a held
      // tilt carries you up a wall rather than spinning you round a pipe)
      const latCap = 9 + Math.min(10, sp * 0.12);
      // TRACTION GRADIENT (v6): on the walls you get full, sharp grip (riding
      // high at speed); down on the middle of the floor the ball is a touch
      // slippery and the steering is smoothed, so dodging isn't twitchy.
      // It blends continuously from the floor centre up the curve.
      const flA = this.track.profileAt(pr.s).a;
      const tubeHere = this.track.tubeAt(pr.s);
      const wallness = Math.max(tubeHere, Math.min(1, Math.max(0, (Math.abs(pr.x) - flA * 0.45) / (flA * 0.55 + this.track.profile.rc * 0.5))));
      const ease = wallness * wallness * (3 - 2 * wallness);
      // smooth the steering input low down (slower response), crisp up high
      // (tilting the gutter needs no smoothing: the heavy ball's own inertia is the smoothing)
      // ((v26.5) a finger on the ball holds it where it is: no steering it from under your finger)
      this.steerSmooth += ((input.stop ? 0 : input.steer) - this.steerSmooth) * Math.min(1, dt * (tiltG > 0 ? 14 : 5 + 20 * ease));
      const steerIn = this.steerSmooth;
      const latFade = Math.max(0, Math.min(1, 1 - (Math.sign(steerIn) * vlat - latCap) / 5));
      let st = steerIn * tu.steerAccel * speedK * latFade * (0.6 + 0.4 * ease);
      if (tiltG > 0) {
        // TILT = TILTING THE GUTTER: a full tilt leans the heavy gravity over by
        // tiltMax, sideways (level, not along the wall). The ball rolls over and
        // sits up the wall where its slope matches your tilt; level the phone and
        // it swings back down to the middle. At speed the lean grows a little so
        // you can still place it through fast sections.
        const lean = Math.sin(tu.tiltMax * Math.PI / 180) * (1 + 0.5 * Math.max(0, Math.min(1, (sp - 20) / 40)));
        const side = sA3.copy(pr.R).addScaledVector(pr.T, -pr.R.dot(pr.T)).normalize();
        acc.addScaledVector(side, steerIn * tiltG * lean);
        st = 0; // (no gyro push: friction spins it up, as a rolling ball does)
      } else acc.addScaledVector(Rt, st * tu.steerDirectFrac);
      // Grip assist: sideways sliding settles quickly when you ease off the
      // tilt, so the ball goes where you point it instead of wandering.
      // (only on the flat floor: on a wall, sideways motion IS the ride up the corner and must keep its energy)
      const onFloor = 1 - Math.max(0, Math.min(1, (Math.abs(pr.x) - flA * 0.6) / (flA * 0.5)));
      acc.addScaledVector(Rt, -vlat * 0.5 * onFloor * (1 - Math.min(1, Math.abs(steerIn)))); // a little slippery on the floor
      // Δω = (n × dir)/r * Δv ; scale 3.5 so friction delivers ~the requested linear accel
      const gyro = st * (1 - tu.steerDirectFrac) * 3.5 / r * dt;
      const axis = sA1.copy(n).cross(Rt);
      this.w.addScaledVector(axis, gyro);
      // Propulsion (never braking): fades out approaching the level's cap speed
      const lvl = input.stop ? 0 : Math.max(0, Math.min(2, input.driveLevel | 0));
      const vf = this.v.dot(Tt);
      const fade = Math.max(0, Math.min(1, (Math.min(tu.driveCap[lvl] * this.turboMul(), this.lowCap()) - vf) / 6));
      const da = tu.driveAccel[lvl] * fade;
      if (da > 0) {
        acc.addScaledVector(Tt, da * 0.3);
        const ax2 = sA2.copy(n).cross(Tt);
        this.w.addScaledVector(ax2, da * 0.7 * 3.5 / r * dt);
      }
    } else {
      // In the air you can still steer; holding the magnet gives extra authority
      // so you can line up your landing while the beam pulls you down.
      // AERIAL CONTROL (v5): flying is part of the game. Steering in the air
      // carves your heading like a glider (turns the horizontal velocity at
      // full speed) AND pushes sideways, so you can send it off a wall and fly
      // it back down onto the course. The beam adds a little more.
      const inTubeAir = this.track.tubeAt(pr.s) > 0.5;
      const k = (this.magnetActive ? 1.4 : 1) * (1 + Math.max(0, Math.min(0.6, (sp - 18) / 40)));
      {
        // the push only bends your path (across your motion), it never adds speed
        const ax = inTubeAir ? Rt : pr.R;
        const vl = this.v.length();
        const px = ax.x, py = ax.y, pz = ax.z;
        const along = vl > 1e-3 ? (px * this.v.x + py * this.v.y + pz * this.v.z) / vl : 0;
        const kk = input.steer * tu.airSteerAccel * k;
        acc.x += (px - (vl > 1e-3 ? along * this.v.x / vl : 0)) * kk;
        acc.y += (py - (vl > 1e-3 ? along * this.v.y / vl : 0)) * kk;
        acc.z += (pz - (vl > 1e-3 ? along * this.v.z / vl : 0)) * kk;
      }
      if (!inTubeAir && Math.abs(input.steer) > 0.02) {
        const vx = this.v.x, vz = this.v.z;
        const hs = Math.hypot(vx, vz);
        if (hs > 2) {
          // yaw the horizontal velocity: positive steer = toward the track's right
          // (own scalars only: shared scratch vectors may hold gravity at this point)
          const sideSign = Math.sign(pr.R.x * -vz + pr.R.z * vx) || 1;
          const vh = { x: vx, z: vz };
          const ang = input.steer * 0.7 * k * dt * sideSign;
          const c = Math.cos(ang), sn = Math.sin(ang);
          const nx = vh.x * c - vh.z * sn, nz = vh.x * sn + vh.z * c;
          this.v.x = nx; this.v.z = nz;
        }
      }
    }

    // ---- Pneumatic tubes: an air current carries you along inside a pipe ----
    {
      const tk = this.track.tubeAt(pr.s);
      const vf = this.v.dot(pr.T);
      const turboK = this.turboMul();
      // the current goes calm approaching and through a split, so you have time to pick a side
      let calm = false;
      for (const j of this.junctions) {
        if (j.bS[0] !== 0 || j.sink || j.overlap) continue; // only split starts (not merges, nor sinkholes)
        if (this.activeIndex === j.a && pr.s > j.aS[0] - 60 && pr.s < j.aS[1]) calm = true;
        if (this.activeIndex === j.b && pr.s < j.bS[1]) calm = true;
      }
      if (tk > 0.3) {
        // WARP: tubes fire you along at up to ~260 km/h (a gentle 100 km/h current near splits)
        const capHere = this.track.warpCap[Math.max(0, Math.min(this.track.n - 1, Math.round(pr.s / this.track.ds)))] || tu.tubeFlowCap;
        // ((v26.3) creeping, the current carries you only at your own crawl)
        const fade = Math.max(0, Math.min(1, (Math.min((calm ? Math.min(28, capHere) : capHere) * turboK, holdOf(input)) - vf) / 10));
        acc.addScaledVector(pr.T, tu.tubeFlowAccel * (turboK > 1 ? 1.6 : 1) * fade * Math.min(1, (tk - 0.3) / 0.5));
      } else if (vf > tu.gutterCruise * turboK && !this.boosting) {
        // back out in the open gutter the air brakes ease you down to cruising speed (~1 s)
        acc.addScaledVector(pr.T, -(vf - tu.gutterCruise * turboK) * 0.9);
      }
      // turbo drives you on toward double cruising speed in the open too
      if (this.turboTime > 0 && tk <= 0.3) {
        const tf = Math.max(0, Math.min(1, (tu.gutterCruise * turboK - vf) / 10));
        acc.addScaledVector(pr.T, 16 * tf * (turboK - 1));
      }
      // FLOW carries you up to its own surge speed (anywhere: open gutter or pipe)
      if (this.flowTime > 0 && this.sinceContact < 0.1) {
        const ff = Math.max(0, Math.min(1, (Math.min(this.flowTarget, holdOf(input)) - vf) / 6)) * Math.min(1, this.flowTime);
        acc.addScaledVector(pr.T, 9 * ff);
      }
      // (v21) a lower level's slow current: fall a level and you ride it at its pace
      const capL = this.lowCap();
      if (vf > capL) acc.addScaledVector(pr.T, -Math.min(30, (vf - capL) * 1.5));
    }

    // ---- Chain lift: a coaster lift hill hauls you up at a steady speed ----
    {
      const li = this.track.lift[Math.max(0, Math.min(this.track.n - 1, Math.round(pr.s / this.track.ds)))];
      if (li > 0 && this.sinceContact < 0.1) {
        const vf = this.v.dot(pr.T);
        // the chain grabs you and holds its speed (it hauls a slow ball up and
        // reins in a fast one, so every crest is taken at the same float speed)
        acc.addScaledVector(pr.T, Math.max(-40, Math.min(30, (li - vf) * 6)) + tu.gravity * Math.max(0, pr.T.y));
        // and keeps you in the centre of the chain
        acc.addScaledVector(pr.R, -pr.x * 3 - this.v.dot(pr.R) * 2);
        // clack-clack-clack every 1.2 m of chain
        const ci = Math.floor(pr.s / 1.2);
        if (ci !== this.lastClack) { this.lastClack = ci; this.emit('LIFT_CLACK', 0.6, vf); }
      }
    }

    // ---- Swipe push: a physical shove that rolls the ball faster ----
    // Swipes stack into a combo of up to three. With a full combo, holding the
    // magnet booster for a second ARMS turbo; the next flick fires it: every top
    // speed doubles for a few seconds.
    this.pushTimer -= dt;
    this.comboTimer -= dt;
    if (this.comboTimer <= 0 && !this.turboArmed) { this.pushCombo = 0; this.turboCharge = 0; }
    if (this.turboArmed) { this.turboArmTimer -= dt; if (this.turboArmTimer <= 0) { this.turboArmed = false; this.pushCombo = 0; this.turboCharge = 0; } }
    if (this.turboTime > 0) { this.turboTime -= dt; if (this.turboTime <= 0) { this.turboTime = 0; this.emit('TURBO_END', 1); } }
    if (this.flowTime > 0) {
      this.flowTime -= dt;
      this.magnetEnergy = Math.min(1, this.magnetEnergy + 0.5 * dt);
      if (this.flowTime <= 0) { this.flowTime = 0; this.emit('FLOW_END', 1); }
    }
    if (input.push && input.push > 0 && grounded && this.pushTimer <= 0) {
      const fwd = tmpA.copy(Tt);
      if (this.turboArmed) {
        // TURBO!
        this.turboArmed = false; this.pushCombo = 0; this.turboCharge = 0;
        this.turboTime = tu.turboDuration;
        const dv = 14 * this.pushRoom(fwd);
        this.v.addScaledVector(fwd, dv);
        this.w.addScaledVector(new Vector3().copy(n).cross(fwd), dv / r);
        this.emit('TURBO_START', 1, dv);
      } else {
        this.pushCombo = Math.min(3, this.pushCombo + 1);
        this.comboTimer = 6;
        // each swipe in a combo shoves a little harder
        const dv = (4 + 5 * Math.min(1, input.push)) * (1 + 0.2 * (this.pushCombo - 1)) * this.pushRoom(fwd);
        this.v.addScaledVector(fwd, dv);
        this.w.addScaledVector(new Vector3().copy(n).cross(fwd), dv / r);
        this.emit('PUSH', Math.min(1, input.push), dv);
      }
      this.pushTimer = 0.25;
    }

    // ---- Swipe-back brake: drag a finger back over the ball to slow it ----
    // Each swipe asks for a slice of your speed (about a sixth, plus a bit), taken
    // off smoothly over a third of a second while you're on the track, like
    // pressing a palm on a rolling ball. Swipe again and again and it stops.
    this.sinceBrake += dt;
    if (input.brake && input.brake > 0 && grounded) {
      const want = sp * (0.12 + 0.08 * Math.min(1, input.brake)) + 2.5;
      this.brakeLeft = Math.min(sp + 1, this.brakeLeft + want);
      this.sinceBrake = 0;
      if (this.turboTime > 0) { this.turboTime = 0; this.emit('TURBO_END', 1); }
      this.emit('BRAKE', Math.min(1, input.brake), want);
    }
    if (this.brakeLeft > 0) {
      if (!grounded) this.brakeLeft = Math.max(0, this.brakeLeft - 30 * dt);
      else {
        const vNow = this.v.length();
        const dec = Math.min(this.brakeLeft, 38 * dt, vNow);
        this.brakeLeft -= dec;
        if (vNow > 1e-6) {
          const k = (vNow - dec) / vNow;
          this.v.multiplyScalar(k); this.w.multiplyScalar(k);
        }
        if (this.v.length() < 0.4) { this.brakeLeft = 0; }
      }
    }

    // ---- (v26.3) AUTO's creep: a hand on the ball, never more than HOLD_DECEL of slowing ----
    // (it holds back the roll along the gutter only: holding back all of it, a banked stretch's
    // pull down across the gutter took over, and the ball crept sideways off the open edge)
    const held = holdOf(input);
    if (held < Infinity && grounded && !input.stop) {
      const vf = this.v.dot(pr.T);
      if (vf > held) {
        const dec = Math.min(vf - held, HOLD_DECEL * dt);
        this.v.addScaledVector(pr.T, -dec); this.w.multiplyScalar((vf - dec) / vf);
      }
    }

    // ---- (v26.5) A finger held on the ball: it stops ----
    // Founder: "holding your finger on the ball should bring it to a stop". Like a hand pressed on
    // a rolling ball: firm (harder the faster it's going, so a fast ball doesn't take forever)
    // but not a freeze. Then it holds it still, against the slope, while your finger's on it.
    // Let go and it's the course's again: downhill, gravity rolls it on.
    if (input.stop && grounded) {
      const vNow = this.v.length();
      if (!this.stopping && vNow > 1) this.emit('BRAKE', Math.min(1, 0.4 + vNow / 40), vNow);
      this.stopping = true;
      const dec = Math.min(vNow, Math.min(STOP_DECEL_MAX, STOP_DECEL + STOP_DECEL_PER * vNow) * dt);
      if (vNow > 1e-6) { const k = (vNow - dec) / vNow; this.v.multiplyScalar(k); this.w.multiplyScalar(k); }
      this.sinceBrake = 0; this.brakeLeft = 0;
      if (this.turboTime > 0) { this.turboTime = 0; this.emit('TURBO_END', 1); }
      if (this.v.length() < 0.4 && !this.parked) { this.parked = true; this.parkK = this.activeIndex; this.parkS = pr.s; }
    } else if (!input.stop) this.stopping = false;
    // (parked until it rolls on: moving again, or somewhere else)
    if (this.parked && !input.stop && (this.v.length() > 1.5 || this.activeIndex !== this.parkK || Math.abs(pr.s - this.parkS) > 4)) this.parked = false;

    // ---- Sideways swipe: shove the ball across the gutter ----
    // A flick left or right knocks the ball that way: a few metres a second
    // across the track (on top of whatever the tilt is doing), so a few
    // flicks take you from wall to wall. In the air it's a lighter nudge,
    // pushed through the magnet field: it bends your flight, it can't fly you.
    this.nudgeTimer -= dt;
    if (input.nudge && Math.abs(input.nudge) > 0.05 && this.nudgeTimer <= 0) {
      const side = new Vector3().copy(pr.R).addScaledVector(n, grounded ? -pr.R.dot(n) : 0);
      // (in a tube "right" is round the pipe, as for steering: the camera rolls with you)
      if (grounded && this.track.tubeAt(pr.s) > 0.5) side.copy(Tt).cross(n);
      if (side.lengthSq() < 1e-6) side.copy(pr.R);
      side.normalize();
      const dv = (grounded ? 3.2 + 3.2 * Math.min(1, Math.abs(input.nudge)) : 1.6 + 1.4 * Math.min(1, Math.abs(input.nudge))) * Math.sign(input.nudge);
      this.v.addScaledVector(side, dv);
      if (grounded) this.w.addScaledVector(new Vector3().copy(n).cross(side), dv / r);
      this.nudgeTimer = grounded ? 0.12 : 0.25;
      this.emit('NUDGE', Math.min(1, Math.abs(input.nudge)), dv);
    }

    // ---- Jump ----
    this.jumpTimer -= dt;
    if (input.jump && grounded && this.jumpTimer <= 0) {
      // impulse away from the local surface; existing momentum preserved
      // bigger jumps at speed, so they still read as big against the rushing world
      const jv = tu.jumpSpeed + Math.min(3.5, Math.max(0, sp - 20) * 0.06);
      this.v.addScaledVector(n, jv);
      this.jumpTimer = tu.jumpCooldown;
      this.sinceContact = tu.coyoteTime + 0.01;
      this.magnetSuppress = 0.22;
      this.airJumpsLeft = 1;
      this.ownFlight = true;
      this.emit('JUMP', 1, jv);
    } else if (input.jump && !grounded && this.airJumpsLeft > 0 && this.jumpTimer <= tu.jumpCooldown - 0.12) {
      // Double jump: a second flick in the air pushes the ball higher (away from
      // the gutter floor below), cancelling some of the fall, and adds a forward flip.
      this.airJumpsLeft--;
      const up = tmpA.copy(pr.U).multiplyScalar(0.6).addScaledVector(WORLD_UP, 0.4).normalize();
      const vUp = this.v.dot(up);
      this.v.addScaledVector(up, Math.max(0, -vUp) * 0.9 + tu.jumpSpeed * 1.05);   // cancels most of the fall, then lifts
      this.w.addScaledVector(pr.R, 18); // forward flip
      this.magnetSuppress = 0.18;
      this.jumpTimer = tu.jumpCooldown;
      this.floatTime = 0.55;
      this.emit('DOUBLE_JUMP', 1, tu.jumpSpeed * 1.05);
    }

    // ---- Magnet ----
    this.magnetSuppress -= dt;
    this.updateMagnet(acc, input, dt);

    this.updateNetLift(acc, dt);
    this.v.addScaledVector(acc, dt);
    { const sp2 = this.v.length(); if (sp2 > tu.maxSpeed) this.v.multiplyScalar(tu.maxSpeed / sp2); }
    this.p.addScaledVector(this.v, dt);
    this.applyNetLift(dt);

    // ---- Collision resolution ----
    this.selectTrack();
    let touched = false;
    let impactSpeed = 0;
    let impactSource: 'track' | 'obstacle' = 'track';
    let impactKnockMs = 1;
    let normalImpulseTotal = 0;
    for (let iter = 0; iter < 3; iter++) {
      const nn = tmpA;
      const d = this.sdfAndNormal(nn);
      const pen = r - d;
      if (pen <= 0) break;
      // classify source
      const obd = this.track.nearestObstacleDist(pr.s, pr.x, pr.y);
      const src: 'track' | 'obstacle' = obd <= d + 0.02 ? 'obstacle' : 'track';
      touched = true;
      this.p.addScaledVector(nn, pen);
      // a moving obstacle shoves you: resolve against its velocity, not a still wall
      const vob = src === 'obstacle' ? this.track.nearestObstacleVX(pr.s, pr.x, pr.y) : 0;
      const vn = this.v.dot(nn) - vob * pr.R.dot(nn);
      if (vn < 0) {
        if (-vn > impactSpeed) { impactSpeed = -vn; impactSource = src; }
        let e = this.magnetActive && src === 'track' ? 0 : -vn > mat.restitutionThreshold ? (src === 'obstacle' ? Math.max(mat.restitution * 0.6, 0.2) : mat.restitution) : 0; // magnet: lands and sticks, no bounce
        // WEIGHT: a heavy ball coming down from the air lands with a thud, not a trampoline
        // bounce that throws it straight back up (obstacles still knock it about)
        if (src === 'track') {
          const steel = this.kind.id === 'steel';
          e *= this.sinceContact > 0.08 ? (steel ? tu.landBounce : this.kind.landBounce) : (steel ? tu.rollBounce : this.kind.rollBounce); // (bumps while rolling don't skip it either)
        }
        // BALLS: the knock of this ball on this surface, against steel's (the cradle's
        // physics; exactly steel's for the steel ball), and how long it lasts
        const kn = knockVsSteel(this.kind, mat.id, -vn);
        e = Math.min(0.92, e * kn.ratio);
        if (-vn >= impactSpeed) impactKnockMs = kn.ms;
        const Jn = -(1 + e) * m * vn;
        this.v.addScaledVector(nn, Jn / m);
        normalImpulseTotal += Jn;
        // LANDING: carry the spin from the surface you left onto the one you land
        // on (the same transport as rolling over a curve), so touching down on the
        // far wall of a pipe doesn't skid away half your speed
        if (this.spinPrevValid && this.sinceContact > 0.02) {
          const dn = this.spinPrevN.dot(nn);
          if (dn < 0.999999 && dn > -0.995) { tmpQ.setFromUnitVectors(this.spinPrevN, nn); this.w.applyQuaternion(tmpQ); }
          this.spinPrevN.copy(nn);
        }
        this.frictionImpulse(nn, Jn, dt);
      }
      this.n.copy(nn);
      this.contactSource = src;
      this.proj.project(this.p.x, this.p.y, this.p.z);
    }

    this.containBall(dt);

    // Resting contact within a small skin still counts as touching (for audio & rolling)
    if (!touched) {
      const d = this.sdfAndNormal(tmpA, true);
      if (d < r + 0.015 && this.v.dot(tmpA) < 0.2) { touched = true; this.n.copy(tmpA); }
    }

    // Smoothed normal force (m/s^2)
    const instN = normalImpulseTotal / (m * dt);
    this.normalAccel += (instN - this.normalAccel) * Math.min(1, dt * 30);

    if (touched) {
      // Spin follows the surface: when the contact normal turns (floor -> wall
      // on a banked corner), carry the spin round with it, as a ball rolling
      // smoothly over a curve does. Without this, the coarse 240 Hz normal
      // changes made the ball skid and lose ~2/7 of its energy on every wall ride.
      if (this.spinPrevValid) {
        const dotN = this.spinPrevN.dot(this.n);
        if (dotN > 0.5 && dotN < 0.999999) { tmpQ.setFromUnitVectors(this.spinPrevN, this.n); this.w.applyQuaternion(tmpQ); }
      }
      this.spinPrevN.copy(this.n); this.spinPrevValid = true;
      this.sinceContact = 0;
      if (this.jumpTimer < tu.jumpCooldown - 0.1) this.ownFlight = false;
      // Rolling resistance (opposes tangential velocity, scales with normal load)
      this.rollingResistance(dt);
      // Spin damping about the normal (drilling friction)
      const wn = this.w.dot(this.n);
      this.w.addScaledVector(this.n, -wn * Math.min(1, mat.spinDamping * dt));
    } else {
      this.sinceContact += dt; // (spinPrevN keeps the take-off surface for the landing)
    }

    // ---- Airborne state machine (debounced) ----
    const nowAir = this.sinceContact > 0.06;
    if (nowAir && !this.airborne) {
      this.airborne = true;
      this.emit('AIRBORNE_START', Math.min(1, sp / 30), sp);
    } else if (!nowAir && this.airborne) {
      this.airborne = false;
      this.emit('AIRBORNE_END', Math.min(1, impactSpeed / 10), impactSpeed);
      if (this.magnetActive || this.wasMagnetAirborne) this.emit('MAGNETIC_CAPTURE', 1, impactSpeed);
      this.wasMagnetAirborne = false;
    }
    this.airborneTime = this.airborne ? this.airborneTime + dt : 0;
    if (impactSpeed > 1.0) this.emit('COLLISION_IMPACT', Math.min(1, impactSpeed / 12), impactSpeed, impactSource, knockSharpness(impactKnockMs));
    this.contact = touched;

    // ---- Trigger pads and holograms ----
    // A pad high on the wall has no physical effect at all: rolling over it
    // just lights it (with a chime) and turns the obstacles just after it into
    // holograms. Rolling through a hologram gives a short speed boost.
    {
      const tr = this.track, pq = this.proj;
      if (tr.pads.length && !this.predict) {
        const k = tr.padAt(pq.s, pq.x, pq.y, r);
        if (k >= 0 && !tr.padHit[k]) { tr.triggerPad(k); this.emit('TRIGGER_PAD', 1, tr.pads[k].obs.length); }
        const o = tr.hologramAt(pq.s, pq.x, pq.y, r);
        if (o >= 0) {
          tr.holoUsed[o] = 1;
          const vf = this.v.dot(pq.T);
          if (vf > 0) this.v.addScaledVector(pq.T, Math.max(0, Math.min(6, tu.gutterCruise * 2 - vf)));
          this.turboTime = Math.max(this.turboTime, 2.2);
          this.emit('HOLO_BOOST', 1, vf);
        }
      }
    }

    // ---- Rolling state from contact-point slip ----
    let state: RollingState = 'airborne';
    if (touched) {
      const vc = tmpB.copy(this.w).cross(tmpC.copy(this.n).multiplyScalar(-r)).add(this.v);
      vc.addScaledVector(this.n, -vc.dot(this.n));
      this.slipSpeed = vc.length();
      state = this.slipSpeed < 0.25 ? 'rolling' : this.slipSpeed < 2.5 ? 'sliding' : 'skidding';
    } else this.slipSpeed = 0;
    if (state !== this.rollingState) {
      if (state === 'rolling') this.emit('ROLLING_CONTACT', 1);
      else if (state !== 'airborne' && this.rollingState !== 'sliding' && this.rollingState !== 'skidding') this.emit('SLIDING_CONTACT', Math.min(1, this.slipSpeed / 5), this.slipSpeed);
      this.rollingState = state;
    }

    // ---- Seam crossings (joints between planks/panels/bars) ----
    if (touched && this.contactSource === 'track' && mat.seamSpacing > 0) {
      const si = Math.floor(pr.s / mat.seamSpacing);
      if (si !== this.lastSeamIndex && this.lastSeamIndex >= 0) {
        const inten = Math.min(1, (sp / 25) * (0.5 + Math.min(1.5, this.normalAccel / tu.gravity) * 0.5));
        this.emit('SURFACE_SEAM_CROSSING', inten, sp);
        if (mat.medium === 'grating') {
          const kick = (mat.mediumParams?.kick ?? 0.05) * Math.min(sp, 30);
          this.v.addScaledVector(this.n, kick * (0.6 + 0.4 * Math.random()));
        }
      }
      this.lastSeamIndex = si;
    }

    // ---- Orientation integration from angular velocity ----
    const wl = this.w.length();
    if (wl > 1e-6) {
      tmpQ.setFromAxisAngle(tmpA.copy(this.w).multiplyScalar(1 / wl), wl * dt);
      this.q.premultiply(tmpQ).normalize();
    }
  }

  /**
   * Choose which gutter the ball is on: the one whose surface is nearest
   * (with a little hysteresis so it doesn't flicker at junctions).
   */
  /**
   * Which track the airborne beam should pull toward: of the tracks whose
   * channel column you are above, the one closest beneath you.
   */
  private beamTrack(): number {
    if (this.tracks.length === 1) return 0;
    let best = this.activeIndex, bestY = Infinity;
    for (let i = 0; i < this.tracks.length; i++) {
      if (!this.near[i]) continue;
      const pr = this.projs[i], tr = this.tracks[i];
      if (i !== this.activeIndex) pr.project(this.p.x, this.p.y, this.p.z);
      if (Math.abs(pr.along) > 3 || tr.isGap(pr.s)) continue;
      if (Math.abs(pr.x) > tr.halfWidthAt(pr.s) + 2 || pr.y < -0.5) continue;
      if (pr.y < bestY) { bestY = pr.y; best = i; }
    }
    return best;
  }

  /**
   * (v21) The top speed down on a pitfall's lower route (Infinity anywhere else). It's a
   * slow current, and that's the price of falling: pushes, the booster and drive don't
   * carry you past it, and turbo and FLOW lift it only a little. It opens up toward the
   * merge (and is gone where the lower route shares its hollow with the gutter it rejoins,
   * where a ball on either may be counted on either), so you roll back up into the race.
   */
  lowCap(): number {
    const c = this.track.layout.speedCap;
    if (!c) return Infinity;
    const k = Math.max(0, Math.min(1, (this.track.length - this.proj.s - PIT.junction - 20) / 60));
    return k <= 0 ? Infinity : (c * (1 + 0.2 * (this.turboMul() - 1))) / k;
  }

  /**
   * (v23) THE PULL OF THE COLONY. Founder: "when you roll down into these tubes ... the
   * ball needs extra weight because it doesn't stick to the track when it's going down ...
   * we gotta think about how the ball can go down but stay smooth on the track." A ball
   * rolling into a sinkhole at speed would fly straight out over the plunge, so a colony
   * tube holds you to its floor: wherever its floor curves away under you (over the lip
   * of a sinkhole, the top of a climb) it pulls you down exactly as hard as you'd lift
   * off, plus a little, so you roll down the tube on the floor. Never on a jump (moving
   * away from the floor), never up the walls, and never more than it takes.
   */
  private colonyHold(acc: Vector3) {
    let tr = this.track, pr = this.proj;
    // (in the air, the tube may bring you down: anywhere along it but a sinkhole of its own, and
    // over this gutter's sinkhole only once you've dropped below its floor, into the hole)
    let mayPull = !!tr.layout.guide && !tr.inPitZone(pr.s);
    if (tr.pitsAt.length && tr.holeAt(pr.s) && Math.abs(pr.x) < 6.5) {
      // over a sinkhole in this gutter: the tube below already has you
      mayPull = pr.y < this.tune.radius - 0.3;
      const p = this.pits.find((q) => q.gutter === this.activeIndex && pr.s >= q.s0 - 1 && pr.s <= q.s0 + q.len + 1);
      if (!p) return;
      tr = this.tracks[p.route]; pr = this.projs[p.route];
      pr.project(this.p.x, this.p.y, this.p.z);
      if (Math.abs(pr.along) > 3) return;
    } else if (!tr.layout.guide) return;
    else if (tr.colonyUpper && pr.s < tr.holeLen + 10) {
      // in its own sinkhole's mouth (the ball may already count as in the tube while it's still
      // flying over the hole): only once it has dropped below the floor above
      const ui = this.tracks.indexOf(tr.colonyUpper), pu = this.projs[ui];
      if (ui >= 0) { pu.project(this.p.x, this.p.y, this.p.z); if (Math.abs(pu.along) < 3 && pu.y > this.tune.radius - 0.3) mayPull = false; }
    }
    // (over or coming up to a sinkhole it keeps a rolling ball rolling, but never reaches up
    // for one in the air: that's a jump. Anywhere else down in a tube, a ball floating off
    // the floor is brought gently back down onto it.)
    const prof = tr.profile, r = this.tune.radius, g = this.tune.gravity;
    const floating = pr.y - r > 0.45;
    if (Math.abs(pr.x) > prof.a + (floating ? 2.5 : 1)) return;
    if (floating ? !mayPull || pr.y > tubeTop(prof) : this.v.dot(pr.U) > 2.5) return;
    tr.frameAtS(pr.s - 1.5, cP, cT0, cU, cR); tr.frameAtS(pr.s + 1.5, cP, cT1, cU, cR);
    const kap = -(cT1.sub(cT0).dot(pr.U)) / 3;        // curving away below you (1/m)
    const vT = this.v.dot(pr.T);
    const pull = Math.min(12 * g, Math.max(0, vT * vT * kap - g * pr.U.y) + (floating ? 3 * g : 0.3 * g));
    if (pull > 0) acc.addScaledVector(pr.U, -pull);
  }

  /** How much a push can still add here (1, or less up against a lower route's slow current). */
  private pushRoom(fwd: Vector3) {
    const c = this.lowCap();
    return c === Infinity ? 1 : Math.max(0, Math.min(1, (c - this.v.dot(fwd)) / 8));
  }

  /** Is gutter `k` at `s` in a shared hollow (a split or a merge) with gutter `o`? */
  private inJunction(k: number, s: number, o: number) {
    for (const j of this.junctions) {
      if (j.a === k && j.b === o && s >= j.aS[0] && s <= j.aS[1]) return true;
      if (j.b === k && j.a === o && s >= j.bS[0] && s <= j.bS[1]) return true;
    }
    return false;
  }

  private selectTrack() {
    this.chooseTrack();
    if (this.junctions.length) this.selfSwitch();
  }

  /**
   * (v26.1) Where one gutter runs through itself (a loop's way out beside its way in) the two
   * stretches share one hollow (an `overlap` junction). Out of this stretch's hollow and well
   * into the other's, you're on the other stretch now: from then on that's the one you follow.
   */
  private selfSwitch() {
    const ai = this.activeIndex, sA = this.proj.s;
    for (const j of this.junctions) {
      if (!j.overlap || j.solid || j.a !== j.b || j.a !== ai) continue;
      const oS = sA >= j.aS[0] && sA <= j.aS[1] ? j.bS : sA >= j.bS[0] && sA <= j.bS[1] ? j.aS : null;
      if (!oS) continue;
      const po = this.junctionProj(j, ai);
      if (po.s < oS[0] - 4 || po.s > oS[1] + 4) po.reset(Math.max(oS[0], Math.min(oS[1], po.s)));
      po.project(this.p.x, this.p.y, this.p.z);
      if (po.s < oS[0] || po.s > oS[1] || Math.abs(po.along) > 3) continue;
      const tr = this.track, own = tr.visibleDepthLocal(sA, this.proj.x, this.proj.y), there = tr.visibleDepthLocal(po.s, po.x, po.y);
      if (own < -0.2 && there > own + 0.6) {
        const keep = new TrackProjector(tr); keep.copyFrom(this.proj);
        this.proj.copyFrom(po); po.copyFrom(keep);
        this.lastSeamIndex = -1;
        return;
      }
    }
  }

  private chooseTrack() {
    const x = this.p.x, y = this.p.y, z = this.p.z;
    if (this.tracks.length === 1) { this.proj.project(x, y, z); return; }
    // (v21) coming up to a pitfall: aim the lower route's projector at its start, so it's
    // found the moment you drop in (it may never have been near the ball before, and on a
    // winding course a stale guess can lock onto the wrong stretch of it)
    for (const p of this.pits) {
      if (p.gutter !== this.activeIndex) continue;
      const d = p.s0 - this.proj.s;
      if (d > 0 && d < 80 && Math.abs(this.projs[p.route].along) > 3) this.projs[p.route].reset(0);
    }
    this.updateNear();
    let best = this.activeIndex, bestD = Infinity;
    for (let i = 0; i < this.tracks.length; i++) {
      if (!this.near[i]) continue;
      const pr = this.projs[i];
      pr.project(x, y, z);
      // a branch far away (or beyond its ends) can't be the one we're on
      if (Math.abs(pr.along) > 3 || Math.abs(pr.x) > 30 || Math.abs(pr.y) > 40) continue;
      let d = this.tracks[i].sdfLocal(pr.s, pr.x, pr.y, false, true);
      // flying over a gutter's gap: you still belong to that gutter (its landing is just
      // ahead), even though there's no surface right under you to measure
      if (this.tracks[i].isGap(pr.s) && Math.abs(pr.x) < this.tracks[i].halfWidthAt(pr.s) + 1.5 && pr.y > -8 && pr.y < 25) d = Math.min(d, 0.5);
      // being inside a track's hollow beats being merely near its outside
      if (this.tracks[i].channelDepthLocal(pr.s, pr.x, pr.y) < -0.05) d += 4;
      // (v21) high above an open gutter's rim you're not in it yet: a ball floating in
      // the middle of a pipe over a pitfall's lower route belongs to the pipe until it
      // has dropped below the pipe (then the pipe's outside counts against it)
      else if (this.tracks[i].tubeAt(pr.s) < 0.5) {
        const [wl, wr] = this.tracks[i].wallsAt(pr.s), rim = Math.max(wl, wr) + this.tune.radius;
        if (pr.y > rim) d += pr.y - rim;
      }
      if (i === this.activeIndex) d -= 0.3;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best !== this.activeIndex) {
      this.activeIndex = best;
      this.track = this.tracks[best];
      this.proj = this.projs[best];
      this.lastSeamIndex = -1;
    }
  }

  /** Coulomb friction at the contact point; couples v and w. */
  private frictionImpulse(nn: Vector3, Jn: number, dt: number) {
    const m = this.tune.mass, r = this.tune.radius, mat = this.material;
    const rc = tmpB.copy(nn).multiplyScalar(-r); // centre -> contact
    const vc = tmpC.copy(this.w).cross(rc).add(this.v);
    vc.addScaledVector(nn, -vc.dot(nn));
    const vt = vc.length();
    if (vt < 1e-6) return;
    // effective mass for tangential impulse on a solid sphere: m / (1 + m r^2 / I) = 2m/7
    const mEff = m / (1 + (m * r * r) / this.I);
    let Jreq = mEff * vt;
    // Normal impulse budget includes the resting load this step
    const gripMul = this.gripMultiplier() * this.kind.grip;
    const Jmax = mat.muStatic * gripMul * Jn;
    let J: number;
    if (Jreq <= Jmax) J = Jreq;
    else J = mat.muKinetic * gripMul * Jn;
    const dir = vc.multiplyScalar(-1 / vt); // opposing slip
    this.v.addScaledVector(dir, J / m);
    // angular: Δw = (rc × J dir) / I
    const tq = sA3.copy(rc).cross(dir).multiplyScalar(J / this.I);
    this.w.add(tq);
  }

  private gripMultiplier(): number {
    const mat = this.material;
    if (mat.medium === 'mud') {
      const gv = mat.mediumParams?.gripVariation ?? 0.5;
      const s = this.proj.s;
      const noise = 0.5 + 0.5 * Math.sin(s * 0.23) * Math.sin(s * 0.071 + 1.3);
      return 1 - gv * noise;
    }
    const clamp = this.magnetActive && this.sinceContact <= 0.05 ? 1.8 : 1; // the field clamps you to the surface
    if (mat.medium === 'water') return (1 - 0.5 * this.submersion) * clamp;
    return clamp;
  }

  private rollingResistance(dt: number) {
    const mat = this.material;
    const pr = this.proj;
    // (on hard tracks the ball's own squish adds drag; on sand, mud and snow it's the
    // ground that gives, so a light ball that sinks less rolls easier)
    const soft = mat.medium === 'sand' || mat.medium === 'mud' || mat.medium === 'snow';
    let crr = mat.rollingResistance * (soft ? Math.sqrt(this.kind.sink) : this.kind.rollDrag);
    let viscous = 0;
    const ax = Math.abs(pr.x);
    if (mat.medium === 'sand') {
      const loose = ax > (mat.mediumParams?.firmHalfWidth ?? 1.1);
      crr *= loose ? (mat.mediumParams?.looseFactor ?? 2) : 1;
      viscous += (mat.mediumParams?.sinkDrag ?? 0.05) * (loose ? 1.6 : 1) * this.kind.sink; // (a heavy ball digs in, a light one skates)
    } else if (mat.medium === 'mud') {
      viscous += (mat.mediumParams?.viscous ?? 0.3) * this.kind.sink;
    } else if (mat.medium === 'snow') {
      if (ax > (mat.mediumParams?.packedHalfWidth ?? 1.4)) viscous += (mat.mediumParams?.powderDrag ?? 0.08) * this.kind.sink;
      else viscous += 0.015 * this.kind.sink;
    }
    const vt = tmpB.copy(this.v).addScaledVector(this.n, -this.v.dot(this.n));
    const spd = vt.length();
    if (spd < 1e-4) return;
    // (the heavy-ball extra presses for grip, not for drag: slow rolls keep their pace)
    const N = Math.max(this.normalAccel - this.extraLoad, Math.min(this.normalAccel, 0.3 * this.tune.gravity), 0);
    const dv = Math.min(spd, (crr * N + viscous * spd) * dt);
    this.v.addScaledVector(vt, -dv / spd);
    // keep spin consistent with the slowed rolling
    const wr = sA4.copy(this.n).cross(vt).multiplyScalar(-dv / spd / this.tune.radius);
    this.w.add(wr);
  }

  private updateMedium(acc: Vector3, dt: number) {
    const mat = this.material;
    const pr = this.proj;
    let sub = 0;
    if (mat.medium === 'water' && !this.track.isGap(pr.s) && Math.abs(pr.x) < this.track.halfWidthAt(pr.s)) {
      const depth = mat.mediumParams?.depth ?? 1.2;
      const r = this.tune.radius;
      sub = Math.max(0, Math.min(1, (depth - (pr.y - r)) / (2 * r)));
      if (sub > 0) {
        const flow = mat.mediumParams?.flow ?? 8;
        const drag = mat.mediumParams?.drag ?? 1.5;
        const buoy = buoyancyFor(this.kind, mat.mediumParams?.buoyancy ?? 0.25); // (steel trundles on the bed; wood nearly floats)
        acc.addScaledVector(WORLD_UP, this.tune.gravity * buoy * sub);
        // drag relative to the moving water
        const rel = sA5.copy(pr.T).multiplyScalar(flow).sub(this.v);
        acc.addScaledVector(rel, drag * sub * 0.5);
        // angular damping in fluid
        this.w.multiplyScalar(1 - Math.min(0.5, 2 * sub * dt));
      }
    }
    if (sub > 0.05 && this.submersion <= 0.05) this.emit('WATER_ENTRY', Math.min(1, this.v.length() / 12), this.v.length());
    if (sub <= 0.05 && this.submersion > 0.05) this.emit('WATER_EXIT', 0.6);
    this.submersion = sub;
  }

  private updateMagnet(acc: Vector3, input: BallInput, dt: number) {
    const tu = this.tune;
    const want = input.magnet && this.magnetSuppress <= 0;
    // Energy limits the ON-TRACK booster/clamp. The tractor beam in the air
    // always answers (it is how you save yourself); at low energy it still
    // pulls at 65 % strength.
    const inAir = this.sinceContact > 0.03;
    if (want && !this.magnetEngaged && (inAir || this.magnetEnergy > tu.magnetMinRestart)) this.magnetEngaged = true;
    if (!want) this.magnetEngaged = false;
    if (this.magnetEngaged && !inAir && this.magnetEnergy <= 0) this.magnetEngaged = false;
    const active = this.magnetEngaged;
    if (!active) this.magnetRamp = 0;
    const engagedNow = active && !this.magnetActive;
    if (active !== this.magnetActive) {
      this.emit(active ? 'MAGNET_ENGAGED' : 'MAGNET_RELEASED', 1);
      this.magnetActive = active;
    }
    this.magnetHasTarget = false;
    this.magnetForce = 0;
    this.boosting = false;
    if (active) {
      this.magnetEnergy = Math.max(0, this.magnetEnergy - tu.magnetDrain * (inAir ? 1.6 : 1) * dt);
      const nn = sA6.set(0, 0, 0);
      let d = this.sdfAndNormal(nn, false, true);
      const grounded0 = this.sinceContact <= 0.03;
      // The beam works on the track you are ON or directly ABOVE: an upper
      // track (High Road), a tunnel roof, a branch, not always the main gutter.
      const bi = grounded0 ? this.activeIndex : this.beamTrack();
      const btr = this.tracks[bi], prj = this.projs[bi], prof = btr.profileAt(prj.s);
      const Wc = halfWidth(prof);
      const inTube = btr.tubeAt(prj.s) > 0.85;
      const [wl, wr] = btr.wallsAt(prj.s);
      // riding on top of something (a roof, a wall top, the outside of a pipe):
      // press onto THAT surface, never through it toward the floor below
      if (grounded0) { nn.copy(this.n); d = 0; }
      const roof = !grounded0 && btr.isTunnel(prj.s) && prj.y > prof.H && Math.abs(prj.x) < Wc + prof.th;
      const outside = !grounded0 && !inTube && !roof && (Math.abs(prj.x) > Wc - this.tune.radius * 0.5 || prj.y > (prj.x < 0 ? wl : wr));
      if (roof && Math.abs(prj.along) < 3) {
        // above a covered section: land on its roof
        this.magnetTarget.copy(prj.P).addScaledVector(prj.R, Math.max(-Wc + 1, Math.min(Wc - 1, prj.x))).addScaledVector(prj.U, prof.H + prof.th * 2.5);
        nn.copy(this.p).sub(this.magnetTarget);
        const dl = nn.length();
        if (dl > 1e-4) nn.multiplyScalar(1 / dl); else nn.copy(prj.U);
        d = Math.max(0, dl - this.tune.radius);
      } else if (!inTube && !outside && !grounded0 && Math.abs(prj.along) < 3 && !btr.isGap(prj.s)) {
        // In the air inside the channel: aim at the gutter surface directly
        // beneath the ball (keeps your lateral line; never a far wall or the rim).
        // ...pulled in toward the CENTRE of the gutter, so a big toss always comes
        // home to the middle of the floor.
        const tx0 = prj.x * AIR_BEAM_CENTRE;
        const ax = Math.abs(tx0);
        const ys = ax <= prof.a ? 0 : prof.rc - Math.sqrt(Math.max(0, prof.rc * prof.rc - (Math.min(ax, Wc) - prof.a) ** 2));
        this.magnetTarget.copy(prj.P).addScaledVector(prj.R, tx0).addScaledVector(prj.U, ys);
        nn.copy(this.p).sub(this.magnetTarget);
        const dl = nn.length();
        if (dl > 1e-4) nn.multiplyScalar(1 / dl); else nn.copy(prj.U);
        d = Math.max(0, dl - this.tune.radius);
      }
      if (outside && Math.abs(prj.along) < 3 && !btr.isGap(prj.s)) {
        // Rescue: above the rim or beside the gutter, the beam pulls you back
        // INTO the channel (towards the floor), never onto the outside of a wall.
        const tx = Math.max(-(Wc - 1.6), Math.min(Wc - 1.6, prj.x * AIR_BEAM_CENTRE));
        // beside and below the rim: first lift over the rim, then into the channel
        const besideLow = Math.abs(prj.x) > Wc && prj.y < Math.max(wl, wr) + 1.5;
        this.magnetTarget.copy(prj.P).addScaledVector(prj.R, besideLow ? Math.sign(prj.x) * (Wc - 1) : tx).addScaledVector(prj.U, besideLow ? Math.max(wl, wr) + 3 : 0.05);
        nn.copy(this.p).sub(this.magnetTarget);
        d = nn.length();
        if (d > 1e-4) nn.multiplyScalar(1 / d); else nn.copy(prj.U);
        d = Math.max(0, d - this.tune.radius);
      }
      if (d < tu.magnetRange) {
        // Closest point on the track shell (or the rescue point)
        if (!outside && !roof && (grounded0 || inTube)) this.magnetTarget.copy(this.p).addScaledVector(nn, -d);
        this.magnetHasTarget = true;
        const grounded = this.sinceContact <= 0.03;
        if (grounded) {
          // press into surface: raises normal load -> more traction, holds inverted
          acc.addScaledVector(nn, -tu.magnetPressG * tu.gravity);
          // ...and holds you where you are on a wall: it cancels most of the pull of
          // gravity *around* the gutter (a rolling ball would otherwise just roll
          // down the wall), but never the downhill pull along the course.
          {
            const g = tmpQv.set(0, -tu.gravity, 0);
            g.addScaledVector(nn, -g.dot(nn));
            const fwd0 = tmpQv2.copy(this.proj.T).addScaledVector(nn, -this.proj.T.dot(nn));
            if (fwd0.lengthSq() > 1e-6) { fwd0.normalize(); g.addScaledVector(fwd0, -g.dot(fwd0)); }
            acc.addScaledVector(g, -0.9);
          }
          // kill any small hop off the surface: you stay locked on
          const off = this.v.dot(nn);
          if (off > 0) this.v.addScaledVector(nn, -off * Math.min(1, dt * 25));
          // BOOSTER: on the track the field also drives the ball forward along the course
          const fwd = sA7.copy(this.proj.T).addScaledVector(nn, -this.proj.T.dot(nn));
          if (fwd.lengthSq() > 1e-6) {
            fwd.normalize();
            const vf = this.v.dot(fwd);
            // ((v26.3) a hand on the ball (the creep's cruise control): the beam grips, but no faster than that)
            const fade = Math.max(0, Math.min(1, (Math.min(tu.magnetBoostCap * this.turboMul(), this.lowCap(), holdOf(input)) - vf) / 8));
            acc.addScaledVector(fwd, tu.magnetBoostAccel * fade);
            // spin the ball up to match, so it keeps rolling rather than skidding
            this.w.addScaledVector(sA8.copy(nn).cross(fwd), (tu.magnetBoostAccel * fade * dt) / this.tune.radius);
            this.boosting = fade > 0.05 || this.turboTime > 0;
            // a full swipe combo + holding the booster charges turbo
            if (this.pushCombo >= 3 && !this.turboArmed && this.turboTime <= 0) {
              this.turboCharge += dt;
              this.comboTimer = Math.max(this.comboTimer, 0.5);
              if (this.turboCharge >= tu.turboChargeTime) { this.turboArmed = true; this.turboArmTimer = 4; this.emit('TURBO_ARMED', 1); }
            }
          }
          this.magnetForce = 0.85;
        } else {
          this.wasMagnetAirborne = true;
          const fall = 1 - smoothstep(tu.magnetRange * 0.55, tu.magnetRange, d);
          // LUNGE: the instant the beam locks on you get yanked toward the surface
          if (engagedNow) this.v.addScaledVector(nn, -Math.min(9, 3 + d * 0.3));
          this.magnetRamp = Math.min(1, this.magnetRamp + dt / 0.05);
          // full strength in the air whatever the energy: you can always bring it home
          const a = tu.magnetAccel * fall * (0.6 + 0.4 * this.magnetRamp);
          // damp velocity directed away from the surface (kills the climb at once)
          const away = this.v.dot(nn);
          // approach limiter: a hard, fast pull that still lands cleanly. Close to
          // the surface the allowed closing speed falls, and once you are coming in
          // faster than that the beam stops pulling and brakes instead.
          const closing = -away;
          const vmax = 8 + 4.5 * Math.max(0, d);
          if (closing > vmax) acc.addScaledVector(nn, Math.min(320, (closing - vmax) * 22));
          else acc.addScaledVector(nn, -a);
          if (away > 0) acc.addScaledVector(nn, -away * 7 * fall);
          // home in: damp sideways drift across the gutter (not the forward run)
          {
            const side = tmpQv.copy(this.proj.R).addScaledVector(nn, -this.proj.R.dot(nn));
            if (side.lengthSq() > 1e-6) { side.normalize(); acc.addScaledVector(side, -this.v.dot(side) * 3.5 * fall); }
          }
          this.magnetForce = Math.min(1, a / tu.magnetAccel);
        }
      }
    } else if (this.sinceContact <= 0.05) {
      this.magnetEnergy = Math.min(1, this.magnetEnergy + tu.magnetRegen * dt);
    } else {
      this.magnetEnergy = Math.min(1, this.magnetEnergy + tu.magnetRegen * 0.35 * dt);
    }
  }

  /**
   * THE SAFETY NET. Land in the net under the course and, after a moment, a
   * tractor beam lifts you out: up beside the gutter, over the rim, and down
   * into the middle a little way ahead, keeping your forward speed.
   */
  private updateNetLift(acc: Vector3, dt: number) {
    void acc;
    const tr = this.track, pr = this.proj;
    if (this.netLift) return; // the lift path is applied after integration (applyNetLift)
    const inNet = tr.netAt(pr.s) && pr.y < tr.netYAt(pr.s) + 3.2 && pr.y < -0.3 && Math.abs(pr.along) < 2;
    // a soft net: it soaks up the bounce and the sideways roll, but you keep going forward
    if (inNet && this.sinceContact < 0.08) {
      const va = this.v.dot(pr.T);
      const k = 1 - Math.exp(-7 * dt);
      this.v.addScaledVector(pr.T, va * k).multiplyScalar(1 - k);
    }
    if (inNet && this.sinceContact < 0.25 && this.netTime === 0) { this.emit('NET_CATCH', 1); this.netTime = 1e-6; }
    if (this.netTime > 0) {
      if (!inNet && this.sinceContact > 0.5) { this.netTime = 0; return; }
      this.netTime += dt;
      if (this.netTime > 0.6) this.startNetLift();
    }
  }

  /** The beam's path, in course coordinates [s, x, y]: out beside the gutter, up over the rim, down into the middle ahead. */
  private liftPath: [number, number, number][] = [];
  private liftDur = 1.2;
  private liftVf = 14;
  private startNetLift() {
    const tr = this.track, pr = this.proj;
    const prof = tr.profileAt(pr.s), W = prof.a + prof.rc;
    const [wl, wr] = tr.wallsAt(pr.s);
    const rim = Math.max(wl, wr);
    const side = pr.x >= 0 ? 1 : -1;
    const vf = Math.max(14, Math.min(40, this.v.dot(pr.T)));
    const s0 = pr.s, r = this.tune.radius;
    const out = side * Math.max(W + 3.5, Math.abs(pr.x) * 0.8);
    this.liftPath = [
      [s0, pr.x, pr.y],
      [s0 + vf * 0.25, out, pr.y + 2],
      [s0 + vf * 0.55, side * (W + 3), rim + 3.2],
      [s0 + vf * 0.85, side * 1.5, rim + 1.6],
      [s0 + vf * 1.15, 0, r + 0.05],
    ];
    this.liftDur = 1.15; this.liftVf = vf;
    this.netLift = true; this.liftTime = 0; this.liftSide = side;
    this.emit('MAGNET_ENGAGED', 1);
  }
  private liftPoint(t: number, out: Vector3) {
    const q = this.liftPath, n = q.length - 1;
    const f = Math.max(0, Math.min(0.9999, t)) * n, i = Math.floor(f), u = f - i;
    const at = (k: number) => q[Math.max(0, Math.min(n, k))];
    const cr = (c: number) => {
      const p0 = at(i - 1)[c], p1 = at(i)[c], p2 = at(i + 1)[c], p3 = at(i + 2)[c];
      return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
    };
    const s = cr(0), x = cr(1), y = cr(2);
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    this.track.frameAtS(s, P, T, U, R);
    return out.copy(P).addScaledVector(R, x).addScaledVector(U, y);
  }
  /** Carry the ball along the beam's path (after integration, before collisions). */
  private applyNetLift(dt: number) {
    if (!this.netLift) return;
    this.liftTime += dt;
    const t = this.liftTime / this.liftDur;
    const np = this.liftPoint(t, new Vector3());
    this.v.subVectors(np, this.p).multiplyScalar(1 / Math.max(dt, 1e-4));
    this.p.copy(np);
    const last = this.liftPath[this.liftPath.length - 1];
    this.magnetHasTarget = true; this.magnetForce = 1;
    this.liftPointLocal(last, this.magnetTarget);
    if (t >= 1) {
      // set down in the gutter, rolling on at the speed you came in with
      const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
      this.track.frameAtS(last[0], P, T, U, R);
      this.v.copy(T).multiplyScalar(this.liftVf).addScaledVector(U, -1);
      this.netLift = false; this.netTime = 0;
      this.emit('MAGNETIC_CAPTURE', 1);
    }
  }
  private liftPointLocal(q: [number, number, number], out: Vector3) {
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    this.track.frameAtS(q[0], P, T, U, R);
    return out.copy(P).addScaledVector(R, q[1]).addScaledVector(U, q[2]);
  }

  /**
   * THE LID (v13): the ball stays on the track. Playtesting said flying around
   * outside the course isn't fun, so the gutter now holds the ball like an
   * invisible box: it can rise at most `LID.over` above the highest wall
   * beside it (about a ball's height), and never past the walls sideways,
   * even over a gap or in an open-sky section. Under a tunnel or bridge roof
   * the lid is the roof, so you go through, not over. Pipes hold you anyway.
   * Where two gutters share a hollow (a fork or a merge) the lid stands aside
   * so you can roll from one into the other.
   *
   * (v21, founder 2026-12-04: "the ball can't go any higher than the top of the
   * ball to the top of the rim of the gutter. That'll keep all that crazy noise
   * out, and we can concentrate on real racing.") The lid is now AT THE RIM:
   * the top of the ball never rises above the line from one wall's top to the
   * other's (`LID.over` = how far the ball's top may go past it: 0). Over the
   * mouth of a pipe the rim is the end of the curling wall, so the lid rises
   * smoothly as the pipe closes over you.
   */
  static readonly LID = { over: 0 };
  /** What the lid/sides did this step (diagnostics: 'lid', 'side', or ''). */
  contained = '';
  private containBall(dt: number) {
    this.contained = '';
    if (this.netLift || this.recalling) return;
    const tr = this.track, pr = this.proj;
    if (Math.abs(pr.along) > 3 || pr.s < 0 || pr.s > tr.length) return;
    // (a pipe holds the ball itself, except over a pitfall's break in it: there the lid
    // is the pipe's own top, so a jump carries you into the far mouth, never over it)
    if (tr.tubeAt(pr.s) > 0.5 && !tr.isGap(pr.s)) return;
    // in a shared hollow (a fork or a merge) or inside another gutter: let it pass
    // (not merely high above an open one, like a pitfall's lower route under a break)
    for (let i = 0; i < this.tracks.length; i++) {
      if (i === this.activeIndex) continue;
      const p2 = this.projs[i], t2 = this.tracks[i];
      if (Math.abs(p2.along) < 3 && t2.channelDepthLocal(p2.s, p2.x, p2.y) > -0.6 && Math.abs(p2.x) < t2.halfWidthAt(p2.s) + 2) {
        if (t2.tubeAt(p2.s) < 0.5) { const [a2, b2] = t2.wallsAt(p2.s); if (p2.y > Math.max(a2, b2) + this.tune.radius + 0.5) continue; }
        // a pitfall's lower route runs close beside and below the gutter above it: you only
        // ever go between them by falling through the break, or where they merge
        if ((t2.layout.follow || tr.layout.follow || t2.layout.guide || tr.layout.guide) && !this.inJunction(this.activeIndex, pr.s, i)) continue;
        return;
      }
    }
    const r = this.tune.radius;
    const prof = tr.profileAt(pr.s), W = prof.a + prof.rc;
    let [wl, wr] = tr.wallsAt(pr.s);
    let top = Math.max(wl, wr, prof.H);
    // (v17) where a built-up wall ends (a vert ramp tapering back down), the lid
    // comes down no faster than the ball can: it follows the highest wall of the
    // last stretch you covered, so it never shoves the ball down out of the air.
    // Coming out of a pipe (it may be riding the roof as the pipe opens) there's
    // no ceiling to hit: a gentle pull guides it back down into the gutter
    // instead (v18; switching the lid off let a roof-rider sail out over the
    // wall). Over a designed gap jump the lid sits high, so the jump keeps the
    // arc it was built for.
    const lidOver: number = BallPhysics.LID.over;
    let afterTube = false;
    // (...except coming up to a pipe or a covered tunnel: there the lid comes down with
    // the walls, so the ball goes in through the mouth, not over it)
    let entering = false;
    for (let d = 0; d <= 60 && !entering; d += 6) if (tr.tubeAt(pr.s + d) > 0.05 || tr.isTunnel(pr.s + d)) entering = true;
    // (v21) ...and if it's up above the rim with a pipe or a covered tunnel coming (flung off
    // a tall wall, say), a firm pull brings it down and in, so it goes in through the mouth
    // and never lands on top of the pipe
    let closing = false;
    for (let d = 0; d <= 110 && !closing; d += 10) if (tr.tubeAt(pr.s + d) > 0.05 || tr.isTunnel(pr.s + d)) closing = true;
    if (closing && !tr.inPitZone(pr.s) && tr.tubeAt(pr.s) < 0.3 && !tr.isTunnel(pr.s)) {
      const [cl, cr] = tr.wallsAt(pr.s);
      const up = pr.y - (Math.max(cl, cr) - this.tune.radius);
      if (up > 0) {
        const vu0 = this.v.dot(pr.U);
        this.v.addScaledVector(pr.U, -(this.tune.gravity * 3 * Math.min(up, 6) + 4 * Math.max(0, vu0)) * dt);
        const prof0 = tr.profileAt(pr.s), W0 = prof0.a + prof0.rc;
        const out = Math.abs(pr.x) - (W0 - this.tune.radius - 1.5), vx0 = this.v.dot(pr.R) * Math.sign(pr.x);
        if (out > 0) this.v.addScaledVector(pr.R, -Math.sign(pr.x) * (this.tune.gravity * 3 * Math.min(out, 3) + 4 * Math.max(0, vx0)) * dt);
        this.contained = 'guide';
      }
    }
    if (pr.y > prof.H - r - 6 && !entering) {
      // (a built-up wall tapering away: each side's rim is the highest it's been over
      // the last stretch you covered, so the lid never shoves you down out of a wall ride)
      const look = Math.min(90, 10 + this.v.length() * 0.7);
      for (let d = 4; d <= look; d += 4) {
        const [a1, b1] = tr.wallsAt(pr.s - d); wl = Math.max(wl, a1); wr = Math.max(wr, b1); top = Math.max(top, a1, b1);
        if (pr.y > prof.H && tr.tubeAt(pr.s - d) > 0.3) afterTube = true;
      }
    }
    // the rim line across the gutter (each wall's top, plus the curl of a pipe's mouth)
    const curl = tr.tubeAt(pr.s);
    const lift = curl > 0 ? W * Math.sin(curl * Math.PI / 2) : 0;
    const u = Math.max(0, Math.min(1, (pr.x + W) / (2 * W)));
    const rim = wl + (wr - wl) * u + lift;
    // (the ball's centre, with its top at the rim; over a pitfall in the open, a little higher, so a jump gets its arc)
    const cap = tr.isTunnel(pr.s) ? prof.H - r - 0.02 : rim - r + lidOver + (curl < 0.5 && tr.inPitZone(pr.s) ? PIT.lidLift : 0);
    let moved = false;
    if (afterTube) {
      // back toward the gutter: down toward the wall top and in toward the middle,
      // firm enough to land it within half a second or so, never a snap
      // (only a ball up above the walls: one riding a wall is left to ride it)
      if (pr.y <= top) return;
      const up = pr.y - top, vu0 = this.v.dot(pr.U);
      if (up > 0) this.v.addScaledVector(pr.U, -(this.tune.gravity * 2.2 * Math.min(up, 6) + 3 * Math.max(0, vu0)) * dt);
      const out = Math.abs(pr.x) - (W - r - 1.5), vx0 = this.v.dot(pr.R) * Math.sign(pr.x);
      if (out > 0) this.v.addScaledVector(pr.R, -Math.sign(pr.x) * (this.tune.gravity * 3 * Math.min(out, 3) + 4 * Math.max(0, vx0)) * dt);
      this.contained = 'guide';
      return;
    }
    // THE LID (v17: soft). From the wall top up to the cap it pushes down like a
    // firm spring (stronger the further in, and it soaks up the upward speed),
    // so the ball turns over smoothly instead of hitting a ceiling. The cap
    // itself (and a tunnel roof) is still a hard stop, rarely reached now.
    const vu = this.v.dot(pr.U);
    // (the zone deepens for a ball racing up a tall wall, so even that is eased
    // to a stop over the last few metres instead of hitting the cap)
    const soft = tr.isTunnel(pr.s) ? 0 : Math.max(0.6, Math.min(6, vu > 0 ? (vu * vu) / 160 : 0));
    // (v21: it only ever stops the rise, never throws the ball back down: under the
    // rim a ball floats to the top of its arc and gravity takes it from there)
    if (soft > 0 && pr.y > cap - soft && vu > 0) {
      const depth = pr.y - (cap - soft);
      const a = this.tune.gravity * 10 * depth + 8 * vu;
      this.v.addScaledVector(pr.U, -Math.min(vu, a * dt));
      this.contained = 'lid';
    }
    const hard = cap;
    // (v21) above the lid and coming DOWN, it's dropping into this gutter from above
    // (a pitfall into a lower route): leave it be. Only a rising ball is stopped.
    if (pr.y > hard && this.v.dot(pr.U) > -0.5) {
      if (pr.y < hard + 1.5) this.p.addScaledVector(pr.U, hard - pr.y);
      const vu2 = this.v.dot(pr.U);
      if (vu2 > 0) this.v.addScaledVector(pr.U, -vu2);
      moved = true; this.contained = 'lid';
    }
    // THE SIDES (above the fillet, the walls run straight up to the lid). Soft
    // the same way: an inward spring past the wall line, a hard stop 0.8 m out.
    const xMax = W - r;
    // (only out past the wall line, above that side's wall top: a ball riding the
    // wall itself is held by the wall, not pulled off it)
    const sideTop = pr.x > 0 ? wr : wl;
    if (pr.y > Math.max(prof.rc * 0.5, sideTop) && Math.abs(pr.x) > xMax) {
      const sgn = Math.sign(pr.x);
      const depth = Math.abs(pr.x) - xMax;
      const vx = this.v.dot(pr.R) * sgn;
      this.v.addScaledVector(pr.R, -sgn * (this.tune.gravity * 14 * depth + 8 * Math.max(0, vx)) * dt);
      if (Math.abs(pr.x) > xMax + 0.8) {
        this.p.addScaledVector(pr.R, sgn * (xMax + 0.8) - pr.x);
        const vx2 = this.v.dot(pr.R);
        if (vx2 * sgn > 0) this.v.addScaledVector(pr.R, -vx2);
        moved = true;
      }
      this.contained = 'side';
    }
    if (moved) this.proj.project(this.p.x, this.p.y, this.p.z);
  }

  /**
   * THE RECALL BEAM. Lose the ball off the course (flying for more than a
   * moment, or dropping clear of the gutter) and the magnetic tractor beam
   * takes it: it hauls the ball up and over, and sets it back down in the
   * middle of the gutter just past where it flew out, slower than it left.
   * It never puts you further along than where you left, so leaving the
   * course can't cut a corner (fair against your ghost).
   */
  recalling = false;
  private recallT = 0;
  private recallDur = 1;
  private recallPts: Vector3[] = [];
  private recallTrack = 0;
  private recallS = 0;
  private recallV = 0;
  /** Start the beam toward gutter `trackIndex` at arc length `s`, arriving at `speed`. */
  startRecall(trackIndex: number, s: number, speed: number) {
    const idx = Math.max(0, Math.min(this.tracks.length - 1, trackIndex));
    const tr = this.tracks[idx];
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
    tr.frameAtS(s, P, T, U, R);
    const [wl, wr] = tr.wallsAt(s);
    const rim = Math.max(wl, wr, tr.profileAt(s).H);
    const end = P.clone().addScaledVector(U, this.tune.radius + 0.05);
    const above = P.clone().addScaledVector(U, rim + 4).addScaledVector(T, -6);
    const dist = this.p.distanceTo(above);
    const mid = this.p.clone().lerp(above, 0.5);
    mid.y = Math.max(this.p.y, above.y) + 4 + Math.min(14, dist * 0.08);
    const start = this.p.clone();
    // a little of the ball's own motion first, so the pull reads as a catch, not a cut
    const lead = start.clone().addScaledVector(this.v, Math.min(0.12, 6 / Math.max(1, this.v.length())));
    this.recallPts = [start, lead, mid, above, end];
    this.recallDur = Math.max(0.5, Math.min(2.0, 0.45 + dist / 90));
    this.recallT = 0;
    this.recallTrack = idx; this.recallS = s; this.recallV = speed;
    this.recalling = true;
    this.netLift = false; this.netTime = 0;
    this.magnetHasTarget = true; this.magnetForce = 1; this.magnetTarget.copy(end);
    this.emit('RECALL', 1, dist);
    this.emit('MAGNET_ENGAGED', 1);
  }
  private recallPoint(t: number, out: Vector3) {
    const q = this.recallPts, n = q.length - 1;
    // ease in and out along the path
    const e = t * t * (3 - 2 * t);
    const f = Math.max(0, Math.min(0.9999, e)) * n, i = Math.floor(f), u = f - i;
    const at = (k: number) => q[Math.max(0, Math.min(n, k))];
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
    return out.set(cr(p0.x, p1.x, p2.x, p3.x), cr(p0.y, p1.y, p2.y, p3.y), cr(p0.z, p1.z, p2.z, p3.z));
  }
  private recallStep(dt: number) {
    this.t += dt;
    this.recallT += dt;
    const t = this.recallT / this.recallDur;
    const np = this.recallPoint(Math.min(1, t), new Vector3());
    this.v.subVectors(np, this.p).multiplyScalar(1 / Math.max(dt, 1e-4));
    this.p.copy(np);
    this.magnetHasTarget = true; this.magnetForce = 1; this.magnetActive = true;
    this.contact = false;
    this.selectTrack();
    if (t >= 1) {
      this.recalling = false;
      this.magnetActive = false;
      this.placeAt(this.recallS, this.recallV, 0, this.recallTrack);
      this.emit('MAGNETIC_CAPTURE', 1);
    }
  }

  /**
   * Replay: put the ball where a recorded run had it (no physics). Velocity,
   * spin, contact and the active gutter all follow, so the camera, sound and
   * ball view behave as they did on the run.
   */
  followGhost(p: Vector3, dt: number) {
    const v = tmpB.subVectors(p, this.p).multiplyScalar(1 / Math.max(dt, 1e-3));
    if (v.length() > 150) v.copy(this.v); // a respawn jump
    this.v.lerp(v, 0.6);
    this.p.copy(p);
    this.t += dt;
    this.selectTrack();
    const d = this.sdfAndNormal(tmpA);
    const r = this.tune.radius;
    this.contact = d < r + 0.12;
    if (this.contact) this.n.copy(tmpA);
    this.w.copy(this.n).cross(this.v).multiplyScalar(1 / r);
    this.airborne = !this.contact;
    this.airborneTime = this.airborne ? this.airborneTime + dt : 0;
    this.magnetActive = false; this.boosting = false;
    this.slipSpeed = 0;
  }

  snapshot(): SensoryState {
    const pr = this.proj;
    return {
      t: this.t,
      speed: this.v.length(),
      angularSpeed: this.w.length(),
      contact: this.contact,
      rollingState: this.rollingState,
      normalAccel: this.normalAccel,
      slipSpeed: this.slipSpeed,
      material: this.material.id,
      airborneTime: this.airborneTime,
      magnetActive: this.magnetActive,
      magnetForce: this.magnetForce,
      magnetEnergy: this.magnetEnergy,
      boosting: this.boosting,
      pushCombo: this.pushCombo,
      turboArmed: this.turboArmed,
      turboActive: this.turboTime > 0,
      flowActive: this.flowTime > 0,
      submersion: this.submersion,
      inTunnel: this.inTunnel,
      lateral: pr.x,
      height: pr.y,
      s: pr.s,
      driveLevel: this.driveLevel,
    };
  }
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
