/**
 * COURSE MAP: a course's main line (MAP_COURSE, default wood) without its pits,
 * every 10 m: bank, pitch, pipe/tunnel/gap, loop/roll/lift, shared hollows.
 * Then: where a pitfall's sinkhole could go (a straight, unbanked, out of any
 * loop or junction) and where a lower route could merge back (a 200 m stretch
 * whose bank changes less than 20°). Writes MAP_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { CATALOG } from '../src/commerce/catalog';

it('course map', () => {
  const id = process.env.MAP_COURSE ?? 'wood';
  const lay = CATALOG.find((c) => c.id === id)!.layout();
  lay.pits = [];
  const course = new Course(lay), m = course.main, out: string[] = [];
  // per-sample flags from segments
  const bad = new Uint8Array(m.n);  // loop / roll / lift: a lower route can't follow under it
  let acc = 0;
  m.layout.segments.forEach((sg, k) => {
    const a = m.segmentStarts[k].s, b = k + 1 < m.segmentStarts.length ? m.segmentStarts[k + 1].s : m.length;
    if (sg.loop || sg.roll || sg.lift) for (let i = m.idx(a); i <= m.idx(b); i++) bad[i] = 1;
    acc += sg.len;
  });
  const junc = (s: number) => course.junctions.some((j) => (j.a === 0 && s >= j.aS[0] - 20 && s <= j.aS[1] + 20));
  const bank = (s: number) => m.angles[m.idx(s) * 3 + 2], pitch = (s: number) => m.angles[m.idx(s) * 3 + 1], yaw = (s: number) => m.angles[m.idx(s) * 3];
  const labels = (s: number) => m.segmentStarts.filter((g) => g.label && g.s >= s && g.s < s + 10).map((g) => g.label).join(',');
  for (let s = 0; s < m.length; s += 10) {
    out.push(`${String(s).padStart(5)} b${bank(s).toFixed(0).padStart(4)} p${pitch(s).toFixed(0).padStart(4)} dy${(yaw(s + 10) - yaw(s)).toFixed(1).padStart(5)} ${m.tubeAt(s) > 0.5 ? 'PIPE' : '    '} ${m.isTunnel(s) ? 'TUN' : '   '} ${m.isGap(s) ? 'GAP' : '   '} ${bad[m.idx(s)] ? 'LOOP' : '    '} ${junc(s) ? 'JCT' : '   '} ${labels(s)}`);
  }
  // sinkhole spots: 120 m run-up + 60 m hole, straight (|dyaw| < 0.25°/m), |bank| < 8, no loop/gap/junction
  const okHole = (s: number) => { for (let d = -120; d <= 60; d += 5) { const q = s + d; if (q < 20 || q > m.length - 50 || Math.abs(bank(q)) > 8 || Math.abs(yaw(q + 5) - yaw(q)) > 1.25 || bad[m.idx(q)] || m.isGap(q) || junc(q) || m.isTunnel(q)) return false; } return true; };
  // merge windows: 200 m ending at e, bank change < 20, no loop/gap/junction/tunnel, and 60 m after clear of pipe mouths
  const okMerge = (e: number) => { let lo = 1e9, hi = -1e9; for (let d = -200; d <= 10; d += 5) { const q = e + d; if (q < 0 || q > m.length - 30 || bad[m.idx(q)] || m.isGap(q) || junc(q) || m.isTunnel(q)) return false; lo = Math.min(lo, bank(q)); hi = Math.max(hi, bank(q)); } return hi - lo < 20; };
  const holes: number[] = [], merges: number[] = [];
  for (let s = 0; s < m.length; s += 10) { if (okHole(s)) holes.push(s); if (okMerge(s)) merges.push(s); }
  const runs = (a: number[]) => { const r: string[] = []; let st = a[0], pv = a[0]; for (const x of a.slice(1).concat([1e9])) { if (x - pv > 10) { r.push(`${st}-${pv}`); st = x; } pv = x; } return r.join(' '); };
  out.push(`HOLES ${runs(holes)}`);
  out.push(`MERGES ${runs(merges)}`);
  // loops between: a lower route can't run under these
  const badRuns: number[] = []; for (let s = 0; s < m.length; s += 10) if (bad[m.idx(s)]) badRuns.push(s);
  out.push(`NO-FOLLOW ${runs(badRuns)}`);
  writeFileSync(process.env.MAP_OUT ?? '/tmp/map.txt', out.join('\n'));
});
