# Engineering decisions

Each entry: what was decided, why, and what would change the decision.

## 1. Web stack (TypeScript + Three.js + Vite) instead of Godot for the first build

The brief suggests Godot. For this first cycle I chose a web stack:

- **It can be verified here.** The build environment is headless Linux. A browser game can be type-checked, unit-tested, built and *driven in headless Chrome with screenshots* in this environment. A Godot project could be written but its mobile exports (iOS especially) could not be produced or tested here.
- **You can play it on your iPhone immediately** from a URL, no signing, no TestFlight.
- **The path to native is short**: the same build is wrapped with Capacitor (WKWebView / Android WebView) to get App Store / Play distribution, StoreKit / Play Billing, and native Core Haptics (see MOBILE.md).
- **Bundle size** is small (~180 KB gzipped JS, zero downloaded image assets — all textures are procedural).

Would change if: GPU budgets on target devices prove too tight for WebGL, or native audio latency becomes a problem. The physics, track, sensory bus and commerce logic are plain TypeScript with no rendering dependency and could be ported to GDScript/C# with the tests as the spec.

## 2. Custom physics instead of Jolt/Rapier

A general rigid-body engine collides a sphere against *triangles*. A swept gutter mesh has thousands of seams; fast spheres catch on edges ("ghost collisions"), and fixing that needs mesh smoothing hacks and high iteration counts.

Gutterball has exactly one dynamic body moving inside one analytic surface. So the track is represented as a **signed distance function** in track-local coordinates (distance along, lateral, height). Contact normals are exact gradients of a smooth function: there are no seams. One sphere vs. one SDF at 240 Hz costs microseconds. Tunnelling is prevented by small steps relative to ball radius (at 60 m/s a step is 0.25 m < 0.36 m radius) plus up-to-3 projection iterations.

Rapier would still be the right call if many dynamic bodies (debris, rotating hazards) are added later — it can be used for *those*, with the ball/track contact kept analytic.

## 3. Track frames by "turtle" angles, not parallel transport

Parallel transport accumulates holonomy (twist) on non-planar curves; after a banked climbing turn the "up" vector drifts. Instead each sample's frame is built from stored yaw (about world up), pitch (about local right) and bank (about forward) angles, eased with smootherstep inside each segment. Frames are exactly orthonormal, never twist, and pitching through 360° produces a correct inverted loop. Curvature is continuous across segment boundaries (smootherstep has zero derivative at the ends). Tests assert orthonormality and that the frame returns upright after a loop.

## 4. Steering through a "gyro core"

A real ball can't steer itself. The design fiction: an internal reaction wheel applies torque to the shell. Steering and propulsion are therefore **torques that act through traction** (65%) plus a small direct field force (35%) so low-grip worlds remain playable. Result: steering bites on rubber, and on ice the ball spins up and drifts — material differences emerge from the same controller. Jumps are an explicit impulse along the contact normal (the brief's intended mechanic).

## 5. Magnet = force with limits, never a snap

Airborne attraction is an acceleration toward the closest point on the track shell (from the same SDF), with range falloff, damping of motion away from the surface, and an approach-speed limiter near contact. In contact it adds normal load (more traction, holds inverted). It drains an energy meter and recharges while rolling. Tests check per-step velocity change stays small while flying and capture impacts stay moderate.

## 6. Procedural audio over sample loops

No licensed samples were needed: rolling is filtered noise through each material's resonant bands, with gain, spectral tilt and rotation-rate amplitude modulation driven by speed, normal load, slip and contact state. Impacts are modal synthesis with per-hit randomisation (no identical repeats). This satisfies "not a single loop pitched by speed" and keeps the build asset-free. Recorded samples can be layered later through the same event interface.

## 7. Haptics in tiers

Web Vibration API (Android browsers) = "basic"; an opportunistic iOS 18 switch-control tick (unverified, strong transients only) = "tick"; nothing = "none". The advanced tier (Core Haptics patterns with amplitude/sharpness) is designed in (`HapticDriver` interface, `window.__GUTTERBALL_NATIVE_HAPTICS__` injection point) and is delivered by the native wrapper. A duty-cycle governor prevents continuous buzzing.

## 8. Commerce logic is pure and clock-injected

The Ad Room accounting (`src/commerce/adAccounting.ts`) runs in the browser *as a simulation* today, but it is written exactly as a server module: injected clock, injected storage, integer micro-dollars and milliseconds, idempotent settlement, append-only ledger. Moving it behind an HTTPS API changes the transport, not the rules — and the 17 accounting tests come along as the spec.

## 9. Provisional numbers live in one file

`src/commerce/config.ts` holds every commercial parameter (price, reward threshold, durations, caps, simulated rate). Nothing else hard-codes them.

## Full tubes and Y-junctions (The Burrow)

- **Tubes are a profile parameter, not a separate track type.** Each sample carries a `tubeK` curl (0 open gutter … 1 closed pipe), eased over ~24 m. Above the wall tops the walls curl inward along a circle of radius W centred at (0, H); at curl 1 both sides meet overhead (a stadium-shaped pipe ~13 m tall). Physics (`shellSDF`) and the mesh (`profileRing`, constant vertex count at every curl) use the same curve, so you see exactly what you roll on.
- **Steering and camera in a pipe follow the ball around it.** Inside a tube "right" is `T × n` (your right around the pipe), and the camera's up vector points from the ball to the pipe's axis, so riding up the wall and over the roof turns the world around you.
- **Splits/merges are junctions between two tracks.** For a stretch at each joined end the solid is (walls of A minus hollow of B) ∪ (walls of B minus hollow of A): `sdf = min(max(dA, cB), max(dB, cA))`. A plain max of shell SDFs is wrong (the *outside* of one pipe would punch a hole in the other's floor). The mesh carves triangles that lie inside the other track's hollow.
- **Rejoining branches are solved, then snapped.** The Skylight's segment lengths/pitches were found by a small numerical search so its end lands on the main pipe with matching angles; the remaining ~2 m is spread along the branch as a smooth correction (< 0.5° of slope).
- **Taking the Skylight is a skill choice.** Momentum carries you straight, so you hold right hard before the split, ride up the right wall and cross the divider. Doing nothing keeps you on the Dark Line.

- **Tubes are pneumatic.** Rolling round the walls of a pipe costs speed (climbing trades speed for height), so inside a tube an air current pushes you along the course (9 m/s², fading out near 46 m/s). It's the same kind of fiction as the magnet booster.
- **More tubes.** Timberline Run now starts inside a pipe that splits at once (The Plunge, or Daybreak to the left: the Skylight's solved layout mirrored, so it rejoins just as exactly). The big spiral is a tube. Every prototype world starts in a pipe, and its covered sections are tubes.
- **Supports, trees and terrain keep clear of pipes.** A support leg is dropped if its column would pass through any gutter or pipe below (measured from the pipe's body, which sits off to one side when banked). The ground under a spiral follows the lowest pass, and tall trees keep their distance.

## Pitfalls instead of splits (v21)

- **A lower route is built by following the gutter above it, not designed on its own.** Its path is the parent's centreline plus an offset in the parent's own frame, bank and all: 11 m straight down for most of its length, then out to the side, up to the same level, and back in. Rigid in the parent's frame means the two cross-sections can never overlap however the course above banks or twists, and the route always closes exactly. (The hand-fitted Underburrow prototype, solved numerically to land within ~1.4 m, is retired, and so is its solver.) The one cost: a sideways offset in a banked frame tips the route up or down, so the swing out and climb back are only placed on straight, level stretches. A test checks the bank there on every world.
- **Open under, piped beside.** While it's under the parent the lower route is an open gutter; a pipe's top would reach up into the floor 11 m above. It closes into a pipe only once it's out to the side.
- **The far side is a bump, not a step.** The parent's pitch gets an extra smooth term that lifts the far side and lets it back down over 100 m, so nothing downstream moves (sky lines and other solved branches stay put).
- **A slow current is a firm limit.** On a lower route, drive, the booster and swipe pushes stop adding speed at its cap, and turbo and FLOW raise the cap only 20%. Otherwise a skilled rider boosts through a lower level at main-line speed and falling costs nothing.

## Sinkholes: deep pitfalls (v22)

- **The hole is where the lower tube peels away, not a break in the gutter.** The lower route now starts exactly on its parent's floor and dives 45 m. The hole is simply where its hollow still cuts the floor above (a "sink" junction: the shared hollow of the two). The gutter above doesn't change at all: no break, no bump on the far side, nothing downstream moves. This replaces v21's break-and-bump.
- **Fewer, deeper pits.** A 45 m plunge needs about 170 m to dive. The rise back up is 6.25 × the depth (about 280 m), plus 120 m to merge from the side, so a lower route needs about 570 m of course above it. Wood has room for four on the main line plus one a level down. v21 had six shallow ones.
- **The hole is as wide as the lower tube (6 m), and the gutter stays wide over it** (sink junctions don't narrow the gutter). That leaves floor and wall on both sides to ride round it in an open gutter.
- **Banked above, level below.** The offset frame blends from the parent's banked frame at the lip to the same frame with its bank taken out, deep down. A banked turn above no longer tips the route below up and down. It blends back to rigid before the swing out, so the merge always closes exactly. The check on the parent's bank now starts where the swing starts (under 40° of change), since a steady bank such as a spiral's just brings it in on a slant.
- **Lower routes are narrower pipes all the way** (W 6 m, walls 4.4 m). They're pipes because they're deep under the gutter and a pipe's top no longer reaches the floor above. They're narrower so a hole is narrower than the gutter. Through the merge each copies its parent's pipe or open gutter.
- **A merge between two different pipes is a sweep, not a capsule.** The gradual tube-split hull (a capsule round the two pipe centres) assumes a pipe's crown is a half-circle on walls at least as tall as it's wide. The narrower lower pipe isn't, and its capsule dipped 1.6 m under its floor: a fast ball fell through at the Mineshaft's merge and was recalled into the same spot, over and over. Where the pipes differ, or either is that narrower shape, the shared hollow is now the sweep of A's shape toward B's (floor, fillets and crown blending across). Any hull also gets a skin wherever it runs outside both pipes' hollows, so nothing leaves through its roof. A ray-cast test checks every merge into a pipe for a way out.
- **Orb lines on lower routes** are recorded by starting in the pipe (the recorder used to skip pipes as start points, so lower routes got no line). Recording a world also drops lines of gutters that no longer exist.



## The colony: levels of tubes (v23)

- **Levels, not private routes.** v22's lower routes were short dips that climbed straight back to their own sinkhole's gutter. The founder wanted an ant colony: upper levels hard and fast with the most sinkholes, lower levels easier and slower, and no sinkholes at the bottom. So each level is now a whole course down to its own finish line. Many sinkholes feed it, and forks (risers) climb out of it to the level above. Wood: main 7 sinkholes, then 5, 3, 0; 2 risers off each lower level.
- **Everything on the main course's distance.** Levels, chutes and risers are all functions of the main course's arc length t. A level is the smoothed spine shifted straight down (world vertical: an offset along a tilted up vector would pinch to a cusp under any sag tighter than the depth). A chute or riser blends from one gutter's frame at t to another's. Both ends are known exactly, so everything closes exactly and nothing has to be solved.
- **The spine bridges what a level can't follow** (loops, rolls, lift hills and their drops, tight helixes) and smooths the rest. The colony then measures its own lengths along the spine (τ), since under a bridged loop the course above runs on 300 m while the spine goes 100. Sinkholes and risers that meet the main course itself are refused near a bridge, because the course above is doing something else there.
- **Deeper where it must be.** A level is pushed deeper, by the same amount for all levels so their spacing stays, on a ramp no steeper than 7%, wherever anything else on the course passes within reach (the main course's next turn of the spiral, its branches). A ray-cast check of every pair of gutters keeps it honest, and so does a test.
- **Placement is by hand, checked by tools.** A sinkhole wants a straight, calm run-up on its level (in a curve the ball rides the wall and can't jump). Its chute's merge, a riser's fork and another sinkhole's run-up mustn't overlap on the same level. Two tubes between the same pair of levels at the same time go out to opposite sides. `tools/colony-check` reports clashes, slopes and crests; `tools/colony-lab` rides every sinkhole and riser.
- **The slow current is real:** drag above the level's cap, not just no more pushes. AUTO over the same stretch takes longer on each level down (a test).
- **Recall in a pipe.** The beam used to set a ball down only in an open gutter. A colony tube is a pipe all the way, so there it sets you back on the pipe's floor, rather than failing back to a checkpoint on the main course.
- **Projectors aimed by distance.** The ball keeps a projector on every gutter. Deep in the colony, the main course's projector could lock onto a loop overhead, so a riser merging back up wasn't recognised and the ball was lost. Every projector on the main course or the colony is now aimed at the ball's own main-course distance each step. With 24 gutters, a coarse grid means the ball only measures itself against the ones near it.
- **The colony holds you to its floor** (founder: "the ball needs more weight"). Over a crest the hold pulls exactly what it takes to keep contact, plus 0.3 g, capped at 12 g. A floating ball comes down at 3 g. It never acts on a ball flying over a hole above its own floor, and it does act once the ball is below it. In every pipe the air weight now pulls a ball back onto the surface it left (floor or wall, never a roof); it used to be off in pipes altogether. Ground weight 1.4 → 1.8 g, hug reach 1.5 → 2.2 m.
- **Lighter meshes.** A colony tube has a lighter ring and rows every 3 m on its straight runs. It has no outer shell where nobody sees it from outside, and it's cut into 300 m pieces the camera can cull. The land is shaped by the surface course only, so the colony runs underground and the trestles stand as they did.
- **Orb lines** are recorded on every colony tube, with AUTO not taking risers while it records. PARs re-measured: Wood 120 s, Water 100 s, Sand 95 s.

## A colony under every world, and a clean finish (v24)

- **Laid out by a tool, not by hand.** `tools/colony-plan.test.ts` plans each world's colony from the course's own shape and writes `src/courses/colonyData.ts`. Main-course sinkholes go where the course is calm (no gap, nothing on its side or upside down, no pipe opening or closing, no fork), the calmest spot in each stretch, about every 640 m. Each level down gets fewer, the bottom none, and each level's first sinkhole comes early so the level below gets a long run. The way back up (risers) is planned before a level's own sinkholes, so they get first choice of the calm spots.
- **Then it fixes and checks what it planned.** It builds the course, finds any tube that runs into anything (`tools/colony-clash.ts`), flips that tube to its other side or drops it, and checks again. Then it rides every tube (`tools/colony-vet.ts`): rolling into a sinkhole must take you down, a jump or a wall ride must get you round it, a riser must take you up, and you must never be lost. Tubes that fail are dropped. If a level's way in is dropped, anything on that level before its new start goes too, and a level with no way in goes with everything below it. Several variants (spacing, which helixes to bridge, level spacing) are tried and the best clean one is kept.
- **Levels under helixes and funnels.** A level can't follow 45 m under a helix of a turn or more, because the next turn down comes round through it. Funnel bowls (two 252° halves) now count as tight helixes and are bridged. The planner can bridge others by segment index (`bridges: ['#k']`), and it does so where a level runs into the course above. A bridge across a helix is short on the map but drops the helix's height, so the levels' height is now slope-limited over their run on the map (`COLONY.maxSlope`, 0.8): they start down sooner and run deeper there, not down a cliff. Wood is unchanged by this.
- **Deep only where needed.** Planned worlds dive deeper at a 30% grade (`grade: 0.3`), not Wood's gentle 7%, so a level is only deep under the funnel or helix that needs it. Main-course sinkholes and risers back up to the main course keep away from wherever the levels run deep, so a plunge stays a plunge and a riser can still be climbed.
- **Fewer levels where the course can't feed more.** Sheet Metal is loops end to end, so its colony is one level. Glass has two.
- **Ice's levels run straight.** A level weaves its own line, calm round its own sinkholes and forks, so dropping a tube that failed its ride changes the weave and can bring back a clash. Ice is all helixes and bowls, and that kept happening there. So Ice's levels don't weave (`weave: 0`) and sit 60 m apart, not 45.
- **Nothing leaves a level before it begins.** If a level's first sinkhole (its way in) fails and is dropped, the level now starts at the next one. Anything planned on it before that would leave from nowhere, so the planner drops it and a test checks for it.
- **Wood got three more sinkholes** (the Knothole, the Stump, the Bear Den): 10 on the main course now. Founder: "I was able to avoid most of them... there could be a few more per course."
- **A clean finish** (founder: "there's definitely glitching going on... inside the tubes... it almost seems like there's supposed to be some water... That shouldn't be any of that on this course"):
  - The forest lake was a flat plane at a fixed height, and it sliced straight through the colony underground. That was the "water". Underground, the land, the lake, the scenery and the sky are now hidden, and so is the surface course. On the surface, buried level pieces far from the ball are hidden. Both switches have a little hysteresis so they don't flicker.
  - Colony tubes draw a hair behind (polygon offset), so where two tubes share a hollow their surfaces no longer fight.
  - The pipe themes lost their glitch band slip, most of the chromatic split and the flicker. The rubber ducky bubble theme is only on the Water world, and colony tubes get no theme, just their own clean glow.
  - Where tubes meet, the outside of a colony tube is dark glass in its own glow, not the world's planks. The cut edge of one tube's lining inside the other is still a sawtooth (its triangles are dropped whole); a finer ring there is the next step.
  - Sinkhole rings and chevrons are merged by material into a few meshes. Wood at 900 m went from 302 draw calls to 172 (headless, medium quality); underground it's about 55.

## Glitches in the tubes, fixed at the cause (v25)

Founder, after riding Water and Polished Stone (2026-12-06): "you'll just be going through the tube, and all of a sudden the graphics just don't line up ... You see big panels of colors instead of what you're supposed to see, and sometimes you glitch outside of the tube for a little bit ... and then it'll pop you back in."

- **The main cause: on most worlds the tube you were riding was switched off.** v23 hid a level's far pieces while you were "on the surface", which it judged by whether the camera was under the land. That only works on Wood, where the colony really is underground. Water's and Polished Stone's courses run high above the ground, so their levels hang in the open: the camera was never "underground", and past its first 300 m the level you were riding wasn't drawn. You saw out through it (the course's supports, other tubes, the sky), until the ground happened to rise above the camera and it popped back. Now "down in the colony" means the ball is in a colony tube and more than 14 m below the course above (back up above 9 m: no flicker), or the camera is under the land as before. Down there the level is drawn whole, and the land, scenery, sky, the course above and Water's sea life are hidden.
- **Nothing pokes through a tube.** The course's support legs now keep clear of the levels too, not just the chutes and risers: on Water they went straight through them.
- **No sheets of water in the colony, or over a hole.** Water's water surface is no longer laid in the colony's tubes, nor across a sinkhole on the course: falling in, you saw it overhead as a flat panel.
- **A colony tube is never see-through.** On Glass it was glass, and you saw every other tube through it.
- **Clean cuts where gutters meet.** The edge of one gutter's lining inside another's hollow was a sawtooth of whole triangles. Now each triangle across the edge is cut where it enters the other hollow.
- **The camera stays in the pipe.** Where a pipe bends hard the trailing camera could cut outside its wall. It's now pulled in along its line to the ball until it's at least 0.5 m inside. In a colony tube it no longer switches to following the ball from above (which it did when the ball was in the shared hollow where two tubes meet). `tools/camera-lab.test.ts` measures it: the camera was out of the pipe in well under 1% of frames, so this was not the main cause.
- **Loading fast again** (founder: "the game now loads slowly. Used to be instant, but now the screen is black for a while"). The clean cut above tested every corner of every triangle near a junction, and each test searched the whole other gutter for the nearest point: on a 7 km level that's thousands of steps, for every corner. Now each test starts from where the last one landed (the corners come in order along the gutter) and searches the whole gutter only when that misses, and each corner is tested once. The colony's tubes are also built after the game starts, one a frame, nearest first (all at once if the ball nears a sinkhole or is already in the colony), so the menu doesn't wait for them. Wood's startup in headless Chrome went from 77 s (v25) and about 25 s (v24) to under 8 s (`scripts/load-time.mjs`); a real device is several times faster still.
- **Couplers where gutters meet** (founder: "the two different fractal interface, the blending of that last moment when you're changing tube to tube ... it's still a little bit glitchy"; then "we have to put in couplers ... a mask over the top of it that is the coupled graphic ... make the couplers swirl a little bit ... the swirling could be the lining up of the images"). Each gutter's pattern is laid along its own length in its own colours, so where two met, one pattern was at "metre 3,000" and the other at "metre 0", in different colours, sliding past each other at the seam. Now every gutter, over the 70 m either side of where it meets another, fades into one shared coupler pattern (`fxJunction` in `src/render/fractal.ts`). The coupler is laid out by position in the world, not along either gutter, so both linings show exactly the same light at the seam. It's a slowly swirling neon in the world's own colours, the same at every join on that world. The outside of a colony tube (seen only at joins) now glows in those colours too.
- **Couplers everywhere graphics meet** (founder, after riding them: "It's beautiful. It's almost seamless ... now that we know coupling works, you can apply that throughout any of the graphic rendering mashup that happens on any of the courses"). Every pipe's mouth now has one too, over 45 m either side, where the open gutter's look (wood or stone, rim lights, sky) turns into the pipe's projection. Two pops were also removed. The colony's levels are now drawn whole from the moment you're in any colony tube, not only once you're deep: from a chute you can see down it to where it joins the level, and that piece used to pop in. The surface (sky, land, the course above) is now hidden only once the camera is well down too, not just the ball: before, the hole above could still be in view behind you, and the sky went dark in a flash. Every course load also starts the colony view afresh; a run that ended down in the colony left the next course thinking it was still underground.

## The finish is part of the ride (v26)

Founder (2026-12-06): "the one weak spot with this whole game, it's the ending animations ... you have these amazing 3-D graphics ... and then at the end you have this 2-D rudimentary ending ... you get spat out into what almost feels like a different game at the end. Why can't we bring some of that tubular experience to the end as well". Asked how, he chose: a vortex into each world's machine, rebuilt as a hologram. What jarred was the machine scene and the jump into it; the results screen stays.

- **The chamber.** The run-out after the finish line leads into the mouth of a giant tube (46 m across, nearly 100 m long, closed at the far end) round the machine, lined with the coupler's swirl (`src/render/swirl.ts`, the same pattern as where two gutters meet, as a material of its own), dimmer, with slow rings. Inside it nothing else is drawn: the land, the sky, the course, the colony.
- **The vortex.** Instead of a 1-second hop from the end of the run-out to the machine, a corkscrew tube in the same swirl, with warp rings rushing past, carries the ball from the end of the gutter down into the machine's entry. It arrives the way that machine wants it: falling into the Plinko board, rolling along the dominoes' table, landing on the seesaw, onto the first chime, round the funnel's rim. The ball rides its floor, faster in the middle. The camera rides inside it, a few metres behind, wider-angle, then eases round to the machine's own view.
- **Holograms.** Every machine part is dark glass glowing in its own colour, every edge drawn as a line of light. The Plinko pegs are a rainbow, row by row. The funnel is the swirl itself, the platforms float with no legs, the labels are neon, and the confetti glows. The gold balls and bells glow gold.
- **No slow roll.** The run-out keeps near the speed you crossed the line (24 to 40 m/s), not a slow roll that took about 9 s on Wood.
- **Room to wind down.** Every machine now sits 30 m further on and 20 m lower than before (`Finale.MY`, `Finale.MZ`), so the vortex is 60 to 100 m of corkscrew on every world. Before, the chimes were only 10 m from the end of the gutter.

## The casting: the ball never goes into a wall (v26.1)

Founder, after riding Rubber (2026-12-06): "one or two times only the top third of the ball was showing ... the ball cannot sink below the floor ... make the floor and the entire tubes and gutters finite ... take the courses as they are right now, stamp them as permanent, so they're almost like permanent metal castings ... It's just physics. If I had a steel ball running through an aluminum tube, it's not gonna mysteriously seep into the tube or go through it."

The ball never sank in the physics: it always rolled on the surface it was given. The trouble was that the surface it rolled on and the lining you see weren't the same everywhere. A new tool measures exactly that. `tools/floor-lab.test.ts` builds every gutter's lining as the game does (headless, `tools/lining.ts`), rides every world (AUTO at two paces, into every sinkhole, up every riser) and checks, every physics step, how deep the nearest lining triangle cuts into the ball. Its "casting check" also tests every place on the lining a ball could touch: is any other stretch's lining inside it, where the physics would let it be? It found five causes, all now fixed:

- **The founder's ball in the floor: a riser's merge left a wall standing.** Where a tube rides up into the gutter above, the lining of the gutter above is cut away where it is inside the tube's hollow. The v25 loading speed-up searched for the tube from wherever the last point had landed. On a tube that winds past itself (Rubber's Sag, 160 m below its own end) that search could settle on the wrong stretch, so that patch of floor was never cut. The ball rolled up the tube with the floor of the Bounce Tunnels through its middle. Now the search always starts inside the tube's own part of the junction, the same part the physics uses. The physics does the same for its own search, and so does the tube split's roof.
- **Every loop's way out ran through its way in.** A loop shifts sideways 11.5 to 13 m, but a gutter is 13 to 14 m wide, so near the bottom the two stretches' walls stood in each other's hollow. The ball only feels the stretch it's on, so it rolled through the other's wall (Wood's loop and corkscrew, all of Sheet Metal's and Glass's loops, one on Ice). The course now finds every place where two stretches run through each other and aren't a planned split or merge (`Course.findOverlaps`): two gutters, or one gutter twice. Each becomes a junction of its own (`overlap`).
  - **Deep** (one's walls stand more than 1.6 m into the other's hollow): the two are made one hollow. The walls are cut away where they stand in the other's hollow, and the ball feels both. The cut gets a coupler over 30 m. If you cross into the other stretch, that's the stretch you're on now.
  - **Shallow** (two of the colony's tubes that only graze each other): each keeps its walls, and the ball rolls against the other's where it bulges in, as it looks.
  - Only the hollow you can see counts: an open gutter's hollow ends at its rims.
  - The search samples every 4 m. It adds 30 to 150 ms to building a course, and startup is unchanged within the noise.
- **Rows too far apart for a dip.** The colony's long tubes had a ring of lining every 3 m. Across the bottom of a dip, a straight 3 m panel stood up to a quarter of a metre above the floor the ball was on. Now the rows close up wherever the gutter bends, down to every 0.5 m sample, so the lining stays within 2 cm of the true surface.
- **Kinks in the colony's tubes.** Where the course above turns tighter than a tube runs out from under it, the tube's path folds back. Its points crowd into a few centimetres, its rings swung round in a metre and crossed, and its up flipped a quarter turn. Now:
  - The tube's direction is taken across 2 m of its path where its points crowd.
  - Those corners are rounded off (`unkink` in `colony.ts`). Only the corners move.
  - A tube's rings roll at most 0.1 rad per metre.
  - The cost: Ice's Ice Chimney now climbs on its other side, because on the old side it passed back through the level it leaves. Every world's recorded orb lines were re-recorded.
- **Tube splits in the colony: the divider's top and the roof.** The top of the divider, where one pipe splits from another, was drawn on a circle round the crown. The colony's pipes have straight walls below the crown, so there it stood a metre inside the pipe. It is now drawn where the walls really are. Rows that don't follow on (the divider closing up, a jump) are no longer joined into long slivers across the hollow. The divider's top is now a ridge, not a flat shelf, in both the physics and the lining. A ball riding right over the split line, as the divider rose into the roof, was squeezed between the two and through the roof; on a ridge it rolls off into one pipe or the other.

**After:** on AUTO, every world's main course stays within 0.2 m. That is the ball's own rolling contact against rows and rings a few centimetres off the true curve: no visible sinking. Before, the loops cut it 1.3 m deep. Rubber's colony is clean, where it had been 2.3 m.

**Left over:** across all the colony rides, a few one- or two-frame touches of 0.2 to 0.5 m. Two spots are known:
- A split on Wood's Warrens: 0.3 m for 8 frames.
- A tight hairpin in Water's Trench level, which AUTO never rides. The casting check finds a ball could reach it there.

`tests/casting.test.ts` rides Wood on AUTO through both loops, and Rubber down the Sag and back up into the Bounce Tunnels. Both must stay under 0.3 m.

## Heavier balls, a glass ball, every world free (v26.2)

Founder (2026-12-06): "Whatever the relative weight is for each ball, add 15% more weight to all of them. The balls need a little bit more weight for the track, and also I want to add one more ball, a glass ball ... the wood ball flies in the air too much ... It can go in the air, but it shouldn't just keep flying." Then: "make sure the jump still works at these new weight ratios, so that we can jump obstacles." And: "take out the paying 99 cents for the additional courses. This is going on a free platform ... I don't wanna deter anybody."

- **15% more weight, every ball** (`WEIGHT.all` in `src/physics/balls.ts`). The ball's weight in the game is its heft, the pull on top of plain gravity: the pull back down once it's off the surface, the press into the floor at speed, the hug over a crest. Each ball's heft is now 15% more, and the balls keep their weights relative to each other (steel 1.15, glass 1.01, rubber 0.92, wood 0.75).
  - Two things are left as they were. The cross-gutter weight that tilt steering leans on is unchanged, so the controls feel the same. Your own jumps are unchanged too, so a single jump still lifts the ball's underside about 3 m at 20 m/s (an obstacle block is 1.7 m). A double jump still clears a sinkhole: with the extra weight on jumps too, Wood's Badger Sett could no longer be jumped.
  - `tools/weight-lab.test.ts` measures it: on AUTO over five worlds, the wood ball spent 6.7% of the run off the surface when it hadn't jumped, and now 5.4%; glass went from 4.9% to 4.4%. Steel and rubber barely change, because they already came straight back down. The longest flights left (about 1.2 s) are the designed gap jumps, which keep the flight they were built for.
- **A glass ball: a big cat's-eye marble.** Clear glass with three twisting coloured vanes (orange, blue, gold) so you see it spin. On high quality it's real glass, the world refracted through it with a breath of green in its depth; on battery saver it's simply see-through.
  - Its physics come from what glass is: a third of steel's density and a third of its stiffness, and a marble's bounce (about 90% off a hard floor). It's smoother than steel, so it grips a little less (0.92). Its heft is 0.88 before the 15%, between rubber and steel, where its density puts it.
  - Its knock is a glassy clink (a tick, then the ball ringing high and clean). Its roll is a brighter hiss, and its buzz is a crisp one.
  - The ball picker is now four across: Steel, Glass, Rubber, Wood. On AUTO it finishes every world, like the others (tests/balls.test.ts).
- **Every world free, for now** (`COMMERCE_CONFIG.allWorldsFree`). Every world shows FREE and plays at a tap; the menu reads "Every world is free"; the Purchases card in settings is gone (the Ad Room's reset stays). The purchase path (store products, entitlements, the simulator) is all still in place, switched off: set the flag to false to sell worlds again.


## CHILL creeps: the Auto Ball slider, wired up (v26.3)

Founder (2026-12-06): "chill is way too fast. Chill should be creeping along no turbos, just like a 5 mile per hour roll ... The rip is fine. It's amazing ... this game going very slow is so interesting to watch all the visuals." And: "I don't think chill mode does jump the sinkholes. It's chill about it." "Chill mode could speed up a little bit for the loop de loops ... Or you just pick a speed that still can make the loops that's as chill as possible ... if the ball ever stops, people can swipe forward."

The CHILL–RIP slider had never been connected: whatever it showed, AUTO always ran at pace 0.6. That pace is what the founder has been calling RIP, so it stays exactly as it was, at the far right, and it's where the slider starts.

- **The slider** (`Game.autoFor`, remembered as `gb.autoSlider`). The left 40% creeps: a cruise from 8 km/h (5 mph) at the far left, rising smoothly to about 145 km/h. The readout shows that speed. From there to the right end it's the pilot's own pace, from a hands-off roll (ROLL) to RIP (pace 0.6, as before).
- **A hand on the ball** (`BallInput.hold`, ball.ts). The pilot holds the ball back to the cruise (or to what's needed just ahead), easing it at most 12 m/s². It holds back only the roll along the gutter: holding all of it, a banked stretch's sideways pull took over and the ball crept off an open edge. The tube's current, FLOW and the beam's push all stop at the hold.
- **Just enough for the loops** (`ProPilot.needSpeed`). For every gutter, a pass from the end back to the start works out the least speed that still gets the ball round: over the tops of loops and inverted rolls, across gaps, round open-sky banks, up to whatever the gutter it runs into needs. Rolling resistance and the soft worlds' drag count against it; the throttle counts for it. It's nothing almost everywhere, and rises only in the last few dozen metres before a loop or a gap. The creep throttles up just for those, then the hand brings it back down.
- **Chill about it.** Creeping, it never jumps a sinkhole: it rolls down into the colony and on through it. No pushes, no turbo, no brake swipes, no chasing the orb line (that line is laid where a fast ball rides, high round the turns); it keeps to the middle.
- **If it stops**, it gives itself a touch of throttle. In a pipe, anything facing up counts as floor for that.

**Measured** (`tools/creep-lab.test.ts`, every world at the far left): every world finishes with no falls. Median speed is 9.2 km/h (the hand lets it run a touch over 8). A run takes 14 to 48 minutes, mostly down through the colony. The loops still need their speed: the fastest moments are Sheet Metal's and Rubber's loops (about 180 km/h for a second or two), Glass's, Mud's and Polished Stone's (115 to 125). Everywhere else it never goes over 50 km/h. At a fifth of the slider (34 km/h) every world finishes too, in 4 to 12 minutes, with no falls.

Three things the creep found, fixed:

- **A number that wasn't one.** On an open stretch that turns upside down (Sheet Metal's Magnet Mile), the open-bank part of the pass took a square root of a negative number. That "no number" ran back up the whole gutter, and the hold would have frozen the ball. The pass now only treats real banks as banks; the pilot never hands the physics anything but a number; and the physics ignores a hold that isn't one.
- **The beam's grip through a loop is also a throttle.** Holding on through Sheet Metal's loops, it drove the creeping ball to 330 km/h. It now stops pushing at the hand's hold; it still grips.
- **The Ice Chimney crossed itself.** Between 204 and 212 m up it, its floor opened into its own coil below, so a ball climbing slowly dropped through and went round again, and again. A player climbing it slowly could have been caught the same way. It now leaves The Frozen Deep 300 m earlier (2000 m instead of 2300 m), where it crosses nothing, and its orb line has been re-recorded. The riser tests and the floor lab are clean on Ice (worst 0.24 m, one- and two-frame touches, where it had been 0.47 m).
  - Where a pipe's floor does open into another one (the overlaps made one hollow, v26.1), the course now records the hole (`Junction.holesA` / `holesB`). The creep speeds up enough to roll across it. Nothing else reads it.

`tests/creep.test.ts`: the slider's two ends; the need is a number on every gutter of every world; on Wood, creeping holds 6 to 12 km/h, never stops, never jumps, never falls.

## A throttle you can work with your thumb (v26.4)

Founder (2026-12-06): "the chill to rip slider is tiny, and so are the buttons. People are gonna wanna throttle up and throttle down, so can you make that a little easier to manage?"

- **AUTO and INSANE** are now 44 px tall on a phone (Apple's minimum for a comfortable tap) and 54 px on an iPad, with bigger type, side by side.
- **The throttle** is a bar right across the top of the screen, under them (the width of a phone, 600 px on an iPad):
  - **The whole bar is the slider.** Touch anywhere on it and the pace jumps there; slide your thumb and it follows. You don't have to find the knob first. (iOS Safari's own sliders only move when you grab the knob.)
  - **− and + at either end**, labelled CHILL and RIP. One tap moves it a notch (a twentieth of the bar). Hold one down and it keeps going, about seven notches a second, with a light tick on phones that can vibrate.
  - The knob is 32 px on a phone and 40 px on an iPad, and the bar fills cyan to pink as you go from chill to rip. The readout, hung just under the bar's right end so the bar gets the whole width, shows the speed it's holding to (8 KM/H … 145 KM/H), then ROLL, then RIP.
- The trick callouts (GAS, GRIP and so on) moved down below the bar.

## A finger on the ball stops it (v26.5)

Founder (2026-12-07): "If you swipe back on the ball, it slows it down, but if you put your finger on the ball, it doesn't stop it. That doesn't make sense ... holding your finger on the ball should bring it to a stop. And then if you want to get it going again, you have choices of tapping the screen or swiping forward on the ball or just starting auto mode." And: "when you let go [of] the ball, it can slowly roll forward with the gravity ... if gravity is on the cards for that position."

- **The gesture** (input.ts). Put a finger on the ball and keep it there. It has to be on the ball, or within a fingertip of it (70 px, or a bit over twice the ball's size on screen when it's close). It has to stay put, moving no more than 14 px, for 0.17 s, so a tap or the start of a swipe isn't a hold.
  - A thumb resting at the edge of the screen while you hold the phone doesn't count.
  - Start swiping from a hold and it becomes a swipe from where your finger was, so you can hold, then flick forward, and you're off.
  - On a computer, press and hold the mouse on the ball, or hold X.
- **The stop** (ball.ts, `BallInput.stop`). It works like a hand pressed on a rolling ball. It slows the ball at 12 m/s², plus more the faster it's going, up to 38 m/s² (the swipe-back brake's rate). That's firm but not a freeze: 30 m/s stops in about 1.6 s and 60 m/s in about 2.4 s.
  - Then it holds the ball still against the slope for as long as the finger stays. The tilt doesn't steer it, propulsion doesn't push it, and a pipe's current and the beam don't carry it.
  - Stopping makes the brake's scrape and buzz.
  - In the air there's nothing to press against, so it waits for the ball to land.
- **Letting go.** The ball is the course's again: downhill, gravity rolls it on (on Wood's long 7 % straight, about 4 m/s after the first second). In a pipe, the current takes it. To get going from somewhere flat, tap, swipe forward, or switch on AUTO.
- **AUTO** stays on under your finger: the finger wins while it's down, and AUTO picks the ball back up when you lift it.
- **A ball you've stopped waits for you.** It isn't reset as stuck, however long you leave it (`BallPhysics.parked`), until it rolls on.

`tests/finger.test.ts`: a fast ball on a downhill stops in 0.8–2.5 s, stays put for 12 s with no reset, and rolls on when let go. A ball parked on the flat waits 15 s, then a swipe forward rolls it on. A pipe's current can't carry a held ball.
