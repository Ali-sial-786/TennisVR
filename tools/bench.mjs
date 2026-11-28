// Performance bench for the physics and the AI brain (Node, no browser).
//
//   node tools/bench.mjs [--points 80] [--hz 72] [--only step,match,body] [--pairs pro,legend,coop]
//
// Prints, for (a) BallSim.step(1/hz) alone, (b) AI-vs-AI headless matches
// (test/helpers/headlessMatch.js, the game's reference wiring, at 1/hz) and
// (c) the animated body (PlayerBody.update) replaying both players' recorded
// poses from such a match:
//   - cost per call: median / p99 / p99.9 / max, and how many calls exceeded
//     0.6 ms and 1 ms (AIPlayer.update, onBallHit, onBounce, and the per-frame
//     sum of one AI's calls);
//   - bytes allocated per call / per frame.
//
// Method.
//   Time: performance.now() around every call, after a warm-up run of the same
//   pairing (instrumented the same way) so the JIT has settled. Max values
//   include the odd GC pause and whatever else the machine is doing.
//   Allocation: the process re-runs itself with --expose-gc and a fixed 64 MB
//   young generation (--min/--max-semi-space-size), so a scavenge is rare and
//   V8's used-heap counter rises by exactly the bytes allocated (bump
//   allocation); --single-threaded-gc stops concurrent sweeping from moving
//   the counter behind our back. The counter is read through Node's v8
//   binding buffer, which allocates nothing (an empty pair of reads measures
//   0 B in >99% of samples, 16 B otherwise). (a) runs thousands of steps
//   between two counter reads after a forced gc(); (b) reads the counter
//   around every single call and subtracts the cost of an empty pair of reads
//   (its minimum: 0); the rare sample that spans a scavenge comes out negative
//   and is dropped. Per-call readings can carry a constant ~16 B in some JIT
//   states of the wrapped call site (seen on BallSim.step: 16 B per call
//   wrapped, 0.00 B in a batch of unwrapped calls, nothing in the sampling heap
//   profiler), so read small numbers as "<= 16 B". "Steady state" = frames in
//   which the AI did no planning (no prediction or solver work, no event),
//   identified by AIPlayer.counters.planWork when the AI exposes it (else:
//   frames without onBallHit/onBounce), and ball steps without a ball event.
// A run takes ~1-2 minutes; numbers on the Quest 3 are ~4-6x higher.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (typeof globalThis.gc !== 'function') {
  const r = spawnSync(process.execPath, ['--expose-gc', '--no-deprecation', '--single-threaded-gc', '--min-semi-space-size=64', '--max-semi-space-size=64', fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const POINTS = Number(opt('points', 80));
const HZ = Number(opt('hz', 72));
const ONLY = opt('only', 'step,match,body').split(',');
const PAIRS = opt('pairs', 'pro,legend,coop').split(',');

const THREE = await import('three');
const { BallSim } = await import('../src/physics/ballSim.js');
const { HeadlessMatch } = await import('../test/helpers/headlessMatch.js');
const { mulberry32 } = await import('../src/ai/random.js');

// Heap counter. process.memoryUsage() allocates its result object after it
// samples, so a pair of reads around a call carries a 0..160 B bias that
// depends on how the JIT treated the call site; Node's v8 binding fills a
// Float64Array instead and allocates nothing (fallback: memoryUsage).
let heap = () => process.memoryUsage().heapUsed;
try {
  const b = process.binding('v8');
  const buf = b.heapStatisticsBuffer;
  const idx = b.kUsedHeapSizeIndex;
  const upd = b.updateHeapStatisticsBuffer;
  if (buf && typeof idx === 'number' && typeof upd === 'function') {
    heap = () => {
      upd();
      return buf[idx];
    };
  }
} catch {
  // keep memoryUsage
}
const sortNum = (a) => Float64Array.from(a).sort();
const q = (s, p) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN);
const meanOf = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const ms = (x) => (x < 0.01 ? `${(x * 1000).toFixed(2)} us` : `${x.toFixed(3)} ms`);
const pad = (s, n) => String(s).padStart(n);

function timeRow(label, arr) {
  const s = sortNum(arr);
  let over6 = 0, over10 = 0;
  for (const x of s) {
    if (x > 0.6) over6++;
    if (x > 1) over10++;
  }
  return `${label.padEnd(30)}${pad(s.length, 9)}${pad(ms(q(s, 0.5)), 11)}${pad(ms(q(s, 0.99)), 11)}${pad(ms(q(s, 0.999)), 11)}${pad(ms(s[s.length - 1] ?? NaN), 11)}${pad(over6, 7)}${pad(over10, 6)}`;
}
const TIME_HEAD = `${'call'.padEnd(30)}${pad('calls', 9)}${pad('median', 11)}${pad('p99', 11)}${pad('p99.9', 11)}${pad('max', 11)}${pad('>0.6ms', 7)}${pad('>1ms', 6)}`;

function bytesRow(label, arr) {
  const s = sortNum(arr);
  return `${label.padEnd(34)}${pad(s.length, 9)}${pad(meanOf(arr).toFixed(1), 10)}${pad(q(s, 0.5).toFixed(0), 8)}${pad(q(s, 0.9).toFixed(0), 8)}${pad(q(s, 0.99).toFixed(0), 8)}${pad(q(s, 0.999).toFixed(0), 9)}`;
}
const BYTES_HEAD = `${'bytes allocated'.padEnd(34)}${pad('samples', 9)}${pad('mean B', 10)}${pad('p50', 8)}${pad('p90', 8)}${pad('p99', 8)}${pad('p99.9', 9)}`;

// --- (a) BallSim.step alone ------------------------------------------------------
function benchStep() {
  const dt = 1 / HZ;
  const rng = mulberry32(12345);
  // rally-like launches from behind either baseline: drives, lobs, slices,
  // a few net cords and balls that roll to rest or reach the fence
  const shots = [];
  for (let i = 0; i < 400; i++) {
    const zs = rng() < 0.5 ? 1 : -1;
    const speed = 12 + 36 * rng();
    const el = (-2 + 20 * rng()) * (Math.PI / 180);
    const az = (rng() - 0.5) * 0.25;
    const top = -150 + 600 * rng();
    const v = new THREE.Vector3(Math.sin(az) * Math.cos(el) * speed, Math.sin(el) * speed, -zs * Math.cos(az) * Math.cos(el) * speed);
    const h = Math.hypot(v.x, v.z);
    shots.push({ p: new THREE.Vector3((rng() - 0.5) * 8, 0.4 + 2 * rng(), zs * (11 + 2 * rng())), v, w: new THREE.Vector3((top * -v.z) / h, (rng() - 0.5) * 60, (top * v.x) / h) });
  }
  const sim = new BallSim();
  const frames = Math.round(3 * HZ);
  const events = [];
  const run = (withEvents, times) => {
    let n = 0;
    for (const s of shots) {
      sim.launch(s.p, s.v, s.w);
      for (let f = 0; f < frames && sim.active; f++) {
        events.length = 0;
        if (times) {
          const t0 = performance.now();
          sim.step(dt, withEvents ? events : null);
          times.push(performance.now() - t0);
        } else sim.step(dt, withEvents ? events : null);
        n++;
      }
    }
    return n;
  };
  for (let k = 0; k < 5; k++) run(true, null); // warm up
  const times = [];
  run(true, times);
  const bytes = (withEvents) => {
    let total = 0, n = 0;
    for (let k = 0; k < 5; k++) {
      globalThis.gc();
      const h0 = heap();
      const m = run(withEvents, null);
      const d = heap() - h0;
      if (d >= 0) {
        total += d;
        n += m;
      }
    }
    return total / n;
  };
  console.log(`\n(a) BallSim.step(1/${HZ}) alone: ${shots.length} rally-like launches, up to 3 s each (flight, bounces, net, walls, rolling, rest)`);
  console.log(TIME_HEAD);
  console.log(timeRow(`BallSim.step(1/${HZ})`, times));
  console.log(`bytes/step: ${bytes(false).toFixed(1)} B without an events array, ${bytes(true).toFixed(1)} B with one (bounce/net/wall event objects included)`);
}

// --- (b) AI-vs-AI headless match ---------------------------------------------------
const PAIRINGS = {
  pro: { near: { skill: 'pro' }, far: { skill: 'pro' }, surface: 'hard', seed: 13 },
  legend: { near: { skill: 'legend' }, far: { skill: 'legend' }, surface: 'hard', seed: 4 },
  club: { near: { skill: 'club' }, far: { skill: 'club' }, surface: 'hard', seed: 12 },
  clay: { near: { skill: 'pro' }, far: { skill: 'pro' }, surface: 'clay', seed: 16 },
  coop: { near: { skill: 'club', cooperative: true }, far: { skill: 'club', cooperative: true }, surface: 'hard', seed: 21 },
};

function makeMatch(key) {
  const p = PAIRINGS[key];
  return new HeadlessMatch({ near: p.near, far: p.far, surface: p.surface, seed: p.seed, dt: 1 / HZ });
}

const planWork = (ai) => (ai.counters && typeof ai.counters.planWork === 'number' ? ai.counters.planWork : NaN);

// Wrap the calls of one match. mode 'time' records durations, 'bytes' heap deltas.
function instrument(m, mode, out, cal) {
  const measure = mode === 'time' ? () => performance.now() : heap;
  const sides = ['near', 'far'];
  const frameKey = () => m.time;
  for (const side of sides) {
    const ai = m.players[side];
    const acc = { key: NaN, sum: 0, work0: planWork(ai), event: false };
    const flush = () => {
      if (Number.isNaN(acc.key)) return;
      out.frame.push(acc.sum);
      const w = planWork(ai);
      const steady = Number.isNaN(w) ? !acc.event : !acc.event && w === acc.work0;
      if (steady) out.steady.push(acc.sum);
      acc.work0 = w;
      acc.sum = 0;
      acc.event = false;
    };
    const wrap = (name, list, isEvent) => {
      const orig = ai[name].bind(ai);
      ai[name] = (a, b) => {
        const k = frameKey();
        if (k !== acc.key) {
          flush();
          acc.key = k;
        }
        const t0 = measure();
        const r = orig(a, b);
        const d = measure() - t0 - cal;
        if (mode === 'time' || d >= 0) {
          list.push(d);
          acc.sum += d;
        } else out.dropped++;
        if (isEvent) acc.event = true;
        return r;
      };
    };
    wrap('update', out.update, false);
    wrap('onBallHit', out.onBallHit, true);
    wrap('onBounce', out.onBounce, true);
    out.flushers.push(flush);
  }
  const step = m.ball.step.bind(m.ball);
  m.ball.step = (dt, ev) => {
    const n0 = ev ? ev.length : 0;
    const t0 = measure();
    const r = step(dt, ev);
    const d = measure() - t0 - cal;
    if (mode === 'time' || d >= 0) {
      out.step.push(d);
      // frames with a bounce/net/wall event allocate the event objects
      if (!ev || ev.length === n0) out.stepSteady.push(d);
    } else out.dropped++;
    return r;
  };
}

function benchMatch() {
  // cost of an empty pair of heap reads (it allocates the result objects)
  const c = new Float64Array(4000);
  for (let i = 0; i < c.length; i++) {
    const h0 = heap();
    c[i] = heap() - h0;
  }
  const cal = c.sort()[0]; // the reader's own cost (0 with the binding reader)
  for (const key of PAIRS) {
    if (!PAIRINGS[key]) continue;
    // warm up the JIT, instrumentation included (fresh wrappers would
    // otherwise run unoptimised, and allocate, at the start of the window)
    const warm = Math.max(10, POINTS >> 2);
    for (const mode of ['time', 'bytes']) {
      const w = makeMatch(key);
      instrument(w, mode, { update: [], onBallHit: [], onBounce: [], frame: [], steady: [], step: [], stepSteady: [], flushers: [], dropped: 0 }, 0);
      w.play(warm);
    }
    const T = { update: [], onBallHit: [], onBounce: [], frame: [], steady: [], step: [], stepSteady: [], flushers: [], dropped: 0 };
    const mt = makeMatch(key);
    instrument(mt, 'time', T, 0);
    const w0 = performance.now();
    mt.play(POINTS);
    const wall = performance.now() - w0;
    for (const f of T.flushers) f();
    const B = { update: [], onBallHit: [], onBounce: [], frame: [], steady: [], step: [], stepSteady: [], flushers: [], dropped: 0 };
    const mb = makeMatch(key);
    globalThis.gc();
    instrument(mb, 'bytes', B, cal);
    mb.play(POINTS);
    for (const f of B.flushers) f();
    const ctr = mt.players.near.counters;
    console.log(`\n(b) ${key}: ${PAIRINGS[key].near.skill}-${PAIRINGS[key].far.skill} ${PAIRINGS[key].surface}${PAIRINGS[key].near.cooperative ? ' cooperative' : ''}, ${POINTS} points at 1/${HZ} s, seed ${PAIRINGS[key].seed}: ${(wall / POINTS).toFixed(1)} ms CPU per point (instrumented); near player: ${ctr.hits} hits, ${ctr.plans} plans, ${ctr.resyncs} resyncs`);
    console.log(TIME_HEAD);
    console.log(timeRow('AIPlayer.update', T.update));
    console.log(timeRow('AIPlayer.onBallHit', T.onBallHit));
    console.log(timeRow('AIPlayer.onBounce', T.onBounce));
    console.log(timeRow('one AI, all calls in a frame', T.frame));
    console.log(timeRow('BallSim.step (in the match)', T.step));
    console.log(BYTES_HEAD);
    console.log(bytesRow('AIPlayer.update', B.update));
    console.log(bytesRow('AIPlayer.onBallHit', B.onBallHit));
    console.log(bytesRow('one AI, all calls in a frame', B.frame));
    console.log(bytesRow('  steady-state frames', B.steady));
    console.log(bytesRow('BallSim.step (in the match)', B.step));
    console.log(bytesRow('  frames without ball events', B.stepSteady));
    const comb = meanOf(B.stepSteady) + meanOf(B.steady);
    console.log(`(${B.dropped} samples spanning a GC dropped)`);
    console.log(`steady state, BallSim.step (no ball event) + one AI's calls (no planning): ${comb.toFixed(1)} B/frame (mean)${Number.isNaN(planWork(mb.players.near)) ? ' [no planWork counter: steady = frames without onBallHit/onBounce]' : ''}`);
  }
}

// --- (c) PlayerBody.update --------------------------------------------------------
async function benchBody() {
  const { PlayerBody } = await import('../src/character/playerBody.js');
  // record both players' poses for a pro match (strokes, serves, running)
  const m = new HeadlessMatch({ near: { skill: 'pro' }, far: { skill: 'legend', handed: 'left' }, surface: 'hard', seed: 3, dt: 1 / HZ });
  const frames = [];
  const snap = (p) => ({ position: p.position.clone(), velocity: p.velocity.clone(), yaw: p.yaw, lookAt: p.lookAt.clone(), action: p.action, splitStep: p.splitStep, ballInHand: p.ballInHand, stroke: p.stroke ? { type: p.stroke.type, contactPoint: p.stroke.contactPoint.clone(), t: p.stroke.t, swingDir: p.stroke.swingDir.clone(), topspin: p.stroke.topspin, power: p.stroke.power } : null });
  const up = m.players.near.update.bind(m.players.near);
  m.players.near.update = (dt, ctx) => {
    const r = up(dt, ctx);
    frames.push([snap(m.players.near.pose), snap(m.players.far.pose)]);
    return r;
  };
  m.play(Math.max(6, POINTS >> 3));
  // replay through reusable pose objects (the copy allocates nothing)
  const mk = () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(), action: 'ready', splitStep: null, ballInHand: false, stroke: null, s: { type: 'forehand', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(), topspin: 0, power: 0 } });
  const load = (o, r) => {
    o.position.copy(r.position); o.velocity.copy(r.velocity); o.yaw = r.yaw; o.lookAt.copy(r.lookAt); o.action = r.action; o.splitStep = r.splitStep; o.ballInHand = r.ballInHand;
    if (r.stroke) { const s = o.s; s.type = r.stroke.type; s.contactPoint.copy(r.stroke.contactPoint); s.t = r.stroke.t; s.swingDir.copy(r.stroke.swingDir); s.topspin = r.stroke.topspin; s.power = r.stroke.power; o.stroke = s; } else o.stroke = null;
  };
  const bodies = [new PlayerBody({ handed: 'right' }), new PlayerBody({ handed: 'left' })];
  const poses = [mk(), mk()];
  const M = new Float64Array(2);
  const mark = (k) => { M[k] = heap(); };
  const pass = (times) => {
    let bytes = 0, n = 0;
    for (let i = 0; i < frames.length; i += 100) {
      const end = Math.min(frames.length, i + 100);
      mark(0);
      for (let j = i; j < end; j++) {
        for (let k = 0; k < 2; k++) {
          load(poses[k], frames[j][k]);
          if (times) {
            const t0 = performance.now();
            bodies[k].update(1 / HZ, poses[k]);
            times.push(performance.now() - t0);
          } else bodies[k].update(1 / HZ, poses[k]);
        }
      }
      mark(1);
      if (!times && M[1] >= M[0]) {
        bytes += M[1] - M[0];
        n += (end - i) * 2;
      }
    }
    return bytes / n;
  };
  for (let k = 0; k < 4; k++) pass(null); // warm up
  const times = [];
  pass(times);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    globalThis.gc();
    best = Math.min(best, pass(null));
  }
  console.log(`\n(c) PlayerBody.update: both players' poses from a ${frames.length}-frame pro-legend match (strokes, serves, running), replayed`);
  console.log(TIME_HEAD);
  console.log(timeRow('PlayerBody.update', times));
  console.log(`bytes/call: ${best.toFixed(0)} B (batches of 100 frames, best of 3; JIT state moves this by ~15%)`);
}

console.log(`TennisVR bench - Node ${process.version}, ${new Date().toISOString().slice(0, 10)}`);
if (ONLY.includes('step')) benchStep();
if (ONLY.includes('match')) benchMatch();
if (ONLY.includes('body')) await benchBody();
