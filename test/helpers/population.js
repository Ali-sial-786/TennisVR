// The playability population (round 9, docs/dev/reports/playability.md):
// a broad set of imperfect scripted players, each through a brand-new
// player's first session on the default settings (Easy, the coach on,
// Auto-move's blink, a tiebreak against the Beginner): the ready step, the
// Easy lesson (serve, rally), the first match, then the ball machine's slow
// forehands. Headless (the presenter runs on the fake DOM: the swing-now
// cue a cue-follower swings on is the presenter's own), seeded, reproducible.
//
// PopHuman is the round-5 NoviceHuman (test/helpers/sloppyHuman.js) with
// the round-9 axes (traits; any NOVICE / SLOPPY key passes through too):
//   timingBias, timingSd   s: a constant early (-) / late (+) habit and the
//                          scatter round it (sd; the novice's wild swings off)
//   swing                  [lo, hi] m/s head speed (a push 3 .. a wild 20)
//   planeY                 m: the strings pass this far above (+) / below (-)
//                          the ball's height, every swing
//   wrongSide              a forehand face swung at a backhand ball (across the body)
//   armReach               m: the strings never further than this from the
//                          racket shoulder (short arms); it still swings at a
//                          ball up to `reach` away (its strings fall short)
//   standHeight, hand      eye height (seated 1.15, tall 1.95), 'left'
//   double                 swings twice at each ball (a second flail 0.3-0.4 s later)
//   cue: 'follow'          swings on the presenter's swing-now cue: its
//                          contact `cueDelay` s (+- cueSd) after the cue comes on
//   cue: 'bounce'          ignores the cue, swings as the ball bounces: contact
//                          `bounceDelay` s (+- sd) after the bounce
//   walk                   m: walks physically round the room (two slow
//                          sinusoids, this amplitude), its swings with it
//   standAt                [dx, dz] m: stands still this far from its spot
//                          (a step to the side; round 9 final, the ball machine)
//   dropout                [lo, hi] s: the racket controller loses tracking
//                          for that long, starting 0-150 ms before each contact
//   serveGroove, serveShapes, serveSwing   the serve motion (see NOVICE)
//
// playSession(spec, opts) -> one row (see the bottom).
import * as THREE from 'three';
import { NoviceHuman } from './sloppyHuman.js';
import { RobotHuman } from '../../src/game/robotHuman.js';
import { SloppyHuman } from './sloppyHuman.js';
import { NEAR, FAR, SURFACES } from '../../src/core/constants.js';
import { predict } from '../../src/physics/ballSim.js';
import { gauss } from '../../src/ai/random.js';

const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export class PopHuman extends NoviceHuman {
  constructor(opts = {}) {
    super(opts);
    this.tr = opts.traits || {};
    this._t = 0;
    this._walkPh = [this.rng() * 6.28, this.rng() * 6.28, 7 + 4 * this.rng(), 8 + 5 * this.rng()];
    this.walkD = new THREE.Vector3();
    this.cueSrc = null; // the presenter (cue: 'follow')
    this._cuePrev = 0;
    this._lastHeadW = new THREE.Vector3();
    this.pop = { cueSwings: 0, cueMissing: 0, doubles: 0, dropouts: 0, shortReach: 0 };
  }

  update(dt, game, shell) {
    this._t += dt;
    const tr = this.tr;
    // walking round the room (physically): the body's offset now
    if (tr.walk) {
      const P = this._walkPh;
      this.walkD.set(tr.walk * Math.sin((2 * Math.PI * this._t) / P[2] + P[0]), 0, tr.walk * Math.sin((2 * Math.PI * this._t) / P[3] + P[1]));
    } else if (tr.standAt) this.walkD.set(tr.standAt[0], 0, tr.standAt[1]); // (round 9 final: stands this far from the spot, still)
    shell.headWorld(this._lastHeadW);
    // the cue-follower: its swing waits for the cue
    const sw = this.swing;
    if (sw && sw.cueWait && !sw.hit) {
      const on = this.cueSrc ? this.cueSrc.cueNow >= 1 : false;
      const late = game.time > sw.natTc + 0.05; // no cue by then: it swings anyway (it sees the ball)
      if ((on && this._cuePrev < 1) || late) {
        sw.cueWait = false;
        const d = late ? 0.35 : Math.max(0.2, tr.cueDelay + (tr.cueSd || 0) * gauss(this.rng));
        if (late) this.pop.cueMissing++;
        else this.pop.cueSwings++;
        sw.tc = game.time + d;
        sw.takeback = Math.max(0.15, d - sw.Tp - sw.Tr - 0.02);
        sw.shot.timingErr = sw.tc - sw.natTc;
      }
    }
    this._cuePrev = this.cueSrc ? this.cueSrc.cueNow : 0;
    // the double swinger: a second flail as the first follow-through ends
    if (sw && sw.double && !sw.doubled && !sw.hold && game.time - sw.tc > sw.Tp + sw.Tf) {
      sw.doubled = true;
      this.pop.doubles++;
      const O = this._racketO.clone();
      const Q = this._racketQ.clone();
      const shot = sw.shot; // (a hit by either swing is this ball's contact)
      const keep = { timingErr: shot.timingErr, swingSpeed: shot.swingSpeed, contactErr: shot.contactErr, plannedT: shot.plannedT };
      const tc = game.time + 0.12 + 0.1 * this.rng() + sw.Tp + sw.Tr;
      const first = sw;
      this._second = true;
      this._sloppySwing(game, first.Pc, first.target || new THREE.Vector3(0, 0, -8), { rise: 15, faceEl: 4, speed: first.w, sigma: first.sigma, radial: first.radial, uRef: UP, tc, serve: false, shot });
      this._second = false;
      if (this.swing !== first) {
        this.swing.fromO = O;
        this.swing.fromQ = Q;
        this.swing.takeback = Math.max(0.1, tc - game.time - this.swing.Tp - this.swing.Tr - 0.01);
        if (first.hit) this.swing.hit = true; // (it already hit: the flail is only a flail; the game's own rule keeps your ball yours)
        this.shots.pop(); // (not a swing at another ball: the same one)
        Object.assign(shot, keep);
      }
    }
    const xr = super.update(dt, game, shell);
    // the walk: the head and the swing with it
    if (tr.walk || tr.standAt) {
      xr.head.position.x += this.walkD.x;
      xr.head.position.z += this.walkD.z;
      const s = this.swing;
      if (s && s.d0) {
        _w.set(this.walkD.x - s.d0.x, 0, this.walkD.z - s.d0.z);
        _q.setFromAxisAngle(UP, -shell.rig.rotation.y);
        _w.applyQuaternion(_q);
        const h = xr.hands[this.hand];
        if (h) {
          h.grip.position.add(_w);
          h.aim.position.add(_w);
        }
      }
    }
    // a tracking dropout near the contact
    const rh = this.xr.hands[this.hand];
    if (rh) {
      const s = this.swing;
      const out = !!(s && s.drop && game.time >= s.tc + s.drop[0] && game.time < s.tc + s.drop[0] + s.drop[1]);
      if (out && rh.tracked) this.pop.dropouts++;
      rh.tracked = !out;
    }
    return xr;
  }

  _ready(head) {
    super._ready(head);
    const s = this.swing;
    if (s && s.fromO) {
      this._readyO.copy(s.fromO);
      this._readyQ.copy(s.fromQ);
    }
  }

  _commitSwing(game, head, rec) {
    super._commitSwing(game, head, rec);
    const sw = this.swing;
    const tr = this.tr;
    if (!sw || sw.hold || sw.serve) return;
    sw.natTc = sw.shot.plannedT;
    if (tr.cue === 'follow') {
      sw.cueWait = true;
      sw.tc = sw.natTc + 5; // (held at the ready until the cue)
    } else if (tr.cue === 'bounce' && game.referee && game.referee.bounces === 0) {
      const pred = predict(game.ball.state, SURFACES[game.surfaceId], { maxTime: 3, maxBounces: 1, sample: 1 / 240 });
      const b = pred.events.find((e) => e.type === 'bounce');
      if (b) {
        sw.tc = game.time + b.t + tr.bounceDelay + (tr.bounceSd || 0) * gauss(this.rng);
        sw.shot.timingErr = sw.tc - sw.natTc;
        this._fitTakeback(game);
      }
    }
    if (tr.double) sw.double = true;
    if (tr.dropout) sw.drop = [-0.15 * this.rng(), tr.dropout[0] + (tr.dropout[1] - tr.dropout[0]) * this.rng()];
  }

  _sloppySwing(game, Pc, target, o) {
    const tr = this.tr;
    let P = Pc;
    if (!o.serve && !this._second) {
      P = Pc.clone();
      if (tr.planeY) P.y += tr.planeY;
      // short arms: the strings no further than armReach from the racket shoulder
      if (tr.armReach) {
        const h = this._lastHeadW;
        const sh = _w.set(h.x + this.side * 0.18, h.y - 0.25, h.z);
        const d = P.distanceTo(sh);
        if (d > tr.armReach) {
          P.sub(sh).multiplyScalar(tr.armReach / d).add(sh);
          this.pop.shortReach++;
        }
      }
      // a forehand face at a backhand ball (across the body)
      if (tr.wrongSide && o.sigma === this.side) o = { ...o, sigma: -this.side };
    }
    super._sloppySwing(game, P, target, o);
    const sw = this.swing;
    if (sw) {
      sw.target = target.clone();
      sw.sigma = o.sigma;
      sw.radial = o.radial;
      sw.d0 = this.walkD.clone();
    }
  }
}

// ------------------------------------------------------------ the population

// The typical novice (round 5's NOVICE): 30 cm contact error, 150 ms timing,
// a wild swing in ten, 2-12 m/s, never the stick. Every cell below changes
// one or two things about it (axes), or is a compound / skilled reference.
const N = (name, axis, traits = {}, extra = {}) => ({ name, axis, traits, ...extra });
export const POPULATION = Object.freeze([
  N('novice', 'reference'),
  // timing bias (s) x jitter (sd, s): the wild swing off (it is its own cell)
  ...[-0.25, -0.15, -0.08, 0.08, 0.15, 0.25].flatMap((b) => [40, 120].map((j) => N(`timing ${b > 0 ? '+' : ''}${Math.round(b * 1000)}ms sd${j}`, 'timing', { timingBias: b, timingSd: (2 * j) / 1000, wild: 0 }))),
  N('timing 0 sd40', 'timing', { timingSd: 0.04, wild: 0 }),
  N('timing 0 sd120', 'timing', { timingSd: 0.12, wild: 0 }),
  // swing speed
  N('slow push 3 m/s', 'speed', { swing: [3, 3.5], serveSwing: [3, 3.5] }),
  N('push 1.5 m/s', 'speed', { swing: [1.2, 1.8], serveSwing: [1.2, 1.8] }),
  N('wild 20 m/s', 'speed', { swing: [16, 20], serveSwing: [16, 20] }),
  N('fast 12-16 m/s', 'speed', { swing: [12, 16] }),
  // swing plane (height) error, wrong side
  ...[-0.35, -0.2, 0.2, 0.35].map((y) => N(`plane ${y > 0 ? '+' : ''}${Math.round(y * 100)}cm`, 'plane', { planeY: y })),
  N('wrong side (fh face at bh)', 'plane', { wrongSide: true }),
  N('wrong side, plane -0.25', 'plane', { wrongSide: true, planeY: -0.25 }),
  // reach
  N('short arms (0.95 m)', 'reach', { armReach: 0.95, reach: 1.6 }),
  N('seated 1.15 m', 'reach', {}, { standHeight: 1.15 }),
  N('seated, short arms', 'reach', { armReach: 0.95, reach: 1.6 }, { standHeight: 1.15 }),
  N('tall 1.95 m', 'reach', {}, { standHeight: 1.95 }),
  N('short 1.5 m', 'reach', {}, { standHeight: 1.5 }),
  // the hand
  N('left-handed', 'hand', {}, { hand: 'left' }),
  N('left, late +150', 'hand', { timingBias: 0.15, timingSd: 0.16, wild: 0 }, { hand: 'left' }),
  N('left, seated', 'hand', {}, { hand: 'left', standHeight: 1.15 }),
  // two swings
  N('swings twice', 'double', { double: true }),
  N('swings twice, early', 'double', { double: true, timingBias: -0.15, timingSd: 0.16, wild: 0 }),
  // the cue
  N('cue follower (0.45 s)', 'cue', { cue: 'follow', cueDelay: 0.45, cueSd: 0.06, wild: 0 }),
  N('cue follower, slow (0.65 s)', 'cue', { cue: 'follow', cueDelay: 0.65, cueSd: 0.08, wild: 0 }),
  N('cue follower, quick (0.3 s)', 'cue', { cue: 'follow', cueDelay: 0.3, cueSd: 0.06, wild: 0 }),
  N('swings at the bounce', 'cue', { cue: 'bounce', bounceDelay: 0.25, bounceSd: 0.06, wild: 0 }),
  N('swings at the bounce, slow', 'cue', { cue: 'bounce', bounceDelay: 0.45, bounceSd: 0.08, wild: 0 }),
  // standing / walking
  N('walks +-0.5 m', 'walk', { walk: 0.5 }),
  N('walks +-0.3 m', 'walk', { walk: 0.3 }),
  // tracking
  N('dropout 100-300 ms', 'tracking', { dropout: [0.1, 0.3] }),
  N('dropout 100-150 ms', 'tracking', { dropout: [0.1, 0.15] }),
  // frame rate (the same novice)
  N('novice @90 Hz', 'frames', {}, { fps: 90 }),
  N('novice @120 Hz', 'frames', {}, { fps: 120 }),
  N('novice @72 + hitches', 'frames', {}, { hitch: 0.03 }),
  N('novice @90 + hitches', 'frames', {}, { fps: 90, hitch: 0.03 }),
  // the serve motion
  N('serve: forehand push, chest', 'serve', { serveGroove: { kind: 3, side: 0.45, up: -0.4, fore: 0.45, sd: 0.06 } }),
  N('serve: overhead tap 1 m/s', 'serve', { serveShapes: [1, 0, 0, 0], serveSwing: [1, 1.05] }),
  N('serve: sidearm habit', 'serve', { serveGroove: { kind: 1, side: 0.5, up: -0.2, fore: 0.55, sd: 0.06 } }),
  N('serve: underarm low', 'serve', { serveShapes: [0, 0, 1, 0] }),
  // worse eyes
  N('tiny (45 cm error)', 'eye', { contactSd: 0.45 }),
  N('better eye (15 cm)', 'eye', { contactSd: 0.15 }),
  N('slow reader (+0.25 s)', 'eye', { slowReact: 0.25 }),
  // compounds: the worst plausible first-timers
  N('late 200, slow push', 'compound', { timingBias: 0.2, timingSd: 0.2, wild: 0, swing: [2, 4] }),
  N('early 200, wild', 'compound', { timingBias: -0.2, timingSd: 0.2, wild: 0, swing: [12, 20] }),
  N('seated lefty, late', 'compound', { timingBias: 0.15, timingSd: 0.16, wild: 0 }, { hand: 'left', standHeight: 1.15 }),
  N('low plane, late, push', 'compound', { planeY: -0.3, timingBias: 0.15, timingSd: 0.2, wild: 0, swing: [2, 4] }),
  N('walker with dropouts', 'compound', { walk: 0.5, dropout: [0.1, 0.3] }),
  N('cue follower, short arms', 'compound', { cue: 'follow', cueDelay: 0.5, cueSd: 0.08, wild: 0, armReach: 0.95, reach: 1.6 }),
  N('everything a bit', 'compound', { timingBias: 0.1, timingSd: 0.24, planeY: -0.15, contactSd: 0.35, swing: [2, 6], walk: 0.3, dropout: [0.1, 0.2] }, { hitch: 0.02 }),
  // skilled references
  N('club player (sloppy)', 'skilled', {}, { kind: 'sloppy' }),
  N('skilled (robot)', 'skilled', {}, { kind: 'robot' }),
  // (the contest pass) the same swings on the legs a person has: the stick's 4 m/s, and Auto-move
  // (the robot above sprints at 6.5 m/s, which no player can, and gives up on a ball before it is carried to it)
  N('skilled (person)', 'skilled', {}, { kind: 'robot', personLegs: true }),
  // (polish pass 2) a sporty first-timer: good timing, a good eye, full swings at every ball and serve
  N('able first-timer', 'skilled', { timingSd: 0.06, wild: 0, contactSd: 0.12, swing: [10, 15], serveSwing: [10, 15] }),
]);

// ------------------------------------------------------------- the session

// spec: a POPULATION entry; opts: {seed, fps, hitch (share of frames that
// are 30-50 ms), difficulty, assist, lesson (true), drillBalls (20),
// matchMinutes (cap), presenter (true), coach ('on'), autoMove, fade (a
// FadeScreen for the shell's spawns and blinks; none: at once), onShell(shell),
// onPresenter(presenter),
// serveGate (true: the CPU's serve waits as in the headset, game.js SERVE_GATE),
// prepare(game) (round 9 final: after the game is built, e.g. a coach's
// history), onFrame(game) (before each frame's step), drillPattern, drillSpeed,
// offer (polish pass 2: the lesson is a first session's and its end card may
// offer a stronger opponent: actions.firstMatchOffer, e.g. main.js's rule),
// offerAnswer ('trigger' (default): take it, 'a': the Beginner, 'none': wait)}
// The runtime (TennisGame, HumanShell, Warmup, Presenter) is passed in (rt)
// so that the caller installs the fake DOM first.
export function playSession(spec, rt, opts = {}) {
  const { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas } = rt;
  const seed = opts.seed ?? 1;
  const fps = opts.fps || spec.fps || 72;
  const hitch = opts.hitch ?? spec.hitch ?? 0;
  const difficulty = opts.difficulty || 'rookie';
  const assist = opts.assist || 'easy';
  const kind = spec.kind || 'novice';
  const hand = spec.hand || 'right';
  const standHeight = spec.standHeight || 1.72;
  const game = new TennisGame({ seed, nearPlayer: 'human', mode: 'match', difficulty, surface: 'hard', format: opts.format || 'tiebreak', hand: 'right', assist, coach: opts.coach || 'on', drillPattern: 'forehand', drillSpeed: 'slow', firstServerOnce: NEAR });
  if (opts.prepare) opts.prepare(game);
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: opts.autoMove || 'onBlink', stance: 'standing' }, fade: opts.fade || null });
  if (opts.onShell) opts.onShell(shell);
  // (closing fixes) the serve gate as in the headset (game.js SERVE_GATE): the shell's and the presenter's holds
  if (opts.serveGate !== false && game.serveGate) game.serveGate.on = true;
  const hopts = { seed: seed * 7919 + 1000, hand, standHeight, sloppy: spec.traits, traits: spec.traits };
  const human = kind === 'robot' ? new RobotHuman({ seed: seed + 1000, hand, standHeight, personLegs: !!spec.personLegs }) : kind === 'sloppy' ? new SloppyHuman({ seed: seed + 1000, hand, standHeight }) : new PopHuman(hopts);
  let presenter = null;
  if (opts.presenter !== false && Presenter) {
    const sb = new THREE.Object3D();
    sb.userData.size = { width: 4, height: 2 };
    const world = { scoreboard: sb, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {} };
    presenter = new Presenter({ scene: new THREE.Scene(), world, audio: null, pulse() {}, settings: { assist, hand: 'right' } });
    presenter.setGame(game);
    presenter.vr = true;
    if (human.cueSrc !== undefined) human.cueSrc = presenter;
    if (opts.onPresenter) opts.onPresenter(presenter);
  }
  const cam = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
  // the hitch generator (its own stream: the same player at another frame rate meets the same game)
  let hs = (seed * 2654435761) >>> 0;
  const hr = () => ((hs = (hs * 1664525 + 1013904223) >>> 0) / 4294967296);
  const setHand = (h) => {
    if (game.hand !== h) game.configure({ hand: h });
    shell.applySettings({ hand: h });
    if (presenter) presenter.setHand(h);
  };
  let lessonRow = null;
  const w = opts.lesson === false ? null : new Warmup({
    canvas: fakeCanvas(),
    actions: {
      setMode: (m) => game.mode !== m && game.configure({ mode: m }),
      feedSide(s) {
        game.far.opponentHanded = s < 0 ? (game.hand === 'left' ? 'right' : 'left') : game.hand;
        shell.autoSide = s < 0 ? -1 : 1;
      },
      cheer() {},
      setHand,
      setStance: (st) => shell.applySettings({ stance: st }),
      finish() {},
      ...(opts.offer ? { firstMatchOffer: opts.offer } : {}),
    },
  });
  const f = { game, head: null, rigYaw: 0, spawning: false, trigger: false, triggerHand: null, aPressed: false, eye: standHeight, camera: cam };
  const steps = [];
  const MS = opts.measure ? { cueAt: -1, cueTicks: presenter ? presenter.cueTicks : 0, leads: [], disc: [], serveDisc: [], tossAt: -1, tossT: [], tossY: [], D: [], shifts: [] } : null;
  let seg = w ? 'lesson' : 'match';
  const segAt = { lesson: { t: 0, shots: 0 } };
  const S = {}; // per segment counters
  const segStats = (k) => (S[k] = S[k] || { serveSwingsEv: 0, serveHits: 0, faults: 0, points: 0, won: 0, feeds: 0, drillHits: 0, minutes: 0, t0: game.time, shots0: human.shots.length, shots1: -1 });
  segStats(seg);
  let matchOver = null;
  const coachAt = {};
  let frames = 0;
  let realT = 0;
  const maxReal = (opts.maxMinutes || 40) * 60;
  let pressT = -1;
  let lastStep = '';
  let nDone = 0;
  let stepFails = 0;
  let drillFeeds = 0;
  let drillDone = false;
  let lessonPractise = false;
  let lessonOffer = null;
  const drillBalls = opts.drillBalls ?? 20;
  const frame = (dtReal) => {
    const dt = Math.min(dtReal, 1 / 30);
    const xr = human.update(dt, game, shell);
    xr.frameDt = dtReal;
    shell.setupKnown = !(w && w.active && w.step === 'ready');
    const inp = shell.update(dtReal, xr, game);
    game.paused = (w ? w.holding : false) || (shell.roomHolding && !(w && w.active));
    if (opts.onFrame) opts.onFrame(game);
    const from = game.events.length;
    game.step(dt, inp);
    human.observe(game.events, from);
    if (w && w.active) w.observe(game.events, inp.head);
    const st = S[seg];
    for (let i = 0; i < game.events.length; i++) {
      const e = game.events[i];
      if (e.type === 'hit' && e.by === NEAR && e.human && e.serve && !e.dead) st.serveHits++;
      else if (e.type === 'feed') st.feeds++;
      else if (e.type === 'hit' && e.by === FAR && !e.serve && seg === 'match') st.oppHits = (st.oppHits || 0) + 1;
      else if (e.type === 'call' && e.coach) (st.suggestions = st.suggestions || []).push({ dir: e.coach.dir, key: e.coach.key, points: st.points, won: st.won });
      else if (e.type === 'hit' && e.by === NEAR && e.human && !e.serve && !e.dead && seg === 'drill') st.drillHits++;
      else if (e.type === 'decision') {
        const d = e.decision;
        if (d.type === 'fault' && e.server === NEAR) st.faults++;
        if (d.type === 'point') {
          if (d.reason === 'double-fault' && e.server === NEAR) st.faults++;
          if (seg === 'match') {
            st.points++;
            if (d.winner === NEAR) st.won++;
            // (closing pass) how the point ended: won / lost, the reason, who served, who hit last
            const lh = game.referee ? game.referee.lastHitter : -1;
            const k = `${d.winner === NEAR ? 'W' : 'L'} ${d.reason}${e.server === NEAR ? ' (you serve)' : ''}${lh === NEAR ? ' you' : lh === FAR ? ' opp' : ''}`;
            const E = (st.ends = st.ends || {});
            E[k] = (E[k] || 0) + 1;
          }
        }
      }
    }
    let hitNow = null;
    let tossNow = false;
    if (MS) {
      for (let i = 0; i < game.events.length; i++) {
        const e = game.events[i];
        if (e.type === 'hit' && e.by === NEAR && e.human && !e.dead) hitNow = e;
        if (e.type === 'toss' && e.by === NEAR) tossNow = true;
      }
    }
    if (presenter) {
      cam.position.copy(inp.head.position);
      cam.quaternion.copy(inp.head.quaternion);
      cam.updateMatrixWorld();
      presenter.update(dtReal, cam, inp, cam, dtReal);
    }
    if (MS) measureFrame(MS, game, presenter, hitNow, tossNow);
    game.events.length = 0;
    // the lesson's driver: the ready step's trigger (the racket hand), seated: yes; the done card: the trigger
    if (w && w.active) {
      f.trigger = false;
      f.triggerHand = null;
      f.aPressed = false;
      const id = w.step;
      if (id !== lastStep) {
        lastStep = id;
        pressT = realT + 1.2 + 0.6 * hr();
      }
      if ((id === 'ready' || id === 'done') && realT >= pressT && pressT > 0) {
        // (polish pass 2) the offer's answer: the trigger takes it, A / X the Beginner, or nothing at all
        const ans = id === 'done' && w.offer ? opts.offerAnswer || 'trigger' : 'trigger';
        if (ans === 'a') f.aPressed = true;
        else if (ans === 'trigger') {
          f.trigger = true;
          f.triggerHand = hand;
        }
        pressT = realT + 0.8; // (again later if the card still waits: seated's question)
      }
      f.head = inp.head;
      f.rigYaw = shell.rig.rotation.y;
      f.eye = standHeight;
      w.update(dtReal, f);
      if (w.completed.length > nDone) {
        nDone = w.completed.length;
        const sid = w.completed[nDone - 1];
        if (sid === 'serve' || sid === 'rally') steps.push({ id: sid, fails: w.fails, passed: w.passed, reason: w.passReason, t: Math.round(w.stepTime) });
      }
      if (!w.active) {
        // the lesson is over: main.js onWarmupEnd
        lessonPractise = w.practise;
        lessonOffer = { offered: !!w.offer, choice: w.choice, rec: w.lessonResult() };
        if (w.choice === 'up' && w.offer) game.configure({ difficulty: w.offer.level }); // (main.js onWarmupEnd: this session's opponent)
        coachAt.lesson = coachState(game.coach);
        st.minutes = (game.time - st.t0) / 60;
        st.shots1 = human.shots.length;
        seg = 'match';
        segStats(seg);
        human.serve = null; // (the scripted player's serve routine: a new game state)
        human.swing = null;
        game.serveFirstNext(NEAR);
        if (game.mode !== 'match') game.configure({ mode: 'match' });
        else game.restart();
      }
    } else if (seg === 'match' && game.state === 'matchOver' && !matchOver) {
      matchOver = { won: game.score.winner === NEAR || (game.score.snapshot && game.score.snapshot().winner === NEAR), minutes: (game.time - st.t0) / 60 };
      coachAt.match = coachState(game.coach);
      st.minutes = matchOver.minutes;
      st.shots1 = human.shots.length;
      st.suggest = game._coachSuggest ? { dir: game._coachSuggest.dir, key: game._coachSuggest.key } : null;
      if (drillBalls > 0) {
        seg = 'drill';
        segStats(seg);
        game.configure({ mode: 'drill', drillPattern: opts.drillPattern || 'forehand', drillSpeed: opts.drillSpeed || 'slow' });
      }
    } else if (seg === 'drill' && (game.state === 'drillOver' || S.drill.feeds >= drillBalls) && !drillDone) {
      drillDone = true;
      coachAt.drill = coachState(game.coach);
      st.minutes = (game.time - st.t0) / 60;
      st.shots1 = human.shots.length;
    }
    frames++;
    realT += dtReal;
  };
  if (w) w.start({ hand: 'right', assist, ready: true, blink: true, next: 'your match against Beginner', firstSession: !!opts.offer });
  const fdt = 1 / fps;
  while (realT < maxReal) {
    let d = fdt;
    if (hitch > 0 && hr() < hitch) d = 0.03 + 0.02 * hr();
    frame(d);
    if (matchOver && (drillBalls <= 0 || drillDone)) break;
    if (opts.matchOnly && matchOver) break;
    if (opts.points && S.match && S.match.points >= opts.points) break;
  }
  if (!matchOver) {
    S.match.minutes = (game.time - S.match.t0) / 60;
    S.match.shots1 = human.shots.length;
    coachAt.match = coachState(game.coach);
  }
  // ---- the rows
  const shotsOf = (k) => {
    const s = S[k];
    if (!s) return [];
    return human.shots.slice(s.shots0, s.shots1 >= 0 ? s.shots1 : human.shots.length);
  };
  const segRow = (k) => {
    const s = S[k];
    if (!s) return null;
    const sh = shotsOf(k);
    const ground = sh.filter((x) => x.kind === 'ground' && x.reachable && (x.hit || x.missed) && !x.second);
    const rets = ground.filter((x) => x.ret);
    const rally = ground.filter((x) => !x.ret);
    const serves = sh.filter((x) => x.kind === 'serve' && (x.hit || x.missed));
    const legal = Math.max(0, s.serveHits - s.faults);
    const inOf = (a) => a.filter((x) => x.hit && x.result === 'in').length;
    return {
      serveSwings: serves.length,
      serveHits: s.serveHits,
      legal,
      swings: ground.length,
      contacts: ground.filter((x) => x.hit).length,
      contactsIn: inOf(ground),
      rets: rets.length,
      retHits: rets.filter((x) => x.hit).length,
      retIn: inOf(rets),
      rally: rally.length,
      rallyHits: rally.filter((x) => x.hit).length,
      outOfReach: sh.filter((x) => x.kind === 'ground' && x.outOfReach).length,
      points: s.points,
      won: s.won,
      minutes: s.minutes,
      feeds: s.feeds,
      drillHits: s.drillHits,
      ends: s.ends || {},
      oppHits: s.oppHits || 0,
    };
  };
  return {
    name: spec.name,
    axis: spec.axis,
    seed,
    fps,
    hitch,
    lesson: w ? { steps, firstTime: steps.filter((x) => x.fails === 0 && !x.passed).length, practise: lessonPractise, offer: lessonOffer, row: segRow('lesson') } : null,
    difficulty: game.difficulty,
    match: { ...segRow('match'), suggestions: S.match.suggestions || [], result: matchOver ? (matchOver.won ? 'W' : 'L') : '-', suggest: S.match.suggest || null, score: game.score.scoreText ? game.score.scoreText(NEAR) : '' },
    drill: drillBalls > 0 ? segRow('drill') : null,
    coach: coachAt,
    pop: human.pop || null,
    novice: human.novice || null,
    frames,
    auto: { arrived: shell._autoArrivedN, late: shell._autoLateN },
    ...(opts.shots ? { _shots: human.shots } : {}),
    ...(MS ? { measure: { leads: MS.leads, disc: MS.disc, serveDisc: MS.serveDisc, tossT: MS.tossT, tossY: MS.tossY, shiftMs: Math.round(game.coach.shift * 1000), biasMs: Math.round(game.coach.bias * 1000) } } : {}),
  };
}

// (opts.measure) per frame, after the presenter: the cue's lead before each
// groundstroke contact (the cue's tick to the hit), the drawn ball's hit-frame
// discontinuity (as test/contactFeel.test.js), the float's time and height at
// each serve contact
function measureFrame(M, game, presenter, hit, toss) {
  if (presenter && presenter.cueTicks !== M.cueTicks) {
    M.cueTicks = presenter.cueTicks;
    M.cueAt = game.time;
  }
  if (toss) M.tossAt = game.time;
  const D = M.D;
  if (presenter) {
    const vis = presenter.ballView.mesh.visible;
    D.push(vis ? presenter.ballView.mesh.position.clone() : null);
    if (D.length > 3) D.shift();
  }
  if (!hit) return;
  if (!hit.serve && M.cueAt >= 0 && game.time - M.cueAt < 1.5) M.leads.push(game.time - M.cueAt);
  if (!hit.serve) M.cueAt = -1;
  if (hit.serve && M.tossAt >= 0) {
    M.tossT.push(game.time - M.tossAt);
    M.tossY.push(hit.position.y);
  }
  if (D.length === 3 && D[0] && D[1] && D[2]) {
    const d = D[2].distanceTo(D[1].clone().multiplyScalar(2).sub(D[0]));
    (hit.serve ? M.serveDisc : M.disc).push(d);
  }
}

export function coachState(c) {
  return { shiftMs: Math.round(c.shift * 1000), biasMs: Math.round(c.bias * 1000), widen: Math.round(c.widen * 100) / 100, pace: Math.round(c.pace * 100) / 100, serveLevel: c.serveLevel, toss: [...c.toss].map((x) => Math.round(x * 100) / 100), balls: c.balls, swings: c.swings };
}
