import { Vector3 } from 'three';
import { TrackProjector, type Course } from '../src/track/track';
import { profileRing } from '../src/track/profile';

/** Which colony tubes run into anything (away from where they meet): [tube id, other id, where]. */
export function clashes(course: Course) {
  const all = course.all, out: [string, string, number, number, number][] = [];
  const near = (k: number, o: number, s: number) => course.junctions.some((j) => (j.a === k && j.b === o && s > j.aS[0] - 40 && s < j.aS[1] + 40) || (j.b === k && j.a === o && s > j.bS[0] - 40 && s < j.bS[1] + 40));
  const cell = 30, grid = new Map<string, [number, number][]>();
  all.forEach((t, k) => { for (let i = 0; i < t.n; i += 6) { const key = `${Math.floor(t.P[i * 3] / cell)},${Math.floor(t.P[i * 3 + 2] / cell)}`; (grid.get(key) ?? grid.set(key, []).get(key)!).push([k, i]); } });
  const projs = all.map((t) => new TrackProjector(t));
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), q = new Vector3();
  all.forEach((tr, k) => {
    if (!tr.layout.guide) return;
    for (let s = 0; s < tr.length; s += 4) {
      tr.frameAtS(s, P, T, U, R);
      const pf = tr.profileAt(s), ring = profileRing(pf, tr.tubeAt(s), 3, 4);
      const cands = new Set<number>(), cx = Math.floor(P.x / cell), cz = Math.floor(P.z / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [o, i] of grid.get(`${cx + dx},${cz + dz}`) ?? []) if (o !== k && !cands.has(o)) { cands.add(o); projs[o].hint = i; }
      for (const o of cands) {
        if (near(k, o, s)) continue;
        const ot = all[o], pr = projs[o];
        for (let m = 0; m < ring.pts.length; m++) {
          const [x, y] = ring.pts[m], [nx, ny] = ring.nrm[m];
          q.copy(P).addScaledVector(R, x - nx * pf.th).addScaledVector(U, y - ny * pf.th);
          pr.project(q.x, q.y, q.z);
          if (Math.abs(pr.along) > 2 || Math.abs(pr.x) > 40 || Math.abs(pr.y) > 40 || pr.s < 1 || pr.s > ot.length - 1 || near(o, k, pr.s)) continue;
          const top = ot.tubeAt(pr.s) > 0.5 ? 1e9 : Math.max(...ot.wallsAt(pr.s)) + 3;
          const inside = pr.y < top ? ot.channelDepthLocal(pr.s, pr.x, pr.y) : -Infinity;
          if (inside > -1.2 || ot.sdfLocal(pr.s, pr.x, pr.y, false, true) < 1.2) { out.push([tr.layout.id, ot.layout.id, Math.round(tr.tAtS(s)), Math.round(pr.s), +(pr.y).toFixed(1)]); break; }
        }
      }
    }
  });
  return out;
}

