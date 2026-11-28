// Small deterministic random helpers for the AI brain. The AI takes an
// injected `rng` (a function returning [0, 1)), so a seeded generator makes a
// whole simulated match reproducible; these helpers draw everything else
// (normals, weighted picks) from that one stream and never from Math.random.

// Mulberry32: tiny, fast, good enough for gameplay and Monte-Carlo tests.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Standard normal (Box-Muller, one value per call: two rng draws, no cache,
// so the stream position never depends on call history).
export function gauss(rng) {
  let u = rng();
  if (u < 1e-12) u = 1e-12;
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Normal with mean and standard deviation, from a [mean, sd] pair.
export const normal = (rng, mean, sd) => mean + sd * gauss(rng);
export const drawPair = (rng, pair) => pair[0] + pair[1] * gauss(rng);

// Uniform in [lo, hi].
export const uniform = (rng, lo, hi) => lo + (hi - lo) * rng();
export const uniformPair = (rng, pair) => pair[0] + (pair[1] - pair[0]) * rng();

// Index into a weights array (weights need not sum to 1).
export function pickIndex(rng, weights) {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i];
  let r = rng() * sum;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}
