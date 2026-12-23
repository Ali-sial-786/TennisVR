// Where things stand around the court, shared by the geometry builders and
// the baked ground shadows so a chair's painted shadow sits under the chair.
// Pure data: imports cleanly in Node.
import { BOUNDS, COURT } from '../core/constants.js';

// Direction TOWARD the sun (unit). Bright late afternoon, sun high behind the
// near player's right shoulder: the human never serves into it, the far
// windscreen is front-lit, and shadows fall toward -x / -z. 48 degrees up
// (it was 54): the right stand's roof throws its edge across the right half of
// the court, from the near baseline to the far tramline, as in a real bowl.
const sx = 0.5;
const sy = Math.tan((48 * Math.PI) / 180) * Math.hypot(0.5, 0.3);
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
// The rows right behind each baseline are the backdrop of a ball in play
// seen from the other end (the windscreen is 3.2 m; a serve or a lob at the
// far baseline sits 3.2-4 m up it from your eye): those rows are a dark,
// matt "sight screen" block (charcoal steps and dark seats in stadium.js,
// people in dark clothes in crowd.js), so no light concrete, white shirt or
// stair nosing sits behind the opponent's contact.
export const SIGHT_ROWS = 3;
// (polish pass 2: only at the far end, farEnd: behind your own baseline there is nothing to track, and
// charcoal steps under dark clothes were a black pit when you turned round)
export const inSightBlock = (long, row, farEnd = true) => !long && farEnd && row < SIGHT_ROWS;
// (polish pass 2: the front row on a plinth, 14 cm, so its heads and shoulders show over the parapet)
export const rowFloor = (i) => STANDS.firstFloor + (i === 0 ? 0.14 : i * STANDS.riser);
export const rowFront = (i) => STANDS.start + i * STANDS.rowDepth;
export const STAND_TOP = rowFloor(STANDS.rows - 1);
export const STAND_BACK = rowFront(STANDS.rows);

// Vomitories (stair tunnels into the stands) at these long-side aisles,
// cutting rows VOM.rows; the opening is in the riser in front of row VOM.back.
export const VOM = Object.freeze({ aisles: [-7.5, 7.5], rows: [2, 3, 4], half: 1.3, floorRow: 1, back: 5 });

// Roof: a cantilevered canopy over the back of every stand. Its edge sweeps
// up toward the near-right corner (the main stand), so in the afternoon sun
// the roof throws a soft diagonal shadow edge across the near-right corner.
export const ROOF = Object.freeze({ inner: STAND_BACK - 3.0, outer: STAND_BACK, base: STAND_TOP + 2.9, fascia: 0.7, thick: 0.95, rise: 8 });
const clamp01 = (v) => Math.max(0, Math.min(1, v));
export function roofRise(x, z) {
  const X = BOUNDS.x + ROOF.outer;
  const Z = BOUNDS.z + ROOF.outer;
  return ROOF.rise * clamp01((x / X + 1) / 2) * clamp01((z / Z + 1) / 2);
}
// height of the canopy underside above (x, z)
export const roofY = (x, z) => ROOF.base + roofRise(x, z);

// Broadcast platform on the near stand, behind the baseline (the game's
// main TV camera sits at about (0, 8.7, 23.3), just in front of its rail).
// d = distance behind the near wall.
export const CAMERA_PLATFORM = Object.freeze({ x0: -2.7, x1: 2.7, d0: 4.7, d1: 6.6, deck: 7.32 });

// Umpire chair beside the left net post (x < 0), facing the court (+x).
export const UMPIRE = Object.freeze({ x: -7.35, z: 0, seatY: 2.05, width: 0.8, depth: 0.8 });
// Courtside speed display: an LED panel (1.6 m x 0.6 m) on a post just in
// front of the umpire chair, on the near side of the net, turned to face the
// near baseline. About 13 m from where you play and 34° left of straight
// ahead: clear of the court, the far player, the ball's flight and both
// scoreboards, and close enough that its 0.4 m digits are ~1.7° tall.
export const SPEED_BOARD = Object.freeze({ x: -7.35, y: 1.28, z: 1.02, width: 1.6, height: 0.6 });
// yaw (about +y) that turns the board's +z face toward the near baseline centre
export const SPEED_BOARD_YAW = Math.atan2(-SPEED_BOARD.x, COURT.halfLength - SPEED_BOARD.z);
// Player benches either side of the umpire chair, facing the court.
export const BENCHES = Object.freeze([
  { x: -8.15, z: -2.6, length: 1.6 },
  { x: -8.15, z: 2.6, length: 1.6 },
]);
// Line-judge chairs: back corners (facing the court) and both side walls
// level with the service lines (facing across the court). yaw: local +z is
// the direction the chair faces.
export const LINE_CHAIRS = Object.freeze([
  { x: -7.9, z: -17.6, yaw: 0 },
  { x: 7.9, z: -17.6, yaw: 0 },
  { x: -7.9, z: 17.6, yaw: Math.PI },
  { x: 7.9, z: 17.6, yaw: Math.PI },
  { x: 8.72, z: -6.4, yaw: -Math.PI / 2 },
  { x: 8.72, z: 6.4, yaw: -Math.PI / 2 },
  { x: -8.72, z: -6.6, yaw: Math.PI / 2 },
  { x: -8.72, z: 6.6, yaw: Math.PI / 2 },
]);

// Ball kids: kneeling by the net posts (clear of the umpire chair) and
// standing in the back corners, all well outside the doubles lines.
export const BALL_KIDS = Object.freeze([
  { x: 6.95, z: 0.75, yaw: -Math.PI / 2, pose: 'kneel' },
  { x: 6.95, z: -0.75, yaw: -Math.PI / 2, pose: 'kneel' },
  { x: -6.55, z: 0.95, yaw: Math.PI / 2, pose: 'kneel' },
  { x: -6.55, z: -0.95, yaw: Math.PI / 2, pose: 'kneel' },
  { x: 8.6, z: -17.85, yaw: -0.35, pose: 'stand' },
  { x: -8.6, z: -17.85, yaw: 0.35, pose: 'stand' },
  { x: 8.6, z: 17.85, yaw: Math.PI + 0.35, pose: 'stand' },
  { x: -8.6, z: 17.85, yaw: Math.PI - 0.35, pose: 'stand' },
]);

// Court-level media: photographers' pit in the far-right corner, a TV
// camera on a tripod in the far-left corner, an official by the tunnel.
export const PHOTOGRAPHERS = Object.freeze([
  { x: 6.05, z: -17.9, yaw: -0.25 },
  { x: 6.75, z: -17.95, yaw: -0.4 },
  { x: 7.3, z: -17.55, yaw: -0.55 },
]);
export const TV_CAMERA = Object.freeze({ x: -6.55, z: -17.45, yaw: 0.3 });
export const OFFICIAL = Object.freeze({ x: -8.7, z: -12.55, yaw: Math.PI / 2 + 0.3 });

// Players' tunnel through the left side wall near the far end.
export const TUNNEL = Object.freeze({ z: -14.6, width: 2.2, height: 2.45, depth: 3.6 });

// Where the player stands to read the boards: the near baseline centre,
// eye 1.7 m (test/boards.test.js holds every board's text to >= 0.6 deg
// from here; the Quest 3 shows about 25 px per degree).
export const READ_EYE = Object.freeze({ x: 0, y: 1.7, z: 12.3 });

// Scoreboard on the front of the far stand, left of centre, above the
// windscreen (its bottom edge 4 m up, above where a ball over the far court
// sits from the near baseline), angled to face the near baseline, 31 m away: 5.6 m x 1.82 m
// (the two player rows of the scoreboard canvas, src/ui/scoreboard.js), so
// the names are 0.65 deg and the score digits 0.9 deg tall from there.
export const SCOREBOARD = Object.freeze({ x: -5.0, y: 4.95, z: -BOUNDS.z - 0.32, width: 5.6, height: 5.6 * (332 / 1024) });

// The side scoreboard (the whole canvas: rows and the info strip), on the
// right by the net, 16 m from the near baseline, turned to face it. It
// hangs on brackets about 1.6 m in from the side wall, so its whole face is
// in front of the wall line (no corner behind the stand front or the
// planters) and above 3.8 m (over everything on court) from anywhere a
// player stands behind the near baseline and from the TV cameras.
export const SIDE_BOARD = Object.freeze({ x: 7.55, y: 4.55, z: -1.0, width: 2.88, height: 1.44, look: Object.freeze([0, 1.7, 12.3]) });
