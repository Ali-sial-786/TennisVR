// Court positions a tennis player chooses: where to stand to serve and to
// return, where to recover to after a shot (the bisector of the opponent's
// possible angles), and when the opponent is likely to strike the ball the
// player just hit (for the split step).
//
// Geometry notes: "deuce" is the server's right as they face the net, so the
// deuce stance is at x = +|x| for the NEAR player (facing -z) and x = -|x| for
// the FAR player (facing +z); the serve goes diagonally across into the box
// given by referee.serviceBox. Everything here allocates nothing except where
// noted; results go into caller-supplied vectors.
import { COURT, other, zSign } from '../core/constants.js';
import { serviceBox } from '../game/referee.js';
import { sampleAt, crossTime, firstBounce } from '../physics/ballSim.js';
import { hypot2 } from '../physics/hypot.js';

// x sign of the server's stance for a serve side (deuce = server's right)
export const stanceSign = (side, serveSide) => (serveSide === 'ad' ? -1 : 1) * zSign(side);

// Facing yaw (strokeSpec convention: forward = (sin yaw, 0, cos yaw)) of a
// player on `side` looking straight at the net.
export const netYaw = (side) => (zSign(side) > 0 ? Math.PI : 0);

export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Yaw facing from (x, z) toward (tx, tz).
export const yawToward = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

// Server's stance (feet) for a serve: just behind the baseline beside the
// centre mark.
export function servePosition(side, serveSide, prof, out) {
  const zs = zSign(side);
  return out.set(stanceSign(side, serveSide) * prof.serve.stanceX, 0, zs * (COURT.halfLength + 0.12));
}

// Intersection with z = zLine of the bisector of the angle at (ox, oz)
// between the directions to (ax, az) and (bx, bz). Returns x.
function bisectorX(ox, oz, ax, az, bx, bz, zLine) {
  let ux = ax - ox;
  let uz = az - oz;
  let l = hypot2(ux, uz);
  ux /= l;
  uz /= l;
  let wx = bx - ox;
  let wz = bz - oz;
  l = hypot2(wx, wz);
  wx /= l;
  wz /= l;
  const hx = ux + wx;
  const hz = uz + wz;
  if (Math.abs(hz) < 1e-6) return ox;
  return ox + (hx * (zLine - oz)) / hz;
}

// Receiver's stance for a serve: behind the baseline (first serve deeper),
// on the bisector of the server's T and wide angles into the box.
export function returnPosition(side, serveSide, serveNumber, prof, out) {
  const zs = zSign(side);
  const server = other(side);
  const box = serviceBox(server, serveSide);
  // the server stands on the opposite diagonal
  const sx = stanceSign(server, serveSide) * 0.6;
  const sz = -zs * (COURT.halfLength + 0.1);
  const depth = COURT.halfLength + prof.returnDepth[serveNumber >= 2 ? 1 : 0];
  const zLine = zs * depth;
  const boxSign = box.xMin < -1 ? -1 : 1;
  // the extremes a server really uses: T just inside the centre line, wide
  // half a metre inside the sideline and a little short
  const tX = 0.3 * boxSign;
  const tZ = zs * (COURT.serviceLine - 0.6);
  const wideX = boxSign * (COURT.singlesHalf - 0.5);
  const wideZ = zs * (COURT.serviceLine - 1.1);
  const x = bisectorX(sx, sz, tX, tZ, wideX, wideZ, zLine);
  return out.set(x, 0, zLine);
}

// Rally recovery base for `side` given where the opponent will strike the
// ball (ox, oz): on the bisector of their down-the-line and cross-court
// extremes, `depth` m behind the baseline. `positioning` blends from the
// centre mark (0) to the bisector (1). The extremes are the two corners of
// this player's court; with `angle` (m from the net, optional) the sharpest
// reply away from the striker's side is the short angle instead - a ball
// crossing the sideline that far from the net (it keeps going wider) - for
// a striker out in a corner (blended in over the first 2.5 m from the
// centre): the angle of possible replies really is wider on the cross-court
// side, and a good player shades that way.
export function recoveryPosition(side, ox, oz, depth, positioning, out, angle = 0) {
  const zs = zSign(side);
  const zBase = zs * (COURT.halfLength + depth);
  // extremes: the two corners of this player's court (a little inside)
  const cz = zs * (COURT.halfLength - 0.3);
  const ex = COURT.singlesHalf - 0.2;
  let x;
  if (angle > 0) {
    const k = Math.min(1, Math.abs(ox) / 2.5);
    const az = zs * (COURT.halfLength - 0.3 + (angle - COURT.halfLength + 0.3) * k);
    // (the cross extreme on the side away from the striker)
    x = ox >= 0 ? bisectorX(ox, oz, -ex, az, ex, cz, zBase) : bisectorX(ox, oz, -ex, cz, ex, az, zBase);
  } else x = bisectorX(ox, oz, -ex, cz, ex, cz, zBase);
  if (!Number.isFinite(x)) x = 0;
  x = Math.max(-COURT.singlesHalf, Math.min(COURT.singlesHalf, x));
  return out.set(x * positioning, 0, zBase);
}

// When (seconds after the prediction's start) and where the opponent standing
// at `opp` will most likely make contact with the ball described by `pred`
// (a ball heading to their half). A volleyer meets it before the bounce, a
// baseliner after it, near their depth. Writes the point into outPos and
// returns the time, or -1 if the ball never reaches them (net / out of the
// prediction).
export function estimateOpponentContact(pred, opp, oppSide, outPos) {
  const zo = zSign(oppSide);
  const b = firstBounce(pred);
  const depth = zo * opp.z; // distance of the opponent from the net
  if (!b || zo * b.position.z <= 0) {
    // into the net or never lands on their side
    return -1;
  }
  if (depth < COURT.serviceLine + 0.5) {
    // net player: meets it as it crosses their depth, before the bounce
    const t = crossTime(pred, opp.z);
    if (t !== null && t < b.t) {
      sampleAt(pred, t, outPos, null);
      return t;
    }
  }
  // baseliner: after the bounce, as the ball comes level with their depth, or
  // a little after the bounce if they stand in front of it
  const zb = zo * b.position.z;
  const zTake = Math.max(depth, zb + 1.5);
  let t = crossTime(pred, zo * zTake, b.t);
  if (t === null) t = Math.min(pred.duration, b.t + 0.35);
  sampleAt(pred, t, outPos, null);
  return t;
}
