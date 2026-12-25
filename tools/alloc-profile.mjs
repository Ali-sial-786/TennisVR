// Per-frame allocation of the live-rally path, in Node (round 9).
//
//   node tools/alloc-profile.mjs [--frames 6000] [--seed 7] [--assist easy] [--difficulty rookie]
//                                [--top 25] [--no-sample] [--json out.json] [--jit-warm]
//
// What runs, once a frame, exactly as main.js's xrFrame calls it (no WebGL,
// no audio, a fake world and a fake 2D canvas: test/helpers/fakeDom.js):
//   driver    RobotHuman.update (the scripted player: NOT counted, it stands
//             in for XRInput, whose own garbage is the runtime's)
//   shell     HumanShell.update (locomotion, racket rig, toss, Auto-move)
//   step      TennisGame.step (physics, AI, referee, assist, contact feel)
//   presenter Presenter.update (bodies, ball view, cues, captions, shadows,
//             footsteps, board) and main.js's small per-frame helpers
//             (SessionStats.frame/sample/events, PauseHold, OkButton)
//
// Method.
//   1. Bytes per frame: the process re-runs itself with ALLOC_FLAGS
//      (test/helpers/allocFlags.js: --expose-gc, a fixed 64 MB young
//      generation, --single-threaded), so V8's used-heap counter rises by
//      exactly the bytes allocated between two reads (bump allocation). The
//      counter is read through Node's v8 binding buffer (allocates nothing).
//      A frame whose reading spans a scavenge comes out negative and is
//      dropped. Only frames with a ball in play (game.state 'live') count; the
//      first --warm frames (JIT warm-up) are not measured.
//   2. Who allocates: V8's sampling heap profiler (inspector
//      HeapProfiler.startSampling, 64 B interval, objects already collected
//      included) over the same frames; each sample is charged to the deepest
//      frame of the stack that is in src/ (the "site") and to the top-level
//      segment it ran under. Bytes per live frame = sampled bytes / frames.
//      Sampling is statistical: read a site under ~30 B/frame as "small".
//   3. The JIT matters (docs/dev/reports/perf.md "Round 9"): V8 optimises a
//      function only after 3000 calls, and again after each deopt, and
//      unoptimised code allocates a heap number per double. The default run
//      includes that; --v8 "--invocation-count-for-turbofan=100
//      --minimum-invocations-after-ic-update=20" shows what the code itself
//      allocates once optimised (what a code change can remove).
//      AP_MARK=1 in the environment prints "@@frame <i>" every 500 measured
//      frames (to line up --trace-deopt output with the rally).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { ALLOC_FLAGS } from '../test/helpers/allocFlags.js';

const args = process.argv.slice(2);
if (typeof globalThis.gc !== 'function') {
  // (--v8 "<flags>": extra V8 flags, e.g. "--no-turbo-inlining --no-maglev-inlining" to charge
  // inlined callees to themselves; that boxes more at the calls, so use it to find sites, not to measure)
  const vi = args.indexOf('--v8');
  const extra = vi >= 0 ? args[vi + 1].split(/\s+/).filter(Boolean) : [];
  const r = spawnSync(process.execPath, [...ALLOC_FLAGS, ...extra, fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const FRAMES = Number(opt('frames', 6000));
const WARM = Number(opt('warm', 3000));
const SEED = Number(opt('seed', 7));
const ASSIST = opt('assist', 'easy');
const DIFF = opt('difficulty', 'rookie');
const TOP = Number(opt('top', 25));
const SAMPLE = !args.includes('--no-sample');
const JSON_OUT = opt('json', '');
const DT = 1 / 72;

const { installFakeDom } = await import('../test/helpers/fakeDom.js');
installFakeDom();
const THREE = await import('three');
const { TennisGame } = await import('../src/game/game.js');
const { HumanShell } = await import('../src/game/humanShell.js');
const { RobotHuman } = await import('../src/game/robotHuman.js');
const { Presenter } = await import('../src/game/presenter.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
const { SessionStats } = await import('../src/app/sessionStats.js');
const { PauseHold } = await import('../src/player/controllerWatch.js');
const { OkButton } = await import('../src/app/okButton.js');
const { diag } = await import('../src/game/diag.js');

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

const settings = { ...DEFAULT_SETTINGS, hand: 'right', assist: ASSIST, handChosen: true };
const scoreboard = new THREE.Object3D();
const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {}, showLandingRing() {}, addDust() {} };
const scene = new THREE.Scene();
const presenter = new Presenter({ scene, world, audio: null, pulse: () => {}, settings });
const game = new TennisGame({ seed: SEED, sets: 3, difficulty: DIFF, assist: ASSIST, hand: 'right' });
presenter.setGame(game);
presenter.vr = true;
presenter.introEnabled = false;
const rig = new THREE.Group();
const shell = new HumanShell(rig, { settings });
const robot = new RobotHuman({ seed: SEED + 1000, hand: 'right' });
const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
const stats = new SessionStats(diag);
const pauseHold = new PauseHold();
const okButton = new OkButton();
const okIn = { aPressed: false, aDown: false, trigger: false, waitKey: '', ballInPlay: false, challenge: false };

// segment ids for the sampler: the bytes a sample's stack charges to
const seg = new Int32Array(1);
const SEGS = ['driver', 'shell', 'step', 'presenter'];
const hist = { shell: [], step: [], presenter: [], frame: [], steadyStep: [], steadyPresenter: [], steadyFrame: [] };
let hits = 0;
let live = 0;
let liveTotal = 0;
let points = 0;

function frame(measure) {
  seg[0] = 0;
  const xr = robot.update(DT, game, shell);
  const h0 = heap();
  seg[0] = 1;
  const inp = shell.update(DT, xr, game);
  const h1 = heap();
  seg[0] = 2;
  const from = game.events.length;
  game.step(DT, inp);
  const h2 = heap();
  seg[0] = 0;
  robot.observe(game.events, from);
  // (the presenter empties game.events: look at them first)
  let event = false;
  for (const e of game.events) {
    if (e.type === 'decision' && e.decision && e.decision.type === 'point') points++;
    if (e.type === 'hit' || e.type === 'bounce' || e.type === 'decision') event = true;
    if (e.type === 'hit' && measure) hits++;
  }
  const h3 = heap();
  seg[0] = 3;
  stats.frame(DT, false, DT);
  stats.sample(DT, xr, null, game);
  stats.events(game.events, game.nearIsHuman, game.mode);
  const inPlay = game.state === 'live';
  pauseHold.update(DT, false, false, inPlay, 10);
  okIn.ballInPlay = inPlay || game.state === 'toss';
  okButton.update(DT, okIn);
  if (inp && inp.head) {
    camera.position.copy(inp.head.position);
    camera.quaternion.copy(inp.head.quaternion);
    camera.updateMatrixWorld();
  }
  presenter.update(DT, camera, inp, camera, DT);
  const h4 = heap();
  seg[0] = 0;
  game.events.length = 0;
  if (game.state === 'matchOver') game.restart();
  if (game.state === 'pointOver' && game.stateTime > 0.5) game.skip();
  if (!measure || !inPlay) return;
  liveTotal++;
  const s = h1 - h0;
  const st = h2 - h1;
  const p = h4 - h3;
  if (s < 0 || st < 0 || p < 0) return;
  live++;
  hist.shell.push(s);
  hist.step.push(st);
  hist.presenter.push(p);
  hist.frame.push(s + st + p);
  // steady: no hit, bounce or decision this frame (the AI's and the forecast's planning happen at those)
  if (!event) {
    hist.steadyStep.push(st);
    hist.steadyPresenter.push(p);
    hist.steadyFrame.push(s + st + p);
  }
}

// --jit-warm: the landing page's warm-up first (src/app/jitWarm.js: throwaway objects)
if (args.includes('--jit-warm')) {
  const { JitWarm, drawnParts } = await import('../src/app/jitWarm.js');
  (await import('../src/core/shape.js')).settleShapes(presenter); // (as main.js does)
  const w = new JitWarm({ settings, draw: drawnParts(presenter) });
  while (!w.run(50));
}
for (let i = 0; i < WARM; i++) frame(false);
globalThis.gc();

let session = null;
if (SAMPLE) {
  const inspector = await import('node:inspector');
  session = new inspector.Session();
  session.connect();
  const post = (m, p = {}) =>
    new Promise((res, rej) => session.post(m, p, (err, r) => (err ? rej(err) : res(r))));
  session.postSync = post;
  await post('HeapProfiler.enable');
  await post('HeapProfiler.startSampling', { samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
}
for (let i = 0; i < FRAMES; i++) {
  if (process.env.AP_MARK && i % 500 === 0) console.log(`@@frame ${i}`);
  frame(true);
}
let profile = null;
if (session) profile = (await session.postSync('HeapProfiler.stopSampling')).profile;

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const pct = (a, p) => {
  if (!a.length) return NaN;
  const s = Float64Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};
const out = { frames: FRAMES, liveFrames: liveTotal, measured: live, points, seed: SEED, assist: ASSIST, difficulty: DIFF, perFrame: {}, sites: [], segments: {} };
console.log(`\nalloc-profile: ${ASSIST} vs ${DIFF}, seed ${SEED}, ${FRAMES} frames after ${WARM} warm-up, ${liveTotal} with a ball in play (${live} without a scavenge), ${points} points, ${hits} hits`);
console.log('\nBytes per live frame (heap counter): mean / p50 / p90 / p99 / max');
for (const k of ['shell', 'step', 'presenter', 'frame', 'steadyStep', 'steadyPresenter', 'steadyFrame']) {
  const a = hist[k];
  out.perFrame[k] = { mean: mean(a), p50: pct(a, 0.5), p90: pct(a, 0.9), p99: pct(a, 0.99), max: pct(a, 1) };
  const r = out.perFrame[k];
  console.log(`  ${k.padEnd(10)} ${r.mean.toFixed(0).padStart(7)} ${String(r.p50).padStart(7)} ${String(r.p90).padStart(7)} ${String(r.p99).padStart(7)} ${String(r.max).padStart(8)}`);
}

if (profile) {
  // Walk the sampled call tree; charge each node's self size to the deepest
  // src/ frame on its stack ("site") and to the outermost src/ frame under
  // this tool ("segment": shell / step / presenter / driver).
  const root = fileURLToPath(new URL('..', import.meta.url));
  const sites = new Map();
  const segBytes = new Map();
  const bySeg = new Map();
  const short = (cf) => `${cf.functionName || '(anon)'} ${cf.url.replace('file://', '').replace(root, '')}:${cf.lineNumber + 1}`;
  const isSrc = (cf) => cf.url.includes('/src/');
  const walk = (node, site, top) => {
    const cf = node.callFrame;
    if (isSrc(cf)) {
      site = short(cf);
      if (!top) top = short(cf);
    }
    if (node.selfSize) {
      const key = site || `(outside src) ${short(cf)}`;
      sites.set(key, (sites.get(key) || 0) + node.selfSize);
      const t = top || '(tool / driver glue)';
      const ek = `${t}\u0000${key}`;
      bySeg.set(ek, (bySeg.get(ek) || 0) + node.selfSize);
      segBytes.set(t, (segBytes.get(t) || 0) + node.selfSize);
    }
    for (const c of node.children) walk(c, site, top);
  };
  walk(profile.head, null, null);
  const per = (b) => b / FRAMES;
  const sorted = [...sites.entries()].sort((a, b) => b[1] - a[1]);
  const total = sorted.reduce((s, [, b]) => s + b, 0);
  console.log(`\nSampled: ${per(total).toFixed(0)} B per frame (all frames, the driver included)`);
  console.log('\nBy entry point (outermost src/ function):');
  for (const [k, b] of [...segBytes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${per(b).toFixed(0).padStart(6)} B  ${k}`);
  console.log(`\nTop ${TOP} sites (deepest src/ function on the stack):`);
  for (const [k, b] of sorted.slice(0, TOP)) console.log(`  ${per(b).toFixed(0).padStart(6)} B  ${k}`);
  for (const [entry, b] of [...segBytes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
    console.log(`\nUnder ${entry} (${per(b).toFixed(0)} B):`);
    const list = [...bySeg.entries()].filter(([k]) => k.startsWith(`${entry}\u0000`)).sort((a, b) => b[1] - a[1]).slice(0, 14);
    for (const [k, v] of list) console.log(`  ${per(v).toFixed(0).padStart(6)} B  ${k.split('\u0000')[1]}`);
  }
  out.sites = sorted.slice(0, 100).map(([k, b]) => ({ site: k, bytesPerFrame: per(b) }));
  out.segments = Object.fromEntries([...segBytes.entries()].map(([k, b]) => [k, per(b)]));
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
