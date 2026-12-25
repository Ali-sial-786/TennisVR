// The audit pass on controls and feel (docs/dev/STATUS.md "The audit pass: controls and feel"), a test a rule:
//   1. a harder swing is a harder ball on Easy and Assisted, and still lands in; serves too
//   2. Auto-move's blinks: rare, and never while you read the opponent's contact
//   3. the coach shrinks Easy's pull for a player who meets everything
//   4. a good contact keeps some of your own shot; a novice's and the Beginner's opponent's never misses for it
//   5. Assisted's ladder in order, Light's Beginner, Simulation's serve help
//   6. clean against fetched from 0.2 m
//   7. Two-handed offered once; the next opponent offered at a change of ends
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { ASSIST, SERVE_HELP, assistShot, makeAssistOut, ownShare, OWN_SHOT, swingPace } from '../src/game/assist.js';
import { flyFirstBounce } from '../src/physics/shotSolver.js';
import { Coach, COACH } from '../src/game/coach.js';
import { HumanShell, AUTO_MOVE_HYBRID, TWO_HAND_OFFER } from '../src/game/humanShell.js';
import { TennisGame, SERVE_OFFER, SIM_OFFER } from '../src/game/game.js';
import { Warmup } from '../src/ui/tutorial.js';
import { hitGrade, reach, REACH } from '../src/game/hitGrade.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { COURT, NEAR, FAR } from '../src/core/constants.js';

installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const spec = (n) => POPULATION.find((p) => p.name === n);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// one groundstroke at head speed h (m/s): rise rad up, az rad to the side
function shot(level, h, { x = 0.5, y = 1, z = 11.5, rise = 0.2, az = 0, own = 0, ownErrs = false, launch = az } = {}) {
  const v = 1.4 * h + 6;
  const from = V(x, y, z);
  const o = assistShot(ASSIST[level], {
    from,
    velocity: V(v * Math.sin(launch), 2 + rise * 8, -v * Math.cos(launch)),
    spin: V(rise >= 0 ? -120 : 120, 0, 0),
    head: V(h * Math.sin(az), h * Math.sin(rise), -h * Math.cos(rise)),
    clean: true, serve: null, volley: false, inSpeed: 14, look: V(0, 0, -1), opponentX: 0, opponentZ: -12, bunt: false, own, ownErrs,
  }, makeAssistOut());
  const f = flyFirstBounce(from, o.velocity, o.spin, {});
  return { kmh: o.speed * 3.6, spin: o.spin.length(), in: f.landed && f.netClearance > 0 && f.z < 0 && f.z > -COURT.halfLength - 0.03 && Math.abs(f.x) < COURT.singlesHalf + 0.03, z: f.z, x: f.x, own: o.own };
}
function serve(level, h) {
  const from = V(0.8, 2.5, 11.6);
  const o = assistShot(ASSIST[level], { from, velocity: V(-0.1 * h, -0.05 * h, -1.45 * h), spin: V(-60, 0, 0), head: V(0, -h * 0.1, -h), clean: true, serve: { server: NEAR, serveSide: 'deuce', second: false }, volley: false, inSpeed: 3, look: V(0, 0, -1), opponentX: 0, opponentZ: -12, bunt: false }, makeAssistOut());
  const f = flyFirstBounce(from, o.velocity, o.spin, {});
  return { kmh: o.speed * 3.6, in: f.landed && f.netClearance > 0 && f.z < 0 && f.z >= -COURT.serviceLine - 0.03 };
}

test('1. Easy: a harder swing is a harder, deeper, spinnier ball up to a full swing of 35-40 m/s; the serve up to 45; all of it in', () => {
  const at = (h) => shot('easy', h).kmh;
  // (9 of 10 pass: a gentle swing's ball is slower on purpose, 67 / 95 km/h before)
  assert.ok(Math.abs(at(4) - 63) < 2 && Math.abs(at(8) - 84) < 2, `a gentle swing: ${at(4).toFixed(0)}, ${at(8).toFixed(0)}`);
  // (it stood at ~98 km/h from 10 m/s on)
  // (9 of 10 pass: 99 at 12 m/s, was 107: the whole soft end came down, not the hard one)
  assert.ok(at(12) >= 97 && at(18) >= at(12) + 12 && at(26) >= at(18) + 10 && at(38) >= at(26) + 10, [12, 18, 26, 38].map((h) => at(h).toFixed(0)).join(' / '));
  assert.ok(at(38) <= 46 * 3.6 + 1, 'tapering');
  assert.ok(shot('easy', 26).spin > 1.5 * shot('easy', 10).spin, 'it dips in');
  assert.ok(shot('easy', 34).z < shot('easy', 8).z - 0.8, 'deeper');
  const sv = [8, 16, 20, 25, 30, 44].map((h) => serve('easy', h));
  for (let i = 1; i < sv.length; i++) assert.ok(sv[i].kmh > sv[i - 1].kmh + 2, `serves: ${sv.map((s) => s.kmh.toFixed(0)).join(' / ')}`);
  assert.ok(sv[4].kmh >= 160 && sv.every((s) => s.in), 'a big serve, in the box');
  let n = 0;
  for (const h of [2, 6, 10, 14, 18, 22, 26, 30, 35, 40]) for (const y of [0.4, 0.7, 1, 1.45]) for (const z of [7, 11.5, 14]) for (const x of [-3.5, 0, 3.5]) for (const az of [-0.15, 0.15]) for (const rise of [0.05, 0.35, -0.25]) {
    const s = shot('easy', h, { x, y, z, az, rise });
    assert.ok(s.in, `head ${h}, from ${x}/${y}/${z}, az ${az}, rise ${rise}: lands ${s.x.toFixed(2)}, ${s.z.toFixed(2)}`);
    n++;
  }
  assert.ok(n > 2000);
  // Assisted: the knee is further up and it goes on too; the table's pace never falls with the swing
  for (const l of ['easy', 'full']) for (let h = 1; h < 45; h++) assert.ok(swingPace(ASSIST[l].aim, h + 1) > swingPace(ASSIST[l].aim, h) + 0.02, `${l} ${h}`);
  assert.ok(shot('full', 26).kmh >= 120, `Assisted 26 m/s: ${shot('full', 26).kmh.toFixed(0)} (was 108)`);
});

// ------------------------------------------------------------------- 2 --

test('2. Auto-move: at most one blink a point on average against Club, 1.3 against Pro, 0.8 against the Beginner; none starts within 0.15 s of the opponent\'s contact or runs into the bounce', () => {
  assert.ok(AUTO_MOVE_HYBRID.after >= 0.15 && AUTO_MOVE_HYBRID.long.max >= 2 && AUTO_MOVE_HYBRID.long.max <= 2.5);
  for (const [d, most] of [['rookie', 0.8], ['club', 1], ['pro', 1.3]]) {
    let blinks = 0;
    let pts = 0;
    let soon = Infinity;
    for (const seed of [21, 22]) {
      const r = playSession(spec('novice'), RT, {
        seed, lesson: false, presenter: false, drillBalls: 0, difficulty: d, format: 'three', points: 30, maxMinutes: 30, autoMove: 'autoBlink',
        onShell: (shell) => {
          const u = shell.update.bind(shell);
          let was = false;
          shell.update = (dt, xr, g) => {
            const out = u(dt, xr, g);
            const now = shell._auto.mode === 'blink';
            if (now && !was) {
              blinks++;
              if (g.lastHitBy === FAR && g.state === 'live') soon = Math.min(soon, g.time - g.landing.hitAt);
            }
            was = now;
            return out;
          };
        },
      });
      pts += r.match.points;
    }
    assert.ok(blinks / pts <= most, `${d}: ${(blinks / pts).toFixed(2)} blinks a point`);
    assert.ok(soon >= AUTO_MOVE_HYBRID.after - 1 / 72 - 1e-6, `${d}: the soonest ${soon.toFixed(3)} s after the contact`);
  }
});

// ------------------------------------------------------------------- 3 --

test('3. the coach shrinks the pull toward 0.6 m for a player who returns everything, never past his own longest, and gives it back', () => {
  const C = ASSIST.easy.contact;
  const run = (pull, hit = () => true, n = 30) => {
    const c = new Coach();
    c.setStyle('easy');
    for (let i = 0; i < n; i++) {
      c.noteBall(hit(i), true);
      if (hit(i)) c.notePull(pull);
    }
    return c;
  };
  const snapOf = (c) => {
    const x = c.contactCfg(C);
    return x.snap === undefined ? C.snap : x.snap;
  };
  const good = run(0.2);
  assert.ok(snapOf(good) <= COACH.tight.snap + 1e-9 && snapOf(good) < C.snap - 0.2, `clean hitter: ${snapOf(good)} (Easy ${C.snap})`);
  const reaching = run(0.8);
  assert.ok(snapOf(reaching) >= Math.min(0.8 * COACH.tight.room, COACH.tight.cap) - 1e-9 && snapOf(reaching) >= 0.8, `a player who needs 0.8 m keeps it: ${snapOf(reaching)}`);
  const weak = run(0.2, (i) => i % 5 !== 0);
  assert.equal(snapOf(weak), C.snap, 'under 95 % contact: Easy\'s own');
});

// ------------------------------------------------------------------- 4 --

test('4. your own share: up to 45 % of your direction and spin for a real, near swing; no miss for a novice\'s swing nor where errors are off', () => {
  assert.equal(ownShare(0.1, 5), 0, 'a novice\'s push');
  assert.equal(ownShare(0.5, 20), 0, 'a fetched ball');
  assert.ok(ownShare(0.1, 9) >= OWN_SHOT.share[0] && ownShare(0.1, 25) <= OWN_SHOT.share[1] + 1e-9);
  const own = ownShare(0.1, 20);
  const plain = shot('easy', 20, { launch: 0.2 });
  const mine = shot('easy', 20, { launch: 0.2, own });
  assert.ok(mine.x > plain.x + 0.3 && mine.own > 0, `turned your way: ${plain.x.toFixed(2)} -> ${mine.x.toFixed(2)} m`);
  let out = 0;
  let n = 0;
  for (const h of [9, 12, 14, 18, 24]) for (const x of [-3.5, 0, 3.5]) for (const launch of [-0.6, -0.3, -0.15, 0, 0.15, 0.3, 0.6]) for (const rise of [0.05, 0.35]) {
    const o = { x, az: launch / 2, launch, rise, own: ownShare(0.1, h) };
    assert.ok(shot('easy', h, o).in, `no errors allowed: head ${h} from ${x}, ${launch}`);
    const e = shot('easy', h, { ...o, ownErrs: true });
    if (h < OWN_SHOT.risk) assert.ok(e.in, `under ${OWN_SHOT.risk} m/s never out: ${h}`);
    else {
      n++;
      if (!e.in) {
        out++;
        assert.ok(Math.max(Math.abs(e.x) - COURT.singlesHalf, -e.z - COURT.halfLength) <= OWN_SHOT.miss + 0.05, 'out by a little');
      }
    }
  }
  assert.ok(n >= 50 && out > 0, 'a wild enough one can miss');
});

// ------------------------------------------------------------------- 5 --

test('5. Assisted: the novice wins less against each better opponent; Light: a club player wins 50-75 % against the Beginner', () => {
  const won = (name, assist, difficulty, seeds, points) => {
    let w = 0;
    let p = 0;
    for (const seed of seeds) {
      const r = playSession(spec(name), RT, { seed, assist, difficulty, lesson: false, presenter: false, drillBalls: 0, format: 'three', points, maxMinutes: 40 });
      w += r.match.won;
      p += r.match.points;
    }
    return w / p;
  };
  // (9 of 10 pass: eight seeds, were the first four: 4 points of standard error each; the same limits)
  const w = ['rookie', 'club', 'pro', 'legend'].map((d) => won('novice', 'full', d, [21, 22, 23, 24, 25, 26, 27, 28], 40));
  const tag = w.map((x) => `${(100 * x).toFixed(0)} %`).join(' / ');
  assert.ok(w[0] > w[1] - 0.03 && w[1] > w[2] - 0.03 && w[2] > w[3] - 0.03 && w[0] > w[2] + 0.1, `in order (3 points of noise; was 37 / 51 / 40 / 26): ${tag}`);
  const l = won('club player (sloppy)', 'light', 'rookie', [21, 22, 23, 24], 40);
  // (9 of 10 pass: 60-65 % wanted, the step from Assisted was too steep: 47 % measured before, and a band of 30-55)
  assert.ok(l >= 0.5 && l <= 0.75, `Light: ${(100 * l).toFixed(0)} % (was 47)`);
});

test('5b. Simulation\'s serve help: on until you turn it off, Light\'s table for your own toss only, offered once after three double faults', () => {
  assert.equal(DEFAULT_SETTINGS.serveHelp, true); // (9 of 10 pass: was off)
  assert.equal(SERVE_HELP.serve, ASSIST.light.serve);
  const play = (help, seed = 1) => {
    let doubles = 0;
    let offers = 0;
    playSession(spec('club player (sloppy)'), RT, { seed, assist: 'off', difficulty: 'rookie', lesson: false, presenter: false, drillBalls: 0, format: 'three', points: 24, maxMinutes: 20, prepare: (g) => {
      g.configure({ serveHelp: help });
      const e = g._emit.bind(g);
      g._emit = (x) => {
        if (x.type === 'call' && x.key === SERVE_OFFER.key) offers++;
        if (x.type === 'say' && x.text === 'Double fault') doubles++;
        return e(x);
      };
    } });
    return { doubles, offers };
  };
  const off = play(false);
  assert.ok(off.doubles >= SERVE_OFFER.faults && off.offers === 1, `without: ${off.doubles} double faults, ${off.offers} offer(s)`);
  const on = play(true);
  assert.ok(on.doubles <= 2 && on.offers === 0, `with: ${on.doubles} double faults`);
  // a rally ball on Simulation is never helped
  const g = new TennisGame({ seed: 1, nearPlayer: 'human', assist: 'off', serveHelp: true });
  g.state = 'live';
  assert.equal(g._assistBall(), false);
  assert.equal(g._helpCfg(), null);
  // its row: on the Play style page, Simulation only
  for (const [assist, shown] of [['off', true], ['easy', false], ['light', false]]) {
    const menu = { items: [], isOpen: true, setTitle() {}, setItems(i) { this.items = i; } };
    const m = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS, assist } });
    m.page = 'style';
    m.refresh();
    assert.equal(menu.items.some((i) => i.id === 'serveHelp'), shown, assist);
  }
});

// ------------------------------------------------------------------- 6 --

test('6. a fetched ball is told from a clean one: from 0.2 m, all of it at 0.5 m', () => {
  const E = (snap) => ({ human: true, quality: 'sweet', assist: { kind: 'swing', converted: false, snap } });
  assert.deepEqual([REACH.from, REACH.to], [0.2, 0.5]);
  assert.equal(reach(E(0.19)), 0);
  assert.ok(reach(E(0.3)) > 0.2);
  assert.equal(reach(E(0.5)), 1);
  assert.equal(hitGrade(E(0.45)), 'near', 'it sounded clean (audit), then fetched: a grade of its own now');
  assert.equal(hitGrade(E(0.65)), 'reach');
  assert.equal(hitGrade(E(0.25)), 'clean');
});

// ------------------------------------------------------------------- 7 --

test('7. the off hand on the handle in two rallies: Two-handed is due once; one rally, or a brush, is not', () => {
  const shell = new HumanShell(new THREE.Group(), { settings: { backhand: 'one' } });
  const q = new THREE.Quaternion();
  const grip = { position: V(0.2, 1, 11.5), quaternion: new THREE.Quaternion() };
  const rk = { mountQuaternion: q };
  const off = { position: V(0.2, 1.1, 11.5), quaternion: new THREE.Quaternion() }; // 0.1 m up the handle
  const away = { position: V(-0.5, 1, 11.5), quaternion: new THREE.Quaternion() };
  const run = (state, hand, s) => {
    for (let i = 0; i < s * 72; i++) {
      shell.input.racketGrip = grip;
      shell.input.offGrip = hand;
      shell._twoHandWatch(1 / 72, { state }, rk);
    }
  };
  run('live', off, 0.1); // a brush
  run('pointOver', away, 0.1);
  run('live', off, 1);
  assert.equal(shell.twoHandDue, false, 'one rally');
  run('live', off, 1);
  assert.equal(shell.twoHandDue, false, 'the same rally');
  run('pointOver', away, 0.1);
  run('live', off, TWO_HAND_OFFER.hold + 0.1);
  assert.equal(shell.twoHandDue, true, 'the second');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /!xrShell\.twoHandDue \|\| settings\.twoHandTold[^\n]*game\.state !== 'pointOver'/, 'said between points, once ever');
  assert.match(main, /settings\.twoHandTold = true;/);
});

test('7b. the next opponent is offered at a change of ends or the end once you take 7 of the last 8 points; never in the middle of a game', () => {
  const dominant = (won) => {
    const c = new Coach();
    for (const w of won) {
      c.noteBall(true);
      c.notePoint(!!w);
    }
    return c;
  };
  const ctx = { style: 'easy', difficulty: 'rookie' };
  const eight = [1, 1, 0, 1, 1, 1, 1, 1];
  assert.equal(dominant(eight).afterGame({ ...ctx }), null, 'an ordinary game\'s end');
  assert.equal(dominant(eight).afterGame({ ...ctx, changeEnds: true }).difficulty, 'club');
  assert.equal(dominant([1, 1, 1, 1, 1, 1, 1]).afterGame({ ...ctx, changeEnds: true, midGame: true }).difficulty, 'club', 'a tiebreak\'s change of ends');
  assert.equal(dominant([1, 1, 1, 0, 1, 1, 0, 1]).afterGame({ ...ctx, changeEnds: true }), null, 'two lost');
  const c = dominant(eight);
  c.afterGame({ ...ctx, changeEnds: true });
  assert.equal(c.afterGame({ ...ctx, changeEnds: true }), null, 'once');
  // in play: every offer comes with a change of ends, a game's end or the match's
  let n = 0;
  playSession(spec('club player (sloppy)'), RT, { seed: 5, assist: 'easy', difficulty: 'rookie', lesson: false, presenter: false, drillBalls: 0, format: 'three', points: 24, maxMinutes: 20, prepare: (g) => {
    const e = g._emit.bind(g);
    g._emit = (x) => {
      if (x.type === 'call' && x.coach && x.coach.dir === 'up') {
        n++;
        const s = g.score.snapshot();
        assert.ok(s.points[0] === s.points[1] || g.score.tiebreak, `between games: ${JSON.stringify(s.points)}`);
        assert.equal(g.state === 'live', false, 'never in a rally');
      }
      return e(x);
    };
  } });
  assert.equal(n, 1, 'offered once');
});

test('6. Simulation: after a few points lost on balls not hit Light is offered, once; a good player is never told', () => {
  const play = (name, seed) => {
    let offers = 0;
    let points = 0;
    playSession(spec(name), RT, { seed, assist: 'off', difficulty: 'rookie', lesson: false, presenter: false, drillBalls: 0, format: 'three', points: 30, maxMinutes: 20, prepare: (g) => {
      const e = g._emit.bind(g);
      g._emit = (x) => {
        if (x.type === 'call' && x.key === SIM_OFFER.key) {
          offers++;
          points = g.stats.points;
        }
        return e(x);
      };
    } });
    return { offers, points };
  };
  for (const seed of [1, 2]) for (const name of ['novice', 'able first-timer']) {
    const n = play(name, seed);
    assert.ok(n.offers === 1 && n.points >= SIM_OFFER.misses && n.points <= 20, `${name}, seed ${seed}: ${n.offers} offer(s), after ${n.points} points`);
    assert.equal(play('skilled (person)', seed).offers, 0, `skilled, seed ${seed}`);
  }
});
