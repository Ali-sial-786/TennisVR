# PHYSICS worker report (src/physics/*) — final. 62 tests pass. Read the source headers for full detail.

flight.js
- aero(speed, spinRate, out?, env?) -> {cd, cl, S} (shared object by default)
- acceleration(velocity, spin, out, env = AIR) -> out
- stepFlight(state, dt, env = AIR): RK4, in place, includes spin decay, no allocations
- spinVector(dirHorizontal, topspin, sidespin = 0, out, gyro = 0) -> out  (topspin: ω = topspin·(up × d); sidespin ω_y > 0 curves left; gyro = spin about d)
- spinComponents(velocity, spin, out = {}) -> {topspin, sidespin, gyro}
- liftCoefficient(S, cap), dragConstant(env), VACUUM, LIFT_KNEE. env = optional {density, cd, clMax, spinDecay, gravity} override.

bounce.js
- bounce(state, surface, out?) -> {speedIn, speedOut, slid, angleIn, angleOut, cor, normalSpeed} (velocity+spin only; shared object unless out)
- contactImpulse(velocity, spin, nx, ny, nz, e, mu, ex = 0, twistKeep = 1) -> 0|1|2; effectiveCor(surface, normalSpeed, sinIncidence); BOUNCE_TUNING

net.js
- collideNet(prevPosition, state, radius = BALL.radius) -> null | {kind:'tape'|'mesh'|'post', position, tau, speed, nx, ny, nz} (shared object)
- netContact, netGap, resolveNetContact, cordAxisHeight(x), NET_TUNING

ballSim.js
- class BallSim { constructor({surface = SURFACES.hard, env = AIR, net = true, walls = true}) }
  fields: state {position, velocity, spin}, time (s since launch), active, resting, rolling, out, bounces, netEnabled, wallsEnabled
  methods: launch(position, velocity, spin), setSurface(surface), step(dt, events = null), acceleration(out), copyState(out), stop()
  events pushed by step:
   {type:'bounce', time, position, velocity, velocityIn, spin, speedIn, speedOut, count, slid, angleIn, angleOut, cor, rolling, surface}
   {type:'net', kind, time, position, velocity, velocityIn, speed}
   {type:'wall', time, position, velocity, velocityIn, speed, over}
   {type:'rest', time, position, velocity}
- predict(state, surface = SURFACES.hard, {maxTime = 6, maxBounces = 2, sample = 1/60, net = true, walls = true, env, into}) -> Prediction
   {samples: Float64Array stride 7 (t,x,y,z,vx,vy,vz), count, stride, duration, final:{resting,out,active}, events (sim events + t)}
- sampleAt(pred, t, outPos, outVel), firstBounce(pred), bounceEvents(pred), crossTime(pred, planeZ, after = 0) -> t|null,
  heightCrossings(pred, y, {afterBounce = 0}) -> [t…], netCrossing(pred) -> {t, x, y, clearance}|null
- herm, hermRoot, ROLLING_DECEL, SIM_TUNING

shotSolver.js
- solveShot({from, target, speed, topspin = 0, sidespin = 0, gyro = 0, surface, loft = 'low'|'high'|'any', allowNet = false, env})
- solveShotByClearance({from, target, clearance, topspin, sidespin, gyro, surface, env, maxSpeed = 75})
  both -> null | {position, velocity, spin, speed, elevation, azimuth, flightTime, apex, netClearance, netCrossing, landing (y = R), landingVelocity, loft?}
- solveToss({from, to, time, spin = null, env}) -> Vector3
- SOLVER_TUNING, SOLVER_STATS

Notes
- time resets at launch(); step() is a no-op once active is false. Ball clearing the fence emits wall {over:true}, sets out, no rest event.
- A ball launched lying on the court (y ≤ R, |vy| < 0.25) rolls instead of bouncing.
- predict counts bounces from the start of that prediction; shared scratch sim; fresh result object unless `into`.
- Solver spin args are rad/s (radPerSec(rpm)). netClearance is for the ideal no-net flight; < ~2 cm can still clip the cord.
- Shared return objects: bounce() info, collideNet() hit, aero().
- Costs: BallSim.step(1/72) ≈ 2 µs; predict ≈ 0.2–0.5 ms; solves ≈ 0.2–0.6 ms typical (p99 ≈ 3 ms).
- Accuracy: Cross tables T1–T7 within tolerance (≤ 1.3 %); ITF drop test 1.405 m; CPR hard 41.9 / clay 22.9 / grass 46.9.
- Tuning knobs: AIR, SURFACES, BOUNCE_TUNING, NET_TUNING, SIM_TUNING, ROLLING_DECEL, SOLVER_TUNING. If bounces look low in play: AIR.clMax 0.35 → 0.30.
