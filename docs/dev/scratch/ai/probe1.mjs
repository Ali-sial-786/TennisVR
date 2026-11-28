import * as THREE from '/home/user/TennisVR/node_modules/three/build/three.module.js';
import { solveShot, solveShotByClearance, solveToss, SOLVER_STATS } from '/home/user/TennisVR/src/physics/shotSolver.js';
import { predict, firstBounce, netCrossing, sampleAt } from '/home/user/TennisVR/src/physics/ballSim.js';
import { SURFACES, radPerSec, rpm, kmh, mps } from '/home/user/TennisVR/src/core/constants.js';
const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const from=V(1,1.0,-12.5);
function rep(label, r){ if(!r){console.log(label,'null');return;} console.log(label, 'v',kmh(r.speed).toFixed(1),'km/h el',(r.elevation*180/Math.PI).toFixed(2),'clr',r.netClearance.toFixed(2),'apex',r.apex.toFixed(2),'tf',r.flightTime.toFixed(2)); }
for (const top of [1500,2500,3200]) for (const clr of [0.6,1.0,1.5]) {
  SOLVER_STATS.flights=0;
  const t0=performance.now();
  const r=solveShotByClearance({from,target:V(-2,0,9.5),clearance:clr,topspin:radPerSec(top)});
  const t1=performance.now();
  rep(`top${top} clr${clr} ${(t1-t0).toFixed(2)}ms fl${SOLVER_STATS.flights}`, r);
}
for (const sp of [90,110,130,150]) {
  SOLVER_STATS.flights=0;
  const t0=performance.now();
  const r=solveShot({from,target:V(-2,0,9.5),speed:mps(sp),topspin:radPerSec(2500)});
  const t1=performance.now();
  rep(`speed${sp} ${(t1-t0).toFixed(2)}ms fl${SOLVER_STATS.flights}`, r);
}
// predict timing
const r=solveShot({from,target:V(-2,0,9.5),speed:mps(120),topspin:radPerSec(2500)});
let t0=performance.now();
let p;
for(let i=0;i<20;i++) p=predict({position:from,velocity:r.velocity,spin:r.spin},SURFACES.hard,{maxTime:4,maxBounces:2});
console.log('predict ms', ((performance.now()-t0)/20).toFixed(3), 'count', p.count, 'dur', p.duration.toFixed(2));
// after-bounce heights
const fb=firstBounce(p);
console.log('bounce', fb.position, fb.t);
const pos=V();
for (let t=fb.t; t<p.duration; t+=0.05){ sampleAt(p,t,pos,null); console.log(t.toFixed(2), pos.z.toFixed(2), pos.y.toFixed(2)); }
// sensitivity: elevation +-1deg, azimuth, speed
function land(vel, spin){ const q=predict({position:from,velocity:vel,spin},SURFACES.hard,{maxTime:4,maxBounces:1}); const b=firstBounce(q); const n=netCrossing(q); return {b:b?b.position:null, n: n?n.clearance:null, net:q.events.some(e=>e.type==='net')}; }
const base=land(r.velocity,r.spin); console.log('base',base.b, base.n);
for (const dth of [-1,-0.5,0.5,1]) { const v=r.velocity.clone(); const h=Math.hypot(v.x,v.z); const s=v.length(); const th=Math.atan2(v.y,h)+dth*Math.PI/180; const nv=V(v.x/h*Math.cos(th)*s, Math.sin(th)*s, v.z/h*Math.cos(th)*s); const L=land(nv,r.spin); console.log('dth',dth,L.b&&L.b.z.toFixed(2),L.n&&L.n.toFixed(2),L.net); }
for (const ds of [-0.05,0.05]) { const L=land(r.velocity.clone().multiplyScalar(1+ds),r.spin); console.log('ds',ds,L.b&&L.b.z.toFixed(2),L.n&&L.n.toFixed(2)); }
