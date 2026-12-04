# Balls: what your ball is made of (v19)

> "I've been trying to do all these different courses with the same ball, but actually what I should do is have multiple different types of balls you can run on each course ... every different ball that's made from a different medium should ride the course differently." (founder, 2026-12-03)

There are three balls, picked on the menu under **Your ball**. The choice is remembered on the device and applies from the next course you load:

| Ball | Character |
|---|---|
| **Steel** | The tuned reference. Heavy and planted, with a crisp knock. It shrugs off air and bumps, is quickest on the hard, fast worlds, and ploughs into sand and mud. |
| **Rubber** | Grippy and springy. It carves corners and bounces off everything, squashes when it lands, rolls muffled and squeaks when it slides. It feels the air, and its own squish costs it a little on hard straights. |
| **Wood** | Light and lively, with a dull tock. It nearly floats in the river and is carried by the current, and it skates over sand, mud and snow. It thuds rather than bounces on hard tracks. |

Best times and saved runs are kept per ball, so each ball has a fair race. Steel keeps the existing records. You can still race any saved run as a ghost, whichever ball made it.

## Where the physics comes from

The knock is the method of FlickThicket's Newton's Cradle (`site/sims/cradle/physics.js` in the FlickThicket repository, Whitewolf Creative Works' own code). The cradle started on matter.js and replaced it with its own physics on 2026-11-29, because matter.js smeared each knock along the row. Gutterball reuses the method, not the file. `src/physics/balls.ts` holds three things.

**The material table.** Each ball has a real density (kg/m³) and stiffness (Young's modulus, GPa), and the track surfaces have the same:

| | Steel | Rubber | Wood |
|---|---|---|---|
| Density (kg/m³) | 7850 | 1100 | 700 |
| Stiffness (GPa) | 200 | 0.005 | 12 |

Each material's damping is fitted so the ball bouncing off a hard, lossless floor keeps its real bounce: steel about 95%, rubber about 82%, wood about 60%. Surfaces are fitted the same way: a hard ball bouncing off them keeps wood 55%, concrete 62%, metal 90%, ice 75%, glass 92%, rubber 80%, stone 85%, grating 75%, sand 6%, mud 3% and snow 10%. Water's channel bed counts as stone; the water itself is the medium's business.

**The knock** (`knock()`). A hit is worked out in fine steps for the millisecond it lasts, at a real pinball's scale (27 mm across; the game's ball is about 85 times bigger, and speeds scale with the square root of size):
- Hertz's contact law: the push grows as the dent to the power 1.5.
- Hunt-Crossley damping.
- Each body loses its part of the knock in proportion to its share of the dent. That's why a rubber ball springs off a wooden floor (the rubber takes the dent, the wood barely moves) while a steel ball thuds on it (the wood takes the dent and soaks it up).

The game applies it as this ball's bounce divided by a steel ball's bounce on the same surface and at the same speed (`knockVsSteel()`, remembered per ball, surface and speed band). So **steel is exactly as it was**, and the others differ from it by physics:

| | Wood track | Concrete | Metal | Glass | Ice |
|---|---|---|---|---|---|
| Rubber vs steel | ×1.44 | ×1.26 | ×0.89 | ×0.88 | ×1.08 |
| Wood vs steel | ×1.00 | ×0.94 | ×0.66 | ×0.69 | ×0.89 |

**The knock's length** (steel about 1–2 ms, wood about 1 ms, rubber about 20 ms) becomes each impact's `sharpness` (0 for a soft thump, 1 for a crisp click). It drives the sound (`AudioEngine.ballKnock`) and the length and strength of the phone's buzz. This is the one-physical-event idea from the brief: the same knock is heard, felt and seen (rubber's squash in `BallView.knock`).

## The other traits

Each trait is a multiplier that is exactly 1 for steel.

| Trait | Steel | Rubber | Wood | What it touches |
|---|---|---|---|---|
| grip | 1 | 1.55 | 1.12 | track friction (both static and kinetic) |
| rollDrag | 1 | 1.6 | 1.3 | rolling resistance on hard tracks |
| air | 1 | 1.48 | 1.62 | air drag: (7850 / density)^0.2, tamed so every ball can still rip |
| sink | 1 | 0.37 | 0.30 | sand, mud and snow drag, plus their rolling resistance (by √sink): √(density / 7850) |
| heft | 1 | 0.8 | 0.65 | the game's heavy-ball extras: cross-gutter weight (and the tilt lean that rides on it), the press over crests, the crest hug, the air weight |
| landBounce / rollBounce | 0.3 / 0.35 | 0.6 / 0.6 | 0.3 / 0.35 | how much bounce survives a landing or a bump while rolling |
| buoyancy | 0.28 (tuned) | 0.91 | 1.43 | water density / ball density (steel keeps the tuned 0.28): wood very nearly floats |

## Measured

All twelve worlds on AUTO at chill, middle, rip and insane (`FLOW_BALL=rubber|wood` in `tools/flow-lab.test.ts`).

- **Total time over the 48 runs:** steel 3873 s, rubber 3889 s, wood 3855 s.
- **Mud on chill:** steel 136 s, rubber 85 s, wood 84 s.
- **Sand on chill:** steel 148 s, rubber 135 s, wood 133 s.
- **Ice at rip:** steel 65 s, rubber 55 s, wood 52 s.
- **The hard, fast worlds on chill** (Wood, Concrete, Metal, Glass): steel is 3–8% quicker.
- **Designed jumps (gap lab, `GAP_BALL`):** every ball clears them; misses were steel 4, rubber 3, wood 4, all at very slow launch speeds.
- **Lost balls over the 48 runs:** steel 1, rubber 1, wood 3.
  - Two of the wood ones are at insane speed (500–700 km/h) on side routes.
  - The third: on chill, the autopilot holds the beam mid-jump on Neon Rebound's last trampoline and pulls the wooden ball short. The recall brings it straight back.

`tests/balls.test.ts` covers steel staying exactly itself, the real bounces, rubber's long knock, each ball's strengths and weaknesses, impacts carrying the ball and sharpness, and rubber and wood both finishing all twelve worlds on AUTO.

## Not yet

- **Ball against ball** (for multiplayer). The cradle's contact is exactly the right model for it: a steel ball outweighs a wooden one about 11 to 1.
- **More balls.** The cradle also has glass, crystal, brass and billiard. Each is a row in `BALLS` plus a look and a voice.
- **The Apple Watch game** still rides steel only.
- **Whether balls are free or bought** is a commercial decision still to make. For now all three are free.
