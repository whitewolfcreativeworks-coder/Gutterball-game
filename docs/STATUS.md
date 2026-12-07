# Build status — first playable (2026-11-03)

Legend: ✅ done & verified here · 🟡 done, not verifiable in this environment · ⬜ not started / planned

## Objective A — playable Gutterball

| Item | Status | Evidence |
|---|---|---|
| 3D game, metallic ball, broad U gutter | ✅ | screenshots/, smoke test |
| Downhill movement, stable rolling physics | ✅ | tests: rolling-sphere acceleration law, `ωr ≈ v` |
| Lateral steering (force, no teleport) | ✅ | test: no position jumps |
| Wall climbing driven by speed & curvature | ✅ | test: faster → higher on outside wall |
| Jump (threshold, debounce, cooldown, coyote time, momentum kept) | ✅ | tests |
| Magnetic traction + airborne capture, tractor beam VFX & sound | ✅ | tests: bounded force, moderate capture; loop screenshots |
| Vertical loop, spiral, banked 52° wall ride, covered-bridge tunnel, 2 gaps | ✅ | course test, screenshots |
| Full tubes ("The Burrow"): gutter walls curl closed into a pipe you can roll all the way round; camera rolls with you | ✅ | tests: ride through, roll over the roof; screenshots tube-*.png |
| Tube split + merge (Y-junctions): the pipe splits into the Dark Line and the Skylight (bursts out into daylight), which merge back | ✅ | tests: both routes; branch layout solved numerically to rejoin within ~2 m |
| Obstacles (barrier, offset blocks, slalom posts, gates) | ✅ | autopilot avoids them; physics collides |
| Complete wooden course "Timberline Run" (1.9 km, ~90 s) | ✅ | completes with 0 falls under autopilot |
| Completion, results, best time, checkpoints, fast respawn, restart | ✅ | |
| Shared sensory event system | ✅ | `src/core/events.ts` |
| Physics-driven procedural audio | 🟡 | implemented; **not listened to** — headless Chrome has no audio output here |
| Haptics | 🟡 | Android Vibration API path implemented; iOS Safari has no vibration API (optional iOS 18 tick driver is **unverified**); Core Haptics needs the native wrapper |
| Tilt controls with calibration, swipe propulsion | 🟡 | implemented; **not tested on a real phone** (no device here). Touch-drag and keyboard fallbacks work |
| Attractive environment (sky, forest valley, trestles, fog) | ✅ | screenshots |
| Performance on phones | 🟡 | unknown until tried on a device; Settings → Graphics → "Battery saver" halves the cost |

| Eleven hand-composed courses, each with its own course style (bobsleigh, duelling looper, Apollonian loop cascade, wild-mouse stack, dive coaster, ski jump, river run, dune terrain, crack delta, rebound labyrinth, storm drain), from an element library; 3-way and 2-way splits with automatic junctions and rejoins | ✅ | tests: every world completes; every branch rides back onto the main course; self-intersection scan |

| **v26 — the finish is part of the ride:** the run-out leads into a giant chamber lined with the coupler's swirl; a corkscrew vortex in the same swirl carries the ball down into the world's machine; the machines (Plinko, dominoes, hoop, chimes, funnel) are holograms: dark glass glowing in neon, edges drawn in light, the funnel a swirl; nothing else is drawn in the chamber; no slow roll after the line. | ✅ | tests/finale.test.ts (every machine plays out on its own); screenshots of each machine (screenshots/finale-*-v26.png). Not yet seen on a phone. |
| **v26.1 — the casting:** the ball never shows inside the lining. A riser's merge left a patch of floor uncut (the founder's ball in the floor on Rubber); loops' ways out ran through their ways in; the colony's long tubes had 3 m rows that stood proud of dips, and kinks that folded their lining through itself; a colony split's divider top stood inside the pipe and could squeeze the ball through the roof. All fixed, each place where two stretches run through each other is now a junction of its own, and a lab measures it. | ✅ | tests/casting.test.ts (Wood on AUTO, Rubber's Sag); tools/floor-lab.test.ts (every world: AUTO, every sinkhole and riser, the casting check). Not yet seen on a phone. |
| **v26.5 — a finger on the ball stops it:** hold a finger on the ball (not a tap, not a swipe, not a thumb on the edge) and it comes to a firm stop and stays there, against the slope, until you let go; then gravity (or a pipe's current) has it again. Works under AUTO too. A ball you've stopped is never reset as stuck. Desktop: click-hold the ball, or hold X. | ✅ | tests/finger.test.ts; full suite. Checked in a headless browser (touch held on the ball vs a thumb at the edge). Not yet seen on a real phone. |
| **v26.4 — a throttle for your thumb:** AUTO and INSANE are 44 px tall (54 px on iPad). The CHILL–RIP bar runs right across the top: touch anywhere on it and slide; − / + either end step it a notch, and keep stepping while held, with a light haptic tick. The readout hangs under the bar's right end. | ✅ | Checked in a headless browser at phone, small-phone and iPad sizes: tap, drag, ±, hold-to-repeat, and touch. Not yet seen on a real phone. |
| **v26.3 — CHILL creeps:** the Auto Ball slider is wired up (it never had been: AUTO always ran at RIP's pace). Far right is RIP, as before. The left 40% creeps: 8 km/h (5 mph) at the far left, a hand on the ball holding it there; it speeds up just enough for loops and gaps, rolls down sinkholes instead of jumping them, no pushes or turbo. Fixes found on the way: a no-number in the speed planner on open inverted stretches, the beam's grip driving a creeping ball to 330 km/h in a loop, and the Ice Chimney crossing itself (moved 300 m along its level). | ✅ | tests/creep.test.ts; tools/creep-lab.test.ts (every world finishes, no falls, median 9.2 km/h, 14 to 48 min); courses tests (Ice's risers); floor lab on Ice (worst 0.24 m). Slider and creep checked in a headless browser. Not yet seen on a phone. |
| **v26.2 — heavier balls, a glass ball, every world free:** every ball 15% heavier (its pull back down from the air and its press into the floor; steering and your own jumps unchanged, so jumps still clear obstacles and sinkholes); a glass ball (a cat's-eye marble, real refraction on high quality, a marble's bounce and clink); every world free to play for now, the purchase path switched off. | ✅ | tests/balls.test.ts (heavier, glass, jumps clear a 1.7 m block, glass finishes every world on AUTO); tests/commerce.test.ts; tools/weight-lab.test.ts; screenshots/glassonwood.png, glassball.png, menu-v26.2.png. Not yet seen on a phone. |
| **v25 — no more glitching in the tubes:** on worlds whose course runs high above the ground (Water, Polished Stone and others) the level you were riding was switched off past its first 300 m, so you saw out through it and it popped back when the ground rose; now the colony view switches on depth below the course, so down there the tubes are drawn whole and everything outside is hidden. Also: support legs keep clear of the levels; no water sheets in colony tubes or over sinkholes; colony tubes never see-through (Glass); clean cuts where gutters meet instead of a sawtooth; the camera is kept inside pipes. Then (v25.1) loading made fast again: the junction cut searched the whole other gutter for every corner; the colony's tubes are now built after the game starts, nearest first. Then (v25.2) couplers: wherever two gutters meet, both fade into one shared swirling pattern laid out in the world, so the seam shows the same light on both sides. Then (v25.3) couplers at every pipe mouth too; no pop-in of the level ahead from a chute; no flash of the sky going dark behind you. | ✅ | Screenshots inside Water's and Polished Stone's levels (screenshots/colony-*-v25.png); tools/camera-lab.test.ts (camera outside the pipe in well under 1% of frames, before and after). Not yet checked on a phone. |
| **v24 — a colony under every world, and a clean finish:** every world now has levels of tubes under it, sinkholes and risers, laid out by a planner from the course's own shape and kept only where a ride proves they work (counts below). Wood got three more sinkholes (10 on the main course). Graphics: underground, the land, lake, scenery, sky and surface course are hidden (the forest lake was a flat plane slicing through the tubes, the "water" glitch); colony tubes draw a hair behind so shared hollows don't flicker; pipe themes lost their glitch slip and flicker (the bubble theme is only on Water; colony tubes get none); the outside of a colony tube is dark glass in its own glow, not planks; sinkhole decorations are merged into a few meshes (Wood at 900 m: 302 → 172 draw calls; underground about 55). | ✅ | tests/courses.test.ts (the colony under every world: shape, nothing before a level begins, no clashes; every sinkhole: roll goes down, jump or wall ride stays up, never lost; every riser: take it up, pass it by); tools/colony-plan (+ colony-clash, colony-vet), colony-lab, colony-check. Per world (sinkholes per level, top first / risers): Wood 10/5/3 / 6, Concrete 4/2/1 / 1, Sheet Metal 1 / 0, Ice 4/4/3 / 4, Water 5/4/2 / 3, Glass 3/1 / 0, Rubber 3/1/1 / 1, Sand 7/3/2 / 2, Mud 4/3/2 / 1, Polished Stone 2/1/1 / 0, Steel Grating 6/4/1 / 4, Snow 8/5/2 / 2: 108 sinkholes, 24 risers. Known: Sheet Metal has one level and Glass two (loops end to end); several worlds have few or no risers yet; where two colony tubes meet, the cut edge of one tube's lining is still a sawtooth; frame rate on phones still unmeasured. |
| **v23 — the colony:** three whole levels of tubes under Timberline Run (the Root Tunnels, the Warrens, the Deep), each running to its own finish, slower and easier the deeper it goes. 15 sinkholes (7 on the main course, 5, 3, none at the bottom) and 6 risers back up a level. The ball is held to the floor down every plunge, and it's heavier in every pipe and a little heavier everywhere ("the ball leaves the ground too easily"). AUTO jumps every sinkhole (double jump) and takes risers when it's down. | ✅ | tests/courses.test.ts (the colony's shape, no clashes, watertight merges, every sinkhole: jump stays / roll goes down on the floor / never lost, every riser: follow it up / pass it by, deeper is slower, every level finishes); tools/colony-lab, colony-check, course-atlas (+ scripts/atlas-plot.py), auto-pits (0 falls at every pace). Design: [DESIGN.md](DESIGN.md#the-colony-levels-of-tubes-under-the-course-v21-pitfalls-v22-sinkholes-v23-colony). Other worlds: no colony yet. Known: with the heavier ball, AUTO at chill pace on Rubber climbs out over one S-bend's built-up wall (one recall); every other world and pace, 0. Wood builds in ~0.7 s on a laptop (24 gutters). |
| **v22 — sinkholes:** pitfalls are now sinkholes you can see coming (rim rings, chevrons, a glowing dip) that open into black-hole tubes 45 m deep. Each tube is its own course: violet/cyan glow, rings down the plunge, weaving its own line, a slow current, then up and back in from the side. Wood has five: the Root Cellar, the Mineshaft, the Foxhole with the Underburrow a level below it, and the Sawpit. Jump the hole, ride the wall round it, or roll in (about 2.5-7 s lost). Merges into pipes are watertight. Left/right splits stay on Wood's High Road and Ridge Route and on the other worlds. | ✅ | tests/courses.test.ts (every Wood sinkhole: jump or wall-ride stays on, roll-in drops > 20 m and costs time, never lost; lower routes close exactly and keep clear on every world; merges into pipes are watertight); auto-pits, course-map. Superseded by the v23 colony. |
| **v21 — pitfalls:** on Timberline Run the left/right pipe splits are gone; six pitfalls instead, on three levels (jump the break or drop to a slower lower route that follows the course beneath and climbs back in from the side; one has a pit of its own, down to a third level). Walls are back to standard height before every pipe and covered tunnel, on every world. | ✅ | tests/courses.test.ts (every Wood pit: jump stays on, miss drops down and costs time, never lost; lower routes keep clear of the gutter above on every world); tools/pit-lab, pit-geo, auto-pits, entry-lab. Superseded by v22 sinkholes. |
| **v20 — the game:** orbs along a recorded racing line on every gutter, streak multiplier, flow meter and FLOW, three stars per course and ball, wider open gutter, obstacles switched off | ✅ | tests/orbs.test.ts (every course laid, catching, streak, FLOW, restart, routes, stars, AUTO earns the orbs star); tools/orb-lab.test.ts; screenshots. Design: [DESIGN.md](DESIGN.md). Orb sounds and haptic ticks 🟡 not heard/felt here. |

## Objective B — commercial foundation

| Item | Status |
|---|---|
| Course menu, Wood free forever, 11 worlds at provisional $0.99 | ✅ |
| Live in-engine course previews (never grant ownership) | ✅ |
| Entitlement abstraction + purchase **simulator**, restore, forged-flag rejection | ✅ tested |
| Real StoreKit / Play Billing | ⬜ needs native build + store accounts |
| Ad Room: manual start, one session, stop-anytime partial credit, no autoplay/queue, pause on background | ✅ tested |
| Time-based credits, random temporary cosmetic rewards with disclosed odds, expiry | ✅ tested |
| Server-authoritative accounting rules, idempotent settlement, append-only ledger, reversals, reconciliation | ✅ as a pure module running *in the browser* (simulation) |
| Production backend, real ads, real billing, device attestation | ⬜ API contract & fraud model in AD_ROOM.md |

## The twelve worlds

All 12 material profiles (physics, medium models, acoustics, haptics, visuals) are implemented and every course is completable. Wood is hand-designed; the other 11 courses are **procedurally assembled prototypes** — playable, distinct in feel, but not yet hand-crafted, and their scenery is simpler.

## Verified vs. not

- ✅ Type-check, 50 unit tests, production build, headless-Chrome runs with zero page errors (menu, gameplay with keyboard input, previews, Ad Room flow).
- 🟡 Not verified: real iPhone/iPad/Android behaviour (sensors, audio latency, haptics, frame rate), audio by ear.
- ⬜ No native iOS/Android builds were produced (no macOS/Xcode/SDK/signing here).

## Known issues / next steps

1. Tune tilt thresholds and sensitivity on real devices (first thing to do with your phone).
2. Listen-test and tune the procedural audio mix per material.
3. Hand-design the next worlds (Ice and Sheet Metal first, per brief).
4. Native wrapper (Capacitor) for Core Haptics + StoreKit; see MOBILE.md.
5. Camera inside tight loops sits close to the surface; consider a dedicated loop camera.
6. Rotating hazards and split pathways are designed for but not yet in a course.
