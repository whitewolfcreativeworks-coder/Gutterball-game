/**
 * PIT LAB: the pitfall in the Burrow (Wood). The ball arrives 160 m before the
 * pit at a range of speeds, centred, and either rides on hands-off or jumps a
 * chosen distance before the pit. Where does it end up (main line or the
 * Underburrow), does it ever get lost (recall), and what does falling in cost
 * by the time both lines have merged again? Writes PIT_LAB_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { CATALOG } from '../src/commerce/catalog';
import { ballKind } from '../src/physics/balls';

it('pit lab', () => {
  const c = CATALOG.find((x) => x.id === 'wood')!;
  const out: string[] = [];
  const course = new Course(c.layout());
  const main = course.main;
  const pit = main.segmentStarts.find((g) => g.label === 'pit')!.s;
  const merge = main.segmentStarts.find((g) => g.label === 'burrowMerge')!.s + 60;
  const ui = course.all.findIndex((t) => t.layout.id === 'underburrow');
  for (const v of [40, 55, 70, 90]) {
    for (const jumpAt of [-1, 2, 12, 30, 50, 80]) {
      const run = new Run(new Course(c.layout()), MATERIALS.wood, {}, ballKind(process.env.PIT_BALL ?? 'steel'));
      run.launch();
      const b = run.ball;
      b.placeAt(pit - 160, v);
      let t = 0, under = false, jumped = false, recalls = 0, tMerge = -1;
      for (let f = 0; f < 240 * 30; f++) {
        const s = b.activeIndex === 0 ? b.proj.s : -1;
        const doJump = jumpAt >= 0 && !jumped && b.contact && s > pit - jumpAt && s < pit;
        if (doJump) jumped = true;
        const r0 = run.falls;
        run.update(1 / 240, { steer: 0, magnet: false, jump: doJump, driveLevel: 1 } as any);
        if (run.falls > r0) recalls++;
        t += 1 / 240;
        if (b.activeIndex === ui && b.proj.s > 60 && b.proj.s < course.all[ui].length - 80) under = true; // (well down the Underburrow, not just passing over its mouth)
        if (b.activeIndex === 0 && b.proj.s > merge && tMerge < 0) { tMerge = t; break; }
      }
      out.push(`v${v} ${jumpAt < 0 ? 'nojump ' : 'jump@' + String(jumpAt).padEnd(3)} -> ${under ? 'UNDER' : 'main '} recalls ${recalls} t ${tMerge.toFixed(2)}`);
    }
  }
  writeFileSync(process.env.PIT_LAB_OUT ?? '/tmp/pit-lab.txt', out.join('\n'));
});
