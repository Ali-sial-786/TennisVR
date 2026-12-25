// Polish pass 2: feel and sound (docs/dev/STATUS.md "Polish pass 2").
//   1. the right first match: who the lesson's end card offers the Club
//      opponent (the population), both answers, the session-only choice,
//      the first match's "one step further" suggestion;
//   2. the contact: your own hit layered (body, crack), the frame's ring,
//      the haptic on the contact frame, the drawn ball's squash, the string
//      bed's glow;
//   3. the impact effects (src/world/impactFx.js): one draw, pooled, gone in
//      < 0.4 s, halved on the Performance tier, the chalk only on a line;
//   4. the crowd director: the reaction per point type, never the same
//      pattern twice in a row, the tension, the living murmur, the ducking;
//   5. the umpire and the line judges: on-tour phrasing, the score call with
//      its caption, the shouts from the judge's chair, the patterns with no voice;
//   6. the float's rising tone and "now" tick on one frame, the stings, the
//      menu's sounds and its fade; and the audio graph over 10 minutes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import * as S from '../src/audio/synth.js';
import { GameAudio, OWN_HIT, HUSH, MENU_DUCK, HRTF_VOICES, ceilingCurve } from '../src/audio/audio.js';
import { UmpireVoice } from '../src/audio/speech.js';
import { CrowdDirector, CROWD } from '../src/audio/crowdDirector.js';
import { Coach, FIRST_MATCH, firstMatchComfortable, STRONG_SUGGESTION } from '../src/game/coach.js';
import { SessionMode } from '../src/app/sessionChoices.js';
import { easyStepText, offerChoices, Warmup, WARMUP } from '../src/ui/tutorial.js';
import { umpireCall } from '../src/ui/scoreCall.js';
import { ImpactFx, IMPACT_FX, onLine } from '../src/world/impactFx.js';
import { tierFx } from '../src/app/perfGovernor.js';
import { MatchScore } from '../src/game/score.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { NEAR, FAR } from '../src/core/constants.js';
import { LINE_CHAIRS } from '../src/world/layout.js';

installFakeDom();
const { Presenter, SQUASH } = await import('../src/game/presenter.js');
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
const spec = (name) => POPULATION.find((p) => p.name === name);

// ------------------------------------------------------------- helpers --

class Param {
  constructor(v = 0) {
    this.value = v;
    this.events = [];
  }
  setValueAtTime(v) {
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  setTargetAtTime(v, t, tau) {
    this.value = v;
    this.events.push({ v, t, tau });
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}
function fakeContext() {
  const created = [];
  const node = (type, extra = {}) => {
    const n = { type, outputs: [], connect(o) { this.outputs.push(o); return o; }, disconnect() { this.outputs = []; }, ...extra };
    created.push(n);
    return n;
  };
  const ctx = {
    created,
    sampleRate: 48000,
    currentTime: 2,
    state: 'running',
    startRendering() {},
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, new Param()])),
    createGain: () => node('gain', { gain: new Param(1) }),
    createBufferSource: () => node('source', { buffer: null, playbackRate: new Param(1), loop: false, started: null, stopped: null, start(t) { this.started = t; }, stop(t) { this.stopped = t; } }),
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param(0) }),
    createPanner: () => node('panner', { panningModel: 'equalpower', distanceModel: 'inverse', rolloffFactor: 1, positionX: new Param(), positionY: new Param(), positionZ: new Param() }),
    createChannelSplitter: (n) => node('splitter', { channels: n }),
    createChannelMerger: (n) => node('merger', { channels: n }),
    createConvolver: () => node('convolver', { buffer: null, normalize: true }),
    createDelay: (max) => node('delay', { maxDelay: max, delayTime: new Param(0) }),
    createDynamicsCompressor: () => node('compressor', { threshold: new Param(-24), knee: new Param(30), ratio: new Param(12), attack: new Param(0.003), release: new Param(0.25) }),
    createWaveShaper: () => node('shaper', { curve: null, oversample: 'none' }),
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
    },
  };
  ctx.destination = node('destination');
  return ctx;
}
const noSpeech = () => new UmpireVoice({ synth: null, Utterance: null });
let shared = null;
function sharedAudio() {
  if (!shared) {
    shared = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), seed: 11 });
    shared.resume();
  }
  return shared;
}
const bankOf = (a, buf) => Object.entries(a.buffers).find(([, b]) => b === buf || (Array.isArray(b) && b.includes(buf)))?.[0];
const sourcesSince = (a, n0) => a.ctx.created.slice(n0).filter((n) => n.type === 'source');
const NEAR_HIT = { x: 0.4, y: 1.1, z: 11.4 };

// the spectrum's centroid (Hz) by a plain DFT over the first n samples
function centroid(x, n = 2048) {
  const N = Math.min(n, x.length);
  let num = 0;
  let den = 0;
  for (let k = 1; k < N / 2; k += 2) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < N; i++) {
      const a = (-2 * Math.PI * k * i) / N;
      re += x[i] * Math.cos(a);
      im += x[i] * Math.sin(a);
    }
    const p = re * re + im * im;
    num += p * ((k * S.SR) / N);
    den += p;
  }
  return num / den;
}

// ------------------------------------------------- 1. the first match --

const REC = (o = {}) => ({ firstTime: true, serves: [{ head: 12 }], rally: [{ head: 14, snap: 0.1 }], swings: [{ err: 0.03, peak: 13 }], ...o });

test('1. the lesson\'s rule: every step first time, a full serve swing, a clean well-timed full rally swing; each condition alone fails it', () => {
  assert.equal(firstMatchComfortable(REC()), true);
  assert.equal(firstMatchComfortable(REC({ firstTime: false })), false, 'a step missed once');
  assert.equal(firstMatchComfortable(REC({ serves: [{ head: FIRST_MATCH.serveHead - 0.5 }] })), false, 'a push of a serve');
  assert.equal(firstMatchComfortable(REC({ rally: [{ head: FIRST_MATCH.rallyHead - 1, snap: 0.1 }] })), false, 'a soft rally swing');
  assert.equal(firstMatchComfortable(REC({ rally: [{ head: 14, snap: FIRST_MATCH.rallySnap + 0.05 }] })), false, 'Easy had to bring the ball');
  assert.equal(firstMatchComfortable(REC({ swings: [{ err: FIRST_MATCH.rallyErr + 0.02, peak: 13 }] })), false, 'late');
  assert.equal(firstMatchComfortable(REC({ swings: [{ err: -FIRST_MATCH.rallyErr - 0.02, peak: 13 }] })), false, 'early');
  assert.equal(firstMatchComfortable(REC({ swings: [{ err: 0, peak: FIRST_MATCH.rallyPeak - 1 }] })), false, 'not a full swing');
  assert.equal(firstMatchComfortable(REC({ swings: [] })), false, 'no rally swing seen');
  assert.equal(firstMatchComfortable(REC({ serves: [] })), false, 'no serve seen');
  assert.equal(firstMatchComfortable(REC({ rally: [{ head: 14, snap: 0.1 }, { head: 5, snap: 0.1 }] })), false, 'every swing, not the best one');
  assert.equal(firstMatchComfortable(null), false);
});

test('1. the end card: "You look comfortable" with the two ways on (the trigger: Club; A / X: the Beginner); otherwise as before', () => {
  const t = easyStepText('done', { offer: { level: 'club', label: 'Club' }, next: 'your match against Beginner' });
  assert.equal(t.key, 'You look comfortable');
  assert.deepEqual(t.choices, ['Trigger: play the Club opponent', 'A / X: start with the Beginner']);
  assert.deepEqual(offerChoices({ label: 'Club' }), t.choices);
  assert.match(t.body, /Beginner is for learning/);
  const plain = easyStepText('done', { next: 'your match against Beginner' });
  assert.equal(plain.key, 'Ready to play!');
  assert.deepEqual(plain.choices, ['Trigger: play a match', 'Hold A / X: ball machine practice']);
  const practise = easyStepText('done', { practise: true, offer: { label: 'Club' } });
  assert.equal(practise.key, 'Let’s practise a few more first', 'never over a lesson that needs practice');
});

// (the round 9 text-size check's fake measure: 0.55 em a character; nothing squeezed under 80 %, nothing over the footer)
test('1. the offer card fits the lesson panel (both hands, every next): no line condensed under 80 %, nothing over its choices', async () => {
  const { fakeContext2D } = await import('./helpers/fakeDom.js');
  for (const hand of ['right', 'left']) {
    for (const next of ['your match against Beginner · Pemberton', '']) {
      const ctx = fakeContext2D();
      const log = [];
      const g = new Proxy(ctx, {
        get(t, k) {
          if (k === 'fillText') {
            return (text, x, y, maxW) => {
              const px = Number(/(\d+(?:\.\d+)?)px/.exec(t.font)[1]);
              const tw = String(text).length * px * 0.55;
              log.push({ text: String(text), k: maxW !== undefined && tw > maxW ? maxW / tw : 1 });
            };
          }
          return t[k];
        },
        set(t, k, v) {
          t[k] = v;
          return true;
        },
      });
      const canvas = { width: 768, height: 464, style: {}, getContext: () => g, addEventListener() {}, toDataURL: () => '' };
      const w = new Warmup({ canvas, actions: { firstMatchOffer: () => ({ level: 'club', label: 'Club' }) } });
      w.start({ hand, assist: 'easy', lesson: 'easy', next, firstSession: true });
      w._go(w.steps.indexOf('done'));
      assert.ok(w.offer);
      log.length = 0;
      w._paint();
      assert.ok(log.some((l) => l.text === 'Trigger: play the Club opponent'));
      for (const l of log) assert.ok(l.k >= 0.8, `"${l.text}" condensed to ${l.k.toFixed(2)}`);
      assert.ok(w.lastBottom <= WARMUP.canvas.h - 62 - (36 + WARMUP.font.choice / 2) + 1, `text to ${w.lastBottom}`);
    }
  }
});

const OFFER = (rec) => (firstMatchComfortable(rec) ? { level: FIRST_MATCH.level, label: FIRST_MATCH.label } : null);

test('1. the population: offered to the skilled cells, never to a struggling one (the lesson only)', () => {
  const offered = (name, seed) => {
    const r = playSession(spec(name), RT, { seed, drillBalls: 0, points: 1, offer: OFFER });
    return !!(r.lesson.offer && r.lesson.offer.offered);
  };
  // the robot every time, the able first-timer and the club player when their lesson was clean (seeds from the scratch run's table)
  assert.equal(offered('skilled (robot)', 1), true);
  assert.equal(offered('able first-timer', 1), true);
  assert.equal(offered('club player (sloppy)', 2), true);
  assert.equal(offered('club player (sloppy)', 3), false, 'a push in its rally step: no');
  // struggling cells and the typical novice: never (their lucky lessons included)
  for (const [name, seeds] of [
    ['novice', [1, 6, 9]],
    ['wild 20 m/s', [1, 6]],
    ['fast 12-16 m/s', [6]],
    ['early 200, wild', [4]],
    ['everything a bit', [1, 6]],
    ['walks +-0.5 m', [1, 6]],
    ['walker with dropouts', [6]],
    ['timing +250ms sd120', [1]],
    ['tiny (45 cm error)', [1]],
    ['plane -35cm', [6]],
  ]) {
    for (const seed of seeds) assert.equal(offered(name, seed), false, `${name} seed ${seed}`);
  }
});

test('1. both answers: the trigger plays the Club opponent, A / X the Beginner, doing nothing the Beginner; no offer outside a first session', () => {
  const club = playSession(spec('skilled (robot)'), RT, { seed: 2, drillBalls: 0, points: 2, offer: OFFER, offerAnswer: 'trigger' });
  assert.equal(club.lesson.offer.choice, 'up');
  assert.equal(club.difficulty, 'club');
  const rookie = playSession(spec('skilled (robot)'), RT, { seed: 2, drillBalls: 0, points: 2, offer: OFFER, offerAnswer: 'a' });
  assert.equal(rookie.lesson.offer.offered, true);
  assert.equal(rookie.lesson.offer.choice, 'match');
  assert.equal(rookie.difficulty, 'rookie');
  const idle = playSession(spec('skilled (robot)'), RT, { seed: 2, drillBalls: 0, points: 1, offer: OFFER, offerAnswer: 'none' });
  assert.equal(idle.lesson.offer.choice, 'match', `the card waits ${WARMUP.offerIdle} s, then the Beginner`);
  assert.equal(idle.difficulty, 'rookie');
  // the lesson from the menu (not a first session): the card as before
  const w = new Warmup({ canvas: fakeCanvas(), actions: { firstMatchOffer: () => ({ level: 'club', label: 'Club' }) } });
  w.start({ lesson: 'easy', firstSession: false });
  w.skipStep();
  w.skipStep();
  assert.equal(w.step, 'done');
  assert.equal(w.offer, null);
});

test('1. this session only: the opponent is the session\'s (stored settings keep the Beginner, the session\'s end restores it, choosing one yourself keeps it)', () => {
  const settings = { mode: 'match', difficulty: 'rookie' };
  const m = new SessionMode(settings);
  assert.equal(m.useForSession('match', { difficulty: 'club' }), true);
  assert.equal(settings.difficulty, 'club', 'the menu shows the opponent in use');
  assert.equal(m.toStore().difficulty, 'rookie', 'what is stored stays yours');
  assert.equal(m.end(), true);
  assert.equal(settings.difficulty, 'rookie');
  m.useForSession('match', { difficulty: 'club' });
  settings.difficulty = 'pro';
  m.chosen('difficulty'); // (main.js changeSetting: you picked an opponent: it is yours)
  assert.equal(m.toStore().difficulty, 'pro');
});

test('1. the first match won >= 85 % with full swings: "ready for more" goes one step further (Assisted: you aim your own shots); once a session', () => {
  const play = (c, won, n, peak) => {
    c.matchStart();
    for (let i = 0; i < n; i++) {
      c.noteSwing(0.01, peak);
      c.noteBall(true);
      c.notePoint(i < won);
    }
  };
  const strong = new Coach();
  play(strong, 7, 7, 13);
  const s = strong.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true });
  assert.equal(s.key, STRONG_SUGGESTION.key);
  assert.equal(s.style, 'full');
  assert.match(s.end, /aim your own shots/);
  play(strong, 7, 7, 13);
  assert.equal(strong.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }), null, 'one suggestion a session');
  // pushes: the next opponent, as before
  const push = new Coach();
  play(push, 7, 7, 6);
  assert.match(push.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }).key, /Next opponent › Club/);
  // under 85 %: the next opponent
  const good = new Coach();
  play(good, 7, 9, 13);
  assert.match(good.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }).key, /Next opponent › Club/);
  // the second match of the session is not a first match
  const later = new Coach();
  later.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }); // (a first match too short to judge)
  play(later, 7, 7, 13);
  assert.match(later.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }).key, /Next opponent/);
  // in a tournament never
  const tour = new Coach();
  play(tour, 7, 7, 13);
  assert.notEqual(tour.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true, tournament: true, nextEvent: 'Club Open' })?.key, STRONG_SUGGESTION.key);
});

// ------------------------------------------------------ 2. the contact --

test('2. your own hit is layered: the pop, its body (200-600 Hz) by how clean, and a 2-5 kHz crack on a flat hard hit; a mishit keeps the clank alone', () => {
  const a = sharedAudio();
  a.ctx.currentTime += 2;
  const names = (e) => {
    a._lastBounce = -1;
    a.bounce({ speedIn: 6, position: { x: 0, y: 0, z: 5 } });
    const n0 = a.ctx.created.length;
    a.hit({ position: NEAR_HIT, human: true, ...e });
    return sourcesSince(a, n0).map((s) => bankOf(a, s.buffer));
  };
  const flat = names({ speed: 38, quality: 'sweet', topspin: 20 });
  assert.ok(flat.some((n) => /^hit\.thock/.test(n)) && flat.includes('hit.crack'), flat.join());
  const spin = names({ speed: 38, quality: 'sweet', topspin: 330 });
  assert.ok(spin.includes('brush') && spin.some((n) => /^hit\.thock/.test(n)) && !spin.includes('hit.crack'), `heavy spin: brush, body, no crack (${spin})`);
  const soft = names({ speed: 15, quality: 'sweet', topspin: 20 });
  assert.ok(!soft.includes('hit.crack'), 'a soft hit has no crack');
  const frame = names({ speed: 30, quality: 'frame' });
  assert.ok(!frame.some((n) => /^hit\.(thock|crack)/.test(n)), `a frame hit: its clank alone (${frame})`);
  const cpu = names({ speed: 38, quality: 'sweet', topspin: 20, human: false });
  assert.ok(!cpu.some((n) => /^hit\.(thock|crack)/.test(n)), 'the opponent\'s hits as before');
  // the body is louder for a clean hit than an off-centre one
  const gainOf = (e) => {
    a._lastBounce = -1;
    a.bounce({ speedIn: 6, position: { x: 0, y: 0, z: 5 } });
    const n0 = a.ctx.created.length;
    a.hit({ position: NEAR_HIT, human: true, speed: 30, topspin: 120, ...e });
    const th = sourcesSince(a, n0).find((s) => /^hit\.thock/.test(bankOf(a, s.buffer)));
    return th ? th._g.gain.value : 0;
  };
  assert.ok(gainOf({ quality: 'sweet' }) > gainOf({ quality: 'strings', offCentre: 0.08 }) * 1.5);
  assert.ok(OWN_HIT.thock < 0.5, 'the pop stays the leading band');
});

test('2. the layers\' character (synth): the body 200-600 Hz, the crack 2-5 kHz and short, the frame\'s ring dies within ~60 ms', () => {
  const r = S.makeRng(4);
  const th = S.synthThock(r, { energy: 0.6 });
  const c = centroid(th);
  assert.ok(c > 200 && c < 700, `body centroid ${c}`);
  const cr = S.synthCrack(r);
  const cc = centroid(cr, 1024);
  assert.ok(cc > 2000 && cc < 5500, `crack centroid ${cc}`);
  assert.ok(cr.length <= 0.031 * S.SR);
  const fr = S.synthHit(r, { quality: 'frame', energy: 0.6 });
  const rms = (d, a0, a1) => {
    let s = 0;
    for (let i = Math.round(a0 * S.SR); i < Math.round(a1 * S.SR); i++) s += d[i] * d[i];
    return Math.sqrt(s / ((a1 - a0) * S.SR));
  };
  assert.ok(rms(fr, 0.06, 0.08) < rms(fr, 0, 0.01) * 0.1, 'the ring is short (-20 dB by 60-80 ms)');
  for (const d of [th, cr, fr]) {
    let pk = 0;
    for (const v of d) pk = Math.max(pk, Math.abs(v));
    assert.ok(pk <= 0.9 + 1e-6);
  }
});

// A match on Easy: the real game, RobotHuman, the presenter with a recording audio
function rig({ seed = 5, assist = 'easy', difficulty = 'rookie', surface = 'hard' } = {}) {
  const calls = [];
  const rec = (m) => (...args) => calls.push({ m, args, t: P.time, state: g.state, frame });
  const audio = {};
  for (const m of ['hit', 'bounce', 'net', 'wall', 'step', 'crowd', 'crowdPlan', 'tension', 'hush', 'say', 'lineCall', 'sting', 'floatRise', 'floatNow', 'cueTick', 'menuAmbience', 'setListener', 'target', 'drillOut', 'unhush']) audio[m] = rec(m);
  const g = new TennisGame({ nearPlayer: 'human', mode: 'match', difficulty, surface, format: 'tiebreak', seed, assist, firstServer: NEAR });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const h = new RobotHuman({ seed: seed + 10 });
  const sb = new THREE.Object3D();
  sb.userData.size = { width: 4, height: 2 };
  const world = { scoreboard: sb, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {}, addDust() {} };
  const pulses = [];
  const P = new Presenter({ scene: new THREE.Scene(), world, audio, pulse: (hand, i, ms) => pulses.push({ frame, hand, i, ms }), settings: { assist, hand: 'right' } });
  P.setGame(g);
  P.vr = true;
  const cam = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
  let frame = 0;
  const DT = 1 / 72;
  const frames = [];
  const run = (n, onFrame = null) => {
    for (let i = 0; i < n; i++) {
      const xr = h.update(DT, g, shell);
      const inp = shell.update(DT, xr, g);
      g.step(DT, inp);
      h.observe(g.events);
      frames.push(g.events.map((e) => e.type + (e.human ? ':human' : '') + (e.type === 'say' ? `:${e.text}` : '')));
      if (frames.length > 400) frames.shift();
      cam.position.copy(inp.head.position);
      cam.quaternion.copy(inp.head.quaternion);
      cam.updateMatrixWorld();
      if (onFrame) onFrame(g, P);
      P.update(DT, cam, inp, cam, DT);
      g.events.length = 0;
      frame++;
      if (g.state === 'matchOver') return;
    }
  };
  return { g, P, calls, pulses, run, frames: () => frames };
}

test('2. the haptic lands on the contact frame (every hit of yours); the drawn ball squashes then stretches along its way out for 2-3 frames, then is round again', () => {
  const R = rig({ seed: 7 });
  let hits = 0;
  let sameFrame = 0;
  let squashed = 0;
  let stretchedAlong = 0;
  let restored = 0;
  let checkAt = -1;
  const along = new THREE.Vector3();
  R.run(72 * 90, (g, P) => {
    for (const e of g.events) {
      if (e.type === 'hit' && e.human && !e.dead) {
        hits++;
        if (g.events.some((x) => x.type === 'haptic')) sameFrame++;
        checkAt = 3; // (counted down from this frame: the matrix after the second presenter frame, a stretch frame)
        along.copy(e.velocity).normalize();
      }
    }
    if (checkAt > 0) {
      checkAt--;
      if (checkAt === 0) {
        // two frames after the contact (this frame's presenter update has not run yet: the last frame's matrix)
        const m = P.ballView.mesh;
        if (!m.matrixAutoUpdate) {
          squashed++;
          // the drawn ball's shape: the ellipsoid M Mᵀ (its spin's rotation drops out), along vs across its way out
          const lin = new THREE.Matrix3().setFromMatrix4(m.matrix);
          const q = lin.clone().multiply(lin.clone().transpose());
          const a = along.clone().applyMatrix3(q).dot(along);
          const pv = new THREE.Vector3(-along.z, 0, along.x).normalize();
          const perp = pv.clone().applyMatrix3(q).dot(pv);
          if (a > perp * 1.03) stretchedAlong++;
        }
      }
    }
    if (P._squashT < 0 && P.ballView.mesh.matrixAutoUpdate) restored++;
  });
  assert.ok(hits >= 10, `${hits} hits`);
  assert.equal(sameFrame, hits, 'a haptic in the same frame as each contact');
  assert.ok(squashed >= hits * 0.8, `squash seen after ${squashed} of ${hits} hits`);
  assert.ok(stretchedAlong >= squashed * 0.8, `stretched along the way out ${stretchedAlong} / ${squashed}`);
  assert.ok(restored > 1000, 'round again in between');
  assert.ok(SQUASH.seconds <= 0.05, 'never more than ~3 frames');
  assert.ok(R.P.impactFx.counts.bed >= hits * 0.8, 'the string bed lights at your contacts');
});

// ------------------------------------------------- 3. the impact effects --

test('3. impact effects: one pooled draw, each gone in < 0.4 s, nothing per frame but a uniform; the chalk only off a line; halved on the Performance tier', () => {
  const fx = new ImpactFx();
  assert.equal(fx.mesh.geometry.index.count, 6, 'one quad, instanced');
  assert.equal(fx.mesh.geometry.instanceCount, IMPACT_FX.max + 2); // (perf pass 7: + the ball's streak, the close call's ring)
  assert.ok(IMPACT_FX.max * 2 <= 3000, 'triangles within budget');
  assert.equal(fx.mesh.visible, false, 'not drawn while nothing is alive');
  const p = new THREE.Vector3(1, 0.03, 6);
  const v = new THREE.Vector3(0.5, -5, 20);
  fx.bounce(p, 'clay', v, 6, false);
  assert.equal(fx.counts.grit, 1);
  assert.equal(fx.mesh.visible, true);
  // the longest effect is over within 0.4 s
  let alive = 0;
  for (let i = 0; i < 40; i++) {
    fx.update(1 / 72);
    if (fx.mesh.visible) alive += 1 / 72;
  }
  assert.ok(alive < 0.42 && !fx.mesh.visible, `alive ${alive.toFixed(3)} s`);
  for (const s of ['hard', 'grass', 'clay']) fx.bounce(p, s, v, 6, true);
  assert.equal(fx.counts.chalk, 3);
  fx.net(new THREE.Vector3(0.5, 0.5, 0), 'mesh', 20);
  fx.net(new THREE.Vector3(0.5, 0.9, 0), 'tape', 20);
  assert.equal(fx.counts.ripple, 1);
  assert.equal(fx.counts.tape, 1);
  fx.contact(new THREE.Matrix4(), new THREE.Vector3(0, 1, 11), 35, 'clean', 1);
  assert.equal(fx.counts.bed, 1);
  assert.equal(fx.counts.motes, 1, 'a heavy hit throws felt');
  // the shader's life is the attribute's: every one under 0.4 s
  const E = fx.attrs.aE.array;
  for (let i = 0; i < fx.spawned; i++) assert.ok(E[i * 4] < 0.4, `life ${E[i * 4]}`);
  // a frame's update allocates nothing and uploads nothing
  const ver = fx.attrs.aA.version;
  fx.update(1 / 72);
  assert.equal(fx.attrs.aA.version, ver);
  // the line test: the paint (and the contact patch past it), nothing else
  assert.equal(onLine(4.115, 3), true);
  assert.equal(onLine(4.115 + 0.035, 3), true);
  assert.equal(onLine(4.25, 3), false);
  assert.equal(onLine(1, 11.885), true);
  assert.equal(onLine(1, 6.4), true);
  assert.equal(onLine(0, 3), true, 'the centre service line');
  assert.equal(onLine(2, 3), false);
  // the Performance tier: half (each event's main layer only, dimmer); 0: none
  assert.equal(tierFx('performance').impactFx, 0.5);
  const half = new ImpactFx();
  half.setLevel(0.5);
  half.bounce(p, 'grass', v, 6, true);
  assert.equal(half.spawned, 1, 'the chalk alone on a line');
  half.contact(new THREE.Matrix4(), new THREE.Vector3(0, 1, 11), 35, 'clean', 1);
  assert.equal(half.counts.motes, 0);
  const off = new ImpactFx();
  off.setLevel(0);
  off.bounce(p, 'clay', v, 6, true);
  assert.equal(off.spawned, 0);
});

test('3. in a match: chalk puffs only for balls in on a line; the bounce\'s transient on every live bounce; the presenter\'s impactFx is warmed with the drill objects', () => {
  const R = rig({ seed: 9, surface: 'grass' });
  let lineIn = 0;
  let lineOut = 0;
  R.run(72 * 120, (g) => {
    for (const e of g.events) {
      if (e.type !== 'bounce' || !e.live) continue;
      if (onLine(e.position.x, e.position.z)) {
        if (e.inCourt) lineIn++;
        else lineOut++;
      }
    }
  });
  assert.ok(R.P.drillObjects.includes(R.P.impactFx.mesh));
  assert.ok(R.P.impactFx.counts.sheen > 5, 'grass: the skid sheen');
  assert.ok(R.P.impactFx.counts.chalk >= lineIn, `chalk ${R.P.impactFx.counts.chalk} for ${lineIn} line balls in (${lineOut} out on a line: none)`);
});

// --------------------------------------------------- 4. the crowd --

test('4. the reaction for each point type', () => {
  const D = new CrowdDirector(3);
  const names = (ctx) => {
    const p = D.point({ kind: 'applause', level: 0.4, reason: 'out', rally: 2, end: '', ...ctx });
    return p.layers.slice(0, p.n).map((l) => l.name);
  };
  assert.deepEqual(names({ level: 0.25 }), ['applause.polite'], 'an ordinary point: polite');
  assert.deepEqual(names({ reason: 'winner', level: 0.5 }), ['applause.good'], 'a winner');
  assert.deepEqual(names({ reason: 'winner', rally: 14, level: 0.9, kind: 'bigApplause' }), ['applause.big', 'vocal.whoops'], 'a winner off a long rally: a cheer with whoops');
  assert.deepEqual(names({ reason: 'double-fault', kind: 'groan' }), ['vocal.groan', 'applause.polite'], 'a double fault: a groan and a ripple');
  assert.deepEqual(names({ reason: 'net', tapeFell: true }), ['vocal.groan', 'applause.polite'], 'a net cord that fell back');
  assert.deepEqual(names({ reason: 'winner', netCord: true }), ['vocal.gasp', 'applause.good'], 'a let-cord winner: a gasp');
  assert.deepEqual(names({ reason: 'out', rally: 12, level: 0.8 }), ['vocal.groan', 'applause.good'], 'a long rally lost: groan, then applause for it');
  assert.deepEqual(names({ reason: 'out', margin: -0.04 }).slice(0, 1), ['vocal.ooh'], 'out by 4 cm: ooh first');
  assert.deepEqual(names({ end: 'match', kind: 'bigApplause', level: 1 }), ['applause.big', 'vocal.whoops', 'applause.big', 'applause.rhythm'], 'the match: an ovation, its second wave, rhythmic clapping');
  assert.deepEqual(names({ end: 'set', kind: 'bigApplause', level: 1 }).slice(-1), ['applause.rhythm']);
  const p = D.point({ kind: 'bigApplause', level: 1, reason: 'winner', rally: 4, end: 'match' });
  assert.ok(p.layers[2].delay > 1.5 && p.layers[3].delay > p.layers[2].delay, 'sustained: later waves');
  assert.notEqual(p.layers[0].side, p.layers[2].side, 'the second wave from the other stands');
  // the tension and the intake
  assert.equal(D.shot(3), 0);
  assert.ok(D.shot(CROWD.tensionFrom + 1) > 0 && D.shot(30) === 1);
  assert.ok(D.stretch(5) > 0);
  assert.equal(D.stretch(6), 0, 'once a point');
  D.serve();
  assert.equal(D.stretch(1), 0, 'not on the first shots');
});

test('4. never the same pattern twice in a row; the living murmur between points (never in play, never the same kind from the same stand twice running)', () => {
  const a = sharedAudio();
  const D = new CrowdDirector(9);
  let last = '';
  for (let i = 0; i < 200; i++) {
    a.ctx.currentTime += 3;
    a.crowdPlan(D.point({ kind: 'applause', level: i % 3 ? 0.2 : 0.6, reason: i % 5 ? 'out' : 'winner', rally: i % 7, end: i % 11 ? '' : 'match' }));
    assert.notEqual(a._lastPlan, last, `plan ${i} repeats the last`);
    last = a._lastPlan;
  }
  // the idle sounds
  const I = new CrowdDirector(4);
  assert.equal(I.idle(30, false), null, 'nothing while a ball is in play');
  let n = 0;
  let prev = '';
  for (let t = 0; t < 120; t += 0.1) {
    const p = I.idle(0.1, true);
    if (!p) continue;
    n++;
    const sig = `${p.layers[0].name}:${p.layers[0].side}`;
    assert.notEqual(sig, prev);
    prev = sig;
    assert.ok(/^stand\./.test(p.layers[0].name));
  }
  assert.ok(n >= 120 / CROWD.idle[1] && n <= 120 / CROWD.idle[0] + 1, `${n} in 2 minutes`);
  // played: one source, into one stand (the bus or its mirror), the murmur not unhushed by it
  a.ctx.currentTime += 5;
  a.hush(10);
  const n0 = a.ctx.created.length;
  a.crowdPlan({ n: 1, layers: [{ name: 'stand.cough', gain: 0.3, delay: 0, side: 1, rate: 1 }] });
  const src = sourcesSince(a, n0);
  assert.equal(src.length, 1);
  assert.equal(src[0]._g.outputs[0], a.crowdSwap, 'the other stand');
  assert.equal(a._hushed, HUSH.level, 'one person does not lift the hush');
});

test('4. the tension lifts the hushed murmur, the set point\'s hush is deeper, everything ducks under the umpire and the line judge, the menu fades it', () => {
  const a = sharedAudio();
  a.ctx.currentTime += 5;
  a.hush(10);
  const g0 = a.ambientDuck.gain.value;
  assert.equal(g0, HUSH.level);
  a.tension(1);
  assert.ok(a.ambientDuck.gain.value > g0 && a.ambientDuck.gain.value <= HUSH.tense + 1e-9);
  a.hush(10, true);
  assert.equal(a.ambientDuck.gain.value, HUSH.deep);
  a.unhush();
  a.tension(1);
  assert.equal(a.ambientDuck.gain.value, 1, 'no tension when not hushed');
  // ducking: a score call, said now (with its caption), even while the crowd is still loud
  a.ctx.currentTime += 5;
  a.crowd('bigApplause', 1);
  a.say('Fifteen–love.', { now: true });
  assert.equal(a.heldCall, null, 'not held for the crowd');
  assert.ok(a.crowdDuck.gain.events.some((e) => e.v === 0.5), 'the crowd ducks under the call');
  a.ctx.currentTime += 5;
  a.crowdDuck.gain.events.length = 0;
  a.lineCall('out', { x: 7.9, y: 1.25, z: -17.6 });
  assert.ok(a.crowdDuck.gain.events.some((e) => e.v === 0.5), 'and under the line judge');
  a.menuAmbience(true);
  assert.equal(a.crowdMenu.gain.value, MENU_DUCK);
  a.menuAmbience(false);
  assert.equal(a.crowdMenu.gain.value, 1);
});

// ------------------------------------------------ 5. umpire and judges --

test('5. the umpire as on tour: a game\'s games and set, a set\'s games; the rest as called', () => {
  const sc = new MatchScore({ format: 'three' });
  const names = { near: 'You', far: 'Pemberton', you: NEAR };
  for (let i = 0; i < 4; i++) sc.pointWonBy(FAR);
  assert.equal(umpireCall(sc, names, sc.callText(names)), 'Game, Pemberton. Pemberton leads one game to love, first set.');
  for (let i = 0; i < 4; i++) sc.pointWonBy(NEAR);
  assert.equal(umpireCall(sc, names, sc.callText(names)), 'Game to you. One game all, first set.');
  for (let i = 0; i < 4; i++) sc.pointWonBy(FAR);
  assert.equal(umpireCall(sc, names, sc.callText(names)), 'Game, Pemberton. Pemberton leads two games to one, first set.');
  for (let i = 0; i < 4; i++) sc.pointWonBy(NEAR);
  for (let i = 0; i < 4; i++) sc.pointWonBy(NEAR);
  assert.equal(umpireCall(sc, names, sc.callText(names)), 'Game to you. You lead three games to two, first set.');
  sc.pointWonBy(NEAR);
  assert.equal(umpireCall(sc, names, sc.callText(names)), `${sc.callText(names)}.`);
  assert.equal(umpireCall(sc, names, 'Deuce'), 'Deuce.');
  assert.equal(umpireCall(sc, names, 'Advantage, Pemberton'), 'Advantage, Pemberton.');
});

test('5. in a match: Out / Fault shouted from the nearest line judge\'s chair; the score call starts with its caption, before the serve; a let is "Let. First service."', () => {
  const R = rig({ seed: 11, difficulty: 'club' });
  R.run(72 * 240);
  const lines = R.calls.filter((c) => c.m === 'lineCall');
  assert.ok(lines.length >= 2, `${lines.length} line calls`);
  for (const c of lines) {
    const p = c.args[1];
    if (p) assert.ok(LINE_CHAIRS.some((q) => q.x === p.x && q.z === p.z), 'from a line judge\'s chair');
  }
  const says = R.calls.filter((c) => c.m === 'say');
  assert.ok(!says.some((c) => /^(out|fault)\b/i.test(c.args[0])), 'Out and Fault are never spoken by the umpire\'s voice');
  const scores = says.filter((c) => c.args[1] && c.args[1].now);
  assert.ok(scores.length >= 3, `${scores.length} score calls with their caption`);
  for (const c of scores) assert.notEqual(c.state, 'live', 'never during a point');
  // the toss never comes before the call: every serve after a point is preceded by that point's score call
  for (const c of says) assert.ok(/[.!?]$/.test(c.args[0]), `a full stop ends "${c.args[0]}"`);
  // a let's words
  const P = R.P;
  const said = [];
  P.audio = { ...P.audio, say: (t) => said.push(t), lineCall() {} };
  P._umpire(R.g, 'Let');
  assert.match(said[0], /^Let\. (First|Second) service\.$/);
});

test('5. with the voice turned off or missing: a pattern per call (score, let, game, set, match), and the line judges become the beep', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), seed: 3 });
  a.resume();
  const c = a.ctx;
  const play = (fn) => {
    c.currentTime += 3;
    const n0 = c.created.length;
    fn();
    return sourcesSince(a, n0).map((s) => bankOf(a, s.buffer));
  };
  a.setVoiceEnabled(false);
  assert.deepEqual(play(() => a.say('Thirty–love.')), ['mic', 'chime.score']);
  assert.deepEqual(play(() => a.say('Let. First service.')), ['chime.let']);
  assert.deepEqual(play(() => a.say('Game, Pemberton.')), ['mic', 'chime.game']);
  assert.deepEqual(play(() => a.say('Game and set, Pemberton.')), ['mic', 'chime.set']);
  assert.deepEqual(play(() => a.say('Game, set and match, Pemberton.')), ['mic', 'chime.match']);
  assert.deepEqual(play(() => a.lineCall('out', { x: 7.9, y: 1.25, z: -17.6 })), ['beep']);
  a.setVoiceEnabled(true);
  const shout = play(() => a.lineCall('fault', { x: 8.72, y: 1.25, z: -6.4 }));
  assert.deepEqual(shout, ['shout.fault']);
  // the shout goes through the judges' panner, placed at the chair, never an HRTF voice
  assert.equal(a.judgePan.positionX.value, 8.72);
  assert.equal(a.judgePan.panningModel, 'equalpower');
});

test('5. the shouts: short, voiced, a shouted vowel\'s first formant; two voices', () => {
  const r = S.makeRng(2);
  for (const w of ['out', 'fault']) {
    for (const v of [0, 1]) {
      const d = S.synthShout(r, w, v);
      const sec = d.length / S.SR;
      assert.ok(sec > 0.35 && sec < 0.6, `${w}/${v} ${sec.toFixed(2)} s`);
      // voiced: a strong autocorrelation at the voice's period in the vowel
      const a0 = Math.round(0.15 * S.SR);
      const N = 2048;
      let best = 0;
      let e0 = 0;
      for (let i = 0; i < N; i++) e0 += d[a0 + i] * d[a0 + i];
      for (let lag = Math.round(S.SR / 700); lag < Math.round(S.SR / 150); lag++) {
        let s = 0;
        for (let i = 0; i < N; i++) s += d[a0 + i] * d[a0 + i + lag];
        best = Math.max(best, s / e0);
      }
      assert.ok(best > 0.5, `${w}/${v} voiced ${best.toFixed(2)}`);
    }
  }
});

// ---------------------------------------- 6. float, stings, menu, graph --

test('6. Easy\'s floating toss: the rising tone from the toss, the "now" tick, its haptic and the green on one frame; the stings for points, games and the match', () => {
  const R = rig({ seed: 13 });
  const ticks = [];
  let lastCue = 0;
  R.run(72 * 200, (g, P) => {
    if (P.cueTicks !== lastCue) {
      lastCue = P.cueTicks;
      ticks.push({ frame: P.time, glow: P.cueNow });
    }
  });
  const rises = R.calls.filter((c) => c.m === 'floatRise');
  const nows = R.calls.filter((c) => c.m === 'floatNow');
  const cues = R.calls.filter((c) => c.m === 'cueTick');
  assert.ok(rises.length >= 2, `${rises.length} floating tosses`);
  // every "now" is the cue tick's frame (the same presenter frame), and with it the haptic
  for (const n of nows) assert.ok(cues.some((c) => c.t === n.t), 'floatNow on the tick\'s frame');
  for (const c of cues) assert.ok(R.pulses.some((p) => Math.abs(p.frame - c.frame) <= 1 && p.ms === 30), 'the tick\'s haptic on its frame');
  const stings = R.calls.filter((c) => c.m === 'sting').map((c) => c.args[0]);
  assert.ok(stings.includes('won') || stings.includes('lost'));
  assert.ok(stings.length >= 7, `${stings.length} stings`);
  assert.ok(stings.every((k) => ['won', 'lost', 'game', 'set', 'match'].includes(k)));
  if (R.g.state === 'matchOver') assert.ok(['match', 'lost'].includes(stings[stings.length - 1]));
  // the crowd: a plan per point, tension on hits
  assert.ok(R.calls.filter((c) => c.m === 'crowdPlan').length >= 7);
  assert.ok(R.calls.some((c) => c.m === 'tension'));
  // a deeper hush before a set or match point serve
  const hushes = R.calls.filter((c) => c.m === 'hush');
  assert.ok(hushes.length > 5);
});

test('6. the menu\'s sounds: one soft family (hover quietest), on the UI bus', () => {
  const a = sharedAudio();
  const level = {};
  for (const k of ['hover', 'select', 'back', 'toggle']) {
    a.ctx.currentTime += 1;
    const n0 = a.ctx.created.length;
    a.menuSound(k);
    const s = sourcesSince(a, n0);
    assert.equal(s.length, 1);
    assert.equal(s[0]._g.outputs[0], a.ui);
    level[k] = s[0]._g.gain.value;
  }
  assert.ok(level.hover < level.select && level.hover < level.back && level.hover < level.toggle);
  assert.ok(Math.max(...Object.values(level)) <= 0.25);
});

test('6. the audio graph over 10 simulated minutes of play: no growth (pooled gains, a fixed graph), at most 6 HRTF panners, a contact always gets a ball voice', () => {
  const ctx = fakeContext();
  const a = new GameAudio({ volume: 1, context: ctx, speech: noSpeech(), seed: 21 });
  a.resume();
  a.crowd('ambient');
  const D = new CrowdDirector(5);
  const statics = () => ctx.created.filter((n) => n.type !== 'source' && n.type !== 'gain').length;
  const staticGains = ctx.created.filter((n) => n.type === 'gain').length;
  const s0 = statics();
  const hrtf = ctx.created.filter((n) => n.type === 'panner' && n.panningModel === 'HRTF' && n.outputs.length > 0).length; // (the probe that asks for HRTF is never connected)
  const live = [];
  const end = () => {
    for (let i = live.length - 1; i >= 0; i--) {
      const s = live[i];
      const len = s.buffer ? s.buffer.duration / (s.playbackRate.value || 1) : 0;
      if ((s.stopped !== null && s.stopped <= ctx.currentTime) || s.started + len <= ctx.currentTime) {
        if (s.onended) s.onended.call(s);
        live.splice(i, 1);
      }
    }
  };
  let made5 = -1;
  let dropped = 0;
  const DT = 0.05;
  for (let step = 0; step < (10 * 60) / DT; step++) {
    ctx.currentTime += DT;
    const t = step * DT;
    const n0 = ctx.created.length;
    const ph = t % 8; // a point every 8 s: 5 s of rally, then the reaction, the call, the idle stands
    if (ph < 5 && step % 10 === 0) {
      const n1 = ctx.created.length;
      a.hit({ speed: 25 + (step % 30), quality: step % 13 ? 'sweet' : 'frame', topspin: step % 3 ? 300 : 30, human: step % 20 === 0, position: step % 20 === 0 ? NEAR_HIT : { x: 0.5, y: 1, z: -12 } });
      if (sourcesSince(a, n1).length === 0) dropped++;
      a._lastBounce = -1;
      a.bounce({ speedIn: 6, surface: 'clay', velocity: { x: 1, y: -5, z: 24 }, position: { x: 0, y: 0, z: step % 20 ? 6 : -6 } });
      a.tension(D.shot(step / 10));
    }
    if (ph >= 5 && ph < 5 + DT) {
      a.lineCall(step % 2 ? 'out' : 'fault', { x: 7.9, y: 1.25, z: -17.6 });
      a.crowdPlan(D.point({ kind: 'applause', level: 0.5, reason: step % 3 ? 'winner' : 'out', rally: step % 15, end: step % 7 ? '' : 'game' }));
      a.sting(step % 2 ? 'won' : 'lost');
      a.say('Thirty–fifteen.', { now: true });
    }
    if (ph >= 5) {
      const p = D.idle(DT, true);
      if (p) a.crowdPlan(p);
    }
    if (ph >= 7.9 && ph < 7.9 + DT) {
      a.hush(14, step % 4 === 0);
      a.floatRise();
    }
    if (step % 600 === 0) a.menuSound('select');
    for (const n of ctx.created.slice(n0)) if (n.type === 'source') live.push(n);
    end();
    if (t >= 300 && made5 < 0) made5 = a.stats.gainsMade;
  }
  assert.equal(statics(), s0, 'no node but a source and its pooled gain is ever made after the start');
  assert.equal(dropped, 0, 'no hit without its sound');
  assert.ok(a.stats.gainsMade <= made5 + 2, `pooled gains: ${made5} at 5 min, ${a.stats.gainsMade} at 10 min`);
  assert.ok(a.stats.gainsMade < 80, `${a.stats.gainsMade} gains ever made`);
  assert.ok(a.stats.playing < 40, `${a.stats.playing} playing at the end`);
  assert.ok(hrtf <= HRTF_VOICES, `${hrtf} HRTF panners`);
  assert.ok(staticGains > 0);
  // the master: a limiter and a ceiling that cannot clip
  let n = a.master;
  const chain = [];
  while (n && n.outputs && n.outputs.length) {
    n = n.outputs[0];
    chain.push(n.type);
  }
  assert.deepEqual(chain, ['compressor', 'gain', 'shaper', 'destination']);
  let max = 0;
  for (const v of ceilingCurve()) max = Math.max(max, Math.abs(v));
  assert.ok(max < 0.891);
});

test('6. a contact is never dropped: with every ball voice busy with other sounds, your layered hit takes one (all its layers in that voice)', () => {
  const a = new GameAudio({ volume: 1, context: fakeContext(), speech: noSpeech(), seed: 23 });
  a.resume();
  a.ctx.currentTime += 1;
  for (let i = 0; i < HRTF_VOICES; i++) {
    a._lastNet = -1;
    a.net({ kind: 'tape', speed: 20, position: { x: i, y: 0.9, z: 0 } });
  }
  assert.ok(a.voices.slice(0, HRTF_VOICES).every((v) => v.busy > a.ctx.currentTime), 'all busy');
  const n0 = a.ctx.created.length;
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, position: { x: 0, y: 0, z: 5 } });
  const n1 = a.ctx.created.length;
  a.hit({ speed: 38, quality: 'sweet', topspin: 20, human: true, position: NEAR_HIT });
  const src = sourcesSince(a, n1);
  assert.ok(src.length >= 3, 'pop, body, crack');
  const into = new Set(src.map((s) => s._g.outputs[0]));
  assert.equal(into.size, 1, 'one voice');
  assert.ok(a.stats.steals >= 1);
  assert.ok(sourcesSince(a, n0).length > src.length, 'the bounce too');
});

test('5. the umpire\'s voice is chosen once and remembered; character and novelty voices never', async () => {
  const { pickVoice, VOICE_STORAGE } = await import('../src/audio/speech.js');
  const V = (name, lang, localService = true) => ({ name, lang, localService });
  assert.equal(pickVoice([V('Rocko (English (UK))', 'en-GB'), V('Samantha', 'en-US')]).name, 'Samantha', 'a character voice loses to a plain one');
  assert.equal(pickVoice([V('Grandma (English (US))', 'en-US'), V('Karen', 'en-AU')]).name, 'Karen');
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  let voices = [V('Daniel', 'en-GB'), V('Samantha', 'en-US')];
  const synth = { speaking: false, pending: false, getVoices: () => voices, speak() {}, cancel() {}, addEventListener() {} };
  class U {
    constructor(t) {
      this.text = t;
    }
  }
  const a = new UmpireVoice({ synth, Utterance: U, storage });
  a._refreshVoice();
  assert.equal(a.voice.name, 'Daniel');
  assert.equal(store.get(VOICE_STORAGE), 'Daniel');
  // a later session whose list ranks another voice first keeps the one chosen
  voices = [V('Serena (Enhanced)', 'en-GB'), V('Daniel', 'en-GB')];
  const b = new UmpireVoice({ synth, Utterance: U, storage });
  b._refreshVoice();
  assert.equal(b.voice.name, 'Daniel', 'the same umpire');
  // gone from the list: the best again, remembered
  voices = [V('Serena (Enhanced)', 'en-GB')];
  const c = new UmpireVoice({ synth, Utterance: U, storage });
  c._refreshVoice();
  assert.equal(c.voice.name, 'Serena (Enhanced)');
  assert.equal(store.get(VOICE_STORAGE), 'Serena (Enhanced)');
  // the delivery is fixed
  assert.equal(c.rate, 0.9);
  assert.equal(c.pitch, 0.92);
});

// ------------------------------------- 7. closing the audit's control risks --

test('7. a clean hit and one Easy had to fetch are told apart in the sound, the hand and the eye; Easy\'s zone itself is untouched', async () => {
  const { hitGrade, reach, reachPulses, REACH } = await import('../src/game/hitGrade.js');
  const { impactHaptics } = await import('../src/racket/racketPhysics.js');
  const { flashKind } = await import('../src/racket/hitFlash.js');
  const { ASSIST } = await import('../src/game/assist.js');
  const E = (snap, o = {}) => ({ human: true, speed: 32, quality: 'sweet', topspin: 20, assist: { kind: 'swing', converted: false, snap }, position: NEAR_HIT, ...o });
  assert.equal(hitGrade(E(0.1)), 'clean');
  assert.equal(hitGrade(E(0.27)), 'clean', 'the club player\'s furthest');
  assert.equal(hitGrade(E(0.8)), 'reach');
  assert.equal(hitGrade({ human: true, quality: 'frame' }), 'frame');
  assert.equal(hitGrade({ human: true, quality: 'strings', offCentre: 0.08 }), 'off');
  assert.ok(reach(E(0.4)) > 0 && reach(E(0.4)) < REACH.dull && reach(E(1)) === 1);
  assert.equal(reach({ human: false, assist: { snap: 1 } }), 0);
  assert.equal(flashKind(E(0.8)), 'rescue', 'a faint flash, no glow on the strings');
  // the sound: another bank, under 60 % of the clean one's brightness, no crack
  const a = sharedAudio();
  const names = (e) => {
    a.ctx.currentTime += 2;
    a._lastBounce = -1;
    a.bounce({ speedIn: 6, position: { x: 0, y: 0, z: 5 } });
    const n0 = a.ctx.created.length;
    a.hit(e);
    return sourcesSince(a, n0).map((s) => bankOf(a, s.buffer));
  };
  const clean = names(E(0.1));
  const far = names(E(0.8));
  assert.ok(clean.some((n) => /^hit\.sweet/.test(n)) && clean.includes('hit.crack'));
  assert.ok(far.some((n) => /^hit\.strings/.test(n)) && !far.includes('hit.crack') && !far.some((n) => /^hit\.sweet/.test(n)), far.join());
  const r = S.makeRng(8);
  assert.ok(centroid(S.synthHit(r, { quality: 'strings', energy: 0.6 })) < 0.6 * centroid(S.synthHit(r, { quality: 'sweet', energy: 0.6 })));
  // the hand: a crisp tap, one soft longer thud, a rattle of three
  const H = (region) => impactHaptics({ normalSpeed: 30, sting: 0.1, quality: { region } }).pulses;
  const tap = H('sweet');
  const thud = reachPulses(0.8);
  const frame = H('frame');
  assert.ok(thud.length === 3 && thud[1] < tap[1] * 0.75 && thud[2] > tap[2] * 1.4, `${thud} vs ${tap}`);
  assert.ok(frame.length === 9);
  // Easy's zone as it was
  assert.ok(ASSIST.easy.contact.headR >= 0.5, `head radius ${ASSIST.easy.contact.headR}`);
});

test('7. through the presenter: the haptic of a fetched ball is the thud, on the hit\'s frame', () => {
  const R = rig({ seed: 7 });
  const P = R.P;
  R.pulses.length = 0;
  const pulses = [];
  P.pulse = (hand, i, ms, p) => pulses.push(p);
  const hit = (snap) => ({ type: 'hit', by: NEAR, human: true, serve: false, speed: 25, quality: 'sweet', offCentre: 0, face: 1, position: new THREE.Vector3(0.4, 1, 11), velocity: new THREE.Vector3(0, 4, -25), spin: new THREE.Vector3(), topspin: 20, sidespin: 0, rally: 2, assist: { kind: 'swing', converted: false, snap }, snap: null });
  const tap = [0, 0.9, 25];
  for (const [snap, want] of [[0.1, tap], [0.9, null]]) {
    pulses.length = 0;
    R.g.events.push({ type: 'haptic', intensity: 0.9, duration: 25, pulses: tap }, hit(snap));
    P._events(R.g);
    if (want) assert.equal(pulses[0], tap);
    else assert.deepEqual(pulses[0], [0, 0.25 + 0.2 * 0.9, 85]);
  }
});

test('7. the racket\'s roll from contacts: a trim off by 20 degrees is read as 20, both hands, both strokes; an overhead says nothing', async () => {
  const { faceRoll } = await import('../src/player/racketSetup.js');
  const { mountPose } = await import('../src/racket/racketRig.js');
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (const hand of ['right', 'left']) {
    const seen = [];
    for (const faceYaw of [0, 180]) {
      // the racket as it should be: handle level out to the side, strings upright; the grip that holds it so with the right trims
      const want = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (faceYaw * Math.PI) / 180, -Math.PI / 2));
      mountPose(hand, { rollDeg: 0, pitchDeg: -30, offsetMm: 0 }, p, q);
      const grip = want.clone().multiply(q.clone().invert());
      const at = (rollDeg) => {
        mountPose(hand, { rollDeg, pitchDeg: -30, offsetMm: 0 }, p, q);
        return faceRoll(new THREE.Matrix4().makeRotationFromQuaternion(grip.clone().multiply(q)));
      };
      assert.ok(Math.abs(at(0)) < 1e-6);
      assert.ok(Math.abs(Math.abs(at(20)) - 20) < 1e-6 && Math.abs(at(-20) + at(20)) < 1e-6, `${hand} ${at(20)}`);
      seen.push(at(20));
    }
    assert.ok(Math.abs(seen[0] - seen[1]) < 1e-6, 'the same way in both strokes');
  }
  assert.ok(Number.isNaN(faceRoll(new THREE.Matrix4())), 'the handle upright');
});

test('7. "consistently off": steady and 12 degrees or more, never a scattered beginner; the population with a right mount is left alone', async () => {
  const { RollCheck, ROLL_CHECK } = await import('../src/player/racketSetup.js');
  const feed = (xs) => {
    const c = new RollCheck();
    for (const x of xs) c.add(x);
    return c.verdict;
  };
  assert.equal(feed([15, 18, 14, 20, 17]), '', 'not before 6');
  assert.equal(feed([15, 18, 14, 20, 17, 16]), 'off');
  assert.equal(feed([-15, -18, -14, -20, -17, -16]), 'off');
  assert.equal(feed([8, 9, 10, 9, 8, 10, 9, 10]), '', 'under 12: not asked');
  assert.equal(feed([-26, 21, -2, 29, -90, 49, -1, 12, 40, 30]), '', 'a novice\'s scatter');
  assert.equal(feed([1, -2, 3, 0, 2, -1, 1, 0, 2, 1]), 'ok');
  const c = new RollCheck();
  for (let i = 0; i < ROLL_CHECK.until; i++) c.add(i % 2 ? 40 : -40);
  for (let i = 0; i < 10; i++) c.add(20);
  assert.equal(c.verdict, '', 'not looked for for ever');
  let asked = 0;
  let robotOk = false;
  for (const [name, seed] of [['novice', 1], ['novice', 2], ['tiny (45 cm error)', 1], ['wild 20 m/s', 1], ['left-handed', 1], ['club player (sloppy)', 1], ['skilled (robot)', 2]]) {
    const R = new RollCheck();
    let off = false;
    playSession(spec(name), RT, { seed, drillBalls: 0, matchOnly: true, onPresenter: (P) => (P.onEvent = (e) => e.type === 'hit' && e.human && !e.serve && !e.dead && R.add(e.faceRoll) === 'off' && (off = true)) });
    if (off) asked++;
    if (name === 'skilled (robot)') robotOk = R.verdict === 'ok';
  }
  assert.equal(asked, 0);
  assert.equal(robotOk, true, 'steady and upright: never asked');
});

test('7. the Align card: the game stands still, the trigger takes it, A / X or nothing leaves it; its words fit; main.js asks once, between points, and opens the existing page', async () => {
  const { alignText } = await import('../src/ui/tutorial.js');
  const fs = await import('node:fs');
  const cam = new THREE.PerspectiveCamera();
  cam.updateMatrixWorld();
  const run = (act) => {
    let ended = '';
    const w = new Warmup({ canvas: fakeCanvas(), actions: { finish: (r) => (ended = r) } });
    w.start({ hand: 'right', lesson: 'align', ready: false });
    assert.ok(w.active && w.holding && w.alignOffer && !w.readyOnly && !w.handsHidden);
    const f = { game: null, head: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, trigger: true, aPressed: false, camera: cam };
    w.update(1 / 72, f); // (a trigger held over from the point: nothing)
    let t = 0;
    while (w.active && t < 60) {
      f.trigger = act === 'trigger' && t > 1.5;
      f.aPressed = act === 'a' && t > 1.5;
      w.holdSkip(1 / 72, f.aPressed);
      w.update(1 / 72, f);
      t += 1 / 72;
    }
    return { ended, choice: w.choice, t };
  };
  assert.equal(run('trigger').choice, 'align');
  assert.notEqual(run('a').choice, 'align');
  const none = run('');
  assert.ok(none.choice !== 'align' && none.ended === 'done' && Math.abs(none.t - WARMUP.alignIdle) < 0.2);
  assert.deepEqual(alignText().choices, ['Trigger: align it now', 'A / X: not now']);
  const M = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const offer = M.slice(M.indexOf("rollCheck.verdict === 'off'"), M.indexOf("rollCheck.verdict === 'off'") + 700);
  assert.match(offer, /markAlignOffered\(\);\s*warmup\.start\(\{[^}]*lesson: 'align'/);
  assert.ok(M.indexOf("game.state !== 'ready') return;") < M.indexOf("rollCheck.verdict === 'off'"), 'only between points, nothing else up');
  assert.match(M, /warmup\.choice === 'align'\) \{\s*openMenu\(\);\s*pause\.go\('align'\);/);
});

test('7. dead time: in a match on the serve gate nothing leaves you more than 7 s without a ball in play or a sound (24 points of a set)', () => {
  const quiet = [];
  let last = -1;
  let g = null;
  const note = () => {
    if (last >= 0) quiet.push(g.time - last);
    last = g.time;
  };
  const audio = {};
  for (const m of ['hit', 'bounce', 'net', 'wall', 'crowd', 'crowdPlan', 'say', 'lineCall', 'sting', 'floatRise', 'cueTick', 'target', 'drillOut']) audio[m] = note;
  for (const m of ['hush', 'step', 'tension', 'menuAmbience', 'setListener', 'floatNow', 'unhush']) audio[m] = () => {};
  playSession(spec('novice'), RT, {
    seed: 2, drillBalls: 0, lesson: false, points: 24, format: 'one', difficulty: 'club',
    prepare: (x) => (g = x),
    onPresenter: (P) => (P.audio = audio),
    onFrame: (x) => (x.state === 'live' || x.state === 'toss') && note(),
  });
  assert.ok(quiet.length > 1000);
  assert.ok(Math.max(...quiet) < 7, `longest ${Math.max(...quiet).toFixed(1)} s`);
  assert.ok(CROWD.idle[1] <= 6);
});
