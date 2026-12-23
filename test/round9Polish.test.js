// Round 9 polish: text sizes everywhere (one table, docs/dev/reports/ui.md
// "Text sizes"), the trophy table out of reach, the render order of the
// overlays, the officials' life between points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas, fakeContext2D } from './helpers/fakeDom.js';

installFakeDom();

const { textStyles, FLOOR, markdownTable } = await import('../tools/text-sizes.mjs');
const { Warmup, WARMUP, stepText, easyStepText, readyText, successText, doneChoices } = await import('../src/ui/tutorial.js');

const DEG = Math.PI / 180;

// A canvas whose context records every fillText with its font size and how
// much a maxWidth would condense it (the fake measure: 0.55 em a character).
function recordingCanvas(w = 768, h = 464) {
  const ctx = fakeContext2D();
  const log = [];
  const g = new Proxy(ctx, {
    get(t, k) {
      if (k === 'fillText') {
        return (text, x, y, maxW) => {
          const px = Number(/(\d+(?:\.\d+)?)px/.exec(t.font)[1]);
          const tw = String(text).length * px * 0.55;
          log.push({ px, text: String(text), x, y, k: maxW !== undefined && tw > maxW ? maxW / tw : 1 });
        };
      }
      return t[k];
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  return { canvas: { width: w, height: h, style: {}, getContext: () => g, addEventListener() {}, toDataURL: () => '' }, log };
}

// ------------------------------------------------------------- text sizes --

test('text sizes: every style the player reads is >= 1.2 deg (key, body) or >= 1.0 deg (secondary); the boards >= 0.6 deg', () => {
  const rows = textStyles();
  assert.ok(rows.length >= 45, `${rows.length} styles`);
  for (const r of rows) {
    assert.ok(Number.isFinite(r.deg) && r.deg > 0, `${r.panel} / ${r.style}`);
    assert.ok(r.deg >= r.floor - 1e-9, `${r.panel} / ${r.style}: ${r.deg.toFixed(3)} deg < ${r.floor} (${r.role})`);
  }
  // nothing a player needs below 1.0 deg: only the ambient boards are allowed under it
  for (const r of rows.filter((x) => x.deg < FLOOR.secondary)) assert.equal(r.role, 'ambient', `${r.panel} / ${r.style}`);
  // the ones the brief named
  const at = (panel, style) => rows.find((r) => r.panel === panel && r.style === style).deg;
  assert.ok(at('Lesson panel', 'body') >= 1.2 && at('Lesson panel', 'tip') >= 1.2 && at('Lesson panel', 'footer (Hold A / X: skip …)') >= 1.0);
  assert.ok(at('Card (set break, practice)', 'rows (label and value)') >= 1.2);
  assert.ok(markdownTable(rows).split('\n').length === rows.length + 2);
});

test('text sizes: the bigger panels stay readable at a glance (not wider than ~34 deg)', () => {
  const wide = (w, d) => 2 * Math.atan(w / 2 / d) / DEG;
  assert.ok(wide(WARMUP.width, WARMUP.dist) <= 34.5, `lesson ${wide(WARMUP.width, WARMUP.dist).toFixed(1)} deg`);
});

// Every lesson card, in every Play style, hand, Auto-move style and state, at
// its longest: what it says fits its lines without condensing the type more
// than a little (the fake measure is a rough one: the screenshots check the
// real face), and nothing runs into the footer.
test('the lesson panel: every card fits at the new sizes (no squeezed line, nothing over the footer)', () => {
  const nexts = ['your match against Beginner · Pemberton', 'Rally practice', 'ball machine practice', ''];
  let cards = 0;
  for (const lesson of ['easy', 'classic']) {
    for (const assist of lesson === 'easy' ? ['easy'] : ['full', 'light', 'off']) {
      for (const hand of ['right', 'left']) {
        const steps = lesson === 'easy' ? ['serve', 'rally', 'done'] : ['welcome', 'move', 'turn', 'serve', 'forehand', 'backhand', 'done'];
        for (const step of steps) {
          for (const tipOn of [false, true]) {
            for (const next of step === 'done' ? nexts : ['']) {
              for (const practise of step === 'done' ? [false, true] : [false]) {
                const { canvas, log } = recordingCanvas();
                const w = new Warmup({ canvas, actions: {} });
                w.start({ hand, assist, lesson, next });
                w.ctxText.practise = practise;
                w.ctxText.blink = true;
                w._go(w.steps.indexOf(step));
                if (tipOn && step !== 'done' && step !== 'welcome') {
                  w._tipTime = 1;
                  w.phase = 'try';
                  if (lesson === 'easy') {
                    w.offerSkip = true;
                    w.tipIndex = 3; // (the longest: the racket's path)
                  }
                }
                log.length = 0;
                w._paint();
                cards++;
                for (const l of log) assert.ok(l.k >= 0.8, `${lesson}/${assist}/${hand}/${step}${tipOn ? '+tip' : ''}: "${l.text}" condensed to ${l.k.toFixed(2)}`);
                const footerTop = WARMUP.canvas.h - 62;
                assert.ok(w.lastBottom <= footerTop - (step === 'done' ? 36 + WARMUP.font.choice / 2 : 0) + 1, `${lesson}/${step}: text to ${w.lastBottom}, footer at ${footerTop}`);
              }
            }
          }
        }
      }
    }
  }
  assert.ok(cards > 100, `${cards} cards`);
  // the ready step (every phase, the nudge) and every success card
  for (const [phase, o] of [['hand', {}], ['hand', { nudge: true }], ['confirm', { hand: 'left' }], ['seated', {}], ['seatedConfirm', { seated: true }]]) {
    const { canvas, log } = recordingCanvas();
    const w = new Warmup({ canvas, actions: {} });
    w.start({ hand: 'right', assist: 'easy', lesson: 'easy', ready: true });
    w.readyPhase = phase;
    w.readyNudge = !!o.nudge;
    w.readyHand = o.hand || 'right';
    w.seated = !!o.seated;
    log.length = 0;
    w._paint();
    for (const l of log) assert.ok(l.k >= 0.8, `ready/${phase}: "${l.text}" condensed to ${l.k.toFixed(2)}`);
  }
  for (const id of ['move', 'turn', 'serve', 'forehand', 'rally', 'serve-easy', 'backhand', 'backhand-passed', 'passed']) {
    const { canvas, log } = recordingCanvas();
    const w = new Warmup({ canvas, actions: {} });
    const lesson = id === 'serve-easy' || id === 'rally' ? 'easy' : 'classic';
    w.start({ hand: 'right', assist: lesson === 'easy' ? 'easy' : 'full', lesson });
    w._go(w.steps.indexOf(id === 'serve-easy' ? 'serve' : id === 'passed' ? 'move' : id.replace('-passed', '')));
    w.phase = 'success';
    w.detail = '188 km/h';
    w.passed = id === 'passed' || id === 'backhand-passed';
    w.passReason = id === 'backhand-passed' ? 'forehands' : 'tries';
    log.length = 0;
    w._paint();
    for (const l of log) assert.ok(l.k >= 0.8, `success/${id}: "${l.text}" condensed to ${l.k.toFixed(2)}`);
  }
  void stepText;
  void easyStepText;
  void readyText;
  void successText;
  void doneChoices;
});

// ------------------------------------------------------------ the trophy --

const { Ceremony, CEREMONY_LOOK, trophyPlace } = await import('../src/world/ceremony.js');

test('the trophy table: out of reach of an arm and a racket (>= 1.6 m from the head, standing or seated), to the off-hand side, facing you', () => {
  const T = CEREMONY_LOOK.table;
  const REACH = 0.7 + 0.69; // m: a long arm from the shoulder + the racket
  for (const hand of ['right', 'left']) {
    for (const eye of [1.7, 1.15]) {
      for (const yaw of [0, 0.4, -0.4, Math.PI / 2]) {
        const head = new THREE.Vector3(0.3, eye, 12.3);
        const fx = -Math.sin(yaw);
        const fz = -Math.cos(yaw);
        const p = trophyPlace(head, fx, fz, hand);
        const dx = p.x - head.x;
        const dz = p.z - head.z;
        const horiz = Math.hypot(dx, dz);
        // the nearest point of the table top (its edge, at its height) and of the cup
        const edge = Math.hypot(horiz - T.radius, eye - T.height);
        assert.ok(edge >= 1.6, `${hand} eye ${eye} yaw ${yaw}: the table's edge ${edge.toFixed(2)} m from the head`);
        // the racket-hand shoulder (0.2 m to the racket side, 0.25 m down): beyond reach
        const s = hand === 'left' ? -1 : 1; // racket side: right of forward is (-fz, fx)
        const sx = head.x + s * -fz * 0.2;
        const sz = head.z + s * fx * 0.2;
        const fromShoulder = Math.hypot(Math.hypot(p.x - sx, p.z - sz) - T.radius, eye - 0.25 - T.height);
        assert.ok(fromShoulder > REACH + 0.2, `${hand}: ${fromShoulder.toFixed(2)} m from the racket shoulder`);
        // on the off-hand side, ahead
        const side = dx * -fz + dz * fx; // > 0: to the right of forward
        assert.ok(hand === 'right' ? side < -0.5 : side > 0.5, `${hand}: off-hand side (${side.toFixed(2)})`);
        assert.ok(dx * fx + dz * fz > 1, 'ahead of you');
        // clear of the end screen / champion panel (1.3 m wide at 1.9 m) in the middle of the view
        const off = Math.abs(Math.atan2(side, dx * fx + dz * fz)) - Math.atan(T.radius / horiz);
        assert.ok(off > Math.atan(0.65 / 1.9), `beside the panel (${(off / DEG).toFixed(0)} deg off centre)`);
        // facing you: the table's front (-z of its frame) points at the head
        const front = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
        assert.ok(front.x * -dx + front.z * -dz > 0.99 * horiz, 'turned to you');
      }
    }
  }
  // the Ceremony places its trophy there
  const c = new Ceremony();
  c.show(new THREE.Vector3(0, 1.7, 12.3), 0, -1, null, 'left');
  const p = trophyPlace(new THREE.Vector3(0, 1.7, 12.3), 0, -1, 'left');
  assert.ok(Math.abs(c.trophy.position.x - p.x) < 1e-9 && Math.abs(c.trophy.position.z - p.z) < 1e-9 && c.trophy.position.x > 0, 'a left-hander\'s cup to the right');
});

// ----------------------------------------------------------- render order --

test('render order, far to near: world, shadows, Hawk-Eye, captions and cards, the lesson, the vignette, the menu, its laser, the fade', async () => {
  const { Callout } = await import('../src/ui/callout.js');
  const { VRMenu } = await import('../src/ui/vrMenu.js');
  const { Vignette, FadeScreen, OVERLAY_ORDER } = await import('../src/player/comfort.js');
  const { createRacketShadow } = await import('../src/world/playerShadow.js');
  const { HawkEye } = await import('../src/world/hawkEye.js');
  const cam = new THREE.PerspectiveCamera();
  const callout = new Callout({ canvas: fakeCanvas() });
  const lesson = new Warmup({ canvas: fakeCanvas(), actions: {} });
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const vig = new Vignette(cam);
  const fade = new FadeScreen(cam);
  const shadow = createRacketShadow();
  const hawk = new HawkEye();
  const chain = [
    ['racket shadow', shadow.renderOrder],
    ['Hawk-Eye panel', hawk.panel.renderOrder],
    ['captions and cards', callout.mesh.renderOrder],
    ['lesson panel', lesson.mesh.renderOrder],
    ['lesson bars', lesson.skipBar.renderOrder],
    ['vignette', vig.mesh.renderOrder],
    ['menu panel', menu.panel.renderOrder],
    ['laser', menu.laser.renderOrder],
    ['cursor', menu.cursor.renderOrder],
    ['fade to black', fade.mesh.renderOrder],
  ];
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i][1] > chain[i - 1][1], `${chain[i][0]} (${chain[i][1]}) after ${chain[i - 1][0]} (${chain[i - 1][1]})`);
  assert.equal(vig.mesh.renderOrder, OVERLAY_ORDER.vignette);
  // the vignette writes no depth: drawn after it, the menu covers it; (round 9 final, deliberate change)
  // the menu, laser and cursor are no longer depth-tested: they draw over everything but the fade
  // (confetti near your head covered the depth-tested menu: test/round9Fixes.test.js E)
  assert.equal(vig.material.depthWrite, false);
  assert.equal(menu.panel.material.depthTest, false);
  // all of them in the transparent pass (renderOrder sorts within a pass)
  for (const m of [callout.material, lesson.material, vig.material, menu.panel.material, fade.material]) assert.equal(m.transparent, true);
  // main.js: opening the menu clears the vignette at once; while it is open it stays clear
  const fs = await import('node:fs');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const open = main.slice(main.indexOf('function openMenu()'), main.indexOf('function closeMenu()'));
  assert.match(open, /vignette\.reset\(\)/);
  assert.match(main, /if \(menu\.isOpen\) vignette\.reset\(\);/);
});

// ------------------------------------------------------------ officials --

const { OfficialsLife, OFFICIALS, RIG, rigUniforms } = await import('../src/world/officials.js');
const { MeshBuilder } = await import('../src/world/builder.js');
const { createStadium, createVenueMaterial } = await import('../src/world/stadium.js');
const { LINE_CHAIRS, BALL_KIDS } = await import('../src/world/layout.js');
const { TennisGame, GAME } = await import('../src/game/game.js');
const { NEAR, FAR } = await import('../src/core/constants.js');

// A stand-in for the game the officials read: its state, ball, events and pause after the point.
function fakeGame() {
  return { state: 'ready', stateTime: 0, _overTime: 0, ballInPlay: false, ball: { state: { position: new THREE.Vector3(0, 0.1, -5) } }, events: [], referee: null };
}

test('officials: rigged in the venue mesh (their parts carry a pivot and a code, their hips known), no new mesh', () => {
  const b = new MeshBuilder();
  const st = createStadium({ quality: 'high', atlas: null });
  st.build(b, []);
  assert.equal(st.rigs.length, RIG.count);
  for (let i = 0; i < RIG.count; i++) assert.ok(st.rigs[i] && Number.isFinite(st.rigs[i].hip.x) && Number.isFinite(st.rigs[i].yaw), `rig ${i}`);
  // the umpire sits high on the chair; the judges at their chairs; the kids at their spots
  assert.ok(st.rigs[RIG.umpire].hip.y > 2);
  for (let j = 0; j < LINE_CHAIRS.length; j++) assert.ok(Math.hypot(st.rigs[RIG.judge0 + j].hip.x - LINE_CHAIRS[j].x, st.rigs[RIG.judge0 + j].hip.z - LINE_CHAIRS[j].z) < 0.4);
  for (let k = 0; k < BALL_KIDS.length; k++) assert.ok(Math.hypot(st.rigs[RIG.kid0 + k].hip.x - BALL_KIDS[k].x, st.rigs[RIG.kid0 + k].hip.z - BALL_KIDS[k].z) < 0.4);
  // every rigged part and head is in the one merged geometry
  const mv = b.move;
  const parts = new Set();
  const heads = new Set();
  for (let i = 3; i < mv.length; i += 4) {
    const w = mv[i];
    if (w > 999.5) parts.add(Math.floor((w - 1000) / 16 + 0.01));
    else if (w < -9.5) heads.add(Math.floor(-w / 10) - 1);
  }
  assert.equal(parts.size, RIG.count, 'every official has rigged parts');
  assert.equal(heads.size, RIG.count, 'and a rigged head');
  // the venue material declares the rig's uniforms
  const m = createVenueMaterial(null, null, null, rigUniforms());
  for (const k of ['uRigC', 'uRigP', 'uRigA', 'uRigT', 'uRigL']) assert.equal(m.uniforms[k].value.length, RIG.count * 4, 'a flat vec4 array');
});

test('officials: a line judge signals a close call the way the game called it (OUT: one arm out; IN: both arms in front)', () => {
  for (const [x, z, inCourt] of [[4.08, -11.8, true], [4.2, -11.95, false], [-4.11, 6.35, true], [-4.2, 6.45, false], [3.9, 11.95, false], [-2, -11.9, true]]) {
    const life = new OfficialsLife();
    const g = fakeGame();
    g.state = 'live';
    g.ballInPlay = true;
    g.ball.state.position.set(x, 0.03, z);
    g.events.push({ type: 'bounce', position: new THREE.Vector3(x, 0.03, z), inCourt, close: true, live: true, margin: inCourt ? 0.03 : -0.03 });
    life.update(1 / 72, g);
    g.events.length = 0;
    for (let i = 0; i < 30; i++) life.update(1 / 72, g);
    const j = life.lastSignal.judge;
    assert.equal(life.lastSignal.kind, inCourt ? 'safe' : 'out', `(${x}, ${z}) called ${inCourt ? 'in' : 'out'}`);
    // the judge watching that corner: the nearest chair on that side and end
    assert.equal(Math.sign(LINE_CHAIRS[j].x), Math.sign(x));
    assert.equal(Math.sign(LINE_CHAIRS[j].z), Math.sign(z));
    const a = life.arms.slice((RIG.judge0 + j) * 4, (RIG.judge0 + j) * 4 + 4);
    if (inCourt) assert.ok(a[0] > 0.5 && a[2] > 0.5, `safe: both arms up ${Array.from(a).map((v) => v.toFixed(2))}`);
    else assert.ok((a[0] > 0.5 && a[1] > 1 && a[2] === 0) || (a[2] > 0.5 && a[3] > 1 && a[0] === 0), `out: one arm out ${Array.from(a).map((v) => v.toFixed(2))}`);
    // nobody else signals
    for (let k = 0; k < LINE_CHAIRS.length; k++) if (k !== j) assert.ok(life.arms.slice((RIG.judge0 + k) * 4, (RIG.judge0 + k) * 4 + 4).every((v) => v === 0));
    // and it is over before the shortest pause after a point
    g.state = 'pointOver';
    for (let t = 0; t < GAME.faultPause; t += 1 / 72) life.update(1 / 72, g);
    assert.ok(life.arms.every((v) => v === 0), 'arms down within the pause');
  }
  // no signal on a bounce that is not close
  const life = new OfficialsLife();
  const g = fakeGame();
  g.state = 'live';
  g.events.push({ type: 'bounce', position: new THREE.Vector3(1, 0.03, -8), inCourt: true, close: false, live: true });
  life.update(1 / 72, g);
  assert.equal(life.signals, 0);
});

test('officials: the judges lean in as the ball comes to their corner; the umpire looks down between points', () => {
  const life = new OfficialsLife();
  const g = fakeGame();
  g.state = 'live';
  g.ballInPlay = true;
  g.ball.state.position.set(3.8, 0.5, -11);
  for (let i = 0; i < 60; i++) life.update(1 / 72, g);
  const j = LINE_CHAIRS.findIndex((c) => c.x > 0 && c.z < -12);
  assert.ok(life.lean[RIG.judge0 + j] > OFFICIALS.lean.max * 0.6, `the far-right judge leans (${life.lean[RIG.judge0 + j].toFixed(2)})`);
  const k = LINE_CHAIRS.findIndex((c) => c.x < 0 && c.z > 12);
  assert.ok(life.lean[RIG.judge0 + k] < 0.01, 'the near-left judge does not');
  g.state = 'pointOver';
  g._overTime = 4;
  g.ballInPlay = false;
  for (let i = 0; i < 100; i++) {
    g.stateTime += 1 / 72;
    life.update(1 / 72, g);
  }
  assert.ok(life.pitch[RIG.umpire] > OFFICIALS.umpire.tablet * 0.9, 'the umpire at the tablet');
  assert.ok(life.lean[RIG.judge0 + j] < 0.01, 'the judges sit back');
  g.state = 'ready';
  for (let i = 0; i < 150; i++) life.update(1 / 72, g);
  assert.ok(life.pitch[RIG.umpire] < 0.01, 'and looks up for the serve');
});

test('officials: nobody moves during a serve (the whole toss to the contact), in a real match', () => {
  const life = new OfficialsLife();
  const game = new TennisGame({ seed: 3, nearPlayer: 'ai', difficulty: 'pro', firstServer: FAR });
  game.mode = 'match';
  let tossFrames = 0;
  let prev = null;
  const snap = () => [...life.lean, ...life.pitch, ...life.rise, ...life.leg, ...life.legs, ...life.yaw, ...life.arms, ...life.dx, ...life.dz].join(',');
  let signals = 0;
  for (let i = 0; i < 72 * 240; i++) {
    game.step(1 / 72);
    life.update(1 / 72, game);
    game.events.length = 0;
    if (game.state === 'toss') {
      const s = snap();
      assert.ok(!life.moving, 'at rest');
      if (prev !== null) assert.equal(s, prev, 'and still');
      prev = s;
      tossFrames++;
    } else prev = null;
    signals = life.signals;
  }
  assert.ok(tossFrames > 72, `${tossFrames} frames of serve watched`);
  void signals;
});

test('officials: a ball kid fetches a dead ball by the net or the back wall when it can be in hand before the pause ends, and is home before anyone can serve', () => {
  const K = OFFICIALS.kid;
  for (const [x, z, over, expectRun] of [[3.5, 0.3, GAME.pointOver, true], [-3.2, -0.2, GAME.pointOver, true], [0, 0.2, GAME.pointOver, true], [0, 0.2, GAME.gameOver, true], [6.0, 0.1, GAME.faultPause, true], [-3, 0.4, GAME.faultPause, true], [0.2, 0.1, 1.2, false], [4, -17.5, GAME.pointOver, true], [-5, 17.8, GAME.pointOver, true], [2, 13, GAME.pointOver, false], [2, -8, GAME.gameOver, false]]) {
    const life = new OfficialsLife();
    const g = fakeGame();
    g.mode = 'match';
    g.state = 'pointOver';
    g._overTime = over;
    g.stateTime = 0;
    g.ballInPlay = true;
    g.ball.state.position.set(x, 0.05, z);
    g.events.push({ type: 'decision', decision: { type: 'point', reason: 'net' } });
    life.update(1 / 72, g);
    g.events.length = 0;
    assert.equal(life.runs, expectRun ? 1 : 0, `ball at ${x}, ${z}, ${over} s: ${expectRun ? 'a run' : 'no run'} (${life.runsSkipped} skipped)`);
    if (!expectRun) continue;
    const kid = life.runKid;
    assert.equal(Math.sign(BALL_KIDS[kid].z), Math.sign(z), 'the kid on the ball\'s side of the net');
    assert.equal(BALL_KIDS[kid].pose, Math.abs(z) < 2 ? 'kneel' : 'stand');
    let reached = 0;
    let taken = false;
    let prevX = 0;
    // the ball is in hand by the end of the pause; K.after later, while the server gets ready, the kid is at the post, at rest
    while (g.stateTime < over + K.after) {
      if (g.stateTime >= over) g.state = 'ready';
      g.stateTime += 1 / 72;
      life.update(1 / 72, g);
      const d = Math.abs(life.dx[RIG.kid0 + kid]);
      assert.ok(Math.abs(d - prevX) <= (K.speed * 1.02) / 72 + 1e-6, 'no faster than a run');
      prevX = d;
      reached = Math.max(reached, d);
      if (life.ballTaken && !taken) assert.ok(Math.abs(BALL_KIDS[kid].x + life.dx[RIG.kid0 + kid] - x) < 0.5, 'taken at the ball');
      taken = taken || life.ballTaken;
    }
    assert.ok(reached > Math.abs(BALL_KIDS[kid].x - x) - 0.5, `ran to the ball (${reached.toFixed(2)} m)`);
    assert.ok(taken, 'picked it up');
    assert.equal(life.runKid, -1, 'back before the next point');
    assert.equal(life.dx[RIG.kid0 + kid], 0);
    assert.ok(life.rise[RIG.kid0 + kid] === 0 && life.leg[RIG.kid0 + kid] === 0 && life.yaw[RIG.kid0 + kid] === 0);
    assert.ok(life.legs.slice((RIG.kid0 + kid) * 4, (RIG.kid0 + kid) * 4 + 4).every((v) => v === 0));
    void K;
  }
  // a point that starts early (you skip the pause): nothing waits for the kid; (round 9 final) it eases
  // back to the post over OFFICIALS.kid.back s (<= 0.35) instead of a jump in view
  const life = new OfficialsLife();
  const g = fakeGame();
  g.mode = 'match';
  g.state = 'pointOver';
  g._overTime = GAME.gameOver;
  g.ball.state.position.set(1, 0.05, 0.2);
  g.events.push({ type: 'decision', decision: { type: 'point', reason: 'net' } });
  life.update(1 / 72, g);
  g.events.length = 0;
  life.update(0.3, g);
  assert.ok(life.runKid >= 0);
  const r = RIG.kid0 + life.runKid;
  let last = Math.abs(life.dx[r]);
  assert.ok(last > 0.5);
  g.state = 'toss';
  let t = 0;
  while (life.moving || t === 0) {
    life.update(1 / 72, g);
    t += 1 / 72;
    const d = Math.abs(life.dx[r]);
    assert.ok(d <= last + 1e-9 && last - d < 0.25, `no jump: ${last.toFixed(2)} -> ${d.toFixed(2)} m`);
    last = d;
    assert.ok(t < 0.36, 'back within 0.35 s');
  }
  assert.equal(life.runKid, -1);
  assert.equal(life.dx[r], 0);
  assert.ok(K.back <= 0.35);
});

test('officials: per frame, a few microseconds (budget 50 us)', () => {
  const life = new OfficialsLife();
  const g = fakeGame();
  g.state = 'live';
  g.ballInPlay = true;
  const t0 = performance.now();
  const N = 20000;
  for (let i = 0; i < N; i++) {
    g.ball.state.position.set(Math.sin(i * 0.01) * 4, 0.5, Math.cos(i * 0.013) * 11);
    life.update(1 / 72, g);
  }
  const us = ((performance.now() - t0) / N) * 1000;
  assert.ok(us < 50, `${us.toFixed(1)} us a frame (budget 50)`);
  void NEAR;
});

test('officials: a pause cut short (A / X skips the wait) sends the ball kid straight back', () => {
  const life = new OfficialsLife();
  const g = fakeGame();
  g.state = 'pointOver';
  g._overTime = GAME.gameOver;
  g.ball.state.position.set(2, 0.05, 0.2);
  g.events.push({ type: 'decision', decision: { type: 'point', reason: 'net' } });
  life.update(1 / 72, g);
  g.events.length = 0;
  for (let i = 0; i < 25; i++) life.update(1 / 72, g);
  const r = RIG.kid0 + life.runKid;
  const out = Math.abs(life.dx[r]);
  assert.ok(out > 0.5, `on its way (${out.toFixed(2)} m)`);
  g.state = 'ready'; // the wait skipped
  life.update(1 / 72, g);
  assert.ok(Math.abs(life.dx[r]) <= out + 1e-6, 'turned back at once');
  let t = 0;
  while (life.runKid >= 0 && t < 3) {
    life.update(1 / 72, g);
    t += 1 / 72;
  }
  const K = OFFICIALS.kid;
  assert.ok(t <= out / K.speed + (2 * K.speed) / K.accel + K.settle + 0.1, `back in ${t.toFixed(2)} s`);
  assert.equal(life.dx[r], 0);
});
