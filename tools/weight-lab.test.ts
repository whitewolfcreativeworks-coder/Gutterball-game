/**
 * WEIGHT LAB (v26.2): how much each ball flies, and whether its jump still clears things, at a
 * given weight (balls.ts WEIGHT.all). For each ball, at weight 1 and at the new weight:
 *  - its jump on a straight run at 20, 35 and 50 m/s: how high the ball's bottom gets above
 *    the floor (an obstacle block is 1.7 m tall), how long it's up, how far it goes; and the
 *    same with a double jump at the top of the first;
 *  - on AUTO over a few worlds: the share of the run spent in the air when it didn't jump,
 *    and the longest of those flights.
 * Writes WEIGHT_OUT (JSON).
 *
 *   WEIGHT_WORLDS=wood,rubber npx vitest run --config tools/vitest.config.ts weight-lab
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { BALLS, BALL_ORDER, WEIGHT } from '../src/physics/balls';

const WORLDS = (process.env.WEIGHT_WORLDS ?? 'wood,concrete,metal,rubber,stone').split(',');
const NEW = WEIGHT.all;

it('weight lab', () => {
  const out: Record<string, unknown> = {};
  const wood = CATALOG.find((c) => c.id === 'wood')!;
  for (const id of BALL_ORDER) {
    const res: Record<string, unknown> = {};
    for (const w of [1, NEW]) {
      WEIGHT.all = w;
      const jumps: Record<string, number[]> = {};
      for (const v0 of [20, 35, 50]) for (const dbl of [false, true]) {
        // a long straight on Wood (woodFork: 360 m at -7%)
        const course = new Course(wood.layout());
        const run = new Run(course, MATERIALS.wood, {}, BALLS[id]);
        run.launch();
        const s0 = course.main.segmentStarts.find((q) => q.label === 'woodFork')!.s + 60;
        run.place(s0, v0, 0, 0);
        const b = run.ball;
        for (let f = 0; f < 120; f++) { run.update(1 / 240, { steer: 0, magnet: false, jump: false, driveLevel: 1 }); run.pendingEvents.length = 0; }
        let up = 0, top = 0, t = 0, sJ = b.proj.s, pressed = 0, apex = false, prevY = 0;
        for (let f = 0; f < 240 * 6; f++) {
          let jump = false;
          if (pressed === 0 && b.contact) { jump = true; pressed = 1; sJ = b.proj.s; }
          else if (dbl && pressed === 1 && !b.contact && b.proj.y < prevY && !apex) { apex = true; jump = true; pressed = 2; }
          prevY = b.proj.y;
          run.update(1 / 240, { steer: Math.max(-1, Math.min(1, -b.proj.x * 0.4 - b.v.dot(b.proj.R) * 0.2)), magnet: false, jump, driveLevel: 1 });
          run.pendingEvents.length = 0;
          if (pressed && !b.contact) { up = 1; t += 1 / 240; top = Math.max(top, b.proj.y - b.tune.radius); }
          if (up && b.contact && t > 0.1) break;
        }
        jumps[`${v0}${dbl ? 'x2' : ''}`] = [+top.toFixed(2), +t.toFixed(2), +(b.proj.s - sJ).toFixed(1)];
      }
      // on AUTO: how much of the run it spends in the air when it didn't jump
      const flights: Record<string, number[]> = {};
      for (const wid of WORLDS) {
        const c = CATALOG.find((q) => q.id === wid)!;
        const run = new Run(new Course(c.layout()), MATERIALS[c.materialId], {}, BALLS[id]);
        const pp = new ProPilot(); pp.pace = 0.5;
        run.launch(); run.ball.v.addScaledVector(run.ball.proj.T, 20);
        const b = run.ball;
        let frames = 0, air = 0, cur = 0, longest = 0, inp = pp.decide(b, 1 / 60);
        for (let f = 0; f < 240 * 300 && run.phase !== 'finished'; f++) {
          if (f % 4 === 0) inp = pp.decide(b, 1 / 60);
          const f0 = run.falls; run.update(1 / 240, inp); if (run.falls > f0) pp.crashed(b);
          run.pendingEvents.length = 0;
          if (run.phase !== 'running' || b.recalling) continue;
          frames++;
          if (!b.contact && !b.ownFlight && !b.magnetActive && b.sinceContact > 0.06) { air++; cur += 1 / 240; longest = Math.max(longest, cur); } else cur = 0;
        }
        flights[wid] = [+(100 * air / Math.max(1, frames)).toFixed(2), +longest.toFixed(2), +run.time.toFixed(1), run.falls];
      }
      res[`w${w}`] = { jumps, flights };
    }
    out[id] = res;
  }
  WEIGHT.all = NEW;
  writeFileSync(process.env.WEIGHT_OUT ?? 'weight-lab.json', JSON.stringify(out, null, 1));
}, 3600000);
