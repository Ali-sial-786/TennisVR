// The clothes over the body in motion (fourth audit: a running player's
// thighs burst through the front of her skirt as two skin-coloured holes).
// The covered limbs are measured against the skinned cloth over real match
// poses, not in a standing portrait: the skirt over the thighs, the shirt's
// hem over the shorts and the skirt's yoke.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyPoses } from './helpers/bodyPoses.js';
import { garment, skinned, worstOutside } from './helpers/clothFit.js';
import { BONE, DIM } from '../src/character/skeleton.js';
import { SLEEVE_BONE } from '../src/character/sleeveMesh.js';
import { buildBody } from '../src/character/bodyMesh.js';
import { CAST, castKit } from '../src/character/cast.js';

const k = DIM.pelvisHeight / 0.995;
const NAMES = Object.keys(CAST);
const { all } = bodyPoses({ seconds: 30, keep: 1 });
const spread = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / Math.min(n, list.length))]);
const match = spread(all.filter((p) => p.label.startsWith('match')), 110);
const extreme = spread(all.filter((p) => !p.label.startsWith('match')), 110);
const bodies = new Map(NAMES.map((n) => [n, buildBody(castKit(n))]));

function parts(body) {
  const P = body.geometry.attributes.position;
  const SI = body.geometry.attributes.skinIndex;
  const { torso, skirt, legs, hem } = body.parts;
  const thigh = [];
  for (let v = legs[0]; v < legs[2]; v++) if (P.getY(v) > -0.05 && P.getY(v) < 0.3 * k && (SI.array[v * 4] === BONE.thighHit || SI.array[v * 4] === BONE.thighOff)) thigh.push(v);
  return { P, thigh, torso, skirt, hem };
}
// points on the legs' surface between two heights (m down the thigh), and where a pose puts them
function bareThigh(body, y0, y1) {
  const P = body.geometry.attributes.position;
  const I = body.geometry.index.array;
  const [from, to] = [body.parts.legs[0], body.parts.legs[2]];
  const list = [];
  const id = new Map();
  const at = (v) => id.get(v) ?? (id.set(v, list.length), list.push(v) - 1);
  const pts = [];
  const seen = new Set();
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[t + e];
      const b = I[t + ((e + 1) % 3)];
      if (a < from || a >= to || b < from || b >= to || a > b || seen.has(a * 65536 + b)) continue;
      seen.add(a * 65536 + b);
      const [ya, yb] = [P.getY(a), P.getY(b)];
      for (const y of [y0 + 0.0005, y0 + (y1 - y0) * 0.35, y0 + (y1 - y0) * 0.7, y1]) if ((ya - y) * (yb - y) <= 0 && Math.abs(ya - yb) > 1e-5) pts.push([at(a), at(b), (y - ya) / (yb - ya)]);
    }
  const at3 = (pose) => {
    const q = skinned(body, list, pose);
    const out = new Float32Array(pts.length * 3);
    pts.forEach(([a, b, u], i) => {
      for (let c = 0; c < 3; c++) out[i * 3 + c] = q[a * 3 + c] * (1 - u) + q[b * 3 + c] * u;
    });
    return out;
  };
  return { n: pts.length, at: at3 };
}
// two players of one shape have one fit
const shape = (body) => {
  let h = body.geometry.attributes.position.count;
  const a = body.geometry.attributes.position.array;
  for (const r of [body.parts.torso, body.parts.skirt, body.parts.legs]) for (let i = r[0] * 3; i < r[r.length - 1] * 3; i++) h = (h * 31 + Math.round(a[i] * 1e5)) | 0;
  return h;
};
const shapes = (names) => [...new Map(names.map((n) => [shape(bodies.get(n)), n])).values()];

test('the skirt covers the thighs in every match pose (2 mm), and nearly so in the extremes; what it covers is not skin', () => {
  const wearers = NAMES.filter((n) => bodies.get(n).parts.skirt[1] > bodies.get(n).parts.skirt[0]);
  assert.ok(wearers.length >= 4, `skirts and dresses: ${wearers}`);
  const names = shapes(wearers);
  for (const name of names) {
    const body = bodies.get(name);
    const { P, skirt } = parts(body);
    const G = garment(body, (v) => v >= skirt[0] && v < skirt[1] && P.getY(v) > 0.7016 * k);
    assert.ok(G.tri.length > 300, 'the cloth');
    // (a leg's vertices are down its thigh: y from the hip joint. All its skin: from the fitted shorts' end on)
    // (and between its vertices, down to a centimetre above the hem)
    const covered = bareThigh(body, 0.2152 * k, 0.272 * k);
    assert.ok(covered.n > 80, `${covered.n} points of bare thigh`);
    for (const p of match) {
      const out = worstOutside(G, skinned(body, G.list, p), covered.at(p), 0.002);
      assert.equal(out.length, 0, `${name}, ${p.label}: ${out.length} points, ${((out[0]?.[0] || 0) * 1000).toFixed(1)} mm`);
    }
    let bad = 0;
    for (const p of extreme) {
      const out = worstOutside(G, skinned(body, G.list, p), covered.at(p), 0.002);
      if (!out.length) continue;
      bad++;
      assert.ok(out[0][0] < 0.008, `${name}, ${p.label}: ${(out[0][0] * 1000).toFixed(1)} mm`);
    }
    assert.ok(bad <= 3, `${bad} of ${extreme.length} extreme poses`);
  }
  // and above that it wears shorts of the skirt's own cloth: whatever the pose, no skin can show there
  for (const name of wearers) {
    const body = bodies.get(name);
    const { P, thigh, skirt } = parts(body);
    const C = body.geometry.attributes.color;
    const hue = (i) => {
      const s = C.getX(i) + C.getY(i) + C.getZ(i) || 1;
      return [C.getX(i) / s, C.getY(i) / s, C.getZ(i) / s];
    };
    let ref = -1;
    for (let v = skirt[0]; v < skirt[1] && ref < 0; v++) if (P.getY(v) > 0.8 * k && P.getY(v) < 0.9 * k && P.getX(v) > 0.17) ref = v;
    const r = hue(ref);
    let n = 0;
    for (const v of thigh) {
      if (P.getY(v) > 0.2151 * k) continue;
      n++;
      const h = hue(v);
      assert.ok(Math.hypot(h[0] - r[0], h[1] - r[1], h[2] - r[2]) < 0.06, `${name}: the covered thigh at ${P.getY(v).toFixed(3)} is ${h.map((x) => x.toFixed(2))}, the skirt ${r.map((x) => x.toFixed(2))}`);
    }
    assert.ok(n > 60);
  }
});

test('the shirt hangs over the shorts and the skirt of the whole cast in match play', () => {
  for (const name of shapes(NAMES)) {
    const body = bodies.get(name);
    const { P, thigh, torso, skirt, hem } = parts(body);
    const G = garment(body, (v) => v >= torso[0] && v < torso[1] && P.getY(v) >= hem - 1e-6 && P.getY(v) < 1.25 * k);
    const under = thigh.filter((v) => P.getY(v) < 0.12); // (lower down, a raised thigh stands in front of the belly: no burst)
    for (let v = skirt[0]; v < skirt[1]; v++) under.push(v);
    let bad = 0;
    for (const p of spread(match, 70)) {
      const out = worstOutside(G, skinned(body, G.list, p), skinned(body, under, p), 0.002).filter(([d]) => d < 0.03);
      if (!out.length) continue;
      bad++;
      assert.ok(out[0][0] < 0.005, `${name}, ${p.label}: ${(out[0][0] * 1000).toFixed(1)} mm`);
    }
    assert.ok(bad <= 6, `${name}: ${bad} poses`);
  }
});

// (last pass: with the tossing arm up a dark sliver of the bare arm stood out of the shirt by the neck, and
// its biceps out of the hem. The sleeve comes up to 3.7 cm down the arm there, as the shoulder blade rises)
test('the sleeves cover the bare arm in every pose with an arm up: serve, smash, on the run', () => {
  const el = (p, b, i) => p.m[b].elements[i];
  // (the upper arm's direction along the chest's own up)
  const lift = (p, b) => [0, 1, 2].reduce((s, i) => s + el(p, b, 4 + i) * el(p, BONE.chest, 4 + i), 0);
  for (const [bone, full] of [[BONE.upperArmHit, SLEEVE_BONE.hitFull], [BONE.upperArmOff, SLEEVE_BONE.offFull]]) {
    const up = all.filter((p) => lift(p, bone) > 0.2);
    assert.ok(up.length > 60, `${up.length} poses with the arm up`);
    const poses = [...spread(up, 24), ...spread(up.filter((p) => lift(p, bone) > 0.6), 12)];
    let most = 0;
    for (const name of shapes(NAMES)) {
      const body = bodies.get(name);
      const { P, torso } = parts(body);
      const SI = body.geometry.attributes.skinIndex;
      const has = (b) => b >= full - 1 && b <= full;
      const own = (v) => has(SI.getX(v)) || has(SI.getY(v));
      // (out of the shirt: out of the sleeve and of the trunk both)
      const S = garment(body, own);
      const T = garment(body, (v) => v >= torso[0] && v < torso[1] && P.getY(v) > 1.25 * k);
      assert.ok(S.tri.length > 800 && T.tri.length > 800, `the cloth: ${S.tri.length} ${T.tri.length}`);
      // the arm's surface from its hidden end to where the hem can be, every centimetre
      const I = body.geometry.index.array;
      const list = [];
      const at = (v) => (list.includes(v) ? list.indexOf(v) : list.push(v) - 1);
      const pts = [];
      for (let t = 0; t < I.length; t += 3)
        for (let e = 0; e < 3; e++) {
          const [a, b] = [I[t + e], I[t + ((e + 1) % 3)]];
          if (SI.getX(a) !== bone || SI.getX(b) !== bone || P.getY(b) - P.getY(a) < 1e-4) continue;
          for (let y = 0.07; y < 0.165; y += 0.01) if (P.getY(a) <= y && P.getY(b) > y) pts.push([at(a), at(b), (y - P.getY(a)) / (P.getY(b) - P.getY(a)), y]);
        }
      assert.ok(pts.length > 60, `${pts.length} points`);
      for (const p of poses) {
        // how far the sleeve has come down the arm
        const slide = [0, 1, 2].reduce((s, i) => s + (el(p, full, 12 + i) - el(p, bone, 12 + i)) * el(p, bone, 4 + i), 0);
        most = Math.max(most, slide);
        const q = skinned(body, list, p);
        const xyz = [];
        for (const [a, b, u, y] of pts) if (y - slide < 0.118 * k) for (let c = 0; c < 3; c++) xyz.push(q[a * 3 + c] * (1 - u) + q[b * 3 + c] * u);
        let out = worstOutside(S, skinned(body, S.list, p), xyz, 0.001);
        if (out.length) {
          const bare = new Set(worstOutside(T, skinned(body, T.list, p), xyz, 0.001).map((o) => o[1]));
          out = out.filter((o) => bare.has(o[1]));
        }
        assert.equal(out.length, 0, `${name}, ${p.label}: ${out.length} points, ${((out[0]?.[0] || 0) * 1000).toFixed(1)} mm out of the sleeve`);
      }
    }
    assert.ok(most > 0.02 && most < 0.045, `the sleeve comes ${(most * 1000).toFixed(0)} mm down the arm`);
  }
});

test('the hems cost nothing that matters: four bones a vertex that sum to 1, the body with its racket under 16k triangles', () => {
  for (const name of NAMES) {
    const body = bodies.get(name);
    const W = body.geometry.attributes.skinWeight;
    for (let v = 0; v < W.count; v++) {
      const s = W.getX(v) + W.getY(v) + W.getZ(v) + W.getW(v);
      assert.ok(Math.abs(s - 1) < 0.01, `${name}: vertex ${v} weighs ${s}`);
    }
    assert.ok(body.triangles <= 14948, `${name}: ${body.triangles}`); // (the racket: 1,052)
  }
});
