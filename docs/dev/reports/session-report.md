# The Session report (round 5b)

Nobody working on TennisVR has a headset; the owner plays on a real Quest.
The Session report turns what the game counts during a session into a page a
person can read out loud or photograph, plus a 10-character code that carries
the main numbers in one line of a message.

## Where it is

Round 8: the player reads a summary in words ("Your session": points won,
serves in, the longest rally, the fastest serve, balls returned, clean hits, the frame rate
as Smooth / Some stutter / Stutters a lot, and the Try line); the rows
below, the graphics line and the code are its **Details**, what support asks
the owner to read out. Nothing was dropped: the rows, the code and its
decoder are as described here.

- **In the headset:** B / Y (or a stick click) › *Help* › *Your session* ›
  *Details* (as many pages as the rows need at the menu's 42 px type:
  *More* goes on). The code is in the Details' title block.
- **On the landing page:** after a session ends, *Your last session* (under
  the Enter VR button) shows the summary and the advice, and *Details for
  support* (folded) the same rows, the graphics line and the code; it is
  kept in `localStorage['tennisvr.lastReport']`, so it is still there after a
  reload. A start-up that failed (`tennisvr.bootError`) or an Enter VR the
  browser refused adds a START or ENTER VR line there.

## The page

Seven rows, one line of advice, *Back*; the title block says
`Code XXXX-XXXX-XX · 12 min · points 14–9`. With the brief's example numbers:

```
SERVE  12 tosses (trigger 9, grip 3) · hit 10 · unhit 2 · blocked 4 (grip held)
RETURNS  hit 31 of 40 · missed: no swing 1, slow 1, early 2, late 5 (90 ms), far 0
AUTO-MOVE  38 carries · arrived 95 % · 1.4 m · brakes 2 · stick 0
PADS  L touch-plus · R touch-plus · rest .02/.00 · lost 3
FRAMES  72 Hz · late 1 % · EYES 1.62 m
RACKET  24° up when ready · grip/ray 38°
ERRORS  none
Try: Swing earlier: as the ball turns green.
```

| Row | From (`src/game/diag.js` keys) |
| --- | --- |
| SERVE | tosses = `toss.trigger` + `toss.grip` + `toss.racketHand` ("other hand"), `serve.hit`, `toss.unhit`, `toss.blocked` and its reason `toss.blockedWhy` |
| RETURNS | hit = the `contact.*` counts (zone, block, touch, early, late; `contact.carried` counts on top of one of them); missed by kind `miss.noSwing` / `slow` / `backward` (shown only when > 0) / `early` / `late` / `far`, with the medians of `miss.lateMs` / `miss.earlyMs` |
| AUTO-MOVE | `automove.carries`, arrived % (`automove.arrived` / carries), the median carry (`automove.metres`), `automove.brakes`, `automove.stickCancel` |
| PADS | `pad.left.profile` / `pad.right.profile` (inputSource.profiles[0], "meta-quest-" dropped), `pad.left.rest` / `pad.right.rest` (where the analog triggers rest), `track.regains` (tracking lost and back), `pad.hands` (bare-hand sources seen) |
| FRAMES | `frame.hz` (frames / time, overlays excluded), `frame.late` (% of frames longer than 1.5x the headset's frame budget), `body.eye` (mean eye height above the local floor) and `body.floorFix` (the spawn's floor correction) |
| RACKET | the median of `racket.angle` (the racket shaft's angle above level while you wait between points) and of `racket.rayDeg` (the angle between the racket hand's grip and pointer rays: how the controller sits in the hand) |
| ERRORS | `err.count` and the last error's first ~60 characters (`err.last`) |

Under the rows, in the Details and on the landing page (polish pass 2), two
lines for the frame rate, e.g.

```
GRAPHICS  72 Hz · 71 fps · 98 % on time · worst 1 % 28 ms · longest 41 ms · Balanced · view 100 % · GPU-limited
LAYER  XRProjectionLayer 3696x1936 · MSAA 4 on tile · fov 1
```

GRAPHICS (`graphicsText`, from `SessionStats.frameFacts`): the display's rate,
the average, the share of frames on time, the worst 1 %, the longest gap; the
tier the session started at, then what changed and when (`then view 90 % (3:12),
Performance (4:40)`), or the part of the eye buffer drawn when nothing did; and
`keeps up` (under 1 % late), or whether the late frames were the CPU's or the GPU's, or `not
pixel-limited` (perf pass 3: the governor drew 64 % of the pixels and as many frames were late, so the
fill rate was not the limit). `light path` / `full scene` in the changes: the cheaper court, front rows and
far-player rate went on or off (docs/dev/reports/perf.md "Perf pass 3"). LAYER: what
the browser built, with `no view scaling` when it ignores the request
(docs/dev/reports/perf.md "Viewport scaling"). `draw-limited` (perf pass 8): the
fewest draws were tried and helped. The code carries the tier at the end, this verdict, the most of the
light path and the smallest view since perf pass 8.

The other worker's hit / serve / Auto-move code feeds the toss, contact,
miss, swing, snap, Auto-move, tracking and rest keys; main.js feeds the
rest through `src/app/sessionStats.js` (plain fields every frame, written
into the diagnostics only when the report is built).

**What to try** (one line, `whatToTry`): an error first; with fewer than
three tosses and balls, "play a few points"; a toss blocked at least 3 times
and as often as served → let go of the grip; 3+ unhit floating tosses, as
many as hit → swing at the green ball; 3 % or more late frames (10 % until
perf pass 4; the governor answers from about 3 % too) → Graphics › Performance; misses at least 20 % of the balls (3 or more) → the advice for
the commonest miss (late: "swing earlier", early: "wait a moment", no swing,
slow, backward, far); 3+ stick cancels over 30 % of the carries → leave the
stick; 10+ tracking losses → keep the controllers in view; otherwise "looking
good".

**Cost.** Nothing while the menu is closed: SessionStats keeps numbers in
fields (0 B a frame, tested), the report is built when the page opens and
then re-checked at most every 0.5 s (`REPORT_EVERY`) while it is open, and
repainted (one 1024 x 1024 menu upload) only if a number changed. Its rows
are the menu's ordinary 34 px text rows (~1.0 deg caps at 1.2 m); the page
keeps to 12 lines so the Back row stays >= 84 px (tested with the long
numbers and an error).

## The code

10 characters of Crockford base 32 (`0-9 A-Z` without I, L, O, U; typed in
lower case, without the dash, or with O for 0 and I / L for 1 it still
decodes), shown `XXXX-XXXX-XX`: 50 bits, most significant first.
Version 1 (before perf pass 8) had the first 8 characters only; the decoder reads both.

| Bits | Field | Encoding |
| --- | --- | --- |
| 2 | version | 2 |
| 4 | serve hit % | round(15 x hit / tosses) (0 with no tosses) |
| 3 | tosses | log-2 bucket: 0, 1, 2-3, 4-7, 8-15, 16-31, 32-63, 64+ |
| 4 | returns hit % | round(15 x contacts / (contacts + misses)) |
| 3 | return balls | log-2 bucket of contacts + misses |
| 3 | main miss | 0 none, 1 no swing, 2 slow, 3 backward, 4 early, 5 late, 6 far, 7 toss blocked (grip held: 3+, at least as many as hit and as the misses) |
| 2 | its timing | the median of the main miss's ms (late or early): < 75, 75-150, 150-250, 250+ ms |
| 3 | Auto-move arrived % | round(7 x arrived / carries) |
| 2 | carries | 0, 1-9, 10-49, 50+ |
| 2 | frame rate | < 60, 60-76, 77-89, 90+ Hz |
| 3 | late frames | 0, < 1, 1-2, 2-5, 5-10, 10-20, 20-40, 40+ % |
| 2 | errors | 0, 1, 2-9, 10+ |
| 3 | tracking lost | log-2 bucket of `track.regains` |
| 4 | points won % | round(15 x won / (won + lost)) |
| 2 | tier at the end | 0 unknown, 1 Quality, 2 Balanced, 3 Performance |
| 3 | what limited it | 0 unknown, 1 nothing (under 1 % late), 2 GPU, 3 CPU, 4 not the pixels, 5 the draws |
| 3 | light path | its highest level of the session (0-4) |
| 2 | smallest view | 100, 90, 80 %, under 80 % |

Percentages are coarse (4 bits: steps of 6.7 %; 3 bits: 14 %), enough to tell
"misses most returns, mostly late" from "hits almost everything".

**Decoder:** `node tools/decode-report.mjs ESKA-Z519` (a code of version 1; version 2 adds four lines):

```
ESKA-Z519
  version                1
  serve hit / tosses     87 % of 8-15 tosses
  returns hit            80 % of 32-63 balls
  main miss              late
  its timing (median)    75-150 ms
  Auto-move arrived      100 % of 10-49 carries
  frame rate             60-76 Hz
  late frames            1-2 %
  errors                 0
  tracking lost          2-3
  points won             60 %
```

Tests: `test/sessionReport.test.js` (rows, advice, the code's round trip, the
page's layout, its refresh rule), `test/sessionFlow.test.js` (SessionStats,
0 B a frame).
