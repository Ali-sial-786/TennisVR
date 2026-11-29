// Audio, headless: the synthesis is deterministic and clean, the levels rank
// by event, an event is a couple of nodes, the master can't clip, the umpire
// voice is chosen and handled safely, and the non-speech cues stand in when
// there is no voice. (How it sounds is judged from offline renders:
// docs/dev/reports/audio.md.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/audio/synth.js';
import { GameAudio, hitGain, bounceGain, applauseSize, airCutoff, roomSend, ceilingCurve } from '../src/audio/audio.js';
import { UmpireVoice, pickVoice, voiceScore, callKind } from '../src/audio/speech.js';

// ------------------------------------------------------------- helpers --

function fnv(chans) {
  let h = 2166136261 >>> 0;
  const list = Array.isArray(chans) ? chans.flat(3) : [chans];
  for (const d of list) {
    const u = new Uint32Array(d.buffer, d.byteOffset, d.length);
    for (let i = 0; i < u.length; i += 7) h = Math.imul(h ^ u[i], 16777619) >>> 0;
    h = Math.imul(h ^ d.length, 16777619) >>> 0;
  }
  return h;
}

// Fraction of energy per band and the centroid, by FFT of the whole sound.
function spectrum(x) {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(a * k), wi = Math.sin(a * k);
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr;
        im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
    }
  }
  const df = S.SR / n;
  let tot = 0, cen = 0;
  const bands = { low: 0, mid: 0, pop: 0, high: 0 };
  for (let k = 1; k < n / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    const f = k * df;
    tot += p;
    cen += p * f;
    if (f < 300) bands.low += p;
    else if (f < 1000) bands.mid += p;
    else if (f < 4000) bands.pop += p;
    else bands.high += p;
  }
  for (const b in bands) bands[b] /= tot;
  return { ...bands, centroid: cen / tot };
}

// A minimal (Offline)AudioContext: records nodes and parameter values.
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
  cancelScheduledValues() {
    return this;
  }
}
function fakeContext() {
  const created = [];
  const node = (type, extra = {}) => {
    const n = { type, outputs: [], connect(o) { this.outputs.push(o); return o; }, disconnect() { this.outputs = []; }, ...extra };
    created.push(n);
    return n;
  };
  const ctx = {
    created,
    sampleRate: 48000,
    currentTime: 2,
    state: 'running',
    startRendering() {}, // marks it offline: buffers are built at once
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, new Param()])),
    createGain: () => node('gain', { gain: new Param(1) }),
    createBufferSource: () => node('source', { buffer: null, playbackRate: new Param(1), loop: false, started: null, start(t) { this.started = t; }, stop() {} }),
    createBiquadFilter: () => node('filter', { frequency: new Param(350), Q: new Param(1) }),
    createPanner: () => node('panner', { positionX: new Param(), positionY: new Param(), positionZ: new Param() }),
    createConvolver: () => node('convolver', { buffer: null, normalize: true }),
    createDynamicsCompressor: () => node('compressor', { threshold: new Param(-24), knee: new Param(30), ratio: new Param(12), attack: new Param(0.003), release: new Param(0.25) }),
    createWaveShaper: () => node('shaper', { curve: null, oversample: 'none' }),
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
    },
  };
  ctx.destination = node('destination');
  return ctx;
}

const noSpeech = () => new UmpireVoice({ synth: null, Utterance: null });

let shared = null;
function audio() {
  if (!shared) {
    const ctx = fakeContext();
    shared = new GameAudio({ volume: 1, context: ctx, speech: noSpeech() });
    shared.resume();
  }
  return shared;
}
const sourcesSince = (a, n0) => a.ctx.created.slice(n0).filter((n) => n.type === 'source');

// ------------------------------------------------------------ synthesis --

test('synthesis is deterministic for a seed and differs between seeds', () => {
  const a = S.synthHit(S.makeRng(9), { quality: 'sweet', energy: 0.6 });
  const b = S.synthHit(S.makeRng(9), { quality: 'sweet', energy: 0.6 });
  const c = S.synthHit(S.makeRng(10), { quality: 'sweet', energy: 0.6 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const g = S.clapGrains(S.makeRng(4));
  assert.equal(fnv(S.runSync(S.synthApplause(S.makeRng(5), g, 'polite'))), fnv(S.runSync(S.synthApplause(S.makeRng(5), S.clapGrains(S.makeRng(4)), 'polite'))));
});

test('every buffer: finite, below full scale, no DC; same seed gives the same banks however the work is sliced', () => {
  const whole = new GameAudio({ seed: 77, prepare: false, speech: noSpeech() });
  assert.equal(whole.prepare(Infinity), true);
  const sliced = new GameAudio({ seed: 77, prepare: false, speech: noSpeech() });
  let slices = 0;
  while (!sliced.prepare(1)) slices++;
  assert.ok(slices > 20, `sliced into ${slices}`);
  const names = Object.keys(whole.pcm);
  assert.ok(names.length >= 40, `${names.length} jobs`);
  for (const name of names) {
    const chans = [whole.pcm[name]].flat(3);
    for (const d of chans) {
      let peak = 0, sum = 0;
      for (let i = 0; i < d.length; i++) {
        assert.ok(Number.isFinite(d[i]), `${name}: sample ${i} is ${d[i]}`);
        peak = Math.max(peak, Math.abs(d[i]));
        sum += d[i];
      }
      assert.ok(peak <= 1, `${name}: peak ${peak}`);
      if (name !== 'grains') {
        assert.ok(peak > 0.01, `${name}: silent`);
        assert.ok(Math.abs(sum / d.length) < 2e-3, `${name}: DC ${sum / d.length}`);
      }
    }
    assert.equal(fnv(whole.pcm[name]), fnv(sliced.pcm[name]), `${name} depends on slicing`);
  }
  const other = new GameAudio({ seed: 78, prepare: false, speech: noSpeech() });
  other.prepare(Infinity);
  assert.notEqual(fnv(other.pcm['hit.sweet.1']), fnv(whole.pcm['hit.sweet.1']));
});

test('hits and bounces have the character of the real sounds', () => {
  const r = S.makeRng(3);
  const sweet = spectrum(S.synthHit(r, { quality: 'sweet', energy: 0.6 }));
  // a clean hit: most energy in the 1-4 kHz "pop" band, not a low sine thump
  assert.ok(sweet.pop > 0.4 && sweet.pop > sweet.low * 3 && sweet.pop > sweet.mid * 1.5, JSON.stringify(sweet));
  assert.ok(sweet.centroid > 1500 && sweet.centroid < 3500, `sweet centroid ${sweet.centroid}`);
  const serve = spectrum(S.synthHit(r, { quality: 'sweet', energy: 1, serve: true }));
  assert.ok(serve.centroid > sweet.centroid, 'a serve is sharper');
  const strings = spectrum(S.synthHit(r, { quality: 'strings', energy: 0.6 }));
  const frame = spectrum(S.synthHit(r, { quality: 'frame', energy: 0.6 }));
  assert.ok(strings.centroid < sweet.centroid * 0.6 && frame.centroid < sweet.centroid * 0.6, 'mishits are duller');
  // surfaces: hard brightest, grass dullest
  const b = (surface) => spectrum(S.synthBounce(r, { surface, energy: 0.7 })).centroid;
  const hard = b('hard'), clay = b('clay'), grass = b('grass');
  assert.ok(hard > clay && clay > grass, `hard ${hard} clay ${clay} grass ${grass}`);
  assert.ok(spectrum(S.synthBrush(r)).high > 0.4, 'the brush is a hiss');
});

test('event levels rank: serve > drive > block, mishits softer, bounces below hits, applause by size', () => {
  assert.ok(hitGain(55, 'sweet', true) > hitGain(35) && hitGain(35) > hitGain(15));
  assert.ok(hitGain(30, 'frame') < hitGain(30, 'strings') && hitGain(30, 'strings') < hitGain(30, 'sweet'));
  assert.ok(bounceGain(8) > bounceGain(3) && bounceGain(6) < hitGain(25));
  assert.ok(bounceGain(6, 'grass') < bounceGain(6, 'hard'));
  assert.equal(applauseSize('applause', 0.3), 'polite');
  assert.equal(applauseSize('applause', 0.6), 'good');
  assert.equal(applauseSize('applause'), 'good');
  assert.equal(applauseSize('bigApplause', 0.2), 'big');
  const a = new GameAudio({ seed: 5, prepare: false, speech: noSpeech() });
  a.prepare(Infinity);
  const rms = (name) => S.levels(name === 'applause.good' ? a.pcm[name][0] : a.pcm[name]).rms;
  assert.ok(rms('applause.big') > rms('applause.good') * 1.3 && rms('applause.good') > rms('applause.polite') * 1.6, 'three distinct sizes');
  // a dense texture: crest factor well under the old 26 dB
  const crest = (name) => 20 * Math.log10(S.levels(a.pcm[name][0] instanceof Float32Array ? a.pcm[name] : a.pcm[name][0]).peak / rms(name));
  assert.ok(crest('applause.good') < 16 && crest('applause.big') < 16, `crest ${crest('applause.good')} / ${crest('applause.big')}`);
  // distance: duller and wetter far away
  assert.ok(airCutoff(24) < airCutoff(2) * 0.4 && roomSend(24) > roomSend(1) * 2);
});

// ------------------------------------------------------------ the graph --

test('an event is a couple of nodes through shared buses; nothing per event touches the master', () => {
  const a = audio();
  const c = a.ctx;
  let n0 = c.created.length;
  a.hit({ speed: 35, quality: 'sweet', position: { x: 0, y: 1, z: 11 } });
  assert.equal(c.created.length - n0, 2, 'flat hit: source + gain');
  assert.equal(a.stats.lastEventNodes, 2);
  n0 = c.created.length;
  a.hit({ speed: 30, quality: 'sweet', topspin: 320, serve: false, position: { x: 0, y: 1, z: 11 } });
  assert.equal(c.created.length - n0, 4, 'brushed hit: pop + brush');
  const [pop, brush] = sourcesSince(a, n0);
  assert.ok(pop.started > brush.started, 'the brush leads the pop');
  n0 = c.created.length;
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, surface: 'hard', position: { x: 0, y: 0, z: 5 } });
  assert.equal(c.created.length - n0, 2, 'bounce');
  n0 = c.created.length;
  a._lastBounce = -1;
  a.bounce({ speedIn: 4, surface: 'clay', velocity: { x: 1, y: -4, z: 25 }, position: { x: 0, y: 0, z: 5 } });
  assert.equal(c.created.length - n0, 4, 'clay bounce with a slide');
  n0 = c.created.length;
  a.crowd('applause', 0.7);
  assert.equal(c.created.length - n0, 2, 'applause');
  n0 = c.created.length;
  a.wall({ speed: 15, position: { x: 0, y: 1, z: -18 } });
  a.wall({ speed: 15, over: true });
  assert.equal(c.created.length - n0, 2, 'wall (a ball over the fence is silent)');
  // the old call shape still works
  n0 = c.created.length;
  a.hit({ speed: 20, quality: 'throat', position: null });
  assert.equal(c.created.length - n0, 2);
});

test('the opponent across the court is quieter-sounding: duller and wetter, through the pooled voice', () => {
  const a = audio();
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  a.hit({ speed: 35, position: { x: 0.4, y: 1.1, z: 11.4 } });
  const near = a.voices[(a._voiceIdx + 11) % 12];
  const fNear = near.filter.frequency.value;
  const sNear = near.send.gain.value;
  a.hit({ speed: 35, position: { x: 0.5, y: 1, z: -12.2 } });
  const far = a.voices[(a._voiceIdx + 11) % 12];
  assert.ok(far.filter.frequency.value < fNear * 0.5, 'less treble');
  assert.ok(far.send.gain.value > sNear * 2, 'more room');
  assert.equal(far.panner.positionZ.value, -12.2);
  assert.equal(far.panner.distanceModel, 'inverse');
});

test('master: volume -> compressor -> makeup -> a ceiling below full scale', () => {
  const a = audio();
  const chain = [];
  let n = a.master;
  while (n && n.outputs && n.outputs.length) {
    n = n.outputs[0];
    chain.push(n.type);
  }
  assert.deepEqual(chain, ['compressor', 'gain', 'shaper', 'destination']);
  const curve = ceilingCurve();
  let max = 0;
  for (const v of curve) max = Math.max(max, Math.abs(v));
  assert.ok(max < 0.891, `ceiling ${20 * Math.log10(max)} dBFS`);
  assert.ok(Math.abs(curve[Math.round(0.75 * (curve.length - 1))] - 0.5) < 1e-3, 'unity below -6 dBFS');
  a.setVolume(0.3);
  assert.equal(a.master.gain.value, 0.3);
  a.setVolume(1);
});

test('setListener does not allocate and ignores NaN', () => {
  const a = audio();
  const p = { x: 1, y: 1.6, z: 10 }, f = { x: 0, y: 0, z: -1 }, u = { x: 0, y: 1, z: 0 };
  a.setListener(p, f, u);
  assert.equal(a._lz, 10);
  a.setListener({ x: NaN, y: 1, z: 0 }, f, u);
  assert.equal(a._lz, 10);
  assert.equal(a.ctx.listener.positionX.value, 1);
});

// ---------------------------------------------------------------- voice --

class FakeUtterance {
  constructor(text) {
    this.text = text;
  }
}
function fakeSynth(voices) {
  return {
    spoken: [],
    cancels: 0,
    speaking: false,
    pending: false,
    listeners: {},
    voices,
    getVoices() {
      return this.voices;
    },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    speak(u) {
      this.spoken.push(u);
      this.speaking = true;
      if (u.onstart) u.onstart();
    },
    cancel() {
      this.cancels++;
      this.speaking = false;
    },
  };
}
const V = (name, lang, localService = true, extra = {}) => ({ name, lang, localService, ...extra });

test('the umpire voice: best local English voice, deterministically; never a network voice', () => {
  const list = [V('Google UK English Male', 'en-GB', false), V('Samantha', 'en-US'), V('Daniel', 'en-GB'), V('Thomas', 'fr-FR'), V('Karen', 'en-AU')];
  assert.equal(pickVoice(list).name, 'Daniel');
  assert.equal(pickVoice([...list].reverse()).name, 'Daniel', 'order does not matter');
  assert.equal(pickVoice([V('Samantha', 'en-US'), V('Microsoft Aria Online (Natural)', 'en-US', true)]).name, 'Microsoft Aria Online (Natural)');
  assert.equal(voiceScore(V('Google UK English Female', 'en-GB', false)), -1);
  assert.equal(pickVoice([V('Thomas', 'fr-FR'), V('Remote', 'en-GB', false)]), null);
  assert.equal(pickVoice([V('Zarvox', 'en-US'), V('Alex', 'en-US')]).name, 'Alex');
});

test('the voice list arriving late is picked up; calls cancel stale ones; priming is silent', () => {
  const synth = fakeSynth([]);
  const u = new UmpireVoice({ synth, Utterance: FakeUtterance });
  assert.equal(u.state, 'unknown');
  u.prime();
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].volume, 0, 'the primer is silent');
  assert.equal(u.state, 'ok', 'the engine started the primer');
  u.prime();
  assert.equal(synth.spoken.length, 1, 'primed once');
  synth.voices = [V('Samantha', 'en-US'), V('Daniel', 'en-GB')];
  synth.listeners.voiceschanged();
  assert.equal(u.voice.name, 'Daniel');
  synth.speaking = false;
  assert.equal(u.speak('Fifteen–love'), true);
  const first = synth.spoken.at(-1);
  assert.equal(first.voice.name, 'Daniel');
  assert.ok(first.rate < 1 && first.pitch < 1, 'calm and a little low');
  const before = synth.cancels;
  synth.speaking = true; // still talking: the new call replaces it
  u.speak('Thirty–love');
  assert.equal(synth.cancels, before + 1);
  u.cancel();
});

test('no usable voice: the umpire becomes non-speech cues, not silence', () => {
  const synth = fakeSynth([V('Thomas', 'fr-FR')]);
  const speech = new UmpireVoice({ synth, Utterance: FakeUtterance });
  speech.prime();
  assert.equal(speech.state, 'none');
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech });
  a.resume();
  const c = a.ctx;
  const bufName = (src) => Object.entries(a.buffers).find(([, b]) => b === src.buffer)?.[0];
  let n0 = c.created.length;
  a.say('Out');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['beep']);
  n0 = c.created.length;
  a.say('Let');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['beepShort']);
  n0 = c.created.length;
  a.say('Thirty–fifteen');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic']);
  n0 = c.created.length;
  a.say('Game, Moretti');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.game']);
  n0 = c.created.length;
  a.say('Game, set and match to you');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.match']);
  assert.equal(synth.spoken.length, 1, 'only the primer went to the engine');
  // voice off: nothing at all
  a.setVoiceEnabled(false);
  n0 = c.created.length;
  a.say('Deuce');
  assert.equal(c.created.length, n0);
});

test('call kinds', () => {
  assert.equal(callKind('Out'), 'line');
  assert.equal(callKind('Fault'), 'line');
  assert.equal(callKind('Double fault'), 'line');
  assert.equal(callKind('Let'), 'line');
  assert.equal(callKind('Game, Moretti'), 'game');
  assert.equal(callKind('Game to you'), 'game');
  assert.equal(callKind('Game and set, Moretti'), 'set');
  assert.equal(callKind('Game, set and match to you'), 'match');
  assert.equal(callKind('Advantage, Moretti'), 'score');
  assert.equal(callKind('Deuce'), 'score');
});
