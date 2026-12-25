// Perf pass 3: late frames that a smaller picture does not fix (PIXEL_TEST), the light path a session can
// take and give back (LIGHT, src/app/lightPath.js), and the ground's shorter shaders (src/world/court.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PerfGovernor, XR_TIERS, XR_GOVERNOR, VIEW_SCALE, LIGHT, TIER_FX, tierIndex } from '../src/app/perfGovernor.js';
import { LightPath } from '../src/app/lightPath.js';
import { SessionStats } from '../src/app/sessionStats.js';
import { graphicsText } from '../src/ui/sessionReport.js';
import { COURT } from '../src/core/constants.js';

// A session whose frames cost gpu(t, scale, tier, light) and cpu(t, light) ms, shown at the display's next refresh.
function play({ start = 'balanced', seconds = 600, gpu, cpu = () => 5, canScale = true }) {
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: tierIndex(start), scales: VIEW_SCALE, ...XR_GOVERNOR });
  if (!canScale) g.setCanScale(false);
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const log = [];
  let t = 0;
  let late = 0;
  let n = 0;
  let scale = 1;
  let light = 0;
  let blurred = 0;
  g.feed(0, 72);
  while (t < seconds * 1000) {
    const hz = g.tier.hz;
    const need = Math.max(gpu(t / 1000, g.scale, g.tier, g.light) * (1 + 0.12 * (rnd() - 0.5)), cpu(t / 1000, g.light) * (1 + 0.2 * (rnd() - 0.5)));
    const k = Math.max(1, Math.ceil(need / (1000 / hz)));
    const dt = (k * 1000) / hz;
    t += dt;
    if (g.scale < 1) blurred += dt / 1000;
    const stepped = g.feed(t, hz, false, cpu(t / 1000, g.light));
    if (t > seconds * 500) {
      n++;
      if (k > 1) late++;
    }
    if (stepped) log.push({ t: t / 1000, what: g.tier.id });
    if (g.scale !== scale) log.push({ t: t / 1000, what: (scale = g.scale) });
    if (g.light !== light) log.push({ t: t / 1000, what: `light ${(light = g.light)}` });
  }
  return { g, log, late: late / n, blurred };
}
const px = (s) => s * s; // (perf pass 7: a step's smaller eye buffer comes as a scale; the layer itself stays)

test('a load pixels do not fix: sharp again after two steps, "not pixel-limited", the other route', () => {
  const { g, log, late, blurred } = play({ gpu: () => 15, cpu: () => 6 });
  assert.ok(late > 0.9, 'nothing here can help this one');
  assert.equal(g.scale, 1, 'not left blurred for nothing');
  assert.ok(g.notPixels && g.report().notPixels);
  assert.deepEqual(log.slice(0, 5).map((e) => e.what), [0.9, 0.8, 1, 'light 2', 'performance']);
  assert.ok(log[2].t < 15, `the verdict ${log[2].t.toFixed(1)} s in`);
  assert.ok(blurred < 15, `${blurred.toFixed(1)} s at a smaller picture in ten minutes (one more try at the last tier)`);
  assert.ok(log.at(-1).t < 70 && log.length <= 11, `and then it rests: ${JSON.stringify(log)}`); // (perf pass 8: the fewest draws tried, and taken back)
});

test('the same load from Quality: the lower refresh rate is what helps, and nothing else is given up', () => {
  const { g, log, late } = play({ start: 'quality', gpu: () => 13, cpu: () => 6 });
  assert.deepEqual(log.map((e) => e.what), [0.9, 0.8, 'balanced', 1]); // (the last two in one frame)
  assert.equal(g.light, LIGHT.off);
  assert.ok(late < 0.01);
});

test('a GPU far over: the scale gets its second try with everything else lowered, and keeps it if it helps', () => {
  const { g, late } = play({ gpu: (t, s, tier, l) => 3 + (l ? 0.85 : 1) * 20.6 * px(s) });
  assert.equal(g.tier.id, 'performance');
  assert.ok(g.scale < 0.83 && g.light === LIGHT.least, `${g.scale}`);
  assert.ok(late < 0.01 && !g.notPixels);
});

test('pixels that do help are still answered with pixels alone', () => {
  const a = play({ gpu: (t, s, tier) => 3 + 12.3 * px(s) });
  assert.equal(a.g.tier.id, 'balanced');
  assert.ok(a.g.light === LIGHT.off && a.g.scale === 0.9 && !a.g.notPixels && a.late < 0.01);
});

test('late JS: the light path first, given back after a clean minute, tried less and less', () => {
  // over the budget unless the light path takes a third of it
  const a = play({ seconds: 1800, gpu: () => 8, cpu: (t, l) => (l >= LIGHT.work ? 8.6 : 12.9) });
  assert.equal(a.log[0].what, 'light 2');
  assert.equal(a.g.tier.id, 'balanced', 'it was enough: no tier lost');
  assert.equal(a.blurred, 0);
  const back = a.log.filter((e) => e.what === 'light 0');
  assert.ok(back.length >= 1 && back.length <= 4, `${back.length} tries in 30 minutes`);
  for (let i = 1; i < back.length; i++) assert.ok(back[i].t - back[i - 1].t > 1.8 * (back[i - 1].t - (i > 1 ? back[i - 2].t : 0)));
  assert.ok(a.late < 0.01);
  // a load that goes away: everything back, and it stays
  const b = play({ seconds: 900, gpu: () => 8, cpu: (t, l) => (t < 30 ? 16 : 6) * (l >= LIGHT.work ? 0.7 : 1) });
  assert.equal(b.g.light, LIGHT.off);
  assert.equal(b.g.scale, 1);
  assert.equal(b.log.filter((e) => e.what === 'light 0').length, 1);
});

test('the sharp picture comes back before the light path does, a minute or more apart', () => {
  const { log, g } = play({ seconds: 2400, gpu: (t, s, tier, l) => (t < 40 ? 1 : 0.5) * (3 + (l ? 0.85 : 1) * 16.8 * px(s)) });
  const ups = log.filter((e) => e.t > 45);
  assert.deepEqual(ups.map((e) => e.what), [0.9, 1, 'light 0']);
  for (let i = 1; i < ups.length; i++) assert.ok(ups[i].t - ups[i - 1].t >= 59);
  assert.equal(g.scale, 1);
});

test('30 minutes of a load that comes and goes: never back and forth (20 seeds)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let s = seed * 7919;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    let until = 0;
    let js = 5;
    let fill = 9;
    let fixed = 3;
    const next = (t) => {
      if (t < until) return;
      until = t + 5 + rnd() * 60;
      js = rnd() < 0.7 ? 5 : 9 + rnd() * 6;
      fill = rnd() < 0.6 ? 8 : 9 + rnd() * 6;
      fixed = rnd() < 0.8 ? 3 : 8;
    };
    const { log } = play({ start: XR_TIERS[seed % 3].id, seconds: 1800, gpu: (t, sc, tier, l) => (next(t), fixed + (l ? 0.85 : 1) * fill * px(sc, tier)), cpu: (t, l) => js * (l >= LIGHT.work ? 0.75 : 1) });
    assert.ok(log.length <= 24, `seed ${seed}: ${log.length} changes in 30 minutes`);
    const off = log.filter((e) => e.what === 'light 0');
    for (let i = 1; i < off.length; i++) assert.ok(off[i].t - off[i - 1].t >= 60, `seed ${seed}`);
  }
});

test('a session that started with the light venue has nothing less to draw: straight on', () => {
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: 2, scales: VIEW_SCALE, ...XR_GOVERNOR });
  g.canDrawLess = false;
  g.setCanScale(false);
  let t = 0;
  for (let i = 0; i < 2000; i++) g.feed((t += i % 3 ? 13.9 : 27.8), 72, false, 5);
  assert.equal(g.light, LIGHT.off);
  g.canLight = false;
  for (let i = 0; i < 2000; i++) g.feed((t += i % 3 ? 13.9 : 27.8), 72, false, 14);
  assert.equal(g.light, LIGHT.off, 'pinned by ?light=');
});

test('the light path: what each level leaves out, and all of it comes back', () => {
  const p = { fx: null, halfRate: false, setTierFx: (f) => (p.fx = f) };
  const w = { d: '', setDetail: (d) => (w.d = d) };
  const tuning = { predictSlice: 40, solveSlice: 1500 };
  const lp = new LightPath({ presenter: () => p, world: () => w, tuning });
  lp.setTier('balanced');
  assert.equal(p.fx, TIER_FX.balanced);
  lp.set(LIGHT.draw);
  assert.deepEqual([w.d, p.halfRate, p.fx, tuning.solveSlice], [1, false, TIER_FX.performance, 1500]);
  lp.set(LIGHT.work);
  assert.deepEqual([w.d, p.halfRate, tuning.predictSlice, tuning.solveSlice], [2, true, 20, 750]);
  lp.setTier('quality');
  assert.equal(p.fx, TIER_FX.performance, 'a tier change does not bring the extras back');
  lp.set(LIGHT.off);
  assert.deepEqual([w.d, p.halfRate, p.fx, tuning.predictSlice, tuning.solveSlice], [0, false, TIER_FX.quality, 40, 1500]);
});

test('the presenter\'s half rate: officials and the far body only, with the whole time; never a stroke or a held ball', () => {
  const src = fs.readFileSync(new URL('../src/game/presenter.js', import.meta.url), 'utf8');
  assert.equal((src.match(/this\.halfRate \|\|/g) || []).length, 2);
  assert.match(src, /!this\.halfRate \|\| !this\._halfOdd \|\| fp\.stroke \|\| fp\.ballInHand/);
  assert.match(src, /this\.farBody\.update\(this\._farDt, fp\)/);
  assert.match(src, /game\.events\.length > 0\) \{\s*this\.world\.officials\?\.update\(this\._offDt, game\)/);
});

test('the report says what was found', () => {
  const st = new SessionStats(null);
  st.time = 10;
  st.interval(14, 13.9, 3);
  for (let i = 0; i < 300; i++) st.interval(i % 5 ? 13.9 : 27.8, 13.9, 6);
  assert.equal(st.frameFacts().limit, 'GPU');
  st.notPixels = true;
  assert.equal(st.frameFacts().limit, 'notPixels');
  assert.match(graphicsText({ ...st.frameFacts(), hz: 72, tier: 'Balanced', scale: 1, changes: [] }), / · not pixel-limited$/);
  st.reset();
  assert.equal(st.notPixels, false);
});

// ---- the ground ------------------------------------------------------------
test('the ground\'s grid: every line lies in cells that look for lines, and a pixel\'s reach round it', async () => {
  const { groundGeometry } = await import('../src/world/court.js');
  const g = groundGeometry();
  const pos = g.attributes.position.array;
  const lo = g.attributes.aLineLo.array;
  const idx = g.index.array;
  assert.ok(idx.length / 3 < 8000, `${idx.length / 3} triangles`);
  const flag = (x, z) => {
    // the triangle under (x, z), its flag: flat, its last vertex's (perf pass 5; it was interpolated)
    for (let k = 0; k < idx.length; k += 3) {
      const [a, b, c] = [idx[k], idx[k + 1], idx[k + 2]];
      const ax = pos[a * 3];
      const az = pos[a * 3 + 2];
      if (Math.abs(x - ax) > 1 || Math.abs(z - az) > 1) continue;
      const e1x = pos[b * 3] - ax;
      const e1z = pos[b * 3 + 2] - az;
      const e2x = pos[c * 3] - ax;
      const e2z = pos[c * 3 + 2] - az;
      const d = e1x * e2z - e2x * e1z;
      const u = ((x - ax) * e2z - e2x * (z - az)) / d;
      const v = (e1x * (z - az) - (x - ax) * e1z) / d;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return lo[c * 4] < 90 || lo[c * 4 + 3] < 90 ? 1 : 0;
    }
    return NaN;
  };
  const { halfLength: hl, singlesHalf: sh, doublesHalf: dh, serviceLine: sl } = COURT;
  const R = 0.2; // m: farther than half a pixel's footprint reaches at the far baseline
  for (let i = -20; i <= 20; i++) {
    for (const s of [-1, 1]) {
      const z = (i / 20) * hl;
      for (const e of [-R, 0, R]) {
        for (const x of [sh, dh]) assert.ok(flag(s * x + e, z) > 0, `sideline ${s * x + e}, ${z}`);
        assert.ok(flag((i / 20) * dh, s * hl + e) > 0);
        assert.ok(flag((i / 20) * sh, s * sl + e) > 0);
        if (Math.abs(z) < sl) assert.ok(flag(e, z) > 0);
      }
    }
  }
  assert.equal(flag(2, 9), 0, 'the open court looks for none');
  assert.equal(flag(8, 15), 0);
});

test('what is baked into the ground\'s colour map: the wear in its alpha, a few per cent of colour, no shift', async () => {
  const { bakeSurface, SURFACE_LOOK } = await import('../src/world/court.js');
  const N = 256;
  let s = 5;
  const med = Float32Array.from({ length: N * N }, () => 0.35 + 0.3 * ((s = (s * 16807) % 2147483647) / 2147483647));
  for (const id of ['hard', 'clay', 'grass']) {
    const w = 128;
    const h = 256;
    const px = new Uint8ClampedArray(w * h * 4).fill(120);
    bakeSurface(px, w, h, SURFACE_LOOK[id], med, N);
    let c = 0;
    let a = 0;
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < px.length; i += 4) {
      c += px[i];
      a += px[i + 3];
      lo = Math.min(lo, px[i]);
      hi = Math.max(hi, px[i]);
    }
    assert.ok(Math.abs(c / (w * h) - 120) < 1, `${id}: the mean stays`);
    assert.ok(Math.abs(a / (w * h) - 127.5) < 6, `${id}: the wear round its middle`);
    assert.ok(lo > 110 && hi < 130 && hi > lo, `${id}: ${lo}-${hi}`);
  }
});

test('the ground\'s shaders: short, the light one with three textures, both prepared by the warm-up', () => {
  const src = fs.readFileSync(new URL('../src/world/court.js', import.meta.url), 'utf8');
  const frag = src.slice(src.indexOf('const groundFrag'), src.indexOf('// ---------------------------------------------------------------- painting'));
  assert.equal((frag.match(/texture2D\(/g) || []).length, 4); // (the grain's once in each program)
  const light = frag.replace(/#ifdef COURT_FULL[\s\S]*?#(else|endif)/g, '');
  assert.equal((light.match(/texture2D\(/g) || []).length, 3);
  assert.ok(!/textureGrad|textureLod|texture2DLod/.test(frag));
  const world = fs.readFileSync(new URL('../src/world/world.js', import.meta.url), 'utf8');
  assert.match(world, /warmObjects: quality === 'low' \? \[glow\.mesh\] : \[glow\.mesh, court\.light, \.\.\.crowd\.hidden\]/);
});

// ---- the point's end ---------------------------------------------------------
test('the scoreboard in parts: its rows, then its strip, each queued for upload by itself', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom?.();
  const { Scoreboard, BAND_ROWS } = await import('../src/ui/scoreboard.js');
  const sb = new Scoreboard();
  const p = {};
  sb.renderer = { properties: { get: () => p }, copyTextureToTexture() {} };
  const snap = (n) => ({ sets: [[n, 0]], points: { near: 0, far: 0 }, server: 'near', isOver: false });
  sb.set(snap(0), { info: 'A' });
  assert.equal(sb.draw(true), true);
  assert.equal(sb.dirty, false, 'not on the GPU yet: all of it');
  p.__webglTexture = {};
  p.__version = sb.texture.version;
  sb.set(snap(1), { info: 'B' });
  assert.equal(sb.draw(true), true);
  assert.deepEqual([sb.dirty, sb.pending, sb._bands.length / 2], [true, true, Math.ceil(336 / BAND_ROWS)]);
  assert.equal(sb.draw(true), true);
  assert.deepEqual([sb.dirty, sb._bands.length / 2], [false, Math.ceil(336 / BAND_ROWS) + Math.ceil(176 / BAND_ROWS)]);
  assert.equal(sb.draw(true), false);
  sb.set(snap(1), { info: 'C' }); // the strip alone
  sb.draw(true);
  assert.equal(sb.dirty, false);
  while (sb.flush(1));
  assert.equal(sb.pending, false);
});

test('a session that needed the light scene does not try a higher tier next time, and earns no Quality level', async () => {
  const { chooseStartTier, recordSession, recordQuality } = await import('../src/app/perfGovernor.js');
  const base = { tier: 'balanced', last: null, backoff: 0, notified: false, quality: 1 };
  const report = { tier: 'balanced', from: 'balanced', seconds: 400, lateFraction: 0.002, stepped: false, minScale: 1, light: 0 };
  const start = { reason: 'stored', probe: false };
  assert.equal(chooseStartTier(recordSession(base, start, report)).reason, 'step-up');
  const kept = recordSession(base, start, { ...report, light: 1 });
  assert.equal(chooseStartTier(kept).reason, 'stored');
  const { savePerfState, loadPerfState } = await import('../src/app/perfGovernor.js');
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  savePerfState(storage, kept);
  assert.equal(chooseStartTier(loadPerfState(storage)).reason, 'stored', 'the light step outlives a reload');
  const q = { ...report, tier: 'quality', from: 'quality' };
  assert.equal(recordQuality(1, q), 2);
  assert.equal(recordQuality(1, { ...q, light: 1 }), 1);
});

// ---- the steady stutter (perf pass 4) -------------------------------------------
// A GPU / CPU a few per cent over its budget works through a backlog: it misses about that share of the
// refreshes, not all of them. noise: random misses; stall: {every, long} s of frames shown twice.
function stutter({ start = 'balanced', seconds = 600, gpu = () => 7, cpu = () => 5, noise = 0, stall = null, seed = 1, hold = null }) {
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: tierIndex(start), scales: VIEW_SCALE, ...XR_GOVERNOR });
  let s = seed * 7919 + 1;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const log = [];
  let state = '1 0';
  let back = 0;
  let t = 0;
  let late = 0;
  let n = 0;
  g.feed(0, 72);
  while (t < seconds * 1000) {
    const hz = g.tier.hz;
    const b = 1000 / hz;
    const js = cpu(g.light) * (1 + 0.2 * (rnd() - 0.5));
    back = Math.max(0, back + Math.max(gpu(g.scale, g.tier, g.light) * (1 + 0.12 * (rnd() - 0.5)), js) - b);
    let k = 1;
    if (back >= b) {
      back -= b;
      k = 2;
    }
    if (rnd() < noise || (stall && (t / 1000) % stall.every < stall.long)) k = 2;
    t += k * b;
    n++;
    if (k > 1) late++;
    const stepped = g.feed(t, hz, hold ? hold(t / 1000) : false, js);
    const now = `${g.scale} ${g.light}`;
    if (stepped || now !== state) log.push({ t: t / 1000, what: `${g.tier.id} ${(state = now)}` });
  }
  return { g, log, late: late / n };
}

test('a GPU 4-8 % over its budget: answered within 20 s, under 1 % late over ten minutes, one try up per growing wait', () => {
  for (const [start, base, ms] of [['balanced', 1.21, 1000 / 72], ['quality', 1, 1000 / 90]]) {
    for (const over of [1.04, 1.06, 1.08]) {
      const { log, late, g } = stutter({ start, gpu: (sc, T) => ms * over * (0.2 + (0.8 * sc * sc * T.fbScale ** 2) / base) });
      assert.ok(log[0].t < 20, `${start} ${over}: ${log[0].t.toFixed(0)} s`);
      assert.ok(late < 0.01, `${start} ${over}: ${(100 * late).toFixed(1)} % late`);
      assert.equal(g.scale, 0.9);
      assert.equal(g.notPixels, false);
      const ups = log.filter((e) => / 1 0$/.test(e.what)).map((e) => e.t);
      assert.ok(ups.length <= 2, `${ups.length} tries at full size`);
      assert.ok(ups.length < 2 || ups[1] - ups[0] > 200, 'the second try waits longer');
    }
  }
});

test('a mild stutter pixels do not fix: sharp again and the light path; one nothing fixes does not cost the tier', () => {
  const draws = stutter({ gpu: (sc, T, light) => (1000 / 72) * 1.04 * (light ? 0.95 : 1) });
  assert.deepEqual(draws.log.slice(0, 3).map((e) => e.what), ['balanced 0.9 0', 'balanced 0.8 0', 'balanced 1 2']);
  assert.ok(draws.g.report().notPixels && draws.late < 0.01);
  const js = stutter({ cpu: (light) => (1000 / 72) * 1.04 * (light === LIGHT.work ? 0.8 : 1) });
  assert.equal(js.log[0].what, 'balanced 1 2', 'the frame\'s own work: no blur');
  assert.ok(js.late < 0.01);
  const lost = stutter({ noise: 0.04 });
  assert.equal(lost.g.scale, 1);
  assert.equal(lost.g.tier.id, 'balanced');
  assert.ok(lost.log.length <= 6, `${lost.log.length} changes in ten minutes`);
  // at 90 Hz the lower rate is worth it
  assert.equal(stutter({ start: 'quality', gpu: () => 11.6 }).g.tier.id, 'balanced');
});

test('healthy sessions are left alone: random misses, clumps at the point\'s end, a stall across two windows, the menu', () => {
  for (const start of ['balanced', 'quality']) {
    for (let seed = 1; seed <= 8; seed++) {
      for (const noise of [0.005, 0.01, 0.015]) assert.equal(stutter({ start, noise, seed }).log.length, 0, `${start}, ${noise * 100} % random misses`);
      assert.equal(stutter({ start, noise: 0.003, stall: { every: 8, long: 0.15 }, seed }).log.length, 0, 'a clump of late frames every 8 s');
      assert.equal(stutter({ start, noise: 0.003, stall: { every: 19.7, long: 0.4 }, seed }).log.length, 0, 'a 0.4 s stall every 20 s, wherever it falls');
    }
    // 60 % of the frames late, but only in the menu or a fade
    assert.equal(stutter({ start, stall: { every: 10, long: 6 }, hold: (t) => t % 10 < 6.1 }).log.length, 0);
  }
});

test('the shadow map on the grid: a cell drawn from its corners is within SHADE_ERR of the map at every texel, one with an edge in it fetches the map', async () => {
  const { groundGeometry, shadeGrid, SHADE_ERR } = await import('../src/world/court.js');
  const g = groundGeometry();
  const w = 256;
  const h = 512;
  const px = new Uint8ClampedArray(w * h * 4);
  // sun (r): a soft slanted edge; sky (g): a slow gradient (linear: the corners carry it); contact (b): a small blob
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = 60 + 195 * Math.max(0, Math.min(1, (x + y * 0.2 - 150) / 6));
      px[i + 1] = 128 + (x / w) * 100;
      px[i + 2] = 255 - 120 * Math.max(0, 1 - Math.hypot(x - 40, y - 300) / 5);
      px[i + 3] = 255;
    }
  }
  shadeGrid(g, px, w, h);
  const a = g.attributes.aShade;
  assert.ok(a.normalized);
  const [nx, nz] = g.userData.cells;
  const idx = g.index.array;
  let fetched = 0;
  let worst = 0;
  for (let k = 0; k < idx.length; k += 3) {
    const t = [idx[k], idx[k + 1], idx[k + 2]];
    const cell = t[2]; // (the last vertex gives the flat flag)
    const i0 = cell % (nx + 1);
    const j0 = Math.floor(cell / (nx + 1)) - 1;
    assert.equal((k / 6) | 0, j0 * nx + i0, 'both triangles end on the same corner, no other cell\'s');
    if (a.array[cell * 4 + 3]) {
      fetched++;
      continue;
    }
    // the cell's texel centres in this triangle
    const [p, q, r] = t.map((v) => [((v % (nx + 1)) / nx) * w - 0.5, (Math.floor(v / (nx + 1)) / nz) * h - 0.5]);
    const d = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
    for (let y = Math.ceil((j0 / nz) * h - 0.5); y <= ((j0 + 1) / nz) * h - 0.5; y++) {
      for (let x = Math.ceil((i0 / nx) * w - 0.5); x <= ((i0 + 1) / nx) * w - 0.5; x++) {
        const u = ((x - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (y - p[1])) / d;
        const v = ((q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1])) / d;
        if (u < 0 || v < 0 || u + v > 1) continue;
        for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(a.array[t[0] * 4 + c] * (1 - u - v) + a.array[t[1] * 4 + c] * u + a.array[t[2] * 4 + c] * v - px[(y * w + x) * 4 + c]));
      }
    }
  }
  assert.ok(worst <= SHADE_ERR + 1e-6, `${worst}`);
  const share = fetched / (idx.length / 3);
  assert.ok(share > 0.03 && share < 0.3, `${(100 * share).toFixed(0)} % of the cells fetch`);
});
