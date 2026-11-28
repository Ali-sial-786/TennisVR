import * as THREE from '/home/user/TennisVR/node_modules/three/build/three.module.js';
import { TennisGame } from '/home/user/TennisVR/src/game/game.js';
import { HumanShell } from '/home/user/TennisVR/src/game/humanShell.js';
import { RobotHuman } from '/home/user/TennisVR/src/game/robotHuman.js';
const seed = Number(process.argv[2] || 5);
const g = new TennisGame({ seed, sets: 1, difficulty: process.argv[3] || 'club' });
const rig = new THREE.Group();
const shell = new HumanShell(rig, {});
const robot = new RobotHuman({ seed: seed + 100 });
const counts = {};
let steps = 0;
const dt = 1 / 90;
const t0 = performance.now();
const calls = [];
while (g.state !== 'matchOver' && steps < 90 * 60 * 25) {
  const xr = robot.update(dt, g, shell);
  const inp = shell.update(dt, xr, g);
  g.step(dt, inp);
  robot.observe(g.events);
  for (const e of g.events) {
    counts[e.type] = (counts[e.type] || 0) + 1;
    if (e.type === 'call') calls.push(e.text);
  }
  g.events.length = 0;
  steps++;
}
console.log('steps', steps, 'simTime', g.time.toFixed(1), 'ms', (performance.now() - t0).toFixed(0));
console.log(counts);
console.log(JSON.stringify(g.score.snapshot().sets), g.stats);
console.log(robot.summary());
console.log(calls.slice(0, 50).join(' | '));
const bad = robot.shots.filter(s=>s.result && s.result!=='in').slice(0,10);
console.log(bad.map(s=>JSON.stringify({k:s.kind, r:s.result, m:s.margin?.toFixed?.(2), c:s.comfortable, sp: s.speed?.toFixed(1), q:s.quality, land: s.landing && [s.landing.x.toFixed(2), s.landing.z.toFixed(2)], tgt:[s.target.x.toFixed(2), s.target.z.toFixed(2)]})).join('\n'));
