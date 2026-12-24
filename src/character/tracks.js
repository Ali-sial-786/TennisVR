// Keyframe tracks for the authored animation: each key is [t, v0, v1, ...]
// (time in seconds, any number of channels). Values are joined with a cubic
// Hermite spline whose tangents follow the neighbouring keys (Catmull-Rom on
// non-uniform times), flattened at local extremes so a pose never overshoots
// the extreme it was authored with. Before the first / after the last key the
// end value is held. Evaluation is allocation-free.

const _time = new Float64Array(1);

export class Track {
  // round: before this time the tangents are left as they come (a path that
  // turns round the extreme instead of stopping there).
  // on: a key after the last, never played: where the last one is heading (it
  // is passed at speed; without it a track comes to rest there).
  constructor(keys, round = -Infinity, on = null) {
    if (!keys.length) throw new Error('Track needs keys');
    this.n = keys.length;
    this.dim = keys[0].length - 1;
    this.t = new Float64Array(this.n);
    this.v = new Float64Array(this.n * this.dim);
    this.m = new Float64Array(this.n * this.dim);
    for (let i = 0; i < this.n; i++) {
      this.t[i] = keys[i][0];
      for (let c = 0; c < this.dim; c++) this.v[i * this.dim + c] = keys[i][c + 1];
    }
    this.computeTangents(round);
    if (on !== null) {
      const i = this.n - 1;
      const h0 = this.t[i] - this.t[i - 1];
      const h1 = on[0] - this.t[i];
      for (let c = 0; c < this.dim; c++) {
        const b = this.v[i * this.dim + c];
        this.m[i * this.dim + c] = (((b - this.v[(i - 1) * this.dim + c]) * h1) / h0 + ((on[c + 1] - b) * h0) / h1) / (h0 + h1);
      }
    }
  }

  computeTangents(round) {
    const { n, dim, t, v, m } = this;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < dim; c++) {
        if (i === 0 || i === n - 1) {
          m[i * dim + c] = 0;
          continue;
        }
        const a = v[(i - 1) * dim + c];
        const b = v[i * dim + c];
        const d = v[(i + 1) * dim + c];
        if (t[i] <= round) {
          const h0 = t[i] - t[i - 1];
          const h1 = t[i + 1] - t[i];
          m[i * dim + c] = (((b - a) * h1) / h0 + ((d - b) * h0) / h1) / (h0 + h1);
          continue;
        }
        if ((b - a) * (d - b) <= 0) {
          m[i * dim + c] = 0; // local extreme (or flat): stop there
          continue;
        }
        let tan = (d - a) / (t[i + 1] - t[i - 1]);
        // keep each segment monotone (Fritsch-Carlson style limit)
        const s0 = (b - a) / (t[i] - t[i - 1]);
        const s1 = (d - b) / (t[i + 1] - t[i]);
        const lim = 3 * Math.min(Math.abs(s0), Math.abs(s1));
        if (Math.abs(tan) > lim) tan = Math.sign(tan) * lim;
        m[i * dim + c] = tan;
      }
    }
  }

  // Writes the channels at time `time` into out[offset ...]. Returns out.
  eval(time, out, offset = 0) {
    _time[0] = time;
    return this.evalBuf(_time, out, offset);
  }

  // eval with the time in tbuf[0] (a Float64Array): for per-frame callers, as
  // a double passed to a call V8 does not inline is boxed.
  evalBuf(tbuf, out, offset = 0) {
    const time = tbuf[0];
    const n = this.n;
    const dim = this.dim;
    const t = this.t;
    const v = this.v;
    const m = this.m;
    if (time <= t[0] || n === 1) {
      for (let c = 0; c < dim; c++) out[offset + c] = v[c];
      return out;
    }
    if (time >= t[n - 1]) {
      for (let c = 0; c < dim; c++) out[offset + c] = v[(n - 1) * dim + c];
      return out;
    }
    let i = 0;
    while (i < n - 2 && time >= t[i + 1]) i++;
    const h = t[i + 1] - t[i];
    const s = (time - t[i]) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;
    for (let c = 0; c < dim; c++) {
      const k0 = i * dim + c;
      const k1 = k0 + dim;
      out[offset + c] = h00 * v[k0] + h10 * h * m[k0] + h01 * v[k1] + h11 * h * m[k1];
    }
    return out;
  }

  get start() {
    return this.t[0];
  }
  get end() {
    return this.t[this.n - 1];
  }
}

// Builds a Track from an array of objects: keyObjects = [{t, a:[..], b: x}, ...]
// and the ordered list of field names; vector fields are flattened.
export function trackFrom(keyObjects, fields) {
  const keys = keyObjects.map((k) => {
    const row = [k.t];
    for (const f of fields) {
      const val = k[f];
      if (Array.isArray(val)) row.push(...val);
      else row.push(val);
    }
    return row;
  });
  return new Track(keys);
}
