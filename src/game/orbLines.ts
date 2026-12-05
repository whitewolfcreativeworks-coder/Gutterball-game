import type { Track } from '../track/track';
import type { RecordedLine } from './orbs';
import { ORB_LINE_DATA } from '../courses/orbLineData';

/**
 * RECORDED ORB LINES (v20). The orbs on a turn sit where a ball really rides
 * round it, and that depends on the whole of the physics (the heavy ball, the
 * built-up walls, the banking, how fast you come in). So rather than guess,
 * tools/orb-lines.test.ts rides every gutter of every course once (a calm
 * rider steering to the lanes on the straights and letting the ball ride the
 * turns) and records where the ball went. That's stored compactly in
 * courses/orbLineData.ts, one sample every LINE_STEP metres.
 *
 * Each stored line carries a fingerprint of its gutter's shape. If a course
 * is changed and the line isn't recorded again, the fingerprint won't match
 * and the gutter falls back to the worked-out line (and a test says so).
 */
export const LINE_STEP = 5;

/** A fingerprint of a gutter's shape (its length and a weighted sum of its centreline). */
export function trackKey(tr: Track): number {
  let k = tr.n * 1000;
  for (let i = 0; i < tr.n; i += 40) k += tr.P[i * 3] * 0.37 + tr.P[i * 3 + 1] * 1.3 + tr.P[i * 3 + 2] * 0.71;
  return Math.round(k * 10) / 10;
}

const enc = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
};
const dec = (s: string) => {
  const r = atob(s), b = new Uint8Array(r.length);
  for (let i = 0; i < r.length; i++) b[i] = r.charCodeAt(i);
  return b;
};

/** Pack a line given per LINE_STEP sample (x, y in metres; free / off flags). */
export function encodeLine(x: number[], y: number[], free: number[], off: number[]): string {
  const m = x.length, b = new Uint8Array(m * 3);
  for (let j = 0; j < m; j++) {
    b[j * 3] = Math.max(0, Math.min(255, Math.round((x[j] + 8) * 15)));
    b[j * 3 + 1] = Math.max(0, Math.min(255, Math.round((y[j] + 2) * 10)));
    b[j * 3 + 2] = (free[j] ? 1 : 0) | (off[j] ? 2 : 0);
  }
  return enc(b);
}

/** The recorded line for this gutter (resampled to its own samples), or null if none fits it. */
export function recordedLine(courseId: string, tr: Track): RecordedLine | null {
  const rec = ORB_LINE_DATA[`${courseId}/${tr.layout.id}`];
  if (!rec || Math.abs(rec.key - trackKey(tr)) > 1) return null;
  const b = dec(rec.d), m = b.length / 3;
  const X = (j: number) => b[j * 3] / 15 - 8, Y = (j: number) => b[j * 3 + 1] / 10 - 2, F = (j: number) => b[j * 3 + 2];
  const n = tr.n, x = new Float32Array(n), y = new Float32Array(n), free = new Uint8Array(n), off = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = Math.min(m - 1.001, (i * tr.ds) / LINE_STEP), j = Math.floor(f), u = f - j;
    x[i] = X(j) + (X(j + 1) - X(j)) * u;
    y[i] = Y(j) + (Y(j + 1) - Y(j)) * u;
    const near = u < 0.5 ? j : j + 1;
    free[i] = F(near) & 1;
    off[i] = (F(j) | F(j + 1)) & 2 ? 1 : 0;
  }
  return { x, y, free, off };
}
