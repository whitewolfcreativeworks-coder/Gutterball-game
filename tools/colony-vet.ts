import type { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import type { BallPhysics } from '../src/physics/ball';

/**
 * Ride every sinkhole and riser of a course the way the tests do (tests/courses.test.ts, the
 * colony under every world): roll into a sinkhole and you must go down; jump it or ride a wall
 * round it and you must stay up; never lost. Follow a riser and you must climb; pass it and you
 * stay. Returns the ids of the tubes that fail.
 */
export function vetColony(course: Course, materialId: string): string[] {
  const bad: string[] = [];
  const centre = (b: BallPhysics) => Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12)));
  const ride = (sk: (typeof course.sinks)[number], how: 'roll' | 'jump' | 'wallL' | 'wallR') => {
    const run = new Run(course, MATERIALS[materialId]);
    run.launch();
    const b = run.ball;
    run.place(Math.max(2, sk.s0 - 160), 60, 0, sk.gutter);
    let jumped = false, dj = false, down = false;
    for (let f = 0; f < 240 * 14; f++) {
      const s = b.activeIndex === sk.gutter ? b.proj.s : -1;
      const press = how === 'jump' && ((!jumped && b.contact && s > sk.s0 - 6 && s < sk.s0) || (jumped && !dj && !b.contact && b.v.dot(b.proj.U) < 0.5));
      if (press && jumped) dj = true;
      const wall = (how === 'wallL' || how === 'wallR') && s > sk.s0 - 150 && s < sk.s0 + sk.len + 5;
      run.update(1 / 240, { steer: wall ? (how === 'wallL' ? -1 : 1) : centre(b), magnet: false, jump: press, driveLevel: 1 });
      run.pendingEvents.length = 0;
      if (press && !jumped && b.v.dot(b.proj.U) > 4) jumped = true;
      if ((b.activeIndex === sk.route || b.activeIndex === sk.lower) && b.proj.s > course.all[sk.route].holeLen + 40) down = true;
      if (b.activeIndex === sk.gutter && b.proj.s > sk.s0 + sk.len + 30) break;
      if (down && b.proj.s > course.all[sk.route].holeLen + 200) break;
    }
    return { down, falls: run.falls };
  };
  for (const sk of course.sinks) {
    if (sk.s0 < 250 && course.all[sk.gutter].layout.guide) { bad.push(sk.id); continue; }
    const fall = ride(sk, 'roll');
    let stay = ride(sk, 'jump');
    for (const w of ['wallL', 'wallR'] as const) if (stay.down) stay = ride(sk, w);
    if (!fall.down || stay.down || fall.falls + stay.falls) bad.push(sk.id);
  }
  for (const rs of course.risers) {
    if (rs.s0 < 250) { bad.push(rs.id); continue; }
    const go = (take: boolean) => {
      const run = new Run(course, MATERIALS[materialId]);
      run.launch();
      const b = run.ball, from = course.all[rs.from];
      run.place(Math.max(2, rs.s0 - 140), from.layout.speedCap ?? 50, 0, rs.from);
      for (let f = 0; f < 240 * 25; f++) {
        const s = b.activeIndex === rs.from ? b.proj.s : -1, rp = b.projs[rs.route];
        rp.project(b.p.x, b.p.y, b.p.z);
        const inFork = take && Math.abs(rp.along) < 3 && rp.s > 2 && rp.s < 200;
        const lineUp = take && s > rs.s0 - 150 && s < rs.s0 + 2;
        const steer = inFork ? Math.max(-1, Math.min(1, ((rp.s < 50 ? rs.side * 3 : 0) - rp.x) * 0.45 - b.v.dot(rp.R) * 0.15))
          : Math.max(-1, Math.min(1, ((lineUp ? rs.side * (from.profile.a + 1.2) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
        run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 });
        run.pendingEvents.length = 0;
        if (b.activeIndex === rs.to && b.proj.s > rs.mergeS + 30) return { up: true, falls: run.falls };
        if (b.activeIndex === rs.from && b.proj.s > rs.s0 + 600) return { up: false, falls: run.falls };
      }
      return { up: false, falls: run.falls };
    };
    const up = go(true), by = go(false);
    if (!up.up || by.up || up.falls + by.falls) bad.push(rs.id);
  }
  return bad;
}
