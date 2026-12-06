/**
 * THE LINING YOU SEE, for measuring against the ball (v26.1): every gutter's meshes built exactly
 * as the game builds them (trackMesh.ts), headless, with each lining triangle in a spatial hash.
 * Used by tools/floor-lab.test.ts and tests/casting.test.ts.
 */
import { Mesh, Vector3, type BufferAttribute, type Group } from 'three';
import type { Course, Track } from '../src/track/track';
import type { MaterialProfile } from '../src/physics/materials';
import { buildTrackGroup } from '../src/render/trackMesh';
import { TILE } from '../src/render/textures';

// ---- a canvas that draws nothing (the textures are drawn on canvases; we only want shapes) ----
const ctx2d = (): any => {
  const t: Record<string | symbol, unknown> = {};
  return new Proxy(t, {
    get(o, p) {
      if (p in o) return o[p];
      return (...a: any[]) => {
        if (p === 'createImageData') return { data: new Uint8ClampedArray(Math.max(1, (a[0] | 0) * (a[1] | 0)) * 4), width: a[0], height: a[1] };
        if (p === 'getImageData') return { data: new Uint8ClampedArray(Math.max(1, (a[2] | 0) * (a[3] | 0)) * 4), width: a[2], height: a[3] };
        if (p === 'measureText') return { width: 10 };
        return { addColorStop() {} };
      };
    },
    set(o, p, v) { o[p] = v; return true; },
  });
};
const g = globalThis as any;
if (!g.document) g.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => ctx2d() }) };


/** Every lining triangle in a spatial hash. */
export class Lining {
  v: Float32Array; nrm: Float32Array; who: Int32Array; sOf: Float32Array; names: string[] = []; trackOf: number[] = [];
  cells = new Map<number, number[]>();
  stamp: Int32Array; tick = 0;
  static C = 3;
  constructor(groups: { g: Group; id: string }[]) {
    const vs: number[] = [], ns: number[] = [], who: number[] = [], ss: number[] = [];
    for (const [gi, { g: grp, id }] of groups.entries()) {
      grp.updateMatrixWorld(true);
      grp.traverse((o) => {
        if (!(o instanceof Mesh) || !['gutterSurface', 'gutterShell', 'splitRoof'].includes(o.name)) return;
        const geo = o.geometry, pos = geo.getAttribute('position') as BufferAttribute, nrm = geo.getAttribute('normal') as BufferAttribute | undefined;
        const idx = geo.getIndex();
        const tag = this.names.length; this.names.push(`${id}/${o.name}`); this.trackOf.push(gi);
        // where along its gutter each corner is (-1: not known, the split roofs)
        const sAt = o.name === 'gutterSurface' ? (vi: number) => (geo.getAttribute('fxuv') as BufferAttribute).getY(vi) : o.name === 'gutterShell' ? (vi: number) => (geo.getAttribute('uv') as BufferAttribute).getY(vi) * TILE : () => -1;
        const P = new Vector3(), N = new Vector3();
        const n = idx ? idx.count : pos.count;
        for (let i = 0; i < n; i += 3) {
          N.set(0, 0, 0);
          for (let k = 0; k < 3; k++) {
            const vi = idx ? idx.getX(i + k) : i + k;
            P.fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld);
            vs.push(P.x, P.y, P.z);
            if (nrm) N.add(new Vector3().fromBufferAttribute(nrm, vi));
          }
          ns.push(N.x, N.y, N.z); who.push(tag); ss.push(sAt(idx ? idx.getX(i) : i));
          // (a sliver with no area draws nothing)
          const q = vs.length - 9, ax = vs[q + 3] - vs[q], ay = vs[q + 4] - vs[q + 1], az = vs[q + 5] - vs[q + 2], bx = vs[q + 6] - vs[q], by = vs[q + 7] - vs[q + 1], bz = vs[q + 8] - vs[q + 2];
          if (Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) < 1e-4) { vs.length -= 9; ns.length -= 3; who.length -= 1; ss.length -= 1; }
        }
      });
    }
    this.v = new Float32Array(vs); this.nrm = new Float32Array(ns); this.who = new Int32Array(who); this.sOf = new Float32Array(ss);
    const C = Lining.C, nt = this.who.length;
    for (let t = 0; t < nt; t++) {
      const o = t * 9;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < 3; k++) { const x = this.v[o + k * 3], y = this.v[o + k * 3 + 1], z = this.v[o + k * 3 + 2]; x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z); }
      for (let ix = Math.floor(x0 / C); ix <= Math.floor(x1 / C); ix++) for (let iy = Math.floor(y0 / C); iy <= Math.floor(y1 / C); iy++) for (let iz = Math.floor(z0 / C); iz <= Math.floor(z1 / C); iz++) {
        const key = Lining.key(ix, iy, iz);
        let c = this.cells.get(key); if (!c) this.cells.set(key, (c = []));
        c.push(t);
      }
    }
    this.stamp = new Int32Array(nt);
  }
  static key(ix: number, iy: number, iz: number) { return ((ix + 10000) * 20000 + (iy + 10000)) * 20000 + (iz + 10000); }
  /** The nearest lining triangle within rq: [distance, side (+ in front of its face), triangle]. */
  nearest(px: number, py: number, pz: number, rq: number, skip?: (t: number) => boolean): [number, number, number] {
    const C = Lining.C; this.tick++;
    let best = Infinity, side = 0, bt = -1;
    for (let ix = Math.floor((px - rq) / C); ix <= Math.floor((px + rq) / C); ix++) for (let iy = Math.floor((py - rq) / C); iy <= Math.floor((py + rq) / C); iy++) for (let iz = Math.floor((pz - rq) / C); iz <= Math.floor((pz + rq) / C); iz++) {
      const c = this.cells.get(Lining.key(ix, iy, iz)); if (!c) continue;
      for (const t of c) {
        if (this.stamp[t] === this.tick) continue; this.stamp[t] = this.tick;
        if (skip?.(t)) continue;
        const q = closest(this.v, t * 9, px, py, pz);
        const d = Math.hypot(px - q[0], py - q[1], pz - q[2]);
        if (d < best) {
          best = d; bt = t;
          const o = t * 9, v = this.v;
          // the face's own normal, turned to agree with the mesh's normals (which face into the hollow)
          const ax = v[o + 3] - v[o], ay = v[o + 4] - v[o + 1], az = v[o + 5] - v[o + 2], bx = v[o + 6] - v[o], by = v[o + 7] - v[o + 1], bz = v[o + 8] - v[o + 2];
          let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          if (nx * this.nrm[t * 3] + ny * this.nrm[t * 3 + 1] + nz * this.nrm[t * 3 + 2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
          // which side of the face the centre is (only meaningful when the nearest point is inside
          // the face, not on one of its edges: an edge only pokes into the ball)
          const nl = Math.hypot(nx, ny, nz) || 1, h = ((px - v[o]) * nx + (py - v[o + 1]) * ny + (pz - v[o + 2]) * nz) / nl;
          side = Math.abs(h) < d - 1e-3 ? 0 : h >= 0 ? 1 : -1;
        }
      }
    }
    return [best, side, bt];
  }
}

/** Closest point on triangle (v[o..o+8]) to p (Ericson, Real-Time Collision Detection 5.1.5). */
export function closest(v: Float32Array, o: number, px: number, py: number, pz: number): [number, number, number] {
  const ax = v[o], ay = v[o + 1], az = v[o + 2], bx = v[o + 3], by = v[o + 4], bz = v[o + 5], cx = v[o + 6], cy = v[o + 7], cz = v[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [bx, by, bz];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); return [ax + abx * t, ay + aby * t, az + abz * t]; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2 / (d2 - d6); return [ax + acx * t, ay + acy * t, az + acz * t]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const t = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [bx + (cx - bx) * t, by + (cy - by) * t, bz + (cz - bz) * t]; }
  const den = 1 / (va + vb + vc), vv = vb * den, ww = vc * den;
  return [ax + abx * vv + acx * ww, ay + aby * vv + acy * ww, az + abz * vv + acz * ww];
}


/** Build every gutter of a course as the game does (same junction cuts) and hash its lining. */
export function liningOf(course: Course, mat: MaterialProfile): Lining {
  const carveFor = (idx: number) => course.junctions.filter((j) => !j.solid).flatMap((j) => {
    const out: { s0: number; s1: number; other: Track; o0: number; o1: number; overlap?: boolean }[] = [];
    if (j.a === idx) out.push({ s0: j.aS[0], s1: j.aS[1], other: course.all[j.b], o0: j.bS[0], o1: j.bS[1], overlap: j.overlap });
    if (j.b === idx) out.push({ s0: j.bS[0], s1: j.bS[1], other: course.all[j.a], o0: j.aS[0], o1: j.aS[1], overlap: j.overlap });
    return out;
  });
  return new Lining(course.all.map((t, k) => ({ g: buildTrackGroup(t, mat, () => -1e4, k > 0, carveFor(k), course.all, 'high'), id: t.layout.id })));
}

/** How deep the lining nearest the ball cuts into it (0: it doesn't; past r: the centre is behind the floor you see). */
export function cutInto(lining: Lining, p: Vector3, r: number): { cut: number; d: number; side: number; tri: number } {
  const [d, side, tri] = lining.nearest(p.x, p.y, p.z, r + 1.5);
  if (tri < 0) return { cut: 0, d, side, tri };
  const mesh = lining.names[lining.who[tri]];
  return { cut: d >= r - 0.03 ? 0 : side < 0 && mesh.endsWith('gutterSurface') ? r + d : r - d, d, side, tri };
}
