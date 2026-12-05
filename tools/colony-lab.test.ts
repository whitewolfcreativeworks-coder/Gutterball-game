/**
 * COLONY LAB: every sinkhole and riser on a course (LAB_COURSE, default wood).
 *  - each sinkhole at LAB_V speeds (default 40,60,80 m/s): roll in, jump it (12 m out),
 *    ride the left or right wall round it. Where does the ball end up (which level), is
 *    it ever lost, does it stay on the floor going down (time off the floor in the plunge),
 *    and how long to get 600 m further down the course?
 *  - each riser: keep to its side and do you climb to the level above? Hands off and do
 *    you stay on your level?
 * LAB_ONLY=id1,id2 limits it. Writes LAB_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { CATALOG } from '../src/commerce/catalog';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';

it('colony lab', () => {
  const id = process.env.LAB_COURSE ?? 'wood', only = process.env.LAB_ONLY?.split(',');
  const lay = CATALOG.find((c) => c.id === id)!.layout();
  const course = new Course(lay);
  const speeds = (process.env.LAB_V ?? '40,60,80').split(',').map(Number);
  const levelOf = (k: number) => { const g = course.all[k].layout.guide; return !g ? 0 : g.kind === 'level' ? g.level : g.kind === 'chute' ? g.level - 0.5 : g.from - 0.5; };
  const out: string[] = [];
  for (const sk of course.sinks) {
    if (only && !only.includes(sk.id)) continue;
    const up = course.all[sk.gutter];
    out.push(`== ${sk.name} (${up.layout.id} at ${sk.s0.toFixed(0)}, hole ${sk.len.toFixed(0)} m, into level ${sk.level}${sk.entry ? ', its start' : ''})`);
    const tGoal = sk.t0 + 600;
    const modes = (process.env.LAB_MODES?.split(',') ?? ['roll', 'jump', 'wallL', 'wallR']) as ('roll' | 'jump' | 'wallL' | 'wallR')[];
    for (const v of speeds) for (const mode of modes) {
      const run = new Run(new Course(lay), MATERIALS[id]);
      run.launch();
      const b = run.ball;
      run.place(Math.max(2, sk.s0 - 160), v, 0, sk.gutter);
      let jumped = false, dj = false, t = 0, deepest = 0, offFloor = 0, offMax = 0, lost = 0, tReach = NaN, fell = false;
      const via: string[] = [];
      for (let f = 0; f < 240 * 40; f++) {
        const onUp = b.activeIndex === sk.gutter, s = onUp ? b.proj.s : -1;
        // (jump at the edge, and flick again at the top of it: the double jump stretches it)
        const press = mode === 'jump' && ((!jumped && b.contact && s > sk.s0 - 6 && s < sk.s0) || (jumped && !dj && b.v.dot(b.proj.U) < 0.5 && !b.contact));
        if (press && jumped) dj = true;
        const wall = (mode === 'wallL' || mode === 'wallR') && onUp && s > sk.s0 - 150 && s < sk.s0 + sk.len + 5;
        const steer = wall ? (mode === 'wallL' ? -1 : 1) : Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12)));
        const falls = run.falls;
        run.update(1 / 240, { steer, magnet: false, jump: press, driveLevel: 1 });
        run.pendingEvents.length = 0;
        t += 1 / 240;
        if (run.falls > falls) lost++;
        if (press && !jumped && b.v.dot(b.proj.U) > 4) jumped = true;
        const id2 = course.all[b.activeIndex].layout.id;
        if (via[via.length - 1] !== id2) via.push(id2);
        deepest = Math.max(deepest, levelOf(b.activeIndex));
        // (down for good: in the tube it drops into, well past its hole)
        if ((b.activeIndex === sk.route || b.activeIndex === sk.lower) && b.proj.s > course.all[sk.route].holeLen + 40 && (b.activeIndex === sk.route || !sk.entry || true)) fell = true;
        // off the floor while going down a chute or a level's plunge
        const g = course.all[b.activeIndex].layout.guide;
        if (g && g.kind !== 'riser' && b.proj.s < 260) { if (!b.contact) { offFloor += 1 / 240; offMax = Math.max(offMax, b.proj.y - 1.15); } }
        const tt = course.all[b.activeIndex].tAtS(b.proj.s);
        if (tt > tGoal) { tReach = t; break; }
      }
      out.push(`v${v} ${mode.padEnd(5)} -> ${fell ? 'DOWN ' : 'stays'} (deepest ${deepest.toFixed(1)})  t600 ${Number.isFinite(tReach) ? tReach.toFixed(2) : 'never'}  off-floor ${offFloor.toFixed(2)} s (max ${offMax.toFixed(1)} m)  lost ${lost}  via ${via.join('>')}`);
    }
  }
  for (const r of course.risers) {
    if (only && !only.includes(r.id)) continue;
    const from = course.all[r.from];
    out.push(`== riser ${r.name} (${from.layout.id} at ${r.s0.toFixed(0)}, side ${r.side}, up to ${course.all[r.to].layout.id})`);
    for (const mode of ['take', 'pass'] as const) {
      const run = new Run(new Course(lay), MATERIALS[id]);
      run.launch();
      const b = run.ball, cap = from.layout.speedCap ?? 50;
      run.place(Math.max(2, r.s0 - 140), cap, 0, r.from);
      let t = 0, lost = 0, ended = '';
      const via: string[] = [];
      for (let f = 0; f < 240 * 30; f++) {
        const s = b.activeIndex === r.from ? b.proj.s : -1;
        // (keep to its side of the floor coming up to the fork, then follow the riser as it peels away)
        const rp = b.projs[r.route];
        if (mode === 'take') rp.project(b.p.x, b.p.y, b.p.z);
        const inFork = mode === 'take' && Math.abs(rp.along) < 3 && rp.s > 2 && rp.s < 200;
        const take = mode === 'take' && s > r.s0 - 150 && s < r.s0 + 2;
        let steer: number;
        if (inFork) steer = Math.max(-1, Math.min(1, ((rp.s < 50 ? r.side * 3 : 0) - rp.x) * 0.45 - b.v.dot(rp.R) * 0.15));
        else steer = Math.max(-1, Math.min(1, ((take ? r.side * (from.profile.a + 1.2) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
        const falls = run.falls;
        run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 });
        run.pendingEvents.length = 0;
        t += 1 / 240;
        if (run.falls > falls) { lost++; via.push(`LOST(${course.all[b.activeIndex].layout.id}@${b.proj.s.toFixed(0)})`); }
        const id2 = course.all[b.activeIndex].layout.id;
        if (via[via.length - 1] !== id2) via.push(id2);
        if (b.activeIndex === r.to && b.proj.s > r.mergeS + 30) { ended = `UP on ${id2}`; break; }
        if (b.activeIndex === r.from && b.proj.s > r.s0 + 700) { ended = `stayed on ${id2}`; break; }
      }
      out.push(`${mode} -> ${ended || 'neither'} after ${t.toFixed(1)} s, lost ${lost}, slowest ${''} via ${via.join('>')}`);
    }
  }
  writeFileSync(process.env.LAB_OUT ?? '/tmp/colony-lab.txt', out.join('\n'));
});
