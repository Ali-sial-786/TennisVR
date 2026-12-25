// Polish pass 2, frame rate: the viewport scale as the governor's first answer
// to late frames (src/app/perfGovernor.js VIEW_SCALE, src/app/viewScale.js),
// Quality earned level by level, and the report's GRAPHICS line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PerfGovernor, XR_TIERS, XR_GOVERNOR, VIEW_SCALE, QUALITY_LEVELS, STEP_UP, earnedTier, recordQuality, recordSession, chooseStartTier, loadPerfState, savePerfState, tierIndex } from '../src/app/perfGovernor.js';
import { ViewScale, VIEW_CHECK_FRAMES } from '../src/app/viewScale.js';
import { frameStart, frameEnd, setPoseHook } from '../src/app/viewerPoseShare.js';
import { SessionStats, CHANGES_KEPT } from '../src/app/sessionStats.js';
import { graphicsText } from '../src/ui/sessionReport.js';

const gov = (tier = 'quality', o = {}) => new PerfGovernor({ tiers: XR_TIERS, tier: tierIndex(tier), scales: VIEW_SCALE, ...XR_GOVERNOR, ...o });
// a fixed-step random source
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Feeds `seconds` of frames; miss(t, g): the share of frames that take two intervals. Calls each(event) on every change.
function drive(g, t, seconds, miss, { cpu = 3, rnd = rng(1), log = [] } = {}) {
  const end = t + seconds * 1000;
  let scale = g.scale;
  let light = g.light;
  while (t < end) {
    const hz = g.tier.hz;
    t += (1000 / hz) * (rnd() < (typeof miss === 'function' ? miss(t, g) : miss) ? 2 : 1);
    const stepped = g.feed(t, hz, false, cpu);
    if (stepped) log.push({ t, what: g.tier.id });
    if (g.scale !== scale) {
      // (verdict: back to full size because a smaller picture changed nothing, not because it holds)
      log.push({ t, what: g.scale, up: g.scale > scale, verdict: g.notPixels && g.scale === 1 });
      scale = g.scale;
    }
    if (g.light !== light) {
      log.push({ t, what: `light ${g.light}`, up: g.light < light });
      light = g.light;
    }
  }
  return { t, log };
}

test('late frames: the viewport shrinks first (1, 0.9, 0.8), and only then a tier steps', () => {
  const g = gov();
  g.feed(0, 90);
  // each step takes a third of the late frames, and it is still not enough
  const { log } = drive(g, 0, 14, (t, q) => 0.6 * q.scale ** 6);
  assert.deepEqual(log.slice(0, 3).map((e) => e.what), [0.9, 0.8, 'balanced']);
  assert.ok(log[0].t < 8000, `the first answer ${(log[0].t / 1000).toFixed(1)} s in (4 s of warm-up, two bad windows)`);
  assert.equal(g.scale, 0.8, 'the smaller viewport stays with the lower tier until it is clean');
});

test('a smaller viewport that is enough: no tier step, the session keeps its rate', () => {
  const g = gov();
  g.feed(0, 90);
  // holds at 0.9 and below
  const { log } = drive(g, 0, 50, (t, q) => (q.scale >= 1 ? 0.25 : 0.002));
  assert.deepEqual(log.map((e) => e.what), [0.9]);
  assert.equal(g.tier.id, 'quality');
  assert.equal(g.report().minScale, 0.9);
});

test('back up slowly: a minute of clean play, then twice as long after every step down', () => {
  const g = gov('balanced');
  g.feed(0, 72);
  let r = drive(g, 0, 10, 0.3); // a hard ten seconds
  assert.equal(g.scale, 0.8);
  const downs = g.scaleDowns;
  assert.equal(downs, 2);
  r = drive(g, r.t, 100, 0);
  assert.equal(r.log.length, 0, 'two steps down: at least 120 s of clean play before one up');
  r = drive(g, r.t, 200, 0);
  assert.deepEqual(r.log.map((e) => e.what), [0.9, 1]);
  assert.ok((r.log[1].t - r.log[0].t) / 1000 >= 119);
  assert.equal(g.tier.id, 'balanced', 'a tier never steps up within a session');
});

test('a scale it cannot hold is tried less and less: no going back and forth', () => {
  const g = gov('balanced');
  g.feed(0, 72);
  // full size never holds, 0.9 always does
  const { log } = drive(g, 0, 1800, (t, q) => (q.scale >= 1 ? 0.2 : 0));
  const ups = log.filter((e) => e.up);
  assert.ok(ups.length >= 2 && ups.length <= 4, `${ups.length} tries in 30 minutes`);
  for (let i = 1; i < ups.length; i++) assert.ok(ups[i].t - ups[i - 1].t > 2 * (ups[i - 1].t - (i > 1 ? ups[i - 2].t : 0)) * 0.9, 'each wait at least about twice the last');
  assert.equal(g.tier.id, 'balanced');
});

test('30 simulated minutes of random load: never oscillates (20 seeds, every tier)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const rnd = rng(seed * 7919);
    const g = gov(XR_TIERS[seed % 3].id);
    g.feed(0, 90);
    // the load changes every 5-60 s: from clean to a third of the frames late, less of it at a smaller viewport
    let until = 0;
    let load = 0;
    const miss = (t, q) => {
      if (t > until) {
        until = t + 5000 + rnd() * 55000;
        load = rnd() < 0.5 ? rnd() * 0.02 : rnd() * 0.35;
      }
      return Math.max(0, load - (1 - q.scale * q.scale) * 0.4);
    };
    const { log } = drive(g, 0, 1800, miss, { rnd });
    const scale = log.filter((e) => typeof e.what === 'number' && !e.verdict);
    const ups = log.filter((e) => e.up && !e.verdict);
    assert.ok(ups.length <= 5, `seed ${seed}: ${ups.length} steps up in 30 minutes`);
    assert.ok(log.length <= 14, `seed ${seed}: ${log.length} changes in 30 minutes`);
    // any two steps up are at least a minute apart, and an up never follows a down within a minute
    for (let i = 0; i < scale.length; i++) if (scale[i].up && i > 0) assert.ok(scale[i].t - scale[i - 1].t >= 59000, `seed ${seed}: up ${((scale[i].t - scale[i - 1].t) / 1000).toFixed(0)} s after the last change`);
    // tiers only ever go down
    const tiers = log.filter((e) => typeof e.what === 'string' && !e.what.startsWith('light')).map((e) => tierIndex(e.what));
    assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
  }
});

test('short bursts (a GC, a point end) change nothing', () => {
  const g = gov();
  g.feed(0, 90);
  const { log } = drive(g, 0, 300, (t) => (t % 2200 < 130 ? 1 : 0));
  assert.deepEqual(log, []);
});

test('without the API, and when the JS time is what is late: the light path and the tiers', () => {
  const a = gov();
  a.setCanScale(false);
  a.feed(0, 90);
  assert.deepEqual(drive(a, 0, 20, 0.3).log.map((e) => e.what), ['balanced', 'light 1', 'performance', 'light 3', 'light 4']);
  assert.equal(a.scale, 1);
  const b = gov();
  b.feed(0, 90);
  assert.deepEqual(drive(b, 0, 11, 0.3, { cpu: 12 }).log.map((e) => e.what), ['light 2', 'balanced'], 'JS over the 11.1 ms budget: a smaller picture would not help; less work, then more time');
  // the browser turns out not to do it after a first try: back to full size, the tiers take over
  const c = gov();
  c.feed(0, 90);
  const r = drive(c, 0, 8, 0.3);
  assert.equal(r.log[0].what, 0.9);
  c.setCanScale(false);
  assert.equal(c.scale, 1);
  assert.equal(drive(c, r.t, 6, 0.3).log[0].what, 'balanced');
  // a chosen tier (auto off) is left alone
  const d = gov('quality', { auto: false });
  d.feed(0, 90);
  assert.deepEqual(drive(d, 0, 30, 0.5).log, []);
});

test('feed with viewport scaling allocates nothing measurable', () => {
  const g = gov();
  g.feed(0, 90);
  drive(g, 0, 5, 0.1);
  let t = 1e6;
  const m0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200000; i++) g.feed((t += 11.1), 90, false, 3);
  assert.ok(process.memoryUsage().heapUsed - m0 < 4e6);
});

// ---- the views -------------------------------------------------------------
// a browser: a viewport per view, resized at the frame's first read when asked to (or never)
function browser(works = true, method = true) {
  const data = [{ req: 1 }, { req: 1 }];
  const frame = () => {
    const views = data.map((d) => (method ? { requestViewportScale: (s) => (d.req = s) } : {}));
    return { views, cameras: () => data.map((d, i) => ({ viewport: { x: i * 1000, y: 0, z: Math.floor(1000 * (works ? d.req : 1)), w: Math.floor(1100 * (works ? d.req : 1)) } })) };
  };
  return { frame };
}
test('the viewport request: both eyes the same size, the frame it is asked in; full size again', () => {
  const v = new ViewScale();
  const b = browser();
  let f = b.frame();
  v.request(f);
  assert.ok(v.check(f.cameras()));
  assert.equal(v.available, null);
  for (const s of [0.9, 0.8, 0.9, 1]) {
    v.set(s);
    f = b.frame();
    v.request(f);
    const cams = f.cameras();
    assert.deepEqual([cams[0].viewport.z, cams[0].viewport.w], [cams[1].viewport.z, cams[1].viewport.w]);
    assert.equal(cams[0].viewport.z, Math.floor(1000 * s));
    assert.ok(v.check(cams));
    assert.equal(v.actual, s);
    assert.equal(v.available, true);
  }
});

test('a browser without it (no method, or one that does nothing) is found out once and left alone', () => {
  for (const [works, method] of [[false, true], [false, false]]) {
    const v = new ViewScale();
    const b = browser(works, method);
    let f = b.frame();
    v.request(f);
    v.check(f.cameras());
    v.set(0.9);
    let lost = 0;
    for (let i = 0; i < 40; i++) {
      f = b.frame();
      v.request(f);
      if (!v.check(f.cameras())) lost++;
    }
    assert.equal(lost, 1, 'said once');
    assert.deepEqual([v.available, v.target, v.actual], [false, 1, 1]);
    v.set(0.8);
    assert.equal(v.target, 1);
  }
  assert.ok(VIEW_CHECK_FRAMES <= 10);
});

test('the request is made as the frame\'s pose is first read, before anyone reads a viewport, once a frame', () => {
  class Frame {
    getViewerPose() {
      return { views: [] };
    }
  }
  let calls = 0;
  const f1 = new Frame();
  frameStart(f1);
  setPoseHook((p) => {
    calls++;
    assert.ok(p.views);
  });
  const p = f1.getViewerPose(1);
  assert.equal(f1.getViewerPose(1), p);
  assert.equal(calls, 1);
  frameEnd();
  setPoseHook(null);
});

// ---- the tiers -------------------------------------------------------------
test('Quality starts at 1.0 and earns 1.1 and 1.2 by sessions with room; one that shrinks loses a level', () => {
  const Q = XR_TIERS[0];
  assert.deepEqual([earnedTier(Q, 0).fbScale, earnedTier(Q, 1).fbScale, earnedTier(Q, 2).fbScale, earnedTier(Q, 9).fbScale], [1, 1.1, 1.2, 1.2]);
  assert.equal(earnedTier(XR_TIERS[1], 2), XR_TIERS[1], 'only Quality');
  // the pixels a second: Quality's first level within 5 % of Balanced's
  const px = (t, q = t) => q.fbScale ** 2 * t.hz;
  assert.ok(Math.abs(px(Q) / px(XR_TIERS[1]) - 1) < 0.05);
  assert.ok(px(Q, QUALITY_LEVELS[2]) > 1.4 * px(Q, QUALITY_LEVELS[0]));
  const clean = { tier: 'quality', from: 'quality', seconds: 200, lateFraction: 0.002, stepped: false, minScale: 1 };
  assert.equal(recordQuality(0, clean), 1);
  assert.equal(recordQuality(2, clean), 2);
  assert.equal(recordQuality(1, { ...clean, seconds: 60 }), 1, 'too short to tell');
  assert.equal(recordQuality(1, { ...clean, lateFraction: 0.03 }), 1);
  assert.equal(recordQuality(1, { ...clean, minScale: 0.9 }), 0);
  assert.equal(recordQuality(2, { ...clean, tier: 'balanced', stepped: true }), 1);
  assert.equal(recordQuality(1, { ...clean, tier: 'balanced', from: 'balanced' }), 1, 'a Balanced session says nothing about it');
});

test('Balanced to Quality is earned: no smaller viewport, the JS time in hand; kept per device', () => {
  const rates = [72, 80, 90, 120];
  const last = { tier: 'balanced', seconds: 400, lateFraction: 0.001 };
  const state = (o) => ({ tier: 'balanced', last: { ...last, ...o }, backoff: 0, notified: false, quality: 0 });
  assert.equal(chooseStartTier(state({ cpu: 4 }), rates).reason, 'step-up');
  assert.equal(chooseStartTier(state({ scale: 0.9 }), rates).reason, 'stored', 'it held only at 0.9: no headroom');
  assert.equal(chooseStartTier(state({ cpu: STEP_UP.maxCpuMs + 1 }), rates).reason, 'stored', 'the JS would not fit in 11.1 ms');
  const s = recordSession(state({}), { index: 1, reason: 'stored', probe: false }, { tier: 'balanced', from: 'balanced', seconds: 300, lateFraction: 0, stepped: false, minScale: 0.8, cpuP95: 5.26 });
  assert.deepEqual(s.last, { tier: 'balanced', seconds: 300, lateFraction: 0, scale: 0.8, cpu: 5.3 });
  const data = {};
  const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
  savePerfState(storage, { ...s, quality: 2 });
  assert.deepEqual(loadPerfState(storage), { ...s, quality: 2 });
  assert.equal(XR_TIERS[2].msaa, 2);
});

// ---- the report ------------------------------------------------------------
test('the GRAPHICS line: rate, fps, on time, worst 1 %, longest, tier, view, what limits it', () => {
  const st = new SessionStats(null);
  const run = (n, ms, budget, cpu) => {
    for (let i = 0; i < n; i++) {
      st.time += ms / 1000;
      st.interval(ms, budget, cpu);
    }
  };
  run(400, 1000 / 72, 1000 / 72, 3); // (the entry: the first 4 s count for nothing)
  st.interval(900, 13.9, 3); // a slow frame after them
  run(7000, 1000 / 72, 1000 / 72, 3);
  run(100, 2000 / 72, 1000 / 72, 3);
  let f = st.frameFacts();
  assert.equal(f.limit, 'GPU', 'late with 3 ms of JS');
  assert.ok(f.onTime > 98 && f.onTime < 99 && f.fps > 70 && f.fps < 72);
  assert.ok(Math.abs(f.worst - 28) <= 0.5 && f.longest === 900);
  st.change('view 90 %');
  assert.match(graphicsText({ ...f, hz: 72, tier: 'Balanced', scale: 0.9, changes: st.changes }), /^GRAPHICS {2}72 Hz · 7[01] fps · 98 % on time · worst 1 % 28 ms · longest 900 ms · Balanced · then view 90 % \(1:4\d\) · GPU-limited$/);
  // the JS is late: CPU
  const c = new SessionStats(null);
  c.time = 10;
  c.interval(14, 13.9, 3);
  for (let i = 0; i < 300; i++) c.interval(i % 10 ? 13.9 : 27.8, 13.9, i % 10 ? 4 : 20);
  assert.equal(c.frameFacts().limit, 'CPU');
  // nothing late: it keeps up; nothing counted: says so
  const k = new SessionStats(null);
  assert.match(graphicsText({ ...k.frameFacts(), hz: 72, tier: 'Balanced', scale: 1, changes: [] }), /72 Hz · no frames counted yet · Balanced · view 100 %$/);
  k.time = 10;
  for (let i = 0; i < 1000; i++) k.interval(13.9, 13.9, 4);
  assert.match(graphicsText({ ...k.frameFacts(), hz: 72, tier: 'Balanced', scale: 1, changes: [] }), /100 % on time · worst 1 % 14 ms · longest 14 ms · Balanced · view 100 % · keeps up$/);
  // an overlay's gap is no hitch; the list of changes stays short
  k.interval(13.9, 13.9, 4, true);
  k.interval(2500, 13.9, 4);
  assert.equal(k.frameFacts().longest, 13.9);
  for (let i = 0; i < 30; i++) k.change(`view ${i} %`);
  assert.equal(k.changes.length, CHANGES_KEPT);
  assert.match(k.changes[0], /^view 0 %/);
  assert.match(k.changes[CHANGES_KEPT - 1], /^view 29 %/);
  assert.ok(graphicsText({ ...f, hz: 72, tier: 'Quality', scale: 0.8, changes: ['view 90 % 3:12', 'view 80 % 3:20', 'Balanced 4:05'] }).length < 170);
});

// ---- hitches: the speed display goes up in bands ------------------------------
test('the speed display: the first readout whole, then 12-row bands, one a frame, under 16 KB each', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { SpeedBoard, shotReadout, SPEED_BOARD_PX, SPEED_BAND_ROWS } = await import('../src/ui/speedBoard.js');
  const b = new SpeedBoard();
  const props = {};
  const copies = [];
  b.renderer = { properties: { get: () => props }, copyTextureToTexture: (src, dst, region, at) => copies.push({ y: at.y, h: src.image.height, mips: dst.mipmapsAutoUpdate }) };
  b.set(shotReadout(100, 200));
  b.draw(0);
  assert.equal(b.pending, false, 'not on the GPU yet: whole, at the next render');
  props.__webglTexture = {};
  props.__version = b.texture.version;
  const v = b.texture.version;
  b.set(shotReadout(120, 200));
  b.draw(10);
  assert.equal(b.texture.version, v, 'no whole upload');
  let frames = 0;
  while (b.pending) {
    b.flush();
    frames++;
  }
  assert.equal(frames, SPEED_BOARD_PX.h / SPEED_BAND_ROWS);
  assert.ok(SPEED_BOARD_PX.w * SPEED_BAND_ROWS * 4 < 16384);
  // every row once, the mipmaps only with the last
  assert.deepEqual(copies.map((c) => c.y).sort((x, y) => x - y), Array.from({ length: 8 }, (_, i) => i * 12));
  assert.deepEqual(copies.map((c) => c.mips), [false, false, false, false, false, false, false, true]);
  assert.equal(b.texture.mipmapsAutoUpdate, true);
  assert.equal(b.flush(), false);
});

// ---- pixel cost: what is nearer is drawn first --------------------------------
test('the venue\'s triangles go from the court outward, none lost; the opaque draws nearest first', async () => {
  const { insideOut } = await import('../src/world/builder.js');
  const pos = [];
  const idx = [];
  const rnd = rng(5);
  for (let t = 0; t < 500; t++) {
    const x = (rnd() - 0.5) * 60;
    const z = (rnd() - 0.5) * 80;
    for (let k = 0; k < 3; k++) pos.push(x + rnd(), rnd() * 5, z + rnd());
    idx.push(3 * t, 3 * t + 1, 3 * t + 2);
  }
  const key = (x, y, z) => Math.max(0, Math.abs(x) - 9, Math.abs(z) - 18);
  const out = insideOut(pos, idx, key);
  const tri = (a, i) => a.slice(3 * i, 3 * i + 3).join();
  assert.deepEqual(new Set(Array.from({ length: 500 }, (_, i) => tri(out, i))), new Set(Array.from({ length: 500 }, (_, i) => tri(idx, i))), 'the same triangles, each with its winding');
  let last = 0;
  for (let i = 0; i < 500; i++) {
    const c = [0, 1, 2].map((a) => (pos[3 * out[3 * i] + a] + pos[3 * out[3 * i + 1] + a] + pos[3 * out[3 * i + 2] + a]) / 3);
    const k = key(...c);
    assert.ok(k >= last - 0.26, `triangle ${i}: ${k} after ${last}`);
    last = Math.max(last, k);
  }
  // (createWorld needs a real canvas: its source holds the orders)
  const src = fs.readFileSync(new URL('../src/world/world.js', import.meta.url), 'utf8');
  const order = (n) => Number(src.match(new RegExp(`${n.replace('.', '\\.')}\\.renderOrder = (\\d+);`))[1]);
  assert.match(src, /for \(const m of crowd\.meshes\) \{\s*m\.renderOrder = 4;/);
  assert.match(src, /if \(behind\) foldAway\(props, behind\);/); // (perf pass 7: the venue behind you is in the same draw)
  const seq = [...['stadium.windscreens', 'court.mesh', 'net'].map(order), 4, order('props'), order('sky.mesh')];
  assert.deepEqual(seq, [...seq].sort((a, b) => a - b), 'the walls, the court, the net, the crowd, the venue, the sky');
  assert.ok(seq[0] > 0 && new Set(seq).size === seq.length);
});

// ---- the JIT warm-up ------------------------------------------------------------
test('settled shapes: every integer field a double field, no value changed', async () => {
  const { settleShapes, seedDoubles } = await import('../src/core/shape.js');
  const frozen = Object.freeze({ a: 1 });
  const o = { n: 3, z: 0, m: -1, s: 'x', f: 0.5, list: [{ k: 2 }], frozen, sub: { deep: { q: 7 } }, settings: { v: 1 }, get now() { return 4; } };
  o.self = o;
  const before = JSON.stringify([o.n, o.z, o.m, o.s, o.f, o.list, o.frozen, o.sub, o.settings, o.now]);
  assert.equal(settleShapes(o), 5);
  assert.equal(JSON.stringify([o.n, o.z, o.m, o.s, o.f, o.list, o.frozen, o.sub, o.settings, o.now]), before);
  const a = seedDoubles({ pair: [0, 0], x: 1 });
  assert.deepEqual(a, { pair: [0, 0], x: 1 });
});

test('the warm-up runs in slices, ends, and changes nothing a real game computes', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { JitWarm, JIT_WARM } = await import('../src/app/jitWarm.js');
  const { TennisGame } = await import('../src/game/game.js');
  const { HumanShell } = await import('../src/game/humanShell.js');
  const { RobotHuman } = await import('../src/game/robotHuman.js');
  const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
  const THREE = await import('three');
  const settings = { ...DEFAULT_SETTINGS, handChosen: true };
  const kept = JSON.stringify(settings);
  // one seeded match, 1500 frames; `between` runs after each of its frames
  const play = (between) => {
    const game = new TennisGame({ seed: 21, sets: 3, difficulty: 'club', assist: 'easy', hand: 'right' });
    const shell = new HumanShell(new THREE.Group(), { settings });
    const robot = new RobotHuman({ seed: 22, hand: 'right' });
    const h = [];
    for (let i = 0; i < 1500; i++) {
      game.step(1 / 72, shell.update(1 / 72, robot.update(1 / 72, game, shell), game));
      robot.observe(game.events, 0);
      game.events.length = 0;
      const p = game.ball.state.position;
      if (i % 50 === 0) h.push(p.x, p.y, p.z, game.far.pose.position.x);
      between();
    }
    return h;
  };
  const alone = play(() => {});
  const w = new JitWarm({ settings, plan: [{ frames: 700, assist: 'easy', difficulty: 'rookie', cut: 0 }, { frames: 300, assist: 'easy', difficulty: 'club', cut: 2 }] });
  const with_ = play(() => w.run(0)); // (a frame of the warm-up after every frame of the match)
  assert.deepEqual(with_, alone);
  assert.ok(w.done && w.frames === 1000 && w.run(5) === true);
  assert.equal(JSON.stringify(settings), kept);
  // a budget is kept to about a frame, a stop is final
  let t = 0;
  const s = new JitWarm({ settings });
  // (perf pass 5: the parts are made one a turn, then come the tour's frames, then play: all count against the budget)
  s.run(8, () => (t += 3));
  assert.ok(t >= 9 && t <= 15, `${t} ms spent of an 8 ms budget at 3 ms a turn`);
  while (!s.toured && !s.done) s.run(0);
  const at = s.toured;
  t = 0;
  s.run(8, () => (t += 3));
  assert.ok(s.toured - at >= 2 && s.toured - at <= 4, `${s.toured - at} frames in an 8 ms budget at 3 ms each`);
  s.stop();
  assert.equal(s.run(8), true);
  assert.ok(JIT_WARM.slice <= 8);
});

test('the crowd\'s sound banks from a worker: the same samples, taken only when the page may, and made here if it fails', async () => {
  const { GameAudio } = await import('../src/audio/audio.js');
  const flat = (v, out = []) => {
    if (ArrayBuffer.isView(v)) out.push(v);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) flat(v[k], out);
    return out;
  };
  const same = (a, b) => {
    const x = flat(a);
    const y = flat(b);
    return x.length > 0 && x.length === y.length && x.every((p, i) => Buffer.from(p.buffer, p.byteOffset, p.byteLength).equals(Buffer.from(y[i].buffer, y[i].byteOffset, y[i].byteLength)));
  };
  const here = new GameAudio({ prepare: false });
  here._bankOrder = here._jobs.map((j) => j.name);
  here.prepare(Infinity);
  const kept = { Worker: globalThis.Worker, self: globalThis.self };
  const sent = [];
  let live = null;
  try {
    globalThis.self = { postMessage: (m) => sent.push(m), close() {} };
    await import('../src/audio/synthWorker.js');
    const handle = globalThis.self.onmessage;
    globalThis.Worker = class {
      constructor() {
        live = this;
      }
      postMessage(data) {
        handle({ data });
      }
      terminate() {
        this.over = true;
      }
    };
    const a = new GameAudio({ prepare: false });
    a.prepareEssentials();
    assert.equal(a._job, null, 'nothing but the essential banks begun here');
    const banks = a._jobs.map((j) => j.name);
    assert.deepEqual(banks, here._bankOrder.filter((n) => !here.essentialNames.includes(n)), 'every other bank is left for the worker');
    assert.ok(banks.includes('murmur') && banks.includes('grains'));
    assert.equal(a._startWorker(), true);
    assert.deepEqual(sent.map((m) => m.name), banks, 'the same banks in the same order');
    // in a rally (idleBudget 0) nothing is taken; between points one bank a slice
    let budget = 0;
    a.idleBudget = () => budget;
    for (const m of sent) live.onmessage({ data: m });
    await new Promise((ok) => setTimeout(ok, 60));
    assert.equal(a.stats.fromWorker, 0);
    budget = 2;
    while (!a.prepared) await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(a.stats.fromWorker, banks.length);
    for (const n of Object.keys(here.pcm)) assert.ok(same(here.pcm[n], a.pcm[n]), n);
    // it dies after two banks: those are kept, the page makes the rest, the same
    const b = new GameAudio({ prepare: false });
    b.prepareEssentials();
    sent.length = 0;
    b._startWorker();
    live.onmessage({ data: sent[0] });
    live.onmessage({ data: sent[1] });
    live.onerror();
    assert.equal(live.over, true);
    b.prepare(Infinity);
    assert.equal(b.stats.fromWorker, 2);
    for (const n of banks) assert.ok(same(here.pcm[n], b.pcm[n]), n);
  } finally {
    globalThis.Worker = kept.Worker;
    if (kept.self === undefined) delete globalThis.self;
    else globalThis.self = kept.self;
  }
});
