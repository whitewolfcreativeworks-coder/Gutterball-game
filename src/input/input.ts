import type { BallInput } from '../physics/ball';
import { steerFromRoll, tiltFromGravity, wrap180 } from './tilt';

/**
 * Input: device tilt (steer / jump / magnet) + swipe up/down (launch and
 * propulsion). Keyboard exists only for desktop development. There are no
 * on-screen or touch steering controls: Gutterball is a tilt game.
 *
 * Tilt is measured relative to a calibrated neutral pose, captured at launch
 * and on demand, so players can hold the phone however they like.
 *
 *   roll  (left/right)   -> steer
 *   pitch back (top of phone toward you, a quick flick)  -> jump
 *   pitch forward (top away from you, held)               -> magnet
 *   swipe up / down       -> propulsion level up / down (first swipe up launches)
 *   finger held on the ball -> it stops, and stays stopped until you let go (v26.5)
 *
 * Jump requires a *flick* (fast change past a threshold) so ordinary slow
 * re-gripping doesn't trigger it; magnet uses a threshold with hysteresis.
 */
export type InputMode = 'tilt' | 'keyboard';

export interface InputSettings {
  sensitivity: number;   // 0.5..3 (higher = less tilt for full steering)
  deadzone: number;      // degrees
  maxTilt: number;       // degrees for full steer at sensitivity 1
  jumpThreshold: number; // degrees past neutral (backward)
  magnetThreshold: number; // degrees past neutral (forward)
  invertSteer: boolean;
  keepView: boolean;     // keep the game view fixed if the OS rotates the screen mid-run
}

export const DEFAULT_INPUT_SETTINGS: InputSettings = {
  sensitivity: 1.8, deadzone: 0.6, maxTilt: 16, jumpThreshold: 7, magnetThreshold: 9, invertSteer: false, keepView: true,
};

/** Current screen rotation in window.orientation semantics (90 = device turned counter-clockwise). */
export function screenAngle(): number {
  const wo = (window as any).orientation;
  if (typeof wo === 'number') return wo;
  const so: any = (screen as any).orientation;
  if (so && typeof so.angle === 'number') return so.angle > 180 ? so.angle - 360 : so.angle;
  return 0;
}

export class InputManager {
  mode: InputMode = 'keyboard';
  settings: InputSettings = { ...DEFAULT_INPUT_SETTINGS };
  sensorAvailable = false;
  sensorPermission: 'unknown' | 'granted' | 'denied' = 'unknown';
  driveLevel = 1;
  /** Degrees the display is being counter-rotated (touch gestures are rotated to match). */
  displayRotation = 0;
  onLaunch?: () => void;
  onDriveChange?: (lvl: number) => void;
  onRestart?: () => void;
  onPause?: () => void;

  private keys = new Set<string>();
  private steerSmooth = 0;
  private jumpQueued = false;
  // tilt
  private hasMotion = false;      // accelerometer gravity available
  private hasOrientation = false; // orientation (Euler) events available
  private g = [0, 0, 0];          // low-passed gravity, "up" convention
  private motionSign = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? -1 : 1;
  private signVotes = 0;
  private signLocked = false;
  private lockAngle = 0;          // screen rotation captured at calibration
  private roll = 0; private pitch = 0;
  private roll0 = 0; private pitch0 = 60;
  private beta = 0; private gamma = 0;
  private pitchHistory: Array<[number, number]> = [];
  private jumpArmed = true;
  private magnetTilt = false;
  private lastTiltAt = 0;
  private magnetBlockUntil = 0;
  private magnetSince = 0;
  // touch
  enabled = true;

  constructor(private el: HTMLElement) {
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    el.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false });
    el.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
    el.addEventListener('touchend', (e) => this.onTouchEnd(e), { passive: false });
    el.addEventListener('touchcancel', (e) => this.onTouchEnd(e), { passive: false });
    el.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') this.onMouseDown(e); });
    window.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') this.onMouseUp(e); });
    window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.onMouseMove(e); });
    window.addEventListener('deviceorientation', (e) => this.onOrientation(e));
    window.addEventListener('devicemotion', (e) => this.onMotion(e));
    if (matchMedia('(pointer: coarse)').matches) this.mode = 'tilt';
  }

  /** Must be called from a user gesture on iOS. */
  async requestSensors(): Promise<boolean> {
    const DOE: any = (window as any).DeviceOrientationEvent;
    const DME: any = (window as any).DeviceMotionEvent;
    if (!DOE && !DME) { this.sensorPermission = 'denied'; return false; }
    try {
      // Both requests must start inside the same user gesture
      const reqs: Promise<string>[] = [];
      if (DME && typeof DME.requestPermission === 'function') reqs.push(DME.requestPermission());
      if (DOE && typeof DOE.requestPermission === 'function') reqs.push(DOE.requestPermission());
      const res = await Promise.all(reqs.map((p) => p.catch(() => 'denied')));
      this.sensorPermission = res.length === 0 || res.some((r) => r === 'granted') ? 'granted' : 'denied';
    } catch {
      this.sensorPermission = 'denied';
    }
    if (this.sensorPermission === 'granted') {
      // wait briefly for a reading to confirm real hardware
      await new Promise((r) => setTimeout(r, 300));
      if (this.hasMotion || this.hasOrientation) { this.mode = 'tilt'; this.calibrate(); return true; }
    }
    return false;
  }

  /** Neutral = how the player is holding the device right now (also fixes the steering axis). */
  calibrate() {
    this.lockAngle = screenAngle();
    this.updateTilt();
    this.roll0 = this.roll;
    this.pitch0 = this.pitch;
    this.pitchHistory.length = 0;
    this.jumpArmed = true;
    this.magnetTilt = false;
  }

  private onMotion(e: DeviceMotionEvent) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    const sgn = this.motionSign;
    const x = a.x * sgn, y = a.y * sgn, z = a.z * sgn;
    if (!this.hasMotion) { this.g = [x, y, z]; this.hasMotion = true; this.sensorAvailable = true; }
    // Low-pass to remove hand jitter while staying responsive (~60 Hz events)
    const k = 0.35;
    this.g[0] += (x - this.g[0]) * k; this.g[1] += (y - this.g[1]) * k; this.g[2] += (z - this.g[2]) * k;
    this.updateTilt();
    this.afterTilt();
  }

  private onOrientation(e: DeviceOrientationEvent) {
    if (e.beta == null || e.gamma == null) return;
    this.beta = e.beta; this.gamma = e.gamma;
    if (!this.hasOrientation) { this.hasOrientation = true; this.sensorAvailable = true; }
    // Confirm the accelerometer sign convention using gamma where gamma is reliable
    if (this.hasMotion && !this.signLocked && this.lockAngle === 0 && Math.abs(e.gamma) > 8 && Math.abs(e.gamma) < 50 && Math.abs(e.beta) < 60) {
      const r = tiltFromGravity(this.g[0], this.g[1], this.g[2], 0).roll;
      if (Math.abs(r) > 5) {
        this.signVotes += Math.sign(r) === Math.sign(e.gamma) ? 1 : -1;
        if (this.signVotes <= -12) { this.motionSign *= -1; this.g = this.g.map((v) => -v); this.signVotes = 0; this.signLocked = true; this.calibrate(); }
        if (this.signVotes >= 12) this.signLocked = true;
      }
    }
    if (!this.hasMotion) { this.updateTilt(); this.afterTilt(); }
  }

  private updateTilt() {
    if (this.hasMotion) {
      const t = tiltFromGravity(this.g[0], this.g[1], this.g[2], this.lockAngle);
      this.roll = t.roll; this.pitch = t.pitch;
    } else if (this.hasOrientation) {
      this.roll = this.gamma; this.pitch = this.beta;
    }
  }

  private afterTilt() {
    const now = performance.now();
    const dp = wrap180(this.pitch - this.pitch0);
    this.pitchHistory.push([now, dp]);
    while (this.pitchHistory.length && now - this.pitchHistory[0][0] > 380) this.pitchHistory.shift();
    if (this.mode !== 'tilt') return;
    // Jump: backward flick (top toward player => pitch increases)
    const oldest = this.pitchHistory[0]?.[1] ?? dp;
    // a flick: past the threshold AND moved at least 40 % of it within 300 ms
    if (this.jumpArmed && dp > this.settings.jumpThreshold && dp - oldest > this.settings.jumpThreshold * 0.35) {
      this.jumpQueued = true;
      this.jumpArmed = false;
      // the wrist springs back after a flick and often overshoots forward:
      // don't let that bounce fire the magnet and yank you straight back down
      this.magnetBlockUntil = now + 450;
      this.magnetTilt = false;
    }
    // re-arm as soon as the device comes back most of the way, so a quick second flick double-jumps
    if (!this.jumpArmed && dp < this.settings.jumpThreshold * 0.65) { this.jumpArmed = true; this.pitchHistory.length = 0; }
    // Magnet: a deliberate forward tilt, held for a moment (not a passing wobble), with hysteresis
    if (dp < -this.settings.magnetThreshold && now > this.magnetBlockUntil) {
      if (!this.magnetSince) this.magnetSince = now;
      if (!this.magnetTilt && now - this.magnetSince > 80) this.magnetTilt = true;
    } else this.magnetSince = 0;
    if (this.magnetTilt && dp > -this.settings.magnetThreshold * 0.45) this.magnetTilt = false;
    // Your grip drifts during a run: while you're not jumping or using the
    // magnet, the neutral pose slowly follows how you're holding the device
    // (~4 s), so "forward" and "back" always mean the same small motion.
    if (!this.magnetTilt && this.jumpArmed && Math.abs(dp) < 4) {
      const dtS = this.lastTiltAt ? Math.min(0.1, (now - this.lastTiltAt) / 1000) : 0;
      this.pitch0 += wrap180(this.pitch - this.pitch0) * Math.min(1, dtS / 4);
    }
    this.lastTiltAt = now;
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (!this.enabled) return;
    const k = e.key.toLowerCase();
    if (down && !this.keys.has(k)) {
      if (k === ' ' ) this.jumpQueued = true;
      if (k === 'arrowup' || k === 'w') this.swipe(1);
      if (k === 'arrowdown' || k === 's') this.swipe(-1);
      if (k === 'q') this.swipe(0, 0.7, -1);
      if (k === 'e') this.swipe(0, 0.7, 1);
      if (k === 'r') this.onRestart?.();
      if (k === 'escape' || k === 'p') this.onPause?.();
      if (k === 'enter') this.onLaunch?.();
      if (k === 'c') this.calibrate();
    }
    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(k)) e.preventDefault();
    if (down) this.keys.add(k); else this.keys.delete(k);
    if (down && this.mode !== 'tilt') this.mode = 'keyboard';
  }

  /**
   * SWIPES, in any direction (the angle of your swipe is the direction you shove the ball):
   *   up (forward)            -> launch, then a push (a faster flick pushes harder)
   *   down (back over the ball) -> brake: each swipe slows you a step; a slow drag brakes hardest
   *   left / right            -> a shove across the gutter that way
   *   diagonals               -> a mix: up-left pushes and shoves left, down-right brakes and shoves right
   * Tilt and swipe stack: tilt right and flick right for a hard move across.
   * `fwd` is +1 straight up the screen, -1 straight down; `side` is +1 right.
   */
  private swipe(dir: number, strength = 0.6, side = 0) {
    if (dir > 0 && Math.abs(side) < 0.4 && this.onLaunch) {
      // launch takes precedence (game decides if it's in ready state)
      const consumed = (this.onLaunch as any)() === true;
      if (consumed) return;
    }
    const fwd = Math.max(-1, Math.min(1, dir));
    if (fwd > 0.35) this.pushQueued = Math.max(this.pushQueued, strength * Math.min(1, (fwd - 0.2) / 0.6));
    if (fwd < -0.35) this.brakeQueued = Math.max(this.brakeQueued, strength * Math.min(1, (-fwd - 0.2) / 0.6));
    if (Math.abs(side) > 0.35) this.nudgeQueued = Math.max(-1, Math.min(1, this.nudgeQueued + Math.sign(side) * Math.min(1, (Math.abs(side) - 0.2) / 0.6) * Math.max(0.5, strength)));
  }
  private brakeQueued = 0;
  private nudgeQueued = 0;
  private pushQueued = 0;

  /**
   * (v26.5) THE FINGER ON THE BALL. Put a finger on the ball and keep it there (a moment, so a
   * tap or the start of a swipe isn't one) and the ball comes to a stop under it, and stays
   * stopped while it's there. Lift it and the ball's the course's again (downhill, it rolls on).
   * Start swiping from there instead and it's a swipe, from where your finger was: hold, then
   * flick forward, and you're off.
   * Only on the ball (or close by): a thumb resting on the edge of the screen, holding the phone,
   * doesn't stop anything.
   */
  ballView?: () => { x: number; y: number; r: number } | null;   // the ball on the game view, px from its centre
  onBallHold?: (on: boolean) => void;
  private holdCand = -1;     // a touch on the ball, not yet held long enough
  private holdId = -1;       // the touch holding the ball
  private holdMouse = false;
  static readonly HOLD_MS = 170;
  static readonly HOLD_SLOP = 14;   // px a finger can wander and still be holding
  /** Is a screen point on the ball (or near enough for a fingertip)? */
  private onBall(x: number, y: number) {
    const b = this.ballView?.();
    if (!b) return false;
    const W = window.innerWidth, H = window.innerHeight;
    const [vx, vy] = this.rot(x - W / 2, y - H / 2);
    return Math.hypot(vx - b.x, vy - b.y) <= Math.max(70, 2.2 * b.r);
  }
  private setHold(on: boolean) {
    const was = this.holdId >= 0 || this.holdMouse;
    if (on !== was) this.onBallHold?.(on);
  }
  /** Is a finger (or the mouse, or X on a keyboard) holding the ball right now? */
  get holding() { return this.holdId >= 0 || this.holdMouse || this.keys.has('x'); }

  // Touch: swipe up anywhere launches / pushes. A quick THUMB TAP near the left
  // or right edge does the same (so you can push without letting go of the
  // device while you steer). Taps in the middle do nothing.
  private touches = new Map<number, { x: number; y: number; t: number }>();
  private onTouchStart(e: TouchEvent) {
    if (!this.enabled) return;
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      this.touches.set(t.identifier, { x: t.clientX, y: t.clientY, t: performance.now() });
      if (this.holdCand < 0 && this.holdId < 0 && this.onBall(t.clientX, t.clientY)) this.holdCand = t.identifier;
    }
  }
  private onTouchMove(e: TouchEvent) {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const st = this.touches.get(t.identifier);
      if (!st || Math.hypot(t.clientX - st.x, t.clientY - st.y) <= InputManager.HOLD_SLOP) continue;
      if (t.identifier === this.holdCand) this.holdCand = -1;   // it's a swipe, not a hold
      if (t.identifier === this.holdId) {
        // holding, then off it goes: let go of the ball, and it's a swipe from where the finger was
        this.setHold(false); this.holdId = -1;
        st.t = performance.now() - 60;
      }
    }
  }
  /** (a touch on the ball becomes a hold once it's stayed put long enough) */
  private checkHold() {
    if (this.holdCand < 0) return;
    const st = this.touches.get(this.holdCand);
    if (!st) { this.holdCand = -1; return; }
    if (performance.now() - st.t >= InputManager.HOLD_MS) { this.setHold(true); this.holdId = this.holdCand; this.holdCand = -1; }
  }
  private onTouchEnd(e: TouchEvent) {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const st = this.touches.get(t.identifier);
      this.touches.delete(t.identifier);
      if (t.identifier === this.holdCand) this.holdCand = -1;
      // (lifting the finger that held the ball: it's let go, and that's all)
      if (t.identifier === this.holdId) { this.setHold(false); this.holdId = -1; continue; }
      if (!st || !this.enabled) continue;
      const [dx, dy] = this.rot(t.clientX - st.x, t.clientY - st.y);
      const dtm = performance.now() - st.t;
      const len = Math.hypot(dx, dy);
      if (len > 40 && dtm < (dy > Math.abs(dx) ? 1200 : 700)) {
        const speed = len / Math.max(1, dtm); // px per ms
        const fwd = -dy / len, side = dx / len;
        // forward / sideways: a faster flick is harder; straight back: a slower, deliberate drag brakes harder
        const strength = fwd < -0.7 ? Math.max(0.35, Math.min(1, 1.2 - speed * 0.6)) : Math.max(0.15, Math.min(1, (speed - 0.25) / 1.6));
        this.swipe(fwd, strength, side);
      } else if (dtm < 300 && Math.hypot(dx, dy) < 24 && this.isEdgeTap(st.x, st.y)) {
        this.swipe(1, 0.75);
        this.onThumbTap?.();
      }
    }
  }
  /** Called on each thumb-tap push (for feedback). */
  onThumbTap?: () => void;
  /** Is a screen point in the left/right thumb zones of the (possibly counter-rotated) game view? */
  private isEdgeTap(x: number, y: number) {
    const W = window.innerWidth, H = window.innerHeight;
    const [vx, vy] = this.rot(x - W / 2, y - H / 2);
    const sideways = Math.abs(this.displayRotation) % 180 === 90;
    const vw = sideways ? H : W, vh = sideways ? W : H;
    if (vy < -vh * 0.36) return false;            // not up by the pause button / clock
    return Math.abs(vx) > vw * 0.27;              // the outer ~23 % on each side
  }

  /** Screen-space delta -> game-view delta when the view is counter-rotated. */
  private rot(dx: number, dy: number): [number, number] {
    const a = (-this.displayRotation * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    return [dx * c - dy * s, dx * s + dy * c];
  }

  private mouseStart: { x: number; y: number; t: number; ball: boolean } | null = null;
  private onMouseDown(e: PointerEvent) { this.mouseStart = { x: e.clientX, y: e.clientY, t: performance.now(), ball: this.enabled && this.onBall(e.clientX, e.clientY) }; }
  private onMouseMove(e: PointerEvent) {
    const ms = this.mouseStart;
    if (!ms || Math.hypot(e.clientX - ms.x, e.clientY - ms.y) <= InputManager.HOLD_SLOP) return;
    ms.ball = false;
    if (this.holdMouse) { this.setHold(false); this.holdMouse = false; ms.x = e.clientX; ms.y = e.clientY; }
  }
  private onMouseUp(e: PointerEvent) {
    if (!this.mouseStart) return;
    if (this.holdMouse) { this.setHold(false); this.holdMouse = false; this.mouseStart = null; return; }
    const dy = e.clientY - this.mouseStart.y, dx = e.clientX - this.mouseStart.x;
    const len = Math.hypot(dx, dy);
    if (len > 60) this.swipe(-dy / len, 0.6, dx / len);
    this.mouseStart = null;
  }

  sample(dt: number): BallInput {
    this.checkHold();
    if (this.mouseStart?.ball && !this.holdMouse && performance.now() - this.mouseStart.t >= InputManager.HOLD_MS) { this.setHold(true); this.holdMouse = true; }
    let steer = 0;
    let magnet = false;
    if (this.mode === 'tilt') {
      const r = wrap180(this.roll - this.roll0);
      steer = steerFromRoll(r, this.settings.deadzone, this.settings.maxTilt, this.settings.sensitivity);
      magnet = this.magnetTilt;
    }
    // keyboard always works
    const kl = this.keys.has('arrowleft') || this.keys.has('a');
    const kr = this.keys.has('arrowright') || this.keys.has('d');
    if (kl || kr) steer = (kr ? 1 : 0) - (kl ? 1 : 0);
    if (this.keys.has('shift') || this.keys.has('m') || this.keys.has('f')) magnet = true;
    if (this.settings.invertSteer) steer = -steer;
    steer = Math.max(-1, Math.min(1, steer));
    // light smoothing (sensor noise); keyboard ramps
    const k = this.mode === 'keyboard' ? 10 : 30;
    this.steerSmooth += (steer - this.steerSmooth) * Math.min(1, dt * k);
    const jump = this.jumpQueued;
    this.jumpQueued = false;
    const push = this.pushQueued;
    this.pushQueued = 0;
    const brake = this.brakeQueued;
    this.brakeQueued = 0;
    let nudge = this.nudgeQueued;
    this.nudgeQueued = 0;
    if (this.settings.invertSteer) nudge = -nudge;
    return { steer: this.steerSmooth, magnet, jump, driveLevel: this.driveLevel, push, brake, nudge, stop: this.holding };
  }

  /** Debug readout for the calibration screen. */
  tiltReadout() {
    const roll = wrap180(this.roll - this.roll0);
    return { pitch: wrap180(this.pitch - this.pitch0), roll, steer: steerFromRoll(roll, this.settings.deadzone, this.settings.maxTilt, this.settings.sensitivity), has: this.hasMotion || this.hasOrientation, source: this.hasMotion ? 'gravity' : this.hasOrientation ? 'orientation' : 'none' };
  }
}
