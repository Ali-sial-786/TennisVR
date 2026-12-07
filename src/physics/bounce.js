// Ball-on-court bounce: Cross's grip-slip model in full 3D.
//
// Why this model (physics reference section 3; Cross 2002, Am. J. Phys. 70,
// 1093; Cross 2008, Physics Today): a tennis ball does not simply lose a
// fixed fraction of its speed. Friction acts on the contact point, whose
// velocity is v_c = v_t + w x (-R n). If friction can stop the contact point
// during the impact the ball GRIPS and leaves slightly over-spinning
// (tangential restitution e_x); otherwise it SLIDES the whole time and the
// friction impulse is mu (1 + e_y) |v_n|. That single rule gives the real
// on-court behaviour:
//   - below ~20 deg incidence a flat ball skids, above it grips;
//   - topspin lowers |v_c| so the ball grips sooner, keeps its pace and kicks
//     on; slice raises |v_c|, skids, loses pace and usually leaves with its
//     backspin reversed;
//   - spin about the vertical axis (sidespin) does not move the contact point,
//     so a slice serve keeps curving after it lands (only a small twisting
//     loss is applied);
//   - spin about the direction of travel (gyro) moves the contact point
//     sideways, so a kick serve jumps sideways off the court.
// The vertical COR falls with impact speed and is a little lower for steep
// impacts (the ITF drop test is near-normal, the court-pace test oblique).
//
// `contactImpulse` is the same grip-slip impulse for any static surface
// normal, and net.js / ballSim.js reuse it for the net cord, posts and walls.
import { BALL } from '../core/constants.js';
import { hypot2, hypot3 } from './hypot.js';

const R = BALL.radius;
const ALPHA = BALL.inertiaFactor;

// Tuning knobs for the effective vertical COR and the twist loss.
//   e_y_eff = clamp(cor - speedSlope (|v_n| - refSpeed), cor - minDrop, cor + maxGain)
//             - normalLoss sin^4(theta)      (normalLoss by surface, see below)
// normalLoss is 0.035, not the reference's 0.06: the reference calibrated it
// without air drag, and with drag the 2.54 m ITF drop then rebounds only
// 1.32 m (spec 1.35-1.47). 0.035 gives 1.40 m with drag included.
//
// Clay has its own, larger normalLoss (normalLossBySurface). Its high vertical
// COR is an OBLIQUE-bounce effect: the ball digs into the loose top layer and
// the front of the dent deflects it upward (Cross 2008, Physics Today), which
// is how a slow court can show e_y up to 0.9 on an oblique bounce (Cross 2003,
// Sports Eng 6:95) and why clay's CPR is slow. Dropped straight down there is
// nothing to deflect it, and a clay court absorbs at least as much as the
// rigid floor of the ITF rebound test (the ITF rates courts' vertical rebound
// relative to that rigid reference). With one normalLoss for all courts the
// 2.54 m drop rebounded 1.51 m on clay, higher than the rigid floor (1.40 m)
// and above the ITF ball's own 1.35-1.47 m range. 0.09 gives 1.32 m (94 % of
// the hard court's) and leaves every oblique bounce, and the CPR (22.9), as
// it was: sin^4 of a 16-30 deg incidence is 0.006-0.06.
export const BOUNCE_TUNING = {
  speedSlope: 0.008,
  refSpeed: 8,
  minDrop: 0.12,
  maxGain: 0.03,
  normalLoss: 0.035,
  normalLossBySurface: { clay: 0.09 },
  twistKeep: 0.9, // fraction of spin about the court normal kept per bounce
};

export function effectiveCor(surface, normalSpeed, sinIncidence) {
  CI[0] = normalSpeed;
  CI[1] = sinIncidence;
  effectiveCorBuffered(surface);
  return CI[2];
}

// Scratch for the buffered (allocation-free) forms: V8 boxes doubles passed
// to, or returned from, a call it does not inline. effectiveCorBuffered reads
// normalSpeed, sinIncidence from CI[0], CI[1] and writes e to CI[2];
// contactImpulseBuffered reads nx, ny, nz, e, mu, ex, twistKeep from CI[3..9].
export const CI = new Float64Array(10);

export function effectiveCorBuffered(surface) {
  const normalSpeed = CI[0];
  const sinIncidence = CI[1];
  const T = BOUNCE_TUNING;
  const ey = surface.cor;
  let e = ey - T.speedSlope * (normalSpeed - T.refSpeed);
  if (e < ey - T.minDrop) e = ey - T.minDrop;
  if (e > ey + T.maxGain) e = ey + T.maxGain;
  const s2 = sinIncidence * sinIncidence;
  const nl = T.normalLossBySurface[surface.id];
  e -= (nl === undefined ? T.normalLoss : nl) * s2 * s2;
  CI[2] = e < 0 ? 0 : e > 1 ? 1 : e;
}

// Grip-slip impulse for a ball touching a static surface with unit normal n
// (pointing from the surface toward the ball centre). Mutates velocity and
// spin (THREE.Vector3). e = normal COR, mu = sliding friction, ex = tangential
// COR when the ball grips, twistKeep = fraction of the spin about n kept.
// Returns 0 if the ball is separating (nothing done), 1 if it gripped,
// 2 if it slid through the contact.
export function contactImpulse(velocity, spin, nx, ny, nz, e, mu, ex = 0, twistKeep = 1) {
  CI[3] = nx;
  CI[4] = ny;
  CI[5] = nz;
  CI[6] = e;
  CI[7] = mu;
  CI[8] = ex;
  CI[9] = twistKeep;
  return contactImpulseBuffered(velocity, spin);
}

// contactImpulse with its numbers in CI[3..9] (see CI).
export function contactImpulseBuffered(velocity, spin) {
  const nx = CI[3], ny = CI[4], nz = CI[5], e = CI[6], mu = CI[7], ex = CI[8], twistKeep = CI[9];
  const v = velocity;
  const w = spin;
  const vn = v.x * nx + v.y * ny + v.z * nz;
  if (vn >= 0) return 0;
  // tangential velocity of the centre
  const tx = v.x - vn * nx;
  const ty = v.y - vn * ny;
  const tz = v.z - vn * nz;
  // contact point velocity: v_t + w x (-R n) = v_t - R (w x n)
  const cx = tx - R * (w.y * nz - w.z * ny);
  const cy = ty - R * (w.z * nx - w.x * nz);
  const cz = tz - R * (w.x * ny - w.y * nx);
  const vc = hypot3(cx, cy, cz);

  // normal: v_n2 = -e v_n1
  const jn = -(1 + e) * vn;
  v.x += jn * nx;
  v.y += jn * ny;
  v.z += jn * nz;

  // spin about the normal: friction at a point contact can't change it; the
  // contact patch twists a little of it away
  if (twistKeep !== 1) {
    const wn = (w.x * nx + w.y * ny + w.z * nz) * (1 - twistKeep);
    w.x -= wn * nx;
    w.y -= wn * ny;
    w.z -= wn * nz;
  }

  if (vc < 1e-9) return 1;
  const jSlide = mu * jn;
  const jGrip = (ALPHA * (1 + ex) * vc) / (1 + ALPHA);
  const slid = jSlide < jGrip;
  const j = slid ? jSlide : jGrip;
  const ux = cx / vc;
  const uy = cy / vc;
  const uz = cz / vc;
  v.x -= j * ux;
  v.y -= j * uy;
  v.z -= j * uz;
  // dw = (j / (alpha R)) (n x u)
  const k = j / (ALPHA * R);
  w.x += k * (ny * uz - nz * uy);
  w.y += k * (nz * ux - nx * uz);
  w.z += k * (nx * uy - ny * ux);
  return slid ? 2 : 1;
}

// Bounce off the court (normal +y). Mutates state.velocity and state.spin
// for a ball touching the ground with velocity.y < 0; position is left to the
// caller. Returns info (shared object unless `out` is given):
//   {speedIn, speedOut, slid, angleIn, angleOut, cor, normalSpeed}
// angles are measured up from the court surface (radians).
const _info = { speedIn: 0, speedOut: 0, slid: false, angleIn: 0, angleOut: 0, cor: 0, normalSpeed: 0 };
export function bounce(state, surface, out = _info) {
  const v = state.velocity;
  const speedIn = v.length();
  const vn = -v.y;
  out.speedIn = speedIn;
  out.normalSpeed = vn > 0 ? vn : 0;
  out.angleIn = Math.atan2(vn, hypot2(v.x, v.z));
  if (vn <= 0) {
    out.speedOut = speedIn;
    out.slid = false;
    out.angleOut = out.angleIn;
    out.cor = 0;
    return out;
  }
  CI[0] = vn;
  CI[1] = vn / speedIn;
  effectiveCorBuffered(surface);
  const e = CI[2];
  CI[3] = 0;
  CI[4] = 1;
  CI[5] = 0;
  CI[6] = e;
  CI[7] = surface.mu;
  CI[8] = surface.corX;
  CI[9] = BOUNCE_TUNING.twistKeep;
  const mode = contactImpulseBuffered(v, state.spin);
  out.cor = e;
  out.slid = mode === 2;
  out.speedOut = v.length();
  out.angleOut = Math.atan2(v.y, hypot2(v.x, v.z));
  return out;
}
