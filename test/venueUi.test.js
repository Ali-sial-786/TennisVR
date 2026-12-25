// The venue and interface rules that read at Quest 3 resolution (about 25
// pixels per degree), from the near baseline: every board's text >= 0.6 deg
// tall, the side scoreboard fully in front of the wall line, the backdrop
// behind the far court dark at ball-flight heights, the crowd full on every
// graphics tier within its triangle budget, the pause menu's destructive
// rows asking twice, and the captions' visibility rule. Canvases are stubbed
// (helpers/fakeDom.js); text widths are measured with a deliberately wide
// font model (0.74 em a capital), wider than the Inter / Roboto the game
// meets, so a layout that fits here fits on the headset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas, fakeContext2D } from './helpers/fakeDom.js';
import { SCOREBOARD, SIDE_BOARD, SPEED_BOARD, READ_EYE, WALL, inSightBlock, SIGHT_ROWS, rowFloor } from '../src/world/layout.js';
import { BOARD_LAYOUT, CAP_RATIO, MIN_CONDENSE, nameCondense, layoutStrip, stripCandidates, Scoreboard } from '../src/ui/scoreboard.js';
import { SPEED_LAYOUT, SPEED_BOARD_PX, speedBoardLines, serveReadout, shotReadout } from '../src/ui/speedBoard.js';
import { Callout, CALLOUT, WAIT_MAX, FINAL, finalHeight } from '../src/ui/callout.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { PauseMenu, CONFIRM_S, DESTRUCTIVE } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS } from '../src/ui/settings.js';
import { OPPONENTS, TennisGame, playerNames } from '../src/game/game.js';
import { Presenter } from '../src/game/presenter.js';
import { NEAR, FAR, BOUNDS } from '../src/core/constants.js';
import { screenLogos, LOGO_TINT } from '../src/world/stadium.js';
import { SIDES } from '../src/world/sunlight.js';
import { SURFACE_LOOK } from '../src/world/court.js';

installFakeDom();

const DEG = Math.PI / 180;
const MIN_DEG = 0.6;

// A canvas context whose measureText is a wide bold sans: 0.74 em per
// capital or digit, 0.6 em lower case, 0.32 em for spaces and punctuation.
function wideContext() {
  const g = fakeContext2D();
  return new Proxy(g, {
    get(t, p) {
      if (p === 'measureText') {
        return (text) => {
          const m = /(\d+(?:\.\d+)?)px/.exec(t.font);
          const size = m ? Number(m[1]) : 10;
          let w = 0;
          for (const ch of String(text)) w += /[A-Z0-9]/.test(ch) ? 0.74 : /[a-z]/.test(ch) ? 0.6 : 0.32;
          return { width: w * size };
        };
      }
      return t[p];
    },
    set(t, p, v) {
      t[p] = v;
      return true;
    },
  });
}

const dist = (p) => Math.hypot(p.x - READ_EYE.x, p.y - READ_EYE.y, p.z - READ_EYE.z);
// angular height (deg) of a cap of `fontPx` on a canvas `canvasPx` wide shown `widthM` wide, `d` m away
const capDeg = (fontPx, canvasPx, widthM, d) => Math.atan((fontPx * CAP_RATIO * widthM) / canvasPx / d) / DEG;

test('boards: every letter meant to be read from the near baseline is at least 0.6 deg tall', () => {
  const W = BOARD_LAYOUT.canvas.w;
  const F = BOARD_LAYOUT.font;
  const far = dist(SCOREBOARD);
  const side = dist(SIDE_BOARD);
  const speed = dist(SPEED_BOARD);
  const rows = { name: F.name, games: F.games, points: F.points };
  const out = [];
  for (const [k, px] of Object.entries(rows)) out.push([`big board ${k}`, capDeg(px, W, SCOREBOARD.width, far)]);
  for (const [k, px] of Object.entries({ ...rows, strip: F.strip, tag: F.tag })) out.push([`side board ${k}`, capDeg(px, W, SIDE_BOARD.width, side)]);
  out.push(['speed display word', capDeg(SPEED_LAYOUT.font, SPEED_BOARD_PX.w, SPEED_BOARD.width, speed)]);
  // seven-segment digits: their full height
  out.push(['speed display digits', Math.atan(((SPEED_LAYOUT.digit.h / SPEED_BOARD_PX.h) * SPEED_BOARD.height) / speed) / DEG]);
  for (const [k, deg] of out) assert.ok(deg >= MIN_DEG, `${k}: ${deg.toFixed(2)} deg`);
  // the important things bigger: score digits and the serve speed
  const digits = out.find((o) => o[0] === 'big board games')[1];
  assert.ok(digits >= 0.8, `score digits ${digits.toFixed(2)} deg`);
  assert.ok(out.find((o) => o[0] === 'speed display digits')[1] >= 1.5);
  // and the far board's rows region is what its mesh shows
  const sb = new Scoreboard({ width: SCOREBOARD.width, canvas: fakeCanvas() });
  assert.ok(Math.abs(sb.height - SCOREBOARD.height) < 1e-9);
});

test('boards: the longest names fit the big board condensed, never smaller; the strip drops parts first', () => {
  const g = wideContext();
  const L = BOARD_LAYOUT;
  const names = ['YOU', ...Object.values(OPPONENTS).map((n) => n.toUpperCase()), 'HALVORSEN', 'OKAFOR'];
  for (const sets of [1, 2, 3]) {
    const nameMax = 1024 - 16 - L.ptsW - 8 - sets * L.colW - L.nameX - L.pad;
    for (const n of names) {
      const k = nameCondense(g, n, nameMax);
      assert.ok(k >= MIN_CONDENSE, `${n} with ${sets} sets: condensed to ${k.toFixed(2)}`);
    }
  }
  // the strip: what the game writes, at its size, condensed at most to MIN_CONDENSE
  const maxW = 1024 - 16 - 70;
  const cases = [
    ['Pemberton serve 184 km/h', '2ND SERVE'],
    ['Your serve 151 km/h', ''],
    ['104 km/h · topspin 1850 rpm', 'RALLY 12'],
    ['Rally 7', 'BEST 12'],
    ['In 17/20 (85 %) · Best 165 km/h', '152 KM/H'],
    ['Aces 13–16 · Winners 19–27 · Fastest 198 km/h · Rally 19', 'FINAL'],
    ['GAME, SET AND MATCH', 'FINAL'],
    ['', 'TIEBREAK'],
  ];
  for (const [info, sub] of cases) {
    const r = layoutStrip(g, info, sub, maxW);
    assert.ok(r.condense >= MIN_CONDENSE, `${info} / ${sub}: ${r.left} condensed ${r.condense.toFixed(2)}`);
    assert.ok(stripCandidates(info).includes(r.left));
  }
  assert.equal(stripCandidates('Moretti serve 184 km/h')[0], '184 KM/H');
});

test('boards: the speed display column fits in condensed capitals for every readout', () => {
  const g = wideContext();
  const reads = [serveReadout(212, 1, 'PEMBERTON'), serveReadout(98, 2, 'YOU'), shotReadout(104, 1850 * (Math.PI / 30)), shotReadout(88, -900 * (Math.PI / 30)), shotReadout(120, 0)];
  for (const r of reads) {
    for (const forms of speedBoardLines(r)) {
      g.font = `800 ${SPEED_LAYOUT.font}px sans`;
      const fits = forms.some((f) => g.measureText(f).width * SPEED_LAYOUT.minCondense <= SPEED_LAYOUT.col.w);
      assert.ok(fits, `${forms.join(' / ')}`);
    }
  }
  assert.deepEqual(speedBoardLines(serveReadout(184, 2, 'PEMBERTON')), [['PEM'], ['2ND']]);
  assert.equal(speedBoardLines(shotReadout(104, 1850 * (Math.PI / 30)))[1][0], '1850');
});

test('the opponent labels fit the VR menu row and the match card', () => {
  const g = wideContext();
  const labels = SETTING_OPTIONS.difficulty.choices.map((c) => c.label);
  assert.ok(labels.includes('Beginner · Pemberton'));
  // an 8-row page (the Game page): ~39 px type on an 896 px row, the
  // label starting after its icon (86 px in)
  const fs = 39;
  g.font = `800 ${fs}px sans`;
  const label = (() => {
    g.font = `700 ${fs}px sans`;
    return g.measureText(SETTING_OPTIONS.difficulty.label).width;
  })();
  for (const l of labels) {
    g.font = `800 ${fs}px sans`;
    const v = g.measureText(l).width;
    assert.ok(86 + label + 24 + v + 44 + 30 + 40 <= 896, `${l}: ${v.toFixed(0)} px`);
  }
});

test('side scoreboard: its whole face is in front of the wall line, above everything on court, facing every player spot', () => {
  const o = new THREE.Object3D();
  o.position.set(SIDE_BOARD.x, SIDE_BOARD.y, SIDE_BOARD.z);
  o.lookAt(...SIDE_BOARD.look);
  o.updateMatrixWorld();
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
  const corners = [];
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) corners.push(new THREE.Vector3(sx * SIDE_BOARD.width, sy * SIDE_BOARD.height, 0).applyMatrix4(o.matrixWorld));
  for (const c of corners) {
    assert.ok(Math.abs(c.x) < WALL.x - 0.12, `corner x ${c.x.toFixed(2)} is behind the wall line`);
    assert.ok(c.y > 3.6, `corner y ${c.y.toFixed(2)}: over the wall cap and the planters`);
  }
  // facing: every spot behind the near baseline (and the TV camera) sees the face, not its edge
  for (const e of [[0, 1.7, 12.3], [-5.5, 1.5, 12], [5.5, 1.9, 12], [-8, 1.7, 18], [8, 1.7, 18], [0, 8.7, 23.3]]) {
    const v = new THREE.Vector3(...e).sub(o.position).normalize();
    assert.ok(v.dot(n) > 0.35, `from ${e}: ${v.dot(n).toFixed(2)}`);
  }
});

// The far back windscreen as a ball's backdrop: from eyes 1.5-1.9 m high
// anywhere behind the near baseline, a ball over the far court projects onto
// the whole 3.2 m of it and on into the first rows above it.
test('backdrop: the wall behind the far court is plain dark at ball heights, its branding tone-on-tone, the rows above it dark', () => {
  const lin = (hex) => new THREE.Color(hex);
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const fabric = 0.79; // the windscreen weave texel (0xe6, linear)
  const ball = lum(lin(0xd6f03c)) * 1.32; // optic yellow + its emissive
  // where balls over the far court land on the far wall's plane
  let yMax = 0;
  let yMin = Infinity;
  for (const ex of [-4, 0, 4]) for (const ey of [1.5, 1.9]) for (const ez of [12, 15, 18]) for (const bx of [-5.5, 0, 5.5]) for (const by of [0.3, 1.5, 3.2]) for (const bz of [-13.5, -11.9, -6.4]) {
    const t = (ez + BOUNDS.z) / (ez - bz);
    const y = ey + (by - ey) * t;
    if (y >= 0) {
      yMax = Math.max(yMax, y);
      yMin = Math.min(yMin, y);
    }
  }
  assert.ok(yMin <= 0.4 && yMax >= 3.2, `band ${yMin.toFixed(2)}-${yMax.toFixed(2)} m covers the wall`);
  for (const surf of Object.keys(SURFACE_LOOK)) {
    const wall = lum(lin(SURFACE_LOOK[surf].windscreen)) * fabric;
    for (const si of [3]) { // (polish pass 2: the wall behind you, 2, is dressed: no ball is tracked against it)
      assert.ok(SIDES[si].n[1] < 0, 'the far end');
      assert.equal(SIDES[si].long, false);
      for (const logo of screenLogos(si)) {
        assert.ok(logo.tint < 0, 'back-wall branding is tone-on-tone');
        const ink = wall * (1 - logo.tint);
        const c = (ball - ink) / (ball + ink);
        assert.ok(c >= 0.75, `${surf}: ball against the lettering ${c.toFixed(2)}`);
      }
    }
    const plain = (ball - wall) / (ball + wall);
    assert.ok(plain >= 0.75, `${surf}: ball against the wall ${plain.toFixed(2)}`);
  }
  assert.ok(LOGO_TINT.side > 0, 'the side walls keep light lettering');
  // above the wall: the sight-screen rows reach past the top of the band
  assert.ok(inSightBlock(false, 0) && !inSightBlock(true, 0));
  assert.ok(rowFloor(SIGHT_ROWS - 1) + 1.2 >= Math.min(yMax, 4.2), `sight rows to ${(rowFloor(SIGHT_ROWS - 1) + 1.2).toFixed(2)} m`);
});

test('crowd: every seat tier fills the same seats; the Performance venue draws them for fewer triangles than it drew at 30 %', async () => {
  const { createStadium } = await import('../src/world/stadium.js');
  const { MeshBuilder } = await import('../src/world/builder.js');
  const { createCrowd, CROWD_TRIS } = await import('../src/world/crowd.js');
  const st = createStadium({ quality: 'high', atlas: null });
  const seats = [];
  st.build(new MeshBuilder(), seats);
  const hi = createCrowd(seats, { quality: 'high' });
  const lo = createCrowd(seats, { quality: 'low' });
  assert.equal(lo.count, hi.count, 'the same people on every tier');
  assert.ok(hi.count / seats.length > 0.45, `${hi.count} of ${seats.length} seats`);
  const figure = (c) => c.meshes.find((m) => m.name === 'crowd-sides') || c.meshes[0]; // (perf pass 6: drawn by zone)
  const tris = (c) => (figure(c).geometry.attributes.position.count / 3) * c.count;
  assert.equal(figure(hi).geometry.attributes.position.count / 3, CROWD_TRIS.full);
  assert.equal(figure(lo).geometry.attributes.position.count / 3, CROWD_TRIS.end);
  // the previous budgets: 975 x 64 (high) and 550 x 64 (low, 30 % fill);
  // the sloped-shoulder figure (round 3) was 64 / 30, polish pass 2's 74 / 30, 76 with the third audit's cap peak and hair shell
  // (blind audit 11: 100 / 32, and 226 of the light venue's in the front rows at 100)
  assert.ok(tris(hi) <= 975 * 100, `high ${tris(hi)}`);
  assert.ok(tris(lo) <= 35200, `low ${tris(lo)}`);
  // one uniform turns every head toward the play: nothing per instance changes
  assert.ok(hi.uniforms.uLook && hi.uniforms.uLookSlow);
});

test('pause menu: Restart, Exit and Reset ask twice, time out, and Restart sits away from Resume', () => {
  let now = 100;
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS }, now: () => now });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  let ids = menu.items.map((i) => i.id);
  assert.ok(!ids.includes('restart'), 'no Restart on the first page at all');
  assert.equal(ids.indexOf('exit'), ids.length - 1, 'Exit at the bottom, away from Resume');
  pause.go('game');
  ids = menu.items.map((i) => i.id);
  assert.equal(ids.indexOf('restart'), ids.length - 2, 'Restart on the Match page, above Back');
  // first pull arms it
  assert.deepEqual(pause.handle('restart'), { type: 'confirm', id: 'restart' });
  const row = () => menu.items.find((i) => i.id === 'restart');
  assert.equal(row().label, DESTRUCTIVE.restart);
  assert.equal(row().tone, 'danger');
  // second pull within the time acts
  now += CONFIRM_S - 0.5;
  assert.deepEqual(pause.handle('restart'), { type: 'action', id: 'restart' });
  assert.notEqual(row().label, DESTRUCTIVE.restart);
  // a pull after the time arms again; tick reverts the label
  pause.handle('restart');
  now += CONFIRM_S + 0.1;
  pause.tick();
  assert.notEqual(row().label, DESTRUCTIVE.restart);
  assert.equal(pause.handle('restart').type, 'confirm');
  // another row cancels it
  pause.handle('resume');
  assert.equal(pause.handle('restart').type, 'confirm');
  // Exit and the racket Reset too
  assert.equal(pause.handle('exit').type, 'confirm');
  assert.equal(pause.handle('exit').type, 'action');
  pause.go('racket');
  assert.equal(pause.handle('resetRacket').type, 'confirm');
  pause.go('main');
  pause.go('racket');
  assert.equal(pause.handle('resetRacket').type, 'confirm', 'a page change cancels');
  assert.equal(pause.handle('resetRacket').type, 'action');
});

function presenterSetup() {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: SCOREBOARD.width, height: SCOREBOARD.height };
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {} };
  const presenter = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  presenter.setGame(game);
  presenter.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  return { presenter, game, camera };
}

test('captions: small, depth-tested, never during your toss or with a ball coming at you', () => {
  const { presenter, game, camera } = presenterSetup();
  const c = presenter.callout;
  // look: a lower-third at most 26 deg wide (round 8: only as wide as its words), every line >= 1.2 deg
  // (cap height, 2 atan(h / 2d)), depth-tested (hands and racket in front)
  const labelDeg = (2 * Math.atan(CALLOUT.labelW / 2 / CALLOUT.dist)) / DEG;
  assert.ok(labelDeg < 26, `${labelDeg.toFixed(1)} deg wide at most`);
  const capOf = (px) => (2 * Math.atan((px * 0.71 * CALLOUT.labelW) / CALLOUT.canvas.labelW / 2 / CALLOUT.dist)) / DEG;
  for (const k of ['main', 'sub', 'note']) assert.ok(capOf(CALLOUT.font[k]) >= 1.2, `${k}: ${capOf(CALLOUT.font[k]).toFixed(2)} deg`);
  assert.equal(c.material.depthTest, true);
  assert.ok(c.material.transparent && c.material.map.generateMipmaps === false);
  // the rule
  const hold = () => presenter._calloutHold(game, camera);
  game.state = 'ready';
  game.ballHeld = NEAR;
  game.ballInPlay = false;
  assert.equal(hold(), false, 'between points (holding the ball to serve)');
  game.state = 'toss';
  game.server = NEAR;
  assert.equal(hold(), true, 'your toss');
  game.state = 'live';
  game.ballHeld = null;
  game.ballInPlay = true;
  assert.equal(hold(), true, 'in play');
  game.state = 'pointOver';
  game.ball.state.position.set(0, 1, 2);
  game.ball.state.velocity.set(0, 0, 20);
  assert.equal(hold(), true, 'a dead ball still flying at you');
  game.ball.state.position.set(0, 1, 14);
  assert.equal(hold(), false, 'it went past you');
  game.ball.state.velocity.set(0, 0, -5);
  game.ball.state.position.set(0, 1, 2);
  assert.equal(hold(), false, 'going away');
  // held: nothing starts and nothing is painted (no upload); released: it starts
  c.clear();
  const paints = c.paints;
  c.update(1 / 60, camera, true); // the frame says hold
  c.show('OUT', { sub: '8 cm out' });
  for (let i = 0; i < 30; i++) c.update(1 / 60, camera, true);
  assert.equal(c.current, null);
  assert.equal(c.paints, paints, 'no paint while held');
  c.update(1 / 60, camera, false);
  assert.equal(c.current.text, 'OUT');
  assert.equal(c.paints, paints + 1);
  // a call held longer than WAIT_MAX is dropped; a card waits
  c.clear();
  c.update(1 / 60, camera, true);
  c.show('FAULT');
  c.show('MATCH', { card: { title: 'YOU WIN 6–0', rows: [] } });
  for (let t = 0; t < WAIT_MAX + 1; t += 1 / 30) c.update(1 / 30, camera, true);
  c.update(1 / 60, camera, false);
  assert.ok(c.current && c.current.card, 'the card waited, the call went stale');
  // the serve hint uses its own canvas: showing it paints (uploads) nothing
  c.clear();
  const p2 = c.paints;
  c.show(c.hintText, { small: true });
  c.update(1 / 60, camera, false);
  assert.equal(c.material.map, c.hintTexture);
  assert.equal(c.paints, p2);
  // the exhibition (no person playing) never waits
  const ex = new TennisGame({ seed: 4, nearPlayer: 'ai' });
  ex.state = 'live';
  assert.equal(presenter._calloutHold(ex, camera), false);
});

test('captions: calls in capitals, notes in sentence case, the card on one grid', () => {
  const c = new Callout({ canvas: fakeCanvas() });
  const cam = new THREE.PerspectiveCamera();
  cam.updateMatrixWorld();
  c.show('Out', { sub: '8 cm out' });
  c.update(1 / 60, cam);
  // (round 8: as wide as its words, never wider than the caption's canvas)
  assert.ok(c.mesh.scale.x > 0.2 && c.mesh.scale.x < CALLOUT.labelW, `${c.mesh.scale.x}`);
  assert.ok(Math.abs(c.texture.repeat.x - c.mesh.scale.x / CALLOUT.labelW) < 1e-9, 'the texture shows the drawn part');
  c.clear();
  c.show('MATCH', { card: { title: 'x', rows: [['Points won', 1, 2]] } });
  c.update(1 / 60, cam);
  assert.ok(c.mesh.scale.x === CALLOUT.cardW);
  // below eye level, out of the ball's way
  const y = c.object3D.position.y - cam.position.y;
  assert.ok(y < -0.3, `${y.toFixed(2)} m below the eye`);
});

test('presenter: the far player\'s blob shadow falls along the venue sun, the crowd looks at the ball', () => {
  const { presenter, game, camera } = presenterSetup();
  const looks = [];
  presenter.world.lookAt = (x, y, z) => looks.push([x, y, z]);
  game.spawnDone();
  presenter.update(1 / 72, camera, null);
  const sh = presenter.farBody.shadow;
  // stretched along the sun's ground direction (-x, -z), centre moved that way
  assert.ok(sh.scale.z > sh.scale.x * 1.8);
  const yaw = sh.rotation.y;
  const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  assert.ok(dir.x < -0.7 && dir.z < -0.3, `shadow heading ${dir.x.toFixed(2)}, ${dir.z.toFixed(2)}`);
  assert.ok(looks.length > 0, 'the crowd follows the play');
  void FAR;
});

// A wide context that logs each string drawn and how much fitDraw squeezed it
// (fitDraw scales x by maxW / width just before its fillText).
function squeezeLog() {
  const log = [];
  let k = 1;
  const g = wideContext();
  const p = new Proxy(g, {
    get(t, key) {
      if (key === 'scale') return (x) => (k = x);
      if (key === 'fillText') return (text) => (log.push([String(text), k]), (k = 1));
      return Reflect.get(t, key);
    },
    set(t, key, v) {
      t[key] = v;
      return true;
    },
  });
  return { g: p, log };
}

test('end-of-match screen: readable from where you stand, the longest names fit, nothing runs off the bottom', () => {
  // size: at 1.3 m wide, 1.9 m away, the stat lines and actions are >= 1 deg (em), every line >= 0.6 deg (caps)
  const emDeg = (px) => Math.atan((px * FINAL.width) / FINAL.w / FINAL.dist) / DEG;
  for (const k of ['label', 'value', 'name', 'games', 'action', 'banner']) assert.ok(emDeg(FINAL.font[k]) >= 1, `${k}: ${emDeg(FINAL.font[k]).toFixed(2)} deg`);
  for (const [k, px] of Object.entries(FINAL.font)) assert.ok(capDeg(px, FINAL.w, FINAL.width, FINAL.dist) >= MIN_DEG, `${k}`);
  // the longest opponent name, beating you in three tiebreak sets, with every stat row there
  const ids = SETTING_OPTIONS.difficulty.choices.map((c) => c.value ?? c.id);
  const id = ids.reduce((a, b) => (playerNames({ difficulty: b }).board.far.length > playerNames({ difficulty: a }).board.far.length ? b : a));
  const { presenter, camera } = presenterSetup();
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: id, firstServer: NEAR });
  presenter.setGame(game);
  const m = presenter.match;
  for (const s of [m.near, m.far]) Object.assign(s, { points: 128, aces: 14, doubleFaults: 11, firstServes: 96, firstFaults: 31, firstPts: 65, firstWon: 44, secondPts: 31, secondWon: 15, winners: 38, unforced: 29, bpChances: 12, bpWon: 5, netPts: 22, netWon: 14, fastest: 201 });
  m.longestRally = 38;
  m.tiebreaks.push([7, 5], [5, 7], [8, 10]);
  const { g, log } = squeezeLog();
  presenter.callout.finalCtx = g;
  presenter._matchCard(game, { winner: FAR, sets: [[7, 6], [6, 7], [6, 7]] });
  const card = presenter.lastCard;
  assert.equal(card.rows.length, 5, 'the five that matter most (last pass, deliberate: eight were crammed; the rest on Your session › Details)');
  assert.ok(finalHeight(card) < FINAL.h, `${finalHeight(card)} px of ${FINAL.h}`);
  presenter.callout.update(1 / 60, camera, false);
  assert.equal(presenter.callout.current.card, card);
  const drawn = log.map((x) => x[0]);
  for (const want of [card.banner.toUpperCase(), 'MATCH STATS', '1st serve in', 'Unforced errors', card.facts, 'Play again']) assert.ok(drawn.includes(want), want);
  // condensed a little at most (bold system fonts run narrower than this measure)
  for (const [text, k] of log) assert.ok(k >= 0.8, `"${text}" squeezed to ${(k * 100).toFixed(0)} %`);
});

test('set-break card: the longest name and every string fit without squeezing hard', () => {
  const { presenter, game, camera } = presenterSetup();
  const ids = SETTING_OPTIONS.difficulty.choices.map((c) => c.value ?? c.id);
  const id = ids.reduce((a, b) => (playerNames({ difficulty: b }).board.far.length > playerNames({ difficulty: a }).board.far.length ? b : a));
  game.names = playerNames({ difficulty: id }).board;
  game.mode = 'match';
  Object.assign(presenter.match.far, { points: 40, aces: 12, firstServes: 50, firstFaults: 20, winners: 30, unforced: 22, bpChances: 6, bpWon: 3 });
  const c = presenter.callout;
  const cards = [];
  presenter._setBreak(game, { events: [{ type: 'set', setIndex: 1, winner: FAR, games: [6, 7] }] });
  cards.push(presenter._pendingCard);
  presenter._pendingCard = null;
  for (const card of cards) {
    assert.ok(card && card.rows.length >= 4);
    c.clear();
    const { g, log } = squeezeLog();
    c.cardCtx = g;
    c.show(card.title, { card });
    c.update(1 / 60, camera, false);
    assert.ok(log.length > 10, 'painted');
    for (const [text, k] of log) assert.ok(k >= 0.8, `"${text}" squeezed to ${(k * 100).toFixed(0)} %`);
  }
});
