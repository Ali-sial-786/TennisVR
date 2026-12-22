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
