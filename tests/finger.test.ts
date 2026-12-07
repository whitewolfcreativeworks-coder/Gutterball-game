/**
 * (v26.5) A finger held on the ball stops it. Founder: "holding your finger on the ball should
 * bring it to a stop ... when you let go [of] the ball, it can slowly roll forward with the
 * gravity."
 */
import { describe, expect, it } from 'vitest';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { CATALOG } from '../src/commerce/catalog';
import type { BallInput } from '../src/physics/ball';

const wood = CATALOG.find((c) => c.id === 'wood')!;
const ride = (run: Run, seconds: number, input: (t: number) => BallInput, each?: (t: number) => void) => {
  for (let f = 0; f < 240 * seconds; f++) { run.update(1 / 240, input(f / 240)); run.pendingEvents.length = 0; each?.(f / 240); }
};
const coast = (stop: boolean): BallInput => ({ steer: 0, magnet: false, jump: false, driveLevel: 1, stop });

describe('a finger on the ball (v26.5)', () => {
  it('stops a fast ball going downhill, holds it still, and lets gravity have it back', () => {
    const course = new Course(wood.layout());
    const run = new Run(course, MATERIALS.wood);
    run.launch();
    // the long straight on Wood (woodFork: 360 m at -7 %), at 30 m/s
    const s0 = course.main.segmentStarts.find((q) => q.label === 'woodFork')!.s + 40;
    run.place(s0, 30, 0, 0);
    const b = run.ball;
    ride(run, 0.5, () => coast(false));
    expect(b.v.length()).toBeGreaterThan(25);
    // finger down: it stops within a couple of seconds, and not in an instant
    let stoppedAt = -1;
    ride(run, 3, () => coast(true), (t) => { if (stoppedAt < 0 && b.v.length() < 0.4) stoppedAt = t; });
    expect(stoppedAt).toBeGreaterThan(0.8);
    expect(stoppedAt).toBeLessThan(2.5);
    // held still, on a slope, for a good while: it stays put, and that isn't "stuck" (no reset)
    const sHeld = b.proj.s;
    ride(run, 12, () => coast(true));
    expect(Math.abs(b.proj.s - sHeld)).toBeLessThan(0.5);
    expect(b.v.length()).toBeLessThan(0.2);
    expect(run.falls).toBe(0);
    expect(run.phase).toBe('running');
    // let go: downhill, gravity rolls it on, gently
    ride(run, 4, () => ({ ...coast(false), driveLevel: 0 }));
    expect(b.proj.s).toBeGreaterThan(sHeld + 1);
    expect(b.v.length()).toBeGreaterThan(1);
    expect(b.v.length()).toBeLessThan(6);
    expect(run.falls).toBe(0);
  });

  it('a ball stopped with a finger and left there waits; it isn\'t reset as stuck', () => {
    const course = new Course(wood.layout());
    const run = new Run(course, MATERIALS.wood);
    run.launch();
    const b = run.ball;
    // the launch apron: nearly flat
    run.place(30, 8, 0, 0);
    ride(run, 3, () => coast(true));
    expect(b.v.length()).toBeLessThan(0.4);
    expect(b.parked).toBe(true);
    ride(run, 15, () => ({ ...coast(false), driveLevel: 0 }));
    expect(run.falls).toBe(0);
    expect(b.recalling).toBe(false);
    // and a swipe forward rolls it on, and it isn't parked any more
    run.update(1 / 240, { ...coast(false), push: 1 }); run.pendingEvents.length = 0;
    ride(run, 1, () => coast(false));
    expect(b.v.length()).toBeGreaterThan(2);
    expect(b.parked).toBe(false);
  });

  it('holds it against a tube\'s current too', () => {
    const course = new Course(wood.layout());
    const k = course.all.findIndex((t) => !!t.layout.guide && t.tubeAt(t.length * 0.5) > 0.5);
    expect(k).toBeGreaterThan(-1);
    const run = new Run(course, MATERIALS.wood);
    run.launch();
    run.place(course.all[k].length * 0.4, 20, 0, k);
    const b = run.ball;
    ride(run, 5, () => coast(true));
    expect(b.v.length()).toBeLessThan(0.5);
  });
});
