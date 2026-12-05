/**
 * PIT SOLVE: fit the Underburrow (Wood's lower route) so its far end lands on
 * the main pipe at burrowMerge+45, heading the same way, without coming near the
 * main pipe in between (it must stay a separate gutter below until the merge).
 * Nelder-Mead over UNDERBURROW's six numbers; prints the best to PIT_SOLVE_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course, GAME } from '../src/track/track';
import { WOOD_COURSE, UNDERBURROW } from '../src/courses/wood';
import { Vector3 } from 'three';

function score(p: number[]) {
  const layout = { ...WOOD_COURSE, branches: (WOOD_COURSE.branches ?? []).map((b) => (b.id === 'underburrow' ? { ...b, segments: UNDERBURROW(p) } : b)) };
  let c: Course;
  if (p[4] < 1) return { f: 1e9, err: 1e9, ang: 0, clr: 0 };
  try { c = new Course(layout); } catch { return { f: 1e9, err: 1e9, ang: 0, clr: 0 }; }
  const bi = c.all.findIndex((t) => t.layout.id === 'underburrow');
  const br = c.all[bi], main = c.main;
  const err = c.rejoinError[(layout.branches ?? []).filter((b) => b.rejoin && !b.toFinish).findIndex((b) => b.id === 'underburrow')] ?? 1e9;
  // heading at the end vs the main course there
  const j = c.junctions.find((jj) => jj.b === bi && jj.bS[1] >= br.length - 1)!;
  const sEnd = j ? j.aS[1] - 2 : main.length / 2;
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), T2 = new Vector3();
  main.frameAtS(sEnd, P, T, U, R);
  br.frameAtS(br.length - 0.5, P, T2, U, R);
  const ang = Math.acos(Math.max(-1, Math.min(1, T.dot(T2)))) * 180 / Math.PI;
  // clearance from the main pipe in between (centrelines at least 15 m apart, outside the merge)
  let clr = 1e9;
  for (let s = 110; s < br.length - 150; s += 5) {
    const i = br.idx(s);
    const bx = br.P[i * 3], by = br.P[i * 3 + 1], bz = br.P[i * 3 + 2];
    for (let q = 0; q < main.n; q += 6) {
      const d = Math.hypot(main.P[q * 3] - bx, main.P[q * 3 + 1] - by, main.P[q * 3 + 2] - bz);
      if (d < clr) clr = d;
    }
  }
  // (sensible shapes only: lengths and swings in range, never climbing steeply)
  const [p0, p1, y1, p2, L3, p3, ks, y4, p4] = p;
  const out = Math.max(0, 10 - L3) + Math.max(0, L3 - 320) + Math.max(0, 8 - y1) + Math.max(0, y1 - 75) + Math.max(0, 0.45 - ks) * 20 + Math.max(0, ks - 1.6) * 20
    + Math.max(0, 4 - y4) + Math.max(0, y4 - 25) + [p4].reduce((a, v) => a + Math.max(0, v - 6) + Math.max(0, -32 - v), 0)
    + [p0, p1, p2, p3].reduce((a, v) => a + Math.max(0, v - 6) + Math.max(0, -32 - v), 0);
  // the long way round: at least PIT_MINLEN metres of lower route
  const short = Math.max(0, Number(process.env.PIT_MINLEN ?? 400) - br.length);
  const f = err * err + 30 * ang * ang + (clr < 16 ? (16 - clr) ** 2 * 50 : 0) + 400 * out * out + short * short * 2;
  return { f, err, ang, clr, len: br.length };
}

it('fit the Underburrow', () => {
  GAME.orbs = false;
  let simplex: number[][] = [];
  const x0 = (process.env.PIT_X0 ?? '-16,-8,30,-4,60,4,1,12,-6').split(',').map(Number);
  const step = [3, 2, 6, 2, 25, 3, 0.15, 3, 2];
  simplex.push(x0);
  for (let i = 0; i < x0.length; i++) { const x = [...x0]; x[i] += step[i]; simplex.push(x); }
  let vals = simplex.map((x) => score(x).f);
  const log: string[] = [];
  for (let it = 0; it < Number(process.env.PIT_ITERS ?? 220); it++) {
    const ord = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).map((a) => a[1]);
    simplex = ord.map((i) => simplex[i]); vals = ord.map((i) => vals[i]);
    const n = x0.length;
    const cen = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let d = 0; d < n; d++) cen[d] += simplex[i][d] / n;
    const worst = simplex[n];
    const refl = cen.map((c, d) => c + (c - worst[d]));
    const fr = score(refl).f;
    if (fr < vals[0]) {
      const exp = cen.map((c, d) => c + 2 * (c - worst[d]));
      const fe = score(exp).f;
      if (fe < fr) { simplex[n] = exp; vals[n] = fe; } else { simplex[n] = refl; vals[n] = fr; }
    } else if (fr < vals[n - 1]) { simplex[n] = refl; vals[n] = fr; }
    else {
      const con = cen.map((c, d) => c + 0.5 * (worst[d] - c));
      const fc = score(con).f;
      if (fc < vals[n]) { simplex[n] = con; vals[n] = fc; }
      else { for (let i = 1; i <= n; i++) { simplex[i] = simplex[i].map((v, d) => simplex[0][d] + 0.5 * (v - simplex[0][d])); vals[i] = score(simplex[i]).f; } }
    }
    if (it % 20 === 0) { const s = score(simplex[0]); log.push(`${it} f=${vals[0].toFixed(2)} err=${s.err.toFixed(2)} ang=${s.ang.toFixed(2)} clr=${s.clr.toFixed(1)} len=${(s as any).len?.toFixed(0)} x=${simplex[0].map((v) => v.toFixed(2)).join(',')}`); }
  }
  const best = simplex[0], s = score(best);
  log.push(`BEST f=${s.f.toFixed(3)} err=${s.err.toFixed(2)}m ang=${s.ang.toFixed(2)}deg clr=${s.clr.toFixed(1)}m len=${(s as any).len?.toFixed(0)}m x=${best.map((v) => v.toFixed(2)).join(',')}`);
  writeFileSync(process.env.PIT_SOLVE_OUT ?? '/tmp/pit-solve.txt', log.join('\n'));
});
