// Presenter: turns TennisGame's state and events into what you see, hear
// and feel. It owns the ball view, the player bodies, the racket and off-hand
// meshes, the scoreboard, the callout toast, the close-call marker, and it
// routes sounds, haptics and crowd reactions. It never changes the game.
//
// Per frame (update): consume game.events (hits, bounces, calls, crowd, voice,
// haptics), pose the meshes from the game's read-only state, redraw the
// scoreboard only when the game's board changed (and not on the frame of a
// hit), move the callout with the head, keep the audio listener on the
// camera. Allocation-free in the steady state; events allocate when they
// happen.
import * as THREE from 'three';
import { NEAR, FAR, BALL, BOUNDS, COURT } from '../core/constants.js';
import { BallView } from '../world/ballView.js';
import { PlayerBody } from '../character/playerBody.js';
import { createRacketMesh } from '../racket/racketModel.js';
import { createHandMesh } from '../player/hands.js';
import { Scoreboard } from '../ui/scoreboard.js';
import { Callout } from '../ui/callout.js';

export const TONES = Object.freeze({
  good: '#d9f23e',
  bad: '#e8eef6',
  fault: '#ff7a5c',
  out: '#ff7a5c',
  let: '#ffd54a',
  info: '#ffffff',
});

// Kit colours: the far CPU in coral, the exhibition's near player in navy.
export const FAR_KIT = Object.freeze({ shirt: 0xe4553f, shorts: 0x23262e, skin: 0xc68a62, hair: 0x2b1d14, shoes: 0xf2f2f2, cap: 0xf4f1ea, racket: 0x202227 });
export const NEAR_KIT = Object.freeze({ shirt: 0x1f4fa8, shorts: 0xf3f3f1, skin: 0xe0b08a, hair: 0x6b4a2b, shoes: 0xf6f6f6, racket: 0x1a1c20 });

const ZERO = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _lp = new THREE.Vector3();
const _lf = new THREE.Vector3();
const _lu = new THREE.Vector3();

export class Presenter {
  // opts: {scene, world, audio, pulse(hand, intensity, ms), settings, quality}
  constructor({ scene, world, audio = null, pulse = null, settings = {} }) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.pulse = pulse;
    this.settings = settings;
    this.time = 0;
    this.game = null;

    this.ballView = new BallView(scene);

    // the human's racket: a child of the scene posed from RacketRig's matrix
    this.racket = createRacketMesh();
    this.racket.name = 'human-racket';
    this.racket.matrixAutoUpdate = false;
    this.racket.visible = false;
    scene.add(this.racket);
    this._offHandName = null;
    this.offHand = null;
    this.setHand(settings.hand || 'right');

    this.farBody = new PlayerBody({ handed: 'right', colors: FAR_KIT });
    this.farBody.group.name = 'far-player';
    scene.add(this.farBody.group);
    this.nearBody = new PlayerBody({ handed: 'right', colors: NEAR_KIT, racketMesh: createRacketMesh() });
    this.nearBody.group.name = 'near-player';
    this.nearBody.group.visible = false;
    scene.add(this.nearBody.group);

    this.scoreboard = new Scoreboard({ width: 3.2, height: 1.6 });
    const size = world.scoreboard.userData?.size;
    this.scoreboard.mesh.scale.setScalar(size ? size.width / 3.2 : 1.25);
    world.scoreboard.add(this.scoreboard.mesh);
    // a second view of the same board (same texture: one more draw call, no
    // more painting) on the right side wall by the net, angled at the near
    // baseline: about 17 m from where you play instead of 31 m
    this.sideBoard = new THREE.Mesh(this.scoreboard.mesh.geometry, this.scoreboard.material);
    this.sideBoard.name = 'scoreboard-side';
    this.sideBoard.position.set(BOUNDS.x - 0.12, COURT.fenceHeight + 0.95, -1.2);
    this.sideBoard.lookAt(0, 1.7, COURT.halfLength + 1);
    this.sideBoard.scale.setScalar(0.9);
    this.sideBoard.updateMatrix();
    this.sideBoard.matrixAutoUpdate = false;
    scene.add(this.sideBoard);
    this._boardVersion = -1;
    this._lastHitAt = -10;

    this.callout = new Callout();
    this.callout.object3D.name = 'callout';
    scene.add(this.callout.object3D);
    this.calloutsEnabled = true;

    // close-call marker: a ring round the mark for a moment
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.15, 0.175, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe04a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
    );
    ring.name = 'close-call';
    ring.renderOrder = 5;
    ring.visible = false;
    scene.add(ring);
    this.ring = ring;
    this._ringT = 0;

    this.lastClose = null; // {position, margin, time}: the broadcast camera reads it
    // Desktop views only: keep the ball at least this many pixels in radius
    // (a 67 mm ball is under a pixel from a TV camera 40 m away). The headset
    // always shows it at its true size.
    this.minBallPixels = 0;
    this.viewportHeight = 720;
    this._listenerAt = new THREE.Vector3(1e9, 0, 0);
    this._listenerFwd = new THREE.Vector3();
    this.counters = { hits: 0, bounces: 0, calls: 0, says: 0, haptics: 0, marks: 0 };
    this.onEvent = null; // optional hook (debug / robot observer)
  }

  setGame(game) {
    this.game = game;
    this.nearBody.group.visible = !game.nearIsHuman;
    this.racket.visible = false;
    if (this.offHand) this.offHand.visible = false;
    this._boardVersion = -1;
    this.callout.clear();
  }

  // Racket hand changed: the glove moves to the other hand.
  setHand(hand) {
    const off = hand === 'left' ? 'right' : 'left';
    if (off === this._offHandName) return;
    if (this.offHand) {
      this.offHand.removeFromParent();
      this.offHand.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    this._offHandName = off;
    this.offHand = createHandMesh(off);
    this.offHand.name = 'off-hand';
    this.offHand.visible = false;
    this.scene.add(this.offHand);
  }

  // dt: frame time (s, 0 while paused). camera: the viewing camera (XR camera
  // in a session). humanInput: the frame's world poses (or null).
  // calloutEye: where the callout toast takes the head to be (default: camera).
  update(dt, camera, humanInput = null, calloutEye = camera) {
    const game = this.game;
    if (!game) return;
    this.time += dt;
    this._events(game);

    // bodies first: the held ball sits in their hands
    this.farBody.update(dt, game.far.pose);
    if (!game.nearIsHuman) this.nearBody.update(dt, game.nearAI.pose);

    // human racket and glove
    if (game.nearIsHuman) {
      const rr = game.racket;
      this.racket.visible = rr.valid;
      if (rr.valid) {
        this.racket.matrix.copy(rr.pose.matrix);
        this.racket.matrixWorldNeedsUpdate = true;
      }
      const og = humanInput && humanInput.offGrip;
      this.offHand.visible = !!og;
      if (og) {
        this.offHand.position.copy(og.position);
        this.offHand.quaternion.copy(og.quaternion);
      }
    } else {
      this.racket.visible = false;
      this.offHand.visible = false;
    }

    // the ball: in a hand, in flight, or not in play
    let pos = null;
    let spin = ZERO;
    if (game.ballHeld === null) {
      if (game.ballInPlay) {
        pos = game.ball.state.position;
        spin = game.ball.state.spin;
      }
    } else if (game.ballHeld === NEAR) {
      if (game.nearIsHuman) pos = game.toss.ballPosition(_bp);
      else if (game.nearAI.pose.ballInHand) pos = this.nearBody.tossHand(_bp);
    } else if (game.ballHeld === FAR && game.far.pose.ballInHand) pos = this.farBody.tossHand(_bp);
    this.ballView.update(pos, spin, dt, !!pos);
    if (this.minBallPixels > 0 && pos) {
      const d = Math.max(0.1, camera.position.distanceTo(pos));
      const px = (BALL.radius / d) * (this.viewportHeight / 2) / Math.tan(((camera.fov || 50) * Math.PI) / 360);
      const k = this.minBallPixels / px;
      this.ballView.mesh.scale.setScalar(k > 1 ? Math.min(3.5, k) : 1);
    } else this.ballView.mesh.scale.setScalar(1);

    // scoreboard: repaint when the board changed, but not on a hit frame
    if (game.board.version !== this._boardVersion && this.time - this._lastHitAt > 0.2) {
      const b = game.board;
      this._boardVersion = b.version;
      this.scoreboard.set(b.snapshot, { names: b.names, info: b.info, sub: b.sub, mode: b.mode });
    }
    this.scoreboard.draw();

    this._updateRing(dt);
    this.callout.update(dt, calloutEye);
    this.world.update(dt, this.time);
    this._listener(camera);
  }

  _events(game) {
    const ev = game.events;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (this.onEvent) this.onEvent(e);
      switch (e.type) {
        case 'hit':
          this.counters.hits++;
          this._lastHitAt = this.time;
          this.audio?.hit({ speed: e.speed, quality: e.quality, position: e.position });
          break;
        case 'haptic':
          this.counters.haptics++;
          if (this.pulse) this.pulse(this.settings.hand === 'left' ? 'left' : 'right', e.intensity, e.duration);
          break;
        case 'bounce':
          this.counters.bounces++;
          this.counters.marks++;
          this.world.addBounceMark(e.position, e.speedIn, e.velocity);
          this.audio?.bounce({ speed: e.speedIn, surface: e.surface, position: e.position });
          if (e.close) this._closeCall(e);
          break;
        case 'net':
          this.audio?.net({ kind: e.kind, speed: e.speed, position: e.position });
          break;
        case 'wall':
          this.audio?.bounce({ speed: Math.min(6, e.speed * 0.3), surface: 'hard', position: e.position });
          break;
        case 'call':
          this.counters.calls++;
          if (this.calloutsEnabled) this.callout.show(e.text, { sub: e.sub || '', color: TONES[e.tone] || '#ffffff', seconds: e.seconds || 1.6 });
          break;
        case 'say':
          this.counters.says++;
          this.audio?.say(e.text);
          break;
        case 'crowd':
          if (e.kind === 'hush') this.audio?.hush(14);
          else if (e.kind !== 'none') {
            this.audio?.crowd(e.kind);
            this.world.cheer(e.level ?? 0.5);
          }
          break;
        default:
          break;
      }
    }
    ev.length = 0;
  }

  _closeCall(e) {
    this.ring.position.set(e.position.x, 0.006, e.position.z);
    this.ring.visible = true;
    this._ringT = 2.8;
    this.lastClose = { position: e.position.clone(), margin: e.margin, time: this.time };
  }

  _updateRing(dt) {
    if (!this.ring.visible) return;
    this._ringT -= dt;
    if (this._ringT <= 0) {
      this.ring.visible = false;
      return;
    }
    const t = 2.8 - this._ringT;
    const pulse = 0.75 + 0.25 * Math.sin(t * 9);
    this.ring.material.opacity = Math.min(1, t * 6, this._ringT * 2) * pulse;
    const s = 1 + 0.12 * Math.sin(t * 9);
    this.ring.scale.set(s, 1, s);
  }

  // Audio listener on the camera; only touched when the head really moved.
  _listener(camera) {
    if (!this.audio) return;
    const e = camera.matrixWorld.elements;
    _lp.set(e[12], e[13], e[14]);
    _lf.set(-e[8], -e[9], -e[10]);
    if (_lp.distanceToSquared(this._listenerAt) < 4e-4 && _lf.dot(this._listenerFwd) > 0.9994) return;
    this._listenerAt.copy(_lp);
    this._listenerFwd.copy(_lf);
    _lu.set(e[4], e[5], e[6]);
    this.audio.setListener(_lp, _lf.normalize(), _lu.normalize());
  }
}
