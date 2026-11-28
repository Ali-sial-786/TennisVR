// Where things stand around the court, shared by the geometry builders and
// the baked ground shadows so a chair's painted shadow sits under the chair.
// Pure data: imports cleanly in Node.
import { BOUNDS, COURT } from '../core/constants.js';

// Direction TOWARD the sun (unit). Bright late afternoon, sun high behind the
// near player's right shoulder: the human never serves into it, the far
// windscreen is front-lit, and shadows fall toward -x / -z.
const sx = 0.5;
const sy = 0.8;
const sz = 0.3;
const sl = Math.hypot(sx, sy, sz);
export const SUN_DIR = Object.freeze({ x: sx / sl, y: sy / sl, z: sz / sl });

// Ground offset of a shadow cast by a point at height h.
export const shadowOffset = (h) => ({ x: (-SUN_DIR.x / SUN_DIR.y) * h, z: (-SUN_DIR.z / SUN_DIR.y) * h });

export const WALL = Object.freeze({ x: BOUNDS.x, z: BOUNDS.z, height: COURT.fenceHeight, thickness: 0.15 });

// Tiered stands behind every wall.
export const STANDS = Object.freeze({
  rows: 10,
  rowDepth: 0.85,
  riser: 0.45,
  firstFloor: 2.6, // floor of the front row (top of the windscreen is at 3.2)
  start: WALL.thickness, // first row starts right behind the wall
  seatSpacing: 0.6,
  aisleHalf: 0.65,
  // aisle centres along each stand (metres along its length, from its centre)
  aislesLong: [-15, -7.5, 0, 7.5, 15],
  aislesShort: [-6.5, 0, 6.5],
});
export const rowFloor = (i) => STANDS.firstFloor + i * STANDS.riser;
export const rowFront = (i) => STANDS.start + i * STANDS.rowDepth;
export const STAND_TOP = rowFloor(STANDS.rows - 1);
export const STAND_BACK = rowFront(STANDS.rows);

// Umpire chair beside the left net post (x < 0), facing the court (+x).
export const UMPIRE = Object.freeze({ x: -7.35, z: 0, seatY: 2.05, width: 0.8, depth: 0.8 });
// Player benches either side of the umpire chair, facing the court.
export const BENCHES = Object.freeze([
  { x: -8.15, z: -2.6, length: 1.6 },
  { x: -8.15, z: 2.6, length: 1.6 },
]);
// Line-judge chairs in the back corners, facing the court.
export const LINE_CHAIRS = Object.freeze([
  { x: -7.9, z: -17.6, yaw: 0 },
  { x: 7.9, z: -17.6, yaw: 0 },
  { x: -7.9, z: 17.6, yaw: Math.PI },
  { x: 7.9, z: 17.6, yaw: Math.PI },
]);

// Scoreboard on the front of the far stand, left of centre, above the
// windscreen, angled to face the near baseline. 4 m × 2 m (2:1) so the
// score stays readable from the near baseline ~31 m away.
export const SCOREBOARD = Object.freeze({ x: -5.2, y: 4.8, z: -BOUNDS.z - 0.32, width: 4.0, height: 2.0 });
