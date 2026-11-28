import * as THREE from '/home/user/TennisVR/node_modules/three/build/three.module.js';
import { solveShot, solveShotByClearance, SOLVER_STATS } from '/home/user/TennisVR/src/physics/shotSolver.js';
import { predict, firstBounce, netCrossing, sampleAt } from '/home/user/TennisVR/src/physics/ballSim.js';
import { SURFACES, radPerSec, rpm, kmh, mps } from '/home/user/TennisVR/src/core/constants.js';
const V=(x,y,z)=>new THREE.Vector3(x,y,z);
for (const h of [2.6, 2.72, 2.85]) {
const from=V(-0.6,h,-11.5);
for (const [name,tgt] of [['T',V(0.35,0,5.7)],['wide',V(3.6,0,5.6)],['body',V(1.9,0,5.5)]]) {
  for (const sp of [120,150,180,200,215]) {
    const t0=performance.now();
    const r=solveShot({from,target:tgt,speed:mps(sp),topspin:radPerSec(1000),sidespin:radPerSec(0)});
    const ms=performance.now()-t0;
    console.log(h,name,sp,r?`el ${(r.elevation*180/Math.PI).toFixed(2)} clr ${r.netClearance.toFixed(3)} tf ${r.flightTime.toFixed(2)} ${ms.toFixed(2)}ms`:'null');
  }
}
}
const from=V(-0.6,2.65,-11.5);
for (const clr of [0.3,0.5,0.8]) for (const top of [2000,3000,3500]) {
  const r=solveShotByClearance({from,target:V(1.8,0,4.8),clearance:clr,topspin:radPerSec(top),sidespin:radPerSec(-800)});
  console.log('kick',clr,top,r?`${kmh(r.speed).toFixed(0)} el ${(r.elevation*180/Math.PI).toFixed(2)} apex ${r.apex.toFixed(2)}`:'null');
}
