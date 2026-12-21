# Easy: making the game playable for a first-timer (round 5)

**Why.** The owner plays on a real Quest. The first report was "unplayable
even on easy mode, it's hard to hit a serve or return". Assisted (round 1,
`docs/dev/reports/assist.md`) was the answer to that, and the owner has said
again: "Make the game playable as well." The scripted "sloppy human" that
Assisted was tuned against (10 cm contact error, 50 ms timing, walks with the
stick perfectly) is far more competent than a real first-timer in a headset.
This pass adds **Easy**, a new top Play style and the new default, designed
for margin rather than hope, and measures it against a far weaker scripted
player. It also audits the headset input path for ways a real session could
fail where the emulator passes. Nothing here has been tried on a headset.

## What Easy is

| | Easy (new default) | Assisted (unchanged) |
| --- | --- | --- |
| Contact | **swing-to-hit**: a ball within reach of the swinging racket arm is hit at the closest approach, taken from where it is; ±150 ms window plus the follow-through; a touch without a swing is bunted back; always a sweet-spot hit | the strings meet a ball 2.5× its size; near misses within ~12-16 cm while swinging |
| Your shot | the assisted launch only (strength 1): the swing's direction, where you look breaks a tie, 0.9 m inside the sidelines, 2-4 m inside the baseline, ≥ 0.8 m over the net, pace from the swing (58-112 km/h) | 80 % assisted, 20 % yours |
| Serve | a trigger press tosses straight up over the ideal spot; the ball **floats down** (0.42 m/s, then 0.85 m/s below the contact band), 1.6 s within 35 cm of the contact height; any swing that meets it serves into the box; unhit, it goes back to the hand | a trigger click, a real ball falling for ~1 s |
| Moving | **Auto-move** (setting, on with Easy): carried (≤ 3.5 m/s) to where the ball will be comfortable, then back to the middle | stick (Auto side-step opt-in) |
| Receiving (Beginner) | its serve 57-66 km/h on the line to your comfortable zone | 71-83 km/h into the middle of the box |
| Cues | landing ring; the ball warms as it comes and turns **green** 0.45 s before it reaches your hitting spot ("swing now") | ring, in-reach glow |

All the numbers are one table, `ASSIST.easy` in `src/game/assist.js` (the
contact zone, the aim, volley, smash, serve, the hanging toss), plus
`AUTO_MOVE` in `src/game/humanShell.js`, `COMFORT` in `src/game/game.js`,
`CUE` / `SNAP_S` in `src/game/presenter.js` and `FEEDING.easyServe` in
`src/ai/profiles.js`.

## How it was measured: the novice

`test/helpers/sloppyHuman.js` `NoviceHuman` (`NOVICE`) plays through the
real human pipeline (XR-shaped input → HumanShell → Locomotion, RacketRig,
the contact, ServeToss):

| | sloppy (round 1) | **novice (round 5)** |
| --- | --- | --- |
| contact error (each axis, sd) | 10 cm | **30 cm** (3D: mean 48 cm, p90 75 cm) |
| timing error (sd) | 50 ms | **150 ms**, and **one swing in ten 300 ms** early or late |
| face error (sd) | 15° | **35°** |
| swing speed | 3-20 m/s | **2-12 m/s** |
| moving | walks with the stick | **never touches the stick** |
| when it commits | at the read | waits to be carried (it reckons with the motion it feels), at most 1.0 s and at least 0.62 s before the ball arrives; a contact point more than 1.25 m from its racket shoulder it cannot reach (no swing) |
| serve | click or lift, overhead / sidearm / underarm | click or lift, then **overhead, sidearm, underarm or a push** at a random height, the same errors |

`node tools/assist-stats.mjs --novice [--fps 45|36]` prints the table (300
points a cell, seed 7). A low-frame-rate variant runs the whole pipeline at
45 and 36 fps.

## Results

Novice, 300 points a cell, seed 7 (contact = swings at balls it went for
that touched the ball; in = of those contacts; 1st in = service points with
no fault; rally = mean shots in a point, as `test/aiMatch.test.js`):

| | contact | in | 1st serve in / DF / re-tosses a service point | rally | won |
| --- | --- | --- | --- | --- | --- |
| **Easy vs Beginner** | **93 %** (1208/1298) | **100 %** | **100 % / 0 % / 0.01** | **8.84** | **66 %** |
| Easy vs Beginner, 45 fps | 93 % | 100 % | 100 % / 0 % / 0.03 | 8.48 | 67 % |
| Easy vs Beginner, 36 fps | 94 % | 100 % | 100 % / 0 % / 0.01 | 7.96 | 71 % |
| Assisted vs Beginner | 27 % (52/192; 148 balls out of reach) | 100 % | 100 % in, but 3.47 re-tosses (22 % of its serve swings touch the toss) | 1.83 | 3 % |
| Assisted, 45 / 36 fps | 26 % / 27 % | 100 % | 3.17 / 3.23 re-tosses | 1.82 / 1.83 | 2 % / 3 % |
| Light vs Beginner | 20 % | 79 % | 96 % / 0 % / 8.30 | 1.68 | 1 % |
| Light, 45 / 36 fps | 18 % / 17 % | 91 % / 83 % | 91 % / 92 % first in, 9-10 re-tosses | 1.67 / 1.64 | 3 % / 4 % |
| **Easy vs Club** | **94 %** (740/789; 233 balls out of reach) | **100 %** | **100 % / 0 % / 0.01** | **6.78** | **41 %** |
| Easy vs Club, 45 / 36 fps | 93 % / 93 % | 100 % | 100 % | 6.39 / 5.90 | 33 % / 38 % |

Four seeds × 150 points (7, 11, 3, 5): at 72 fps Easy vs Beginner contact
93.0 %, won 67.8 % (seeds 65-72 %), rally 7.9; vs Club 93.4 %, won 41.7 %
(39-44 %). At 36 fps: 93.8 % / 69.8 % (68-71 %) and 92.2 % / 37.5 % (35-41 %).

**Targets** (Easy, novice): contact ≥ 90 % ✓ (93-94 %), in ≥ 95 % ✓ (100 %),
serve success ≥ 98 % ✓ (100 % no fault, 0.01-0.03 re-tosses), rally ≥ 5 vs
Beginner ✓ (8.0-8.8), won ≥ 60 % vs Beginner ✓ (66-71 %), ≥ 30 % vs Club ✓
(33-42 %; 45 fps seed 7 is the low one). The same player on Assisted wins 3 % and on Light 1-4 %: Assisted
is no help to this player, mainly because it cannot get to the ball (148 of
~300 out of reach without the stick) and touches only a quarter of what it
swings at.

Where the Easy misses come from (novice vs Beginner, 947 swings, before the
follow-through window): about half are the wild swings (one in ten, 300 ms
off: 62 of 128 misses), the rest early or late beyond ~200 ms. Against Club
the limit is coverage: 233 of ~1000 balls (23 %) out of reach even with
Auto-move.

**Your shots stay yours** (RobotHuman, Easy vs Club, 120 points): heading
error between where it aimed and where the ball went: mean 2.1°, p90 4.4°,
max 7.0° (target ≤ 10°; Assisted 3.5° / 3.8° / 4.4°). Pace follows the swing
(mean ball speed by head speed): novice 0-4 m/s 69 km/h, 4-6 m/s 72, 6-8 m/s
84, 8-10 m/s 89, 10-12 m/s 93; robot 12-16 m/s 98, 16-20 m/s 104, 20+ m/s 112
(the cap). r = 0.65 (novice), 0.51 (robot: most of its swings are at the cap).

**Reaction time is not the limit vs Beginner**, so there is no global
ball-speed scale on Easy: the Beginner's balls reach the novice 1.86 s (p10)
after its hit, Auto-move gets it to 99 % of them, and the misses are
mistimed swings, not late arrivals. What was changed instead is the
Beginner's serve, as asked: at 77 km/h the novice touched 87 % of its
returns (115/133), at Easy's 57-66 km/h on the line to its comfortable zone
88 % (145/165; 93 % at 36 fps): a small gain, so the returns' misses are the
same mistiming as the rest.

## The design, piece by piece

### 1. Swing-to-hit (`src/game/easyHit.js`, `ASSIST.easy.contact`)

- **The zone** is a capsule round the racket from the hand to 12 cm beyond
  the head centre (radius 0.5 m at the hand to 0.6 m at the head) plus one
  round the arm from the racket shoulder to the hand (0.4 m): "within reach
  of the racket arm, on either side". Height differences count a quarter
  (`vertical: 0.25`): a swing at the right place but the wrong height (the
  novice's biggest error) still meets it, from the shin (0.18 m) to 1 m above
  the eyes. The ball is never taken more than 1.2 m from the head centre
  (`snap`).
- **A swing**: the head centre at ≥ 2 m/s and not mostly moving away from the
  net (`backward: 0.6`: a backswing never hits), and for 0.2 s after it
  slows (`follow`: the follow-through), with the swing's own velocity.
- **The moment**: the zone is swept over the frame in 4-24 sub-steps of the
  racket's screw motion and the ball's own flight (≤ 8 cm of relative motion
  a step), so nothing tunnels at 36 fps or through a clamped hitch (tested
  with a 20 m/s swing through a 25 m/s ball at 72, 45, 36 and 20 fps; the
  plain and Assisted sweeps pass the same test). The hit is at the minimum of
  the gap; a minimum at the frame's end waits one frame (still closing).
- **The window**: a swing that misses in its own frame is tested against
  where the ball was (up to 150 ms ago: a late swing, with the ball at most
  0.5 m past your body) and where it will be (150 ms: an early swing, which
  then waits for the ball's closest approach to the racket so the snap is as
  short as it can be). The past is a ring buffer of the ball's positions, the
  future the landing prediction (exact, bounces included), the hanging
  toss's own flight, or the present acceleration.
- **The ball is taken from where it is**: the game launches it from its real
  position at that instant (`game.js _humanContact`: `from` is the ball). The
  hit event carries `snap` (ball → strings) and the presenter draws the ball
  leaving the strings and easing onto its true path over 0.12 s
  (`SNAP_S`): median 0.47 m, p90 0.90 m, max 1.23 m for the novice.
- **No shank, no frame**: the contact is a sweet-spot strings hit on the
  face leading the swing (the palm for a forehand, the back for a backhand,
  so the warm-up's backhand step still knows); a separating impact is
  replaced by a clean one (`easyImpact`).
- **A touch without a swing** (the racket held in the ball's path): the
  ordinary assisted sweep with a ball 3× its size; on Easy that contact is a
  sweet-spot hit and the shot a **bunt**: 54 km/h to the middle, 1 m over the
  net, 4.6 m inside the baseline.
- Never your own ball on its way out (no double hit off the follow-through).

Measured, novice vs Beginner, contacts by kind: zone 1292, early 37, late 9,
bunt 4 (of 1342). Tuning (4 seeds × 150 points, contact / won vs Beginner):
the first zone (0.5 m, no height discount) 77 % / 22 %; 0.6 m 78 / 24; 0.7 m
82 / 35; height ×0.35 84-86 %; with the follow-through window 93.5 % / 70 %;
the snap capped at 1.2 m 91 / 64; height ×0.25 93.7 % / 69.5 %.

### 2. Aim (`assistShot` with `easyHeading`, `ASSIST.easy.aim`)

Strength 1: the physical launch is not blended in. Direction from the racket
head's horizontal path (weight growing from 1 to 4 m/s of horizontal head
speed; a sideways swipe counts for less past 60°, a backward one not at all),
clamped to ±32° of straight down the court; where you look breaks a tie
(weight 0.35 when the swing has no direction, an underarm lift or a chop);
a little pull to the middle. Landing 0.9 m inside the sidelines, 2.0-4.0 m
inside the far baseline (always past the service line), 0.8-2.6 m over the
net, 800-2200 rpm topspin (slice for a chop), pace 11 + 1.9 × head speed
between 16 and 31 m/s; a solve that fails falls back to a high ball to the
middle, never to the physical launch. Volleys and smashes keep Assisted's
rules (deep, safe). 600 random swings of any kind from anywhere: ≥ 97 % in,
≥ 95 % past the service line (`test/easy.test.js`). An earlier, safer aim
(1.2 m margin, depth 2.6-4.6 m, 15-29 m/s) gave the novice 100 % in but only
46-54 % of the points: the Beginner returned everything.

### 3. Serve (`ASSIST.easy.hang`, `game.js _advanceBall`, `ServeToss` `press` / `hang`)

A trigger press tosses at once (the grip still tosses as it is let go; a
press held from before the ball arrived does not). The toss goes straight up
over the ideal contact point (`hangToss`: 0.3 m above it), then floats: its
fall eases to 0.42 m/s, 0.85 m/s once it is 0.55 m below the contact point,
and below 0.75 m it drops as a normal ball, back to the hand with no fault
(no toss timeout while it floats). Measured: 1.6 s within 35 cm of the
contact height; tested with an overhead, a sidearm, an underarm and a push
on both sides: all into the right box. The serve's aim: the box with 0.6 m
to spare, 2.2-1.1 m inside the service line, 61-130 km/h. After two unhit
floating tosses in a row, one line: "Swing at the ball while it floats down:
any swing near it serves." Novice: 100 % of service points with no fault,
99 % of its serve swings touch the toss, 0.01 re-tosses a service point.

### 4. Auto-move (`HumanShell._autoMoveDrift`, `_recoverDrift`, setting `autoMove`)

When the opponent hits, the landing prediction runs on to the second bounce
(`_landingStep`, the ring still ready at the first) and `game.comfort` picks
the point after the bounce, knee to chest high (0.45-1.35 m), with your head
0.55 m to the off side of the ball and 0.32 m behind it, that needs the
least carrying in time. The side-step code carries you there in x and z: a
planned displacement (your own steps in the room add on top), v = √(2 a d)
to a stop, at most 3.5 m/s, 6 m/s², the vignette as for any stick motion.
The cap is the knee of what Club needs (novice vs Club, 4 seeds × 150
points: reached 75 % of its balls at 3.0 m/s, 78 % at 3.5, 79 % at 4.2;
won 36 / 42 / 43 %; on one seed 5.0-5.5 m/s reached 82-84 % and won no
more); against the Beginner it makes no difference (won 65-70 % from 3.0 to
4.2 m/s). It stops hard (14 m/s²) while the racket
head is faster than 3.5 m/s (mid-swing) and gives way to the stick at once
(that ball is then yours). After your shot the recovery glide (round 1's
`recover`, 2.2 m/s) takes you back to the middle. 'auto' (default) is on with
Easy, 'on' on Easy and Assisted, 'off'. The warm-up's backhand step asks for
a backhand (`autoSide`). Novice: carried 4.8 m a point vs Beginner, 8.5 m vs
Club.

### 5. Receiving

Beginner on Easy: its serve slower (62 / 60 km/h first / second) on the line
to your comfortable zone (0.55 m to your forehand, 0.45 m in front);
Club and above serve as before (101-148 km/h), Auto-move positions you
(the novice swung at 97 of Club's 135 serves and touched 92 % of those).

### 6. Cues

The ball warms (the round-1 glow) over the 0.35 s before the "swing now"
moment and turns green `CUE.lead` = 0.45 s before it reaches your hitting
spot (its closest approach, by its own horizontal speed, to a point 0.55 m to
your racket side and 0.32 m in front of your head, within 1.6 m); a swing
started on it (~0.2 s to react, 0.15-0.4 s of forward swing) lands between
150 ms early and on time, inside the window. Your floating toss is green.
Material uniforms only: no draw call, nothing compiled, no allocation
(`ballView.setGlow(k, now)`; with `now` 0 it is exactly the old glow).

## The real-headset robustness audit

Read end to end: `src/player/xrInput.js`, `controllerWatch.js`,
`src/racket/racketRig.js`, `src/game/humanShell.js`, `src/player/serveToss.js`,
`src/ui/tutorial.js`, `src/main.js` session handling. Each finding, what can
go wrong on a Quest that the emulator never shows, and the fix:

| | Finding | Fix (file:line) |
| --- | --- | --- |
| a1 | A controller briefly without a pose (behind your back in the trophy position, out of view in a fast swing, `emulatedPosition`) was already kept (`tracked = false`) and never counted as missing: no false pause. **But** a source the runtime drops and re-lists for half a second (putting a controller down, the system menu on Quest) paused the game after 0.6 s, and the time with the system menu up counted. | `MISSING_SEC` 0.6 → 1.5 s (`controllerWatch.js:32`); hidden / blurred time does not count (`controllerWatch.js:58-60`, `main.js:815`). |
| a2 | Quest multimodal / hand pointers: any source with a gamepad and a handedness was read as a controller, and a later one of the same side overwrote the earlier. A hand listed next to the controller (with a gamepad, no `hand` feature) could take the racket. | `isController()` (`xrInput.js:66`): an xr-standard-like gamepad, no `hand`, a `tracked-pointer` ray, no `*-hand*` profile; one controller a side, the first (`xrInput.js:158`); hands only counted (for the "bare hands" message). |
| b1 | Tracking loss: the racket froze for 0.25 s and then **vanished** (`valid = false`), in the middle of every serve whose trophy position lasts longer, and a swing that lost tracking at the ball stopped dead. | A swing carries on for 60 ms, fading (`racketRig.js:48`, `:207-232`), then the racket holds still where it was, drawn, for 2 s (`HOLD_TIME`, `racketRig.js:47`). |
| b2 | When tracking returns, or the runtime switches between tracked and dead-reckoned poses, the pose jumps (often 10-30 cm). Only jumps over 1.5 m restarted the motion: a 25 cm jump read as a 15-20 m/s swing for a frame (on Easy, a hit). | The emulated flag goes through HumanShell (`humanShell.js:277`) and the game (`game.js:588`); a switch restarts the motion (`racketRig.js:240`); a jump faster than 60 m/s is never a swing (`racketRig.js:261`). Tested: no head speed on either switch or a jump. |
| b3 | The headset's recenter (and coming back from the system menu) moves every pose at once: one frame of racket and toss velocity across the jump. | `game.rigJumped()` on the reference space's `reset` and on `visibilitychange` (`main.js:1170`, `:1201`). |
| c1 | The warm-up could hold the game indefinitely: welcome and the end card waited for a trigger, move and turn for the stick (a stick that does nothing, or a player who does not find it), and a failed serve / feed only ever showed a tip. | After 4 failed tries a step lets you go on ("Let's move on", `tutorial.js:72`, `:414`); move / turn pass after 40 s, welcome after 25 s, the end card after 20 s (`tutorial.js:76`, `:345-346`). Tested: never more than ~42 s on one step with nobody pressing anything. |
| c2 | On Easy the serve / forehand / backhand steps must be passable by a first-timer. | Easy's own words (press, it floats, swing when it is green); the backhand step's Auto-move takes you to a backhand (`main.js` feedSide → `autoSide`). Tested: the novice passes all three for real, both hands. |
| d1 | An analog trigger or grip that rests at 0.3-0.4 (worn, sticky) never fell below the release threshold: the serve toss's guard (let go before a new press counts) never cleared, and the menu's trigger stayed "held". | Read relative to the rest (`xrInput.js:61`, `:221`): the lowest value seen, at most 0.45, creeping back up slowly; `trigger` / `squeeze` rescaled from there. Tested with a trigger resting at 0.4: the toss and the menu work. |
| d2 | The toss with the trigger or the grip: both already tossed on release. | Easy: a trigger press tosses at once (`serveToss.js:180`); the grip as it is let go. |
| e | `thumb` / `touched`: only the hands' thumb pose reads them (`hands.js`, `xrInput.js`); nothing in play depends on them. | none needed |
| f | `local-floor` with a wrong floor (a mis-set guardian floor) or a seated player who did not choose Seated: eyes at 0.7-1.1 m or 2.5 m, every ball at the wrong height. | A standing player whose eyes are below 1.15 m or above 2.25 m is set to the standard eye height (or the measured one) at each spawn, as Seated does (`humanShell.js:118`, `:428`), and told once ("Height set for you", `main.js:875`). |
| g | Reference-space reset | as b3; the existing re-centre stays. |
| h | Low frame rates (36-45 fps) and long frames clamped to 1/30 s: the plain and Assisted sweeps are continuous (screw motion, string-plane backstop) and the Easy zone is sub-stepped: a 20 m/s swing through a 25 m/s ball connects at 72, 45, 36 and 20 fps (clamped) on all three. A clamped frame reads the racket 1.5× too fast (its motion over the long frame divided by the clamped step): more pace, capped by the aim. | tests only |

Applies to every Play style (say so): a1, a2, b1-b3, c1, d1, f. They do not
change any seeded run: the Simulation, Assisted and Light fingerprints
(RobotHuman and the sloppy human) and AI vs AI hash exactly as before this
round (7 hashes compared against 138b69c; `test/assist.test.js` pins three).

## Settings, menus, words

- `src/ui/settings.js`: `assist` Easy · Assisted · Light · Simulation, default
  `'easy'`, each with a one-line blurb and a few words (`short`);
  `SETTINGS_VERSION` 5: a stored `'full'` from versions 3-4 becomes `'easy'`
  once (nobody chose Assisted over a level that did not exist), Light and
  Simulation are kept, and from v5 a choice of Assisted sticks. `autoMove`
  ('auto' Easy only · 'on' Easy & Assisted · 'off').
- Pause menu: Play style on the first page, its value with the few words
  ("Easy · start here", "Assisted · more control", ...); Auto-move on Body &
  movement (7 rows); the toss row says "Floats (Easy)". Landing page: a
  four-way segment with the blurb under it, Auto-move under Comfort &
  movement. Row sizes and legibility tests unchanged and passing.
- Warm-up texts for Easy; the serve hint ("Ball hand: press the trigger. The
  ball floats down: swing at it any way you like."); README.

## Costs

- The zone test runs only on frames with the ball within reach and the
  racket swinging (or waiting on an early or deferred contact): 4-24
  sub-steps, at most 12 window shifts; no allocation (measured 0 B a frame;
  the doubles that cross calls go through Float64Arrays, as the assisted
  sweep's do). The contact frame allocates the contact and the aim's solves,
  like Assisted.
- Auto-move: 0 B a frame. The comfort point: once per opponent shot, a scan
  of the prediction (the prediction itself flies on to the second bounce:
  ~40 sample intervals, spread over frames at LANDING_BUDGET).
- No new draw call, mesh, texture or program: the cue is two material
  uniforms, the snap a position offset. `warmGPU()` needs nothing new.
- Emulator (`tools/xr-emu.mjs --only easy`): no shader program linked while
  a ball was in play; the large texture uploads in play were the speed
  display (256 × 96, 22, by design mid-rally) and one scoreboard (1024 ×
  512) that was repainted between points and first drawn after the serve
  (three uploads a texture when it is first drawn; not Easy's).

## Tests

- `test/easy.test.js` (19): the zone (hit at the closest approach, from where
  the ball is, the leading face, the snap); never without a swing, never a
  backswing, never out of reach; 120 ms early / late and the follow-through,
  not 450 ms; no tunnelling at 72 / 45 / 36 / 20 fps (Easy, plain and
  Assisted sweeps); the aim (direction, look, bunt, ≥ 97 % in over 600
  random swings, pace); the floating serve (≥ 1.2 s window, back to the hand
  with no fault) and four swing shapes on both sides into the box; Auto-move
  (where to, capped, the stick, your steps, Assisted / Simulation) and its
  hold mid-swing; the cue's timing and the snap; the robustness fixes
  (controller watch, multimodal, analog rest, tracking regain, recenter,
  the warm-up never trapping you, the floor); a competent player's direction
  and pace; the warm-up passed for real by the novice on Easy; 0 B a frame.
- `test/easyPlay.test.js` (4): the novice on Easy vs Beginner, vs Club, at 36
  fps, and on Assisted for scale.
- Updated: `test/settings.test.js` (default, migration), `test/vr.test.js`
  and `test/assist.test.js` (menu rows), `test/feel.test.js` (MISSING_SEC),
  `test/racketRig.test.js` (the new tracking-loss behaviour).
- `tools/xr-emu.mjs --only easy`: the novice in the emulated Quest 3 on Easy:
  the toss floats (0.42 m/s, green), a clumsy swing serves it, Auto-move and
  its swings rally the Beginner (18 rally hits in 3 points, 0 faults).
  `serve` and `lefty` (RobotHuman, now on Easy by default) pass too.

## What is most likely to still defeat a real first-timer

1. **The racket that is not where the hand thinks.** Easy's zone forgives
   about 0.6 m round the racket arm and a metre in height, so a misaligned
   racket (default trims never checked in a hand) should no longer cost the
   ball, but it will still decide whether the hit *looks* right: if the
   strings are 30° off, every contact snaps the ball 0.5-1 m onto a racket
   that seems to be somewhere else (the novice's snaps: median 0.47 m, p90
   0.90 m, max 1.23 m). *Ask the owner:* do hits look like the
   ball meets your racket, or like it jumps to it? How far, on what kind of
   stroke?
2. **Being moved.** Auto-move carries a player up to 3.5 m/s (about 4.8 m a
   point against the Beginner, 8.5 m against Club) with eased starts and a
   hard stop when the racket swings. Nobody has felt it. Vection from artificial motion is the most
   common VR discomfort, and the stop for a swing is abrupt by design.
   *Ask:* did being carried feel natural or queasy; did it ever put you in
   the wrong place or stop you somewhere awkward; would you rather move
   yourself (Body & movement › Auto-move › Off)?
3. **Timing a swing against a ball in a headset.** The novice is scripted
   with symmetric Gaussian errors; a real first-timer may be consistently
   early (VR depth is hard to judge) or swing long before the ball, and may
   not notice the green cue at all. Easy forgives ~150 ms either way plus a
   follow-through; beyond that a swing misses. *Ask:* when you missed, was
   the swing early or late? Did the ball turning green help, or did you not
   see it? Was the floating serve obvious from the first try?

Also worth asking: whether the serve's floating ball looks odd (it stops at
the top and drifts down), whether the warm-up was clear, and whether Easy
feels like playing or like being played (if it is too easy, Assisted is one
row away).

## Round 5b: the independent review

An independent review read the real code against how a real Quest and a
real first-timer behave and found twelve defects, two of them blockers (a
serve that never comes). Each was checked in the code first (all twelve
were real), fixed, and given a test that reproduces it:
`test/easy5b.test.js` (15 tests), every one of which **failed on the tree
before the fixes** (run against a copy of it) and passes now. Nothing here
has been tried on a headset.

| # | Finding (confirmed) | What changed | Test |
| --- | --- | --- | --- |
| 1 | BLOCKER. On Easy the trigger never tossed while the ball hand's grip was held: one guard covered both buttons, and a trigger press only counted on a frame when neither was held. | Each button (trigger, grip, the racket hand's trigger) has its own guard, cleared when that button is let go; on Easy any rising edge of the trigger tosses whatever the grip does; the grip still tosses on its release; Assisted's click works with a held grip too (`serveToss.js` update, `_tg/_sg/_rg`, `_th`). | finding 1 |
| 2 | BLOCKER. Only the ball hand's trigger tossed: a right-hander pressing the racket-hand trigger got nothing; with the ball-hand controller gone (flat battery) every serve waited forever after Resume. | On Easy and Assisted either hand's trigger tosses (the racket trigger has no job in play: the menu and the warm-up read it only while the game is paused); with no pose of the ball hand ever, the toss starts 0.22 m to the off side, 0.45 m below and 0.3 m in front of the eyes; a serve still waiting after 8 s shows one line in view ("To serve: press either trigger (your index finger)"; Light / Simulation: "hold the ball-hand trigger, lift, let go") and again every 8 s, as a game `call` event the presenter already shows (`game.js` `_humanToss`, `TOSS_PROMPT`); the missing-controller note says the racket trigger serves meanwhile (`controllerWatch.js`). | finding 2 |
| 3 | MAJOR. Racket speed was measured in the world, so Auto-move's carry counted as a swing: a still hand braked the carry (28 m/s^2 jolts, chattering), an early take-back stalled it, being carried at 2 m/s was a swing, a real swing while carried backward could cancel out. | `RacketRig.bodyPointVelocity` / `bodyHeadVelocity`: the world velocity minus the rig's own motion this frame (translation and yaw rate from `HumanShell`, `inp.rigMotion`; your real room-scale steps stay in it). Easy's swing test, its direction and pace, and Auto-move's stop use it; what collides on Assisted / Light / Simulation is still the world velocity. The stop is only for a real forward swing (head toward the net at 3 m/s or more) within 0.45 s of the ball, never a take-back, and smooth (a cubic from the speed and acceleration it has, at most 5 m/s^2). | finding 3 (two) |
| 4 | MAJOR. Auto-move subtracted every rig translation from its remaining distance; a turn about your head moves the rig, so a turn mid-carry left you 0.54 m off. | The carry tracks where the rig has really carried your head (each frame's head displacement with your own step and the turn taken out); the plan is in the world and Locomotion no longer turns a world-planned glide's velocity with you. | finding 4 |
| 5 | MAJOR. Pushes and blocks under 2 m/s did nothing. | A swing is 1 m/s (relative to your body). A block: the racket under 1 m/s, held out (its head centre above your hip, 0.75 m below the eyes, or 0.2 m in front of them) and the ball through the hand / racket part of the zone (grown 0.25 m); or, however the racket hangs, the ball within 0.35 m of its head centre. A block goes back as the bunt: 68 km/h, 3.6 m inside the baseline, 0.9 m over the net, away from the opponent (`easyHit.js` `_block`, `assist.js` `bunt`, `easyHeading`'s tie-break toward the open court). Measured false hits: a racket hanging at your side, still, balls passing 0.4-1.2 m from its strings in every direction: 0 of 34. Never on your own toss: the float is now in front of you, where a racket held up while you toss would have "served" it (the emulator caught one into the net); a floating ball that actually touches the racket still serves. | finding 5 |
| 6 | Comfort. 6 m/s^2 starts and stops on every ball, a hard 14-28 m/s^2 stop for a swing, the glide back after every shot. | The carry is planned the moment the opponent's ball is known: a jerk-limited S-curve (`locomotion.js` `sCurve`: the acceleration ramps, holds, ramps down; no step in acceleration ever) at most 3 m/s, 4 m/s^2, 16 m/s^3, ending 0.8 s before the ball when it can, stretched up to 2x (gentler) when the ball leaves time; against opponents faster than the Beginner a carry those limits cannot finish before the ball may use 3.5 m/s, 5.5 m/s^2; no carry when the spot is within 0.4 m (the ball comes within reach) or when it could not end within 0.8 s of the ball; a carry stops 0.2 m short (the zone forgives it); a glide still going eases out inside the next plan. The recovery: half the way (at most 1.5 m), 0.35 s after your shot, at most 1.2 m/s and 1.5 m/s^2, ended by a swing, your own steps or the stick. **Blink**: a 0.07 s fade to dark, an instant move, a 0.12 s fade back, only while the ball is at least 0.5 s away; one for the ball, one for the recovery. It uses the spawn's FadeScreen (no new mesh, draw call or program; `warmGPU` already draws it), with a Promise-free `blink()` / `blinkIn()`. | finding 6 |
| 7 | An analog rest crept up per frame whatever the value, so a grip half-held at 0.45-0.6 read as let go after ~12 s. | `RestLearner`: the rest follows the value down at once and creeps up only by time (0.05 /s), only while the value is at most 0.4 and steady (within 0.03 for 1 s). A grip at 0.45-0.6 for 15 s stays held; a trigger stuck at 0.38 after a press is let go within 5 s. | finding 7 |
| 8 | A stick resting at 0.16-0.2 (over the 0.15 dead zone) cancelled Auto-move for every ball, silently. | `StickConditioner`: the stick's rest is learned the same way (low, steady, the thumb off it where the runtime reports touch) and the dead zone clears it (rest x 1.15 + 0.06, up to 0.35): a 0.18 drift reads 0 within ~2 s. The carry is cancelled only by a deliberate tilt (past 0.4 after the dead zone, or past 0.1 held 0.2 s); counted as `automove.stickCancel`. | finding 8 |
| 9 | The floating toss peaked 1.15 m above the eyes and 0.42 m out (~70 deg up): out of a Quest 3's view for ~2 s. | Easy's float has its own spot: 0.2 m above the eyes, 0.75 m in front, 0.3 m to the racket side; apex 0.25 m above that. The whole rise and float stays within 29.5 deg of the horizon (measured, eyes at 1.15, 1.62 and 1.85 m, both hands); 1.5 s within 35 cm of the contact height, and any swing shape still serves into the box (the overhead now at ~2.05 m). Your measured reach no longer raises it (it does on Assisted). | finding 9 |
| 10 | Every switch between tracked and dead-reckoned poses restarted the racket's motion, dropping that frame's contact on Assisted / Light / Simulation. | A switch (or a regain within 60 ms) keeps the sweep when the racket was swinging (3 m/s or more) and the new pose is within 0.06 m + half a frame's travel of where the motion was going (never more than 0.3 m); a slow or still racket's jump still starts afresh (no swing from a jump). | finding 10 |
| 11 | The snap turn stayed live mid-swing: a knocked stick was a 45 deg jump. | The turn is ignored while the racket head moves faster than 3 m/s relative to you or with the opponent's ball within 0.4 s (Locomotion `noTurn`); a stick held through it must come back to the centre before it snaps, and it is never re-armed while ignored (a first version re-armed it on every ignored frame: a hold that came and went mid-deflection snapped twice, the 90 deg turn the emulator's prologue saw). Your own toss does not hold it (the prologue turns while serving). | finding 11 (also a hold toggling every frame through one held deflection: 360 deg on the first version, 45 now) |
| 12 | Easy took balls you meant to leave. | When the opponent's ball is predicted to bounce more than 0.5 m out (`game._outBound`, from the landing prediction), only a deliberate swing (4 m/s or more, mostly toward the net) plays it: no follow-through, no block, and a touch only with the real ball. | finding 12 |

Fingerprints: nothing moved. The three pinned hashes (`robotClub`,
`robotRookie`, `aiPro`) and twelve more (RobotHuman on Assisted and Light,
the sloppy human and the novice on Simulation, Assisted and Light) hash
exactly as before this round. Findings 7, 10 and 11 could have moved them;
none does, because the scripted players never send dead-reckoned poses,
never touch the turn stick and do not go through XRInput.

### The measurement

`test/helpers/sloppyHuman.js` `NOVICE_VARIANTS`, each a way a real
first-timer differs from the scripted one: `earlyPrep` (takes the racket
back at 2-4 m/s toward the ball's side as soon as it reads the opponent's
ball, while carried, and swings from there), `gripHolder` (holds the ball
hand's grip throughout, tosses with the trigger), `wrongHand` (the racket
hand's trigger), `pusher` (0.8-2 m/s, half the time it only holds the racket
out where it thinks the ball will come), `driftStick` (its stick rests at
0.18, read through XRInput's own `StickConditioner`), `oneController` (no
ball-hand controller), `consistentlyEarly` / `Late` (120 ms bias, half the
scatter), `seated` (eyes at 1.15 m, Seated not chosen), `short` (1.25 m),
`leftHanded`. A press that tosses nothing is retried after 3 s. The novice
now also counts a carry that has just started moving as moving (it waited
for `speed < 0.35`, which the old 6 m/s^2 carry passed at once and the
S-curve's soft start does not). `node tools/assist-stats.mjs --variants`
prints the table (or `--early-prep`, `--grip-holder`, ... for one;
`--max-minutes` stops a cell whose serve never comes).

Easy, 300 points a cell, seed 7: contact / in / serve success (service
points with no fault; a serve never tossed is a failure) / rally / **won**:

| Variant | vs Beginner, before | vs Beginner, after (glide) | after, blink: won | vs Club won: before → glide → blink |
| --- | --- | --- | --- | --- |
| base | 93 / 100 / 100 / 8.8 / **66** | 94 / 100 / 100 / 9.0 / **70** | 67 | 43 → 20 → 69 |
| earlyPrep | 92 / 100 / 100 / 7.5 / **61** | 93 / 100 / 100 / 8.7 / **68** | 69 | 21 → 24 → 70 |
| gripHolder | stalls: its serve never comes | 94 / 100 / 100 / 9.0 / **70** | 67 | stalls → 20 → 69 |
| wrongHand | stalls: its serve never comes | 94 / 100 / 100 / 9.0 / **70** | 67 | stalls → 20 → 69 |
| pusher | 30 / 100 / 100 / 2.3 / **3** | 95 / 100 / 100 / 20.9 / **46** | 40 | 10 → 19 → 63 |
| driftStick | 94 / 100 / 100 / 2.7 / **13** | 93 / 100 / 100 / 8.4 / **71** | 67 | 8 → 25 → 65 |
| oneController | stalls: its serve never comes | 95 / 100 / 100 / 9.0 / **74** | 68 | stalls → 26 → 70 |
| consistentlyEarly | 95 / 100 / 100 / 8.7 / **73** | 96 / 100 / 100 / 9.7 / **81** | 84 | 38 → 24 → 72 |
| consistentlyLate | 93 / 100 / 100 / 7.8 / **69** | 93 / 100 / 100 / 7.9 / **71** | 60 | 42 → 27 → 70 |
| seated | 94 / 100 / 100 / 8.2 / **73** | 93 / 100 / 100 / 8.7 / **67** | 68 | 38 → 28 → 63 |
| short | 95 / 100 / 100 / 8.6 / **73** | 92 / 100 / 100 / 8.1 / **66** | 71 | 44 → 30 → 67 |
| leftHanded | 92 / 100 / 100 / 8.0 / **66** | 94 / 100 / 100 / 9.8 / **67** | 70 | 43 → 24 → 68 |

("before" is the tree before this round with the same scripted players;
gripHolder, wrongHand and oneController are identical to base after the fix
because their only difference was how they toss.)

**Targets vs Beginner** (contact >= 88 %, in >= 95 %, serve success >= 98 %,
won >= 55 %): met by every variant **except the pusher, 46 % won** (3 %
before; its serve: 0.21 re-tosses a service point, no fault, since a held
racket only serves a toss it really touches). The pusher now reaches 95 % of its balls and rallies 21 shots a
point, but the Beginner almost never misses a soft deep ball (its errors
come only under pressure: running, pace, a stretch), and a racket held out
with a 30 cm error still misses ~10 % of the time. Faster and wider blocks
(76-79 km/h, 3.0-3.4 m deep, 2.4-3.0 m wide) and a 0.8 m/s swing threshold
were tried: 36-51 %, inside the noise of one seed. Reaching 55 % would take
an opponent that errs on soft balls (src/ai, not touched here).

**The carry** (every frame the rig moved without your stick; base variant;
before → glide; blink moves instantly):

| | metres a ball, mean / p90 | peak speed | peak acceleration | peak jerk | brakes: max, frames over 6 m/s^2 | arrived before the ball | recovery m a point |
| --- | --- | --- | --- | --- | --- | --- | --- |
| vs Beginner | 1.07 / 2.21 → 0.92 / 1.95 | 3.50 → **3.00** m/s | 6.0 → **4.0** m/s^2 | 2448 → **51** m/s^3 | 28 m/s^2, 38 476 frames (the stop chattering on and off with a still hand) → **4.7**, **0** | 100 % → 91 % | 3.9 → 2.4 |
| vs Club | 2.16 / 4.00 → 1.53 / 3.47 | 3.50 → 3.50 | 6.0 → 5.5 | 2448 → 75-187 | 28, 32 072 → 5.6, 0 | 56 % → 72 % | 4.7 → 1.2 |

Every variant vs Beginner: peak 3.00 m/s, 4.0 m/s^2, brakes at most 4.8
m/s^2, no frame over 6; jerk 49-51 m/s^3, except driftStick's 312 from the
stick's own drift in the ~2 s before XRInput has learned it (a 0.06 m/s
creep, the stick's motion, not Auto-move's). Against Club the jerk reaches
75-187 m/s^3 where the 3.5 m/s cap clips an urgent plan. "Arrived" counts a
carry as late if it was still moving 0.05 s before the ball reached the
spot (the zone still takes most of those balls).

**The price: Club.** The gentle carry gets the novice to fewer of Club's
balls (it won 43 % with the old 6 m/s^2 stop-start carry, 19-30 % now, the
balls it cannot reach are "no swing"). The blink style covers them all
(63-72 % won, every variant) with no motion at all, but nobody has seen a
blink every ball in a headset. Both are one row away: Body & movement ›
Auto-move (Easy only · Easy only, blink · Easy & Assisted · Easy &
Assisted, blink · Off).

### Diagnostics (`src/game/diag.js`, for the pause menu's Session report)

Fed by this round's code, never allocating per frame (integer counts; the
samples once a contact, a carry or a point): `toss.trigger`, `toss.grip`,
`toss.racketHand`, `toss.lift`, `toss.blocked` + `toss.blockedWhy`
(`racketHand` on Light / Simulation, `wait` in a menu or fade, `spawning`,
`noPose`), `toss.prompt`, `toss.unhit`, `serve.hit`, `contact.zone` /
`block` / `touch` (the bunt; off Easy every contact) / `early` / `late` /
`carried`, `miss.noSwing` / `slow` / `backward` / `early` / `late` / `far`
with `miss.lateMs`, `miss.earlyMs`, `miss.gapCm` (`easyHit.js`
`MissTracker`: a ring of the racket's body-relative speed and direction and
the ball's distance from it, judged round the moment the ball was nearest
your hitting spot; every opponent ball you did not return gets exactly one,
tested), `swing.speed`, `snap.cm`, `automove.carries` / `arrived` / `late`
/ `stickCancel` / `brakes` / `blinks` / `outOfReach`, `automove.metres`,
`pad.left.rest` / `pad.right.rest` ("trigger/grip/stick" rests, written
when one moves a hundredth), `track.regains`, `track.emulatedFrames`,
`track.switchKept`.

### Settings

`autoMove` keeps 'auto' (Easy only) and 'on' (Easy and Assisted), both the
glide, and 'off'; it gains 'autoBlink' and 'onBlink' (the same with the
blink). One row, no new key, nothing to migrate (`settings.js`); the Body &
movement page keeps its 7 rows (+ note) and the default still reads "Easy
only".

### Costs

0 B a frame for the glide (a new plan allocates ~2 KB once a ball), the
miss tracker and the body velocity; XRInput's rests and dead zone add
nothing (their doubles cross through a typed array: the 56 B a frame of
the test harness's `update()` were there before this round). The blink adds
no mesh, texture or program.

### Tests

`test/easy5b.test.js` (15: one per finding, Auto-move twice, the session
report's counts and the miss reasons, the allocations). Updated:
`test/easy.test.js` (a held-out racket blocks, a hanging one does not; the
overhead serve at the new float's height; the carry stops 0.2 m short and
none within reach; your own step measured exactly on top of the carry; the
mid-swing test became finding 3's), `test/easyPlay.test.js` (bands for
the gentle carry: reach 85 %, Club 18 %; a blink cell vs Club >= 40 %),
`test/settings.test.js` (the five Auto-move values).
`tools/xr-emu.mjs --only easy`: the novice holds the grip throughout and
takes the racket back early; the trigger must toss through the real
XRInput with the grip held, the float must stay within 35 deg, the carry
must arrive with no stick cancel (the driver now sends the grips and the
racket hand's trigger; the freeze on the first toss is set before the
session starts, as the novice serves within a second; a serve that never
comes prints what the game was waiting for).

The emulator at the end of the round (`--only prologue,serve,lefty,easy`,
software GL at 0.15-0.7 s a frame on this machine):

- `easy`: OK. The trigger tossed with the grip held (`by: 'trigger'`,
  `gripHeld: true`); the float peaked 2.15 m up at 27.7 deg above the
  horizon; 3 points, 26 rally hits, 0 faults, Easy contacts 20 in the zone,
  1 early, 2 blocks; Auto-move 23 carries, 18 arrived, 5 late, 1 brake, 0
  stick cancels; no shader linked in play. 28.5 min.
- `serve`, `lefty`: OK (the off-hand toss and lefty's mirrored buttons
  unchanged).
- `prologue`: the snap turns are 45 deg again (it saw 90 deg after the
  first version of finding 11). With `XREMU_WAIT_SCALE=5`: OK, every
  step (callout, spawn fade, vignette, visible-blurred and "Ready…", Exit
  VR, the desktop, a second session ended from the device). 29.2 min.
  At the default waits it timed out waiting for the first point to end.
- `XREMU_WAIT_SCALE=5` (new) makes every wait of `tools/xr-emu.mjs` longer:
  on this machine an Easy rally between the robot and the Beginner is
  20-40 s of game time, more than the prologue's 10 min waits at 0.35 s a
  frame (as slow before this round: RobotHuman's Easy points were as long
  on the tree before it). The Exit VR confirmation now waits for the
  trigger to be let go for a frame rather than 300 ms, which was under one
  frame here, so the second pull only extended the first.

### What a real first-timer will still trip over

1. **Being carried, now gently, still being carried.** Peaks of 3 m/s and
   4 m/s^2, no stops harder than 5 m/s^2, ~0.9 m a ball: far gentler than
   before, still unfelt by anyone. Against Club the glide arrives late
   for a third of the balls. Ask: does the glide feel smooth or floaty;
   does a blink every ball feel better or worse?
2. **The pusher.** A timid player who only holds the racket out now
   returns almost everything (95 %), deep and away from the opponent, but
   loses most points to a Beginner that never misses a soft ball. Whether
   that feels like playing or like a wall is a question for the owner.
3. **The float in view.** The toss now hangs just above eye level 0.75 m in
   front. An overhead swing still serves it, but a player who learned the
   high Assisted toss may swing over it.
4. **Timing still decides.** The misses that remain vs the Beginner are
   swings 150+ ms early or late, and balls a gentle carry did not reach.
   The Session report's `miss.*` counts are there to tell which, on a
   real headset.

## Round 7: contact feel

**Why.** An independent reviewer: "Easy's contact still doesn't look like a
hit. The ball jumps up to a metre or more onto the strings." Easy takes the
ball from where it is when your swing reaches it (the zone, up to `C.snap` =
1.2 m from the strings, +0.4 m with the coach) and the presenter drew the
ball jumping onto the strings at the hit frame. Measured through the real
presenter for the novice (22 variants, 300 points each): the drawn ball's
hit-frame discontinuity, |D(N) − (D(N−1) + (D(N−1) − D(N−2)))|, was the
snap itself: **0.55 / 0.98 / 1.72 m** (p50 / p90 / max, groundstrokes;
serves 0.55 / 1.01 / 1.34), and at that frame the ball was drawn 0.16 / 0.27
/ 0.57 m from the drawn strings' centre (the racket drawn at the frame's
end, the ball at the contact sub-step plus its way out). Nothing here has
been tried on a headset.

### The directions, evaluated

| | What it would remove | Done? |
| --- | --- | --- |
| (a) the real ball to the racket: Auto-move to *your* contact point | the systematic part of the miss. For the scripted novice it is small: the snap's mean in your body frame is side −0.12 m, up +0.02, ahead −0.03 against a random sd of 0.32 / 0.42 / 0.22 m per axis: **4.6 % of its mean square** (~2 % of the snap). Learnt from contacts it would chase the zone's own bias for a player who aims at the ball (the spot drifts inward 0.12 m a step) | **no**: measured, not worth a change to the carry nobody has felt. Auto-move's target is unchanged in matches |
| (a') the real ball to the racket: Easy takes it **where the strings come nearest it** (`C.closest`), not where the zone's capsule does; your own toss only by a racket **not moving away from it** (`C.tossClosing`), a 0.5 m/s push toward it enough (`C.tossMinSwing`), and it waits up to 0.25 s for the strings (`C.tossWait`) | the part of the miss that is the zone's timing: groundstroke snap p50 / p90 0.49 / 0.92 → 0.47 / 0.91 m; **serve snap 0.60 / 1.06 → 0.49 / 0.89 m**; the robot's overhead serve 1.18 → 0.04 m (round 6 served the float with the take-back's first twitch, a metre under it) | **yes** (Easy only) |
| (b) anticipatory convergence of the drawn ball | everything a forecast sees coming | **yes**: the main part |
| (c) homing of the simulated ball | | **no**: (a') + (b) + (d) reach the targets for the standard players; what is left (a swing that starts ~0.1 s before it takes the ball, the timing window's late and early hits) is as unforeseeable for a homing ball as for the drawn one |
| (d) the hit frame | the ball drawn where the racket is not | **yes** |

### (b) The drawn ball comes onto the strings (`src/game/contactFeel.js`)

- **Forecast** (each frame while a ball you can hit comes: an opponent's
  ball, a feed, your floating toss once Easy may take it): the racket is
  carried on along its screw motion (its present angular velocity, speeding
  up or slowing at its present rate: the arc of a swing; capped at 45 rad/s)
  against the ball's own future (the landing prediction, bounces included),
  and Easy's own test is run on it at 1/120 s: the zone, the strings' closest
  approach, the timing window (late: taken where it is; early: the wait for
  the closest approach), the follow-through, a block. Out: when the swing
  takes the ball and where the drawn strings will be then (half a frame
  after it: the frame that shows it). Accuracy on the scripted novice (a
  study before building it, linear vs screw vs screw with acceleration): the
  miss is known to 0.04 / 0.26 m (p50 / p90) 4 frames ahead, 0.07 / 0.46 m
  13 frames (0.18 s) ahead, 0.11 / 0.86 m 20 frames ahead; a straight-line
  forecast is 0.44 / 1.14 m at 13 frames.
- **Converge**: the drawn ball is the true ball plus an offset; from 0.34 s
  before the forecast contact the offset is steered to the forecast miss by
  the minimum-effort intercept (a = 3 ZEM / τ², the end speed free), stepped
  exactly. With no contact ahead it eases back out (critically damped, 14 /
  s). The simulation is untouched.
- **Bounds**: across the ball's motion
  **30 m/s²** while it is more than 0.12 s from the contact, rising to **90
  m/s²** in its last 0.05 s; along its motion 60 m/s². 30 m/s² is about
  twice a real ball's strongest visible curve (heavy topspin's dip plus
  gravity, 15-20 m/s²): it bends a 12 m/s ball at most ~0.7 m over 0.22 s, the
  ball "coming onto the racket". The last 0.1 s is different: the ball is
  within ~1.5 m and crosses the view at 200-700 °/s, far past smooth pursuit
  (players lose it 0.1-0.2 s before contact; Bahill & LaRitz 1984): a bend
  there is not seen as a curve, a jump is. Before the bounce (still to come
  before the contact) the offset has no vertical part and at most 6 cm
  horizontally: the drawn ball bounces on its mark, never in the court.

### (d) The hit frame

The ball is drawn **on the drawn strings** (the racket's pose at that frame,
the face that met it): at the point of the string bed (within 12 × 9 cm of
its centre) nearest where its drawn approach was taking it, never more than
**0.3 m** from there (`FEEL.jump`: a wild miss the forecast never saw turns
short of the strings instead of teleporting). The flash and the "pock" are
there; then it eases onto its true path as before (`SNAP`). While Easy's
zone waits for the strings, its "touch" sweep no longer grabs the ball
(`game.js _easyContact`: 11 % of contacts had become bunts in the first
version). A real touch with nothing to bring onto the strings (Easy's
bunt sweep) is held at its contact point for the hit frame too.

**Assisted ('full')**: its contact is a real sweep (an enlarged ball meeting
the strings), so there is no miss to forecast; what jumped is the
contact-time window (the ball moved along its path, ≤ 0.18 m, more with the
coach) and the ball's own reversal over the rest of the frame. The hit frame
now holds the ball at its contact there as well: novice, 150 points (only
~15 groundstroke contacts: without Auto-move it reaches few balls),
0.11 / 0.33 / 0.48 → 0.04 / 0.26 / 0.30 m coach off, 0.30 / 0.54 / 0.62 →
0.10 / 0.44 / 0.45 m coach on (the rest is the window's jump). Light and
Simulation: unchanged, physical.

**What the eye sees** (a frame strip, 72 Hz, the head camera turned to the
forehand contact zone, the robot's swing moved 0.45 m off its ball;
`scratchpad/shots/r7-contact/strip/{before,after}-strip.png`): before, the
ball passes beside the racket's tip, jumps onto the tip at the hit frame and
the flash appears ~0.3 m to the side of the drawn racket (at the strings'
place at the contact sub-step, the racket drawn at the frame's end); after,
the ball comes onto the racket's path over the last frames, is drawn on the
strings at the hit frame and leaves from the face.

### Numbers

Novice variants, Easy vs Beginner, 300 points, seed 7, through the real
presenter (`scratchpad` script driving `playCell` with a Presenter after
every step; the round-6 tree, git a32490f, for "before"). Discontinuity at the
hit frame, m, p50 / p90 / max:

| Variant | ground, coach off: before → after | coach on: before → after | serves (all), after |
| --- | --- | --- | --- |
| base | 0.55 / 0.98 / 1.48 → 0.03 / 0.13 / 0.30 | 0.54 / 0.98 / 1.60 → 0.03 / 0.12 / 0.30 | 0.05 / 0.30 / 0.30 |
| earlyPrep | 0.54 / 0.98 / 1.44 → 0.03 / 0.14 / 0.30 | 0.54 / 0.98 / 1.60 → 0.03 / 0.15 / 0.30 | 0.04 / 0.30 / 0.30 |
| gripHolder | 0.55 / 0.98 / 1.48 → 0.03 / 0.12 / 0.30 | 0.54 / 0.98 / 1.60 → 0.03 / 0.12 / 0.30 | 0.06 / 0.30 / 0.30 |
| wrongHand | 0.55 / 0.98 / 1.48 → 0.03 / 0.12 / 0.30 | 0.54 / 0.98 / 1.60 → 0.03 / 0.12 / 0.30 | 0.06 / 0.30 / 0.30 |
| pusher | 0.48 / 0.83 / 1.35 → 0.03 / 0.10 / 0.30 | 0.47 / 0.82 / 1.58 → 0.03 / 0.11 / 0.30 | 0.12 / 0.30 / 0.30 |
| driftStick | 0.55 / 0.96 / 1.33 → 0.03 / 0.12 / 0.30 | 0.57 / 1.00 / 1.57 → 0.03 / 0.12 / 0.30 | 0.04 / 0.30 / 0.30 |
| oneController | 0.56 / 1.01 / 1.35 → 0.03 / 0.14 / 0.30 | 0.54 / 1.01 / 1.60 → 0.03 / 0.11 / 0.30 | 0.03 / 0.30 / 0.30 |
| consistentlyEarly | 0.52 / 0.86 / 1.31 → 0.03 / 0.09 / 0.30 | 0.52 / 0.90 / 1.60 → 0.03 / 0.10 / 0.30 | 0.03 / 0.30 / 0.30 |
| consistentlyLate | 0.56 / 1.01 / 1.41 → 0.04 / 0.18 / 0.30 | 0.59 / 1.10 / 1.54 → 0.04 / 0.19 / 0.30 | 0.05 / 0.30 / 0.30 |
| seated | 0.52 / 0.89 / 1.39 → 0.04 / 0.15 / 0.30 | 0.53 / 0.90 / 1.56 → 0.04 / 0.18 / 0.30 | 0.09 / 0.30 / 0.30 |
| short | 0.53 / 0.89 / 1.38 → 0.03 / 0.14 / 0.30 | 0.51 / 0.88 / 1.58 → 0.03 / 0.12 / 0.30 | 0.06 / 0.30 / 0.30 |
| leftHanded | 0.55 / 0.98 / 1.49 → 0.03 / 0.12 / 0.30 | 0.56 / 0.98 / 1.60 → 0.03 / 0.15 / 0.30 | 0.04 / 0.30 / 0.30 |
| late200 | 0.64 / 1.09 / 1.72 → 0.04 / 0.25 / 0.30 | 0.68 / 1.24 / 1.69 → 0.05 / 0.30 / 0.30 | 0.04 / 0.30 / 0.30 |
| early200 | 0.55 / 0.96 / 1.34 → 0.03 / 0.11 / 0.30 | 0.58 / 1.08 / 1.65 → 0.03 / 0.18 / 0.30 | 0.05 / 0.30 / 0.30 |
| late250 | 0.67 / 1.11 / 1.38 → 0.04 / 0.30 / 0.30 | 0.77 / 1.33 / 1.65 → 0.06 / 0.30 / 0.30 | 0.04 / 0.30 / 0.30 |
| early250 | 0.57 / 0.97 / 1.32 → 0.03 / 0.17 / 0.30 | 0.60 / 1.11 / 1.70 → 0.04 / 0.25 / 0.30 | 0.04 / 0.30 / 0.30 |
| tiny | 0.62 / 1.09 / 1.48 → 0.04 / 0.13 / 0.30 | 0.65 / 1.13 / 1.65 → 0.04 / 0.15 / 0.30 | 0.07 / 0.30 / 0.30 |
| slowReact | 0.57 / 0.97 / 1.43 → 0.03 / 0.13 / 0.30 | 0.55 / 0.91 / 1.50 → 0.03 / 0.12 / 0.30 | 0.04 / 0.30 / 0.30 |
| chopper | – → 0.03 / 0.22 / 0.30 | – → 0.03 / 0.22 / 0.30 | 0.05 / 0.30 / 0.30 |
| lobber | – → 0.04 / 0.18 / 0.30 | – → 0.04 / 0.15 / 0.30 | 0.05 / 0.30 / 0.30 |
| chopperLate | – → 0.05 / 0.30 / 0.30 | – → 0.06 / 0.30 / 0.30 | 0.05 / 0.30 / 0.30 |
| lobberLate | – → 0.05 / 0.30 / 0.30 | – → 0.08 / 0.30 / 0.30 | 0.04 / 0.30 / 0.30 |
| **all, pooled** | 0.55 / 0.98 / 1.72 → 0.03 / 0.15 / 0.30 | 0.56 / 1.03 / 1.70 → 0.04 / 0.20 / 0.30 | 0.56 / 1.01 / 1.40 → 0.05 / 0.30 / 0.30 |

**Targets**: ≤ 0.15 m p90 and ≤ 0.35 m max. **Max: met for every variant
and the serve** (0.30 m, the step bound). **p90 ≤ 0.15 m: met by 12 of the 22 variants with the coach off and on**
(base, earlyPrep, gripHolder, wrongHand, pusher, driftStick, oneController,
consistentlyEarly, short, leftHanded, tiny, slowReact: 0.09-0.15 m), by
seated and early200 with the coach off (0.15, 0.11; on 0.18), **not by the
timing-biased players and the new swing shapes** (consistentlyLate 0.18-0.19,
early250 0.17-0.25, late200 0.25-0.30, late250 / chopperLate / lobberLate
0.30, chopper 0.22, lobber 0.15-0.18): their hits come from the timing
window or from a swing that starts ~0.1 s before it takes the ball, with
little to forecast. Pooled, groundstrokes 0.03 / 0.15 / 0.30 m (coach off),
0.04 / 0.20 / 0.30 (on). **The serve misses p90: 0.30 m** (median 0.03-0.12
m): most serve contacts come within ~0.1 s of the racket starting to move,
too late for a forecast; the step bound turns those short of the strings.

Contact / in / won, %, before → after (the same runs; contact = swings at
balls it went for that touched the ball):

| Variant | contact off | in | won off | contact on | won on |
| --- | --- | --- | --- | --- | --- |
| base | 93 → 95 | 100 → 100 | 71 → 75 | 95 → 93 | 77 → 69 |
| earlyPrep | 92 → 93 | 100 → 100 | 69 → 73 | 93 → 95 | 71 → 76 |
| gripHolder | 93 → 94 | 100 → 100 | 71 → 75 | 95 → 94 | 77 → 76 |
| wrongHand | 93 → 94 | 100 → 100 | 71 → 75 | 95 → 94 | 77 → 76 |
| pusher | 94 → 93 | 100 → 100 | 56 → 52 | 95 → 95 | 58 → 57 |
| driftStick | 95 → 95 | 100 → 100 | 76 → 76 | 94 → 94 | 74 → 75 |
| oneController | 93 → 95 | 100 → 100 | 69 → 75 | 93 → 94 | 72 → 75 |
| consistentlyEarly | 96 → 96 | 100 → 100 | 80 → 82 | 98 → 97 | 87 → 85 |
| consistentlyLate | 92 → 92 | 100 → 100 | 69 → 70 | 93 → 94 | 71 → 73 |
| seated | 93 → 93 | 100 → 100 | 71 → 71 | 94 → 92 | 73 → 69 |
| short | 93 → 93 | 100 → 100 | 71 → 71 | 94 → 94 | 73 → 70 |
| leftHanded | 93 → 94 | 100 → 100 | 73 → 73 | 94 → 94 | 75 → 74 |
| late200 | 84 → 85 | 100 → 100 | 50 → 51 | 89 → 90 | 58 → 61 |
| early200 | 95 → 94 | 100 → 100 | 73 → 71 | 97 → 97 | 86 → 82 |
| late250 | 75 → 78 | 100 → 100 | 23 → 32 | 90 → 88 | 55 → 51 |
| early250 | 94 → 92 | 100 → 100 | 65 → 63 | 96 → 96 | 79 → 74 |
| tiny | 86 → 88 | 100 → 100 | 54 → 59 | 89 → 90 | 65 → 61 |
| slowReact | 93 → 92 | 100 → 100 | 72 → 70 | 94 → 93 | 72 → 73 |
| chopper | – → 90 | – → 100 | – → 52 | – → 93 | – → 61 |
| lobber | – → 93 | – → 100 | – → 77 | – → 93 | – → 80 |
| chopperLate | – → 82 | – → 100 | – → 29 | – → 93 | – → 62 |
| lobberLate | – → 79 | – → 100 | – → 49 | – → 90 | – → 67 |

(Rows base, pusher, seated and late250 are the final code; the other rows
were measured before its last three small changes: your own toss served by
a 0.5 m/s push toward it, the hit frame's bound kept after an eased-out
offset, a real touch held at its contact for the hit frame. Those rows'
groundstrokes do not depend on them, as the four re-measured rows show.)
One seed of 300 points moves "won" by ±4 pp on its own (the sd of a
difference is ≈ 3.9 pp): base with the coach on reads 77 → 69 % on seed 7,
so the final code was run on **eight more seeds × 300 points (2,400 points
a cell): base coach off 94 / 73 % → 93 / 72 %, coach on 94 / 74 % → 94 /
75 %** (contact / won); on four more seeds × 300: pusher off 95 / 56 → 94 /
56 %, on 94 / 57 → 95 / 60 %; seated off 93 / 71 → 93 / 70 %. Contact and in never drop by more than 2 pp in any
cell. The serve: 100 % of service points with no fault, before and after;
the share of serve swings that touch the float 98 → 99 % (base) and 88 →
88 % (pusher), re-tosses a service point 0.02 → 0.02 and 0.15 → 0.15.
`C.tossMinSwing` (0.5 m/s, only toward the float) is what keeps those: with
the take-back no longer serving, a pusher's 0.8-2 m/s push under Easy's 1
m/s swing serves through it (79 % without it). On Assisted and Simulation
nothing changed (the robot's serve contact 2.62 / 2.63 m, as in round 6).

The carry (Auto-move's target is unchanged in a match; base, coach off,
before → after): metres a ball mean / p90 0.86 / 1.83 → 0.90 / 1.96, peak
3.00 → 2.99 m/s, 4.0 → 4.0 m/s², jerk 50 → 51 m/s³, arrived 94 → 91 %
(the play differs, the limits do not).

### Smaller items

1. **Approach + volley with Auto-move** (`humanShell.js` `_startMoveUp`,
   `volleyNext` / `volleyBall`, `AUTO_MOVE.volleyUp`): after your approach
   shot Auto-move carries you up to 4.8 m from the net (half way to the
   middle, the gentle carry limits, on through the ball's decision), and for
   the ball to volley it holds you there (its comfortable spot is after the
   bounce, behind you). Before: the novice was carried back to ~12 m every
   time and no ball to volley was ever fed (27 approach balls in 120 s);
   after: 12 balls to volley in 29, Auto-move moved you 0.00 m during each.
2. **The drill's first-ball instruction and the menu** (`presenter.js`
   `keepCardForLater`): the instruction up (or waiting) when the menu opens is
   shown again when it closes.
3. **`tools/shoot.mjs` `report`**: each card waits for the spawn and its
   fade to be over before the freeze (`easy-3-done-xr` was black).
4. **The coach's timing probe** (`easyHit.js` `TimingProbe`, `TIMING.minFwd`,
   `TIMING.drive`): see its header. Drives read exactly as in round 6; a
   sideways chopper's error went −109 ± 175 ms → −48 ± 102 ms (median ±
   sd), a 200 ms-late chopper's window now moves (55-80 ms by the end of a
   run, 19 before). New variants `chopper`, `lobber`, `chopperLate`,
   `lobberLate` (`test/helpers/sloppyHuman.js`).

### Costs

The forecast runs only while a ball you can hit is within reach (~48
samples a frame), the offset is a few multiplications: **0 B a frame**
(tested), no draw call, no upload, nothing compiled. The game's contact
logic: two more sub-step distances a frame on Easy.

### Tests

`test/contactFeel.test.js` (10): the hit-frame discontinuity through the
real presenter (p90 ≤ 0.15 m, max ≤ 0.35 m, the ball on the drawn strings),
the presenter changes nothing in the game (a seeded run hashes the same), the
forecast on an arc, the offset's bounds and its release, the strings'
closest approach, the toss's take-back, Approach + volley, the drill
instruction after the menu, the probe on a chopper and a lobber, 0 B a
frame. Updated: `test/easy.test.js` (the warm-up test's cap: the classic
lesson waits for the rally a passing hit starts, and this seed's left-hander
now rallies 31 shots). `tools/xr-emu.mjs` `serve`: on Easy the contact must
be over the eyes with the strings on the ball (it asserted > 2 m, met in
round 6 only because the take-back's twitch served the float at its apex).

### What only a headset can settle

1. **Does the bend read as the ball coming onto the racket, or as a
   magnet?** 30 m/s² most of the way, 90 m/s² in the last 0.05 s; for a
   0.9 m miss the ball visibly curves in its last 0.2 s. Ask: did any ball
   seem to swerve? Did hits look like hits?
2. **The serve.** (Corrected in the review, below.) As first shipped, the
   floating toss was *not* still before the hit: the forecast steered the
   drawn float toward the strings for up to 0.34 s, any way it liked, so the
   ball you stare at slid 0.33-0.49 m (median; p90 0.60-0.66, max 0.83 m) at
   up to ~6 m/s, sometimes out, back and out again, and the hit frame then
   stepped it up to another 0.3 m. Now the drawn float moves at most 9 cm,
   only in the last 0.08 s, only outward; the step onto the strings is at the
   hit frame (≤ 0.3 m, the flash on it), and with the coach the real float
   comes to where you swing. Ask: does the float look still? Does the serve
   look like you hit it, or does the ball pop onto the racket?
3. **The timing-biased player.** A player 200+ ms late is caught by the
   timing window, often with nothing to forecast: those hits still step up
   to 0.3 m. The coach moves the window; whether a real late player looks
   "on the strings" is for the owner to say.

## Round 7 review: fixes

An independent reviewer measured the contact feel with probe scripts
(`scratchpad/r7review-a/`); each item was re-measured, fixed at its root and
has a test that fails on the round-7 tree and passes now
(`test/contactFeel.test.js`, "review ..."). Numbers below: the novice through
the real presenter (`playCell` + a Presenter every step), seed 11, 40 points,
unless said.

**1a. The floating toss slid toward the racket.** `feelStep` treats your toss
as a ball coming, and a ball moving < 0.5 m/s could be pushed any way at up
to 30-90 m/s². Now your own toss (and any ball slower than
`FEEL.floatSpeed` = 0.5 m/s) is steered by its own law (`_floatStep`): at
most `FEEL.floatMax` = **0.09 m**, only in the last `FEEL.floatT` = **0.08 s**
before the forecast contact (a smoothstep to the hit frame, within 90 m/s²),
**only growing** (a forecast that turns does not swing it back); a contact
that vanishes holds it `floatHold` = 0.06 s, then it eases back once. Peak
drawn offset of the float per toss (median / p90 / max, m), before → after:

| | 72 Hz | 90 Hz | 120 Hz |
| --- | --- | --- | --- |
| base | 0.34 / 0.60 / 0.78 → 0.083 / 0.086 / 0.088 | 0.33 / 0.60 / 0.83 → 0.089 / 0.090 / 0.090 | 0.49 / 0.64 / 0.80 → 0.087 / 0.090 / 0.090 |
| seated | 0.47 / 0.65 / 0.67 → 0.083 / 0.085 / 0.090 | → 0.084 / 0.088 / 0.090 | → 0.085 / 0.088 / 0.090 |

No out-back-out in any run (a release after a contact that never came: once,
at 30 Hz). The step onto the strings is now the hit frame's (≤ `FEEL.jump` =
0.3 m; the serve's hit-frame discontinuity median ≈ 0.3 m for the base
novice, whose miss is random).

**1b. The float comes to where you swing (the coach, Easy only).** After
each serve swing `easyHit.js TossReach` measures where the strings' path
came nearest the float (the closest approach over each frame of a moving
head, or the contact's own strings − ball), in the float's own frame (to the
racket side, up, forward). `coach.js noteServeSwing` keeps the last 3 and
moves the next float **50 %** of the way to their **median** (one wild swing
does not move it), within ±0.35 m sideways, **−0.45…+0.35 m** in height (down
to shoulder height: a sidearm swing's; the brief's −0.25 left the sidearm
server 0.15 m short), ±0.25 m fore-aft, never < 0.15 m in front, never
nearer the eyes than 0.45 m, its apex never more than 29.5° above the
horizon; a lowered float drops that much lower too (`floor`, ≥ 0.45 m). Kept
in the coach's per-style memory (`styles.easy.toss`, version 2, version 1
still read; clamped on load, 30 % back to neutral each session; Reset coach
clears it); only with the coach on. Two new novice variants with a habit
(`test/helpers/sloppyHuman.js`): **sidearmServer** (a sidearm swing at
shoulder height, 0.5 m to the side, 0.55 m in front: the float is 0.2 m
further out and 0.4 m lower than its default) and **lowServer** (swings
0.3 m below the float's default spot); both swing at their own spot (6 cm
scatter), not at the ball. Serve practice, coach on, 24 seeds; strings to
ball at the serve's contact (`assist.snap`, m, median / p90) by serve
number, before (no adaptation) → after, and the share of serve swings that
connect:

| variant | 1st | 2nd | 3rd | 5th | 10th | connect |
| --- | --- | --- | --- | --- | --- | --- |
| base | 0.47/0.83 → 0.47/0.83 | 0.43/0.74 → 0.41/0.72 | 0.41/1.07 → 0.52/0.74 | 0.46/0.69 → 0.42/0.65 | 0.47/0.84 → 0.34/0.57 | 0.981 → 0.997 |
| seated | 0.54/0.90 → 0.54/0.90 | 0.61/1.01 → 0.51/0.74 | 0.62/1.10 → 0.59/0.81 | 0.60/0.96 → 0.45/0.68 | 0.58/1.07 → 0.47/0.67 | 0.984 → 0.991 |
| short | 0.60/0.92 → 0.58/0.92 | 0.51/0.86 → 0.51/0.65 | 0.57/1.11 → 0.57/0.72 | 0.59/0.84 → 0.44/0.87 | 0.60/1.11 → 0.49/0.70 | 0.991 → 0.995 |
| pusher | 0.48/0.88 → 0.48/0.88 | 0.48/0.63 → 0.48/0.67 | 0.45/0.68 → 0.41/0.65 | 0.48/1.00 → 0.38/0.72 | 0.49/0.97 → 0.31/0.60 | 0.876 → 0.940 |
| leftHanded | 0.50/0.85 → 0.50/0.85 | 0.49/0.93 → 0.40/0.70 | 0.49/0.66 → 0.40/0.73 | 0.54/0.80 → 0.38/0.67 | 0.36/0.98 → 0.36/0.76 | 0.969 → 0.988 |
| sidearmServer | 0.91/1.14 → 0.91/1.14 | 0.91/1.11 → 0.58/0.92 | 0.88/1.13 → 0.53/0.72 | 0.75/1.03 → 0.33/0.73 | 0.92/1.14 → 0.45/0.77 | 1.000 → 1.000 |
| lowServer | 0.87/1.10 → 0.87/1.10 | 0.68/1.12 → 0.32/0.95 | 0.40/1.02 → 0.24/0.65 | 0.80/1.07 → 0.33/0.72 | 0.33/0.91 → 0.35/0.67 | 1.000 → 1.000 |

The target (p90 ≤ 0.2 m by the 5th serve) is **not met**. Two reasons,
measured: (1) the five standard variants aim at the ball with the novice's
random 0.3 m per-axis error: a float cannot follow a random miss (it gets
somewhat better anyway, and connection rises); (2) the habitual servers'
medians come in (0.75 → 0.33, 0.80 → 0.33 m; single seeds settle at
0.1-0.2 m), but ~30 % of their converged serves are taken **early**: the
robot's take-back (and the top of the toss's rise, which Easy may take after
0.25 s) sweeps past the lowered float and `C.tossClosing` = 0 serves it with
the strings 0.4-0.8 m away. An experiment that stiffens Easy's toss rule for
everyone (a head moving within 60° of the ball, `tossClosing` 0.5, and no
take during the rise) brings the sidearm server to 0.12 / 0.27 m by the 5th
serve and 0.13 / 0.29 m by the 10th, but the base novice's connection drops
0.98 → 0.97; it changes Easy's rule for every player, so it is left for a
decision (and a headset).

**2. The drawn ball under the court.** Nothing floored the steering's
target, the drawn position or the hit frame (lowest −0.23 to −0.75 m:
seated, pusher). Now the forecast's target strings, the offset (each
sub-step: ball y + offset y ≥ the ball's radius), the hit frame's ball and
the presenter's drawn ball all stay ≥ the ball's radius: lowest drawn centre
0.034 m in every run.

**3. The steered ball bounced off its mark.** The pre-bounce limit applied
to the plan's target only, while built-up offset and velocity carried on
(0.17-0.30 m). Now, with a bounce ahead of the contact, the plan's **end is
the bounce** (no vertical part, its horizontal part within half of
`FEEL.bounceY`; on to the miss after it), and an offset easing back is kept
from landing further than `bounceY` by a velocity change within what the
sub-step left of 90 m/s² (`_bounce`, its critically damped path predicted;
the landing prediction, or the ball's flight for a later bounce). Drawn vs
true ball at the frame of each bounce, max (m): **0.049 / 0.042 / 0.041** at
72 / 90 / 120 Hz base, 0.056 / 0.041 / 0.044 seated, 0.051 pusher (the round-7
tree on this measure: 0.17 / 0.18 / 0.19 base; the reviewer's script, up to
0.5 m, also counted the hit of a ball 0.2 m up as a bounce). Left: a big offset easing
back after a swing that missed, bounced again after the point: 0.80 m once
at 45 Hz; at a 100 ms hitch the frame after a bounce shows the drawn ball
31 ms on (0.24 m). A ball hit down into the court during the hit's ease
(`SNAP`) has the ease shortened just enough (`snapBeforeBounce`).

**4. Dropped frames.** The presenter now clamps the steering's step like the
game (`FEEL.maxDt` = `GAME.maxDt` = 1/30 s) and integrates it in sub-steps
of ≤ 1/72 s; a paused frame (dt 0) changes nothing (the drawn history
included). Steering acceleration away from bounces, the floor and the float
(m/s², max): 96 / 130 / 97 / 100 / 92 at 30 / 45 / 72 / 90 / 120 Hz (the
round-7 tree: 89 / 93 / 97 / 100 / 104); a 100 ms hitch every 7th frame of an
approach at 72 Hz: 122 overall, 62 on the hitch frames (before: 1283 / 771,
a bounce 0.67 m off). Offset velocity ≤ 11 m/s in all runs. The synthetic
test steps a 0.6 m miss at 30-120 Hz, with and without a hitch: the
acceleration within the bounds, the end within 0.07 m between frame rates.

**5. The flash off the drawn ball.** At the hit frame the flash was at the
strings' bed point while the ball is drawn within `FEEL.jump` of its
approach: when that 0.3 m bound binds they were apart (0.33-0.77 m, ~1 %).
The flash (and the drawn ball) now sit at the hit frame's drawn position on
every path (on the strings, Easy's held touch, a snap without the racket,
nothing eased): flash to drawn ball 0.000 m in every run. The sound stays at
the strings.

**6. Night sky banding.** The night sky's zenith-to-horizon gradient spans
14 / 8 / 2 levels of 8 bits. The sky shader now adds ±0.5 of the last bit
of interleaved-gradient noise from `gl_FragCoord` after the colour-space
conversion, behind `uDither` (no texture, the same program); `setSession`
turns it on when the gradient spans fewer than 48 levels in every channel
(`SKY_DITHER`: night only; day 159 / 118 / 47 and golden hour stay
uDither 0, the branch skipped: the same pixels). The floodlight glow
(`glow.js`) needs none: an additive halo of up to ~0.4 × its near-white
colour over ~100 px, about a level a pixel.

**7. The warm-up's rally step.** Once a ball step is done (serve, forehand,
backhand, Easy's rally), the lesson calls `game.windDown(0)`: in rally or
serve practice the partner lets your next ball go (the point ends as any
other: "RALLY n", the next feed). The scripted left-hander's steps now take
5-12 s (were up to ~120 s); the test's cap is back to 90 s. What a player
sees: the tick, the partner not returning that ball, then the next card.

**Screens** (72 Hz, first person, serve practice, coach on;
`scratchpad/shots/r7fix-serve/`): the base novice's 1st serve (the float
still until the last frames, a ~0.26 m step at the hit frame onto the
strings, the flash there) and 5th (the float 0.45 m lower: a step of ~0.2 m);
the sidearm server's 1st (the float 0.4 m above its swing: the ball pops
0.26 m down at the hit frame) and 5th (the float at its swing: strings 0.16 m
from the ball, the drawn ball moves 3 cm at the hit frame: it looks hit).

**Tests** (`test/contactFeel.test.js`, +6): the presenter run (toss ≤
floatMax, only growing; never under the court; bounces within bounceY; the
flash on the drawn ball) at 72 Hz seated and 90 Hz pusher; the steering at
30-120 Hz and a 100 ms hitch, the paused no-op, the presenter's clamp; the
coach's float (50 % to the median, bounds, view, storage, reset, per style);
the sidearm server in play (coach on vs off: serves 4-6's median halves,
connection not lower); the night sky's dither; `game.windDown`. Updated:
the hit-frame test's serve bound (≤ `FEEL.jump`), `test/coach.test.js`
(the stored toss), `test/easy.test.js` (the warm-up cap back to 90 s).


## Round 8: the first ten minutes

The owner's only hands-on report is still "unplayable, even on easy it's
hard to hit a serve or return", and nobody has worn a headset with this
build. An audit of a first-timer's first hour, done by reading the code,
found eight things between Enter VR and the first match. Each is fixed and
tested (`test/round8FirstTen.test.js`, 17 tests, and the updated
`warmup`, `easy`, `coach`, `settings`, `review`, `tournament`,
`round7Fixes` tests).

**1. The "swing now" cue was a hue shift alone** (warm → green over a
yellow-green ball: the red/green confusion axis, lost out of the corner of
the eye). It is now four things at once, when it comes on:
- *light*: an emissive added on top of the felt, not through its yellow
  map (`ballView.js` `CUE_LIGHT.add`, uniform `uCueGlow`);
- *a ring*: a thin halo closing in from 2.6 to 1.6 ball radii over 0.15 s,
  then holding (`CUE_RING`). The ball's own mesh draws it: the vertex shader
  inflates the sphere to the ring's radius, the fragment shader works out
  per pixel whether the eye ray meets the real ball (lit with the true
  sphere's normal), the ring (flat green) or neither (discarded). Same draw
  call, same (startup-compiled) program, uniforms only; with the cue off the
  sphere is not inflated and nothing is discarded;
- *a tick* in the racket hand, 0.35 for 20 ms (`presenter.js CUE_TICK`,
  the existing `pulse` path), also when the serve's float comes in reach;
- *a click* from the ball: the menu's synthesised click buffer, played
  through a positioned voice (`audio.js cueTick`, 4 lines; nothing new is
  synthesised; the bus volumes apply).
Once a ball: it re-arms only after 0.3 s off. Checking it across Auto-move
blinks found two older faults, both fixed: the cue was read from where you
were *before* a pending blink (it lit and buzzed early, then again after the
jump: it now waits while a blink is on its way, `inp.blinking`), and from
the ball's present speed, so a ball that slows at its bounce lit up ~0.45 s
early, went dark and lit again (vs Club ~2 % of balls). Near the cue it now
reads the game's own forecast of the flight, bounce included
(`game.ballFutureBuffered`, ≤ 96 samples a frame, no allocation). Novice,
blink default, real `FadeScreen`, 60 points each: cue → contact median
0.44 s (Beginner) / 0.46 s (Club) against the designed 0.45; 0 double
cues (were 22 / 7); 0 cues that came on in a blink's dark.

Luminance, cue / normal (relative luminance of the displayed pixels):

| | model: lit side (mean) | model: whole disc | model: sun-facing cap | rendered, 6 m, 14 px radius: disc | lit half | ring zone vs background |
|---|---|---|---|---|---|---|
| hard / day | 1.41 | 1.69 | 1.06 | 1.69 | 1.29 | 9.2 |
| clay / day | 1.41 | 1.70 | 1.05 | | | |
| grass / day | 1.40 | 1.69 | 1.06 | | | |
| hard / golden | 1.41 | 1.60 | 1.05 | | | |
| clay / golden | 1.41 | 1.61 | 1.05 | 1.66 | 1.30 | 7.2 |
| grass / golden | 1.41 | 1.60 | 1.05 | | | |
| hard / night | 1.40 | 1.60 | 1.09 | 1.56 | 1.25 | 8.4 |
| clay / night | 1.40 | 1.60 | 1.09 | | | |
| grass / night | 1.40 | 1.59 | 1.09 | | | |

The target of ≥ 1.6× *on the lit side* cannot be met on an SDR display
without dimming the normal ball: the ball is display-referred
(`toneMapped: false`) and its lit side already averages a luminance of
0.68-0.69 (the sun-facing cap 0.9+, clipped in red and green), so 1.45× is
the ceiling there; the cue reaches 1.40-1.41× (mean lit side 0.96, a hair
under white) in the model and 1.25-1.30× in the render (its lit half was
brighter to start with). The whole ball as seen (lit and shaded parts) gets
1.56-1.70×, and the ring adds a bright green line 7-9× its background around
it, which is what carries the cue in peripheral vision. (Model:
`scratchpad/r8/lum.mjs`, three r187's Lambert with each session's sun,
hemisphere and the surface's bounce colour, the ball 6 m in front of the
eyes; render: `tools/shoot.mjs --only cue`, the fake headset's camera
narrowed to 16° on the ball.) The ball does go pale green-white rather than
saturated green when lit: the sun already puts the felt's red near the top.
The words everywhere the player reads them say "when it lights up (green)"
(the lesson, its tips, the landing page's rally line).

**2. The ready step.** Nothing asked which hand holds the racket, and the
lesson's clocks started with the session. Now a first session (and any
session where `settings.handChosen` is false: a v6 install that stored
`hand: 'left'` counts as chosen) starts with "Pull the trigger of the hand
holding your racket" (no racket and no hands are drawn until then,
`presenter.handsHidden`); that trigger sets the hand ("Right hand — got it",
1.5 s), and only then does the lesson start (its first step's clock at 0).
With the eyes under 1.35 m above the floor (smoothed over 0.3 s) it also
asks "Playing seated? Trigger: yes · A / X: no, standing" and sets
`stance`; `FLOOR_CHECK.min` (1.15 m) still lifts a standing player whose
floor is wrong. A returning player who never chose a hand gets the ready
step alone (`lesson: 'none'`), then whatever the session starts with. Hold
A / X still skips it (the hand stays the default, not chosen).

**3. The lesson no longer passes someone who is trying.** Easy's steps time
out (30 s / 35 s) only when there was no toss and no swing (racket head ≥
2.5 m/s relative to the body) in the last 8 s. After 4 misses a step shows
one concrete tip, a different one at each further miss (serve: "Swing up at
the ball while it floats — it waits for you", …; rally: "Swing through when
it lights up — any swing counts", …), and only then does the footer offer
"Hold A / X to skip this step" (the hold works throughout). After 12 misses
it lets you go on. If any step ended without a real success (passed or
skipped), the end card says "Let's practise a few more first": the trigger
and its 12 s time-out start the ball machine on slow forehands; "Hold A / X:
play a match" is the alternative (a walk or turn let through by time, or a
backhand step of forehands, does not count: those were real hits).
Scripted players (`scratchpad/r8/
lessontime.mjs`, with the ready step answered after 1 s and the end card's
trigger after 2 s): the novice, Easy lesson, right / left hand 21.8 / 21.2 s
(ready 2.5, serve 5.6 / 5.1, rally 11.6 / 11.5, done 2.0), all real
successes, ends on the match; with the blink 20.3 s; the novice through the
classic lesson on Easy 43.4 s; RobotHuman, classic on Assisted, 41.1 s. The
tests' caps (40 s a step, 60 s the Easy lesson) hold unchanged.

**4. The coach's "ready for more" on Easy** pointed to Assisted, a cliff (a
novice wins ~3 % there and Auto-move is off). It is now the next opponent
(Beginner → Club → Pro → Legend; in a tournament the next event, as
before); Assisted is suggested only once you have beaten Pro (or Legend) on
Easy (`Coach.noteMatch`, kept across sessions in the coach's save as
`beaten`, forgotten by Reset coach), as "Want more control? Try Assisted: you
place the racket, the game still helps aim".

**5. You serve first** in the first match of a format you have not played
(an ordinary match: `firstServerOnce`, `TennisGame.serveFirstNext`, once; a
tournament match: `firstServer: NEAR` from `TourFlow.startMatch`) and in the
match after the lesson. Without the options the game draws its coin exactly
as before (the fingerprints are untouched).

**6. One OK** (`src/app/okButton.js`): outside the menu and the lesson, the
trigger of either hand takes the primary action of whatever card waits (the
end screen, the ball machine's round, the tournament's panels, the pre-match
card) once it has been up 0.6 s, never with a ball in play; the primary chip
says "Trigger or A / X" (`callout.js OK_KEY`) on a row of its own (the
second action under it: the 46 px tournament type does not fit both on one
row). On Easy a Hawk-Eye challenge now needs A / X held 0.5 s, the press
begun while the offer is open ("CHALLENGE? HOLD A / X"; a light tick on the
press, a firmer one when it is taken); a tap, or a press held over from
skipping, never challenges. The Easy offer is 2.0 s (was 1.5) so a hold can
land: inside the 2.6 s pause after a point; after a close *fault* call it
can hold the second serve up to 0.5 s longer than before. Challenges stay
on by default.

**7. Auto-move blinks by default** (`autoMove: 'autoBlink'`; settings
version 7 moves a stored 'auto', the old default, to it once and shows
"Auto-move now jumps you to the ball with a quick blink — Easier on the
stomach. Prefer gliding? Menu › Auto-move" at the next session start; 'on',
'onBlink', 'off' are kept). A carry's blink starts only with ≥ 0.5 s to the
ball (it is over in 0.19 s), and one whose screen is still dark less than
`blinkIn` + 0.25 s before the forecast contact now moves nothing
(`AUTO_MOVE.blinkClear`). Blink end → the novice's contact, real fade, 60
points: vs Beginner min 1.33 s, p10 1.53, median 1.85, p90 2.15 (n 188); vs
Club min 0.50 s, p10 0.93, median 1.17, p90 1.60 (n 233); none under 0.5 s
(the blink is decided at the opponent's hit). The novice
(`tools/assist-stats.mjs --novice --shell autoMove=…`, 300 points, coach
off, seed 7):

| | contact | in | won | rally | out of reach |
|---|---|---|---|---|---|
| Easy vs Beginner, glide | 94 % | 100 % | 76 % | 8.3 | 75 |
| Easy vs Beginner, **blink** | 92 % | 100 % | 70 % | 8.2 | 39 |
| Easy vs Club, glide | 95 % | 100 % | 34 % | 6.7 | 285 |
| Easy vs Club, **blink** | 94 % | 100 % | 68 % | 10.4 | 7 |

Every variant (`--variants`, 300 points; contact / in / won, blink → glide):
vs Beginner the blink is within the ±4 pp of one seed of the glide except
consistentlyLate 64 vs 71, late200 43 vs 52, lobber 76 vs 81, pusher 53
either way, base 70 vs 76; vs Club it wins 41-72 % where the glide wins
21-39 % (the glide cannot reach ~40 % of the Club's balls: "out of reach",
no carry; the blink covers any distance in 0.19 s). Lowest: late250 29 %
(Beginner) / 39 % (Club), chopperLate 32 / 41, lobberLate 41 / 32.

**8. Storage that throws** (a private window): the lesson used to never
run. `lessonDue` (tutorial.js) now treats it as due and main.js keeps the
lessons finished or skipped this page load in memory, so the first session
of a page load gets it once.

**Emulator** (`XREMU_WAIT_SCALE=5 node tools/xr-emu.mjs --only
prologue,easy`, OK): the driver answers the ready step with the racket
hand's trigger (its off hand's toss trigger held still meanwhile) and the
prologue then answers the pre-match card the same way (a new format with the
opponent serving holds the game until you are ready); hand right, chosen;
the rest of the prologue and the Easy scenario as before (the float lit with
its ring; 10 blinks, 10 arrived, 0 stick cancels; 0 shader links in play).

**Screens** (`scratchpad/shots/r8-first/`): `ready-hand/confirm/seated`
(-xr, -flat), `easy-1-serve-tips` (the second tip and the skip offer),
`easy-3-done-practise`, `blink-notice-xr`, `cue-<court>-<time>-off/on`
(-zoom; the crops `cue-*-zoom-off-vs-on.png`).
