/**
 * PIT GEOMETRY: for every pitfall's lower route on every course: how banked is the
 * gutter above where the route is out to the side, how close do the two come
 * outside the merge, and how steep does the route get. Writes PIT_GEO_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course, TrackProjector, climbFrom, PIT } from '../src/track/track';
import { CATALOG } from '../src/commerce/catalog';

it('pit geometry', () => {
  const out: string[] = [];
  for (const c of CATALOG) {
    const course = new Course(c.layout());
    for (const p of course.pits) {
      const g = course.all[p.gutter], r = course.all[p.route];
      const L = r.layout.follow!.span, s0 = r.layout.follow!.s0;
      let bankMax = 0;
      let bLo = 1e9, bHi = -1e9;
      for (let t = climbFrom(L, r.layout.follow!.drop) - PIT.swing; t <= L; t += 2) { const bk = g.angles[g.idx(s0 + t) * 3 + 2]; bLo = Math.min(bLo, bk); bHi = Math.max(bHi, bk); bankMax = bHi - bLo; }
      const pj = new TrackProjector(g); pj.reset(s0);
      let why = '', worst = Infinity, at = 0, pMin = 90, pMax = -90, dpMax = 0, prevPitch = NaN;
      for (let i = 0; i < r.n; i += 2) {
        const s = i * r.ds;
        const pitch = Math.asin(r.T[i * 3 + 1]) * 180 / Math.PI;
        pMin = Math.min(pMin, pitch); pMax = Math.max(pMax, pitch);
        if (!Number.isNaN(prevPitch)) dpMax = Math.max(dpMax, Math.abs(pitch - prevPitch) / (2 * r.ds));
        prevPitch = pitch;
        if (s > r.length - PIT.junction - 10 || s < r.holeLen + 10) continue;
        pj.project(r.P[i * 3], r.P[i * 3 + 1], r.P[i * 3 + 2]);
        if (Math.abs(pj.along) > 3) continue;
        // clearance in the gutter above's frame: side by side, or the route's wall tops under its floor
        const side = Math.abs(pj.x) - g.halfWidthAt(pj.s) - r.halfWidthAt(s);
        const pf = r.profileAt(s), top = Math.max(...r.wallsAt(s)) + (pf.a + pf.rc) * Math.sin(r.tubeAt(s) * Math.PI / 2);
        const under = -(pj.y + top + 0.4);
        const clear = Math.max(side, under);
        if (clear < worst) { worst = clear; at = s; why = `x ${pj.x.toFixed(1)} y ${pj.y.toFixed(1)} top ${top.toFixed(1)} hwG ${g.halfWidthAt(pj.s).toFixed(1)} hwR ${r.halfWidthAt(s).toFixed(1)} tube ${r.tubeAt(s).toFixed(2)}`; }
      }
      out.push(`${c.id}/${r.layout.id} L${L} on ${g.layout.id}@${p.s0.toFixed(0)}: bank change in tail ${bankMax.toFixed(0)}°, closest ${worst.toFixed(1)} m (at ${at.toFixed(0)}: ${why}), pitch ${pMin.toFixed(0)}..${pMax.toFixed(0)}°, worst pitch change ${dpMax.toFixed(2)}°/m`);
    }
  }
  writeFileSync(process.env.PIT_GEO_OUT ?? '/tmp/pit-geo.txt', out.join('\n'));
});
