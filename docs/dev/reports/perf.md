# PERFORMANCE pass report (src/physics/*, src/ai/*, src/character/*, tools/bench.mjs)

A seeded match plays bit-identically before and after (the aiMatch stats table is byte-for-byte the same).
Re-measure with `node tools/bench.mjs [--points N] [--only step,match,body] [--pairs pro,legend,coop]`.

## How
- Each AI has a resumable Predictor: onBallHit flies only as far as needed at once (to the first bounce), update() flies 40
  intervals of 1/60 s per call. Shot solving runs as generators: a SolveJob flies at most 1,500 RK4 steps per update().
- Nothing random is deferred (the shared rng is drawn at the original moments), so slicing gives the same result bit for bit.
- Doubles crossing non-inlined calls go through typed-array scratch; Math.hypot (allocates in V8) replaced by src/physics/hypot.js.
- Public APIs unchanged (additions only).

## AI call cost (desktop Node, 60 points per pairing, 1/72 s) — median / p99.9 / max, calls over 0.6 ms
| | Before | After |
|---|---|---|
| pro update | 0.34 µs / 0.35 ms / 4.2 ms, 42 | 0.25 µs / 0.29 ms / 1.3 ms, 1 |
| pro onBallHit | 0.32 / 1.30 / 1.30 ms, 8 | 0.08 / 0.23 / 0.23 ms, 0 |
| coop update | p99.9 2.63 ms, max 18 ms, 4,195 | p99.9 0.41 ms, max 6.8 ms, 87 |
Remaining maxima are GC pauses.

## Garbage
| | Before | After |
|---|---|---|
| BallSim.step(1/72) alone | 861 B/step | 3.5 B |
| in-match step, no ball event | ~2.5 KB/frame | ≤ 16 B |
| AI update(), steady frames | 176–672 B | ~16–32 B |
| onBallHit (predict) | 370–500 KB | 0.6–3 KB |
| PlayerBody.update | 4.2–4.8 KB | 2.3–2.5 KB (idle ≈ 1.4 KB) |

## One visible difference
For a few frames after the stroke commits (−0.26 s) the swing direction/spin/power shown is provisional until the solve finishes
(p50 0 frames, p90 3 frames; ~6 for the cooperative partner). Outcomes are unaffected.

## Remaining hot spots
- Planning garbage ~1–3 KB per hit (generator objects, solver results, bounce events).
- Body: locomotion BaseLayer.update (~650 B), armIK/elbowPole/handFor (~400 B), trunkAt (~240 B).
- JIT warm-up: the first minutes of play run less optimised code that boxes more.
