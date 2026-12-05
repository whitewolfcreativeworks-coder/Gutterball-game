/**
 * AUTO PITS: AUTO rides a course (AUTO_COURSE, default wood) at each pace;
 * which gutters did it visit (did it drop into any pitfall?), how long, falls.
 * Writes AUTO_PITS_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { ballKind } from '../src/physics/balls';

it('auto pits', () => {
  const id = process.env.AUTO_COURSE ?? 'wood';
  const c = CATALOG.find((x) => x.id === id)!;
  const out: string[] = [];
  const modes = [['chill', 0, false], ['middle', 0.5, false], ['rip', 1, false], ['insane', 1, true]] as const;
  for (const [name, pace, insane] of modes.filter((m) => !process.env.AUTO_MODES || process.env.AUTO_MODES.split(',').includes(m[0]))) {
    const course = new Course(c.layout());
    const run = new Run(course, MATERIALS[c.materialId], {}, ballKind(process.env.AUTO_BALL ?? 'steel'));
    const pp = new ProPilot(); pp.pace = pace; pp.chaseOrbs = !process.env.AUTO_NOCHASE; pp.insane = insane;
    run.launch();
    if (process.env.AUTO_PUSH) run.ball.v.addScaledVector(run.ball.proj.T, 20);
    let lastLog = -10;
    const via: string[] = [];
    let last = -1;
    const lost: string[] = [];
    for (let f = 0; f < 60 * 400 && run.phase !== 'finished'; f++) {
      const k0 = run.ball.activeIndex, s0 = run.ball.proj.s, x0 = run.ball.proj.x, y0 = run.ball.proj.y, fl = run.falls;
      run.update(1 / 60, pp.decide(run.ball, 1 / 60));
      if (run.falls > fl) { lost.push(`LOST on ${course.all[k0].layout.id}@${s0.toFixed(0)} x ${x0.toFixed(1)} y ${y0.toFixed(1)}`); pp.crashed(run.ball); }
      const zone = process.env.AUTO_ZONE?.split('-').map(Number);
      const zk = process.env.AUTO_ZONE_ID ? course.all.findIndex((t) => t.layout.id === process.env.AUTO_ZONE_ID) : 0, inZone = zone && run.ball.activeIndex === zk && run.ball.proj.s > zone[0] && run.ball.proj.s < zone[1] && lost.length < 400;
      if (inZone || (process.env.AUTO_TRACE && run.time - lastLog > 2)) { lastLog = run.time; lost.push(`t${run.time.toFixed(2)} ${course.all[run.ball.activeIndex].layout.id}@${run.ball.proj.s.toFixed(0)} v${run.ball.v.length().toFixed(0)} x${run.ball.proj.x.toFixed(1)} y${run.ball.proj.y.toFixed(1)} c${run.ball.contact ? 1 : 0} ${run.ball.contained} tube${run.ball.track.tubeAt(run.ball.proj.s).toFixed(2)} sp=${course.all.map((tk, i) => { const p = run.ball.projs[i]; return Math.abs(p.along) < 3 && i ? `${tk.layout.id}:${p.s.toFixed(0)},${p.x.toFixed(1)},${p.y.toFixed(1)}` : ''; }).filter(Boolean).join(' ')}`); }
      run.pendingEvents.length = 0;
      if (run.ball.activeIndex !== last) { last = run.ball.activeIndex; via.push(`${course.all[last].layout.id}@${Math.round(course.startS[last] + run.ball.proj.s)}`); }
    }
    out.push(`${name}: ${run.phase} t ${run.time.toFixed(1)} falls ${run.falls} orbs ${run.orbs.caught}/${run.orbs.caught + run.orbs.missed}\n   ${via.join(' > ')}\n   ${lost.join('; ')}`);
  }
  writeFileSync(process.env.AUTO_PITS_OUT ?? '/tmp/auto-pits.txt', out.join('\n'));
}, 900000);
