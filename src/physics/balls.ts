/**
 * BALLS: what the ball is made of. (Founder, 2026-12-03: "I've been trying to
 * do all these different courses with the same ball, but actually what I should
 * do is have multiple different types of balls you can run on each course ...
 * every different ball that's made from a different medium should ride the
 * course differently.")
 *
 * The idea and the knock come from FlickThicket's Newton's Cradle (also
 * Whitewolf Creative Works' own code): balls press into what they hit by
 * Heinrich Hertz's contact law (the push grows as the dent to the power 1.5),
 * stiff or soft as the material really is (Young's modulus over density), and
 * each meeting loses a part of the knock (Hunt-Crossley damping). Here a hit
 * is worked out in that fine detail for the millisecond it lasts, at the scale
 * of a real pinball, then handed back to the game's rolling physics.
 *
 * STEEL IS THE REFERENCE AND IS UNCHANGED: every trait below is a multiplier
 * that is exactly 1 for steel, and a knock is applied as (this ball's bounce /
 * a steel ball's bounce) on the same surface, so the ball that's been tuned to
 * feel right stays exactly as it is. The others differ from it by physics:
 *
 *   bounce   the cradle's knock against this track's surface (rubber springs
 *            off wood and concrete, lands softer than steel on metal and glass;
 *            wood thuds); also how long the knock lasts, which sets how bright
 *            its sound and its buzz are (steel ~1 ms clicks, rubber ~20 ms thumps)
 *   grip     friction against the track (rubber carves, even on ice a little)
 *   rolling  rolling drag on hard tracks (rubber's squish costs it on the straights;
 *            on sand, mud and snow it's the ground that gives, so that goes by sink)
 *   air      air drag per kilogram: a light ball feels the air more (a wooden
 *            ball weighs a tenth of a steel one). Tamed for the game (the
 *            density ratio to the power 0.2) so every ball can still rip.
 *   buoyancy in water, as dense as it really is: steel trundles on the bed,
 *            rubber is half carried, wood nearly floats and surfs the current
 *   sink     in sand, mud and snow, how much it digs in: a heavy ball ploughs,
 *            a light one skates over the top
 *   heft     the game's "heavy ball in your hands" extras (the cross-gutter
 *            weight, the press over crests, the air weight): full for steel,
 *            lighter and livelier for wood and rubber
 *   landing  how much bounce survives a landing / a bump while rolling (steel
 *            lands with a thud; rubber keeps its spring)
 */

export type BallId = 'steel' | 'rubber' | 'wood' | 'glass';

/**
 * (v26.2) WEIGHT. Founder (2026-12-06): "whatever the relative weight is for each ball, add 15%
 * more weight to all of them ... the wood ball flies in the air too much ... It can go in the
 * air, but it shouldn't just keep flying in the air. The gravity should pull it down." Every
 * ball's heft (the game's weight on top of plain gravity: the pull back down once it's off the
 * surface, the press into the floor at speed, the hug over a crest) is this much more, the
 * balls keeping their weights relative to each other. Steering (the cross-gutter weight) is
 * left as it was, so the controls feel the same.
 */
export const WEIGHT = { all: 1.15 };

export interface BallKind {
  id: BallId;
  name: string;
  /** One line for the picker. */
  blurb: string;
  /** kg per cubic metre. */
  density: number;
  /** Young's modulus, GPa. */
  E: number;
  /** Hunt-Crossley damping, fitted so the ball bouncing off a hard, lossless floor keeps its real bounce. */
  damping: number;
  grip: number;
  rollDrag: number;
  air: number;
  sink: number;
  heft: number;
  landBounce: number;
  rollBounce: number;
}

const STEEL_DENSITY = 7850;
const airFor = (density: number) => Math.pow(STEEL_DENSITY / density, 0.2);
const sinkFor = (density: number) => Math.sqrt(density / STEEL_DENSITY);

export const BALLS: Record<BallId, BallKind> = {
  steel: {
    id: 'steel', name: 'Steel', blurb: 'Heavy, planted, a crisp knock. Shrugs off bumps and air; ploughs in sand.',
    density: STEEL_DENSITY, E: 200, damping: 0.0522, // a steel ball on a hard floor keeps ~95% of its bounce
    grip: 1, rollDrag: 1, air: 1, sink: 1, heft: 1, landBounce: 0.3, rollBounce: 0.35,
  },
  rubber: {
    id: 'rubber', name: 'Rubber', blurb: 'Grippy and springy. Carves corners and bounces off everything; feels the air.',
    density: 1100, E: 0.005, damping: 0.208, // a rubber ball keeps ~82%
    grip: 1.55, rollDrag: 1.6, air: airFor(1100), sink: sinkFor(1100), heft: 0.8, landBounce: 0.6, rollBounce: 0.6,
  },
  wood: {
    id: 'wood', name: 'Wood', blurb: 'Light and lively, a dull tock. Surfs the river, skates over sand and mud.',
    density: 700, E: 12, damping: 0.572, // a wooden ball keeps ~60%
    grip: 1.12, rollDrag: 1.3, air: airFor(700), sink: sinkFor(700), heft: 0.65, landBounce: 0.3, rollBounce: 0.35,
  },
  // (v26.2) Glass: a big marble. Soda-lime glass is a third of steel's density and a third of
  // its stiffness, hard and springy (a glass marble on a hard floor keeps ~90% of its bounce),
  // and smoother than steel, so it grips a little less. Its heft sits where its density puts it
  // among the others (by the logarithm of density: between rubber and steel).
  glass: {
    id: 'glass', name: 'Glass', blurb: 'A big marble: quick, slick, a bright clink. Rings on stone, metal and glass; sinks in water.',
    density: 2500, E: 70, damping: 0.108, // a glass ball keeps ~90%
    grip: 0.92, rollDrag: 1, air: airFor(2500), sink: sinkFor(2500), heft: 0.88, landBounce: 0.3, rollBounce: 0.35,
  },
};

export const BALL_ORDER: BallId[] = ['steel', 'glass', 'rubber', 'wood'];

export function ballKind(id: string | undefined | null): BallKind {
  return (id && (BALLS as Record<string, BallKind>)[id]) || BALLS.steel;
}

/**
 * Each track's surface as a solid: stiffness (GPa) and damping, fitted the
 * same way (a hard, lossless ball bouncing off it keeps: wood 55%, concrete
 * 62%, metal 90%, ice 75%, glass 92%, rubber 80%, stone 85%, grating 75%,
 * sand 6%, mud 3%, snow 10%). Water's channel bed is stone; the water itself
 * is the medium's business (drag, buoyancy).
 */
export const SURFACES: Record<string, { E: number; damping: number }> = {
  wood: { E: 12, damping: 0.682 },
  concrete: { E: 30, damping: 0.532 },
  metal: { E: 200, damping: 0.108 },
  ice: { E: 9, damping: 0.307 },
  water: { E: 50, damping: 0.169 },
  glass: { E: 70, damping: 0.0854 },
  rubber: { E: 0.005, damping: 0.235 },
  sand: { E: 0.0005, damping: 5.48 },
  mud: { E: 0.0002, damping: 8.28 },
  stone: { E: 50, damping: 0.169 },
  grating: { E: 200, damping: 0.307 },
  snow: { E: 0.0003, damping: 3.92 },
};

/** The cradle's ball scale: a real pinball (27 mm across). The game's ball is ~85x bigger. */
const TOY_R = 0.0135;
/** Speeds scale with the square root of size under the same gravity. */
const SPEED_SCALE = Math.sqrt(1.15 / TOY_R);

export interface Knock {
  /** Share of the closing speed it bounces back with (0..1). */
  e: number;
  /** How long the knock lasts, milliseconds (at the pinball's scale). */
  ms: number;
}

/**
 * One knock of a ball on a surface, worked out as the cradle does it: Hertz's
 * contact law with Hunt-Crossley damping, the surface still and very heavy,
 * each body losing its part of the knock as it takes its share of the dent.
 * vToy: the closing speed at the pinball's scale (m/s).
 */
export function knock(ball: BallKind, surfaceId: string, vToy: number): Knock {
  const s = SURFACES[surfaceId] ?? SURFACES.wood;
  const cb = 1 / ball.E, cs = 1 / s.E;
  const Es = 1 / (cb + cs);
  const d = (ball.damping * cb + s.damping * cs) / (cb + cs);
  const K = 6e8 * (Es / 100) * (STEEL_DENSITY / ball.density) * Math.sqrt(0.03 / TOY_R); // push per kg (the cradle's steel, scaled)
  const ETA = d * Math.sqrt(0.5 * K);
  const v = Math.max(0.05, vToy);
  const tc = 2.94 * Math.pow(1.25 / (K * v), 0.4); // the undamped contact time
  const h = tc / 400;
  let x = 0, u = v, t = 0;
  while (t < tc * 8) {
    const sq = Math.sqrt(x > 0 ? x : 0);
    const f = K * x * sq + ETA * Math.sqrt(sq) * u;
    if (f > 0) u -= f * h;
    x += u * h; t += h;
    if (x <= 0 && t > h) break;
  }
  return { e: Math.max(0, Math.min(1, -u / v)), ms: t * 1000 };
}

const memo = new Map<string, { ratio: number; ms: number }>();

/**
 * How this ball's knock on this surface compares with steel's, at a game
 * impact speed (m/s): the bounce ratio (exactly 1 for steel) and the knock's
 * length. Worked out once per ball, surface and speed band, then remembered.
 */
export function knockVsSteel(ball: BallKind, surfaceId: string, vGame: number): { ratio: number; ms: number } {
  const band = Math.max(0, Math.min(8, Math.round(Math.log2(Math.max(1, vGame)))));
  const key = `${ball.id}|${surfaceId}|${band}`;
  let m = memo.get(key);
  if (!m) {
    const vToy = Math.pow(2, band) / SPEED_SCALE;
    const mine = knock(ball, surfaceId, vToy);
    if (ball.id === 'steel') m = { ratio: 1, ms: mine.ms };
    else {
      const steel = knock(BALLS.steel, surfaceId, vToy);
      m = { ratio: steel.e > 0.02 ? mine.e / steel.e : 1, ms: mine.ms };
    }
    memo.set(key, m);
  }
  return m;
}

/** Bounce in water: steel keeps the game's tuned lift; lighter balls get their real one (water / ball density). */
export function buoyancyFor(ball: BallKind, steelBuoyancy: number): number {
  return ball.id === 'steel' ? steelBuoyancy : Math.max(steelBuoyancy, 1000 / ball.density);
}

/** How sharp a knock sounds and feels, 0 (a soft thump) .. 1 (a crisp click), from its length. */
export function knockSharpness(ms: number): number {
  return Math.max(0, Math.min(1, 1 - Math.log10(Math.max(0.5, ms) / 0.5) / 1.8));
}
