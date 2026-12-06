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
