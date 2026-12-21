# The coach and the practice drills (round 6)

**Why.** The owner plays on a real Quest and still found the game too hard;
nobody developing it has a headset. Easy (round 5) is tuned against scripted
clumsy players, but a real person differs from them in ways we cannot
measure. So the game now **adapts to whoever is playing** (the coach), and
offers a **relaxed way to practise** (the ball machine, and targets in Serve
practice). Nothing here has been tried on a headset.

## Part 1: the coach (`src/game/coach.js`)

Setting `coach`: `'on'` (the default) or `'off'`; the pause menu's *Help &
report* page has **Coach** and **Reset coach** (press twice to confirm), the
landing page a Coach select under Play style. It works on **Easy and
Assisted only**, for a person playing: never on Light or Simulation, never in
AI vs AI. `TennisGame` without settings has it off, and then it touches
nothing: every fingerprint in `test/assist.test.js` (and a seeded Easy run
with `coach: 'off'` against one without the setting) hashes as before.

It is pure logic (no DOM, no three.js, no clock, no randomness): everything
moves on game events, so a seeded run with it on repeats exactly.

### Its rules and bounds, as built (`COACH`)

| | What it watches | What it moves | Bounds |
| --- | --- | --- | --- |
| **Timing** | every swing at an opponent's ball: the signed error between the swing's fastest moment and the ball crossing your hitting plane (`easyHit.js` `TimingProbe`, below) | Easy's hit-window centre moves toward the **median of the last 12** errors, less a 50 ms dead band; the "swing now" green cue moves by the same amount (a late player sees it earlier). On Assisted its contact-time window stretches toward the bias (`lookBack` / `lookAhead`, `maxJump`) | at most **±150 ms**, at most **40 ms a swing**; nothing before 4 swings (then the saved bias) |
| **Zone** | contact rate over the **last 20** opponent balls you could play (returned or not; balls you let go out don't count) | under **75 %**: the zone's radii (head, hand, arm) and its timing window grow a **5 % step every 2 balls**; over **92 % for 20 balls in a row**: one step back | **1.0× to 1.35×** the Play style's; never below it. (Assisted: the sweep's bigger ball and near-miss band) |
| **Pace** | the same contact rate, Auto-move's arrived rate (only while contact also suffers: a player who walks with the stick leaves carries "late" and hits everything), and a timing bias the shift cannot take up | Easy vs the **Beginner** only: its rally feeds and its Easy serve × k | **0.8 to 1.0**, 0.02 a ball; k = 1 − 0.2 × the worst of (0.9 − rate) / 0.3 and (|bias| − 0.1) / 0.15 |
| **Serve** | your floating tosses left unhit | 2 in a row: the next float 25 % slower and held 10 cm lower before it drops; 4: again | 2 levels; a hit resets it |
| **Suggest** | the last 30 points: won, and contact over them | after a game, once a session each, an instruction card (`callout.js paintInstruction`): won ≥ 70 % with contact ≥ 90 % → "You're ready for more: Menu › Play style › Assisted" (on Assisted: "Menu › Next opponent › Club"…); won < 20 % with contact < 60 % on a harder style → "Want more help? Try: Menu › Play style › Easy" | never automatic |

**Why a dead band and a median.** An unbiased novice (150 ms scatter, one
swing in ten 300 ms off) has a median of 12 that wanders ±50-100 ms; without
the dead band its window wandered with it. With it, the standard novice's
shift stays within ±15 ms at the end of every seed, RobotHuman's and the
sloppy player's at exactly 0.

**The timing probe** (`TimingProbe`, numbers only, 0 B a frame). A first
version took the racket head's closest pass by the ball's path: useless,
because a head running toward the net along the path meets it at *some* time
offset wherever it is, and because Easy's zone catches a late swing at the
*start* of its forward motion (the ball is then where the head will be). The
built one: the ball's moment is when it crosses your hitting plane (0.32 m in
front of your head; met earlier, when it would have, from its speed at the
contact); the swing's moment is the middle of its fastest part (frames within
85 % of the peak speed *toward the net*, relative to your body, 0.5 s before
to 0.45 s after the ball's moment), followed 0.35 s past a contact. Against
the novices' scripted timing: measured − scripted **−0.03 ± 0.04 s**
(late250: −0.034 ± 0.043; early250: −0.023 ± 0.029; tiny: −0.032 ± 0.064).

**How a late swing still connects.** Easy's window searches the ball's past
(a late swing) and future (an early one) round its centre; with the centre
moved by c, a late contact may take the ball up to `late + min(|c| × v, 1.0 m)`
past your body and the drawn ball may ease up to `snap + min(|c| × v, 0.4 m)`
onto the strings (v the ball's speed; `easyHit.js` `COACH_REACH`, round 6
review: it was `|c| × v` unbounded, ~2 m for a 250 ms-late player, then 1.0 m
for both). Nothing changes when c = 0 (the loop and the bounds are identical:
the fingerprints prove it). The late player's main help is the earlier cue
and the slower feed.

### Persistence

Per Play style `{bias, widen}` in `localStorage['tennisvr.coach']`
(`{v: 1, styles: {easy, full}}`, `settings.js` `loadJSON` / `saveJSON`),
saved at the end of each headset session and on Reset coach, clamped on load
(junk or another version: neutral), and **30 % of the way back to neutral**
each new session (restore). The suggestion flags are per session only.

### Transparency

`diag`: `coach.shiftMs`, `coach.zone`, `coach.pace`, `coach.serve` (set),
`coach.suggest` (count). The Session report has one more row:

```
COACH  60 ms late · zone 1.2× · pace 0.9×
```

(The brief's example had the word "timing" in front: at the page's 34 px
that does not fit one line for the longest value, "150 ms early · zone
1.35× · pace 0.8×", so the word went. "COACH  off, or not needed yet" when it
never worked.) The page keeps its row-size tests green: its text rows are
now `dense` (4 px padding, 2 px apart, the same 34 px type), which frees the
58 px the extra line costs; Back stays ≥ 84 px with the heaviest numbers. The
report **code** has no spare bits (its 14 fields use all 40), so it is
unchanged.

### Measured

`node tools/assist-stats.mjs --coach --points 150 --seeds 7,11,3,5`: the
NoviceHuman variants on Easy vs the Beginner, coach off vs on, 4 seeds × 150
points a cell; contact = swings at balls it went for that touched the ball,
by the order of those balls (balls 1-10 of each seed, …). New variants
(`test/helpers/sloppyHuman.js` `NOVICE_VARIANTS`): `late200` / `early200` /
`late250` / `early250` (a timing bias outside Easy's fixed ±150 ms window,
half the scatter round it), `tiny` (45 cm contact error), `slowReact` (reads
the ball only after its bounce + 0.25 s; a swing it has no time for starts
late).

| Variant | coach | contact 1-10 | 11-20 | **21-40** | 41+ | all | **won** | rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base | off | 95 % | 95 % | 96 % | 93 % | 93 % | 72 % | 7.92 |
| base | **on** | 95 % | 98 % | **98 %** | 95 % | 95 % | **79 %** | 7.59 |
| late200 | off | 90 % | 88 % | 85 % | 83 % | 83 % | 49 % | 6.27 |
| late200 | **on** | 93 % | 93 % | **91 %** | 89 % | 89 % | **63 %** | 6.97 |
| early200 | off | 100 % | 93 % | 98 % | 95 % | 95 % | 77 % | 9.06 |
| early200 | **on** | 100 % | 100 % | **99 %** | 97 % | 97 % | **84 %** | 8.55 |
| late250 | off | 80 % | 68 % | 83 % | 77 % | 77 % | 32 % | 5.70 |
| late250 | **on** | 85 % | 95 % | **88 %** | 90 % | 90 % | **56 %** | 7.25 |
| early250 | off | 100 % | 93 % | 91 % | 93 % | 93 % | 72 % | 8.77 |
| early250 | **on** | 98 % | 100 % | **99 %** | 97 % | 97 % | **82 %** | 8.40 |
| tiny | off | 93 % | 90 % | 86 % | 87 % | 87 % | 63 % | 6.33 |
| tiny | **on** | 93 % | 93 % | **93 %** | 90 % | 90 % | **66 %** | 6.60 |
| slowReact | off | 95 % | 88 % | 91 % | 92 % | 92 % | 72 % | 7.72 |
| slowReact | **on** | 93 % | 95 % | **94 %** | 93 % | 93 % | **75 %** | 7.83 |

**Targets** (coach on): every variant ≥ 88 % contact by balls 21-40 ✓
(88-99 %; late250 is exactly at the line, 88 %), ≥ 55 % won vs Beginner ✓
(56-84 %; late250 56 %); the standard novice no worse than round 5's 94 % / 70 %
✓ (95 % / 79 %). The biggest gains are the late players (late250 won 32 → 56 %,
late200 49 → 63 %); early players were already mostly caught by Easy's
early-swing wait. `slowReact` barely needs it (it is late only when it has
no time; its median stays near 0, and the coach correctly does nothing).

**The baseline moved under me.** Another worker was changing the CPU
(src/ai) during this round; the "off" rows are this tree's, measured in the
same run as the "on" rows (the comparison is fair), but the base novice's
"off" numbers moved between 93 / 67 % and 95 / 76 % across my runs as their
changes landed. The off-vs-on difference held in every run.

**Settles, never oscillates** (`--trace`: shift ms / zone / pace every 10
balls; seed 7, 300 points):

```
late250  10:+142/1.00/0.90 20:+131/1.00/0.89 30:+116/1.00/0.91 40:+150/1.00/0.87 50:+150/1.00/0.80 60:+148/1.00/0.87 70:+150/1.10/0.88 ... 120:+150/1.10/0.81
tiny     10:+0/1.00/1.00   20:+0/1.00/1.00   30:-55/1.00/0.99  40:+0/1.00/1.00   50:-80/1.00/0.98  60:-16/1.00/1.00  70:-19/1.00/1.00 ... 120:+0/1.10/0.97
robot    every 10 balls: +0 / 1.00 / 1.00
```

The shift goes near its bound within ~8 swings and stays there (late250:
116-150 ms as the median of the last 12 moves); for an unbiased but very
scattered player (tiny) the median still wanders past the dead band now and
then (−80 to +19 ms), small next to the ±150 ms window. The zone steps out
only while contact is under 75 % and steps back one step per 20 good balls
(late250 across seeds: 1.05-1.35, then back toward 1.0); pace drifts by
≤ 0.02 a ball. There is no feedback loop in the timing: the probe measures
the swing itself, not the window's result, so moving the window cannot move
the estimate.

**On Assisted** (`--cells full:rookie`, 2 seeds × 150 points) the same
novice touches 22 → 33 % of what it swings at (the coach takes the sweep to
its 1.35× bound) and wins 4 → 6 %; late250 15 → 24 %, 3 → 4 %. Without
Auto-move that player cannot get to the ball, which no contact help fixes:
there the coach's useful act is the suggestion after a game ("Want more
help? Try: Menu › Play style › Easy": under 20 % won with contact under
60 %). (Pace is Easy-against-the-Beginner only; the report shows the pace
the feed really has.)

**A competent player is never made worse** (`--robot-check`, 2 seeds × 150
points): RobotHuman 100 % contact, 100 % won, rally 12.51 with the coach off
and on (identical: shift 0, zone 1.0, pace 1.0 at every 10 balls); the sloppy
human 100 % / 100 % / 5.41, identical too. On Assisted (`--cells full:rookie`)
RobotHuman is identical as well; the sloppy human 95 → 96 % contact, 75 → 77 %
won.

## Part 2: the practice drills (`src/game/drill.js`)

### The ball machine (mode `'drill'`)

- **The machine** (`src/world/ballMachine.js`): a squat navy feeder on two
  wheels at the far baseline's centre, facing you, with a grey hopper heaped
  with yellow balls, a launch head with its barrel and a green "on" lamp, a
  push handle. One merged, vertex-coloured Lambert mesh: **1 draw call**,
  ~3.3k triangles. The CPU player is hidden during a drill (−4 draw calls)
  and stands aside, off the court; it is not updated.
- **Feeds**: a ball every 5.0 / 4.0 / 3.2 s (Slow / Medium / Fast), never
  sooner than 0.8 s after the last was decided (one ball in play), at 0.85 /
  1.0 / 1.18× each pattern's pace, each solved through the real flight
  model from the machine's mouth: **Forehands, Backhands, Alternating,
  Random** (17 m/s, 1100 rpm, bouncing 8.2 m from the net 1.6 m to that
  side; Random jitters side and depth), **Approach + volley** (a short ball
  at 13 m/s, then one past you at chest height to volley), **Lobs to smash**
  (4.2 m clearance). Every pattern's feeds land in your court (tested).
- **No score pressure, no faults**: a ball you miss, net or hit out costs
  nothing but the streak.

### Targets and scoring

Three zones on the far court, placed by the side you hit from (the feed's):
**deep cross**, **deep line** (the back of the court either side of the
centre, from the baseline to just past the service line) and **short angle**
(cross, short, toward the sideline). One is lit at a time, changing every 3
balls; the others are faint outlines. Your return's first bounce:

| | points |
| --- | --- |
| in the lit zone | 10 × the streak multiplier: 1, 1, 2, 2, 3, 3, then 4 (consecutive zone hits) |
| in the court elsewhere | 2 (the streak starts again) |
| out, in the net, no return | 0 (the streak starts again) |

A hit flashes the zone, throws a burst of gold sparks from the bounce and
plays a chime a step higher per multiplier (`audio.js` `target`: four bright
arpeggios rendered with the rest of the bank at load, played as any one-shot
is: a buffer source and a gain; nothing synthesised in play). A **round** is
20 balls; then a summary card (score, targets, in court %, best streak, average
pace, personal best; "A / X another round · B / Y › Match › Pattern"). Personal bests
are per pattern, in `localStorage['tennisvr.drillBest']`.

**Where you see it**: the big scoreboard's two rows say `SCORE 120 ×2` and
`STREAK 4 · BEST 240`, its strip `Target: deep cross` and `BALL 7/20` (the
board's ordinary names / info / sub: its uploads stay the perf worker's
between-points schedule); the **counter** (`src/ui/drillCounter.js`; the
review fixes below: bigger, with the target's name) stands beside the court
right of the net post, turned to the drill's spot: in view whenever you look
at the far court, never in the ball's path. Its text is
glyph quads from one atlas painted once at load; a new score is a uniform
write (no repaint, no upload).

**Easy in a drill.** The Easy hit rules and Auto-move as in a match; the
direction is the swing's. Easy's depth comes from the swing's speed, over
2-4 m inside the baseline in a match, which put the short angle out of reach
of any swing; in a drill it spans **6.2-1.8 m for 3-16 m/s**
(`EASY_DRILL_AIM`): a gentle swing lands short, a full one deep. Pace and
direction are untouched, and nothing changes in a match.

**Aiming matters** (`test/drill.test.js`; 3 rounds of 20, seed 7, Medium):

| Player, Easy | Forehands | Backhands | Alternating | Random | Approach + volley | Lobs |
| --- | --- | --- | --- | --- | --- | --- |
| RobotHuman aiming its swing at the lit zone | 97 % | 100 % | 97 % | 95 % | 98 % | 97 % |
| the novice, swinging anywhere | 20 % | 27 % | 25 % | 18 % | 27 % | 25 % |

RobotHuman aims as a player who has learnt Easy would (`test/helpers/drillAim.js`):
its swing's path at the zone, gently for the short one, briskly for a deep
one, and it corrects from where its last ball for that zone landed (a swing
path at contact lags its plan: open-loop it scored 63 %). The novice, not
aiming, scores 18-27 %: a bit under the 1/3 of pure chance, because its soft
swings land short and toward the middle. On Simulation the robot's own
physical aim scores 100 %; on Assisted 97 %. (The novice cannot play a drill
on Assisted: without Auto-move it reaches none of the balls, as in a match.)

### Serve practice targets

Serve practice gets **wide / body / T** in the box you serve to (the back
3.4 m of the box in three strips), the same scoring (a fault: nothing, the
streak starts again), lit in turn every 3 serves; the side board's strip
says `In 7/9 (78 %) · Target T · 40 pts`.

### Where to start it

- Pause menu › **Match**: Mode gains *Ball machine*; with it the page is
  *Mode · Pattern · Speed · Surface · Restart practice · Back* (6 rows, all
  ≥ 84 px), the opponent, match length, toss and challenge rows (meaningless
  for a drill) give way.
- The landing page: Mode *Ball machine*, *Ball machine pattern*, *Ball
  machine speed*, and a line on what it is.
- The end of the warm-up: its last card says "Trigger: play a match" and
  "Hold A / X: ball machine practice"; holding A / X there (the lesson's
  skip gesture, begun after the card has been up 1 s) starts the drill
  instead of the match, for that session.

## Costs

- **Draw calls**: in a match +0 (the drill's three meshes are hidden: not
  drawn). In a drill: machine 1, targets-and-sparks 1, counter 1, minus the
  hidden CPU player's 4: **−1** at most. `tools/shoot.mjs` `drill` measures
  it on one frame, the drill's views on and then off with the CPU player
  shown: 16 and 16 draw calls, **+0** (that frame's camera culls part of
  it). In Serve practice: +2 (targets, counter).
- **Nothing compiled or uploaded in play**: two new ShaderMaterials (targets,
  counter) and one Lambert (the machine), all built at load and in
  `presenter.drillObjects`, which `main.js` `warmGPU()` shows for the
  compile and the buffer upload like the hidden hands. A new layout, a lit
  zone, a hit, a burst or a score is uniform writes.
- **Allocation**: TimingProbe 0 B a frame; the coach's notes 16 B a ball
  (the timing error crossing a call); the counter's and the targets'
  per-frame work 0 B (the clock rides in a Vector2's x: a `{value}` uniform
  field is tagged, so a double written there allocates); a new zone layout
  ~160 B once a ball. Tested in `test/coach.test.js` and `test/drill.test.js`.

## Files

New: `src/game/coach.js`, `src/game/drill.js`, `src/world/ballMachine.js`,
`src/world/drillTargets.js`, `src/ui/drillCounter.js`, `test/coach.test.js`
(12), `test/drill.test.js` (8), `test/helpers/drillAim.js`, this report.
Changed: `src/game/easyHit.js` (the window's centre, `TimingProbe`),
`src/game/game.js` (the coach's wiring, mode `'drill'`, Serve practice
targets), `src/game/humanShell.js` (Auto-move's arrived totals in the input),
`src/game/robotHuman.js` (`aimAt` / `shapeSwing` hooks), `src/game/presenter.js`
(the cue's shift, the drill's views, card and chime), `src/ai/aiPlayer.js` +
`src/ai/shotMaker.js` (the feed-pace hook: `setFeedPace`, × `s.feedPace`;
× 1 is exactly the old ball), `src/audio/audio.js` (the chime),
`src/ui/settings.js` (`coach`, `drillPattern`, `drillSpeed`, mode
`'drill'`, `loadJSON` / `saveJSON`), `src/ui/pauseMenu.js`,
`src/ui/sessionReport.js`, `src/ui/vrMenu.js` (dense text rows),
`src/ui/tutorial.js` (the end card's other way on), `src/main.js` (wiring,
warmGPU list, persistence), `index.html`, `test/helpers/sloppyHuman.js`,
`test/helpers/assistStats.js`, `tools/assist-stats.mjs` (`--coach`,
`--robot-check`, `--seeds`, `--trace`, `--misses`), `tools/shoot.mjs`
(`drill`), and the expectations in `test/settings.test.js`,
`test/vr.test.js`, `test/sessionReport.test.js`, `test/venueCrowd.test.js`.

## Round 6 review fixes

Two reviewers read this round; what they found, fixed (tests:
`test/round6Fixes.test.js`, one per item, each failing on the reviewed tree):

- **The snap** (above): the coach adds at most 0.4 m to the drawn ball's
  ease (1.0 m to how far past you a late swing may take it). The Easy flash
  and the hit's sound are placed **at the strings** (the event's snap
  vector), not where the ball was. The drawn ball's ease (presenter `SNAP`)
  now lasts 0.12 s for a snap up to 0.4 m, 0.15 s more per metre beyond, at
  least 2.86 × the snap along the ball's way out / its speed, at most 0.4 s;
  the offset decays as (1 − t/T)², so the ball leaves the strings at ≥ 30 %
  of its speed and speeds up onto its path; it is never drawn behind the
  strings or moving back (it was: 0.12 s for any snap sent a 1.2 m snap ball
  ~20 cm behind the racket first). At 72 Hz and 18 m/s, a 0.3 m snap: the
  ball 13 cm past the strings on the hit frame, then 31, 50, 70, 91, 113,
  135, 159, 183 cm (on its path from the 8th frame, 0.12 s); a 1.2 m snap:
  13, 24, 36, 49, 63, 78, 94, 110, 127 … 318 cm (on its path from the 17th
  frame, 0.24 s), each frame further than the last.
- **The coach**: a restart clears its point tally and the timing probe; only
  a match's balls count toward the points the suggestions read (a drill's
  still teach the zone and pace); a restored or switched style starts at
  the bias less the dead band, as a session would; **Reset coach** shows
  "Coach reset: it starts fresh" and puts the feed back to its pace at once
  (`game.resetCoach()`); "ready for more" mid-match points to **Menu › Match
  › Opponent › Club** (Next opponent only once the match is over).
- **The ball machine**:
  - the warm-up's end card says both ways on in big type (44 px on the
    panel: 1.24° caps at 1.9 m): **"Trigger: play a match"** above the rule,
    **"Hold A / X: ball machine practice"** under it, where the hold bar
    fills; a hold begun in the card's first second is ignored (let go
    first); the ball machine chosen there is **this session's mode**, the
    saved one stays yours (`src/app/sessionChoices.js` `SessionMode`);
  - every ball says how it went, as a caption the size of a line call:
    **+10 / +20 "TARGET ×2"** (with the sparks and chime), **IN +2**,
    **OUT** (and a soft falling third, `audio.drillOut`, 0.3 on the UI bus:
    under an umpire's beep), **NET**, **MISS**;
  - the **counter** is a courtside board right of the net post (centre
    7.6, 1.3, 2.4; 3.3 × 1.5 m, outside every line of sight to the court):
    `SCORE 120 ×2` / `BALL 7/20 ★400` / the lit target's name (`DEEP
    CROSS`), the numbers 1.29° from the drill's spot (12.97 m), the name
    1.20°, the small words 0.78°; still one draw, the atlas painted once;
  - the first round of a session shows **"Hit into the lit zone · B / Y for
    the menu"** (the instruction style) while the machine waits (its first
    ball now 3 s after you are in place); after a round the card's footer
    says **"A / X another round · B / Y › Match › Pattern"**, and once it has
    gone (60 s) the counter shows **A/X: AGAIN**, the side board's strip
    **A / X: ANOTHER ROUND** (its width has no room for the menu's path) and
    a quiet instruction **"A / X: another round · Pattern or speed:
    Menu › Match"** stays until you choose; the summary's "Hit %" is **In
    court**;
  - the counter redraws when the serves grow (its key had no denominator);
    Serve practice shows no ball-machine best; the warm-up's serve step
    shows no targets, counter or "Target" (`game.setPracticeTargets`);
  - from Serve practice the machine starts with its own targets and names;
  - the volley feed stays 0.4 m inside the singles sidelines; a fed ball you
    never touched that lands out or in the net is **void** (no score, the
    streak stands, another is fed in its place);
  - **Approach + volley from the baseline**: the ball to volley comes only
    once your head is within 7 m of the net (about the service line); from
    further back the machine feeds another approach ball and the game says
    **"Move up to the net · Then volley the next ball before it bounces"**;
  - a re-centre (A / X) between balls holds the machine until 1 s after the
    teleport (it could fire during the fade);
  - personal bests are written only from a real headset session.
- **The opponent**: a net cord (the apology) is a ball that clipped the tape,
  went over and won its hitter the point (one that dropped back, or a second
  serve that clipped and landed out, gets its own reaction: the double
  fault's); on Easy and Assisted a point you lost by your own error (out,
  net, double fault, a failed return, a ball you swung at and missed) gets
  no show from the CPU unless the rally was long; the receiver goes still as
  soon as your Easy / Assisted toss is in the air (Light and Simulation: as
  before; AI vs AI and the pinned fingerprints unchanged); the Beginner's
  first two rally balls to a person it feeds (the rally's shots 2-5) mis-hit
  off the frame × 0.4 (`FEEDING.calm`): its errors there were 6.1 % of those
  balls against the standard novice (3.8 % of them frame hits), now 3.6 %.
- **Sound**: what a rally needs (`audio.js` `ESSENTIAL`: racket, bounces,
  net, wall, the umpire's cues, the chimes, the room; ~0.3 s on a desktop)
  is synthesised first and before the Enter VR button exists (`main.js`, a
  boot step); `tools/xr-emu.mjs`'s serve checks every essential bank exists at
  the first toss and none was asked for missing during the point. That
  check found a real loss: on an AudioContext at 44.1 kHz (the emulator's;
  a device's may be) the 48 kHz stadium IR threw in the ConvolverNode and
  every bank converted after it stayed silent; `audio.js` `_setRoom` now
  resamples the IR to the context's rate and one failing bank no longer
  stops the others.

**The coach table after the snap bound** (`--coach base,late200,late250,early200,early250 --points 150 --seeds 7,11,3,5`, coach off → on, contact 21-40 / won):

| Variant | reach 1.0 m (before) | snap 0.4 m (now) |
| --- | --- | --- |
| base | 89 → 91 % / 72 → 75 % | 89 → 91 % / 72 → 74 % |
| late200 | 89 → 86 % / 50 → 62 % | 89 → 88 % / 50 → 58 % |
| late250 | 83 → 88 % / 32 → 56 % | 83 → 81 % / 32 → 55 % |
| early200 | 94 → 96 % / 72 → 84 % | 94 → 96 % / 72 → 84 % |
| early250 | 100 → 96 % / 69 → 79 % | 100 → 94 % / 69 → 79 % |

(all balls: late250 77 → 90 %, late200 84 → 90 %.) The late players keep
most of the gain: late250 wins 55 % (was 56), late200 58 % (was 62).

## What is weakest

1. **The late snap.** For a 250 ms-late player the drawn ball may still
   ease up to 1.6 m onto the strings (Easy's own 1.2 m plus the coach's 0.4),
   now slowly enough that it never flies back. Nobody has seen whether that
   reads as a hit. If it looks wrong, lower `COACH_REACH.snap` or
   `COACH.maxShift` (the cue, zone and pace still help).
2. **The probe's model of a swing.** It reads a swing's moment as the middle
   of its fastest part toward the net. That fits the scripted arcs within
   ~30 ms; a real person's push, chop or a swing that peaks sideways may read
   differently. The Session report's COACH row is there to tell.
3. **Late250 is at the line** (88 % / 56 %): the bound of ±150 ms is the
   brief's; a 250 ms-late player is still late by 100 ms after it.
4. **The novice is not quite 1/3 on the targets** (18-27 %): zones the
   novice hits by chance at 1/3 would have to be so big that aiming hardly
   mattered.
5. **The drill's Easy depth** is a deliberate departure from Easy's match
   aim (6.2-1.8 m deep instead of 4-2 m): the short angle needs it. Whether
   a gentle swing landing short feels natural is for the owner.

## Round 7 (docs/dev/reports/easy-mode.md, "Round 7: contact feel")

- **The timing probe and other swing shapes** (weakest point 2 above): each
  frame keeps the round-6 forward speed and the full speed (when at least 20 %
  of it is toward the net); a swing is a drive when 60 % of its speed at the
  full speed's peak is toward the net, and then reads exactly as before;
  otherwise its full speed's fastest part is its moment. A sideways chopper
  read −109 ± 175 ms (median ± sd), now −48 ± 102; a 200 ms-late chopper's
  window moved 19 ms, now 55-80 ms; the drivers (late200: −25 ± 34 ms, shift
  127 ms) are unchanged. New novice variants `chopper`, `lobber`,
  `chopperLate`, `lobberLate`.
- **Approach + volley with Auto-move**: after your approach shot you are
  carried up to 4.8 m from the net and held there for the ball to volley (it
  was never fed: Auto-move took the player back each time).
- **The first-ball instruction** comes back after the menu if the menu cut it
  short.
