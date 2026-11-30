// All game sound, synthesised (no sample files, no network).
//
// Every sound is rendered once into PCM by synth.js: banks of a few random
// variants per kind and intensity tier for hits, bounces, net, wall and
// steps; long stereo buffers for three sizes of applause, the crowd's
// vowels (ooh / gasp / groan), the murmur bed; a generated stadium impulse
// response. That work starts in idle slices as soon as the page loads (it
// needs no AudioContext), at most a few ms per slice, so nothing long runs
// once the session has started. At play time an event is one or two buffer
// sources and a gain into shared, pre-built buses; per-event variety comes
// from the variant drawn, a small playback-rate and level spread, and the
// impact's speed, contact, spin, surface and distance.
//
// Graph (built once in resume()):
//   voice pool (12): lowpass (air, by distance) -> panner -> sfx ─┐
//                         └-> send (by distance) -> room ────────┤
//   crowd reactions -> crowd ──────────(+ a little room)─────────┤
//   murmur bed -> ambient (hush / unhush) -> crowd               │
//   umpire cues -> umpire ─────────────(+ room)──────────────────┤
//   room: ConvolverNode (1.3 s stadium IR) ──────────────────────┤
//   master (volume) -> limiter (compressor, makeup compensated) -> ceiling
//   (soft clip, never above -1.4 dBFS) -> destination
//
// The umpire speaks through speechSynthesis (speech.js). Where no usable
// voice exists the calls become non-speech cues: the line-calling beep for
// Out / Fault, the net-cord sensor's for a Let, the umpire's microphone
// click for a score, and a PA chime for a game, set or match; the visual
// callouts carry the words.
//
// Nothing touches WebAudio until resume() (call it from a user gesture or the
// XR session start). Every method is a silent no-op when audio is missing.

import {
  SR,
  makeRng,
  runSync,
  synthHit,
  synthBrush,
  synthBounce,
  synthSlide,
  synthNet,
  synthWall,
  synthStep,
  synthClick,
  synthMicClick,
  synthChime,
  synthBeep,
  clapGrains,
  synthApplause,
  synthVocal,
  synthMurmur,
  synthRoom,
} from './synth.js';
import { UmpireVoice, callKind } from './speech.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (Number.isFinite(v) ? v : d);
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

const VOICES = 12; // pooled spatial chains
const REF_DISTANCE = 3; // m: full level inside this
const ROLLOFF = 0.6; // inverse law: 24 m -> 3 / (3 + 0.6 * 21) = 0.19 (-14 dB)
const SLICE_MS = 6; // idle synthesis budget per slice

// Bus levels, set from offline renders at volume 1 (docs/dev/reports/audio.md):
// a 55 m/s serve at the racket peaks near -5 dBFS, a 35 m/s drive -8, the
// same drive from the far baseline about -22; a 6 m/s hard bounce at 6 m
// -20; applause RMS -33 (polite) / -26 (good point) / -22 (set or match);
// murmur RMS -42, hushed -54.
const LEVEL = { sfx: 0.93, crowd: 0.42, umpire: 0.5, room: 0.62, crowdSend: 0.12, umpireSend: 0.35, murmur: 0.2 };

// --------------------------------------------------------- event levels --

// Linear gain of a racket hit before the bus (exported for tests).
export function hitGain(speed, quality = 'sweet', serve = false) {
  const s = clamp(num(speed, 20) / 50, 0, 1.15);
  const q = quality === 'frame' ? 0.75 : quality === 'strings' ? 0.8 : 1;
  return (0.1 + 0.9 * Math.pow(s, 1.15)) * q * (serve ? 1.2 : 1);
}

// Linear gain of a court bounce (vertical impact speed, m/s).
export function bounceGain(speed, surface = 'hard') {
  const s = clamp(num(speed, 5) / 10, 0, 1.2);
  const f = surface === 'grass' ? 0.8 : surface === 'clay' ? 0.85 : 1;
  return (0.08 + 0.62 * Math.pow(s, 1.2)) * f;
}

// Crowd reaction size and gain for a crowd(kind, level) call.
export function applauseSize(kind, level) {
  if (kind === 'bigApplause') return 'big';
  if (kind === 'polite') return 'polite';
  if (Number.isFinite(level) && level < 0.4) return 'polite';
  return 'good';
}

// Air absorption and room send by source distance (m).
export function airCutoff(d) {
  return clamp(19000 * Math.exp(-d / 20), 3500, 19000);
}
export function roomSend(d) {
  return clamp(0.12 + 0.011 * d, 0.12, 0.45);
}

function audioContextClass() {
  try {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ the jobs --

// Every buffer GameAudio uses: [name, generator or function returning a
// Float32Array (mono), an array of them (variants) or [L, R] (stereo)].
// Each job draws from its own seeded stream so the samples do not depend on
// how the work was sliced.
const HIT_TIERS = [0.2, 0.55, 0.85];
const BOUNCE_TIERS = [0.25, 0.8];
function jobList(seed) {
  const jobs = [];
  const add = (name, make) => jobs.push({ name, make, seed: (seed * 7919 + jobs.length * 104729) >>> 0 });
  const variants = (k, f) =>
    function* (rng) {
      const out = [];
      for (let i = 0; i < k; i++) {
        out.push(f(rng, i));
        yield;
      }
      return out;
    };
  HIT_TIERS.forEach((e, t) => add(`hit.sweet.${t}`, variants(5, (r) => synthHit(r, { quality: 'sweet', energy: e }))));
  add('hit.serve', variants(5, (r) => synthHit(r, { quality: 'sweet', energy: 1, serve: true })));
  HIT_TIERS.forEach((e, t) => add(`hit.strings.${t}`, variants(4, (r) => synthHit(r, { quality: 'strings', energy: e }))));
  [0.3, 0.8].forEach((e, t) => add(`hit.frame.${t}`, variants(4, (r) => synthHit(r, { quality: 'frame', energy: e }))));
  add('brush', variants(4, (r) => synthBrush(r)));
  for (const s of ['hard', 'clay', 'grass']) BOUNCE_TIERS.forEach((e, t) => add(`bounce.${s}.${t}`, variants(5, (r) => synthBounce(r, { surface: s, energy: e }))));
  add('slide', variants(3, (r) => synthSlide(r)));
  add('net.tape', variants(3, (r) => synthNet(r, 'tape')));
  add('net.mesh', variants(3, (r) => synthNet(r, 'mesh')));
  add('net.post', variants(2, (r) => synthNet(r, 'post')));
  add('wall', variants(3, (r) => synthWall(r)));
  for (const s of ['hard', 'clay', 'grass']) add(`step.${s}`, variants(3, (r) => synthStep(r, { surface: s })));
  add('step.squeak', variants(3, (r) => synthStep(r, { surface: 'hard', squeak: true })));
  add('click', (r) => synthClick(r, false));
  add('clickSelect', (r) => synthClick(r, true));
  add('mic', (r) => synthMicClick(r));
  add('chime.game', (r) => synthChime(r, [784, 659.3], 0.34)); // G5-E5, the PA "ding-dong"
  add('chime.set', (r) => synthChime(r, [523.3, 659.3, 784], 0.26)); // C5-E5-G5, rising
  add('chime.match', (r) => synthChime(r, [523.3, 659.3, 784, 1046.5], 0.26));
  add('beep', (r) => synthBeep(r, false));
  add('beepShort', (r) => synthBeep(r, true));
  add('room', (r) => synthRoom(r));
  add('murmur', (r) => synthMurmur(r));
  add('grains', (r) => clapGrains(r));
  add('applause.good', function* (r, store) {
    return [yield* synthApplause(r, store.grains, 'good'), yield* synthApplause(r, store.grains, 'good')];
  });
  add('vocal.gasp', (r) => synthVocal(r, { kind: 'gasp' }));
  add('vocal.groan', (r) => synthVocal(r, { kind: 'groan' }));
  add('applause.polite', (r, store) => synthApplause(r, store.grains, 'polite'));
  add('applause.big', (r, store) => synthApplause(r, store.grains, 'big'));
  add('vocal.ooh', (r) => synthVocal(r, { kind: 'ooh' }));
  return jobs;
}

// Is x a generator object?
const isGen = (x) => x && typeof x.next === 'function' && typeof x[Symbol.iterator] === 'function';

export class GameAudio {
  // opts: {volume = 0.8, voice = true, context: an existing (Offline)AudioContext
  // (tests, offline renders), seed (buffer synthesis), speech: an UmpireVoice
  // (tests), prepare: start synthesising in idle time now (default: in a browser)}
  constructor({ volume = 0.8, voice = true, context = null, seed = 20261, speech = null, prepare } = {}) {
    this.ctx = null;
    this.volume = clamp(Number.isFinite(volume) ? volume : 0.8, 0, 1);
    this.voiceEnabled = !!voice;
    this._external = context;
    this._offline = !!(context && typeof context.startRendering === 'function');
    this._rng = makeRng((seed ^ 0x5bd1e995) >>> 0);
    this._voiceIdx = 0;
    this._lastBounce = -1;
    this._lastNet = -1;
    this._lastStep = -1;
    this._lastPick = Object.create(null);
    this._ambient = null;
    this._wantAmbient = false;
    this._hushTimer = null;
    this._lx = 0;
    this._ly = 1.7;
    this._lz = 0;
    this.speech = speech || new UmpireVoice();
    this.pcm = Object.create(null); // name -> synthesised PCM (dropped once in an AudioBuffer)
    this.buffers = Object.create(null); // name -> AudioBuffer | AudioBuffer[]
    this._jobs = jobList(seed >>> 0);
    this._job = null;
    this._idle = null;
    this.stats = { buildMs: 0, sliceMaxMs: 0, slices: 0, jobMs: Object.create(null), nodes: 0, lastEventNodes: 0, buffersMs: 0 };
    const auto = prepare ?? (typeof window !== 'undefined' && !this._offline);
    if (auto) this._scheduleIdle();
  }

  get ready() {
    return !!this.ctx;
  }

  // Every buffer synthesised?
  get prepared() {
    return this._jobs.length === 0 && !this._job;
  }

  // Create (first call) and resume the context. Safe to call repeatedly.
  // Call it from a user gesture: it also primes the speech engine.
  resume() {
    try {
      if (!this.ctx) this._init();
      if (this.ctx && !this._offline && this.ctx.state !== 'running' && this.ctx.resume) {
        const p = this.ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
    } catch {
      /* no audio */
    }
    try {
      if (!this._offline) this.speech.prime();
    } catch {
      /* no speech */
    }
    return this.ctx ? this.ctx.state : 'unavailable';
  }

  setVolume(v) {
    this.volume = clamp(Number(v) || 0, 0, 1);
    if (this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = !!on;
    if (!on) this.speech.cancel();
  }

  // Once per frame (or when the head moved). forward / up: unit vectors (world).
  setListener(position, forward, up) {
    if (!this.ctx || !position || !forward || !up) return;
    const px = position.x, py = position.y, pz = position.z;
    const fx = forward.x, fy = forward.y, fz = forward.z;
    const ux = up.x, uy = up.y, uz = up.z;
    // AudioParams throw on NaN
    if (!Number.isFinite(px + py + pz + fx + fy + fz + ux + uy + uz)) return;
    this._lx = px;
    this._ly = py;
    this._lz = pz;
    const L = this.ctx.listener;
    if (L.positionX) {
      L.positionX.value = px;
      L.positionY.value = py;
      L.positionZ.value = pz;
      L.forwardX.value = fx;
      L.forwardY.value = fy;
      L.forwardZ.value = fz;
      L.upX.value = ux;
      L.upY.value = uy;
      L.upZ.value = uz;
    } else if (L.setPosition) {
      L.setPosition(px, py, pz);
      L.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  // ------------------------------------------------------------ one-shots --

  // Racket on ball. Takes the game's 'hit' event as it is, or the old
  // {speed, quality, position}. speed: exit speed (m/s); quality 'sweet' |
  // 'strings' | 'frame' | 'throat' | 'handle'; serve; topspin (rad/s, +top /
  // -slice); offCentre (m).
  hit(e = {}) {
    const t = this._now();
    if (t < 0) return;
    const speed = num(e.speed, 20);
    const qual = e.quality === 'throat' || e.quality === 'handle' ? 'frame' : e.quality === 'strings' || e.quality === 'frame' ? e.quality : 'sweet';
    const serve = !!e.serve;
    const energy = clamp(speed / 50, 0, 1);
    let bank;
    if (qual === 'sweet') bank = serve && speed > 30 ? 'hit.serve' : `hit.sweet.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`;
    else if (qual === 'strings') bank = `hit.strings.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`;
    else bank = `hit.frame.${energy < 0.5 ? 0 : 1}`;
    const buf = this._pick(bank);
    if (!buf) return;
    const r = this._rng;
    const n0 = this.stats.nodes;
    const out = this._voice(e.position);
    // the Play style turned a near miss or a frame touch into this hit: a
    // duller, softer pop than a clean one (the hand feels a dull thud too)
    const a = e.assist;
    const rescued = !!(a && (a.kind === 'rescue' || a.converted));
    let gain = hitGain(speed, qual, serve) * (1 + 0.08 * r.sym()) * (rescued ? 0.85 : 1);
    let rate = 1 + 0.025 * r.sym() + 0.03 * (energy - 0.5);
    if (e.quality === 'handle') rate *= 0.86;
    else if (e.quality === 'throat') rate *= 0.93;
    // off the centre of the strings: lower and less clean, with a little of
    // the frame's ring under it (offCentre: m from the sweet spot)
    const off = qual === 'frame' ? 0 : clamp((num(e.offCentre, 0) - 0.03) / 0.08, 0, 1);
    rate *= (1 - 0.06 * off) * (rescued ? 0.94 : 1);
    gain *= 1 - 0.12 * off;
    // a brushed contact (heavy topspin or slice): a hiss that leads the pop
    const spin = Math.abs(num(e.topspin, 0));
    const brush = qual === 'frame' || rescued ? 0 : clamp((spin - 110) / 260, 0, 1);
    const lead = brush > 0.05 ? 0.003 + 0.005 * brush : 0;
    this._play(buf, t + lead, gain * (1 - 0.18 * brush), rate, out);
    if (lead) {
      const b = this._pick('brush');
      if (b) this._play(b, t, gain * (0.22 + 0.3 * brush), 1 + 0.04 * r.sym(), out);
    }
    if (off > 0.25) {
      const f = this._pick('hit.frame.0');
      if (f) this._play(f, t + lead, gain * 0.3 * off, 1.08 + 0.03 * r.sym(), out);
    }
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball on court. Takes the game's 'bounce' event (speedIn: vertical impact
  // speed, velocity: the incoming velocity for the clay slide) or the old
  // {speed, surface, position}.
  bounce(e = {}) {
    const t = this._now();
    const speed = num(e.speed, num(e.speedIn, 5));
    if (t < 0 || speed < 0.25) return;
    if (t - this._lastBounce < 0.02) return; // a rolling ball can report many tiny bounces
    this._lastBounce = t;
    const surface = e.surface === 'clay' || e.surface === 'grass' ? e.surface : 'hard';
    const buf = this._pick(`bounce.${surface}.${speed < 4.5 ? 0 : 1}`);
    if (!buf) return;
    const n0 = this.stats.nodes;
    const r = this._rng;
    const out = this._voice(e.position);
    const gain = bounceGain(speed, surface) * (1 + 0.1 * r.sym());
    this._play(buf, t, gain, 1 + 0.04 * r.sym() + 0.02 * (clamp(speed / 10, 0, 1) - 0.5), out);
    // clay: a fast, flat ball skids and the grit hisses
    const v = e.velocity;
    if (surface === 'clay' && v && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      const h = Math.hypot(v.x, v.z);
      const slide = clamp((h - 10) / 16, 0, 1) * clamp(h / Math.max(1, speed) / 2.5 - 0.5, 0, 1);
      const s = slide > 0.05 && this._pick('slide');
      if (s) this._play(s, t + 0.002, gain * 0.55 * slide, 1 + 0.05 * r.sym(), out);
    }
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball on net. kind: 'tape' | 'mesh' | 'post'. speed: ball speed (m/s).
  net({ kind = 'mesh', speed = 15, position = null } = {}) {
    const t = this._now();
    if (t < 0) return;
    if (t - this._lastNet < 0.05) return;
    this._lastNet = t;
    const k = kind === 'tape' || kind === 'post' ? kind : 'mesh';
    const buf = this._pick(`net.${k}`);
    if (!buf) return;
    const loud = 0.2 + 0.8 * clamp(num(speed, 15) / 30, 0, 1);
    const n0 = this.stats.nodes;
    this._play(buf, t, (k === 'post' ? 0.45 : k === 'tape' ? 0.55 : 0.6) * loud * (1 + 0.08 * this._rng.sym()), 1 + 0.03 * this._rng.sym(), this._voice(position));
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball against the back / side windscreen and fence. Takes the game's
  // 'wall' event: {speed, position, over}; a ball over the fence is gone.
  wall(e = {}) {
    const t = this._now();
    if (t < 0 || e.over) return;
    const speed = num(e.speed, 10);
    if (speed < 1) return;
    const buf = this._pick('wall');
    if (!buf) return;
    const n0 = this.stats.nodes;
    this._play(buf, t, (0.12 + 0.5 * clamp(speed / 25, 0, 1)) * (1 + 0.1 * this._rng.sym()), 1 + 0.04 * this._rng.sym(), this._voice(e.position));
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Footfall / shoe squeak (optional, for player steps).
  // intensity 0..1: 1 = hard stop or change of direction.
  step({ surface = 'hard', intensity = 0.5, position = null } = {}) {
    const t = this._now();
    if (t < 0 || t - this._lastStep < 0.08) return;
    this._lastStep = t;
    const k = clamp(num(intensity, 0.5), 0, 1);
    const s = surface === 'clay' || surface === 'grass' ? surface : 'hard';
    const out = this._voice(position);
    const buf = this._pick(`step.${s}`);
    if (buf) this._play(buf, t, 0.12 * k, 1 + 0.05 * this._rng.sym(), out);
    if (s === 'hard' && k > 0.6) {
      const q = this._pick('step.squeak');
      if (q) this._play(q, t, 0.05 * k, 1 + 0.06 * this._rng.sym(), out);
    }
  }

  // Small UI tick (menu hover/select). Not spatial.
  click(select = false) {
    const t = this._now();
    if (t < 0) return;
    const buf = this.buffers[select ? 'clickSelect' : 'click'];
    if (buf) this._play(buf, t, select ? 0.22 : 0.1, 1, this.ui);
  }

  // ---------------------------------------------------------------- crowd --

  // 'ambient' (start the murmur bed loop) | 'stop' | 'polite' | 'applause' |
  // 'bigApplause' | 'gasp' | 'ooh' | 'groan'. level (0..1, optional, the
  // game's excitement): a low-level 'applause' is a polite one, and it
  // scales the reaction a little.
  crowd(kind = 'applause', level) {
    const t = this._now();
    if (t < 0) return;
    if (kind === 'ambient') return this._startAmbient(t);
    if (kind === 'stop') return this._stopAmbient(t);
    const r = this._rng;
    const lv = Number.isFinite(level) ? clamp(level, 0, 1) : 0.6;
    let buf = null;
    let gain = 1;
    if (kind === 'applause' || kind === 'bigApplause' || kind === 'polite') {
      const size = applauseSize(kind, level);
      buf = this._pick(`applause.${size}`);
      gain = size === 'big' ? 0.85 + 0.15 * lv : size === 'good' ? 0.75 + 0.4 * lv : 0.8 + 0.5 * lv;
    } else if (kind === 'gasp' || kind === 'ooh' || kind === 'groan') {
      buf = this._pick(`vocal.${kind}`);
      gain = kind === 'groan' ? 0.34 : kind === 'ooh' ? 0.36 : 0.3;
    } else return;
    this.unhush(t + 0.05); // reactions bring the murmur back
    if (!buf) return; // still being synthesised
    const n0 = this.stats.nodes;
    this._play(buf, t, gain, 1 + 0.03 * r.sym(), this.crowdBus);
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Hush the murmur before a serve. It comes back with the next reaction,
  // unhush(), or after `seconds`.
  hush(seconds = 12) {
    const t = this._now();
    if (t < 0) return;
    const g = this.ambientDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.25, t, 0.6);
    clearTimeout(this._hushTimer);
    if (!this._offline && seconds > 0) this._hushTimer = setTimeout(() => this.unhush(), seconds * 1000);
  }

  unhush(at) {
    if (!this.ctx) return;
    const t = at ?? this.ctx.currentTime;
    clearTimeout(this._hushTimer);
    const g = this.ambientDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1, t, 0.5);
  }

  // ---------------------------------------------------------------- voice --

  // Umpire call. Spoken by speechSynthesis when a voice exists (each call
  // cancels any older one still speaking); otherwise a non-speech cue.
  say(text) {
    if (!this.voiceEnabled || !text || this.volume <= 0) return;
    try {
      if (this.speech.available && this.speech.speak(text, clamp(this.volume, 0, 1))) return;
    } catch {
      /* fall through to the cue */
    }
    this.cue(callKind(text), text);
  }

  // The non-speech umpire: kind 'line' | 'score' | 'game' | 'set' | 'match'.
  cue(kind, text = '') {
    const t = this._now();
    if (t < 0) return;
    if (kind === 'line') {
      const short = /^let\b/i.test(String(text));
      const b = this.buffers[short ? 'beepShort' : 'beep'];
      if (b) this._play(b, t, 0.42, 1, this.umpire);
      return;
    }
    const mic = this.buffers.mic;
    if (mic) this._play(mic, t, 0.5, 1, this.umpire);
    if (kind === 'game' || kind === 'set' || kind === 'match') {
      const c = this.buffers[`chime.${kind}`];
      if (c) this._play(c, t + 0.22, 0.42, 1, this.umpire);
    }
  }

  // ------------------------------------------------------- the synthesis --

  // Run synthesis until done or `budgetMs` spent (Infinity: all of it).
  prepare(budgetMs = Infinity) {
    const t0 = now();
    while (this._job || this._jobs.length) {
      if (!this._job) {
        const j = this._jobs.shift();
        const m0 = now();
        const r = j.make(makeRng(j.seed), this.pcm);
        this._job = { j, gen: isGen(r) ? r : null, value: isGen(r) ? null : r, ms: now() - m0 };
      }
      const job = this._job;
      const s0 = now();
      if (job.gen) {
        let s = job.gen.next();
        while (!s.done && now() - t0 < budgetMs) s = job.gen.next();
        if (s.done) job.value = s.value;
      }
      job.ms += now() - s0;
      if (!job.gen || job.value) {
        this.pcm[job.j.name] = job.value;
        this.stats.jobMs[job.j.name] = Math.round(job.ms * 10) / 10;
        this._job = null;
        if (this.ctx) this._toBuffer(job.j.name);
      }
      if (now() - t0 >= budgetMs) break;
    }
    const ms = now() - t0;
    this.stats.buildMs += ms;
    this.stats.slices++;
    if (ms > this.stats.sliceMaxMs) this.stats.sliceMaxMs = ms;
    return this.prepared;
  }

  _scheduleIdle() {
    if (this._idle || this.prepared) return;
    const run = () => {
      this._idle = null;
      try {
        if (!this.prepare(SLICE_MS)) this._scheduleIdle();
      } catch {
        this._jobs.length = 0; // give up: the missing sounds stay silent
        this._job = null;
      }
    };
    const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null;
    this._idle = ric ? ric(run, { timeout: 250 }) : setTimeout(run, 16);
  }

  // PCM -> AudioBuffer(s) (a copy; the PCM is dropped).
  _toBuffer(name) {
    const v = this.pcm[name];
    if (!v || !this.ctx) return;
    const t0 = now();
    const make = (chans) => {
      const b = this.ctx.createBuffer(chans.length, chans[0].length, SR);
      for (let c = 0; c < chans.length; c++) {
        if (b.copyToChannel) b.copyToChannel(chans[c], c);
        else b.getChannelData(c).set(chans[c]);
      }
      return b;
    };
    let out;
    if (v instanceof Float32Array) out = make([v]);
    else if (name === 'grains') out = null; // only used by the applause synthesis
    else if (name === 'room' || name === 'murmur' || /^applause\.(polite|big)$|^vocal\./.test(name)) out = make(v); // one stereo buffer
    else if (name === 'applause.good') out = v.map((st) => make(st)); // stereo variants
    else out = v.map((m) => make([m])); // mono variants
    if (name !== 'grains') delete this.pcm[name];
    if (out) this.buffers[name] = out;
    if (name === 'room' && this.convolver) this.convolver.buffer = out;
    if (name === 'murmur' && this._wantAmbient) this._startAmbient(this.ctx.currentTime);
    if (name === 'applause.big') delete this.pcm.grains;
    this.stats.buffersMs += now() - t0;
  }

  // ------------------------------------------------------------ internals --

  // Current context time, or -1 when sound can't play right now. (A
  // suspended realtime context would queue sounds and blurt them all out on
  // resume, so those are dropped instead.)
  _now() {
    const c = this.ctx;
    if (!c) return -1;
    if (!this._offline && c.state !== 'running') return -1;
    return c.currentTime + 0.002;
  }

  _init() {
    const Ctx = audioContextClass();
    const c = this._external || (Ctx ? new Ctx({ latencyHint: 'interactive' }) : null);
    if (!c) return;
    this.ctx = c;

    // master: volume -> limiter -> ceiling
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    // Chromium's compressor adds automatic makeup gain ((1/out@0dBFS)^0.6,
    // +3.4 dB for these settings); take it back out so small signals pass at unity
    const makeup = c.createGain();
    makeup.gain.value = Math.pow(10, -3.42 / 20);
    const ceiling = c.createWaveShaper();
    ceiling.curve = ceilingCurve();
    ceiling.oversample = 'none';
    this.master.connect(limiter).connect(makeup).connect(ceiling).connect(c.destination);
    this.limiter = limiter;

    this.sfx = c.createGain();
    this.sfx.gain.value = LEVEL.sfx;
    this.sfx.connect(this.master);
    this.roomIn = c.createGain();
    this.roomIn.gain.value = LEVEL.room;
    this.convolver = c.createConvolver();
    this.convolver.normalize = false;
    this.roomIn.connect(this.convolver).connect(this.master);
    this.crowdBus = c.createGain();
    this.crowdBus.gain.value = LEVEL.crowd;
    this.crowdBus.connect(this.master);
    const cs = c.createGain();
    cs.gain.value = LEVEL.crowdSend;
    this.crowdBus.connect(cs).connect(this.roomIn);
    this.ambientDuck = c.createGain();
    this.ambientDuck.connect(this.crowdBus);
    this.umpire = c.createGain();
    this.umpire.gain.value = LEVEL.umpire;
    this.umpire.connect(this.master);
    const us = c.createGain();
    us.gain.value = LEVEL.umpireSend;
    this.umpire.connect(us).connect(this.roomIn);
    this.ui = c.createGain();
    this.ui.gain.value = 0.5;
    this.ui.connect(this.master);

    // spatial voice pool: air (lowpass) -> panner -> sfx, and a room send
    this.voices = [];
    for (let i = 0; i < VOICES; i++) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 19000;
      f.Q.value = 0.5;
      const p = c.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = REF_DISTANCE;
      p.rolloffFactor = ROLLOFF;
      p.maxDistance = 80;
      const s = c.createGain();
      s.gain.value = roomSend(0);
      f.connect(p).connect(this.sfx);
      f.connect(s).connect(this.roomIn);
      this.voices.push({ input: f, filter: f, panner: p, send: s });
    }
    // non-spatial one-shots
    const df = c.createGain();
    const ds = c.createGain();
    ds.gain.value = roomSend(1);
    df.connect(this.sfx);
    df.connect(ds).connect(this.roomIn);
    this.dry = df;

    // whatever is already synthesised becomes buffers now; the rest as it lands
    for (const name of Object.keys(this.pcm)) this._toBuffer(name);
    if (this._offline || !this._jobs.length) this.prepare(Infinity);
    else this._scheduleIdle();
  }

  // A buffer of a bank, avoiding the variant played last.
  _pick(name) {
    const b = this.buffers[name];
    if (!b) return null;
    if (!Array.isArray(b)) return b;
    if (b.length === 1) return b[0];
    let i = this._rng.int(b.length - 1);
    const last = this._lastPick[name];
    if (last !== undefined && i >= last) i++;
    this._lastPick[name] = i;
    return b[i];
  }

  // One buffer source through its own gain into `out`.
  _play(buf, t, gain, rate, out) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(out);
    src.start(t);
    src.onended = () => g.disconnect();
    this.stats.nodes += 2;
    return src;
  }

  // Input node for a one-shot at `position` (null -> not spatial).
  _voice(position) {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return this.dry;
    const v = this.voices[this._voiceIdx];
    this._voiceIdx = (this._voiceIdx + 1) % VOICES;
    const p = v.panner;
    if (p.positionX) {
      p.positionX.value = position.x;
      p.positionY.value = position.y;
      p.positionZ.value = position.z;
    } else p.setPosition(position.x, position.y, position.z);
    const dx = position.x - this._lx, dy = position.y - this._ly, dz = position.z - this._lz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    v.filter.frequency.value = airCutoff(d);
    v.send.gain.value = roomSend(d);
    return v.input;
  }

  _startAmbient(t) {
    this._wantAmbient = true;
    const buf = this.buffers.murmur;
    if (this._ambient || !buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(LEVEL.murmur, t + 2);
    src.connect(g).connect(this.ambientDuck);
    src.start(t, this._rng() * 4);
    this._ambient = { src, g };
  }

  _stopAmbient(t) {
    this._wantAmbient = false;
    const a = this._ambient;
    if (!a) return;
    this._ambient = null;
    a.g.gain.cancelScheduledValues(t);
    a.g.gain.setTargetAtTime(0, t, 0.4);
    a.src.stop(t + 2.5);
  }
}

// Soft ceiling for the WaveShaper: unity up to 0.5 (-6 dBFS), then a tanh
// knee toward 0.891 (-1 dBFS) that it never reaches; input beyond +-1 is
// held at the curve's ends (about -1.6 dBFS), so the output cannot clip.
export function ceilingCurve(n = 4096) {
  const curve = new Float32Array(n);
  const k = 0.5;
  const top = 0.891;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= k ? a : k + (top - k) * Math.tanh((a - k) / (top - k));
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}

export { runSync };
