/**
 * ENTRY LAB: does the ball get into every pipe and covered tunnel, or does a
 * high wall before the entrance send it over the top and outside? For each
 * entrance on each gutter of each world, the ball arrives 160 m before it at a
 * range of speeds, holding full left, full right or nothing, and we watch the
 * 100 m after the entrance: OUT = it ended up outside the pipe (above it or
 * beside it) or the run recalled it. Writes ENTRY_LAB_OUT.
 *   ENTRY_WORLDS=wood,metal to narrow.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { CATALOG } from '../src/commerce/catalog';

const WORLDS = process.env.ENTRY_WORLDS?.split(',');

it('entry lab', () => {
  const rows: string[] = [];
  let total = 0, bad = 0;
  for (const c of CATALOG) {
    if (WORLDS && !WORLDS.includes(c.id)) continue;
    const course0 = new Course(c.layout());
    course0.all.forEach((tr, k) => {
      // entrances: where the gutter becomes a pipe or goes under a roof
      const ents: number[] = [];
      for (let i = 1; i < tr.n; i++) {
        const was = tr.tubeK[i - 1] > 0.5 || tr.tunnel[i - 1] === 1, is = tr.tubeK[i] > 0.5 || tr.tunnel[i] === 1;
        if (is && !was && i * tr.ds > 170) ents.push(i * tr.ds);
      }
      for (const sE of ents) {
        // (skip entrances right after a gap or inside a split)
        let worst = '';
        for (const v of [40, 65, 90]) for (const steer of [-1, 0, 1]) {
          total++;
          const run = new Run(new Course(c.layout()), MATERIALS[c.materialId]);
          run.launch();
          const b = run.ball;
          run.place(sE - 160, v, 0, k);
          let out = false;
          const f0 = run.falls;
          for (let f = 0; f < 240 * 6; f++) {
            run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 } as any);
            run.pendingEvents.length = 0;
            const p = b.projs[k];
            if (run.falls > f0) { out = true; break; }
            if (Math.abs(p.along) < 3 && p.s > sE + 2 && p.s < sE + 100) {
              const inside = tr.channelDepthLocal(p.s, p.x, p.y) > -0.3 || (tr.tubeAt(p.s) > 0.5 && Math.abs(p.x) < tr.halfWidthAt(p.s) + 0.5 && p.y > -0.6 && p.y < tr.profile.H * 2.2);
              // (dropping through a pitfall into its lower route is the course, not out)
              const pit = tr.pitsAt.some((q) => p.s > q.s0 - 5 && p.s < q.s0 + q.len + 150) && p.y < 0;
              if (!inside && !pit && b.activeIndex === k) { out = true; break; }
            }
            if (p.s > sE + 100) break;
          }
          if (out) { bad++; worst += ` v${v}${steer < 0 ? 'L' : steer > 0 ? 'R' : 'C'}`; }
        }
        const [wl, wr] = tr.wallsAt(sE - 30);
        rows.push(`${c.id.padEnd(9)} ${tr.layout.id.padEnd(12)} @${sE.toFixed(0).padStart(5)} ${tr.tunnel[tr.idx(sE + 5)] ? 'tunnel' : 'pipe  '} walls-30m ${wl.toFixed(1)}/${wr.toFixed(1)}${worst ? '  OUT:' + worst : ''}`);
      }
    });
  }
  rows.push(`TOTAL ${bad} out of ${total} entries ended up outside`);
  writeFileSync(process.env.ENTRY_LAB_OUT ?? '/tmp/entry-lab.txt', rows.join('\n'));
});
