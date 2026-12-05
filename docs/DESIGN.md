# Game design: from a ride to a game (v20)

> "We have to turn this into a fun playable game ... get rid of the obstacles for now until they make more sense ... widen out the gutter, I think having more room to traverse back and forth is more fun ... perhaps there's little orbs that you have to try to collect along the way and stay on track ... something to turn this into a real playable game that could eventually be multiplayer. I just feel like I'm close, but no cigar." (founder, 2026-12-04)

Gutterball was a beautiful ride: the physics, the worlds, the sound and the haptics were all there, but nothing asked anything of the player. v20 adds the game: something to aim at every second, a reason to steer, a reward for doing it well and a reason to go again. Everything here is built so a second ball (another player) can drop into the same gutter later.

## The loop

1. **Read the line.** Strings of glowing orbs mark a racing line down the gutter.
2. **Ride it.** Tilt to the lanes on the straights; let the ball carve up the wall through the turns; ride the pipes.
3. **Keep the streak.** Catch orbs back to back and your multiplier climbs. Miss one and it resets.
4. **Hit FLOW.** Orbs fill the flow meter (faster on a big multiplier). Full, you hit FLOW: a surge of speed, the orbs pull in from further, the fractals go wild, the music swells.
5. **Earn the stars.** Three per course for each ball: finish, catch 90% of the orbs, beat the target time. Then go again for the one you missed, with another ball, or against your ghost.

The two harder stars pull against each other: speed makes the orbs harder to hold, and holding the orbs costs time. That tension is the game.

## What changed in v20

| | Before | Now |
|---|---|---|
| Obstacles | blocks, posts, sliders, with trigger pads and holograms | **off** (`GAME.obstacles` in `src/track/track.ts`); every course keeps its obstacle data and the tests still cover them, ready for when they make sense again |
| The open gutter | 5.6 m of floor | **8.8 m** (`GAME.openWiden`): room to carve, and room for three balls side by side. It narrows smoothly into every pipe as the walls curl closed, so the pipes and their solved splits and merges keep exactly the shape they had. |
| Something to do | ride | **orbs, streak, FLOW, stars** |

## v21: the rim, the width, the look

- **The ball never rises above the rim.** (Founder: "the ball can't go any higher than the top of the ball to the top of the rim of the gutter ... we can concentrate on real racing.") The lid is now at the line from one wall's top to the other's: the top of the ball can touch it, never pass it. It only stops the rise and never throws the ball back down, so a hop under the rim still floats to the top of its arc. Over the mouth of a pipe the rim is the end of the curling wall, so the lid rises smoothly as the pipe closes. A double jump can't take you higher now, so instead it **floats** you for about half a second, stretching a jump over a gap. Every designed gap jump still clears, except one taken at a crawl (14 m/s) on Wood.
- **Wider, for real.** 12 m of floor, 19 m wall to wall (it was 5.6 and 12.8 before v20, 8.8 and 16 in v20). It narrows gently back to the designed width over about 60 m before every pipe, split and merge.
- **A neon rim line** glows along the top of each wall in the world's colour, with pulses streaming past: the edge you can't rise past, made visible. FLOW turns it pink.
- **Bloom, the glow Unreal is known for,** is now tuned so anything brighter than white glows (orbs, the rim lines, lamps, the beam) while daylight and sunlit surfaces stay crisp.
- **Covered tunnels are vaulted:** a planked arch with timber ribs, lanterns and a warm strip of light along the crown, under a pitched roof. They used to be a flat ceiling the sun never reached, which read as a black slab.
- **The ribs over the open gutter are back.** v20's widening had switched them off by mistake.

## Pitfalls (v21)

> "Instead of the left right thing ... having the new tube drop out from underneath you, like in a pit type thing, like a roller coaster you go down, and to avoid that you've got to jump up over it. Otherwise you fall, you go down in the down tunnel ... the pitfalls are literally that you fall down, you go down into other tubes that give you a slower time ... the main tube's hard, and then you kind of fall down to a lower tube level, and then you could even fall down to an even lower tube level, which is super easy ... that way you could race people." (founder, 2026-12-04)
>
> "I only went down one pitfall on wood. There needs to be many more pitfalls. Where you fall down the tube to the lower levels if you don't do good?" (founder, 2026-12-05)

Left/right tube splits never felt good: at speed in a pipe it's hard to tell what's happening when you have to choose. A **pitfall** replaces the choice with a skill. The gutter breaks off ahead of you, and the jump is how you stay on the fast line.

**Timberline Run (Wood) now has six**, on three levels:

| Pit | Where | In | Lower route | Its length | Cost of falling (40-90 m/s) |
|---|---|---|---|---|---|
| The Root Cellar | the launch plunge | pipe | under the plunge | 345 m | about 2 s |
| The Hollow Log | after the spiral | open gutter | under the fork kicker and hills | 350 m | about 2 s |
| The Foxhole | the fork straight | open gutter | under the straight and the whole Burrow | 760 m | about 7 s |
| The Underburrow | in the Foxhole | open gutter | a third level, under the Foxhole | 330 m | about 2 s more |
| The Millrace | the mouth of the sawmill pipe | pipe | under the mill sweeps | 345 m | about 2.5 s |
| The Sawpit | the log run | open gutter | under the vert wall and the turn | 345 m | about 1.5 s |

**How a pit works** (`PitSpec` and `PIT` in `src/track/track.ts`; a course lists them in `pits`).
- **The break.** The gutter stops for 45 m in a pipe, 35 m in the open, and carries on beyond it a little higher (2.5 m in a pipe, 1.4 m in the open). The far side is a smooth hump that comes back down over the next 100 m, so the rest of the course doesn't move. A hot orange edge marks where it breaks off and a cyan one the far side you're jumping for.
- **Jump** in about the last 20-35 m (the last third of a second) and you sail across. That works at every speed from 40 to 90 m/s. Jump too early and you land before the break; jump again. Over an open pit, and in the 40 m before it, the lid stands 1.5 m higher, so a jump gets its full arc. Over a break in a pipe, the lid is the pipe's own top.
- **Miss it** and you drop 11 m into the **lower route**, which runs straight under the gutter above, banked with it, so the two never touch. It's an open gutter while it's underneath (a pipe's top would reach up into the floor above). Near its end it swings out to the side, closes into a pipe as it climbs back to the same level, and comes back in from the side. Because it's built from the course above it, it always closes exactly. The swing and climb are always set on a straight, level stretch.
- **A slow current.** A lower level runs at 48 m/s at most (a third level 38). Pushes, the booster and drive don't carry you past it, and turbo and FLOW lift it only a little. It opens up toward the merge, so you roll back up into the race.
- **Never lost.** A ball falling into a gutter below is going somewhere, so the recall beam leaves it alone. The lid lets it in from above. A lower route has no orbs where you land.
- **A pit on a lower route** drops you one more level: the Foxhole has the Underburrow.
- **AUTO always jumps them.** It never takes a pit as a "skim", because the far side is higher.

**Checked by:**
- `tools/pit-lab.test.ts`: every pit, at 40-90 m/s, no jump and jumps from 5-35 m out. Where does the ball end up, is it ever lost, and what does falling cost?
- `tools/pit-geo.test.ts`: clearance between each lower route and the gutter above it, the bank where it swings out, and its steepest slope.
- `tools/auto-pits.test.ts`: AUTO at every pace. Which gutters did it ride?
- `tests/courses.test.ts`, for every pit on Wood: jump it and you stay on; miss it and you drop down, come back in and lose time; never a lost ball. Lower routes keep clear of the gutter above on every world.

**Racing.** With the gutter 19 m wide, several balls fit side by side. Falling a level is how you lose a race and jumping clean is how you win it.

**Also in this round:**
- **High walls before pipes.** Every raised wall is back to standard height 35 m before any pipe or covered tunnel, on every world. A ball still flung up above the rim within 110 m of one is pulled firmly down and in, so it goes in through the mouth and never lands on top of the pipe.
- **Never stuck.** A ball that makes no progress for three seconds is beamed back, for example one perched on the outside of a pipe.

**Next:**
1. **The other eleven worlds.** Replace their left/right pipe splits with pits, and add pits on their straights.
2. **A way back up.** A kicker or a lift from a lower level into the one above.
3. **Pitfalls on the alternate routes** (the Ridge Route).

## The orbs (`src/game/orbs.ts`)

**Strings, not a carpet.** Orbs come in strings of 5-9, 10 m apart, with 40-90 m of clear gutter between strings. The ball runs 50-120 m/s, so that's 5-12 orbs a second: a rapid run of rising plings, then a breath to line up the next string. There are roughly 150-200 orbs on each main course, plus more on the alternate routes.

**Where the line goes.** The orbs only work if they're where a ball can really be, at the speed it's really going. At these speeds a gentle bend throws the ball up the wall, and on the built-up walls only the way you came in decides how high you ride. So the line isn't drawn by hand or by formula. It's **recorded** (`tools/orb-lines.test.ts`, `npm run orb-lines`):

1. **Natural ride.** AUTO at middle pace (an engaged player using the booster, no FLOW) rides every gutter with its hands off and records where the ball goes.
2. **Compose.** Wherever that ride stayed down on the floor, the line moves between **lanes**: a new lane every 110-190 m, from ±0.7 to ±1.3 of the floor's half-width (never the dead centre). A tilt has to put you there and hold you, and the line eases across no faster than 0.045 m per metre (about 3 m/s at 70 m/s). Wherever a turn carried the ball up the wall, or in a pipe, the line **is** the natural ride (*free*: let the ball ride it).
3. **Check.** It rides again, steering to the lanes and hands-off through the turns. Wherever it couldn't follow the line to within 2.2 m, no orbs go.

No orbs go in the air (crests, jumps), within 60 m before a gap (so you line up for the jump in peace), round loops and inversions, in splits and merges, or higher than 6.5 m up a wall.

The line is stored compactly (`src/courses/orbLineData.ts`, one point every 5 m) with a fingerprint of each gutter's shape. **If a course is changed, run `npm run orb-lines` again**: until you do, that gutter falls back to a line worked out from its shape, and `tests/orbs.test.ts` fails to say so.

**Catching.** An orb is caught when the ball's centre passes within 2.6 m of it, or 4 m in FLOW. The ball is 2.3 m across, so that's a touch with a little grace. Catching one makes it vanish: a spark streaks into the ball, a few more scatter along your path, and you get a pling and a light tick from the phone. Any orb you've passed (3 m behind you) without catching it is missed and breaks the streak. Orbs you skip by taking another route aren't counted at all.

**Scoring.**
- Multiplier: ×1, then ×2 after 5 in a row, up to ×5 after 20.
- Points: 10 per orb, times the multiplier.
- Flow meter: 1% per orb at ×1, +50% for each step of multiplier (3% at ×5). That's about 100 orbs to fill it at ×1, or 33 at ×5.

**FLOW.**
- Lasts 4 s, plus 0.06 s for each orb caught in it, up to 6 s.
- The ball surges to about 40% faster than it was going: at least 10 m/s more, at most 28, never past 140 m/s. Every top speed rises 40% to let it.
- The booster refills, and the orbs pull in from 4 m away.
- The fractals glow nearly twice as bright, the orbs flush pink, and a warm pad swells under the music.

Nothing is taken away. Measured on AUTO, a clean run hits FLOW 3-4 times a course, about 12% of the time.

**Sound** (`AudioEngine.orb`). Each pling climbs a major pentatonic scale with the streak, two octaves then round again, so a fast string is always a tune, and it gets brighter on a bigger multiplier. A broken streak (of 3 or more) gives a soft falling blip.

## Measured (tools/orb-lab.test.ts, steel, all twelve worlds)

| AUTO pace | Share of orbs caught | FLOWs per course |
|---|---|---|
| chill | 88% | 1-4 |
| middle (the line's own pace) | **97%** | 2-4 |
| rip | 78% | 1-2 |
| hands off (no steering for orbs) | ~75% | |

Faster than the line's own pace is harder. That's the speed-against-orbs tension, and rip pays for its time. The test suite checks that AUTO at middle pace earns the orbs star and clearly beats riding hands-off.

## Stars (`src/game/stars.ts`)

Three stars per course, kept separately for each ball, adding up across runs:
1. **Finish.**
2. **Orbs:** catch at least 90% of the orbs on your route.
3. **Time:** beat the course's target time. That's AUTO at middle pace plus 10%, rounded up to 5 s: 70 s (Polished Stone) to 120 s (Wood, with its pits).

Auto Ball runs never earn stars (as with best times). The results screen shows the stars, points (best per course and ball), orbs caught and best streak. The menu shows your stars on every world for the ball you've picked.

## AUTO rides the orbs

The pro driver (`ProPilot.chaseOrbs`) rides the orb line. On a lane it aims a moment ahead, pulls onto the line, and matches the way the line is drifting so it moves with it rather than after it. Through the turns it takes its hands off, as the line was recorded. It no longer hops crests with orbs coming up. So AUTO shows the line, and the racing-line ribbon shows where it's going.

## Multiplayer, later

Everything above is per gutter and deterministic, which is what multiplayer needs.

- **Contested orbs.** The first ball through an orb takes it: an orb race.
- **Ghosts already work.** You can race your last run or a saved one.
- **Ball against ball.** The FlickThicket cradle's contact model already in `src/physics/balls.ts` is the right model (see docs/BALLS.md).
- **Networking.** An authoritative room server (e.g. Colyseus or Nakama, both open source) that sends inputs and snapshots, with each phone simulating its own ball and the server settling orb ownership.

The wider gutter was chosen with three balls side by side in mind.

## Next, in order of fun per hour

- **Barrel-roll strings in the pipes.** Orbs spiralling round the inside of a tube, so you steer round the pipe. Today the pipe orbs follow the ride.
- **Obstacles back as part of the line,** placed between strings so you choose: the orbs or the safe side.
- **The orb line for every ball.** It's recorded with steel. Rubber and wood ride close to it, but not exactly.
- **Daily course and ball, with an online leaderboard of points.**
