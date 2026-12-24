// The last audit's faults: a hard slice stays a slice and its pace has no
// cliff; the summary's "Balls returned" and "Clean hits"; Auto-move by blinks
// alone; the light vignette on every glide faster than 1.5 m/s; your serve's
// ball never jumps more than 12 cm onto the strings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { playCell } from './helpers/assistStats.js';
import { assistConfig, assistShot, easyVs, ownShare, HARD_SLICE } from '../src/game/assist.js';
import { spinComponents } from '../src/physics/flight.js';
import { flyFirstBounce } from '../src/physics/shotSolver.js';
import { resolveImpact } from '../src/racket/racketPhysics.js';
import { HEAD_CENTER_Y } from '../src/racket/racketSpec.js';
import { HumanShell, AUTO_MOVE, AUTO_MOVE_HYBRID, GLIDE_VIGNETTE } from '../src/game/humanShell.js';
import { Vignette, VIGNETTE, VIGNETTE_HOLD, vignetteCap, FadeScreen } from '../src/player/comfort.js';
import { ContactFeel, FEEL, FEEL_SLOTS } from '../src/game/contactFeel.js';
import { Diagnostics, diag } from '../src/game/diag.js';
import { buildReport } from '../src/ui/sessionReport.js';
import { SETTING_OPTIONS, validateSetting, formatSetting, DEFAULT_SETTINGS } from '../src/ui/settings.js';

installFakeDom();
const { autoMoveState, autoMoveValue, AUTO_MOVE_STEPS, AUTO_MOVE_WORDS } = await import('../src/ui/pauseMenu.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const RPM = 60 / (2 * Math.PI);
const DEG = Math.PI / 180;

// The strings meeting a ball at 12 m/s with a swing of `hs` m/s going down by `down` deg, the face open by `open` deg.
function sliced(hs, down, open) {
  const tilt = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), open * DEG);
  const q = tilt.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)));
  const n = V(0, 0, -1).applyQuaternion(tilt);
  const nl = n.clone().applyQuaternion(q.clone().invert());
  const contact = { pointLocal: V(0, HEAD_CENTER_Y, nl.z > 0 ? 0.002 : -0.002), normalLocal: nl, normalWorld: n, racketMatrix: new THREE.Matrix4().compose(V(0, 0, 0), q, V(1, 1, 1)), part: 'strings', onBed: true };
  const head = V(0, -Math.sin(down * DEG) * hs, -Math.cos(down * DEG) * hs);
  return { res: resolveImpact({ ballVelocity: V(0, -1, 12), ballSpin: V(1500 / RPM, 0, 0), racketPointVelocity: head, contact }), head };
}

test('a slicing swing is a slice at any speed (6-30 m/s: Easy, Assisted, Light), and on Easy and Assisted its pace has no cliff', () => {
  const easy = assistConfig('easy');
  for (const [name, cfg, own] of [['Easy', easy, false], ['Easy, your own share', easy, true], ['Easy v Club', easyVs(easy, 'club'), true], ['Assisted', assistConfig('full'), false], ['Light', assistConfig('light'), false]]) {
    for (const [down, open] of [[25, 10], [35, 15], [20, 8]]) {
      for (const from of [V(0.5, 0.6, 12), V(0.5, 1, 12), V(-2, 1.4, 11), V(1.5, 1, 13)]) {
        let last = NaN;
        for (let hs = 6; hs <= 30; hs += 1) {
          const { res, head } = sliced(hs, down, open);
          const o = assistShot(cfg, { from, velocity: res.velocity, spin: res.spin, head, clean: true, serve: null, volley: false, inSpeed: 12, look: V(0, 0, -1), own: own ? ownShare(0.05, hs) : 0 });
          const top = spinComponents(o.velocity, o.spin, {}).topspin * RPM;
          const kmh = o.velocity.length() * 3.6;
          const tag = `${name}, ${down} deg down, from ${from.y} m, ${hs} m/s: ${kmh.toFixed(0)} km/h, ${top.toFixed(0)} rpm`;
          assert.ok(top <= HARD_SLICE.least + 1, tag);
          if (cfg.aim.knee) {
            // (Assisted from 7 m/s: a gentler slice from deep is raised over its range, 67 km/h, a step it always had)
            if (name !== 'Assisted' || hs > 7) assert.ok(!(Math.abs(kmh - last) > 8), `${tag} (${last.toFixed(0)} km/h a m/s slower)`);
            const fl = flyFirstBounce(from, o.velocity, o.spin, {});
            assert.ok(fl.landed && fl.netClearance > 0 && fl.z < 0 && fl.z > -11.9, `${tag}: in`);
          }
          last = kmh;
        }
      }
    }
  }
});

test('the summary: "Balls returned" are the contacts (one met while Auto-move carries you once, not twice), "Clean hits" the clean ones of them', () => {
  const d = new Diagnostics();
  d.count('contact.zone', 20);
  d.count('contact.late', 4);
  d.count('contact.carried', 9);
  d.count('hit.clean', 17);
  d.count('miss.late', 6);
  const get = (k) => (buildReport(d.snapshot()).summary.find((r) => r[0] === k) || [])[1];
  assert.equal(get('Balls returned'), '24 of 30');
  assert.equal(get('Clean hits'), '17 of 24');
  // a real session of the novice's: some clean, never all, never more than the contacts
  playCell({ assist: 'easy', difficulty: 'rookie', points: 25, seed: 7, player: 'novice' });
  const c = diag.snapshot().counts;
  const hits = ['zone', 'block', 'touch', 'early', 'late'].reduce((a, k) => a + (c[`contact.${k}`] || 0), 0);
  assert.ok(hits > 40 && c['hit.clean'] > 0.3 * hits && c['hit.clean'] < hits, `${c['hit.clean']} clean of ${hits}`);
});

test('Auto-move "On (blink only)": in the settings and the menu, the default unchanged; never a glide', () => {
  assert.equal(DEFAULT_SETTINGS.autoMove, 'autoBlink');
  assert.equal(validateSetting('autoMove', 'blinkOnly'), 'blinkOnly');
  assert.equal(formatSetting('autoMove', 'blinkOnly'), 'On (blink only)');
  assert.ok(SETTING_OPTIONS.autoMove.choices.some((c) => c.value === 'blinkOnly'));
  assert.ok(AUTO_MOVE_STEPS.includes('blinkOnly') && AUTO_MOVE_WORDS.blinkOnly === 'On (blink only)');
  for (const step of AUTO_MOVE_STEPS) assert.equal(autoMoveState({ autoMove: autoMoveValue({}, step) }), step);
  // twenty points: Auto-move's drift never carries you
  let drifted = 0;
  const step = HumanShell.prototype._autoMove;
  HumanShell.prototype._autoMove = function (...a) {
    const on = step.apply(this, a);
    if (on) drifted++;
    return on;
  };
  const b0 = diag.get('automove.blinks');
  try {
    playCell({ assist: 'easy', difficulty: 'club', points: 20, seed: 7, player: 'novice', shell: { autoMove: 'blinkOnly' } });
  } finally {
    HumanShell.prototype._autoMove = step;
  }
  assert.ok(diag.get('automove.blinks') !== b0 && drifted === 0, `${drifted} frames of drift`);
  // too late for a blink: you stay
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'blinkOnly' }, fade: new FadeScreen(null) });
  assert.ok(shell.blinkOnly && shell.autoMoveStyle === 'blink' && shell.blinkGlide === 0);
  const game = { time: 10, assist: 'easy', difficulty: 'rookie', mode: 'match', nearIsHuman: true, landing: { hitAt: 9.8 }, racket: { valid: false }, stats: {} };
  const go = (at) => {
    shell._autoStop();
    Object.assign(shell._auto, { version: 1, at, sx: 2, sz: 12.3 });
    shell.rig.position.set(0, 0, 12.3);
    shell._startCarry(game);
    return shell._auto.mode;
  };
  assert.equal(go(11.1), 'blink');
  assert.equal(go(10 + 0.5 * AUTO_MOVE.blinkLead), 'none');
  // back to the default: the hybrid
  shell.applySettings({ autoMove: 'autoBlink' });
  assert.ok(!shell.blinkOnly && shell.blinkGlide === AUTO_MOVE_HYBRID.glideMax);
});

test("the vignette is drawn, lightly, on Auto-move's short glides and the glide back while they go faster than 1.5 m/s; near the ball it stays held", () => {
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' }, fade: new FadeScreen(null) });
  const A = shell._auto;
  for (const mode of ['carry', 'recover', 'brake']) {
    Object.assign(A, { mode, light: mode === 'carry', vig: VIGNETTE_HOLD.cap });
    shell._drift.x = 1.4;
    assert.equal(shell.autoVignette, VIGNETTE_HOLD.cap, `${mode}: a slow one as before`);
    shell._drift.x = 1.9;
    assert.equal(shell.autoVignette, GLIDE_VIGNETTE.light);
  }
  assert.ok(GLIDE_VIGNETTE.light > VIGNETTE.minDraw && GLIDE_VIGNETTE.light <= 0.35, 'drawn, and light');
  const v = new Vignette(null);
  for (let i = 0; i < 36; i++) v.update(1 / 72, 1.9, false, true, 0, vignetteCap(null, null, shell.autoVignette));
  assert.ok(v.strength > VIGNETTE.minDraw && v.strength <= GLIDE_VIGNETTE.light + 1e-6, `strength ${v.strength.toFixed(3)}`);
  const swinging = { racket: { valid: true, headSpeed: 9 } };
  assert.equal(vignetteCap(swinging, null, shell.autoVignette), VIGNETTE_HOLD.cap);
  // a glide with a larger ceiling of its own keeps it
  A.vig = 0.45;
  assert.equal(shell.autoVignette, 0.45);
  A.mode = 'none';
  assert.equal(shell.autoVignette, 0);
});

test("the hit frame: your serve's ball is drawn at most FEEL.jumpServe from where it was, a rally ball at most FEEL.jump", () => {
  const feel = new ContactFeel();
  // the drawn ball hanging still 0.4 m from the strings
  const at = V(0.4, 2.4, 11);
  const m = new THREE.Matrix4().makeTranslation(0, 2.4 - HEAD_CENTER_Y, 11);
  const strings = V(0, 0, 0);
  const drawn = V(0, 0, 0);
  for (const [serve, most] of [[true, FEEL.jumpServe], [false, FEEL.jump]]) {
    feel.d.set([at.x, at.y, at.z, 0, 0, 0, 2]);
    feel.f[FEEL_SLOTS.dt] = 1 / 72;
    feel.hitPoints(m, 1, strings, drawn, serve);
    assert.ok(Math.abs(drawn.distanceTo(at) - most) < 1e-9, `${serve ? 'serve' : 'rally'}: ${drawn.distanceTo(at)}`);
  }
  assert.equal(FEEL.jumpServe, 0.12);
});
