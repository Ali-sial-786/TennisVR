// A small, self-contained QR code encoder (ISO/IEC 18004): byte mode (the
// text as UTF-8), versions 1-10, error correction L or M, the mask chosen by
// the standard's penalty rules (or fixed). Enough for a web address of up to
// ~210 characters. No dependencies; the landing page draws the result as SVG
// so a phone or the Quest's own camera passthrough can scan the page's
// address off a desktop screen.
//
// encodeQR(text, {ecl: 'L' | 'M', mask: -1 | 0..7, minVersion}) ->
//   {version, size, ecl, mask, modules: Uint8Array(size * size) (1 = dark,
//   row-major: modules[y * size + x])}
// qrPath(qr, border) -> an SVG path 'd' of the dark modules (1 unit each,
// offset by the quiet zone `border`).
//
// Checked against an independent encoder module for module, and decoded
// with ZXing (test/qr.test.js has the known vectors).

// [total codewords, {L: [ecPerBlock, [blocks, dataPerBlock]...], M: ...}]
const VERSIONS = [
  null,
  [26, { L: [7, [1, 19]], M: [10, [1, 16]] }],
  [44, { L: [10, [1, 34]], M: [16, [1, 28]] }],
  [70, { L: [15, [1, 55]], M: [26, [1, 44]] }],
  [100, { L: [20, [1, 80]], M: [18, [2, 32]] }],
  [134, { L: [26, [1, 108]], M: [24, [2, 43]] }],
  [172, { L: [18, [2, 68]], M: [16, [4, 27]] }],
  [196, { L: [20, [2, 78]], M: [18, [4, 31]] }],
  [242, { L: [24, [2, 97]], M: [22, [2, 38], [2, 39]] }],
  [292, { L: [30, [2, 116]], M: [22, [3, 36], [2, 37]] }],
  [346, { L: [18, [2, 68], [2, 69]], M: [26, [4, 43], [1, 44]] }],
];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const ECL_BITS = { L: 1, M: 0 };
const REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

// ------------------------------------------------------------- GF(256) --
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

// The Reed-Solomon error correction codewords of `data` (n of them).
export function rsEncode(data, n) {
  // generator: prod (x - a^i), i = 0..n-1, highest coefficient first
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= mul(gen[j], EXP[i]);
    }
    gen = next;
  }
  const rem = new Array(n).fill(0);
  for (const d of data) {
    const f = d ^ rem.shift();
    rem.push(0);
    for (let j = 0; j < n; j++) rem[j] ^= mul(gen[j + 1], f);
  }
  return rem;
}

const utf8 = (text) => (typeof TextEncoder !== 'undefined' ? Array.from(new TextEncoder().encode(text)) : Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0)));

function dataCapacity(version, ecl) {
  const spec = VERSIONS[version][1][ecl];
  let n = 0;
  for (let i = 1; i < spec.length; i++) n += spec[i][0] * spec[i][1];
  return n;
}

// The data codewords: mode, count, bytes, terminator, padding.
function dataCodewords(bytes, version, ecl) {
  const cap = dataCapacity(version, ecl);
  const bits = [];
  const put = (v, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, cap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | bits[i + k];
    out.push(v);
  }
  for (let pad = 0xec; out.length < cap; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

// Split into blocks, add each block's EC codewords, interleave.
function interleave(data, version, ecl) {
  const spec = VERSIONS[version][1][ecl];
  const ecn = spec[0];
  const blocks = [];
  let at = 0;
  for (let g = 1; g < spec.length; g++) {
    for (let b = 0; b < spec[g][0]; b++) {
      const d = data.slice(at, at + spec[g][1]);
      at += spec[g][1];
      blocks.push({ d, e: rsEncode(d, ecn) });
    }
  }
  const out = [];
  const maxD = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ecn; i++) for (const b of blocks) out.push(b.e[i]);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

class Grid {
  constructor(version) {
    this.version = version;
    this.size = version * 4 + 17;
    this.m = new Uint8Array(this.size * this.size);
    this.fn = new Uint8Array(this.size * this.size); // function modules (not data)
  }
  set(x, y, dark, fn = true) {
    const i = y * this.size + x;
    this.m[i] = dark ? 1 : 0;
    if (fn) this.fn[i] = 1;
  }
}

function drawFunctionPatterns(G) {
  const S = G.size;
  // timing
  for (let i = 0; i < S; i++) {
    G.set(6, i, i % 2 === 0);
    G.set(i, 6, i % 2 === 0);
  }
  // finders with their separators
  for (const [cx, cy] of [
    [3, 3],
    [S - 4, 3],
    [3, S - 4],
  ]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= S || y >= S) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        G.set(x, y, d !== 2 && d !== 4);
      }
    }
  }
  // alignment patterns (not over the finders)
  const pos = ALIGN[G.version];
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) G.set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
  // reserve the format areas (drawn per mask) and the version info
  drawFormat(G, 'M', 0);
  if (G.version >= 7) {
    let rem = G.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (G.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = S - 11 + (i % 3);
      const b = Math.floor(i / 3);
      G.set(a, b, dark);
      G.set(b, a, dark);
    }
  }
}

function drawFormat(G, ecl, mask) {
  const S = G.size;
  const data = (ECL_BITS[ecl] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) G.set(8, i, bit(i));
  G.set(8, 7, bit(6));
  G.set(8, 8, bit(7));
  G.set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) G.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) G.set(S - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) G.set(8, S - 15 + i, bit(i));
  G.set(8, S - 8, true); // the dark module
}

function drawData(G, codewords) {
  const S = G.size;
  const total = codewords.length * 8 + REMAINDER[G.version];
  let i = 0;
  for (let right = S - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < S; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? S - 1 - vert : vert;
        if (G.fn[y * S + x] || i >= total) continue;
        const dark = i < codewords.length * 8 ? ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1 : false;
        G.set(x, y, dark, false);
        i++;
      }
    }
  }
}

function applyMask(G, mask) {
  const S = G.size;
  const f = MASKS[mask];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (!G.fn[y * S + x] && f(x, y)) G.m[y * S + x] ^= 1;
}

// The standard's penalty score of a finished symbol (lower is better).
export function penalty(m, S) {
  let p = 0;
  const at = (x, y) => m[y * S + x];
  // 1: runs of five or more in a row / column
  for (let a = 0; a < S; a++) {
    for (const horiz of [true, false]) {
      let run = 1;
      let prev = horiz ? at(0, a) : at(a, 0);
      for (let b = 1; b < S; b++) {
        const v = horiz ? at(b, a) : at(a, b);
        if (v === prev) run++;
        else {
          if (run >= 5) p += run - 2;
          run = 1;
          prev = v;
        }
      }
      if (run >= 5) p += run - 2;
    }
  }
  // 2: 2 x 2 blocks of one colour
  for (let y = 0; y < S - 1; y++) for (let x = 0; x < S - 1; x++) {
    const v = at(x, y);
    if (v === at(x + 1, y) && v === at(x, y + 1) && v === at(x + 1, y + 1)) p += 3;
  }
  // 3: finder-like 1:1:3:1:1 with four light modules on a side
  const A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let a = 0; a < S; a++) {
    for (let b = 0; b + 11 <= S; b++) {
      for (const horiz of [true, false]) {
        let ma = true;
        let mb = true;
        for (let k = 0; k < 11 && (ma || mb); k++) {
          const v = horiz ? at(b + k, a) : at(a, b + k);
          if (v !== A[k]) ma = false;
          if (v !== B[k]) mb = false;
        }
        if (ma) p += 40;
        if (mb) p += 40;
      }
    }
  }
  // 4: the dark share away from 50 %
  let dark = 0;
  for (let i = 0; i < m.length; i++) dark += m[i];
  p += Math.floor(Math.abs((dark * 100) / m.length - 50) / 5) * 10;
  return p;
}

export function encodeQR(text, { ecl = 'M', mask = -1, minVersion = 1 } = {}) {
  if (!(ecl in ECL_BITS)) throw new Error(`encodeQR: error correction ${ecl} (L or M)`);
  const bytes = utf8(String(text));
  let version = Math.max(1, minVersion);
  for (; version <= 10; version++) {
    const need = 4 + (version <= 9 ? 8 : 16) + bytes.length * 8;
    if (need <= dataCapacity(version, ecl) * 8) break;
  }
  if (version > 10) throw new Error(`encodeQR: ${bytes.length} bytes is too long`);
  const codewords = interleave(dataCodewords(bytes, version, ecl), version, ecl);
  const base = new Grid(version);
  drawFunctionPatterns(base);
  drawData(base, codewords);
  let best = null;
  for (let k = 0; k < 8; k++) {
    if (mask >= 0 && k !== mask) continue;
    const G = new Grid(version);
    G.m.set(base.m);
    G.fn.set(base.fn);
    applyMask(G, k);
    drawFormat(G, ecl, k);
    const score = mask >= 0 ? 0 : penalty(G.m, G.size);
    if (!best || score < best.score) best = { score, G, k };
  }
  return { version, size: best.G.size, ecl, mask: best.k, modules: best.G.m };
}

// An SVG path of the dark modules, one unit each, inside a quiet zone of
// `border` units (the viewBox is size + 2 * border square). Runs along a row
// are merged into one rectangle.
export function qrPath(qr, border = 4) {
  const S = qr.size;
  let d = '';
  for (let y = 0; y < S; y++) {
    let x = 0;
    while (x < S) {
      if (!qr.modules[y * S + x]) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < S && qr.modules[y * S + x + w]) w++;
      d += `M${x + border} ${y + border}h${w}v1h${-w}z`;
      x += w;
    }
  }
  return d;
}
