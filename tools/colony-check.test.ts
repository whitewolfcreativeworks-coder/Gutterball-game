/**
 * COLONY CHECK: does any gutter or tube on a course (CHECK_COURSE, default wood) run
 * into any other, away from where they're meant to meet (a sinkhole, a split, a merge)?
 * Points round the outside of every gutter's shell, every 3 m, are tested against every
 * other gutter nearby: inside its hollow, or closer than CHECK_GAP (m) to its shell, is a
 * clash. Also reports each colony tube's steepest slope and tightest crest at its speed
 * (where a ball would leave the floor). Writes CHECK_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Course, TrackProjector } from '../src/track/track';
import { profileRing } from '../src/track/profile';
import { CATALOG } from '../src/commerce/catalog';

it('colony check', () => {
  const id = process.env.CHECK_COURSE ?? 'wood', gapMin = Number(process.env.CHECK_GAP ?? 1.5);
  const course = new Course(CATALOG.find((c) => c.id === id)!.layout());
  const all = course.all, out: string[] = [];
  // where two gutters are meant to meet (plus 40 m either side, where they draw apart)
  const near = (k: number, o: number, s: number) => course.junctions.some((j) => (j.a === k && j.b === o && s > j.aS[0] - 40 && s < j.aS[1] + 40) || (j.b === k && j.a === o && s > j.bS[0] - 40 && s < j.bS[1] + 40));
  // grid of every gutter's samples
  const cell = 30, grid = new Map<string, [number, number][]>();
  all.forEach((t, k) => { for (let i = 0; i < t.n; i += 6) { const key = `${Math.floor(t.P[i * 3] / cell)},${Math.floor(t.P[i * 3 + 2] / cell)}`; (grid.get(key) ?? grid.set(key, []).get(key)!).push([k, i]); } });
  const projs = all.map((t) => new TrackProjector(t));
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), q = new Vector3();
  const clashes = new Map<string, { n: number; worst: number; at: string }>();
  for (let k = 0; k < all.length; k++) {
    const tr = all[k];
    for (let s = 0; s < tr.length; s += 3) {
      tr.frameAtS(s, P, T, U, R);
      const pf = tr.profileAt(s), ring = profileRing(pf, tr.tubeAt(s), 4, 5);
      const cands = new Set<number>();
      const cx = Math.floor(P.x / cell), cz = Math.floor(P.z / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [o, i] of grid.get(`${cx + dx},${cz + dz}`) ?? []) if (o !== k) { if (!cands.has(o)) { cands.add(o); projs[o].hint = i; } }
      for (const o of cands) {
        if (near(k, o, s)) continue;
        const ot = all[o], pr = projs[o];
        let worst = Infinity;
        ring.pts.forEach(([x, y], m) => {
          const [nx, ny] = ring.nrm[m];
          q.copy(P).addScaledVector(R, x - nx * pf.th).addScaledVector(U, y - ny * pf.th);
          pr.project(q.x, q.y, q.z);
          if (Math.abs(pr.along) > 2 || pr.s < 1 || pr.s > ot.length - 1) return; // (past its ends: no end wall to meet)
          if (near(o, k, pr.s)) { worst = Infinity; return; }
          // (an open gutter's hollow only reaches a little over its walls)
          const top = ot.tubeAt(pr.s) > 0.5 ? 1e9 : Math.max(...ot.wallsAt(pr.s)) + 3;
          const inside = pr.y < top ? ot.channelDepthLocal(pr.s, pr.x, pr.y) : -1, d = ot.sdfLocal(pr.s, pr.x, pr.y, false, true);
          const g = inside > 0 ? -inside : d;
          if (g < worst) worst = g;
        });
        if (worst < gapMin) {
          const key = `${tr.layout.id} x ${ot.layout.id}`, c = clashes.get(key) ?? { n: 0, worst: Infinity, at: '' };
          c.n++; if (worst < c.worst) { c.worst = worst; c.at = `${tr.layout.id}@${s.toFixed(0)} (t ${tr.tAtS(s).toFixed(0)})`; }
          clashes.set(key, c);
        }
      }
    }
  }
  out.push(`CLASHES (gap < ${gapMin} m): ${clashes.size}`);
  for (const [k, c] of clashes) out.push(`  ${k}: ${c.n} samples, worst ${c.worst.toFixed(2)} at ${c.at}`);
  // each colony tube: steepest slope, and the tightest crest (vertical curvature over the top) against its speed
  out.push('TUBES');
  for (const tr of all) {
    const g = tr.layout.guide; if (!g) continue;
    let steep = 0, steepAt = 0, crest = 0, crestAt = 0;
    const A = new Vector3(), B = new Vector3(), Ta = new Vector3(), Tb = new Vector3(), Ua = new Vector3(), Ra = new Vector3();
    for (let s = 2; s < tr.length - 2; s += 2) {
      tr.frameAtS(s, A, Ta, Ua, Ra); tr.frameAtS(s + 2, B, Tb, U, R);
      const p = Math.asin(Math.max(-1, Math.min(1, -Ta.y))) * 180 / Math.PI;
      if (p > steep) { steep = p; steepAt = s; }
      // curving away from the floor (over a crest), per metre
      const kap = -Tb.clone().sub(Ta).dot(Ua) / 2;
      if (kap > crest) { crest = kap; crestAt = s; }
    }
    const v = (g.cap ?? 60) + 10;
    out.push(`  ${g.kind} ${tr.layout.id} (level ${g.level}, ${tr.length.toFixed(0)} m): steepest ${steep.toFixed(0)}° at ${steepAt}, tightest crest R ${(1 / Math.max(crest, 1e-6)).toFixed(0)} m at ${crestAt} (needs ${(v * v * crest / 9.8).toFixed(2)} g at ${v} m/s); hole ${tr.holeLen.toFixed(0)} m`);
  }
  if (course.colony) {
    out.push(`BRIDGES ${course.colony.bridges.map(([a, b]) => `${a.toFixed(0)}-${b.toFixed(0)}`).join(' ')}`);
    let mx = 0, at = 0; course.colony.extra.forEach((e, t) => { if (e > mx) { mx = e; at = t; } });
    out.push(`EXTRA DEPTH: max ${mx.toFixed(1)} m at t ${at}`);
  }
  writeFileSync(process.env.CHECK_OUT ?? '/tmp/colony-check.txt', out.join('\n'));
});
