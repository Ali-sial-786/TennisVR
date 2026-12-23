// The frame-rate governor: windows of late frames, ignored hitches, steps
// down only, the stored tier across sessions, and the desktop ladder.
// Deterministic: every frame time is synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  PerfGovernor,
  XR_TIERS,
  XR_GOVERNOR,
  DESKTOP_GOVERNOR,
  desktopTiers,
  desktopTierFor,
  effectiveTier,
  tierIndex,
  chooseStartTier,
  recordSession,
  loadPerfState,
  savePerfState,
  PERF_STORAGE_KEY,
  STEP_UP,
} from '../src/app/perfGovernor.js';
import * as THREE from 'three';
import { fakeCanvas } from './helpers/fakeDom.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';

// Feed `seconds` of frames at `hz` (frame interval 1000/hz ms) with the
// session's target `targetHz`. opts.ignore(t) marks frames not to count,
// opts.each(t) runs before each frame. Returns {t, steps}.
function run(gov, start, seconds, hz, targetHz, opts = {}) {
  const dt = 1000 / hz;
  let t = start;
  let steps = 0;
  const n = Math.round((seconds * 1000) / dt);
  for (let i = 0; i < n; i++) {
    t += dt;
    if (opts.each) opts.each(t);
    if (gov.feed(t, typeof targetHz === 'function' ? targetHz(gov) : targetHz, opts.ignore ? opts.ignore(t) : false)) steps++;
  }
  return { t, steps };
}
const xrGov = (tier = 0) => new PerfGovernor({ tiers: XR_TIERS, tier, ...XR_GOVERNOR });
const tierHz = (g) => g.tier.hz; // the session follows the tier's rate

test('the tier table', () => {
  assert.deepEqual(XR_TIERS.map((t) => [t.id, t.hz, t.fbScale, t.foveation, t.venue]), [
    ['quality', 90, 1.0, 1, 'high'],
    ['balanced', 72, 1.1, 1, 'high'],
    ['performance', 72, 1.0, 1, 'low'],
  ]);
  assert.equal(tierIndex('balanced'), 1);
  assert.equal(tierIndex('nonsense'), 0);
  assert.deepEqual(effectiveTier(XR_TIERS[0], { hz: 72, fbScale: null, foveation: 1, venue: null }), { id: 'quality', label: 'Quality', hz: 72, fbScale: 1.0, foveation: 1, venue: 'high', msaa: 4 });
  assert.deepEqual(effectiveTier(XR_TIERS[2]), { ...XR_TIERS[2] });
});

test('steady 90 Hz stays at quality', () => {
  const g = xrGov();
  const r = run(g, 1000, 120, 90, 90);
  assert.equal(r.steps, 0);
  assert.equal(g.tier.id, 'quality');
  assert.ok(g.windows > 40, `${g.windows} windows`);
  assert.equal(g.badWindows, 0);
  // natural jitter (a frame 20 % slow now and then) is not late
  const j = xrGov();
  let t = 0;
  for (let i = 0; i < 90 * 60; i++) {
    t += i % 7 === 0 ? 13.3 : 11.1;
    assert.equal(j.feed(t, 90), false);
  }
  assert.equal(j.badWindows, 0);
});

test('sustained 45 Hz at a 90 Hz target steps down after two windows, and again if 72 Hz still fails', () => {
  const g = xrGov();
  // the first 4 s are warm-up; then two 1 s windows of 45 Hz
  let r = run(g, 0, 4 + 1 + 0.5, 45, tierHz);
  assert.equal(r.steps, 0, 'one bad window is not enough');
  assert.equal(g.streak, 1);
  r = run(g, r.t, 0.6, 45, tierHz);
  assert.equal(r.steps, 1);
  assert.equal(g.tier.id, 'balanced');
  assert.ok(g.lastStep.value > 0.9, 'every frame was late');
  // at the 72 Hz target the app now runs at 36 Hz: still failing
  r = run(g, r.t, 1 + 2 * 1 + 0.1, 36, tierHz);
  assert.equal(r.steps, 1);
  assert.equal(g.tier.id, 'performance');
  // nothing below performance
  r = run(g, r.t, 30, 36, tierHz);
  assert.equal(r.steps, 0);
  assert.equal(g.tier.id, 'performance');
  assert.equal(g.sessionSteps, 2);
});

test('72 Hz at a 90 Hz target is not late; holding 72 after a step is fine', () => {
  // a 13.9 ms frame against an 11.1 ms target is 1.25x: within 1.5x
  const g = xrGov();
  run(g, 0, 60, 72, 90);
  assert.equal(g.badWindows, 0);
  // balanced, the session at 72 Hz, the app holds it
  const b = xrGov(1);
  assert.equal(run(b, 0, 120, 72, 72).steps, 0);
});

test('just over 10 % late frames for two windows steps; just under does not', () => {
  const mk = (every) => {
    const g = xrGov();
    let t = 0;
    let steps = 0;
    for (let i = 0; i < 90 * 12 && !steps; i++) {
      t += i % every === 0 ? 22.2 : 11.1; // one late frame in `every` (until the first step)
      if (g.feed(t, 90)) steps++;
    }
    return { g, steps };
  };
  assert.equal(mk(12).steps, 0, '~8 % late');
  const over = mk(7); // ~14 %
  assert.equal(over.steps, 1);
  assert.equal(over.g.tier.id, 'balanced');
});

test('a single hitch, even a long one, never steps', () => {
  for (const hitchMs of [50, 120, 300, 450, 2000]) {
    const g = xrGov();
    let r = run(g, 0, 10, 90, 90);
    g.feed(r.t + hitchMs, 90); // one long frame
    r = run(g, r.t + hitchMs, 30, 90, 90);
    assert.equal(g.steps, 0, `${hitchMs} ms hitch`);
    assert.equal(g.tier.id, 'quality');
  }
  // a burst of 8 late frames (a GC, a shot plan) inside a window
  const g = xrGov();
  let r = run(g, 0, 10, 90, 90);
  r = run(g, r.t, 8 / 45, 45, 90);
  r = run(g, r.t, 30, 90, 90);
  assert.equal(g.steps, 0);
});

test('a paused or blurred period never steps, however slow', () => {
  const g = xrGov();
  let r = run(g, 0, 10, 90, 90);
  // 60 s with the menu open / the system menu up, at 30 Hz
  r = run(g, r.t, 60, 30, 90, { ignore: () => true });
  assert.equal(g.steps, 0);
  assert.equal(g.streak, 0);
  r = run(g, r.t, 20, 90, 90);
  assert.equal(g.steps, 0);
  assert.ok(g.ignored >= 1790);
});

test('round 6: a sustained miss steps 2-3 s after it starts, whenever it starts; the first 4 s never count', () => {
  // from a clean start: smooth 90 Hz, then the app drops to 60 Hz (every frame 1.5x+ late)
  for (const startS of [10, 10.3, 10.7, 31.9]) {
    const g = xrGov();
    let r = run(g, 0, startS, 90, 90);
    assert.equal(g.badWindows, 0);
    const t0 = r.t;
    let stepAt = -1;
    r = run(g, r.t, 6, 40, tierHz, { each: (t) => { if (stepAt < 0 && g.sessionSteps > 0) stepAt = t; } });
    assert.ok(stepAt > 0, 'stepped');
    const after = (stepAt - t0) / 1000;
    assert.ok(after >= 1 && after <= 3.05, `stepped ${after.toFixed(2)} s after the frames went late`);
  }
  // the session's first 4 s at 20 Hz (an entry fade, the first uploads), then smooth: never a bad window
  const g = xrGov();
  let r = run(g, 0, 3.95, 20, 90);
  r = run(g, r.t, 60, 90, 90);
  assert.equal(g.badWindows, 0);
  assert.equal(g.steps, 0);
});

test('intervals in the warm-up and after a spawn fade are ignored', () => {
  // the first 4 s of a session are never counted
  const g = xrGov();
  let r = run(g, 0, 3.9, 30, 90);
  assert.equal(g.windows, 0);
  assert.equal(g._wFrames, 0);
  // spawns: a 1.2 s fade every 8 s (the hold runs to 1 s after it). The
  // fade frames themselves are slow (15 Hz); play in between is smooth.
  const gs = xrGov();
  let fadeEnd = -1;
  r = run(gs, 0, 3, 90, 90);
  for (let k = 0; k < 10; k++) {
    // the fade, held each frame while it is up
    r = run(gs, r.t, 1.2, 15, 90, { each: () => gs.hold(1) });
    fadeEnd = r.t;
    r = run(gs, r.t, 6.8, 90, 90);
  }
  assert.ok(fadeEnd > 0);
  assert.equal(gs.steps, 0);
  assert.equal(gs.badWindows, 0);
  // without the holds the same pattern would have counted the slow frames
  const raw = xrGov();
  r = run(raw, 0, 3, 90, 90);
  for (let k = 0; k < 10; k++) {
    r = run(raw, r.t, 1.2, 15, 90);
    r = run(raw, r.t, 6.8, 90, 90);
  }
  assert.ok(raw.badWindows > 0, 'the test pattern does produce late frames');
  // a hold before the first frame of a session extends the warm-up
  const h = xrGov();
  h.hold(10);
  run(h, 0, 9.5, 30, 90);
  assert.equal(h.windows, 0);
});

test('never steps up within a session', () => {
  const g = xrGov();
  let r = run(g, 0, 4 + 2.2, 45, tierHz);
  assert.equal(g.tier.id, 'balanced');
  // the headset is now running perfectly for minutes: no way back up
  r = run(g, r.t, 300, 72, tierHz);
  assert.equal(g.tier.id, 'balanced');
  r = run(g, r.t, 300, 90, 90);
  assert.equal(g.tier.id, 'balanced');
  assert.equal(g.steps, 1);
});

test('a fixed (non-auto) governor measures but never steps', () => {
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: 0, auto: false, ...XR_GOVERNOR });
  run(g, 0, 60, 45, 90);
  assert.equal(g.steps, 0);
  assert.ok(g.badWindows > 10);
  assert.ok(g.snapshot().recent.lateFraction > 0.9);
});

test('first launch: balanced (round 8), and balanced when the headset has no 90 Hz', () => {
  const none = loadPerfState(null);
  assert.deepEqual(none, { tier: null, last: null, backoff: 0, notified: false, quality: 0 });
  assert.deepEqual(chooseStartTier(none, [72, 80, 90, 120]), { index: 1, reason: 'default', probe: false });
  assert.deepEqual(chooseStartTier(none, null), { index: 1, reason: 'default', probe: false }, 'unknown rates: balanced');
  assert.deepEqual(chooseStartTier(none, []), { index: 1, reason: 'default', probe: false });
  assert.deepEqual(chooseStartTier(none, new Float32Array([60, 72])), { index: 1, reason: 'no-90hz', probe: false });
  // a stored quality tier on a headset without 90 Hz is balanced
  assert.equal(chooseStartTier({ tier: 'quality', last: null, backoff: 0 }, [72]).index, 1);
});

// One simulated session: start, feed frames at `hz`, end. Returns the new state.
function session(state, rates, hz, seconds) {
  const start = chooseStartTier(state, rates);
  const g = xrGov(start.index);
  g.startSession();
  run(g, 0, seconds, hz, tierHz);
  return { start, gov: g, state: recordSession(state, start, g.report()) };
}

test('the stored tier across sessions: down sticks, a clean long session steps up once', () => {
  const rates = [72, 80, 90, 120];
  let s = { tier: 'quality', last: null, backoff: 0, notified: false, quality: 0 }; // (round 8: a first launch starts at balanced; this one was stored at quality)
  // session 1: the headset can't hold 90 (45 Hz) but holds 72
  let st = session(s, rates, 45, 3 + 5.2);
  assert.equal(st.gov.tier.id, 'balanced');
  s = st.state;
  assert.equal(s.tier, 'balanced');
  // session 2 starts at balanced; a short session (60 s) is not enough to step up
  st = session(s, rates, 72, 60);
  assert.deepEqual([st.start.reason, st.gov.tier.id], ['stored', 'balanced']);
  s = st.state;
  assert.equal(s.tier, 'balanced');
  // session 3: 4 clean minutes at balanced
  st = session(s, rates, 72, 240);
  s = st.state;
  assert.ok(s.last.seconds >= STEP_UP.minSeconds && s.last.lateFraction < STEP_UP.maxLateFraction, JSON.stringify(s.last));
  // session 4 starts one tier up (a probe) ...
  st = session(s, rates, 45, 3 + 5.2); // ... and fails again: back to balanced, backing off
  assert.deepEqual([st.start.reason, st.start.index], ['step-up', 0]);
  assert.equal(st.gov.tier.id, 'balanced');
  s = st.state;
  assert.equal(s.tier, 'balanced');
  assert.equal(s.backoff, STEP_UP.backoffSessions);
  // clean sessions while backing off don't probe
  for (let k = 0; k < STEP_UP.backoffSessions; k++) {
    st = session(s, rates, 72, 200);
    assert.equal(st.start.reason, 'stored', `backing off, session ${k}`);
    s = st.state;
  }
  assert.equal(s.backoff, 0);
  // then a probe again, and this time quality holds for good
  st = session(s, rates, 90, 120);
  assert.equal(st.start.reason, 'step-up');
  s = st.state;
  assert.equal(s.tier, 'quality');
  // at the top there is nothing to step up to
  st = session(s, rates, 90, 400);
  assert.deepEqual([st.start.reason, st.start.index], ['stored', 0]);
});

test('a step-up probe too short to tell keeps the old tier', () => {
  const s = { tier: 'performance', last: { tier: 'performance', seconds: 400, lateFraction: 0.002 }, backoff: 0, notified: true };
  const st = session(s, [72, 90], 72, 30);
  assert.equal(st.start.reason, 'step-up');
  assert.equal(st.gov.tier.id, 'balanced');
  assert.equal(st.state.tier, 'performance');
  assert.equal(st.state.notified, true, 'kept');
  // and the short session doesn't count as a clean one at performance
  assert.equal(chooseStartTier(st.state, [72, 90]).reason, 'stored');
});

test('recordSession is idempotent from the session start (checkpoints)', () => {
  const base = { tier: 'quality', last: null, backoff: 0, notified: false, quality: 0 };
  const start = chooseStartTier(base, [90]);
  const g = xrGov(start.index);
  run(g, 0, 40, 90, 90);
  const a = recordSession(base, start, g.report());
  run(g, 40000, 40, 90, 90);
  const b = recordSession(base, start, g.report());
  assert.equal(a.tier, 'quality');
  assert.equal(b.tier, 'quality');
  assert.ok(b.last.seconds > a.last.seconds);
});

test('perf storage: round trip, bad data, throwing storage', () => {
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
  const s = { tier: 'balanced', last: { tier: 'balanced', seconds: 200.5, lateFraction: 0.003 }, backoff: 2, notified: true, quality: 1 };
  assert.equal(savePerfState(storage, s), true);
  assert.ok(PERF_STORAGE_KEY in data);
  assert.notEqual(PERF_STORAGE_KEY, 'tennisvr.settings');
  assert.deepEqual(loadPerfState(storage), s);
  data[PERF_STORAGE_KEY] = '{oops';
  assert.deepEqual(loadPerfState(storage), { tier: null, last: null, backoff: 0, notified: false, quality: 0 });
  data[PERF_STORAGE_KEY] = JSON.stringify({ tier: 'ultra', last: { tier: 'x', seconds: 'a' }, backoff: -3, notified: 'yes' });
  assert.deepEqual(loadPerfState(storage), { tier: null, last: null, backoff: 0, notified: false, quality: 0 });
  const throwing = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('Quota'); } };
  assert.deepEqual(loadPerfState(throwing).tier, null);
  assert.equal(savePerfState(throwing, s), false);
  assert.equal(savePerfState(null, s), false);
});

test('desktop: the pixel-ratio ladder steps when frames average over 33 ms for several seconds', () => {
  assert.deepEqual(desktopTiers(2).map((t) => t.pixelRatio), [2, 1.5, 1]);
  assert.deepEqual(desktopTiers(3).map((t) => t.pixelRatio), [2, 1.5, 1], 'capped at 2');
  assert.deepEqual(desktopTiers(1.25).map((t) => t.pixelRatio), [1.25, 1]);
  assert.deepEqual(desktopTiers(1).map((t) => t.pixelRatio), [1]);
  assert.deepEqual(desktopTiers(undefined).map((t) => t.pixelRatio), [1]);
  const tiers = desktopTiers(2);
  assert.equal(desktopTierFor('auto', tiers), 0);
  assert.equal(desktopTierFor('quality', tiers), 0);
  assert.equal(desktopTierFor('balanced', tiers), 1);
  assert.equal(desktopTierFor('performance', tiers), 2);
  assert.equal(desktopTierFor('balanced', desktopTiers(1)), 0);

  const g = new PerfGovernor({ tiers, ...DESKTOP_GOVERNOR });
  // 60 fps with a few dropped frames: stays
  let t = 0;
  for (let i = 0; i < 60 * 60; i++) {
    t += i % 10 === 0 ? 50 : 16.7;
    g.feed(t);
  }
  assert.equal(g.steps, 0);
  // 25 fps (40 ms): steps 2 -> 1.5 after two 3 s windows, then -> 1
  // (the first window may still be part 60 fps: within 9 s)
  let r = run(g, t, 9.5, 25, 0);
  assert.equal(g.tier.pixelRatio, 1.5);
  // the next step needs the 2 s settle and two more windows
  r = run(g, r.t, 9, 25, 0);
  assert.equal(g.tier.pixelRatio, 1);
  r = run(g, r.t, 30, 25, 0);
  assert.equal(g.tier.pixelRatio, 1, 'the bottom');
  // a weak machine at 30 fps (33.3 ms, right at the limit) is left alone
  const w = new PerfGovernor({ tiers, ...DESKTOP_GOVERNOR });
  run(w, 0, 60, 30.2, 0);
  assert.equal(w.steps, 0);
  // a hidden tab (a 5 s gap) is not a slow frame
  const h = new PerfGovernor({ tiers, ...DESKTOP_GOVERNOR });
  r = run(h, 0, 10, 60, 0);
  h.feed(r.t + 5000);
  run(h, r.t + 5000, 20, 60, 0);
  assert.equal(h.steps, 0);
});

test('feed allocates nothing (coarse guard)', () => {
  // in a child with a 64 MB young generation, so no scavenge hides garbage
  const script = `
    import { PerfGovernor, XR_TIERS, XR_GOVERNOR } from './src/app/perfGovernor.js';
    const g = new PerfGovernor({ tiers: XR_TIERS, ...XR_GOVERNOR });
    // whole-millisecond times: a fractional double passed to a call is boxed
    // by the caller (16 B), which is the harness, not feed()
    const loop = (n, t) => { for (let i = 0; i < n; i++) { t += (i % 5 === 0) ? 23 : 11; g.feed(t, 90, i % 97 === 0); if (i % 1000 === 0) g.hold(0.2); } return t; };
    let t = loop(200000, 0);
    g.auto = false; // keep the tier where it is: a step allocates its log line
    t = loop(50000, t);
    // the least of three windows: a one-off (a deopt and re-optimisation
    // allocates code and feedback) can't fail it, steady garbage still does
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      gc();
      const a = process.memoryUsage().heapUsed;
      t = loop(300000, t);
      const b = process.memoryUsage().heapUsed;
      best = Math.min(best, (b - a) / 300000);
    }
    console.log(JSON.stringify({ perFeed: best }));
  `;
  // ALLOC_FLAGS: no background compiler or GC threads, so the reading does
  // not depend on how busy the machine is (test/helpers/allocFlags.js)
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.perFeed < 4, `feed allocates ${r.perFeed.toFixed(2)} B per call`);
});

test('the pause menu shows the tier Auto is on, and cycles the graphics choice', () => {
  const settings = { ...DEFAULT_SETTINGS };
  let tier = 'Balanced';
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, { settings, autoTier: () => tier });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  pause.go('settings'); // (round 8: Settings › Graphics, one pull from the first page)
  const item = () => menu.items.find((it) => it.id === 'graphics');
  assert.equal(item().value, 'Auto · Balanced');
  tier = 'Performance';
  pause.refresh();
  assert.equal(item().value, 'Auto · Performance');
  assert.deepEqual(pause.handle('graphics', 1), { type: 'setting', key: 'graphics', value: 'quality' });
  settings.graphics = 'quality';
  pause.refresh();
  assert.equal(item().value, 'Quality', 'a fixed tier shows plainly');
  assert.equal(pause.handle('graphics', -1).value, 'auto');
});
