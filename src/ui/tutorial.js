// The warm-up lesson: a short guided first session in the headset, one
// thing at a time, each ticked off when you have done it:
//
//   welcome   what is coming; pull a trigger to start
//   move      walk a metre with the off-hand stick
//   turn      turn with the racket-hand stick
//   serve     toss and hit a serve (the toss for your Play style)
//   forehand  hit a ball your partner feeds to your racket side
//   backhand  hit one fed to the other side
//   done      what is next; pull a trigger to play
//
// It runs on the game's own practice modes, so nothing in the game logic is
// special to it: move, turn and the end card stand on the rally-practice
// court with the game held still (nothing is fed, a trigger can't toss), the
// serve step is serve practice, the strokes are rally practice with the
// partner aiming at your forehand and then, through its public
// `opponentHanded` (the side it takes for your forehand), your backhand. The
// caller supplies those switches as `actions` (main.js; tests drive the same
// class with a real TennisGame):
//   setMode(mode)       'rally' | 'serve'
//   feedSide(side)      +1 forehand, -1 backhand
//   cheer(kind)         success feedback: a pulse and a little applause
//   finish(reason)      'done' | 'skipped': restore the game, remember it
//
// A / X skips the current step (main.js routes it here while the lesson
// runs); the pause menu has "End warm-up". After any step a ball step holds
// the game for READ_S so the new instruction can be read before a ball
// comes. If a step keeps failing (two dropped tosses, two fed balls missed)
// its tip appears: the most likely fix, then where Racket setup is.
// It can never trap you (round 5): after WARMUP.passAfter failed tries a
// step lets you go on ("Let's move on"), move and turn pass by themselves
// after WARMUP.idle s, and the welcome and end cards (the only steps that
// stand the game still for more than a moment) move on by themselves too.
//
// The backhand is told from a forehand by the racket face that met the ball
// (the game's hit event says which; the palm side is the forehand face,
// whatever side of the body the ball was on) or, for a hit on the frame's
// edge, by the side of the body. A beginner may run round the ball and hit
// forehands: the first one shows a "that was a forehand" tip at once, and
// after BACKHAND_TRIES forehands the step is passed with a note instead of
// holding the lesson up (shown as passed, not as a backhand).
//
// The panel: one canvas (768 x 384, no mipmaps, 1.2 MB per paint) on a 1.0 m
// plane 1.9 m away, a little above eye level and 20 deg to your off-hand
// side (the feeds come to the racket side and below the eyes), lazily
// following your head's yaw like the captions. Its body text is ~1.0 deg
// tall, its title ~1.6 deg. It is repainted only when the step, its result or
// its tip changes, and never while a ball is in play or you are tossing
// (that waits for the ball to die; a success is shown then), so there is no
// texture upload in a rally. While a ball is live it fades to a ghost so it
// never hides the ball. One draw call, only while the lesson runs.
// update() and observe() make no garbage of their own (the engine boxes a
// few numbers a frame for the panel's pose: ~50 B).
import * as THREE from 'three';
import { NEAR } from '../core/constants.js';
import { roundRect } from './scoreboard.js';
import { FONT, COLORS } from './theme.js';

export const WARMUP_STORAGE = 'tennisvr.warmup';
export const WARMUP = Object.freeze({
  dist: 1.9, // m from the head
  yawDeg: 20, // toward the off-hand side (the racket side on the backhand step: the ball comes to the other)
  liftDeg: 3, // the centre above eye level
  width: 1.0, // m
  canvas: { w: 768, h: 384 },
  font: { kicker: 26, title: 58, body: 36, action: 32, footer: 28 },
  readS: 1.8, // s the game is held at the start of a ball step
  successS: 1.7, // s the tick shows before the next step
  moveM: 0.8, // m to walk
  turnDeg: 25, // deg to turn
  tipAfter: 2, // failed tries before the tip shows
  passAfter: 4, // failed tries before the step lets you go on anyway ("Let's move on")
  backhandTries: 3, // forehands on the backhand step before it lets you go on
  // s before a step moves on by itself: nothing ever holds the game for good
  // (welcome and done stand the game still; move and turn pass)
  idle: Object.freeze({ welcome: 25, move: 40, turn: 40, done: 20 }),
  ghost: 0.18, // opacity while a ball is live
});
export const WARMUP_STEPS = Object.freeze(['welcome', 'move', 'turn', 'serve', 'forehand', 'backhand', 'done']);
// the steps counted on the progress pills
const COUNTED = Object.freeze(['move', 'turn', 'serve', 'forehand', 'backhand']);
const MODE_OF = Object.freeze({ welcome: 'rally', move: 'rally', turn: 'rally', serve: 'serve', forehand: 'rally', backhand: 'rally', done: 'rally' });
// steps the game stands still for (nothing fed, no toss)
const HELD = Object.freeze({ welcome: true, move: true, turn: true, done: true });

const ACCENT = COLORS.accent;
const GOOD = COLORS.good;
const TIP = COLORS.warn;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// The words of each step for a player: ctx {hand, assist, turnMode, next}
// (next: what starts after the lesson, e.g. "your match against Pemberton").
export function stepText(id, ctx = {}) {
  const racket = ctx.hand === 'left' ? 'left' : 'right';
  const off = racket === 'left' ? 'right' : 'left';
  const R = cap(racket);
  const O = cap(off);
  switch (id) {
    case 'welcome':
      return {
        title: 'Warm-up',
        body: 'Five quick steps before you play: move, turn, serve, forehand, backhand. Each one ticks off when you do it.',
        action: 'Pull a trigger to start',
      };
    case 'move':
      return {
        title: 'Move',
        body: `Push the ${off} thumbstick to walk around the court. Take a few steps in any direction.`,
        tip: 'Push the stick gently: a full push is a sprint.',
      };
    case 'turn':
      return {
        title: 'Turn',
        body: ctx.turnMode === 'smooth' ? `Push the ${racket} thumbstick left or right to turn.` : `Flick the ${racket} thumbstick left or right to turn.`,
        tip: 'You can also just turn your body: the stick is for when your cable or room runs out.',
      };
    case 'serve':
      return {
        title: 'Serve',
        body:
          ctx.assist === 'easy'
            ? `The ball is in your ${off} hand. Press its trigger: the ball goes up and floats down. Swing at it, any way you like.`
            : ctx.assist === 'full'
              ? `The ball is in your ${off} hand. Click its trigger: the ball goes up. Swing up and hit it as it comes down.`
              : `The ball is in your ${off} hand. Lift it and let go, then swing up and hit it as it comes down.`,
        tip:
          ctx.assist === 'easy'
            ? 'Wait for the ball to turn green, then swing at it: overhead, sideways or underarm all work.'
            : 'Toss, wait, then swing up at the ball, not before. Still missing? B / Y › Racket setup › Align to my hand.',
      };
    case 'forehand':
      return {
        title: 'Forehand',
        body:
          ctx.assist === 'easy'
            ? `Your partner feeds a ball to your ${racket} side, and the game walks you to it. When the ball turns green, swing.`
            : `Your partner feeds a ball to your ${racket} side. Let it bounce, then swing through it toward the net.`,
        tip:
          ctx.assist === 'easy'
            ? 'Swing when it turns green, toward where you want it to go. Racket feels off? B / Y › Racket setup › Align to my hand.'
            : 'Stand side-on and start the swing early. Racket feels off? B / Y › Racket setup › Align to my hand.',
      };
    case 'backhand':
      return {
        title: 'Backhand',
        body:
          ctx.assist === 'easy'
            ? `Now one to your ${off} side. When it turns green, swing across your body with the back of the racket.`
            : `Now one to your ${off} side. Turn your shoulders, reach across and swing through.`,
        tip: `Let the ball come to your ${off} side and swing across your body.`,
        forehandTip: `That was a forehand! Stay put, let the ball come to your ${off} side, and hit it with the back of the racket.`,
      };
    case 'done':
      return {
        title: 'You’re ready',
        body: `Next: ${ctx.next || 'your match'}. B / Y opens the menu: Play style, Racket setup and this warm-up are there.`,
        action: 'Pull a trigger to play',
      };
    default:
      return { title: '', body: '' };
  }
}

// What a success says (detail: e.g. the serve's speed).
export function successText(id, detail = '') {
  switch (id) {
    case 'move':
      return { title: 'Nice!', body: 'That’s how you get to the ball.' };
    case 'turn':
      return { title: 'Nice!', body: 'You’ll face the net again at every new point.' };
    case 'serve':
      return { title: 'Great serve!', body: detail ? `${detail}. Next: forehands.` : 'Next: forehands.' };
    case 'forehand':
      return { title: 'Good forehand!', body: detail ? `${detail}. Next: the backhand.` : 'Next: the backhand.' };
    case 'backhand':
      return { title: 'Good backhand!', body: detail ? `${detail}. That’s the lot.` : 'That’s the lot.' };
    case 'backhand-passed':
      return { title: 'Good hitting!', body: 'Those were forehands: try a backhand in a rally when the ball comes to your other side.' };
    case 'passed':
      return { title: 'Let’s move on', body: 'You’ll get plenty more of that in the match.' };
    default:
      return { title: 'Nice!', body: '' };
  }
}

const DEG = Math.PI / 180;
const _head = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class Warmup {
  // actions: see the header
  constructor({ canvas = null, actions = {} } = {}) {
    const { w, h } = WARMUP.canvas;
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: 0 });
    this.material.userData.textures = [this.texture]; // warmGPU uploads it
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WARMUP.width, (WARMUP.width * h) / w), this.material);
    this.mesh.name = 'warmup-panel';
    this.mesh.renderOrder = 905;
    this.mesh.frustumCulled = false;
    this.object3D = new THREE.Group();
    this.object3D.name = 'warmup';
    this.object3D.add(this.mesh);
    this.object3D.visible = false;
    this.actions = actions;

    this.active = false;
    this.index = 0;
    this.phase = 'try'; // 'try' | 'success'
    this.phaseTime = 0;
    this.stepTime = 0;
    this.fails = 0;
    this.forehands = 0; // forehands hit on the backhand step
    this.passed = false; // the step let you go on without the real thing (a backhand step of forehands, or too many tries)
    this.passReason = ''; // 'forehands' | 'tries' | 'time'
    this.detail = '';
    this.ctxText = { hand: 'right', assist: 'easy', turnMode: 'snap', next: '' };
    this.paints = 0;
    this.dirty = false;
    this.completed = []; // ids ticked off this run
    this.passedSteps = []; // ...of them, the ones let go without the real thing (a backhand step of forehands)
    this.skipped = [];
    this._startPos = new THREE.Vector3();
    this._startYaw = 0;
    this._anchored = false;
    this._hitThisBall = false;
    this._yaw = 0;
    this._sideYaw = null; // the panel's offset from your heading (rad), eased between steps
    this._placed = false;
    this._vis = 0;
    this._lastTrigger = false;
    this._safe = true;
    this._shown = { step: '', phase: '', tip: false }; // what the canvas shows
    // a first paint so the texture warmGPU uploads already says something
    this._paint();
  }

  get step() {
    return WARMUP_STEPS[this.index];
  }

  // The game must stand still (main.js ORs it into game.paused).
  get holding() {
    if (!this.active) return false;
    const id = this.step;
    if (HELD[id]) return true;
    if (this.phase === 'success') return false; // the ball you hit flies on
    return (id === 'forehand' || id === 'backhand') && this.stepTime < WARMUP.readS;
  }

  // ctx: {hand, assist, turnMode, next}
  start(ctx = {}) {
    Object.assign(this.ctxText, ctx);
    this.active = true;
    this.completed.length = 0;
    this.passedSteps.length = 0;
    this.skipped.length = 0;
    this.object3D.visible = true;
    this._placed = false;
    this._sideYaw = null;
    this._vis = 0;
    this._go(0);
  }

  // End it early (the menu's End warm-up, a session end). Reports 'skipped'.
  stop(reason = 'skipped') {
    if (!this.active) return;
    this.active = false;
    this.object3D.visible = false;
    this.material.opacity = 0;
    this.actions.feedSide?.(1);
    this.actions.finish?.(reason);
  }

  // A / X: skip the current step (on the end card: play).
  skipStep() {
    if (!this.active) return;
    const id = this.step;
    if (id !== 'welcome' && id !== 'done' && this.phase !== 'success') this.skipped.push(id);
    this._next();
  }

  // The game's events this frame (before the presenter consumes them).
  // head: the head's world pose {position, quaternion} (forehand or backhand).
  observe(events, head = null) {
    if (!this.active || this.phase !== 'try') return;
    const id = this.step;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (id === 'serve') {
        if (e.type === 'serveSpeed' && e.by === NEAR) this._success(`${Math.round(e.kmh)} km/h`);
        else if (e.type === 'tossRetry' && e.by === NEAR) this._fail();
      } else if (id === 'forehand' || id === 'backhand') {
        if (e.type === 'feed') this._hitThisBall = false;
        else if (e.type === 'hit' && e.human && !e.serve && !e.dead) {
          this._hitThisBall = true;
          const kmh = `${Math.round(e.speed * 3.6)} km/h`;
          // the forehand step takes any contact (the feed goes to the
          // forehand); the backhand wants a backhand
          if (id === 'forehand' || this.stroke(e, head) < 0) this._success(kmh);
          else this._forehandOnBackhandStep();
        } else if (e.type === 'decision' && !this._hitThisBall) this._fail();
      }
      if (this.phase !== 'try') return;
    }
  }

  // Once per headset frame. f: {game, head: {position, quaternion} (world),
  // rigYaw, spawning (a spawn fade is running), trigger (a trigger was
  // pressed this frame), camera}. dt: the real frame time.
  update(dt, f) {
    if (!this.active) return;
    const game = f.game;
    this.stepTime += dt;
    this.phaseTime += dt;
    const id = this.step;
    this._safe = isSafe(game);

    if (this.phase === 'try') {
      if (id === 'move' || id === 'turn') {
        if (f.spawning || !this._anchored) {
          this._startPos.copy(f.head.position);
          this._startYaw = f.rigYaw;
          this._anchored = !f.spawning;
        } else if (id === 'move') {
          const dx = f.head.position.x - this._startPos.x;
          const dz = f.head.position.z - this._startPos.z;
          if (dx * dx + dz * dz >= WARMUP.moveM * WARMUP.moveM) this._success();
          else if (this.stepTime > 25 && !this._tipTime) this._tip();
        } else {
          let d = f.rigYaw - this._startYaw;
          d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
          if (Math.abs(d) >= (WARMUP.turnDeg * Math.PI) / 180) this._success();
          else if (this.stepTime > 25 && !this._tipTime) this._tip();
        }
        if (this.phase === 'try' && this.stepTime > WARMUP.idle[id]) this._pass('time'); // never stuck on a stick that does nothing
      } else if ((id === 'welcome' || id === 'done') && ((f.trigger && !this._lastTrigger && this.stepTime > 0.6) || this.stepTime > WARMUP.idle[id])) {
        this._next();
      }
    } else if (this.phase === 'success' && this._safe && this._shown.phase === 'success' && this.phaseTime >= WARMUP.successS) {
      this._next();
    }
    this._lastTrigger = !!f.trigger;
    if (!this.active) return;

    // repaint only at a safe moment (no upload in a rally)
    if (this.dirty && this._safe) this._paint();
    this._place(dt, f.camera, game);
  }

  // ------------------------------------------------------------ internals --

  _go(i) {
    this.index = i;
    this.phase = 'try';
    this.phaseTime = 0;
    this.stepTime = 0;
    this.fails = 0;
    this.forehands = 0;
    this.passed = false;
    this.passReason = '';
    this.detail = '';
    this._tipTime = 0;
    this._anchored = false;
    this._hitThisBall = false;
    const id = this.step;
    this.actions.setMode?.(MODE_OF[id]);
    if (id === 'forehand') this.actions.feedSide?.(1);
    else if (id === 'backhand') this.actions.feedSide?.(-1);
    this.dirty = true;
  }

  _next() {
    const id = this.step;
    if (id === 'done') {
      this.active = false;
      this.object3D.visible = false;
      this.material.opacity = 0;
      this.actions.feedSide?.(1);
      this.actions.finish?.('done');
      return;
    }
    this._go(this.index + 1);
  }

  _success(detail = '') {
    if (this.phase !== 'try') return;
    this.phase = 'success';
    this.phaseTime = 0;
    this.detail = detail;
    this.completed.push(this.step);
    if (this.passed) this.passedSteps.push(this.step);
    this.dirty = true;
    this.actions.cheer?.(this.step);
  }

  _fail() {
    this.fails++;
    if (this.fails >= WARMUP.passAfter) this._pass('tries');
    else if (this.fails >= WARMUP.tipAfter && !this._tipTime) this._tip();
  }

  // Let you go on without the real thing (reason: 'forehands' | 'tries' |
  // 'time'): a lesson must never hold you up.
  _pass(reason) {
    if (this.phase !== 'try') return;
    this.passed = true;
    this.passReason = reason;
    this._success('');
  }

  // A forehand on the backhand step: say so at once; after a few, move on.
  _forehandOnBackhandStep() {
    this.forehands++;
    if (this.forehands >= WARMUP.backhandTries) {
      this._pass('forehands');
      return;
    }
    this._tip();
  }

  // Which stroke a hit was: +1 forehand, -1 backhand. The racket face that
  // met the ball (e.face, from the game) decides; a hit on the frame's edge
  // (face 0) or an event without it goes by the side of the body.
  stroke(e, head) {
    const fh = this.ctxText.hand === 'left' ? 1 : -1; // forehandSign: the palm-side face
    if (e.face) return e.face === fh ? 1 : -1;
    return head ? this._side(e.position, head) : 1;
  }

  _tip() {
    this._tipTime = this.stepTime || 1e-3;
    this.dirty = true;
  }

  // +1: the contact was on your racket side (forehand), -1: across (backhand)
  _side(position, head) {
    _q.copy(head.quaternion);
    _right.set(1, 0, 0).applyQuaternion(_q);
    _right.y = 0;
    if (_right.lengthSq() < 1e-6) return 1;
    _right.normalize();
    _head.copy(position).sub(head.position);
    const lateral = _head.x * _right.x + _head.z * _right.z;
    const racketSide = this.ctxText.hand === 'left' ? -1 : 1;
    return lateral * racketSide > 0.1 ? 1 : -1;
  }

  _place(dt, camera, game) {
    if (!camera) return;
    const e = camera.matrixWorld.elements;
    let fx = -e[8];
    let fz = -e[10];
    if (fx * fx + fz * fz < 1e-6) {
      fx = e[4];
      fz = e[6];
    }
    const target = Math.atan2(fx, fz);
    if (!this._placed) {
      this._yaw = target;
      this._placed = true;
    } else {
      let d = target - this._yaw;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      const rate = Math.abs(d) > 0.7 ? 4 : Math.abs(d) > 0.3 ? 1.5 : 0;
      this._yaw += d * (1 - Math.exp(-rate * dt));
    }
    // to the off-hand side: left for a right-hander (yaw grows to the left);
    // on the backhand step to the racket side, where the ball isn't coming
    const off = this.ctxText.hand === 'left' ? -1 : 1;
    const sideYaw = (this.step === 'backhand' ? -off : off) * WARMUP.yawDeg * DEG;
    if (this._sideYaw === null) this._sideYaw = sideYaw;
    else if (this._sideYaw !== sideYaw) {
      const v = this._sideYaw + (sideYaw - this._sideYaw) * (1 - Math.exp(-dt * 4));
      this._sideYaw = Math.abs(v - sideYaw) < 1e-3 ? sideYaw : v;
    }
    const yaw = this._yaw + this._sideYaw;
    const lift = (WARMUP.liftDeg * Math.PI) / 180;
    const horiz = WARMUP.dist * Math.cos(lift);
    const o = this.object3D;
    o.position.set(e[12] + Math.sin(yaw) * horiz, e[13] + WARMUP.dist * Math.sin(lift), e[14] + Math.cos(yaw) * horiz);
    _head.set(e[12], e[13], e[14]);
    o.lookAt(_head);
    // a ghost while a ball is in play, never hiding it
    const ghost = game && (game.state === 'live' || (game.state === 'toss' && game.server === NEAR) || !this._safe);
    const want = ghost ? WARMUP.ghost : 1;
    if (this._vis !== want) {
      const v = this._vis + (want - this._vis) * (1 - Math.exp(-dt * (ghost ? 12 : 5)));
      this._vis = Math.abs(v - want) < 0.004 ? want : v;
      this.material.opacity = this._vis;
    }
  }

  _paint() {
    this.dirty = false;
    this.paints++;
    const id = this.step;
    const tip = this._tipTime > 0 && this.phase === 'try';
    this._shown.step = id;
    this._shown.phase = this.phase;
    this._shown.tip = tip;
    if (this.phase === 'success') this.phaseTime = 0; // the tick shows for successS from now
    const g = this.ctx;
    const { w: W, h: H } = WARMUP.canvas;
    const F = WARMUP.font;
    const success = this.phase === 'success';
    const t = success ? successText(this.passed ? (this.passReason === 'forehands' ? 'backhand-passed' : 'passed') : id, this.detail) : stepText(id, this.ctxText);
    g.clearRect(0, 0, W, H);
    g.textBaseline = 'middle';
    // panel
    g.fillStyle = 'rgba(8, 13, 23, 0.9)';
    roundRect(g, 0, 0, W, H, 28);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = success ? 'rgba(126, 224, 138, 0.7)' : 'rgba(255,255,255,0.14)';
    roundRect(g, 1.5, 1.5, W - 3, H - 3, 27);
    g.stroke();
    const x = 40;
    // kicker and progress
    const n = COUNTED.indexOf(id);
    g.textAlign = 'left';
    g.font = `800 ${F.kicker}px ${FONT}`;
    g.fillStyle = ACCENT;
    g.fillText(n >= 0 ? `WARM-UP · STEP ${n + 1} OF ${COUNTED.length}` : 'WARM-UP', x, 40);
    for (let k = 0; k < COUNTED.length; k++) {
      const done = this.completed.includes(COUNTED[k]);
      const skipped = this.skipped.includes(COUNTED[k]);
      const cur = COUNTED[k] === id;
      const px = W - 40 - (COUNTED.length - k) * 46 + 6;
      const passed = done && this.passedSteps.includes(COUNTED[k]);
      g.fillStyle = passed ? 'rgba(126, 224, 138, 0.5)' : done ? GOOD : cur ? ACCENT : skipped ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.24)';
      roundRect(g, px, 33, 38, 12, 6);
      g.fill();
    }
    // title (with a tick on success)
    let tx = x;
    if (success) {
      const cx = x + 26;
      const cy = 104;
      g.fillStyle = GOOD;
      g.beginPath();
      g.arc(cx, cy, 26, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0b1a0e';
      g.lineWidth = 7;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(cx - 12, cy + 1);
      g.lineTo(cx - 3, cy + 10);
      g.lineTo(cx + 13, cy - 9);
      g.stroke();
      tx = x + 70;
    }
    g.font = `800 ${F.title}px ${FONT}`;
    g.fillStyle = success ? GOOD : '#ffffff';
    g.fillText(t.title, tx, 104, W - tx - 40);
    // body (or the tip)
    g.font = `600 ${F.body}px ${FONT}`;
    // with a tip, the instruction shrinks to its first sentence (read twice already)
    const body = tip ? t.body.split(/(?<=\.)\s/)[0] : t.body;
    const lines = wrap(g, body, W - 2 * x, tip ? 1 : 4);
    let y = 166;
    g.fillStyle = '#e2e9f1';
    for (const l of lines) {
      g.fillText(l, x, y, W - 2 * x);
      y += F.body + 9;
    }
    if (tip) {
      const st = stepText(id, this.ctxText);
      const fhTip = this.forehands > 0 && st.forehandTip;
      const tipText = fhTip ? st.forehandTip : `Tip: ${st.tip || ''}`;
      g.font = `700 ${F.body - 4}px ${FONT}`;
      g.fillStyle = TIP;
      const tl = wrap(g, tipText, W - 2 * x, 3);
      for (const l of tl) {
        g.fillText(l, x, y, W - 2 * x);
        y += F.body + 1;
      }
    }
    // the action, or the footer
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(3, H - 62, W - 6, 2);
    if (t.action && !success) {
      g.font = `800 ${F.action}px ${FONT}`;
      g.fillStyle = ACCENT;
      g.fillText(t.action, x, H - 31, W - 2 * x - 200);
      g.textAlign = 'right';
      g.font = `600 ${F.footer}px ${FONT}`;
      g.fillStyle = '#9fb0c4';
      g.fillText(id === 'welcome' ? 'A / X  skip' : 'B / Y  menu', W - x, H - 31);
    } else {
      g.font = `600 ${F.footer}px ${FONT}`;
      g.fillStyle = '#9fb0c4';
      g.fillText(success ? 'Next step coming up…' : 'A / X  skip this step   ·   B / Y  menu', x, H - 31, W - 2 * x);
    }
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

// No upload now: not during play, not during your toss, not with a dead ball
// still flying at you.
function isSafe(game) {
  if (!game) return true;
  if (game.paused) return true;
  if (game.state === 'live') return false;
  if (game.state === 'toss' && game.server === NEAR) return false;
  if (game.ballHeld === null && game.ballInPlay && game.ball && game.ball.state.velocity.z > 0.3) return false;
  return true;
}

function wrap(g, text, maxW, max) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && g.measureText(t).width > maxW && lines.length < max - 1) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
