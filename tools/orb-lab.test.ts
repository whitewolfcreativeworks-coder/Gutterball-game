/**
 * ORB LAB: how catchable are the orbs? Rides every world on AUTO (which
 * follows the orb line) at chill, middle and rip, plus once on middle NOT
 * following it (how many you'd catch by luck), and reports per world: orbs
 * laid on the main course, caught / missed, the share, best streak, FLOWs,
 * points, time and falls. Writes ORB_LAB_OUT (default scratch file).
 *   ORB_WORLDS=wood,ice to narrow; ORB_BALL=rubber|wood; ORB_MODES=chill,middle; ORB_TUNE='{"kP":0.6}' (the pilot's orbTune)
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { ballKind } from '../src/physics/balls';

const MODES = [
  { name: 'chill', pace: 0, chase: true },
  { name: 'middle', pace: 0.5, chase: true },
  { name: 'rip', pace: 1, chase: true },
  { name: 'luck', pace: 0.5, chase: false },
].filter((m) => !process.env.ORB_MODES || process.env.ORB_MODES.split(',').includes(m.name));
const WORLDS = process.env.ORB_WORLDS?.split(',');

export function rideOrbs(id: string, pace: number, chase: boolean, ball = 'steel') {
  const c = CATALOG.find((x) => x.id === id)!;
  const course = new Course(c.layout());
  const run = new Run(course, MATERIALS[c.materialId], {}, ballKind(ball));
  const pp = new ProPilot(); pp.pace = pace; pp.chaseOrbs = chase;
  if (process.env.ORB_TUNE) Object.assign(pp.orbTune, JSON.parse(process.env.ORB_TUNE));
  run.launch(); run.ball.v.addScaledVector(run.ball.proj.T, 20);
  let flowT = 0;
  for (let f = 0; f < 60 * 300 && run.phase !== 'finished'; f++) {
    const f0 = run.falls;
    run.update(1 / 60, pp.decide(run.ball, 1 / 60));
    if (run.falls > f0) pp.crashed(run.ball);
    if (run.ball.flowTime > 0) flowT += 1 / 60;
    run.pendingEvents.length = 0;
  }
  const laid = course.all.reduce((a, t) => a + (t.orbs?.n ?? 0), 0);
  const o = run.orbs;
  return { laid, main: course.main.orbs?.n ?? 0, caught: o.caught, missed: o.missed, share: +o.share.toFixed(3), best: o.bestStreak, flows: o.flows, flowT: +flowT.toFixed(1), points: o.points, time: +run.finishTime.toFixed(1), falls: run.falls, done: run.phase === 'finished' };
}

it('orb lab', () => {
  const out: Record<string, unknown> = {};
  const ball = process.env.ORB_BALL ?? 'steel';
  const rows: string[] = [];
  for (const c of CATALOG) {
    if (WORLDS && !WORLDS.includes(c.id)) continue;
    const res: Record<string, unknown> = {};
    for (const m of MODES) {
      const r = rideOrbs(c.id, m.pace, m.chase, ball);
      res[m.name] = r;
      rows.push(`${c.id.padEnd(9)} ${m.name.padEnd(6)} laid ${String(r.laid).padStart(3)} caught ${String(r.caught).padStart(3)} missed ${String(r.missed).padStart(3)} share ${r.share.toFixed(2)} best ${String(r.best).padStart(3)} flows ${r.flows} (${r.flowT}s) pts ${String(r.points).padStart(5)} t ${r.time.toFixed(1)} falls ${r.falls}${r.done ? '' : ' DNF'}`);
    }
    out[c.id] = res;
  }
  console.log(rows.join('\n'));
  writeFileSync(process.env.ORB_LAB_OUT ?? '/tmp/orb-lab.json', JSON.stringify(out, null, 1));
});
