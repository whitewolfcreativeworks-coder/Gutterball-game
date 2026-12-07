/**
 * CREEP LAB (v26.3): AUTO at the slow end of the slider. For each world, the ball held to a
 * cruise (CREEP_U: the slider position; 0 = 8 km/h), ridden to the finish: did it get there,
 * how long it took, how slow it went on the calm stretches (the median speed), how fast it had
 * to go for the loops (the top speed), how long it sat stalled, how often it fell, and how much
 * of the run it spent down in the colony. Writes CREEP_OUT (JSON).
 *
 *   CREEP_WORLDS=wood CREEP_U=0 npx vitest run --config tools/vitest.config.ts creep-lab
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { Game } from '../src/game/game';

const WORLDS = process.env.CREEP_WORLDS?.split(',');
const U = Number(process.env.CREEP_U ?? 0);
const MINUTES = Number(process.env.CREEP_MIN ?? 60);

it('creep lab', () => {
  const out: Record<string, unknown> = {};
  for (const c of CATALOG) {
    if (WORLDS && !WORLDS.includes(c.id)) continue;
    const run = new Run(new Course(c.layout()), MATERIALS[c.materialId]);
    const pp = new ProPilot(), a = Game.autoFor(U);
    pp.pace = a.pace; pp.cruise = a.cruise;
    run.launch();
    const b = run.ball;
    const speeds: number[] = [];
    let stalled = 0, top = 0, colony = 0, frames = 0, inp = pp.decide(b, 1 / 60), longestStall = 0, stallNow = 0, where = '';
    for (let f = 0; f < 240 * 60 * MINUTES && run.phase !== 'finished'; f++) {
      if (f % 4 === 0) inp = pp.decide(b, 1 / 60);
      const f0 = run.falls; run.update(1 / 240, inp); if (run.falls > f0) pp.crashed(b);
      run.pendingEvents.length = 0;
      if (run.phase !== 'running' || b.recalling) continue;
      frames++;
      const v = b.v.length();
      if (f % 24 === 0) speeds.push(v);
      if (v > top) { top = v; where = `${b.track.layout.id} ${b.proj.s.toFixed(0)}`; }
      if (v < 0.5) { stalled++; stallNow++; longestStall = Math.max(longestStall, stallNow); } else stallNow = 0;
      if (b.activeIndex !== 0 && b.track.layout.guide) colony++;
    }
    speeds.sort((x, y) => x - y);
    out[c.id] = {
      finished: run.phase === 'finished', minutes: +(run.time / 60).toFixed(1), falls: run.falls,
      medianKmh: +(speeds[speeds.length >> 1] * 3.6).toFixed(1), p90Kmh: +(speeds[Math.floor(speeds.length * 0.9)] * 3.6).toFixed(1),
      topKmh: +(top * 3.6).toFixed(0), topAt: where, stalledS: +(stalled / 240).toFixed(1), longestStallS: +(longestStall / 240).toFixed(1),
      colonyShare: +(colony / Math.max(1, frames)).toFixed(2), endedOn: `${b.track.layout.id} ${b.proj.s.toFixed(0)}/${b.track.length.toFixed(0)}`,
    };
    writeFileSync(process.env.CREEP_OUT ?? 'creep-lab.json', JSON.stringify(out, null, 1));
  }
}, 7200000);
