// Session diagnostics: plain counters and small samples that any part of the
// game can feed, shown on the pause menu's "Session report" page so a player
// with a real headset can read out what happened (nobody developing this has
// one). No DOM, no three.js, no allocation after a key's first use.
//
//   diag.count('toss.trigger');            // +1
//   diag.count('automove.metres', 0.02);   // += n
//   diag.sample('miss.lateMs', 85);        // n, mean, min, max, median of the last 32
//   diag.set('pad.left.profile', 'meta-quest-touch-plus');
//   diag.snapshot()                        // { counts: {...}, samples: {key: {n, mean, min, max, median}}, values: {...} }
//
// Keys are free-form dotted strings; the report page decides what to show.

const RING = 32;

class Sample {
  constructor() {
    this.ring = new Float32Array(RING);
    this.sorted = new Float32Array(RING);
    this.reset();
  }

  reset() {
    this.n = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = -Infinity;
  }

  add(v) {
    this.ring[this.n % RING] = v;
    this.n++;
    this.sum += v;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
  }

  get mean() {
    return this.n ? this.sum / this.n : 0;
  }

  // median of the last RING values (sorts a private copy: call it from the menu, not per frame)
  get median() {
    const k = Math.min(this.n, RING);
    if (!k) return 0;
    const s = this.sorted;
    for (let i = 0; i < k; i++) s[i] = this.ring[i];
    const view = s.subarray(0, k);
    view.sort();
    return k % 2 ? view[(k - 1) / 2] : 0.5 * (view[k / 2 - 1] + view[k / 2]);
  }
}

export class Diagnostics {
  constructor() {
    this.counts = new Map();
    this.samples = new Map();
    this.values = new Map();
    this.enabled = true;
  }

  count(key, n = 1) {
    if (!this.enabled) return;
    this.counts.set(key, (this.counts.get(key) || 0) + n);
  }

  sample(key, value) {
    if (!this.enabled || !Number.isFinite(value)) return;
    let s = this.samples.get(key);
    if (!s) {
      s = new Sample();
      this.samples.set(key, s);
    }
    s.add(value);
  }

  set(key, value) {
    if (!this.enabled) return;
    if (this.values.get(key) !== value) this.values.set(key, value);
  }

  get(key) {
    return this.counts.get(key) || 0;
  }

  stat(key) {
    return this.samples.get(key) || null;
  }

  value(key) {
    return this.values.get(key);
  }

  // start of a session / "Reset report": keeps the keys (and their buffers), zeroes the numbers
  reset() {
    for (const k of this.counts.keys()) this.counts.set(k, 0);
    for (const s of this.samples.values()) s.reset();
    this.values.clear();
  }

  snapshot() {
    const counts = {};
    const samples = {};
    const values = {};
    for (const [k, v] of this.counts) counts[k] = v;
    for (const [k, s] of this.samples) samples[k] = { n: s.n, mean: s.mean, min: s.n ? s.min : 0, max: s.n ? s.max : 0, median: s.median };
    for (const [k, v] of this.values) values[k] = v;
    return { counts, samples, values };
  }
}

// the game's one shared instance (tests make their own)
export const diag = new Diagnostics();
