// Offline synthesis of every TennisVR sound into plain Float32Arrays.
//
// Nothing here touches WebAudio: each function takes a seeded random source
// and returns PCM at SR (48 kHz), so the same seed always gives the same
// samples (tests check this) and the work can run in idle time before any
// AudioContext exists. GameAudio copies the results into AudioBuffers; at
// play time an event is a buffer source or two, never a graph of oscillators.
//
// The long jobs (applause, murmur, crowd vowels, the room) are generator
// functions that yield every few milliseconds of work, so a scheduler can
// spread them over idle slices; runSync() drives one to completion.
//
// How each sound is built is described in docs/dev/reports/audio.md.

export const SR = 48000;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ------------------------------------------------------------------ random --

// mulberry32: small, fast, seedable.
export function makeRng(seed = 1) {
  let a = seed >>> 0 || 1;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + r() * (hi - lo);
  r.log = (lo, hi) => lo * Math.pow(hi / lo, r()); // log-uniform
  r.sym = () => r() * 2 - 1;
  r.gauss = () => {
    let u = 0;
    while (u === 0) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * r());
  };
  r.int = (n) => Math.floor(r() * n);
  return r;
}

// Run a generator job to completion; returns its value.
export function runSync(gen) {
  let s = gen.next();
  while (!s.done) s = gen.next();
  return s.value;
}

// ------------------------------------------------------------------ filters --

// RBJ cookbook biquad run in place over data[from, to). type: lowpass |
// highpass | bandpass (0 dB peak) | peaking | highshelf | lowshelf.
export function biquad(data, type, freq, Q, gainDb = 0, from = 0, to = data.length, sr = SR) {
  const w = (TAU * clamp(freq, 10, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const alpha = sw / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') {
    b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === 'bandpass') {
    b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === 'peaking') {
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else {
    const sq = 2 * Math.sqrt(A) * alpha;
    if (type === 'highshelf') {
      b0 = A * (A + 1 + (A - 1) * cw + sq); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - sq);
      a0 = A + 1 - (A - 1) * cw + sq; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - sq;
    } else {
      b0 = A * (A + 1 - (A - 1) * cw + sq); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - sq);
      a0 = A + 1 + (A - 1) * cw + sq; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - sq;
    }
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = from; i < to; i++) {
    const x = data[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    data[i] = y;
  }
  return data;
}

// Noise-excited mode: adds a decaying resonance at `freq` (time constant
// `tau` s) driven by `exc` into `out`, scaled so its peak is about `amp`.
function addMode(out, exc, freq, tau, amp, offset = 0) {
  const r = Math.exp(-1 / (tau * SR));
  const w = (TAU * freq) / SR;
  const a1 = -2 * r * Math.cos(w);
  const a2 = r * r;
  const g = amp * (1 - r) * 2.2; // ~unit peak for a short burst
  let y1 = 0, y2 = 0;
  const n = out.length;
  for (let i = offset; i < n; i++) {
    const x = i - offset < exc.length ? exc[i - offset] : 0;
    const y = g * x - a1 * y1 - a2 * y2;
    y2 = y1; y1 = y;
    out[i] += y;
    if (i - offset > exc.length && Math.abs(y) < 1e-6 && Math.abs(y2) < 1e-6) break;
  }
}

// A struck metal partial: exponentially decaying sine of peak `amp`.
function addRing(out, freq, tau, amp, phase = 0) {
  const w = (TAU * freq) / SR;
  const c2 = 2 * Math.cos(w);
  let y1 = Math.sin(phase - w);
  let y2 = Math.sin(phase - 2 * w);
  const k = Math.exp(-1 / (tau * SR));
  let e = amp;
  const na = Math.round(0.0005 * SR);
  for (let i = 0; i < out.length && e > 1e-5; i++) {
    const y = c2 * y1 - y2;
    y2 = y1;
    y1 = y;
    out[i] += y * e * (i < na ? i / na : 1);
    e *= k;
  }
}

// White noise with an attack (raised cosine) then exponential decay envelope.
function burst(rng, n, attack, tau, amp = 1) {
  const out = new Float32Array(n);
  const na = Math.max(1, Math.round(attack * SR));
  const k = 1 / (tau * SR);
  for (let i = 0; i < n; i++) {
    const e = i < na ? 0.5 - 0.5 * Math.cos((Math.PI * i) / na) : Math.exp(-(i - na) * k);
    out[i] = rng.sym() * e * amp;
  }
  return out;
}

function mixInto(out, src, gain = 1, offset = 0) {
  const n = Math.min(src.length, out.length - offset);
  for (let i = 0; i < n; i++) out[offset + i] += src[i] * gain;
  return out;
}

function peakOf(...chans) {
  let m = 0;
  for (const d of chans) for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; }
  return m;
}

function rmsOf(...chans) {
  let s = 0, n = 0;
  for (const d of chans) { for (let i = 0; i < d.length; i++) s += d[i] * d[i]; n += d.length; }
  return Math.sqrt(s / Math.max(1, n));
}

function scale(chans, k) {
  for (const d of chans) for (let i = 0; i < d.length; i++) d[i] *= k;
}

// Normalise to a peak; returns the channels.
function normPeak(chans, peak) {
  const m = peakOf(...chans);
  if (m > 0) scale(chans, peak / m);
  return chans;
}

// Short fade at the end so a buffer never stops on a step.
function tailFade(d, ms = 4) {
  const n = Math.min(d.length, Math.round((ms / 1000) * SR));
  for (let i = 0; i < n; i++) d[d.length - 1 - i] *= i / n;
  return d;
}

// Remove DC (one-pole high-pass at ~20 Hz).
function dcBlock(d) {
  const r = 1 - (TAU * 20) / SR;
  let x1 = 0, y1 = 0;
  for (let i = 0; i < d.length; i++) {
    const y = d[i] - x1 + r * y1;
    x1 = d[i]; y1 = y; d[i] = y;
  }
  return d;
}

// A decaying, slightly pitch-gliding "body" partial excited by a smooth
// pulse (not a pure sine: amplitude jitter and a noise-fed onset).
function addBody(out, rng, f0, f1, glide, tau, amp, attack = 0.0015) {
  const n = out.length;
  const na = Math.max(1, Math.round(attack * SR));
  let ph = rng() * 0.3;
  let jit = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = f1 + (f0 - f1) * Math.exp(-t / glide);
    ph += (TAU * f) / SR;
    jit = 0.995 * jit + 0.005 * rng.sym() * 6;
    const e = (i < na ? 0.5 - 0.5 * Math.cos((Math.PI * i) / na) : Math.exp(-(i - na) / (tau * SR))) * (1 + 0.25 * jit);
    if (e < 1e-5 && i > na) break;
    out[i] += Math.sin(ph) * e * amp;
  }
}

// ------------------------------------------------------------ racket hits --

// (9 of 10 pass) A hit or a bounce is a click of a few ms: at a peak the limiter allows, 17 dB under it on average, so
// it stayed quiet however loud it was set. A soft saturation of the finished sound (not of the mix: nothing pumps)
// brings its body up ~6 dB under the same peak; the attack stays.
const DENSE = 3.1;
function dense(x) {
  const pk = Math.max(1e-6, peakOf(x));
  const t = Math.tanh(DENSE);
  for (let i = 0; i < x.length; i++) x[i] = (pk * Math.tanh((DENSE * x[i]) / pk)) / t;
}

// One racket-on-ball impact, mono.
//   quality: 'sweet' | 'strings' | 'frame'
//   energy: 0..1 (impact speed tier: 0 = a block / soft feed, 1 = a big serve)
//   serve: sharper attack and more crack
// Layers: the string-bed "pock" (a noise burst through a wide 1-4 kHz band
// plus a few noise-excited ball/string modes that give it its pitchless
// "tok"), a felt crack on hard contact, and a lower body (ball compression
// and frame) with a short string-bed ring on clean hits.
export function synthHit(rng, { quality = 'sweet', energy = 0.6, serve = false } = {}) {
  const n = Math.round((quality === 'frame' ? 0.24 : 0.16) * SR); // (polish pass 2: the frame's ring needs the room)
  const out = new Float32Array(n);
  const e = clamp(energy, 0, 1);
  const j = () => 1 + 0.05 * rng.sym(); // per-variant spread
  if (quality === 'frame') {
    // the clack: a hard, very short contact on the frame, inharmonic frame
    // modes that ring for 20-40 ms, little string pop, a dull thud
    const exc = burst(rng, Math.round(0.006 * SR), 0.0003, 0.0011);
    const fm = 760 * j();
    const modes = [1, 1.63, 2.71, 4.1];
    const mamp = [0.28, 0.34, 0.26, 0.14];
    for (let i = 0; i < modes.length; i++) addMode(out, exc, fm * modes[i] * j(), (0.028 - i * 0.004) * j(), mamp[i] * (0.7 + 0.3 * e));
    const b = burst(rng, Math.round(0.05 * SR), 0.0004, 0.004 + 0.002 * rng());
    biquad(b, 'bandpass', 1700 * j(), 0.9);
    mixInto(out, b, 0.9);
    const lo = burst(rng, Math.round(0.04 * SR), 0.0012, 0.006);
    biquad(lo, 'lowpass', 700, 0.7);
    mixInto(out, lo, 0.3);
    addBody(out, rng, 240 * j(), 170, 0.01, 0.012, 0.04);
    dense(out); // (before its ring, which has to die fast)
    // (polish pass 2) the dull clank's short ring: the frame's lowest bending
    // modes, inharmonic, 25-40 ms, well under the clack (a frame hit reads
    // at once as "not the strings", never as a bell)
    const rf = 610 * j();
    const RR = [1, 1.71, 2.62];
    for (let i = 0; i < RR.length; i++) addRing(out, rf * RR[i] * (1 + 0.01 * rng.sym()), (0.04 - 0.008 * i) * j(), (0.055 - 0.015 * i) * (0.6 + 0.4 * e), rng.range(0, 6.28));
  } else {
    const strings = quality === 'strings';
    const att = serve ? 0.0005 : strings ? 0.0018 - 0.0006 * e : 0.0012 - 0.0005 * e;
    const tau = (strings ? 0.0062 : 0.0075 + 0.002 * e) * j(); // the pop's decay
    // broadband pop, 1-4 kHz
    const pop = burst(rng, Math.round(0.09 * SR), att, tau);
    const centre = (strings ? 1300 : 1900 + 700 * e) * j();
    const pb = pop.slice();
    biquad(pb, 'bandpass', centre, strings ? 0.9 : 0.75);
    biquad(pb, 'lowpass', strings ? 3200 : 5200 + 2500 * e, 0.7);
    mixInto(out, pb, 1.0);
    // ball / string-bed modes: give the pop its "tok" without a pitch
    const exc = burst(rng, Math.round(0.012 * SR), att, 0.0018);
    const fm = (strings ? 980 : 1180 + 160 * e) * j();
    const ratios = [1, 1.52, 2.17, 2.94];
    for (let i = 0; i < ratios.length; i++) {
      const amp = (strings ? 0.32 : 0.42) / (1 + i * 0.6);
      addMode(out, exc, fm * ratios[i] * j(), (0.0105 - i * 0.0018) * j(), amp);
    }
    // felt crack on hard contact
    if (!strings && (e > 0.35 || serve)) {
      const c = burst(rng, Math.round(0.01 * SR), 0.0002, 0.0007);
      biquad(c, 'highpass', 3400, 0.7);
      mixInto(out, c, (serve ? 0.7 : 0.45) * (e - 0.2));
    }
    // body: ball compression and frame
    addBody(out, rng, (strings ? 300 : 270 + 40 * e) * j(), strings ? 175 : 200, 0.012, strings ? 0.014 : 0.011, strings ? 0.035 : 0.075, 0.002);
    // string-bed ring (damped by the ball; lower and buzzier off-centre)
    const ring = (strings ? 450 : 560 + 60 * e) * j();
    addBody(out, rng, ring, ring * 0.985, 0.03, strings ? 0.012 : 0.02, strings ? 0.03 : 0.035, 0.001);
    if (strings) addBody(out, rng, ring * 1.07, ring * 1.06, 0.03, 0.01, 0.015, 0.001);
  }
  if (quality !== 'frame') dense(out);
  dcBlock(out);
  tailFade(out, 8);
  return normPeak([out], 0.9)[0];
}

// The brushed contact of a topspin or slice: the strings slide across the
// felt for a few ms before the pop, a longer, hissier attack. Played under
// the pop and slightly ahead of it.
export function synthBrush(rng) {
  const n = Math.round(0.08 * SR);
  const out = new Float32Array(n);
  const na = Math.round(rng.range(0.008, 0.013) * SR);
  const hold = Math.round(0.004 * SR);
  const tau = rng.range(0.008, 0.013) * SR;
  for (let i = 0; i < n; i++) {
    const env = i < na ? Math.pow(i / na, 1.6) : i < na + hold ? 1 : Math.exp(-(i - na - hold) / tau);
    // granular: felt fibres catching on the strings
    const grit = rng() < 0.08 ? rng.sym() * 2.2 : 0;
    out[i] = (rng.sym() + grit) * env;
  }
  biquad(out, 'highpass', 1800, 0.7);
  biquad(out, 'bandpass', rng.range(3600, 4800), 0.6);
  tailFade(out, 6);
  return normPeak([out], 0.9)[0];
}

// ---------------------------------------------------------------- bounces --

// Ball on court, mono. surface: hard | clay | grass; energy 0..1 (vertical
// impact speed tier).
export function synthBounce(rng, { surface = 'hard', energy = 0.5 } = {}) {
  const n = Math.round(0.12 * SR);
  const out = new Float32Array(n);
  const e = clamp(energy, 0, 1);
  const j = () => 1 + 0.06 * rng.sym();
  if (surface === 'clay') {
    // soft "puff": slower attack, low-mid band, a little crushed-brick grit
    const b = burst(rng, Math.round(0.06 * SR), 0.0022 - 0.0008 * e, 0.0068 * j());
    biquad(b, 'bandpass', (650 + 250 * e) * j(), 0.8);
    biquad(b, 'lowpass', 2400, 0.7);
    mixInto(out, b, 1);
    addBody(out, rng, 170 * j(), 120, 0.01, 0.01, 0.12, 0.0025);
    const grit = new Float32Array(Math.round(0.035 * SR));
    for (let i = 0; i < grit.length; i++) grit[i] = rng() < 0.05 ? rng.sym() * Math.exp(-i / (0.009 * SR)) : 0;
    biquad(grit, 'highpass', 2600, 0.7);
    mixInto(out, grit, 0.12 + 0.12 * e, Math.round(0.001 * SR));
  } else if (surface === 'grass') {
    // muffled, low "thup": the turf and soil soak up the highs
    const b = burst(rng, Math.round(0.06 * SR), 0.0028 - 0.001 * e, 0.0062 * j());
    biquad(b, 'lowpass', (800 + 400 * e) * j(), 0.8);
    mixInto(out, b, 1.1);
    addBody(out, rng, 150 * j(), 105, 0.012, 0.0095, 0.07, 0.003);
    const swish = burst(rng, Math.round(0.04 * SR), 0.004, 0.008);
    biquad(swish, 'bandpass', 3000, 0.8);
    mixInto(out, swish, 0.05);
  } else {
    // hard court: sharp, bright "pok" off the acrylic
    const b = burst(rng, Math.round(0.06 * SR), 0.0009 - 0.0004 * e, (0.0052 + 0.0015 * e) * j());
    biquad(b, 'bandpass', (1300 + 500 * e) * j(), 0.8);
    biquad(b, 'lowpass', 4500, 0.7);
    mixInto(out, b, 1);
    const exc = burst(rng, Math.round(0.01 * SR), 0.0006, 0.0015);
    addMode(out, exc, 1080 * j(), 0.008, 0.35);
    addMode(out, exc, 1720 * j(), 0.006, 0.2);
    addBody(out, rng, 230 * j(), 170, 0.008, 0.008, 0.07, 0.0012);
    if (e > 0.5) {
      const c = burst(rng, Math.round(0.006 * SR), 0.0002, 0.0006);
      biquad(c, 'highpass', 3500, 0.7);
      mixInto(out, c, 0.2 * (e - 0.4));
    }
  }
  dense(out);
  dcBlock(out);
  tailFade(out, 8);
  return normPeak([out], 0.9)[0];
}

// The slide of a fast, flat ball on clay: grit and a hiss as it skids, mono.
export function synthSlide(rng) {
  const n = Math.round(0.3 * SR);
  const out = new Float32Array(n);
  const len = rng.range(0.17, 0.26) * SR;
  for (let i = 0; i < n; i++) {
    const k = i / len;
    const env = k < 0.05 ? k / 0.05 : Math.max(0, 1 - k) * Math.exp(-1.8 * k);
    const crackle = rng() < 0.12 ? rng.sym() * 1.8 : 0;
    out[i] = (rng.sym() * 0.35 + crackle) * env;
  }
  const hi = out.slice();
  biquad(hi, 'bandpass', rng.range(3000, 4200), 0.7);
  biquad(out, 'bandpass', 900, 0.7);
  for (let i = 0; i < n; i++) out[i] = out[i] * 0.5 + hi[i];
  tailFade(out, 10);
  return normPeak([out], 0.9)[0];
}

// ----------------------------------------------------------- net and wall --

// kind: 'tape' (the cord tick: tensioned cable and tape, then the net
// shaking) | 'mesh' (a dull thwack into the netting and its rustle) |
// 'post' (metal ring).
export function synthNet(rng, kind = 'mesh') {
  const j = () => 1 + 0.06 * rng.sym();
  if (kind === 'post') {
    const n = Math.round(1.4 * SR);
    const out = new Float32Array(n);
    const exc = burst(rng, Math.round(0.004 * SR), 0.0002, 0.0006);
    const f = 870 * j();
    const ratios = [1, 2.76, 5.4, 8.93];
    const taus = [0.32, 0.18, 0.1, 0.06];
    const amps = [0.6, 0.35, 0.2, 0.1];
    for (let i = 0; i < 4; i++) addRing(out, f * ratios[i] * (1 + 0.01 * rng.sym()), taus[i], amps[i], rng.range(0, 6.28));
    const c = burst(rng, Math.round(0.01 * SR), 0.0002, 0.0012);
    biquad(c, 'highpass', 2500, 0.7);
    mixInto(out, c, 0.6);
    dcBlock(out);
    tailFade(out, 30);
    return normPeak([out], 0.9)[0];
  }
  const n = Math.round(0.42 * SR);
  const out = new Float32Array(n);
  if (kind === 'tape') {
    const t = burst(rng, Math.round(0.02 * SR), 0.0003, 0.0016);
    biquad(t, 'bandpass', 2600 * j(), 0.9);
    mixInto(out, t, 1);
    const exc = burst(rng, Math.round(0.006 * SR), 0.0004, 0.001);
    addMode(out, exc, 1350 * j(), 0.012, 0.3); // tensioned cable
    addMode(out, exc, 2210 * j(), 0.008, 0.15);
    addBody(out, rng, 300 * j(), 220, 0.01, 0.009, 0.1, 0.001);
  } else {
    const t = burst(rng, Math.round(0.08 * SR), 0.003, 0.012 * j());
    biquad(t, 'bandpass', 600 * j(), 0.6);
    mixInto(out, t, 1);
    addBody(out, rng, 140 * j(), 100, 0.02, 0.022, 0.15, 0.003);
  }
  // the net swinging: cord rubbing on cord, sparse and decaying
  const rust = new Float32Array(n);
  const len = (kind === 'tape' ? 0.22 : 0.3) * SR;
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-i / (len * 0.35)) * (i < 0.01 * SR ? i / (0.01 * SR) : 1);
    rust[i] = (rng() < 0.06 ? rng.sym() : rng.sym() * 0.15) * env;
  }
  biquad(rust, 'bandpass', kind === 'tape' ? 2000 : 1100, 0.8);
  mixInto(out, rust, kind === 'tape' ? 0.14 : 0.12, Math.round(0.004 * SR));
  dcBlock(out);
  tailFade(out, 20);
  return normPeak([out], 0.9)[0];
}

// The back / side windscreen: a dull thwap into the screen, then the
// chain-link fence behind it jangling.
export function synthWall(rng) {
  const n = Math.round(0.5 * SR);
  const out = new Float32Array(n);
  const t = burst(rng, Math.round(0.08 * SR), 0.0012, 0.011);
  biquad(t, 'bandpass', rng.range(420, 520), 0.7);
  mixInto(out, t, 1);
  addBody(out, rng, 135, 95, 0.02, 0.03, 0.04, 0.003);
  // fence: dozens of tiny metal-on-metal ticks, thinning out
  const exc = new Float32Array(Math.round(0.002 * SR));
  for (let i = 0; i < exc.length; i++) exc[i] = rng.sym() * Math.exp(-i / 20);
  const ticks = 50;
  for (let k = 0; k < ticks; k++) {
    const at = Math.round(SR * (0.004 + 0.32 * Math.pow(rng(), 1.8)));
    const amp = 0.18 * rng.range(0.3, 1) * Math.exp(-at / (0.12 * SR));
    addMode(out, exc, rng.log(2200, 6500), rng.range(0.002, 0.005), amp, at);
  }
  dcBlock(out);
  tailFade(out, 20);
  return normPeak([out], 0.9)[0];
}

// --------------------------------------------------------- feet, UI, cues --

export function synthStep(rng, { surface = 'hard', squeak = false } = {}) {
  const n = Math.round((squeak ? 0.14 : 0.08) * SR);
  const out = new Float32Array(n);
  const b = burst(rng, Math.round(0.06 * SR), 0.002, surface === 'clay' ? 0.02 : 0.008);
  if (surface === 'clay') biquad(b, 'bandpass', 2200, 0.6);
  else biquad(b, 'lowpass', surface === 'grass' ? 320 : 650, 0.7);
  mixInto(out, b, 1);
  if (squeak) {
    // rubber stick-slip: a buzzy, wavering tone (it really is pitched)
    let ph = 0;
    const f0 = rng.range(2100, 2700);
    for (let i = 0; i < n; i++) {
      const k = i / n;
      const f = f0 * (1 + 0.22 * k) * (1 + 0.02 * Math.sin(i * 0.004));
      ph += (TAU * f) / SR;
      const env = Math.sin(Math.PI * k) * 0.35;
      out[i] += (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * rng.sym()) * env;
    }
  }
  dcBlock(out);
  tailFade(out, 6);
  return normPeak([out], 0.9)[0];
}

export function synthClick(rng, select = false) {
  const n = Math.round(0.05 * SR);
  const out = new Float32Array(n);
  const c = burst(rng, Math.round(0.006 * SR), 0.0002, 0.0007);
  biquad(c, 'highpass', 2500, 0.7);
  mixInto(out, c, 0.8);
  const exc = burst(rng, Math.round(0.002 * SR), 0.0002, 0.0004);
  addMode(out, exc, select ? 1250 : 2300, select ? 0.012 : 0.006, 0.6);
  tailFade(out, 4);
  return normPeak([out], 0.9)[0];
}

// The umpire's microphone keyed on: a little switch click, a low thump of
// the PA, a breath of PA hiss.
export function synthMicClick(rng) {
  const n = Math.round(0.32 * SR);
  const out = new Float32Array(n);
  const c = burst(rng, Math.round(0.006 * SR), 0.0002, 0.0005);
  biquad(c, 'highpass', 2000, 0.7);
  mixInto(out, c, 0.7);
  addBody(out, rng, 95, 70, 0.02, 0.022, 0.7, 0.002);
  const hiss = burst(rng, n, 0.01, 0.12, 0.05);
  biquad(hiss, 'bandpass', 3000, 0.5);
  mixInto(out, hiss, 1);
  dcBlock(out);
  tailFade(out, 30);
  return normPeak([out], 0.9)[0];
}

// The PA under a call (closing pass): the stadium system keying up, a soft
// low pop (the speaker cone, 60 -> 48 Hz), a muted click, then a faint band-
// limited air that decays over ~0.45 s (the hall's PA hiss). 0.6 s. The
// venue's convolution tail comes from the room send (audio.js the PA bus).
export function synthPA(rng) {
  const n = Math.round(0.6 * SR);
  const out = new Float32Array(n);
  addBody(out, rng, 60, 48, 0.03, 0.045, 0.9, 0.004);
  const c = burst(rng, Math.round(0.01 * SR), 0.0008, 0.0018);
  biquad(c, 'bandpass', 1500, 0.8);
  mixInto(out, c, 0.35);
  const air = burst(rng, n, 0.02, 0.16, 0.06);
  biquad(air, 'bandpass', 1800, 0.45);
  biquad(air, 'lowpass', 4200, 0.7);
  mixInto(out, air, 1);
  dcBlock(out);
  tailFade(out, 40);
  return normPeak([out], 0.8)[0];
}

// A struck-bell PA chime. notes: frequencies (Hz), gap: seconds between.
export function synthChime(rng, notes = [784, 659.3], gap = 0.34) {
  const n = Math.round((gap * (notes.length - 1) + 1.6) * SR);
  const out = new Float32Array(n);
  const partials = [1, 2.0, 2.76, 5.4];
  const amps = [1, 0.18, 0.12, 0.04];
  const taus = [0.55, 0.35, 0.22, 0.09];
  for (let k = 0; k < notes.length; k++) {
    const at = Math.round(k * gap * SR);
    for (let p = 0; p < partials.length; p++) {
      const f = notes[k] * partials[p] * (1 + 0.0015 * rng.sym());
      const na = Math.round(0.004 * SR);
      // recursive sine and decay: no per-sample sin / exp
      const c2 = 2 * Math.cos((TAU * f) / SR);
      let y1 = 0;
      let y2 = -Math.sin((TAU * f) / SR);
      const dk = Math.exp(-1 / (taus[p] * SR));
      let env = amps[p];
      for (let i = 0; i + at < n; i++) {
        const y = c2 * y1 - y2;
        y2 = y1;
        y1 = y;
        if (i >= na) env *= dk;
        if (env < 1e-5) break;
        out[at + i] += y * env * (i < na ? i / na : 1);
      }
    }
  }
  tailFade(out, 40);
  return normPeak([out], 0.9)[0];
}

// The electronic line-calling beep (Cyclops style) for Out / Fault when no
// voice exists; `short` is the net-cord sensor's for a Let.
export function synthBeep(rng, short = false) {
  const n = Math.round((short ? 0.16 : 0.26) * SR);
  const out = new Float32Array(n);
  const f = short ? 1400 : 2350;
  const na = Math.round(0.006 * SR);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / na, (n - i) / na);
    out[i] = (Math.sin((TAU * f * i) / SR) + 0.12 * Math.sin((TAU * 2 * f * i) / SR)) * env;
  }
  return normPeak([out], 0.9)[0];
}

// ------------------------------------------------------------------ crowd --

// Bank of hand-clap grains: a clap is a ~1 ms crack and a few ms of noise
// shaped by the cavity between the palms (one or two broad peaks between
// ~0.6 and ~2.8 kHz: flat palms bright, cupped hands dull).
export function clapGrains(rng, count = 48) {
  const grains = [];
  const n = Math.round(0.014 * SR);
  for (let k = 0; k < count; k++) {
    const g = burst(rng, n, rng.range(0.0002, 0.0006), rng.range(0.0011, 0.003));
    const cupped = rng() < 0.4;
    const f = cupped ? rng.log(550, 1200) : rng.log(1000, 2800);
    const b = g.slice();
    biquad(g, 'bandpass', f, rng.range(0.9, 2.2));
    biquad(b, 'bandpass', f * rng.range(1.7, 2.6), 1.2);
    for (let i = 0; i < n; i++) g[i] += b[i] * (cupped ? 0.25 : 0.45);
    tailFade(g, 2);
    normPeak([g], 1);
    grains.push(g);
  }
  return grains;
}

// One person in the stand clapping into near or far [L, R] (plain function:
// hot loops inside generators do not optimise well).
function clapper(rng, grains, P, near, far, n) {
  const G = grains.length;
  const glen = grains[0].length;
  // seat: most people are far away (area grows with distance)
  const dist = 4 + 56 * Math.sqrt(rng());
  const lvl = (1 / (1 + dist / 9)) * rng.range(0.6, 1.2);
  const pan = clamp(0.5 + 0.42 * rng.sym(), 0, 1);
  const gl = Math.cos(pan * Math.PI * 0.5) * lvl;
  const gr = Math.sin(pan * Math.PI * 0.5) * lvl;
  const g1 = grains[rng.int(G)];
  const g2 = grains[rng.int(G)];
  const rate = rng.range(P.rate[0], P.rate[1]);
  // reaction time: log-normal, a quick majority and a slow tail
  const start = P.react * Math.exp(0.55 * rng.gauss());
  const keep = P.sustain * Math.exp(0.45 * rng.gauss());
  const fade = 0.5 + 0.7 * rng();
  const end = start + keep + fade;
  const out = dist < 14 ? near : far;
  const L = out[0];
  const R = out[1];
  let t = start + rng() / rate;
  let k = 0;
  while (t < end && t < P.seconds) {
    const into = t - start;
    // a person's own swell: first claps softer, slowing and softening at the end
    let a = Math.min(1, 0.55 + 0.25 * k);
    if (into > keep) a *= 1 - (into - keep) / fade;
    a *= rng.range(0.7, 1.15);
    const g = rng() < 0.7 ? g1 : g2;
    const at = Math.round(t * SR);
    const m = Math.min(glen, n - at);
    const al = a * gl;
    const ar = a * gr;
    for (let i = 0; i < m; i++) {
      const v = g[i];
      L[at + i] += v * al;
      R[at + i] += v * ar;
    }
    const slow = into > keep ? 1.18 : 1;
    t += (slow / rate) * (1 + 0.07 * rng.gauss());
    k++;
  }
}

// Applause from a stand: `people` clappers, each with their own hands (a
// grain or two), clapping rate, reaction time, how long they keep going and
// where they sit (level, stereo position, distance treble loss). Their
// starts and stops make the swell and the natural decay; nothing is looped.
// size: 'polite' | 'good' | 'big'. Returns [L, R]. A generator (yields per
// block of clappers).
export function* synthApplause(rng, grains, size = 'good') {
  const P = {
    polite: { seconds: 3.2, people: 70, rate: [3.4, 4.8], react: 0.35, sustain: 1.1, roar: 0, rms: 0.055 },
    good: { seconds: 4.8, people: 330, rate: [3.8, 5.6], react: 0.22, sustain: 1.9, roar: 0.12, rms: 0.12 },
    big: { seconds: 7.5, people: 850, rate: [4.4, 6.6], react: 0.16, sustain: 3.6, roar: 0.32, rms: 0.19 },
  }[size] || null;
  if (!P) throw new Error(`unknown applause size ${size}`);
  const n = Math.round(P.seconds * SR);
  const near = [new Float32Array(n), new Float32Array(n)];
  const far = [new Float32Array(n), new Float32Array(n)];
  for (let p = 0; p < P.people; p++) {
    clapper(rng, grains, P, near, far, n);
    if (p % 25 === 24) yield;
  }
  // distance: the far stands lose their top end
  for (const d of far) {
    biquad(d, 'lowpass', 3400, 0.6);
    biquad(d, 'highpass', 180, 0.7);
    yield;
  }
  const L = near[0], R = near[1];
  mixInto(L, far[0]);
  mixInto(R, far[1]);
  yield;
  // cheering under the claps for a good point / a big moment
  if (P.roar > 0) {
    const roar = yield* synthVocal(rng, { kind: 'cheer', seconds: P.seconds * 0.8, groups: 10 });
    const r0 = rmsOf(L, R) || 1;
    const rr = rmsOf(...roar) || 1;
    const k = (P.roar * r0) / rr;
    mixInto(L, roar[0], k);
    mixInto(R, roar[1], k);
  }
  yield;
  dcBlock(L);
  dcBlock(R);
  yield;
  // level by size (RMS), then a soft ceiling so a rare pile-up of claps
  // never sets the peak
  scale([L, R], P.rms / (rmsOf(L, R) || 1));
  yield;
  softCeil([L, R], 0.7);
  tailFade(L, 80);
  tailFade(R, 80);
  return [L, R];
}

// Soft saturation above `ceil` (tanh knee), in place.
function softCeil(chans, ceil) {
  for (const d of chans) {
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      const a = Math.abs(v);
      if (a > ceil * 0.6) {
        const k = ceil * 0.6;
        const s = k + (ceil - k) * Math.tanh((a - k) / (ceil - k));
        d[i] = v < 0 ? -s : s;
      }
    }
  }
}

// Formant targets (Hz) and bandwidths for the crowd's vowels.
const VOWELS = {
  ooh: { f: [[330, 410], [880, 780], [2350, 2300]], bw: [90, 110, 170], attack: 0.16, peak: 0.42, seconds: 1.7, voiced: 0.3, pitch: [1, 1.12, 0.9], breath: 0.5 },
  gasp: { f: [[760, 680], [1280, 1150], [2500, 2450]], bw: [160, 180, 260], attack: 0.045, peak: 0.12, seconds: 0.95, voiced: 0.08, pitch: [1, 1, 1], breath: 1 },
  groan: { f: [[640, 500], [1050, 880], [2450, 2350]], bw: [100, 120, 180], attack: 0.2, peak: 0.5, seconds: 1.9, voiced: 0.32, pitch: [1, 0.98, 0.8], breath: 0.6 },
  cheer: { f: [[720, 700], [1450, 1300], [2600, 2500]], bw: [140, 170, 240], attack: 0.3, peak: 0.25, seconds: 4, voiced: 0.35, pitch: [1, 1.05, 0.95], breath: 0.7 },
};

// Linear-interpolation upsampler (the callers low-pass afterwards).
function upsample(x, k) {
  const n = x.length * k;
  const out = new Float32Array(n);
  for (let i = 0; i < x.length; i++) {
    const a = x[i];
    const b = i + 1 < x.length ? x[i + 1] : 0;
    for (let q = 0; q < k; q++) out[i * k + q] = a + ((b - a) * q) / k;
  }
  return out;
}

// One period of the voice source (the derivative of a glottal pulse: a
// sharp closing edge), zero mean, at sample rate `sr`.
function glottalPulse(sr) {
  const L = Math.max(4, Math.round(0.0026 * sr));
  const p = new Float32Array(L);
  let m = 0;
  for (let k = 0; k < L; k++) {
    const x = k / L;
    p[k] = x < 0.7 ? Math.sin((Math.PI * x) / 0.7) * 0.4 : -Math.sin((Math.PI * (x - 0.7)) / 0.3);
    m += p[k];
  }
  for (let k = 0; k < L; k++) p[k] -= m / L;
  return p;
}

// One section of the crowd voicing a vowel into [L, R] (plain function for
// speed; see synthVocal).
function vocalGroup(rng, V, kind, dur, sr, src, env, pulse, L, R) {
  const n = L.length;
  const PL = pulse.length;
  const block = 32;
  const delay = Math.min(0.25, 0.04 * Math.exp(0.7 * rng.gauss())) + (kind === 'cheer' ? rng() * 0.4 : 0);
  const fs = rng.range(0.9, 1.14);
  const pan = clamp(0.5 + 0.4 * rng.sym(), 0, 1);
  const lvl = rng.range(0.6, 1);
  const gl = Math.cos(pan * Math.PI * 0.5) * lvl;
  const gr = Math.sin(pan * Math.PI * 0.5) * lvl;
  const att = V.attack * rng.range(0.8, 1.3);
  const pk = V.peak * rng.range(0.85, 1.2);
  const tau = Math.max(0.08, (dur - pk - delay) * 0.32);
  // envelope at block rate
  for (let i = 0; i < n; i += block) {
    const t = i / sr - delay;
    let e = 0;
    if (t > 0) e = t < att ? 0.5 - 0.5 * Math.cos((Math.PI * t) / att) : t < pk ? 1 : Math.exp(-(t - pk) / tau);
    const end = Math.min(n, i + block);
    for (let q = i; q < end; q++) env[q] = e;
  }
  for (let i = 0; i < n; i++) src[i] = rng.sym() * V.breath * env[i];
  // the voice cloud: one pulse per period, jittered
  if (V.voiced > 0) {
    for (let v = 0; v < 12; v++) {
      const f0 = rng() < 0.5 ? rng.range(95, 150) : rng.range(170, 260);
      let t = rng() * (sr / f0);
      const amp = V.voiced * 2.2;
      while (t < n - PL) {
        const i = t | 0;
        const u = i / n;
        const e = env[i];
        if (e > 0.001) for (let k = 0; k < PL; k++) src[i + k] += pulse[k] * e * amp;
        const pm = u < 0.3 ? V.pitch[0] + (V.pitch[1] - V.pitch[0]) * (u / 0.3) : V.pitch[1] + (V.pitch[2] - V.pitch[1]) * ((u - 0.3) / 0.7);
        t += (sr / (f0 * pm)) * (1 + 0.035 * rng.gauss());
      }
    }
  }
  // three formant resonators, coefficients refreshed every block
  const st = [0, 0, 0, 0, 0, 0];
  const co = new Float64Array(9);
  for (let b0 = 0; b0 < n; b0 += block) {
    const u = b0 / n;
    for (let f = 0; f < 3; f++) {
      const F = (V.f[f][0] + (V.f[f][1] - V.f[f][0]) * u) * fs;
      // a crowd's formants are broad: many vocal tracts at once
      const r = Math.exp((-Math.PI * V.bw[f] * 1.6 * fs) / sr);
      co[f * 3] = -2 * r * Math.cos((TAU * F) / sr);
      co[f * 3 + 1] = r * r;
      co[f * 3 + 2] = (1 - r * r) * (f === 0 ? 1 : f === 1 ? 0.95 : 0.55);
    }
    const end = Math.min(n, b0 + block);
    for (let i = b0; i < end; i++) {
      const x = src[i];
      let y = 0;
      for (let f = 0; f < 3; f++) {
        const v = co[f * 3 + 2] * x - co[f * 3] * st[f * 2] - co[f * 3 + 1] * st[f * 2 + 1];
        st[f * 2 + 1] = st[f * 2];
        st[f * 2] = v;
        y += v;
      }
      y += rng.sym() * env[i] * V.breath * 0.035; // a breath floor outside the formants
      L[i] += y * gl;
      R[i] += y * gr;
    }
  }
}

// A crowd vowel ('ooh', 'gasp', 'groan', or the 'cheer' under big applause):
// `groups` sections of the crowd, each a breathy source (noise, plus a cloud
// of twelve voices at random pitches with per-period jitter, so the sum is
// never one pitch) through three time-varying formant resonators, with its
// own reaction time, vocal-tract scale and stereo place. Built at 16 kHz
// (everything sits below 4 kHz) and upsampled. Returns [L, R].
export function* synthVocal(rng, { kind = 'ooh', seconds = 0, groups = 9 } = {}) {
  const V = VOWELS[kind];
  if (!V) throw new Error(`unknown vowel ${kind}`);
  const DS = 3;
  const sr = SR / DS;
  const dur = seconds || V.seconds;
  const n = Math.round(dur * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const src = new Float32Array(n);
  const env = new Float32Array(n);
  const pulse = glottalPulse(sr);
  for (let gi = 0; gi < groups; gi++) {
    vocalGroup(rng, V, kind, dur, sr, src, env, pulse, L, R);
    yield;
  }
  const out = [];
  for (const d of [L, R]) {
    const u = upsample(d, DS);
    yield;
    biquad(u, 'lowpass', 4200, 0.7);
    biquad(u, 'lowpass', 4600, 0.6);
    yield;
    biquad(u, 'highpass', 120, 0.7);
    dcBlock(u);
    tailFade(u, 60);
    out.push(u);
    yield;
  }
  normPeak(out, 0.8);
  return out;
}

// A player's breath on a big shot, mono: a short, unvoiced "hhuh" (no
// grunt). Aspiration noise through a whispered vowel's formants that relax
// as the breath runs out (F1 falls, the bandwidths widen), a little mouth
// turbulence above 3 kHz, and a slow flutter in the airflow. Envelope: a
// 20-40 ms rise, a short hold, a 60-110 ms decay. Pitchless by construction
// (there is no voice source), so it cannot read as a voice or a grunt.
const BREATH_VOWELS = [
  [620, 1220, 2550], // ʌ
  [700, 1100, 2480], // ɑ
  [540, 1700, 2560], // ɛ
  [500, 1400, 2450], // ə
];
export function synthExhale(rng) {
  const dur = rng.range(0.2, 0.32);
  const n = Math.round((dur + 0.04) * SR);
  const out = new Float32Array(n);
  const V = BREATH_VOWELS[rng.int(BREATH_VOWELS.length)];
  const fs = rng.range(0.92, 1.1); // vocal-tract size
  const att = rng.range(0.02, 0.04);
  const hold = rng.range(0.02, 0.06);
  const tau = rng.range(0.06, 0.11);
  const block = 48;
  const st = new Float64Array(6);
  const co = new Float64Array(9);
  let flutter = 0;
  for (let b0 = 0; b0 < n; b0 += block) {
    const t = b0 / SR;
    const u = Math.min(1, t / dur);
    for (let f = 0; f < 3; f++) {
      const F = V[f] * fs * (f === 0 ? 1 - 0.22 * u : 1 - 0.06 * u);
      const bw = (f === 0 ? 220 : f === 1 ? 260 : 340) * (1 + 0.6 * u);
      const r = Math.exp((-Math.PI * bw) / SR);
      co[f * 3] = -2 * r * Math.cos((TAU * F) / SR);
      co[f * 3 + 1] = r * r;
      co[f * 3 + 2] = (1 - r * r) * (f === 0 ? 1 : f === 1 ? 1.1 : 0.8);
    }
    const env0 = t < att ? 0.5 - 0.5 * Math.cos((Math.PI * t) / att) : t < att + hold ? 1 : Math.exp(-(t - att - hold) / tau);
    flutter = 0.85 * flutter + 0.15 * rng.sym();
    const env = env0 * (1 + 0.18 * flutter);
    const end = Math.min(n, b0 + block);
    for (let i = b0; i < end; i++) {
      const x = rng.sym() * env;
      let y = 0;
      for (let f = 0; f < 3; f++) {
        const v = co[f * 3 + 2] * x - co[f * 3] * st[f * 2] - co[f * 3 + 1] * st[f * 2 + 1];
        st[f * 2 + 1] = st[f * 2];
        st[f * 2] = v;
        y += v;
      }
      out[i] = y;
    }
  }
  // mouth turbulence: a little high hiss on the same envelope
  const hiss = new Float32Array(n);
  for (let i = 0; i < n; i++) hiss[i] = rng.sym();
  biquad(hiss, 'bandpass', rng.range(3400, 4600), 0.8);
  const ksum = rmsOf(out) / (rmsOf(hiss) || 1);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const e = t < att ? t / att : t < att + hold ? 1 : Math.exp(-(t - att - hold) / (tau * 0.7));
    out[i] += hiss[i] * e * ksum * 0.5;
  }
  // nothing below the breath: a 24 dB/octave high-pass (no chest, no grunt)
  biquad(out, 'highpass', 300, 0.7);
  biquad(out, 'highpass', 300, 0.7);
  dcBlock(out);
  tailFade(out, 20);
  return normPeak([out], 0.9)[0];
}

// One person chatting in the stand, into [L, R] (see synthMurmur).
function talker(rng, k, sr, vowels, L, R) {
  const total = L.length;
  const r1 = Math.exp((-Math.PI * 110) / sr), r2 = Math.exp((-Math.PI * 160) / sr);
  const fs = rng() < 0.5 ? 1 : 1.15;
  const pan = clamp(0.5 + 0.45 * rng.sym(), 0, 1);
  const lvl = rng.range(0.4, 1) / (1 + 0.12 * k);
  const gl = Math.cos(pan * Math.PI * 0.5) * lvl;
  const gr = Math.sin(pan * Math.PI * 0.5) * lvl;
  let i = Math.round(rng() * 0.5 * sr);
  let s10 = 0, s11 = 0, s20 = 0, s21 = 0;
  while (i < total) {
    // a phrase of 3-12 syllables, then a pause
    const syl = 3 + rng.int(10);
    for (let s = 0; s < syl && i < total; s++) {
      const len = Math.round(rng.range(0.11, 0.26) * sr);
      const v = vowels[rng.int(vowels.length)];
      const a11 = -2 * r1 * Math.cos((TAU * v[0] * fs) / sr), a12 = r1 * r1;
      const a21 = -2 * r2 * Math.cos((TAU * v[1] * fs) / sr), a22 = r2 * r2;
      const amp = rng.range(0.5, 1);
      const w = Math.PI / len;
      for (let q = 0; q < len && i < total; q++, i++) {
        const x = rng.sym() * Math.sin(w * q) * amp;
        const y1 = (1 - r1) * x - a11 * s10 - a12 * s11;
        s11 = s10; s10 = y1;
        const y2 = (1 - r2) * x - a21 * s20 - a22 * s21;
        s21 = s20; s20 = y2;
        const y = y1 + 0.6 * y2;
        L[i] += y * gl;
        R[i] += y * gr;
      }
    }
    i += Math.round(rng.range(0.25, 1.4) * sr);
  }
}

// The murmur bed between points: `talkers` people chatting across the
// stands (noise through two formants that jump syllable by syllable, with
// syllable-rate loudness and pauses between phrases) over a faint low room
// tone, looped seamlessly by a crossfade. Built at 12 kHz (it is all below
// 2.6 kHz) and upsampled. Returns [L, R].
export function* synthMurmur(rng, { seconds = 8, talkers = 18 } = {}) {
  const DS = 4;
  const sr = SR / DS;
  const fadeS = Math.round(0.8 * sr);
  const nS = Math.round(seconds * sr);
  const total = nS + fadeS;
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const vowels = [[300, 870], [400, 2000], [530, 1840], [660, 1720], [730, 1090], [570, 840], [440, 1020], [300, 2200]];
  for (let k = 0; k < talkers; k++) {
    talker(rng, k, sr, vowels, L, R);
    yield;
  }
  // room tone: very low, slow rumble
  let b = 0;
  for (let i = 0; i < total; i++) {
    b = 0.98 * b + 0.02 * rng.sym();
    L[i] += b * 0.25;
    R[i] += b * 0.25;
  }
  yield;
  const n = nS * DS;
  const fade = fadeS * DS;
  const out = [];
  for (const d0 of [L, R]) {
    const d = upsample(d0, DS);
    yield;
    biquad(d, 'lowpass', 2600, 0.6);
    biquad(d, 'lowpass', 3000, 0.6);
    yield;
    biquad(d, 'highpass', 70, 0.7);
    dcBlock(d);
    yield;
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let v = d[i];
      if (i < fade) {
        const k = i / fade; // the tail crossfades into the head: a seamless loop
        v = v * Math.sqrt(k) + d[n + i] * Math.sqrt(1 - k);
      }
      o[i] = v;
    }
    out.push(o);
    yield;
  }
  scale(out, 0.1 / (rmsOf(...out) || 1));
  return out;
}

// ------------------------------------------------------------------- room --

// Noise that fades in over 40 ms after `pre` samples, then decays by 60 dB
// in `rt60` seconds.
function decayNoise(rng, n, pre, rt60) {
  const d = new Float32Array(n);
  const k = Math.exp(-Math.log(1000) / (rt60 * SR));
  const nf = 0.04 * SR;
  let e = 1;
  for (let i = pre; i < n; i++) {
    const q = i - pre;
    d[i] = rng.sym() * e * (q < nf ? q / nf : 1);
    e *= k;
  }
  return d;
}

// Stadium impulse response for the reverb send: a few early reflections
// off the stands and the roof (12-90 ms), then a decorrelated stereo tail
// whose treble dies faster than its body (RT60 about 1.5 s low, 1.25 s mid,
// 0.45 s high). Unit energy per channel. Returns [L, R].
export function* synthRoom(rng, { seconds = 1.3 } = {}) {
  const n = Math.round(seconds * SR);
  const out = [];
  for (let ch = 0; ch < 2; ch++) {
    const pre = Math.round(0.022 * SR);
    const lo = decayNoise(rng, n, pre, 1.5);
    const mid = decayNoise(rng, n, pre, 1.25);
    const hi = decayNoise(rng, n, pre, 0.45);
    yield;
    biquad(lo, 'lowpass', 450, 0.7);
    biquad(mid, 'bandpass', 900, 0.5);
    biquad(hi, 'highpass', 3000, 0.7);
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = lo[i] * 1.2 + mid[i] + hi[i] * 0.22;
    biquad(d, 'lowpass', 7000, 0.6); // seats, people and air: the tail is darker than the direct sound
    // early reflections
    const taps = 9;
    for (let r = 0; r < taps; r++) {
      const at = Math.round(SR * (0.012 + 0.08 * Math.pow((r + rng()) / taps, 1.3)));
      const g = (0.5 - r * 0.04) * (rng() < 0.5 ? -1 : 1) * rng.range(0.6, 1);
      for (let q = 0; q < 4 && at + q < n; q++) d[at + q] += g * [0.5, 1, 0.6, 0.25][q];
    }
    tailFade(d, 120);
    out.push(d);
    yield;
  }
  // unit energy per channel
  for (const d of out) {
    let e = 0;
    for (let i = 0; i < n; i++) e += d[i] * d[i];
    const s = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < n; i++) d[i] *= s;
  }
  return out;
}

// --------------------------------------------------- polish pass 2: feel --

// The body of your own hit (polish pass 2, audio.js hit: played under your
// contacts only, its level from the impact's speed and how near the sweet
// spot it was): the ball squashing on the bed and the frame's lowest modes,
// 200-600 Hz, a ~2.5 ms compression pulse and three noise-excited modes
// (decay to -40 dB in ~70 ms), low-passed: the "thock" a clean hit has and
// the pop alone lacks. energy 0..1: a harder hit is a little higher.
export function synthThock(rng, { energy = 0.6 } = {}) {
  const n = Math.round(0.11 * SR);
  const out = new Float32Array(n);
  const e = clamp(energy, 0, 1);
  const j = () => 1 + 0.05 * rng.sym();
  const pl = Math.round((0.0026 - 0.001 * e) * SR);
  for (let i = 0; i < pl; i++) out[i] += Math.sin((Math.PI * i) / pl) * 0.3;
  const exc = burst(rng, Math.round(0.008 * SR), 0.0004, 0.0014);
  const f0 = (290 + 80 * e) * j();
  const R = [1, 1.62, 2.31];
  const A = [0.55, 0.36, 0.22];
  const T = [0.014, 0.01, 0.007];
  for (let i = 0; i < R.length; i++) addMode(out, exc, f0 * R[i] * j(), T[i] * j(), A[i]);
  addBody(out, rng, f0 * 1.06, f0 * 0.93, 0.01, 0.013, 0.3, 0.0012);
  biquad(out, 'lowpass', 1500, 0.7);
  biquad(out, 'highpass', 110, 0.7);
  dcBlock(out);
  tailFade(out, 8);
  return normPeak([out], 0.9)[0];
}

// The crack of a flat, hard hit (polish pass 2): the felt and the strings
// snapping, 2-5 kHz, a 0.15 ms attack, gone in ~15 ms; two stiff string
// modes give it its edge. Played over the pop of your flat drives and serves.
export function synthCrack(rng) {
  const n = Math.round(0.03 * SR);
  const out = new Float32Array(n);
  const c = burst(rng, n, 0.00015, 0.0009);
  biquad(c, 'highpass', 2200, 0.7);
  biquad(c, 'bandpass', rng.range(3000, 4000), 1.1);
  biquad(c, 'lowpass', 5200, 0.7);
  mixInto(out, c, 1);
  const exc = burst(rng, Math.round(0.003 * SR), 0.0001, 0.0004);
  addMode(out, exc, rng.range(3300, 4300), 0.0035, 0.35);
  addMode(out, exc, rng.range(2300, 2900), 0.003, 0.25);
  dcBlock(out);
  tailFade(out, 4);
  return normPeak([out], 0.9)[0];
}

// A cascade formant voice (polish pass 2): segments [seconds, {F: [f1..f4],
// B: [b1..b4], voice 0..1, asp 0..1, f0, fric 0..1}] interpolated linearly;
// a derivative-of-glottal-pulse source with a sharp closure, aspiration,
// four resonators in series, a frication noise. Shouted calls (the line
// judges, a fan) are short and loud: high F0, raised F1. Mono at SR.
function formantVoice(rng, segs, fs = 1) {
  let total = 0;
  for (const sg of segs) total += sg[0];
  const n = Math.round(total * SR);
  const out = new Float32Array(n);
  const st = new Float64Array(8);
  let ph = 0;
  let t0 = 0;
  let si = 0;
  let fricLP = 0;
  let jit = 0;
  const lerp = (a, b, k) => a + (b - a) * k;
  const co = new Float64Array(8);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (si < segs.length - 1 && t >= t0 + segs[si][0]) {
      t0 += segs[si][0];
      si++;
    }
    const A = segs[si][1];
    const B = (segs[si + 1] || segs[si])[1];
    const k = Math.min(1, (t - t0) / segs[si][0]);
    if ((i & 15) === 0) {
      for (let f = 0; f < 4; f++) {
        const F = lerp(A.F[f], B.F[f], k) * fs;
        const Bw = lerp(A.B[f], B.B[f], k) * fs;
        const r = Math.exp((-Math.PI * Bw) / SR);
        co[f * 2] = -2 * r * Math.cos((TAU * F) / SR);
        co[f * 2 + 1] = r * r;
      }
    }
    if ((i & 15) === 0) jit = 0.7 * jit + 0.3 * rng.sym(); // (a slow pitch jitter: cheaper than a gauss a sample)
    const f0 = lerp(A.f0, B.f0, k) * (1 + 0.02 * jit);
    ph += f0 / SR;
    if (ph >= 1) ph -= 1;
    const oq = 0.55;
    const glot = ph < oq ? Math.sin((Math.PI * ph) / oq) * 0.6 : ph < oq + 0.08 ? -Math.sin((Math.PI * (ph - oq)) / 0.08) * 1.6 : 0;
    const voice = lerp(A.voice, B.voice, k);
    const asp = lerp(A.asp, B.asp, k);
    let y = glot * voice * (1 + 0.14 * rng.sym()) + rng.sym() * asp * (ph < oq ? 1 : 0.4);
    for (let f = 0; f < 4; f++) {
      const a1 = co[f * 2];
      const a2 = co[f * 2 + 1];
      const v = (1 + a1 + a2) * y - a1 * st[f * 2] - a2 * st[f * 2 + 1];
      st[f * 2 + 1] = st[f * 2];
      st[f * 2] = v;
      y = v;
    }
    const fr = lerp(A.fric || 0, B.fric || 0, k);
    if (fr > 0) {
      const w = rng.sym();
      fricLP = 0.6 * fricLP + 0.4 * w;
      y += (w - fricLP) * fr;
    }
    out[i] = y;
  }
  biquad(out, 'highpass', 90, 0.7);
  dcBlock(out);
  return out;
}
const VS = (F, B, voice, asp, f0, fric = 0) => ({ F, B, voice, asp, f0, fric });

// A line judge's shouted call (polish pass 2): 'out' ("Out!": a hard onset
// /a/ gliding to /ʊ/, a stop, the /t/ burst) or 'fault' ("Fault!": /f/,
// /ɔː/, a dark /l/, the stop and /t/). voice: 0 a lower (male) voice, 1 a
// higher (female) one: F0 and the vocal tract's size. ~0.45 s, mono.
export function synthShout(rng, word = 'out', voice = 0) {
  const p = voice ? 1.55 : 1; // F0
  const fs = voice ? 1.14 : 1; // formants (a shorter tract)
  const v = 1 + 0.04 * rng.sym();
  const P = (f) => f * p * v;
  const segs =
    word === 'fault'
      ? [
          [0.1, VS([400, 1200, 2500, 3500], [300, 300, 300, 400], 0, 0, P(230), 0.5)],
          [0.04, VS([620, 950, 2550, 3500], [120, 110, 170, 250], 0.6, 0.08, P(270))],
          [0.17, VS([600, 900, 2550, 3500], [100, 100, 170, 250], 1, 0.05, P(295))],
          [0.07, VS([420, 850, 2500, 3400], [100, 120, 200, 250], 0.8, 0.03, P(250))],
          [0.05, VS([400, 850, 2500, 3400], [200, 200, 300, 300], 0, 0, P(220))],
          [0.012, VS([400, 1800, 2800, 4200], [300, 300, 300, 300], 0, 0, P(220), 0.9)],
          [0.05, VS([500, 1800, 2700, 4000], [300, 300, 300, 400], 0, 0.25, P(220), 0.25)],
        ]
      : [
          [0.03, VS([850, 1250, 2650, 3500], [140, 120, 180, 260], 0, 0.1, P(230))],
          [0.09, VS([880, 1280, 2650, 3500], [110, 110, 170, 250], 1, 0.05, P(285))],
          [0.16, VS([780, 1200, 2600, 3500], [100, 110, 170, 250], 1, 0.05, P(300))],
          [0.05, VS([430, 950, 2400, 3400], [90, 110, 170, 250], 0.7, 0.05, P(250))],
          [0.06, VS([400, 900, 2400, 3400], [200, 200, 300, 300], 0, 0, P(220))],
          [0.012, VS([400, 1800, 2800, 4200], [300, 300, 300, 300], 0, 0, P(220), 0.9)],
          [0.05, VS([500, 1800, 2700, 4000], [300, 300, 300, 400], 0, 0.25, P(220), 0.25)],
          [0.03, VS([500, 1800, 2700, 4000], [300, 300, 300, 400], 0, 0, P(220), 0)],
        ];
  const out = formantVoice(rng, segs, fs);
  biquad(out, 'peaking', 2800, 1.2, 4); // a shout's presence
  tailFade(out, 12);
  return normPeak([out], 0.85)[0];
}

// One person in the stand, isolated (polish pass 2: the living murmur
// between points), into ONE channel of a stereo pair so that it comes from
// one stand (audio.js: the left channel is the left stand; the mirrored bus
// the right): 'clap' (3-6 claps of one pair of hands, slowing), 'cough' (one
// or two coughs: a glottal burst through the vowel's formants), 'shout' (a
// distant "come on!": the formant voice, far: dulled). Returns [L, R] with a
// little of it in R (the stand is wide).
export function synthStandOne(rng, kind = 'clap', grains = null) {
  const n = Math.round((kind === 'shout' ? 0.9 : kind === 'cough' ? 0.7 : 1.6) * SR);
  const m = new Float32Array(n);
  if (kind === 'clap' && grains && grains.length) {
    const g = grains[rng.int(grains.length)];
    const k = 3 + rng.int(4);
    let t = 0.02;
    const rate = rng.range(3.2, 4.6);
    for (let c = 0; c < k; c++) {
      mixInto(m, g, rng.range(0.7, 1) * (1 - 0.08 * c), Math.round(t * SR));
      t += (1 / rate) * (1 + 0.05 * rng.gauss()) * (1 + 0.04 * c);
    }
    biquad(m, 'lowpass', rng.range(4000, 6500), 0.7); // a few rows away
  } else if (kind === 'cough') {
    const k = 1 + rng.int(2);
    let at = 0.01;
    for (let c = 0; c < k; c++) {
      const len = Math.round(rng.range(0.16, 0.24) * SR);
      const b = new Float32Array(len);
      const f1 = rng.range(480, 650);
      const f2 = rng.range(1300, 1700);
      for (let i = 0; i < len; i++) {
        const tt = i / SR;
        const env = (tt < 0.006 ? tt / 0.006 : Math.exp(-(tt - 0.006) / 0.045)) * (1 + 0.4 * Math.exp(-tt / 0.01));
        b[i] = rng.sym() * env;
      }
      const b2 = b.slice();
      biquad(b, 'bandpass', f1, 2.2);
      biquad(b2, 'bandpass', f2, 2.5);
      for (let i = 0; i < len; i++) b[i] = b[i] + 0.6 * b2[i];
      mixInto(m, b, 1 - 0.3 * c, Math.round(at * SR));
      at += rng.range(0.22, 0.32);
    }
    biquad(m, 'lowpass', 3500, 0.7);
  } else {
    // "come on!": /k/ burst, /ʌ/, /m/, /ɒ/, /n/ (a fan, high and keen)
    const p = rng() < 0.5 ? 1 : 1.5;
    const f = (x) => x * p * (1 + 0.04 * rng.sym());
    const voice = formantVoice(rng, [
      [0.02, VS([400, 1800, 2700, 3600], [300, 300, 300, 400], 0, 0.4, f(220), 0.7)],
      [0.1, VS([680, 1200, 2600, 3500], [110, 120, 180, 260], 1, 0.06, f(240))],
      [0.07, VS([300, 1100, 2500, 3400], [80, 200, 300, 300], 0.8, 0.02, f(250))],
      [0.2, VS([620, 950, 2550, 3500], [100, 110, 170, 250], 1, 0.05, f(300))],
      [0.12, VS([560, 900, 2500, 3400], [100, 110, 170, 250], 1, 0.05, f(250))],
      [0.08, VS([300, 1500, 2500, 3400], [80, 250, 300, 300], 0.6, 0.02, f(200))],
    ], p > 1 ? 1.12 : 1);
    biquad(voice, 'lowpass', 2600, 0.7); // across the stadium
    mixInto(m, voice, 1, Math.round(0.02 * SR));
  }
  dcBlock(m);
  tailFade(m, 20);
  const L = m;
  const R = new Float32Array(n);
  mixInto(R, m, 0.18);
  return normPeak([L, R], 0.7);
}

// Whoops and whistles over a big cheer (polish pass 2): 4-7 fans, each a
// rising-then-falling "whoo!" (the formant voice on /u/ gliding to /ʊ/ with
// its pitch swept up an octave and back) or a two-finger whistle (a pure
// 2-3.2 kHz tone with a slide), at their own moments in a ~2 s window,
// panned across the stand. Returns [L, R].
export function* synthWhoops(rng) {
  const n = Math.round(2.4 * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const k = 4 + rng.int(4);
  for (let q = 0; q < k; q++) {
    const at = Math.round(rng.range(0, 1.4) * SR);
    let d;
    if (rng() < 0.3) {
      const len = Math.round(rng.range(0.35, 0.7) * SR);
      d = new Float32Array(len);
      const fA = rng.range(2000, 2600);
      const fB = fA * rng.range(1.1, 1.3);
      let ph = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        const f = u < 0.3 ? fA + (fB - fA) * (u / 0.3) : fB - (fB - fA) * 0.4 * ((u - 0.3) / 0.7);
        ph += (TAU * f * (1 + 0.004 * Math.sin(i * 0.002))) / SR;
        const env = Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.12);
        d[i] = Math.sin(ph) * env * 0.5;
      }
    } else {
      const p = rng() < 0.5 ? 1 : 1.6;
      const f0 = rng.range(170, 230) * p;
      d = formantVoice(rng, [
        [0.05, VS([320, 800, 2300, 3300], [100, 120, 200, 300], 0.4, 0.15, f0)],
        [0.22, VS([330, 850, 2350, 3300], [90, 110, 170, 260], 1, 0.06, f0 * 1.9)],
        [0.22, VS([400, 1000, 2400, 3400], [90, 110, 170, 260], 1, 0.05, f0 * 2.1)],
        [0.12, VS([420, 1000, 2400, 3400], [120, 130, 200, 300], 0.3, 0.08, f0 * 1.4)],
      ], p > 1 ? 1.12 : 1);
      tailFade(d, 30);
    }
    const pan = clamp(0.5 + 0.45 * rng.sym(), 0, 1);
    const lvl = rng.range(0.5, 1) / (peakOf(d) || 1);
    mixInto(L, d, Math.cos(pan * Math.PI * 0.5) * lvl, at);
    mixInto(R, d, Math.sin(pan * Math.PI * 0.5) * lvl, at);
    yield;
  }
  for (const c of [L, R]) {
    biquad(c, 'lowpass', 5500, 0.7);
    dcBlock(c);
    tailFade(c, 60);
  }
  return normPeak([L, R], 0.7);
}

// Rhythmic clapping at the end of a set or match (polish pass 2): `people`
// clappers who start out of step and lock onto a common beat (~2.3 Hz) over
// a few seconds, each with their own hands, place and timing scatter that
// shrinks as the stadium falls into step. Returns [L, R] (a generator).
export function* synthRhythm(rng, grains, { seconds = 6, people = 260, bpm = 138 } = {}) {
  const n = Math.round(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const beat = 60 / bpm;
  const G = grains.length;
  const glen = grains[0].length;
  for (let p = 0; p < people; p++) {
    const dist = 4 + 56 * Math.sqrt(rng());
    const lvl = (1 / (1 + dist / 9)) * rng.range(0.6, 1.2);
    const pan = clamp(0.5 + 0.42 * rng.sym(), 0, 1);
    const gl = Math.cos(pan * Math.PI * 0.5) * lvl;
    const gr = Math.sin(pan * Math.PI * 0.5) * lvl;
    const g = grains[rng.int(G)];
    const join = rng.range(0, 1.6); // when this person joins in
    const lag = dist / 343; // the far stand's claps arrive later
    for (let b = Math.ceil(join / beat); b * beat < seconds; b++) {
      const u = Math.min(1, (b * beat) / 3.5); // locking in over ~3.5 s
      const sd = 0.045 * (1 - u) + 0.012;
      const t = b * beat + lag + sd * rng.gauss();
      const at = Math.round(t * SR);
      if (at < 0 || at >= n) continue;
      const a = rng.range(0.75, 1.1) * Math.min(1, 0.6 + 0.2 * (b * beat - join));
      const m = Math.min(glen, n - at);
      for (let i = 0; i < m; i++) {
        L[at + i] += g[i] * a * gl;
        R[at + i] += g[i] * a * gr;
      }
    }
    if (p % 30 === 29) yield;
  }
  for (const d of [L, R]) {
    biquad(d, 'lowpass', 5200, 0.6);
    dcBlock(d);
  }
  yield;
  scale([L, R], 0.1 / (rmsOf(L, R) || 1));
  softCeil([L, R], 0.7);
  // a fade in from the first claps and out at the end
  const fi = Math.round(0.6 * SR);
  for (let i = 0; i < fi; i++) {
    L[i] *= i / fi;
    R[i] *= i / fi;
  }
  tailFade(L, 600);
  tailFade(R, 600);
  return [L, R];
}

// A soft mallet sting (polish pass 2: a point won or lost, a game, a set, a
// match): `notes` (Hz) `gap` s apart, each a struck bar (the fundamental,
// its 4th and 10th partials, a 3 ms attack, `tau` s decay); bright 0..1
// gives the upper partials. Quiet, under the umpire; mono.
export function synthSting(rng, notes = [659.3, 830.6], { gap = 0.09, tau = 0.3, bright = 0.3 } = {}) {
  const n = Math.round((gap * (notes.length - 1) + tau * 5) * SR);
  const out = new Float32Array(n);
  const parts = [1, 3.93, 9.5];
  const amps = [1, 0.35 * bright + 0.05, 0.12 * bright];
  const taus = [tau, tau * 0.35, tau * 0.12];
  for (let k = 0; k < notes.length; k++) {
    const at = Math.round(k * gap * SR);
    for (let p = 0; p < parts.length; p++) {
      const sub = new Float32Array(n - at);
      addRing(sub, notes[k] * parts[p] * (1 + 0.002 * rng.sym()), taus[p], amps[p] * (k === notes.length - 1 ? 1 : 0.85), rng.range(0, 1));
      mixInto(out, sub, 1, at);
    }
  }
  dcBlock(out);
  tailFade(out, 30);
  return normPeak([out], 0.8)[0];
}

// Easy's floating toss (polish pass 2): a soft rising tone while it goes up
// (a sine and a quiet octave, 440 -> 660 Hz over `seconds`, eased in and
// held), cut by the "now" tick as it reaches the window (audio.js floatNow).
export function synthRise(rng, seconds = 0.6) {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let ph = rng() * 6.28;
  const f0 = 440 * (1 + 0.01 * rng.sym());
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const f = f0 * Math.pow(1.5, u);
    ph += (TAU * f) / SR;
    const env = Math.min(1, u / 0.25) * (u > 0.92 ? (1 - u) / 0.08 : 1);
    out[i] = (Math.sin(ph) + 0.12 * Math.sin(2 * ph)) * env * (0.6 + 0.4 * u);
  }
  return normPeak([out], 0.8)[0];
}

// The menu's sounds (polish pass 2), one family: 'back' (two soft falling
// clicks), 'toggle' (a short bright blip a fifth up). The hover tick and the
// select are synthClick's.
export function synthUi(rng, kind = 'back') {
  const n = Math.round(0.09 * SR);
  const out = new Float32Array(n);
  const exc = burst(rng, Math.round(0.002 * SR), 0.0002, 0.0004);
  if (kind === 'toggle') {
    addMode(out, exc, 1568, 0.012, 0.6);
    addMode(out, exc, 2349, 0.008, 0.3, Math.round(0.035 * SR));
  } else {
    addMode(out, exc, 1250, 0.01, 0.6);
    addMode(out, exc, 940, 0.012, 0.5, Math.round(0.04 * SR));
  }
  tailFade(out, 6);
  return normPeak([out], 0.9)[0];
}

// --------------------------------------------------------------- analysis --

// Peak / RMS of channels (tests and the build log).
export function levels(chans) {
  const c = Array.isArray(chans) ? chans : [chans];
  return { peak: peakOf(...c), rms: rmsOf(...c) };
}
