// What the player sees of the ball: an optic-yellow felt sphere whose seam
// turns with the real spin, its shadow on the court (the depth cue that lets
// you judge height and bounce point in VR), and a faint motion streak that
// appears only for fast balls. A little emissive keeps the ball bright
// against dark windscreens and in shade.
//
// The shadow is cast by the venue's sun, like the baked shadows around it:
// it sits where the sun puts it, offset from the point under the ball along
// the sun's ground direction by the ball's height / tan(elevation) (0.73 m
// per metre of height), an ellipse stretched along that direction by
// 1 / sin(elevation), and it stays dark and fairly tight as the ball rises
// (a real sun shadow barely blurs), so the gap between ball and shadow
// reads the height and the two meet exactly at the bounce.
//
// The time of day (timeOfDay.js) moves both: setSession(session) takes the
// session's shadow (golden hour's low sun: longer and further; night's
// floodlights: straight under the ball, a little lighter) and the ball's
// emissive floor (a touch more at golden hour and at night, so the ball
// stays the brightest small thing in view). Day's values are the constants
// above: nothing changes.
import * as THREE from 'three';
import { still } from '../app/stillObjects.js';
import { BALL } from '../core/constants.js';
import { makeCanvas, makeRng, canvasTexture } from './textures.js';
import { SUN_DIR } from './layout.js';
import { planeLit } from './timeOfDay.js';

// the sun's ground direction (where shadows fall), its elevation stretch
const SUN_GROUND = Math.hypot(SUN_DIR.x, SUN_DIR.z);
export const SHADOW_DIR = Object.freeze({ x: -SUN_DIR.x / SUN_GROUND, z: -SUN_DIR.z / SUN_GROUND });
export const SHADOW_PER_M = SUN_GROUND / SUN_DIR.y; // ground offset per metre of height
export const SHADOW_STRETCH = 1 / SUN_DIR.y; // 1 / sin(elevation): SUN_DIR is a unit vector
const SHADOW_YAW = Math.atan2(SHADOW_DIR.x, SHADOW_DIR.z);

const OPTIC = 0xd6f03c;

// A lob is seen from below, its shaded side against the sky (it was darker than a cloud: L* 70 on 85): over this
// height (m, from .. to) it gets more of its own light, the session's ball.loft.
export const LOFT_AT = Object.freeze([2.6, 4.6]);

// Easy's "swing now" cue, round 8 (presenter.js CUE): a hue shift alone
// (warm -> green over a yellow-green ball) is the red/green confusion axis
// and fails anyone not looking straight at the ball, so the cue is also
//   - light: an emissive added on top of the felt (not through its yellow
//     map: the green and blue it adds are what the felt cannot give), so
//     the ball brightens clearly wherever it is not already at the
//     display's white (the sun-facing cap at Day is: see
//     docs/dev/reports/easy-mode.md, round 8, for the ratios reached);
//   - a ring: a thin bright halo round the ball, closing in from
//     CUE_RING.from to CUE_RING.to ball radii over CUE_RING.inS s, then
//     holding while the cue lasts. It is drawn by the ball's own mesh: the
//     vertex shader inflates the sphere to the ring's radius and the
//     fragment shader works out, per pixel, whether the eye ray meets the
//     real ball (drawn as before, lit with the true sphere's normal), the
//     ring (a flat bright colour) or neither (discarded). No new draw call,
//     no new object: the ball's one program (compiled at startup like
//     before, with these few lines) and uniforms written per frame.
// With the cue off (uRingR = 1) the sphere is not inflated and nothing is
// discarded: the ball is drawn as it always was.
export const CUE_RING = Object.freeze({ from: 2.6, to: 1.6, width: 0.32, inS: 0.15 });
export const CUE_LIGHT = Object.freeze({ add: Object.freeze([0.42, 0.95, 0.62]), ring: Object.freeze([0.45, 1, 0.6]) }); // (add: the most light the felt's lit side can still take; the ring: green, the colour the words name)
const cueVertPars = /* glsl */ `
uniform float uRingR;
varying vec3 vCueC;
varying float vCueR;
`;
const cueVert = /* glsl */ `
#include <begin_vertex>
vCueC = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vCueR = length((modelViewMatrix * vec4(${BALL.radius.toFixed(6)}, 0.0, 0.0, 0.0)).xyz);
if (uRingR > 1.0) transformed *= uRingR;
`;
const cueFragPars = /* glsl */ `
uniform float uRingR;
uniform float uCueGlow;
uniform vec3 uCueAdd;
uniform vec3 uRingColor;
uniform float uRim;
varying vec3 vCueC;
varying float vCueR;
`;
const cueFragNormal = /* glsl */ `
#include <normal_fragment_maps>
float cueRing = 0.0;
if (uRingR > 1.0) {
  vec3 cueDir = normalize(-vViewPosition);
  float tca = dot(vCueC, cueDir);
  float d2 = max(dot(vCueC, vCueC) - tca * tca, 0.0);
  float rr = sqrt(d2) / vCueR;
  if (rr > 1.0) {
    if (rr > uRingR || rr < uRingR - ${CUE_RING.width.toFixed(3)}) discard;
    cueRing = 1.0;
  } else {
    normal = normalize(cueDir * (tca - sqrt(max(vCueR * vCueR - d2, 0.0))) - vCueC);
  }
}
`;
const cueFragEmissive = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += uCueAdd * uCueGlow;
`;
const cueFragOut = /* glsl */ `
// (polish pass 2) the felt's fuzz at the limb: the fibres catch the light edge-on, a pale yellow rim.
// The ball is brighter than every backdrop it crosses; the weakest at 24 m was a bright day sky
// (11 L* apart): the rim lifts the edge pixels, which a small ball is mostly made of
{
  float rimV = 1.0 - abs(dot(normal, normalize(vViewPosition)));
  outgoingLight += uRim * 0.42 * rimV * rimV * vec3(0.92, 1.0, 0.62) * (1.0 - cueRing);
}
outgoingLight = mix(outgoingLight, uRingColor, cueRing);
#include <opaque_fragment>
`;

function feltTexture() {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const rng = makeRng(808);
  g.fillStyle = '#d4ee3a';
  g.fillRect(0, 0, W, H);
  // fuzz: random fibres in slightly lighter / darker yellow-green
  for (let i = 0; i < 9000; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const a = rng() * Math.PI;
    const l = 1 + rng() * 3.5;
    g.strokeStyle = rng() < 0.5 ? `rgba(245,255,140,${0.25 + rng() * 0.3})` : `rgba(150,175,20,${0.2 + rng() * 0.25})`;
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // seam: the classic two-lobe curve on the unit sphere,
  //   (a cos t + b cos 3t, a sin t - b sin 3t, 2 sqrt(ab) sin 2t), a + b = 1,
  // with its third axis mapped to the sphere's pole axis (stays within ±60°
  // latitude so the equirect distortion is mild). Stamped as ellipses that
  // widen with 1/sin(theta) to stay a constant width on the sphere.
  const bb = 0.28;
  const aa = 1 - bb;
  const cc = 2 * Math.sqrt(aa * bb);
  const width = 0.085; // radians of half-width (≈ 2.8 mm on the ball)
  const stamp = (style, scale) => {
    g.fillStyle = style;
    for (let i = 0; i < 2400; i++) {
      const t = (i / 2400) * Math.PI * 2;
      const x = aa * Math.cos(t) + bb * Math.cos(3 * t);
      const z = aa * Math.sin(t) - bb * Math.sin(3 * t);
      const y = cc * Math.sin(2 * t);
      // SphereGeometry: x = -cos(phi) sin(theta), y = cos(theta), z = sin(phi) sin(theta)
      const theta = Math.acos(Math.max(-1, Math.min(1, y)));
      let phi = Math.atan2(z, -x);
      if (phi < 0) phi += Math.PI * 2;
      const px = (phi / (Math.PI * 2)) * W;
      const py = (theta / Math.PI) * H;
      const ry = ((width * scale) / Math.PI) * H;
      const rx = ry / Math.max(0.3, Math.sin(theta));
      for (const off of [-W, 0, W]) {
        g.beginPath();
        g.ellipse(px + off, py, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  };
  stamp('rgba(150,170,60,0.5)', 1.35); // soft shadow either side of the seam
  stamp('#f4f6ea', 1.0);
  stamp('rgba(205,210,190,0.9)', 0.35); // groove
  return canvasTexture(c, { anisotropy: 4 });
}

function blobTexture() {
  const N = 64;
  const c = makeCanvas(N, N);
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  gr.addColorStop(0, 'rgba(0,0,0,1)');
  gr.addColorStop(0.35, 'rgba(0,0,0,0.8)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, N, N);
  return canvasTexture(c, { anisotropy: 1 });
}

const streakVert = /* glsl */ `
uniform vec3 uHead;
uniform vec3 uTail;
uniform float uRadius;
attribute float aT;
attribute float aSide;
varying float vT;
varying float vSide;
void main() {
  vec3 h = (viewMatrix * vec4(uHead, 1.0)).xyz;
  vec3 t = (viewMatrix * vec4(uTail, 1.0)).xyz;
  vec3 p = mix(t, h, aT);
  vec3 dir = h - t;
  float len = length(dir);
  dir = len > 1e-5 ? dir / len : vec3(0.0, 1.0, 0.0);
  vec3 side = normalize(cross(dir, normalize(-p)) + vec3(1e-6));
  float r = uRadius * mix(0.25, 0.95, aT);
  p += side * aSide * r;
  vT = aT;
  vSide = aSide;
  gl_Position = projectionMatrix * vec4(p, 1.0);
}
`;
const streakFrag = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColor;
varying float vT;
varying float vSide;
void main() {
  float a = uOpacity * vT * vT * (1.0 - vSide * vSide);
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;

const _dq = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _vel = new THREE.Vector3();

export class BallView {
  // felt: another view's texture (a throwaway one's: src/app/jitWarm.js)
  constructor(scene, felt = null) {
    this.group = new THREE.Group();
    this.group.name = 'ball-view';
    if (scene) scene.add(this.group);

    const map = felt || feltTexture();
    this.material = new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.32, toneMapped: false }); // display-space colour: the ball's readability is tuned, the grade never touches it
    // Easy's "swing now" light and ring (CUE_RING, above): uniforms on the ball's own program
    this.cueUniforms = {
      uRingR: { value: 1 },
      uCueGlow: { value: 0 },
      uCueAdd: { value: new THREE.Color().fromArray(CUE_LIGHT.add) },
      uRingColor: { value: new THREE.Color().fromArray(CUE_LIGHT.ring) },
      uRim: { value: 1 }, // (polish pass 2) the felt's fuzz rim: the session's (timeOfDay.js ball.rim)
    };
    const cu = this.cueUniforms;
    this.material.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, cu);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${cueVertPars}`).replace('#include <begin_vertex>', cueVert);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${cueFragPars}`)
        .replace('#include <normal_fragment_maps>', cueFragNormal)
        .replace('#include <emissivemap_fragment>', cueFragEmissive)
        .replace('#include <opaque_fragment>', cueFragOut);
    };
    this.material.customProgramCacheKey = () => 'tennisvr-ball-cue-1';
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, 24, 16), this.material);
    this.mesh.name = 'ball';
    this.group.add(this.mesh);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    );
    this.shadow.name = 'ball-shadow';
    this.shadow.renderOrder = 3;
    this.shadow.rotation.y = SHADOW_YAW; // local z along the sun's ground direction
    this.group.add(this.shadow);

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Array(18).fill(0), 3));
    sg.setAttribute('aT', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1], 1));
    sg.setAttribute('aSide', new THREE.Float32BufferAttribute([-1, 0, 1, -1, 0, 1], 1));
    sg.setIndex([0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5]);
    this.streakUniforms = {
      uHead: { value: new THREE.Vector3() },
      uTail: { value: new THREE.Vector3() },
      uRadius: { value: BALL.radius },
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(0xeaff8a) },
    };
    this.streak = new THREE.Mesh(
      sg,
      new THREE.ShaderMaterial({ uniforms: this.streakUniforms, vertexShader: streakVert, fragmentShader: streakFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
    );
    // forceSinglePass: three draws a transparent DoubleSide material twice
    // (back faces, then front faces), flagging the material for an update
    // before each draw, so every frame it rebuilt the program parameters
    // and cache key four times (two eyes). The streak is one flat ribbon
    // whose triangles never overlap, so one pass draws the same pixels.
    this.streak.frustumCulled = false;
    this.streak.renderOrder = 4;
    this.streak.name = 'ball-streak';
    this.group.add(this.streak);
    still(this.group, this.streak); // (perf pass 7: the ribbon's ends are uniforms)

    this.quads = null; // (joinShadows)
    this.fx = null; // (joinFx)
    this.prev = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this._fast = 0; // frames in a row the ball has moved fast (the streak)
    this.hasPrev = false;
    this.maxSpinStep = 0.9; // rad per frame: above this the seam would strobe
    this.groundY = 0;
    // the session's shadow and glow (setSession); Day's are the constants
    this.shadowDirX = SHADOW_DIR.x;
    this.shadowDirZ = SHADOW_DIR.z;
    this.shadowPerM = SHADOW_PER_M;
    this.shadowStretch = SHADOW_STRETCH;
    this.shadowDark = 1;
    this.shadowPlane = null;
    this.glowBase = 0.32;
    this.loft = 0.5; // a high ball's share more: LOFT_AT
    this._up = 0;
    this.cue = [0.28, 1, 0.55];
    this._glow = [0, 0];
    this.ringT = -1; // s the cue's ring has been closing in (-1: no ring)
  }

  // A time-of-day session (timeOfDay.js SESSIONS[t]): where the shadow falls
  // and how dark, and the ball's emissive floor. Material values only.
  setSession(s) {
    const sh = s.shadow;
    this.shadowDirX = sh.dir[0];
    this.shadowDirZ = sh.dir[1];
    this.shadowPerM = sh.perM;
    this.shadowStretch = sh.stretch;
    this.shadowDark = sh.opacity;
    this.shadowPlane = sh.plane[2] > 0 ? sh.plane : null;
    this.shadow.rotation.y = Math.atan2(sh.dir[0], sh.dir[1]);
    this.glowBase = s.ball.emissive;
    this.loft = s.ball.loft ?? 0;
    this.cue = s.ball.cue;
    this.cueUniforms.uRim.value = s.ball.rim ?? 1;
    this.setGlow(this._glow[0], this._glow[1]);
  }

  // (perf pass 7) The ball's shadow drawn with the players' (playerShadow.js ShadowQuads): one draw per eye less in
  // every frame with a ball. Its mesh stays as where the shadow is placed.
  joinShadows(quads) {
    this.quads = quads;
    this.group.remove(this.shadow);
    this.shadow.material.map.dispose(); // (never uploaded)
    this.shadow.geometry.dispose();
  }

  // (perf pass 7) ... and its streak with the impact effects (impactFx.js), one more draw less.
  joinFx(fx) {
    const u = fx.material.uniforms;
    for (const k of ['uHead', 'uTail', 'uRadius', 'uOpacity']) u[k] = this.streakUniforms[k];
    this.fx = fx;
    this.group.remove(this.streak);
  }

  // position: Vector3 (world); spin: angular velocity Vector3 (rad/s, world);
  // dt: frame time (s); visible: boolean.
  update(position, spin, dt, visible = true) {
    const show = !!visible && !!position;
    this.mesh.visible = this.shadow.visible = show;
    if (!show) {
      this.streak.visible = false;
      this.hasPrev = false;
      this._fast = 0;
      if (this.quads) this.quads.setBall(this.shadow);
      if (this.fx) this.fx.streak(false);
      return;
    }
    this.mesh.position.copy(position);
    const up = THREE.MathUtils.smoothstep(position.y, LOFT_AT[0], LOFT_AT[1]);
    if (up !== this._up) {
      this._up = up;
      this.setGlow(this._glow[0], this._glow[1]);
    }

    // visual rotation from the spin vector: q <- dq(omega * dt) * q
    if (spin && dt > 0) {
      const w = spin.length();
      if (w > 1e-4) {
        const step = Math.min(w * dt, this.maxSpinStep);
        _dq.setFromAxisAngle(_axis.copy(spin).divideScalar(w), step);
        this.mesh.quaternion.premultiply(_dq);
      }
    }

    // velocity from motion (smoothed); a jump means a new ball / reset
    if (this.hasPrev && dt > 0) {
      _vel.subVectors(position, this.prev).divideScalar(dt);
      this._fast = _vel.lengthSq() > 10 * 10 ? this._fast + 1 : 0;
      if (_vel.lengthSq() > 120 * 120) this.velocity.set(0, 0, 0);
      else this.velocity.lerp(_vel, 0.6);
    } else this.velocity.set(0, 0, 0);
    this.prev.copy(position);
    this.hasPrev = true;

    // the sun's shadow: offset along its ground direction, stretched along
    // it, a little softer and lighter with height but always clear
    const h = Math.max(0, position.y - this.groundY - BALL.radius);
    const off = (position.y - this.groundY) * this.shadowPerM;
    const size = BALL.radius * 2.6 * (1 + h * 0.3);
    this.shadow.position.set(position.x + this.shadowDirX * off, this.groundY + 0.003, position.z + this.shadowDirZ * off);
    this.shadow.scale.set(size, 1, size * this.shadowStretch);
    this.shadow.material.opacity = this.shadowDark === 1 ? 0.62 / (1 + h * 0.3) : (0.62 * this.shadowDark) / (1 + h * 0.3);
    // golden hour: inside the stands' shade there is no sun to cast it, only
    // the sky's soft shadow straight under the ball: it slides back under the
    // ball, round and a little lighter (the height cue stays where you play)
    if (this.shadowPlane) {
      const lit = planeLit(this.shadow.position.x, 0, this.shadow.position.z, this.shadowPlane, 0.5);
      if (lit < 1) {
        this.shadow.position.x = position.x + this.shadowDirX * off * lit;
        this.shadow.position.z = position.z + this.shadowDirZ * off * lit;
        this.shadow.scale.z = size * (1 + (this.shadowStretch - 1) * lit);
        this.shadow.material.opacity *= 0.6 + 0.4 * lit;
      }
    }

    if (this.quads) this.quads.setBall(this.shadow);

    // streak only for fast balls (> ~15 m/s), short and faint; (perf pass 7) not for one step of a ball put into a hand
    const speed = this.velocity.length();
    const k = THREE.MathUtils.smoothstep(speed, 15, 32);
    if (k > 0.001 && this._fast > 1) {
      this.streak.visible = true;
      const len = Math.min(0.9, speed * 0.018);
      this.streakUniforms.uHead.value.copy(position);
      this.streakUniforms.uTail.value.copy(position).addScaledVector(this.velocity, -len / speed);
      this.streakUniforms.uOpacity.value = 0.38 * k;
    } else this.streak.visible = false;
    if (this.fx) this.fx.streak(this.streak.visible);
  }

  // The Play style's "in reach" cue (presenter): 0 = the normal ball, 1 =
  // glowing warm; `now` (Easy's "swing now", 0..1) turns it a vivid green
  // over that. Material uniforms only: no recompile, no upload.
  setGlow(k, now = 0) {
    const m = this.material;
    this._glow[0] = k;
    this._glow[1] = now;
    const n = now > 0 ? (now < 1 ? now : 1) : 0;
    const b = this.glowBase + this.loft * this._up; // the session's floor: 0.32 at Day
    const iw = b === 0.32 ? 0.32 + 0.68 * k : b + (1 - b) * k; // (Day: the expression it always was, to the bit)
    const gw = 1 - 0.08 * k;
    const bw = 1 - 0.5 * k;
    m.emissiveIntensity = iw + (1.25 - iw) * n;
    const c = this.cue; // Easy's "swing now" green: (0.28, 1, 0.55) at Day
    m.emissive.setRGB(1 + (c[0] - 1) * n, gw + (c[1] - gw) * n, bw + (c[2] - bw) * n);
    this.cueUniforms.uCueGlow.value = n; // (round 8) the light the felt cannot give
  }

  // The cue's ring (round 8, CUE_RING): on (dt: the frame's step; it closes
  // in over CUE_RING.inS s, then holds) or off. Uniform writes only.
  setRing(on, dt = 0) {
    const u = this.cueUniforms.uRingR;
    if (!on) {
      this.ringT = -1;
      u.value = 1;
      return;
    }
    this.ringT = this.ringT < 0 ? 0 : this.ringT + (dt > 0 ? dt : 0);
    const k = this.ringT >= CUE_RING.inS ? 1 : this.ringT / CUE_RING.inS;
    const e = k * (2 - k); // (eases in: fast at first, settling on the ball)
    u.value = CUE_RING.from + (CUE_RING.to - CUE_RING.from) * e;
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  }
}
