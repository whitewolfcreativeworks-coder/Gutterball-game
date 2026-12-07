/**
 * (v26.3) AUTO's slider: CHILL creeps, RIP rips. The slow end holds the ball to a crawl with a
 * hand on it, lets it roll down into the sinkholes, and speeds up only for the loops and gaps.
 */
import { describe, expect, it } from 'vitest';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { Game } from '../src/game/game';

describe('the Auto Ball slider (v26.3)', () => {
  it('the far right is the RIP it always was; the far left creeps at about 5 mph', () => {
    expect(Game.autoFor(1)).toEqual({ pace: Game.RIP_PACE, cruise: Infinity });
    expect(Game.autoFor(0).cruise * 2.237).toBeCloseTo(5, 0);   // m/s to mph
    // creeping all the way to CREEP_END, faster as it goes; then the pace rises to RIP
    let last = 0;
    for (let u = 0; u < Game.CREEP_END; u += 0.05) { const c = Game.autoFor(u).cruise; expect(c).toBeGreaterThan(last); last = c; }
    let pace = -1;
    for (let u = Game.CREEP_END; u <= 1.0001; u += 0.1) { const a = Game.autoFor(u); expect(a.cruise).toBe(Infinity); expect(a.pace).toBeGreaterThan(pace); pace = a.pace; }
  });

  it('what the creep holds the ball to is always a number, on every gutter of every world', () => {
    for (const c of CATALOG) {
      const run = new Run(new Course(c.layout()), MATERIALS[c.materialId]);
      const pp = new ProPilot();
      for (const tr of run.ball.tracks) for (let s = 0; s <= tr.length; s += 2) {
        const v = pp.needSpeed(run.ball, tr, s);
        expect(Number.isFinite(v), `${c.id} ${tr.layout.id} ${s}`).toBe(true);
        expect(v).toBeLessThanOrEqual(45);
      }
    }
  }, 120000);

  it('creeping, it holds to a crawl, never jumps, and the hand never brakes it past the crawl', () => {
    const c = CATALOG.find((q) => q.id === 'wood')!;
    const run = new Run(new Course(c.layout()), MATERIALS[c.materialId]);
    const pp = new ProPilot(), a = Game.autoFor(0);
    pp.pace = a.pace; pp.cruise = a.cruise;
    run.launch();
    const b = run.ball, speeds: number[] = [];
    let inp = pp.decide(b, 1 / 60), jumps = 0;
    for (let f = 0; f < 240 * 90; f++) {
      if (f % 4 === 0) { inp = pp.decide(b, 1 / 60); if (inp.jump) jumps++; }
      run.update(1 / 240, inp); run.pendingEvents.length = 0;
      if (f > 240 * 10 && f % 24 === 0) speeds.push(b.v.length());
    }
    speeds.sort((x, y) => x - y);
    const median = speeds[speeds.length >> 1];
    expect(median * 3.6).toBeGreaterThan(6);    // km/h: rolling,
    expect(median * 3.6).toBeLessThan(12);      // but only just
    expect(speeds[0]).toBeGreaterThan(0.5);     // and it never stops
    expect(jumps).toBe(0);
    expect(run.falls).toBe(0);
  }, 60000);
});
