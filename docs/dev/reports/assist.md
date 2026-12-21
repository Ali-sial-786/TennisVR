# Play style: making the game playable (report)

> Round 5: a new top level, **Easy**, is now the default (swing-to-hit,
> Auto-move, a floating serve), measured against a far weaker scripted
> player: `docs/dev/reports/easy-mode.md`. Assisted, Light and Simulation
> below are unchanged (their seeded runs hash as before).

**Why.** The owner's first session on a real headset: *"The game is unplayable;
even on easy mode it's hard to hit a serve or return."* The game was built as
a strict simulation (the controller is a true-size racket, the ball a true
33 mm ball, the impact the real free-racket model; the only help was the toss
assist), and every automated player solved the exact racket pose, so no test
ever showed it. This pass adds a **Play style** setting, `assist`:
`'full'` (**Assisted**, the default for new and existing installs), `'light'`
(**Light**) and `'off'` (**Simulation**: the game exactly as it was,
bit-identical for seeded runs). None of it has been tried on a headset by me.

All tunables are in one table per level, `ASSIST` in `src/game/assist.js`;
the Beginner's feeding is `FEEDING` in `src/ai/profiles.js`.

## How it was measured: the sloppy human

`test/helpers/sloppyHuman.js` plays through the real human pipeline (XR-shaped
input, HumanShell, Locomotion, RacketRig, the sweep and the impact, ServeToss)
like someone who has never held a racket in VR:

| | |
| --- | --- |
| Reaction | reads the ball 250 ms after the opponent's hit |
| Footwork | walks (1.4 m/s at most) to where it can hit; a ball it can't reach that way is "unreachable" and let go |
| Swing | a rigid arc about a pivot 1 m from the contact, head speed uniform 3 m/s (a push) to 20 m/s (a swipe); 70 % low to high, 20 % flat, 10 % high to low |
| Errors (Gaussian sd) | the string point misses the planned contact by 10 cm in each axis; 50 ms early / late; the face 15° off in pitch and in yaw |
| Serve | half the tosses are a trigger click with the hand still, half a clumsy lift (2.5-5 m/s, tilted 12° sd, let go 50 ms early / late); then an overhead (60 %), sidearm (25 %) or underarm (15 %) swing with the same errors |

`test/helpers/assistStats.js` plays N points per cell and records every
swing, contact, serve, point and every CPU ball; `node tools/assist-stats.mjs`
prints the table (300 points per cell, seed 7, about 15 s).

## Results

Sloppy human, 300 points per cell (contact = swings at reachable rally balls
that touched the ball; landed in = of those contacts; serve in = service
points that started with a serve in; rally = mean shots that landed in, ace 1,
double fault 0, as in `test/aiMatch.test.js`):

| | contact | landed in | serve in (DF) | re-tosses per service point | rally | points won |
| --- | --- | --- | --- | --- | --- | --- |
| Simulation vs Beginner (today's game) | 72 % | 6 % | 1 % (99 %) | 2.58 | 0.54 | 2 % |
| Light vs Beginner | 78 % | 55 % | 86 % (14 %) | 1.57 | 2.49 | 12 % |
| **Assisted vs Beginner** | **91 %** | **96 %** | **100 % (0 %)** | 0.28 | **5.60** | **62 %** |
| Assisted vs Club | 90 % | 92 % | 100 % (0 %) | 0.33 | 3.14 | 26 % |

Targets on Assisted vs Beginner were contact ≥ 85 %, ≥ 75 % in, ≥ 85 % serve
in, rally ≥ 4, a clear majority won: all met, on three seeds (seeds 3 / 7 / 11:
won 59-62 %, contact 89-91 %). Light sits between Simulation and Assisted on
every count. Simulation reproduces the owner's report: a beginner lands 6 % of
contacts and double-faults 99 % of service points.

**Your shots stay yours.** The competent RobotHuman on Assisted against Club
(120 points): heading error between where it aimed and where the ball went,
mean 3.5°, p90 3.8°, max 4.0° (target < 8°; on Simulation 0.5°); ball speed
follows racket speed, r = 0.59 (the 108 km/h cap clips its hardest shots;
the sloppy human's r = 0.90). The remaining 3.5° is the enlarged ball touching
~5 cm earlier in the swing, when the face is a little earlier in its arc.

**Assisted is not autopilot.** A hard swipe that would still miss after the
first blend gets one tighter blend and then goes out if that misses too: 4 %
of the sloppy human's contacts go out or into the net, almost all of them hard
swings. Pace still follows the swing (a push comes off at ~60 km/h as a loopy
ball, a swipe at up to 108 km/h).

## What the Beginner sends you, before and after

Measured against the RobotHuman (it returns every ball, so it sees the CPU's
rally balls; the sloppy human on Simulation never gets one back), 200 points;
"off your forehand" is where the ball passes 0.45 m in front of where you
stood when it was hit, against a forehand contact point 0.65 m to your side;
p10 / mean / p90:

| | before (Simulation) | after (Assisted) | target |
| --- | --- | --- | --- |
| launch speed | 70 km/h | 66 km/h | |
| speed at the bounce | 45 / 50 / 57 km/h | 45 / 48 / 51 km/h | 35-55 |
| height where it reaches you | 0.38 / 1.14 / 1.76 m, 54 % knee to chest | 0.31 / 1.06 / 1.77 m, 61 % knee to chest | knee to chest |
| off your forehand point | 2.17 m mean, 31 % within 1 m | 0.74 m mean, 75 % within 1 m (sloppy human: 0.64 m, 81 %) | within ~1 m |
| its hit to your contact | p10 1.44 s, mean 2.02 s | p10 1.74 s, mean 2.15 s (sloppy: p10 1.64 s) | ≥ 1.6 s |
| serve speed | 87 / 104 / 121 km/h | 71 / 76 / 83 km/h | 70-95 |
| serve bounce | 2.70 m from the box centre; p10 1.7 m outside a line (faults) | 1.41 m from the box centre; p10 0.70 m inside the nearest line | middle of the box, not the lines |

The feed is real shot selection and real physics: every rally ball is the
cooperative zone solve (the rally partner's) aimed through a strike zone 1 m
in front of you and 0.6 m to your forehand at 0.95 m, launched at about
64 km/h with 1000 rpm topspin, solved through the flight model with the pace
kept (a too-flat ball slows a little, one that can't carry speeds up a
little; the old cooperative fallback solved by clearance and came out at up to
127 km/h). Its serves aim at the middle of the box on the line from the server
to your forehand. Its legs and judgement are the Beginner's; its execution
error is the Beginner's scaled by 0.45 (with the full error only 42 % of its
balls came within 1 m of your forehand: 3.25° at 24 m is 1.4 m; 0.6 and 0.75
did not win you more points, because its extra misses were matched by balls
you could not reach). The height spread is its remaining elevation and pace
error plus you moving after its hit. Club and above are unchanged (Assisted vs
Club: 22 % of its balls within 1 m, serves 125 km/h), and AI-vs-AI play never
feeds (`test/aiMatch.test.js` and `aiBehaviour.test.js` unchanged and
passing).

## The design, piece by piece

### 1. Contact assist (`racketPhysics.sweepBallAssisted`)

The human's sweep, only while a rally or serve ball is live (a dead ball and
the exhibition use the plain sweep):

- **A bigger ball on the head**: the string bed and hoop are tested against a
  ball of 2.5 × 33 mm (Light 1.8 ×); the throat and handle keep the real ball.
- **A near miss** counts while the head moves faster than 1 m/s (Light 1.5):
  the ball centre within 10 cm of the string plane (Light 8) inside the hoop
  outline grown by 12 cm along the racket and 16 cm across it (Light 7 / 7).
- Both faces; swept with the same screw motion and sub-steps as the plain
  sweep plus the string-plane crossing backstop, so a 40 m/s racket can't
  tunnel past the zone; a ball already in the zone only counts if it is still
  closing on the face. The ball is never moved: the game launches it from
  where it really is.
- What a touch becomes (`adjustContact`): on Assisted every head, frame or
  throat touch is a strings hit at 55 % of its distance from the sweet spot,
  at most 70 % of the way to the frame (no shanks); on Light a frame touch or
  near miss is a strings hit near the rim (radius ≤ 92 %, string COR 0.80,
  slower), a strings hit stays where it is. A ball on the handle is left
  physical.

Why 12 / 16 cm and not the 8-10 cm first proposed: misses of the sloppy human
were measured where the ball crossed the string plane. With 9 cm, contact was
84 % and every miss crossed the plane outside the grown outline, mostly
across the head (above or below a forehand: the 10 cm contact error and 50 ms
on a rising or falling ball). Contact against growth (all else as shipped):

| growth (along / across) | 12 / 12 cm | 12 / 16 cm | 12 / 20 cm |
| --- | --- | --- | --- |
| contact (seeds 7, 11) | 88 %, 89 % | 91 %, 91 % | 95 %, 93 % |
| points won | 56 %, 58 % | 62 %, 61 % | 68 %, 62 % |

(An earlier sweep with the first aim settings: 9 / 11 / 13 / 15 cm gave 84 /
87 / 92 / 93 % contact.) 16 cm across means a ball passing ~15 cm outside the
frame's side counts on Assisted; 20 cm gained little more.

### 2. Aim assist (`assistShot`)

The impact is resolved for real (`resolveImpact`), then:

- **Direction**: for a clean strings hit, toward where the physical shot
  would land (one coarse flight; its sidespin curve is part of the intent);
  for a near miss or a converted frame / throat touch, the racket head's
  horizontal path; else the physical launch; else straight on. Clamped so
  the landing stays 0.9 m inside the singles sidelines (Light 0.6).
- **Depth** 6.0 m inside the far baseline for a gentle swing to 2.6 m for a
  hard one (head speed 3 → 16 m/s).
- **Pace** 8 + 1.25 × head speed, between 13 and 30 m/s (108 km/h); a push
  from behind the baseline is out of range at 13 m/s, so it becomes the
  slowest ball that gets there: a loopy one (~17 m/s, 1.8 m over the net).
- **Spin sense**: the physical topspin for a clean hit (clamped 700-2400 rpm,
  slice −350 to −1400), else the racket path (rising: topspin, falling: slice).
- **Solved** through `shotSolver.solveShot` at that pace with 0.55-2.4 m net
  clearance (the pace gives way first), else `solveShotByClearance`; coarse
  flights only (`fine: false`, new and opt-in: the 25 ms search step agrees
  with the 2 ms flight to micrometres; the AI's solves are unchanged).
- **Blend** V = Va + (1 − s)(Vp − Va), the spin likewise, s = 0.8 (Light
  0.4). The blended ball is flown once: if it would still miss, a swing up to
  13 m/s of head speed (Light 8) is solved again at the blended pace (no
  slower than 90 % of the first solution), so a block or mishit comes off a
  little slower but in; a faster swing gets one blend at 0.9 (Light 0.65) and
  then is what it is.

Light at s = 0.4 alone landed 17 % of contacts in and won 1 %, barely above
Simulation, because 60 % of a 15° face error still misses; with the push /
wild-swing checks it lands 55-60 % and sits between. A version of Assisted
without the second blend landed 83 % in but won only 38 % (hard swings came
in only ~60 % of the time); with it, 96 % in.

### 3. Serve

The same solve into the correct service box: 0.45 m inside its lines (Light
0.35), depth 2.4 m inside the service line for a tap to 1.0 m for a hard
swing, pace 5 + 1.5 × head speed between 16 and 41.7 m/s (150 km/h), 900 rpm
topspin, 0.22 m net clearance. Assisted serves the solved ball (strength 1):
any swing that touches it, overhead, sidearm or underarm, goes in. Light
blends at 0.5 with the same checks (a swing up to 10 m/s re-solved, a faster
one blended at 0.8): 14 % double faults for the sloppy human, against 90 % at
0.4 without checks. A swing that misses the toss is still not a fault (the
ball comes back to the hand); on Assisted 22 % of the sloppy serve swings
miss the ball, 0.28 re-tosses per service point.

### 4. Toss (`assist.idealToss`, `ServeToss` `ideal`)

Assisted: any release (the trigger or grip let go, even with the arm still,
or the existing upward gesture) sends the ball from the hand to an apex 0.6 m
above a contact point 0.85 m above the eyes, 0.27 m to the racket side of the
head and 0.32 m in front of it (derived from the head and handedness), timed
to fall through the contact height 0.85-1.15 s after it leaves the hand
(tested for both hands). No swing: it comes back to the hand as before. Light:
the existing toss assist, always on. Simulation: the Toss assist setting as
before (its row on the menu says "Ideal (Assisted)" / "On (Light)" when the
Play style sets the toss).

### 5. The Beginner feeds you

See the table above. `AIPlayer.setFeeding` is set by the game for a human
against the Beginner with help on, in matches and serve practice (rally
practice keeps its cooperative partner).

### 6. See it coming

- **Landing ring**: when the opponent hits (rally ball, serve or feed), the
  game predicts its first bounce with the time-sliced `Predictor` the AI
  uses, 20 sample intervals (1/3 s of flight) per frame: ready ~3-6 frames
  after the hit, nothing on the hit frame itself (tested), p99 0.035 ms a
  frame on a desktop, within 2 cm of where the ball lands (tested). It is
  drawn as a 25th instance of the bounce marks' instanced draw: **no extra
  draw call**, a few uniform values, no buffer upload, no allocation, compiled
  and drawn by `warmGPU()` with the marks. It fades in over 0.2 s, tightens
  from 0.6 m to 0.3 m as the ball comes, and fades out at the bounce (the game
  ends it on the bounce event too). Shown on Assisted and Light.
- **In-reach glow** (Assisted): the ball's emissive uniforms warm it up over
  the last 0.45 s before it comes within 0.85 m of the racket hand (by its
  closing speed, so it leads the ball enough to time a swing) and keep it
  glowing while it is there; for a ball coming at you or your own toss falling.
  A distance-only cue was tried first and lit up ~50 ms before contact at
  15 m/s: too late to help.

Screenshots (headless Chromium, software GL):
`/tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/shots/assist/`
`cue-fp-landing-ring.png`, `cue-fakexr-landing-ring.png` (the ring where the
Beginner's serve / feed will land; for the capture the ring is held after the
freeze, because the page renders a frame a second while the world's clock
runs), `cue-fp-in-reach-glow.png`, `cue-fakexr-in-reach-glow.png`,
`cue-*-before-reach.png`, `landing-play-style.png` (the landing panel),
`fakexr-menu-main-play-style.png` (the VR menu's first page).

### 7. Racket where the hand is

The default grip trims are still unverified. The first-serve hint (the first
three serves of each session) now says how to toss for the level and where
the alignment is: *"Ball hand: click the trigger to toss, then swing. Racket
feels off? B / Y › Racket setup › Align to my hand"* (four lines, its own
canvas, repainted and uploaded from the menu when the level changes); the
how-to at the start of the first session names the Play style; the README's
first-session list starts with the Play style and the racket alignment.

## Settings and wiring

- `src/ui/settings.js`: `assist` (Assisted / Light / Simulation, default
  `'full'`), `SETTINGS_VERSION` 3; the migration is now per version, so a
  version-2 install starts on Assisted and keeps its real choices (Club, a 0°
  tilt), a version-1 install still gets its old-default clean-up.
- Landing panel (`index.html`): a Play style block at the top of Settings,
  explained. VR menu (`src/ui/pauseMenu.js`): **Play style** on the first
  page (now 8 rows; the match session line was shortened to fit one line and
  an 8-row page's gaps closed from 8 to 6 px, so every button stays ≥ 84 px).
- `src/main.js`: `applySetting('assist')` → `game.configure` (live, mid-point
  included) + the hint; `makeGame` passes the setting (the exhibition is
  always 'off'). `TennisGame` (`assist` option, default 'off' so tests and
  seeded runs are unchanged unless they ask).

## Costs (desktop Node; a Quest is ~4-6× slower)

| | Simulation | Assisted | Light |
| --- | --- | --- | --- |
| the human contact frame's impact + assist (`_humanContact`), p50 / p90 / p99 | 0.11 / 0.22 / 0.51 ms | 0.28 / 0.69 / 1.13 ms | 0.34 / 0.94 / 1.54 ms |
| solver work on a contact frame (RK4 steps) p50 / p90 | 0 | 576 / 2675 | 659 / 3969 |
| the landing prediction, per frame while it runs | none | p99 0.035 ms | p99 0.035 ms |
| sweep allocation, ball metres away | 16-32 B | 0 B | 0 B |
| sweep allocation, sampling beside the racket | 630-3200 B | 160-240 B | |
| draw calls | | +0 (the ring is a marks instance) | +0 |

The assisted sweep passes its doubles through a Float64Array (never as
arguments, return values or module-level `let`s: V8 boxes those, which is
why the plain sweep allocates 0.6-3 KB on frames where it samples near the
racket; that one is unchanged, for bit-identity). The assist's solves
allocate their results on the contact frame only, like the AI's. The landing
prediction's only allocation is its bounce event object, once per ball.

## Simulation is the old game, bit for bit

`test/helpers/fingerprint.js` hashes every hit, bounce, toss and decision of a
seeded run at full double precision. On the commit before this pass
(c2f7109, in a separate worktree) and on this one with `assist` left out or
`'off'`, the hashes are identical: RobotHuman vs Club seed 21, RobotHuman vs
Beginner seed 5, the sloppy human vs Beginner seed 7, AI vs AI Pro seed 3
(`test/assist.test.js` pins three of them). AI vs AI is unchanged even with
`assist: 'full'` passed.

## Tests

- `test/assist.test.js` (13): the fingerprints; the sweep (bigger ball,
  near miss only while swinging, both faces, no tunnelling at 40 m/s, a
  leaving ball let go, what a touch becomes on each level); the aim assist
  (direction within 4°, over and in, pace monotone in swing speed, spin sense
  from the swing or the racket path, a netted mishit goes over, Light keeps
  more of the physical shot); the serve into the right box for five swing
  kinds on both sides; the ideal toss for both hands and a click as a drop
  without it; feeding only where it belongs; the landing prediction; the menu
  row; the sweep's allocation.
- `test/assistPlay.test.js` (4): the sloppy human vs Beginner on all three
  levels (bands around the table above) and what the Beginner sends.
- `test/assistClub.test.js` (3): Assisted vs Club (Club still plays
  properly), the competent player's heading and pace, a left-handed beginner.
- Updated: `test/settings.test.js` (the default, the migration),
  `test/vr.test.js` (menu, per-level hint), `test/venueUi.test.js` (hint).

## What is most likely to still make a real person miss

1. **The racket not being where the hand thinks it is.** The default trims
   (roll 0°, tilt −25°, slide +30 mm) were reasoned from the controller
   profile, never checked in a hand. A racket that points 20° off makes people
   swing past the ball however big the zone; Align to my hand is two pulls
   away, and the hint says so, but people may not read it.
2. **Timing against latency.** The sloppy model's errors are blind and
   Gaussian; a real person also sees the racket ~20-40 ms late (tracking,
   compositor, the racket's One-Euro filter) and the ball's depth is hard to
   judge in VR. The near-miss zone and the glow are aimed at this, but how
   early a real swing is relative to the ball is unknown.
3. **Misses above or below the head.** Even on Assisted, 9 % of the sloppy
   swings miss, nearly all with the ball passing more than ~15 cm above or
   below the frame; and 22 % of the sloppy serve swings miss the falling toss
   (no penalty, but a re-toss).
4. **It may look like magic.** A near miss up to ~15 cm outside the frame is
   a hit, launched from where the ball is with the strings' direction; at
   speed that should read as a hit, but nobody has looked.
5. **The Assisted toss ignores how you lift.** A person who throws the ball
   forward gets it above their shoulder anyway; that should help, but it may
   surprise.
