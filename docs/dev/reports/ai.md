# AI-BRAIN worker report (src/ai/*): final

`node --test test/aiPlayer.test.js test/aiMatch.test.js`: **23/23 pass, about 12 s**. The AI is pure logic: it imports cleanly in Node, has no DOM and is deterministic for a given injected `rng`. Read the file headers for detail.

## Files
- `src/ai/aiPlayer.js`: the `AIPlayer` class. It runs the state machine and the stroke timeline and writes the pose. It also handles the hit/toss Actions, serve, receive, feed and point-over.
- `src/ai/profiles.js`: `PROFILES` (frozen), `resolveProfile(skill, surface)`, `SURFACE_STYLE`, `COOPERATIVE`, `SKILLS`, `surfaceId`. Every tunable is in this table.
- `src/ai/intercept.js`: `planIntercept` (choice of contact time, stroke and feet), `judgeLanding` (in/out), `strokeYaw`, `heightNorm`, `makePlan`.
- `src/ai/shotMaker.js`: `chooseIntent` (shot selection), `solveIntent` (solver plus fallbacks), `executeShot` (execution error), `mishit`, `pressureOf`, `qualityOf`, `chooseServe`/`solveServe`, `coopIntent` (cooperative strike zone), `safeShot`.
- `src/ai/movement.js`:
  - `timeToReach(pos, vel, target, {maxSpeed, accel, decel}, stop)`
  - `steer(state, req)` with `makeSteer()`: an arrive controller with hard limits.
  - `clampTarget`
- `src/ai/tactics.js`: `servePosition`, `returnPosition` (bisector of the serve angles), `recoveryPosition` (bisector of the opponent's angles), `estimateOpponentContact`, `netYaw`, `yawToward`, `wrapAngle`.
- `src/ai/random.js`: `mulberry32(seed)`, `gauss`, `drawPair`, `uniformPair`, `pickIndex`.
- `test/aiPlayer.test.js`: 16 unit tests.
- `test/aiMatch.test.js`: 7 match-statistics tests. It prints the stats table.
- `test/helpers/headlessMatch.js`: `HeadlessMatch`, `summarize`, `statsRow`, `STATS_HEADER`. This is **the reference wiring** (see `_frame` / `_think`).

## API (contract names kept)
```js
new AIPlayer({ side, skill = 'club', surface = 'hard' /* id or SURFACES obj */, handed = 'right',
               rng = Math.random, cooperative = false, opponentHanded = 'right' /* extra */ })
ai.pose            // PlayerPose, mutated in place (stroke object reused; pose.stroke = it or null)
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
1. **The opponent hits.** `onBallHit` runs `predict()`, the game's own simulator, so the plan is exact. The player judges in or out with its own error: a rookie plays balls up to about 0.3 m out, a legend leaves balls 10 cm long. A netted ball is never chased. A reaction timer starts: rookie 0.36 s down to legend 0.19 s, ×0.8 on returns, plus a penalty for a missed or mistimed split step.
2. **Planning.** `planIntercept` walks the predicted path:
   - It considers volleys and overheads before the first bounce, and groundstrokes between the two bounces.
   - For each sample and each stroke that can play that height, it solves where the feet must be so that `contactPointFor(type, feet, yaw, handed, y)` equals the ball.
   - It checks reachability under the player's reaction, top speed and acceleration, including a lunge up to `BODY.maxStretch`.
   - It scores comfort:
     - contact height relative to `idealY`
     - taking the ball on the rise (cheaper for aggressive profiles)
     - hitting on the run or lunging
     - drifting behind the baseline
     - backhand dislike, slice and run-around preferences
   - If nothing is reachable it keeps the least-bad option and chases. It hits only if the ball really ends up within reach.
3. **Legs.** The player moves with an arrive controller.
   - If it can still stop before contact, it arrives about `setTime` (0.28–0.38 s) early.
   - Otherwise it runs through the spot, timed to be there exactly at contact.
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
6. **After contact.** The follow-through slows the player, then it recovers to the bisector of the opponent's angles (`positioning` blends from the centre mark to the bisector). The **split step** is triggered from the live ball when it is about to reach the opponent's contact zone, so it also works against a human who steps in or volleys. When the player is approaching, it runs through without the recovery pause.
7. **Shot selection kinds:**
   - neutral: cross / down the line / middle weights per profile, sometimes away from the opponent
   - attack: on short balls or sitters
   - approach: then the player follows the shot to the net
   - defend
   - pass or lob: against a net player
   - drop shot: occasionally, against a deep opponent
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
| reaction s (mean/sd) | 0.36/0.07 | 0.29/0.05 | 0.23/0.035 | 0.19/0.025 |
| top speed m/s | 3.4 | 4.6 | 5.8 | 6.8 |
| accel / burst / decel m/s² | 4 / 5.4 / 5.6 | 5.2 / 7 / 7.2 | 6.5 / 8.6 / 8.8 | 7.6 / 9.6 / 9.8 |
| recover delay s / speed frac | 0.34 / 0.55 | 0.3 / 0.68 | 0.25 / 0.78 | 0.2 / 0.85 |
| positioning (0 centre..1 bisector) | 0.3 | 0.6 | 0.85 | 0.95 |
| base depth behind BL m | 0.5 | 0.8 | 1 | 0.9 |
| return depth 1st/2nd m | 0.6/0.2 | 1/0.35 | 1.6/0.6 | 1.8/0.5 |
| split prob / sd / bias | 0.5/0.12/0.07 | 0.8/0.07/0.03 | 0.95/0.04/0.01 | 1/0.025/0 |
| set time s | 0.28 | 0.32 | 0.36 | 0.38 |
| judge sd / leave margin m | 0.25/0.3 | 0.14/0.12 | 0.07/0.05 | 0.04/0.03 |
| aggression / run-around / slice | 0.1/0.04/0.12 | 0.28/0.14/0.12 | 0.5/0.3/0.1 | 0.65/0.4/0.08 |
| neutral FH km/h, rpm | 73, 1000 | 93, 1550 | 117, 2300 | 126, 2750 |
| neutral BH km/h, rpm | 64, 780 | 83, 1250 | 105, 1650 | 113, 1900 |
| slice km/h, rpm | 56, −650 | 70, −950 | 86, −1300 | 94, −1600 |
| volley / overhead km/h | 52/82 | 68/108 | 84/132 | 94/148 |
| target depth inside BL m | 3.6–6.8 | 2.6–5.4 | 1.8–4.2 | 1.4–3.6 |
| side margin m | 1.6–2.5 | 1.2–2.0 | 1.0–1.75 | 0.9–1.6 |
| dirs cross/DTL/middle | .42/.10/.48 | .55/.17/.28 | .63/.20/.17 | .65/.22/.13 |
| away-from-opponent rate | 0.15 | 0.35 | 0.45 | 0.55 |
| short ball: bounce m inside BL | 5.6 | 4.8 | 4.2 | 3.9 |
| attack pace × / margin m | 1.12 / 1–1.7 | 1.16 / .75–1.35 | 1.2 / .55–1.05 | 1.22 / .45–.9 |
| net rush / S&V / drop / lob | .04/0/.02/.35 | .18/.02/.05/.3 | .28/.05/.08/.28 | .32/.06/.1/.28 |
| pace comfort (km/h at contact) | 33 | 40 | 48 | 52 |
| err dir° / elev° / speed / spin | 3.57/1.6/.082/.15 | 2.12/1.01/.053/.12 | 1.44/.68/.036/.10 | .85/.405/.0215/.08 |
| pressure gain / mishit | 1 / .05 | 1 / .03 | .95 / .016 | .9 / .011 |
| serve contact y / stance x m | 2.6/0.5 | 2.65/0.6 | 2.72/0.6 | 2.8/0.55 |
| 1st serve flat, slice km/h | 113, 102 | 145, 131 | 182, 165 | 201, 180 |
| 1st T/body/wide | .22/.6/.18 | .4/.25/.35 | .45/.15/.4 | .48/.12/.4 |
| 2nd kick, slice km/h; kick rpm | 90, 94; 1600 | 112, 116; 2400 | 150, 148; 3300 | 163, 160; 3500 |
| calibration: neutral err / 1st in / 2nd in | .21/.55/.83 | .10/.58/.88 | .05/.615/.915 | .03/.645/.935 |

**Monte-Carlo checks** (from the unit tests):
- Serves, 400 per level per serve:

  | | 1st serves in | 1st serve speed | 2nd serves in | 2nd serve speed |
  |---|---|---|---|---|
  | rookie | 56.8% | 111 km/h | 83.3% | 89 km/h |
  | club | 59.5% | 139 km/h | 89.8% | 106 km/h |
  | pro | 60.0% | 175 km/h | 94.5% | 138 km/h |
  | legend | 64.0% | 192 km/h | 95.0% | 153 km/h |

- Comfortable neutral rally ball error: rookie 17.8%, club 9.8%, pro 4.8%, legend 3.8%.
- Running wide balls: 35%, 27%, 25% and 19% respectively. Errors rise sharply under pressure.

## Match statistics (test/aiMatch.test.js output, 1/120 s, seeded)
```
pairing             pts rally   <=4  gap   FH km/h   BH km/h  clr depth  1st/2nd  srv kmh ace   DF  srvW  nErr  rErr net/lng/wd  win  dist   vmax  nearW
rookie-rookie hard  150   2.7   82%  1.99    71/932    66/726  1.77   4.8  52%/89%   111/88   3%   5%   59%   23%   29%   66/27/16   27   5.8  3.4/3.4   60%
club-club hard      200   3.5   72%  1.70   87/1497   76/1229  1.47   4.3  57%/85%  140/108   5%   7%   55%   15%   21%   54/43/39   36   9.1  4.6/4.6   49%
pro-pro hard        220   3.7   74%  1.43  105/2279   91/1605  1.27   3.3  60%/95%  176/138  10%   2%   65%   11%   18%   38/61/28   59   9.6  5.8/5.8   51%
legend-legend hard  220   5.2   58%  1.30  113/2733  101/1874  1.20   2.6  62%/97%  192/153  11%   1%   65%    5%    8%   23/41/22   98  14.6  6.8/6.8   54%
legend-club hard    150   2.3   95%  1.53  105/2105   92/1588  1.19   3.4  61%/91%  165/126  16%   3%   53%   14%   18%    28/12/4   68   5.0  6.8/4.6   91%
pro-pro clay        110   5.2   58%  1.57  101/2544   89/1823  1.48   3.4  55%/92%  176/142   3%   4%   54%   11%   14%   22/34/20   25  15.5  5.8/5.8   51%
pro-pro grass       110   3.2   71%  1.42  106/2028   95/1409  1.20   3.2  54%/90%  174/139   9%   5%   59%    7%   18%   13/28/14   36   8.5  5.8/5.8   51%
```
Column definitions:
- **rally**: mean number of shots that landed in. An ace counts 1 and a double fault 0.
- **<=4**: share of points with 4 or fewer shots.
- **gap**: seconds between contacts when both players are behind the baseline.
- **ace**: percentage of serves. **DF**: percentage of service points.
- **nErr / rErr**: per-shot error rate of neutral shots and of all rally shots in matches. These include real pressure, so they are higher than the comfortable-ball calibration.

What the tests assert:
- Integrity: no hung points, no NaN, zero limit violations, every hit within reach (worst lunge 0.45 m = `maxStretch`), hit position = the real ball.
- Rally rhythm:
  - Time between contacts is 1.1–1.6 s at pro and legend level (AO 1.2 s), slower at club, and slower on clay than on grass.
  - Pro rallies average 3–7 shots with at least 55% of points ≤4 shots (research: about 70%), and long rallies exist.
- Shots:
  - Forehand pace and spin are inside the research ranges for each level.
  - The backhand is slower than the forehand.
  - Net clearance is 1.2–1.8 m and depth matches the level.
- Serve:
  - First serves are 50–70% in at every level.
  - Double faults are under 12% (club) and under 6% (pro).
  - Aces are under 4% at rookie level and 5–15% at legend level.
  - The pro server wins 55–75% of points.
- Levels: the legend wins at least 75% of points against a club player (measured 91–95%), and errors fall with level.

At legend level, aces are about 11% and winners about 45% of point endings, which is somewhat winner-heavy. Errors split roughly net/long/wide 30/45/25 at pro level.

## Timings (Node 22, this sandbox)
- `update()`: mean 1.35–1.6 µs per call over about 3.2 M calls in matches. The steady state, including `ball.step`, is about 1.9 µs per frame.
- Planning frames: p50 0.22 ms, p99 2.6 ms. The rare maximum of about 10 ms includes GC. An `onBallHit`/plan event takes 0.28 ms median and 0.4–0.8 ms p95.
- The cooperative zone solve does 2–4 solves plus predicts, about 2–5 ms.
- A headless point costs about 7–13 ms of CPU.
- Allocation: measured in a clean child process after a real headless match, `update()` adds about 28 B per frame over the bare loop. That is one or two V8 number boxes when V8 declines to inline a call; it makes no objects (one `Vector3` is about 96 B) and the test asserts below 48 B.
  - Per-frame paths pass objects, not numbers: `steer(state, req)`, `timeToReach(pos, vel, target, lim)`, `_goTo(vec, …)`, inline angle maths in `_turn`.
  - `pose.splitStep` holds null or a number, so storing a number boxes 16 B, only while hopping.

## Body animator: what my pose does
- **yaw (contract deviation):** `yaw` is the stance facing toward the net and target, not rotated 45–70° toward the hitting side as the brief suggested.
  - The stroke yaw is the net-facing yaw turned up to 0.5 rad toward the opponent's half, and the stance yaw is fixed by the plan.
  - Reasons:
    - The finished body (strokes.js) adds the unit turn and coil itself (serve pelvis 62–80°, forehand 54°).
    - `BODY.contact` offsets are defined in a target-facing frame; with a 60° turn the forehand contact point would be 0.43 m behind the feet.
    - The character report says "Yaw: stance facing (toward net/target); the body does the unit turn itself".
  - The yaw turns to the stance yaw as soon as the plan exists and stays fixed from stroke start through the follow-through, so it is steady from −0.25 to +0.05 s.
  - Turn rate is at most 8 rad/s. Walking faces the walking direction.
- `contactPointFor(type, pose.position, pose.yaw, handed, y)` matches the frozen `contactPoint` at t = 0: p50 0.00 m, p90 0.05 m, maximum 0.45 m on full lunges. In about 58% of rally hits the feet are stopped at contact; hits on the run do happen (p90 contact speed about 5 m/s).
- **Stroke timing:** `stroke.t` runs continuously at dt and is exactly 0 on the contact frame. It restarts (backward jump or type change) only if the plan changes before the freeze. `contactPoint` is frozen from −0.26 s.
- **Serve:** action 'serve' with `ballInHand` true during the walk-in and pre-serve; the stroke starts at −2.0 and the toss fires on the −1.0 frame. pose.position stays at the spot until contact, then drifts into the court.
- **Feed:** `ballInHand` is true until the toss at −0.55 s.
- **split step:** `splitStep` is the time since the hop began, shown for 0.5 s. The hop starts about 0.19 s before the opponent's contact, so it lands at contact.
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
