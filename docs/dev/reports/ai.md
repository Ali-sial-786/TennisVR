# AI-BRAIN worker report (src/ai/*)

`node --test test/aiPlayer.test.js test/aiMatch.test.js test/aiBehaviour.test.js`: **33/33 pass, about 20 s per file (they run in parallel)**. The AI is pure logic: it imports cleanly in Node, has no DOM and is deterministic for a given injected `rng`. Read the file headers for detail.

## Files
- `src/ai/aiPlayer.js`: the `AIPlayer` class. It runs the state machine and the stroke timeline and writes the pose. It also handles the hit/toss Actions, serve, receive, feed and point-over.
- `src/ai/profiles.js`: `PROFILES` (frozen), `resolveProfile(skill, surface)`, `SURFACE_STYLE`, `COOPERATIVE`, `SKILLS`, `surfaceId`. Every tunable is in this table.
- `src/ai/intercept.js`: `planIntercept` (choice of contact time, stroke and feet), `judgeLanding` (in/out), `strokeYaw`, `heightNorm`, `makePlan`.
- `src/ai/shotMaker.js`: `chooseIntent` (shot selection), `solveIntent` (solver plus fallbacks), `executeShot` (execution error), `mishit`, `pressureOf`, `qualityOf`, `chooseServe`/`solveServe`, `coopIntent` (cooperative strike zone), `safeShot`.
- `src/ai/movement.js`:
  - `timeToReach(pos, vel, target, {maxSpeed, accel, decel}, stop)`
  - `arrivalSpeed(d, T, v0, accel, decel, maxSpeed)`: the least speed the feet can still have on reaching a spot `d` m away in `T` s (0 = it can stop there). The planner costs hitting on the run with it.
  - `steer(state, req)` with `makeSteer()`: an arrive controller with hard limits. When it cannot stop in time it runs flat out and then brakes as late as possible, so it passes the spot at the deadline as slowly as it can (`BRAKE_USE` = the share of `decel` it brakes with, also what the planner counts on).
  - `clampTarget`
- `src/ai/tactics.js`: `servePosition`, `returnPosition` (bisector of the serve angles), `recoveryPosition` (bisector of the opponent's angles), `estimateOpponentContact`, `netYaw`, `yawToward`, `wrapAngle`.
- `src/ai/random.js`: `mulberry32(seed)`, `gauss`, `drawPair`, `uniformPair`, `pickIndex`.
- `test/aiPlayer.test.js`: 16 unit tests.
- `test/aiMatch.test.js`: 10 match-statistics tests (and the time-slicing / allocation guards). It prints the stats table.
- `test/aiBehaviour.test.js`: 5 statistical tests over seeded AI-vs-AI points: running at contact, split-step speed, the accuracy cost of hitting on the run, net play by level and surface, unforced errors, the level ladder. It prints its own table.
- `test/helpers/headlessMatch.js`: `HeadlessMatch`, `summarize`, `statsRow`, `STATS_HEADER`. This is **the reference wiring** (see `_frame` / `_think`). Besides the match statistics it records the hitter's speed at every groundstroke contact (`contactSpeed`), the speed as each split-step hop starts (`splitSpeed`), errors of shots hit on the run vs set (`runShots`), points with a net approach and who won them (`netPoints`), point endings by winner (`reasonsBy`) and completed sets (`matches`).

## API (contract names kept)
```js
new AIPlayer({ side, skill = 'club', surface = 'hard' /* id or SURFACES obj */, handed = 'right',
               rng = Math.random, cooperative = false, opponentHanded = 'right' /* extra */ })
ai.pose            // PlayerPose, mutated in place (stroke object reused; pose.stroke = it or null)
ai.netRushing      // read-out: coming to the net after its last shot (approach, serve and volley, volley)
ai.setSkill(s); ai.setSurface(s); ai.setCooperative(b)
ai.placeAt(position, yaw?)        // instant; also makes that spot the player's base
ai.beginPoint({ serving, serveSide, serveNumber, instant = false /* extra: teleport there */ })
ai.beginFeed({ target? })         // target = desired bounce point (optional)
ai.onBallHit({ by, state, serve, time? /* extra: game time the state is valid at; default last ctx.time */ })
ai.onBounce({ position })         // optional; re-plans on a bounce on this side
ai.onPointOver({ winner, reason })
ai.update(dt, ctx) -> null | Action
//  ctx = { time, ball: {position, velocity, spin} | null, ballLive, opponentPosition, phase, canServe }
//  Action = { type:'toss', position, velocity }
//         | { type:'hit', position, velocity, spin, stroke, serve, speed, quality 0..1, region /*extra*/ }
// read-outs: ai.readyToReceive, ai.readyToServe, ai.lastHit {kind, pressure, quality, speedKmh, spinRpm,
//            reachError, mishit, ...}, ai.lastMiss, ai.counters, AI_TUNING (yawRate 8, freezeLead 0.26,
//            hitTolerance 0.15, splitLead 0.19, ...)
```
Each Action object is **reused**. Apply or copy it before the next `update`. `region` is 'sweet', 'strings' or 'frame', derived from `quality`, for `audio.hit`.

## How a shot works
1. **The opponent hits.** `onBallHit` runs `predict()`, the game's own simulator, so the plan is exact. The player judges in or out with its own error: a rookie plays balls up to about 0.3 m out, a legend leaves balls 10 cm long. A netted ball is never chased. A reaction timer starts: rookie 0.30 s down to legend 0.24 s, ×0.7 on returns and ×0.75 for a player at the net, plus a penalty for a missed or mistimed split step.
2. **Planning.** `planIntercept` walks the predicted path:
   - It considers volleys and overheads before the first bounce, and groundstrokes between the two bounces.
   - For each sample and each stroke that can play that height, it solves where the feet must be so that `contactPointFor(type, feet, yaw, handed, y)` equals the ball.
   - It checks reachability under the player's reaction, top speed and acceleration, including a lunge up to `BODY.maxStretch`.
   - It scores comfort:
     - contact height relative to `idealY`
     - taking the ball on the rise (cheaper for aggressive profiles)
     - **the speed the feet will still have at contact** (`arrivalSpeed`, with the profile's `runCost` weight, quadratic: a contact the player can only make at a run is a last resort, so it prefers a later, deeper ball it can set up for), or a planned **lunge**: stop up to 0.3 m (2/3 of `maxStretch`) short of the spot and reach, costed as a stretch
     - arriving without time to set the feet (`setTime`)
     - distance to run (0.1 per m: it takes the stroke that needs the least footwork)
     - drifting behind the baseline
     - backhand dislike, slice and run-around preferences
     - on a re-plan once the stroke has started: moving the feet target away from where the legs are already heading (hysteresis, 1.2 per m)
     - coming in behind this ball (approach): a contact well inside the baseline
   - The kinematics match the legs: the explosive first step (`burst`) only for the burst time that is left, braking at `BRAKE_USE` of `decel`.
   - A profile with `runHit` (the beginner: 2.8 m/s) never plans a ball it could only reach faster than that: it brakes in and usually arrives too late (the ball goes past) instead of sprinting through it.
   - If nothing is reachable it keeps the least-bad option and chases. It hits only if the ball really ends up within reach.
3. **Legs.** The player moves with an arrive controller.
   - If it can still stop before contact, it arrives about `setTime` (0.3–0.37 s) early.
   - Otherwise it runs flat out and brakes as late as it can, passing the spot exactly at contact as slowly as possible (before: at the average speed of the run, which is why it hit at 4–6 m/s).
   - Adjustment steps happen near the end.
   - It never exceeds `maxSpeed`, and never exceeds `accel` (or `burst` for 0.3 s after a good split), with braking at `decel`. This is checked every frame in the tests.
4. **Stroke timeline.** `pose.stroke` starts at `strokeStart(type)`, or as soon as the player can commit, which is at least the swing plus 0.12 s. In matches the lead time is p10 0.63 s and p50 0.77 s. `t` advances in real time.
   - At t = −0.26 s the contact time is **snapped to the frame grid** (using the last dt) and `contactPoint` is frozen.
   - At the same moment the shot is chosen and solved, which sets `swingDir`, `topspin` and `power`.
5. **Contact frame.** If the real ball is within 15 cm of `contactPoint`, the racket's natural contact point is within `maxStretch`, and the height is playable, `update` returns 'hit' with `position` set to the real ball's position. Execution error is added before launch:
   - Direction, elevation, speed and spin are scaled by 1 + gain·pressure. Pressure comes from lunge, running at contact, late preparation, awkward height, incoming pace above `paceComfort` (measured at contact) and ambition.
   - A late swing biases the direction.
   - A pressure-scaled **mishit** mode (slower, lower, off line) produces realistic net errors.
   - Otherwise there is no hit and the ball goes past.
6. **After contact.** The follow-through slows the player, then it recovers to the bisector of the opponent's angles (`positioning` blends from the centre mark to the bisector). The recovery slows down in time for the split step wherever it has got to: at the hop the feet move at most `splitSpeed` (1 m/s, a check step; 1.6 m/s for a player closing on the net). The **split step** is triggered from the live ball when it is about to reach the opponent's contact zone, so it also works against a human who steps in or volleys. After an approach the player runs in 0.12 s after contact.
7. **Shot selection kinds:**
   - neutral: cross / down the line / middle weights per profile, sometimes away from the opponent
   - attack: on short balls or sitters
   - approach: decided when the incoming ball is read: a rally ball judged to bounce at least `approachDepth` inside the baseline, the opponent back, and a `netRush` roll (drawn for every ball, so the rng order never depends on the situation). The plan then prefers taking it early inside the court; if it can't (too deep, on the run, stretched) the approach is dropped. The approach shot is deep, mostly down the line; the player follows it in to `netDepth` m from the net, splits near the service line and volleys whatever it can reach before the bounce (a player on the way in plans volleys up to 4.5 m behind the service line). Volleys block pace (half the pace pressure) and are reflexes at the net (reaction x0.75). A player near the net after any shot (a volley, a ball that drew it in) stays there.
   - defend
   - pass or lob: against a net player, including one who is running in (the opponent's position is extrapolated from its smoothed velocity). A pass is a dipping ball through a narrow gap: it carries extra execution pressure (`PASS_PRESSURE`), so it is a real gamble.
   - drop shot: sparingly (`dropRate`), from inside the court, against an opponent more than `dropBehind` m behind the baseline
   - serve and volley: `serveVolley` on first serves (pro/legend, three times as often on grass)
   - return: blocked return on first serves
   - volley and overhead
   - coop

   Every launch comes from `solveShot` or `solveShotByClearance` with clearance and pace checks and safe fallbacks, so every ball is a physically real flight.
8. **Serve.** The server walks (or is placed with `instant`) to the stance on the correct deuce/ad side behind the centre mark, holding `ballInHand`. Then:
   - Pre-serve pause of 1.2–3 s, shorter on a second serve.
   - It waits for `canServe` (and `phase === 'serve'`).
   - The stroke starts at `strokeStart('serve')` (−2.0 s).
   - 'toss' fires on the frame where t reaches −`STROKES.serve.release`, from `serveReleasePoint`, with the velocity from `solveToss` to the planned contact point. In tests it arrives within 1 cm.
   - 'hit' fires at t = 0. First serves are flat or slice and second serves kick or slice, aimed T, body or wide with per-level margins and speeds. Spin axes are steep (sidespin and gyro, mirrored for left-handers).
   - After contact the feet drift 0.55 m into the court until +0.3 s (the body's landing), staying within the limits, and then recovery begins. Serve-and-volley happens rarely at higher levels.
9. **Return.** The receiver stands behind the baseline on the bisector of the T and wide extremes, deeper for first serves (and on clay). It times its split from the server's toss as seen in `ctx.ball` during phase 'serve'.
10. **Cooperative / feed.**
    - `beginFeed` walks to a feeding spot just behind the baseline. Then `ballInHand` → 'toss' (a small lift released inside and above the forehand contact point) → forehand 'hit'.
    - Cooperative shots are solved through the partner's strike zone, 1.25 m in front and 0.65 m to the forehand side of `ctx.opponentPosition`, at 0.95 m height. The secant on the bounce point is about 0.17 m median off the zone.
    - Pace is about 74 km/h at 1400 rpm with large margins and about 0.22× the error and no mishits. In tests it made 0 errors in 40–78 shots.
    - The partner also plays balls judged up to 0.6 m out.

## Profile table (from `PROFILES`, hard court; clay/grass adjust depth, pace, spin, slice, net play)
| | rookie | club | pro | legend |
|---|---|---|---|---|
| reaction s (mean/sd) | 0.3/0.05 | 0.27/0.04 | 0.26/0.035 | 0.24/0.03 |
| top speed m/s | 4.2 | 4.6 | 4.8 | 5.1 |
| accel / burst / decel m/s² | 5 / 6.5 / 6.9 | 5.4 / 7.1 / 7.5 | 5.6 / 7.3 / 7.8 | 5.9 / 7.7 / 8.2 |
| recover delay s / speed frac | 0.28 / 0.75 | 0.25 / 0.85 | 0.2 / 0.92 | 0.18 / 0.95 |
| positioning (0 centre..1 bisector) | 0.65 | 0.78 | 0.86 | 0.93 |
| base depth behind BL m | 0.5 | 0.8 | 1 | 0.9 |
| return depth 1st/2nd m | 0.6/0.2 | 1/0.35 | 1.6/0.6 | 1.8/0.5 |
| split prob / sd / bias | 0.7/0.08/0.04 | 0.85/0.06/0.02 | 0.95/0.04/0.01 | 1/0.025/0 |
| set time s | 0.3 | 0.33 | 0.35 | 0.37 |
| hits on the run up to m/s / run cost weight | 2.8 / 1 | any / 1.5 | any / 1.5 | any / 1.5 |
| judge sd / leave margin m | 0.2/0.25 | 0.12/0.1 | 0.07/0.05 | 0.04/0.03 |
| aggression / run-around / slice | 0.1/0.06/0.12 | 0.28/0.14/0.12 | 0.5/0.3/0.1 | 0.65/0.4/0.08 |
| neutral FH km/h, rpm | 76, 1150 | 98, 1700 | 114, 2300 | 121, 2600 |
| neutral BH km/h, rpm | 68, 880 | 88, 1350 | 102, 1650 | 108, 1850 |
| slice km/h, rpm | 58, -700 | 72, -1000 | 84, -1300 | 90, -1500 |
| volley / overhead km/h | 54/86 | 70/110 | 82/128 | 90/140 |
| target depth inside BL m | 4–7 | 3–5.6 | 2.4–4.8 | 2–4.2 |
| side margin m | 1.9–2.8 | 1.6–2.4 | 1.35–2.1 | 1.2–1.9 |
| dirs cross/DTL/middle | 0.32/0.05/0.63 | 0.55/0.17/0.28 | 0.63/0.2/0.17 | 0.65/0.22/0.13 |
| away-from-opponent rate | 0.05 | 0.4 | 0.45 | 0.5 |
| short ball: bounce m inside BL | 5.6 | 4.8 | 4.2 | 3.9 |
| attack pace × / margin m | 1.08 / 1.2–1.9 | 1.12 / 0.75–1.35 | 1.15 / 0.55–1.05 | 1.18 / 0.45–0.9 |
| approach: bounce m inside BL / roll / pace × | 6.5 / 0 / 0.9 | 5 / 0.04 / 1 | 4.6 / 0.18 / 1.05 | 4.3 / 0.25 / 1.05 |
| net position m from the net | 3.2 | 3 | 2.9 | 2.8 |
| S&V / drop (opp. m behind BL) / lob | 0 / 0 (2) / 0.35 | 0 / 0.02 (1.4) / 0.3 | 0.05 / 0.04 (1.2) / 0.28 | 0.07 / 0.05 (1.1) / 0.28 |
| pace comfort (km/h at contact) | 46 | 56 | 64 | 70 |
| err dir° / elev° / speed / spin | 3.25/1.45/0.075/0.14 | 2/0.95/0.048/0.11 | 1/0.47/0.024/0.085 | 0.65/0.31/0.016/0.075 |
| pressure gain / mishit | 0.8 / 0.025 | 0.9 / 0.02 | 0.8 / 0.008 | 0.75 / 0.005 |
| serve contact y / stance x m | 2.6/0.5 | 2.65/0.6 | 2.72/0.6 | 2.8/0.55 |
| 1st serve flat, slice km/h | 112, 102 | 140, 128 | 165, 152 | 182, 167 |
| 1st T/body/wide | 0.22/0.6/0.18 | 0.4/0.25/0.35 | 0.45/0.15/0.4 | 0.48/0.12/0.4 |
| 2nd kick, slice km/h; kick rpm | 90, 94; 1600 | 112, 116; 2400 | 150, 148; 3300 | 163, 160; 3500 |
| calibration: neutral err / 1st in / 2nd in | 0.085/0.575/0.95 | 0.035/0.59/0.95 | 0.01/0.615/0.94 | 0.005/0.63/0.95 |

Surfaces: clay plays deeper with more margin (net rush x0.6, serve-and-volley x0.3, drop shots x1.8); grass flatter and lower with more net play (net rush x1.4, serve-and-volley x3, drop shots x0.7).

**Monte-Carlo checks** (from the unit tests):
- Serves, 400 per level per serve:

  | | 1st serves in | 1st serve speed | 2nd serves in | 2nd serve speed |
  |---|---|---|---|---|
  | rookie | 57.5% | 110 km/h | 96.0% | 89 km/h |
  | club | 59.0% | 136 km/h | 96.0% | 106 km/h |
  | pro | 62.5% | 160 km/h | 94.5% | 138 km/h |
  | legend | 63.0% | 176 km/h | 95.0% | 153 km/h |

- Comfortable neutral rally ball error: rookie 8.4%, club 3.4%, pro 0.9%, legend 0.4%.
- Running wide balls (fed at the edge of each level's reach): 17.5%, 22%, 2.5% and 4% respectively. Errors rise under pressure (and a pro or legend that cannot get there in balance mostly does not get there at all: a few cm wider and the ball is out of reach).

## Match statistics (test/aiMatch.test.js output, 1/120 s, seeded)
```
pairing             pts rally   <=4  gap   FH km/h   BH km/h  clr depth  1st/2nd  srv kmh ace   DF  srvW  nErr  rErr net/lng/wd  win  dist   vmax  nearW
rookie-rookie hard  150   4.3   63%  1.94   75/1118    71/789  1.38   5.2  54%/93%   109/91   0%   3%   47%   11%   20%   50/53/19   24   9.7  4.2/4.2   48%
club-club hard      200   5.5   51%  1.63   92/1637   86/1271  1.22   4.2  59%/94%  135/107   1%   3%   50%    5%   12%   38/61/24   69  11.6  4.6/4.6   52%
pro-pro hard        220   5.1   55%  1.51  104/2269   98/1572  1.17   3.5  63%/94%  161/137   9%   2%   63%    1%    3%     5/22/3  159  10.1  4.8/4.8   53%
legend-legend hard  220   4.8   61%  1.46  109/2569  106/1765  1.21   3.0  57%/97%  178/156  14%   1%   68%    0%    2%      6/6/2  159   9.4  5.1/5.1   50%
legend-club hard    150   3.2   77%  1.49  103/2103   98/1674  1.14   3.6  61%/98%  156/126  12%   1%   51%    3%   10%    19/12/5   88   6.0  5.1/4.6   95%
pro-pro clay        110   8.6   38%  1.62  100/2552   95/1788  1.37   3.5  58%/98%  161/138   3%   1%   47%    0%    2%      7/9/5   83  19.8  4.8/4.8   45%
pro-pro grass       110   4.7   63%  1.50  103/2039   99/1435  1.13   3.4  62%/77%  161/141   8%   7%   55%    0%    5%     6/10/7   66   9.4  4.8/4.8   55%
```
Column definitions:
- **rally**: mean number of shots that landed in. An ace counts 1 and a double fault 0.
- **<=4**: share of points with 4 or fewer shots.
- **gap**: seconds between contacts when both players are behind the baseline.
- **ace**: percentage of serves. **DF**: percentage of service points.
- **nErr / rErr**: per-shot error rate of neutral shots and of all rally shots in matches. These include real pressure, so they are higher than the comfortable-ball calibration.

What the tests assert (aiMatch, aiBehaviour):
- Integrity: no hung points, no NaN, zero limit violations, every hit within reach (worst lunge 0.45 m = `maxStretch`), hit position = the real ball.
- Rally rhythm:
  - Time between contacts is 1.1–1.6 s at pro and legend level (AO 1.2 s), slower at club, and slower on clay than on grass.
  - Rallies average 3.5–7 shots at every level, at least 40% of points are ≤4 shots, and long rallies exist.
- Shots:
  - Forehand pace and spin are inside each level's range (the legend's match average is 104–126 km/h: the levels are closer together than real ones).
  - The backhand is slower than the forehand.
  - Net clearance is 0.6–1.8 m and depth matches the level.
- Serve:
  - First serves are 50–70% in at every level.
  - Double faults are under 12% (club) and under 6% (pro).
  - Aces are under 4% at rookie level and 5–15% at legend level.
  - The pro server wins 55–75% of points.
- Footwork: groundstrokes hit with the feet faster than 2 m/s: rookie < 6%, club < 15%, pro < 17%, legend < 25% (measured 4/8/13/18%); split-step speed median ≤ 1.1 m/s; shots on the run miss > 1.4x as often as set ones and are > 5% slower.
- Net play: rookie ≤ 5% of points and never a deliberate approach; club 2–12%, pro 6–20%, legend 8–25%; approaches per point ordered club < pro ≤ legend; grass > 1.3x clay; volleys, approaches, passes and lobs all happen; the net player wins 50–80% of those points (measured 75%).
- Errors: neutral unforced errors rookie ≤ 13%, club ≤ 9%, pro ≤ 4.5%, legend ≤ 3.5%, falling with level.
- Levels: each level wins 60–90% of the points against the one below; the legend wins at least 75% of points against a club player (measured 95%).

Points mostly end in winners at pro and legend level (an outright winner is a ball the defender cannot reach: see the ladder section below); errors split roughly net/long/wide 17/73/10 at pro level.

## Timings (Node 22, this sandbox)
- `update()`: mean about 3.2 µs per call over about 3.8 M calls in the aiMatch pairings (timed while other test files run in parallel). The steady state, including `ball.step`, is about 2.4 µs per frame.
- Planning frames: p50 0.10 ms, p99 1.8 ms. The rare maximum (tens of ms) is GC or another process. A re-plan (`planIntercept`) takes 0.032 ms median, 0.15 ms p99 (before the 2026-11-29 rework: 0.026 / 0.11 ms). `tools/bench.mjs` (pro, 80 points at 1/72 s): `update` median 0.36 µs, p99 0.095 ms, p99.9 0.38 ms; `onBallHit` median 0.10 ms, p99 0.27 ms (unchanged by the rework); the share of `update` calls over 1 ms is about 1.5 in 10 000, as before.
- `game.step` in full AI-vs-AI games (Node, 1/90 s, no throttling): p50 0.002 ms; p99 0.19–0.29 ms by level (before: 0.19–0.25 ms; the rallies are longer, so there is more planning per minute); p99.9 0.4–2.9 ms.
- The cooperative zone solve does 2–4 solves plus predicts, about 2–5 ms.
- A headless point costs about 7–13 ms of CPU.
- Allocation: measured in a clean child process after a real headless match, `update()` adds 0–28 B per frame over the bare loop (`tools/bench.mjs` steady state, ball step plus one AI: 4–6 B per frame; before the rework 35–39 B). That is one or two V8 number boxes when V8 declines to inline a call; it makes no objects (one `Vector3` is about 96 B) and the test asserts below 48 B.
  - Per-frame paths pass objects, not numbers: `steer(state, req)`, `timeToReach(pos, vel, target, lim)`, `_goTo(vec, …)`, inline angle maths in `_turn`.
  - `pose.splitStep` holds null or a number, so storing a number boxes 16 B, only while hopping.

## 2026-11-29 rework: footwork, net play, the level ladder
Three findings of the 2026-11-29 audit (1, the AI part; 2; 10). "Before" is commit 0876d82, "after" this rework; both measured with the same scripts.

**1. Hitting on the run.** The planner knowingly chose contacts the legs could reach only at a run (`1.3 x runFrac`, which saturated at 1), and the legs then "ran through" the spot at the average speed of the run. Also: a re-plan at the bounce assumed the explosive first step that had already expired, and its stop time used full braking while the legs brake at 80%, so late plans looked feasible and missed by about 0.5 m; and the recovery ran through the split step. Now: the planner costs the arrival speed quadratically (`arrivalSpeed`), can plan a short lunge instead, prefers the stroke needing the least footwork, keeps to its spot on re-plans; the legs brake as late as possible when they cannot stop; the recovery slows to a check step for the split; the beginner does not sprint through balls (`runHit`).

| groundstrokes with the feet > 2 m/s at contact | rookie | club | pro | legend |
|---|---|---|---|---|
| TennisGame, 3 seeds x 10 min, before (p90 m/s) | 20% (2.8) | 38% (4.3) | 38% (5.3) | 47% (5.8) |
| TennisGame, after (p90 m/s) | 5% (0.8) | 7% (1.6) | 10% (2.0) | 15% (3.8) |
| AI-vs-AI hard / clay / grass, before | 20/20/25% | 29/29/30% | 42/35/41% | 47/42/47% |
| AI-vs-AI hard / clay / grass, after | 5/3/4% | 7/5/8% | 14/9/13% | 16/15/17% |
| split-step speed p50 / p90 m/s, before | 0.0/2.3 | 0.8/3.5 | 1.0/4.2 | 1.4/4.6 |
| split-step speed p50 / p90 m/s, after | 0.0/1.7 | 0.9/1.9 | 0.9/1.8 | 0.7/1.7 |
| errors on the run / set (hard), after | 48/18% | 22/9% | 7/4% | 5/3% |

**2. Net play.** An approach needed an `attack` (a short ball) taken 0.5 m inside the baseline from a base 0.5–1 m behind it, so it almost never happened; a volley sent the player back to the baseline; nothing distinguished an opponent running in. Now the approach is decided when a short ball is read and shapes the plan (see "How a shot works" 7), the player follows it in, volleys, stays at the net, retreats for lobs it cannot smash; the opponent passes or lobs (passes are pressured shots). Points with a net approach (AI-vs-AI, 600 points hard, 300 clay/grass; "before" counts contacts inside the service line, volleys and approach shots):

| | rookie | club | pro | legend |
|---|---|---|---|---|
| net points hard / clay / grass, before | 1/0/4% | 4/1/7% | 6/2/9% | 5/3/12% |
| net points hard / clay / grass, after | 1/1/4% | 7/3/8% | 13/5/21% | 13/10/22% |
| net player won (hard), before | 14% | 29% | 26% | 50% |
| net player won (hard / grass), after | 29/54% | 51/58% | 58/61% | 68/75% |
| approach shots / volleys per 600 points (hard), before | 3 / 0 | 20 / 1 | 28 / 5 | 29 / 4 |
| approach shots / volleys per 600 points (hard), after | 0 / 1 | 21 / 2 | 53 / 14 | 46 / 21 |

TennisGame pro vs pro, 15 min seed 7 hard: before 0 volleys and 0 overheads, after 2 volleys and 3 overheads; grass seed 7: 0 volleys before, 3 after. Against RobotHuman there are still almost no approaches (legend: 10 of 656 hits inside the service line): the robot hits every ball 2.5–4.5 m inside the baseline, so there is no short ball to come in on.

**3. The difficulty curve.** Same-level AI-vs-AI (hard, 600 points):

| | rookie | club | pro | legend |
|---|---|---|---|---|
| neutral unforced errors, before → after | 28% → 10% | 14% → 5% | 9% → 1% | 4% → 1% |
| mean rally (shots in), before → after | 2.4 → 4.4 | 3.7 → 5.5 | 4.1 → 5.4 | 5.1 → 4.4 |
| first serves in, before → after | 54% → 56% | 62% → 55% | 65% → 62% | 64% → 65% |
| double faults (of service points), before → after | 7% → 1% | 6% → 2% | 2% → 3% | 2% → 3% |
| aces (of serves), before → after | 3% → 1% | 7% → 2% | 10% → 9% | 12% → 11% |

Clay rallies are longer (4.8 / 7.4 / 7.2 / 6.0), grass rallies a little shorter (4.4 / 5.3 / 4.5 / 4.3).

Against the stronger level (32 sets per pairing, hard): club–rookie 100% of sets before and after (80% → 75% of points), pro–club 100% (81% → 83%), legend–pro 100% (74% → 73%).

RobotHuman (`AUDIT/flow.mjs`: a steady baseliner through the real human pipeline that never misses, 107 km/h deep balls, 0.12 s reaction, 5.2 m/s), 3 seeds x 1 set, hard, robot's share of the points: rookie 100% → 99% (6-0 6-0 6-0 both), club 97% → 97%, pro 68% → 57% (before 6-0 6-0 6-1, the CPU won 30 points by winners; after 7-5 6-1 and a third set still running after 60 minutes, the CPU won 68 points by winners and lost 88 by errors), legend 19% → 28% (before 0-6 x3; after 1-6 0-6 1-6). The CPU lands 85/94/96/97% of its rally shots against the robot (before 59/84/89/95%).

**What did not reach its target, and why.**
- *The ladder (each level should win 70–90% of sets against the one below, about 53–57% of the points).* It is 73–83% of the points, so the stronger level wins practically every set. Points between levels end mostly in clean winners: the weaker player cannot reach the ball (a typical miss is 1.0–1.3 m short at 0.15–0.3 s late), because coverage falls off a cliff (reachable means returned, otherwise a winner). Leave-one-group-out experiments (give the club player all of the pro's profile except one group) show the advantage spread over every group: legs, pace, placement, serve, error tables, positioning and split timing, each worth 1–7 points of percentage, adding up in log-odds. Even a test table with forehands 83/89/95/101 km/h and top speeds 4.4–4.85 m/s gave 65–69% of the points. Reaching 55% would make the levels indistinguishable. The biggest lever outside src/ai is `BODY.maxStretch` (0.45 m on top of the 0.72 m forehand offset; a real full stretch reaches 1.6–1.8 m from the body centre): more reach turns outright winners into stretched, error-prone replies, which compresses a ladder.
- *RobotHuman about even with Club and losing clearly to Pro.* The robot is a stronger defender than any profile (0.12 s reaction, 5.2 m/s, never misses), so a CPU only wins points against it with outright winners, which need pace above about 105 km/h: Club (rally pace 85 km/h against it) wins 2 of 74 points, Pro is about even (43%). Making Club even with the robot means giving Club Pro's pace, which collapses the ladder (and Pro's character); I kept the ladder. Pro now wins its points against the robot by winners, not by waiting (68 winners vs 30 before), and the robot no longer wins every Pro point on a CPU error.
- *Running at contact at legend level* is 15–18% (target "a little higher than 15%"); *the net player's win share at club level* is about 50% (target 55–70%: club players rarely volley well, and many of their net points are short balls that drew them in).

## Body animator: what my pose does
- **yaw (contract deviation):** `yaw` is the stance facing toward the net and target, not rotated 45–70° toward the hitting side as the brief suggested.
  - The stroke yaw is the net-facing yaw turned up to 0.5 rad toward the opponent's half, and the stance yaw is fixed by the plan.
  - Reasons:
    - The finished body (strokes.js) adds the unit turn and coil itself (serve pelvis 62–80°, forehand 54°).
    - `BODY.contact` offsets are defined in a target-facing frame; with a 60° turn the forehand contact point would be 0.43 m behind the feet.
    - The character report says "Yaw: stance facing (toward net/target); the body does the unit turn itself".
  - The yaw turns to the stance yaw as soon as the plan exists and stays fixed from stroke start through the follow-through, so it is steady from −0.25 to +0.05 s.
  - Turn rate is at most 8 rad/s. Walking faces the walking direction.
- `contactPointFor(type, pose.position, pose.yaw, handed, y)` matches the frozen `contactPoint` at t = 0: p50 0.00 m, p90 0.05 m, maximum 0.45 m on full lunges. A planned lunge stops the feet up to 0.3 m short of the spot (the body then reaches). In the real game (TennisGame, 1/90 s) the feet move faster than 2 m/s at 5/7/10/15% of groundstroke contacts (rookie/club/pro/legend; p90 0.8/1.6/2.0/3.8 m/s); they are stopped (< 0.5 m/s) at 57–84%.
- **Stroke timing:** `stroke.t` runs continuously at dt and is exactly 0 on the contact frame. It restarts (backward jump or type change) only if the plan changes before the freeze. `contactPoint` is frozen from −0.26 s.
- **Serve:** action 'serve' with `ballInHand` true during the walk-in and pre-serve; the stroke starts at −2.0 and the toss fires on the −1.0 frame. pose.position stays at the spot until contact, then drifts into the court.
- **Feed:** `ballInHand` is true until the toss at −0.55 s.
- **split step:** `splitStep` is the time since the hop began, shown for 0.5 s. The hop starts about 0.19 s before the opponent's contact, so it lands at contact. The feet move at most about 1 m/s as it starts (median 0.7–0.9 m/s, rookie 0.1; 1.6 m/s when closing on the net).
- **action values:** 'walk' (between points and setup), 'ready', 'move', 'stroke', 'serve', 'celebrate' / 'dejected' (about 45% / 35% of the time after won / lost points, for 1.4–2.4 s), then 'walk' or 'idle'.
- **lookAt:** follows `ctx.ball`; otherwise it looks at the opponent at 1.4 m height.

## Integrator: what to respect
- **Per-frame order** (see `headlessMatch._frame` / `_think`):
  1. Step the ball and pass events to the referee and to `onBounce`.
  2. Call `ai.update(dt, ctx)`.
  3. Apply the Action:
     - 'toss': `launch(pos, vel, 0)`
     - 'hit': `launch(pos, vel, spin)`, then `referee.onHit(side)`
  4. Call **`onBallHit({by, state, serve, time})` on every AI**, for its own hits and for the human's, with `time` set to the game time at which `state` is valid. Without `time` the AI assumes its last ctx.time. It re-syncs automatically if the real ball drifts more than 5 cm from the prediction (net cord, an unreported touch), at most every 0.1 s.
- **ctx.ball:**
  - Pass the live ball state while it is in play or tossed.
  - Pass null while it is held (`pose.ballInHand`; draw it at `body.tossHand()`).
  - Set `ballLive: false` (or `phase: 'over'`) once the point is decided: the AI stops chasing.
- **Human serves:** pass the tossed ball during `phase: 'serve'` so the AI receiver can time its split from the toss.
- **canServe:** means "the receiver is set". For an AI receiver use `ai.readyToReceive`, plus your own between-point delay or fade. The AI server additionally runs its own pre-serve routine (`ai.readyToServe` while it waits).
- **Between serve attempts:**
  - After a fault, call `beginPoint` again with serveNumber 2 (no onPointOver).
  - After a let, call it again with the same serveNumber.
  - After a point, call `onPointOver` and then the next `beginPoint`. Pass `{instant: true}` behind a fade, or let the AI walk at about 1.3 m/s.
- **Bad toss:** if the AI's toss is not hit (for example the game did not launch it), the AI goes to 'retry' and sets `ballInHand` true again after its follow-through. The game should then remove or stop the ball.
- **Rally practice:** `setCooperative(true)`, then `beginFeed()` whenever the ball is dead. A referee is optional.
- **Serve practice:** use the AI as the receiver (`beginPoint({serving:false})`). With `cooperative` true it returns serves gently to the human's forehand; otherwise it plays a real return.
- **Desktop exhibition:** two AIPlayers (NEAR and FAR) exactly as in `HeadlessMatch`. Left-handers work; set `opponentHanded` for cooperative aim and backhand targeting.

## Other contract notes and extras
- `beginPoint` ignores the SPEC's `receiving` field; receiving is derived from `!serving`.
- The test helper `Scene.feed` sets `_splitStart` to emulate the AI seeing the feeder's swing. It is test scaffolding only.

## Physics module findings (not edited; no bugs found; worked around)
1. **Kick serves are weak.** The Magnus lift cap (CL formula plus clMax 0.35) limits topspin dip. A 150 km/h serve with 3300 rpm of topspin clears the net by only about 0.3 m, where real kick serves clear by 0.6–1 m. I set second-serve `minClear` to 0.25–0.4 m per level. The physics report's knob (clMax) would change this; if it is changed, re-run the serve Monte-Carlo.
2. **Rally bounces are low.** A 120 km/h, 2500 rpm ball landing 2.4 m inside the baseline peaks at about 1.05 m after the bounce, which matches the physics report's own note. Pros therefore often take the ball on the rise near the baseline.
3. **`sampleAt` and `BallSim.step` box doubles.** Each call boxes a double argument or return (about 12–16 B, V8 number boxing; no objects). This is minor. The AI calls `sampleAt` every other frame.
4. **No wrong results** from `solveShot`, `solveShotByClearance`, `solveToss` or `predict`. `solveShot` can return null when a target is out of range at a given pace; the AI raises the pace, lowers it, or falls back to a safe shot.
5. **Request for the orchestrator** (not done; I did not edit the file): `BODY.maxStretch` is 0.45 m on top of the 0.72 m forehand offset. This limits defensive reach and is the main driver of the winner share at high level. A real full-stretch reach from the body centre is about 1.6–1.8 m. Raising `maxStretch` to about 0.6 would make legend defence more realistic, but the body would need to support the longer lunge.
