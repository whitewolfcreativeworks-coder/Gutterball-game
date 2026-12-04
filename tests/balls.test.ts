import { describe, expect, it } from 'vitest';
import { Course, Track } from '../src/track/track';
import { BallPhysics } from '../src/physics/ball';
import { MATERIALS } from '../src/physics/materials';
import { BALLS, BALL_ORDER, knock, knockVsSteel, knockSharpness, type BallId } from '../src/physics/balls';
import { Run } from '../src/game/run';
import { ProPilot } from '../src/game/proPilot';
import { CATALOG } from '../src/commerce/catalog';
import { run } from '../src/courses/elements';

const idle = { steer: 0, magnet: false, jump: false, driveLevel: 0 } as const;
const straight = () => new Track({ id: 't', name: 't', segments: run(500, -6), obstacles: [], hints: [] } as any);

/** Drop a ball from 6 m onto a flat stretch of this material; the height of its first rebound (m). */
function rebound(mat: string, id: BallId) {
  const b = new BallPhysics(straight(), MATERIALS[mat]); b.kind = BALLS[id];
  b.placeAt(60, 0); b.p.addScaledVector(b.proj.U, 6); b.v.set(0, 0, 0);
  let landed = false, peak = 0;
  for (let f = 0; f < 240 * 4; f++) {
    b.step(1 / 240, idle as any);
    if (b.contact) { if (landed && peak > 0) break; landed = true; } else if (landed) peak = Math.max(peak, b.proj.y - 1.15);
  }
  return peak;
}
/** Roll 8 s from 20 m/s down a 6-degree stretch of this material; the speed reached (m/s). */
function roll(mat: string, id: BallId) {
  const b = new BallPhysics(straight(), MATERIALS[mat]); b.kind = BALLS[id];
  b.placeAt(20, 20);
  for (let f = 0; f < 240 * 8; f++) b.step(1 / 240, idle as any);
  return b.v.length();
}

describe('the knock (the cradle\'s physics)', () => {
  it('steel is the reference: its bounce is exactly its own on every surface', () => {
    for (const m of Object.keys(MATERIALS)) for (const v of [2, 10, 40]) expect(knockVsSteel(BALLS.steel, m, v).ratio).toBe(1);
  });
  it('real bounces: steel ~95% off a hard floor, rubber ~82%, wood ~60%; sand and mud swallow a knock', () => {
    expect(knock(BALLS.steel, 'metal', 0.5).e).toBeGreaterThan(0.85);
    expect(knock(BALLS.rubber, 'metal', 0.5).e).toBeGreaterThan(0.75);
    expect(knock(BALLS.wood, 'metal', 0.5).e).toBeLessThan(0.66);
    for (const id of BALL_ORDER) expect(knock(BALLS[id], 'mud', 0.5).e).toBeLessThan(0.1);
  });
  it('rubber squashes (a long, soft knock); steel and wood click', () => {
    const rub = knock(BALLS.rubber, 'wood', 0.5).ms, st = knock(BALLS.steel, 'metal', 0.5).ms, wd = knock(BALLS.wood, 'stone', 0.5).ms;
    expect(rub).toBeGreaterThan(10);
    expect(st).toBeLessThan(2); expect(wd).toBeLessThan(2);
    expect(knockSharpness(rub)).toBeLessThan(knockSharpness(st));
  });
});

describe('every ball rides every world differently', () => {
  it('rubber springs off wood and concrete far higher than steel; wood thuds', () => {
    expect(rebound('wood', 'rubber')).toBeGreaterThan(rebound('wood', 'steel') * 3);
    expect(rebound('concrete', 'rubber')).toBeGreaterThan(rebound('concrete', 'steel') * 2);
    expect(rebound('metal', 'wood')).toBeLessThan(rebound('metal', 'steel'));
  });
  it('heavy steel is quickest on hard tracks; light balls feel the air and rubber its own squish', () => {
    expect(roll('concrete', 'steel')).toBeGreaterThan(roll('concrete', 'rubber'));
    expect(roll('concrete', 'steel')).toBeGreaterThan(roll('concrete', 'wood'));
  });
  it('a heavy ball ploughs sand and mud; light ones skate over', () => {
    expect(roll('sand', 'wood')).toBeGreaterThan(roll('sand', 'steel') * 1.3);
    expect(roll('mud', 'rubber')).toBeGreaterThan(roll('mud', 'steel') * 2);
  });
  it('in the river, wood nearly floats and is carried faster than steel on the bed', () => {
    expect(roll('water', 'wood')).toBeGreaterThan(roll('water', 'steel') * 1.08);
  });
  it('the knock reaches the senses: impacts carry the ball and how crisp the knock was', () => {
    const b = new BallPhysics(straight(), MATERIALS.wood); b.kind = BALLS.rubber;
    b.placeAt(60, 0); b.p.addScaledVector(b.proj.U, 6); b.v.set(0, 0, 0);
    let ev: any = null;
    for (let f = 0; f < 240 * 2 && !ev; f++) { b.step(1 / 240, idle as any); ev = b.events.find((e) => e.type === 'COLLISION_IMPACT') ?? null; b.events.length = 0; }
    expect(ev?.ball).toBe('rubber');
    expect(ev?.sharpness).toBeLessThan(0.5);
  });
});

describe('every ball can rip every world (AUTO, middle pace)', () => {
  for (const id of ['rubber', 'wood'] as BallId[]) {
    for (const c of CATALOG) {
      it(`${BALLS[id].name} ball: ${c.world}`, () => {
        const run = new Run(new Course(c.layout()), MATERIALS[c.materialId], {}, BALLS[id]);
        const pp = new ProPilot(); pp.pace = 0.5;
        run.launch(); run.ball.v.addScaledVector(run.ball.proj.T, 20);
        for (let f = 0; f < 60 * 300 && run.phase !== 'finished'; f++) {
          const f0 = run.falls;
          run.update(1 / 60, pp.decide(run.ball, 1 / 60));
          if (run.falls > f0) pp.crashed(run.ball);
          run.pendingEvents.length = 0;
        }
        expect(run.phase).toBe('finished');
        expect(run.falls).toBeLessThanOrEqual(1);
      });
    }
  }
});
