// The page side of tools/session-cost.mjs (loaded by it into an empty page
// served by the dev server; the game never imports it): the frame's logic of a
// headset session, timed and its allocation read, from the first frame on.
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { Presenter } from '../src/game/presenter.js';
import { settleShapes } from '../src/core/shape.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';

const DT = 1 / 72;
const heap = () => performance.memory.usedJSHeapSize;
const makeWorld = () => ({ scoreboard: new THREE.Object3D(), speedBoard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {}, showLandingRing() {}, addDust() {} });
const breathe = () => new Promise((ok) => setTimeout(ok, 0));

let ready = null;
export async function prepare({ seconds = 120, seed = 7, assist = 'easy', difficulty = 'rookie', warm = false, exhibition = 0, settle = warm }) {
  const settings = { ...DEFAULT_SETTINGS, hand: 'right', assist, difficulty, handChosen: true };
  const presenter = new Presenter({ scene: new THREE.Scene(), world: makeWorld(), audio: null, pulse: () => {}, settings });
  if (settle) settleShapes(presenter); // (as main.js does once the presenter is made)
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  const out = {};
  // the landing page before Enter VR: `exhibition` s of the CPU match behind the panel (60 a second)
  if (exhibition > 0) {
    const g = new TennisGame({ seed: seed + 50, sets: 3, nearPlayer: 'ai', difficulty: 'pro' });
    presenter.setGame(g);
    for (let i = 0; i < exhibition * 60; i++) {
      g.step(1 / 60, null);
      presenter.update(1 / 60, camera, null);
      g.events.length = 0;
      if (g.state === 'matchOver') g.restart();
      if (i % 20 === 0) await breathe();
    }
  }
  if (warm) {
    const { JitWarm, drawnParts } = await import('../src/app/jitWarm.js');
    const w = new JitWarm({ settings, from: presenter.nearBody, draw: drawnParts(presenter) });
    const slices = [];
    while (!w.done) {
      const t = performance.now();
      w.run(6);
      slices.push(performance.now() - t);
      await breathe();
    }
    slices.sort((x, y) => x - y);
    out.warm = { frames: w.frames, ms: w.spent, slices: slices.length, p50: slices[slices.length >> 1], p99: slices[Math.floor(slices.length * 0.99)], max: slices[slices.length - 1] };
  }
  ready = { out, presenter, camera, settings, seconds, seed, assist, difficulty };
}

// The session itself.
export async function session() {
  const { out, presenter, camera, settings, seconds, seed, assist, difficulty } = ready;
  const game = new TennisGame({ seed, sets: 3, difficulty, assist, hand: 'right' });
  presenter.setGame(game);
  presenter.vr = true;
  presenter.introEnabled = false;
  const shell = new HumanShell(new THREE.Group(), { settings });
  const robot = new RobotHuman({ seed: seed + 1000, hand: 'right' });
  const n = Math.round(seconds / DT);
  const ms = new Float64Array(n);
  const bytes = new Float64Array(n).fill(NaN);
  const live = new Uint8Array(n);
  const what = new Array(n).fill('');
  let was = '';
  if (globalThis.gc) globalThis.gc();
  for (let i = 0; i < n; i++) {
    const xr = robot.update(DT, game, shell);
    const h0 = heap();
    const t0 = performance.now();
    const inp = shell.update(DT, xr, game);
    const from = game.events.length;
    game.step(DT, inp);
    const t1 = performance.now();
    const h1 = heap();
    robot.observe(game.events, from);
    let w = game.state !== was ? `>${game.state}` : '';
    was = game.state;
    for (const e of game.events) w += ` ${e.type}`;
    what[i] = w;
    camera.position.copy(inp.head.position);
    camera.quaternion.copy(inp.head.quaternion);
    camera.updateMatrixWorld();
    const h2 = heap();
    const t2 = performance.now();
    presenter.update(DT, camera, inp, camera, DT);
    const t3 = performance.now();
    const h3 = heap();
    game.events.length = 0;
    if (game.state === 'matchOver') game.restart();
    live[i] = game.state === 'live' ? 1 : 0;
    ms[i] = t1 - t0 + (t3 - t2);
    if (h1 >= h0 && h3 >= h2) bytes[i] = h1 - h0 + (h3 - h2);
    // the browser's own turn, as between two frames (its compiler threads hand their code over)
    if (i % 4 === 3) await breathe();
  }
  return { ...out, ms: Array.from(ms), bytes: Array.from(bytes), live: Array.from(live), what };
}
