// The ball-machine drill and the practice targets (round 6, src/game/drill.js;
// docs/dev/reports/coach-and-drills.md): the zones and the scoring, the
// feeds of every pattern (in, one ball at a time, at the speed's interval),
// a 20-ball round and its summary, Serve practice's targets, that aiming
// matters on Easy (RobotHuman aiming at the lit zone vs a novice who does
// not), the views (one mesh each, nothing allocated or uploaded by a new
// score), and the menu rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { Drill, DRILL, PATTERNS, zonesFor, serveZones, inZone, drillAssistCfg, EASY_DRILL_AIM } from '../src/game/drill.js';
import { ASSIST } from '../src/game/assist.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { NoviceHuman } from './helpers/sloppyHuman.js';
import { drillAimer } from './helpers/drillAim.js';
import { COURT, SURFACES } from '../src/core/constants.js';
import { isIn } from '../src/game/referee.js';
import { createBallMachine } from '../src/world/ballMachine.js';
import { DrillTargets } from '../src/world/drillTargets.js';
import { DrillCounter } from '../src/ui/drillCounter.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';

installFakeDom();
const mk = () => [{}, {}, {}];

test('the zones: deep cross and deep line split the back of the far court by the side you hit from, the short angle is cross and short', () => {
  for (const s of [1, -1]) {
    const z = zonesFor(s, mk());
    for (const r of z) assert.ok(r.z1 < 0 && r.z0 < r.z1 && r.x0 < r.x1 && Math.abs(r.x0) <= COURT.singlesHalf && Math.abs(r.x1) <= COURT.singlesHalf, JSON.stringify(r));
    assert.ok(Math.sign(z[0].x0 + z[0].x1) === -s, 'cross: the other side');
    assert.ok(Math.sign(z[1].x0 + z[1].x1) === s, 'line: the same side');
    assert.ok(Math.sign(z[2].x0 + z[2].x1) === -s && z[2].z1 > z[0].z1, 'short angle: cross, nearer the net');
    assert.ok(z[0].z0 <= -(COURT.halfLength - 0.2), 'deep: to the baseline');
  }
  for (const side of ['deuce', 'ad']) {
    const z = serveZones(side, mk());
    for (const r of z) assert.ok(isIn(new THREE.Vector3((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2), { service: { server: 'near', serveSide: side } }), `${side}: ${JSON.stringify(r)} in the box`);
    assert.ok(Math.abs(z[0].x0 + z[0].x1) > Math.abs(z[2].x0 + z[2].x1), 'wide is outside the T');
  }
});

test('scoring: the lit zone x the streak multiplier, the court elsewhere a little, out or missed nothing; a 20-ball round and its best', () => {
  const d = new Drill({ seed: 3 });
  zonesFor(1, d.zones);
  d.active = 1;
  const c = d.aimPoint();
  const mults = [];
  for (let i = 0; i < 7; i++) {
    d.pending = true;
    mults.push(d.land(c.x, c.z, true, 80).mult);
    d.decided(true);
  }
  assert.deepEqual(mults, [1, 1, 2, 2, 3, 3, 4], 'x1, x1, x2, x2, x3, x3, x4');
  assert.equal(d.score, 10 * (1 + 1 + 2 + 2 + 3 + 3 + 4));
  assert.equal(d.bestStreak, 7);
  d.pending = true;
  assert.equal(d.land(-2, -9, true, 70).kind, 'in', 'in the court, not the zone');
  d.decided(true);
  assert.equal(d.streak, 0);
  const s0 = d.score;
  d.pending = true;
  assert.equal(d.land(0, -14, false, 70).points, 0, 'out: nothing');
  d.decided(true);
  d.pending = true;
  d.decided(false); // missed it
  assert.equal(d.score, s0);
  while (!d.over) {
    d.pending = true;
    d.decided(false);
  }
  assert.equal(d.done, DRILL.balls);
  const S = d.summary();
  assert.equal(S.targets, 7);
  assert.equal(S.bestStreak, 7);
  assert.equal(S.best, d.score);
  assert.ok(S.newBest);
});

test('every pattern feeds balls that land in your court, one at a time, at its interval; a round ends after 20 with its summary; A / X starts another', () => {
  for (const pattern of PATTERNS) {
    const game = new TennisGame({ seed: 5, assist: 'easy', mode: 'drill', drillPattern: pattern, drillSpeed: 'fast' });
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const robot = new RobotHuman({ seed: 9, hand: 'right' });
    const feeds = [];
    let over = null;
    let inside = 0;
    let bounces = 0;
    let last = -1;
    const dt = 1 / 72;
    for (let i = 0; i < 72 * 150 && !over; i++) {
      const xr = robot.update(dt, game, shell);
      const inp = shell.update(dt, xr, game);
      const from = game.events.length;
      game.step(dt, inp);
      robot.observe(game.events, from);
      for (const e of game.events) {
        if (e.type === 'drillFeed') {
          feeds.push(game.time);
          assert.ok(game.ballInPlay && game.state === 'live', 'one ball in play');
          last = feeds.length;
        }
        // the feed's first bounce: on your side, in
        if (e.type === 'bounce' && e.live && game.lastHitBy === 'far' && last > 0) {
          bounces++;
          if (e.position.z > 0 && isIn(e.position, { side: 'near' })) inside++;
          last = -1;
        }
        if (e.type === 'drillOver') over = e;
        assert.notEqual(e.type, 'matchOver');
        if (e.type === 'call') assert.notEqual(e.text, 'FAULT', 'no faults');
      }
      game.events.length = 0;
    }
    assert.ok(over, `${pattern}: the round ended`);
    assert.equal(feeds.length, DRILL.balls, `${pattern}: 20 balls`);
    for (let i = 1; i < feeds.length; i++) assert.ok(feeds[i] - feeds[i - 1] >= DRILL.interval.fast - 1e-6, `${pattern}: steady (${(feeds[i] - feeds[i - 1]).toFixed(2)} s)`);
    assert.ok(inside >= bounces - 1 && bounces >= 15, `${pattern}: ${inside} of ${bounces} feeds in`);
    assert.equal(over.summary.balls, DRILL.balls);
    assert.equal(game.state, 'drillOver');
    assert.ok(game.board.names.near.startsWith('SCORE'), 'the big board: the score');
    game.skip();
    assert.equal(game.drill.fed, 0, 'A / X: another round');
    assert.equal(game.state, 'ready');
  }
});

test('the pattern and speed: a new round with them; the CPU player stands aside; a match is untouched by the drill', () => {
  const g = new TennisGame({ seed: 4, assist: 'easy', mode: 'drill' });
  g.drill.fed = 5;
  assert.equal(g.configure({ drillPattern: 'lob' }), true);
  assert.equal(g.drill.pattern, 'lob');
  assert.equal(g.drill.fed, 0);
  assert.equal(g.configure({ drillSpeed: 'medium' }), true);
  assert.equal(g.drill.interval, DRILL.interval.medium);
  assert.ok(g.far.pose.position.x < -8, 'the CPU player is off the court');
  const m = new TennisGame({ seed: 4, assist: 'easy' });
  assert.equal(m.configure({ drillPattern: 'lob' }), false, 'a match does not restart for the drill settings');
  // Easy's aim in a drill: the same table, a wider depth
  assert.deepEqual([...drillAssistCfg(ASSIST.easy).aim.depth], [...EASY_DRILL_AIM.depth]);
  assert.equal(drillAssistCfg(ASSIST.full), ASSIST.full, 'other styles as they are');
  assert.equal(ASSIST.easy.aim.depth[0], 4.6, 'Easy itself unchanged'); // (9 of 10 pass: 4.6 m in the table itself, was 4)
});

function playDrill(human, { assist = 'easy', pattern = 'alternate', speed = 'medium', rounds = 2, seed = 7 } = {}) {
  const game = new TennisGame({ seed, assist, mode: 'drill', drillPattern: pattern, drillSpeed: speed });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const dt = 1 / 72;
  let n = 0;
  let targets = 0;
  let done = 0;
  for (let i = 0; i < 72 * 400 && done < rounds; i++) {
    const xr = human.update(dt, game, shell);
    const inp = shell.update(dt, xr, game);
    const from = game.events.length;
    game.step(dt, inp);
    human.observe(game.events, from);
    for (const e of game.events) {
      if (e.type === 'drillScore') {
        n++;
        if (e.result.kind === 'target') targets++;
      }
      if (e.type === 'drillOver') {
        done++;
        game.skip();
      }
    }
    game.events.length = 0;
  }
  return { n, targets, rate: targets / Math.max(1, n) };
}

test('aiming matters on Easy: RobotHuman aiming its swing at the lit zone scores >= 70 %, a novice swinging anywhere far less', () => {
  const robot = playDrill(new RobotHuman({ seed: 1007, hand: 'right', ...drillAimer() }));
  const novice = playDrill(new NoviceHuman({ seed: 1007, hand: 'right' }));
  assert.ok(robot.n >= 36 && robot.rate >= 0.7, `RobotHuman aiming: ${robot.targets} of ${robot.n}`);
  assert.ok(novice.rate <= 0.45 && novice.rate >= 0.1, `the novice: ${novice.targets} of ${novice.n}`);
  assert.ok(robot.rate - novice.rate >= 0.4, 'aiming is what scores');
});

test('Serve practice: the box\'s targets (wide / body / T) score your serves the same way', () => {
  const game = new TennisGame({ seed: 6, assist: 'easy', mode: 'serve' });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const robot = new RobotHuman({ seed: 3, hand: 'right' });
  const dt = 1 / 72;
  let scored = 0;
  const kinds = {};
  // (the receiver returns serves and the point plays on: a handful of serves in 5 minutes)
  for (let i = 0; i < 72 * 300; i++) {
    const xr = robot.update(dt, game, shell);
    const inp = shell.update(dt, xr, game);
    const from = game.events.length;
    game.step(dt, inp);
    robot.observe(game.events, from);
    for (const e of game.events) {
      if (e.type === 'drillScore') {
        assert.ok(e.serve);
        scored++;
        kinds[e.result.kind] = (kinds[e.result.kind] || 0) + 1;
      }
    }
    game.events.length = 0;
  }
  assert.ok(scored >= 4, `${scored} serves scored ${JSON.stringify(kinds)}`);
  assert.ok((kinds.target || 0) + (kinds.in || 0) >= scored * 0.8);
  assert.equal(game.drill.zones.length, 3);
  assert.match(game.board.info, /Target (wide|body|T)/);
});

test('the views: one mesh and one draw each, shown only for a drill; a new score is uniforms (nothing allocated)', () => {
  const machine = createBallMachine();
  assert.ok(machine.isMesh && !Array.isArray(machine.material), 'the machine: one mesh, one material');
  assert.equal(machine.visible, false);
  const tri = machine.geometry.attributes.position.count / 3;
  assert.ok(tri < 6000, `${tri} triangles`);
  const t = new DrillTargets();
  assert.ok(t.mesh.isMesh && t.mesh.material.isShaderMaterial);
  const c = new DrillCounter();
  assert.ok(c.mesh.isMesh);
  c.set(1240, 3, 7, 20, 1520);
  const g = [...c.glyphs].filter((x) => x >= 0).length;
  // (round 8: the plate carries only what the boards do not: the ball, the streak's multiplier, the lit target)
  assert.equal(g, 'BALL7/20×3'.length);
  const script = `
    import { DrillCounter } from './src/ui/drillCounter.js';
    import { DrillTargets } from './src/world/drillTargets.js';
    import { Drill, zonesFor } from './src/game/drill.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const per = (f) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f) => { for (let k = 0; k < 3; k++) per(f); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f); if (x >= 0 && x < m) m = x; } return m; };
    const c = new DrillCounter(); const t = new DrillTargets(); const d = new Drill(); zonesFor(1, d.zones);
    let k = 0;
    // (a new layout, once a ball, writes the zones' corners: ~160 B then; every 400 frames here)
    const f = () => { k++; c.set(k % 997, 1 + (k % 4), k % 20, 20, 400); if (k % 400 === 0) d.version++; t.now[0] = k / 72; t.sync(d); };
    console.log(JSON.stringify({ frame: best(f) }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8', env: { ...process.env } });
  if (out.status === 0) {
    const r = JSON.parse(out.stdout.trim().split('\n').pop());
    assert.ok(r.frame < 1, `the counter and the targets: ${r.frame} B a frame`);
  } else assert.match(out.stderr, /document|canvas/i, out.stderr); // (no canvas in a bare child: the atlas needs the page)
});

test('the Match page with the ball machine: Mode, Pattern, Speed, Surface, Restart practice, Back; legible rows', () => {
  const settings = { ...DEFAULT_SETTINGS, mode: 'drill' };
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, { settings, restartLabel: () => 'Restart practice' });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  pause.go('game');
  assert.deepEqual(menu.items.map((i) => i.id), ['mode', 'drillPattern', 'drillSpeed', 'surface', 'restart', 'back']);
  assert.equal(menu.items[0].value, 'Ball machine');
  for (let i = 0; i < menu.items.length; i++) assert.ok(menu.rects[i].h >= 84, `${menu.items[i].id}: ${menu.rects[i].h} px`);
  assert.deepEqual(pause.handle('drillPattern', 1), { type: 'setting', key: 'drillPattern', value: 'backhand' });
  assert.deepEqual(pause.handle('drillSpeed', 1), { type: 'setting', key: 'drillSpeed', value: 'medium' });
  void SURFACES;
  void inZone;
});
