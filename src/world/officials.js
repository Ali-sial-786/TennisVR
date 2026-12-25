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
//                behind the back (their posed rest), shifting a little
//                between points. After a point the kid nearest a dead ball
//                by the net (their side of it) or behind a baseline sprints
//                to it, stoops, picks it up and runs back, turning as they
//                go: a real run (thighs, knees, arms: legAngles is where it
//                starts from). It sets off only when the ball can be in hand
//                before the pause after the point is over (the game's own:
//                play is never held for it) and the kid home within
//                OFFICIALS.kid.after s more, before anyone can have tossed.
//                The ball is not drawn once picked up (presenter:
//                ballTaken), until the pause is over (any state but
//                pointOver) or the next decision (round 9 final: Rally
//                practice and the ball machine have no restart / serveReady
//                between balls). A run cut short (you skip the pause and toss
//                at once) eases back to the post over OFFICIALS.kid.back s
//                instead of a jump.
//   everyone     is still during the serve's motion (state 'toss', the
//                ball up to the contact): at rest (they are by then: the
//                signals and the run end inside the pause after a point,
//                the umpire looks up while the server gets ready) and held.
//
//   the stance   (sixth audit: they held one pose for five seconds and more) under all of it, each in their own
//                time: a slow shift of weight, a turn of the body, held a while, back again; the line judges
//                lean in while the server gets ready and look along their line, not at the ball, for the serve
//                and whenever the ball comes near it; the photographers hold the camera at the eye through a
//                point and let it down between points, one after the other. During the serve's motion the
//                stance is held as it is: nothing moves.
//
// Rig indices (figures.js `rig`): 0 the umpire, 1-8 the line judges
// (layout.js LINE_CHAIRS order), 9-16 the ball kids (BALL_KIDS order),
// 17-19 the photographers, 20 the steward by the tunnel.
import { COURT } from '../core/constants.js';
import { hypot2 } from '../physics/hypot.js';
import { LINE_CHAIRS, BALL_KIDS, PHOTOGRAPHERS, SUN_DIR } from './layout.js';
import { courtSun, SHADOW_LEVEL } from './sunlight.js';
import { kneelPose, standingPose, legAngles } from './figures.js';

const PHOTO0 = 1 + LINE_CHAIRS.length + BALL_KIDS.length;
const TAU = Math.PI * 2;
export const RIG = Object.freeze({ umpire: 0, judge0: 1, kid0: 1 + LINE_CHAIRS.length, photo0: PHOTO0, steward: PHOTO0 + PHOTOGRAPHERS.length, count: PHOTO0 + PHOTOGRAPHERS.length + 1 });

export const OFFICIALS = Object.freeze({
  lean: Object.freeze({ max: 0.32, near: 2.5, far: 8, tau: 0.22 }), // rad; m from the watched corner (full / none); s
  signal: Object.freeze({ hold: 1.0, up: 0.14, down: 0.22 }), // s (all of it inside the shortest pause after a point, 1.5 s)
  out: Object.freeze({ raise: 0.85, swing: 1.25 }), // rad: the OUT arm raised level and swung out to the side
  safe: Object.freeze({ raise: 0.75, swing: -0.3 }), // rad: both arms level in front, crossing a little
  umpire: Object.freeze({ tablet: 0.42, lean: 0.12, tau: 0.3, up: 1.0 }), // rad (head pitch between points), rad, s, s
  // m/s, m/s2; s to pick up (in hand halfway); s kept before the pause's end; s the way back may run on into the
  // next point's preparations (a match: the fastest server is at the line for longer); s to settle at the post;
  // back: s, a cut-short run's ease back to the post (<= 0.35)
  kid: Object.freeze({ speed: 6.2, accel: 20, pick: 0.4, margin: 0.05, after: 1.8, settle: 0.3, back: 0.3, stride: 2.7, lean: 0.24, hip: 0.86 }),
  // where a dead ball is a kid's: beside the net, or behind a baseline (m, |z| from; more behind you, who are standing there)
  fetch: Object.freeze({ net: 1.9, far: 14.2, near: 15.2, slowNet: 4, slowBack: 2.8, reach: 0.3 }),
});

// The stance: lean and turn (rad) of the weight shifts, per role; their slowest period (s); how far a judge leans in
// for the serve; how far a photographer's arms come down with the camera and the head after it (rad)
export const STANCE = Object.freeze({
  lean: Object.freeze({ umpire: 0.06, judge: 0.085, kid: 0.07, photo: 0.045, steward: 0.075 }),
  turn: Object.freeze({ umpire: 0.06, judge: 0.13, kid: 0.17, photo: 0.08, steward: 0.3 }),
  period: 7.5,
  serve: 0.2,
  camera: Object.freeze({ down: 0.95, pitch: 0.34, tau: 0.16, after: 0.7, apart: 0.55 }),
});
// A weight shift: from one side to the other and held there (-1..1, a sine with flat tops).
const shift = (a) => {
  const s = Math.sin(a);
  return (1.35 * s) / (0.35 + Math.abs(s));
};

const N = RIG.count;

// The venue material's rig uniforms (stadium.js createVenueMaterial): per
// rigged figure, uRigC (its hip in the world, its yaw: set once the venue is
// built), uRigP (lean, head pitch, rise, turn: rad, rad, m, rad), uRigA
// (arm 0 raised forward, arm 0 swung out, the same for arm 1: rad), uRigT
// (dx, dz: m, the figure carried along the court; z: where the head is held, headHold; w: how much more or less
// day sun it has there than at its post), uRigL (each leg's thigh about the
// hip and shin about the knee, rad from the pose's rest).
// Each is a flat Float32Array of N vec4s (three uploads a flat array as it
// is): writing a number into it allocates nothing, where a Vector4's
// fields boxed a few doubles a frame.
export function rigUniforms() {
  const arr = () => new Float32Array(N * 4);
  return { uRigC: { value: arr() }, uRigP: { value: arr() }, uRigA: { value: arr() }, uRigT: { value: arr() }, uRigL: { value: arr() } };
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
// where along its line each judge looks, from the way its chair faces (rad)
const LINE_YAW = LINE_CHAIRS.map((c, j) => {
  const a = Math.atan2(WATCH[j].x - c.x, WATCH[j].z - c.z) - c.yaw;
  return Math.max(-1.1, Math.min(1.1, Math.atan2(Math.sin(a), Math.cos(a))));
});
const ROLE = Array.from({ length: N }, (_, r) => (r === RIG.umpire ? 'umpire' : r < RIG.kid0 ? 'judge' : r < RIG.photo0 ? 'kid' : r < RIG.steward ? 'photo' : 'steward'));
const SWAY_LEAN = Float64Array.from(ROLE, (k) => STANCE.lean[k]);
const SWAY_TURN = Float64Array.from(ROLE, (k) => STANCE.turn[k]);
// uRigT.z: 0 the head follows the play; else 100 x how much of it is held (0..1, whole steps) + where, from the
// figure's own front (rad / 2 pi + 0.5) (stadium.js headTurn)
const headHold = (w, yaw) => (w < 0.005 ? 0 : Math.round(w * 100) + Math.min(0.99, Math.max(0.01, yaw / TAU + 0.5)));

// a ball kid: which way its pose faces, how high its hip is, its lean and its legs' angles at rest
const POSES = { kneel: kneelPose(), stand: standingPose({ hands: 'behind', spread: 0.13 }) }; // (as stadium.js poses them)
const KIDS = BALL_KIDS.map((k) => {
  const p = POSES[k.pose];
  return { x: k.x, z: k.z, yaw: k.yaw, net: k.pose === 'kneel', legs: legAngles(p), hip: p.hip.y, lean: p.lean };
});
// a kid's sun is baked at the post: the change of it where they have run to, at the chest (the stand's shade)
const CHEST = 0.8 / SUN_DIR.y;
const sunAt = (x, z) => (1 - SHADOW_LEVEL) * courtSun(x - SUN_DIR.x * CHEST, z - SUN_DIR.z * CHEST);
let KID_SUN = null; // (at each post: made with the officials, at load)
const kidSun = (i, dx, dz) => sunAt(BALL_KIDS[i].x + dx, BALL_KIDS[i].z + dz) - KID_SUN[i];
const KID_SCALE = 0.86;
const wrap = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);

export class OfficialsLife {
  constructor(uniforms = rigUniforms()) {
    KID_SUN ||= BALL_KIDS.map((k) => sunAt(k.x, k.z));
    this.u = uniforms;
    // the state (written to the uniforms each frame)
    this.lean = new Float32Array(N);
    this.pitch = new Float32Array(N);
    this.rise = new Float32Array(N);
    this.leg = new Float32Array(N); // 0 at rest .. 1 on their feet and running
    this.legs = new Float32Array(N * 4); // uRigL
    this.yaw = new Float32Array(N);
    this.arms = new Float32Array(N * 4);
    this.dx = new Float32Array(N);
    this.dz = new Float32Array(N);
    // signals: which judge, its kind (1 out, 2 safe), its clock
    this.signalJudge = -1;
    this.signalKind = 0;
    this.signalT = 0;
    this.signals = 0; // (tests, the report)
    this.lastSignal = { judge: -1, kind: '', inCourt: false }; // (reused: nothing allocated in play)
    // the ball kid's run: which kid (-1 none), its phase (0 out, 1 picking up, 2 back, 3 settling) and that phase's
    // clock, its speed, its stride, how far it stoops; whether the dead ball is still to be looked at
    this.runKid = -1;
    this.runPhase = 0;
    this.runT = 0;
    this.runV = 0;
    this.runStride = 0;
    this.runStoop = 0;
    this.watch = false;
    this.watchNet = false; // (it is there for the taking: counted once if nobody can)
    this.idle = 0; // the kids' small movements between points, 0..1
    this.idleT = 0;
    this.runs = 0;
    this.runsSkipped = 0;
    // (round 9 final) a run cut short: that kid eases back to its post (-1 none), from x, its clock
    this.backKid = -1;
    this.backX = 0;
    this.backZ = 0;
    this.backYaw = 0;
    this.backT = 0;
    this.ballTaken = false; // the kid has the ball: it is not drawn
    this.ballPicked = false; // (this run's kid has it, whatever is drawn)
    this.still = false; // the serve: everyone still
    this.statues = false; // (world.js setOfficialsStatic: the shader without the rig)
    this.moving = false; // anything off its rest this frame (tests)
    // the stance (over the state above, _stance): lean, turn, how much of the head is held to the line or the camera,
    // the camera down (0 at the eye .. 1)
    this.sLean = new Float32Array(N);
    this.sTurn = new Float32Array(N);
    this.held = new Float32Array(N);
    this.camera = new Float32Array(PHOTOGRAPHERS.length);
    this.stanceT = 0;
    this.ready = 0; // the judges set for the serve, 0..1
    this.quietT = 0; // s since the point ended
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
        this.watch = !!e.decision;
        this.watchNet = true;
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
    // the ball kids: a run, and small movements between points
    this._stance(dt, state, ball);
    if (this.watch) this._planRun(game);
    this._run(dt, game);
    this._idle(dt, state);
    this._back(dt);
    this._write();
  }

  // The slow movements under everything else (not during the serve's motion: update returns before it).
  _stance(dt, state, ball) {
    if (!(dt > 0)) return;
    this.stanceT += dt;
    const t = (this.stanceT * TAU) / STANCE.period;
    const live = state === 'live';
    const between = state === 'pointOver' || state === 'matchOver' || state === 'drillOver';
    this.quietT = between ? this.quietT + dt : 0;
    const k = 1 - Math.exp(-dt / 0.45);
    // set for the serve; in the rally half of it (leaning in is then the ball's, above)
    this.ready += ((state === 'ready' ? 1 : live ? 0.35 : 0) - this.ready) * k;
    const calm = live ? 0.55 : 1; // (behind a ball in play: smaller)
    for (let r = 0; r < N; r++) {
      const a = t * (0.72 + 0.083 * ((r * 5) % 7)) + r * 2.4;
      let lean = SWAY_LEAN[r] * calm * shift(a);
      let turn = SWAY_TURN[r] * calm * shift(0.61 * a + 1.3 * r);
      if (r >= RIG.judge0 && r < RIG.kid0) {
        lean = lean * (1 - 0.7 * this.ready) + STANCE.serve * this.ready;
        turn *= 1 - this.ready;
        // the head: along the line for the serve and with the ball near it
        const j = r - RIG.judge0;
        let w = state === 'ready' ? 1 : 0;
        if (live && ball) {
          const d = hypot2(ball.x - WATCH[j].x, ball.z - WATCH[j].z);
          w = d < 3 ? 1 : d < 5.5 ? (5.5 - d) / 2.5 : 0;
        }
        this.held[r] += (w - this.held[r]) * (1 - Math.exp(-dt / 0.12));
      } else if (r >= RIG.photo0 && r < RIG.steward) {
        // down some time after the point, each in turn, up again as the next one is about to be served; one of them
        // keeps shooting (another every point or so)
        const C = STANCE.camera;
        const i = r - RIG.photo0;
        const down = between && i !== Math.floor(this.stanceT / 11) % PHOTOGRAPHERS.length && this.quietT > C.after + i * C.apart ? 1 : 0;
        this.camera[i] += (down - this.camera[i]) * (1 - Math.exp(-dt / C.tau));
        this.held[r] = 1 - this.camera[i];
      }
      if (r >= RIG.kid0 && (r === RIG.kid0 + this.runKid || r === RIG.kid0 + this.backKid)) lean = turn = 0;
      // (eased: a kid back from a run, a new state)
      this.sLean[r] += (lean - this.sLean[r]) * k;
      this.sTurn[r] += (turn - this.sTurn[r]) * k;
    }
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

  // A point is over and the ball is dying by the net or behind a baseline: the nearest kid goes for it if it
  // can be in hand before the pause ends and the kid home soon after; looked at until it is taken or too late.
  _planRun(game) {
    if (game.state !== 'pointOver') {
      this.watch = false;
      return;
    }
    if (this.runKid >= 0 || this.backKid >= 0 || !game.ball) return;
    const F = OFFICIALS.fetch;
    const K = OFFICIALS.kid;
    const p = game.ball.state.position;
    const v = game.ball.state.velocity;
    const az = Math.abs(p.z);
    const net = az < F.net;
    if (Math.abs(p.x) > COURT.doublesHalf + 1 && net) return;
    if (!net && az < (p.z < 0 ? F.far : F.near)) return;
    if (p.y > 1.2 || (v && hypot2(v.x, v.z) > (net ? F.slowNet : F.slowBack))) return;
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < KIDS.length; i++) {
      const k = KIDS[i];
      if (k.net !== net || k.z > 0 !== p.z >= 0) continue;
      const d = hypot2(k.x - p.x - (v ? 0.3 * v.x : 0), k.z - p.z - (v ? 0.3 * v.z : 0)); // (where it is rolling to)
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) return;
    const leg = Math.max(0, bd - F.reach) / K.speed + K.speed / K.accel; // (and the start and the stop)
    const left = (game._overTime || 0) - (game.stateTime || 0) - K.margin;
    const after = game.mode === 'match' || game.mode === 'serve' ? K.after : 0.5; // (practice feeds the next ball at once)
    if (leg + 0.5 * K.pick > left || 2 * leg + K.pick + K.settle > left + after) {
      if (this.watchNet && net) {
        this.watchNet = false;
        this.runsSkipped++;
      }
      return;
    }
    this.watch = false;
    this.runKid = best;
    this.runPhase = 0;
    this.runT = 0;
    this.runV = 0;
    this.runStride = 0;
    this.runStoop = 0;
    this.runs++;
  }

  _run(dt, game) {
    if (this.runKid < 0 || !(dt > 0)) return;
    // a new point started (you skipped the pause): back to the post, eased (_back), never holding play
    if (game.state === 'toss' || game.state === 'live') {
      this._startBack();
      return;
    }
    const K = OFFICIALS.kid;
    const k = KIDS[this.runKid];
    const r = RIG.kid0 + this.runKid;
    // the pause is over before the ball is in hand (A / X skips the wait): straight back from where it is
    if (game.state !== 'pointOver' && this.runPhase < 2 && !(this.runPhase === 1 && this.ballPicked)) {
      this.runPhase = 2;
      this.runT = 0;
    }
    this.runT += dt;
    let face = 0; // where it faces, from its rest yaw
    let up = 1;
    let stoop = 0;
    if (this.runPhase === 0 || this.runPhase === 2) {
      // to a spot beside the ball, on its own side of the net; or home
      let tx = 0;
      let tz = 0;
      if (this.runPhase === 0) {
        const p = game.ball.state.position;
        const sx = p.x > k.x + this.dx[r] ? 1 : -1;
        tx = p.x - sx * OFFICIALS.fetch.reach - k.x;
        tz = (k.net ? Math.sign(k.z) * Math.max(0.55, Math.abs(p.z) + 0.12) : p.z) - k.z;
      }
      const ex = tx - this.dx[r];
      const ez = tz - this.dz[r];
      const d = hypot2(ex, ez);
      this.runV = Math.min(K.speed, this.runV + K.accel * dt, Math.sqrt(2 * K.accel * d) + 0.3);
      const step = Math.min(d, this.runV * dt);
      if (d > 1e-6) {
        this.dx[r] += (ex / d) * step;
        this.dz[r] += (ez / d) * step;
        face = d > 0.12 ? wrap(Math.atan2(ex, ez) - k.yaw) : this.yaw[r];
      }
      if (d - step < (this.runPhase === 0 ? 0.12 : 0.01)) {
        if (this.runPhase === 2) this.dx[r] = this.dz[r] = 0;
        this.runPhase++;
        this.runT = 0;
        this.runV = 0;
        this.ballPicked = false;
      }
    } else if (this.runPhase === 1) {
      const u = this.runT / K.pick;
      stoop = Math.sin(Math.PI * Math.min(1, u));
      face = u < 0.5 ? this.yaw[r] : wrap(Math.atan2(-this.dx[r], -this.dz[r]) - k.yaw); // (turning for home as it comes up)
      if (u > 0.5) {
        this.ballPicked = true;
        if (game.state === 'pointOver') this.ballTaken = true;
      }
      if (u >= 1) {
        this.runPhase = 2;
        this.runT = 0;
      }
    } else {
      up = 0;
      if (this.runT >= K.settle) {
        this._endRun();
        return;
      }
    }
    // up onto the feet and down again, the turn, the stride: each on its own way there
    const q = 1 - Math.exp(-dt / 0.07);
    this.leg[r] += (up - this.leg[r]) * q;
    this.runStoop += (stoop - this.runStoop) * (1 - Math.exp(-dt / 0.03));
    this.yaw[r] = wrap(this.yaw[r] + wrap(face - this.yaw[r]) * q);
    this.runStride += dt * TAU * K.stride * (0.25 + 0.75 * Math.min(1, this.runV / K.speed));
    this._poseKid(this.runKid, this.leg[r], Math.min(1, this.runV / (0.5 * K.speed)), this.runStoop, this.runStride);
    if (this.runPhase === 3 && this.runT > 0.6 * K.settle) {
      // (the last of it: exactly at rest at the end)
      const w = Math.max(0, 1 - (this.runT - 0.6 * K.settle) / (0.4 * K.settle));
      this._scaleKid(r, w);
    }
  }

  // The kid's body: up 0..1 on their feet, going 0..1 (the swing of a run), stoop 0..1 over the ball, ph the stride's phase
  _poseKid(kid, up, going, stoop, ph) {
    const K = OFFICIALS.kid;
    const k = KIDS[kid];
    const r = RIG.kid0 + kid;
    const o = r * 4;
    for (let i = 0; i < 2; i++) {
      const s = Math.sin(ph + i * Math.PI);
      const c = Math.cos(ph + i * Math.PI);
      // the thigh (forward > 0) and the shin: a run, or a lunge with the ball between the feet
      let thigh = 0.22 * going + 0.78 * going * s;
      let shin = thigh - (0.12 + going * (0.2 + 1.35 * Math.max(0, c)));
      const lunge = i ? 0.95 : -0.35;
      thigh += (lunge - thigh) * stoop;
      shin += ((i ? -0.25 : -1.0) - shin) * stoop;
      const t0 = k.legs[i * 2];
      const s0 = k.legs[i * 2 + 1];
      const h = (t0 - thigh) * up;
      this.legs[o + i * 2] = h;
      this.legs[o + i * 2 + 1] = (s0 - shin) * up - h;
    }
    this.rise[r] = up * (K.hip - 0.2 * stoop - k.hip + 0.035 * going * Math.cos(2 * ph)) * KID_SCALE;
    this.lean[r] = up * (K.lean + 0.75 * stoop - k.lean);
    const a = 0.75 * going * Math.sin(ph) * up;
    const rest = (k.net ? -0.35 : 0.35) * up;
    this.arms[o] = rest - a + 0.6 * stoop;
    this.arms[o + 1] = 0;
    this.arms[o + 2] = rest + a + 0.6 * stoop;
    this.arms[o + 3] = 0;
  }

  _scaleKid(r, w) {
    this.lean[r] *= w;
    this.rise[r] *= w;
    this.leg[r] *= w;
    this.yaw[r] *= w;
    for (let c = r * 4; c < r * 4 + 4; c++) {
      this.arms[c] *= w;
      this.legs[c] *= w;
    }
  }

  // Between points the kids at rest are not statues: a small lean and a look down, each in their own time.
  _idle(dt, state) {
    this.idle += ((state === 'pointOver' ? 1 : 0) - this.idle) * (1 - Math.exp(-Math.max(0, dt) / 0.35));
    this.idleT += dt;
    if (this.idle < 0.002) this.idle = 0;
    for (let i = 0; i < KIDS.length; i++) {
      if (i === this.runKid || i === this.backKid) continue;
      const r = RIG.kid0 + i;
      this.lean[r] = this.idle * 0.07 * (0.6 + Math.sin(this.idleT * (1.1 + 0.17 * i) + i * 2.1));
    }
  }

  // A run cut short: that kid eases back from where it is (_back).
  _startBack() {
    const r = RIG.kid0 + this.runKid;
    if (this.backKid >= 0 && this.backKid !== this.runKid) this._clearKid(this.backKid);
    this.backKid = this.runKid;
    this.backX = this.dx[r];
    this.backZ = this.dz[r];
    this.backYaw = this.yaw[r];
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
    this.dx[r] = this.backX * s;
    this.dz[r] = this.backZ * s;
    this.yaw[r] = this.backYaw * s;
    this._poseKid(this.backKid, s, s, 0, this.runStride + this.backT * K.stride * TAU);
  }

  _clearKid(kid) {
    const r = RIG.kid0 + kid;
    this.dx[r] = this.dz[r] = this.rise[r] = this.lean[r] = this.leg[r] = this.yaw[r] = 0;
    this.arms.fill(0, r * 4, r * 4 + 4);
    this.legs.fill(0, r * 4, r * 4 + 4);
  }

  _endRun() {
    const r = RIG.kid0 + this.runKid;
    this.dx[r] = this.dz[r] = this.rise[r] = this.lean[r] = this.leg[r] = this.yaw[r] = 0;
    this.arms.fill(0, r * 4, r * 4 + 4);
    this.legs.fill(0, r * 4, r * 4 + 4);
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
    this.legs.fill(0);
    this.yaw.fill(0);
    this.idle = 0;
    this.arms.fill(0);
    this.dx.fill(0);
    this.dz.fill(0);
  }

  _write() {
    const P = this.u.uRigP.value;
    const A = this.u.uRigA.value;
    const T = this.u.uRigT.value;
    const G = this.u.uRigL.value;
    let moving = false;
    for (let r = 0; r < N; r++) {
      const o = r * 4;
      P[o] = this.lean[r] + this.sLean[r];
      P[o + 1] = this.pitch[r];
      P[o + 2] = this.rise[r];
      P[o + 3] = this.yaw[r] + this.sTurn[r];
      A[o] = this.arms[o];
      A[o + 1] = this.arms[o + 1];
      A[o + 2] = this.arms[o + 2];
      A[o + 3] = this.arms[o + 3];
      T[o] = this.dx[r];
      T[o + 1] = this.dz[r];
      if (r >= RIG.judge0 && r < RIG.kid0) {
        T[o + 2] = headHold(this.held[r], LINE_YAW[r - RIG.judge0]);
        P[o + 1] -= 0.8 * P[o]; // (the body leans in, the head stays level: the eyes are on the line, not on the knees)
        // (the hands stay on the knees as the body leans over them; an arm that signals has let go)
        if (A[o] === 0 && A[o + 1] === 0) A[o] = P[o];
        if (A[o + 2] === 0 && A[o + 3] === 0) A[o + 2] = P[o];
      } else T[o + 2] = 0;
      if (r >= RIG.photo0 && r < RIG.steward) {
        const c = this.camera[r - RIG.photo0];
        A[o] -= STANCE.camera.down * c;
        A[o + 2] -= STANCE.camera.down * c;
        P[o + 1] += STANCE.camera.pitch * c;
        T[o + 2] = headHold(this.held[r], 0);
      }
      T[o + 3] = r >= RIG.kid0 && r < RIG.photo0 && (this.dx[r] !== 0 || this.dz[r] !== 0) ? kidSun(r - RIG.kid0, this.dx[r], this.dz[r]) : 0;
      G[o] = this.legs[o];
      G[o + 1] = this.legs[o + 1];
      G[o + 2] = this.legs[o + 2];
      G[o + 3] = this.legs[o + 3];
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
    this.sLean.fill(0);
    this.sTurn.fill(0);
    this.held.fill(0);
    this.camera.fill(0);
    this.ready = 0;
    this._write();
  }
}
