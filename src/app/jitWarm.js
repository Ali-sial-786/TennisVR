// The JIT warm-up (docs/dev/reports/perf.md "JIT warm-up"): a scripted rally on
// throwaway objects while the landing page is up, so V8 has compiled the code
// a headset frame runs before the first serve.
//
// V8 interprets a function first, compiles it in steps as it is called, and
// lets the compiled code go when a value of a new kind reaches it. Until a
// function has settled every double it computes is a small heap object: the
// first minute of a session made 2-3 times the garbage of the fifth.
// The landing page's exhibition only runs the CPU players; the shell, the
// racket's swept contact, Easy's assists and the contact feel first ran in the
// headset.
//
// JitWarm owns a TennisGame of its own (its own seeded rng), a HumanShell on a
// rig that is in no scene, the scripted RobotHuman, a PlayerBody that is never
// drawn and a ContactFeel. Nothing of the real game is read or written; what
// the pieces count in src/game/diag.js is cleared by the session's own reset
// (SessionStats.reset), and stop() comes before that. run(ms) plays whole
// frames until the budget is spent; main.js calls it after a landing-page
// frame, never in a session, and drops the object when it is done.
//
// (perf pass 5) V8 bets on what a function has met so far: the first leap, net
// ball or reaction of a session took a branch the optimised code had left out,
// threw that code away and cost ~3000 calls of slow, littering code again. So
// the first frames are a tour of what is rare (tourFrames: every stroke low,
// high, near and far, every reaction, a slide, a split step), then two short,
// mixed stretches of play, then the long ones. The parts are made one a call,
// and the body borrows a drawn one's mesh data: building its own was one stop
// of half a second at a Quest's speed.
//
// (perf pass 8) And what the presenter does every frame of a headset session but not, or hardly, on the landing
// page: your two hands' fingers, the shadows' quads, the ball as it is drawn. Parts of their own again, on the
// drawn ones' textures and meshes (nothing of those is written).
import * as THREE from 'three';
import { TennisGame } from '../game/game.js';
import { HumanShell } from '../game/humanShell.js';
import { RobotHuman } from '../game/robotHuman.js';
import { ContactFeel, FEEL_SLOTS, feelStep, feelApplies } from '../game/contactFeel.js';
import { PlayerBody } from '../character/playerBody.js';
import { STROKES, strokeStart, strokeEnd, contactPointFor } from '../character/strokeSpec.js';
import { CELEBRATE_VAR, DEJECTED_VAR } from '../character/poses.js';
import { BallSim } from '../physics/ballSim.js';
import { NEAR } from '../core/constants.js';
import { settleShapes } from '../core/shape.js';
import { cueTiming } from '../game/presenter.js';
import { racketShadowPose, castPlayerShadow, ShadowQuads, DAY_CAST } from '../world/playerShadow.js';
import { BallView } from '../world/ballView.js';
import { HandRig } from '../player/hands.js';

const DT = 1 / 72;
const LIGHT = [0.4, 0.8, 0.45]; // (any sun)
const _racket = new THREE.Matrix4();
const _shadow = new THREE.Matrix4();
const _one = new THREE.Vector3(1, 1, 1);
// frames of each stretch: Easy first (the default style: the longest), then a harder opponent (its
// shot choice, runs and reactions), then a serve-heavy one (points cut short: the serve, the toss)
export const JIT_WARM = Object.freeze({
  slice: 6, // ms of work per landing-page frame
  stretches: Object.freeze([
    Object.freeze({ tour: true }),
    Object.freeze({ frames: 500, assist: 'easy', difficulty: 'legend', cut: 5 }),
    Object.freeze({ frames: 500, assist: 'easy', difficulty: 'pro', cut: 3 }),
    Object.freeze({ frames: 4200, assist: 'easy', difficulty: 'rookie', cut: 0 }),
    Object.freeze({ frames: 1500, assist: 'easy', difficulty: 'club', cut: 4 }),
  ]),
});

const _feet = new THREE.Vector3();
const LOOK = new THREE.Vector3(0, 1.2, -11);
// The tour: calls frame(pose) for each frame of a list of short scenes, as a generator of one frame a step.
export function* tourFrames() {
  const stroke = { type: 'forehand', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(0, 0.1, -1), topspin: 0, power: 0.7 };
  const pose = { side: 'far', handed: 'right', position: new THREE.Vector3(0.1, 0, 11.7), velocity: new THREE.Vector3(), yaw: Math.PI, lookAt: LOOK.clone(), action: 'ready', stroke: null, splitStep: null, ballInHand: false, slide: -1, personality: 'fiery', reaction: '', big: 0, bounces: 3, exertion: 0.2 };
  const rest = (action) => {
    pose.action = action;
    pose.stroke = null;
    pose.slide = -1;
    pose.splitStep = null;
    pose.ballInHand = false;
    pose.velocity.set(0, 0, 0);
  };
  // every stroke: where it is met (out to the side, height 0..1 of its range, ahead), how it is run to and hit
  const met = [[0, 0.5, 0, 0, 0.4], [0.5, 0.05, 0.1, 3.5, 1], [-0.45, 0.95, -0.2, 0, -0.6], [1.3, 0.3, 0.3, -4, 0.1], [-0.2, 1.15, 0.3, 1.5, 0.8]];
  for (const [out, high, ahead, run, spin] of met) {
    for (const type of Object.keys(STROKES)) {
      const lo = type === 'overhead' ? 2 : type === 'serve' ? 2.6 : 0.35;
      const hi = type === 'overhead' ? 2.95 : type === 'serve' ? 2.85 : 1.6;
      const y = Math.min(hi + 0.15, lo + (hi - lo) * high);
      contactPointFor(type, _feet.set(pose.position.x, 0, pose.position.z), pose.yaw, 'right', y, stroke.contactPoint);
      const s = Math.sign(stroke.contactPoint.x - pose.position.x) || 1;
      if (type !== 'serve') stroke.contactPoint.x += s * out;
      stroke.contactPoint.z -= ahead;
      stroke.type = type;
      stroke.topspin = spin;
      stroke.power = 0.35 + 0.6 * high;
      stroke.swingDir.set(0.3 * s * spin, 0.25 * spin, -1).normalize();
      rest(type === 'serve' ? 'serve' : 'stroke');
      pose.stroke = stroke;
      for (let t = strokeStart(type) * (high > 0.9 ? 0.6 : 1); t < strokeEnd(type); t += 1 / 30) {
        stroke.t = t;
        if (high > 0.9) stroke.contactPoint.y -= t < -0.1 ? 0.05 : 0; // (planned again and again, lower: the shaft turns over)
        pose.velocity.x = t < 0 ? run : 0;
        pose.position.x += pose.velocity.x / 30;
        pose.slide = run < -3 && t > -0.3 && t < 0.2 ? t + 0.3 : -1;
        yield pose;
      }
      rest('move');
      pose.splitStep = 0;
      for (let k = 0; k < 6; k++, pose.splitStep += 1 / 30) yield pose;
      pose.position.x = 0.1;
    }
  }
  // every reaction, small and big, and the walk back
  for (const [action, vars] of [['celebrate', CELEBRATE_VAR], ['dejected', DEJECTED_VAR]]) {
    for (const reaction of Object.keys(vars)) {
      rest(action);
      pose.reaction = reaction;
      pose.big = vars[reaction] & 1;
      pose.personality = vars[reaction] % 3 ? 'showman' : 'calm';
      for (let k = 0; k < 40; k++) yield pose;
      rest('walk');
      pose.velocity.set(0.9, 0, 0.6);
      for (let k = 0; k < 12; k++) yield pose;
    }
  }
  // the serve's routine, ball in hand
  rest('serve');
  pose.ballInHand = true;
  for (let k = 0; k < 130; k++) yield pose;
  rest('idle');
  for (let k = 0; k < 60; k++) yield pose;
}

// The ball's own rare turns: into the net, dead and rolling, into the fence, dropped on the tape (some 10 s of flight).
export function* tourBalls() {
  const p = new THREE.Vector3();
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const ball = new BallSim();
  const ev = [];
  for (const [x, y, z, vx, vy, vz, spin] of [[0.5, 0.8, 6, 0.3, 1, -22, 40], [1, 0.5, 9, 4, 2, 9, -60], [2, 1, 3, 12, 6, 2, 0], [0, 1.6, 1.2, 0, 1.2, -2.2, 0]]) {
    ball.launch(p.set(x, y, z), v.set(vx, vy, vz), w.set(-spin, 3, 0));
    for (let i = 0; i < 60 * 9 && ball.active; i++) {
      ev.length = 0;
      ball.step(1 / 60, ev);
      ball.acceleration(v);
      if (i % 20 === 19) yield null;
    }
  }
}

// A body like `body`, its mesh the same numbers in arrays of its own (only the hands' shapes are written).
function likeBody(body) {
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal']) g.setAttribute(k, body.mesh.geometry.attributes[k].clone());
  const bones = body.bones.map((b) => {
    const c = new THREE.Bone();
    c.name = b.name;
    return c;
  });
  const mesh = new THREE.SkinnedMesh(g, body.mesh.material);
  mesh.skeleton = new THREE.Skeleton(bones, body.mesh.skeleton.boneInverses);
  return new PlayerBody({ handed: 'right', racketMesh: new THREE.Object3D(), made: { mesh, bones, triangles: 0, hands: body.hands, tailPivot: body.tailPivot } });
}

// What a drawing part of the warm-up may borrow from the presenter (read only).
export const drawnParts = (presenter) => ({
  rigs: [presenter.gripHand, presenter.offHand].map((h) => h.userData.rig),
  felt: presenter.ballView.material.map,
});

export class JitWarm {
  // from: a PlayerBody already made (never written), or null: the warm-up builds its own; draw: drawnParts, or null: none
  constructor({ settings, seed = 90001, plan = JIT_WARM.stretches, from = null, draw = null } = {}) {
    this.from = from;
    this.draw = draw;
    this._drawn = null;
    this._body = null;
    this._feel = null;
    this._tour = null;
    this._todo = []; // what is still to be made for the next stretch
    this.settings = { ...settings, hand: settings.hand === 'left' ? 'left' : 'right', handChosen: true };
    this.seed = seed;
    this.plan = plan;
    this.frames = 0;
    this.total = plan.reduce((n, p) => n + (p.frames || 0), 0); // (of play; the tour's come on top)
    this.spent = 0; // ms
    this.done = false;
    this._at = -1; // the stretch running
    this._left = 0;
    this._settled = false;
    this.toured = 0; // frames of the tour
    this._parts = null;
    this._point = 0; // s of the running point
  }

  // Works for at least one frame and about `ms`; true when there is no more to do.
  run(ms, now = () => performance.now()) {
    if (this.done) return true;
    const t0 = now();
    do {
      if (this._tour) this._tourFrame();
      else if (this._todo.length) this._todo.shift()(); // (one part a turn)
      else if (this._left > 0) this._frame();
      else if (!this._next()) break;
    } while (now() - t0 < ms);
    this.spent += now() - t0;
    return this.done;
  }

  // No more: everything it made is garbage from here.
  stop() {
    this.done = true;
    this._parts = null;
    this._body = null;
    this._feel = null;
    this._tour = null;
    this._todo = [];
    this.from = null;
    this.draw = null;
    this._drawn = null;
  }

  _next() {
    if (++this._at >= this.plan.length) {
      this.stop();
      return false;
    }
    const p = this.plan[this._at];
    const first = !this._body;
    const todo = this._todo;
    // (every field in its final form first, for these and every later one of their kind: what is compiled from here on
    // is not thrown away by the first fraction a field gets, core/shape.js)
    if (first) {
      todo.push(() => {
        this._body = this.from ? likeBody(this.from) : new PlayerBody({ handed: 'right' });
        this._body.updateWorld = false;
      });
      todo.push(() => settleShapes(this._body));
      todo.push(() => settleShapes((this._feel = new ContactFeel())));
      if (this.draw) {
        const d = {};
        const { rigs, felt } = this.draw;
        for (const [i, r] of rigs.entries()) todo.push(() => settleShapes((d[i ? 'off' : 'grip'] = new HandRig(r.hand, r.kind, r.geometry))));
        todo.push(() => settleShapes((d.quads = new ShadowQuads(this._body.shadow.material.map, 6))));
        todo.push(() => {
          settleShapes((d.ball = new BallView(null, felt)));
          this._drawn = d;
        });
      }
    }
    if (p.tour) {
      todo.push(() => (this._tour = tourBalls()), () => (this._tour = tourFrames()));
      return true;
    }
    this._left = p.frames;
    const settings = { ...this.settings, assist: p.assist, difficulty: p.difficulty };
    const parts = { game: null, shell: null, robot: null, body: null, feel: null, cut: p.cut };
    this._parts = parts;
    todo.push(() => {
      parts.game = new TennisGame({ seed: this.seed + this._at, sets: 3, difficulty: p.difficulty, assist: p.assist, hand: settings.hand });
    });
    todo.push(() => {
      parts.shell = new HumanShell(new THREE.Group(), { settings });
      parts.robot = new RobotHuman({ seed: this.seed + 100 + this._at, hand: settings.hand });
      parts.body = this._body;
      parts.feel = this._feel;
    });
    if (!this._settled) {
      this._settled = true;
      todo.push(() => settleShapes(parts.game));
      todo.push(() => settleShapes(parts.shell));
    }
    this._point = 0;
    return true;
  }

  _tourFrame() {
    const r = this._tour.next();
    if (r.done) this._tour = null;
    else {
      this.toured++;
      if (r.value) this._body.update(1 / 30, r.value);
    }
  }

  _frame() {
    const { game, shell, robot, body, feel, cut } = this._parts;
    this._left--;
    this.frames++;
    feel.f[FEEL_SLOTS.dt] = DT;
    const inp = shell.update(DT, robot.update(DT, game, shell), game);
    game.step(DT, inp);
    robot.observe(game.events, 0);
    game.events.length = 0;
    body.update(DT, game.far.pose);
    const pos = game.ballHeld === null && game.ballInPlay ? game.ball.state.position : null;
    if (feel.active || (pos && feelApplies(game))) feelStep(feel, game, inp);
    feel.noteDrawn(pos);
    // the presenter's own per-frame arithmetic (perf pass 3): the largest garbage of the first seconds
    if (pos && game.state === 'live' && game.lastHitBy !== NEAR) cueTiming(game, pos);
    if (inp.racketGrip) {
      _racket.compose(inp.racketGrip.position, inp.racketGrip.quaternion, _one);
      racketShadowPose(_shadow, _racket, LIGHT, 0, 1);
    }
    if (this._drawn) this._draw(game, inp, body, pos);
    this._point = game.state === 'live' ? this._point + DT : 0;
    if (game.state === 'matchOver') game.restart();
    else if (game.state === 'pointOver' && game.stateTime > (game.server === NEAR ? 0.4 : 1.2)) game.skip();
    else if (cut > 0 && this._point > cut) {
      game.restart(); // (another serve)
      this._point = 0;
    }
  }

  // (perf pass 8) The drawing side of a frame, as Presenter.update does it.
  _draw(game, inp, body, pos) {
    const { grip, off, quads, ball } = this._drawn;
    grip.readInput(inp.racketButtons);
    grip.update(DT);
    off.readInput(inp.off);
    off.setHolding(game.ballHeld === NEAR && game.toss.holding);
    off.update(DT);
    const sh = body.shadow;
    castPlayerShadow(sh, DAY_CAST);
    quads.setFromBlob(0, sh, true);
    const e = body.racketMatrix(_racket).elements;
    const g = quads.seg;
    for (let i = 0; i < 3; i++) {
      g[i] = e[12 + i];
      g[i + 3] = e[12 + i] + 0.5 * e[4 + i];
    }
    quads.setLimb(1, sh, DAY_CAST);
    quads.setLimb(2, sh, DAY_CAST, 0.8, 0.5);
    ball.update(pos || body.group.position, game.ball.state.spin, DT, !!pos);
    ball.setGlow(game.state === 'live' ? 0.5 : 0);
    quads.commit();
  }
}
