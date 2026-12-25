// Round 9 performance (docs/dev/reports/perf.md): the audio graph's weight
// over a long session, field shapes settled at load (src/core/shape.js), the
// governor at the lowest tier, and the allocation tool's own plumbing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameAudio, HRTF_VOICES } from '../src/audio/audio.js';
import { UmpireVoice } from '../src/audio/speech.js';
import { seedDoubles } from '../src/core/shape.js';

// ------------------------------------------------------------- audio ----

class Param {
  constructor(v = 0) {
    this.value = v;
  }
  setValueAtTime(v) {
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  setTargetAtTime(v) {
    this.value = v;
    return this;
  }
  setValueCurveAtTime() {
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

// A context whose clock runs (tick) and whose sources end when their buffer
// has played (onended), like a realtime one; it counts every node it made and
// what each is connected to. startRendering marks it offline for GameAudio
// (every buffer is built at once; nothing else differs here).
function runningContext() {
  const made = [];
  const sources = new Set();
  const node = (type, extra = {}) => {
    const n = {
      type,
      outputs: [],
      connect(o) {
        this.outputs.push(o);
        return o;
      },
      disconnect() {
        this.outputs = [];
      },
      ...extra,
    };
    made.push(n);
    return n;
  };
  const ctx = {
    made,
    sources,
    sampleRate: 48000,
    currentTime: 1,
    state: 'running',
    startRendering() {},
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, new Param()])),
    createGain: () => node('gain', { gain: new Param(1) }),
    createBufferSource: () => {
      const s = node('source', {
        buffer: null,
        playbackRate: new Param(1),
        loop: false,
        started: null,
        onended: null,
        start(t) {
          this.started = t;
          sources.add(this);
        },
        stop() {
          this.stopped = true;
        },
      });
      return s;
    },
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) }),
    createPanner: () => node('panner', { panningModel: 'equalpower', distanceModel: 'inverse', rolloffFactor: 1, positionX: new Param(), positionY: new Param(), positionZ: new Param() }),
    createChannelSplitter: (n) => node('splitter', { channels: n }),
    createChannelMerger: (n) => node('merger', { channels: n }),
    createConvolver: () => node('convolver', { buffer: null, normalize: true }),
    createDelay: (max) => node('delay', { maxDelay: max, delayTime: new Param(0) }),
    createDynamicsCompressor: () => node('compressor', { threshold: new Param(-24), knee: new Param(30), ratio: new Param(12), attack: new Param(0.003), release: new Param(0.25) }),
    createWaveShaper: () => node('shaper', { curve: null, oversample: 'none' }),
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
    },
    // the clock moves on: every one-shot whose buffer has played out ends (its onended runs)
    tick(dt) {
      this.currentTime += dt;
      for (const s of sources) {
        if (s.loop && !s.stopped) continue;
        const end = s.started + (s.buffer ? s.buffer.duration / Math.max(0.01, s.playbackRate.value) : 0);
        if (end <= this.currentTime) {
          sources.delete(s);
          if (s.onended) s.onended.call(s);
        }
      }
    },
  };
  ctx.destination = node('destination');
  return ctx;
}

const noSpeech = () => new UmpireVoice({ synth: null, Utterance: null });

test('audio over a 10-minute session: no node growth, at most 6 HRTF panners, nothing made per frame, two murmur beds at most', () => {
  const ctx = runningContext();
  const a = new GameAudio({ volume: 1, context: ctx, speech: noSpeech(), seed: 5 });
  a.resume();
  const hrtf = ctx.made.filter((n) => n.type === 'panner' && n.panningModel === 'HRTF');
  // (one of them is resume()'s probe, never connected)
  assert.ok(hrtf.filter((p) => p.outputs.length).length <= HRTF_VOICES, `${hrtf.length} HRTF panners`);
  a.crowd('ambient');
  const staticCount = ctx.made.length;
  const head = { x: 0, y: 1.7, z: 11.5 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  const dt = 1 / 72;
  let frame = 0;
  let sounds = 0;
  const atMinute = [];
  let quietFrames = 0;
  let quietMade = 0;
  let maxPlaying = 0;
  // a rally: a hit every 1.1 s alternating ends, a bounce 0.6 s after each, footsteps 4 a second
  // (either player), a point every 12 s with its crowd reaction, umpire cue, hush and murmur again
  for (let t = 0; t < 600; t += dt, frame++) {
    const before = ctx.made.length;
    head.x = 0.3 * Math.sin(t * 0.7);
    a.setListener(head, fwd, up);
    let event = false;
    const k = frame % 79;
    if (k === 0) {
      a.hit({ speed: 28 + (frame % 7), quality: 'sweet', topspin: frame % 3 ? 300 : 0, position: frame % 2 ? { x: 0.5, y: 1, z: -11.8 } : { x: 0.3, y: 1, z: 11.2 }, human: !(frame % 2) });
      sounds++;
      event = true;
    } else if (k === 43) {
      a._lastBounce = -1;
      a.bounce({ speedIn: 6, surface: 'clay', velocity: { x: 1, y: -6, z: 22 }, position: { x: 0.4, y: 0.03, z: frame % 2 ? 6 : -6 } });
      sounds++;
      event = true;
    }
    if (frame % 18 === 9) {
      a.step({ kind: frame % 36 === 9 ? 'squeak' : 'step', surface: 'hard', gain: 0.1, position: { x: frame % 4 ? 0.2 : 1.1, y: 0, z: frame % 4 ? -12 : 11.5 } });
      event = true;
    }
    if (frame % 864 === 500) {
      a.crowd(frame % 1728 === 500 ? 'applause' : 'ooh', 0.6);
      a.cue('score', 'Fifteen–love');
      a.hush(0);
      a.crowd('stop');
      a.crowd('ambient');
      a.unhush();
      event = true;
    }
    if (!event) {
      quietFrames++;
      quietMade += ctx.made.length - before;
    }
    if (a.stats.playing > maxPlaying) maxPlaying = a.stats.playing;
    ctx.tick(dt);
    if (frame % (72 * 60) === 0) atMinute.push({ made: ctx.made.length, gains: a.stats.gainsMade, playing: a.stats.playing, live: ctx.sources.size });
    assert.ok(a.ambientSources <= 2, 'never more than two murmur beds');
  }
  assert.equal(quietMade, 0, `a frame without a sound creates nothing (${quietFrames} frames)`);
  // gains: a pool sized by the busiest moment (the most sounds at once), not by the session
  const g2 = atMinute[2].gains;
  const g9 = atMinute[9].gains;
  assert.ok(g9 <= maxPlaying && g9 - g2 <= 2 && g9 < 40, `gains made by minute 2: ${g2}, by minute 9: ${g9} (at most ${maxPlaying} sounds at once)`);
  // what is still made after the pool has filled is the single-use buffer sources
  const later = ctx.made.slice(atMinute[2].made);
  assert.ok(later.filter((n) => n.type !== 'source').length <= 2, `made after minute 2: ${[...new Set(later.map((n) => n.type))]}`);
  // sources end and let go: what plays at any moment stays small, and every finished one is disconnected
  // (live: the context's running sources, the two looping murmur beds among them)
  assert.ok(atMinute.every((m) => m.live < 24 && m.playing === m.live - a.ambientSources), JSON.stringify(atMinute.slice(0, 3)));
  const ended = ctx.made.filter((n) => n.type === 'source' && !ctx.sources.has(n) && n.started !== null);
  assert.ok(ended.length > 1000 && ended.every((s) => s.outputs.length === 0 && s.onended === null), `${ended.length} finished sources, all disconnected`);
  // still at most 6 HRTF panners, all the static graph's
  assert.ok(ctx.made.filter((n) => n.type === 'panner' && n.panningModel === 'HRTF').length <= HRTF_VOICES + 1);
  // the static graph did not grow: everything made after the start is a source or a pooled gain
  const extra = ctx.made.slice(staticCount).filter((n) => n.type !== 'source' && n.type !== 'gain');
  assert.equal(extra.length, 0, `${extra.map((n) => n.type)}`);
  assert.ok(sounds > 900);
});

test('the ball\'s sounds keep their HRTF voices; steps go equal-power and keep the travel time', () => {
  const ctx = runningContext();
  const a = new GameAudio({ volume: 1, context: ctx, speech: noSpeech(), seed: 5 });
  a.resume();
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  // a burst of steps cannot take a ball voice
  for (let i = 0; i < 20; i++) a.step({ kind: 'step', gain: 0.1, position: { x: i * 0.1, y: 0, z: -11.9 } });
  a.hit({ speed: 30, position: { x: 0, y: 1, z: -11.9 }, human: false });
  const v = a.voices[a._voiceIdx];
  assert.ok(v.hrtf && v.panner.panningModel === 'HRTF', 'the far hit is on an HRTF voice');
  // a far footstep is heard after its full travel time (no HRTF latency to take off)
  const n0 = ctx.made.length;
  a.step({ kind: 'step', gain: 0.1, position: { x: 0, y: 0, z: -11.9 } });
  const src = ctx.made.slice(n0).find((n) => n.type === 'source');
  const d = Math.hypot(0, 1.7, 23.8);
  assert.ok(Math.abs(src.started - (ctx.currentTime + 0.002) - d / 343) < 1e-9);
});

// ------------------------------------------------------------- shapes ---

test('seedDoubles: values unchanged, integers and fractions alike', () => {
  const o = { a: 0, b: -1, c: 4, d: 0.25, e: null, f: 'x', g: -0 };
  seedDoubles(o);
  assert.deepEqual({ ...o, g: Object.is(o.g, -0) }, { a: 0, b: -1, c: 4, d: 0.25, e: null, f: 'x', g: true });
  const p = { a: 1, b: 2 };
  seedDoubles(p, ['b', 'missing']);
  assert.deepEqual(p, { a: 1, b: 2 });
  assert.ok(!('missing' in p));
});

// ------------------------------------------------------------ shadows ---

test('the shadows on the court are one draw: three quads that land where the three meshes did', async () => {
  const THREE = await import('three');
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { ShadowQuads, SHADOW_ATLAS, createRacketShadow, racketShadowPose, crossShadowTexture, castPlayerShadow } = await import('../src/world/playerShadow.js');
  const { buildShadow } = await import('../src/character/bodyMesh.js');
  const blob = buildShadow();
  const Q = new ShadowQuads(blob.material.map);
  assert.equal(Q.mesh.material.type, 'MeshBasicMaterial');
  assert.ok(Q.mesh.material.vertexColors && Q.mesh.material.transparent && !Q.mesh.material.depthWrite);
  assert.equal(Q.mesh.geometry.index.count, 24, 'three quads and the ball\'s (perf pass 7), one draw');
  // the atlas: the three alpha maps, each region's border clear (no bleed between them)
  const A = Q.mesh.material.map.image;
  assert.equal(A.width, SHADOW_ATLAS.size);
  assert.equal(A.height, SHADOW_ATLAS.height);
  const alphaAt = (x, y) => A.data[(y * A.width + x) * 4 + 3];
  for (const r of [SHADOW_ATLAS.racket, SHADOW_ATLAS.blob, SHADOW_ATLAS.cross, SHADOW_ATLAS.body]) {
    const [x0, y0, w, h] = r;
    for (const [x, y] of [[x0, y0], [x0 + w - 1, y0], [x0, y0 + h - 1], [x0 + w - 1, y0 + h - 1]]) assert.ok(alphaAt(x, y) < 8, `region ${r} corner clear`);
  }
  assert.ok(alphaAt(SHADOW_ATLAS.blob[0] + 32, SHADOW_ATLAS.blob[1] + 32) > 200, 'the blob is dark in its middle');
  // a blob placed as the bodies place theirs: its corners where the mesh's are
  blob.position.set(1.2, 0.004, -11);
  blob.rotation.set(0, 0.4, 0);
  blob.scale.set(0.9, 1, 1.3); // (a round-ish blob: polish pass 2 draws a long one as the silhouette)
  blob.material.opacity = 0.5;
  blob.updateMatrixWorld();
  Q.setFromBlob(0, blob);
  const g = blob.geometry.attributes.position;
  const v = new THREE.Vector3();
  for (let k = 0; k < 4; k++) {
    v.fromBufferAttribute(g, k).applyMatrix4(blob.matrixWorld);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(Q.pos[k * 3 + c] - v.getComponent(c)) < 1e-6, `blob corner ${k}`);
    assert.equal(Q.col[k * 4 + 3], 0.5);
  }
  // the racket's shadow: racketShadowPose's matrix on the racket's plane
  const rs = createRacketShadow();
  const racket = new THREE.Matrix4().compose(new THREE.Vector3(0.3, 1, 10), new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.1, 0.3, 0.2)), new THREE.Vector3(1, 1, 1));
  racketShadowPose(rs.matrix, racket, [0.3, 0.8, 0.52], 0, 1);
  rs.visible = true;
  rs.material.opacity = 0.3;
  Q.setFromRacket(2, rs);
  const rg = rs.geometry.attributes.position;
  for (let k = 0; k < 4; k++) {
    v.fromBufferAttribute(rg, k).applyMatrix4(rs.matrix);
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(Q.pos[24 + k * 3 + c] - v.getComponent(c)) < 1e-6, `racket corner ${k}`);
  }
  // uvs: each quad samples its own region, in PlaneGeometry's corner order
  const uvOf = (q, k) => [Math.round(Q.uv[q * 8 + k * 2] * SHADOW_ATLAS.size * 1000) / 1000, Math.round(Q.uv[q * 8 + k * 2 + 1] * SHADOW_ATLAS.height * 1000) / 1000];
  assert.deepEqual(uvOf(0, 0), [SHADOW_ATLAS.blob[0], SHADOW_ATLAS.blob[1] + 64]);
  assert.deepEqual(uvOf(2, 3), [SHADOW_ATLAS.racket[0] + 64, SHADOW_ATLAS.racket[1]]);
  // night: the cross's region
  castPlayerShadow(blob, { cross: true, opacity: 1, plane: [0, 0, 0, 0], dir: [0, 1], perM: 1 });
  assert.equal(blob.material.map, crossShadowTexture());
  Q.setFromBlob(0, blob);
  assert.deepEqual(uvOf(0, 0), [SHADOW_ATLAS.cross[0], SHADOW_ATLAS.cross[1] + 64]);
  // drawn while any quad shows; hidden quads are degenerate (nothing to fill)
  Q.hide(1);
  Q.commit();
  assert.equal(Q.mesh.visible, true);
  Q.hide(0);
  rs.visible = false;
  Q.setFromRacket(2, rs);
  Q.commit();
  assert.equal(Q.mesh.visible, false);
  assert.ok(Q.pos.every((x) => x === 0));
});

// ----------------------------------------------------------- governor ---

test('governor: the lowest tier drops the racket\'s shadow and half the confetti; the others keep them', async () => {
  const { XR_TIERS, tierFx } = await import('../src/app/perfGovernor.js');
  assert.deepEqual(XR_TIERS.map((t) => [t.id, tierFx(t.id)]), [
    ['quality', { racketShadow: true, confetti: 1, impactFx: 1, venueExtras: true }],
    ['balanced', { racketShadow: true, confetti: 1, impactFx: 1, venueExtras: true }],
    ['performance', { racketShadow: false, confetti: 0.5, impactFx: 0.5, venueExtras: false }], // (polish pass 2: the impact effects halved; the venue's extras off: its light venue)
  ]);
  assert.deepEqual(tierFx('nonsense'), tierFx('quality'));
});

test('governor: sustained misses step down to the bottom and stay; a miss every other window never steps; never up', async () => {
  const { PerfGovernor, XR_TIERS, XR_GOVERNOR } = await import('../src/app/perfGovernor.js');
  // every 3rd frame twice as long as the target: a sustained miss at any rate
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: 0, ...XR_GOVERNOR });
  let t = 0;
  const seen = [g.index];
  for (let i = 0; i < 90 * 60; i++) {
    const hz = g.tier.hz;
    t += (1000 / hz) * (i % 3 === 0 ? 2 : 1);
    g.feed(t, hz);
    if (g.index !== seen[seen.length - 1]) seen.push(g.index);
  }
  assert.deepEqual(seen, [0, 1, 2], 'one tier at a time, down only');
  // a burst of 12 late frames every 2.2 s: a 1 s window holding it is bad (12 of ~85 frames late),
  // but split over two windows neither is (9 late needed in each): never two bad windows in a row
  const h = new PerfGovernor({ tiers: XR_TIERS, tier: 0, ...XR_GOVERNOR });
  t = 0;
  for (let i = 0; i < 90 * 300; i++) {
    t += (1000 / 90) * (i % 198 < 12 ? 2 : 1);
    h.feed(t, 90);
  }
  assert.equal(h.index, 0);
  assert.ok(h.badWindows > 60, `${h.badWindows} bad windows, none in pairs`);
  // a clean minute at the bottom stays at the bottom (no step up within a session)
  for (let i = 0; i < 72 * 60; i++) {
    t += 1000 / 72;
    g.feed(t, 72);
  }
  assert.equal(g.index, 2);
});

test('presenter: the tier\'s extras change between points only; at the lowest tier no racket shadow, half the confetti', async () => {
  const THREE = await import('three');
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { Presenter } = await import('../src/game/presenter.js');
  const { TennisGame } = await import('../src/game/game.js');
  const { tierFx } = await import('../src/app/perfGovernor.js');
  const scoreboard = new THREE.Object3D();
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {}, showLandingRing() {}, addDust() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie' });
  p.setGame(game);
  const pieces = p.ceremony.confetti.geometry.index.count / 6;
  game.state = 'live';
  p.setTierFx(tierFx('performance'));
  assert.equal(p.tierFx.racketShadow, true, 'not mid-point');
  game.state = 'pointOver';
  p.setTierFx(tierFx('performance'));
  assert.deepEqual(p.tierFx, { racketShadow: false, confetti: 0.5, impactFx: 0.5 });
  assert.equal(p.impactFx.level, 0.5, 'the impact effects halved (polish pass 2)');
  assert.equal(p.ceremony.confetti.geometry.drawRange.count, Math.round(pieces / 2) * 6);
  p.setTierFx(tierFx('quality'));
  assert.equal(p.ceremony.confetti.geometry.drawRange.count, pieces * 6);
  assert.equal(p.tierFx.racketShadow, true);
});
