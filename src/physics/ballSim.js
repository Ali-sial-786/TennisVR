// The ball simulator: flight, net, court bounces, walls, rolling and rest,
// stepped at a fixed fine sub-step. Also trajectory prediction for the AI
// and the HUD, which runs this very same code on a scratch simulator so a
// prediction can never disagree with what the ball then does.
//
// Why it is built this way:
//   - step(dt) splits dt into n equal sub-steps of at most 2 ms, so it always
//     advances exactly dt. The integrator relies on partial steps (step to
//     the racket contact, launch, step the rest of the frame).
//   - Contacts are located exactly inside a sub-step: the earliest contact
//     on the sub-step's path is found, then the flight is re-integrated from
//     the start of the sub-step to the contact time (Newton on the contact
//     gap), the contact is resolved there and the remaining time is flown.
//     Results therefore don't depend on how the caller slices time: two half
//     steps agree with one full step to ~1e-12 m, and a 1/60 s prediction
//     agrees with a 1/72 s game loop.
//   - When a rebound is too weak to leave the court (vertical speed below
//     ~0.25 m/s) the ball rolls: rolling resistance (by surface) plus air
//     drag, solved in closed form, until it stops ('rest').
//   - Walls stand at BOUNDS, COURT.fenceHeight tall: a ball below the top
//     rebounds softly off the windscreen; above it the ball has left the
//     court ('wall' with over: true) and the simulation stops there.
// Stepping does not allocate. Event objects do (they are rare). The hot
// methods pass doubles to each other through the per-sim Float64Array `_s`
// (slots below), never as arguments or return values: V8 boxes a double that
// crosses a call it does not inline (16 B each, ~300 B per sub-step before).
//
// Prediction can also run incrementally (Predictor: begin, then advance by a
// work budget per frame), so a caller can spread it over several frames; the
// result is bit-identical to predict().
import * as THREE from 'three';
import { seedDoubles } from '../core/shape.js';
import { AIR, BALL, BALL_AREA, BOUNDS, COURT, GRAVITY, SURFACES, netHeightAt } from '../core/constants.js';
import { stepFlightBuffered, FLIGHT_DT, acceleration as flightAcceleration } from './flight.js';
import { bounce, contactImpulseBuffered, CI } from './bounce.js';
import { netContact, netGap, resolveNetContact } from './net.js';
import { hypot2, hypotXZInto } from './hypot.js';

const R = BALL.radius;
const M = BALL.mass;

// Scratch slots in BallSim._s
const S_STEP = 0; // dt of the step in progress
const S_H = 1; // sub-step length
const S_DT = 2; // length of the next _advance
const S_REM = 3; // time left in the sub-step (_detect / _locate)
const S_TAU = 4; // fraction of S_REM at the earliest contact (_detect)
const S_OUT = 5; // time flown to the contact (_locate)
const S_GAP = 6; // contact gap (_gap)
const S_RATE = 7; // its rate of change
const S_SPD = 8; // rolling speed in (_stopTime)
const S_TS = 9; // time to stop out
const S_N = 10;

// 1/2 rho A C_D / m for an env: flight.dragConstant() written out (same arithmetic),
// so the per-sub-step rolling code makes no call that could box.
function dragB(env) {
  return (0.5 * (env.density ?? AIR.density) * BALL_AREA * (env.cd ?? AIR.cd)) / M;
}

// Rolling resistance deceleration on each court (m/s^2).
export const ROLLING_DECEL = Object.freeze({ hard: 0.6, clay: 0.9, grass: 1.2 });

export const SIM_TUNING = {
  maxSubStep: 0.002, // s
  rollSpeed: 0.25, // m/s: rebounds slower than this (vertically) start rolling
  wallCor: 0.35,
  wallMu: 0.5,
  sideSpinRollDecay: 2, // 1/s, sidespin lost while rolling
  maxTime: 60, // s after launch: give up and call it at rest
};

const EV_NONE = 0;
const EV_NET = 1;
const EV_GROUND = 2;
const EV_WALL = 3;
const EV_STOP = 4;

function makeState() {
  return { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
}
function copyInto(dst, src) {
  dst.position.copy(src.position);
  dst.velocity.copy(src.velocity);
  dst.spin.copy(src.spin);
  return dst;
}

export class BallSim {
  constructor({ surface = SURFACES.hard, env = AIR, net = true, walls = true } = {}) {
    this.state = makeState();
    this.time = 0; // s since the last launch
    this.active = false;
    this.resting = false;
    this.rolling = false;
    this.out = false; // left over the fence
    this.bounces = 0; // ground bounces since launch
    this.env = env;
    this.netEnabled = net;
    this.wallsEnabled = walls;
    this._pre = makeState();
    this._vin = new THREE.Vector3();
    this._hit = { kind: null, tau: 0, side: 1, post: 0, cap: false, nx: 0, ny: 0, nz: 0, gap: 0, rate: 0, speed: 0 };
    seedDoubles(this._hit, ['tau', 'post', 'nx', 'ny', 'nz', 'gap', 'rate', 'speed']); // (round 9: the first net cord widened them mid-session, src/core/shape.js)
    this._info = seedDoubles({ speedIn: 0, speedOut: 0, slid: false, angleIn: 0, angleOut: 0, cor: 0, normalSpeed: 0 }); // (every field from the start, src/core/shape.js)
    this._s = new Float64Array(S_N);
    this._wallAxis = 0; // 0 = x, 1 = z
    this._wallSign = 1;
    this.setSurface(surface);
  }

  setSurface(surface) {
    this.surface = surface;
    this._rollA = ROLLING_DECEL[surface.id] ?? ROLLING_DECEL.hard;
  }

  launch(position, velocity, spin) {
    const s = this.state;
    s.position.copy(position);
    if (s.position.y < R) s.position.y = R;
    s.velocity.copy(velocity);
    if (spin) s.spin.copy(spin);
    else s.spin.set(0, 0, 0);
    this.time = 0;
    this.active = true;
    this.resting = false;
    this.rolling = false;
    this.out = false;
    this.bounces = 0;
    // placed on the court without enough lift to leave it: it rolls
    if (s.position.y <= R + 1e-9 && s.velocity.y < SIM_TUNING.rollSpeed) this._startRolling();
    return this;
  }

  // Freeze the ball where it is (e.g. caught, or point over).
  stop() {
    this.active = false;
    this.state.velocity.set(0, 0, 0);
    this.state.spin.set(0, 0, 0);
  }

  copyState(out) {
    return copyInto(out, this.state);
  }

  // Current total acceleration (gravity + drag + Magnus, or rolling decel).
  acceleration(out) {
    if (!this.active) return out.set(0, 0, 0);
    const v = this.state.velocity;
    if (this.rolling) {
      const s = hypot2(v.x, v.z);
      if (s < 1e-9) return out.set(0, 0, 0);
      const a = this._rollA + dragB(this.env) * s * s;
      return out.set((-a * v.x) / s, 0, (-a * v.z) / s);
    }
    return flightAcceleration(v, this.state.spin, out, this.env);
  }

  // Advance exactly dt seconds, pushing event objects into `events` (if given).
  step(dt, events = null) {
    if (!this.active || !(dt > 0)) return this;
    this._s[S_STEP] = dt;
    this._stepBuffered(events);
    return this;
  }

  // --- internals -----------------------------------------------------------

  // step() with dt in _s[S_STEP] (the caller has checked active and dt > 0).
  _stepBuffered(events) {
    const S = this._s;
    const dt = S[S_STEP];
    const t0 = this.time;
    const n = Math.max(1, Math.ceil(dt / SIM_TUNING.maxSubStep - 1e-9));
    S[S_H] = dt / n;
    for (let i = 0; i < n && this.active; i++) this._sub(events);
    if (this.active) {
      this.time = t0 + dt;
      if (this.time >= SIM_TUNING.maxTime) this._resolve(EV_STOP, events);
    }
  }

  // One sub-step of length _s[S_H].
  _sub(events) {
    const S = this._s;
    const h = S[S_H];
    const tStart = this.time;
    let remaining = h;
    for (let guard = 0; remaining > 0 && guard < 16; guard++) {
      copyInto(this._pre, this.state);
      S[S_DT] = remaining;
      this._advance();
      S[S_REM] = remaining;
      const kind = this._detect();
      if (kind === EV_NONE) {
        remaining = 0;
        break;
      }
      this._locate(kind);
      remaining -= S[S_OUT];
      if (remaining < 1e-15) remaining = 0;
      this.time = tStart + (h - remaining);
      this._resolve(kind, events);
      if (!this.active) return;
    }
    if (remaining > 0) {
      // contact storm: just fly on
      S[S_DT] = remaining;
      this._advance();
    }
    this.time = tStart + h;
  }

  // Fly (or roll) for _s[S_DT].
  _advance() {
    const dt = this._s[S_DT];
    if (dt <= 0) return;
    if (this.rolling) this._roll();
    else {
      FLIGHT_DT[0] = dt;
      stepFlightBuffered(this.state, this.env);
    }
  }

  // Time for a rolling ball at speed _s[S_SPD] to stop, into _s[S_TS]:
  // dv/dt = -(a + b v^2).
  _stopTime() {
    const S = this._s;
    const s = S[S_SPD];
    if (s <= 0) {
      S[S_TS] = 0;
      return;
    }
    const a = this._rollA;
    const b = dragB(this.env);
    if (b <= 0) S[S_TS] = s / a;
    else S[S_TS] = Math.atan(s * Math.sqrt(b / a)) / Math.sqrt(a * b);
  }

  // Roll for _s[S_DT].
  _roll() {
    const S = this._s;
    const dt = S[S_DT];
    const p = this.state.position;
    const v = this.state.velocity;
    const w = this.state.spin;
    hypotXZInto(v, S, S_SPD);
    const s = S[S_SPD];
    p.y = R;
    if (s <= 0) {
      v.set(0, 0, 0);
      return;
    }
    const a = this._rollA;
    const b = dragB(this.env);
    let s1;
    let dist;
    if (b > 0) {
      const r = Math.sqrt(b / a);
      const c = Math.sqrt(a * b);
      const phi0 = Math.atan(s * r);
      const t = Math.min(dt, phi0 / c);
      const phi = phi0 - c * t;
      s1 = Math.max(0, Math.tan(phi) / r);
      dist = Math.log(Math.cos(phi) / Math.cos(phi0)) / b;
    } else {
      const t = Math.min(dt, s / a);
      s1 = Math.max(0, s - a * t);
      dist = s * t - 0.5 * a * t * t;
    }
    const ux = v.x / s;
    const uz = v.z / s;
    p.x += ux * dist;
    p.z += uz * dist;
    v.set(ux * s1, 0, uz * s1);
    // rolling without slipping: w = (up x v) / R; sidespin fades
    w.x = v.z / R;
    w.z = -v.x / R;
    w.y *= Math.exp(-SIM_TUNING.sideSpinRollDecay * dt);
  }

  // Earliest contact on the path just flown (pre -> state) over the time
  // _s[S_REM]. Sets _s[S_TAU].
  _detect() {
    const S = this._s;
    const remaining = S[S_REM];
    const p0 = this._pre.position;
    const p1 = this.state.position;
    const v1 = this.state.velocity;
    let kind = EV_NONE;
    let tau = 2;
    // (cheap reject first: the net is only reachable within ~8 cm of z = 0)
    if (this.netEnabled && (Math.abs(p1.z) < 0.08 || Math.abs(p0.z) < 0.08 || p0.z * p1.z < 0) && netContact(p0, p1, R, this._hit)) {
      kind = EV_NET;
      tau = this._hit.tau;
    }
    if (!this.rolling && p1.y <= R && v1.y < 0) {
      let t;
      if (p0.y > R) t = (p0.y - R) / (p0.y - p1.y);
      else if (this._pre.velocity.y < 0) t = 0;
      else t = Math.min(1, (2 * this._pre.velocity.y) / GRAVITY / remaining);
      if (t < tau) {
        kind = EV_GROUND;
        tau = t;
      }
    }
    if (this.wallsEnabled) {
      for (let axis = 0; axis < 2; axis++) {
        const b = (axis === 0 ? BOUNDS.x : BOUNDS.z) - R;
        const q0 = axis === 0 ? p0.x : p0.z;
        const q1 = axis === 0 ? p1.x : p1.z;
        const vq = axis === 0 ? v1.x : v1.z;
        for (let s = -1; s <= 1; s += 2) {
          const g1 = b - s * q1;
          if (!(g1 < 0 && s * vq > 0)) continue;
          const g0 = b - s * q0;
          const t = g0 <= 0 ? 0 : g0 / (g0 - g1);
          if (t < tau) {
            kind = EV_WALL;
            tau = t;
            this._wallAxis = axis;
            this._wallSign = s;
          }
        }
      }
    }
    if (this.rolling) {
      const pv = this._pre.velocity;
      hypotXZInto(pv, S, S_SPD);
      this._stopTime();
      const ts = S[S_TS];
      if (ts <= remaining) {
        const t = ts / remaining;
        if (t < tau) {
          kind = EV_STOP;
          tau = t;
        }
      }
    }
    S[S_TAU] = tau;
    return kind;
  }

  // Contact gap and its rate into _s[S_GAP], _s[S_RATE].
  _gap(kind) {
    const S = this._s;
    const p = this.state.position;
    const v = this.state.velocity;
    if (kind === EV_GROUND) {
      S[S_RATE] = v.y;
      S[S_GAP] = p.y - R;
      return;
    }
    if (kind === EV_WALL) {
      const s = this._wallSign;
      const b = (this._wallAxis === 0 ? BOUNDS.x : BOUNDS.z) - R;
      S[S_RATE] = -s * (this._wallAxis === 0 ? v.x : v.z);
      S[S_GAP] = b - s * (this._wallAxis === 0 ? p.x : p.z);
      return;
    }
    netGap(p, v, this._hit, R);
    S[S_GAP] = this._hit.gap;
    S[S_RATE] = this._hit.rate;
  }

  // Re-integrate from the start of the sub-step to the contact at _s[S_TAU]
  // of _s[S_REM]; the time flown goes to _s[S_OUT]. Newton on the gap from
  // the straight-segment estimate.
  _locate(kind) {
    const S = this._s;
    const remaining = S[S_REM];
    let t = S[S_TAU];
    for (let it = 0; ; it++) {
      copyInto(this.state, this._pre);
      S[S_DT] = t * remaining;
      this._advance();
      if (kind === EV_STOP) break;
      this._gap(kind);
      const g = S[S_GAP];
      const rate = S[S_RATE];
      if (it === 6 || Math.abs(g) < 1e-14 || !(rate < 0)) break;
      let tn = t - g / (rate * remaining);
      if (tn < 0) tn = 0;
      else if (tn > 1) tn = 1;
      if (tn === t) break;
      t = tn;
    }
    S[S_OUT] = t * remaining;
  }

  _startRolling() {
    const v = this.state.velocity;
    v.y = 0;
    this.state.position.y = R;
    this.state.spin.x = v.z / R;
    this.state.spin.z = -v.x / R;
    this.rolling = true;
  }

  // After a side contact while rolling: lift off if knocked upward.
  _afterSideContact() {
    if (!this.rolling) return;
    const v = this.state.velocity;
    if (v.y > SIM_TUNING.rollSpeed) this.rolling = false;
    else {
      v.y = 0;
      this.state.position.y = R;
    }
  }

  _resolve(kind, events) {
    const st = this.state;
    const v = st.velocity;
    this._vin.copy(v);
    if (kind === EV_GROUND) {
      st.position.y = R;
      const info = bounce(st, this.surface, this._info);
      this.bounces++;
      if (v.y < SIM_TUNING.rollSpeed) this._startRolling();
      if (events) {
        events.push({
          type: 'bounce',
          time: this.time,
          position: st.position.clone(),
          velocity: v.clone(),
          velocityIn: this._vin.clone(),
          spin: st.spin.clone(),
          speedIn: info.speedIn,
          speedOut: v.length(),
          count: this.bounces,
          slid: info.slid,
          angleIn: info.angleIn,
          angleOut: info.angleOut,
          cor: info.cor,
          rolling: this.rolling,
          surface: this.surface.id,
        });
      }
    } else if (kind === EV_NET) {
      const hit = resolveNetContact(st, this._hit, R);
      this._afterSideContact();
      if (events) {
        events.push({
          type: 'net',
          kind: hit.kind,
          time: this.time,
          position: st.position.clone(),
          velocity: v.clone(),
          velocityIn: this._vin.clone(),
          speed: hit.speed,
        });
      }
    } else if (kind === EV_WALL) {
      const axis = this._wallAxis;
      const s = this._wallSign;
      const b = (axis === 0 ? BOUNDS.x : BOUNDS.z) - R;
      if (axis === 0) st.position.x = s * b;
      else st.position.z = s * b;
      const over = st.position.y > COURT.fenceHeight;
      const speed = v.length();
      if (over) {
        this.active = false;
        this.out = true;
        v.set(0, 0, 0);
        st.spin.set(0, 0, 0);
      } else {
        CI[3] = axis === 0 ? -s : 0;
        CI[4] = 0;
        CI[5] = axis === 1 ? -s : 0;
        CI[6] = SIM_TUNING.wallCor;
        CI[7] = SIM_TUNING.wallMu;
        CI[8] = 0;
        CI[9] = 1;
        contactImpulseBuffered(v, st.spin);
        this._afterSideContact();
      }
      if (events) {
        events.push({
          type: 'wall',
          time: this.time,
          position: st.position.clone(),
          velocity: v.clone(),
          velocityIn: this._vin.clone(),
          speed,
          over,
        });
      }
    } else if (kind === EV_STOP) {
      v.set(0, 0, 0);
      st.spin.set(0, 0, 0);
      this.active = false;
      this.resting = true;
      if (events) events.push({ type: 'rest', time: this.time, position: st.position.clone(), velocity: v.clone() });
    }
  }
}

// --- prediction -------------------------------------------------------------

const STRIDE = 7; // t, x, y, z, vx, vy, vz

function pushRow(pred, t, p, v) {
  let S = pred.samples;
  const i = pred.count * STRIDE;
  if (i + STRIDE > S.length) {
    const bigger = new Float64Array(Math.max(S.length * 2, i + STRIDE * 16));
    bigger.set(S);
    S = pred.samples = bigger;
  }
  S[i] = t;
  S[i + 1] = p.x;
  S[i + 2] = p.y;
  S[i + 3] = p.z;
  S[i + 4] = v.x;
  S[i + 5] = v.y;
  S[i + 6] = v.z;
  pred.count++;
}

// An empty Prediction to pass as `into`.
export function makePrediction() {
  return { samples: new Float64Array(0), count: 0, stride: STRIDE, events: [], duration: 0, final: { resting: false, out: false, active: false } };
}

// Resumable prediction on its own scratch BallSim: begin() sets it up,
// advance(n) flies up to n sample intervals and returns true once finished.
// begin + advance(Infinity) is exactly predict(); slicing the work over
// several calls gives the same Prediction bit for bit. While unfinished, the
// Prediction holds the rows and events so far and `duration` is the time
// reached; `final` is only valid once done.
export class Predictor {
  constructor() {
    this.sim = new BallSim();
    this.pred = null;
    this.done = true;
    this.steps = 0; // sample intervals flown since begin()
    this._events = [];
    this._bounces = 0;
    this._maxBounces = 2;
    this._k = new Float64Array(2); // maxTime, sample
  }

  // Same arguments as predict(); returns the Prediction being filled.
  begin(state, surface = SURFACES.hard, opts = {}) {
    const maxTime = opts.maxTime ?? 6;
    const sample = opts.sample ?? 1 / 60;
    this._k[0] = maxTime;
    this._k[1] = sample;
    this._maxBounces = opts.maxBounces ?? 2;
    const sim = this.sim;
    sim.setSurface(surface);
    sim.env = opts.env ?? AIR;
    sim.netEnabled = opts.net ?? true;
    sim.wallsEnabled = opts.walls ?? true;
    sim.launch(state.position, state.velocity, state.spin);

    const rows = Math.ceil(maxTime / sample) + 16;
    const pred = opts.into ?? { samples: new Float64Array(rows * STRIDE), count: 0, stride: STRIDE, events: [], duration: 0, final: { resting: false, out: false, active: false } };
    if (pred.samples.length < rows * STRIDE) pred.samples = new Float64Array(rows * STRIDE);
    pred.count = 0;
    pred.events.length = 0;
    pred.duration = 0;
    pushRow(pred, 0, sim.state.position, sim.state.velocity);
    this.pred = pred;
    this._bounces = 0;
    this.steps = 0;
    this.done = false;
    return pred;
  }

  // Fly up to maxSteps more sample intervals. Returns true when finished.
  advance(maxSteps) {
    if (this.done) return true;
    const sim = this.sim;
    const pred = this.pred;
    const ev = this._events;
    const maxTime = this._k[0];
    const sample = this._k[1];
    for (let k = 0; k < maxSteps; k++) {
      if (!(sim.active && sim.time < maxTime - 1e-12)) return this._finish();
      // == sim.step(dt, ev): active, and dt > 0 by the loop condition
      sim._s[S_STEP] = Math.min(sample, maxTime - sim.time);
      ev.length = 0;
      sim._stepBuffered(ev);
      this.steps++;
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i];
        e.t = e.time;
        if (e.velocityIn) pushRow(pred, e.time, e.position, e.velocityIn);
        pushRow(pred, e.time, e.position, e.velocity);
        pred.events.push(e);
        if (e.type === 'bounce') this._bounces++;
      }
      pushRow(pred, sim.time, sim.state.position, sim.state.velocity);
      pred.duration = sim.time;
      if (this._bounces >= this._maxBounces) return this._finish();
    }
    return false;
  }

  // Stop early (the prediction is no longer wanted).
  cancel() {
    this.done = true;
  }

  _finish() {
    const sim = this.sim;
    const pred = this.pred;
    pred.duration = sim.time;
    pred.final.resting = sim.resting;
    pred.final.out = sim.out;
    pred.final.active = sim.active;
    this.done = true;
    return true;
  }
}

const _predictor = new Predictor();

// Runs state = {position, velocity, spin} forward on a scratch BallSim.
// opts: {maxTime = 6, maxBounces = 2, sample = 1/60, net = true, walls = true,
//        env = AIR, into (a Prediction to reuse)}
// Returns Prediction = {samples: Float64Array (stride 7: t,x,y,z,vx,vy,vz),
//   count, stride, events: [{type, t, position, velocity (after), velocityIn, ...}],
//   duration, final: {resting, out, active}}.
// Event times and positions are sub-step exact; extra rows are stored at each
// event (one with the velocity before, one after) so interpolation never
// smears a bounce. Stops at the end of the step in which the maxBounces-th
// bounce happens (bounces are counted from this call).
export function predict(state, surface = SURFACES.hard, opts = {}) {
  const pred = _predictor.begin(state, surface, opts);
  _predictor.advance(Infinity);
  return pred;
}

// Index of the last row with t_row <= t = SAMPLE_T[0] (clamped to [0, count - 2]).
function rowAt(pred) {
  const t = SAMPLE_T[0];
  const S = pred.samples;
  let lo = 0;
  let hi = pred.count - 1;
  if (hi <= 0) return 0;
  if (t < S[STRIDE]) return 0;
  if (t >= S[hi * STRIDE]) return hi - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (S[mid * STRIDE] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Time for sampleAtBuffered.
export const SAMPLE_T = new Float64Array(1);

// Cubic Hermite position (and velocity) between rows i and i+1 at time t.
export function sampleAt(pred, t, outPos, outVel) {
  SAMPLE_T[0] = t;
  return sampleAtBuffered(pred, outPos, outVel);
}

// sampleAt with t read from SAMPLE_T[0] (per-frame callers: no boxed argument).
export function sampleAtBuffered(pred, outPos, outVel) {
  const t = SAMPLE_T[0];
  const S = pred.samples;
  if (pred.count === 0) return false;
  if (pred.count === 1 || t <= S[0]) {
    if (outPos) outPos.set(S[1], S[2], S[3]);
    if (outVel) outVel.set(S[4], S[5], S[6]);
    return true;
  }
  const last = (pred.count - 1) * STRIDE;
  if (t >= S[last]) {
    if (outPos) outPos.set(S[last + 1], S[last + 2], S[last + 3]);
    if (outVel) outVel.set(S[last + 4], S[last + 5], S[last + 6]);
    return true;
  }
  const a = rowAt(pred) * STRIDE;
  const b = a + STRIDE;
  const h = S[b] - S[a];
  if (!(h > 0)) {
    if (outPos) outPos.set(S[b + 1], S[b + 2], S[b + 3]);
    if (outVel) outVel.set(S[b + 4], S[b + 5], S[b + 6]);
    return true;
  }
  const u = (t - S[a]) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  if (outPos) {
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = (u3 - 2 * u2 + u) * h;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = (u3 - u2) * h;
    outPos.set(
      h00 * S[a + 1] + h10 * S[a + 4] + h01 * S[b + 1] + h11 * S[b + 4],
      h00 * S[a + 2] + h10 * S[a + 5] + h01 * S[b + 2] + h11 * S[b + 5],
      h00 * S[a + 3] + h10 * S[a + 6] + h01 * S[b + 3] + h11 * S[b + 6],
    );
  }
  if (outVel) {
    const d00 = (6 * u2 - 6 * u) / h;
    const d10 = 3 * u2 - 4 * u + 1;
    const d01 = (-6 * u2 + 6 * u) / h;
    const d11 = 3 * u2 - 2 * u;
    outVel.set(
      d00 * S[a + 1] + d10 * S[a + 4] + d01 * S[b + 1] + d11 * S[b + 4],
      d00 * S[a + 2] + d10 * S[a + 5] + d01 * S[b + 2] + d11 * S[b + 5],
      d00 * S[a + 3] + d10 * S[a + 6] + d01 * S[b + 3] + d11 * S[b + 6],
    );
  }
  return true;
}

// Hermite cubic on [0,1] from end values f0, f1 and end slopes d0, d1 (already
// scaled by the interval length).
export function herm(f0, d0, f1, d1, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * f0 + (u3 - 2 * u2 + u) * d0 + (-2 * u3 + 3 * u2) * f1 + (u3 - u2) * d1;
}
// Root of the Hermite cubic in [ua, ub] given a sign change (Illinois).
export function hermRoot(f0, d0, f1, d1, ua, ub) {
  let a = ua;
  let b = ub;
  let fa = herm(f0, d0, f1, d1, a);
  let fb = herm(f0, d0, f1, d1, b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  let side = 0;
  for (let i = 0; i < 60; i++) {
    const c = (a * fb - b * fa) / (fb - fa);
    const fc = herm(f0, d0, f1, d1, c);
    if (Math.abs(fc) < 1e-13 || b - a < 1e-14) return c;
    if (fc * fb > 0) {
      b = c;
      fb = fc;
      if (side === -1) fa *= 0.5;
      side = -1;
    } else {
      a = c;
      fa = fc;
      if (side === 1) fb *= 0.5;
      side = 1;
    }
  }
  return 0.5 * (a + b);
}

// All crossings of coordinate k (1=x, 2=y, 3=z) through `value` for rows with
// t in [tStart, tEnd]; pushes times into out, stops after `limit` crossings.
function pushCrossing(out, t, tStart, tEnd) {
  if (t >= tStart && t <= tEnd && (out.length === 0 || t > out[out.length - 1] + 1e-9)) out.push(t);
}
function crossings(pred, k, value, tStart, tEnd, out, limit) {
  const S = pred.samples;
  for (let i = 0; i + 1 < pred.count; i++) {
    const a = i * STRIDE;
    const b = a + STRIDE;
    const t0 = S[a];
    const t1 = S[b];
    if (t1 <= t0 || t1 < tStart || t0 > tEnd) continue;
    const h = t1 - t0;
    const f0 = S[a + k] - value;
    const f1 = S[b + k] - value;
    const d0 = S[a + k + 3] * h;
    const d1 = S[b + k + 3] * h;
    if (f0 === 0 && i === 0) pushCrossing(out, t0, tStart, tEnd);
    if ((f0 < 0 && f1 >= 0) || (f0 > 0 && f1 <= 0)) {
      pushCrossing(out, t0 + h * hermRoot(f0, d0, f1, d1, 0, 1), tStart, tEnd);
    } else if (f0 !== 0 && (d0 > 0) !== (d1 > 0)) {
      // the cubic turns inside the interval: it may cross twice
      // derivative: A u^2 + B u + C
      const A = 6 * f0 + 3 * d0 - 6 * f1 + 3 * d1;
      const B = -6 * f0 - 4 * d0 + 6 * f1 - 2 * d1;
      const C = d0;
      let ue = -1;
      if (Math.abs(A) < 1e-15) ue = -C / B;
      else {
        const disc = B * B - 4 * A * C;
        if (disc >= 0) {
          const r1 = (-B - Math.sqrt(disc)) / (2 * A);
          const r2 = (-B + Math.sqrt(disc)) / (2 * A);
          ue = r1 > 0 && r1 < 1 ? r1 : r2;
        }
      }
      if (ue > 0 && ue < 1) {
        const fe = herm(f0, d0, f1, d1, ue);
        if (fe * f0 < 0) {
          pushCrossing(out, t0 + h * hermRoot(f0, d0, f1, d1, 0, ue), tStart, tEnd);
          pushCrossing(out, t0 + h * hermRoot(f0, d0, f1, d1, ue, 1), tStart, tEnd);
        }
      }
    }
    if (out.length >= limit) return out;
  }
  return out;
}

const _tmp = [];

// First ground-bounce event of a prediction, or null.
export function firstBounce(pred) {
  for (const e of pred.events) if (e.type === 'bounce') return e;
  return null;
}

// Bounce events of a prediction, in order.
export function bounceEvents(pred) {
  return pred.events.filter((e) => e.type === 'bounce');
}

// First time (>= after) the ball centre crosses the plane z = planeZ, or null.
export function crossTime(pred, planeZ, after = 0) {
  _tmp.length = 0;
  crossings(pred, 3, planeZ, after, pred.duration, _tmp, 1);
  return _tmp.length ? _tmp[0] : null;
}

// Times at which the ball centre passes height y after its n-th bounce and
// before the next one (afterBounce 0 = before the first bounce: volleys).
// Returns [] if the prediction has no n-th bounce.
export function heightCrossings(pred, y, { afterBounce = 0 } = {}) {
  let tStart = 0;
  let tEnd = pred.duration;
  let n = 0;
  for (const e of pred.events) {
    if (e.type !== 'bounce') continue;
    n++;
    if (n === afterBounce) tStart = e.t;
    if (n === afterBounce + 1) {
      tEnd = e.t;
      break;
    }
  }
  if (n < afterBounce) return [];
  return crossings(pred, 2, y, tStart, tEnd, [], Infinity);
}

// Where the ball first crosses the net plane: {t, x, y, clearance} with
// clearance = ball bottom above the net top at that x; null if it never does.
const _cp = new THREE.Vector3();
export function netCrossing(pred) {
  const t = crossTime(pred, 0);
  if (t === null) return null;
  sampleAt(pred, t, _cp, null);
  return { t, x: _cp.x, y: _cp.y, clearance: _cp.y - R - netHeightAt(_cp.x) };
}
