# TennisVR — build contract (read fully before writing code)

TennisVR is a WebXR tennis game for Meta Quest 3 / 3S (Quest Browser), three.js 0.187, Vite, plain
ES modules, no other runtime dependencies. Repo: /home/user/TennisVR. The reference project for
style and structure is /home/user/ali-sial-786/cricketvr (same author; read its src/ for tone:
short plain-English header comment per file explaining the *why*, small focused modules, unit tests
with `node --test`). Product goals, in priority order:

1. Ball movement exactly like real tennis (flight with drag + Magnus, court bounce, racket impact, net).
2. Feels great in VR: the player moves with the thumbstick, swings the tracked controller as the racket.
3. Looks high quality AND holds 72–90 fps on Quest 3 (mobile GPU).
4. A believable animated opponent whose movement and strokes look like real tennis.

Research notes (read the one relevant to you if it exists yet):
- /tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/research/physics.md
- /tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/research/animation.md

## Ground rules for every worker

- Only create/edit the files listed as yours. Never edit another worker's files, `package.json`,
  `src/core/constants.js` or `src/character/strokeSpec.js` (if you need a change there, say so in
  your final report). Other workers are writing their files at the same time: files you import
  from other modules may not exist yet — code against the contract below.
- No new npm dependencies. No external asset files (models, textures, sounds): everything is
  generated in code (canvas textures, procedural geometry, WebAudio synthesis).
- Pure-logic modules (physics, rules, AI brain, racket maths) must import cleanly in Node
  (no `document`/`window` at module top level) and get tests in `test/<name>.test.js`
  (`node --test test/<name>.test.js`; run only your own tests).
- Hot paths (anything called per frame or per physics sub-step): no allocations — use
  module-level scratch `THREE.Vector3`s etc. Constructors and one-off planning code may allocate.
- SI units. Angles in radians unless a name ends in `Deg`. Spin is an angular-velocity vector
  in rad/s, world frame. Use helpers from `src/core/constants.js` (`rpm`, `radPerSec`, `kmh`, `mps`).
- Don't commit, don't push, don't create docs/markdown files. Finish with a short report:
  files written, exported API (signatures), test results, anything the integrator must know,
  and any contract deviations.

## World frame (also documented in src/core/constants.js — read that file)

- Origin: court centre on the ground under the net. y up. Net is the plane z = 0, running along x.
- NEAR = human's half (z > 0, baseline z = +11.885). FAR = opponent's half (z < 0).
- The human faces −z. `NEAR`/`FAR` strings, `other(side)`, `zSign(side)` come from constants.js.
- `COURT`, `BOUNDS` (walls at |x| = 9.145, |z| = 18.285), `NET`, `netHeightAt(x)`, `BALL`,
  `SURFACES` (`hard|clay|grass`, each `{cor, mu, corX, court, surround, line}`), `GRAVITY`.
- Singles is played; the doubles alleys are painted but out.

## Spin convention

- Topspin for a ball travelling in horizontal direction `d`: ω = k · (up × d), k > 0 (rad/s).
  Backspin is k < 0. Magnus acceleration ∝ ω × v (topspin dips, backspin floats).
- Sidespin = ω_y. Positive ω_y curves the ball to the LEFT of its direction of travel.

## Module map and contracts

### src/core/constants.js (exists — orchestrator)
### src/character/strokeSpec.js (exists — orchestrator) stroke timings, body reach, yaw convention.

### PHYSICS CORE (worker: physics) — pure, Node-testable
`src/physics/flight.js`
- `aero(speed, spinRate) -> {cd, cl}` (may return into a shared object)
- `acceleration(velocity, spin, out) -> out` gravity + drag + Magnus.
- `stepFlight(state, dt)` advances `{position, velocity, spin}` in place (≥ 2nd-order
  integrator), including spin decay.
- `spinVector(dirHorizontal, topspin, sidespin, out)` builds ω from the convention above.
- `spinComponents(velocity, spin) -> {topspin, sidespin}` inverse (for HUD read-outs).

`src/physics/bounce.js`
- `bounce(state, surface) -> {speedIn, speedOut, slid, angleIn, angleOut}`; mutates velocity and
  spin for a ball touching the ground with velocity.y < 0. Slide/grip model (Cross): normal
  COR falling with impact speed, Coulomb sliding, grip with tangential restitution, spin change.

`src/physics/net.js`
- `collideNet(prevPosition, state, radius = BALL.radius) -> null | {kind: 'tape'|'mesh'|'post', position}`
  call after each sub-step; resolves contact with the net band/cord (ball can trickle over or
  fall back — realistic net-cord behaviour), the net mesh (kills almost all speed, ball drops),
  the posts. Mutates state.

`src/physics/ballSim.js`
- `class BallSim { constructor({surface}); state; time; active; resting;`
  `launch(position, velocity, spin)`; `setSurface(surface)`;
  `step(dt, events)` — advances by dt using fixed internal sub-steps (≤ 1/500 s), pushes plain
  event objects into the `events` array:
  `{type:'bounce', position:Vector3 (new, ok to allocate on events), speedIn, speedOut, count}`,
  `{type:'net', kind, position}`, `{type:'wall', position}` (hit a boundary wall at BOUNDS; ball
  rebounds softly), `{type:'rest'}` (ball has stopped; `active=false`);
  `acceleration(out)` current total acceleration (for the racket sweep). }`
- `predict(state, surface, opts) -> Prediction` runs a copy forward. opts: `{maxTime=6,
  maxBounces=2, sample=1/60}`. `Prediction = {samples: Float32Array-backed or array of
  {t, x,y,z, vx,vy,vz}, events:[{type,t,position,velocity (after)}], duration}` plus helpers
  `sampleAt(pred, t, outPos, outVel)`, `firstBounce(pred)`, `crossTime(pred, planeZ)`.

`src/physics/shotSolver.js`
- `solveShot({from, target, speed, topspin=0, sidespin=0, surface, loft='low'|'high'}) ->
  null | {velocity, spin, flightTime, apex, netClearance, landing}`: launch velocity so the FIRST
  BOUNCE is at `target` (y ignored) for the given launch speed. `netClearance` = ball-bottom
  height above the net top where it crosses z=0 (negative ⇒ hits net).
- `solveShotByClearance({from, target, clearance, topspin, sidespin, surface}) -> same`:
  finds the speed + angle that clears the net top by `clearance` and lands on target.
- `solveToss({from, to, time}) -> velocity`: ball released at `from` passes through `to` after `time` s.

### RACKET (worker: racket) — pure maths + one mesh file
Racket frame: origin at the butt cap centre, +Y along the handle toward the tip, strings in the
XY plane (normal ±Z), +X across the head.
`src/racket/racketSpec.js` — `RACKET` (length 0.685, mass, balance, swingweight, twistweight,
head dims, grip origin (palm centre ≈ 0.10 m from the butt), sweet-spot Y…), exported derived inertia.
`src/racket/racketRig.js`
- `class RacketRig { constructor({hand, trims}); setHand(hand); setTrims({rollDeg, pitchDeg, offsetMm});`
  `update(gripPoseWorld | null, dt)` — gripPoseWorld = `{position, quaternion}` of the WebXR
  *grip space* already in WORLD coordinates (the integrator applies the locomotion rig
  transform). WebXR grip space: −Z runs along a held rod toward the thumb; +X is the back of the
  right hand (−X the back of the left). The racket's +Y is grip −Z; string normal ∥ grip X.
  `pose {position, quaternion, matrix}`, `prevPose`, `valid`, `linearVelocity`, `angularVelocity`,
  `pointVelocity(pointWorld, out, originOverride?)`, `headSpeed` (speed of the string centre), `reset()` }`.
  One-Euro filtering like cricketvr's BatRig (jitter-free when still, ~no lag in a swing).
  Velocities must include locomotion (they are derived from world poses).
- `mountMatrix(hand, trims)`; `gripPoseForRacket(racketMatrix, hand, trims) -> {position, quaternion}`
  (inverse mapping, used by tests and scripted demo swings).
`src/racket/racketPhysics.js`
- `racketSdf(pLocal)`, `sweepBall(ball {position, velocity}, prevPose, curPose, dt, accel:Vector3,
  radius) -> null | {tau, time, pointWorld, normalWorld, pointLocal, normalLocal, ballCenter, racketMatrix}`
  continuous collision vs strings (thin elliptical bed), frame hoop, throat/handle.
- `resolveImpact({ballVelocity, ballSpin, racketPointVelocity, contact, swingScale=1}) ->
  {velocity, spin, cor, normalSpeed, exitSpeed, quality:{region:'sweet'|'strings'|'frame'|'throat'|'handle',
  offCentre (m), along (m from head centre)}, sting (0..1), separating}` — free-racket effective
  mass at the impact point, ball–string COR, tangential grip/string snap-back for spin, incoming spin.
- `impactHaptics(result) -> {intensity 0..1, duration ms}`.
`src/racket/racketModel.js` — `createRacketMesh({colors?}) -> THREE.Group` in the racket frame;
  ≤ 6 draw calls, strings as an alpha-tested canvas texture or line grid, modern graphite look.

### RULES (worker: rules) — pure
`src/game/score.js`
- `class MatchScore { constructor({setsToWin=1 (best of 1 → 1, best of 3 → 2), tiebreakAt=6,
  firstServer=NEAR}); pointWonBy(side) -> events[] ('game','set','match','tiebreak-start',
  'change-ends' …); server; serveSide ('deuce'|'ad'); isTiebreak; isOver; winner;`
  `pointsText()` ('15–30', 'Deuce', 'Advantage You'… give raw too: `callText(perspectiveSide)`),
  `games`, `sets` (array of [near, far] per set), `snapshot()` plain object for the scoreboard }`.
  Standard tennis: games to 4 points win by 2, sets to 6 win by 2, 7-point tiebreak at 6–6,
  tiebreak serve rotation (1 then 2-2…), serve side alternation.
`src/game/referee.js`
- `class Referee { constructor({server, serveSide, serveNumber=1});`
  `phase` ('serve' | 'serveFlight' | 'rally' | 'over');
  `onHit(side)`, `onBounce(position)`, `onNet(kind)`, `onWall()`, `onRest()` each return
  `null | Decision`; `Decision = {type:'fault'|'let'|'point', winner?, reason, call}`
  reasons: 'ace','service-winner','winner','out','net','double-bounce','double-fault',
  'double-hit','volleyed-serve'…; `call` is the short text to show/say ('OUT','FAULT','LET',
  'DOUBLE FAULT','NET' or '').`
  `isIn(position, {service?: {server, serveSide}})` exported helper: singles court, lines are in
  (ball centre within the line's outer edge + 0.03 m footprint).
  Serve must land in the diagonally opposite service box; net-cord serve that lands in → let;
  serve fault #1 → second serve; #2 → double fault. Rally: ball must bounce in the opponent's
  court; second bounce or wall after a good bounce → point to the hitter; hitting your own shot
  again before the opponent → 'double-hit'. Volleys allowed (not on the serve).

### WORLD (worker: world) — rendering
`src/world/world.js`
- `createWorld(scene, {surface='hard', quality='high'|'low'}) -> { group, setSurface(id),
  update(dt, time), scoreboard: {mesh-anchor Object3D + size} , addBounceMark(position, speed),
  cheer(level 0..1), setNight?(bool) }`
  Court (exact dimensions, painted lines incl. doubles alleys), net (alpha-tested mesh texture,
  white tape, centre strap, posts, singles sticks), surround, back/side fences with sponsor-free
  windscreens, umpire chair, benches, low stadium stands with an INSTANCED crowd, sky dome,
  light. Looks like a real show court at golden hour or bright day.
`src/world/ballView.js`
- `class BallView { constructor(scene); update(position, spin, dt, visible); }` optic-yellow felt
  ball with seam texture that visibly rotates with spin, soft blob shadow on the ground
  (essential depth cue), short speed-dependent motion streak that stays subtle.
Performance budget for the whole scene on Quest 3: ≤ 120 draw calls, ≤ 250k triangles, no
real-time shadow maps (bake/blob shadows), ≤ 3 lights (prefer hemisphere + 1 directional),
textures ≤ 2048² and generated on canvas, materials mostly MeshLambert/MeshBasic with baked
shading; MeshStandard only where it clearly pays off. Static geometry merged per material;
`matrixAutoUpdate=false` on static meshes.

### CHARACTER (worker: character) — rendering + animation
`src/character/playerBody.js`
- `class PlayerBody { constructor({handed='right', colors:{shirt, shorts, skin, hair, shoes, racket}});`
  `group` (add to scene); `update(dt, pose)`; `racketHead(out)` world position of the string centre;
  `tossHand(out)` world position of the ball when held for the serve; `dispose()` }`
- `pose` is produced by the AI brain (below). The body must make the racket's string centre pass
  through `pose.stroke.contactPoint` at `pose.stroke.t === 0`, moving along `swingDir` with a
  racket path that matches the stroke (low-to-high for topspin, high-to-low for slice), using
  the timings in `src/character/strokeSpec.js` (you may tune the numeric values in your report;
  don't rename keys).
- Procedural humanoid: jointed skeleton (pelvis, spine, chest, neck/head, shoulders, elbows,
  wrists, hips, knees, ankles), athletic proportions for BODY.height, tennis kit, cap or hair,
  racket in hand (use `createRacketMesh` from src/racket/racketModel.js if present at runtime via
  a constructor option `racketMesh`, else a simple built-in one). ≤ 25 draw calls per body.
- Animation layers: locomotion from `pose.velocity` relative to `pose.yaw` (ready stance with
  knee bend and racket in front, side shuffle, crossover, forward/back run, with stride phase
  driven by distance travelled so feet don't skate), split-step hop, strokes (forehand, two-handed
  backhand, slice, volleys, overhead, serve with toss, trophy pose, racket drop, leg drive,
  pronation, landing), reactions (`action:'celebrate'|'dejected'`), walking, head tracks `pose.lookAt`.

### AI BRAIN (worker: ai) — pure, Node-testable
`src/ai/aiPlayer.js`
- `class AIPlayer { constructor({side, skill ('rookie'|'club'|'pro'|'legend'), surface, handed='right',
  rng = Math.random, cooperative=false}); pose (PlayerPose, updated in place);`
  `beginPoint({serving, serveSide, serveNumber, receiving})` — walk/reset to the right spot;
  `onBallHit({by, state:{position, velocity, spin}, serve:boolean})` — a new trajectory exists
  (called for both players' hits); `onBounce({position})`; `onPointOver({winner, reason})`;
  `update(dt, ctx) -> null | Action`; ctx = `{time, ball: {position, velocity, spin} | null,
  ballLive: boolean, opponentPosition: Vector3, phase: 'idle'|'serve'|'rally'|'over'}`.
  `Action = {type:'toss', position, velocity} | {type:'hit', position, velocity, spin, stroke, serve:boolean}`
  The integrator applies actions to the ball (`ball.launch(...)`) and tells the referee. }`
- `PlayerPose = { side, handed, position:Vector3 (feet, y=0), velocity:Vector3, yaw (see
  strokeSpec.forwardOf), lookAt:Vector3, action:'idle'|'ready'|'move'|'stroke'|'serve'|'walk'|
  'celebrate'|'dejected', stroke: null | {type (key of STROKES), contactPoint:Vector3, t (s
  relative to contact), swingDir:Vector3 (unit, outgoing ball direction), topspin (-1 slice … +1
  heavy topspin), power 0..1}, splitStep: null | seconds since the hop began, ballInHand:boolean }`
- Behaviour must look and play like a real player of that level: reaction delay after the
  opponent's contact, split step timed to the opponent's contact, acceleration/top-speed limits,
  recovery toward the bisector of the opponent's possible shots, stroke choice by ball height /
  side / time available, shot selection with realistic speed, spin, net clearance, depth and
  direction distributions, errors that grow when stretched, late or rushed, serve placement
  (T / body / wide), first vs second serve. Outgoing shots come from `solveShot*` with humanly
  possible speed/spin, so the flight is always physically real. `cooperative` = rally-practice
  partner (feeds comfortable balls back to the human, rarely misses).

### PLAYER / XR INPUT (worker: player)
`src/player/xrInput.js`
- `class XRInput { update(frame, refSpace); hands: {left, right} each null | {grip:{position,
  quaternion} (reference space), aim:{position, quaternion}, stick:{x, y}, trigger 0..1, squeeze
  0..1, buttons:{a, b, stick} booleans, pressed:{trigger, squeeze, a, b, stick} (true only on the
  frame it went down), released:{…}, source}; head:{position, quaternion}; pulse(hand, intensity, ms) }`
`src/player/locomotion.js`
- `class Locomotion { constructor(rig: THREE.Group /* camera's parent */, opts);`
  `update(dt, {move:{x,y}, turn:{x}, headYaw (in rig space), headLocal:Vector3}, {locked, bounds})`;
  thumbstick movement relative to head direction, analog speed up to a real sprint (≈ 6.5 m/s)
  with quick but finite acceleration, snap turn (30°/45°) or smooth turn, rotation about the
  HEAD position not the rig origin; collision with walls (BOUNDS) and the net (player's head
  stays at z ≥ 0.35 on the near half); `teleport(headTarget:Vector3, yaw)`; `velocity` (world);
  `headWorld(out)`; `settings {moveSpeed, turnMode, snapDeg, …}` }`
`src/player/comfort.js` — `class Vignette { constructor(camera); update(dt, speed, turning); setEnabled() }`
  cheap tunnelling vignette attached to the camera that fades in with locomotion speed, and a
  `FadeScreen` (fade to black / back for teleports between points).
`src/player/serveToss.js`
- `class ServeToss { arm(); disarm(); armed; holding; update(dt, offHandWorldPose | null,
  {trigger, squeeze}, {assist:boolean, headWorld, forwardDir}) -> null | {type:'toss', position, velocity};`
  `ballPosition(out)` while held }` — the ball sits in the off hand while serving; the player
  holds trigger or grip and releases during an upward lift: the ball leaves with the hand's
  smoothed velocity (a real toss). With `assist`, a weak or crooked release is blended toward an
  ideal toss (apex ≈ 0.5–0.7 m above a comfortable contact point, slightly in front).
`src/player/hands.js` — `createHandMesh(hand)` minimal stylised glove/hand for the off hand.

### UI + AUDIO (worker: ui)
`src/ui/settings.js` — `loadSettings()`, `saveSettings()`, `DEFAULT_SETTINGS`, `bindSettingsPanel(root, settings, onChange)`.
  Settings keys: `hand ('right'|'left')`, `mode ('match'|'rally'|'serve')`, `difficulty
  ('rookie'|'club'|'pro'|'legend')`, `surface ('hard'|'clay'|'grass')`, `sets (1|3)`,
  `turnMode ('snap'|'smooth')`, `snapDeg (30|45)`, `vignette (bool)`, `moveSpeed (0.6–1.3)`,
  `gripRollDeg`, `gripPitchDeg`, `gripOffsetMm`, `swingScale (0.6–1.2)`, `tossAssist (bool)`,
  `volume (0–1)`, `voice (bool)`.
`index.html` — landing page (title, how to play, controls table, settings panel, `#vr-slot` for the
  Enter VR button, `#app` canvas container, `#status`), styled to a high standard, works on
  desktop and in the Quest browser's 2D window. Script entry: `/src/main.js` (integrator writes it).
`src/ui/scoreboard.js` — `class Scoreboard { constructor(); mesh (PlaneGeometry w/ CanvasTexture);
  set(snapshot, extras) ; draw() }` broadcast-style tennis scoreboard: names, sets, games, points,
  server dot, plus a line for serve speed / rally length.
`src/ui/callout.js` — `class Callout { constructor(); object3D; show(text, {sub, color, seconds}); update(dt, camera) }`
  big world-space toast in front of the player ('OUT', 'ACE 187 km/h', 'GAME', '30–15') that eases in/out.
`src/ui/vrMenu.js` — `class VRMenu { constructor({items}); object3D; open(anchorPose); close(); isOpen;
  update(aimPoseWorld {position, quaternion}, triggerPressed:boolean) -> null | action id; }`
  in-VR panel with a laser pointer + hover highlight: Resume, Restart match, Mode, Difficulty,
  Surface, Hand, Exit. Canvas-texture based, crisp at 1–1.5 m.
`src/audio/audio.js` — `class GameAudio { constructor(); resume(); setVolume(v); setListener(position, forward, up);`
  `hit({speed, quality ('sweet'|'strings'|'frame'), position})`, `bounce({speed, surface, position})`,
  `net({kind, speed, position})`, `crowd(kind: 'ambient'|'applause'|'bigApplause'|'gasp'|'groan')`,
  `say(text)` (umpire: SpeechSynthesis when available, silent otherwise), `step?()` }`
  All sounds synthesised with WebAudio (no files), spatialised (PannerNode HRTF or equalpower —
  choose what is cheap on Quest), convincing tennis "pop" with string ping for clean hits.

### INTEGRATION (worker: integrator, later)
`src/main.js`, `src/game/game.js`, `src/game/ballEntity.js`, `src/game/demoMode.js` — XR session,
locomotion rig, racket rig + collision, serve flow for both players, referee + score, AI, world,
UI, audio, haptics; desktop (non-XR) mode = AI-vs-AI exhibition with a broadcast camera.
