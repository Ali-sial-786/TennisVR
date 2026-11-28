import { TennisGame } from '/home/user/TennisVR/src/game/game.js';
const g = new TennisGame({ nearPlayer: 'ai', seed: 3, sets: 1 });
const counts = {};
let steps = 0;
const t0 = performance.now();
const calls = [];
while (g.state !== 'matchOver' && steps < 200000) {
  g.step(1 / 72, null);
  for (const e of g.events) {
    counts[e.type] = (counts[e.type] || 0) + 1;
    if (e.type === 'call') calls.push(e.text);
  }
  g.events.length = 0;
  steps++;
}
console.log('steps', steps, 'simTime', g.time.toFixed(1), 'ms', (performance.now() - t0).toFixed(0));
console.log(counts);
console.log(g.score.snapshot(), g.stats);
console.log(calls.slice(0, 40).join(' | '));
