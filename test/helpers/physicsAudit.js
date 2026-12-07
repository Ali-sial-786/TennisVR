// The physics audit: representative shots flown through the game's own ball
// simulator (BallSim: flight, net, bounce) and compared with published
// measurements. Used by tools/physics-audit.mjs (prints the tables in
// docs/dev/reports/physics-realism.md) and test/physicsReference.test.js
// (holds the model inside the published bands).
//
// Every shot is launched the way the game launches one: a speed and a spin
// from the published data, solved through the real flight model
// (shotSolver.solveShot) to land on a typical target, then flown by BallSim on
// each surface at the game's 2 ms sub-step. Nothing here is tuned per shot.
//
// Sources (full citations in docs/dev/reports/physics-realism.md):
//   SRE13  Sakurai, Reid & Elliott 2013, Sports Biomech 12(1): elite serves,
//          flat 52.0 m/s 127 rad/s axis 65.6 deg, slice 46.4 m/s 232 rad/s
//          68.4 deg, kick 40.8 m/s 336 rad/s 54.5 deg (axis above horizontal,
//          close to perpendicular to the velocity)
//   TDI24  ATP / Tennis Data Innovations 2024 tour averages: forehand 73-76 mph
//          (117-122 km/h) 2708-2844 rpm, backhand 66-68 mph, 1775-1977 rpm
//   LANE16 Lane et al. 2016, Proc IMechE P 230: Hawk-Eye, ATP 250 hard court,
//          surface impacts in play: incidence 18.9 +- 8.5 deg, rebound
//          23.1 +- 9.2 deg (rebound typically 0-10 deg steeper than incidence)
//   CR19   Cross 2019 (topspin and the apparent court speed): Hawk-Eye mean
//          incident speed at the bounce about 21.6 m/s
//   ML15   Rioult et al. 2015 (Hawk-Eye serves): 46.5 m/s launch -> 31.9 m/s at
//          the bounce (0.69)
//   KR17   Kovalchik & Reid 2017, J Sports Sci Med 16: AO 2012-2017 Hawk-Eye,
//          pro men's serves cross the net at a median 1.42 m (IQR 1.26-1.60)
//   OTT16  On the T, AO 2014-16 Hawk-Eye: forehands mostly cross 0.5-0.8 m
//          above the net (about 20 players within 0.6 m; Nadal 0.78 m)
//   ATP23  ATP/Infosys, Madrid 2023: rally contact height 1.08 / 1.22 m
//   ITF    ITF ball rebound 1.35-1.47 m from 2.54 m on a rigid floor; CPR =
//          100(1 - mu) + 150(0.81 - e) from a 30 m/s, 16 deg, no-spin bounce;
//          slow <= 29, medium 35-39, medium-fast 40-44, fast >= 45
//   CR03   Cross 2003, Sports Eng 6:95: e_y up to 0.9 for an oblique bounce on
//          a slow court; PT08 Cross 2008, Physics Today: e_y ~0.75 hard
//          (near-normal), grass 0.6-0.75, clay mu up to 0.9, the ball digs in
//          and is deflected upward on clay
import * as THREE from 'three';
import { BallSim } from '../../src/physics/ballSim.js';
import { solveShot, solveShotByClearance } from '../../src/physics/shotSolver.js';
import { spinComponents, liftCoefficient } from '../../src/physics/flight.js';
import { AIR, BALL, COURT, SURFACES, netHeightAt, kmh, mps, radPerSec, rpm } from '../../src/core/constants.js';

const R = BALL.radius;
const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Spin of a shot from a total rate and the axis elevation above the
// horizontal (SRE13's convention: 0 = pure topspin / backspin, 90 = pure
// sidespin), plus an optional share about the direction of travel (gyro).
// Returns {topspin, sidespin, gyro} in rad/s (sidespin > 0 curves left).
export function axisSpin(totalRpm, elevationDeg, gyroShare = 0) {
  const w = radPerSec(totalRpm);
  const g = w * gyroShare;
  const perp = Math.sqrt(Math.max(0, w * w - g * g));
  return { topspin: perp * Math.cos(elevationDeg * DEG), sidespin: perp * Math.sin(elevationDeg * DEG), gyro: g };
}

// The shots. Near player hits toward the far half (z < 0); a right-hander.
// `ref` = the published figures this shot is held to (with their source).
export const SHOTS = [
  {
    id: 'flatServe',
    label: 'Flat 1st serve, 190 km/h, 1220 rpm (axis 65.6 deg)',
    from: V(0.3, 2.8, 12.0),
    target: V(-0.45, 0, -(COURT.serviceLine - 0.5)), // the T, 0.5 m inside the service line
    kmh: 190,
    spin: axisSpin(1220, 65.6),
    serve: true,
    ref: { bounceRatio: [0.66, 0.74, 'ML15 0.69; Yandell ~0.7'], netHeight: [1.1, 1.6, 'KR17 median 1.42 m (IQR 1.26-1.60), all serves'] },
  },
  {
    id: 'sliceServe',
    label: 'Slice 1st serve, 167 km/h, 2220 rpm (axis 68.4 deg)',
    from: V(0.3, 2.8, 12.0),
    target: V(-3.4, 0, -(COURT.serviceLine - 1.0)), // wide
    kmh: 167,
    spin: axisSpin(2220, 68.4),
    serve: true,
    ref: { netHeight: [1.1, 1.75, 'KR17 IQR 1.26-1.60'] },
  },
  {
    id: 'kickServe',
    label: 'Kick 2nd serve, 147 km/h, 3210 rpm (axis 54.5 deg)',
    from: V(0.3, 2.75, 12.0),
    target: V(-2.4, 0, -(COURT.serviceLine - 1.2)),
    kmh: 147,
    spin: axisSpin(3210, 54.5, 0.15),
    serve: true,
    ref: { netHeight: [1.26, 2.2, 'KR17 upper quartile 1.60 m; 2nd serves clear higher'] },
  },
  {
    id: 'proForehand',
    label: 'Pro topspin forehand, 120 km/h, 2750 rpm, cross-court',
    from: V(2.2, 1.0, 12.6),
    target: V(-2.6, 0, -(COURT.halfLength - 2.6)),
    kmh: 120,
    spin: { topspin: radPerSec(2750), sidespin: 0, gyro: 0 },
    ref: { netClear: [0.45, 1.3, 'OTT16 mostly 0.5-0.8 m'], angleIn: [12, 28, 'LANE16 18.9 +- 8.5 deg'], speedIn: [17, 27, 'CR19 mean 21.6 m/s'], heightAtBaseline: [0.75, 1.45, 'ATP23 rally contact 1.08-1.22 m'] },
  },
  {
    id: 'proBackhand',
    label: 'Pro topspin backhand, 107 km/h, 1900 rpm, cross-court',
    from: V(-2.0, 1.0, 12.4),
    target: V(2.6, 0, -(COURT.halfLength - 2.6)),
    kmh: 107,
    spin: { topspin: radPerSec(1900), sidespin: 0, gyro: 0 },
    ref: { netClear: [0.3, 1.3, 'OTT16 backhands flatter'], angleIn: [10.4, 27.4, 'LANE16'] },
  },
  {
    id: 'clubForehand',
    label: 'Club forehand, 95 km/h, 1500 rpm, middle',
    from: V(1.2, 0.95, 12.3),
    target: V(-0.8, 0, -(COURT.halfLength - 4.5)),
    kmh: 95,
    spin: { topspin: radPerSec(1500), sidespin: 0, gyro: 0 },
    ref: {},
  },
  {
    id: 'flatDrive',
    label: 'Flat drive, 145 km/h, 900 rpm, down the line',
    from: V(2.6, 1.05, 12.2),
    target: V(3.0, 0, -(COURT.halfLength - 1.8)),
    kmh: 145,
    spin: { topspin: radPerSec(900), sidespin: 0, gyro: 0 },
    ref: { netClear: [0.1, 0.7, 'OTT16 flattest hitters <= 0.55-0.6 m'] },
  },
  {
    id: 'sliceBackhand',
    label: 'Slice backhand, 95 km/h, -1500 rpm',
    from: V(-2.2, 0.9, 12.4),
    target: V(2.0, 0, -(COURT.halfLength - 3.2)),
    kmh: 95,
    spin: { topspin: radPerSec(-1500), sidespin: 0, gyro: 0 },
    ref: {},
  },
  {
    // lobs are solved the way the AI plays them (shotMaker: by net clearance)
    id: 'topspinLob',
    label: 'Topspin lob over a net player, 2500 rpm, 3.4 m over the net',
    from: V(1.0, 0.9, 12.8),
    target: V(-1.0, 0, -(COURT.halfLength - 1.5)),
    clearance: 3.4,
    spin: { topspin: radPerSec(2500), sidespin: 0, gyro: 0 },
    ref: {},
  },
  {
    id: 'defensiveLob',
    label: 'Defensive lob, 600 rpm, 5 m over the net',
    from: V(-1.0, 0.7, 13.5),
    target: V(0.5, 0, -(COURT.halfLength - 2.0)),
    clearance: 5.0,
    spin: { topspin: radPerSec(600), sidespin: 0, gyro: 0 },
    ref: {},
  },
  {
    id: 'dropShot',
    label: 'Drop shot, 45 km/h, -2000 rpm, from 2 m inside the baseline',
    from: V(0.5, 0.95, 9.9),
    target: V(-1.0, 0, -2.3),
    kmh: 45,
    spin: { topspin: radPerSec(-2000), sidespin: 0, gyro: 0 },
    ref: {},
  },
];

// Fly a launch on a surface. Returns the flight's checkpoints.
export function flyLaunch(position, velocity, spin, surface) {
  const sim = new BallSim({ surface });
  sim.launch(position, velocity, spin);
  const r = {
    launchKmh: kmh(velocity.length()),
    launchDeg: Math.atan2(velocity.y, Math.hypot(velocity.x, velocity.z)) / DEG,
    netHeight: null, // ball centre height over the net (m)
    netClear: null, // ball bottom above the net top (m)
    netKmh: null,
    apex: position.y, // before the first bounce
    bounce: null, // first bounce
    apex2: 0, // after the first bounce
    baseline: null, // crossing the far baseline after the bounce: {y, kmh, t}
    behind1: null, // 1 m behind it
    bounce2: null, // second bounce
    stopped: null, // 'wall' / 'net': the checkpoints after the bounce end there
    sideKick: 0, // deg the path turns sideways at the first bounce
  };
  const events = [];
  const dt = 1 / 500;
  let prev = position.clone();
  const base = -COURT.halfLength;
  for (let i = 0; i < 6 / dt && sim.active; i++) {
    events.length = 0;
    sim.step(dt, events);
    const p = sim.state.position;
    const v = sim.state.velocity;
    if (r.netHeight === null && prev.z > 0 && p.z <= 0) {
      const u = prev.z / (prev.z - p.z);
      const x = prev.x + u * (p.x - prev.x);
      const y = prev.y + u * (p.y - prev.y);
      r.netHeight = y;
      r.netClear = y - R - netHeightAt(x);
      r.netKmh = kmh(v.length());
    }
    for (const e of events) {
      if (e.type === 'wall' || e.type === 'net') r.stopped ||= e.type;
      if (e.type !== 'bounce') continue;
      if (!r.bounce) {
        const vin = e.velocityIn;
        r.bounce = {
          t: e.time,
          x: e.position.x,
          z: e.position.z,
          depthInside: COURT.halfLength + e.position.z, // > 0 inside the far baseline
          speedIn: e.speedIn,
          speedOut: e.speedOut,
          angleIn: e.angleIn / DEG,
          angleOut: e.angleOut / DEG,
          slid: e.slid,
          cor: e.cor,
          spinOut: rpm(spinComponents(e.velocity, e.spin, {}).topspin),
        };
        const hin = Math.atan2(vin.x, -vin.z);
        const hout = Math.atan2(e.velocity.x, -e.velocity.z);
        r.sideKick = (hout - hin) / DEG;
      } else if (!r.bounce2) {
        r.bounce2 = { t: e.time, z: e.position.z, x: e.position.x };
      }
    }
    if (r.bounce && !r.bounce2 && !r.stopped) {
      r.apex2 = Math.max(r.apex2, p.y);
      if (!r.baseline && prev.z > base && p.z <= base) r.baseline = { y: p.y, kmh: kmh(v.length()), t: sim.time };
      if (!r.behind1 && prev.z > base - 1 && p.z <= base - 1) r.behind1 = { y: p.y, kmh: kmh(v.length()), t: sim.time };
    } else if (!r.bounce) r.apex = Math.max(r.apex, p.y);
    prev.copy(p);
    if (r.bounce2 && r.baseline) break;
  }
  return r;
}

// Solve a shot (its speed and spin, or its net clearance, onto its target)
// and fly it on `surface`.
export function flyShot(shot, surface) {
  const sol =
    shot.clearance !== undefined
      ? solveShotByClearance({ from: shot.from, target: shot.target, clearance: shot.clearance, topspin: shot.spin.topspin, sidespin: shot.spin.sidespin, gyro: shot.spin.gyro })
      : solveShot({ from: shot.from, target: shot.target, speed: mps(shot.kmh), topspin: shot.spin.topspin, sidespin: shot.spin.sidespin, gyro: shot.spin.gyro, loft: shot.loft || 'low' });
  if (!sol) return null;
  const r = flyLaunch(sol.position, sol.velocity, sol.spin, surface);
  r.solvedClear = sol.netClearance;
  return r;
}

// ITF Court Pace Rating test: a no-spin ball at 30 m/s and 16 deg incidence.
// Returns {mu, e, cpr, speedOut, angleOut}.
export function cprTest(surface, speed = 30, angleDeg = 16) {
  const sim = new BallSim({ surface, net: false, walls: false });
  const a = angleDeg * DEG;
  sim.launch(V(0, R + 1e-4, 0), V(0, -speed * Math.sin(a), speed * Math.cos(a)), V(0, 0, 0));
  const ev = [];
  for (let i = 0; i < 50 && !ev.some((e) => e.type === 'bounce'); i++) sim.step(1e-4, ev);
  const b = ev.find((e) => e.type === 'bounce');
  const vin = b.velocityIn;
  const vout = b.velocity;
  const e = vout.y / -vin.y;
  const mu = (vin.z - vout.z) / (vout.y - vin.y);
  return { mu, e, cpr: 100 * (1 - mu) + 150 * (0.81 - e), speedOut: vout.length(), angleOut: b.angleOut / DEG, slid: b.slid };
}

// ITF ball rebound test: dropped from 2.54 m (bottom of the ball), rebound
// height of the bottom of the ball (spec 1.35-1.47 m on a rigid floor).
export function dropTest(surface) {
  const sim = new BallSim({ surface, net: false, walls: false });
  sim.launch(V(0, 2.54 + R, 0), V(0, 0, 0), V(0, 0, 0));
  let bounced = false;
  let top = 0;
  const ev = [];
  for (let i = 0; i < 4000 && sim.active; i++) {
    ev.length = 0;
    sim.step(1 / 1000, ev);
    if (ev.some((e) => e.type === 'bounce')) {
      if (bounced) break;
      bounced = true;
    }
    if (bounced) top = Math.max(top, sim.state.position.y);
  }
  return top - R;
}

// Lift coefficient of the model against the published fits at spin
// parameters S = R w / v.
export function liftTable(Ss = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.5]) {
  return Ss.map((S) => ({
    S,
    model: liftCoefficient(S, AIR.clMax),
    stepanek: 1 / (2.022 + 0.981 / S), // Stepanek 1988 (as reproduced by Scholte 2017)
    crossForm: S / (2 * S + 1), // Cross & Lindsey form, uncapped
  }));
}

export const SURFACE_IDS = ['hard', 'clay', 'grass'];
export const surfaces = () => SURFACE_IDS.map((id) => SURFACES[id]);
