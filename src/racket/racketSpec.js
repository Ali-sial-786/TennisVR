// The racket the player swings: one set of numbers shared by the collision
// shape, the impact physics and the mesh, so what you see is what hits.
//
// Racket frame (every racket module uses it):
//   origin = centre of the butt cap, +Y along the handle toward the tip,
//   strings in the XY plane (string normal = +/-Z), +X across the head.
// Metres, kilograms, kg m^2.
//
// The values are a typical modern 100 in^2 "tweener" (research/physics.md,
// section 4): 27 in long, 320 g strung, 32.5 cm balance, swingweight 320
// kg cm^2. The mass properties are what decide how the ball comes off the
// strings; the geometry decides where it touches.
//
// One deliberate reconciliation: with the 0.685 m length, a 12 mm frame and
// the 0.325 m long inner hoop, the centre of the string bed sits 0.5105 m
// from the butt (the reference's 0.52 m would push the tip to 0.6945 m).
// Real 27 in / 100 in^2 frames measure 0.505-0.515 m, so the geometry wins.

const length = 0.685;
const mass = 0.32;
const balance = 0.325; // centre of mass, from the butt
const swingweight = 0.032; // about an axis across the handle at the pivot below
const swingweightPivot = 0.1;
const twistweight = 0.00145; // about the long (Y) axis

const frameWidth = 0.012; // frame tube, in the string plane
const frameDepth = 0.023; // frame tube, across the strings ("beam")
const innerA = 0.1625; // string-bed semi-axis along Y
const innerB = 0.125; // string-bed semi-axis along X
const headCenterY = length - frameWidth - innerA; // 0.5105

// Centre-line ellipse of the frame tube (the tube is frameWidth x frameDepth)
const hoopA = innerA + frameWidth / 2;
const hoopB = innerB + frameWidth / 2;

// Throat: two arms (an open "V") from the top of the shaft to the hoop.
const throatJoinDeg = 34; // where the arms meet the hoop, from 6 o'clock
const jr = (throatJoinDeg * Math.PI) / 180;
const throatHoopX = hoopB * Math.sin(jr);
const throatHoopY = headCenterY - hoopA * Math.cos(jr);

// Inertia about the centre of mass (racket axes). The head is nearly planar,
// so the in-plane axis obeys the perpendicular-axis theorem: Iz = Ix + Iy.
const inertiaCm = swingweight - mass * (balance - swingweightPivot) ** 2; // 0.0158

export const RACKET = Object.freeze({
  length,
  mass,
  balance,
  swingweight,
  swingweightPivot,
  inertiaCm, // about X through the CM ("recoil weight"): face-on hits along the handle
  twistweight, // about Y: face-on hits off the long axis
  head: Object.freeze({ centerY: headCenterY, innerA, innerB, area: Math.PI * innerA * innerB }),
  frame: Object.freeze({ width: frameWidth, depth: frameDepth, hoopA, hoopB }),
  stringBed: Object.freeze({
    halfThickness: 0.002, // two layers of 1.25-1.3 mm string, plus a little give
    mains: 16,
    crosses: 19,
    gauge: 0.0013,
  }),
  throat: Object.freeze({
    joinDeg: throatJoinDeg,
    // arm centre lines, right arm (+X); the left arm mirrors it
    x0: 0,
    y0: 0.205, // starts buried in the collar

    x1: throatHoopX,
    y1: throatHoopY,
    halfWidth: 0.0065, // in plane
    halfDepth: 0.0105, // across the strings
  }),
  shaft: Object.freeze({ y0: 0.188, y1: 0.224, halfWidth: 0.0105, halfDepth: 0.0115 }),
  handle: Object.freeze({
    length: 0.2,
    radius: 0.0168, // collision cylinder; the octagon below lies within +/-0.7 mm of it
    apothem: 0.0162, // octagonal pallet: grip size about 4 1/4 in (L2)
    buttCap: 0.01,
  }),
  gripOriginY: 0.1, // palm centre (WebXR grip-space origin) on the handle
  // Ball-on-racket restitution (clamped head) and friction
  corString: 0.85, // string-bed centre
  corStringRim: 0.8, // near the frame
  // the harder the ball meets the bed the more of it is lost in the ball: 0.0012 per m/s of closing speed over 20 m/s,
  // so 0.03 less at 45 m/s, at most 0.04 (racketPhysics.js stringCor)
  corStringFade: Object.freeze({ from: 20, slope: 0.0012, max: 0.04 }),
  corFrame: 0.6,
  corThroat: 0.45,
  corHandle: 0.35,
  stringFriction: 0.4, // ball felt on strings, sliding
  stringTangentialCor: 0.15, // string snap-back (0 = leaves rolling)
  frameFriction: 0.25,
  frameSpinKeep: 0.3, // a frame hit keeps only this much of its spin
  nodeY: 0.54, // first bending-mode node (no sting)
  sweetRadius: 0.045,
});

// Derived values
export const HEAD_CENTER_Y = headCenterY;
export const CM_Y = balance;
export const TIP_Y = length;
// Centre of percussion for the hand pivot (q = I_pivot / (M d) from the pivot)
export const COP_Y = swingweightPivot + swingweight / (mass * (balance - swingweightPivot)); // 0.544
export const NODE_Y = RACKET.nodeY;
// The "sweet spot" players feel: between the string-bed centre and the node/COP
export const SWEET_SPOT_Y = (headCenterY + (NODE_Y + COP_Y) / 2) / 2; // ~0.526
// Principal moments of inertia about the CM, racket axes
export const INERTIA = Object.freeze({
  x: inertiaCm, // 0.0158
  y: twistweight, // 0.00145
  z: inertiaCm + twistweight, // 0.01725
});
export const RACKET_INERTIA_Z = INERTIA.z;
