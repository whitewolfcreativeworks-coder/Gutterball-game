import {
  BoxGeometry, BackSide, Object3D, CatmullRomCurve3, TubeGeometry, ShaderMaterial, UniformsLib, MeshBasicMaterial, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4,
  Mesh, MeshStandardMaterial, MeshPhysicalMaterial, Quaternion, Vector3, Color, CanvasTexture, SRGBColorSpace, PlaneGeometry, TorusGeometry, AdditiveBlending, EdgesGeometry, LineSegments, LineBasicMaterial, RepeatWrapping, type Material,
} from 'three';
import { TrackProjector, NET, PIT, SPLIT, splitFill, type Track } from '../track/track';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { profileRing, halfWidth, type GutterProfile } from '../track/profile';
import type { MaterialProfile } from '../physics/materials';
import { SKY_THEMES } from './sky';
import { surfaceMaps, TILE } from './textures';
import { applyFractal, FRACTAL_THEMES, FractalUniforms } from './fractal';

/**
 * Builds the visible gutter from the same frames and profile the physics
 * uses, so what you see is exactly what the ball rolls on.
 */
export function buildTrackGroup(track: Track, mat: MaterialProfile, groundHeight: (x: number, z: number) => number, isBranch = false, junctions?: { s0: number; s1: number; other: Track; o0?: number; o1?: number; overlap?: boolean }[], allTracks?: Track[], quality: 'low' | 'high' = 'high'): Group {
  const g = new Group();
  const vis = mat.visual;
  const maps = surfaceMaps(vis.surface, vis.tint);
  // (v25) a colony tube is never see-through: through a glass one you saw every other tube, the
  // course's supports and the world outside, all sliding past each other
  const glass = vis.transparent && vis.surface === 'glass' && !track.layout.guide;
  const surfaceMat = glass && quality === 'high'
    // REAL GLASS (three.js physical transmission): the world behind is refracted
    // through the gutter, tinted by its thickness, with bright fresnel edges,
    // a clearcoat and a faint oil-slick iridescence
    ? new MeshPhysicalMaterial({
      color: 0xffffff, roughness: 0.04, metalness: 0, transmission: 1, thickness: 0.9, ior: 1.5,
      attenuationColor: new Color(vis.tint).multiplyScalar(0.55), attenuationDistance: 2.2,
      clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 1,
      side: DoubleSide, normalMap: maps.normalMap, envMapIntensity: 1.4,
    })
    : glass
    ? new MeshPhysicalMaterial({ color: vis.tint, roughness: vis.roughness, metalness: 0, transmission: 0.0, transparent: true, opacity: vis.opacity ?? 0.4, side: DoubleSide, normalMap: maps.normalMap, depthWrite: true, envMapIntensity: 0.35 })
    : new MeshStandardMaterial({
      map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, roughness: 1, metalness: vis.metalness,
      transparent: !!vis.transparent && vis.surface !== 'grating' && !track.layout.guide, opacity: track.layout.guide ? 1 : vis.opacity ?? 1,
      alphaTest: maps.alphaMap ? 0.5 : 0, side: DoubleSide,
    });
  if (maps.alphaMap) (surfaceMat as MeshStandardMaterial).alphaMap = maps.alphaMap;
  if (maps.map) { (surfaceMat as MeshStandardMaterial).color?.set(0xffffff); }
  // (v23) where a colony tube starts on, or merges into, another gutter their floors coincide:
  // it sits a hair behind (a chute or riser behind a level, a level behind the course above),
  // so the two never flicker against each other
  const zBack = track.layout.guide ? (track.layout.guide.kind === 'level' ? 1 : 2) : 0;
  if (zBack) { surfaceMat.polygonOffset = true; surfaceMat.polygonOffsetFactor = zBack; surfaceMat.polygonOffsetUnits = zBack * 2; }

  const prof = track.profile;
  // (v23) the colony's long tubes: a lighter ring, rows every 3 m on the straight runs, no
  // outer shell where nobody sees it from outside, and cut into chunks the camera can cull
  const colony = !!track.layout.guide;
  const arcN = colony ? 8 : 12, curlN = colony ? 9 : 14;
  // Ring of the cross-section at a given tube curl: inner surface (part 0),
  // then the rim, outer shell and other rim (part 1). Every curl gives the same
  // vertex count, so rows of an open gutter and a closed pipe stitch together.
  type RingPt = { x: number; y: number; nx: number; ny: number; u: number; part: 0 | 1 };
  const ringCache2 = new Map<string, RingPt[]>();
  const ringFor = (curl: number, hL = prof.H, hR = prof.H, widen = 1): RingPt[] => {
    const kc = Math.round(curl * 200), kl = Math.round(hL * 4), kr = Math.round(hR * 4), kw = Math.round(widen * 50);
    const key = `${kc}|${kl}|${kr}|${kw}`;
    const hit = ringCache2.get(key);
    if (hit) return hit;
    const pw = kw === 50 ? prof : { ...prof, a: prof.a * (kw / 50) };
    const { pts: inner, nrm: nIn } = profileRing(pw, kc / 200, arcN, curlN, kl / 4, kr / 4);
    const outer = inner.map((p, i) => [p[0] - nIn[i][0] * prof.th, p[1] - nIn[i][1] * prof.th] as [number, number]);
    const ring: RingPt[] = [];
    let u = 0;
    for (let i = 0; i < inner.length; i++) {
      if (i > 0) u += Math.hypot(inner[i][0] - inner[i - 1][0], inner[i][1] - inner[i - 1][1]);
      ring.push({ x: inner[i][0], y: inner[i][1], nx: nIn[i][0], ny: nIn[i][1], u, part: 0 });
    }
    // across-coordinate measured from the floor centre (stable as the walls curl)
    const mid = Math.floor(inner.length / 2);
    const u0 = ring[mid].u;
    for (const r of ring) r.u -= u0;
    u -= u0;
    const rimR = outer[outer.length - 1];
    ring.push({ x: inner[inner.length - 1][0], y: inner[inner.length - 1][1], nx: 0, ny: 1, u, part: 1 });
    ring.push({ x: rimR[0], y: rimR[1], nx: 0, ny: 1, u: u + prof.th, part: 1 });
    u += prof.th;
    for (let i = outer.length - 1; i >= 0; i--) {
      if (i < outer.length - 1) u += Math.hypot(outer[i][0] - outer[i + 1][0], outer[i][1] - outer[i + 1][1]);
      ring.push({ x: outer[i][0], y: outer[i][1], nx: -nIn[i][0], ny: -nIn[i][1], u, part: 1 });
    }
    ring.push({ x: outer[0][0], y: outer[0][1], nx: 0, ny: 1, u, part: 1 });
    ring.push({ x: inner[0][0], y: inner[0][1], nx: 0, ny: 1, u: u + prof.th, part: 1 });
    ringCache2.set(key, ring);
    return ring;
  };
  const nInner = profileRing(prof, 0, arcN, curlN).pts.length;

  // Junction carving: drop triangles of this track that lie inside the other
  // track's hollow, so a split pipe is a real opening, not two pipes crossing.
  const carve = (junctions ?? []).map((j) => ({ ...j, proj: new TrackProjector(j.other) }));
  const cP = new Vector3(), cT = new Vector3(), cU = new Vector3(), cR = new Vector3();
  const carved = (ax: number, ay: number, az: number, s: number) => {
    for (const c of carve) {
      if (s < c.s0 || s > c.s1) continue;
      // (v25: from where the last point landed, as the points come in order along the gutter;
      // the whole-gutter search only when that misses. It ran for every point and made loading slow)
      // (v26.1: and always from inside the other gutter's own part of the junction, the part the
      // ball's physics opens up (ball.ts, sdfAndNormal). From wherever the last point had landed,
      // the search could settle on another stretch of a winding tube 160 m away, decide this
      // point wasn't in its hollow and leave the wall standing across the opening: the ball,
      // riding up out of a riser into the gutter above, rolled half inside the floor. Founder: "only
      // the top third of the ball was showing")
      const lo = Math.max(0.3, c.o0 ?? 0), hi = Math.min(c.other.length - 0.3, c.o1 ?? c.other.length);
      c.proj.reset(Math.max(lo, Math.min(hi, c.proj.s)));
      c.proj.project(ax, ay, az);
      if (Math.abs(c.proj.along) > 1.5) { c.proj.relocate(ax, ay, az); c.proj.project(ax, ay, az); }
      if (Math.abs(c.proj.along) > 1.5 || c.proj.s < lo || c.proj.s > hi) continue;
      // ((v26.1) where two stretches merely run through each other: the hollow you can see)
      if ((c.overlap ? c.other.visibleDepthLocal(c.proj.s, c.proj.x, c.proj.y) : c.other.channelDepthLocal(c.proj.s, c.proj.x, c.proj.y)) > 0.03) return true;
      if (c.overlap) continue;
      // a tube split: the shared hollow above the rising divider (no fin hanging from the roof)
      track.frameAtS(s, cP, cT, cU, cR);
      const lx = (ax - cP.x) * cR.x + (ay - cP.y) * cR.y + (az - cP.z) * cR.z, ly = (ax - cP.x) * cU.x + (ay - cP.y) * cU.y + (az - cP.z) * cU.z;
      const f = splitFill(track, s, c.other, c.proj.s, lx, ly);
      if (f && f.d > 0.05) return true;
    }
    return false;
  };

  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], fxuvs: number[] = [], fxmodes: number[] = [], fxjs: number[] = [];
  // (v25.2) how much of the shared junction glow (fractal.ts, fxJunction): all of it where this
  // gutter meets another, fading out over 70 m either side
  // ((v25.3) and at every pipe's mouth, where the open gutter's look turns into the pipe's
  // projection, the rim lights end and the pipe's own show begins: over 45 m either side)
  const mouths: number[] = [];
  for (let i = 1; i < track.n; i++) if ((track.tubeK[i - 1] < 0.5) !== (track.tubeK[i] < 0.5) && !track.gap[i]) mouths.push(i * track.ds);
  const jAt = (s: number) => {
    let j = 0;
    // ((v26.1) and, fading out over 30 m, where two stretches run through each other)
    for (const c of carve) { const d = s < c.s0 ? c.s0 - s : s > c.s1 ? s - c.s1 : 0; const u = Math.max(0, 1 - d / (c.overlap ? 30 : 70)); j = Math.max(j, u * u * (3 - 2 * u)); }
    for (const m of mouths) { const u = Math.max(0, 1 - Math.abs(s - m) / 45); j = Math.max(j, u * u * (3 - 2 * u)); }
    return j;
  };
  const shellPositions: number[] = [], shellNormals: number[] = [], shellUvs: number[] = [], shellIdx: number[] = [];
  const M = ringFor(0).length;
  // (v25) WHERE TWO GUTTERS MEET, a clean cut: a triangle of this gutter's lining that's
  // partly inside the other tube's hollow is cut along where it enters it (the crossing found
  // on each edge by halving), not dropped or kept whole. The cut edge used to be a sawtooth of
  // whole triangles, a ragged band of the other tube's colour. Founder: "big panels of colors".
  const innerAttrs: [number[], number][] = [[positions, 3], [normals, 3], [uvs, 2], [fxuvs, 2], [fxmodes, 4], [fxjs, 1]];
  const shellAttrs: [number[], number][] = [[shellPositions, 3], [shellNormals, 3], [shellUvs, 2]];
  const seen = new Map<number[], Map<number, boolean>>();
  const clipTri = (attrs: [number[], number][], out: number[], a: number, b: number, c: number, s: number) => {
    const pos = attrs[0][0], vs = [a, b, c];
    let memo = seen.get(pos); if (!memo) seen.set(pos, (memo = new Map()));
    // (each corner once: it's shared by up to six triangles)
    const inside = vs.map((v) => { let r = memo!.get(v); if (r === undefined) memo!.set(v, (r = carved(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], s))); return r; });
    if (!inside[0] && !inside[1] && !inside[2]) { out.push(a, b, c); return; }
    if (inside[0] && inside[1] && inside[2]) return;
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const p = vs[k], q = vs[(k + 1) % 3], ip = inside[k], iq = inside[(k + 1) % 3];
      if (!ip) poly.push(p);
      if (ip === iq) continue;
      let lo = 0, hi = 1;
      for (let it = 0; it < 7; it++) {
        const m = (lo + hi) / 2;
        const x = pos[p * 3] + (pos[q * 3] - pos[p * 3]) * m, y = pos[p * 3 + 1] + (pos[q * 3 + 1] - pos[p * 3 + 1]) * m, z = pos[p * 3 + 2] + (pos[q * 3 + 2] - pos[p * 3 + 2]) * m;
        if (carved(x, y, z, s) === ip) lo = m; else hi = m;
      }
      const t = (lo + hi) / 2, nv = pos.length / 3;
      for (const [arr, w] of attrs) for (let j = 0; j < w; j++) arr.push(arr[p * w + j] + (arr[q * w + j] - arr[p * w + j]) * t);
      poly.push(nv);
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0], poly[k], poly[k + 1]);
  };
  let runStart = -1;
  // (v26.1) A CASTING, NOT A SKETCH: the rows of the lining follow the gutter closely enough that
  // the surface you see is the surface the ball rolls on, to 2 cm. Rows are `step` samples apart
  // (3 m in the colony's long tubes) only while the gutter runs straight; where it bends (the
  // bottom of a dip, a crest, a turn) they close up, down to every sample. A straight row-to-row
  // panel across a 3 m dip stood up to a quarter of a metre above the floor the ball was rolling
  // on, and the ball rolled through it. Founder: "the ball cannot sink below the floor".
  const TOL = 0.02, Wt = prof.a + prof.rc, probe = [[0, 0], [-Wt, prof.H], [Wt, prof.H], [0, prof.H + Wt]];
  const bP = new Vector3(), bT = new Vector3(), bU = new Vector3(), bR = new Vector3();
  const at = (i: number, k: number, out: number[]) => {
    track.sample(i, bP, bT, bU, bR);
    const [x, y] = probe[k];
    out[0] = bP.x + bR.x * x + bU.x * y; out[1] = bP.y + bR.y * x + bU.y * y; out[2] = bP.z + bR.z * x + bU.z * y;
  };
  const qa = [0, 0, 0], qb = [0, 0, 0], qk = [0, 0, 0];
  const bends = (i: number, j: number) => {
    for (let k = 0; k < probe.length; k++) {
      if (k === 3 && track.tubeK[i] < 0.5 && track.tubeK[j] < 0.5) continue; // (no roof to follow)
      at(i, k, qa); at(j, k, qb);
      for (let m = i + 1; m < j; m++) {
        const f = (m - i) / (j - i);
        at(m, k, qk);
        if (Math.hypot(qa[0] + (qb[0] - qa[0]) * f - qk[0], qa[1] + (qb[1] - qa[1]) * f - qk[1], qa[2] + (qb[2] - qa[2]) * f - qk[2]) > TOL) return true;
      }
    }
    return false;
  };
  const rowsOf = (from: number, to: number, step: number) => {
    const out = [from];
    for (let i = from; i < to;) {
      let j = Math.min(to, i + step);
      while (j > i + 1 && bends(i, j)) j--;
      out.push(j); i = j;
    }
    return out;
  };
  const emitRun = (from: number, to: number, step: number, withShell = true) => {
    const baseS = positions.length / 3;
    const baseO = shellPositions.length / 3;
    let rows = 0;
    const rowS: number[] = [];
    for (const i of rowsOf(from, to, step)) {
      track.sample(i, P, T, U, R);
      const s = i * track.ds;
      const ring = ringFor(track.tubeK[i], track.wallL[i], track.wallR[i], track.widen[i]);
      rowS.push(s);
      for (let k = 0; k < M; k++) {
        const r = ring[k];
        const wx = P.x + R.x * r.x + U.x * r.y, wy = P.y + R.y * r.x + U.y * r.y, wz = P.z + R.z * r.x + U.z * r.y;
        const nx = R.x * r.nx + U.x * r.ny, ny = R.y * r.nx + U.y * r.ny, nz = R.z * r.nx + U.z * r.ny;
        if (r.part === 0) {
          positions.push(wx, wy, wz); normals.push(nx, ny, nz); uvs.push((r.u + 24) / TILE, s / TILE); fxuvs.push(r.u, s);
          fxmodes.push(track.fxMode[i * 3], track.fxMode[i * 3 + 1], track.fxMode[i * 3 + 2], track.tubeK[i]);
          fxjs.push(jAt(s));
        } else if (withShell) {
          shellPositions.push(wx, wy, wz); shellNormals.push(nx, ny, nz); shellUvs.push((r.u + 24) / TILE, s / TILE);
        }
      }
      rows++;
    }
    const nShell = M - nInner;
    for (let rI = 0; rI < rows - 1; rI++) {
      const sRow = (rowS[rI] + rowS[rI + 1]) / 2;
      const inCarve = carve.some((c) => sRow >= c.s0 - 1 && sRow <= c.s1 + 1);
      for (let k = 0; k < nInner - 1; k++) {
        const a = baseS + rI * nInner + k, b = a + 1, c = a + nInner, d = c + 1;
        if (!inCarve) indices.push(a, b, c, b, d, c);
        else { clipTri(innerAttrs, indices, a, b, c, sRow); clipTri(innerAttrs, indices, b, d, c, sRow); }
      }
      for (let k = 0; withShell && k < nShell - 1; k++) {
        const a = baseO + rI * nShell + k, b = a + 1, c = a + nShell, d = c + 1;
        if (!inCarve) shellIdx.push(a, b, c, b, d, c);
        else { clipTri(shellAttrs, shellIdx, a, b, c, sRow); clipTri(shellAttrs, shellIdx, b, d, c, sRow); }
      }
    }
  };
  for (let i = 0; i < track.n; i++) {
    const isGap = track.gap[i] === 1;
    if (!isGap && runStart < 0) runStart = i;
    if ((isGap || i === track.n - 1) && runStart >= 0) {
      const end = isGap ? i - 1 : i;
      // finer rows where the walls are curling or a junction is carved
      let a = runStart;
      while (a < end) {
        const fine = (track.tubeK[a] > 0 && track.tubeK[a] < 1) || carve.some((c) => a * track.ds >= c.s0 - 2 && a * track.ds <= c.s1 + 2);
        let b = a;
        while (b < end) {
          const f2 = (track.tubeK[b] > 0 && track.tubeK[b] < 1) || carve.some((c) => b * track.ds >= c.s0 - 2 && b * track.ds <= c.s1 + 2);
          if (f2 !== fine) break;
          b++;
        }
        const st = fine ? 1 : colony ? 6 : 2, to = b;
        // (a colony tube's outside only shows near where it meets another gutter, round its
        // sinkhole and where it opens up into an open gutter)
        const sA = a * track.ds;
        const shell = !colony || fine || sA < track.holeLen + 80 || track.tubeK[a] < 0.99 || track.tubeK[to] < 0.99 || carve.some((c) => sA >= c.s0 - 60 && sA <= c.s1 + 60);
        emitRun(a, to, st, shell);
        a = to;
      }
      runStart = -1;
    }
  }

  // (a colony tube runs for kilometres: in ~300 m pieces, so only the ones in view are drawn)
  const pieces = (idx: number[], sOfVertex: (v: number) => number, attrs: [number[], number][]) => {
    if (!colony) return [{ idx, attrs }];
    const byChunk = new Map<number, number[]>();
    for (let i = 0; i < idx.length; i += 3) { const c = Math.floor(sOfVertex(idx[i]) / 300); (byChunk.get(c) ?? byChunk.set(c, []).get(c)!).push(idx[i], idx[i + 1], idx[i + 2]); }
    return [...byChunk.values()].map((ix) => {
      let lo = Infinity, hi = -1;
      for (const v of ix) { if (v < lo) lo = v; if (v > hi) hi = v; }
      return { idx: ix.map((v) => v - lo), attrs: attrs.map(([a, w]) => [a.slice(lo * w, (hi + 1) * w), w] as [number[], number]) };
    });
  };
  for (const pc of pieces(indices, (v) => fxuvs[v * 2 + 1], [[positions, 3], [normals, 3], [uvs, 2], [fxuvs, 2], [fxmodes, 4], [fxjs, 1]])) {
    const geo = new BufferGeometry();
    ['position', 'normal', 'uv', 'fxuv', 'fxmode', 'fxj'].forEach((nm, k) => geo.setAttribute(nm, new BufferAttribute(new Float32Array(pc.attrs[k][0]), pc.attrs[k][1])));
    geo.setIndex(pc.idx);
    geo.computeTangents?.();
    const surf = new Mesh(geo, surfaceMat);
    surf.receiveShadow = true;
    surf.name = 'gutterSurface';
    g.add(surf);
  }
  // Animated fractal glow layer (see fractal.ts). (v21) A pitfall's lower route is a
  // "black hole" tube: the world's pattern in deep violet and electric cyan (a level
  // further down, hot magenta), streaming fast
  const worldTheme = FRACTAL_THEMES[mat.id] ?? FRACTAL_THEMES.wood;
  const depth = lowerLevel(track);
  // (v23) each level its own black-hole palette, deeper is hotter; a riser, the way back up, glows gold
  const gk = track.layout.guide?.kind;
  const pal: [number, number] = gk === 'riser' ? [0xffb42a, 0x7dff6a] : depth >= 3 ? [0xff2f7a, 0xff8a2a] : depth === 2 ? [0xd23cff, 0x5a3cff] : [0x9a5cff, 0x18e0ff];
  const theme = depth ? { ...worldTheme, a: pal[0], b: pal[1], strength: worldTheme.strength * 1.5 + 0.35, flow: gk === 'riser' ? 1.1 : 1.7, psy: 0.06, edge: 0.5 } : worldTheme;
  const centerU = 0;
  const fx: FractalUniforms = { uFxTime: { value: 0 }, uFxIntensity: { value: 0.5 }, uFxSpeed: { value: 0 }, uFxTravel: { value: 0 }, uFxBallDark: { value: 0 }, uFxPhase: { value: 0 }, uFxTwistPh: { value: 0 }, uFxNow: { value: [0, 0] } };
  const closed = ringFor(1).filter((r) => r.part === 0);
  applyFractal(surfaceMat, theme, centerU, fx, closed[closed.length - 1].u - closed[0].u, worldTheme);
  g.userData.fx = fx;
  g.userData.fxStrength = theme.strength;

  const shellPieces = pieces(shellIdx, (v) => shellUvs[v * 2 + 1] * TILE, [[shellPositions, 3], [shellNormals, 3], [shellUvs, 2]]);
  const shellColor = new Color(vis.tint).multiplyScalar(vis.surface === 'wood' ? 0.62 : 0.8);
  // (a colony tube's outside only shows where tubes meet: a dark glass in the coupler's glow (the
  // world's colours, as fractal.ts fxJunction), not the world's planks)
  const shellMat = colony
    ? new MeshStandardMaterial({ color: 0x07040d, emissive: worldTheme.a, emissiveIntensity: 0.18, roughness: 0.55, metalness: 0.3, side: DoubleSide })
    : new MeshStandardMaterial({
      color: vis.surface === 'glass' ? 0xbfe8f0 : shellColor, map: vis.surface === 'glass' ? null : maps.map, roughness: Math.min(1, vis.roughness + 0.2), metalness: vis.metalness,
      transparent: !!vis.transparent, opacity: vis.surface === 'glass' ? 0.25 : (vis.opacity ?? 1), side: DoubleSide,
      alphaTest: maps.alphaMap ? 0.5 : 0, depthWrite: vis.surface !== 'glass',
    });
  if (maps.alphaMap && !colony) shellMat.alphaMap = maps.alphaMap;
  if (zBack) { shellMat.polygonOffset = true; shellMat.polygonOffsetFactor = zBack; shellMat.polygonOffsetUnits = zBack * 2; }
  for (const pc of shellPieces) {
    if (!pc.idx.length) continue;
    const shellGeo = new BufferGeometry();
    ['position', 'normal', 'uv'].forEach((nm, k) => shellGeo.setAttribute(nm, new BufferAttribute(new Float32Array(pc.attrs[k][0]), pc.attrs[k][1])));
    shellGeo.setIndex(pc.idx);
    const shell = new Mesh(shellGeo, shellMat);
    shell.name = 'gutterShell';
    shell.castShadow = vis.surface !== 'glass' && !colony;
    shell.receiveShadow = true;
    g.add(shell);
  }

  // ---- Tube splits: the shared roof over the rising divider, and the divider's top ----
  { const real = carve.filter((c) => !c.overlap), sp = buildSplitRoofs(track, real.map((c) => c.other).filter((o) => !allTracks || allTracks.indexOf(track) < allTracks.indexOf(o)), real, shellMat); if (sp) g.add(sp); }

  // ---- Liquid surface (water world) ----
  // (v25) no water in the colony's tubes: a sheet of it lying across a plunge, a climb or the
  // mouth of another tube was one of the "big panels"
  if (mat.medium === 'water' && !colony) { const lq = buildLiquid(track, mat); g.add(lq); g.userData.water = lq.userData.water; }

  // ---- Ribs arching over the gutter: they stream past and sell the speed ----
  g.add(buildRibs(track, mat, theme));

  // ---- (v21) Pitfalls: a glowing rim round each sinkhole, and rings down the plunge ----
  { const pr = buildSinkholes(track); if (pr) g.add(mergeByMaterial(pr)); }
  if (depth && gk !== 'riser') { const dr = buildDiveRings(track, depth); if (dr) g.add(mergeByMaterial(dr)); }

  // ---- (v21) Neon rim lines along the wall tops: the edge the ball can't rise past ----
  { const rim = buildRimLights(track, theme); if (rim) { g.add(rim); g.userData.rim = (rim.material as ShaderMaterial).uniforms; } }

  // ---- Supports / trestles ---- ((v23) not under the colony's tubes: they run through the ground)
  if (!colony) g.add(buildSupports(track, mat, groundHeight, allTracks ?? [track]));

  // ---- Tunnel roofs (covered bridges) ----
  g.add(buildRoofs(track, mat));

  // ---- Obstacles ----
  g.add(buildObstacles(track, mat));
  if (track.pads.length) g.add(buildPads(track));
  { const net = buildNet(track, mat); if (net) g.add(net); }
  // ---- Chain-lift strips ----
  const chain = buildLiftChains(track);
  if (chain) { g.add(chain); g.userData.chain = chain.material; }

  // ---- Start & finish arches ----
  if (track.layout.guide) {
    // (v23) a level of the colony: no start arch (it starts at a sinkhole), but its own finish
    if (track.layout.finishLine) g.add(buildArch(track, track.length - 62, 'FINISH', mat));
  } else if (!isBranch || track.layout.finishLine) {
    g.add(buildArch(track, isBranch ? 2 : 3, isBranch ? track.layout.name.toUpperCase() : 'START', mat));
    g.add(buildArch(track, track.length - 62, 'FINISH', mat));
    for (const sg of track.layout.signs ?? []) { const st = track.segmentStarts.find((x) => x.label === sg.at); if (st) g.add(buildArch(track, st.s + sg.s, sg.text, mat)); }
    for (let c = 1; c < track.checkpoints.length; c++) if (track.tubeAt(track.checkpoints[c]) === 0) g.add(buildCheckpointPosts(track, track.checkpoints[c]));
  } else if (!track.layout.follow) {
    // (a pitfall's lower route gets no arch: its start is right under the break, and the
    // hint names it as you drop in)
    g.add(buildArch(track, 2, track.layout.name.toUpperCase(), mat));
  }
  return g;
}

export const RIB_SPACING = 7;

function buildRibs(track: Track, mat: MaterialProfile, theme: { a: number }) {
  const prof = track.profile;
  const geo = new TorusGeometry(1, 0.05, 6, 28, Math.PI);
  const m = new MeshStandardMaterial({
    color: mat.visual.surface === 'wood' ? 0x7a5230 : new Color(mat.visual.tint).multiplyScalar(0.7),
    emissive: new Color(theme.a), emissiveIntensity: 0.55, roughness: 0.6, metalness: mat.visual.metalness,
  });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const mats: Matrix4[] = [];
  const archH = 2.6;
  for (let s = 20; s < track.length - 70; s += RIB_SPACING) {
    const i = Math.round(s / track.ds);
    if (track.gap[i] || track.tunnel[i] || track.openSky[i] || track.tubeK[i] > 0) continue; // keep fork zones and tubes clear
    // (no arches over built-up corners or designed bowls; v21: the wide open gutter
    // itself does get them again, as wide as it is)
    if (Math.max(track.wallL[i], track.wallR[i]) > prof.H + 0.4 || track.widen[i] > track.openWidenAt(i) + 0.02) continue;
    track.sample(i, P, T, U, R);
    if (U.y < 0.45) continue; // keep loops open
    // torus lies in its XY plane: x across (R), y up (U), scaled into a flat arch
    const basis = new Matrix4().makeBasis(R, U, T.clone().negate());
    basis.scale(new Vector3(halfWidth(track.profileAt(s)) + prof.th * 0.5, archH, 1));
    basis.setPosition(P.clone().addScaledVector(U, prof.H + prof.th));
    mats.push(basis);
  }
  const inst = new InstancedMesh(geo, m, mats.length);
  mats.forEach((x, k) => inst.setMatrixAt(k, x));
  inst.instanceMatrix.needsUpdate = true;
  inst.name = 'ribs';
  return inst;
}

function buildLiquid(track: Track, mat: MaterialProfile) {
  const depth = mat.mediumParams?.depth ?? 1.2;
  const pos: number[] = [], uv: number[] = [], tan: number[] = [], nrm: number[] = [], idx: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  let row = 0;
  for (let i = 0; i < track.n; i += 2) {
    // (v25) none over a sinkhole: falling in, you saw the course's water as a flat panel overhead
    if (track.gap[i] || track.pitsAt.some((p) => i * track.ds > p.s0 - 6 && i * track.ds < p.s0 + p.len + 6)) { row = -1; continue; }
    track.sample(i, P, T, U, R);
    // half-width of the water surface at this depth (inside the fillet; wider in bowls)
    const prof = track.profileAt(i * track.ds);
    const W = depth >= prof.rc ? prof.a + prof.rc : prof.a + Math.sqrt(prof.rc * prof.rc - (prof.rc - depth) ** 2);
    for (const side of [-1, 1]) {
      pos.push(P.x + R.x * W * side + U.x * depth, P.y + R.y * W * side + U.y * depth, P.z + R.z * W * side + U.z * depth);
      uv.push(side < 0 ? 0 : 1, i * track.ds);
      tan.push(T.x, T.y, T.z);
      nrm.push(U.x, U.y, U.z);
    }
    const base = pos.length / 3 - 2;
    if (row > 0) idx.push(base - 2, base, base - 1, base - 1, base, base + 1);
    row = row < 0 ? 1 : row + 1;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('aTan', new BufferAttribute(new Float32Array(tan), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setIndex(idx);
  const sky = SKY_THEMES[mat.id] ?? SKY_THEMES.water;
  const sunDir = new Vector3().setFromSphericalCoords(1, (90 - mat.visual.sky.elevation) * Math.PI / 180, mat.visual.sky.azimuth * Math.PI / 180);
  const water = new Color(mat.visual.water ?? 0x3fb7c9);
  const m = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, fog: true,
    uniforms: {
      ...UniformsLib.fog,
      uTime: { value: 0 },
      uDeep: { value: water.clone().multiplyScalar(0.35).lerp(new Color(0x05304a), 0.4) },
      uShallow: { value: water.clone().lerp(new Color(0x9ff5e6), 0.35) },
      uZenith: { value: new Color(sky.zenith) },
      uHorizon: { value: new Color(sky.horizon ?? mat.visual.fog) },
      uSun: { value: sunDir },
      uSunCol: { value: new Color(sky.sunColor) },
      uWidth: { value: 6 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aTan;
      varying vec2 vUv; varying vec3 vN; varying vec3 vT; varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vT = normalize(mat3(modelMatrix) * aTan);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uWidth;
      uniform vec3 uDeep, uShallow, uZenith, uHorizon, uSun, uSunCol;
      varying vec2 vUv; varying vec3 vN; varying vec3 vT; varying vec3 vW;
      #include <fog_pars_fragment>
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      // wave height: a few travelling wave trains flowing downstream, plus fine ripples
      float H(vec2 q) {
        float t = uTime;
        float h = 0.0;
        h += 0.10 * sin(q.y * 0.55 - t * 3.2 + sin(q.x * 0.9) * 1.5);
        h += 0.06 * sin(q.y * 1.3 + q.x * 0.7 - t * 4.1);
        h += 0.05 * sin(q.y * 0.9 - q.x * 1.1 - t * 2.7);
        h += 0.045 * (vn(q * vec2(1.6, 0.7) - vec2(0.0, t * 2.4)) - 0.5);
        h += 0.02 * (vn(q * vec2(4.0, 2.2) - vec2(t * 0.3, t * 5.0)) - 0.5);
        return h;
      }
      void main() {
        vec2 q = vec2((vUv.x - 0.5) * 2.0 * uWidth, vUv.y);   // metres: across, along
        float e = 0.08;
        float hx = (H(q + vec2(e, 0.0)) - H(q - vec2(e, 0.0))) / (2.0 * e);
        float hy = (H(q + vec2(0.0, e)) - H(q - vec2(0.0, e))) / (2.0 * e);
        vec3 N0 = normalize(vN), T = normalize(vT), Rr = normalize(cross(T, N0));
        vec3 N = normalize(N0 - Rr * hx * 2.2 - T * hy * 2.2);
        vec3 V = normalize(cameraPosition - vW);
        if (dot(N, V) < 0.0) N = -N;
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
        vec3 Rf = reflect(-V, N);
        vec3 skyC = mix(uHorizon, uZenith, pow(clamp(Rf.y, 0.0, 1.0), 0.4));
        float spec = pow(max(dot(Rf, normalize(uSun)), 0.0), 260.0) * 6.0 + pow(max(dot(Rf, normalize(uSun)), 0.0), 30.0) * 0.25;
        // body: shallow and bright at the banks, deep in the middle; caustic shimmer
        float across = abs(vUv.x - 0.5) * 2.0;
        vec3 body = mix(uDeep, uShallow, smoothstep(0.35, 1.0, across));
        float caus = pow(vn(q * 1.7 + vec2(0.0, -uTime * 1.5)) * vn(q * 2.3 + vec2(uTime * 0.4, -uTime * 2.0)), 2.0);
        body += uShallow * caus * 0.6;
        vec3 col = mix(body, skyC, fres) + uSunCol * spec;
        // foam: along the banks and on the crests, churned by the flow
        float hh = H(q);
        float fn = vn(q * vec2(2.5, 1.2) - vec2(0.0, uTime * 3.0));
        float foam = smoothstep(0.82, 0.98, across + fn * 0.12) + smoothstep(0.12, 0.2, hh + fn * 0.06) * 0.6;
        col = mix(col, vec3(0.95, 0.98, 1.0), clamp(foam, 0.0, 1.0) * 0.85);
        float alpha = clamp(0.62 + fres * 0.35 + foam * 0.3, 0.0, 0.95);
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
      }`,
  });
  const mesh = new Mesh(geo, m);
  mesh.name = 'liquid';
  mesh.renderOrder = 2;
  mesh.userData.water = m;
  return mesh;
}

/**
 * Is the vertical column at (x, z) from yLow up to yHigh free of every gutter
 * (so a support leg there doesn't stab through a pipe or gutter below it)?
 */
function makeColumnTest(tracks: Track[]) {
  const cell = 12;
  const grid = new Map<string, Array<[Track, number]>>();
  for (const t of tracks) for (let i = 0; i < t.n; i += 2) {
    const k = `${Math.floor(t.P[i * 3] / cell)},${Math.floor(t.P[i * 3 + 2] / cell)}`;
    let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push([t, i]);
  }
  return (self: Track, sSelf: number, x: number, z: number, yLow: number, yHigh: number) => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const l = grid.get(`${cx + dx},${cz + dz}`);
      if (!l) continue;
      for (const [t, i] of l) {
        if (t === self && Math.abs(i * t.ds - sSelf) < 25) continue;
        // the gutter's body is centred half-way up its walls along its own "up"
        // (off to one side of the floor line when it's banked)
        const top = t.tubeK[i] > 0 ? t.profile.H + t.profile.a + t.profile.rc : t.profile.H;
        const hU = top / 2;
        const cxw = t.P[i * 3] + t.U[i * 3] * hU, cyw = t.P[i * 3 + 1] + t.U[i * 3 + 1] * hU, czw = t.P[i * 3 + 2] + t.U[i * 3 + 2] * hU;
        const rad = Math.max(t.profile.a + t.profile.rc, hU) + 1.5;
        if (Math.hypot(cxw - x, czw - z) < rad && cyw + rad > yLow && cyw - rad < yHigh) return false;
      }
    }
    return true;
  };
}

// (one column test for the whole course, shared by every gutter's supports, the colony's tubes too)
const columnTests = new WeakMap<Track[], ReturnType<typeof makeColumnTest>>();
function buildSupports(track: Track, mat: MaterialProfile, groundHeight: (x: number, z: number) => number, allTracks: Track[]) {
  let colFree = columnTests.get(allTracks);
  // ((v25) levels too: on Water they hang in open water, and the legs went straight through them)
  if (!colFree) { colFree = makeColumnTest(allTracks); columnTests.set(allTracks, colFree); }
  const g = new Group();
  const legGeo = mat.visual.surface === 'wood' ? new BoxGeometry(0.35, 1, 0.35) : new CylinderGeometry(0.35, 0.45, 1, 10);
  const color = mat.visual.surface === 'wood' ? 0x6a4a2c : mat.visual.surface === 'glass' ? 0xdfe8ea : new Color(mat.visual.tint).multiplyScalar(0.55).getHex();
  const legMat = new MeshStandardMaterial({ color, roughness: 0.8, metalness: mat.visual.metalness * 0.6 });
  const spacing = 9;
  const count = Math.ceil(track.length / spacing) * 2;
  const legs = new InstancedMesh(legGeo, legMat, count);
  const crossGeo = new BoxGeometry(1, 0.3, 0.3);
  const cross = new InstancedMesh(crossGeo, legMat, Math.ceil(track.length / spacing) * 3);
  let li = 0, ci = 0;
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const m4 = new Matrix4(), q = new Quaternion(), sc = new Vector3(), pos = new Vector3();
  for (let s = 10; s < track.length; s += spacing) {
    const i = Math.round(s / track.ds);
    if (track.gap[i]) continue;
    const W = halfWidth(track.profileAt(s)) + track.profile.th * 0.5;
    track.sample(i, P, T, U, R);
    if (U.y < 0.6) continue; // no legs under loops / steep banks — those are self-supporting
    const bottom = P.clone().addScaledVector(U, -track.profile.th);
    for (const side of [-1, 1]) {
      if (U.y < 0.93) break; // banked: legs would pierce the walls; the beam is supported by the centre post
      const top = bottom.clone().addScaledVector(R, side * (W - 0.6));
      const gy = groundHeight(top.x, top.z);
      const h = top.y - gy;
      if (h < 0.5 || h > 400) continue;
      if (!colFree(track, s, top.x, top.z, gy, top.y - 0.5)) continue;
      pos.set(top.x, gy + h / 2, top.z);
      q.identity();
      sc.set(1, h, 1);
      m4.compose(pos, q, sc);
      if (li < count) legs.setMatrixAt(li++, m4);
    }
    if (U.y < 0.93) {
      // banked section: one central post under the keel
      const gy = groundHeight(bottom.x, bottom.z);
      const h = bottom.y - gy;
      if (h > 0.5 && h < 400 && li < count && colFree(track, s, bottom.x, bottom.z, gy, bottom.y - 0.5)) {
        pos.set(bottom.x, gy + h / 2, bottom.z); q.identity(); sc.set(1.3, h, 1.3);
        m4.compose(pos, q, sc); legs.setMatrixAt(li++, m4);
      }
    }
    // cross beam under the gutter, aligned with the gutter's own frame
    const basis = new Matrix4().makeBasis(R, U, T.clone().negate());
    q.setFromRotationMatrix(basis);
    sc.set(W * 2 + 0.4, 1, 1);
    m4.compose(bottom.clone().addScaledVector(U, -0.2), q, sc);
    if (ci < cross.count) cross.setMatrixAt(ci++, m4);
    // horizontal braces between the legs every 12 m of height
    if (U.y > 0.93) {
      const gyc = groundHeight(P.x, P.z);
      const yawQ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(-R.z, R.x));
      for (let hh = 10; hh < P.y - gyc - 4; hh += 12) {
        if (ci >= cross.count) break;
        if (!colFree(track, s, P.x, P.z, P.y - hh - 1, P.y - hh + 1)) continue;
        m4.compose(new Vector3(P.x, P.y - hh, P.z), yawQ, sc);
        cross.setMatrixAt(ci++, m4);
      }
    }
  }
  legs.count = li; cross.count = ci;
  legs.castShadow = true;
  legs.instanceMatrix.needsUpdate = true; cross.instanceMatrix.needsUpdate = true;
  g.add(legs, cross);
  return g;
}

/**
 * COVERED TUNNELS (v21). Founder, 2026-12-04: the roof "doesn't feel arched.
 * Doesn't feel like an archway above your head. It just feels like a
 * blackness." (It was a flat plank ceiling that the sun never reached, and it
 * was still the width of the old, narrower gutter.)
 *
 * Now the roof is a vault: an elliptical arch from the top of one wall to the
 * other, about half the gutter's width high, planked along its length. Curved
 * timber ribs cross it every few metres (they stream past overhead, so you feel
 * the speed), and a warm strip of light runs along the crown with lanterns on
 * the ribs. The planks carry their own soft glow so the vault is never a black
 * slab, whatever the sun is doing. Outside, a pitched shingle roof on posts.
 * The ball never reaches any of it: the lid holds it under the rim (v21).
 */
/**
 * NEON RIM LINES (v21). A thin band of light along the top of each wall of the
 * open gutter, in the world's own glow colour, with pulses of light streaming
 * past: the holographic edge of the course. It's also the rule made visible:
 * the top of the ball never rises above this line. Fades out into the pipes.
 * The bloom makes it glow. `uniforms`: uTime, uFlow (FLOW turns it hot pink).
 */
function buildRimLights(track: Track, theme: { a: number }): Mesh | null {
  const pos: number[] = [], sArr: number[] = [], fade: number[] = [], idx: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const prev: [number, number] = [-1, -1];
  for (let i = 0; i < track.n; i += 2) {
    const tk = track.tubeK[i];
    if (tk > 0.35 || track.gap[i] || track.tunnel[i]) { prev[0] = prev[1] = -1; continue; }
    track.sample(i, P, T, U, R);
    const s = i * track.ds, p = track.profileAt(s), W = p.a + p.rc - 0.03;
    const f = 1 - tk / 0.35;
    for (const [k, side] of [[0, -1], [1, 1]] as const) {
      const top = side < 0 ? track.wallL[i] : track.wallR[i];
      const b = pos.length / 3;
      for (const y of [top - 0.32, top + 0.02]) {
        pos.push(P.x + R.x * side * W + U.x * y, P.y + R.y * side * W + U.y * y, P.z + R.z * side * W + U.z * y);
        sArr.push(s); fade.push(f);
      }
      if (prev[k] >= 0) idx.push(prev[k], b, prev[k] + 1, prev[k] + 1, b, b + 1);
      prev[k] = b;
    }
  }
  if (!idx.length) return null;
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('aS', new BufferAttribute(new Float32Array(sArr), 1));
  geo.setAttribute('aFade', new BufferAttribute(new Float32Array(fade), 1));
  geo.setIndex(idx);
  const m = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uFlow: { value: 0 }, uColor: { value: new Color(theme.a).lerp(new Color(0xffffff), 0.15) }, uFlowColor: { value: new Color(0xff4fd8) } },
    vertexShader: `attribute float aS; attribute float aFade; varying float vS; varying float vFade; varying float vDist;
      void main(){ vS = aS; vFade = aFade; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDist = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform float uFlow; uniform vec3 uColor; uniform vec3 uFlowColor; varying float vS; varying float vFade; varying float vDist;
      void main(){
        float ph = vS * 0.045 + uTime * (1.2 + 2.0 * uFlow);
        float pulse = pow(0.5 + 0.5 * sin(ph * 6.2832), 10.0);
        float far = clamp(1.0 - (vDist - 220.0) / 260.0, 0.0, 1.0) * clamp((vDist - 1.5) / 6.0, 0.0, 1.0);
        vec3 col = mix(uColor, uFlowColor, uFlow) * (0.9 + 2.2 * pulse);
        gl_FragColor = vec4(col * vFade * far * 1.35, 1.0);
      }`,
  });
  const mesh = new Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * PITFALL RINGS (v21). Where a pipe breaks off (a gap inside a closed tube: a
 * pit you jump, or drop through to the route below), a hot orange ring glows
 * round the broken edge you jump from, and a cyan ring round the mouth you're
 * aiming for. Bright enough to read at 250 km/h down a dark pipe.
 */
/** How many levels down a gutter is (0 for the main course and its branches). */
/** (v23) One draw call per material: a group of world-placed meshes (rings, rims, chevrons) merged. */
function mergeByMaterial(g: Group): Group {
  const by = new Map<Material, BufferGeometry[]>();
  for (const c of g.children) { const m = c as Mesh; if (!m.isMesh) continue; const mat = m.material as Material; (by.get(mat) ?? by.set(mat, []).get(mat)!).push(m.geometry.index ? m.geometry : m.geometry); }
  const out = new Group();
  for (const [mat, geos] of by) {
    const merged = geos.length > 1 ? mergeGeometries(geos.map((q) => (q.index ? q.toNonIndexed() : q)).map((q) => { for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') q.deleteAttribute(k); return q; })) : geos[0];
    if (merged) out.add(new Mesh(merged, mat));
    for (const q of geos) if (q !== merged) q.dispose();
  }
  return out;
}

function lowerLevel(track: Track) {
  const g = track.layout.guide;
  if (g) return g.kind === 'riser' ? Math.max(1, g.from) : g.level;
  let n = 0;
  for (let t: Track | undefined = track; t?.layout.follow; t = t.layout.follow.parent) n++;
  return n;
}

/**
 * (v21) A SINKHOLE, seen from above: a thick glowing violet rim along both edges of the
 * hole (it's as wide as the lower tube, so the floor beyond it and the walls are still
 * there to ride round it), closing in an arc at the far end where the tube's roof drops
 * below the floor, with a hot orange line inside it and a soft glow round it on the
 * floor. Violet chevrons on the floor point into it, and down inside it glowing arcs
 * follow the floor of the tube as it sags away (see buildDiveRings): you see the
 * indentation coming.
 */
function buildSinkholes(track: Track): Group | null {
  if (!track.pitsAt.length) return null;
  const g = new Group();
  const rimM = new MeshBasicMaterial({ color: new Color(0xa64cff).multiplyScalar(3), toneMapped: false });
  const hotM = new MeshBasicMaterial({ color: new Color(0xff7a1a).multiplyScalar(2.4), toneMapped: false });
  const glowM = new MeshBasicMaterial({ color: new Color(0x8a3cff).multiplyScalar(1.4), toneMapped: false, transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const hw = PIT.profile.a + PIT.profile.rc;
  const floorY = (s: number, x: number) => {
    const pf = track.profileAt(s), ax = Math.abs(x);
    if (ax <= pf.a) return 0;
    const d = Math.min(pf.rc, ax - pf.a);
    return pf.rc - Math.sqrt(pf.rc * pf.rc - d * d);
  };
  const at = (s: number, x: number, lift: number) => { track.frameAtS(s, P, T, U, R); return new Vector3().copy(P).addScaledVector(R, x).addScaledVector(U, floorY(s, x) + lift); };
  for (const p of track.pitsAt) {
    const s1 = p.s0 + p.len;
    // the outline: up the left edge, round the far end, back down the right edge
    const outline = (w: number, lift: number) => {
      const pts: Vector3[] = [];
      for (let s = p.s0 + 3; s < s1 - 6; s += 2) pts.push(at(s, -w, lift));
      for (let k = 0; k <= 16; k++) { const a = Math.PI * (k / 16); pts.push(at(s1 - 6 + Math.sin(a) * 6, -w * Math.cos(a), lift)); }
      for (let s = s1 - 6; s > p.s0 + 3; s -= 2) pts.push(at(s, w, lift));
      return new CatmullRomCurve3(pts, false);
    };
    g.add(new Mesh(new TubeGeometry(outline(hw + 0.45, 0.16), 240, 0.4, 8, false), rimM));
    g.add(new Mesh(new TubeGeometry(outline(hw - 0.2, 0.12), 240, 0.13, 6, false), hotM));
    // the glow on the floor round it: a ribbon either side, 2.2 m wide
    for (const side of [-1, 1]) {
      const pos: number[] = [], idx: number[] = [];
      let n = 0;
      for (let s = p.s0 - 6; s <= s1; s += 2) {
        const fade = Math.min(1, (s - (p.s0 - 6)) / 10);
        const a = at(s, side * (hw + 0.7), 0.06), b = at(s, side * (hw + 0.7 + 2.2 * fade), 0.06);
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
        if (n) idx.push(2 * n - 2, 2 * n - 1, 2 * n, 2 * n - 1, 2 * n + 1, 2 * n);
        n++;
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      geo.setIndex(idx);
      g.add(new Mesh(geo, glowM));
    }
    // chevrons on the floor pointing into it
    for (const d of [42, 30, 18]) {
      const pts = [at(p.s0 - d - 6, -hw * 0.8, 0.08), at(p.s0 - d, 0, 0.08), at(p.s0 - d - 6, hw * 0.8, 0.08)];
      g.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(pts, false, 'catmullrom', 0.05), 24, 0.28, 6, false), rimM));
    }
  }
  return g;
}

/**
 * (v21) Down the plunge into a lower route: glowing rings streaming past as you fall,
 * and in the sinkhole itself, glowing arcs across the floor of the tube as it sags away
 * under the gutter above (only the part below that gutter's floor: what you see through
 * the hole).
 */
function buildDiveRings(track: Track, depth: number): Group | null {
  const g = new Group();
  const m = new MeshBasicMaterial({ color: new Color(depth > 1 ? 0xff3a8a : 0x30e8ff).multiplyScalar(2.1), toneMapped: false });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const Q = new Vector3(), QT = new Vector3(), QU = new Vector3(), QR = new Vector3();
  // (the gutter above, and where along it each point of this tube is)
  const par = track.layout.follow?.parent ?? track.colonyUpper;
  if (!par) return null;
  const parS = (s: number) => (track.layout.follow ? track.layout.follow.s0 + s : par.sAtT(track.tAtS(s)));
  const end = Math.min(track.length - 120, PIT.dive + 30);
  for (let s = 6; s < end; s += s < track.holeLen ? 6 : 9) {
    track.frameAtS(s, P, T, U, R);
    const prof = track.profileAt(s);
    const { pts, nrm } = profileRing(prof, 1, 10, 12);
    let pts3 = pts.map(([x, y], i) => new Vector3().copy(P).addScaledVector(R, x + nrm[i][0] * 0.15).addScaledVector(U, y + nrm[i][1] * 0.15));
    let closed = true;
    if (s < track.holeLen + 4) {
      // in the hole: keep the arc below the gutter's floor (its floor curve, not just its centreline)
      par.frameAtS(parS(s), Q, QT, QU, QR);
      const pf = par.profileAt(parS(s));
      const below = (v: Vector3) => {
        const lx = (v.x - Q.x) * QR.x + (v.y - Q.y) * QR.y + (v.z - Q.z) * QR.z, ly = (v.x - Q.x) * QU.x + (v.y - Q.y) * QU.y + (v.z - Q.z) * QU.z;
        const ax = Math.abs(lx), fy = ax <= pf.a ? 0 : pf.rc - Math.sqrt(Math.max(0, pf.rc * pf.rc - Math.min(pf.rc, ax - pf.a) ** 2));
        return ly < fy - 0.4;
      };
      // the ring runs left lip -> over the top -> right lip; take the longest run below the floor
      let best: Vector3[] = [], cur: Vector3[] = [];
      for (const v of pts3) { if (below(v)) cur.push(v); else { if (cur.length > best.length) best = cur; cur = []; } }
      if (cur.length > best.length) best = cur;
      if (best.length < 4) continue;
      pts3 = best; closed = false;
    }
    g.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(pts3, closed), 80, 0.13, 5, closed), m));
  }
  return g;
}

const ARCH_SEG = 14;
function buildRoofs(track: Track, mat: MaterialProfile) {
  const g = new Group();
  const prof = track.profile;
  const wood = mat.visual.surface === 'wood';
  const maps = surfaceMaps(mat.visual.surface, mat.visual.tint);
  const vaultMat = new MeshStandardMaterial({
    map: maps.map, normalMap: maps.normalMap, roughness: 0.85, color: wood ? 0xe0c8a8 : 0xd0d0d0, side: DoubleSide,
    emissive: wood ? 0x6a4424 : 0x3a3f48, emissiveMap: maps.map, emissiveIntensity: 0.55,
  });
  const roofMat = new MeshStandardMaterial({ map: maps.map, normalMap: maps.normalMap, roughness: 1, color: wood ? 0x8a6a4a : 0x8a8a8a, side: DoubleSide });
  const ribMat = new MeshStandardMaterial({ color: wood ? 0x5a3a1c : 0x4a4e56, roughness: 0.8, emissive: wood ? 0x2a1606 : 0x15181c, emissiveIntensity: 1 });
  // (lights brighter than white, so the bloom makes them glow)
  const glowMat = new MeshBasicMaterial({ color: new Color(wood ? 0xffc27a : 0x9fe8ff).multiplyScalar(1.7), transparent: true, opacity: 0.95, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  const lampMat = new MeshBasicMaterial({ color: new Color(wood ? 0xffd9a0 : 0xd8f6ff).multiplyScalar(3), toneMapped: false });
  const postMat = new MeshStandardMaterial({ color: wood ? 0x4a3018 : 0x50545c, roughness: 0.9 });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const vPos: number[] = [], vUv: number[] = [], vIdx: number[] = [];
  const rPos: number[] = [], rUv: number[] = [], rIdx: number[] = [];
  const sPos: number[] = [], sIdx: number[] = [];
  const ribs: Matrix4[] = [], lamps: Matrix4[] = [], posts: Matrix4[] = [];
  // one rib: a half-ellipse of unit width and unit rise (scaled per rib), as a thin square beam
  const ribGeo = (() => {
    const pos: number[] = [], idx: number[] = [];
    const n = 18, hw = 0.11, hd = 0.16;
    for (let k = 0; k <= n; k++) {
      const th = Math.PI * k / n, c = Math.cos(th), sn = Math.sin(th);
      // a point on the arch and its inward normal (for an x/y-scaled ellipse this is
      // only roughly right after scaling; fine for a beam this thin)
      const nx = -c, ny = -sn;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pos.push(c + nx * hw * (a + 1), sn + ny * hw * (a + 1), b * hd);
    }
    for (let k = 0; k < n; k++) for (let f = 0; f < 4; f++) {
      const a0 = k * 4 + f, a1 = k * 4 + ((f + 1) % 4), b0 = a0 + 4, b1 = a1 + 4;
      idx.push(a0, b0, a1, a1, b0, b1);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    return geo;
  })();
  const lampGeo = new BoxGeometry(0.5, 0.25, 0.5);
  const postGeo = new BoxGeometry(0.35, 1, 0.35);
  let prevV = -1, prevR = -1, prevS = -1, k = 0;
  for (let i = 0; i < track.n; i += 2) {
    if (!track.tunnel[i]) { prevV = prevR = prevS = -1; continue; }
    track.sample(i, P, T, U, R);
    const s = i * track.ds;
    const p = track.profileAt(s);
    const W = p.a + p.rc + p.th, H = p.H, rise = W * 0.55;
    // the vault (inside)
    const vb = vPos.length / 3;
    let arc = 0, lx = W, ly = H;
    for (let j = 0; j <= ARCH_SEG; j++) {
      const th = Math.PI * j / ARCH_SEG, x = W * Math.cos(th), y = H + rise * Math.sin(th);
      arc += Math.hypot(x - lx, y - ly); lx = x; ly = y;
      vPos.push(P.x + R.x * x + U.x * y, P.y + R.y * x + U.y * y, P.z + R.z * x + U.z * y);
      vUv.push(arc / TILE, s / TILE);
    }
    if (prevV >= 0) for (let j = 0; j < ARCH_SEG; j++) { const a0 = prevV + j, b0 = vb + j; vIdx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1); }
    prevV = vb;
    // the strip of light along the crown
    const sb = sPos.length / 3, cy = H + rise - 0.06;
    for (const x of [-0.22, 0.22]) sPos.push(P.x + R.x * x + U.x * cy, P.y + R.y * x + U.y * cy, P.z + R.z * x + U.z * cy);
    if (prevS >= 0) sIdx.push(prevS, sb, prevS + 1, prevS + 1, sb, sb + 1);
    prevS = sb;
    // the pitched roof (outside): eaves just outside the walls, ridge above the crown
    const rb = rPos.length / 3, eave = W + 0.9, ridge = H + rise + 1.6;
    for (const [x, y] of [[-eave, H - 0.4], [0, ridge], [eave, H - 0.4]]) {
      rPos.push(P.x + R.x * x + U.x * y, P.y + R.y * x + U.y * y, P.z + R.z * x + U.z * y);
      rUv.push((x + eave) / TILE, s / TILE);
    }
    if (prevR >= 0) for (let j = 0; j < 2; j++) { const a0 = prevR + j, b0 = rb + j; rIdx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1); }
    prevR = rb;
    const basis = new Matrix4().makeBasis(R, U, T.clone().negate());
    if (k % 6 === 0) {
      // a rib (the arch shape scaled to this vault, just under it)
      const m = basis.clone().scale(new Vector3(W - 0.05, rise - 0.05, 1));
      m.setPosition(P.clone().addScaledVector(U, H));
      ribs.push(m);
      // a lantern hung under the crown, every other rib
      if (k % 12 === 0) { const lm = basis.clone(); lm.setPosition(P.clone().addScaledVector(U, H + rise - 0.55)); lamps.push(lm); }
      // posts outside the walls, up to the eaves
      for (const side of [-1, 1]) {
        const pm = basis.clone().scale(new Vector3(1, 2.2, 1));
        pm.setPosition(P.clone().addScaledVector(R, side * (W + 0.5)).addScaledVector(U, H - 0.4 - 1.1));
        posts.push(pm);
      }
    }
    k++;
  }
  if (!vPos.length) return g;
  const mk = (pos: number[], idx: number[], uv?: number[]) => {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    if (uv) geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    return geo;
  };
  const vault = new Mesh(mk(vPos, vIdx, vUv), vaultMat);
  vault.receiveShadow = true;
  g.add(vault);
  const roof = new Mesh(mk(rPos, rIdx, rUv), roofMat);
  roof.castShadow = true;
  g.add(roof);
  const strip = new Mesh(mk(sPos, sIdx), glowMat);
  strip.renderOrder = 2;
  g.add(strip);
  const inst = (geo: BufferGeometry, m: Material, list: Matrix4[]) => {
    if (!list.length) return;
    const im = new InstancedMesh(geo, m, list.length);
    list.forEach((mm, j) => im.setMatrixAt(j, mm));
    g.add(im);
  };
  inst(ribGeo, ribMat, ribs);
  inst(lampGeo, lampMat, lamps);
  inst(postGeo, postMat, posts);
  return g;
}

function stripeTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#f3efe6'; c.fillRect(0, 0, 128, 128);
  c.fillStyle = '#c4352b';
  for (let k = -128; k < 256; k += 32) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k + 16, 0); c.lineTo(k + 16 + 128, 128); c.lineTo(k + 128, 128); c.fill(); }
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/**
 * Obstacles must read instantly against walls that are full of motion, so
 * they are the opposite of everything around them: STATIC (never animated),
 * one flat saturated colour chosen opposite the world's palette on the
 * colour wheel, a thick black outline that separates them from bright and
 * dark backgrounds alike, and no fog, so they stay crisp at the far end of a tube.
 */
function buildObstacles(track: Track, mat: MaterialProfile) {
  const g = new Group();
  const theme = FRACTAL_THEMES[mat.id] ?? FRACTAL_THEMES.wood;
  const hsl = { h: 0, s: 0, l: 0 };
  new Color(theme.a).getHSL(hsl);
  const hazard = new Color().setHSL((hsl.h + 0.5) % 1, 1.0, 0.52);
  const face = new MeshBasicMaterial({ color: hazard, fog: false });
  const top = new MeshBasicMaterial({ color: hazard.clone().lerp(new Color(0xffffff), 0.35), fog: false });
  const outline = new MeshBasicMaterial({ color: 0x000000, side: BackSide, fog: false });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const movers: Mesh[] = [];
  const slotMat = new MeshBasicMaterial({ color: 0x050505, fog: false });
  // hologram look (after a trigger pad): see-through glowing cyan with bright edges
  const holo = new MeshBasicMaterial({ color: 0x33e8ff, transparent: true, opacity: 0.28, blending: AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
  const holoUsed = new MeshBasicMaterial({ color: 0x33e8ff, transparent: true, opacity: 0.08, blending: AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
  const holoEdge = new LineBasicMaterial({ color: 0xaaffff, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
  const all: Mesh[] = [];
  const solid = [face, face, top, face, face, face];
  for (let k = 0; k < track.obstacles.length; k++) {
    const o = track.obstacles[k];
    track.frameAtS(o.s, P, T, U, R);
    const geo = new BoxGeometry(o.w, o.h, o.ls);
    // box face order: +x, -x, +y (top), -y, +z, -z
    const mesh = new Mesh(geo, solid);
    const basis = new Matrix4().makeBasis(R, U, T.clone().negate());
    mesh.quaternion.setFromRotationMatrix(basis);
    mesh.position.copy(P).addScaledVector(R, o.x).addScaledVector(U, o.y + o.h / 2);
    mesh.castShadow = true;
    mesh.name = 'obstacle';
    // thick black outline (inverted hull)
    const hull = new Mesh(new BoxGeometry(o.w + 0.36, o.h + 0.36, o.ls + 0.36), outline);
    mesh.add(hull);
    const edges = new LineSegments(new EdgesGeometry(geo), holoEdge);
    edges.visible = false;
    mesh.add(edges);
    mesh.userData.holo = { k, hull, edges, state: 0 };
    all.push(mesh);
    g.add(mesh);
    if (o.move) {
      mesh.userData.mover = { ob: o, base: mesh.position.clone(), R: R.clone() };
      movers.push(mesh);
    }
    if (o.move && Math.abs(o.move.amp) > 1) {
      // MOVING: it slides along a dark slot in the floor that shows its range,
      // so you can judge it from far away
      const slotW = o.w + 2 * Math.abs(o.move.amp) + 0.6;
      const slot = new Mesh(new BoxGeometry(slotW, 0.06, o.ls + 0.8), slotMat);
      slot.quaternion.copy(mesh.quaternion);
      slot.position.copy(P).addScaledVector(R, o.x).addScaledVector(U, o.y + 0.04);
      g.add(slot);
      // bright end stops at both ends of the travel
      for (const sgn of [-1, 1]) {
        const stop = new Mesh(new BoxGeometry(0.25, 0.5, o.ls + 0.8), top);
        stop.quaternion.copy(mesh.quaternion);
        stop.position.copy(P).addScaledVector(R, o.x + sgn * (slotW / 2)).addScaledVector(U, o.y + 0.25);
        g.add(stop);
      }
    }
  }
  g.userData.movers = movers;
  g.userData.holo = { meshes: all, solid, holo, holoUsed, holoEdge };
  return g;
}

/**
 * The safety net under the course: a see-through glowing mesh in the world's
 * colour, so you can see it's there to catch you.
 */
let netTex: CanvasTexture | null = null;
function buildNet(track: Track, mat: MaterialProfile): Mesh | null {
  if (!netTex) {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d')!;
    c.strokeStyle = '#fff'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(64, 64); c.moveTo(64, 0); c.lineTo(0, 64); c.stroke(); // diamond mesh
    c.fillStyle = '#fff'; for (const [x, y] of [[0, 0], [64, 0], [0, 64], [64, 64], [32, 32]]) { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); }
    netTex = new CanvasTexture(cv); netTex.wrapS = netTex.wrapT = RepeatWrapping;
  }
  const theme = FRACTAL_THEMES[mat.id] ?? FRACTAL_THEMES.wood;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const XS: number[] = []; for (let k = 0; k <= 16; k++) XS.push(-NET.half + (2 * NET.half * k) / 16);
  const step = 4;
  let prevRow = -1;
  for (let i = 0; i < track.n; i += step) {
    if (!track.netOn[i]) { prevRow = -1; continue; }
    const s = i * track.ds;
    track.frameAtS(s, P, T, U, R);
    const row = pos.length / 3;
    for (const x of XS) {
      const q = P.clone().addScaledVector(R, x).addScaledVector(U, track.netSurface(s, x));
      pos.push(q.x, q.y, q.z); uv.push(x / 2.2, s / 2.2);
    }
    if (prevRow >= 0) for (let k = 0; k < XS.length - 1; k++) { const a = prevRow + k, b = row + k; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    prevRow = row;
  }
  if (!idx.length) return null;
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  const m = new Mesh(geo, new MeshBasicMaterial({ map: netTex, color: new Color(theme.a).lerp(new Color(0xffffff), 0.35), transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
  m.name = 'safetyNet';
  return m;
}

/**
 * Trigger pads: glowing diamond panels high on the wall. Amber and pulsing
 * while they wait; cyan once you've rolled over them.
 */
function buildPads(track: Track) {
  const g = new Group();
  const tex = padTexture();
  const chevTex = chevTexCache ?? (chevTexCache = chevronTexture());
  const idle = new MeshBasicMaterial({ map: tex, color: 0xffb020, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false });
  const lit = new MeshBasicMaterial({ map: tex, color: 0x40f0ff, transparent: true, opacity: 1, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false });
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const meshes: Mesh[] = [];
  track.pads.forEach((pd, k) => {
    track.frameAtS(pd.s, P, T, U, R);
    const W = track.halfWidthAt(pd.s);
    const m = new Mesh(new PlaneGeometry(pd.len, pd.tall), idle);
    // faces into the channel: x along the course, y up the wall
    const basis = new Matrix4().makeBasis(T.clone().multiplyScalar(-pd.side), U, R.clone().multiplyScalar(-pd.side));
    m.quaternion.setFromRotationMatrix(basis);
    m.position.copy(P).addScaledVector(R, pd.side * (W - 0.05)).addScaledVector(U, pd.y);
    m.userData.pad = k;
    m.renderOrder = 2;
    meshes.push(m);
    g.add(m);
    // guide arrows: three chevrons on the surface tracing the line from the
    // floor up the wall to the pad, pulsing toward it
    const prof = track.profileAt(pd.s);
    const arcTop = prof.a + (prof.rc * Math.PI) / 2 + (pd.y - prof.rc);
    const at = (j: number) => {
      const sj = pd.s - 36 + j * 11;
      const u = prof.a * 0.35 + (arcTop - pd.tall * 0.3 - prof.a * 0.35) * Math.pow(j / 3, 0.85);
      return { sj, u };
    };
    const surf = (sj: number, u: number, pos: Vector3, nrm: Vector3) => {
      const pf = track.profileAt(sj);
      track.frameAtS(sj, P, T, U, R);
      let x: number, y: number, nx: number, ny: number;
      const fil = (pf.rc * Math.PI) / 2;
      if (u <= pf.a) { x = u; y = 0; nx = 0; ny = 1; }
      else if (u <= pf.a + fil) { const th = (u - pf.a) / pf.rc; x = pf.a + pf.rc * Math.sin(th); y = pf.rc - pf.rc * Math.cos(th); nx = -Math.sin(th); ny = Math.cos(th); }
      else { x = pf.a + pf.rc; y = pf.rc + (u - pf.a - fil); nx = -1; ny = 0; }
      pos.copy(P).addScaledVector(R, pd.side * x).addScaledVector(U, y);
      nrm.copy(R).multiplyScalar(pd.side * nx).addScaledVector(U, ny).normalize();
      pos.addScaledVector(nrm, 0.04);
    };
    const chevs: Mesh[] = [];
    const pos = new Vector3(), nrm = new Vector3(), nxt = new Vector3(), n2 = new Vector3();
    for (let j = 0; j < 3; j++) {
      const { sj, u } = at(j);
      const i = Math.round(sj / track.ds);
      if (sj < 2 || track.tubeK[i] > 0 || track.tunnel[i] || track.isGap(sj)) continue;
      const b2 = at(j + 1);
      surf(b2.sj, b2.u, nxt, n2);
      surf(sj, u, pos, nrm);
      const dir = nxt.sub(pos);
      dir.addScaledVector(nrm, -dir.dot(nrm)).normalize();
      const X = new Vector3().crossVectors(dir, nrm);
      const cm = new Mesh(new PlaneGeometry(2.2, 2.2), new MeshBasicMaterial({ map: chevTex, color: 0xffb020, transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false }));
      cm.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(X, dir, nrm));
      cm.position.copy(pos);
      cm.userData.j = j;
      chevs.push(cm);
      g.add(cm);
    }
    m.userData.chevs = chevs;
  });
  g.userData.pads = { meshes, idle, lit };
  return g;
}

/** A single chevron pointing "up" the texture (+y). */
function chevronTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, 128, 128);
  c.strokeStyle = '#fff'; c.lineWidth = 20; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(22, 92); c.lineTo(64, 40); c.lineTo(106, 92); c.stroke();
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}
let chevTexCache: CanvasTexture | null = null;

function padTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, 256, 128);
  c.strokeStyle = '#fff'; c.lineJoin = 'round';
  // outer frame
  c.lineWidth = 8; c.strokeRect(10, 10, 236, 108);
  // centre diamond
  c.lineWidth = 10;
  c.beginPath(); c.moveTo(128, 22); c.lineTo(172, 64); c.lineTo(128, 106); c.lineTo(84, 64); c.closePath(); c.stroke();
  c.fillStyle = '#fff'; c.beginPath(); c.moveTo(128, 44); c.lineTo(150, 64); c.lineTo(128, 84); c.lineTo(106, 64); c.closePath(); c.fill();
  // chevrons both sides
  c.lineWidth = 8;
  for (const [x, d] of [[40, 1], [62, 1], [216, -1], [194, -1]] as const) {
    c.beginPath(); c.moveTo(x - 10 * d, 40); c.lineTo(x + 10 * d, 64); c.lineTo(x - 10 * d, 88); c.stroke();
  }
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/**
 * A chain up the middle of every lift hill: dark links with bright dogs
 * that crawl uphill at the chain's speed.
 */
function buildLiftChains(track: Track): Mesh | null {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  let run = false, base = 0;
  for (let i = 0; i < track.n; i += 2) {
    const on = track.lift[i] > 0;
    if (!on) { run = false; continue; }
    track.frameAtS(i * track.ds, P, T, U, R);
    const v0 = pos.length / 3;
    for (const sx of [-0.6, 0.6]) {
      const q = P.clone().addScaledVector(R, sx).addScaledVector(U, 0.035);
      pos.push(q.x, q.y, q.z); uv.push(sx < 0 ? 0 : 1, i * track.ds);
    }
    if (run) idx.push(base, base + 1, v0, base + 1, v0 + 1, v0);
    base = v0; run = true;
  }
  if (!idx.length) return null;
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  const m = new ShaderMaterial({
    uniforms: { uScroll: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float uScroll; varying vec2 vUv;
      void main(){
        float s = vUv.y - uScroll;
        float link = step(0.5, fract(s / 0.6));                 // alternating links
        float dog = step(0.92, fract(s / 4.8));                 // a bright dog every few metres
        float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        vec3 c = mix(vec3(0.05), vec3(0.16), link) + vec3(1.0, 0.75, 0.15) * dog * 1.6;
        gl_FragColor = vec4(c * edge, 1.0);
      }`,
    side: DoubleSide,
  });
  const mesh = new Mesh(geo, m);
  mesh.name = 'liftChain';
  return mesh;
}

/** Slide the moving obstacles to where the physics has them now (and run the lift chains). */
export function updateMovingObstacles(root: Object3D, track: Track) {
  const ch = root.userData?.chain as ShaderMaterial | undefined;
  const wtr = root.userData?.water as ShaderMaterial | undefined;
  if (wtr) wtr.uniforms.uTime.value = track.time;
  if (ch) ch.uniforms.uScroll.value = track.time * 20; // the chain runs at lift speed
  root.traverse((o) => {
    const h = o.userData?.holo;
    if (h && h.meshes) {
      const t = track.time;
      h.holo.opacity = 0.22 + 0.08 * Math.sin(t * 9) + 0.05 * Math.sin(t * 23.7);
      h.holoEdge.opacity = 0.75 + 0.25 * Math.sin(t * 13);
      for (const m of h.meshes as Mesh[]) {
        const st = m.userData.holo;
        const want = track.ghost[st.k] ? (track.holoUsed[st.k] ? 2 : 1) : 0;
        if (want === st.state) continue;
        st.state = want;
        m.material = want === 0 ? h.solid : want === 1 ? h.holo : h.holoUsed;
        st.hull.visible = want === 0;
        st.edges.visible = want === 1;
        m.castShadow = want === 0;
      }
    }
    const pd = o.userData?.pads;
    if (pd) {
      pd.idle.opacity = 0.6 + 0.35 * (0.5 + 0.5 * Math.sin(track.time * 5));
      for (const m of pd.meshes as Mesh[]) {
        const hit = track.padHit[m.userData.pad] === 1;
        m.material = hit ? pd.lit : pd.idle;
        for (const c of m.userData.chevs as Mesh[]) {
          c.visible = !hit;
          if (!hit) (c.material as MeshBasicMaterial).opacity = 0.35 + 0.6 * Math.max(0, Math.sin(track.time * 5 - c.userData.j * 1.1));
        }
      }
    }
    const ms = o.userData?.movers as Mesh[] | undefined;
    if (!ms) return;
    for (const m of ms) {
      const mv = m.userData.mover;
      m.position.copy(mv.base).addScaledVector(mv.R, track.obstacleX(mv.ob) - mv.ob.x);
    }
  });
}

function labelTexture(text: string) {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 160;
  const c = cv.getContext('2d')!;
  c.fillStyle = text === 'FINISH' ? '#1b1b1b' : '#2b4a2a';
  c.fillRect(0, 0, 1024, 160);
  if (text === 'FINISH') {
    for (let x = 0; x < 1024; x += 40) for (let y = 0; y < 160; y += 40) if (((x + y) / 40) % 2 === 0) { c.fillStyle = '#f2f2f2'; c.fillRect(x, y, 40, 40); }
    c.fillStyle = 'rgba(0,0,0,0.75)'; c.fillRect(280, 20, 464, 120);
  }
  c.fillStyle = '#ffffff';
  c.font = 'bold 96px system-ui, sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(text, 512, 84);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function buildArch(track: Track, s: number, text: string, mat: MaterialProfile) {
  const g = new Group();
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  track.frameAtS(s, P, T, U, R);
  const W = halfWidth(track.profileAt(s)) + 0.6;
  const postMat = new MeshStandardMaterial({ color: 0x4a3018, roughness: 0.8 });
  const H = track.profile.H + 3.2;
  for (const side of [-1, 1]) {
    const post = new Mesh(new BoxGeometry(0.5, H, 0.5), postMat);
    post.position.copy(P).addScaledVector(R, side * W).addScaledVector(U, H / 2);
    post.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(R, U, T.clone().negate()));
    post.castShadow = true;
    g.add(post);
  }
  const banner = new Mesh(new PlaneGeometry(W * 2 + 0.5, 1.4), new MeshStandardMaterial({ map: labelTexture(text), side: DoubleSide, roughness: 0.7, emissive: 0x111111 }));
  banner.position.copy(P).addScaledVector(U, H - 0.7);
  banner.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(R, U, T.clone().negate()));
  g.add(banner);
  void mat;
  return g;
}

function buildCheckpointPosts(track: Track, s: number) {
  const g = new Group();
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  track.frameAtS(s, P, T, U, R);
  const W = halfWidth(track.profileAt(s)) + 0.4;
  const m = new MeshStandardMaterial({ color: 0x35d0ff, emissive: 0x0a6a8a, roughness: 0.4 });
  for (const side of [-1, 1]) {
    const post = new Mesh(new CylinderGeometry(0.12, 0.12, 2.2, 8), m);
    post.position.copy(P).addScaledVector(R, side * W).addScaledVector(U, track.profile.H + 1.1);
    post.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(R, U, T.clone().negate()));
    g.add(post);
  }
  return g;
}


/**
 * Where a pipe splits gradually (see splitFill), the two pipes share one
 * stadium-shaped hollow above the divider. This builds its roof (the flat top
 * between the two pipe crowns) and the top face of the divider as it rises
 * from the floor, along the junction. Built once, by the parent pipe.
 */
function buildSplitRoofs(track: Track, others: Track[], carve: { s0: number; s1: number; other: Track; proj: TrackProjector; o0?: number; o1?: number }[], mat: MeshStandardMaterial): Mesh | null {
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
  const prof = track.profile, H = prof.H, W = prof.a + prof.rc;
  for (const c of carve) {
    if (!others.includes(c.other)) continue;
    let prev: number[] | null = null;
    const ob = c.other.profile, Wb = ob.a + ob.rc;
    // (v26.1) a pipe whose walls stand straight up to its crown (the colony's, lower than they're
    // wide): the divider's top meets them where they really are, not on a circle round the crown
    // (it stood a metre inside the pipe there, and the ball riding the wall went through it)
    const sweep = prof.H < W || ob.H < Wb || Math.abs(prof.H - ob.H) > 0.05 || Math.abs(W - Wb) > 0.05;
    const wallX = (p: GutterProfile, y: number) => { const w = p.a + p.rc; return y >= p.H ? Math.sqrt(Math.max(0, w * w - (y - p.H) ** 2)) : y >= p.rc ? w : p.a + Math.sqrt(Math.max(0, p.rc * p.rc - (p.rc - y) ** 2)); };
    const lo = Math.max(0.3, c.o0 ?? 0), hi = Math.min(c.other.length - 0.3, c.o1 ?? c.other.length);
    for (let s = Math.max(0, c.s0); s <= Math.min(track.length, c.s1); s += 1) {
      track.frameAtS(s, P, T, U, R);
      // the other pipe's centreline point beside this one ((v26.1) looked for in its own part of
      // the junction first, as the lining is cut: a whole-gutter search can pick another stretch)
      const ex = P.x + U.x * H, ey = P.y + U.y * H, ez = P.z + U.z * H;
      c.proj.reset(Math.max(lo, Math.min(hi, c.proj.s))); c.proj.project(ex, ey, ez);
      if (Math.abs(c.proj.along) >= 2) { c.proj.relocate(ex, ey, ez); c.proj.project(ex, ey, ez); }
      const f = Math.abs(c.proj.along) < 2 ? splitFill(track, s, c.other, c.proj.s, 0, H) : null;
      if (!f) { prev = null; continue; }
      const bx = f.bx, by = f.by, dx = bx, dy = by - H, L = Math.hypot(dx, dy) || 1;
      // roof: the capsule's straight top edge, from above this crown to above the other
      let nx = -dy / L, ny = dx / L; if (ny < 0) { nx = -nx; ny = -ny; }
      const a = [nx * W, H + ny * W], b = [bx + nx * W, by + ny * W];
      // the divider's top: between the two pipe walls at the ridge height
      const side = Math.sign(bx) || 1;
      const hA = f.hs - H, hB = f.hs - by;
      const ca = sweep ? [side * wallX(prof, f.hs), f.hs] : Math.abs(hA) < W ? [side * Math.sqrt(W * W - hA * hA), f.hs] : null;
      const cb = sweep ? [bx - side * wallX(ob, f.hs - (by - ob.H)), f.hs] : Math.abs(hB) < W ? [bx - side * Math.sqrt(W * W - hB * hB), f.hs] : null;
      const real = !!(ca && cb && (cb[0] - ca[0]) * side > 0.02);
      // ((v26.1) a ridge, as the physics has it (SPLIT.ridge): highest midway, sloping to each wall)
      const xm = bx / 2, rh = (x: number) => f.hs - SPLIT.ridge * Math.abs(x - xm);
      const cap = real ? [[ca![0], rh(ca![0])], [xm, f.hs], [cb![0], rh(cb![0])]] : [[xm, f.hs], [xm, f.hs], [xm, f.hs]];
      const pts = [a, b, cap[0], cap[1], cap[2]].map(([x, y]) => [P.x + R.x * x + U.x * y, P.y + R.y * x + U.y * y, P.z + R.z * x + U.z * y]);
      const row = pos.length / 3;
      for (const q of pts) pos.push(q[0], q[1], q[2]);
      nrm.push(-U.x, -U.y, -U.z, -U.x, -U.y, -U.z, U.x, U.y, U.z, U.x, U.y, U.z, U.x, U.y, U.z);
      // ((v26.1) two rows a metre apart join only where they follow on: a divider top that has
      // closed up to nothing (the pipes' walls cross below the ridge) isn't joined to one that
      // hasn't, nor anything that jumps; those made long slivers slanting across the hollow)
      const near = (k: number) => prev && Math.hypot(pos[(prev[0] + k) * 3] - pos[(row + k) * 3], pos[(prev[0] + k) * 3 + 1] - pos[(row + k) * 3 + 1], pos[(prev[0] + k) * 3 + 2] - pos[(row + k) * 3 + 2]) < 3;
      if (prev) {
        const p0 = prev[0];
        if (near(0) && near(1)) idx.push(p0, p0 + 1, row, p0 + 1, row + 1, row);                             // roof
        if (real && prev[1] && near(2) && near(3) && near(4)) idx.push(p0 + 2, p0 + 3, row + 2, p0 + 3, row + 3, row + 2, p0 + 3, p0 + 4, row + 3, p0 + 4, row + 4, row + 3); // divider top
      }
      prev = [row, real ? 1 : 0];
    }
  }
  if (!idx.length) return null;
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = mat.clone(); m.side = DoubleSide; m.map = null;
  const mesh = new Mesh(geo, m);
  mesh.name = 'splitRoof';
  return mesh;
}
