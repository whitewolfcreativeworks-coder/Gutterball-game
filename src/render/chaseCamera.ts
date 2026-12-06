import { PerspectiveCamera, Vector3, Quaternion } from 'three';
import type { BallPhysics } from '../physics/ball';
import { TrackProjector, type Track } from '../track/track';

/**
 * Rollercoaster chase camera.
 *
 * Goal: the walls should rush past and the body should *feel* the ride.
 * Techniques (from motion-simulator and racing-game practice):
 *  - Low and close: the camera rides just above the ball so the walls fill
 *    the peripheral view (speed perception depends heavily on periphery).
 *  - Full banking with the track, plus an extra lean from lateral g-force,
 *    so the horizon swings through turns like a coaster car.
 *  - Vertical g: the view sinks under compression (bottom of a dip) and
 *    floats on crests / when airborne.
 *  - Speed-dependent field of view and high-frequency vibration; short FOV
 *    "punches" on jumps and landings.
 *  - Look-ahead along the course so obstacles stay readable.
 * Everything scales with the player's "speed effects" setting.
 */
/** Turn unit vector `to` back toward `from` so it is at most `maxAng` radians away. Returns true if it was limited. */
function limitTurn(from: Vector3, to: Vector3, maxAng: number): boolean {
  const c = Math.max(-1, Math.min(1, from.dot(to)));
  const ang = Math.acos(c);
  if (ang <= maxAng || ang < 1e-5) return false;
  // slerp from `from` toward `to` by maxAng
  const ortho = to.clone().addScaledVector(from, -c);
  if (ortho.lengthSq() < 1e-10) return false;
  ortho.normalize();
  to.copy(from).multiplyScalar(Math.cos(maxAng)).addScaledVector(ortho, Math.sin(maxAng));
  return true;
}

export class ChaseCamera {
  readonly cam: PerspectiveCamera;
  private pos = new Vector3();
  private look = new Vector3();
  private up = new Vector3(0, 1, 0);
  private initialised = false;
  private P = new Vector3(); private T = new Vector3(); private U = new Vector3(); private R = new Vector3();
  private P2 = new Vector3(); private T2 = new Vector3(); private U2 = new Vector3(); private R2 = new Vector3();
  private airPull = 0;
  private lastV = new Vector3();
  private latG = 0;      // smoothed lateral acceleration (m/s^2, + = pushed right)
  private vertG = 0;     // smoothed normal-load excess in g
  private dip = 0;       // current vertical camera offset
  private fovPunch = 0;
  private magPull = 0;
  private t = 0;
  shake = 0;
  fx = 0.8;              // speed-effects strength 0..1
  private baseFov = 80;
  /** 0 tablet .. 1 smallest phones: a slightly tighter view so the ball and obstacles read bigger. */
  compact = 0;
  /** Auto Ball: sit back and up a little, to show the line ahead. */
  autoTarget = 0;
  private autoK = 0;
  private freeK = 0;     // 0 = ride the track, 1 = follow the ball freely (it has left the channel)
  private freeDir = new Vector3(0, 0, -1);
  private proj?: TrackProjector; private projTrack?: Track;
  private probe = new Vector3();

  constructor(aspect: number) {
    this.cam = new PerspectiveCamera(80, aspect, 0.1, 6000);
  }

  resize(aspect: number) {
    this.cam.aspect = aspect;
    // Portrait screens are narrow: a wide vertical FOV keeps the walls in the periphery.
    this.baseFov = aspect < 0.75 ? 84 : aspect < 1.2 ? 76 : 66;
    this.cam.updateProjectionMatrix();
  }

  snap() { this.initialised = false; }
  /** Carry on smoothly from wherever the camera is now (e.g. after the plunger's view). */
  adopt(pos: Vector3, look: Vector3, v: Vector3) {
    this.pos.copy(pos); this.look.copy(look); this.up.set(0, 1, 0); this.lastV.copy(v);
    this.latG = 0; this.vertG = 0; this.freeK = 0;
    this.initialised = true;
  }
  punch(amount: number) { this.fovPunch = Math.max(this.fovPunch, amount); }

  /** How far inside the ball's own pipe a point is (m; < 0 outside), or NaN where it's no pipe. */
  private depthIn(track: Track, p: Vector3, hintS: number): number {
    if (this.projTrack !== track) { this.proj = new TrackProjector(track); this.projTrack = track; }
    const pr = this.proj!;
    pr.hint = Math.max(0, Math.min(track.n - 1, Math.round(hintS / track.ds)));
    pr.project(p.x, p.y, p.z);
    if (Math.abs(pr.along) > 3 || pr.s < 0.5 || pr.s > track.length - 0.5 || track.tubeAt(pr.s) < 0.5) return NaN;
    return track.channelDepthLocal(pr.s, pr.x, pr.y);
  }

  /**
   * (v25) THE CAMERA STAYS IN THE PIPE. It trails the ball and eases after it, so where a pipe
   * bends hard (the plunge of a sinkhole, a riser's climb, a tight corner at speed) the line
   * from it to the ball can cut outside the pipe's wall, and for a moment you saw the outside
   * of the tube. Founder: "sometimes you glitch outside of the tube for a little bit ... and
   * then it'll pop you back in". Now, wherever the ball is in a closed pipe, the camera is
   * pulled in along that line until it's at least 0.5 m inside the wall.
   */
  /** (tools: off to measure the camera as it was) */
  static keepIn = true;
  private keepInside(b: BallPhysics) {
    if (!ChaseCamera.keepIn) return;
    const tr = b.track, s = b.proj.s;
    if (tr.tubeAt(s) < 0.5) return;
    const margin = 0.5;
    if (!(this.depthIn(tr, b.p, s) > margin + 0.2)) return; // (the ball itself isn't clearly inside: leave it be)
    const dCam = this.depthIn(tr, this.pos, s - 8);
    if (Number.isNaN(dCam) || dCam >= margin) return;
    let lo = 0, hi = 1;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      this.probe.copy(b.p).lerp(this.pos, mid);
      const d = this.depthIn(tr, this.probe, s - 8 * mid);
      if (d >= margin) lo = mid; else hi = mid;
    }
    this.pos.copy(b.p).lerp(this.pos, lo);
  }

  update(b: BallPhysics, track: Track, dt: number) {
    this.t += dt;
    const fx = this.fx;
    const s = Math.max(0, b.proj.s);
    track.frameAtS(s, this.P, this.T, this.U, this.R);
    const speed = b.v.length();

    // --- g-forces from the ball's actual motion ---
    const acc = new Vector3().subVectors(b.v, this.lastV).multiplyScalar(1 / Math.max(dt, 1e-3));
    this.lastV.copy(b.v);
    if (!this.initialised) acc.set(0, 0, 0);
    const lat = acc.dot(this.R);
    this.latG += (Math.max(-40, Math.min(40, lat)) - this.latG) * Math.min(1, dt * 4);
    const vg = b.contact ? Math.max(-1, Math.min(3, b.normalAccel / 9.81 - 1)) : -0.6;
    this.vertG += (vg - this.vertG) * Math.min(1, dt * 5);

    // --- up vector: ride the bank like a coaster car, plus a g-force lean ---
    const inv = this.U.y < 0.35;
    const bankFollow = inv ? 0.95 : 0.85;
    const desiredUp = new Vector3(0, 1, 0).lerp(this.U, bankFollow).normalize();
    // --- inside a tube: the camera rides with the ball around the pipe ---
    // "Up" points from the ball toward the pipe's axis, so as you roll up the
    // wall and over the top the whole world turns around you.
    const tk = track.tubeAt(s);
    const Hc = track.profile.H;
    let tdx = -b.proj.x, tdy = Hc - b.proj.y;
    const tl = Math.hypot(tdx, tdy) || 1; tdx /= tl; tdy /= tl;
    if (tk > 0.001) {
      const tubeUp = this.R.clone().multiplyScalar(tdx).addScaledVector(this.U, tdy).normalize();
      desiredUp.lerp(tubeUp, tk).normalize();
    }
    const lean = Math.max(-0.22, Math.min(0.22, -this.latG * 0.012)) * fx; // radians
    desiredUp.applyQuaternion(new Quaternion().setFromAxisAngle(this.T, lean));

    // --- position: low and close behind along the track ---
    this.autoK += (this.autoTarget - this.autoK) * Math.min(1, dt * 1.5);
    const back = 6.6 - 0.6 * this.compact + Math.min(3.5, speed * 0.07) + 4 * this.autoK;
    this.airPull += ((b.airborne ? 1 : 0) - this.airPull) * Math.min(1, dt * 2.5);
    const targetDip = (-this.vertG * 0.45 + this.airPull * 1.2) * fx;
    this.dip += (targetDip - this.dip) * Math.min(1, dt * 6);
    const height = 3.0 + this.dip + 2.6 * this.autoK;
    track.frameAtS(Math.max(0, s - back), this.P2, this.T2, this.U2, this.R2);
    const lat0 = b.proj.x * 0.6;
    const vert = Math.max(0, b.proj.y - 0.75) * 0.55;
    const camUp = new Vector3(0, 1, 0).lerp(this.U2, bankFollow).normalize();
    const desiredPos = this.P2.clone().addScaledVector(this.R2, lat0).addScaledVector(this.U2, vert).addScaledVector(camUp, height);
    if (tk > 0.001) {
      // 3 m from the ball toward the pipe's axis (always inside the pipe)
      const tubePos = this.P2.clone().addScaledVector(this.R2, b.proj.x + tdx * 3.0).addScaledVector(this.U2, b.proj.y + tdy * 3.0);
      desiredPos.lerp(tubePos, tk);
    }

    // --- look ahead along the course ---
    const ahead = Math.min(16, 6 + speed * 0.3) + 8 * this.autoK;
    track.frameAtS(s + ahead, this.P2, this.T2, this.U2, this.R2);
    const aheadPt = this.P2.clone().addScaledVector(this.U2, 0.9).addScaledVector(this.R2, b.proj.x * 0.3);
    if (tk > 0.001) {
      const tubeAhead = this.P2.clone().addScaledVector(this.R2, b.proj.x * 0.7).addScaledVector(this.U2, Hc + (b.proj.y - Hc) * 0.7);
      aheadPt.lerp(tubeAhead, tk);
    }
    const desiredLook = b.p.clone().lerp(aheadPt, 0.5);

    // --- the ball is always the centrepiece ---
    // When it leaves the channel (riding a roof or the outside of a pipe, beside
    // the gutter, or flying high above it) the track-relative view could leave
    // it hidden behind a wall or roof. Then the camera follows the BALL itself:
    // behind it along its motion, a little above, looking at it.
    {
      const pr = b.proj, tr = b.track;
      const prof = tr.profileAt(pr.s);
      const W = prof.a + prof.rc;
      const [wl, wr] = tr.wallsAt(pr.s);
      const top = Math.max(wl, wr);
      const onRoof = tr.isTunnel(pr.s) && pr.y > prof.H - 0.2;
      const outsidePipe = tr.tubeAt(pr.s) > 0.85 && tr.channelDepthLocal(pr.s, pr.x, pr.y) < -0.05;
      const beside = Math.abs(pr.x) > W + 0.3;
      const highAir = !b.contact && pr.y > top + 5;
      const lost = Math.abs(pr.along) > 2.5;
      // (v25) never in the colony's tubes: they're closed, and where two meet the ball is in
      // their shared hollow, not outside; following it from above put the camera out through the roof
      const want = (!tr.layout.guide || !ChaseCamera.keepIn) && (onRoof || outsidePipe || beside || highAir || lost) ? 1 : 0;
      this.freeK += (want - this.freeK) * Math.min(1, dt * (want ? 6 : 2.5));
      if (this.freeK > 0.001) {
        const vh = new Vector3(b.v.x, 0, b.v.z);
        if (vh.lengthSq() > 4) this.freeDir.lerp(vh.normalize(), Math.min(1, dt * 3)).normalize();
        else this.freeDir.lerp(new Vector3(this.T.x, 0, this.T.z).normalize(), Math.min(1, dt * 2)).normalize();
        const freePos = b.p.clone().addScaledVector(this.freeDir, -(8 + Math.min(4, speed * 0.06))).add(new Vector3(0, 3.6, 0));
        const freeLook = b.p.clone().addScaledVector(this.freeDir, 3);
        const e = this.freeK * this.freeK * (3 - 2 * this.freeK);
        desiredPos.lerp(freePos, e);
        desiredLook.lerp(freeLook, e);
        desiredUp.lerp(new Vector3(0, 1, 0), e).normalize();
      }
    }

    if (!this.initialised) {
      this.pos.copy(desiredPos); this.look.copy(desiredLook); this.up.copy(desiredUp);
      this.initialised = true;
    } else {
      const kp = 1 - Math.exp(-dt * 10);
      const kl = 1 - Math.exp(-dt * 13);
      const ku = 1 - Math.exp(-dt * (inv ? 2.6 : tk > 0.5 ? 6 : 5)); // inverted: the world rolls round you, it doesn't snap
      const oldUp = this.up.clone();
      const oldDir = this.look.clone().sub(this.pos).normalize();
      this.pos.lerp(desiredPos, kp);
      this.look.lerp(desiredLook, kl);
      this.up.lerp(desiredUp, ku);
      if (this.up.lengthSq() < 0.09) this.up.addScaledVector(this.R, 0.5); // never collapse when flipping over
      this.up.normalize();
      // SPIN LIMIT: at insane speeds the track's frame swings round faster than
      // the eye can follow (loops, rolls, banks taken in a blink). The camera's
      // roll and turn are capped, so the world sweeps round you smoothly
      // instead of flicking: the faster you go, the steadier the horizon.
      const k = Math.max(0, Math.min(1, (speed - 40) / 80));
      if (k > 0) {
        limitTurn(oldUp, this.up, (5.5 - 3.9 * k) * dt);
        const dir = this.look.clone().sub(this.pos);
        const dist = dir.length();
        if (dist > 1e-3) {
          dir.multiplyScalar(1 / dist);
          if (limitTurn(oldDir, dir, (9 - 5 * k) * dt)) this.look.copy(this.pos).addScaledVector(dir, dist);
        }
      }
    }
    if (this.pos.distanceTo(b.p) > 14) this.pos.lerp(desiredPos, 0.5);
    this.keepInside(b);

    this.cam.position.copy(this.pos);
    // --- vibration: road rumble that grows with speed, plus impact shake ---
    const sp01 = Math.min(1, speed / 32);
    const rumble = (b.contact ? 0.012 + 0.05 * sp01 * sp01 : 0.004) * fx;
    const amp = rumble + this.shake * 0.14;
    if (amp > 0) {
      const t = this.t;
      const nx = Math.sin(t * 61.3) * 0.6 + Math.sin(t * 97.1 + 1.3) * 0.4;
      const ny = Math.sin(t * 73.7 + 0.7) * 0.6 + Math.sin(t * 113.9 + 2.1) * 0.4;
      this.cam.position.addScaledVector(this.R, nx * amp).addScaledVector(this.up, ny * amp);
    }
    this.shake = Math.max(0, this.shake - dt * 4);
    this.cam.up.copy(this.up);
    this.cam.lookAt(this.look);

    // --- field of view widens with speed; short punches on jumps/landings ---
    this.fovPunch = Math.max(0, this.fovPunch - dt * 18);
    // tractor beam yanking you through the air: the view narrows toward the surface (dolly-zoom pull)
    const pullT = b.magnetActive && !b.contact && b.magnetHasTarget ? 7 * b.magnetForce : 0;
    this.magPull += (pullT - this.magPull) * Math.min(1, dt * 8);
    // warp: at tube speeds the view stretches wider still
    const warp = tk * Math.min(16, Math.max(0, speed - 38) * 0.5) + (b.turboMul() - 1) * 10;
    const fov = this.baseFov - 5 * this.compact + (Math.min(18, Math.max(0, speed - 10) * 0.75) + warp + this.fovPunch - this.magPull) * (0.4 + 0.6 * fx);
    if (Math.abs(this.cam.fov - fov) > 0.05) {
      this.cam.fov += (fov - this.cam.fov) * Math.min(1, dt * 4);
      this.cam.updateProjectionMatrix();
    }
  }
}
