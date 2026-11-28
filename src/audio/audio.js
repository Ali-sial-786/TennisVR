// All game sound, synthesised with WebAudio (no sample files).
//
// Why synthesis: a tennis "pop" is a very short event (a broadband felt
// crack, a pitched thump from the ball body and, on a clean hit, a ringing
// string-bed partial) and it is far more convincing when its brightness and
// loudness follow the actual impact than when one sample is replayed. The
// crowd is pre-rendered once into a few buffers (murmur bed, applause) so the
// per-event cost is a single buffer source.
//
// Cost on Quest: one-shots go through a small pool of 'equalpower' panners
// (HRTF is noticeably heavier on the Quest's CPU), with an inverse distance
// law tuned so a hit at the far baseline (~24 m) is still clearly audible:
// real courts are loud. A limiter on the master bus prevents clipping.
//
// Nothing touches WebAudio until resume() (call it from a user gesture or the
// XR session start). Every method is a silent no-op when audio is missing.

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);

const VOICES = 12; // pooled panners for spatial one-shots
const REF_DISTANCE = 3; // m: full level inside this
const ROLLOFF = 0.5; // inverse law: 24 m -> 3 / (3 + 0.5 * 21) = 0.22 (-13 dB)

function audioContextClass() {
  try {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  } catch {
    return null;
  }
}

export class GameAudio {
  // opts: {volume = 0.8, voice = true, context: an existing (Offline)AudioContext for tests}
  constructor({ volume = 0.8, voice = true, context = null } = {}) {
    this.ctx = null;
    this.volume = clamp(Number.isFinite(volume) ? volume : 0.8, 0, 1);
    this.voiceEnabled = !!voice;
    this._external = context;
    this._offline = !!(context && typeof context.startRendering === 'function');
    this._voiceIdx = 0;
    this._lastBounce = -1;
    this._lastNet = -1;
    this._lastStep = -1;
    this._ambient = null;
    this._wantAmbient = false;
    this._hushTimer = null;
    this._speech = [];
    this._speaking = false;
    this._speechVoice = null;
  }

  get ready() {
    return !!this.ctx;
  }

  // Create (first call) and resume the context. Safe to call repeatedly.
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
    return this.ctx ? this.ctx.state : 'unavailable';
  }

  setVolume(v) {
    this.volume = clamp(Number(v) || 0, 0, 1);
    if (this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = !!on;
    if (!on) {
      this._speech.length = 0;
      try {
        if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
  }

  // Once per frame. forward / up: unit vectors (world).
  setListener(position, forward, up) {
    if (!this.ctx || !position || !forward || !up) return;
    const L = this.ctx.listener;
    const v = [position.x, position.y, position.z, forward.x, forward.y, forward.z, up.x, up.y, up.z];
    for (let i = 0; i < 9; i++) if (!Number.isFinite(v[i])) return; // AudioParams throw on NaN
    if (L.positionX) {
      L.positionX.value = v[0];
      L.positionY.value = v[1];
      L.positionZ.value = v[2];
      L.forwardX.value = v[3];
      L.forwardY.value = v[4];
      L.forwardZ.value = v[5];
      L.upX.value = v[6];
      L.upY.value = v[7];
      L.upZ.value = v[8];
    } else if (L.setPosition) {
      L.setPosition(v[0], v[1], v[2]);
      L.setOrientation(v[3], v[4], v[5], v[6], v[7], v[8]);
    }
  }

  // ------------------------------------------------------------ one-shots --

  // Racket on ball. speed: ball exit speed (m/s). quality: 'sweet' | 'strings'
  // | 'frame' (also accepts 'throat' / 'handle', played as a dull frame hit).
  hit({ speed = 20, quality = 'sweet', position = null } = {}) {
    const t = this._now();
    if (t < 0) return;
    const out = this._voice(position);
    const s = clamp(speed / 50, 0.06, 1); // 50 m/s (180 km/h): a big serve; 30 m/s a solid drive
    const loud = 0.3 + 0.7 * Math.pow(s, 0.8);
    const b = s;
    const q = quality === 'throat' || quality === 'handle' ? 'frame' : quality;
    if (q === 'frame') {
      // harsh clack: bright crack plus inharmonic frame partials
      this._noise(t, 'highpass', 2400, 0.7, 0.75 * loud, 0.0008, 0.014, out);
      this._noise(t, 'bandpass', 900, 1.2, 0.35 * loud, 0.001, 0.03, out);
      const f = rand(0.94, 1.06) * (quality === 'handle' ? 0.7 : 1);
      const parts = [1180, 1745, 2630, 3470, 4710];
      for (let i = 0; i < parts.length; i++) {
        this._tone(t, i % 2 ? 'triangle' : 'sine', parts[i] * f, parts[i] * f * 0.985, 0.04, (0.16 / (1 + i * 0.4)) * loud, 0.001, 0.05 - i * 0.006, out);
      }
      this._tone(t, 'sine', 420, 250, 0.03, 0.35 * loud, 0.001, 0.035, out);
      return;
    }
    if (q === 'strings') {
      // off-centre on the strings: duller, lower, shorter ring
      this._noise(t, 'lowpass', 1000 + 900 * b, 0.7, 0.7 * loud, 0.001, 0.028, out);
      this._tone(t, 'sine', 250 + 30 * b, 150, 0.035, 0.75 * loud, 0.0015, 0.075, out);
      this._tone(t, 'sine', rand(420, 480), rand(400, 420), 0.05, 0.06 * loud, 0.001, 0.05, out);
      return;
    }
    // sweet spot: the clean tennis "pop"
    this._noise(t, 'bandpass', 1500 + 2600 * b, 0.9, 0.85 * loud, 0.0006, 0.017, out);
    this._noise(t, 'highpass', 4200, 0.7, 0.3 * loud * (0.5 + b), 0.0004, 0.006, out);
    this._tone(t, 'sine', 320 + 60 * b, 185, 0.03, 0.8 * loud, 0.0012, 0.06, out);
    const ping = rand(600, 680) + 200 * b;
    this._tone(t, 'sine', ping, ping * 0.99, 0.09, 0.24 * loud, 0.001, 0.1, out);
    this._tone(t, 'sine', ping * 2.71, ping * 2.68, 0.04, 0.06 * loud, 0.0008, 0.04, out);
  }

  // Ball on court. speed: vertical impact speed (m/s).
  bounce({ speed = 5, surface = 'hard', position = null } = {}) {
    const t = this._now();
    if (t < 0 || speed < 0.25) return;
    if (t - this._lastBounce < 0.02) return; // a rolling ball can report many tiny bounces
    this._lastBounce = t;
    const out = this._voice(position);
    const s = clamp(speed / 12, 0.02, 1);
    const loud = 0.12 + 0.88 * Math.pow(s, 0.9);
    if (surface === 'clay') {
      this._tone(t, 'sine', 290 + 40 * s, 165, 0.025, 0.5 * loud, 0.0015, 0.05, out);
      this._noise(t, 'lowpass', 900, 0.8, 0.35 * loud, 0.001, 0.022, out);
      this._noise(t, 'highpass', 3200, 0.6, 0.09 * loud, 0.004, 0.075, out); // grit
    } else if (surface === 'grass') {
      this._tone(t, 'sine', 210 + 30 * s, 120, 0.03, 0.42 * loud, 0.002, 0.05, out);
      this._noise(t, 'lowpass', 520, 0.7, 0.28 * loud, 0.0015, 0.025, out);
    } else {
      // hard court: crisp tok
      this._tone(t, 'sine', 520 + 90 * s, 300, 0.02, 0.55 * loud, 0.001, 0.045, out);
      this._noise(t, 'bandpass', 2300, 1.1, 0.5 * loud, 0.0006, 0.012, out);
      this._tone(t, 'sine', 1150, 1100, 0.02, 0.07 * loud, 0.0008, 0.025, out);
    }
  }

  // Ball on net. kind: 'tape' | 'mesh' | 'post'. speed: ball speed (m/s).
  net({ kind = 'mesh', speed = 15, position = null } = {}) {
    const t = this._now();
    if (t < 0) return;
    if (t - this._lastNet < 0.05) return;
    this._lastNet = t;
    const out = this._voice(position);
    const loud = 0.25 + 0.75 * clamp(speed / 30, 0, 1);
    if (kind === 'tape') {
      this._noise(t, 'bandpass', 760, 1.5, 0.75 * loud, 0.001, 0.05, out);
      this._tone(t, 'triangle', 145, 92, 0.06, 0.5 * loud, 0.001, 0.09, out);
      this._noise(t, 'bandpass', 2500, 3, 0.16 * loud, 0.002, 0.12, out); // cable rattle
    } else if (kind === 'post') {
      const f = rand(860, 920);
      const ratios = [1, 2.76, 5.4, 8.93];
      const decays = [0.9, 0.5, 0.28, 0.16];
      const peaks = [0.3, 0.17, 0.09, 0.05];
      for (let i = 0; i < 4; i++) this._tone(t, 'sine', f * ratios[i], f * ratios[i], 1, peaks[i] * loud, 0.0008, decays[i], out);
      this._noise(t, 'highpass', 3000, 0.7, 0.3 * loud, 0.0005, 0.006, out);
    } else {
      // mesh: soft rustle and a dull push
      this._noise(t, 'bandpass', 2600, 0.6, 0.32 * loud, 0.012, 0.17, out);
      this._noise(t, 'lowpass', 380, 0.7, 0.32 * loud, 0.004, 0.08, out);
    }
  }

  // Footfall / shoe squeak (optional, for the integrator's player steps).
  // intensity 0..1: 1 = hard stop or change of direction.
  step({ surface = 'hard', intensity = 0.5, position = null } = {}) {
    const t = this._now();
    if (t < 0 || t - this._lastStep < 0.08) return;
    this._lastStep = t;
    const out = this._voice(position);
    const k = clamp(intensity, 0, 1);
    if (surface === 'hard' && k > 0.6) {
      const f = rand(2300, 2700);
      this._tone(t, 'sawtooth', f, f * 1.25, 0.07, 0.035 * k, 0.01, 0.07, out); // squeak
    }
    if (surface === 'clay') this._noise(t, 'bandpass', 2400, 0.6, 0.12 * k, 0.01, 0.12 + 0.12 * k, out);
    else this._noise(t, 'lowpass', surface === 'grass' ? 300 : 600, 0.7, 0.12 * k, 0.003, 0.05, out);
  }

  // Small UI tick (menu hover/select). Not spatial.
  click(select = false) {
    const t = this._now();
    if (t < 0) return;
    this._tone(t, 'sine', select ? 1320 : 1760, select ? 880 : 1700, 0.03, select ? 0.18 : 0.08, 0.001, 0.04, this.sfx);
  }

  // ---------------------------------------------------------------- crowd --

  // 'ambient' (start the murmur bed loop) | 'applause' | 'bigApplause' | 'gasp' | 'groan' | 'stop'
  crowd(kind = 'applause') {
    const t = this._now();
    if (t < 0) return;
    if (kind === 'ambient') return this._startAmbient(t);
    if (kind === 'stop') return this._stopAmbient(t);
    this.unhush(t + 0.05); // reactions bring the crowd back up
    if (kind === 'applause' || kind === 'bigApplause') {
      const buf = kind === 'bigApplause' ? this.buffers.bigApplause : this.buffers.applause;
      if (!buf) return; // still rendering (first second after resume)
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rand(0.96, 1.04);
      const g = this.ctx.createGain();
      g.gain.value = 0.75;
      src.connect(g).connect(this.crowdBus);
      src.start(t);
      return;
    }
    if (kind === 'gasp') return this._vocal(t, { f1: [480, 520], f2: [820, 880], pitch: [1, 1.06, 0.92], attack: 0.1, hold: 0.3, length: 1.4, level: 0.5, inhale: true });
    if (kind === 'groan') return this._vocal(t, { f1: [760, 590], f2: [1180, 940], pitch: [1, 0.98, 0.78], attack: 0.22, hold: 0.45, length: 1.9, level: 0.45, inhale: false });
  }

  // Duck the crowd before a serve. It comes back with the next reaction,
  // unhush(), or after `seconds`.
  hush(seconds = 12) {
    const t = this._now();
    if (t < 0) return;
    this.crowdDuck.gain.cancelScheduledValues(t);
    this.crowdDuck.gain.setTargetAtTime(0.22, t, 0.35);
    clearTimeout(this._hushTimer);
    if (!this._offline && seconds > 0) this._hushTimer = setTimeout(() => this.unhush(), seconds * 1000);
  }

  unhush(at) {
    if (!this.ctx) return;
    const t = at ?? this.ctx.currentTime;
    clearTimeout(this._hushTimer);
    this.crowdDuck.gain.cancelScheduledValues(t);
    this.crowdDuck.gain.setTargetAtTime(1, t, 0.15);
  }

  // ---------------------------------------------------------------- voice --

  // Umpire call via speechSynthesis. Keeps at most one call waiting behind
  // the one being spoken (newest wins), so calls never pile up behind play.
  say(text) {
    if (!this.voiceEnabled || !text || this.volume <= 0) return;
    try {
      if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
      this._speech.length = 0;
      this._speech.push(String(text));
      if (!this._speaking) this._speakNext();
    } catch {
      /* never throw from audio */
    }
  }

  _speakNext() {
    const text = this._speech.shift();
    if (!text || !this.voiceEnabled) {
      this._speaking = false;
      return;
    }
    this._speaking = true;
    try {
      const u = new SpeechSynthesisUtterance(text);
      const voice = this._pickVoice();
      if (voice) u.voice = voice;
      u.lang = voice ? voice.lang : 'en-GB';
      u.rate = 1.0;
      u.pitch = 0.9;
      u.volume = clamp(this.volume * 1.1, 0, 1);
      let done = false;
      let timer = null;
      const next = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this._speakNext();
      };
      u.onend = next;
      u.onerror = next;
      timer = setTimeout(next, 1200 + text.length * 110); // some engines never fire onend
      speechSynthesis.speak(u);
    } catch {
      this._speaking = false;
    }
  }

  _pickVoice() {
    if (this._speechVoice) return this._speechVoice;
    try {
      const list = speechSynthesis.getVoices() || [];
      const v = list.find((x) => /en[-_]GB/i.test(x.lang)) || list.find((x) => /^en/i.test(x.lang)) || null;
      if (v) this._speechVoice = v;
      return v;
    } catch {
      return null;
    }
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

    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    this.master.connect(limiter).connect(c.destination);

    // levels (measured offline, volume 1): own sweet hit peaks at about -9 dBFS
    // (35 m/s) to -6 (55 m/s serve), the same hit at 24 m about -23, bounces at
    // 6 m about -19, applause about -8 (RMS -33), murmur bed about -23 (RMS -39)
    this.sfx = c.createGain();
    this.sfx.gain.value = 2.2;
    this.sfx.connect(this.master);
    this.crowdDuck = c.createGain();
    this.crowdDuck.connect(this.master);
    this.crowdBus = c.createGain();
    this.crowdBus.gain.value = 0.45;
    this.crowdBus.connect(this.crowdDuck);

    this.voices = [];
    for (let i = 0; i < VOICES; i++) {
      const p = c.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = REF_DISTANCE;
      p.rolloffFactor = ROLLOFF;
      p.maxDistance = 80;
      p.connect(this.sfx);
      this.voices.push(p);
    }

    this.buffers = { noise: makeNoise(c, 2), murmur: null, applause: null, bigApplause: null };
    // The crowd buffers take a few hundred ms of JS to render. Offline (tests)
    // do it now; live, one buffer per task so session start doesn't freeze.
    const jobs = [
      ['murmur', () => makeMurmur(c, 8)],
      ['applause', () => makeApplause(c, 3.2, 150, false)],
      ['bigApplause', () => makeApplause(c, 5, 330, true)],
    ];
    if (this._offline) for (const [k, fn] of jobs) this.buffers[k] = fn();
    else {
      const next = () => {
        const job = jobs.shift();
        if (!job) return;
        try {
          this.buffers[job[0]] = job[1]();
        } catch {
          /* leave it null: that reaction stays silent */
        }
        if (job[0] === 'murmur' && this._wantAmbient) this._startAmbient(this.ctx.currentTime);
        setTimeout(next, 30);
      };
      setTimeout(next, 30);
    }
  }

  // Input node for a one-shot at `position` (null -> not spatial).
  _voice(position) {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return this.sfx;
    const p = this.voices[this._voiceIdx];
    this._voiceIdx = (this._voiceIdx + 1) % VOICES;
    if (p.positionX) {
      p.positionX.value = position.x;
      p.positionY.value = position.y;
      p.positionZ.value = position.z;
    } else p.setPosition(position.x, position.y, position.z);
    return p;
  }

  // filtered white-noise burst with an attack / exponential-decay envelope
  _noise(t, type, freq, Q, peak, attack, decay, out) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.buffers.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = Q;
    const g = c.createGain();
    envelope(g.gain, t, peak, attack, decay);
    src.connect(f).connect(g).connect(out);
    const dur = attack + decay + 0.03;
    src.start(t, Math.random() * (this.buffers.noise.duration - dur - 0.01), dur);
  }

  // oscillator with an exponential pitch glide f0 -> f1 over `glide` seconds
  _tone(t, type, f0, f1, glide, peak, attack, decay, out) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + Math.max(0.005, glide));
    const g = c.createGain();
    envelope(g.gain, t, peak, attack, decay);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + attack + decay + 0.03);
  }

  _startAmbient(t) {
    this._wantAmbient = true;
    if (this._ambient || !this.buffers.murmur) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.murmur;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t + 2);
    src.connect(g).connect(this.crowdBus);
    src.start(t, Math.random() * 4);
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

  // Crowd vowel ('ooh' / 'aww'): a dozen detuned voices through two formants.
  _vocal(t, { f1, f2, pitch, attack, hold, length, level, inhale }) {
    const c = this.ctx;
    const pre = c.createGain();
    pre.gain.value = 0.09;
    const bp1 = c.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.Q.value = 5;
    bp1.frequency.setValueAtTime(f1[0], t);
    bp1.frequency.linearRampToValueAtTime(f1[1], t + length);
    const bp2 = c.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.Q.value = 6;
    bp2.frequency.setValueAtTime(f2[0], t);
    bp2.frequency.linearRampToValueAtTime(f2[1], t + length);
    const env = c.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + attack);
    env.gain.linearRampToValueAtTime(level * 0.8, t + attack + hold);
    env.gain.exponentialRampToValueAtTime(0.003, t + length);
    pre.connect(bp1).connect(env);
    pre.connect(bp2).connect(env);
    env.connect(this.crowdBus);
    for (let i = 0; i < 12; i++) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      const f = i < 7 ? rand(110, 165) : rand(190, 290); // men and women
      const st = t + rand(0, 0.12); // people react at slightly different moments
      o.frequency.setValueAtTime(f * pitch[0], t);
      o.frequency.linearRampToValueAtTime(f * pitch[1], st + attack + 0.15);
      o.frequency.linearRampToValueAtTime(f * pitch[2], t + length);
      o.connect(pre);
      o.start(st);
      o.stop(t + length + 0.05);
    }
    // breath: an inhaled 'hh' for the gasp, a sigh under the groan
    this._noise(t, 'bandpass', inhale ? 1800 : 900, 0.7, inhale ? 0.22 : 0.12, inhale ? 0.03 : 0.15, inhale ? 0.35 : 0.9, this.crowdBus);
  }
}

// ---------------------------------------------------------------- helpers --

function envelope(param, t, peak, attack, decay) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function makeNoise(c, seconds) {
  const n = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

// RBJ biquad (band-pass, constant peak gain) run over a Float32Array in place.
function biquadBP(data, from, to, sr, freq, Q) {
  const w = (TAU * freq) / sr;
  const alpha = Math.sin(w) / (2 * Q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = from; i < to; i++) {
    const x = data[i];
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
}

function normalise(buf, peak) {
  let m = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  }
  if (m <= 0) return;
  const k = peak / m;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
}

// A slowly wandering value in [0, 1]: smoothed random steps at `rate` Hz.
function wander(n, sr, rate) {
  const out = new Float32Array(n);
  const step = Math.max(1, Math.floor(sr / rate));
  let a = Math.random();
  let b = Math.random();
  for (let i = 0; i < n; i++) {
    const k = (i % step) / step;
    if (i % step === 0) {
      a = b;
      b = Math.random();
    }
    out[i] = a + (b - a) * k * k * (3 - 2 * k); // smoothstep
  }
  return out;
}

// Crowd murmur bed: speech-band noise shaped by many 'talkers' (syllable-rate
// amplitude wobble) and slow swells, looped seamlessly with a crossfade.
function makeMurmur(c, seconds) {
  const sr = c.sampleRate;
  const n = Math.floor(sr * seconds);
  const fade = Math.floor(sr * 0.6);
  const buf = c.createBuffer(2, n, sr);
  {
    const ch = 0;
    const raw = new Float32Array(n + fade);
    const total = raw.length;
    const talkers = 6;
    const env = new Float32Array(total);
    for (let k = 0; k < talkers; k++) {
      const w = wander(total, sr, rand(3, 5.5));
      for (let i = 0; i < total; i++) env[i] += w[i] * w[i];
    }
    const swell = wander(total, sr, 0.25);
    for (let i = 0; i < total; i++) raw[i] = (Math.random() * 2 - 1) * (env[i] / talkers) * (0.6 + 0.4 * swell[i]);
    // two vowel-ish formants plus a low body, summed
    const a = raw.slice();
    const b = raw.slice();
    const lo = raw.slice();
    biquadBP(a, 0, total, sr, 520, 1.6);
    biquadBP(b, 0, total, sr, 1350, 2.2);
    biquadBP(lo, 0, total, sr, 260, 1.0);
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) {
      let v = a[i] + 0.55 * b[i] + 0.7 * lo[i];
      if (i < fade) {
        const k = i / fade; // crossfade the tail into the head for a seamless loop
        const tail = a[n + i] + 0.55 * b[n + i] + 0.7 * lo[n + i];
        v = v * Math.sqrt(k) + tail * Math.sqrt(1 - k);
      }
      d[i] = v;
    }
  }
  // right channel: the same loop rotated by half its length (decorrelated, half the cost)
  const l = buf.getChannelData(0);
  const r = buf.getChannelData(1);
  const half = n >> 1;
  for (let i = 0; i < n; i++) r[i] = l[(i + half) % n];
  normalise(buf, 0.5);
  return buf;
}

// Applause: many short band-passed noise claps scattered in time and across
// the stereo field, with a density envelope that swells and dies away.
// `big` adds a cheering roar under the claps.
function makeApplause(c, seconds, peakRate, big) {
  const sr = c.sampleRate;
  const n = Math.floor(sr * seconds);
  const buf = c.createBuffer(2, n, sr);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  const rise = big ? 0.45 : 0.3;
  const density = (t) => {
    if (t < rise) return Math.pow(t / rise, 1.5);
    const k = (t - rise) / (seconds - rise);
    return Math.exp(-3.2 * k * k) * (1 - k * 0.15);
  };
  const clap = new Float32Array(Math.floor(sr * 0.012));
  // claps form a Poisson process with rate peakRate * density(t), drawn by
  // thinning: propose at the peak rate, keep each with probability density(t)
  let t = 0;
  for (;;) {
    t += -Math.log(1 - Math.random()) / peakRate;
    if (t >= seconds) break;
    if (Math.random() > density(t)) continue;
    const len = Math.floor(sr * rand(0.004, 0.011));
    const tau = sr * rand(0.0012, 0.0028);
    for (let i = 0; i < len; i++) {
      const env = i < 20 ? i / 20 : Math.exp(-(i - 20) / tau);
      clap[i] = (Math.random() * 2 - 1) * env;
    }
    biquadBP(clap, 0, len, sr, rand(800, 2600), rand(1.5, 3.5));
    const gain = rand(0.25, 1) * (0.6 + 0.4 * density(t));
    const pan = Math.random();
    const gl = Math.cos(pan * Math.PI * 0.5) * gain;
    const gr = Math.sin(pan * Math.PI * 0.5) * gain;
    const start = Math.floor(t * sr);
    for (let i = 0; i < len && start + i < n; i++) {
      L[start + i] += clap[i] * gl;
      R[start + i] += clap[i] * gr;
    }
  }
  if (big) {
    // cheering: speech-band noise with a fast swell, formant-coloured
    for (const d of [L, R]) {
      const roar = new Float32Array(n);
      for (let i = 0; i < n; i++) roar[i] = (Math.random() * 2 - 1) * density(i / sr);
      const v = roar.slice();
      biquadBP(roar, 0, n, sr, 700, 1.2);
      biquadBP(v, 0, n, sr, 1900, 2.5);
      const wob = wander(n, sr, 6);
      for (let i = 0; i < n; i++) d[i] += (roar[i] * 1.6 + v[i] * 0.6) * (0.75 + 0.25 * wob[i]);
    }
  }
  normalise(buf, 0.85);
  return buf;
}
