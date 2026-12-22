// The officials' life between and during points (round 9): the chair
// umpire, the eight line judges and the eight ball kids were posed statues
// (only their heads turned to the ball). They are still part of the venue's
// one merged mesh (figures.js marks their parts, stadium.js's venue shader
// moves them from four uniform arrays): no new mesh, no new draw, no
// allocation per frame; update() is ~17 small loops of arithmetic
// (< 0.01 ms).
//
//   line judges  lean forward (OFFICIALS.lean) as the ball comes toward the
//                corner of the court they watch, and on a close call (the
//                game's 'bounce' with close: within 12 cm of a line) the
//                judge nearest the mark signals it: OUT, an arm straight out
//                to the side away from the court; IN ("safe"), both arms
//                held out in front, low. The signal is the call the game
//                made (bounce.inCourt), so it never disagrees with it.
//   the umpire   follows the ball with the head (the venue shader's head
//                turn, as before), leans in a little during a point and
//                looks down at the tablet between points.
//   ball kids    kneel at the net posts and stand at the back fence, hands
//                behind the back (their posed rest). After a point that
//                ended in the net, the kid at that post on the ball's side
//                runs crouched along the net to it, stoops to pick it up and
//                runs back — only when the run fits in the time before the
//                next point can start (the game's own pause after the point,
//                less a margin): play is never held for it. The ball is not
//                drawn once picked up (presenter: ballTaken), until the
//                pause is over (any state but pointOver) or the next decision
//                (round 9 final: Rally practice and the ball machine have no
//                restart / serveReady between balls). A run cut short (you
//                skip the pause and toss at once) eases back to the post
//                over OFFICIALS.kid.back s instead of a jump.
//   everyone     is still during the serve's motion (state 'toss', the
//                ball up to the contact): at rest (they are by then: the
//                signals and the run end inside the pause after a point,
//                the umpire looks up while the server gets ready) and held.
//
// Rig indices (figures.js `rig`): 0 the umpire, 1-8 the line judges
// (layout.js LINE_CHAIRS order), 9-16 the ball kids (BALL_KIDS order).
import { COURT } from '../core/constants.js';
import { hypot2 } from '../physics/hypot.js';
import { LINE_CHAIRS, BALL_KIDS } from './layout.js';

export const RIG = Object.freeze({ umpire: 0, judge0: 1, kid0: 1 + LINE_CHAIRS.length, count: 1 + LINE_CHAIRS.length + BALL_KIDS.length });

export const OFFICIALS = Object.freeze({
  lean: Object.freeze({ max: 0.32, near: 2.5, far: 8, tau: 0.22 }), // rad; m from the watched corner (full / none); s
  signal: Object.freeze({ hold: 1.0, up: 0.14, down: 0.22 }), // s (all of it inside the shortest pause after a point, 1.5 s)
  out: Object.freeze({ raise: 0.85, swing: 1.25 }), // rad: the OUT arm raised level and swung out to the side
  safe: Object.freeze({ raise: 0.75, swing: -0.3 }), // rad: both arms level in front, crossing a little
  umpire: Object.freeze({ tablet: 0.42, lean: 0.12, tau: 0.3, up: 1.0 }), // rad (head pitch between points), rad, s, s
  kid: Object.freeze({ speed: 5.0, pick: 0.5, margin: 0.3, rise: 0.17, lean: 0.5, stoop: 1.0, stride: 3.4, legSwing: 0.55, armSwing: 0.6, maxRun: 6.6, back: 0.3 }), // back: s, a cut-short run's ease back to the post (<= 0.35)
});

const N = RIG.count;

// The venue material's rig uniforms (stadium.js createVenueMaterial): per
// rigged figure, uRigC (its hip in the world, its yaw: set once the venue is
// built), uRigP (lean, head pitch, rise, leg swing: rad, rad, m, rad), uRigA
// (arm 0 raised forward, arm 0 swung out, the same for arm 1: rad), uRigT
// (dx, dz: m, the figure carried along the court).
// Each is a flat Float32Array of N vec4s (three uploads a flat array as it
// is): writing a number into it allocates nothing, where a Vector4's
// fields boxed a few doubles a frame.
export function rigUniforms() {
  const arr = () => new Float32Array(N * 4);
  return { uRigC: { value: arr() }, uRigP: { value: arr() }, uRigA: { value: arr() }, uRigT: { value: arr() } };
}
// a rigged figure's hip (world) and yaw into uRigC (the venue, once built)
export function setRigHip(uniforms, i, hip, yaw) {
  const c = uniforms.uRigC.value;
  c[i * 4] = hip.x;
  c[i * 4 + 1] = hip.y;
  c[i * 4 + 2] = hip.z;
  c[i * 4 + 3] = yaw;
}

// the corner of the court each judge watches (x, z), and which way is "out" from there (its arm: 0 or 1)
const WATCH = LINE_CHAIRS.map((c) => {
  const sx = Math.sign(c.x);
  const sz = Math.sign(c.z);
  const back = Math.abs(c.z) > COURT.halfLength;
  return { x: sx * COURT.singlesHalf, z: sz * (back ? COURT.halfLength : COURT.serviceLine) };
});
// a judge's arm away from the court: the arm on the -x side of its own frame is arm 0
function outArm(chair) {
  // the figure's local +x in the world is (cos yaw, 0, -sin yaw); away from the court's middle
  const lx = Math.cos(chair.yaw) * -chair.x + -Math.sin(chair.yaw) * -chair.z;
  return lx > 0 ? 0 : 1; // the middle on its +x side: the arm on -x points away
}
const OUT_ARM = LINE_CHAIRS.map(outArm);

export class OfficialsLife {
  constructor(uniforms = rigUniforms()) {
    this.u = uniforms;
    // the state (written to the uniforms each frame)
    this.lean = new Float32Array(N);
    this.pitch = new Float32Array(N);
    this.rise = new Float32Array(N);
    this.leg = new Float32Array(N);
    this.arms = new Float32Array(N * 4);
    this.dx = new Float32Array(N);
    this.dz = new Float32Array(N);
    // signals: which judge, its kind (1 out, 2 safe), its clock
    this.signalJudge = -1;
    this.signalKind = 0;
    this.signalT = 0;
    this.signals = 0; // (tests, the report)
    this.lastSignal = { judge: -1, kind: '', inCourt: false }; // (reused: nothing allocated in play)
    // the ball kid's run: which kid (-1 none), its phase clock, the run's length (m, signed along x), its plan (s)
    this.runKid = -1;
    this.runT = 0;
    this.runX = 0;
    this.runDur = 0;
    this.runs = 0;
    this.runsSkipped = 0;
    // (round 9 final) a run cut short: that kid eases back to its post (-1 none), from x, its clock
    this.backKid = -1;
    this.backX = 0;
    this.backT = 0;
    this.ballTaken = false; // the kid has the ball: it is not drawn
    this.still = false; // the serve: everyone still
    this.moving = false; // anything off its rest this frame (tests)
  }

  // Each frame, before the presenter consumes the game's events.
  update(dt, game) {
    if (!game) return;
    const state = game.state;
    const live = state === 'live';
    const serving = state === 'toss';
    this.still = serving;
    // the events of this frame
    const ev = game.events;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'bounce' && e.close && e.live) this._signal(e);
      else if (e.type === 'decision') {
        // (round 9 final) a new decision: a new ball to draw (the last one's pick-up is over)
        this.ballTaken = false;
        if (e.decision && e.decision.reason === 'net') this._planRun(game);
      } else if (e.type === 'restart' || e.type === 'serveReady') this.ballTaken = false;
    }
    // (round 9 final) the kid has the ball only in the pause after a point (Rally practice and the
    // ball machine emit no restart / serveReady: their next ball was never drawn)
    if (state !== 'pointOver') this.ballTaken = false;
    if (serving) {
      this._rest();
      this._back(dt);
      this._write();
      return;
    }
    const k = dt > 0 ? 1 - Math.exp(-dt / OFFICIALS.lean.tau) : 0;
    // line judges: lean in as the ball comes toward their corner (a live ball)
    const ball = game.ballInPlay && game.ball ? game.ball.state.position : null;
    const L = OFFICIALS.lean;
    for (let j = 0; j < LINE_CHAIRS.length; j++) {
      const r = RIG.judge0 + j;
      let want = 0;
      if (live && ball) {
        const d = hypot2(ball.x - WATCH[j].x, ball.z - WATCH[j].z); // (allocation-free: Math.hypot boxes its arguments)
        const t = Math.min(1, Math.max(0, (L.far - d) / (L.far - L.near)));
        want = L.max * t * t * (3 - 2 * t);
      }
      if (this.signalJudge === j) want = Math.max(want, L.max * 0.5);
      this.lean[r] += (want - this.lean[r]) * k;
      // the arms: the signal, else at rest
      let a0f = 0;
      let a0s = 0;
      let a1f = 0;
      let a1s = 0;
      if (this.signalJudge === j) {
        const S = OFFICIALS.signal;
        const t = this.signalT;
        const w = t < S.up ? t / S.up : t < S.up + S.hold ? 1 : Math.max(0, 1 - (t - S.up - S.hold) / S.down);
        if (this.signalKind === 1) {
          const f = OFFICIALS.out.raise * w;
          const s = OFFICIALS.out.swing * w;
          if (OUT_ARM[j] === 0) {
            a0f = f;
            a0s = s;
          } else {
            a1f = f;
            a1s = s;
          }
        } else {
          a0f = a1f = OFFICIALS.safe.raise * w;
          a0s = a1s = OFFICIALS.safe.swing * w;
        }
      }
      const o = r * 4;
      this.arms[o] = a0f;
      this.arms[o + 1] = a0s;
      this.arms[o + 2] = a1f;
      this.arms[o + 3] = a1s;
    }
    if (this.signalJudge >= 0) {
      this.signalT += dt;
      const S = OFFICIALS.signal;
      if (this.signalT >= S.up + S.hold + S.down) this.signalJudge = -1;
    }
    // the umpire: in a point, leaning in; between points, eyes on the tablet
    const U = OFFICIALS.umpire;
    const ku = dt > 0 ? 1 - Math.exp(-dt / U.tau) : 0;
    // (looks up again in the pause's last OFFICIALS.umpire.up s: by the serve the head is level)
    const between = (state === 'pointOver' && game.stateTime < (game._overTime || 0) - U.up) || state === 'matchOver' || state === 'drillOver';
    this.pitch[RIG.umpire] += ((between ? U.tablet : 0) - this.pitch[RIG.umpire]) * ku;
    this.lean[RIG.umpire] += ((between ? 0 : U.lean) - this.lean[RIG.umpire]) * ku;
    // the ball kid's run
    this._run(dt, game);
    this._back(dt);
    this._write();
  }

  // a close call: the judge nearest the mark signals the call the game made
  _signal(e) {
    const p = e.position;
    let best = -1;
    let bd = Infinity;
    for (let j = 0; j < LINE_CHAIRS.length; j++) {
      const d = hypot2(p.x - WATCH[j].x, p.z - WATCH[j].z);
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    this.signalJudge = best;
    this.signalKind = e.inCourt ? 2 : 1;
    this.signalT = 0;
    this.signals++;
    const L = this.lastSignal;
    L.judge = best;
    L.kind = this.signalKind === 1 ? 'out' : 'safe';
    L.inCourt = !!e.inCourt;
  }

  // A point that ended in the net: the kid at the post on the ball's side
  // runs for it, if the run (there, stoop, back) fits in the pause after the
  // point; else the ball waits for the next point (it goes back to the server).
  _planRun(game) {
    if (this.runKid >= 0 || !game.ball) return;
    const p = game.ball.state.position;
    if (Math.abs(p.z) > 1.5 || Math.abs(p.x) > COURT.doublesHalf + 1) return;
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < BALL_KIDS.length; i++) {
      const k = BALL_KIDS[i];
      if (k.pose !== 'kneel' || Math.sign(k.z) !== (p.z >= 0 ? 1 : -1)) continue;
      const d = Math.abs(k.x - p.x);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) return;
    const K = OFFICIALS.kid;
    const dist = Math.max(0, bd - 0.35); // (stops short of the ball, reaches for it)
    const dur = (2 * dist) / K.speed + K.pick;
    const left = (game._overTime || 0) - (game.stateTime || 0) - K.margin;
    if (dist > K.maxRun || dur > left) {
      this.runsSkipped++;
      return;
    }
    this.runKid = best;
    this.runT = 0;
    this.runX = (p.x > BALL_KIDS[best].x ? 1 : -1) * dist;
    this.runDur = dur;
    this.runs++;
  }

  _run(dt, game) {
    const K = OFFICIALS.kid;
    if (this.runKid < 0) return;
    const r = RIG.kid0 + this.runKid;
    // a new point started (you skipped the pause): back to the post, eased (_back), never holding play
    if (game.state === 'toss' || game.state === 'live') {
      this._startBack();
      return;
    }
    const legT = Math.abs(this.runX) / K.speed;
    // the pause cut short (A / X skips the wait): straight back from where it is
    if (game.state !== 'pointOver' && this.runT < legT + K.pick) {
      const k = this.runT < legT ? this.runT / legT : 1; // (how far out it got)
      this.runT = legT + K.pick + (1 - k) * legT;
    }
    this.runT += dt;
    const t = this.runT;
    let x;
    let run = 1;
    let stoop = 0;
    if (t < legT) x = (t / legT) * this.runX;
    else if (t < legT + K.pick) {
      x = this.runX;
      run = 0;
      const u = (t - legT) / K.pick;
      stoop = Math.sin(Math.PI * u);
      if (u > 0.5) this.ballTaken = true;
    } else if (t < 2 * legT + K.pick) x = (1 - (t - legT - K.pick) / legT) * this.runX;
    else {
      this._endRun();
      return;
    }
    const sw = Math.sin(t * K.stride * Math.PI * 2);
    this.dx[r] = x;
    this.dz[r] = 0;
    this.rise[r] = run * K.rise;
    this.lean[r] = run * K.lean + stoop * K.stoop;
    this.leg[r] = run * K.legSwing * sw;
    const o = r * 4;
    this.arms[o] = run * K.armSwing * -sw + stoop * 0.9;
    this.arms[o + 2] = run * K.armSwing * sw + stoop * 0.9;
  }

  // A run cut short: that kid eases back from where it is (_back).
  _startBack() {
    const r = RIG.kid0 + this.runKid;
    if (this.backKid >= 0 && this.backKid !== this.runKid) this._clearKid(this.backKid);
    this.backKid = this.runKid;
    this.backX = this.dx[r];
    this.backT = 0;
    this.runKid = -1;
    if (this.backX === 0) {
      this._clearKid(this.backKid);
      this.backKid = -1;
    }
  }

  // The kid easing back to its post: running, its stride fading, over OFFICIALS.kid.back s.
  _back(dt) {
    if (this.backKid < 0) return;
    const K = OFFICIALS.kid;
    this.backT += dt;
    const u = Math.min(1, this.backT / K.back);
    if (u >= 1) {
      this._clearKid(this.backKid);
      this.backKid = -1;
      return;
    }
    const s = 1 - u * u * (3 - 2 * u);
    const r = RIG.kid0 + this.backKid;
    const sw = Math.sin(this.backT * K.stride * Math.PI * 2);
    this.dx[r] = this.backX * s;
    this.dz[r] = 0;
    this.rise[r] = K.rise * s;
    this.lean[r] = K.lean * s;
    this.leg[r] = K.legSwing * sw * s;
    const o = r * 4;
    this.arms[o] = K.armSwing * -sw * s;
    this.arms[o + 1] = 0;
    this.arms[o + 2] = K.armSwing * sw * s;
    this.arms[o + 3] = 0;
  }

  _clearKid(kid) {
    const r = RIG.kid0 + kid;
    this.dx[r] = this.dz[r] = this.rise[r] = this.lean[r] = this.leg[r] = 0;
    this.arms.fill(0, r * 4, r * 4 + 4);
  }

  _endRun() {
    const r = RIG.kid0 + this.runKid;
    this.dx[r] = this.dz[r] = this.rise[r] = this.lean[r] = this.leg[r] = 0;
    this.arms.fill(0, r * 4, r * 4 + 4);
    this.runKid = -1;
  }

  // the serve: everyone at rest at once (a run cut short eases back: _back after this)
  _rest() {
    if (this.runKid >= 0) this._startBack();
    this.signalJudge = -1;
    this.lean.fill(0);
    this.pitch.fill(0);
    this.rise.fill(0);
    this.leg.fill(0);
    this.arms.fill(0);
    this.dx.fill(0);
    this.dz.fill(0);
  }

  _write() {
    const P = this.u.uRigP.value;
    const A = this.u.uRigA.value;
    const T = this.u.uRigT.value;
    let moving = false;
    for (let r = 0; r < N; r++) {
      const o = r * 4;
      P[o] = this.lean[r];
      P[o + 1] = this.pitch[r];
      P[o + 2] = this.rise[r];
      P[o + 3] = this.leg[r];
      A[o] = this.arms[o];
      A[o + 1] = this.arms[o + 1];
      A[o + 2] = this.arms[o + 2];
      A[o + 3] = this.arms[o + 3];
      T[o] = this.dx[r];
      T[o + 1] = this.dz[r];
      if (this.lean[r] > 1e-3 || this.pitch[r] > 1e-3 || this.rise[r] > 1e-4 || this.dx[r] !== 0 || this.arms[o] !== 0 || this.arms[o + 1] !== 0 || this.arms[o + 2] !== 0 || this.arms[o + 3] !== 0) moving = true;
    }
    this.moving = moving;
  }

  // a new game (a restart, another match): everyone at rest
  reset() {
    this._rest();
    if (this.backKid >= 0) this._clearKid(this.backKid);
    this.backKid = -1;
    this.ballTaken = false;
    this._write();
  }
}
