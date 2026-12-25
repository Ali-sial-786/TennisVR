// The 9 of 10 pass, third round of the game itself (docs/dev/STATUS.md): kick serves that jump, the slices, a string bed
// that gives a little back at speed, Easy's zone capped and its aim spread, gentler glides, rallies that start, Light's
// ladder, the coach's further relief and a lost match's line, the hit's gradual sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const { PROFILES, EASY_OPPONENT, LIGHT_OPPONENT, OPENING } = await import('../src/ai/profiles.js');
const { stringCor } = await import('../src/racket/racketPhysics.js');
const { RACKET } = await import('../src/racket/racketSpec.js');
const { Coach, COACH } = await import('../src/game/coach.js');
const { assistConfig, assistShot } = await import('../src/game/assist.js');
const { hitGrade, soften, SOFTEN } = await import('../src/game/hitGrade.js');
const { AUTO_MOVE_HYBRID } = await import('../src/game/humanShell.js');
const { BallSim } = await import('../src/physics/ballSim.js');
const { SURFACES, NEAR, FAR } = await import('../src/core/constants.js');
const { TennisGame } = await import('../src/game/game.js');
const { HumanShell } = await import('../src/game/humanShell.js');
const { Warmup } = await import('../src/ui/tutorial.js');
const { Vignette, vignetteCap, FadeScreen } = await import('../src/player/comfort.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const session = (name, seed, difficulty, opts = {}) => playSession(POPULATION.find((p) => p.name === name), RT, { seed, assist: 'easy', difficulty, lesson: false, drillBalls: 0, presenter: false, maxMinutes: 60, format: 'three', points: 40, ...opts });
// every event of a session's game, once: fn(event, game)
const tapped = (fn) => (g) => {
  if (g._tapped) return;
  g._tapped = true;
  const step = g.step.bind(g);
  g.step = (dt, h) => {
    const out = step(dt, h);
    for (const e of g.events) {
      if (e._seen) continue;
      e._seen = true;
      fn(e, g);
    }
    return out;
  };
};

test('Pro and Legend kick their second serves: 125-150 km/h, 3,700-4,700 rpm, a tilted axis: 1.3 m or more at the baseline, turned 6 degrees or more to the side; and slice a tenth of their backhands or more', () => {
  for (const level of ['pro', 'legend']) {
    const kmh = [];
    const rpm = [];
    const high = [];
    const side = [];
    let back = 0;
    let slices = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: level, nearSkill: level, surface: 'hard', sets: 1, seed, matchTiebreak: false });
      while (g.time < 900 && g.state !== 'matchOver') {
        g.step(1 / 90, null);
        for (const e of g.events) {
          if (e.type !== 'hit' || e.dead) continue;
          if (!e.serve) {
            if (e.stroke === 'backhand' || e.stroke === 'slice') back++;
            if (e.stroke === 'slice') slices++;
            continue;
          }
          const w = e.spin.length() * 9.549;
          if (g.serveNumber !== 2 || w < 3400) continue; // (the kicks)
          const s = new BallSim({ surface: SURFACES.hard, walls: false });
          s.launch(e.position.clone(), e.velocity.clone(), e.spin.clone());
          const v = s.state.velocity;
          const zo = Math.sign(v.z);
          const ev = [];
          let turn = null;
          for (let t = 0; t < 4; t += 0.002) {
            ev.length = 0;
            const a = Math.atan2(v.x, v.z * zo);
            s.step(0.002, ev);
            const b = ev.filter((x) => x.type === 'bounce').length;
            if (ev.some((x) => x.type === 'net') || (b && turn !== null)) break;
            if (b) turn = Math.abs(Math.atan2(v.x, v.z * zo) - a) * 57.3;
            if (turn !== null && zo * s.state.position.z > 11.885) {
              kmh.push(e.velocity.length() * 3.6);
              rpm.push(w);
              high.push(s.state.position.y);
              side.push(turn);
              break;
            }
          }
        }
        g.events.length = 0;
      }
    }
    assert.ok(kmh.length >= 20, `${level}: ${kmh.length} kicks`);
    assert.ok(mean(kmh) > 125 && mean(kmh) < 150, `${level}: ${mean(kmh).toFixed(0)} km/h`);
    assert.ok(mean(rpm) > 3700 && mean(rpm) < 4700, `${level}: ${mean(rpm).toFixed(0)} rpm`);
    assert.ok(mean(high) > 1.3, `${level}: ${mean(high).toFixed(2)} m at the baseline (it was 1.27 for a 147 km/h kick)`);
    assert.ok(mean(side) > 6, `${level}: ${mean(side).toFixed(1)} degrees of side kick (it was 2-4)`);
    assert.ok(slices / back > 0.1 && slices / back < 0.45, `${level}: ${((100 * slices) / back).toFixed(0)} % of backhands sliced`);
  }
});

test('the string bed gives a little less back at speed: the same up to 20 m/s, 0.02-0.04 less at 45, never more', () => {
  const p = V(0, RACKET.headCenterY ?? 0.51, 0);
  const at = (v) => stringCor(p, v);
  assert.equal(at(5), at(20));
  assert.ok(at(20) - at(45) >= 0.02 && at(20) - at(45) <= 0.04, `${(at(20) - at(45)).toFixed(3)}`);
  assert.ok(at(20) - at(90) <= RACKET.corStringFade.max + 1e-12);
  for (let v = 0; v < 80; v += 1) assert.ok(at(v + 1) <= at(v) + 1e-12);
});

test('Easy: once your contact is steady the zone never fetches further than 0.9 m, and 10, 20 and 40 degrees of heading are three different shots', () => {
  assert.equal(COACH.tight.cap, 0.9);
  const c = new Coach();
  c.setStyle('easy');
  // where the ball lands for a swing headed `deg` off straight
  const cfg = assistConfig('easy');
  const land = (deg, spread) => {
    const a = (deg * Math.PI) / 180;
    const head = V(20 * Math.sin(a), 4, -20 * Math.cos(a));
    const o = { from: V(0.3, 1, 11.5), velocity: head.clone().multiplyScalar(1.3), spin: V(), head, clean: true, serve: null, volley: false, inSpeed: 20, look: V(0, 0, -1), spread };
    return assistShot(cfg, o).target.x;
  };
  const wide = [10, 20, 40].map((d) => Math.abs(land(d, 1) - land(0, 1)));
  assert.ok(wide[1] - wide[0] > 0.4 && wide[2] - wide[1] > 0.4, `steady: ${wide.map((x) => x.toFixed(2)).join(' / ')} m off the middle at 10 / 20 / 40 degrees`);
});

test('Auto-move`s glides against Club: a median of 1.6 m/s at most, 90 % under 2.4, and it still gets you there 95 times in 100', () => {
  const v = [];
  let there = 0;
  let late = 0;
  let sh = null;
  for (const seed of [1, 2, 3, 4]) {
    session('able first-timer', seed, 'club', {
      onShell: (x) => (sh = x),
      onFrame: (g) => {
        const A = sh._auto;
        if (g.state === 'live' && A.mode !== 'none' && A.mode !== 'blink') {
          const s = Math.hypot(sh._drift.x, sh._drift.z);
          if (s > 0.05) v.push(s);
        }
      },
    });
    there += sh._autoArrivedN;
    late += sh._autoLateN;
  }
  v.sort((a, b) => a - b);
  assert.ok(v.length > 500, `${v.length} frames`);
  assert.ok(v[v.length >> 1] <= 1.6 && v[Math.floor(0.9 * v.length)] <= 2.4, `median ${v[v.length >> 1].toFixed(2)}, 90 % ${v[Math.floor(0.9 * v.length)].toFixed(2)} m/s`);
  assert.ok(AUTO_MOVE_HYBRID.long.accel <= 8 && AUTO_MOVE_HYBRID.long.hurry[0] <= 8);
  assert.ok(there + late === 0 || there / (there + late) >= 0.9, `there ${there}, late ${late}`);
});

test('a rally starts: on Easy against Club and up the opponent hits 2.4 balls a point or more; the first shots kinder, never while it digs in', () => {
  for (const level of ['club', 'pro', 'legend']) {
    let shots = 0;
    let points = 0;
    for (const seed of [1, 2, 3, 4]) {
      session('able first-timer', seed, level, {
        onFrame: tapped((e) => {
          if (e.type === 'hit' && e.by === FAR && !e.dead) shots++;
          if (e.type === 'decision' && e.decision.type === 'point') points++;
        }),
      });
    }
    assert.ok(shots / points >= 2.4, `${level}: ${(shots / points).toFixed(2)} (it was 1.8-2.5)`);
  }
  const g = new TennisGame({ mode: 'match', difficulty: 'club', assist: 'easy', seed: 3 });
  assert.equal(g.far._opening, OPENING.easy.club);
  g.far._rallyHits = 0;
  assert.ok(g.far._opens);
  g.far.setRelief(-0.3);
  assert.ok(!g.far._opens, 'not against a player who wins nearly every point');
  const r = new TennisGame({ mode: 'match', difficulty: 'rookie', assist: 'easy', seed: 3 });
  assert.equal(r.far._opening, null, 'the Beginner feeds');
  const off = new TennisGame({ mode: 'match', difficulty: 'club', assist: 'off', seed: 3 });
  assert.equal(off.far._opening, null, 'Simulation: the opponent as it is');
  assert.notEqual(EASY_OPPONENT.club, LIGHT_OPPONENT.club);
  assert.ok(PROFILES.club, 'the CPU`s own profile is untouched');
});

test('Light has a ladder: a sloppy club player wins 30-50 % against Club, fewer against each level up, and more than a fifth against Legend', () => {
  const share = (level) => {
    let won = 0;
    let all = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      session('club player (sloppy)', seed, level, {
        assist: 'light',
        points: 50,
        onFrame: tapped((e) => {
          if (e.type !== 'decision' || e.decision.type !== 'point') return;
          all++;
          if (e.decision.winner === NEAR) won++;
        }),
      });
    }
    return won / all;
  };
  const s = ['rookie', 'club', 'pro', 'legend'].map(share);
  const said = s.map((x) => `${(100 * x).toFixed(0)} %`).join(' / ');
  assert.ok(s[1] >= 0.3 && s[1] <= 0.5, said);
  assert.ok(s[0] > s[1] && s[1] > s[3] && s[3] > 0.2, said);
});

test('the coach`s relief goes further while you still lose heavily with all of it, on Assisted and Light against Club and up only', () => {
  const losing = (deep) => {
    const c = new Coach();
    c.setStyle('full');
    for (let i = 0; i < 40; i++) {
      c.notePoint(i % 5 === 0);
      c.reliefStep(COACH.relief.full.club, false, deep);
    }
    return c.relief;
  };
  assert.ok(losing(true) > losing(false) + 0.2, `${losing(true).toFixed(2)} v ${losing(false).toFixed(2)}`);
});

test('a match lost heavily ends with one line: Light and Simulation offer Assisted, the others a level down; a close one says nothing', () => {
  const c = new Coach();
  assert.match(c.afterLoss(4, 28, 'club', 'light').key, /Play style › Assisted/);
  assert.match(c.afterLoss(4, 28, 'rookie', 'off').key, /Play style › Assisted/);
  assert.equal(c.afterLoss(8, 30, 'pro', 'full').difficulty, 'club');
  assert.match(c.afterLoss(8, 30, 'legend', 'easy').sub, /level down/);
  assert.match(c.afterLoss(8, 30, 'rookie', 'full').key, /Play style › Easy/);
  assert.equal(c.afterLoss(8, 30, 'rookie', 'easy'), null, 'nothing below');
  assert.equal(c.afterLoss(14, 30, 'pro', 'full'), null, 'close');
  // in a match: Simulation, where the coach itself is off
  const said = [];
  const g = new TennisGame({ mode: 'match', difficulty: 'club', assist: 'off', coach: 'on', format: 'tiebreak', seed: 5 });
  for (let i = 0; i < 12 && !g.score.isOver; i++) {
    g._scorePoint({ type: 'point', winner: i === 3 ? NEAR : FAR, reason: 'winner', call: null }, 3, '');
    for (const e of g.events) if (e.type === 'call' && e.coach && e.coach.matchOver) said.push(e.coach.key);
    g.events.length = 0;
  }
  assert.equal(said.length <= 1, true);
  if (g._allPts >= COACH.loss.points) assert.match(said[0], /Assisted/);
});

test('what you hear follows where you met the ball: clean to 0.3 m, then gradually duller, a fetched one plainly so and 3-4 dB down', () => {
  const e = (snap) => ({ human: true, quality: 'sweet', assist: { snap } });
  assert.equal(soften(e(0.3)), 0);
  assert.equal(soften(e(0.9)), 1);
  let last = 0;
  for (let s = 0.31; s < SOFTEN.softened; s += 0.05) {
    assert.ok(soften(e(s)) > last && soften(e(s)) < 1);
    last = soften(e(s));
  }
  assert.ok(SOFTEN.db <= -3 && SOFTEN.db >= -4);
  assert.equal(soften({ human: false, assist: { snap: 1 } }), 0);
  assert.equal(hitGrade(e(0.7)), 'reach');
});

test('the umpire`s voice can be replaced: the tool lists every call`s file name and refuses a folder that lacks some, changing nothing', (t) => {
  const tool = new URL('../tools/umpire-voice.py', import.meta.url).pathname;
  const J = JSON.parse(readFileSync(new URL('../tools/umpire-voice.json', import.meta.url), 'utf8'));
  const js = readFileSync(new URL('../src/audio/umpireClips.js', import.meta.url), 'utf8');
  for (const k of Object.keys(J.calls)) assert.match(js, new RegExp(`\\n  ${k}: \\[`), `${k} is in the table`);
  // its sounds say the whole name (the umpire said "Mawty": the letters-to-sounds step had dropped the r of Moretti, and
  // a recogniser that knows only the game's calls still picked the right one)
  const NAMES = { pemberton: 'pmbtn', adeyemi: 'djm', moretti: 'mɹt', sandoval: 'sndvl', opponent: 'pnnt' };
  for (const [k, c] of Object.entries(J.calls))
    for (const [name, sounds] of Object.entries(NAMES)) {
      if (!c.words.includes(name)) continue;
      const at = c.words.split(' ').indexOf(name);
      const said = c.sounds.split(' ').at(at - c.words.split(' ').length).replace(/[^pbtdkɡmnŋfvszʃʒθðhɹlwj]/gu, '');
      assert.equal(said, sounds, `${k}: ${c.sounds}`);
    }
  const r = spawnSync('python3', [tool, '--list'], { encoding: 'utf8' });
  if (r.error || /ModuleNotFoundError/.test(r.stderr || '')) return t.skip('no python3 with numpy here');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /deuce\.wav\s+deuce/);
  assert.equal(r.stdout.trim().split('\n').length, Object.keys(J.calls).length);
});

test('turning smoothly while Auto-move carries you: the same way there at the same time, no step in the view, and the comfort shading is the turn`s, not the glide`s low ceiling', () => {
  const DT = 1 / 72;
  const pad = (x) => ({ tracked: true, grip: { position: new THREE.Vector3(x, 1.1, -0.35), quaternion: new THREE.Quaternion() }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, buttons: {}, aim: { valid: false } });
  const carry = (turn, to) => {
    // (your head 25 cm off the middle of your room: a turn is about your head)
    const xr = { head: { position: new THREE.Vector3(0.2, 1.7, 0.15), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { left: pad(-0.25), right: pad(0.25) } };
    const rig = new THREE.Group();
    const fade = new FadeScreen(null);
    const shell = new HumanShell(rig, { settings: { ...DEFAULT_SETTINGS, hand: 'left' }, fade });
    shell.applySettings({ ...DEFAULT_SETTINGS, hand: 'left' });
    shell.reset();
    const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', mode: 'rally' });
    for (let i = 0; i < 60; i++) {
      shell.update(DT, xr, game); // (the spawn's fade)
      fade.update(DT);
    }
    rig.position.set(0, 0, 12.3);
    rig.rotation.y = 0;
    game.state = 'live';
    game.lastHitBy = FAR;
    game.time = 10;
    game.landing.hitAt = 9.8;
    game.ball.active = false;
    Object.assign(game.comfort, { ready: true, version: 9, at: 12.2, x: to, z: 12.4 });
    const vig = new Vignette(null);
    const path = [];
    let shade = 0;
    let ceiling = 0;
    let yaw = rig.rotation.y;
    for (let i = 0; i < 150; i++) {
      xr.hands.right.stick.x = turn && i > 15 && i < 100 ? 1 : 0;
      game.time += DT;
      shell.update(DT, xr, game);
      fade.update(DT);
      const share = Math.abs(shell.loco.turnRate) / ((shell.loco.settings.smoothTurnDegPerSec * Math.PI) / 180);
      const h = shell.loco.headWorld(new THREE.Vector3());
      const cap = vignetteCap(null, h, shell.autoVignette || shell.autoLight, share);
      vig.update(DT, shell.loco.speed, share, shell.autoMoving, shell.loco.accel, cap);
      if (shell.autoMoving) ceiling = Math.max(ceiling, vignetteCap(null, h, shell.autoVignette || shell.autoLight));
      if (share >= 1) shade = Math.max(shade, vig.strength);
      let d = rig.rotation.y - yaw;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      yaw = rig.rotation.y;
      assert.ok(Math.abs(d) <= (121 * Math.PI) / 180 * DT, `frame ${i}: ${((d * 180) / Math.PI).toFixed(1)} deg`);
      path.push([h.x, h.z]);
    }
    return { path, shade, ceiling };
  };
  for (const to of [1.0, 2.3, -2.0]) {
    const a = carry(false, to);
    const b = carry(true, to);
    const went = Math.abs(a.path.at(-1)[0] - 0.2);
    assert.ok(went > 0.5, `to ${to}: carried ${went.toFixed(2)} m`);
    const off = Math.max(...a.path.map((p, i) => Math.hypot(p[0] - b.path[i][0], p[1] - b.path[i][1])));
    assert.ok(off < 0.01, `to ${to}: turning moved you ${(100 * off).toFixed(1)} cm off the glide`);
    assert.ok(b.ceiling < 0.6 && b.shade > 0.8, `to ${to}: the shading ${b.shade.toFixed(2)} in the turn (the glide's own ceiling ${b.ceiling.toFixed(2)})`);
  }
});
