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
