// The ninth audit's look, checked without a GPU: the shirt's crease texture, the crisp colour edges on the body
// (coincident rings), the baked edge of the roof's shade on the two sunlit stands, the gap between a menu row's
// label and its value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, fakeContext2D } from './helpers/fakeDom.js';

installFakeDom();

const { creaseTexture, CREASE } = await import('../src/character/shirtCreases.js');
const { standSun, sunFactor, SHADOW_LEVEL } = await import('../src/world/sunlight.js');
const { rowFloor, rowFront, STANDS, WALL } = await import('../src/world/layout.js');
const { VRMenu, MIN_FONT } = await import('../src/ui/vrMenu.js');

test('the shirt\'s creases: one small texture, flat at its edge (skin and shorts read that), slopes both ways', () => {
  const t = creaseTexture();
  assert.equal(creaseTexture(), t, 'one for every body');
  const { data, width: n } = t.image;
  assert.equal(n, CREASE.size);
  assert.ok((n * n * 4 * 4) / 3 < 360000, 'with its mipmaps');
  let [lo, hi, bent] = [255, 0, 0];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [x, y] = [data[(j * n + i) * 4], data[(j * n + i) * 4 + 1]];
      if (i < 2 || j < 2 || i >= n - 2 || j >= n - 2) assert.ok(x === 128 && y === 128);
      lo = Math.min(lo, x, y);
      hi = Math.max(hi, x, y);
      if (Math.abs(x - 128) + Math.abs(y - 128) > 12) bent++;
    }
  assert.ok(lo < 90 && hi > 166, `${lo}..${hi}`);
  assert.ok(bent / (n * n) > 0.05 && bent / (n * n) < 0.5, `${((100 * bent) / n / n).toFixed(0)} % of it creased`);
});

test('the sunlit stands: six rows in the sun, the back ones in the shade of the roof; nothing changes on the court', () => {
  const chest = (row) => standSun(-WALL.x - rowFront(row) - 0.5, rowFloor(row) + 0.8, -2);
  for (let r = 1; r <= 4; r++) assert.ok(chest(r) > 0.8, `row ${r}: ${chest(r)}`);
  for (let r = 7; r < STANDS.rows; r++) assert.ok(chest(r) < SHADOW_LEVEL + 0.15, `row ${r}: ${chest(r)}`);
  for (const [x, z] of [[0, 0], [-6, -8], [5, 11], [-7.9, 3]]) assert.equal(standSun(x, 0.5, z), sunFactor(x, 0.5, z));
});

test('a menu row: at least 24 px between the label and the value (or its left chevron), the type never under MIN_FONT', () => {
  const ctx = fakeContext2D();
  const wide = (font, text) => {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)[1]);
    let w = 0;
    for (const ch of String(text)) w += /[A-Z0-9]/.test(ch) ? 0.7 : /[a-z]/.test(ch) ? 0.57 : 0.3;
    return w * size;
  };
  const drawn = [];
  const g = new Proxy(ctx, {
    get(t, k) {
      if (k === 'measureText') return (text) => ({ width: wide(t.font, text) });
      if (k === 'fillText') return (text, x, y, max = Infinity) => drawn.push({ text, x, w: Math.min(max, wide(t.font, text)), k: Math.min(1, max / wide(t.font, text)), align: t.textAlign, px: Number(/(\d+)px/.exec(t.font)[1]) });
      return Reflect.get(t, k);
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  const menu = new VRMenu({ items: [] });
  const r = { x: 64, y: 200, w: 896, h: 96 };
  for (const it of [
    { id: 'difficulty', kind: 'choice', label: 'Opponent', value: 'Beginner · Pemberton' },
    { id: 'difficulty', kind: 'choice', label: 'Opponent', value: 'Professional · Montgomery-Whitlock' },
    { id: 'city', label: 'City Championship', value: 'after Club Open' },
    { id: 'tour', label: 'Tournament', value: 'Club Open · win a trophy' },
    { id: 'x', nav: true, label: 'Play style', value: 'Assisted' },
  ]) {
    drawn.length = 0;
    menu._paintButton(g, it, r, false);
    const [label, value] = drawn;
    const left = value.x - value.w - (it.kind === 'choice' ? 30 + 20 : 0);
    assert.ok(left - (label.x + label.w) >= 24, `${it.label} / ${it.value}: ${(left - label.x - label.w).toFixed(0)} px`);
    assert.ok(value.px >= MIN_FONT && value.k > 0.8 && label.k > 0.8, `${it.value}: ${value.px} px x ${value.k.toFixed(2)}, the label x ${label.k.toFixed(2)}`);
  }
});
