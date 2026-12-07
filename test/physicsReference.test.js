// The ball physics against published measurements (round 2 audit,
// docs/dev/reports/physics-realism.md; the shots, tests and sources are in
// test/helpers/physicsAudit.js, the tables come from tools/physics-audit.mjs).
// Each band is the published figure with a tolerance for what differs between
// a model and a measurement (shot-to-shot spread, the exact launch).
//   - aerodynamics: lift coefficient C_L(S) on the published fits
//     (Stepanek 1988; Cross & Lindsey S/(2S+1)), capped at high spin
//   - courts: ITF Court Pace Rating classes (slow <= 29, medium-fast 40-44,
//     fast >= 45) from the ITF test (30 m/s, 16 deg, no spin); ITF rebound
//     1.35-1.47 m from 2.54 m on the reference (rigid) court; a clay court
//     absorbs at least as much as that at normal incidence, yet bounces
//     steeper than hard at an oblique incidence (Cross 2003, 2008)
//   - shots: serves cross the net at 1.1-1.75 m (Kovalchik & Reid 2017),
//     a flat serve keeps ~0.7 of its speed to the bounce (Rioult et al. 2015),
//     forehands clear the net by ~0.5-1 m (Hawk-Eye, On the T), land at
//     ~19 deg and ~21.6 m/s (Lane et al. 2016; Cross 2019)
//   - topspin grips on every court: the outgoing pace of a heavy forehand
//     hardly depends on the court (Cross 2019), unlike a flat or sliced ball
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOTS, flyShot, cprTest, dropTest, liftTable } from './helpers/physicsAudit.js';
import { SURFACES } from '../src/core/constants.js';

const inBand = (x, lo, hi, msg) => assert.ok(x >= lo && x <= hi, `${msg}: ${typeof x === 'number' ? x.toFixed(3) : x} not in [${lo}, ${hi}]`);

test('aerodynamics: lift coefficient on the published fits', () => {
  for (const r of liftTable()) {
    if (r.S <= 1) assert.ok(Math.abs(r.model - r.stepanek) < 0.01, `C_L(${r.S}) = ${r.model.toFixed(3)} vs Stepanek ${r.stepanek.toFixed(3)}`);
    else assert.ok(r.model <= r.stepanek + 1e-9 && r.model > 0.3, `C_L(${r.S}) capped below the fit`);
  }
});

test('courts: ITF pace classes, rebound, and clay digging in at an oblique bounce', () => {
  const hard = cprTest(SURFACES.hard);
  const clay = cprTest(SURFACES.clay);
  const grass = cprTest(SURFACES.grass);
  inBand(hard.cpr, 35, 45, 'hard CPR (medium / medium-fast)');
  assert.ok(clay.cpr <= 29, `clay CPR ${clay.cpr} (slow <= 29)`);
  assert.ok(grass.cpr >= 40, `grass CPR ${grass.cpr} (fast)`);
  // the clay ball comes off steeper and slower than on hard
  assert.ok(clay.angleOut > hard.angleOut + 1.5, `clay ${clay.angleOut} vs hard ${hard.angleOut} deg out`);
  assert.ok(clay.speedOut < hard.speedOut - 1, 'clay slows the ball more');
  // ITF rebound from 2.54 m: the reference court in spec; clay never above it
  const dHard = dropTest(SURFACES.hard);
  const dClay = dropTest(SURFACES.clay);
  const dGrass = dropTest(SURFACES.grass);
  inBand(dHard, 1.35, 1.47, 'hard drop rebound m');
  assert.ok(dClay <= dHard, `clay drop ${dClay} above hard ${dHard}`);
  inBand(dClay, 1.2, dHard, 'clay drop rebound m');
  inBand(dGrass, 1.2, dHard, 'grass drop rebound m');
});

test('shots: every published reference band holds on the hard court', () => {
  const rows = [];
  for (const shot of SHOTS) {
    const r = flyShot(shot, SURFACES.hard);
    assert.ok(r && r.bounce, `${shot.id} solved and landed`);
    const b = r.bounce;
    const got = {
      netHeight: r.netHeight,
      netClear: r.netClear,
      angleIn: b.angleIn,
      speedIn: b.speedIn,
      bounceRatio: b.speedIn / (r.launchKmh / 3.6),
      heightAtBaseline: r.baseline ? r.baseline.y : NaN,
    };
    for (const [k, [lo, hi, src]] of Object.entries(shot.ref)) {
      inBand(got[k], lo, hi, `${shot.id}.${k} (${src})`);
      rows.push(`${shot.id}.${k} ${got[k].toFixed(2)} in [${lo}, ${hi}]`);
    }
    // every shot lands where it was aimed (the solver and the flight agree)
    assert.ok(Math.hypot(b.x - shot.target.x, b.z - shot.target.z) < 0.1, `${shot.id} lands on target`);
  }
  console.log('physics reference:\n  ' + rows.join('\n  '));
});

test('shots: rebound steeper than incidence; topspin grips on every court', () => {
  const fh = SHOTS.find((s) => s.id === 'proForehand');
  const flat = SHOTS.find((s) => s.id === 'flatDrive');
  const by = (shot) => Object.fromEntries(['hard', 'clay', 'grass'].map((id) => [id, flyShot(shot, SURFACES[id]).bounce]));
  const F = by(fh);
  const D = by(flat);
  for (const id of ['hard', 'clay', 'grass']) {
    // Lane et al. 2016: rebound typically 0-10 deg steeper than incidence
    inBand(F[id].angleOut - F[id].angleIn, 0, 10, `${id} forehand rebound - incidence deg`);
    assert.equal(F[id].slid, false, `${id}: a 2750 rpm forehand grips`);
  }
  // the heavy topspin forehand leaves every court at nearly the same pace...
  const fo = ['hard', 'clay', 'grass'].map((id) => F[id].speedOut);
  assert.ok(Math.max(...fo) / Math.min(...fo) < 1.05, `forehand out speeds ${fo.map((v) => v.toFixed(2))}`);
  // ... while a flat drive slides and the clay takes more off it
  assert.ok(D.clay.speedOut < D.hard.speedOut - 1, 'flat drive slower off clay');
  assert.ok(D.clay.angleOut > D.hard.angleOut, 'flat drive steeper off clay');
  // a slice stays low (its apex after the bounce), a topspin ball kicks up
  const sl = flyShot(SHOTS.find((s) => s.id === 'sliceBackhand'), SURFACES.hard);
  const tf = flyShot(fh, SURFACES.hard);
  assert.ok(sl.apex2 < tf.apex2 - 0.3, `slice apex after ${sl.apex2} vs forehand ${tf.apex2}`);
});
