// Audio, headless: the synthesis is deterministic and clean, the levels rank
// by event, an event is a couple of nodes, the master can't clip, the umpire
// voice is chosen and handled safely, and the non-speech cues stand in when
// there is no voice. (How it sounds is judged from offline renders:
// docs/dev/reports/audio.md.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/audio/synth.js';
import { GameAudio, HUSH, hitGain, bounceGain, applauseSize, airCutoff, roomSend, ceilingCurve, effortGain, speechSeconds, settleSeconds, HOLD_MAX, UMPIRE_AT, STAND_OUT, HRTF_LATENCY, HRTF_VOICES } from '../src/audio/audio.js';
import { UmpireVoice, pickVoice, voiceScore, callKind } from '../src/audio/speech.js';
import { pointReaction, NEAR_MISS_M } from '../src/audio/crowdCues.js';
import { UMPIRE, STAND_BACK } from '../src/world/layout.js';
import { BOUNDS } from '../src/core/constants.js';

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
    this.events = [];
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
  setTargetAtTime(v, t, tau) {
    this.value = v;
    this.events.push({ v, t, tau });
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}
function fakeContext({ offline = true } = {}) {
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
    ...(offline ? { startRendering() {} } : {}), // marks it offline: buffers are built at once
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, new Param()])),
    createGain: () => node('gain', { gain: new Param(1) }),
    createBufferSource: () => node('source', { buffer: null, playbackRate: new Param(1), loop: false, started: null, start(t) { this.started = t; }, stop() {} }),
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) }),
    createPanner: () => node('panner', { panningModel: 'equalpower', distanceModel: 'inverse', rolloffFactor: 1, positionX: new Param(), positionY: new Param(), positionZ: new Param() }),
    createChannelSplitter: (n) => node('splitter', { channels: n, connect(o, out = 0, input = 0) { this.outputs.push(o); (this.routes ||= []).push([out, o, input]); return o; } }),
    createChannelMerger: (n) => node('merger', { channels: n }),
    createConvolver: () => node('convolver', { buffer: null, normalize: true }),
    createDelay: (max) => node('delay', { maxDelay: max, delayTime: new Param(0) }),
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
const close = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} vs ${b}`);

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
  const rms = (name) => S.levels(name === 'applause.big' ? a.pcm[name] : a.pcm[name][0]).rms;
  assert.ok(rms('applause.big') > rms('applause.good') * 1.3 && rms('applause.good') > rms('applause.polite') * 1.6, 'three distinct sizes');
  // a dense texture: crest factor well under the old 26 dB
  const crest = (name) => 20 * Math.log10(S.levels(name === 'applause.big' ? a.pcm[name] : a.pcm[name][0]).peak / rms(name));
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
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, surface: 'hard', position: { x: 0, y: 0, z: 5 } });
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
  a.ctx.currentTime += 1; // (round 9: six ball voices; the shared context's earlier events have freed them by now)
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  a.hit({ speed: 35, position: { x: 0.4, y: 1.1, z: 11.4 } });
  const near = a.voices[a._voiceIdx];
  const fNear = near.filter.frequency.value;
  const sNear = near.send.gain.value;
  a.hit({ speed: 35, position: { x: 0.5, y: 1, z: -12.2 } });
  const far = a.voices[a._voiceIdx];
  assert.notEqual(far, near, 'a busy voice is not taken');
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
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['chime.let']); // (polish pass 2: the net-cord sensor's quick double note)
  n0 = c.created.length;
  a.say('Thirty–fifteen');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.score', 'pa']); // (closing pass: the PA bed under it; polish pass 2: a soft note after the click)
  n0 = c.created.length;
  a.say('Game, Moretti');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.game', 'pa']);
  n0 = c.created.length;
  a.say('Game, set and match to you');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.match', 'pa']);
  assert.equal(synth.spoken.length, 1, 'only the primer went to the engine');
  // (polish pass 2) voice off: the call is still an event you hear, its pattern without the PA bed
  a.setVoiceEnabled(false);
  n0 = c.created.length;
  a.say('Deuce');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['mic', 'chime.score']);
  // muted (the umpire's level at 0): nothing at all
  a.setBusVolume('voice', 0);
  n0 = c.created.length;
  a.say('Deuce');
  assert.equal(c.created.length, n0);
});

// (closing pass) the umpire's calls sat dry outside the mix: a PA bed (a soft pop and the venue's
// convolution tail, <= 0.6 s, from the roof's speakers) under every umpire call, spoken or not
test('the PA bed under each umpire call: spoken or a cue, one source on the PA bus, pooled, the graph never grows', async () => {
  const { PA_BED } = await import('../src/audio/audio.js');
  const synth = fakeSynth([V('Daniel', 'en-GB')]);
  const speech = new UmpireVoice({ synth, Utterance: FakeUtterance });
  speech.prime();
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech });
  a.resume();
  const c = a.ctx;
  const bufName = (src) => Object.entries(a.buffers).find(([, b]) => b === src.buffer)?.[0];
  assert.ok(a.buffers.pa && a.buffers.pa.duration <= PA_BED.seconds + 1e-6, 'a short bed');
  // the PA bus: a panner to the master and a send into the room (the convolver's tail), built once
  assert.equal(a.pa.outputs.length, 2);
  assert.ok(a.pa.outputs.some((n) => n.type === 'panner') && a.pa.outputs.some((n) => n.type === 'gain' && n.outputs.includes(a.roomIn)));
  let n0 = c.created.length;
  a.say('Deuce');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), ['pa'], 'spoken: the PA under it, no cue');
  n0 = c.created.length;
  a.say('Out');
  assert.deepEqual(sourcesSince(a, n0).map(bufName), [], 'a line judge is not on the PA');
  // 300 calls, each source finished before the next: one source per call, the gains come from the pool
  const made0 = a.stats.gainsMade;
  n0 = c.created.length;
  for (let i = 0; i < 300; i++) {
    const k = c.created.length;
    a.say(i % 3 ? 'Thirty all' : 'Game, Moretti');
    for (const n of c.created.slice(k)) if (n.type === 'source') n.onended.call(n);
  }
  const made = c.created.slice(n0);
  assert.equal(made.filter((n) => n.type !== 'source' && n.type !== 'gain').length, 0, 'no new buses, panners or filters');
  assert.ok(a.stats.gainsMade - made0 <= 2, `gains made ${a.stats.gainsMade - made0}`);
  // its level follows the umpire's in the Sound mix
  a.setBusVolume('voiceVolume', 0.5);
  assert.ok(a.pa.gain.value > 0 && a.pa.gain.value < 0.2);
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

// ------------------------------------------------------- round 3: space --

const FAR_HIT = { x: 0.5, y: 1, z: -12.2 };
const NEAR_HIT = { x: 0.4, y: 1.1, z: 11.4 };
const HEAD = { x: 0, y: 1.7, z: 11.9 };
const fwd = (yawDeg) => ({ x: Math.sin((yawDeg * Math.PI) / 180), y: 0, z: -Math.cos((yawDeg * Math.PI) / 180) });
const UP = { x: 0, y: 1, z: 0 };

// The angle (deg, + = to the right) at which a listener with this head pose
// hears a world position: what a PannerNode computes from the same numbers.
function azimuth(L, p) {
  const fx = L.forwardX.value, fz = L.forwardZ.value;
  const dx = p.x - L.positionX.value, dz = p.z - L.positionZ.value;
  const rx = -fz, rz = fx; // right = forward x up
  return (Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz) * 180) / Math.PI;
}
const pannerPos = (p) => ({ x: p.positionX.value, y: p.positionY.value, z: p.positionZ.value });

test('ball sounds: HRTF voices placed in the world, heard after their travel time', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  // (round 9) the ball's half of the pool is HRTF, the steps' half equal-power: never more than 6 HRTF panners
  assert.ok(a.voices.slice(0, HRTF_VOICES).every((v) => v.panner.panningModel === 'HRTF'));
  assert.ok(a.voices.slice(HRTF_VOICES).every((v) => v.panner.panningModel === 'equalpower'));
  assert.ok(a.ctx.created.filter((n) => n.type === 'panner' && n.panningModel === 'HRTF').length <= HRTF_VOICES + 1, 'six HRTF voices (and the probe)');
  a.setListener(HEAD, fwd(0), UP);
  const c = a.ctx;
  let n0 = c.created.length;
  a.hit({ speed: 35, position: FAR_HIT, human: false, by: 'far' });
  const [far] = sourcesSince(a, n0);
  const d = Math.hypot(FAR_HIT.x - HEAD.x, FAR_HIT.y - HEAD.y, FAR_HIT.z - HEAD.z);
  // (the HRTF panner's own 6 ms is part of the 70)
  close(far.started - (c.currentTime + 0.002) + HRTF_LATENCY, d / 343, 1e-9, 'the opponent is heard ~70 ms after the contact');
  assert.ok(d / 343 > 0.068 && d / 343 < 0.072);
  n0 = c.created.length;
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, surface: 'hard', position: { x: 0, y: 0.03, z: 0 } });
  close(sourcesSince(a, n0)[0].started - (c.currentTime + 0.002) + HRTF_LATENCY, Math.hypot(0, 1.67, 11.9) / 343, 1e-9, 'a bounce at the net: 35 ms');
  n0 = c.created.length;
  a.hit({ speed: 35, position: NEAR_HIT, human: true });
  assert.equal(sourcesSince(a, n0)[0].started, c.currentTime + 0.002, 'your own racket: nothing added (the HRTF 6 ms covers its 2 ms)');
  // the voices' output is equalised for the HRTF's tilt
  assert.ok(a.voices[0].panner.outputs[0] === a.hrtfEq && a.hrtfEq.type === 'lowshelf');
  // the source sits where the ball is; the head pose decides where you hear it
  const v = a.voices[a._voiceIdx];
  assert.deepEqual(pannerPos(v.panner), NEAR_HIT);
  a.setListener(HEAD, fwd(0), UP);
  const ahead = azimuth(c.listener, FAR_HIT);
  a.setListener(HEAD, fwd(90), UP); // head turned right: the far hit is now on your left
  const turned = azimuth(c.listener, FAR_HIT);
  assert.ok(Math.abs(ahead) < 3 && Math.abs(turned + 90) < 3, `${ahead} -> ${turned}`);
  // equal-power when asked (a weak device)
  const b = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), hrtf: false });
  b.resume();
  assert.ok(b.voices.every((v2) => v2.panner.panningModel === 'equalpower'));
  assert.equal(b.voices[0].panner.outputs[0], b.sfx, 'no EQ without HRTF');
  n0 = b.ctx.created.length;
  b.setListener(HEAD, fwd(0), UP);
  b.hit({ speed: 35, position: FAR_HIT, human: false });
  close(sourcesSince(b, n0)[0].started - (b.ctx.currentTime + 0.002), d / 343, 1e-9, 'equal-power: the whole travel time');
});

test('(feel pass) your own contact: its own equal-power voice, heard at once; the opponent\'s stays HRTF; nothing built in play', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  a.setListener(HEAD, fwd(0), UP);
  const c = a.ctx;
  for (let i = 0; i < 3; i++) {
    const n0 = c.created.length;
    a.hit({ speed: 35, position: NEAR_HIT, human: true });
    const v = a.voices[a._voiceIdx];
    assert.equal(v.panner.panningModel, 'equalpower');
    assert.ok(!v.hrtf && a._voiceIdx === a.voices.length - 1);
    assert.deepEqual(pannerPos(v.panner), NEAR_HIT);
    assert.equal(sourcesSince(a, n0)[0].started, c.currentTime + 0.002);
    assert.equal(c.created.slice(n0).filter((n) => n.type === 'panner' || n.type === 'biquad' || n.type === 'filter').length, 0);
    a.step({ kind: 'step', gain: 0.1, position: { x: i, y: 0, z: 11 } });
    assert.notEqual(a._voiceIdx, a.voices.length - 1, 'a footstep never takes it');
    a.hit({ speed: 35, position: FAR_HIT, human: false });
    assert.ok(a.voices[a._voiceIdx].hrtf, 'the opponent');
    c.currentTime += 0.5;
  }
});

test('the voice pool takes the free voice that last played nearest (little HRTF cross-fade), never a busy one', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  a.setListener(HEAD, fwd(0), UP);
  const c = a.ctx;
  a.hit({ speed: 30, position: FAR_HIT, human: false });
  const farVoice = a._voiceIdx;
  a.hit({ speed: 30, position: NEAR_HIT, human: true });
  const nearVoice = a._voiceIdx;
  assert.notEqual(nearVoice, farVoice);
  c.currentTime += 1; // both free again
  a.hit({ speed: 30, position: { x: FAR_HIT.x + 0.5, y: 1, z: -12 }, human: false });
  assert.equal(a._voiceIdx, farVoice, 'the opponent reuses the voice already pointing at the opponent');
  a.hit({ speed: 30, position: { x: 0.3, y: 1, z: 11.2 }, human: true });
  assert.equal(a._voiceIdx, nearVoice);
  // a burst of ball events in one instant: the six HRTF voices (round 9: the ball's half of the pool)
  c.currentTime += 1;
  const used = new Set();
  for (let i = 0; i < HRTF_VOICES; i++) {
    a.hit({ speed: 30, position: { x: i, y: 1, z: 0 } });
    used.add(a._voiceIdx);
  }
  assert.equal(used.size, HRTF_VOICES);
  assert.ok([...used].every((i) => i < HRTF_VOICES && a.voices[i].hrtf));
  // footsteps take the equal-power half and never an HRTF voice
  for (let i = 0; i < 8; i++) {
    a.step({ kind: 'step', gain: 0.1, position: { x: i, y: 0, z: -11 } });
    assert.ok(a._voiceIdx >= HRTF_VOICES && !a.voices[a._voiceIdx].hrtf);
  }
});

test('the crowd: four stands that stay put in the world as you turn, fed left / right; the umpire from the chair', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  const c = a.ctx;
  const [W, E, N, Sth] = a.sections;
  for (const p of a.sections) {
    assert.equal(p.panningModel, 'equalpower', 'round 9: equal-power stands (the HRTF voices are the ball\'s)');
    assert.equal(p.rolloffFactor, 0, 'a stand is as loud wherever you stand');
  }
  // left channel -> left stand, right -> right; the far and near stands get them later (independent signals)
  const splits = c.created.filter((n) => n.type === 'splitter' && n.routes && n.routes.length === 2 && n.routes[0][1].type === 'gain');
  // (round 9 final: each stand's feed -> lowpass -> shade gain -> its panner; followed to the panner)
  const toPanner = (n) => {
    while (n && n.type !== 'panner') n = n.outputs[0];
    return n;
  };
  const into = (sp, out) => sp.routes.filter((r) => r[0] === out).map((r) => toPanner(r[1]));
  const direct = splits.find((sp) => into(sp, 0)[0] === W);
  const late = splits.find((sp) => into(sp, 0)[0] === N);
  assert.deepEqual([into(direct, 0), into(direct, 1)], [[W], [E]]);
  assert.deepEqual([into(late, 0), into(late, 1)], [[N], [Sth]]);
  const delay = c.created.find((n) => n.type === 'delay');
  assert.ok(delay.outputs.includes(late) && delay.delayTime.value > 0.1 && delay.delayTime.value < 0.4);
  a.setListener(HEAD, fwd(0), UP);
  const at0 = a.sections.map(pannerPos);
  close(azimuth(c.listener, pannerPos(W)), -90, 1e-9);
  close(azimuth(c.listener, pannerPos(E)), 90, 1e-9);
  // turn the head: the stands do not move; the left stand is now behind you
  a.setListener(HEAD, fwd(90), UP);
  assert.deepEqual(a.sections.map(pannerPos), at0);
  close(Math.abs(azimuth(c.listener, pannerPos(W))), 180, 1e-9);
  close(azimuth(c.listener, pannerPos(N)), -90, 1e-9, 'the far stand on your left');
  // walk to the side: the stands stay beside / ahead of / behind you
  a.setListener({ x: 4, y: 1.7, z: 8 }, fwd(0), UP);
  close(azimuth(c.listener, pannerPos(W)), -90, 1e-9);
  close(azimuth(c.listener, pannerPos(N)), 0, 1e-9);
  // the umpire's cues come from the chair: on your left from the near baseline
  assert.deepEqual(pannerPos(a.chair), { ...UMPIRE_AT });
  close(UMPIRE_AT.x, UMPIRE.x, 1e-9, 'the chair (world/layout.js)');
  close(UMPIRE_AT.z, UMPIRE.z, 1e-9);
  close(UMPIRE_AT.y, UMPIRE.seatY + 0.9, 1e-9);
  // the stands' centres are behind the fences, inside the stands
  assert.ok(STAND_OUT.x > BOUNDS.x && STAND_OUT.x < BOUNDS.x + STAND_BACK);
  assert.ok(STAND_OUT.z > BOUNDS.z && STAND_OUT.z < BOUNDS.z + STAND_BACK);
  a.setListener(HEAD, fwd(0), UP);
  assert.ok(azimuth(c.listener, UMPIRE_AT) < -25, 'the chair is front-left');
  assert.ok(a.umpire.outputs.includes(a.chair));
  // reactions go into the crowd as recorded or mirrored (the other stand leads)
  const outs = new Set();
  for (let i = 0; i < 24; i++) {
    const n0 = c.created.length;
    a.crowd('applause', 0.6);
    outs.add(c.created.slice(n0).find((n) => n.type === 'gain').outputs[0]);
  }
  assert.deepEqual(outs, new Set([a.crowdBus, a.crowdSwap]));
});

test('the murmur bed: two layers (one backwards, mirrored) at different rates, so it never loops as one', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  const c = a.ctx;
  const m = a.buffers.murmur, rev = a.buffers['murmur.rev'];
  assert.equal(rev.length, m.length);
  const d = m.getChannelData(0), r = rev.getChannelData(0);
  for (const i of [0, 100, 54321]) assert.equal(r[i], d[d.length - 1 - i]);
  const n0 = c.created.length;
  a.crowd('ambient');
  const src = sourcesSince(a, n0);
  assert.equal(src.length, 2);
  assert.ok(src.every((s) => s.loop));
  assert.ok(Math.abs(src[0].playbackRate.value - src[1].playbackRate.value) > 0.03);
  assert.deepEqual(src.map((s) => s.buffer), [m, rev]);
  // both hush before a serve
  a.hush(0);
  assert.equal(a.ambientDuck.gain.value, HUSH.level);
  assert.equal(a.ambientSwap.gain.value, HUSH.level);
  a.crowd('stop');
});

// ------------------------------------------------------ round 3: calls --

test('a line call is immediate; a score call waits for the crowd to settle (at most HOLD_MAX); the crowd ducks under it', () => {
  // offline: the cue is scheduled ahead
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  const c = a.ctx;
  const t = c.currentTime + 0.002;
  let n0 = c.created.length;
  a.say('Out');
  close(sourcesSince(a, n0)[0].started, t, 1e-9, 'Out: at once');
  a.crowd('applause', 0.7);
  n0 = c.created.length;
  a.say('Thirty–fifteen');
  const mic = sourcesSince(a, n0)[0];
  assert.ok(mic.started > t + 0.5 && mic.started <= t + HOLD_MAX + 1e-9, `the score after the applause: +${(mic.started - t).toFixed(2)} s`);
  // duck: 6 dB down at the call, back up after it
  const ev = a.crowdDuck.gain.events.slice(-2);
  assert.equal(ev[0].v, 0.5);
  close(ev[0].t, mic.started - 0.002, 0.01);
  assert.equal(ev[1].v, 1);
  assert.ok(ev[1].t > ev[0].t);
  // with no reaction, the score goes at once
  const b = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  b.resume();
  n0 = b.ctx.created.length;
  b.say('Deuce');
  close(sourcesSince(b, n0)[0].started, b.ctx.currentTime + 0.002, 1e-9);
});

test('realtime: a held score call is spoken by the next serve hush at the latest; speech ducks the crowd until it ends', () => {
  const synth = fakeSynth([V('Daniel', 'en-GB')]);
  const speech = new UmpireVoice({ synth, Utterance: FakeUtterance });
  const a = new GameAudio({ volume: 0.8, voiceVolume: 0.5, context: fakeContext({ offline: false }), speech, prepare: false });
  a.resume();
  a.prepare(Infinity);
  synth.speaking = false; // the primer is done
  a.crowd('bigApplause', 1);
  a.say('Game, Moretti');
  assert.equal(a.heldCall, 'Game, Moretti', 'waiting for the crowd');
  assert.equal(synth.spoken.length, 1, 'only the primer so far');
  a.hush(14); // the next point is ready: say it now
  assert.equal(a.heldCall, null);
  const u = synth.spoken.at(-1);
  assert.equal(u.text, 'Game, Moretti');
  close(u.volume, 0.4, 1e-9, 'master x umpire level');
  assert.equal(a.crowdDuck.gain.events.at(-2).v, 0.5);
  synth.speaking = false;
  u.onend();
  assert.equal(a.crowdDuck.gain.events.at(-1).v, 1, 'the end of speech lifts the duck');
  // a line call never waits, and drops a held one (it is stale)
  a.crowd('bigApplause', 1);
  a.say('Thirty–love');
  assert.equal(a.heldCall, 'Thirty–love');
  a.say('Fault');
  assert.equal(a.heldCall, null);
  assert.equal(synth.spoken.at(-1).text, 'Fault');
  a.setVoiceEnabled(false);
  clearTimeout(a._hushTimer);
});

test('settle time and speech length helpers', () => {
  const a = new GameAudio({ seed: 5, prepare: false, speech: noSpeech() });
  a.prepare(Infinity);
  const good = settleSeconds(a.pcm['applause.good'][0]);
  const polite = settleSeconds(a.pcm['applause.polite'][0]);
  const big = settleSeconds(a.pcm['applause.big']);
  assert.ok(polite < good && good < big, `polite ${polite} good ${good} big ${big}`);
  assert.ok(polite > 0.5 && big < 7.5);
  assert.ok(speechSeconds('Game, set and match to you') > speechSeconds('Deuce') + 1);
});

// ------------------------------------------------- round 3: shots, crowd --

test('shot variety: volleys are drier (no brush), the CPU breathes out on big shots (never you), and it can be turned off', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), seed: 9 });
  a.resume();
  const c = a.ctx;
  const isEffort = (s) => a.buffers.effort.includes(s.buffer);
  // (polish pass 2: your own hits carry a body layer too; counted apart)
  const layer = (s) => a.buffers['hit.thock.0'].includes(s.buffer) || a.buffers['hit.thock.1'].includes(s.buffer) || a.buffers['hit.crack'].includes(s.buffer);
  // a volley (no bounce since the last hit): pop only, a little lower
  a.hit({ speed: 25, position: NEAR_HIT, human: true });
  let n0 = c.created.length;
  a.hit({ speed: 25, topspin: 300, position: NEAR_HIT, human: true });
  let src = sourcesSince(a, n0).filter((x) => !layer(x));
  assert.equal(src.length, 1, 'no brush on a volley');
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, position: { x: 0, y: 0, z: 5 } });
  n0 = c.created.length;
  a.hit({ speed: 25, topspin: 300, position: NEAR_HIT, human: true });
  assert.equal(sourcesSince(a, n0).filter((x) => !layer(x)).length, 2, 'after a bounce the topspin brush is back');
  let cpu = 0, you = 0;
  for (let i = 0; i < 40; i++) {
    n0 = c.created.length;
    a.hit({ speed: 50, serve: true, position: FAR_HIT, human: false });
    cpu += sourcesSince(a, n0).filter(isEffort).length;
    n0 = c.created.length;
    a.hit({ speed: 50, serve: true, position: NEAR_HIT, human: true });
    you += sourcesSince(a, n0).filter(isEffort).length;
  }
  assert.ok(cpu >= 25 && cpu < 40, `the CPU breathes on most big serves (${cpu}/40), not every one`);
  assert.equal(you, 0, 'never on your own shots');
  // soft shots: no breath
  let soft = 0;
  for (let i = 0; i < 20; i++) {
    n0 = c.created.length;
    a.hit({ speed: 18, position: FAR_HIT, human: false });
    soft += sourcesSince(a, n0).filter(isEffort).length;
  }
  assert.equal(soft, 0);
  // the breath starts with the (delayed) contact and sits well under the hit
  n0 = c.created.length;
  for (let i = 0; i < 10 && !sourcesSince(a, n0).some(isEffort); i++) a.hit({ speed: 50, serve: true, position: FAR_HIT, human: false });
  src = sourcesSince(a, n0);
  const ex = src.find(isEffort);
  const pop = src[src.indexOf(ex) - 1];
  assert.ok(ex.started <= pop.started && ex.started > pop.started - 0.03);
  assert.ok(effortGain(50, true) < hitGain(50, 'sweet', true) * 0.25);
  a.setEffort(false);
  let off = 0;
  for (let i = 0; i < 20; i++) {
    n0 = c.created.length;
    a.hit({ speed: 50, serve: true, position: FAR_HIT, human: false });
    off += sourcesSince(a, n0).filter(isEffort).length;
  }
  assert.equal(off, 0);
});

test('the breath is unvoiced: no pitch, energy in the breath band, not a grunt', () => {
  const r = S.makeRng(11);
  for (let k = 0; k < 4; k++) {
    const x = S.synthExhale(r);
    assert.ok(x.length / S.SR > 0.2 && x.length / S.SR < 0.4);
    const sp = spectrum(x);
    assert.ok(sp.low < 0.06, `little below 300 Hz (${sp.low})`);
    assert.ok(sp.mid + sp.pop > 0.75, 'formant band');
    // pitchless: the normalised autocorrelation has no peak at voice periods (2.5-12 ms)
    const n = 4096, off = 1500;
    let e0 = 0;
    for (let i = 0; i < n; i++) e0 += x[off + i] * x[off + i];
    let best = 0;
    for (let lag = 120; lag < 576; lag++) {
      let s2 = 0;
      for (let i = 0; i < n; i++) s2 += x[off + i] * x[off + i + lag];
      best = Math.max(best, s2 / e0);
    }
    assert.ok(best < 0.35, `no voice pitch (${best.toFixed(2)})`);
  }
});

test('crowd cues: ooh at a near miss or a huge ace, aww when a long rally ends on an error', () => {
  const point = (extra, d = {}) => pointReaction({ decision: { type: 'point', ...d }, rallyLength: 3, margin: null, ...extra });
  assert.equal(point({ margin: -0.03 }, { call: 'OUT' }).kind, 'ooh');
  const closer = point({ margin: -0.01 }, { call: 'OUT' }).level;
  assert.ok(closer > point({ margin: -0.1 }, { call: 'OUT' }).level, 'the closer, the louder');
  assert.equal(point({ margin: -(NEAR_MISS_M + 0.05) }, { call: 'OUT' }), null, 'a clear miss: just the applause');
  assert.equal(point({}, { reason: 'ace' }, 0), null);
  assert.equal(pointReaction({ decision: { type: 'point', reason: 'ace' }, rallyLength: 1, margin: null }, 205).kind, 'ooh');
  assert.equal(pointReaction({ decision: { type: 'point', reason: 'ace' }, rallyLength: 1, margin: null }, 160), null);
  assert.equal(point({ rallyLength: 14 }, { call: 'NET' }).kind, 'groan');
  assert.equal(point({ rallyLength: 4 }, { call: 'NET' }), null);
  assert.equal(point({ rallyLength: 14 }, { reason: 'winner' }), null, 'a winner ends a long rally: applause, no groan');
  assert.equal(pointReaction({ decision: { type: 'fault' }, margin: -0.02, serveNumber: 1 }).kind, 'ooh');
  assert.equal(pointReaction({ decision: { type: 'fault' }, margin: -0.02, serveNumber: 2 }), null, 'a double fault gets the groan instead');
  assert.equal(pointReaction({ decision: { type: 'let' } }), null);
  assert.equal(pointReaction(null), null);
});

// ------------------------------------------------- round 3: mix and cost --

test('the Sound mix: effects, crowd and umpire levels, each on its own bus (and its room sends)', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), sfxVolume: 0.5, crowdVolume: 0.25, voiceVolume: 0 });
  a.resume();
  const sfx = a.sfx.gain.value, crowd = a.crowdBus.gain.value;
  assert.equal(a.sfxRoom.gain.value, 0.5);
  assert.equal(a.umpire.gain.value, 0);
  a.setBusVolume('sfxVolume', 1);
  a.setBusVolume('crowdVolume', 1);
  a.setBusVolume('voice', 1);
  close(a.sfx.gain.value, sfx * 2, 1e-9);
  close(a.crowdBus.gain.value, crowd * 4, 1e-9);
  assert.equal(a.sfxRoom.gain.value, 1);
  assert.ok(a.umpire.gain.value > 0);
  // the voice at 0: silent, not a cue
  a.setBusVolume('voiceVolume', 0);
  const n0 = a.ctx.created.length;
  a.say('Deuce');
  assert.equal(a.ctx.created.length, n0);
  a.setBusVolume('bogus', 0.3); // ignored
  assert.deepEqual(Object.keys(a.mix), ['sfx', 'crowd', 'voice']);
});

test('per event: two nodes per sound, no closure per event, the static graph never grows', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech() });
  a.resume();
  a.setListener(HEAD, fwd(0), UP);
  const c = a.ctx;
  const n0 = c.created.length;
  let sounds = 0;
  for (let i = 0; i < 50; i++) {
    a.hit({ speed: 30, position: i % 2 ? FAR_HIT : NEAR_HIT, human: true });
    a._lastBounce = -1;
    a.bounce({ speedIn: 5, surface: 'hard', position: { x: 0, y: 0, z: i % 2 ? 6 : -6 } });
    a.net({ kind: 'tape', speed: 20, position: { x: 0, y: 0.9, z: 0 } });
    a._lastNet = -1;
    sounds += 3;
  }
  const made = c.created.slice(n0);
  // (polish pass 2: your own hit is its pop and its body layer, two sounds)
  sounds += made.filter((n) => n.type === 'source').length - sounds;
  assert.ok(made.filter((n) => n.type === 'source').length >= 150 + 25, 'your own hits are layered');
  assert.equal(made.length, sounds * 2, 'a source and a gain per sound, nothing else');
  assert.ok(made.every((n) => n.type === 'source' || n.type === 'gain'));
  const srcs = made.filter((n) => n.type === 'source');
  assert.ok(srcs.every((s) => s.onended === srcs[0].onended), 'one shared end handler');
  // the handler releases the gain
  const s0 = srcs[0];
  const g = s0._g;
  assert.ok(g.outputs.length === 1);
  s0.onended.call(s0);
  assert.equal(g.outputs.length, 0);
  assert.equal(s0._g, null);
});
