/**
 * FLOOR LAB: does the ball ever show inside the lining you can see? Builds every gutter's
 * meshes exactly as the game does (trackMesh.ts, headless), then rides the course (AUTO, and
 * down every sinkhole and up every riser) and, at every physics step, measures how far the
 * visible lining cuts into the ball: the nearest lining triangle to the ball's centre, and on
 * which side of it the centre is. A ball rolling on the surface touches it (cut ~0); a ball
 * showing only its top third is cut ~1.5 m deep. Writes FLOOR_OUT (JSON): the worst moments,
 * with where they were and what the physics thought (its own distance to the surface).
 *
 *   FLOOR_WORLDS=rubber,wood FLOOR_RIDES=auto,rip,sinks,risers npx vitest run --config tools/vitest.config.ts floor-lab
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Course } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { liningOf, cutInto } from './lining';

const WORLDS = process.env.FLOOR_WORLDS?.split(',');
const RIDES = (process.env.FLOOR_RIDES ?? 'auto,rip,sinks,risers,cast').split(',');
const CUT = Number(process.env.FLOOR_CUT ?? 0.2);

type Hit = { ride: string; t: number; on: string; s: number; x: number; y: number; cut: number; side: number; mesh: string; sdf: number; frames: number; tri?: number[][]; triS?: number };

it('floor lab', () => {
  const out: Record<string, unknown> = {};
  for (const c of CATALOG) {
    if (WORLDS && !WORLDS.includes(c.id)) continue;
    const t0 = Date.now();
    const course = new Course(c.layout()), mat = MATERIALS[c.materialId];
    const lining = liningOf(course, mat);
    const built = Date.now() - t0;
    const hits: Hit[] = [];
    let worst = 0, frames = 0;
    const tmp = new Vector3();
    const watch = (run: Run, ride: string) => {
      const b = run.ball, r = b.tune.radius;
      if (run.phase !== 'running' || b.recalling) return;
      frames++;
      const { cut, side, tri } = cutInto(lining, b.p, r);
      if (tri < 0) return;
      if (cut > worst) worst = cut;
      if (cut < CUT) return;
      const last = hits[hits.length - 1];
      const on = b.track.layout.id;
      if (last && last.ride === ride && last.on === on && Math.abs(last.s - b.proj.s) < 12) { last.frames++; if (cut > last.cut) Object.assign(last, { cut, s: b.proj.s, x: b.proj.x, y: b.proj.y, side, mesh: lining.names[lining.who[tri]], sdf: (b as any).sdfAndNormal(tmp), triS: lining.sOf[tri] }); return; }
      // the triangle in the ball's frame (along, across, up from the ball's centre)
      const pr = b.proj, local = [0, 1, 2].map((k) => { const o = tri * 9 + k * 3, dx = lining.v[o] - b.p.x, dy = lining.v[o + 1] - b.p.y, dz = lining.v[o + 2] - b.p.z; return [dx * pr.T.x + dy * pr.T.y + dz * pr.T.z, dx * pr.R.x + dy * pr.R.y + dz * pr.R.z, dx * pr.U.x + dy * pr.U.y + dz * pr.U.z].map((q) => +q.toFixed(2)); });
      hits.push({ ride, t: +run.time.toFixed(2), on, s: +b.proj.s.toFixed(1), x: +b.proj.x.toFixed(2), y: +b.proj.y.toFixed(2), cut: +cut.toFixed(2), side, mesh: lining.names[lining.who[tri]], sdf: +(b as any).sdfAndNormal(tmp).toFixed(2), frames: 1, tri: local, triS: +lining.sOf[tri].toFixed(1) });
    };
    const pilotRide = (ride: string, pace: number, setup: (run: Run) => void, seconds: number, stop?: (run: Run) => boolean) => {
      const run = new Run(course, mat);
      const pp = new ProPilot(); pp.pace = pace;
      run.launch(); setup(run);
      let inp = pp.decide(run.ball, 1 / 60);
      for (let f = 0; f < 240 * seconds && run.phase !== 'finished'; f++) {
        if (f % 4 === 0) inp = pp.decide(run.ball, 1 / 60);
        const f0 = run.falls; run.update(1 / 240, inp); if (run.falls > f0) pp.crashed(run.ball);
        run.pendingEvents.length = 0;
        watch(run, ride);
        if (stop?.(run)) break;
      }
    };
    if (RIDES.includes('auto')) pilotRide('auto', 0.5, (run) => run.ball.v.addScaledVector(run.ball.proj.T, 20), 300);
    if (RIDES.includes('rip')) pilotRide('rip', 1, (run) => run.ball.v.addScaledVector(run.ball.proj.T, 20), 300);
    // down every sinkhole (roll straight in), then AUTO rides the colony for a while
    if (RIDES.includes('sinks')) for (const sk of course.sinks) {
      const run = new Run(course, mat);
      run.launch(); run.place(Math.max(2, sk.s0 - 120), 50, 0, sk.gutter);
      const b = run.ball, pp = new ProPilot(); pp.pace = 0.5;
      let down = false, inp = pp.decide(b, 1 / 60);
      for (let f = 0; f < 240 * 40 && run.phase !== 'finished'; f++) {
        if (b.activeIndex !== sk.gutter) down = true;
        if (f % 4 === 0) inp = pp.decide(b, 1 / 60);
        const steer = Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12)));
        const f0 = run.falls;
        run.update(1 / 240, down ? inp : { steer, magnet: false, jump: false, driveLevel: 1 });
        if (run.falls > f0) pp.crashed(b);
        run.pendingEvents.length = 0;
        watch(run, `sink:${sk.id}`);
        if (!down && b.proj.s > sk.s0 + sk.len + 40) break;
      }
    }
    // up every riser (steer into it), and on along the gutter above for a while
    if (RIDES.includes('risers')) for (const rs of course.risers) {
      const run = new Run(course, mat);
      run.launch();
      const b = run.ball, from = course.all[rs.from];
      run.place(Math.max(2, rs.s0 - 140), from.layout.speedCap ?? 50, 0, rs.from);
      let up = 0;
      for (let f = 0; f < 240 * 40 && run.phase !== 'finished'; f++) {
        const s = b.activeIndex === rs.from ? b.proj.s : -1, rp = b.projs[rs.route];
        rp.project(b.p.x, b.p.y, b.p.z);
        const inFork = Math.abs(rp.along) < 3 && rp.s > 2 && rp.s < 200;
        const lineUp = s > rs.s0 - 150 && s < rs.s0 + 2;
        const steer = inFork ? Math.max(-1, Math.min(1, ((rp.s < 50 ? rs.side * 3 : 0) - rp.x) * 0.45 - b.v.dot(rp.R) * 0.15))
          : Math.max(-1, Math.min(1, ((lineUp ? rs.side * (from.profile.a + 1.2) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
        run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 });
        run.pendingEvents.length = 0;
        watch(run, `riser:${rs.id}`);
        if (b.activeIndex === rs.to && b.proj.s > rs.mergeS + 30) { if (++up > 240 * 4) break; }
        if (b.activeIndex === rs.from && b.proj.s > rs.s0 + 600) break;
      }
    }
    // THE CASTING CHECK (no ride): wherever a ball can touch the lining you see, it mustn't be
    // inside any other stretch's lining (another gutter's away from where they meet, or the same
    // gutter's further along: a loop's way out through its way in)
    const casts: { a: string; sA: number; b: string; sB: number; cut: number; n: number }[] = [];
    if (RIDES.includes('cast')) {
      const r = 1.15, jr = course.junctions.filter((j) => !j.overlap);
      const meets = (ta: number, sa: number, tb: number, sb: number) => jr.some((j) =>
        (j.a === ta && j.b === tb && sa >= j.aS[0] - 25 && sa <= j.aS[1] + 25 && sb >= j.bS[0] - 25 && sb <= j.bS[1] + 25) ||
        (j.b === ta && j.a === tb && sa >= j.bS[0] - 25 && sa <= j.bS[1] + 25 && sb >= j.aS[0] - 25 && sb <= j.aS[1] + 25));
      const nt = lining.who.length, v = lining.v, probe = new Run(course, mat).ball;
      for (let t = 0; t < nt; t += 3) {
        const tag = lining.who[t];
        if (!lining.names[tag].endsWith('gutterSurface')) continue;
        const ta = lining.trackOf[tag], sa = lining.sOf[t], o = t * 9;
        const ax = v[o + 3] - v[o], ay = v[o + 4] - v[o + 1], az = v[o + 5] - v[o + 2], bx = v[o + 6] - v[o], by = v[o + 7] - v[o + 1], bz = v[o + 8] - v[o + 2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const nl = Math.hypot(nx, ny, nz); if (nl < 1e-6) continue;
        if (nx * lining.nrm[t * 3] + ny * lining.nrm[t * 3 + 1] + nz * lining.nrm[t * 3 + 2] < 0) nl > 0 && (nx = -nx, ny = -ny, nz = -nz);
        const cx = (v[o] + v[o + 3] + v[o + 6]) / 3 + nx / nl * r, cy = (v[o + 1] + v[o + 4] + v[o + 7]) / 3 + ny / nl * r, cz = (v[o + 2] + v[o + 5] + v[o + 8]) / 3 + nz / nl * r;
        const [d, , tb] = lining.nearest(cx, cy, cz, r, (q) => {
          const qt = lining.trackOf[lining.who[q]], qs = lining.sOf[q];
          if (qs < 0) return true;
          if (qt === ta) return Math.abs(qs - sa) < 25;
          return meets(ta, sa, qt, qs);
        });
        if (tb < 0 || d >= r - 0.05) continue;
        // (only where the ball can be: where the physics, with every junction, lets it touch this lining.
        // In the inside corner where two cut linings meet, it's held off by the other one)
        probe.placeAt(Math.max(0.5, Math.min(course.all[ta].length - 0.5, sa)), 0, 0, ta);
        probe.p.set(cx, cy, cz); probe.proj.project(cx, cy, cz);
        if ((probe as any).sdfAndNormal(tmp) < r - 0.05) continue;
        const b = course.all[lining.trackOf[lining.who[tb]]].layout.id, sB = lining.sOf[tb], a = course.all[ta].layout.id;
        const last = casts.find((q) => q.a === a && q.b === b && Math.abs(q.sA - sa) < 30 && Math.abs(q.sB - sB) < 30);
        if (last) { last.n++; if (r - d > last.cut) Object.assign(last, { cut: +(r - d).toFixed(2), sA: +sa.toFixed(1), sB: +sB.toFixed(1) }); }
        else casts.push({ a, sA: +sa.toFixed(1), b, sB: +sB.toFixed(1), cut: +(r - d).toFixed(2), n: 1 });
      }
      casts.sort((p, q) => q.cut - p.cut);
    }
    hits.sort((a, b) => b.cut - a.cut);
    out[c.id] = { builtMs: built, tris: lining.who.length, frames, worst: +worst.toFixed(2), episodes: hits.length, hits: hits.slice(0, 40), casts: casts.slice(0, 60), castCount: casts.length };
    writeFileSync(process.env.FLOOR_OUT ?? 'floor-lab.json', JSON.stringify(out, null, 1));
  }
}, 3600000);
