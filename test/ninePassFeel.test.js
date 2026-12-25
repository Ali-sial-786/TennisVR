// The 9 of 10 pass, second round of the feel (docs/dev/STATUS.md): the recorded umpire, Serve help on by default and the
// softer Beginner serve, the middle hit grade, Auto-move's one blink a point, the quicker two-handed grip, the contact
// velocity's direction on a known arc, Easy's serve pace, the hard slice, the CPU's slices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const { CLIPS, CLIP_GAP, clipsFor, clipsSeconds } = await import('../src/audio/umpireClips.js');
const { GameAudio, UMPIRE_CLIP } = await import('../src/audio/audio.js');
const { UmpireVoice } = await import('../src/audio/speech.js');
const { MatchScore } = await import('../src/game/score.js');
const { umpireCall } = await import('../src/ui/scoreCall.js');
const { hitGrade } = await import('../src/game/hitGrade.js');
const { TwoHandGrip, TWO_HAND } = await import('../src/player/twoHand.js');
const { RacketRig, gripPoseForRacket } = await import('../src/racket/racketRig.js');
const { HEAD_CENTER_Y } = await import('../src/racket/racketSpec.js');
const { computeScrew, makeScrew, screwPoseAt, resolveImpact } = await import('../src/racket/racketPhysics.js');
const { assistConfig, assistShot } = await import('../src/game/assist.js');
const { spinComponents } = await import('../src/physics/flight.js');
const { NEAR, FAR } = await import('../src/core/constants.js');
const { makeIntent, safeShot } = await import('../src/ai/shotMaker.js');
const { mulberry32 } = await import('../src/ai/random.js');
const { Coach, COACH } = await import('../src/game/coach.js');
const { DEFAULT_SETTINGS, loadSettings, STORAGE_KEY } = await import('../src/ui/settings.js');
const { TennisGame } = await import('../src/game/game.js');
const { HumanShell, AUTO_MOVE_HYBRID } = await import('../src/game/humanShell.js');
const { Warmup } = await import('../src/ui/tutorial.js');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ONE = V(1, 1, 1);
const DEG = Math.PI / 180;
const RPM = 60 / (2 * Math.PI);
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const session = (name, seed, difficulty, opts = {}) => playSession(POPULATION.find((p) => p.name === name), RT, { seed, assist: 'easy', difficulty, lesson: false, drillBalls: 0, presenter: false, maxMinutes: 60, format: 'three', points: 40, ...opts });

// ---------------------------------------------------------- the umpire --

test('the recorded umpire: every score call of every match length has its clips, in order, inside the file, under 400 KB', () => {
  const calls = new Set();
  const seen = new Set();
  const rng = mulberry32(9);
  for (const format of ['one', 'three', 'quick', 'tiebreak']) {
    for (const far of ['Pemberton', 'Adeyemi', 'Moretti', 'Sandoval']) {
      for (let m = 0; m < 14; m++) {
        const names = { near: 'You', far, you: NEAR };
        const s = new MatchScore({ format, firstServer: m & 1 ? NEAR : FAR });
        const p = 0.35 + 0.3 * rng();
        for (let k = 0; k < 400 && !s.isOver; k++) {
          s.pointWonBy(rng() < p ? NEAR : FAR);
          if (s.isTiebreak && Math.max(s.points.near, s.points.far) > 12) continue; // (those stay a chime)
          calls.add(umpireCall(s, names, s.callText(names)));
        }
      }
    }
  }
  assert.ok(calls.size > 150, `${calls.size} different calls`);
  for (const c of calls) {
    const ids = clipsFor(c);
    assert.ok(ids && ids.length, `"${c}" has no clips`);
    for (const id of ids) seen.add(id);
  }
  assert.deepEqual(clipsFor('Game, Pemberton. Pemberton leads two games to one, first set.'), ['game_pemberton', 'lead_pemberton', 'g2_1']);
  assert.deepEqual(clipsFor('Five–four to you.'), ['t5_4', 'toYou']);
  assert.deepEqual(clipsFor('Deuce, deciding point, match point both ways.'), ['deuce', 'deciding']);
  assert.deepEqual(clipsFor('Let. Second service.'), ['let2']);
  assert.deepEqual(clipsFor('Advantage, Kowalski.'), ['adv_opponent'], 'a name it has no recording of');
  assert.equal(clipsFor('Call overturned. Fault.'), null);
  assert.equal(clipsFor('Thirteen–twelve to you.'), null);
  // the file: Ogg Opus, small; the parts follow each other and end inside it
  const url = new URL('../src/audio/umpire.ogg', import.meta.url);
  assert.ok(statSync(url).size <= 400 * 1024, `${statSync(url).size} bytes`);
  const bytes = readFileSync(url);
  assert.equal(bytes.toString('latin1', 0, 4), 'OggS');
  assert.ok(bytes.toString('latin1', 0, 64).includes('OpusHead'));
  const last = bytes.lastIndexOf('OggS');
  const seconds = Number(bytes.readBigInt64LE(last + 6)) / 48000;
  let end = 0;
  for (const [id, [at, len]] of Object.entries(CLIPS)) {
    assert.ok(at >= end && len > 0.3 && len < 4, id);
    end = at + len;
  }
  assert.ok(end <= seconds + 0.01, `the last part ends at ${end} s of ${seconds}`);
});

class Param {
  constructor(v = 0) {
    this.value = v;
  }
}
for (const f of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues'])
  Param.prototype[f] = function (v) {
    if (f !== 'cancelScheduledValues') this.value = v;
    return this;
  };
function fakeContext() {
  const created = [];
  const node = (type, extra = {}) => {
    const n = { type, outputs: [], connect(o) { this.outputs.push(o); return o; }, disconnect() { this.outputs = []; }, ...extra };
    created.push(n);
    return n;
  };
  const P = (v) => new Param(v);
  const ctx = {
    created, sampleRate: 48000, currentTime: 2, state: 'running', startRendering() {},
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, P()])),
    createGain: () => node('gain', { gain: P(1) }),
    createBufferSource: () => node('source', { buffer: null, playbackRate: P(1), started: null, stopped: null, start(...a) { this.started = a; }, stop(t) { this.stopped = t; } }),
    createBiquadFilter: () => node('filter', { frequency: P(350), Q: P(1), gain: P(0) }),
    createPanner: () => node('panner', { positionX: P(), positionY: P(), positionZ: P() }),
    createChannelSplitter: () => node('splitter'),
    createChannelMerger: () => node('merger'),
    createConvolver: () => node('convolver', { buffer: null }),
    createDelay: () => node('delay', { delayTime: P(0) }),
    createDynamicsCompressor: () => node('compressor', { threshold: P(), knee: P(), ratio: P(), attack: P(), release: P() }),
    createWaveShaper: () => node('shaper', { curve: null }),
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
    },
  };
  ctx.destination = node('destination');
  return ctx;
}

test('the recorded umpire plays: the parts one after the other at the time asked, a newer call stops the older, else speech or the chime as before', () => {
  const ctx = fakeContext();
  const a = new GameAudio({ volume: 1, context: ctx, speech: new UmpireVoice({ synth: null, Utterance: null }), seed: 3 });
  a.resume();
  const buf = ctx.createBuffer(1, 16, 24000);
  const since = (n) => ctx.created.slice(n).filter((x) => x.type === 'source');
  let n = ctx.created.length;
  a._sayNow('Fifteen–love.', 'score', 0);
  assert.ok(since(n).length > 0 && since(n).every((s) => s.buffer !== buf), 'not there yet: the chime');
  a.setVoiceBuffer(buf);
  n = ctx.created.length;
  const text = 'Game, Moretti. Moretti leads two games to one, first set.';
  a._sayNow(text, 'game', 0.5);
  const parts = since(n);
  const ids = clipsFor(text);
  assert.deepEqual(parts.map((s) => s.started.slice(1)), ids.map((id) => CLIPS[id]));
  const t0 = parts[0].started[0];
  assert.ok(t0 >= ctx.currentTime + 0.5 && t0 < ctx.currentTime + 0.55);
  let t = t0;
  parts.forEach((s, i) => {
    // (each call a little faster or slower, one pace for its parts, and a breath of up to UMPIRE_CLIP.gap more between them)
    const rate = s.playbackRate.value;
    assert.ok(rate === parts[0].playbackRate.value && Math.abs(rate - 1) <= UMPIRE_CLIP.rate);
    assert.ok(s.buffer === buf && s.started[0] >= t - 1e-9 && s.started[0] <= t + UMPIRE_CLIP.gap + 1e-9);
    t = s.started[0] + CLIPS[ids[i]][1] / rate + CLIP_GAP;
  });
  assert.ok(Math.abs(t - t0 - clipsSeconds(ids)) < UMPIRE_CLIP.gap * ids.length + 0.02 * clipsSeconds(ids));
  ctx.currentTime += 1;
  n = ctx.created.length;
  a._sayNow('Fifteen all.', 'score', 0);
  assert.ok(parts.every((s) => s.stopped !== null), 'two calls never talk at once');
  assert.equal(since(n).filter((s) => s.buffer === buf).length, 1);
  a.setVoiceEnabled(false);
  assert.ok(since(n)[0].stopped !== null, 'the voice off: silent at once');
  n = ctx.created.length;
  a.setVoiceEnabled(true);
  a._sayNow('Call overturned. Fault.', 'game', 0);
  assert.ok(since(n).length > 0 && since(n).every((s) => s.buffer !== buf), 'a call not recorded: the chime');
});

// ----------------------------------------------------- the serve's help --

test('Serve help is on the first time Simulation is chosen; whoever plays Simulation already keeps what he had', () => {
  assert.equal(DEFAULT_SETTINGS.serveHelp, true);
  const load = (o) => loadSettings({ storage: { getItem: (k) => (k === STORAGE_KEY && o ? JSON.stringify(o) : null) }, search: '' });
  assert.equal(load(null).serveHelp, true);
  assert.equal(load({ v: 9, assist: 'easy', serveHelp: false }).serveHelp, true, 'never on Simulation: the new default');
  assert.equal(load({ v: 9, assist: 'off' }).serveHelp, false);
  assert.equal(load({ v: 9, assist: 'off', serveHelp: true }).serveHelp, true);
  assert.equal(load({ v: 10, assist: 'easy', serveHelp: false }).serveHelp, false, 'chosen since: kept');
});

test("Simulation with Serve help: the Beginner's serve is a slower, friendlier one; without it, and against Club, his own", () => {
  const speed = (difficulty, serveHelp) => {
    const v = [];
    for (let seed = 1; seed <= 4; seed++) {
      session('skilled (person)', seed, difficulty, {
        assist: 'off',
        points: 14,
        prepare: (g) => {
          g.configure({ serveHelp });
          const emit = g._emit.bind(g);
          g._emit = (e) => {
            if (e.type === 'hit' && e.serve && e.by === FAR) v.push(g.ball.state.velocity.length() * 3.6);
            return emit(e);
          };
        },
      });
    }
    assert.ok(v.length > 10, `${v.length} serves`);
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  const own = speed('rookie', false);
  const soft = speed('rookie', true);
  assert.ok(soft < own - 8, `Beginner ${own.toFixed(0)} -> ${soft.toFixed(0)} km/h`);
  assert.ok(Math.abs(speed('club', true) - speed('club', false)) < 6);
});

// ------------------------------------------------------- the hit's grade --

test('a ball Easy brought half a metre sounds a good hit, one it really fetched the dull one', () => {
  const grade = (snap) => hitGrade({ human: true, quality: 'sweet', assist: { kind: 'swing', snap } });
  assert.deepEqual([0.1, 0.35, 0.45, 0.55, 0.61, 0.65, 0.9].map(grade), ['clean', 'clean', 'near', 'near', 'near', 'reach', 'reach']);
});

// ------------------------------------------------------------ Auto-move --

test('Auto-move blinks you at most once a point, at every level, and never further than blinkMax', () => {
  for (const difficulty of ['club', 'pro', 'legend']) {
    let n = 0;
    let far = 0;
    let max = 0;
    for (const seed of [41, 42]) {
      let game = null;
      const at = new Map(); // point -> blinks in it
      session('novice', seed, difficulty, {
        onShell: (shell) => {
          const start = shell._startBlink.bind(shell);
          shell._startBlink = (dx, dz, kind) => {
            if (game && game.mode === 'match') {
              const k = game.stats.points;
              at.set(k, (at.get(k) || 0) + 1);
              max = Math.max(max, at.get(k));
              n++;
              far = Math.max(far, Math.hypot(dx, dz));
            }
            start(dx, dz, kind);
          };
        },
        onFrame: (g) => {
          game = g;
        },
      });
    }
    assert.ok(n > 10, `${difficulty}: it still blinks (${n})`);
    assert.equal(max, 1, `${difficulty}: ${max} blinks in a point`);
    assert.ok(far <= AUTO_MOVE_HYBRID.blinkMax + 1e-6, `${difficulty}: ${far.toFixed(2)} m`);
  }
});

// --------------------------------------------------- the two-handed grip --

test('the automatic two-handed grip: 0.4 s of rest the first time, 0.2 s after that, on the backhand side only', () => {
  const g = new TwoHandGrip();
  g.auto = true;
  const mount = new THREE.Quaternion();
  const racket = { position: V(0, 1, 0), quaternion: new THREE.Quaternion() };
  const on = { position: V(0, 1 + TWO_HAND.above, 0), quaternion: new THREE.Quaternion() };
  const off = { position: V(0.5, 1, 0), quaternion: new THREE.Quaternion() };
  const dt = 1 / 72;
  const rest = (backSide) => {
    for (let i = 0; i < 72; i++) g.update(dt, racket, off, mount, true);
    assert.equal(g.engaged, false);
    g.backSide = backSide;
    let t = 0;
    while (!g.engaged && t < 2) {
      g.update(dt, racket, on, mount, true);
      t += dt;
    }
    return t;
  };
  const near = (t, want) => assert.ok(Math.abs(t - want) < 0.05, `${t.toFixed(3)} s, meant ${want}`);
  near(rest(true), TWO_HAND.autoHold);
  near(rest(true), TWO_HAND.autoAgain);
  near(rest(false), TWO_HAND.autoHold);
  g.reset();
  near(rest(true), TWO_HAND.autoAgain); // (a new point does not forget it)
});

// ---------------------------------------------------- the known swing arc --

test('the contact velocity on a known arc at 35 m/s: its direction within 1 deg of the tangent, where the frame average is 3 to 9 deg off', () => {
  // The strings' centre on a circle of 1.2 m radius about the shoulder, in a plane tilted 20 deg, while the racket also
  // rolls about its own handle, and the swing still speeds up: angle(t) = w t + b t^2 / 2, w = 35 / 1.2 rad/s. The
  // velocity is known in closed form: angle'(t) x the unit tangent x the radius (the roll's axis runs through the centre).
  const R = 1.2;
  const w = 35 / R;
  const n = V(Math.sin(20 * DEG), Math.cos(20 * DEG), 0);
  const u0 = V(Math.cos(20 * DEG), -Math.sin(20 * DEG), 0);
  for (const b of [0, 150]) {
    for (const hz of [72, 90]) {
      const angle = (t) => w * t + 0.5 * b * t * t;
      const radial = (t) => u0.clone().applyAxisAngle(n, angle(t));
      const truth = (t) => n.clone().cross(radial(t)).multiplyScalar((w + b * t) * R);
      const pose = (t) => {
        const y = radial(t); // the handle points out from the shoulder
        const z = n.clone().applyAxisAngle(y, 0.4 * angle(t));
        const m = new THREE.Matrix4().makeBasis(y.clone().cross(z), y, z);
        return new THREE.Matrix4().compose(y.clone().multiplyScalar(R - HEAD_CENTER_Y), new THREE.Quaternion().setFromRotationMatrix(m), ONE);
      };
      let worst = 0;
      let worstAvg = 0;
      for (const tau of [0.05, 0.25, 0.5, 0.75, 0.95]) {
        const rig = new RacketRig({ hand: 'right', filter: false });
        for (let i = -6; i <= 0; i++) rig.update(gripPoseForRacket(pose((1 - tau + i) / hz), 'right', rig.trims), 1 / hz);
        const at = radial(0).multiplyScalar(R);
        const real = truth(0);
        assert.ok(Math.abs(real.length() - 35) < 1e-9);
        const v = rig.contactVelocity(at, tau, V());
        worst = Math.max(worst, v.angleTo(real) / DEG);
        assert.ok(Math.abs(v.length() / 35 - 1) < 0.02, `${v.length().toFixed(2)} m/s at tau ${tau}`);
        // the average over the frame: from the head's place at its start to that at its end
        const c = (t) => radial(t).multiplyScalar(R);
        worstAvg = Math.max(worstAvg, c((1 - tau) / hz).sub(c(-tau / hz)).angleTo(real) / DEG);
      }
      assert.ok(worst < 1, `${hz} Hz, speeding up ${b}: ${worst.toFixed(2)} deg off`);
      assert.ok(worstAvg > 3, `(the average: ${worstAvg.toFixed(1)} deg)`);
    }
  }
});

// ---------------------------------------------------------- Easy's shots --

function struck(style, { hs, rise = 0, open = 0, from, serve = null, ball = V(0, 0, 0) }) {
  const q = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), open * DEG).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2)));
  const normal = V(0, 0, -1).applyAxisAngle(V(1, 0, 0), open * DEG);
  const nl = normal.clone().applyQuaternion(q.clone().invert());
  const contact = { pointLocal: V(0, HEAD_CENTER_Y, nl.z > 0 ? 0.002 : -0.002), normalLocal: nl, normalWorld: normal, racketMatrix: new THREE.Matrix4().compose(V(), q, ONE), part: 'strings', onBed: true };
  const head = V(0, Math.sin(rise * DEG), -Math.cos(rise * DEG)).multiplyScalar(hs);
  const r = resolveImpact({ ballVelocity: ball, ballSpin: V(), racketPointVelocity: head, contact });
  const o = assistShot(assistConfig(style), { from, velocity: r.velocity, spin: r.spin, head, clean: true, serve, volley: false, inSpeed: ball.length(), look: V(0, 0, -1) });
  return { speed: o.velocity.length(), spin: spinComponents(o.velocity, o.spin, {}) };
}

test('a faster serve swing never serves slower (Easy, Assisted, Light)', () => {
  const serve = { server: 'near', serveSide: 'deuce', second: false };
  for (const style of ['easy', 'full', 'light']) {
    for (const rise of [0, 10, 20, 30]) {
      let last = 0;
      for (let hs = 5; hs <= 38; hs += 1.5) {
        const v = struck(style, { hs, rise, open: 0, from: V(0.5, 2.1, 11.7), serve, ball: V(0, -0.4, 0) }).speed * 3.6;
        assert.ok(v >= last - 1.5, `${style}, swing up ${rise} deg: ${v.toFixed(0)} km/h at ${hs} m/s after ${last.toFixed(0)}`);
        last = Math.max(last, v);
      }
    }
  }
});

test("Easy's hard slice keeps its backspin: at least 1000 rpm from 14 to 22 m/s", () => {
  for (const hs of [14, 16, 18, 20, 22]) {
    const s = struck('easy', { hs, rise: -25, open: 14, from: V(0.4, 1, 11.4), ball: V(0, -2, 20) });
    assert.ok(s.spin.topspin * RPM <= -990, `${(s.spin.topspin * RPM).toFixed(0)} rpm at ${hs} m/s`);
  }
});

// ---------------------------------------------------------- the opponent --

test("the CPU's slice never goes back with topspin: the safe ball it falls back on, and every slice of a match between two of them", () => {
  const I = makeIntent();
  I.stroke = 'slice';
  I.topspin = -200;
  for (const x of [-4, 0, 4]) {
    const r = safeShot(I, V(x, 0.5, -13), 'hard');
    assert.ok(spinComponents(r.velocity, r.spin, {}).topspin < 0);
  }
  I.stroke = 'forehand';
  I.topspin = 250;
  assert.ok(spinComponents(safeShot(I, V(1, 0.8, -12), 'hard').velocity, safeShot(I, V(1, 0.8, -12), 'hard').spin, {}).topspin > 0);
  let n = 0;
  for (const [far, near] of [['pro', 'pro'], ['legend', 'legend'], ['club', 'legend']]) {
    for (const seed of [1, 2]) {
      const g = new TennisGame({ seed, sets: 3, difficulty: far, nearPlayer: 'ai', nearSkill: near });
      const emit = g._emit.bind(g);
      g._emit = (e) => {
        const ai = e.type === 'hit' && !e.serve && !e.dead ? (e.by === FAR ? g.far : g.nearAI) : null;
        if (ai && ai._intent && ai._intent.stroke === 'slice') {
          n++;
          const top = spinComponents(g.ball.state.velocity, e.spin, {}).topspin * RPM;
          assert.ok(top <= 0, `${top.toFixed(0)} rpm of topspin off a slice (${ai._intent.kind}, ${e.quality})`);
        }
        return emit(e);
      };
      for (let i = 0; i < 72 * 240; i++) {
        g.step(1 / 72, null);
        g.events.length = 0;
      }
    }
  }
  assert.ok(n > 15, `${n} slices`);
});

test('against Club, on Easy and Assisted, a player who wins most points finds him digging in, one who loses is let in; Pro and Legend only the latter', () => {
  const play = (style, share, level = 'club') => {
    const c = new Coach();
    const rng = mulberry32(4);
    for (let i = 0; i < 60; i++) {
      const won = rng() < share;
      c._pw[c._iPt] = won ? 1 : 0;
      c._iPt = (c._iPt + 1) % COACH.points;
      if (c._nPt < COACH.points) c._nPt++;
      c.reliefStep(COACH.relief[style][level], false);
    }
    return c.relief;
  };
  assert.ok(play('full', 0.97) < -0.7);
  assert.equal(play('full', 0.7) <= 0.3 && play('full', 0.7) >= -0.2, true);
  assert.ok(play('full', 0.2) > 0.7);
  assert.ok(play('easy', 0.97) < -0.7);
  assert.equal(play('easy', 0.97, 'legend'), 0);
});
