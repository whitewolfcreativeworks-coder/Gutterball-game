import type { BallInput, BallPhysics } from '../physics/ball';
import type { Track } from '../track/track';
import { Vector3 } from 'three';

/**
 * AUTO BALL: a "pro" driver for showing off a course. It uses exactly the
 * player's controls (steer, jump, magnet, push swipes), nothing more, but it
 * plays like someone who knows every line:
 *  - keeps the speed up with swipe pushes, and chains three pushes + the
 *    booster into TURBO on long straight stretches;
 *  - climbs the wall to hit each trigger pad, then aims straight THROUGH
 *    the holograms for their boosts;
 *  - threads the solid obstacles, jumps gaps at the edge, catches air over
 *    crests;
 *  - holds the magnet through loops and inversions, and beams itself home
 *    after big air.
 * `trick` names what it's doing (for the HUD).
 */
export type Trick = '' | 'PUSH' | 'TURBO' | 'PAD' | 'HOLOGRAM' | 'AIR' | 'GAP' | 'BEAM' | 'GRIP' | 'DODGE' | 'GAS' | 'CARVE' | 'BRAKE' | 'UP';

const PP_TMP = new Vector3();

/** (v26.3) How much the creep counts on the throttle to bring it up to speed before a loop (m/s²; the beam gives up to 30). */
const GAS_CREDIT = 12;

export class ProPilot {
  private lastTargetX = 0;
  /** (v18) The tilt actually sent: eased, like a rider's hands, so the line is smooth. */
  private steerOut = 0;
  private pushT = 0;
  private airT = 0;
  private padK = -1;
  private brakeT = 0;
  /**
   * PACE, 0 = chill .. 1 = rip. Chill rolls the line calmly (no pushing, no
   * showing off), good for studying a course. Rip runs it like a racer:
   * harder pushes and turbo, the booster held on clear stretches, air then
   * an early beam back down, and turns carved high on the outside wall
   * instead of fought. Everything still respects the look-ahead safe speed.
   */
  pace = 0.6;
  /**
   * (v26.3) CREEP, the slow end of the slider: no faster than this (m/s) wherever the course
   * lets it (Infinity: off). A hand on the ball holds it back, no pushing, no turbo, and it rolls
   * into the sinkholes instead of jumping them. Where it needs speed (a loop, a climb, a gap), it
   * lets the ball run, just enough, early enough: see `needSpeed`. Founder: "Chill should be
   * creeping along no turbos, just like a 5 mile per hour roll ... Chill mode could speed up a
   * little bit for the loop de loops".
   */
  cruise = Infinity;
  /** INSANE: flat out everywhere (the ball runs INSANE_TUNING); the beam and the net catch the rest. */
  insane = false;
  /** (v20) Ride the orb line (catch the orbs) wherever there is one. */
  chaseOrbs = true;
  /** (v23) Down in the colony, take the way back up when one comes. */
  takeRisers = true;
  /** How it rides the orb line: aim this many seconds ahead, how hard it pulls onto the line and matches its drift. */
  orbTune = { lead: 0.12, kP: 0.5, kD: 0.3, slew: 10, kY: 0.6, relax: 1 };
  /** Recording the orb line (tools/orb-lines.test.ts): through the turns, hands off and let the ball ride. */
  reference = false;
  // after a crash it rides carefully for a while (so one mistake never repeats)
  private lastP = new Vector3(NaN, 0, 0);
  private lastTrack = -1;
  private cautiousTo = -1;
  trick: Trick = '';
  private trickHold = 0;

  /** A copy with the same plan (for the look-ahead). */
  clone(): ProPilot {
    const c = new ProPilot();
    c.lastTargetX = this.lastTargetX; c.steerOut = this.steerOut; c.pushT = this.pushT; c.airT = this.airT; c.padK = this.padK; c.brakeT = this.brakeT;
    c.trick = this.trick; c.trickHold = this.trickHold;
    c.lastP.copy(this.lastP); c.lastTrack = this.lastTrack; c.cautiousTo = this.cautiousTo; c.pace = this.pace; c.cruise = this.cruise; c.needs = this.needs; c.insane = this.insane; c.chaseOrbs = this.chaseOrbs; c.takeRisers = this.takeRisers; c.orbTune = this.orbTune; c.reference = this.reference;
    return c;
  }

  /**
   * (v26.3) The least speed (m/s) the ball needs at every point of a gutter to get round
   * everything after it: back from the end, each point needs enough to climb to the next (a
   * rolling ball turns 5/7 of a drop into speed) and lose what the surface drags off, less what
   * a touch of the throttle can add on the way (GAS_CREDIT: well under what the beam really
   * gives), and still have what that point asks for itself: over the top of a loop or along a
   * wall that leans out, enough to be held on by its turn; at a gap, enough to fly it with a
   * jump. A chain lift asks for nothing (it hauls you). Where a gutter ends in another, it
   * needs what that one needs there. So it's nothing almost everywhere, and rises only in the
   * last few dozen metres before a loop or a gap: the creep speeds up just for those.
   */
  private needs = new Map<Track, Float32Array>();
  needSpeed(ball: BallPhysics, tr: Track, s: number): number {
    return this.needOf(ball, tr, 0)[tr.idx(s)];
  }
  private needOf(ball: BallPhysics, tr: Track, depth: number): Float32Array {
    let need = this.needs.get(tr);
    if (need) return need;
    const n = tr.n, ds = tr.ds, g = 9.81, gRoll = g * 5 / 7;
    need = new Float32Array(n);
    // what the floor drags off at a crawl (m/s² per metre): rolling resistance, the soft stuff's drag
    const mat = ball.material, mp = mat.mediumParams as Record<string, number> | undefined;
    const soft = !!mp && (mp.sinkDrag !== undefined || mp.viscous !== undefined || mp.powderDrag !== undefined);
    const crr = mat.rollingResistance * (soft ? Math.sqrt(ball.kind.sink) * (mp?.looseFactor ?? 1.6) : ball.kind.rollDrag);
    const loss = g * crr * 1.3 + (soft ? ((mp?.sinkDrag ?? 0) * 1.6 + (mp?.viscous ?? 0) + (mp?.powderDrag ?? 0)) * ball.kind.sink * 6 : 0);
    // where it goes on from its end: a merge into another gutter
    let endNeed = 0;
    if (depth < 4) {
      const k = ball.tracks.indexOf(tr);
      for (const j of ball.junctions) {
        if (j.overlap || j.a === j.b) continue;
        const into = j.b === k && j.bS[1] >= tr.length - 2 ? j.a : j.a === k && j.aS[1] >= tr.length - 2 ? j.b : -1;
        if (into < 0) continue;
        const o = ball.tracks[into], at = into === j.a ? j.aS[1] : j.bS[1];
        endNeed = Math.max(endNeed, this.needOf(ball, o, depth + 1)[o.idx(at)]);
      }
    }
    // a gap asks for the speed to fly it, with the jump the pilot always takes there
    const gapAsk = new Float32Array(n), jumpUp = ball.tune.jumpSpeed;
    for (let i = 1; i < n; i++) {
      if (!tr.gap[i] || tr.gap[i - 1]) continue;
      let e = i; while (e < n - 1 && tr.gap[e]) e++;
      const a = (i - 1) * 3, b = e * 3;
      const dh = Math.hypot(tr.P[b] - tr.P[a], tr.P[b + 2] - tr.P[a + 2]), dy = tr.P[b + 1] - tr.P[a + 1];
      const sn = Math.max(-0.9, Math.min(0.9, tr.T[a + 1])), c = Math.sqrt(1 - sn * sn);
      let v = 45;
      for (let u = 4; u <= 45; u += 0.5) { const t = dh / (u * c); if ((u * sn + jumpUp) * t - 0.5 * g * t * t >= dy + 1.5) { v = u; break; } }
      for (let q = Math.max(0, i - 24); q < i; q++) gapAsk[q] = Math.max(gapAsk[q], Math.min(45, v * 1.15 + 3));
    }
    // a hole in the floor where this pipe crosses over another (their hollows are one there,
    // Course.findOverlaps): roll across it fast enough to dip no more than half a metre
    {
      const k = ball.tracks.indexOf(tr);
      for (const j of ball.junctions) {
        if (!j.overlap || j.solid) continue;
        for (const h of [j.a === k ? j.holesA : undefined, j.b === k ? j.holesB : undefined]) {
          if (!h) continue;
          const L = h[1] - h[0] + 4, v = Math.min(30, L / Math.sqrt(2 * 0.5 / g) + 2);
          for (let q = Math.max(0, tr.idx(h[0] - 2 - 12)); q <= Math.min(n - 1, tr.idx(h[1] + 2)); q++) gapAsk[q] = Math.max(gapAsk[q], v);
        }
      }
    }
    const gas = 2 * GAS_CREDIT * ds;
    let v2 = endNeed * endNeed;
    for (let i = n - 1; i >= 0; i--) {
      const o = i * 3;
      if (i < n - 1) v2 = Math.max(0, v2 + 2 * gRoll * (tr.P[o + 4] - tr.P[o + 1]) + 2 * loss * ds - (tr.gap[i] ? 0 : gas));
      // a wall that leans out over you (a loop's top, an inverted roll): held on only by the turn
      const uy = tr.U[o + 1];
      if (uy < 0.25) {
        const i0 = Math.max(0, i - 6) * 3, i1 = Math.min(n - 1, i + 6) * 3;
        const kap = Math.hypot(tr.T[i1] - tr.T[i0], tr.T[i1 + 1] - tr.T[i0 + 1], tr.T[i1 + 2] - tr.T[i0 + 2]) / (12 * ds);
        const ask = kap > 1e-3 ? (g * (0.25 - uy) * (tr.tubeAt(i * ds) > 0.5 ? 0.5 : 1.2)) / kap : 45 * 45;
        v2 = Math.max(v2, Math.min(45 * 45, ask));
      }
      if (gapAsk[i] > 0) v2 = Math.max(v2, gapAsk[i] * gapAsk[i]);
      // a banked stretch with an open edge: at a crawl its bank would roll you off the low side,
      // so it asks for most of the speed it was banked for
      // ((a bank, not an inversion: those are asked for above, and its tangent would be no number)
      if (tr.openSky[i] && uy > 0.2 && uy < 0.97 && tr.tubeAt(i * ds) < 0.5) {
        const i0 = Math.max(0, i - 8) * 3, i1 = Math.min(n - 1, i + 8) * 3;
        const kap = Math.hypot(tr.T[i1] - tr.T[i0], tr.T[i1 + 2] - tr.T[i0 + 2]) / (16 * ds);
        const tanB = Math.sqrt(1 - uy * uy) / uy, v = kap > 1e-3 ? Math.sqrt(g * tanB / kap) * 0.8 : 0;
        v2 = Math.max(v2, Math.min(30, v) ** 2);
      }
      if (tr.lift[i] > 0) v2 = 1;
      if (!(v2 >= 0 && v2 < Infinity)) v2 = 45 * 45; // (never no number: it's what the hand holds the ball to)
      need[i] = Math.sqrt(v2);
    }
    this.needs.set(tr, need);
    return need;
  }

  /** The most speed needed over the next `d` metres (and right here). */
  private needAhead(ball: BallPhysics, tr: Track, s: number, d: number): number {
    const need = this.needOf(ball, tr, 0);
    let m = 0;
    for (let q = s; q <= s + d; q += 2) m = Math.max(m, need[tr.idx(q)]);
    return m;
  }

  /** The game tells it when the run reset after a fall: ride gently for the next 600 m. */
  crashed(ball: BallPhysics) { this.cautiousTo = ball.proj.s + 600; this.lastTrack = ball.activeIndex; }

  private say(t: Trick, hold = 0.9) {
    if (t === '') return;
    this.trick = t; this.trickHold = hold;
  }

  /**
   * The fastest it's wise to be going over the next `horizon` metres: tight
   * corners (by their radius), gaps and fly-off zones ahead all cap it. There
   * are no brakes in Gutterball, so a pro simply stops pushing in time.
   */
  safeSpeed(ball: BallPhysics, horizon: number): number {
    const tr = ball.track, s = ball.proj.s;
    let v = this.insane ? 180 : 130;
    for (let d = 0; d < horizon && v > 20; d += 5) {
      const q = s + d;
      if (q > tr.length) break;
      const i0 = tr.idx(q - 6), i1 = tr.idx(q + 6);
      const dx = tr.T[i1 * 3] - tr.T[i0 * 3], dy = tr.T[i1 * 3 + 1] - tr.T[i0 * 3 + 1], dz = tr.T[i1 * 3 + 2] - tr.T[i0 * 3 + 2];
      const kappa = Math.hypot(dx, dy, dz) / 12;
      // corners: inside the containment walls a hot ball just rides higher up the wall,
      // so a ripper carries much more there; only open-sky corners can throw you off
      const contained = !tr.openSky[tr.idx(q)];
      const latG = this.insane ? 150 : 14 + 80 * Math.pow(this.pace, 1.3) + (contained ? 260 * Math.pow(this.pace, 2) : 0);
      if (kappa > 1e-4 && tr.tubeAt(q) < 0.5) v = Math.min(v, Math.sqrt(latG / kappa) + d * 0.08);
      if (tr.isGap(q)) v = Math.min(v, (this.insane ? 90 : 46 + 6 * this.pace) + d * 0.05);
      if (tr.openSky[tr.idx(q)]) v = Math.min(v, (this.insane ? 85 : 44 + 26 * this.pace) + d * 0.05);
    }
    return v;
  }

  /** How fast it can go into an open-sky corner ahead (one with no walls to hold it) before it flies off. */
  flyOffSpeed(ball: BallPhysics, horizon: number): number {
    const tr = ball.track, s = ball.proj.s;
    let v = 999;
    for (let d = 0; d < horizon; d += 5) {
      const q = s + d;
      if (q > tr.length) break;
      if (tr.isSteepOrInverted(q) || tr.tubeAt(q) > 0.5) return 999;   // a loop or tube first: keep the speed
      if (tr.isGap(q)) return 999;                                          // a gap first: it needs the speed
      if (!tr.openSky[tr.idx(q)]) continue;
      const i0 = tr.idx(q - 6), i1 = tr.idx(q + 6);
      const kappa = Math.hypot(tr.T[i1 * 3] - tr.T[i0 * 3], tr.T[i1 * 3 + 1] - tr.T[i0 * 3 + 1], tr.T[i1 * 3 + 2] - tr.T[i0 * 3 + 2]) / 12;
      // (v18: the heavy ball holds the gutter much better, so it can carry far more speed)
      if (kappa > 0.008) v = Math.min(v, Math.sqrt((70 + 70 * this.pace) / kappa) + d * 0.08);
    }
    return v;
  }

  decide(ball: BallPhysics, dt: number): BallInput {
    const tr = ball.track, pr = ball.proj, s = pr.s;
    const speed = Math.max(4, ball.v.length());
    const vLat = ball.v.dot(pr.R);
    const W = tr.halfWidthAt(s);
    this.pushT -= dt; this.airT -= dt; this.brakeT -= dt;
    this.trickHold -= dt; if (this.trickHold <= 0) this.trick = '';
    const tube = tr.tubeAt(s) > 0.5;
    // a jump in position = a reset after a fall: ease off for the next 500 m
    if (Number.isFinite(this.lastP.x) && this.lastP.distanceTo(ball.p) > 15) { this.cautiousTo = s + 500; this.lastTrack = ball.activeIndex; }
    this.lastP.copy(ball.p);
    const careful = ball.activeIndex === this.lastTrack && s < this.cautiousTo;

    // ---- the line: dodge solid blocks, aim through holograms ----
    // (v18: the heavy ball takes longer to move across, so it looks further ahead to pick its line)
    const look = Math.min(140, 12 + speed * 1.4);
    const blocked = (x: number) => {
      for (let oi = 0; oi < tr.obstacles.length; oi++) {
        if (tr.ghost[oi]) continue;
        const o = tr.obstacles[oi];
        const ds = o.s - s;
        if (ds < -1 || ds > look) continue;
        const ox = tr.obstacleX(o, tr.time + Math.max(0, ds) / speed);
        if (Math.abs(x - ox) < o.w / 2 + ball.tune.radius + (o.move ? 0.9 : 0.5)) return ds;
      }
      return -1;
    };
    let holoX: number | null = null;
    for (let oi = 0; oi < tr.obstacles.length; oi++) {
      if (!tr.ghost[oi] || tr.holoUsed[oi]) continue;
      const o = tr.obstacles[oi], ds = o.s - s;
      if (ds > 0 && ds < look) { holoX = tr.obstacleX(o, tr.time + ds / speed); break; }
    }
    const k = W / 4.2;
    const candidates = [0, -2.2, 2.2, -3.2, 3.2, -1.2, 1.2].map((c) => c * k);
    let best = 0, bestScore = -1e9;
    for (const c of candidates) {
      const b = blocked(c);
      const score = (b < 0 ? 100 : b) - Math.abs(c - this.lastTargetX) * 0.8 - Math.abs(c) * 0.3 - (holoX !== null ? Math.abs(c - holoX) * 3 : 0);
      if (score > bestScore) { bestScore = score; best = c; }
    }
    let targetX = holoX !== null && blocked(holoX) < 0 ? holoX : best;
    if (holoX !== null && targetX === holoX) this.say('HOLOGRAM');
    else if (Math.abs(best) > 0.5 && blocked(0) >= 0) this.say('DODGE', 0.5);

    // a gap coming up: line up dead straight in the middle for the jump
    let gapAhead = false;
    for (let d = 0; d < Math.max(60, speed * 2); d += 3) if (tr.isGap(s + d) || tr.holeAt(s + d)) { gapAhead = true; break; }
    if (gapAhead && blocked(0) < 0) targetX = 0;

    // ---- trigger pads: climb the wall to roll over the next one ----
    let climb = 0;
    if (!tube && !gapAhead && !careful && this.pace >= 0.25) {
      for (let pk = 0; pk < tr.pads.length; pk++) {
        if (tr.padHit[pk]) continue;
        const pd = tr.pads[pk], ds = pd.s - s;
        if (ds < -pd.len || ds > Math.max(60, speed * 2.4)) continue; // (v18: start the climb earlier, the heavy ball takes longer to get up there)
        // nothing solid in the way up the wall
        if (blocked(pd.side * (W - 1.5)) >= 0 && blocked(pd.side * (W - 1.5)) < ds) continue;
        // ride smoothly up the wall: a target height that rises as the pad nears, held with
        // gentle feedback (push into the wall, ease off when climbing fast), so the ball
        // rolls along the wall over the pad instead of launching off it
        const yT = pd.y * Math.max(0.3, Math.min(1, 1 - (ds - 8) / Math.max(20, speed * 1.2)));
        const vUp = ball.v.dot(pr.U);
        climb = pd.side * Math.max(-1, Math.min(1, 0.9 + 1.2 * (yT - pr.y) - 0.2 * vUp)); // (v17: the heavy ball needs a firmer tilt to sit high)
        this.padK = pk;
        break;
      }
    }

    // ---- jumps ----
    let jump = false;
    // (a pitfall's sinkhole: always jump it, a fraction of a second before it opens)
    // ((v26.3) creeping, it doesn't: it's chill about it, and rolls on down into the colony)
    const creep = Number.isFinite(this.cruise) && !this.insane;
    if (!creep) for (let d = 0; d < speed * 0.3; d += 1) if (tr.pitsAt.some((p) => Math.abs(p.s0 - (s + d)) < 1.5)) { jump = true; this.say('GAP'); break; }
    // (v23) over a sinkhole and coming down short of the far side: flick again (the double
    // jump's float carries you across)
    // (over the hole you may already count as in the tube below: measure on the gutter above)
    const upT = tr.colonyUpper && s < tr.holeLen + 10 ? tr.colonyUpper : tr, su = upT === tr ? s : upT.sAtT(tr.tAtS(s));
    if (!jump && !creep && !ball.contact && ball.airJumpsLeft > 0 && ball.v.dot(pr.U) < 0.5 && upT.pitsAt.some((p) => su > p.s0 - 8 && su < p.s0 + p.len - speed * 0.3)) { jump = true; this.say('GAP'); }
    if (!jump) for (let d = 0; d < speed * 0.3; d += 1) if (tr.isGap(s + d)) {
      // flying fast, a short gap is just a skim: the ball drops only centimetres crossing it,
      // and a jump would only throw it high (and long) off the far side
      let len = 0; while (len < 80 && tr.isGap(s + d + len)) len += 1;
      const sink = 4.9 * (len / speed) ** 2;
      if ((this.insane || this.pace >= 0.7) && sink < 0.45) { this.say('GAP'); break; }
      jump = true; this.say('GAP'); break;
    }
    if (blocked(pr.x) >= 0 && blocked(pr.x) < speed * 0.3 && bestScore < 100) jump = true;
    // air over a crest: the gutter drops away ahead, nothing closed or solid coming up
    // (not with orbs coming up: they're down on the track)
    const orbsNear = this.chaseOrbs && (tr.orbs?.aheadOf(s, 40 + speed * 1.2) ?? -1) >= 0;
    if (!jump && !careful && !orbsNear && (this.insane || (this.pace >= 0.5 && this.pace < 0.85)) && climb === 0 && ball.contact && this.airT <= 0 && speed > 24 && !tube && Math.abs(pr.x) < W * 0.4) {
      const i0 = tr.idx(s), i1 = tr.idx(s + 10);
      const dT = PP_TMP.set(tr.T[i1 * 3] - tr.T[i0 * 3], tr.T[i1 * 3 + 1] - tr.T[i0 * 3 + 1], tr.T[i1 * 3 + 2] - tr.T[i0 * 3 + 2]);
      const drop = dT.dot(pr.U);
      let clear = true;
      for (let d = 0; d < 60 && clear; d += 4) {
        const q = s + d;
        if (tr.tubeAt(q) > 0.05 || tr.isTunnel(q) || tr.isGap(q) || tr.holeAt(q) || tr.isSteepOrInverted(q) || tr.openSky[tr.idx(q)]) clear = false;
      }
      if (drop < -0.07 && clear && blocked(pr.x) < 0) { jump = true; this.airT = 3; this.say('AIR', 1.2); }
    }

    // ---- magnet: grip through inversions, beam home after big air ----
    let magnet = false;
    for (let d = -5; d < 25; d += 5) {
      const i = Math.max(0, Math.min(tr.n - 1, Math.round((s + d) / tr.ds)));
      if (tr.U[i * 3 + 1] < 0.55) { magnet = true; break; }
    }
    if (magnet) this.say('GRIP', 0.4);
    // (never over a gap: the beam would pull you down into it. Wait till you're across.)
    let overGap = false;
    for (let d = -4; d < 30; d += 2) if (tr.isGap(s + d) || tr.holeAt(s + d)) { overGap = true; break; }
    // (ripping: beam back down sooner. Air is slow, the gutter is fast)
    // (not in a pipe: it holds you anyway, and the beam would stick you to its ceiling)
    if (ball.airborne && ball.airborneTime > 0.4 - 0.25 * this.pace && climb === 0 && !overGap && tr.tubeAt(s) < 0.5) { magnet = true; this.say('BEAM', 0.5); }
    // ripping: a little hop off the surface? stick straight back down (air is slow, the throttle needs the track)
    if (!ball.contact && this.pace >= 0.7 && climb === 0 && !overGap && pr.y < 4.5 && pr.y > -0.5 && Math.abs(pr.x) < W) magnet = true;

    // ---- speed: swipe pushes, and TURBO on long open stretches ----
    let push = 0;
    const straight = (() => {
      const i0 = tr.idx(s), i1 = tr.idx(s + 40);
      return tr.T[i0 * 3] * tr.T[i1 * 3] + tr.T[i0 * 3 + 1] * tr.T[i1 * 3 + 1] + tr.T[i0 * 3 + 2] * tr.T[i1 * 3 + 2] > 0.96;
    })();
    const safeNear = Math.min(careful && !this.insane ? 30 : 999, this.safeSpeed(ball, Math.max(120, speed * 3.5)));
    const turboOk = this.insane ? straight && !tube : !careful && this.pace >= 0.4 && this.safeSpeed(ball, 480) >= 70 - 15 * this.pace && straight && !tube;
    const pushCap = this.insane ? 110 : 26 + 60 * this.pace;
    // the swipe-back brake: a calm rider scrubs speed before a corner it can't carry
    let brake = 0;
    // (only where too much speed would throw it off the course: an open-sky edge or a gap ahead,
    // never before loops and climbs, which need every bit of speed)
    // (v18: one scrub at a time, never braking a run down to a crawl)
    if (!this.insane && this.pace <= 0.6 && ball.contact && this.brakeT <= 0 && ball.brakeLeft <= 0 && speed > 30 && speed > this.flyOffSpeed(ball, Math.max(80, speed * 2.5)) + 12) {
      brake = 0.7; this.brakeT = 1.2; this.say('BRAKE', 0.6);
    }
    if (ball.contact && climb === 0 && !magnet && this.pace >= 0.15) {
      if (ball.turboArmed && turboOk) { push = 1; this.say('TURBO', 1.4); }
      else if (ball.pushCombo >= 3 && ball.turboTime <= 0 && turboOk) magnet = true; // charge the booster
      else if (this.pushT <= 0 && speed < Math.min(pushCap, safeNear - 3) && ball.turboTime <= 0) {
        push = Math.min(1, 0.5 + this.pace); this.pushT = 0.6 - 0.25 * this.pace; if (!this.trick) this.say('PUSH', 0.4);
      }
      // (the throttle is decided below: it can be held while you swipe too)
    }
    // ---- THE THROTTLE: the beam held on the track is the gas ----
    // The slider sets how hard: from just past chill it rides the throttle more and
    // more; at RIP it's pinned, lifting only for corners it can't carry, solid blocks
    // dead ahead, and to refill. (You can hold it while you swipe, too.)
    // (inside a closed tube nothing can throw you out: ripping stays on the gas)
    const safeHere = tube && this.pace >= 0.7 ? 999 : safeNear;
    // (gas on the floor of the gutter, never halfway up a wall: the throttle presses you onto
    // whatever you're riding, so on a wall it would drive you up and over the top)
    const onFloor = pr.y < (tube ? 3.6 : 3.2);
    if (!magnet && ball.contact && onFloor && climb === 0 && (this.insane || this.pace >= 0.2) && blocked(pr.x) < 0
      && speed < Math.min(safeHere - (this.insane ? 0 : 4 * (1 - this.pace)), this.insane ? 999 : 25 + 95 * this.pace)
      && ball.magnetEnergy > (this.insane ? 0.08 : ball.magnetActive ? 0.25 - 0.22 * this.pace : 0.4 - 0.34 * this.pace)) {
      magnet = true; this.say('GAS', 0.4);
    }
    if (magnet && ball.magnetEnergy < 0.08 && !ball.airborne) magnet = false;

    // ---- steering ----
    let steer: number;
    if (climb !== 0) {
      steer = climb;                      // toward the wall: ride up to the pad
      if (!this.trick || this.trick === 'PUSH') this.say('PAD', 0.6);
    } else {
      // ripping through a turn: let it ride up the outside wall (the banking carries the speed)
      if (this.pace >= 0.5 && !tube && !gapAhead && holoX === null && blocked(0) < 0) {
        const i0 = tr.idx(s), i1 = tr.idx(s + 15);
        const turnR = (tr.T[i1 * 3] - tr.T[i0 * 3]) * pr.R.x + (tr.T[i1 * 3 + 1] - tr.T[i0 * 3 + 1]) * pr.R.y + (tr.T[i1 * 3 + 2] - tr.T[i0 * 3 + 2]) * pr.R.z;
        if (Math.abs(turnR) > 0.06) { targetX = -Math.sign(turnR) * W * 0.4 * Math.min(1, Math.abs(turnR) / 0.2) * this.pace; if (!this.trick) this.say('CARVE', 0.4); }
      }
      // (v18) the heavy ball answers a tilt with real force, so the gains ease off
      // with speed and the damping leads: a smooth carve, not a twitch
      const kP = 0.55 / (1 + Math.max(0, speed - 25) / 45);
      steer = Math.max(-1, Math.min(1, (targetX - pr.x) * kP - vLat * (gapAhead ? 0.7 : 0.45)));
      // (v20) THE ORBS: ride the orb line. It sits where the ball wants to be through
      // every turn and drifts gently across the straights, so: aim a moment ahead, pull
      // onto it, and match the way it's drifting (so the ball moves with the line, not after it).
      const trail = tr.orbs;
      // ((v26.3) not creeping: the orb line is laid where a ball at speed rides, high round the turns)
      if (this.chaseOrbs && !Number.isFinite(this.cruise) && trail && trail.n && !tube && !gapAhead && holoX === null && blocked(0) < 0 && ball.contact) {
        const o = this.orbTune, ahead = s + Math.max(2, speed * o.lead);
        const xT = trail.lineXAt(ahead), drift = (trail.lineXAt(ahead + 6) - trail.lineXAt(ahead - 6)) / 12;
        steer = Math.max(-1, Math.min(1, (xT - pr.x) * o.kP + (drift * speed - vLat) * o.kD));
        targetX = xT;
        if (trail.isFree(ahead)) {
          if (this.reference || this.orbTune.relax) steer = 0; // (recording: the turn carries the ball where it goes)
          else {
            // up a wall, the height is what you steer: lean toward the wall to ride higher, away to come down
            const yT = trail.lineYAt(ahead), side = Math.sign(xT) || 1;
            if (yT > 2 || pr.y > 2.5) steer = Math.max(-1, Math.min(1, side * ((yT - pr.y) * o.kY - ball.v.dot(pr.U) * 0.15)));
          }
        }
      }
    }
    // (v23) down in the colony: take the way back up. Keep to a riser's side coming up to its
    // fork, then follow it as it peels away and climbs.
    const lg = tr.layout.guide;
    if (lg && lg.kind === 'level' && climb === 0 && this.takeRisers) {
      for (const j of ball.junctions) {
        if (j.a !== ball.activeIndex || j.bS[0] !== 0 || j.sink || j.overlap) continue;
        const rg = ball.tracks[j.b].layout.guide;
        if (!rg || rg.kind !== 'riser') continue;
        const d = j.aS[0] - s, rp = ball.projs[j.b];
        if (d > 0 && d < 160) { targetX = rg.side * (tr.profile.a + 1.2); steer = Math.max(-1, Math.min(1, (targetX - pr.x) * 0.35 - vLat * 0.12)); this.say('UP', 0.4); }
        else if (d <= 0 && s < j.aS[1] + 40 && Math.abs(rp.along) < 3) steer = Math.max(-1, Math.min(1, ((rp.s < 50 ? rg.side * 3 : 0) - rp.x) * 0.45 - ball.v.dot(rp.R) * 0.15));
      }
    }
    this.lastTargetX = targetX;
    // A rider's hands: the tilt eases toward what's wanted (quick, but never a
    // flick back and forth); a pad climb or a dodge still gets there in ~0.2 s.
    {
      const rate = (this.chaseOrbs && tr.orbs?.n ? this.orbTune.slew : 6) * dt;
      if (climb !== 0) this.steerOut = steer; // (a pad climb is one firm lean, already smooth)
      else this.steerOut += Math.max(-rate, Math.min(rate, steer - this.steerOut));
      if (Math.abs(this.steerOut) < 0.04 && Math.abs(steer) < 0.04) this.steerOut = 0;
      steer = this.steerOut;
    }
    // ---- (v26.3) CREEP: cruise control. A hand on the ball holds it back to the cruise (or to
    // what's needed just ahead); a touch of the throttle brings it back up to it on a flat or a
    // climb, and up to speed in the last few dozen metres before a loop or a gap ----
    let hold: number | undefined;
    if (creep) {
      // (by the roll along the gutter: that's what the hand holds back, and what has to keep going)
      const v = ball.v.dot(pr.T);
      const target = Math.max(this.cruise, this.needAhead(ball, tr, s, 10 + Math.max(0, v)) * 1.1 + 1);
      hold = target + 0.3;
      // (in a pipe, whatever it's rolling on that faces up is floor: where one coil of a riser
      // passes over another, the lower one's crown is a hump in this one's floor, and the creep
      // has to throttle up and over it)
      const floorish = onFloor || (tube && ball.n.dot(pr.U) > 0.6);
      if (ball.contact && floorish && climb === 0 && v < target - 0.3 && ball.magnetEnergy > 0.1 && blocked(pr.x) < 0) { magnet = true; this.say(target > this.cruise + 2 ? 'GAS' : '', 0.4); }
      push = 0; brake = 0;
    }
    return { steer, jump, magnet: brake ? false : magnet, driveLevel: 2, push: brake ? 0 : push, brake, hold: hold !== undefined && Number.isFinite(hold) ? hold : undefined };
  }
}
