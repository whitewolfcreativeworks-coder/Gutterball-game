/**
 * PIT LAB: every pitfall on a course (PIT_COURSE, default wood). For each, the
 * ball arrives 160 m before the sinkhole at a range of speeds and the rider
 * either lines up in the middle and rolls on (PIT_JUMPS -1), jumps a chosen
 * distance before the hole (0+), or rides the wall round it (-2 left, -3 right).
 * Where does it end up (on the line, or down in the lower route), does it ever
 * get lost (a recall), and what does falling in cost by the time both have
 * merged again? Writes PIT_LAB_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { CATALOG } from '../src/commerce/catalog';
import { ballKind } from '../src/physics/balls';

it('pit lab', () => {
  const id = process.env.PIT_COURSE ?? 'wood';
  const c = CATALOG.find((x) => x.id === id)!;
  const out: string[] = [];
  const course = new Course(c.layout());
  const only = process.env.PIT_ONLY;
  const speeds = (process.env.PIT_V ?? '40,55,70,90').split(',').map(Number);
  const jumps = (process.env.PIT_JUMPS ?? '-1,5,20,40,-2,-3').split(',').map(Number);
  for (const pit of course.pits) {
    const g = course.all[pit.gutter], route = course.all[pit.route];
    if (only && route.layout.id !== only) continue;
    out.push(`== ${route.layout.name} (level ${pit.level}) on ${g.layout.id} at ${pit.s0.toFixed(0)} m, hole ${pit.len.toFixed(0)} m, merges at ${pit.mergeS.toFixed(0)}`);
    for (const v of speeds) {
      for (const jumpAt of jumps) {
        const run = new Run(new Course(c.layout()), MATERIALS[id], {}, ballKind(process.env.PIT_BALL ?? 'steel'));
        run.launch();
        const b = run.ball;
        // (a pit near the start: ride in from the launch, as you would)
        if (pit.s0 - 160 > 0 || pit.gutter !== 0) run.place(pit.s0 - 160, v, 0, pit.gutter);
        let t = 0, under = false, jumped = false, recalls = 0, tMerge = -1, vMin = 1e9;
        const via: string[] = [], lost: string[] = [];
        let last = -1;
        for (let f = 0; f < 240 * 40; f++) {
          const s = b.activeIndex === pit.gutter ? b.proj.s : -1;
          const doJump = jumpAt >= 0 && !jumped && b.contact && s > pit.s0 - jumpAt && s < pit.s0;
          
          const r0 = run.falls, k0 = b.activeIndex, s0 = b.proj.s, v0 = b.v.length();
          // (a rider lines up in the middle for the jump, like anyone would)
          const lineUp = s > pit.s0 - 250 && s < pit.s0 + 10 && b.contact;
          // (or, riding round it: hard over to one side, up the wall, from a couple of seconds out
          // to the far end of the hole)
          const wall = jumpAt <= -2 && s > pit.s0 - 150 && s < pit.s0 + pit.len + 5;
          const steer = wall ? (jumpAt === -2 ? -1 : 1) : lineUp ? Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12))) : 0;
          run.update(1 / 240, { steer, magnet: false, jump: doJump, driveLevel: 1 } as never);
          if (run.falls > r0) { recalls++; lost.push(`${course.all[k0].layout.id}@${s0.toFixed(0)} ${v0.toFixed(0)}m/s`); }
          t += 1 / 240;
          if (doJump && b.v.dot(b.proj.U) > 4) jumped = true; // (a press that didn't take, just after landing: press again)
          if (b.activeIndex !== last) { last = b.activeIndex; via.push(course.all[last].layout.id); }
          if (b.activeIndex === pit.route && b.proj.s > 60 && b.proj.s < route.length - 90) { under = true; vMin = Math.min(vMin, b.v.length()); }
          if (b.activeIndex === pit.gutter && b.proj.s > pit.mergeS + 40 && tMerge < 0) { tMerge = t; break; }
        }
        out.push(`v${v} ${jumpAt === -1 ? 'nojump ' : jumpAt === -2 ? 'wall L ' : jumpAt === -3 ? 'wall R ' : 'jump@' + String(jumpAt).padEnd(3)} -> ${under ? 'DOWN ' : 'stays'} t ${tMerge.toFixed(2)}${under ? ` (slowest ${vMin.toFixed(0)} m/s)` : ''}  via ${via.join('>')}${recalls ? `  LOST ${lost.join(', ')}` : ''}`);
      }
    }
  }
  writeFileSync(process.env.PIT_LAB_OUT ?? '/tmp/pit-lab.txt', out.join('\n'));
}, 900000);
