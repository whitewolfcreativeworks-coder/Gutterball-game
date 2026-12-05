import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { splitFill, climbFrom, followPhases, Course, PIT, Track, TrackProjector } from '../src/track/track';
import { BallPhysics } from '../src/physics/ball';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { Autopilot } from '../src/game/autopilot';
import { CATALOG } from '../src/commerce/catalog';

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
describe('pitfalls (Timberline Run, v21)', () => {
  const lay = CATALOG.find((c) => c.id === 'wood')!.layout();
  const course = new Course(lay);
  const ride = (pit: (typeof course.pits)[number], how: 'jump' | 'roll' | 'wall') => {
    const run = new Run(new Course(lay), MATERIALS.wood);
    run.launch();
    const b = run.ball;
    if (pit.s0 > 160 || pit.gutter !== 0) run.place(pit.s0 - 160, 60, 0, pit.gutter);
    let jumped = false, down = false, t = 0, deepest = 0;
    const route = course.all[pit.route], above = course.all[pit.gutter];
    for (let f = 0; f < 240 * 50; f++) {
      const s = b.activeIndex === pit.gutter ? b.proj.s : -1;
      const press = how === 'jump' && !jumped && b.contact && s > pit.s0 - 12 && s < pit.s0;
      const lineUp = s > pit.s0 - 250 && s < pit.s0 + 10 && b.contact;
      const wall = how === 'wall' && s > pit.s0 - 150 && s < pit.s0 + pit.len + 5;
      const steer = wall ? 1 : lineUp ? Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12))) : 0;
      run.update(1 / 240, { steer, magnet: false, jump: press, driveLevel: 1 });
      run.pendingEvents.length = 0;
      t += 1 / 240;
      if (press && b.v.dot(b.proj.U) > 4) jumped = true;
      if (b.activeIndex === pit.route && b.proj.s > 60 && b.proj.s < route.length - 90) {
        down = true;
        // how far below the gutter above it went
        const pa = b.projs[pit.gutter];
        if (Math.abs(pa.along) < 3) deepest = Math.min(deepest, pa.y);
      }
      if (b.activeIndex === pit.gutter && b.proj.s > pit.mergeS + 40) return { done: true, down, t, falls: run.falls, deepest, above };
    }
    return { done: false, down, t, falls: run.falls, deepest, above };
  };

  it('sinkholes down to a third level, each a real hole you can see, and every lower route closes exactly onto the gutter above', () => {
    expect(course.pits.filter((p) => p.level === 1).length).toBeGreaterThanOrEqual(4);
    expect(course.pits.some((p) => p.level === 2)).toBe(true);
    for (const p of course.pits) {
      const g = course.all[p.gutter], r = course.all[p.route];
      const end = new Vector3(r.P[(r.n - 1) * 3], r.P[(r.n - 1) * 3 + 1], r.P[(r.n - 1) * 3 + 2]), Q = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3();
      g.frameAtS(p.mergeS, Q, T, U, R);
      expect(end.distanceTo(Q), `${r.layout.id} closes`).toBeLessThan(0.5);
      // a hole tens of metres long; in an open gutter, narrower than it (there's floor and wall
      // to ride round it; in a pipe you roll round the pipe's walls)
      expect(p.len, `${r.layout.id} hole`).toBeGreaterThan(35);
      if (g.tubeAt(p.s0 + p.len / 2) < 0.5) expect(PIT.profile.a + PIT.profile.rc).toBeLessThan(g.halfWidthAt(p.s0 + p.len / 2) - 2);
      // and it goes deep
      let deep = 0;
      for (let s = 0; s < r.length; s += 5) { const i = r.idx(s); deep = Math.max(deep, -((r.P[i * 3 + 1]) - g.P[g.idx(p.s0 + s) * 3 + 1])); }
      expect(deep, `${r.layout.id} depth`).toBeGreaterThan(25);
    }
  });

  it('every lower route keeps clear of the gutter above it (apart from the sinkhole and the merge), and swings out where that gutter holds its bank', () => {
    for (const c of CATALOG) {
      const cs = new Course(c.layout());
      for (const p of cs.pits) {
        const g = cs.all[p.gutter], r = cs.all[p.route], f = r.layout.follow!;
        let lo = 1e9, hi = -1e9;
        // (out to the side in the gutter's banked frame: a big change of bank there would tip
        // the route up or down; a steady bank, as in a spiral, just brings it in on a slant)
        for (let tt = followPhases(f.span, f.drop).sw0; tt <= f.span; tt += 4) { const b = g.angles[g.idx(f.s0 + tt) * 3 + 2]; lo = Math.min(lo, b); hi = Math.max(hi, b); }
        expect(hi - lo, `${r.layout.id}: bank change where it swings out and back`).toBeLessThan(40);
        const pj = new TrackProjector(g); pj.reset(f.s0);
        for (let i = 0; i < r.n; i += 4) {
          const s = i * r.ds;
          if (s > r.length - PIT.junction - 10) break;
          if (s < r.holeLen + 10) continue;
          pj.project(r.P[i * 3], r.P[i * 3 + 1], r.P[i * 3 + 2]);
          if (Math.abs(pj.along) > 3) continue;
          const pf = r.profileAt(s), top = Math.max(...r.wallsAt(s)) + (pf.a + pf.rc) * Math.sin(r.tubeAt(s) * Math.PI / 2);
          const side = Math.abs(pj.x) - g.halfWidthAt(pj.s) - r.halfWidthAt(s), under = -(pj.y + top + 0.4);
          expect(Math.max(side, under), `${r.layout.id} at ${s.toFixed(0)}`).toBeGreaterThan(0.3);
        }
      }
    }
  });

  it('where a lower route merges back into a pipe, the shared hollow is watertight: no way out through its floor, walls or roof (v22)', () => {
    // (rays out from the middle of the shared hollow, every 4 m along both gutters: each must hit material)
    const run = new Run(new Course(lay), MATERIALS.wood);
    run.launch();
    const b = run.ball as unknown as { p: Vector3; activeIndex: number; track: Track; proj: TrackProjector; projs: TrackProjector[]; placeAt: (s: number, v: number, x: number, k: number) => void; sdfAndNormal: (o: Vector3) => number };
    const cs = run.course, P = new Vector3(), T = new Vector3(), U = new Vector3(), R = new Vector3(), n = new Vector3();
    let checked = 0;
    for (const j of cs.junctions) {
      if (j.sink || !(cs.all[j.a].layout.follow || cs.all[j.b].layout.follow)) continue;
      if (cs.all[j.a].tubeAt(j.aS[0] + 20) < 0.5) continue;
      for (const [k, [s0, s1]] of [[j.b, j.bS], [j.a, j.aS]] as [number, [number, number]][]) {
        const tr = cs.all[k];
        for (let s = s0 + 2; s < s1 - 1; s += 4) {
          b.placeAt(s, 30, 0, k);
          tr.frameAtS(s, P, T, U, R);
          for (let a = 0; a < 24; a++) {
            const th = (a / 24) * Math.PI * 2;
            let hit = false;
            for (let r = 0; r < 34 && !hit; r += 0.1) {
              b.p.copy(P).addScaledVector(R, Math.cos(th) * r).addScaledVector(U, 2 + Math.sin(th) * r);
              b.activeIndex = k; b.track = tr; b.proj = b.projs[k];
              b.proj.project(b.p.x, b.p.y, b.p.z);
              hit = b.sdfAndNormal(n) < 0;
            }
            // (straight up where the pipe is already opening is the open top, where the lid takes over)
            if (!hit && tr.tubeAt(s) > 0.999) expect.fail(`${tr.layout.id} at ${s.toFixed(0)}: a way out at ${(th * 180 / Math.PI).toFixed(0)}°`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  }, 120000);

  for (const pit of course.pits) {
    const name = course.all[pit.route].layout.name;
    it(`${name}: jump it or ride the wall round it and you stay on; roll in and you go down deep, come back in, and lose time`, () => {
      const stay = ride(pit, 'jump'), round = ride(pit, 'wall'), fall = ride(pit, 'roll');
      expect(stay.done, 'jumped: made it to the merge').toBe(true);
      expect(stay.down, 'jumped: never down below').toBe(false);
      // (round an open sinkhole on the floor and wall beside it; in a pipe you'd roll round the pipe)
      if (course.all[pit.gutter].tubeAt(pit.s0 + 20) < 0.5) expect(round.done && !round.down, 'rode the wall round it').toBe(true);
      expect(fall.done, 'rolled in: back on the gutter after the merge').toBe(true);
      expect(fall.down, 'rolled in: down in the lower route').toBe(true);
      expect(fall.deepest, 'rolled in: a long way down').toBeLessThan(-20);
      expect(stay.falls + round.falls + fall.falls, 'a pitfall is a route, never a lost ball').toBe(0);
      expect(fall.t).toBeGreaterThan(stay.t + 1.5);
    }, 90000);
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
