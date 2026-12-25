// The venue's colour pipeline and court furniture, checked without a GPU:
// the tone curve leaves everything below its shoulder alone and only rolls
// highlights off (hue kept), every interface material opts out of it, the
// bounce light takes the court's hue at the old brightness, and the
// furniture is closed, outward-facing geometry within its triangle budget
// (lighter on the Performance venue).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { GRADE, encode, gradeCurve, applyGrade, bounceColor, LIGHT } from '../src/world/grade.js';
import { MeshBuilder, bevelBox } from '../src/world/builder.js';
import { addUmpireChair, addBench, addLineChair, furnitureShadows } from '../src/world/furniture.js';
import { BENCHES, LINE_CHAIRS, UMPIRE } from '../src/world/layout.js';

installFakeDom();

test('grade: identity below the shoulder, a monotone hue-keeping roll-off above it, never past white', () => {
  for (const c of [[0.02, 0.04, 0.1], [0.3, 0.5, 0.7], [GRADE.shoulder, 0.2, 0.1]]) {
    const o = gradeCurve(...c, { ...GRADE, exposure: 1 });
    c.forEach((v, i) => assert.ok(Math.abs(o[i] - v) < 1e-12, `${c} moved to ${o}`));
  }
  let prev = 0;
  for (let v = 0; v <= 4; v += 0.01) {
    const [r] = gradeCurve(v, v, v);
    assert.ok(r >= prev - 1e-12 && r <= 1, `grey ${v} -> ${r}`);
    prev = r;
  }
  // a sunlit yellow-white stays the same hue order, a little toward white
  const [r, g, b] = gradeCurve(1.3, 1.2, 0.4);
  assert.ok(r > g && g > b && r <= 1);
  assert.ok(b / r > 0.4 / 1.3, 'compressed highlights move a little toward white');
});

test('grade: the renderer gets the custom curve in every lit shader (no post pass)', () => {
  const r = { outputColorSpace: null, toneMapping: null, toneMappingExposure: 0 };
  applyGrade(r);
  assert.equal(r.outputColorSpace, THREE.SRGBColorSpace);
  assert.equal(r.toneMapping, THREE.CustomToneMapping);
  assert.equal(r.toneMappingExposure, GRADE.exposure);
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  assert.ok(/vec3 CustomToneMapping\( vec3 color \) \{\n\tcolor \*= toneMappingExposure;/.test(chunk), 'patched once');
  assert.ok(!chunk.includes('vec3 CustomToneMapping( vec3 color ) { return color; }'));
  applyGrade(r); // idempotent
  assert.equal(THREE.ShaderChunk.tonemapping_pars_fragment, chunk);
});

// Every material made by the interface (menus, boards, captions, cards, the
// tutorial panel, the presenter's markers) and the ball opts out of the
// tone curve: their colours are designed in display space.
test('grade: interface materials and the ball have toneMapped: false', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const files = [...fs.readdirSync(path.join(root, 'src/ui')).filter((f) => f.endsWith('.js')).map((f) => `src/ui/${f}`), 'src/game/presenter.js', 'src/world/ballView.js'];
  let n = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const re = /new THREE\.(Mesh\w*Material|SpriteMaterial)\(/g;
    let m;
    while ((m = re.exec(src))) {
      // the constructor's argument, up to its closing parenthesis
      let depth = 1;
      let i = m.index + m[0].length;
      while (depth > 0 && i < src.length) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')') depth--;
        i++;
      }
      const args = src.slice(m.index, i);
      const line = src.slice(0, m.index).split('\n').length;
      // the ball's blob shadow is a dark decal on the court: it grades with it
      if (f.endsWith('ballView.js') && /blobTexture/.test(args)) continue;
      assert.ok(/toneMapped:\s*false/.test(args), `${f}:${line} ${m[1]} without toneMapped: false`);
      n++;
    }
  }
  assert.ok(n >= 10, `found ${n} interface materials`);
});

test('grade: the bounce light takes each surface hue at the same brightness', () => {
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const ref = lum(new THREE.Color(LIGHT.ground));
  const cs = ['hard', 'clay', 'grass'].map((id) => bounceColor(id));
  for (const c of cs) assert.ok(Math.abs(lum(c) - ref) < 1e-6);
  assert.ok(cs[1].r > cs[1].b && cs[1].r > cs[0].r, 'clay bounce is warm');
  assert.ok(cs[0].b > cs[1].b, 'hard bounce is cooler than clay');
});

// every triangle wound so that its face normal agrees with its vertex
// normals (front faces outward under back-face culling)
function inwardCount(b, from = 0) {
  const p = b.pos;
  const n = b.nor;
  let bad = 0;
  const v = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  for (let t = from; t < b.idx.length; t += 3) {
    const [a, c, d] = [b.idx[t], b.idx[t + 1], b.idx[t + 2]].map(v);
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const fn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (fn[0] ** 2 + fn[1] ** 2 + fn[2] ** 2 < 1e-16) continue;
    let dot = 0;
    for (let k = 0; k < 3; k++) {
      const i = b.idx[t + k];
      dot += fn[0] * n[i * 3] + fn[1] * n[i * 3 + 1] + fn[2] * n[i * 3 + 2];
    }
    if (dot <= 0) bad++;
  }
  return bad;
}

test('furniture: bevelled boxes are closed and outward, 44 triangles', () => {
  const g = bevelBox(0.5, 0.08, 0.4, 0.03);
  assert.equal(g.index.count / 3, 44);
  const b = new MeshBuilder();
  b.addGeometry(g, new THREE.Matrix4(), 0xffffff);
  assert.equal(inwardCount(b), 0);
  // closed: every edge is shared by exactly two triangles
  const edges = new Map();
  const ix = g.index.array;
  for (let t = 0; t < ix.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = ix[t + k];
      const c = ix[t + ((k + 1) % 3)];
      const key = a < c ? `${a},${c}` : `${c},${a}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  for (const [e, count] of edges) assert.equal(count, 2, `edge ${e} used ${count}x`);
});

test('furniture: real shapes within budget, lighter on the Performance venue, outward-facing', () => {
  const counts = {};
  for (const lod of ['high', 'low']) {
    const tri = {};
    for (const [name, fn] of [
      ['umpire', (b) => addUmpireChair(b)],
      ['bench', (b) => addBench(b, BENCHES[0])],
      ['line', (b) => addLineChair(b, LINE_CHAIRS[0])],
    ]) {
      const b = new MeshBuilder();
      b.lod = lod;
      fn(b);
      tri[name] = b.idx.length / 3;
      assert.ok(b.pos.every(Number.isFinite) && b.nor.every(Number.isFinite), `${name}/${lod}: finite`);
      assert.equal(inwardCount(b), 0, `${name}/${lod}: inward triangles`);
    }
    counts[lod] = tri.umpire + BENCHES.length * tri.bench + LINE_CHAIRS.length * tri.line;
    if (lod === 'high') {
      assert.ok(tri.umpire <= 1200, `umpire chair ${tri.umpire}`);
      assert.ok(tri.bench <= 1400, `bench ${tri.bench}`);
      assert.ok(tri.line <= 160, `line chair ${tri.line}`);
    }
  }
  assert.ok(counts.high <= 5300, `all furniture ${counts.high}`);
  assert.ok(counts.low <= counts.high * 0.5, `light venue ${counts.low} vs ${counts.high}`);
});

test('furniture: its baked ground shadows sit under it', () => {
  const { boxes, contact } = furnitureShadows();
  assert.ok(boxes.length > 10 && contact.length > 10);
  for (const [x0, x1, z0, z1, h0, h1, v] of boxes) assert.ok(x0 < x1 && z0 < z1 && h0 < h1 && v > 0 && v < 1);
  // a contact patch under the umpire chair and under every bench and line chair
  const near = (x, z) => contact.some(([cx, cz, rx, rz]) => Math.abs(cx - x) <= rx && Math.abs(cz - z) <= rz);
  assert.ok(near(UMPIRE.x, UMPIRE.z));
  for (const bn of BENCHES) assert.ok(near(bn.x, bn.z));
  for (const lc of LINE_CHAIRS) assert.ok(near(lc.x, lc.z));
});

test('the encoding of every pixel: within 0.52 of 255 of sRGB from black to white, rising, and what the shaders are given', () => {
  let last = -1;
  for (let i = 0; i <= 20000; i++) {
    const x = (i / 20000) ** 3;
    const y = encode(x);
    const srgb = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    assert.ok(Math.abs(y - srgb) * 255 < 0.52, `${x}: ${y * 255} for ${srgb * 255}`);
    assert.ok(y >= last - 1e-9);
    last = y;
  }
  assert.ok(encode(4) > 1, 'over white stays over white: the framebuffer clamps it');
  applyGrade({});
  const glsl = /vec4 sRGBTransferOETF[\s\S]*?\n\}/.exec(THREE.ShaderChunk.colorspace_pars_fragment)[0];
  assert.ok(!/pow/.test(glsl));
  const at = (x) => {
    const js = /return vec4\( (max\([\s\S]*) , value\.a \);/.exec(glsl.replace(' ), value.a );', ') , value.a );'))[1].replaceAll('value.rgb', 'x').replaceAll('max(', 'Math.max(').replaceAll('min(', 'Math.min(');
    return new Function('x', 's', `return ${js};`)(x, Math.sqrt(x));
  };
  for (const x of [0, 0.0005, 0.002, 0.18, 0.5, 1, 3]) assert.ok(Math.abs(at(x) - encode(x)) < 1e-12, `${x}`);
});
