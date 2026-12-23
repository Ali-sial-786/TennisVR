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
import * as THREE from 'three';
import { TennisGame } from '../game/game.js';
import { HumanShell } from '../game/humanShell.js';
import { RobotHuman } from '../game/robotHuman.js';
import { ContactFeel, FEEL_SLOTS, feelStep, feelApplies } from '../game/contactFeel.js';
import { PlayerBody } from '../character/playerBody.js';
import { NEAR } from '../core/constants.js';
import { settleShapes } from '../core/shape.js';
import { cueTiming } from '../game/presenter.js';
import { racketShadowPose } from '../world/playerShadow.js';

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
    Object.freeze({ frames: 4200, assist: 'easy', difficulty: 'rookie', cut: 0 }),
    Object.freeze({ frames: 1500, assist: 'easy', difficulty: 'club', cut: 4 }),
  ]),
});

export class JitWarm {
  constructor({ settings, seed = 90001, plan = JIT_WARM.stretches } = {}) {
    this.settings = { ...settings, hand: settings.hand === 'left' ? 'left' : 'right', handChosen: true };
    this.seed = seed;
    this.plan = plan;
    this.frames = 0;
    this.total = plan.reduce((n, p) => n + p.frames, 0);
    this.spent = 0; // ms
    this.done = false;
    this._at = -1; // the stretch running
    this._left = 0;
    this._parts = null;
    this._point = 0; // s of the running point
  }

  // Works for at least one frame and about `ms`; true when there is no more to do.
  run(ms, now = () => performance.now()) {
    if (this.done) return true;
    const t0 = now();
    do {
      if (this._left <= 0 && !this._next()) break;
      this._frame();
    } while (now() - t0 < ms);
    this.spent += now() - t0;
    return this.done;
  }

  // No more: everything it made is garbage from here.
  stop() {
    this.done = true;
    this._parts = null;
  }

  _next() {
    if (++this._at >= this.plan.length) {
      this.stop();
      return false;
    }
    const p = this.plan[this._at];
    this._left = p.frames;
    const settings = { ...this.settings, assist: p.assist, difficulty: p.difficulty };
    const old = this._parts;
    const game = new TennisGame({ seed: this.seed + this._at, sets: 3, difficulty: p.difficulty, assist: p.assist, hand: settings.hand });
    this._parts = {
      game,
      shell: new HumanShell(new THREE.Group(), { settings }),
      robot: new RobotHuman({ seed: this.seed + 100 + this._at, hand: settings.hand }),
      body: old ? old.body : new PlayerBody({ handed: 'right' }), // (the one costly piece: kept)
      feel: old ? old.feel : new ContactFeel(),
      cut: p.cut,
    };
    this._parts.body.updateWorld = false;
    if (!old) {
      // every field in its final form first, for these and every later one of their kind: what is
      // compiled from here on is not thrown away by the first fraction a field gets (core/shape.js)
      for (const k of ['game', 'shell', 'body', 'feel']) settleShapes(this._parts[k]);
    }
    this._point = 0;
    return true;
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
    this._point = game.state === 'live' ? this._point + DT : 0;
    if (game.state === 'matchOver') game.restart();
    else if (game.state === 'pointOver' && game.stateTime > (game.server === NEAR ? 0.4 : 1.2)) game.skip();
    else if (cut > 0 && this._point > cut) {
      game.restart(); // (another serve)
      this._point = 0;
    }
  }
}
