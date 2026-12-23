// Polish pass 2, the venue (docs/dev/STATUS.md "Polish pass 2: venue"),
// checked without a GPU: the partners' boards in the atlas and around the
// court, the skyline and the shade lift per session, the players' silhouette
// shadow, the ball's fuzz rim, the crowd's hush, and what the Performance
// tier's light venue leaves out (tierFx venueExtras).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';

installFakeDom();

const { REGION, SPONSORS, ATLAS, regionAspect } = await import('../src/world/branding.js');
const { screenLogos } = await import('../src/world/stadium.js');
const { SESSIONS } = await import('../src/world/timeOfDay.js');
const { TOD_UNIFORMS } = await import('../src/world/todUniforms.js');
const { createSky } = await import('../src/world/sky.js');
const { bodyShadowAlpha, BODY_SHADOW, SHADOW_ATLAS, ShadowQuads, REGION: SREGION } = await import('../src/world/playerShadow.js');
const { XR_TIERS, tierFx } = await import('../src/app/perfGovernor.js');

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('partners: six distinct fictional marks, each in its own atlas region clear of every other', () => {
  assert.equal(SPONSORS.length, 6);
  assert.equal(new Set(SPONSORS.map((s) => s.name)).size, 6);
  assert.ok(!SPONSORS.some((s) => /TENNISVR/.test(s.name)), 'not the event again');
  const names = Object.keys(REGION);
  for (const sp of SPONSORS) {
    const r = REGION[sp.region];
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.w <= ATLAS && r.y + r.h <= ATLAS, sp.id);
    assert.ok(regionAspect(r) > 4 && regionAspect(r) < 12, `${sp.id}: a board's aspect`);
    for (const n of names) if (n !== sp.region) assert.ok(!overlap(r, REGION[n]), `${sp.region} overlaps ${n}`);
    assert.ok(sp.accent || (sp.bg && sp.ink), `${sp.id}: its own colours or white on the accent`);
  }
});

test('partners: around the court, not the event on every surface (windscreens, fascia, a bench)', async () => {
  // each side screen: one board the event's, one a partner's; the back screens stay the event's, tone on tone
  for (const si of [0, 1]) {
    const words = screenLogos(si).filter((l) => !l.emblem);
    assert.equal(words.length, 2);
    assert.equal(words.filter((l) => l.sponsor).length, 1, `side ${si}`);
  }
  assert.ok(screenLogos(3).every((l) => !l.sponsor && l.tint < 0), 'behind the far baseline: tone on tone only');
  assert.equal(screenLogos(2).filter((l) => l.sponsor).length, 2, 'behind you: the event between two partners');
  // the merged venue samples every partner's region somewhere
  const { MeshBuilder } = await import('../src/world/builder.js');
  const { createStadium } = await import('../src/world/stadium.js');
  const b = new MeshBuilder();
  createStadium({ quality: 'high', atlas: null }).build(b, []);
  const used = new Set();
  for (let i = 0; i < b.uv.length; i += 2) {
    const x = b.uv[i] * ATLAS;
    const y = (1 - b.uv[i + 1]) * ATLAS;
    for (const sp of SPONSORS) {
      const r = REGION[sp.region];
      if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) used.add(sp.id);
    }
  }
  assert.ok(used.size >= 5, `partners on the venue: ${[...used]}`);
});

test('backdrop: the skyline is geometry beyond the far end, on the full venue only; the sky shader computes nothing for it', async () => {
  const { MeshBuilder } = await import('../src/world/builder.js');
  const { createStadium } = await import('../src/world/stadium.js');
  const far = {};
  for (const quality of ['high', 'low']) {
    const b = new MeshBuilder();
    createStadium({ quality, atlas: null }).build(b, []);
    let top = 0;
    let n = 0;
    for (let i = 0; i < b.pos.length; i += 3) {
      const r = Math.hypot(b.pos[i], b.pos[i + 2]);
      if (r < 100) continue;
      n++;
      assert.ok(r < 200 && b.pos[i + 2] < 0, 'inside every camera\'s far plane, beyond the far end');
      top = Math.max(top, Math.atan2(b.pos[i + 1] - 1.7, Math.hypot(b.pos[i], b.pos[i + 2] - 12.6)));
    }
    far[quality] = { n, top: (top * 180) / Math.PI };
  }
  assert.equal(far.low.n, 0, 'the Performance venue: none');
  assert.ok(far.high.n > 500 && far.high.top > 16 && far.high.top < 27, `towers up to ${far.high.top.toFixed(1)} deg, over the 12-14 deg roof`);
  const sky = createSky({ quality: 'high', sunDir: { x: 0.5, y: 0.8, z: 0.3 } });
  assert.ok(!/uSkyline|atan\(/.test(sky.mesh.material.fragmentShader));
});

test('windscreens: every column of a side shares one set of rows (no T-junctions, no pinholes)', async () => {
  const { createStadium } = await import('../src/world/stadium.js');
  const st = createStadium({ quality: 'high', atlas: null });
  const p = st.windscreens.geometry.attributes.position;
  const byX = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!byX.has(k)) byX.set(k, new Map());
    const m = byX.get(k);
    const y = p.getY(i).toFixed(3);
    m.set(y, (m.get(y) || 0) + 1);
  }
  for (const [k, ys] of byX) {
    const n = [...ys.values()].filter((v) => v % 2 !== 0).length;
    // an inner vertex is met from both sides: 4 uses inside, 2 at the top and foot (the tunnel gap aside)
    if (!/,1[2-6]\./.test(k) && !/,-1[2-6]\./.test(k)) assert.equal(n, 0, k);
  }
});

test('light: the stands in shade get the bounce (shade lift) at every session; the ball a fuzz rim', () => {
  for (const t of ['day', 'golden', 'night']) {
    const s = SESSIONS[t];
    assert.ok(s.venue.lift >= 1 && s.venue.lift <= 1.5, `${t} lift ${s.venue.lift}`);
    assert.ok(s.ball.rim > 0 && s.ball.rim <= 1, `${t} rim`);
  }
  assert.ok(SESSIONS.day.venue.lift > 1.2 && SESSIONS.golden.venue.lift >= SESSIONS.day.venue.lift, 'day and golden lift the shade most');
  assert.ok(TOD_UNIFORMS.uShadeLift, 'one shared uniform (the venue and the crowd)');
});

test('the world writes the shade lift per session and hushes the crowd while the ball flies', async () => {
  // (createWorld needs a real canvas: its source holds the two writes)
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/world/world.js', import.meta.url), 'utf8');
  assert.ok(src.includes('tod.uShadeLift.value = V.lift'), 'the session\'s lift');
  assert.ok(/look\.hush = v > 2\.5/.test(src) && src.includes('crowd.hush(look.hush)'), 'the hush from the look target\'s speed');
  const { createCrowd } = await import('../src/world/crowd.js');
  const c = createCrowd([{ x: 0, y: 3, z: -19, yaw: 0, row: 1, centre: 1, long: false, side: 3, section: 1, along: 0 }], { quality: 'high', tod: TOD_UNIFORMS });
  assert.equal(c.uniforms.uShadeLift, TOD_UNIFORMS.uShadeLift, 'the crowd shares the venue\'s lift');
  c.hush(0.7);
  assert.equal(c.uniforms.uHush.value, 0.7);
});

test('shadows: a sun shadow is a standing player\'s silhouette, its feet where the body stands', () => {
  const a = bodyShadowAlpha();
  const W = SHADOW_ATLAS.body[2];
  const H = SHADOW_ATLAS.body[3];
  const at = (u, v) => a[(Math.floor(v * H) * W + Math.floor(u * W)) * 4 + 3];
  assert.ok(at(0.5, BODY_SHADOW.feetV) > 200, 'the feet\'s contact is dark');
  assert.ok(at(0.5, BODY_SHADOW.feetV * 0.45) > 60, 'the torso');
  assert.ok(at(0.5, BODY_SHADOW.feetV * 0.07) > 40, 'the head');
  assert.ok(at(0.06, BODY_SHADOW.feetV * 0.45) < 10, 'narrower than the quad');
  for (let j = 0; j < H; j++) assert.equal(a[(j * W) * 4 + 3], 0, 'border clear');
  // a long blob (the presenter's / castPlayerShadow's) draws the silhouette; a round one the blob
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64), opacity: 0.5 }));
  const Q = new ShadowQuads(blob.material.map);
  const across = 0.5;
  const len = 1.26;
  blob.scale.set(across, 1, across + len);
  blob.updateMatrixWorld();
  Q.setFromBlob(0, blob);
  assert.equal(Q.region[0], SREGION.body);
  // the feet: len / 2 behind the quad's centre; their v there is feetV
  const zf = -(len / 2) / (across + len);
  const v0 = Q.uv[1] * SHADOW_ATLAS.height; // corner 0 (z = -0.5)
  const v2 = Q.uv[5] * SHADOW_ATLAS.height; // corner 2 (z = +0.5)
  const vAt = (z) => v0 + ((z + 0.5) * (v2 - v0));
  assert.ok(Math.abs(vAt(zf) - (SHADOW_ATLAS.body[1] + BODY_SHADOW.feetV * H)) < 1.5, `feet at ${vAt(zf)}`);
  blob.scale.set(0.6, 1, 0.7);
  blob.updateMatrixWorld();
  Q.setFromBlob(0, blob);
  assert.equal(Q.region[0], SREGION.blob, 'a round blob stays a blob (in the air, in shade)');
});

test('tiers: the Performance tier\'s light venue leaves the venue\'s extras out (tierFx venueExtras)', () => {
  for (const t of XR_TIERS) assert.equal(tierFx(t.id).venueExtras, t.venue === 'high', t.id);
});
