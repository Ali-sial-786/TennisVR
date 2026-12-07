// The landing page's QR encoder (src/ui/qr.js) against known vectors: the
// Reed-Solomon codewords of the standard's worked example, a whole symbol
// module for module as an independent encoder (python-qrcode 8, byte mode,
// version 3-M, mask 5) makes it for the published address, and the
// structure every symbol must have. (During development every version 1-10
// at L and M, auto and fixed masks, was also decoded with ZXing.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQR, rsEncode, qrPath, penalty } from '../src/ui/qr.js';

const URL = 'https://ali-sial-786.github.io/TennisVR/';
// python-qrcode: QRCode(version=3, error_correction=M, mask_pattern=5,
// border=0).add_data(URL bytes, optimize=0): each row as hex, the leftmost
// module the most significant of 29 bits
const REF_V3_M_MASK5 = ['1fc4847f', '105e9541', '175f635d', '1754395d', '1748535d', '104bc041', '1fd5557f', '183700', '105a4ace', '18d2fb6', 'ae1a4b0', '110637e8', 'ae15261', '1ea9b253', '16dbf0fc', '152001c5', 'c572b0c', '1424b677', '1e5e36f9', '172697a0', '176a7df7', '154f18', '1fcf3b5c', '10487510', '1743d3fa', '17496e8d', '174f77fe', '1043e0bd', '1fd30894'];

const row = (q, y) => Array.from(q.modules.slice(y * q.size, (y + 1) * q.size)).join('');

test('qr: Reed-Solomon codewords of the standard example (HELLO WORLD, 1-M)', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsEncode(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('qr: the published address, module for module as an independent encoder', () => {
  const q = encodeQR(URL, { ecl: 'M', mask: 5 });
  assert.equal(q.version, 3);
  assert.equal(q.size, 29);
  for (let y = 0; y < 29; y++) assert.equal(row(q, y), parseInt(REF_V3_M_MASK5[y], 16).toString(2).padStart(29, '0'), `row ${y}`);
});

test('qr: structure: finders, timing, the dark module, format bits naming the mask', () => {
  for (const [text, ecl] of [
    [URL, 'M'],
    ['https://192.168.1.20:5173/', 'L'],
    ['x'.repeat(150), 'M'], // version 8+: two EC groups, version info
  ]) {
    const q = encodeQR(text, { ecl });
    const S = q.size;
    const at = (x, y) => q.modules[y * S + x];
    // finders: 7 x 7 rings in three corners
    for (const [ox, oy] of [
      [0, 0],
      [S - 7, 0],
      [0, S - 7],
    ]) {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const d = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        assert.equal(at(ox + x, oy + y), d === 2 ? 0 : 1, `${text.slice(0, 10)} finder at ${ox},${oy}`);
      }
    }
    // timing between them
    for (let i = 8; i < S - 8; i++) {
      assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0);
      assert.equal(at(6, i), i % 2 === 0 ? 1 : 0);
    }
    assert.equal(at(8, S - 8), 1, 'the dark module');
    // the format bits (both copies) decode to the chosen level and mask
    let bits = 0;
    for (let i = 0; i <= 5; i++) bits |= at(8, i) << i;
    bits |= at(8, 7) << 6;
    bits |= at(8, 8) << 7;
    bits |= at(7, 8) << 8;
    for (let i = 9; i < 15; i++) bits |= at(14 - i, 8) << i;
    let bits2 = 0;
    for (let i = 0; i < 8; i++) bits2 |= at(S - 1 - i, 8) << i;
    for (let i = 8; i < 15; i++) bits2 |= at(8, S - 15 + i) << i;
    assert.equal(bits, bits2, 'the two copies agree');
    const f = (bits ^ 0x5412) >>> 10;
    assert.equal(f & 7, q.mask);
    assert.equal(f >>> 3, ecl === 'L' ? 1 : 0);
    // and the path draws every dark module once
    const d = qrPath(q, 4);
    let area = 0;
    for (const m of d.matchAll(/h(\d+)/g)) area += Number(m[1]);
    assert.equal(area, q.modules.reduce((a, b) => a + b, 0));
  }
});

test('qr: the auto mask is the lowest penalty; the version grows with the text; too long throws', () => {
  const auto = encodeQR(URL);
  for (let k = 0; k < 8; k++) {
    const q = encodeQR(URL, { mask: k });
    assert.ok(penalty(auto.modules, auto.size) <= penalty(q.modules, q.size), `mask ${k}`);
  }
  assert.equal(encodeQR('a').version, 1);
  assert.equal(encodeQR('a'.repeat(14), { ecl: 'M' }).version, 1);
  assert.equal(encodeQR('a'.repeat(15), { ecl: 'M' }).version, 2);
  assert.equal(encodeQR('a'.repeat(213), { ecl: 'M' }).version, 10);
  assert.throws(() => encodeQR('a'.repeat(400)));
  // UTF-8: a non-ASCII address takes its bytes
  assert.ok(encodeQR('https://example.com/é').version >= 2);
});
