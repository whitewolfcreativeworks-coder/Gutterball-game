/**
 * RECORD THE ORB LINES (npm run orb-lines). Writes src/courses/orbLineData.ts.
 *
 * Every gutter of every course is ridden twice by a reference rider (AUTO at
 * middle pace, so using the booster as an engaged player does; no FLOW):
 *
 *  1. NATURAL: hands off the whole way. Where the ball goes on its own is
 *     where every turn carries it at the speed the course gives it.
 *  2. The line is then composed: wherever the natural ride stayed down on the
 *     floor, the orb lanes go in (a tilt can hold a lane there); wherever a
 *     turn carried the ball up the wall, the line IS the natural ride (free:
 *     let the ball ride it). Lanes ease across no faster than ORBS.maxRate.
 *  3. CHECK: ridden again, steering to the lanes and hands off in the turns.
 *     Wherever the ball couldn't follow the composed line (more than
 *     REACH metres off it), no orbs go.
 *
 * Run it again whenever a course's shape or the ball's physics changes (the
 * orb-lines test in tests/orbs.test.ts says when a line no longer fits).
 * ORB_LINE_WORLDS=wood,ice records only those (the rest are kept); ORB_LINE_CHANGED=1 only
 * the gutters whose shape has changed.
 * ORB_LINE_OUT=file.json writes just the recorded lines as JSON instead (for
 * recording groups of worlds in parallel, then merging).
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course, GAME, type Track } from '../src/track/track';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { LINE_STEP, encodeLine, trackKey } from '../src/game/orbLines';
import { ORB_LINE_DATA } from '../src/courses/orbLineData';
import { ORBS, ballCentreAt, lanePlan, layOrbs, type RecordedLine } from '../src/game/orbs';

const ONLY = process.env.ORB_LINE_WORLDS?.split(',');
/** The reference rider's pace (AUTO's slider: 0 chill .. 1 rip). Middle: an engaged player who uses the booster. */
const PACE = Number(process.env.ORB_LINE_PACE ?? 0.5);
/** How far off the composed line the check ride may be and still get orbs there (m). */
const REACH = 2.2;
const R = 1.15;

interface Rec { X: number[]; Y: number[]; V: number[]; off: number[] }

/** Ride one gutter (again and again from wherever it's not been reached yet) and record the ball's path on it. */
function rideGutter(course: Course, materialId: string, k: number): Rec {
  const tr = course.all[k];
  const m = Math.floor(tr.length / LINE_STEP) + 1;
  const X = new Array<number>(m).fill(NaN), Y = new Array<number>(m).fill(NaN), V = new Array<number>(m).fill(0), off = new Array<number>(m).fill(0);
  const junc = course.junctions.flatMap((j) => (j.a === k ? [j.aS] : j.b === k ? [j.bS] : []));
  const skip = (j: number) => { if (Number.isNaN(X[j])) { X[j] = 0; Y[j] = R; off[j] = 1; } };
  for (let guard = 0; guard < 40; guard++) {
    const j0 = X.findIndex((v) => Number.isNaN(v));
    if (j0 < 0) break;
    let s0 = j0 * LINE_STEP;
    const bad = (s: number) => tr.isGap(s) || tr.isGap(s + 10) || tr.isSteepOrInverted(s) || (tr.tubeAt(s) > 0.05 && !tr.layout.follow && !tr.layout.guide) || junc.some(([a, b]) => s > a - 5 && s < b + 5);
    while (s0 < tr.length - 60 && bad(s0)) s0 += LINE_STEP;
    if (s0 >= tr.length - 60) { for (let j = j0; j < m; j++) skip(j); break; }
    for (let j = j0; j < Math.floor(s0 / LINE_STEP); j++) skip(j);
    const run = new Run(course, MATERIALS[materialId]);
    run.flowOn = false;
    run.launch();
    const b = run.ball;
    if (k === 0 && s0 < 10) b.v.addScaledVector(b.proj.T, 20);
    else b.placeAt(Math.max(2, s0), 55, 0, k);
    const pp = new ProPilot(); pp.pace = PACE; pp.reference = true; pp.takeRisers = false;
    let prevS = NaN, prevX = 0, prevY = 0, awayT = 0, progressed = false;
    for (let f = 0; f < 120 * 300 && run.phase !== 'finished'; f++) {
      const falls = run.falls;
      run.update(1 / 120, pp.decide(b, 1 / 120));
      run.pendingEvents.length = 0;
      if (run.falls > falls) break; // lost it: the next ride starts after here
      if (b.activeIndex !== k) { awayT += 1 / 120; if (awayT > 1 && progressed) break; prevS = NaN; continue; }
      awayT = 0;
      // (a skip over grating bars is still rolling)
      const s = b.proj.s, x = b.proj.x, y = b.proj.y, rolling = !b.recalling && (b.contact || b.airborneTime < 0.15);
      if (!Number.isNaN(prevS) && s > prevS && s - prevS < 8) {
        for (let j = Math.ceil(prevS / LINE_STEP); j * LINE_STEP <= s && j < m; j++) {
          if (!Number.isNaN(X[j])) continue;
          const u = (j * LINE_STEP - prevS) / (s - prevS);
          X[j] = prevX + (x - prevX) * u; Y[j] = prevY + (y - prevY) * u; V[j] = b.v.length(); off[j] = rolling ? 0 : 1;
          progressed = true;
        }
      }
      prevS = s; prevX = x; prevY = y;
    }
    if (Number.isNaN(X[j0]) && Math.floor(s0 / LINE_STEP) === j0) skip(j0);
  }
  return { X, Y, V, off };
}

/** A line given every LINE_STEP metres, at the gutter's own samples. */
function toTrack(tr: Track, X: number[], Y: number[], free: number[], off: number[]): RecordedLine {
  const n = tr.n, m = X.length;
  const x = new Float32Array(n), y = new Float32Array(n), fr = new Uint8Array(n), of = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = Math.min(m - 1.001, (i * tr.ds) / LINE_STEP), j = Math.floor(f), u = f - j;
    x[i] = X[j] + (X[j + 1] - X[j]) * u; y[i] = Y[j] + (Y[j + 1] - Y[j]) * u;
    fr[i] = free[u < 0.5 ? j : j + 1]; of[i] = off[j] || off[j + 1] ? 1 : 0;
  }
  return { x, y, free: fr, off: of };
}

it('record the orb lines', () => {
  GAME.recordedOrbLines = false;
  const out: Record<string, { key: number; d: string }> = { ...ORB_LINE_DATA };
  const mine: typeof out = {};
  const report: string[] = [];
  for (const c of CATALOG) {
    if (ONLY && !ONLY.includes(c.id)) continue;
    const course = new Course(c.layout());
    const mainId = course.main.layout.id;
    // (a gutter that's gone from the course takes its line with it)
    for (const key of Object.keys(out)) if (key.startsWith(`${mainId}/`)) delete out[key];
    course.all.forEach((tr, k) => {
      // (ORB_LINE_CHANGED=1: a gutter whose shape hasn't changed keeps its line)
      const was = ORB_LINE_DATA[`${mainId}/${tr.layout.id}`];
      if (process.env.ORB_LINE_CHANGED && was && was.key === trackKey(tr)) { out[`${mainId}/${tr.layout.id}`] = mine[`${mainId}/${tr.layout.id}`] = was; return; }
      const ex: [number, number][] = course.junctions.flatMap((j) => (j.a === k ? [j.aS] : j.b === k ? [j.bS] : []));
      const m = Math.floor(tr.length / LINE_STEP) + 1;
      // 1. NATURAL: hands off everywhere (a pitfall's lower route is a pipe all the way: ridden from its sinkhole down)
      course.all.forEach((t) => { if (t.orbs) t.orbs.free.fill(1); });
      const nat = rideGutter(course, c.materialId, k);
      // 2. COMPOSE: lanes where the ball stayed on the floor, the natural ride where a turn carried it
      const lane = lanePlan(m, LINE_STEP, k + 1);
      const floorOk = nat.X.map((x, j) => {
        const a = tr.profile.a * tr.widen[tr.idx(j * LINE_STEP)];
        return !nat.off[j] && Math.abs(x) < a - 0.3 && nat.Y[j] < R + 0.4;
      });
      // (in a pipe there are no lanes: the orbs run along where the current carries you)
      const free = floorOk.map((_, j) => (tr.tubeAt(j * LINE_STEP) > 0.02 ? 1 : 0));
      const pad = Math.round(25 / LINE_STEP);
      floorOk.forEach((ok, j) => { if (!ok) for (let q = Math.max(0, j - pad); q <= Math.min(m - 1, j + pad); q++) free[q] = 1; });
      const cx: number[] = [], cy: number[] = [];
      const pt = { x: 0, y: 0 };
      for (let j = 0; j < m; j++) {
        if (free[j]) { cx.push(nat.X[j]); cy.push(nat.Y[j]); continue; }
        const a = tr.profile.a * tr.widen[tr.idx(j * LINE_STEP)];
        ballCentreAt(lane[j] * a, a, tr.profile.rc, R, pt); cx.push(pt.x); cy.push(pt.y);
      }
      // ease the lanes across (the natural ride through the turns stays as it is)
      const r = ORBS.maxRate * LINE_STEP;
      for (let j = 1; j < m; j++) if (!free[j]) cx[j] = Math.max(cx[j - 1] - r, Math.min(cx[j - 1] + r, cx[j]));
      for (let j = m - 2; j >= 0; j--) if (!free[j]) cx[j] = Math.max(cx[j + 1] - r, Math.min(cx[j + 1] + r, cx[j]));
      for (let j = 0; j < m; j++) if (!free[j]) {
        // back to a point on the gutter's shape: x across the floor, up the curve beyond it
        const a = tr.profile.a * tr.widen[tr.idx(j * LINE_STEP)];
        const ax = Math.abs(cx[j]);
        if (ax <= a) cy[j] = R;
        else { const sn = Math.min(1, (ax - a) / (tr.profile.rc - R)); cy[j] = tr.profile.rc - (tr.profile.rc - R) * Math.sqrt(1 - sn * sn); }
      }
      // 3. CHECK: ride the composed line
      course.all.forEach((t, kk) => { if (kk === k) t.orbs = layOrbs(t, ex, k + 1, R, toTrack(t, cx, cy, free, nat.off)); });
      const chk = rideGutter(course, c.materialId, k);
      const off = cx.map((x, j) => (nat.off[j] || chk.off[j] || Math.hypot(chk.X[j] - x, chk.Y[j] - cy[j]) > REACH ? 1 : 0));
      const offN = off.reduce((a, v) => a + v, 0), freeN = free.reduce((a, v) => a + v, 0);
      const vs = nat.V.filter((v) => v > 0);
      out[`${mainId}/${tr.layout.id}`] = mine[`${mainId}/${tr.layout.id}`] = { key: trackKey(tr), d: encodeLine(cx, cy, free, off) };
      report.push(`${c.id} ${tr.layout.id}: ${m} samples; turns ${(100 * freeN / m).toFixed(0)}%, no orbs (air, unreached, off the line) ${(100 * offN / m).toFixed(0)}%; speed ${Math.round(Math.min(...vs))}-${Math.round(Math.max(...vs))} m/s`);
    });
  }
  writeFileSync(process.env.ORB_LINE_REPORT ?? '/tmp/orb-lines.txt', report.join('\n'));
  if (process.env.ORB_LINE_OUT) { writeFileSync(process.env.ORB_LINE_OUT, JSON.stringify(mine)); return; }
  const body = Object.keys(out).sort().map((k) => `  ${JSON.stringify(k)}: { key: ${out[k].key}, d: ${JSON.stringify(out[k].d)} },`).join('\n');
  writeFileSync('src/courses/orbLineData.ts', `/**
 * GENERATED by tools/orb-lines.test.ts (npm run orb-lines): the recorded orb
 * racing line of every gutter. Do not edit by hand. See game/orbLines.ts.
 */
export const ORB_LINE_DATA: Record<string, { key: number; d: string }> = {
${body}
};
`);
});
