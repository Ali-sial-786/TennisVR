// Closing fixes (the last pass after the closing pass's independent review;
// docs/dev/STATUS.md "State of the game"):
//   1. the serve gate (game.js SERVE_GATE): with a person in a match the CPU
//      starts its serve motion only once that person can see it coming (the
//      fade clear, no card up, the score's caption read, placed); off in
//      headless runs; never longer than its cap;
//   2. a re-centre (A / X, the headset's recentre) no longer hurries the
//      CPU's serve and starts the gate's fade clock again; a resume or a
//      panel's trigger waits for the gate too;
//   3. Auto-move's hybrid: a glide only when it is there in time, no blink
//      of a few centimetres, the reach measured from the player, a public
//      call for the landing prediction's boost;
//   4. Assisted's changes told once (settings v8), its two dead rows hidden
//      under Auto-move, the Auto-move list without its duplicates, the
//      lesson's words true;
//   7. the vignette is not drawn at a strength nobody sees.
// Fixed seeds; each test well under 30 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';

installFakeDom();
const { TennisGame, SERVE_GATE, SERVE_HOLD } = await import('../src/game/game.js');
const { HumanShell } = await import('../src/game/humanShell.js');
const { RobotHuman } = await import('../src/game/robotHuman.js');
const { Presenter } = await import('../src/game/presenter.js');
const { FadeScreen } = await import('../src/player/comfort.js');
const { FAR } = await import('../src/core/constants.js');

const DT = 1 / 72;

// A match against the Beginner with a scripted player, the far player serving first.
function rig({ gate = true, presenter = false, fade = false, seed = 3 } = {}) {
  const g = new TennisGame({ nearPlayer: 'human', mode: 'match', difficulty: 'rookie', surface: 'hard', format: 'tiebreak', seed, assist: 'easy', firstServer: FAR });
  g.serveGate.on = gate;
  const f = fade ? new FadeScreen(null) : null;
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' }, fade: f });
  const h = new RobotHuman({ seed: seed + 10 });
  let P = null;
  const cam = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
  if (presenter) {
    const sb = new THREE.Object3D();
    sb.userData.size = { width: 4, height: 2 };
    const world = { scoreboard: sb, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {} };
    P = new Presenter({ scene: new THREE.Scene(), world, audio: null, pulse() {}, settings: { assist: 'easy', hand: 'right' } });
    P.setGame(g);
    P.vr = true;
  }
  const r = {
    g,
    shell,
    P,
    fade: f,
    tosses: [],
    pre: null, // (r) => before the step (a test's own holds)
    frame() {
      if (f) f.update(DT);
      const xr = h.update(DT, g, shell);
      const inp = shell.update(DT, xr, g);
      if (r.pre) r.pre(r);
      const from = g.events.length;
      g.step(DT, inp);
      h.observe(g.events, from);
      for (let i = from; i < g.events.length; i++) if (g.events[i].type === 'toss' && g.events[i].by === FAR) r.tosses.push(g.time);
      if (P) {
        cam.position.copy(inp.head.position);
        cam.quaternion.copy(inp.head.quaternion);
        cam.updateMatrixWorld();
        P.update(DT, cam, inp, cam, DT);
      }
      g.events.length = 0;
    },
    until(cond, max = 30) {
      const end = g.time + max;
      while (!cond() && g.time < end) r.frame();
      return cond();
    },
  };
  return r;
}

// ------------------------------------------------------------------ 1 --

test('1. the serve gate: off unless a front end turns it on (a hold set then changes nothing); on, the CPU waits for it, at most SERVE_GATE.cap s', () => {
  const first = (gate, hold) => {
    const r = rig({ gate });
    r.pre = () => r.g.holdServe('presenter', hold);
    r.until(() => r.tosses.length > 0, 20);
    return r.tosses[0];
  };
  const plain = first(false, 0);
  assert.ok(plain > 0, 'the CPU served');
  assert.equal(first(false, SERVE_HOLD.card), plain, 'gate off: the hold changes nothing (headless runs, the fingerprints, AI vs AI)');
  assert.equal(first(true, 0), plain, 'gate on, nothing held: the same moment');
  const capped = first(true, SERVE_HOLD.card);
  assert.ok(Math.abs(capped - plain - SERVE_GATE.cap) < 0.05, `held for ever: it serves after the cap (${(capped - plain).toFixed(2)} s later, cap ${SERVE_GATE.cap} s)`);
  // released after 2 s: 2 s later than plain
  // held until 1 s after its plain toss: it serves once released, before the cap
  const r = rig();
  r.pre = (x) => x.g.holdServe('presenter', x.g.time < plain + 1 ? SERVE_HOLD.caption : 0);
  r.until(() => r.tosses.length > 0, 20);
  assert.ok(r.tosses[0] > plain + 1 && r.tosses[0] < plain + 2.5, `released: it serves then (${(r.tosses[0] - plain).toFixed(2)} s later)`);
  // a held serve's time starts again with every serve
  assert.ok(r.g.serveGate.held > 0.9);
  r.until(() => r.g.state === 'ready', 120);
  assert.equal(r.g.serveGate.held, 0, 'the next serve starts its own cap');
});

test('1. the serve gate: the presenter holds for a card you read (an urgent caption such as "Ready…" too), never for a notice; for the menu, a pause or a card until menuClear s after; for the score caption until it has been up `caption` s', () => {
  const r = rig({ presenter: true });
  const { g, P } = r;
  assert.ok(r.until(() => g.state === 'ready' && g.server === FAR && g.spawned), 'ready, the CPU to serve');
  const bit = (b) => (g.serveGate.presenter & b) !== 0;
  // the first point: the match card, then no score caption (the card says who serves)
  assert.ok(bit(SERVE_HOLD.card), 'the match card holds it');
  P.callout.clear(true);
  r.frame();
  assert.ok(bit(SERVE_HOLD.menu) && !bit(SERVE_HOLD.card), 'the card gone: menuClear s to look up');
  // a notice does not hold it
  P.callout.show('Height set for you', { big: true, sub: 'a notice', seconds: 5 });
  r.frame();
  assert.equal(P.callout.current && P.callout.current.text, 'Height set for you');
  assert.ok(!bit(SERVE_HOLD.card), 'a notice-class caption does not hold the serve');
  P.callout.clear(true);
  // "Ready…" (a forced, urgent caption after a system overlay) holds it, and a second after it
  P.callout.show('Ready…', { big: true, force: true, sub: 'Play goes on in a moment.', seconds: 1.25 });
  r.frame();
  assert.ok(bit(SERVE_HOLD.card), '"Ready…" holds the serve');
  r.until(() => !P.callout.current || P.callout.current.text !== 'Ready…', 5);
  r.frame();
  assert.ok(bit(SERVE_HOLD.menu) && !bit(SERVE_HOLD.card), 'just after it: menuClear');
  // the menu: held while open and menuClear s after it closes
  P.menuOpen = true;
  g.paused = true;
  r.frame();
  assert.ok(bit(SERVE_HOLD.menu), 'the menu open');
  P.menuOpen = false;
  g.paused = false;
  const shut = g.time;
  r.until(() => !bit(SERVE_HOLD.menu), 3);
  assert.ok(g.time - shut >= SERVE_GATE.menuClear - 1e-6 && g.time - shut < SERVE_GATE.menuClear + 0.05, `held ${(g.time - shut).toFixed(2)} s after the menu closed`);
});

test('1. the serve gate: the score caption before a CPU serve is never dropped for waiting, and the serve comes >= SERVE_GATE.caption s after it came up', () => {
  const r = rig({ presenter: true, fade: true });
  const { g, P } = r;
  let up = -1;
  let key = '';
  r.until(() => {
    if (P._scoreCallKey !== key) {
      key = P._scoreCallKey; // (the score's caption came up)
      up = g.time;
    }
    return r.tosses.length >= 2 && up > 0 && r.tosses[r.tosses.length - 1] > up;
  }, 400);
  assert.ok(up > 0 && r.tosses.length >= 2, 'a CPU serve after a score caption');
  assert.ok(r.tosses[r.tosses.length - 1] - up >= SERVE_GATE.caption, `the toss ${(r.tosses[r.tosses.length - 1] - up).toFixed(2)} s after the caption came up`);
});

// ------------------------------------------------------------------ 2 --

test('2. a re-centre between points no longer hurries the CPU (no hurryServe in ready), its fade clock starts again (shell clearFor), the cap keeps that second', () => {
  const r = rig({ fade: true });
  const { g, shell } = r;
  assert.ok(r.until(() => g.state === 'ready' && g.server === FAR && g.spawned && shell.spawnPhase === 'idle'));
  let hurried = 0;
  const orig = g.far.hurryServe;
  g.far.hurryServe = function () {
    hurried++;
    return orig.call(this);
  };
  g.serveGate.held = SERVE_GATE.cap - 0.1;
  g.skip();
  assert.equal(hurried, 0, 'A / X in ready: no hurry for the CPU');
  assert.ok(g.spawnRequest && g.spawnRequest.recentre, 'a re-centre requested');
  assert.ok(g.serveGate.held <= SERVE_GATE.cap - SERVE_GATE.fadeClear + 1e-9, 'the cap leaves the fade clock its second');
  r.until(() => shell.spawnPhase !== 'idle', 1);
  r.until(() => shell.spawnPhase === 'idle', 2);
  const clear = g.time;
  assert.ok((g.serveGate.shell & SERVE_HOLD.fade) !== 0 || shell.clearFor < SERVE_GATE.fadeClear, 'held after the fade');
  r.until(() => r.tosses.length > 0, 20);
  assert.ok(r.tosses[0] - clear >= SERVE_GATE.fadeClear, `the CPU's toss ${(r.tosses[0] - clear).toFixed(2)} s after the re-centre's fade cleared`);
  // A / X after the point still cuts its routine short (the pause's skip)
  g.far.hurryServe = orig;
});

// ------------------------------------------------------------------ 3 --

const { AUTO_MOVE, AUTO_MOVE_HYBRID, BLINK_REACH, RECOVER } = await import('../src/game/humanShell.js');
const { Warmup } = await import('../src/ui/tutorial.js');
const { playSession, POPULATION, PopHuman } = await import('./helpers/population.js');
const { fingerprint } = await import('./helpers/fingerprint.js');
const { COURT } = await import('../src/core/constants.js');

test('3a. Auto-move hybrid in the default first session: a slow glide only when it has you set in time (planned so); the scripted novices settle before their swing as with the blink (<= 2 % not settled), out of reach no more than round 9 (20 over 10 sessions)', () => {
  const RT = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
  const cells = ['novice', 'tiny (45 cm error)', 'seated lefty, late', 'left, late +150', 'walker with dropouts'];
  const sc = HumanShell.prototype._startCarry;
  let light = 0;
  let lateLight = 0;
  HumanShell.prototype._startCarry = function (game) {
    const r = sc.call(this, game);
    const A = this._auto;
    if (A.mode === 'carry' && A.light && A.kind === 'carry') {
      light++;
      if (A.t0 + A.T > A.at - AUTO_MOVE.arriveEarly - AUTO_MOVE_HYBRID.early + Math.max(0.02, AUTO_MOVE.blend)) lateLight++;
    }
    return r;
  };
  let commits = 0;
  let unsettled = 0;
  let oor = 0;
  try {
    for (const name of cells) {
      // (9 of 10 pass: three times the sessions: ten had ~500 swings, 10 of them allowed; the pooled rate is 1.4 %, 1.9 % before)
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const r = playSession(POPULATION.find((p) => p.name === name), RT, { seed });
        commits += r.novice.commits;
        unsettled += r.novice.notSettled;
        oor += r.match.outOfReach;
      }
    }
  } finally {
    HumanShell.prototype._startCarry = sc;
  }
  assert.ok(light >= 40, `${light} slow glides`);
  assert.equal(lateLight, 0, 'every slow glide planned to have you set in time');
  assert.ok(unsettled / commits <= 0.02, `not settled at the swing: ${unsettled} of ${commits} (the blink-only round 9: 0; the closing pass ~3 %)`);
  assert.ok(oor <= 24 * 3, `out of reach ${oor} (round 9: 20 over ten sessions)`);
});

test('3b. Auto-move hybrid: no blink under minBlink (a BLINK_REACH-shortened one glides); the reach is measured from you at the net, from the ready position behind the baseline', () => {
  const fade = new FadeScreen(null);
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' }, fade });
  // (the contest pass: a rally ball in a match on Easy has a reach of its own, EASY_REACH, test/easyContest.test.js;
  // BLINK_REACH is a serve's there, and every ball's on Assisted)
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'full', mode: 'match', difficulty: 'pro' });
  game.state = 'live';
  game.lastHitBy = FAR;
  game.time = 10;
  game.ball.active = false;
  const A = shell._auto;
  const go = (hx, hz, sx, sz, at, ver) => {
    shell._autoStop();
    A.blinkPt = -1; // (9 of 10 pass: each a point of its own: a blink is spent once a point)
    game.landing.hitAt = 9.8; // (audit pass: no blink within AUTO_MOVE_HYBRID.after s of the contact)
    Object.assign(A, { version: ver, at, sx, sz });
    shell.rig.position.set(hx, 0, hz);
    shell._startCarry(game);
    return { mode: A.mode, d: A.d };
  };
  // behind the baseline the reach is from the ready position (x = 0): with 0.6 s to go it is
  // 0.5 + 5 x 0.55 = 3.25 m; a ball 5 m to the side is 1.55 m beyond it
  const z = COURT.halfLength + RECOVER.depth;
  const far = go(0, z, 5, z, 10.6, 1);
  assert.equal(far.mode, 'blink', 'a long move: a blink');
  assert.ok(Math.abs(far.d - 3.25) < 0.01, `shortened by BLINK_REACH to ${far.d.toFixed(2)} m`);
  // from 3 m to the side the same shortening leaves 0.25 m: no blink of a few cm, it glides
  const tiny = go(3, z, 5, z, 10.6, 2);
  assert.equal(tiny.mode, 'carry', 'a shortened blink under minBlink glides');
  assert.ok(!shell.autoLight, '(at the ordinary glide\'s limits)');
  // at the net the reach is from where you stand: 2.5 m to your side is within it (it was measured
  // from the middle, 5.5 m: shortened to 0.25 m)
  const net = go(3, RECOVER.netZ - 2, 5.5, RECOVER.netZ - 2, 10.6, 3);
  assert.equal(net.mode, 'blink');
  // (fourth round: 2.5 m less your step, AUTO_MOVE_HYBRID.step, .35: it stopped AUTO_MOVE.slack, .2, short: 2.3 m)
  assert.ok(Math.abs(net.d - (2.5 - AUTO_MOVE_HYBRID.step)) < 0.01, `at the net: not shortened (${net.d.toFixed(2)} m)`);
});

test('3c. game.advanceLanding (Auto-move\'s boost) computes the prediction sooner, nothing else: a seeded run calling it 4 extra times every frame hashes the same', () => {
  const plain = fingerprint({ player: 'robot', difficulty: 'club', seed: 21, frames: 72 * 40 });
  const step = TennisGame.prototype.step;
  TennisGame.prototype.step = function (dt, inp) {
    for (let k = 0; k < 4; k++) this.advanceLanding();
    return step.call(this, dt, inp);
  };
  let boosted;
  try {
    boosted = fingerprint({ player: 'robot', difficulty: 'club', seed: 21, frames: 72 * 40 });
  } finally {
    TennisGame.prototype.step = step;
  }
  assert.equal(boosted.hash, plain.hash);
  assert.equal(typeof HumanShell.prototype._autoMove, 'function');
  assert.ok(!/_landingStep/.test(HumanShell.prototype._autoMove.toString()), 'the shell calls the public method');
});

// ------------------------------------------------------------------ 4 --

const { loadSettings, saveSettings, STORAGE_KEY, SETTINGS_VERSION, SETTING_OPTIONS, DEFAULT_SETTINGS, ASSIST_NOTICE, ROW_SHOWN, validateSetting } = await import('../src/ui/settings.js');
const { PauseMenu } = await import('../src/ui/pauseMenu.js');
const { VRMenu } = await import('../src/ui/vrMenu.js');
const { stepText } = await import('../src/ui/tutorial.js');

const memoryStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('4. Assisted\'s changes are told once: settings version 8 sets assistNotice for a stored Assisted (only); the notice is notice-class and names a real path (B / Y › Auto-move on Assisted)', async () => {
  assert.equal(SETTINGS_VERSION, 11); // (11: smooth turning; feel pass: version 9, the Automatic two-handed grip; 9 of 10 pass: 10, Serve help on)
  const v7 = (o) => memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: 7, ...o }) });
  assert.equal(loadSettings({ storage: v7({ assist: 'full' }), search: '' }).assistNotice, true, 'a stored Assisted');
  assert.equal(loadSettings({ storage: v7({ assist: 'easy' }), search: '' }).assistNotice, false);
  assert.equal(loadSettings({ storage: memoryStorage(), search: '' }).assistNotice, false, 'a new player');
  // a version 4 Assisted was the old default: version 5 made it Easy, no notice
  assert.equal(loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: 4, assist: 'full' }) }), search: '' }).assistNotice, false);
  // saved as version 8 with the flag cleared: never again
  const st = v7({ assist: 'full' });
  const s1 = loadSettings({ storage: st, search: '' });
  s1.assistNotice = false;
  saveSettings(s1, { storage: st });
  assert.equal(loadSettings({ storage: st, search: '' }).assistNotice, false);
  // its words and its path: the Auto-move row is on the menu's first page on Assisted
  assert.equal(ASSIST_NOTICE.key, 'Assisted now moves you to the ball and floats your toss');
  assert.equal(ASSIST_NOTICE.sub, 'Change it: B / Y › Auto-move');
  const menu = new VRMenu({ canvas: fakeCanvas(1024, 1024) });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS, assist: 'full' }, warmupActive: () => false, matchOver: () => false });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  assert.ok(menu.items.some((it) => it.id === 'autoMove' && it.label === 'Auto-move'), 'B / Y › Auto-move');
  // main.js shows it as a notice (big, no priority: never over a card, never cut by a call)
  const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const at = src.indexOf('presenter.callout.show(ASSIST_NOTICE.key');
  assert.ok(at > 0 && /big: true/.test(src.slice(at, at + 200)) && !/priority/.test(src.slice(at, at + 300)), 'a notice-class caption');
});

test('4. Recover to centre and Auto side-step only where they do something (Assisted with Auto-move off); Auto-move\'s list without duplicates, the legacy values loading as their equivalents; the Assisted lesson says what Assisted does', () => {
  const rows = (assist, autoMove) => {
    const menu = new VRMenu({ canvas: fakeCanvas(1024, 1024) });
    const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS, assist, autoMove }, warmupActive: () => false, matchOver: () => false });
    pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
    pause.go('body');
    return menu.items.map((it) => it.id);
  };
  for (const [assist, autoMove, shown] of [['full', 'off', true], ['full', 'autoBlink', false], ['full', 'auto', false], ['easy', 'off', false], ['light', 'off', false]]) {
    const ids = rows(assist, autoMove);
    assert.equal(ids.includes('recover'), shown, `${assist}/${autoMove}: Recover to centre`);
    assert.equal(ids.includes('sidestep'), shown, `${assist}/${autoMove}: Auto side-step`);
    assert.equal(ROW_SHOWN.recover({ assist, autoMove }), shown, '(the desktop panel the same)');
  }
  const labels = SETTING_OPTIONS.autoMove.choices.map((c) => c.label);
  assert.equal(new Set(labels).size, labels.length, `each label once: ${labels.join(' / ')}`);
  assert.equal(validateSetting('autoMove', 'on'), 'auto');
  assert.equal(validateSetting('autoMove', 'onBlink'), 'autoBlink');
  const fh = stepText('forehand', { assist: 'full', lesson: 'classic', hand: 'right' });
  const words = `${fh.key} ${fh.body} ${fh.tip}`;
  assert.ok(!/Let it bounce/.test(words), words);
  assert.ok(/moves you/.test(fh.body) && /lights up/.test(words) && /aim/.test(fh.body), words);
  assert.ok(!/moves you/.test(stepText('forehand', { assist: 'full', lesson: 'classic', autoMove: false }).body), 'Auto-move off: not moved');
  assert.ok(/Let it bounce/.test(stepText('forehand', { assist: 'light', lesson: 'classic' }).body), 'Light: as before');
});

// ------------------------------------------------------------------ 6 --

const { AIPlayer, APPROACH_OK, AI_TUNING } = await import('../src/ai/aiPlayer.js');
const { HeadlessMatch } = await import('./helpers/headlessMatch.js');

test('6. the CPU follows an approach in only behind a shot that lands deep or wide (APPROACH_OK per level), and covers the line at the net', () => {
  for (const k of ['club', 'pro', 'legend']) assert.ok(APPROACH_OK[k] && APPROACH_OK[k].deep > 0 && APPROACH_OK[k].wide > 0 && APPROACH_OK[k].line >= 0, k);
  assert.equal(APPROACH_OK.rookie, undefined, 'the Beginner never approaches');
  const a = new AIPlayer({ side: FAR, skill: 'pro', rng: () => 0.5 });
  const pred = a._pred;
  const bounce = (x, z) => {
    pred.events.length = 0;
    pred.events.push({ type: 'bounce', position: new THREE.Vector3(x, 0, z), t: 1 });
  };
  a._pendOpp.set(0, 0, 12);
  bounce(0.3, 10.5); // deep (1.4 m inside the baseline), in the middle
  assert.equal(a._approachGood(), true, 'deep');
  bounce(0.3, 7.5); // short and central
  assert.equal(a._approachGood(), false, 'short, in the middle: it stays back');
  bounce(3.4, 8); // short but wide, 3.4 m from the opponent
  assert.equal(a._approachGood(), true, 'wide, away from the opponent');
  bounce(0.3, 12.5); // long: out
  assert.equal(a._approachGood(), false, 'out: the point is over');
  // in play: some approaches called off, and the net base is moved toward the striker's side
  let stays = 0;
  let rushes = 0;
  const fin = AIPlayer.prototype._finishOwnShot;
  AIPlayer.prototype._finishOwnShot = function () {
    const was = this._netRush && this._approachShot;
    fin.call(this);
    if (was) {
      if (this._netRush) rushes++;
      else stays++;
    }
  };
  try {
    // (9 of 10 pass: three matches, was seed 5 alone, whose 11 followed in were, with one other, the most of eight: 4 to 11 a match, 8.6 on average then)
    for (const seed of [5, 6, 7]) new HeadlessMatch({ near: { skill: 'legend' }, far: { skill: 'legend' }, surface: 'hard', seed }).play(120);
  } finally {
    AIPlayer.prototype._finishOwnShot = fin;
  }
  assert.ok(rushes > 20 && stays > 9, `approaches followed in ${rushes}, called off ${stays}`);
  a._netRush = true;
  a._oppContact.set(3, 0, 11);
  a._computeBase(0);
  const x0 = a._base.x;
  const b = new AIPlayer({ side: FAR, skill: 'rookie', rng: () => 0.5 });
  b._netRush = true;
  b._oppContact.set(3, 0, 11);
  b._computeBase(0);
  assert.ok(Math.abs(x0 - b._base.x - APPROACH_OK.pro.line) < 1e-9 || x0 > b._base.x, `the line covered first (${x0.toFixed(2)} vs ${b._base.x.toFixed(2)})`);
});

test('6. a re-plan that moves the contact keeps the stroke\'s drawn clock continuous and catches up by the freeze', () => {
  const a = new AIPlayer({ side: FAR, skill: 'pro', rng: () => 0.5 });
  a._tLag = -0.06; // the contact came 60 ms sooner
  const dt = 1 / 90;
  let tTrue = -0.46;
  let prev = a._strokeClock(tTrue, dt);
  let maxStep = 0;
  while (tTrue < -AI_TUNING.freezeLead) {
    tTrue += dt;
    const t = a._strokeClock(tTrue, dt);
    maxStep = Math.max(maxStep, t - prev);
    prev = t;
  }
  assert.equal(a._tLag, 0, 'caught up by the freeze');
  assert.ok(Math.abs(prev - tTrue) < 1e-9);
  assert.ok(maxStep < 1.5 * dt, `no jump: at most ${(maxStep / dt).toFixed(2)} frames of stroke time a frame`);
});

// ------------------------------------------------------------------ 7 --

const { Vignette, VIGNETTE, VIGNETTE_HOLD } = await import('../src/player/comfort.js');

test('7. the vignette is not drawn at a strength nobody sees (under VIGNETTE.minDraw): never at the 0.2 cap of a short glide or near the shot', () => {
  const v = new Vignette(null);
  v.update(1 / 72, 0, false, false, 0);
  assert.equal(v.mesh.visible, false);
  assert.ok(VIGNETTE.minDraw > VIGNETTE_HOLD.cap && VIGNETTE.minDraw < 0.25);
  // held at the cap (Auto-move's short glide, the ball near your reach): never drawn
  for (let i = 0; i < 120; i++) {
    v.update(1 / 72, 0, false, true, 0, VIGNETTE_HOLD.cap);
    assert.equal(v.mesh.visible, false, `at ${v.strength.toFixed(3)}`);
  }
  assert.ok(Math.abs(v.strength - VIGNETTE_HOLD.cap) < 0.01, 'its strength is there (only not drawn)');
  // a full carry eases it in: drawn from minDraw
  let firstDrawn = -1;
  for (let i = 0; i < 60; i++) {
    v.update(1 / 72, 0, false, true, 0, 1);
    if (v.mesh.visible && firstDrawn < 0) firstDrawn = v.strength;
    if (!v.mesh.visible) assert.ok(v.strength < VIGNETTE.minDraw);
  }
  assert.ok(firstDrawn >= VIGNETTE.minDraw, `drawn from ${firstDrawn.toFixed(3)}`);
  // and as it eases out, hidden again under minDraw (before it reaches 0)
  let hiddenAt = -1;
  for (let i = 0; i < 200 && hiddenAt < 0; i++) {
    v.update(1 / 72, 0, false, false, 0);
    if (!v.mesh.visible) hiddenAt = v.strength;
  }
  assert.ok(hiddenAt >= 0 && hiddenAt < VIGNETTE.minDraw, `hidden at ${hiddenAt.toFixed(3)}`);
});

test('1. a notice up does not hold the serve: the score caption waiting behind it counts as no caption (serveReady noCaption s ago)', () => {
  const r = rig({ presenter: true });
  const { g, P } = r;
  assert.ok(r.until(() => g.state === 'ready' && g.server === FAR && g.spawned), 'ready, the CPU to serve');
  P.callout.clear(true);
  P.callout.show('Height set for you', { big: true, sub: 'a notice', seconds: 8 });
  P._scoreDue = { text: '15–0', sub: 'Pemberton serves', key: 'test' };
  P._scoreDueAt = P.time;
  P._gateReadyAt = P.time;
  P._gateBlockedAt = -1e9;
  r.frame();
  const bit = () => (g.serveGate.presenter & SERVE_HOLD.caption) !== 0;
  assert.ok(bit(), 'held at first: serveReady just now');
  const t0 = P.time;
  r.until(() => !bit() || g.state !== 'ready', 4);
  assert.ok(P.time - t0 >= SERVE_GATE.noCaption - 2 * DT && P.time - t0 < SERVE_GATE.noCaption + 2 * DT, `released after ${(P.time - t0).toFixed(2)} s with the notice still up`);
  assert.equal(P.callout.current && P.callout.current.text, 'Height set for you');
});

// ------------------------------------------------------------- notices --

const { Callout, NOTICE, MIN_HOLD } = await import('../src/ui/callout.js');

test('1. a notice cut by a point\'s call comes back for what it had left (not from its start), so a one-time notice finishes even when the CPU serves ~2 s after each call', () => {
  const c = new Callout({ canvas: fakeCanvas(512, 320) });
  const cam = new THREE.PerspectiveCamera();
  cam.updateMatrixWorld();
  c.quiet = true;
  c.gap = 0;
  let done = 0;
  c.show('Auto-move now glides you a short way, or blinks you to a far ball', { big: true, sub: 'Easier on the stomach.', seconds: 8, onDone: () => done++ });
  const run = (s) => {
    for (let t = 0; t < s; t += 1 / 72) c.update(1 / 72, cam, false);
  };
  run(0.1);
  const total = c.current.seconds;
  let shown = 0;
  for (let gap = 1; gap < 8 && !done; gap++) {
    run(3); // the notice up 3 s between points
    shown += 3;
    c.show('WINNER', { seconds: 1.6 });
    run(MIN_HOLD + 0.1 + 1.6);
    c.gap = gap;
  }
  assert.equal(done, 1, 'it finished');
  assert.ok(shown <= total + 3 * (NOTICE.resumeBack + 1), `shown ${shown} s for a ${total.toFixed(1)} s notice`);
});

test('1. a notice that only ever gets a second or two between points still finishes: what it was up counts across gaps, and it does not come back for ever', () => {
  const c = new Callout({ canvas: fakeCanvas(512, 320) });
  const cam = new THREE.PerspectiveCamera();
  cam.updateMatrixWorld();
  c.quiet = true;
  c.gap = 0;
  let done = 0;
  const text = 'Auto-move now glides you a short way, or blinks you to a far ball';
  c.show(text, { big: true, sub: 'Easier on the stomach.', seconds: 8, onDone: () => done++ });
  const run = (s) => {
    for (let t = 0; t < s; t += 1 / 72) c.update(1 / 72, cam, false);
  };
  run(0.1);
  let gaps = 0;
  for (let gap = 1; gap < 12 && !done; gap++) {
    run(1.6); // up 1.6 s, then the next point's call cuts it
    gaps++;
    c.show('WINNER', { seconds: 1.6 });
    run(MIN_HOLD + 0.1 + 1.6);
    c.gap = gap;
  }
  assert.equal(done, 1, 'it finished');
  assert.ok(gaps <= NOTICE.cuts + 1, `in ${gaps} gaps`);
  run(4);
  assert.ok(!c.pending(text), 'and it is gone');
});
