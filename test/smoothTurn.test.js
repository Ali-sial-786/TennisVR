// Turning is smooth (the owner's playtest: "I don't want it to snap"): the default, for saved settings too, for
// both racket hands, with no step in the view, its rate or the way the move stick runs you (src/player/locomotion.js,
// src/game/humanShell.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HumanShell } from '../src/game/humanShell.js';
import { DEFAULT_SETTINGS, loadSettings, STORAGE_KEY, SETTINGS_VERSION } from '../src/ui/settings.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DT = 1 / 72;

function world(hand) {
  const pad = (x) => ({ tracked: true, grip: { position: V(x, 1.1, -0.35), quaternion: new THREE.Quaternion() }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, buttons: {}, aim: { valid: false } });
  const xr = { head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { left: pad(-0.25), right: pad(0.25) } };
  const rig = new THREE.Group();
  rig.position.set(0, 0, 12.5);
  const shell = new HumanShell(rig, { settings: { ...DEFAULT_SETTINGS, hand } });
  shell.applySettings({ ...DEFAULT_SETTINGS, hand, autoMove: 'off' });
  shell.reset();
  const game = {
    state: 'pointOver', assist: 'easy', nearIsHuman: true, lastHitBy: null, ball: { active: false }, racket: null, time: 0,
    playerBounds: { minX: -8, maxX: 8, minZ: 0.4, maxZ: 17 }, rigJumped() { this.jumps = (this.jumps || 0) + 1; }, comfort: null,
  };
  return { xr, shell, rig, game };
}

test('smooth is the default, and a stored snap (the old default) becomes it once; one chosen since stays', () => {
  assert.equal(DEFAULT_SETTINGS.turnMode, 'smooth');
  const load = (o) => loadSettings({ storage: { getItem: (k) => (k === STORAGE_KEY ? JSON.stringify(o) : null), setItem() {} } });
  assert.equal(load({ v: 10, turnMode: 'snap', snapDeg: 45, hand: 'left' }).turnMode, 'smooth');
  assert.equal(load({ v: 10, turnMode: 'snap', hand: 'left' }).hand, 'left');
  assert.equal(load({ v: SETTINGS_VERSION, turnMode: 'snap' }).turnMode, 'snap');
});

for (const hand of ['left', 'right']) {
  test(`racket in the ${hand} hand: its stick turns you with no jump, the other one never turns you`, () => {
    const { xr, shell, rig, game } = world(hand);
    const off = hand === 'left' ? 'right' : 'left';
    const full = (shell.loco.settings.smoothTurnDegPerSec * Math.PI) / 180;
    let yaw = rig.rotation.y;
    let rate = 0;
    let turned = 0;
    for (let i = 0; i < 180; i++) {
      xr.hands[hand].stick.x = i < 80 ? 1 : i < 130 ? -0.6 : 0; // hard one way, half the other, let go
      shell.update(DT, xr, game);
      let d = rig.rotation.y - yaw;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      yaw = rig.rotation.y;
      turned += Math.abs(d);
      assert.ok(Math.abs(d) <= full * DT + 1e-9, `frame ${i}: ${((d * 180) / Math.PI).toFixed(1)} deg at once`);
      assert.ok(Math.abs(d / DT - rate) <= 0.13 * full, `frame ${i}: the rate stepped by ${(((d / DT - rate) / full) * 100).toFixed(0)} %`);
      rate = d / DT;
    }
    assert.ok(turned > 1.5, `${turned.toFixed(2)} rad`);
    assert.equal(rate, 0);
    assert.equal(game.jumps || 0, 0);
    yaw = rig.rotation.y;
    for (let i = 0; i < 60; i++) {
      xr.hands[off].stick.x = Math.sin(i / 5);
      shell.update(DT, xr, game);
    }
    assert.equal(rig.rotation.y, yaw);
  });
}

test('running while you turn: the run keeps its direction to the end of the tilt; tilted again, it is the axis you face', () => {
  const { xr, shell, game } = world('left');
  xr.hands.right.stick.y = -1;
  for (let i = 0; i < 20; i++) shell.update(DT, xr, game);
  xr.hands.left.stick.x = 1;
  for (let i = 0; i < 65; i++) {
    shell.update(DT, xr, game); // (about 95 degrees to the right)
    const v = shell.loco.velocity;
    assert.ok(Math.atan2(Math.abs(v.x), -v.z) < 0.06, `frame ${i}: it runs ${((Math.atan2(v.x, -v.z) * 180) / Math.PI).toFixed(0)} deg off`);
  }
  xr.hands.left.stick.x = 0;
  xr.hands.right.stick.y = 0;
  for (let i = 0; i < 30; i++) shell.update(DT, xr, game);
  xr.hands.right.stick.y = -1;
  for (let i = 0; i < 20; i++) shell.update(DT, xr, game);
  const v = shell.loco.velocity;
  assert.ok(v.x > 3 && Math.abs(v.z) < 0.1, `forward is where you face: ${v.x.toFixed(1)}, ${v.z.toFixed(1)}`);
});

test('mid-swing a smooth turn dies away at once and comes back by itself; a racket only carried about does not stop it', () => {
  const { xr, shell, game } = world('left');
  const speed = (v) => { game.racket = { valid: true, headSpeed: v, bodyHeadVelocity: (o) => o.set(0, 0, -v) }; };
  const run = (n) => { for (let i = 0; i < n; i++) shell.update(DT, xr, game); };
  xr.hands.left.stick.x = 1;
  speed(4);
  run(30);
  const full = shell.loco.turnRate;
  assert.ok(full < -2);
  speed(12);
  run(10);
  assert.equal(shell.loco.turnRate, 0);
  speed(1);
  run(30);
  assert.equal(shell.loco.turnRate, full);
});
