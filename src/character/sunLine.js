// Where the sun ends on a player. By day the right stand's shade lies over
// the right of the court with a crisp edge; the court, the ground shadows and
// the ball kids are in it, and the players stayed sunlit there. Each player
// (and your own hands and racket together) has one uniform, a plane in the
// world: how far a point is into the sun, dot(line, (p, 1)), 0 in the shade
// .. 1 in the sun over the edge's penumbra. charShade.js takes it at every
// vertex and scales the direct light by it: the line crosses a body at the
// height and the slant it has there, legs first as they walk into it.
//
//   day     the shade's outline on the court, traced once from the occluders
//           the court is painted from (sunlight.js), as a table of distances
//           to it; near a player it is a straight edge, and the shade's face
//           rises from it along the sun.
//   golden  the session's half-space (timeOfDay.js), as before; and the
//           stand's shade painted on the court, which stays under it.
//   night   all lit (the floodlights).
//
// The plane is in the world and moves only with the edge's bend, so it needs
// no smoothing in time: eased, the line would trail the court's as they run.
import { WALL } from '../world/layout.js';
import { sunVisibility, courtSun } from '../world/sunlight.js';

export const SUN_LINE = Object.freeze({
  edge: 0.22, // m on the court: the stand's edge, shade to sun
  chest: 0.9, // m: the height the plane is taken at
  golden: 1.43, // per m of height: the session's own edge (timeOfDay.js todPlaneLit)
  blend: 0.5, // m: where the two shades of golden hour meet, one turns into the other
});

// A uniform's value: all lit until placed.
export const sunLine = () => ({ value: new Float32Array([0, 0, 0, 1]) });
// Yours: the hands, the racket, and the near body (one player at a time stands there).
export const NEAR_SUN = sunLine();

const CELL = 0.5;
const NX = Math.ceil((2 * WALL.x) / CELL) + 1;
const NZ = Math.ceil((2 * WALL.z) / CELL) + 1;
const IN = 0.05; // (as courtSun: not in the wall itself)
const X = (i) => Math.max(IN - WALL.x, Math.min(WALL.x - IN, i * CELL - WALL.x));
const Z = (j) => Math.max(IN - WALL.z, Math.min(WALL.z - IN, j * CELL - WALL.z));

let _dist = null;
// Metres from the shade's outline at each node, positive in the sun. ~10 ms, once (the presenter, at load).
export function shadeDistance() {
  if (_dist) return _dist;
  const lit = new Uint8Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) lit[j * NX + i] = courtSun(X(i), Z(j)) > 0.5 ? 1 : 0;
  // where the outline crosses a cell's side, by halving
  const cross = (i0, j0, i1, j1) => {
    const a = lit[j0 * NX + i0];
    if (a === lit[j1 * NX + i1]) return null;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 6; k++) {
      const m = (lo + hi) / 2;
      if (sunVisibility(X(i0) + (X(i1) - X(i0)) * m, 0.01, Z(j0) + (Z(j1) - Z(j0)) * m) > 0.5 === !!a) lo = m;
      else hi = m;
    }
    const m = (lo + hi) / 2;
    return [X(i0) + (X(i1) - X(i0)) * m, Z(j0) + (Z(j1) - Z(j0)) * m];
  };
  const seg = [];
  for (let j = 0; j < NZ - 1; j++)
    for (let i = 0; i < NX - 1; i++) {
      const n = lit[j * NX + i] + lit[j * NX + i + 1] + lit[(j + 1) * NX + i] + lit[(j + 1) * NX + i + 1];
      if (n === 0 || n === 4) continue;
      const c = [cross(i, j, i + 1, j), cross(i, j, i, j + 1), cross(i + 1, j, i + 1, j + 1), cross(i, j + 1, i + 1, j + 1)].filter(Boolean);
      for (let k = 0; k + 1 < c.length; k += 2) seg.push(c[k][0], c[k][1], c[k + 1][0] - c[k][0], c[k + 1][1] - c[k][1]);
    }
  const out = new Float32Array(NX * NZ);
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) {
      const x = i * CELL - WALL.x;
      const z = j * CELL - WALL.z;
      let best = 1e4;
      for (let k = 0; k < seg.length; k += 4) {
        const dx = seg[k + 2];
        const dz = seg[k + 3];
        const rx = x - seg[k];
        const rz = z - seg[k + 1];
        const t = Math.max(0, Math.min(1, (rx * dx + rz * dz) / (dx * dx + dz * dz + 1e-12)));
        const ex = rx - dx * t;
        const ez = rz - dz * t;
        best = Math.min(best, ex * ex + ez * ez);
      }
      out[j * NX + i] = (lit[j * NX + i] ? 1 : -1) * Math.sqrt(best);
    }
  _dist = out;
  return out;
}

// (perf pass 5: at AT[0], AT[1] into AT[2], five times a body and frame: a double passed or returned is a heap object)
const AT = new Float64Array(3);
function distanceAt(D) {
  const u = Math.max(0, Math.min(NX - 1.001, (AT[0] + WALL.x) / CELL));
  const v = Math.max(0, Math.min(NZ - 1.001, (AT[1] + WALL.z) / CELL));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const o = j * NX + i;
  AT[2] = (D[o] * (1 - a) + D[o + 1] * a) * (1 - b) + (D[o + NX] * (1 - a) + D[o + NX + 1] * a) * b;
}

// The plane for a player standing at (x, z) under `cast` (SESSIONS[t].shadow, or DAY_CAST by day), into
// `out` (sunLine().value). No allocation.
const _at = { x: 0.5, z: 0.5 };
export function placeSunLine(out, x, z, cast) {
  _at.x = x;
  _at.z = z;
  placeSunLineAt(out, _at, cast);
}
// ... standing at a position (per frame).
export function placeSunLineAt(out, position, cast) {
  const x = position.x;
  const z = position.z;
  if (cast.cross) {
    out[0] = out[1] = out[2] = 0;
    out[3] = 1;
    return;
  }
  // the chest's shadow on the court, its distance from the outline and which way that grows
  const D = shadeDistance();
  const sx = cast.dir[0] * cast.perM; // m along the court per m of height
  const sz = cast.dir[1] * cast.perM;
  const qx = x + sx * SUN_LINE.chest;
  const qz = z + sz * SUN_LINE.chest;
  const h = CELL;
  AT[0] = qx + h;
  AT[1] = qz;
  distanceAt(D);
  let gx = AT[2];
  AT[0] = qx - h;
  distanceAt(D);
  gx = (gx - AT[2]) / (2 * h);
  AT[0] = qx;
  AT[1] = qz + h;
  distanceAt(D);
  let gz = AT[2];
  AT[1] = qz - h;
  distanceAt(D);
  gz = (gz - AT[2]) / (2 * h);
  AT[1] = qz;
  distanceAt(D);
  const d = AT[2];
  const k = 1 / SUN_LINE.edge;
  out[0] = gx * k;
  out[1] = (gx * sx + gz * sz) * k;
  out[2] = gz * k;
  out[3] = 0.5 + (d - gx * qx - gz * qz) * k;
  const P = cast.plane;
  if (P[2] > 0) {
    // golden hour's own half-space, and whichever of the two is nearer to shading the chest
    const u = P[3] + SUN_LINE.chest / P[2] - (P[0] * x + P[1] * z); // m into the sun along the court
    const t = Math.max(0, Math.min(1, 0.5 + (d - u) / (2 * SUN_LINE.blend)));
    const g = SUN_LINE.golden;
    out[0] += (-P[2] * P[0] * g - out[0]) * t;
    out[1] += (g - out[1]) * t;
    out[2] += (-P[2] * P[1] * g - out[2]) * t;
    out[3] += (0.5 + P[2] * P[3] * g - out[3]) * t;
  }
}
