/**
 * COURSE ATLAS: every gutter of a course (ATLAS_COURSE, default wood) as points every
 * 2 m, for plotting the whole thing zoomed out (scripts/atlas-plot.py): plan, side and
 * the "ant colony" view (depth under the main line against distance down the course).
 * Writes ATLAS_OUT (JSON).
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Course } from '../src/track/track';
import { CATALOG } from '../src/commerce/catalog';

it('course atlas', () => {
  const id = process.env.ATLAS_COURSE ?? 'wood';
  const course = new Course(CATALOG.find((c) => c.id === id)!.layout());
  const lvl = new Map<number, number>([[0, 0]]);
  for (const p of course.pits) lvl.set(p.route, p.level);
  const gutters = course.all.map((t, k) => {
    const pts: number[][] = [];
    // (distance down the course: a colony tube's own main-course metres; a branch's from where it forks)
    for (let s = 0; s <= t.length; s += 2) { const i = t.idx(s); pts.push([+(t.layout.guide ? t.tAtS(s) : course.startS[k] + s).toFixed(1), +t.P[i * 3].toFixed(1), +t.P[i * 3 + 1].toFixed(1), +t.P[i * 3 + 2].toFixed(1), t.tubeAt(s) > 0.5 ? 1 : 0]); }
    const g = t.layout.guide;
    return { id: t.layout.id, name: t.layout.name, level: g ? (g.kind === 'level' ? g.level : g.kind === 'chute' ? g.level : g.from) : lvl.get(k) ?? -1, kind: g?.kind ?? (k === 0 ? 'main' : t.layout.follow ? 'route' : 'branch'), pts };
  });
  const labels = course.main.segmentStarts.filter((g) => g.label).map((g) => [g.label, +g.s.toFixed(0)]);
  const pits = course.pits.map((p) => ({ ...p, gutterId: course.all[p.gutter].layout.id, routeId: course.all[p.route].layout.id, start: course.all[p.gutter].tAtS(p.s0) }));
  const risers = course.risers.map((r) => ({ ...r, start: r.t0 }));
  writeFileSync(process.env.ATLAS_OUT ?? '/tmp/atlas.json', JSON.stringify({ id, gutters, labels, pits, risers, junctions: course.junctions }));
});
