import { describe, expect, it } from 'vitest';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { liningOf, cutInto } from '../tools/lining';

/**
 * (v26.1) THE CASTING: the ball never shows inside the lining you can see. Founder: "the ball
 * cannot sink below the floor ... make the floor and the entire tubes and gutters finite ... It's
 * just physics. If I had a steel ball running through an aluminum tube, it's not gonna
 * mysteriously seep into the tube or go through it". The lining is built exactly as the game
 * builds it, and at every physics step the ball is measured against it: how deep the nearest
 * lining triangle cuts into the ball (rolling on it: about 0).
 */
const courseOf = (id: string) => new Course(CATALOG.find((c) => c.id === id)!.layout());
const CUT = 0.3; // (m, of a 1.15 m ball: the rows and rings of the lining are a few cm off the true curve)

function ride(id: string, setup: (run: Run) => void, seconds: number, steer?: (run: Run) => ReturnType<ProPilot['decide']> | null) {
  const course = courseOf(id), mat = MATERIALS[CATALOG.find((c) => c.id === id)!.materialId];
  const lining = liningOf(course, mat);
  const run = new Run(course, mat);
  const pp = new ProPilot(); pp.pace = 0.5;
  run.launch(); setup(run);
  let worst = 0, where = '';
  let inp = pp.decide(run.ball, 1 / 60);
  for (let f = 0; f < 240 * seconds && run.phase !== 'finished'; f++) {
    if (f % 4 === 0) inp = pp.decide(run.ball, 1 / 60);
    const f0 = run.falls;
    run.update(1 / 240, steer?.(run) ?? inp);
    if (run.falls > f0) pp.crashed(run.ball);
    run.pendingEvents.length = 0;
    const b = run.ball;
    if (run.phase !== 'running' || b.recalling) continue;
    const { cut } = cutInto(lining, b.p, b.tune.radius);
    if (cut > worst) { worst = cut; where = `${b.track.layout.id} at ${b.proj.s.toFixed(0)} m`; }
  }
  return { worst, where, course };
}

describe('the casting: the ball never shows inside the lining', () => {
  it('Wood on AUTO, through both loops: their ways out ran through their ways in', () => {
    const { worst, where, course } = ride('wood', (run) => run.ball.v.addScaledVector(run.ball.proj.T, 20), 300);
    expect(course.junctions.filter((j) => j.overlap && j.a === 0 && j.b === 0).length).toBeGreaterThanOrEqual(2);
    expect(worst, where).toBeLessThan(CUT);
  }, 240000);

  it('Rubber, down the Sag and back up into the Bounce Tunnels (the founder\'s ball in the floor)', () => {
    let sk: Course['sinks'][number] | undefined, down = false;
    const { worst, where } = ride('rubber', (run) => {
      sk = run.course.sinks.find((q) => q.id === 'sag')!;
      run.place(sk.s0 - 120, 50, 0, sk.gutter);
    }, 40, (run) => {
      const b = run.ball;
      if (b.activeIndex !== sk!.gutter) down = true;
      return down ? null : { steer: Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12))), magnet: false, jump: false, driveLevel: 1 };
    });
    expect(down).toBe(true);
    expect(worst, where).toBeLessThan(CUT);
  }, 240000);
});
