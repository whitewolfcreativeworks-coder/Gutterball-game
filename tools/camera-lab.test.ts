/**
 * CAMERA LAB: is the camera ever outside the pipe the ball is in? For each world (CAM_WORLDS,
 * default water,stone,wood) it rides every sinkhole in (rolling) and down 700 m of the tube
 * below, every riser up, and the main course with AUTO, and counts the frames where the ball
 * is in a closed pipe but the camera is outside every gutter's hollow. CAM_OLD=1 measures the
 * camera without the v25 keep-inside. Writes CAM_OUT.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Course, TrackProjector, type Track } from '../src/track/track';
import { CATALOG } from '../src/commerce/catalog';
import { MATERIALS } from '../src/physics/materials';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { ChaseCamera } from '../src/render/chaseCamera';

it('camera lab', () => {
  ChaseCamera.keepIn = !process.env.CAM_OLD;
  const out: string[] = [];
  for (const id of (process.env.CAM_WORLDS ?? 'water,stone,wood').split(',')) {
    const c = CATALOG.find((x) => x.id === id)!;
    const course = new Course(c.layout());
    const projs = new Map<Track, TrackProjector>();
    // how far inside any gutter's hollow near the camera (m), checked on the ball's gutter and the ones it meets
    const inside = (p: Vector3, b: Run['ball']) => {
      let best = -Infinity;
      const near = [b.track, ...course.junctions.filter((j) => course.all[j.a] === b.track || course.all[j.b] === b.track).map((j) => course.all[j.a] === b.track ? course.all[j.b] : course.all[j.a])];
      for (const tr of near) {
        let pr = projs.get(tr); if (!pr) { pr = new TrackProjector(tr); projs.set(tr, pr); }
        pr.reset(tr === b.track ? Math.max(0, b.proj.s - 10) : 0);
        pr.project(p.x, p.y, p.z);
        if (Math.abs(pr.along) > 3 && tr === b.track) { pr.reset(Math.max(0, b.proj.s - 25)); pr.project(p.x, p.y, p.z); }
        if (Math.abs(pr.along) > 3) continue;
        const d = tr.tubeAt(pr.s) > 0.5 ? tr.channelDepthLocal(pr.s, pr.x, pr.y) : (pr.y < Math.max(...tr.wallsAt(pr.s)) + 30 ? 1 : -1);
        best = Math.max(best, d);
      }
      return best;
    };
    let frames = 0, out0 = 0, worst = 0, lostN = 0;
    const where: string[] = [];
    const ride = (label: string, setup: (run: Run) => void, steer: (run: Run) => number, secs: number, pp?: ProPilot) => {
      const run = new Run(course, MATERIALS[c.materialId]);
      run.launch();
      setup(run);
      const cam = new ChaseCamera(1024 / 768);
      const b = run.ball;
      let bad = 0;
      for (let f = 0; f < 60 * secs && run.phase !== 'finished'; f++) {
        const ctl = pp ? pp.decide(b, 1 / 60) : { steer: steer(run), magnet: false, jump: false, driveLevel: 1 };
        for (let k = 0; k < 4; k++) { run.update(1 / 240, ctl); run.pendingEvents.length = 0; }
        cam.update(b, b.track, 1 / 60);
        if (b.track.tubeAt(b.proj.s) > 0.5) {
          frames++;
          const d = inside(cam.cam.position, b);
          if (d === -Infinity) lostN++;
          else if (d < -0.3) { out0++; bad++; worst = Math.max(worst, -d); }
        }
      }
      if (bad) where.push(`${label} ${bad}`);
    };
    const centre = (run: Run) => { const b = run.ball; return Math.max(-1, Math.min(1, -(b.proj.x * 0.35 + b.v.dot(b.proj.R) * 0.12))); };
    for (const sk of course.sinks) ride(`sink ${sk.id}`, (run) => run.place(Math.max(2, sk.s0 - 120), 60, 0, sk.gutter), centre, 16);
    for (const rs of course.risers) ride(`riser ${rs.id}`, (run) => run.place(Math.max(2, rs.s0 - 120), course.all[rs.from].layout.speedCap ?? 50, 0, rs.from), (run) => {
      const b = run.ball, from = course.all[rs.from], s = b.activeIndex === rs.from ? b.proj.s : -1;
      return Math.max(-1, Math.min(1, ((s > rs.s0 - 150 && s < rs.s0 + 40 ? rs.side * (from.profile.a + 2.5) : 0) - b.proj.x) * 0.35 - b.v.dot(b.proj.R) * 0.12));
    }, 14);
    { const pp = new ProPilot(); pp.pace = 0.5; ride('main (AUTO)', (run) => run.ball.v.addScaledVector(run.ball.proj.T, 20), () => 0, 200, pp); }
    out.push(`${id}: camera outside the pipe in ${out0} of ${frames} frames in pipes (${(100 * out0 / Math.max(1, frames)).toFixed(2)}%), worst ${worst.toFixed(1)} m out (${lostN} frames not near the pipe at all); ${where.join(', ')}`);
  }
  writeFileSync(process.env.CAM_OUT ?? '/tmp/camera-lab.txt', out.join('\n'));
});
