import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { splitFill, Course, PIT, Track, TrackProjector } from '../src/track/track';
import { ProPilot } from '../src/game/proPilot';
import { BallPhysics } from '../src/physics/ball';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { Autopilot } from '../src/game/autopilot';
import { CATALOG } from '../src/commerce/catalog';
import { clashes } from '../tools/colony-clash';

/**
 * Course validation: every course in the catalog must be completable by the
 * autopilot (which only uses player inputs) within a time limit.
 */
describe('courses are completable', () => {
  for (const c of CATALOG) {
    it(`${c.world}: ${c.name}`, () => {
      const tr = new Track(c.layout());
      const run = new Run(tr, MATERIALS[c.materialId]);
      const ap = new Autopilot(tr);
      run.launch();
      for (let f = 0; f < 60 * 300 && run.phase !== 'finished'; f++) {
        run.update(1 / 60, ap.decide(run.ball));
        run.pendingEvents.length = 0;
      }
      expect(run.phase).toBe('finished');
      expect(run.falls).toBeLessThanOrEqual(2);
      if (c.id === 'wood') expect(run.falls).toBe(0);
    });
  }
});

describe('the ball never passes THROUGH a wall', () => {
  // Flying out over the top (off a built-up wall, out of a pipe as it opens, a
  // big air) is part of the game now. What must never happen is the ball going
  // from inside the gutter to beside it without rising over the wall top.
  const wood = CATALOG.find((c) => c.id === 'wood')!;
  for (const steer of [-1, 0, 1]) {
    it(`steering held at ${steer} through Timberline Run`, () => {
      const tr = new Track(wood.layout());
      const run = new Run(tr, MATERIALS.wood);
      const ap = new Autopilot(tr);
      run.launch();
      const nearGap = (s: number) => { for (let d = -60; d <= 10; d += 2) if (tr.isGap(s + d)) return true; return false; };
      let throughWall = 0, inside = true, wentOver = false;
      for (let f = 0; f < 60 * 150 && run.phase !== 'finished'; f++) {
        const a = ap.decide(run.ball);
        run.update(1 / 60, { ...a, steer });
        run.pendingEvents.length = 0;
        if (run.phase !== 'running') { inside = true; wentOver = false; continue; }
        const b = run.ball, pr = b.proj;
        const W = b.track.halfWidthAt(pr.s);
        const top = Math.max(...b.track.wallsAt(pr.s));
        if (pr.y > top - 0.5 || b.track.tubeAt(pr.s) > 0.05 || b.track.isTunnel(pr.s)) wentOver = true;
        const nowInside = Math.abs(pr.x) < W - 0.3 && pr.y < top;
        const beside = Math.abs(pr.x) > W + 0.3 && pr.y > 0 && pr.y < top - 0.5;
        if (inside && beside && !wentOver && !nearGap(pr.s)) throughWall++;
        if (nowInside) { inside = true; wentOver = false; } else if (beside) inside = false;
      }
      expect(throughWall).toBe(0);
    });
  }
});

// (v13) The High Road is parked: it was reached by jumping up into it, and the lid keeps
// the ball on the track now.
describe.skip('High Road branch (Timberline Run)', () => {
  const lay = CATALOG.find((c) => c.id === 'wood')!.layout();
  const attempt = (v0: number, jumps: number) => {
    const course = new Course(lay);
    const kick = course.main.segmentStarts.find((g) => g.label === 'highKicker')!.s;
    const b = new BallPhysics(course, MATERIALS.wood);
    const HR = course.all.findIndex((t) => t.layout.id === 'highroad');
    b.placeAt(kick - 40, v0);
    let jumped = false, t2 = -1, topT = 0, backOnMain = false, rode = false;
    for (let i = 0; i < 240 * 30; i++) {
      let jump = false;
      if (jumps > 0 && !jumped && b.activeIndex === 0 && b.mainProj.s > kick + 14) { jump = true; jumped = true; if (jumps > 1) t2 = i + 60; }
      if (i === t2) jump = true;
      const steer = Math.max(-1, Math.min(1, -b.proj.x * 0.5 - b.v.dot(b.proj.R) * 0.3));
      b.step(1 / 240, { steer, magnet: false, jump, driveLevel: 1 }); b.events.length = 0;
      if (b.activeIndex === HR && b.contact && b.proj.y > 0 && b.proj.y < 3) topT += 1 / 240;
      if (topT > 4) rode = true;
      if (rode && b.activeIndex === 0 && b.contact && b.mainProj.y < 3) { backOnMain = true; break; }
    }
    return { rode, backOnMain, brS: +b.projs[HR].s.toFixed(0), act: b.activeIndex, mainS: +b.mainProj.s.toFixed(0), mainY: +b.mainProj.y.toFixed(1) };
  };
  it('without a jump you stay on the main gutter', () => { expect(attempt(26, 0).rode).toBe(false); });
  it('at moderate speed a single jump is not enough', () => { expect(attempt(22, 1).rode).toBe(false); });
  it('at moderate speed a double jump reaches the High Road, which drops you back into the main gutter', () => {
    const r = attempt(22, 2); expect(r.rode).toBe(true); expect(r.backOnMain).toBe(true);
  });
  it('at high speed one jump off the ramp is enough (speed is rewarded)', () => {
    const r = attempt(32, 1); expect(r.rode).toBe(true); expect(r.backOnMain).toBe(true);
  });
});

describe.skip('tractor beam picks the track beneath you (used the parked High Road)', () => {
  it('a toss above the High Road comes down onto the High Road, not the main gutter far below', () => {
    const course = new Course(CATALOG.find((c) => c.id === 'wood')!.layout());
    const HR = course.all.findIndex((t) => t.layout.id === 'highroad');
    const b = new BallPhysics(course, MATERIALS.wood);
    b.placeAt(60, 20, 0, HR);
    b.p.addScaledVector(b.proj.U, 12); b.v.addScaledVector(b.proj.U, 6);
    let landedOn = -1;
    for (let i = 0; i < 240 * 3 && landedOn < 0; i++) {
      b.step(1 / 240, { steer: 0, magnet: true, jump: false, driveLevel: 0 }); b.events.length = 0;
      if (i > 20 && b.contact) landedOn = b.activeIndex;
    }
    expect(landedOn).toBe(HR);
  });
});

describe('The Burrow: a full tube (Timberline Run)', () => {
  const course = new Course(CATALOG.find((c) => c.id === 'wood')!.layout());
  const at = (label: string) => course.main.segmentStarts.find((g) => g.label === label)!.s;
  it('the gutter curls into a closed pipe and opens again', () => {
    expect(course.main.tubeAt(at('burrowIn'))).toBe(0);
    expect(course.main.tubeAt(at('darkLine') + 20)).toBe(1);
    expect(course.main.tubeAt(at('burrowOut') + 30)).toBe(0);
  });
  it('steering hard rolls you up the wall and over the roof of the pipe', () => {
    const b = new BallPhysics(course, MATERIALS.wood);
    b.placeAt(at('burrow') + 5, 24);
    let maxY = -1e9;
    for (let i = 0; i < 240 * 3; i++) { b.step(1 / 240, { steer: 1, magnet: true, jump: false, driveLevel: 1 }); b.events.length = 0; maxY = Math.max(maxY, b.proj.y); }
    expect(maxY).toBeGreaterThan(9);         // the roof is ~13 m up
  });
});

/**
 * PITFALLS (v21): sinkholes. Every pit on Timberline Run, ridden in at a middle
 * speed: line up in the middle and jump just before it and you stay on; ride the
 * wall round it and you stay on; roll on and you go down the hole into the lower
 * route, deep below, which carries you round and back in, slower. Never a lost
 * ball any way.
 */
describe('the colony under Timberline Run (v23)', () => {
  const lay = CATALOG.find((c) => c.id === 'wood')!.layout();
  const course = new Course(lay);
  const levelOf = (k: number) => { const g = course.all[k].layout.guide; return !g ? 0 : g.kind === 'level' ? g.level : -1; };
  const centre = (b: BallPhysics) => Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12)));

  it('three levels under the course, each a course of its own to its own finish; the most sinkholes on top, fewer below, none at the bottom; a way back up from every lower level', () => {
    expect(course.levelIndex.length).toBe(4);
    const count = [0, 1, 2, 3].map((k) => course.sinks.filter((s) => levelOf(s.gutter) === k).length);
    expect(count[0]).toBeGreaterThanOrEqual(10);
    expect(count[1]).toBeGreaterThanOrEqual(5);
    expect(count[2]).toBeGreaterThanOrEqual(3);
    expect(count[3]).toBe(0);
    expect(count[0]).toBeGreaterThan(count[1]); expect(count[1]).toBeGreaterThan(count[2]);
    expect(course.sinks.length).toBeGreaterThanOrEqual(18);
    for (const k of [1, 2, 3]) {
      const lv = course.all[course.levelIndex[k]];
      expect(lv.layout.finishLine, `${lv.layout.id} has a finish`).toBe(true);
      expect(lv.tAtS(lv.length), `${lv.layout.id} runs to the end`).toBeGreaterThan(course.main.length - 10);
      expect(course.risers.some((r) => r.from === course.levelIndex[k]), `a way up from ${lv.layout.id}`).toBe(true);
    }
    // every tube starts on the floor above and ends exactly on the gutter it joins
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), e = new Vector3();
    for (const sk of course.sinks) {
      const r = course.all[sk.route], up = course.all[sk.gutter];
      up.frameAtS(sk.s0, P, T, U, R);
      expect(new Vector3(r.P[0], r.P[1], r.P[2]).distanceTo(P), `${sk.id} starts on the floor`).toBeLessThan(0.6);
      expect(sk.len, `${sk.id} hole`).toBeGreaterThan(35);
      if (sk.entry) continue;
      course.all[sk.lower].frameAtS(sk.mergeS, P, T, U, R);
      e.set(r.P[(r.n - 1) * 3], r.P[(r.n - 1) * 3 + 1], r.P[(r.n - 1) * 3 + 2]);
      expect(e.distanceTo(P), `${sk.id} closes onto the level below`).toBeLessThan(0.6);
    }
    for (const rs of course.risers) {
      const r = course.all[rs.route];
      course.all[rs.to].frameAtS(rs.mergeS, P, T, U, R);
      e.set(r.P[(r.n - 1) * 3], r.P[(r.n - 1) * 3 + 1], r.P[(r.n - 1) * 3 + 2]);
      expect(e.distanceTo(P), `${rs.id} closes onto the level above`).toBeLessThan(0.6);
    }
  });

  it('nothing runs into anything: every gutter and tube keeps clear of every other, away from where they meet', () => {
    const all = course.all;
    const near = (k: number, o: number, s: number) => course.junctions.some((j) => (j.a === k && j.b === o && s > j.aS[0] - 40 && s < j.aS[1] + 40) || (j.b === k && j.a === o && s > j.bS[0] - 40 && s < j.bS[1] + 40));
    const cell = 30, grid = new Map<string, [number, number][]>();
    all.forEach((t, k) => { for (let i = 0; i < t.n; i += 6) { const key = `${Math.floor(t.P[i * 3] / cell)},${Math.floor(t.P[i * 3 + 2] / cell)}`; (grid.get(key) ?? grid.set(key, []).get(key)!).push([k, i]); } });
    const projs = all.map((t) => new TrackProjector(t));
    const P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), q = new Vector3();
    const bad: string[] = [];
    all.forEach((tr, k) => {
      if (!tr.layout.guide) return; // (the colony against everything; the course above was checked before it)
      for (let s = 0; s < tr.length; s += 6) {
        tr.frameAtS(s, P, T, U, R);
        const pf = tr.profileAt(s), ring = [[0, -pf.th], [pf.a + pf.rc + pf.th, pf.rc], [-(pf.a + pf.rc + pf.th), pf.rc], [0, pf.H + pf.a + pf.rc + pf.th], [3, -pf.th], [-3, -pf.th]];
        const cands = new Set<number>(), cx = Math.floor(P.x / cell), cz = Math.floor(P.z / cell);
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [o, i] of grid.get(`${cx + dx},${cz + dz}`) ?? []) if (o !== k && !cands.has(o)) { cands.add(o); projs[o].hint = i; }
        for (const o of cands) {
          if (near(k, o, s)) continue;
          const ot = all[o], pr = projs[o];
          for (const [x, y] of ring) {
            q.copy(P).addScaledVector(R, x).addScaledVector(U, y);
            pr.project(q.x, q.y, q.z);
            if (Math.abs(pr.along) > 2 || pr.s < 1 || pr.s > ot.length - 1 || near(o, k, pr.s)) continue;
            const top = ot.tubeAt(pr.s) > 0.5 ? 1e9 : Math.max(...ot.wallsAt(pr.s)) + 3;
            const inside = pr.y < top ? ot.channelDepthLocal(pr.s, pr.x, pr.y) : -1;
            if (inside > -0.5 || ot.sdfLocal(pr.s, pr.x, pr.y, false, true) < 0.5) { bad.push(`${tr.layout.id}@${s} x ${ot.layout.id}@${pr.s.toFixed(0)}`); break; }
          }
        }
      }
    });
    expect(bad.slice(0, 8)).toEqual([]);
  }, 120000);

  it('where tubes merge or fork, the shared hollow is watertight: no way out through its floor, walls or roof', () => {
    const run = new Run(new Course(lay), MATERIALS.wood);
    run.launch();
    const b = run.ball as unknown as { p: Vector3; activeIndex: number; track: Track; proj: TrackProjector; projs: TrackProjector[]; placeAt: (s: number, v: number, x: number, k: number) => void; sdfAndNormal: (o: Vector3) => number };
    const cs = run.course, P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), n = new Vector3();
    let checked = 0;
    for (const j of cs.junctions) {
      if (j.sink || !(cs.all[j.a].layout.guide || cs.all[j.b].layout.guide)) continue;
      if (cs.all[j.a].tubeAt((j.aS[0] + j.aS[1]) / 2) < 0.5) continue;
      for (const [k, [s0, s1]] of [[j.b, j.bS], [j.a, j.aS]] as [number, [number, number]][]) {
        const tr = cs.all[k];
        for (let s = s0 + 3; s < s1 - 1; s += 10) {
          b.placeAt(s, 30, 0, k);
          tr.frameAtS(s, P, T, U, R);
          for (let a = 0; a < 16; a++) {
            const th = (a / 16) * Math.PI * 2;
            let hit = false;
            for (let r = 0; r < 34 && !hit; r += 0.12) {
              b.p.copy(P).addScaledVector(R, Math.cos(th) * r).addScaledVector(U, 2 + Math.sin(th) * r);
              b.activeIndex = k; b.track = tr; b.proj = b.projs[k];
              b.proj.project(b.p.x, b.p.y, b.p.z);
              hit = b.sdfAndNormal(n) < 0;
            }
            if (!hit && tr.tubeAt(s) > 0.999) expect.fail(`${tr.layout.id} at ${s.toFixed(0)}: a way out at ${(th * 180 / Math.PI).toFixed(0)}°`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  }, 180000);

  // one ride from 160 m before a sinkhole: roll in, or jump it (and flick again at the top)
  const ride = (sk: (typeof course.sinks)[number], how: 'roll' | 'jump', v = 60) => {
    const run = new Run(new Course(lay), MATERIALS.wood);
    run.launch();
    const b = run.ball;
    run.place(Math.max(2, sk.s0 - 160), v, 0, sk.gutter);
    let jumped = false, dj = false, down = false, offFloor = 0;
    for (let f = 0; f < 240 * 14; f++) {
      const s = b.activeIndex === sk.gutter ? b.proj.s : -1;
      const press = how === 'jump' && ((!jumped && b.contact && s > sk.s0 - 6 && s < sk.s0) || (jumped && !dj && !b.contact && b.v.dot(b.proj.U) < 0.5));
      if (press && jumped) dj = true;
      run.update(1 / 240, { steer: centre(b), magnet: false, jump: press, driveLevel: 1 });
      run.pendingEvents.length = 0;
      if (press && !jumped && b.v.dot(b.proj.U) > 4) jumped = true;
      const g = b.track.layout.guide;
      if ((b.activeIndex === sk.route || b.activeIndex === sk.lower) && b.proj.s > course.all[sk.route].holeLen + 40) down = true;
      if (g && g.kind !== 'riser' && b.activeIndex === sk.route && b.proj.s > course.all[sk.route].holeLen && b.proj.s < 220 && !b.contact && b.proj.y > 3) offFloor += 1 / 240;
      // past the hole on the gutter above: made it
      if (b.activeIndex === sk.gutter && b.proj.s > sk.s0 + sk.len + 30) break;
      if (down && b.proj.s > course.all[sk.route].holeLen + 200) break;
    }
    return { down, falls: run.falls, offFloor };
  };
  for (const sk of course.sinks) {
    it(`${sk.name}: jump it (a double jump) and you stay up; roll in and you go down to the level below, smoothly, never lost`, () => {
      const stay = ride(sk, 'jump'), fall = ride(sk, 'roll');
      expect(stay.down, 'jumped: stayed up').toBe(false);
      expect(fall.down, 'rolled in: down a level').toBe(true);
      expect(fall.offFloor, 'rolled in: down the plunge on the floor, not flying through the tube').toBeLessThan(0.4);
      expect(stay.falls + fall.falls, 'a sinkhole is a way down, never a lost ball').toBe(0);
    }, 60000);
  }

  for (const rs of course.risers) {
    it(`${rs.name}: keep to its side and follow it, and you climb back up a level; ride on by and you stay down`, () => {
      const go = (take: boolean) => {
        const run = new Run(new Course(lay), MATERIALS.wood);
        run.launch();
        const b = run.ball, from = course.all[rs.from];
        run.place(Math.max(2, rs.s0 - 140), from.layout.speedCap ?? 50, 0, rs.from);
        for (let f = 0; f < 240 * 25; f++) {
          const s = b.activeIndex === rs.from ? b.proj.s : -1, rp = b.projs[rs.route];
          rp.project(b.p.x, b.p.y, b.p.z);
          const inFork = take && Math.abs(rp.along) < 3 && rp.s > 2 && rp.s < 200;
          const lineUp = take && s > rs.s0 - 150 && s < rs.s0 + 2;
          const steer = inFork ? Math.max(-1, Math.min(1, ((rp.s < 50 ? rs.side * 3 : 0) - rp.x) * 0.45 - b.v.dot(rp.R) * 0.15))
            : Math.max(-1, Math.min(1, ((lineUp ? rs.side * (from.profile.a + 1.2) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
          run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 });
          run.pendingEvents.length = 0;
          if (b.activeIndex === rs.to && b.proj.s > rs.mergeS + 30) return { up: true, falls: run.falls };
          if (b.activeIndex === rs.from && b.proj.s > rs.s0 + 600) return { up: false, falls: run.falls };
        }
        return { up: false, falls: run.falls };
      };
      const up = go(true), by = go(false);
      expect(up.up, 'followed it: up a level').toBe(true);
      expect(by.up, 'rode on by: still down').toBe(false);
      expect(up.falls + by.falls).toBe(0);
    }, 60000);
  }

  it('each level down is slower: AUTO over the same stretch of course takes longer the deeper it is', () => {
    const t0 = 4250, t1 = 5250, times: number[] = [];
    for (const k of [0, 1, 2, 3]) {
      const run = new Run(new Course(lay), MATERIALS.wood);
      run.launch();
      const gi = course.levelIndex[k], tr = course.all[gi], b = run.ball;
      run.place(tr.sAtT(t0), k ? tr.layout.speedCap! : 70, 0, gi);
      const pp = new ProPilot(); pp.pace = 0.5; pp.chaseOrbs = false; pp.takeRisers = false;
      let t = 0;
      for (let f = 0; f < 120 * 120; f++) {
        run.update(1 / 120, pp.decide(b, 1 / 120)); run.pendingEvents.length = 0; t += 1 / 120;
        if (b.track.tAtS(b.proj.s) > t1) break;
      }
      times.push(t);
    }
    expect(times[1], `${times.map((x) => x.toFixed(1)).join(' < ')}`).toBeGreaterThan(times[0]);
    expect(times[2]).toBeGreaterThan(times[1]);
    expect(times[3]).toBeGreaterThan(times[2]);
  }, 120000);

  it('every level has its own finish line: ride one to the end and the run finishes there', () => {
    for (const k of [1, 2, 3]) {
      const run = new Run(new Course(lay), MATERIALS.wood);
      run.launch();
      const gi = course.levelIndex[k], tr = course.all[gi];
      run.place(tr.length - 300, 40, 0, gi);
      for (let f = 0; f < 120 * 30 && run.phase !== 'finished'; f++) { run.update(1 / 120, { steer: centre(run.ball), magnet: false, jump: false, driveLevel: 1 }); run.pendingEvents.length = 0; }
      expect(run.phase, tr.layout.id).toBe('finished');
      expect(run.finishRoute).toBe(gi);
    }
  });
});

/**
 * (v24) THE COLONY UNDER EVERY WORLD, laid out by tools/colony-plan.test.ts: three levels,
 * the most sinkholes on top, none at the bottom, risers back up. Nothing runs into anything;
 * roll into any sinkhole and you go down a level, jump it and you stay up, never a lost ball;
 * follow any riser and you climb a level; every level rides to its own finish.
 */
describe('the colony under every world (v24)', () => {
  for (const c of CATALOG) {
    if (c.id === 'wood') continue;
    const lay = c.layout();
    if (!lay.colony) continue;
    const course = new Course(lay);
    const levelOf = (k: number) => { const g = course.all[k].layout.guide; return !g ? 0 : g.kind === 'level' ? g.level : -1; };
    const centre = (b: BallPhysics) => Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12)));
    it(`${c.world}: levels under the course, no more sinkholes each level down, none at the bottom; every level to its own finish; nothing runs into anything`, () => {
      const n = course.levelIndex.length;
      expect(n).toBeGreaterThanOrEqual(2);
      const count = course.levelIndex.map((_, k) => course.sinks.filter((s) => levelOf(s.gutter) === k).length);
      for (let k = 0; k < n - 1; k++) expect(count[k], count.join('/')).toBeGreaterThanOrEqual(Math.max(1, count[k + 1]));
      expect(count[n - 1]).toBe(0);
      for (let k = 1; k < n; k++) expect(course.all[course.levelIndex[k]].tAtS(course.all[course.levelIndex[k]].length)).toBeGreaterThan(course.main.length - 10);
      expect(new Set(course.all.map((t) => t.layout.id)).size, 'every gutter has its own id').toBe(course.all.length);
      // (nothing leaves a level before it's even begun: past its own plunge in)
      for (const sk of course.sinks) if (levelOf(sk.gutter) > 0) expect(sk.s0, sk.id).toBeGreaterThan(250);
      for (const rs of course.risers) expect(rs.s0, rs.id).toBeGreaterThan(250);
      expect(clashes(course).slice(0, 4)).toEqual([]);
    }, 120000);
    const ride = (sk: (typeof course.sinks)[number], how: 'roll' | 'jump' | 'wallL' | 'wallR') => {
      const run = new Run(course, MATERIALS[c.materialId]);
      run.launch();
      const b = run.ball;
      run.place(Math.max(2, sk.s0 - 160), 60, 0, sk.gutter);
      let jumped = false, dj = false, down = false;
      for (let f = 0; f < 240 * 14; f++) {
        const s = b.activeIndex === sk.gutter ? b.proj.s : -1;
        const press = how === 'jump' && ((!jumped && b.contact && s > sk.s0 - 6 && s < sk.s0) || (jumped && !dj && !b.contact && b.v.dot(b.proj.U) < 0.5));
        if (press && jumped) dj = true;
        const wall = (how === 'wallL' || how === 'wallR') && s > sk.s0 - 150 && s < sk.s0 + sk.len + 5;
        run.update(1 / 240, { steer: wall ? (how === 'wallL' ? -1 : 1) : centre(b), magnet: false, jump: press, driveLevel: 1 });
        run.pendingEvents.length = 0;
        if (press && !jumped && b.v.dot(b.proj.U) > 4) jumped = true;
        if ((b.activeIndex === sk.route || b.activeIndex === sk.lower) && b.proj.s > course.all[sk.route].holeLen + 40) down = true;
        if (b.activeIndex === sk.gutter && b.proj.s > sk.s0 + sk.len + 30) break;
        if (down && b.proj.s > course.all[sk.route].holeLen + 200) break;
      }
      return { down, falls: run.falls };
    };
    it(`${c.world}: roll into any sinkhole and you go down a level; jump it (or ride a wall round it) and you stay up; never lost`, () => {
      const bad: string[] = [];
      for (const sk of course.sinks) {
        const fall = ride(sk, 'roll');
        let stay = ride(sk, 'jump');
        for (const w of ['wallL', 'wallR'] as const) if (stay.down) stay = ride(sk, w);
        if (!fall.down || stay.down || fall.falls + stay.falls) bad.push(`${sk.id}: roll ${fall.down ? 'down' : 'STAYED'}, jump/wall ${stay.down ? 'DOWN' : 'stayed'}, lost ${fall.falls + stay.falls}`);
      }
      expect(bad).toEqual([]);
    }, 600000);
    it(`${c.world}: follow a riser and you climb a level; ride on by and you stay down`, () => {
      const bad: string[] = [];
      for (const rs of course.risers) {
        const go = (take: boolean) => {
          const run = new Run(course, MATERIALS[c.materialId]);
          run.launch();
          const b = run.ball, from = course.all[rs.from];
          run.place(Math.max(2, rs.s0 - 140), from.layout.speedCap ?? 50, 0, rs.from);
          for (let f = 0; f < 240 * 25; f++) {
            const s = b.activeIndex === rs.from ? b.proj.s : -1, rp = b.projs[rs.route];
            rp.project(b.p.x, b.p.y, b.p.z);
            const inFork = take && Math.abs(rp.along) < 3 && rp.s > 2 && rp.s < 200;
            const lineUp = take && s > rs.s0 - 150 && s < rs.s0 + 2;
            const steer = inFork ? Math.max(-1, Math.min(1, ((rp.s < 50 ? rs.side * 3 : 0) - rp.x) * 0.45 - b.v.dot(rp.R) * 0.15))
              : Math.max(-1, Math.min(1, ((lineUp ? rs.side * (from.profile.a + 1.2) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
            run.update(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 });
            run.pendingEvents.length = 0;
            if (b.activeIndex === rs.to && b.proj.s > rs.mergeS + 30) return { up: true, falls: run.falls };
            if (b.activeIndex === rs.from && b.proj.s > rs.s0 + 600) return { up: false, falls: run.falls };
          }
          return { up: false, falls: run.falls };
        };
        const up = go(true), by = go(false);
        if (!up.up || by.up || up.falls + by.falls) bad.push(`${rs.id}: take ${up.up ? 'up' : 'STAYED'}, pass ${by.up ? 'UP' : 'stayed'}, lost ${up.falls + by.falls}`);
      }
      expect(bad).toEqual([]);
    }, 600000);
  }
});

describe('every world: routes can be ridden to their finish (side arms rejoin cleanly)', () => {
  for (const c of CATALOG) {
    if (c.id === 'wood') continue;
    it(`${c.world}: ${c.name}`, () => {
      const course = new Course(c.layout());
      for (const e of course.rejoinError) expect(e).toBeLessThan(6);
      // ride each branch from just past its split to back on the main course
      for (let bi = 1; bi < course.all.length; bi++) {
        const br = course.all[bi];
        if (br.layout.guide) continue; // (the colony's tubes: see 'the colony under every world')
        const j = course.junctions.find((x) => x.b === bi)!;
        const toFinish = !!br.layout.finishLine;
        if (toFinish) {
          // a full run down the route with the autopilot (jumps, magnet and all) to its own finish line
          const run = new Run(course, MATERIALS[c.materialId]);
          const ap = new Autopilot(course.main);
          run.launch();
          run.ball.placeAt(j.bS[1] + 4, 24, 0, bi);
          for (let f = 0; f < 60 * 300 && run.phase !== 'finished'; f++) { run.update(1 / 60, ap.decide(run.ball)); run.pendingEvents.length = 0; }
          expect(run.phase, `${br.layout.id} finished`).toBe('finished');
          expect(run.finishRoute, `${br.layout.id} finished on a route, not the main course`).toBeGreaterThan(0);
          expect(run.falls, `${br.layout.id} falls`).toBeLessThanOrEqual(2);
          continue;
        }
        const b = new BallPhysics(course, MATERIALS[c.materialId]);
        b.placeAt(j.bS[1] + 4, 22, 0, bi);
        let ok = false, minDepth = 1e9;
        for (let i = 0; i < 240 * (toFinish ? 160 : 40); i++) {
          const steer = Math.max(-1, Math.min(1, -b.proj.x * 0.5 - b.v.dot(b.proj.R) * 0.3));
          b.step(1 / 240, { steer, magnet: false, jump: false, driveLevel: 1 }); b.events.length = 0;
          let dep = -1e9;
          for (let k = 0; k < b.tracks.length; k++) { const p = b.projs[k]; p.project(b.p.x, b.p.y, b.p.z); if (Math.abs(p.along) < 3) dep = Math.max(dep, b.tracks[k].channelDepthLocal(p.s, p.x, p.y)); }
          minDepth = Math.min(minDepth, dep);
          // an alternate route runs to its own finish line; a side arm merges back
          if (toFinish && b.activeIndex === bi && b.proj.s > br.length - 62) { ok = true; break; }
          if (!toFinish && b.activeIndex === 0 && b.mainProj.s > (course.junctions.filter((x) => x.b === bi).pop()!.aS[1] + 20)) { ok = true; break; }
        }
        expect(ok, `${br.layout.id} ${toFinish ? 'reaches its finish' : 'rejoins'}`).toBe(true);
        expect(minDepth, `${br.layout.id} stays in the gutter`).toBeGreaterThan(-0.3);
      }
    });
  }
});

describe('quick reset', () => {
  it('flung far off course, the tractor beam hauls the ball back into the gutter where it left, a bit slower', () => {
    const course = new Course(CATALOG.find((c) => c.id === 'wood')!.layout());
    const run = new Run(course, MATERIALS.wood);
    run.launch();
    const s0 = 690;   // (just before the first turn: no pitfall within reach)
    run.ball.placeAt(s0, 34);
    for (let f = 0; f < 30; f++) run.update(1 / 60, { steer: 0, magnet: false, jump: false, driveLevel: 1 } as any);
    const sLeft = run.ball.mainProj.s;
    // something goes haywire: the ball is thrown 80 m sideways
    run.ball.p.addScaledVector(run.ball.proj.R, 80);
    let t = 0;
    let beamed = false;
    for (let f = 0; f < 240 && !(run.phase === 'running' && t > 0.05 && !run.ball.recalling && run.ball.proj.x ** 2 < 4 && Math.abs(run.ball.proj.along) < 1); f++) { run.update(1 / 60, { steer: 0, magnet: false, jump: false, driveLevel: 1 } as any); t += 1 / 60; beamed ||= run.ball.recalling; }
    expect(beamed).toBe(true);
    expect(t).toBeLessThan(2.6);
    expect(run.ball.mainProj.s - sLeft).toBeLessThan(45);   // never ahead of where it left (no shortcuts)
    expect(run.ball.mainProj.s - sLeft).toBeGreaterThan(-10);
    expect(run.ball.v.length()).toBeGreaterThan(15);
    expect(run.falls).toBe(1);
  });
});

describe('the lid: the ball stays on the track', () => {
  it('a huge launch never takes the top of the ball above the rim, nor out past the walls (v21)', async () => {
    const { BallPhysics: BP } = await import('../src/physics/ball');
    const course = new Course(CATALOG.find((c) => c.id === 'wood')!.layout());
    const run = new Run(course, MATERIALS.wood);
    run.launch();
    run.ball.placeAt(900, 34);
    for (let f = 0; f < 30; f++) run.update(1 / 60, { steer: 0, magnet: false, jump: false, driveLevel: 1 } as any);
    // up and out over the countryside
    run.ball.v.addScaledVector(run.ball.proj.U, 45).addScaledVector(run.ball.proj.T, 30).addScaledVector(run.ball.proj.R, 18);
    let worstOver = -99, worstSide = -99;
    for (let f = 0; f < 60 * 4; f++) {
      run.update(1 / 60, { steer: 0, magnet: false, jump: false, driveLevel: 1 } as any);
      const b = run.ball, pr = b.proj, tr = b.track;
      if (tr.tubeAt(pr.s) > 0.5) continue;
      // the rim: the wall tops here, or where a built-up wall is tapering away, the highest
      // they've been over the stretch just covered (the lid never shoves a ball down out of a wall ride)
      let top = Math.max(...tr.wallsAt(pr.s), tr.profile.H);
      const look = Math.min(90, 10 + b.v.length() * 0.7);
      for (let d = 4; d <= look; d += 4) top = Math.max(top, ...tr.wallsAt(pr.s - d));
      // (over a pitfall's break and its run-up the lid stands PIT.lidLift higher, so a jump gets its arc)
      worstOver = Math.max(worstOver, pr.y + b.tune.radius - top - (tr.inPitZone(pr.s) ? PIT.lidLift : 0));
      worstSide = Math.max(worstSide, Math.abs(pr.x) - tr.halfWidthAt(pr.s));
    }
    expect(worstOver).toBeLessThanOrEqual(BP.LID.over + 0.05);
    expect(worstSide).toBeLessThan(0);
    expect(run.falls).toBe(0);
  });
});

describe('no high walls before a pipe or a covered tunnel (v21)', () => {
  it('on every gutter of every world, the walls are standard height 35 m before every entrance', () => {
    for (const c of CATALOG) {
      const course = new Course(c.layout());
      for (const tr of course.all) {
        for (let i = 1; i < tr.n; i++) {
          const closed = (j: number) => tr.tubeK[j] > 0.02 || tr.tunnel[j] === 1;
          if (!closed(i) || closed(i - 1)) continue;
          const s = i * tr.ds - 35;
          if (s < 0) continue;
          const [wl, wr] = tr.wallsAt(s);
          expect(Math.max(wl, wr), `${c.id}/${tr.layout.id} entrance at ${(i * tr.ds).toFixed(0)}`).toBeLessThan(tr.profile.H + 0.05);
        }
      }
    }
  });
});

describe('flow: no jolting turns', () => {
  it('every course turns no tighter than the flow limit (outside loops, rolls and solved segments)', async () => {
    const { FLOW } = await import('../src/track/track');
    for (const c of CATALOG) {
      const tr = new Track(c.layout());
      const segs = tr.layout.segments;
      let worst = Infinity, at = '';
      tr.segmentStarts.forEach((g, k) => {
        const seg = segs[k];
        if (seg.loop || seg.roll || seg.exact) return;
        const i0 = Math.round(g.s / tr.ds) + 2, i1 = Math.round((g.s + seg.len) / tr.ds) - 2;
        for (let i = i0; i < i1; i++) {
          const rate = Math.abs(tr.angles[(i + 1) * 3] - tr.angles[(i - 1) * 3]) / (2 * tr.ds) * Math.PI / 180; // rad per m
          if (rate > 1e-6 && 1 / rate < worst) { worst = 1 / rate; at = `${c.id} #${k} ${seg.label ?? ''}`; }
        }
      });
      expect(worst, at).toBeGreaterThan(FLOW.turnR * 0.95);
    }
  });
});

describe('no obstacle is perfectly still', () => {
  it('every obstacle drifts at least a little, so a ball can never sit wedged against one', () => {
    for (const c of CATALOG) {
      const tr = new Track(c.layout());
      for (const o of tr.obstacles) {
        expect(o.move, `${c.id} obstacle at ${o.s.toFixed(0)}`).toBeTruthy();
        expect(Math.abs(o.move!.amp)).toBeGreaterThan(0.2);
      }
    }
  });
});

// (v13) no flying across between routes: the lid keeps the ball in its gutter
describe.skip('air transfer between routes', () => {
  it('from the main gutter you can fly across and land on the route running alongside', () => {
    const course = new Course(CATALOG.find((c) => c.id === 'wood')!.layout());
    const RID = course.all.findIndex((t) => t.layout.id === 'ridge');
    const fork = course.main.segmentStarts.find((g) => g.label === 'woodFork')!.s;
    let landed = -1;
    // launch first (a big air), steer across once you're above the wall, then beam down
    for (const [up, t0, t1] of [[14, 0.45, 1.7], [16, 0.5, 1.8], [18, 0.55, 1.9], [16, 0.4, 2.1]]) {
      const b = new BallPhysics(course, MATERIALS.wood);
      b.placeAt(fork + 2 + 140 + 40, 30);
      b.v.addScaledVector(b.proj.U, up);
      for (let i = 0; i < 240 * 5 && landed < 0; i++) {
        const t = i / 240;
        b.step(1 / 240, { steer: t > t0 && t < t1 ? -1 : 0, magnet: t > t1 - 0.2, jump: false, driveLevel: 0 } as any); b.events.length = 0;
        if (t > 0.5 && b.contact) { if (b.activeIndex === RID) landed = RID; else break; }
      }
      if (landed === RID) break;
    }
    expect(landed).toBe(RID);
  });
});
