import { ORBS, type OrbScore } from './orbs';

/**
 * STARS (v20): three per course, for each ball.
 *  1. Finish the course.
 *  2. Catch most of the orbs on your route (ORBS.starShare: 90%).
 *  3. Beat the course's target time (PAR).
 * Stars add up across runs (the time star from one run, the orbs from
 * another), and Auto Ball runs never earn them.
 *
 * PAR: AUTO at middle pace (an engaged rider using pushes and the booster,
 * catching ~97% of the orbs) takes about this long, plus 10%, rounded up to
 * 5 s (tools/orb-lab.test.ts, 2026-12-04, steel; Wood, Water and Sand re-measured 2026-12-05 with the colony and the heavier ball). The same for every ball:
 * on some worlds one ball has the edge, which is the point of picking one.
 */
export const PAR: Record<string, number> = {
  wood: 120, concrete: 85, metal: 100, ice: 100, water: 100, glass: 105,
  rubber: 90, sand: 95, mud: 80, stone: 70, grating: 90, snow: 100,
};

export interface StarResult {
  finish: boolean; orbs: boolean; time: boolean;
  /** This run's catch share, and the orbs on your route (caught + missed). */
  share: number; orbsSeen: number; par: number;
}

/** The stars this run earned. */
export function starsFor(courseId: string, finished: boolean, time: number, o: OrbScore): StarResult {
  const seen = o.caught + o.missed, par = PAR[courseId] ?? 0;
  return {
    finish: finished,
    orbs: finished && seen >= 10 && o.share >= ORBS.starShare,
    time: finished && par > 0 && time <= par,
    share: o.share, orbsSeen: seen, par,
  };
}

/** As bits: 1 finish, 2 orbs, 4 time. */
export const starBits = (r: Pick<StarResult, 'finish' | 'orbs' | 'time'>) => (r.finish ? 1 : 0) | (r.orbs ? 2 : 0) | (r.time ? 4 : 0);
export const starCount = (bits: number) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1);

const key = (courseId: string, ball: string) => `gb.stars.${courseId}.${ball}`;
/** Stars earned so far on this course with this ball (bits). */
export function savedStars(courseId: string, ball: string): number {
  try { return Number(localStorage.getItem(key(courseId, ball)) ?? 0) | 0; } catch { return 0; }
}
/** Add this run's stars to what's saved; returns [before, after] (bits). */
export function saveStars(courseId: string, ball: string, bits: number): [number, number] {
  const before = savedStars(courseId, ball), after = before | bits;
  try { if (after !== before) localStorage.setItem(key(courseId, ball), String(after)); } catch { /* private mode */ }
  return [before, after];
}
const ptsKey = (courseId: string, ball: string) => `gb.orbpts.${courseId}.${ball}`;
/** Best orb points on this course with this ball. */
export function bestPoints(courseId: string, ball: string): number {
  try { return Number(localStorage.getItem(ptsKey(courseId, ball)) ?? 0) || 0; } catch { return 0; }
}
export function saveBestPoints(courseId: string, ball: string, pts: number): boolean {
  if (pts <= bestPoints(courseId, ball)) return false;
  try { localStorage.setItem(ptsKey(courseId, ball), String(pts)); } catch { /* private mode */ }
  return true;
}
