// Round 6 performance (docs/dev/reports/performance.md, "Round 6"): the XR
// pose garbage (one viewer pose a frame shared with three, the aim pose read
// only when wanted), the scoreboard's band uploads, the frame CPU time and
// graphics tier in the Session report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fakeDom.js';
import { XRInput } from '../src/player/xrInput.js';
import { frameStart, frameEnd, viewerPoseStats } from '../src/app/viewerPoseShare.js';
import { Scoreboard, BAND_ROWS } from '../src/ui/scoreboard.js';
import { SessionStats } from '../src/app/sessionStats.js';
import { Diagnostics } from '../src/game/diag.js';
import { buildReport, LINE_CHARS, ROW_CHARS } from '../src/ui/sessionReport.js';
import { spawnSync } from 'node:child_process';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';

installFakeDom();

// ------------------------------------------------------------ XR poses --

// A frame whose poses differ per space and per frame, counting the runtime's calls.
class CountingFrame {
  constructor(k, sources, counts) {
    this.k = k;
    this.session = { inputSources: sources };
    this.counts = counts;
  }
  getPose(space) {
    this.counts.getPose++;
    if (!space || space.lost) return null;
    const s = space.id * 0.1 + this.k * 0.01;
    return { transform: { position: { x: s, y: 1 + s, z: -s }, orientation: { x: 0, y: Math.sin(s / 2), z: 0, w: Math.cos(s / 2) } }, emulatedPosition: false };
  }
  getViewerPose() {
    this.counts.getViewerPose++;
    const s = 0.5 + this.k * 0.01;
    return { transform: { position: { x: 0, y: 1.6, z: s }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false, views: [] };
  }
}
const pad = () => ({ axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0, touched: false })) });
const source = (handedness, base) => ({ handedness, targetRayMode: 'tracked-pointer', profiles: ['meta-quest-touch-plus'], gamepad: pad(), gripSpace: { id: base }, targetRaySpace: { id: base + 1 } });

test('XRInput reads a hand\'s aim pose only when something reads it in that frame, with the values an eager read gave', () => {
  const counts = { getPose: 0, getViewerPose: 0 };
  const L = source('left', 1);
  const R = source('right', 3);
  const input = new XRInput();
  // nothing reads the aim: two getPose a frame (the grips)
  for (let k = 0; k < 10; k++) input.update(new CountingFrame(k, [L, R], counts), {}, 1 / 72);
  assert.equal(counts.getPose, 20);
  assert.equal(counts.getViewerPose, 10);
  // read it: one more getPose for that hand, once per frame however often it is read
  const f = new CountingFrame(10, [L, R], counts);
  input.update(f, {}, 1 / 72);
  const a1 = input.hands.right.aim;
  const a2 = input.hands.right.aim;
  assert.equal(a1, a2);
  assert.equal(counts.getPose, 23);
  const want = f.getPose(R.targetRaySpace);
  assert.equal(a1.valid, true);
  assert.equal(a1.position.x, want.transform.position.x);
  assert.equal(a1.quaternion.y, want.transform.orientation.y);
  // the next frame: read again, a fresh pose
  input.update(new CountingFrame(11, [L, R], counts), {}, 1 / 72);
  assert.notEqual(input.hands.right.aim.position.x, want.transform.position.x);
  // a lost target ray: not valid; a controller gone: not valid, no read
  const Rlost = { ...R, targetRaySpace: { id: 9, lost: true } };
  input.update(new CountingFrame(12, [L, Rlost], counts), {}, 1 / 72);
  assert.equal(input.hands.right.aim.valid, false);
  input.update(new CountingFrame(13, [L], counts), {}, 1 / 72);
  assert.equal(input.hands.right, null);
  assert.equal(input._all.right.aim.valid, false);
  // a frame over (a real XRFrame throws outside its callback): the last pose stays
  const throwing = new CountingFrame(14, [L, R], counts);
  input.update(throwing, {}, 1 / 72);
  throwing.getPose = () => {
    throw new Error('InvalidStateError');
  };
  assert.doesNotThrow(() => input.hands.left.aim);
});

test('the viewer pose is fetched once a frame and shared (three asks first, XRInput second)', () => {
  const counts = { getPose: 0, getViewerPose: 0 };
  // a class of its own, so the prototype wrapped is this test's
  class Frame extends CountingFrame {}
  Frame.prototype.getViewerPose = CountingFrame.prototype.getViewerPose;
  const space = {};
  const before = viewerPoseStats();
  for (let k = 0; k < 5; k++) {
    const f = new Frame(k, [], counts);
    frameStart(f); // main.js: the top of the frame callback
    const a = f.getViewerPose(space); // three's call
    const b = f.getViewerPose(space); // XRInput's
    assert.equal(a, b, 'the same pose object');
    assert.notEqual(f.getViewerPose({}), a, 'another space: its own pose');
    frameEnd();
  }
  assert.equal(counts.getViewerPose, 10, 'one runtime call per frame and space');
  const after = viewerPoseStats();
  assert.equal(after.hits - before.hits, 5);
  // one frame object reused for two frames still gets a fresh pose after frameEnd
  const f = new Frame(1, [], counts);
  const p1 = f.getViewerPose(space);
  frameEnd();
  assert.notEqual(f.getViewerPose(space), p1);
});

// ---------------------------------------------------------- scoreboard --

// A renderer double: the texture "on the GPU" (properties), copyTextureToTexture recorded.
function fakeRenderer() {
  const props = new Map();
  const r = {
    copies: [],
    properties: { get: (t) => (props.has(t) ? props.get(t) : (props.set(t, {}), props.get(t))) },
    upload(tex) {
      const p = r.properties.get(tex);
      p.__webglTexture = {};
      p.__version = tex.version;
    },
    copyTextureToTexture(src, dst, region, at) {
      r.copies.push({ h: src.image.height, y: at.y, mips: dst.mipmapsAutoUpdate });
    },
  };
  return r;
}
const snap = (near, far) => ({ sets: [[near, far]], points: { near: 0, far: 0 }, server: 'near', isOver: false });

test('the scoreboard: the first paint uploads whole; a score change goes up as row bands, an info change as strip bands, one band per flush, the mipmaps once at the end', () => {
  const sb = new Scoreboard();
  const r = fakeRenderer();
  sb.renderer = r;
  sb.set(snap(0, 0), { info: 'FIRST SERVE 150 KM/H' });
  const v0 = sb.texture.version;
  sb.draw();
  assert.equal(sb.texture.version, v0 + 1, 'not on the GPU yet: a whole upload');
  assert.equal(sb.pending, false);
  r.upload(sb.texture);
  // the score: the player rows (0..336) in bands
  sb.set(snap(1, 0), { info: 'FIRST SERVE 150 KM/H' });
  sb.draw();
  assert.equal(sb.texture.version, v0 + 1, 'no whole upload');
  const rowBands = Math.ceil(336 / BAND_ROWS);
  assert.equal(sb._bands.length / 2, rowBands);
  for (let i = 0; i < rowBands; i++) assert.equal(sb.flush(1), 1);
  assert.equal(sb.pending, false);
  assert.equal(r.copies.length, rowBands);
  assert.deepEqual(r.copies.map((c) => c.mips), [...Array(rowBands - 1).fill(false), true], 'the mipmaps with the last band only');
  assert.equal(sb.texture.mipmapsAutoUpdate, true);
  // flipY: canvas rows 0..64 are the texture's top rows
  assert.equal(r.copies[0].y, 512 - BAND_ROWS);
  assert.equal(r.copies[0].h, BAND_ROWS);
  // the info strip only (336..512)
  r.copies.length = 0;
  sb.set(snap(1, 0), { info: 'RALLY 7' });
  sb.draw();
  assert.equal(sb._bands[0], 336);
  while (sb.flush(1));
  assert.equal(r.copies.length, Math.ceil(176 / BAND_ROWS));
  assert.equal(r.copies[r.copies.length - 1].y, 0, 'the strip is the texture\'s bottom');
  // both, repainted again before the bands went up: each band queued once
  sb.set(snap(2, 0), { info: 'RALLY 8' });
  sb.draw();
  sb.set(snap(3, 0), { info: 'RALLY 9' });
  sb.draw();
  assert.equal(sb._bands.length / 2, rowBands + Math.ceil(176 / BAND_ROWS));
  // a full upload pending (e.g. a context restore): the bands are dropped, it includes them
  sb.texture.needsUpdate = true;
  assert.equal(sb.flush(1), 0);
  assert.equal(sb.pending, false);
  // no renderer: whole uploads as before
  const plain = new Scoreboard();
  const pv = plain.texture.version;
  plain.set(snap(1, 1), {});
  plain.draw();
  plain.set(snap(2, 1), {});
  plain.draw();
  assert.equal(plain.texture.version, pv + 2);
});

// ------------------------------------------------------ Session report --

test('the frame CPU time p95 and the graphics tiers reach the Session report; FRAMES stays one menu line', () => {
  const d = new Diagnostics();
  const s = new SessionStats(d);
  for (let i = 0; i < 1000; i++) s.cpu(i < 940 ? 6.1 : 13.2); // 6 % of frames at 13.2 ms
  for (let i = 0; i < 720; i++) s.frame(1 / 72, false, 1 / 72);
  s.tier = 'Q>B';
  s.flush({ count: 0, last: '' }, 0);
  assert.equal(d.value('frame.p95'), 13.25, 'the top of the 13.2 ms bin');
  assert.equal(d.value('gfx.tier'), 'Q>B');
  d.set('body.eye', 1.62);
  d.set('pad.left.profile', 'meta-quest-touch-plus');
  d.set('pad.right.profile', 'meta-quest-touch-plus');
  const r = buildReport(d.snapshot());
  const frames = r.rows.find((x) => x.startsWith('FRAMES'));
  const pads = r.rows.find((x) => x.startsWith('PADS'));
  assert.equal(frames, 'FRAMES  72 Hz · late 0 % · CPU 13 ms · Q>B');
  assert.ok(frames.length <= LINE_CHARS);
  assert.match(pads, / · EYES 1\.62 m$/);
  assert.ok(pads.length <= ROW_CHARS);
  // the longest plausible values still fit (clipped at worst)
  d.set('frame.hz', 120);
  d.set('frame.late', 100);
  d.set('frame.p95', 140.5);
  d.set('gfx.tier', 'Q>B>P');
  for (const row of buildReport(d.snapshot()).rows) assert.ok(row.length <= ROW_CHARS, row);
  assert.ok(buildReport(d.snapshot()).rows.find((x) => x.startsWith('FRAMES')).length <= LINE_CHARS);
  // nothing measured: no CPU line
  const e = new SessionStats(new Diagnostics());
  assert.equal(e.cpuQuantile(0.95), null);
});

test('SessionStats.cpu() and XRInput.update without reading the aim allocate nothing', () => {
  // (a child with ALLOC_FLAGS: no background compiler or GC, so the reading does not depend on the machine's load)
  const script = `
    const { SessionStats } = await import('./src/app/sessionStats.js');
    const { XRInput } = await import('./src/player/xrInput.js');
    const s = new SessionStats(null);
    const pose = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false };
    const pad = () => ({ axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0, touched: false })) });
    const src = (h) => ({ handedness: h, targetRayMode: 'tracked-pointer', profiles: [], gamepad: pad(), gripSpace: {}, targetRaySpace: {} });
    const frame = { session: { inputSources: [src('left'), src('right')] }, getPose: () => pose, getViewerPose: () => pose };
    const input = new XRInput();
    const ref = {};
    const step = (i) => { s.cpu((i % 50) * 0.3); input.update(frame, ref, 1 / 72); };
    for (let i = 0; i < 30000; i++) step(i);
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      gc(); upd(); const h0 = buf[I];
      for (let i = 0; i < 50000; i++) step(i);
      upd(); const h1 = buf[I];
      if (h1 >= h0) best = Math.min(best, (h1 - h0) / 50000);
    }
    console.log(JSON.stringify({ perFrame: best }));
  `;
  const r = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { perFrame } = JSON.parse(r.stdout.trim().split('\n').pop());
  // (measured 0 B; this harness reads no aim and gives the dt, so the rests' learning boxes nothing)
  assert.ok(perFrame < 8, `${perFrame.toFixed(2)} B per frame`);
});
