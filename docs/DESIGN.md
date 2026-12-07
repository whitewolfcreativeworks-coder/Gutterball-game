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

## The colony: levels of tubes under the course (v21 pitfalls, v22 sinkholes, v23 colony)

> "Instead of the left right thing ... having the new tube drop out from underneath you, like in a pit type thing ... Otherwise you fall, you go down in the down tunnel ... that way you could race people." (founder, 2026-12-04)
>
> "It should feel like you're falling down a long tube ... a warped out indentation of the course that's ahead of you. You wanna go up the walls around it. You wanna jump over it. But if you can't ... you roll down into this other tube ... it really feels like it's taking you on a completely different course." (founder, 2026-12-05)
>
> "There needs to be more pitfalls ... like three times as many ... think about zooming back and looking at the whole course almost like you're looking at an ant colony ... the tubes can intersect again, but the idea is if you stay in the upper tubes, you get the faster time, and if you fall down in the lower tubes it takes you a longer route ... three or four different levels. The highest levels are the hardest. They get easier as you go down, so the highest levels would have the most pitfalls. And then when you get to the bottom level, there is no pitfall. You're just riding out the slowest course ... if you take the right path, there's always a chance to get back to an upper course, or the next course above you." (founder, 2026-12-05)
>
> "The ball just leaves the ground too easily ... it's almost like the ball needs more weight ... We're looking for a very smooth, fun, fast ride." (founder, 2026-12-05)

Left/right tube splits never felt good: at speed in a pipe it's hard to tell what's happening when you have to choose. v21 replaced them with pitfalls, and v22 made each one a deep sinkhole into its own tube. **v23 turns those tubes into a colony.** Three whole levels run under Timberline Run, each a course of its own down to its own finish line. Sinkholes drop you a level, and risers bring you back up.

![The colony under Timberline Run](../screenshots/colony-atlas.png)

| Level | Depth under the course | Slow current | Sinkholes in it | Ways back up |
|---|---|---|---|---|
| **Timberline Run** (the main course) | — | none | **10**: the Root Cellar, the Knothole, the Badger Sett, the Rabbit Hole, the Stump, the Old Well, the Foxhole, the Sawdust Pit, the Sawpit, the Bear Den | — |
| **The Root Tunnels** (cyan and violet) | 45 m | 55 m/s (about 200 km/h) | **5**: the Underburrow, the Mineshaft, the Drain, the Cistern, the Dungeon | **2** to the main course: Sap Rise, the Chimney |
| **The Warrens** (violet) | 90 m | 46 m/s | **3**: the Plughole, the Abyss, the Black Pit | **2** to the Root Tunnels: the Root Ladder, the Mole Run |
| **The Deep** (magenta and orange) | 135 m | 38 m/s | **none**: the slowest ride to the finish | **2** to the Warrens: the Updraft, the Lantern Shaft |

That makes 18 sinkholes and 6 risers (v23 had 15; v24 added the Knothole, the Stump and the Bear Den: "there could be a few more per course"). The top is the hardest and the fastest; each level down is easier and slower. Fall early and you'd better take a riser.

**Every world has its colony (v24).** "You're gonna do the same effect on all of the courses, right?" (founder, 2026-12-05). `tools/colony-plan.test.ts` lays each one out from the course's own shape and writes `src/courses/colonyData.ts`: sinkholes on the calm stretches, fewer each level down, risers back up where there's room. Then it checks its own work. Nothing may run into anything, and it rides every tube: roll into a sinkhole and you go down, jump it or ride a wall round it and you stay up, follow a riser and you climb, and you're never lost. Whatever fails is dropped. Each level has its own names (the Storm Drains and the Sewers under Concrete, the Crypts and the Catacombs under Polished Stone, the Dune Tunnels and the Buried City under Sand). Sheet Metal is loops end to end, so it has one level, and Glass has two.

| World | Levels | Sinkholes per level (top first) | Risers |
|---|---|---|---|
| Wood (by hand) | 3 | 10 / 5 / 3 | 6 |
| Concrete | 3 | 4 / 2 / 1 | 1 |
| Sheet Metal | 1 | 1 | 0 |
| Ice | 3 (60 m apart, straight under the course) | 4 / 4 / 3 | 4 |
| Water | 3 | 5 / 4 / 2 | 3 |
| Glass | 2 | 3 / 1 | 0 |
| Rubber | 3 | 3 / 1 / 1 | 1 |
| Sand | 3 | 7 / 3 / 2 | 2 |
| Mud | 3 | 4 / 3 / 2 | 1 |
| Polished Stone | 3 | 2 / 1 / 1 | 0 |
| Steel Grating | 3 | 6 / 4 / 1 | 4 |
| Snow | 3 | 8 / 5 / 2 | 2 |

108 sinkholes and 24 risers in all.

**A sinkhole** (`ColonySinkSpec`). You see it coming: violet rings round the rim, chevrons on the floor, a glow dipping in, rings of light down its throat. The floor sags 12 m over 70 m, then the chute plunges to the level below.
- Jump it: a jump at the edge, then flick again at the top of it (the double jump's float carries you over).
- Ride the wall round it, in the open gutter.
- Or roll in. The chute dives with you on its floor. It runs on beside the level below, out to the side, and merges in. The first sinkhole into a level is that level's own start.

**A riser** (`ColonyRiserSpec`) is a fork off a lower level. A hint names it ("◀ Keep LEFT: The Mole Run, back up to the Root Tunnels!"). Keep to its side and follow it as it peels away. It glows gold and green, the way back up. It climbs and merges into the level above from the side; up to the main course, it opens out as the main course's own gutter does.

**How it's built** (`src/track/colony.ts`). Everything is laid out on the main course's own distance (t):
- **The spine** is the main course's centreline with its loops, rolls and lift hills (with their drops) bridged over, then smoothed (40 m side to side, 80 m up and down). A level is a calm, sweeping version of the course above. Wide spirals it follows round. Distances along the colony are measured on the spine, so a plunge or a climb is the same length even under a bridged loop.
- **A level** runs `depth` m straight down from the spine (world vertical, so no bend above can pinch it). It weaves its own line ±18 m, calm round its own sinkholes and forks. It goes deeper, on a gentle ramp, wherever anything else on the course passes close to it (up to 26 m deeper, round the big spiral).
- **A chute or a riser** is a blend between the gutter it leaves and the one it joins, both known at every t. So it always starts and ends exactly on them, however either one bends.
- The colony's tubes run underground. The land is shaped by the course on the surface, so the forest and the trestles look as they did.

**The weight** (v23). In a pipe the ball used to have no extra weight at all, so it floated off the floor and across the tube.
- **In a colony tube** it's held to the floor. Wherever the floor curves away under it (the lip of a sinkhole, the top of a climb), it's pulled down exactly as hard as it would lift off, plus a little (up to 12 g). A ball that does float is brought back down at 3 g. Never on a jump: it never reaches up for a ball flying over a sinkhole.
- **In every pipe** a ball that comes off the floor or a wall is pulled back onto it, as in the open gutter (never onto a roof).
- **Everywhere** it presses into the floor a little harder at speed (1.8 g), and hugs back down over crests from a little higher (2.2 m).

Designed gap jumps and kickers keep their flight. Rolling into any of the 15 sinkholes, the ball now goes down the plunge on the floor.

**AUTO** jumps every sinkhole on every level, with a double jump over the far side. It stays on the main course at every pace, with no lost balls. If it ever finds itself down in the colony, it takes the next riser up. (v26.3) The one exception is the creep at the CHILL end of the slider: it's chill about it, and rolls down into the colony (see DECISIONS.md, v26.3).

**Checked by:**
- `tests/courses.test.ts`, the colony:
  - Its shape: 3 levels to their own finishes; 7 / 5 / 3 / 0 sinkholes; a way up from every level; every tube starts on the floor above and closes exactly.
  - Nothing runs into anything.
  - Every merge and fork into a pipe is watertight.
  - For every sinkhole: a double jump stays up; rolling in goes down a level, on the floor, never lost.
  - For every riser: follow it and you climb a level; ride by and you stay.
  - Each level has its own finish line.
- `tools/colony-lab.test.ts`: every sinkhole at chosen speeds (roll, jump, wall rides) and every riser (take or pass). Where does the ball end up, and is it ever off the floor in the plunge?
- `tools/colony-check.test.ts`: clearances between every pair of gutters, each tube's steepest slope and tightest crest, and the extra depth.
- `tools/course-atlas.test.ts` and `scripts/atlas-plot.py`: the zoomed-out picture above.
- `tools/auto-pits.test.ts`: AUTO at every pace. Which gutters did it ride, and was it ever lost?
- `tools/course-map.test.ts`: the main course every 10 m.

**Racing.** Several balls fit side by side in the 19 m gutter. Falling a level is how you lose a race, a riser is how you claw it back, and jumping clean is how you win it.

**Next:**
1. **Richer colonies on the other worlds.** The planner keeps only what it can prove works, so some worlds have few risers (none on Sheet Metal, Glass and Polished Stone yet). More ways back up, placed by hand where the planner can't find room.
2. **Seeing the colony.** A minimap of the levels, showing which one you're on and where the risers are.
3. **Riser feel in play.** On a phone, check how easy it is to keep to a side and follow the riser out.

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
3. **Time:** beat the course's target time. That's AUTO at middle pace plus 10%, rounded up to 5 s: 70 s (Polished Stone) to 120 s (Wood).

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
