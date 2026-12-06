/**
 * PLAN THE COLONIES (npm run colony-plan). Writes src/courses/colonyData.ts.
 *
 * For every world (PLAN_WORLDS=wood,ice limits it; the rest are kept) it lays out three
 * levels of tubes under the main course, its sinkholes and its risers, from the course's
 * own shape, then builds it and checks that no tube runs into anything; where one does, it
 * flips that tube to the other side or drops it, and checks again.
 *
 *  - Main-course sinkholes go where the course runs straight and calm for a good run-up
 *    (no gap, kicker, loop, lift, helix, tight bank, pipe mouth or fork nearby), about
 *    every SPACING metres. Each level down gets fewer (x0.6), the bottom none.
 *  - A level's sinkholes go where the level runs straight (you can't jump from up a wall)
 *    and clear of where chutes merge into it and risers fork off it.
 *  - Two risers off every lower level (three on a long course), each merging into the level
 *    above where that one is clear and calm.
 * Then tools/colony-lab rides every one of them; tests/courses.test.ts checks them all.
 */
import { it } from 'vitest';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Course, type CourseLayout } from '../src/track/track';
import { COLONY, Spine, colonyBridges, type ColonySpec, type ColonySinkSpec, type ColonyRiserSpec } from '../src/track/colony';
import { CATALOG } from '../src/commerce/catalog';
import { clashes } from './colony-clash';
import { vetColony } from './colony-vet';

const ONLY = process.env.PLAN_WORLDS?.split(',');

/** Each world's levels (top to bottom) and the names of its sinkholes and risers. */
const NAMES: Record<string, { levels: [string, string, string]; sinks: string[]; risers: string[] }> = {
  wood: { levels: ['The Root Tunnels', 'The Warrens', 'The Deep'], sinks: ['The Root Cellar', 'The Badger Sett', 'The Rabbit Hole', 'The Old Well', 'The Foxhole', 'The Sawdust Pit', 'The Sawpit', 'The Bear Den', 'The Knothole', 'The Stump', 'The Underburrow', 'The Mineshaft', 'The Drain', 'The Cistern', 'The Dungeon', 'The Wormhole', 'The Plughole', 'The Abyss', 'The Black Pit', 'The Sump'], risers: ['Sap Rise', 'The Chimney', 'The Root Ladder', 'The Mole Run', 'The Updraft', 'The Lantern Shaft', 'The Hollow Trunk', 'The Beanstalk', 'The Burrow Up'] },
  concrete: { levels: ['The Storm Drains', 'The Sewers', 'The Undercroft'], sinks: ['The Manhole', 'The Culvert', 'The Gully', 'The Spillway', 'The Sump', 'The Outfall', 'The Grate', 'The Overflow', 'The Soakaway', 'The Drop Shaft', 'The Siphon', 'The Weir', 'The Cistern', 'The Pit', 'The Vault', 'The Abyss', 'The Bore', 'The Void', 'The Deep Drain', 'The Last Drop'], risers: ['The Stairwell', 'The Service Lift', 'The Ramp', 'The Ladder', 'The Riser', 'The Shaft', 'The Exit', 'The Fire Escape', 'The Up Pipe'] },
  metal: { levels: ['The Ducts', 'The Boiler Works', 'The Core'], sinks: ['The Hatch', 'The Chute', 'The Vent', 'The Hopper', 'The Funnel', 'The Trapdoor', 'The Intake', 'The Drop', 'The Coil', 'The Valve', 'The Crucible', 'The Furnace', 'The Turbine', 'The Piston', 'The Reactor', 'The Forge', 'The Dynamo', 'The Engine', 'The Melt', 'The Slag Pit'], risers: ['The Elevator', 'The Conveyor', 'The Pump', 'The Exhaust', 'The Hoist', 'The Crane', 'The Booster', 'The Thruster', 'The Lift'] },
  ice: { levels: ['The Crevasses', 'The Ice Caves', 'The Frozen Deep'], sinks: ['The Crevasse', 'The Moulin', 'The Sinkhole', 'The Bergschrund', 'The Ice Well', 'The Frost Pit', 'The Seracs', 'The Fissure', 'The Rift', 'The Melt Hole', 'The Blue Hole', 'The Hollow', 'The Grotto', 'The Cold Trap', 'The Abyss', 'The Glacier Mill', 'The Ice Throat', 'The Freeze', 'The White Out', 'The Bottom'], risers: ['The Ice Stair', 'The Updraft', 'The Ice Chimney', 'The Thaw', 'The Breath Hole', 'The Spring', 'The Geyser', 'The Vent', 'The Lift'] },
  water: { levels: ['The Undertow', 'The Sunken Aqueduct', 'The Trench'], sinks: ['The Whirlpool', 'The Drain', 'The Maelstrom', 'The Plunge Pool', 'The Sinkhole', 'The Eddy', 'The Rip Current', 'The Siphon', 'The Weir', 'The Overflow', 'The Blue Hole', 'The Cenote', 'The Spillway', 'The Abyss', 'The Riptide', 'The Kraken', 'The Depths', 'The Fathom', 'The Wreck', 'The Floor'], risers: ['The Upwelling', 'The Bubble Stream', 'The Geyser', 'The Spout', 'The Fountain', 'The Surface', 'The Rising Tide', 'The Swell', 'The Breach'] },
  glass: { levels: ['The Prism Halls', 'The Lens Vaults', 'The Dark Mirror'], sinks: ['The Shard', 'The Lens', 'The Prism', 'The Facet', 'The Crack', 'The Pane', 'The Bubble', 'The Bead', 'The Bell Jar', 'The Mirror', 'The Kaleidoscope', 'The Crystal', 'The Ampoule', 'The Hourglass', 'The Vial', 'The Flask', 'The Orb', 'The Void', 'The Reflection', 'The Eclipse'], risers: ['The Light Shaft', 'The Beam', 'The Spire', 'The Ray', 'The Refraction', 'The Rainbow', 'The Glint', 'The Flare', 'The Shine'] },
  rubber: { levels: ['The Bounce Tunnels', 'The Rebound Shafts', 'The Squish Pit'], sinks: ['The Pothole', 'The Puncture', 'The Dip', 'The Plunger', 'The Squeeze', 'The Sag', 'The Dimple', 'The Pocket', 'The Hollow', 'The Gulp', 'The Slurp', 'The Pop', 'The Burp', 'The Boing', 'The Wobble', 'The Splat', 'The Flop', 'The Plop', 'The Sink', 'The Squish'], risers: ['The Spring', 'The Trampoline', 'The Catapult', 'The Bounce Back', 'The Rebound', 'The Pogo', 'The Launch', 'The Recoil', 'The Kick'] },
  sand: { levels: ['The Dune Tunnels', 'The Buried City', 'The Sandfall Deep'], sinks: ['The Sinkhole', 'The Antlion Pit', 'The Quicksand', 'The Sandfall', 'The Hourglass', 'The Dry Well', 'The Tomb', 'The Crypt', 'The Oasis', 'The Mirage', 'The Burrow', 'The Scarab', 'The Pit', 'The Sand Trap', 'The Deep Dune', 'The Vault', 'The Sphinx', 'The Pharaoh', 'The Funnel', 'The Floor'], risers: ['The Stair', 'The Ramp', 'The Dust Devil', 'The Sand Lift', 'The Well Rope', 'The Obelisk', 'The Updraft', 'The Thermal', 'The Ladder'] },
  mud: { levels: ['The Burrows', 'The Bog Pipes', 'The Mire'], sinks: ['The Bog Hole', 'The Mudpot', 'The Swallow', 'The Sump', 'The Slough', 'The Mudhole', 'The Quag', 'The Puddle', 'The Slurry', 'The Gloop', 'The Squelch', 'The Wallow', 'The Ooze', 'The Fen', 'The Marsh', 'The Sludge', 'The Muck', 'The Mudslide', 'The Pit', 'The Bottom'], risers: ['The Root Ladder', 'The Bubble Up', 'The Mud Spring', 'The Geyser', 'The Vine', 'The Climb', 'The Slope', 'The Burrow Up', 'The Tunnel Up'] },
  stone: { levels: ['The Crypts', 'The Catacombs', 'The Underhall'], sinks: ['The Oubliette', 'The Trapdoor', 'The Well', 'The Pit', 'The Grave', 'The Tomb', 'The Vault', 'The Ossuary', 'The Cellar', 'The Cistern', 'The Dungeon', 'The Shaft', 'The Hollow', 'The Sepulchre', 'The Abyss', 'The Throat', 'The Deep', 'The Sump', 'The Undercroft', 'The Floor'], risers: ['The Spiral Stair', 'The Bell Tower', 'The Ladder', 'The Ramp', 'The Ascent', 'The Gallery', 'The Chimney', 'The Lift', 'The Way Up'] },
  grating: { levels: ['The Vents', 'The Furnace Ducts', 'The Engine Deep'], sinks: ['The Drop Grate', 'The Vent', 'The Hopper', 'The Chute', 'The Shaft', 'The Hatch', 'The Duct', 'The Sump', 'The Pit', 'The Drain', 'The Funnel', 'The Crusher', 'The Mill', 'The Grinder', 'The Furnace', 'The Boiler', 'The Bunker', 'The Silo', 'The Hold', 'The Floor'], risers: ['The Lift', 'The Fan', 'The Updraft', 'The Ladder', 'The Exhaust', 'The Conveyor', 'The Hoist', 'The Stack', 'The Chimney'] },
  snow: { levels: ['The Snow Tunnels', 'The Glacier Caves', 'The Frost Deep'], sinks: ['The Snow Hole', 'The Drift', 'The Crevasse', 'The Avalanche', 'The Cornice', 'The Tree Well', 'The Snow Cave', 'The Igloo', 'The Couloir', 'The Bowl', 'The Gully', 'The Hollow', 'The Ice Well', 'The Freeze', 'The Blizzard', 'The Whiteout', 'The Powder', 'The Deep Snow', 'The Glacier', 'The Floor'], risers: ['The Chairlift', 'The Gondola', 'The T-Bar', 'The Rope Tow', 'The Snow Stair', 'The Updraft', 'The Lift', 'The Ski Lift', 'The Ascent'] },
};

const dbg = (...a: unknown[]) => { if (process.env.PLAN_DEBUG) appendFileSync('/tmp/plan-debug.txt', a.map(String).join(' ') + '\n'); };

const camel = (s: string) => s.replace(/^The /, '').replace(/[^A-Za-z0-9 ]/g, '').split(' ').map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w[0].toLowerCase() + w.slice(1))).join('');

interface Plan { sinks: (ColonySinkSpec & { t: number })[]; risers: (ColonyRiserSpec & { t: number })[] }

function planWorld(id: string, lay: CourseLayout, caps: [number, number, number], avoid: [number, number][] = [], extraB: string[] = [], SPACING = 640, ex?: Float64Array, depthStep = 45, weave?: number): ColonySpec {
  // (where the levels run deep, from a first try: no plunge off the main course, nor a way back up to it, there)
  const exMax = (a: number, b: number) => { if (!ex) return 0; let m = 0; for (let t = Math.max(0, Math.floor(a)); t <= Math.min(ex.length - 1, b); t++) m = Math.max(m, ex[t]); return m; };
  const base = new Course({ ...lay, colony: undefined, pits: undefined });
  const main = base.main, L = main.length, nm = NAMES[id];
  const bridges = colonyBridges(main, extraB);
  // (stretches an earlier try found a level runs into something: no tube starts or ends there)
  const helix: [number, number][] = [...avoid];
  const forbidden = [...bridges, ...helix];
  const hits = (a: number, b: number, z: [number, number][]) => z.some(([x, y]) => b > x && a < y);
  const spine = new Spine(main, bridges);
  const tAt = (t0: number, d: number) => spine.tAtTau(spine.tauAt(t0) + d);
  const heading = (t: number) => { const a = spine.at(t - 3, new Vector3()), b = spine.at(t + 3, new Vector3()); return Math.atan2(b.x - a.x, b.z - a.z); };
  /** How much the levels' line turns (degrees) between a and b. */
  const spineTurn = (a: number, b: number) => { let h0 = heading(a), turn = 0; for (let t = a + 10; t <= b; t += 10) { const h = heading(t); let d = h - h0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += Math.abs(d); h0 = h; } return turn * 180 / Math.PI; };
  // the main course's forks and merges (with room either side)
  const mainJ: [number, number][] = base.junctions.flatMap((j) => (j.a === 0 ? [[j.aS[0] - 140, j.aS[1] + 100] as [number, number]] : j.b === 0 ? [[j.bS[0] - 140, j.bS[1] + 100] as [number, number]] : []));
  const ang = (t: number, k: number) => main.angles[main.idx(t) * 3 + k];
  /** How wild the main course is between a and b: 0 dead calm, 1 a good banked sweep, 2+ wild. */
  const mainWild = (a: number, b: number) => {
    let w = 0;
    for (let t = a; t <= b; t += 5) {
      const pitch = ang(t, 1);
      w = Math.max(w, Math.abs(ang(t, 2)) / 25, Math.abs(ang(t + 5, 0) - ang(t, 0)) / 3.5, pitch < -20 ? (-pitch - 20) / 10 : 0, pitch > 6 ? (pitch - 6) / 4 : 0);
    }
    return w;
  };
  /** No gap, nothing on its side or upside down, no pipe opening or closing, between a and b. */
  const mainSmooth = (a: number, b: number) => {
    for (let t = a; t <= b; t += 5) { const k = main.tubeAt(t); if (main.isGap(t) || main.U[main.idx(t) * 3 + 1] < 0.55 || (k > 0.02 && k < 0.98)) return false; }
    return true;
  };
  const mainHard = (t: number) => t >= 140 && t <= L - 520 && exMax(t, t + 220) <= 45 && !hits(t - 105, tAt(t, COLONY.dive + 35), forbidden) && !hits(t - 160, t + 120, mainJ)
    && mainSmooth(t - 90, t + 60) && (() => { for (let d = -170; d <= 120; d += 5) if (main.isGap(t + d)) return false; return true; })();
  const mainScore = (t: number) => mainWild(t - 120, t + 70);
  if (process.env.PLAN_DEBUG) {
    const why: Record<string, number> = {};
    for (let t = 150; t < L - 520; t += 10) {
      const r = hits(t - 105, tAt(t, COLONY.dive + 35), forbidden) ? 'bridge' : hits(t - 160, t + 120, mainJ) ? 'fork' : !mainSmooth(t - 90, t + 60) ? 'rough' : !mainHard(t) ? 'gap' : 'ok';
      why[r] = (why[r] ?? 0) + 1;
    }
    dbg(id, 'main reasons', JSON.stringify(why));
  }
  const LC = COLONY.dive + COLONY.settle + COLONY.merge;
  // spots from `from` to `to`, about every `spacing` m: in each stretch the calmest (lowest score,
  // a little pull towards its first half) that passes `ok` and scores under `worst`; the next
  // stretch starts `minGap` after it
  const pick = (what: string, from: number, to: number, spacing: number, minGap: number, ok: (t: number) => boolean, score: (t: number) => number, worst: number) => {
    const out: number[] = [];
    let a = from;
    while (a < to) {
      const b = Math.min(to, a + spacing), ideal = a + spacing * 0.4;
      let best = NaN, bs = Infinity, nOk = 0;
      for (let t = a; t < b; t += 10) {
        if (!ok(t)) continue;
        nOk++;
        const sc = score(t);
        if (sc > worst) continue;
        const v = sc + 0.5 * Math.abs(t - ideal) / spacing;
        if (v < bs) { bs = v; best = t; }
      }
      dbg(id, what, `${a.toFixed(0)}-${b.toFixed(0)}: ok ${nOk} -> ${Number.isFinite(best) ? best.toFixed(0) : '-'}`);
      if (Number.isFinite(best)) { out.push(Math.round(best)); a = best + minGap; } else a += spacing * 0.5;
    }
    return out;
  };
  // where each level is busy: [a, b] in main-course metres
  const busy: [number, number][][] = [[], [], [], []];
  const sinkZone = (t: number): [number, number] => [t - 200, t + 80];
  const mergeZone = (t0: number): [number, number] => { const t1 = tAt(t0, LC); return [t1 - COLONY.merge - 40, t1 + 50]; };
  const riserLen = COLONY.swing + COLONY.riseK * depthStep + COLONY.merge;
  const plan: Plan = { sinks: [], risers: [] };
  let si = 0;
  // the main course: about every SPACING m
  const mainT = pick('main', 150, L - 520, SPACING, SPACING * 0.55, mainHard, mainScore, 2.4);
  for (const t of mainT) { plan.sinks.push({ id: '', name: '', from: 0, at: 'start', s: t, t }); busy[0].push(sinkZone(t)); }
  if (mainT.length < 2) throw new Error(`${id}: only ${mainT.length} sinkholes on the main course`);
  // each level down: first its risers (the way back up matters most), then its sinkholes, fewer
  // each level down (each level starts at the first sinkhole into it)
  let tStart = mainT[0];
  for (let k = 1; k <= 3; k++) {
    plan.sinks.filter((s) => s.from === k - 1).slice(1).forEach((s) => busy[k].push(mergeZone(s.t)));
    busy[k].push([tStart, tStart + 300]);
    // risers off level k, merging into the one above where that's clear
    {
      const from = tStart + 320, to = L - 700, want = L > 6500 ? 3 : 2;
      const why: Record<string, number> = {};
      const ok = (t: number) => {
        const t1 = tAt(t, riserLen), fork: [number, number] = [t - 100, t + COLONY.swing + 10], join: [number, number] = [t1 - COLONY.merge - 30, t1 + 40];
        const r = t1 > L - 260 ? 'end' : hits(tAt(t, COLONY.swing - 30), t1 + 40, bridges) ? 'bridge' : hits(...fork, helix) || hits(...join, helix) ? 'avoid' : hits(...fork, busy[k]) ? 'forkBusy' : hits(...join, busy[k - 1]) ? 'joinBusy'
          : k === 1 && exMax(t, t1 + 40) > 12 ? 'deep' : k === 1 && !mainSmooth(join[0], join[1]) ? 'mainRough' : k === 1 && hits(...join, mainJ) ? 'mainFork' : '';
        if (r) why[r] = (why[r] ?? 0) + 1;
        return !r;
      };
      const rScore = (t: number) => { const t1 = tAt(t, riserLen); return spineTurn(t - 130, t + 100) / 30 + (k === 1 ? mainWild(t1 - COLONY.merge - 40, t1 + 20) * 0.7 : 0); };
      const rs = pick(`riser${k}`, from, to, Math.max(650, (to - from) / want), 600, ok, rScore, 3.2);
      dbg(id, `riser${k} rejections`, JSON.stringify(why));
      rs.forEach((t, i) => {
        plan.risers.push({ id: '', name: '', from: k, at: 'start', s: t, t, side: (i % 2 ? -1 : 1) as 1 | -1 });
        const t1 = tAt(t, riserLen);
        busy[k].push([t - 100, t + COLONY.swing + 10]); busy[k - 1].push([t1 - COLONY.merge - 30, t1 + 40]);
      });
    }
    if (k === 3) break;
    // (fewer each level down: the top is the hardest)
    const above = plan.sinks.filter((x) => x.from === k - 1).length;
    const want = Math.max(1, Math.min(above - (k > 1 ? 1 : 0), Math.round(mainT.length * (k === 1 ? 0.7 : 0.45))));
    const from = tStart + 320, to = L - 520;
    // (a level runs straight under the course's loops and lifts, so its own sinkholes can be anywhere it's clear)
    const ok = (t: number) => t < L - 520 && !hits(t - 240, tAt(t, LC) + 40, helix) && !hits(...sinkZone(t), busy[k]);
    const lScore = (t: number) => spineTurn(t - 230, t + 70) / 30;
    // (the first one early, so the level below it gets a good long run: the calmest OK spot in the
    // first 700 m that has any)
    let first = NaN;
    for (let a = from; a < to && !Number.isFinite(first); a += 350) {
      let bs = Infinity;
      for (let t = a; t < Math.min(to, a + 700); t += 10) if (ok(t)) { const v = lScore(t) + 0.6 * (t - from) / 700; if (lScore(t) < 6 && v < bs) { bs = v; first = t; } }
    }
    if (!Number.isFinite(first)) throw new Error(`${id}: no room for a sinkhole on level ${k}`);
    const gap = Math.min(500, (to - first) / want * 0.62);
    let lv = [Math.round(first), ...pick(`level${k}`, first + gap, to, Math.max(gap * 1.4, (to - first) / want), gap, ok, lScore, 4.5)];
    // (no more than wanted: the first, and the rest spread out)
    if (lv.length > want) lv = Array.from({ length: want }, (_, i) => lv[Math.round(i * (lv.length - 1) / Math.max(1, want - 1))]);
    for (const t of lv) { plan.sinks.push({ id: '', name: '', from: k, at: 'start', s: t, t }); busy[k].push(sinkZone(t)); }
    if (!lv.length) throw new Error(`${id}: no room for a sinkhole on level ${k}`);
    tStart = lv[0];
  }
  // sides: tubes between the same two levels at the same time go out to opposite sides
  const span = (x: { t: number }, len: number): [number, number] => [x.t, tAt(x.t, len)];
  const items = [...plan.sinks.filter((s) => !isFirst(s)).map((s) => ({ x: s as { side?: 1 | -1; t: number }, lv: s.from, len: LC })), ...plan.risers.map((r) => ({ x: r as { side?: 1 | -1; t: number }, lv: r.from - 1, len: riserLen }))].sort((a, b) => a.x.t - b.x.t);
  function isFirst(s: { from: number; t: number }) { return plan.sinks.filter((q) => q.from === s.from)[0] === s; }
  let flip: 1 | -1 = 1;
  for (const it of items) {
    const [a, b] = span(it.x, it.len);
    const clash = items.filter((o) => o !== it && o.lv === it.lv && o.x.side && hits(a, b, [span(o.x, o.len)]));
    it.x.side = clash.length ? (-clash[0].x.side! as 1 | -1) : flip;
    flip = -flip as 1 | -1;
  }
  // names
  let ri = 0;
  plan.sinks.sort((a, b) => a.from - b.from || a.t - b.t).forEach((s) => { s.name = nm.sinks[si % nm.sinks.length]; s.id = camel(s.name) + (si >= nm.sinks.length ? si : ''); si++; });
  plan.risers.sort((a, b) => a.from - b.from || a.t - b.t).forEach((r) => { r.name = nm.risers[ri % nm.risers.length]; r.id = camel(r.name) + 'Up' + (ri >= nm.risers.length ? ri : ''); ri++; });
  return {
    ...(extraB.length ? { bridges: [...extraB] } : {}),
    // (the levels dive steeper to pass under a funnel or a helix, so they're only deep there)
    grade: 0.3,
    levels: nm.levels.map((name, i) => ({ id: camel(name), name, depth: depthStep * (i + 1), ...(weave !== undefined ? { weave } : {}), cap: caps[i], phase: [0, 120, 250][i] })),
    sinks: plan.sinks.map(({ t: _t, ...s }) => ({ ...s, s: Math.round(_t) })),
    risers: plan.risers.map(({ t: _t, ...r }) => ({ ...r, s: Math.round(_t) })),
  };
}

interface Variant { pre: number; spacing: number; depth?: number; weave?: number }
/** Plan one world one way: lay it out, then fix what runs into what. Null if it can't be made clean. */
function solve(id: string, lay: CourseLayout, base: Course, caps: [number, number, number], v: Variant, materialId = id) {
  const avoid: [number, number][] = [];
  // (a level can't follow 45 m under a helix of a turn or more: the next turn down comes round
  // through the level below it. The levels can bridge straight across, dropping what it drops
  // before and after, no steeper than COLONY.maxSlope)
  const extraB: string[] = [];
  base.main.layout.segments.forEach((sg, k) => { if (Math.abs(sg.yaw ?? 0) >= v.pre) extraB.push(`#${k}`); });
  let spec: ColonySpec;
  // (plan, see where the levels run deep, plan again knowing)
  const plan2 = () => {
    const s0 = planWorld(id, lay, caps, avoid, extraB, v.spacing, undefined, v.depth ?? 45, v.weave);
    let ex: Float64Array | undefined;
    try { ex = new Course({ ...lay, colony: s0 }).colony!.extra; } catch { /* (a tube that can't be built: the loop below drops it) */ }
    return ex ? planWorld(id, lay, caps, avoid, extraB, v.spacing, ex, v.depth ?? 45, v.weave) : s0;
  };
  try { spec = plan2(); } catch (e) { dbg(id, 'plan failed', String(e)); return null; }
  const dropped: string[] = [];
  let autoB = 0;
  const tubeIds = () => new Set([...spec.sinks.map((x) => x.id), ...spec.risers.map((x) => x.id)]);
  const drop = (cid: string) => { dropped.push(cid); spec = { ...spec, sinks: spec.sinks.filter((s) => s.id !== cid), risers: spec.risers.filter((r) => r.id !== cid) }; };
  let course: Course | null = null;
  for (let round = 0; round < 24; round++) {
    try { course = new Course({ ...lay, colony: spec }); } catch (e) {
      const m = String((e as Error).message).match(/(sinkhole|riser) (\w+)/);
      if (!m) { dbg(id, 'build failed', String(e)); return null; }
      drop(m[2]); course = null; continue;
    }
    // too deep for a way back up to the main course, or a plunge off it: drop those
    const ex = course.colony!.extra, exMax = (a: number, b: number) => { let m = 0; for (let t = Math.max(0, Math.floor(a)); t <= Math.min(ex.length - 1, b); t++) m = Math.max(m, ex[t]); return m; };
    const deepR = spec.risers.find((r) => r.from === 1 && exMax(r.s, r.s + 700) > 15);
    if (deepR) { drop(deepR.id); continue; }
    const mainS = spec.sinks.filter((x) => x.from === 0);
    const deepS = mainS.find((x) => mainS.length > 1 && exMax(x.s, x.s + 220) > 50);
    if (deepS) { drop(deepS.id); continue; }
    const cl = clashes(course);
    dbg(id, JSON.stringify(v), 'round', round, 'clashes', cl.length, JSON.stringify(cl.slice(0, 3)));
    if (!cl.length) {
      // clean: now ride every tube (PLAN_VET=1), drop what doesn't work, and anything left on a
      // level before it begins, or a level with no way in; then check again
      // (no more sinkholes a level down than above it)
      let trimmed = false;
      for (let k = 1; k < spec.levels.length; k++) {
        const above = spec.sinks.filter((x) => x.from === k - 1).length, mine = spec.sinks.filter((x) => x.from === k).sort((a, b) => a.s - b.s);
        while (mine.length > Math.max(1, above)) { drop(mine.pop()!.id); trimmed = true; }
      }
      if (trimmed) { course = null; continue; }
      if (!process.env.PLAN_VET) break;
      const bad = vetColony(course, materialId);
      dbg(id, 'vet', JSON.stringify(bad));
      if (!bad.length) break;
      for (const b of bad) drop(b);
      for (;;) {
        let n = spec.levels.length;
        const k0 = [...Array(n).keys()].map((k) => k + 1).find((k) => !spec.sinks.some((x) => x.from === k - 1));
        if (k0) { spec = { ...spec, levels: spec.levels.slice(0, k0 - 1) }; n = k0 - 1; }
        spec = { ...spec, sinks: spec.sinks.filter((x) => x.from < n), risers: spec.risers.filter((r) => r.from >= 1 && r.from <= n) };
        if (!n) return null;
        const start = [0, ...[...Array(n).keys()].map((k) => Math.min(...spec.sinks.filter((x) => x.from === k).map((x) => x.s)))];
        const early = [...spec.sinks, ...spec.risers].filter((x) => x.from >= 1 && x.s < start[x.from] + 320);
        if (!early.length) break;
        for (const x of early) drop(x.id);
      }
      course = null;
      continue;
    }
    course = null;
    const ids = tubeIds();
    const hit = cl.find(([a, b]) => ids.has(a) || ids.has(b));
    if (!hit) {
      // a level's plunge from its first sinkhole runs into the level above it: start it at the next one
      const entryClash = cl.find(([a, b, , s]) => spec.levels.some((l, i) => l.id === b && i > 0 && s < 420 && spec.levels[i - 1].id === a));
      if (entryClash) {
        const kk = spec.levels.findIndex((l) => l.id === entryClash[1]);
        const from = spec.sinks.filter((x) => x.from === kk).sort((x, y) => x.s - y.s);
        if (from.length > 1) { drop(from[0].id); continue; }
      }
      // a level runs into something: bridge that stretch of the main course, keep tubes away, plan again
      if (autoB >= 3) return null;
      autoB++;
      const t = cl[0][2], main = base.main;
      let k = 0;
      while (k + 1 < main.segmentStarts.length && main.segmentStarts[k + 1].s <= t) k++;
      const seg = [k, k - 1, k + 1].find((j) => j >= 0 && j < main.layout.segments.length && !extraB.includes(`#${j}`));
      if (seg !== undefined) extraB.push(`#${seg}`);
      avoid.push([t - 320, t + 120]);
      try { spec = plan2(); } catch (e) { dbg(id, 'replan failed', String(e)); return null; }
      continue;
    }
    // flip the clashing chute or riser to its other side; if it was flipped before, drop it
    const cid = ids.has(hit[0]) ? hit[0] : hit[1];
    const culprit = [...spec.risers, ...spec.sinks].find((x) => x.id === cid)!;
    if (!(culprit as { flipped?: boolean }).flipped && culprit.side) {
      spec = { ...spec, sinks: spec.sinks.map((s) => (s.id === cid ? { ...s, side: (-(s.side ?? 1)) as 1 | -1, flipped: true } as ColonySinkSpec : s)), risers: spec.risers.map((r) => (r.id === cid ? { ...r, side: (-r.side) as 1 | -1, flipped: true } as ColonyRiserSpec : r)) };
    } else drop(cid);
  }
  if (!course) return null;
  const clean = (x: object) => { const { flipped: _f, ...r } = x as { flipped?: boolean }; return r; };
  spec = { ...spec, sinks: spec.sinks.map(clean) as ColonySinkSpec[], risers: spec.risers.map(clean) as ColonyRiserSpec[] };
  const nL = spec.levels.length;
  const per = [0, 1, 2].map((k) => spec.sinks.filter((s) => s.from === k).length), rs = [1, 2, 3].map((k) => spec.risers.filter((r) => r.from === k).length);
  if (per.slice(0, nL).some((n) => n === 0)) return null;
  const exM = Math.max(...course.colony!.extra);
  // (most sinkholes up top, ways back up count double, and shallower is better)
  const score = per[0] * 1.2 + per[1] + per[2] * 0.8 + (rs[0] + rs[1] + rs[2]) * 1.6 + (rs[0] ? 1.5 : 0) - exM / 60;
  return { spec, score, line: `${id}: main ${course.main.length.toFixed(0)} m, caps ${caps.join('/')}; sinkholes ${per.join('/')}/0, risers ${rs.join('/')}; extra depth max ${exM.toFixed(0)} m; ${JSON.stringify(v)}; dropped ${dropped.join(',') || 'none'}` };
}

it('plan the colonies', () => {
  const file = 'src/courses/colonyData.ts';
  let prev: Record<string, ColonySpec> = {};
  try { prev = JSON.parse(readFileSync(file, 'utf8').split('= ')[1].replace(/;\s*$/, '')); } catch { /* first run */ }
  const times = JSON.parse(process.env.PLAN_TIMES ?? '{}') as Record<string, number>;
  const report: string[] = [];
  const out: Record<string, ColonySpec> = { ...prev };
  const variants: Variant[] = [];
  for (const depth of (process.env.PLAN_DEPTHS ?? '45').split(',').map(Number)) for (const pre of (process.env.PLAN_PRE ?? '9999,300').split(',').map(Number)) for (const spacing of (process.env.PLAN_SPACINGS ?? '640,560,720,600').split(',').map(Number)) for (const w of (process.env.PLAN_WEAVES ?? '').split(',').filter(Boolean).map(Number).concat(process.env.PLAN_WEAVES ? [] : [NaN])) variants.push({ pre, spacing, depth, ...(Number.isFinite(w) ? { weave: w } : {}) });
  for (const c of CATALOG) {
    if (ONLY && !ONLY.includes(c.id)) continue;
    const lay = c.layout();
    const base = new Course({ ...lay, colony: undefined, pits: undefined });
    // the slow currents, from how fast AUTO rides the course above (middle pace)
    const avg = times[c.id] ? base.main.length / times[c.id] : 70;
    const caps: [number, number, number] = [Math.round(avg * 0.78), Math.round(avg * 0.66), Math.round(avg * 0.54)];
    let best: ReturnType<typeof solve> = null;
    for (const v of variants) {
      const r = solve(c.id, lay, base, caps, v, c.materialId);
      dbg(c.id, 'variant', JSON.stringify(v), r ? `score ${r.score.toFixed(1)}: ${r.line}` : 'FAILED');
      if (r && (!best || r.score > best.score)) best = r;
      if (best && process.env.PLAN_FIRST) break;
    }
    if (!best) { report.push(`${c.id}: NO CLEAN PLAN (kept the old one)`); continue; }
    report.push(best.line);
    out[c.id] = best.spec;
  }
  writeFileSync(process.env.PLAN_REPORT ?? '/tmp/colony-plan.txt', report.join('\n'));
  if (process.env.PLAN_OUT) { writeFileSync(process.env.PLAN_OUT, JSON.stringify(Object.fromEntries(Object.entries(out).filter(([k]) => !ONLY || ONLY.includes(k))))); return; }
  writeFileSync(file, `/**\n * GENERATED by tools/colony-plan.test.ts (npm run colony-plan): every world's colony, its\n * levels, sinkholes and risers. Do not edit by hand. See track/colony.ts.\n */\nimport type { ColonySpec } from '../track/colony';\n\nexport const COLONY_DATA: Record<string, ColonySpec> = ${JSON.stringify(out, null, 1)};\n`);
});
