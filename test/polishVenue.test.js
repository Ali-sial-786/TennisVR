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
const { bounceColor } = await import('../src/world/grade.js');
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
      assert.ok(r < 205 && b.pos[i + 2] < 0, 'inside every camera\'s far plane, beyond the far end');
      top = Math.max(top, Math.atan2(b.pos[i + 1] - 1.7, Math.hypot(b.pos[i], b.pos[i + 2] - 12.6)));
    }
    far[quality] = { n, top: (top * 180) / Math.PI };
  }
  assert.equal(far.low.n, 0, 'the Performance venue: none');
  assert.ok(far.high.n > 500 && far.high.top > 16 && far.high.top < 25, `towers up to ${far.high.top.toFixed(1)} deg, over the 12-14 deg roof`);
  // (sixth audit) a town on its hill over the clay, a line of woods over the grass, neither as tall as the city
  const { CROWNS } = await import('../src/world/crowns.js');
  const roofs = {};
  for (const id of CROWNS) {
    const b = new MeshBuilder();
    createStadium({ quality: 'high', atlas: null }).crown(b, id);
    let top = 0;
    for (let i = 0; i < b.pos.length; i += 3) {
      const r = Math.hypot(b.pos[i], b.pos[i + 2]);
      const d = Math.hypot(b.pos[i], b.pos[i + 2] - 12.6);
      if (r < 100) continue;
      assert.ok(r < 205 && b.pos[i + 2] < 0, `${id}: inside every camera's far plane`);
      top = Math.max(top, (Math.atan2(b.pos[i + 1] - 1.7, d) * 180) / Math.PI);
    }
    assert.ok(top > 12 && top <= far.high.top + 1e-9, `${id}: something on the horizon (${top.toFixed(1)} deg)`);
    // (ninth audit: the clay's trees and town, 2,500 more; the crowd by zone gave back 90,000 in stereo)
    assert.ok(b.idx.length / 3 < 11000 && b.vertexCount < 21500, `${id}: ${b.idx.length / 3} triangles`);
    assert.ok(b.pos.every(Number.isFinite) && b.nor.every(Number.isFinite));
    roofs[id] = b.idx.length;
  }
  assert.equal(new Set(Object.values(roofs)).size, 3, 'three different tops');
  const sky = createSky({ quality: 'high', sunDir: { x: 0.5, y: 0.8, z: 0.3 } });
  assert.ok(!/uSkyline|atan\(/.test(sky.mesh.material.fragmentShader));
});

test('MeshBuilder: spare room at the end of the buffers, written again without a new array', async () => {
  const THREE = await import('three');
  const { MeshBuilder, setTail } = await import('../src/world/builder.js');
  const quad = (b, x) => b.quad(new THREE.Vector3(x, 0, 0), new THREE.Vector3(x + 1, 0, 0), new THREE.Vector3(x + 1, 1, 0), new THREE.Vector3(x, 1, 0), 0xffffff);
  const b = new MeshBuilder();
  quad(b, 0);
  const mesh = b.build(null, null, 20);
  const g = mesh.geometry;
  const arrays = [g.attributes.position.array, g.index.array];
  assert.equal(g.drawRange.count, 6);
  const c = new MeshBuilder();
  quad(c, 5);
  quad(c, 9);
  setTail(mesh, c);
  assert.equal(g.drawRange.count, 18);
  assert.deepEqual([g.attributes.position.array, g.index.array].map((a, i) => a === arrays[i]), [true, true]);
  assert.equal(g.attributes.position.array[0], 0, 'what was built first stays');
  assert.equal(g.attributes.position.array[12], 5);
  assert.ok(Math.min(...g.index.array.slice(6, 18)) === 4 && Math.max(...g.index.array.slice(6, 18)) === 11);
  assert.deepEqual(g.attributes.position.updateRanges, [{ start: 12, count: 24 }], 'only the tail goes up again');
  const one = new MeshBuilder();
  quad(one, 7);
  setTail(mesh, one);
  assert.equal(g.drawRange.count, 12, 'a smaller one draws less');
  const big = new MeshBuilder();
  for (let i = 0; i < 6; i++) quad(big, i);
  assert.throws(() => setTail(mesh, big), /room/);
});

test('windscreens: every column of a side shares one set of rows (no T-junctions, no pinholes)', async () => {
  const { createStadium } = await import('../src/world/stadium.js');
  const st = createStadium({ quality: 'high', atlas: null });
  const p = st.windscreens.geometry.attributes.position;
  const byX = new Map();
  const { WALL } = await import('../src/world/layout.js');
  for (let i = 0; i < p.count; i++) {
    const proud = (d) => d > 1e-4 && d < 0.04;
    if (proud(WALL.x - Math.abs(p.getX(i))) || proud(WALL.z - Math.abs(p.getZ(i)))) continue; // (the low boards stand 2 cm proud of the fabric: stadium.js DADO)
    const k = `${p.getX(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!byX.has(k)) byX.set(k, new Map());
    const m = byX.get(k);
    const y = p.getY(i).toFixed(3);
    m.set(y, (m.get(y) || 0) + 1);
  }
  for (const [k, ys] of byX) {
    const [x, z] = k.split(',').map((v) => Math.abs(Number(v)));
    const rows = [...ys].sort((u, v) => u[0] - v[0]);
    // (sixth audit) a corner: the end wall runs on 3 cm behind the side wall, so each has a free edge there: one use at its top and foot, two in between
    const corner = x > WALL.x - 2e-3 && z > WALL.z - 2e-3;
    const n = (corner ? rows.slice(1, -1) : rows).filter(([, v]) => v % 2 !== 0).length;
    // an inner vertex is met from both sides: 4 uses inside, 2 at the top and foot (the tunnel gap aside)
    if (!/,1[2-6]\./.test(k) && !/,-1[2-6]\./.test(k)) assert.equal(n, 0, k);
  }
});

test('light: the stands in shade get the bounce (shade lift) at every session; the ball a fuzz rim', () => {
  for (const t of ['day', 'golden', 'night']) {
    const s = SESSIONS[t];
    assert.equal(s.venue.lift.length, 4, `${t}: a colour, and the share where the sun reaches`);
    assert.ok(s.venue.lift.every((v) => v >= 1), `${t} lift ${s.venue.lift}`);
    assert.ok(s.ball.rim > 0 && s.ball.rim <= 1, `${t} rim`);
  }
  // x the hemisphere, a surface facing the court: by day the shade has 0.7-1.3 of the albedo (it had 0.25:
  // dusk under a bright sun), golden hour 55-85 % of the day's and warm, night less than both
  const shade = (t) => {
    const L = SESSIONS[t].light;
    const sky = new THREE.Color(L.sky).multiplyScalar(L.skyIntensity);
    const ground = bounceColor('hard').multiplyScalar(L.ground * L.skyIntensity);
    const c = sky.add(ground).multiplyScalar(0.5 / Math.PI);
    return [c.r * SESSIONS[t].venue.lift[0], c.g * SESSIONS[t].venue.lift[1], c.b * SESSIONS[t].venue.lift[2]];
  };
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const [d, g, n] = ['day', 'golden', 'night'].map(shade);
  assert.ok(lum(d) > 0.5 && lum(d) < 1.3, `day ${lum(d).toFixed(2)}`);
  assert.ok(lum(g) / lum(d) > 0.55 && lum(g) / lum(d) < 1.1 && g[0] > g[2], `golden ${(lum(g) / lum(d)).toFixed(2)} of the day, ${g.map((v) => v.toFixed(2))}`);
  assert.ok(lum(n) < lum(d) * 0.85, `night ${lum(n).toFixed(2)}`);
  assert.ok(TOD_UNIFORMS.uShadeLift, 'one shared uniform (the venue and the crowd)');
});

test('the world writes the shade lift per session and hushes the crowd while the ball flies', async () => {
  // (createWorld needs a real canvas: its source holds the two writes)
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/world/world.js', import.meta.url), 'utf8');
  assert.ok(src.includes('tod.uShadeLift.value.fromArray(V.lift)'), 'the session\'s lift');
  assert.ok(src.includes("userData.setLight(time || 'day', hemi.color, hemi.groundColor)"), 'the walls\' light, on a session and on a surface');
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
  // (second audit: no box and no cut-off head) v of a height above the feet, 0..1 of the body
  const up = (h) => BODY_SHADOW.feetV - h * (BODY_SHADOW.feetV - BODY_SHADOW.headV);
  const wide = (h) => {
    let n = 0;
    for (let i = 0; i < W; i++) if (at((i + 0.5) / W, up(h)) > 80) n++;
    return (n / W) * BODY_SHADOW.width;
  };
  assert.ok(at(0.42, BODY_SHADOW.feetV) > 120, 'the feet\'s contact is dark');
  assert.ok(wide(0.93) > 0.12 && wide(0.93) < 0.3, `a head ${wide(0.93)} m wide`);
  assert.ok(wide(0.77) > wide(0.62) * 1.05 && wide(0.77) > wide(0.93) * 1.6, 'shoulders over a waist, wider than the head');
  for (let h = 0.3; h < 0.76; h += 0.02) assert.ok(Math.abs(wide(h + 0.02) - wide(h)) < 0.05, `a ledge at ${h.toFixed(2)}`);
  for (let i = 0; i < W; i++) assert.ok(at((i + 0.5) / W, 1.5 / H) < 12, 'the head fades out inside the texture, not at its edge');
  assert.ok(at(0.5, BODY_SHADOW.feetV * 0.45) > 60, 'the torso');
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
  const v0 = Q.uv[1] * SHADOW_ATLAS.height; // corner 0 (the quad is cut to the silhouette's own length)
  const v2 = Q.uv[5] * SHADOW_ATLAS.height; // corner 2
  const z0 = Q.pos[2];
  const z2 = Q.pos[8];
  const vAt = (z) => v0 + ((z * (across + len) - z0) / (z2 - z0)) * (v2 - v0);
  assert.ok(Math.abs(vAt(zf) - (SHADOW_ATLAS.body[1] + BODY_SHADOW.feetV * H)) < 1.5, `feet at ${vAt(zf)}`);
  blob.scale.set(0.6, 1, 0.7);
  blob.updateMatrixWorld();
  Q.setFromBlob(0, blob);
  assert.equal(Q.region[0], SREGION.blob, 'a round blob stays a blob (in the air, in shade)');
});

test('tiers: the Performance tier\'s light venue leaves the venue\'s extras out (tierFx venueExtras)', () => {
  for (const t of XR_TIERS) assert.equal(tierFx(t.id).venueExtras, t.venue === 'high', t.id);
});

test('windscreens: the walls beside and behind you lit by the court, easing down to the far wall, which stays dark; white lettering under any light', async () => {
  const { createStadium, WALL_LIGHT } = await import('../src/world/stadium.js');
  const w = createStadium({ quality: 'high', atlas: null }).windscreens;
  const g = w.geometry.attributes;
  const lum = (i) => 0.2126 * g.color.getX(i) + 0.7152 * g.color.getY(i) + 0.0722 * g.color.getZ(i);
  // the plain fabric at the top of the wall (no contact shade): the right wall level with you, at the far corner, the far wall
  const at = (f) => {
    const v = [];
    for (let i = 0; i < g.position.count; i++) if (g.position.getY(i) > 3.19 && f(g.position.getX(i), g.position.getZ(i))) v.push(lum(i));
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  for (const t of ['day', 'golden', 'night']) {
    const count = g.color.version;
    w.userData.setLight(t, new THREE.Color(0.4, 0.5, 0.8), new THREE.Color(0.3, 0.12, 0.05));
    assert.ok(g.color.version > count, 'written when the session changes');
    const right = at((x, z) => x > 9 && z > 4);
    const corner = at((x, z) => x > 9 && z < -18.2);
    const far = at((x, z) => z < -18.2 && Math.abs(x) < 4);
    assert.ok(right > 6 * far, `${t}: right ${right.toFixed(1)}, far ${far.toFixed(1)}`);
    assert.ok(corner < right * 0.4, `${t}: the far corner ${corner.toFixed(1)}`);
    // (measured at its top edge, which the last sun gilds at golden hour: WALL_LIGHT gild)
    assert.ok(far < (t === 'golden' ? 2.6 : 1.8), `${t}: the ball's backdrop stays as dark as its fabric: ${far.toFixed(2)}`);
    // the event's lettering behind you: colour x ink x the light on it comes out as WALL_LIGHT's ink, not the bounce's
    const L = WALL_LIGHT[t];
    let seen = 0;
    for (let i = 0; i < g.position.count; i++) {
      if (g.position.getZ(i) < 18.2 || Math.abs(g.position.getX(i)) > 3 || g.logoTint.getX(i) <= 0) continue;
      const k = [0.7, 0.62, 0.85].map((amb, c) => amb * g.color.array[i * 3 + c] * g.logoTint.array[i * 3 + c]);
      assert.ok(Math.abs(k[0] / k[1] - L.ink[0] / L.ink[1]) < 0.02 && Math.abs(k[2] / k[1] - L.ink[2] / L.ink[1]) < 0.02, `${t}: ${k}`);
      seen++;
    }
    assert.ok(seen >= 4);
  }
});

test('stands: the front row shows its head and shoulders over the parapet from the court', async () => {
  const { rowFloor, WALL } = await import('../src/world/layout.js');
  const { createStadium } = await import('../src/world/stadium.js');
  const { MeshBuilder } = await import('../src/world/builder.js');
  const b = new MeshBuilder();
  createStadium({ quality: 'high', atlas: null }).build(b, []);
  // the highest thing on the parapet of the right wall away from the aisles' rails (z 2..5)
  let top = 0;
  for (let i = 0; i < b.pos.length; i += 3) if (b.pos[i] > WALL.x - 0.15 && b.pos[i] < WALL.x + 0.14 && b.pos[i + 2] > 0.7 && b.pos[i + 2] < 6.8 && b.pos[i + 1] < 4) top = Math.max(top, b.pos[i + 1]);
  assert.ok(top <= WALL.height + 0.16, `the parapet's top ${top.toFixed(2)}`);
  // from the middle of the court and from behind the baseline's end, the sight line over it to the seat (0.55 m behind)
  for (const dist of [5, WALL.x]) {
    const cut = top + ((top - 1.7) / dist) * 0.66;
    assert.ok(rowFloor(0) + 0.9 > cut, `from ${dist} m: shoulders at ${(rowFloor(0) + 0.9).toFixed(2)}, cut at ${cut.toFixed(2)}`);
  }
});

test('windscreens: the far wall keeps the event\'s colour (navy, green) under every session\'s light', async () => {
  const { createStadium } = await import('../src/world/stadium.js');
  const { SURFACE_LOOK } = await import('../src/world/court.js');
  const w = createStadium({ quality: 'high', atlas: null }).windscreens;
  const g = w.geometry.attributes;
  let far = -1;
  for (let i = 0; i < g.position.count; i++) if (g.position.getZ(i) < -18.2 && g.position.getY(i) > 3.19 && Math.abs(g.position.getX(i)) < 4) far = i;
  for (const s of ['hard', 'clay', 'grass']) for (const t of ['day', 'golden', 'night']) {
    const L = SESSIONS[t].light;
    const sky = new THREE.Color(L.sky);
    const ground = bounceColor(s).multiplyScalar(L.ground);
    w.material.color.set(SURFACE_LOOK[s].windscreen);
    w.userData.setLight(t, sky, ground);
    const b = w.material.color;
    const c = [b.r * (sky.r + ground.r) * g.color.getX(far), b.g * (sky.g + ground.g) * g.color.getY(far), b.b * (sky.b + ground.b) * g.color.getZ(far)];
    const [top, next] = s === 'hard' ? [c[2], Math.max(c[0], c[1])] : [c[1], Math.max(c[0], c[2])];
    const own = s === 'hard' ? b.b / Math.max(b.r, b.g) : b.g / Math.max(b.r, b.b);
    // (golden hour gilds the hard court's navy up there: still the bluest of the three)
    assert.ok(top / next > own * (s === 'hard' && t === 'golden' ? 0.5 : 0.8), `${s} ${t}: ${(top / next).toFixed(2)} against the fabric's own ${own.toFixed(2)}`);
  }
});

test('third round: the net a blended grid that turns into an even tint before a cord is a fifth of a pixel; one draw, no depth', async () => {
  const { createNetMesh, NET_FADE, NET_VEIL } = await import('../src/world/net.js');
  const m = createNetMesh().material;
  assert.ok(m.transparent && !m.depthWrite && m.forceSinglePass && !m.alphaToCoverage);
  // (the filter keeps cords thinner than a pixel still; the tint a dark veil: about a third)
  assert.ok(NET_FADE.even >= 0.15 && NET_FADE.full <= 1.5 && NET_FADE.even < NET_FADE.full && NET_FADE.soft >= 1.2);
  const veil = 1 - (1 - 0.0032 / 0.042) ** (2 * NET_VEIL);
  assert.ok(veil > 0.28 && veil < 0.45, `the veil covers ${veil.toFixed(2)}`);
});

test('third round: by day the right stand throws one shade edge over the right half of the court, no sun through the stand, and the sun is most of the light', async () => {
  const { sunVisibility } = await import('../src/world/sunlight.js');
  const vis = (x, z) => sunVisibility(x, 0.01, z);
  for (const z of [-11, -6, 3, 8, 11]) {
    const row = [];
    for (let x = -4; x <= 8.8; x += 0.2) row.push(vis(x, z));
    const edge = -4 + 0.2 * row.findIndex((v) => v < 0.5);
    assert.ok(row[0] === 1 && edge > 1 && edge < 5.4, `z ${z}: the edge at x ${edge.toFixed(1)}`);
    assert.ok(row.slice(row.findIndex((v) => v < 0.5) + 4).every((v) => v < 0.05), `z ${z}: shade all the way to the wall`);
  }
  // on level ground: sun against sky
  const L = SESSIONS.day.light;
  const lum = (c, k) => { const q = new THREE.Color(c); return (0.2126 * q.r + 0.7152 * q.g + 0.0722 * q.b) * k; };
  assert.ok((lum(L.sun, L.sunIntensity) * L.sunDir[1]) / lum(L.sky, L.skyIntensity) > 3);
});

test('third round: white paint under golden hour\'s violet sky reads neutral-warm', async () => {
  const { GOLDEN_LINE } = await import('../src/world/court.js');
  const [r, g, b] = GOLDEN_LINE.color;
  assert.ok(r >= g && g > b && r / b < 1.4 && Math.abs(0.2126 * r + 0.7152 * g + 0.0722 * b - 1) < 0.02);
});

test('third round: the ball kids\' shadows are in the shadow draw, not baked: they run with the kid, and fade in the shade of the stand', async () => {
  const { KidShadows, DAY_CAST, castPlayerShadow } = await import('../src/world/playerShadow.js');
  const { OfficialsLife, RIG } = await import('../src/world/officials.js');
  const { courtSun, sunVisibility } = await import('../src/world/sunlight.js');
  const { BALL_KIDS } = await import('../src/world/layout.js');
  const { buildShadow } = await import('../src/character/bodyMesh.js');
  for (const [x, z] of [[-6.5, 1], [0, 0], [7, 1], [6, 9], [-8, -15]]) assert.ok(Math.abs(courtSun(x, z) - sunVisibility(x, 0.01, z)) < 0.25, `the table at ${x}, ${z}`);
  const Q = new ShadowQuads(buildShadow().material.map, 3 + BALL_KIDS.length);
  const K = new KidShadows(buildShadow(), 3);
  const life = new OfficialsLife();
  K.update(Q, life, DAY_CAST);
  Q.commit();
  for (let i = 0; i < BALL_KIDS.length; i++) assert.ok(Q.alpha[3 + i] > 0.2, `kid ${i} has a shadow`);
  assert.ok(Q.alpha[3 + 2] > Q.alpha[3] + 0.1, 'the left one, in the sun, a darker one than the right one, in the shade');
  const centre = (q) => (Q.pos[q * 12] + Q.pos[q * 12 + 3] + Q.pos[q * 12 + 6] + Q.pos[q * 12 + 9]) / 4;
  const x0 = centre(5);
  const v = Q.mesh.geometry.attributes.position.version;
  K.update(Q, life, DAY_CAST);
  Q.commit();
  assert.equal(Q.mesh.geometry.attributes.position.version, v, 'at rest nothing is written');
  life.dx[RIG.kid0 + 2] = 3;
  K.update(Q, life, DAY_CAST);
  Q.commit();
  assert.ok(centre(5) - x0 > 2.7, 'it runs with the kid');
  // a player in the shade of the stand by day: a soft blob, no sun shadow
  const at = (x) => {
    const sh = buildShadow();
    sh.position.set(x, 0, 6);
    sh.material.opacity = 0.42;
    castPlayerShadow(sh, DAY_CAST);
    return sh;
  };
  assert.ok(at(-2).scale.z > 1.8 && at(6).scale.z < 1.1 && at(6).material.opacity < at(-2).material.opacity);
});

test('third round: at golden hour the people on the court are in the shade painted on it (per vertex, golden hour only)', async () => {
  const { COURT_SHADE } = await import('../src/world/stadium.js');
  const V = SESSIONS.golden.venue.lift;
  // their shade's light: well under the stands', still over the bare sky's
  for (let c = 0; c < 3; c++) assert.ok(COURT_SHADE[c] < 0.6 && COURT_SHADE[c] * V[c] > 1.5, `${c}`);
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/world/stadium.js', import.meta.url), 'utf8');
  const at = src.indexOf('if (uTod.y > 0.0 && vSun <= 1.0');
  assert.ok(at > src.indexOf('vSun = clamp(vSun + uRigT[rigK].w'), 'after a running kid\'s own sun');
  assert.ok(at < src.indexOf('shader.fragmentShader', at), 'in the vertex shader');
});

// ------------------------------------------------------------ the second blind audit (venue pass 5)

const Lstar = (hex) => {
  const c = new THREE.Color(hex);
  const y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
};

test('second audit: every opponent is somebody (cast.js): fixed looks, women and men, shirts that read on every windscreen and are never the ball', async () => {
  const { CAST, castKit } = await import('../src/character/cast.js');
  const all = Object.values(CAST);
  assert.ok(all.length >= 40 && all.filter((k) => k.build.woman).length >= 12);
  assert.ok(new Set(all.map((k) => k.skin)).size >= 6 && new Set(all.map((k) => k.hair)).size >= 6);
  // the four levels' opponents and the exhibition's two differ in more than the shirt
  const named = ['Pemberton', 'Adeyemi', 'Moretti', 'Sandoval', 'Okafor', 'Halvorsen'].map(castKit);
  for (let i = 0; i < named.length; i++)
    for (let j = 0; j < i; j++) {
      const a = named[i];
      const b = named[j];
      const n = [a.shirt !== b.shirt, a.skin !== b.skin, a.hair !== b.hair, a.look.hair !== b.look.hair, a.look.headwear !== b.look.headwear, a.build.height !== b.build.height, a.racket !== b.racket].filter(Boolean).length;
      assert.ok(n >= 4, `${a.name} / ${b.name}: ${n} differences`);
    }
  for (const k of all) {
    assert.ok(k.build.height >= 0.95 && k.build.height <= 1.05, `${k.name}: ${k.build.height}`);
    // (the darkest of the windscreens' own colour is L* 13-20: hard navy, clay and grass green)
    assert.ok(Lstar(k.shirt) > 45, `${k.name}: shirt L* ${Lstar(k.shirt)}`);
    const hsl = new THREE.Color(k.shirt).getHSL({});
    assert.ok(!(hsl.s > 0.5 && hsl.h > 0.13 && hsl.h < 0.3), `${k.name}: the ball's yellow`);
  }
});

test('second audit: every body of the cast is finite, one material key, at most 16k triangles with its racket', async () => {
  const { CAST } = await import('../src/character/cast.js');
  const { buildBody, buildRacket } = await import('../src/character/bodyMesh.js');
  for (const k of Object.values(CAST)) {
    const b = buildBody(k);
    let tris = b.triangles;
    buildRacket(k).traverse((o) => o.geometry && (tris += (o.geometry.index || o.geometry.attributes.position).count / 3));
    assert.ok(tris <= 16000, `${k.name}: ${tris}`);
    assert.equal(b.material.customProgramCacheKey(), 'tvr-body-shade-2', k.name);
    for (const a of ['position', 'normal', 'color']) assert.ok(b.geometry.attributes[a].array.every(Number.isFinite), `${k.name} ${a}`);
    b.geometry.dispose();
  }
});

test('second audit: a taller or a shorter player meets the ball as exactly as the rig itself, over a match\'s strokes', async () => {
  const { PlayerBody } = await import('../src/character/playerBody.js');
  const { TennisGame } = await import('../src/game/game.js');
  const heights = [1, 0.95, 1.05];
  const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'clay', seed: 7 });
  const bodies = heights.map((height) => new PlayerBody({ handed: 'right', colors: { build: { height } } }));
  const v = new THREE.Vector3();
  let n = 0;
  for (let i = 0; i < 90 * 130; i++) {
    g.step(1 / 90, null);
    for (const b of bodies) b.update(1 / 90, g.far.pose);
    for (const e of g.events)
      if (e.type === 'hit' && e.by === 'far') {
        n++;
        bodies.forEach((b, k) => assert.ok(b.racketHead(v).distanceTo(e.position) < 0.002, `height ${heights[k]}: ${(b.racketHead(v).distanceTo(e.position) * 1000).toFixed(1)} mm`));
      }
    g.events.length = 0;
  }
  assert.ok(n >= 8, `${n} contacts`);
});

test('second audit: the arms\' shadows: a limb\'s bar falls where the sun puts it, fades over the trunk\'s own shadow, none at night', async () => {
  const { castPlayerShadow, DAY_CAST: CAST_DAY, LIMB, limbShadowAlpha } = await import('../src/world/playerShadow.js');
  const { buildShadow } = await import('../src/character/bodyMesh.js');
  const a = limbShadowAlpha();
  const W = SHADOW_ATLAS.limb[2];
  const H = SHADOW_ATLAS.limb[3];
  for (let i = 0; i < W; i++) assert.ok(a[i * 4 + 3] === 0 && a[((H - 1) * W + i) * 4 + 3] === 0, 'a clear border');
  for (let j = 0; j < H; j++) assert.ok(a[j * W * 4 + 3] === 0 && a[(j * W + W - 1) * 4 + 3] === 0, 'a clear border');
  const sh = buildShadow();
  sh.position.set(-2, 0, 6);
  sh.material.opacity = 0.42;
  castPlayerShadow(sh, CAST_DAY);
  const Q = new ShadowQuads(sh.material.map, 2);
  const D = CAST_DAY;
  // an arm held out across the sun, a metre from the body
  Q.seg.set([-2 + D.dir[1] * 0.4, 1.4, 6 - D.dir[0] * 0.4, -2 + D.dir[1] * 1, 1.2, 6 - D.dir[0] * 1]);
  Q.setLimb(0, sh, D);
  assert.equal(Q.region[0], SREGION.limb);
  const cx = (Q.pos[0] + Q.pos[3] + Q.pos[6] + Q.pos[9]) / 4;
  assert.ok(Math.abs(cx - (-2 + D.dir[1] * 0.7 + D.dir[0] * D.perM * 1.3)) < 1e-3, `centre ${cx}`);
  assert.ok(Q.alpha[0] > 0.3, `${Q.alpha[0]}`);
  // the same arm in front of the chest: the trunk's shadow has the place already
  Q.seg.set([-2, 1.35, 6, -2, 1.0, 6]);
  Q.setLimb(1, sh, D);
  assert.ok(Q.alpha[1] < Q.alpha[0] * 0.3, `${Q.alpha[1]}`);
  Q.setLimb(1, sh, SESSIONS.night.shadow);
  assert.equal(Q.alpha[1], 0, 'under the floodlights: the four-lobed blob only');
  assert.ok(LIMB.half < 0.06);
});

test('second audit: the far stand is the full one, the golden horizon warm, no painted clock, the first score on the boards before the first picture', async () => {
  const { END_FILL } = await import('../src/world/crowd.js');
  assert.ok(END_FILL.far >= 0.9 && END_FILL.near < 0.5);
  const sky = createSky({ quality: 'high', sunDir: { x: 0.5, y: 0.7, z: 0.3 } });
  sky.setSession(SESSIONS.golden.sky, SESSIONS.golden.light.sunDir);
  const d = sky.uniforms.uDome.value;
  assert.ok(d.r > d.g && d.g > 0 && d.b < 0, 'the glow adds red and takes blue');
  const z = sky.uniforms.uZenith.value;
  const h = sky.uniforms.uHorizon.value;
  for (let e = 0.1; e <= 1; e += 0.05) { // (lower down the stands hide the sky)
    const m = 1 - Math.exp(-e * SESSIONS.golden.sky.lob[0]);
    assert.ok(h.b + (z.b - h.b) * m + d.b * Math.exp(-5 * e) > 0, `blue left at ${e}`);
  }
  sky.setSession(SESSIONS.night.sky, SESSIONS.night.light.sunDir);
  assert.equal(d.getHex(), SESSIONS.night.sky.dome, 'night keeps its own');
  const fs = await import('node:fs');
  assert.ok(!/LOCAL TIME|'16'/.test(fs.readFileSync(new URL('../src/world/branding.js', import.meta.url), 'utf8')));
  const src = fs.readFileSync(new URL('../src/game/presenter.js', import.meta.url), 'utf8');
  const at = src.indexOf('  setGame(game) {');
  assert.ok(src.slice(at, at + 2600).includes('this.scoreboard.draw();'));
});

test('second audit, after review: the crown is round, the palm is the player\'s own, the hem lies close to the thigh, the rim takes the surface\'s colour', async () => {
  const { CAST } = await import('../src/character/cast.js');
  const { buildBody, resolveColors } = await import('../src/character/bodyMesh.js');
  const { RIM_GLSL } = await import('../src/character/charShade.js');
  const { DIM, BONE } = await import('../src/character/skeleton.js');
  assert.ok(/sqrt\( diffuseColor\.rgb \)/.test(RIM_GLSL), 'no white outline on dark skin');
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  for (const k of Object.values(CAST)) {
    const c = resolveColors(k);
    for (const part of ['palm', 'nail']) {
      const r = lum(c[part]) / lum(c.skin);
      assert.ok(r > 1 && r < 2.1, `${k.name}: ${part} ${r.toFixed(2)} x the skin`);
      assert.ok(c[part].r > c[part].g && c[part].g > c[part].b, `${k.name}: ${part} is skin`);
    }
  }
  const b = buildBody({ look: { hair: 'crop', headwear: 'cap' } });
  const P = b.geometry.attributes.position;
  const SI = b.geometry.attributes.skinIndex;
  // the crown's outline seen from the side (the head's hull behind the button): no corner to see
  const pts = [];
  for (let v = 0; v < P.count; v++) if (SI.getX(v) === BONE.head && Math.abs(P.getX(v)) < 1e-4 && P.getZ(v) < -0.012 && P.getY(v) > 0.1) pts.push([P.getZ(v), P.getY(v)]);
  pts.sort((p, q) => q[0] - p[0] || q[1] - p[1]);
  const hull = [];
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  for (const p of pts) {
    while (hull.length > 1 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
    hull.push(p);
  }
  let corner = 0;
  for (let i = 1; i < hull.length - 1; i++) {
    const d = (p, q) => Math.atan2(q[1] - p[1], q[0] - p[0]);
    const t = Math.abs(d(hull[i], hull[i + 1]) - d(hull[i - 1], hull[i]));
    corner = Math.max(corner, Math.min(t, 2 * Math.PI - t));
  }
  assert.ok(hull.length >= 7 && corner < (20 * Math.PI) / 180, `the crown: ${hull.length} points, a corner of ${((corner * 180) / Math.PI).toFixed(0)} degrees`);
  let widest = 0;
  const k = DIM.pelvisHeight / 0.995;
  for (let v = 0; v < P.count; v++) {
    const y = P.getY(v) / k;
    if ((SI.getX(v) !== BONE.thighHit && SI.getX(v) !== BONE.thighOff) || y < 0.2 || y > 0.24) continue;
    widest = Math.max(widest, Math.hypot(P.getX(v), P.getZ(v)) / k);
  }
  assert.ok(widest > 0.09 && widest < 0.108, `the hem's radius ${widest.toFixed(4)} m (it was 0.12)`);
  b.geometry.dispose();
});

test('third audit: at golden hour the sunlit court is at least 10 L* over the shaded one on every surface, the hard court still blue', async () => {
  const { GOLDEN_SUN, GOLDEN_FILL, GOLDEN_GRADE } = await import('../src/world/court.js');
  const { SURFACES } = await import('../src/core/constants.js');
  const G = SESSIONS.golden.light;
  const sun = new THREE.Color(G.sun).multiplyScalar((G.sunIntensity / Math.PI) * G.sunDir[1]).toArray();
  const sky = new THREE.Color(G.sky).multiplyScalar(G.skyIntensity / Math.PI).toArray();
  const Ls = (c) => 116 * Math.cbrt(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) - 16;
  for (const s of Object.values(SURFACES)) {
    for (const part of ['court', 'surround']) {
      const at = (k) => new THREE.Color(s[part]).toArray().map((v, i) => v * (sun[i] * GOLDEN_GRADE[s.id].sun[i] * k + (sky[i] + GOLDEN_FILL.color[i] * GOLDEN_FILL.amount) * GOLDEN_GRADE[s.id].sky[i]));
      const [lit, shade] = [at(GOLDEN_SUN), at(0.15)];
      assert.ok(Ls(lit) - Ls(shade) >= 10, `${s.id} ${part}: ${Ls(lit).toFixed(1)} in the sun, ${Ls(shade).toFixed(1)} in the shade`);
      // (ninth audit) blue paint in the evening sun: the sunlit court warmer than the shaded one, both still blue
      if (s.id === 'hard' && part === 'court') assert.ok(lit[2] > lit[1] && lit[2] > lit[0] && shade[2] > shade[1] * 1.5 && lit[0] / lit[2] > 1.8 * (shade[0] / shade[2]), `${lit} / ${shade}`);
    }
  }
  const fs = await import('node:fs');
  const src = fs.readFileSync('src/world/court.js', 'utf8');
  assert.ok(/vSkyIrr \+= vec3\(\$\{GOLDEN_FILL[\s\S]{0,120}\* uTod\.y;/.test(src), 'the sky fills the sunlit court too');
});

test('third audit: no grey hair on a child, a dark skin has dark or grey hair; the low boards carry invented names, none behind the far baseline, the tunnel clear', async () => {
  const { hairFor, PEOPLE_SKINS, PEOPLE_HAIRS, DADO, dadoNames } = await import('../src/world/stadium.js');
  const { TUNNEL } = await import('../src/world/layout.js');
  const lum = (h) => { const c = new THREE.Color(h); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
  for (const skin of PEOPLE_SKINS) {
    for (const h of PEOPLE_HAIRS) {
      assert.notEqual(hairFor(h, skin, true), PEOPLE_HAIRS[5]);
      const c = hairFor(h, skin, true);
      assert.ok(lum(c) < lum(skin) * 0.9, `hair ${c.toString(16)} on ${skin.toString(16)}`);
    }
  }
  assert.deepEqual(dadoNames(3), []);
  const ok = new Set(['word', ...SPONSORS.map((s) => s.region)]);
  for (const si of [0, 1, 2]) {
    const names = dadoNames(si);
    assert.ok(names.length >= 4);
    for (const n of names) {
      assert.ok(ok.has(n.region) && n.y0 > 0 && n.y1 < DADO.h);
      if (si === 1) assert.ok(n.a1 < -TUNNEL.z - TUNNEL.width / 2 || n.a0 > -TUNNEL.z + TUNNEL.width / 2, 'the tunnel');
    }
  }
});

test('third audit: each entrant has a face of their own (nose, jaw, brows, mouth), the same one every time', async () => {
  const { CAST } = await import('../src/character/cast.js');
  const { resolveColors } = await import('../src/character/bodyMesh.js');
  const { faceShape } = await import('../src/character/headMesh.js');
  const F = Object.values(CAST).map((k) => faceShape(resolveColors(k)));
  assert.deepEqual(F[0], faceShape(resolveColors(Object.values(CAST)[0])));
  assert.equal(new Set(F.map((f) => JSON.stringify(f))).size, F.length);
  for (const key of ['nose', 'noseW', 'chin', 'mouth', 'brow']) {
    const v = F.map((f) => f[key]);
    assert.ok(Math.max(...v) / Math.min(...v) > 1.2, `${key}: ${Math.min(...v).toFixed(2)} .. ${Math.max(...v).toFixed(2)}`);
  }
});

test('third audit, second pass: a far figure\'s sleeve starts with the torso\'s own normal, its shade is baked, long hair narrows to its end; none of it light grey', async () => {
  const { createStadium } = await import('../src/world/stadium.js');
  const { MeshBuilder } = await import('../src/world/builder.js');
  const { createCrowd } = await import('../src/world/crowd.js');
  const seats = [];
  createStadium({ quality: 'high', atlas: null }).build(new MeshBuilder(), seats);
  for (const quality of ['high', 'low']) {
    const c = createCrowd(seats, { quality });
    const figure = c.far.find((m) => m.name === 'crowd-sides') || c.far[0];
    const { position: P, normal: N, cInfo: I } = figure.geometry.attributes;
    const v = (a, i) => new THREE.Vector3().fromBufferAttribute(a, i);
    // the sleeve's inner edge against the torso's normal function (an ellipse about its axis): under 30 degrees apart
    let worst = 0;
    let shaded = 0;
    const low = { x: 0, y: 9 };
    let top = 0;
    for (let i = 0; i < P.count; i++) {
      const p = v(P, i);
      const part = I.getX(i);
      const f = I.getZ(i) - Math.floor(I.getZ(i));
      assert.ok(f < 0.5, 'the shade never changes the body group');
      if (f > 0.05) shaded++;
      if (part === 0 && Math.abs(I.getY(i)) > 0.5 && Math.abs(p.x) < 0.162 && p.y < 0.93 && p.z > -0.2) {
        const t = new THREE.Vector3(p.x / 0.03, 0.9, (p.z + 0.215) / 0.02).normalize();
        if (quality === 'high') worst = Math.max(worst, v(N, i).normalize().angleTo(t));
      }
      if (part === 5) {
        if (p.y < low.y - 1e-6) Object.assign(low, { y: p.y, x: 0 });
        if (Math.abs(p.y - low.y) < 1e-6) low.x = Math.max(low.x, Math.abs(p.x));
        if (p.y > 1.18) top = Math.max(top, Math.abs(p.x));
      }
    }
    assert.ok(worst < Math.PI / 6, `${quality}: ${((worst * 180) / Math.PI).toFixed(0)} degrees`);
    assert.ok(shaded > P.count * 0.4, `${quality}: ${shaded} of ${P.count} vertices carry a shade`);
    if (quality === 'high') assert.ok(low.x < top * 0.75, `hair ${low.x.toFixed(3)} wide at its end, ${top.toFixed(3)} at the top`);
    for (const { geometry: g } of c.meshes) {
      const { iPose, iHair } = g.attributes;
      for (let i = 0; i < iPose.count; i++) {
        if (iPose.getW(i) < 1.5) continue;
        const h = [iHair.getX(i), iHair.getY(i), iHair.getZ(i)];
        assert.ok(Math.max(...h) < 0.2 || Math.max(...h) / Math.min(...h) > 1.6, `long hair ${h.map((x) => x.toFixed(2))}`);
      }
    }
  }
});
