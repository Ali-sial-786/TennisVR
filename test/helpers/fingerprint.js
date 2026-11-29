// A fingerprint of a seeded run: every hit (who, where, speed, spin, racket
// region), bounce and decision, at full double precision, hashed. Two runs
// with the same fingerprint are bit-identical where it matters. Used to show
// that the 'off' Play style ("Simulation") is the game exactly as it was
// before the Play style existed (test/assist.test.js pins the hashes measured
// on the commit before it).
import * as THREE from 'three';
import { createHash } from 'node:crypto';
import { TennisGame } from '../../src/game/game.js';
import { HumanShell } from '../../src/game/humanShell.js';
import { RobotHuman } from '../../src/game/robotHuman.js';

const f = (x) => (Number.isFinite(x) ? x.toPrecision(17) : String(x));
const v3 = (v) => `${f(v.x)},${f(v.y)},${f(v.z)}`;

// opts: {player: 'robot' | 'ai' | a factory (opts) => human, difficulty, seed, frames, dt, gameOpts}
export function fingerprint({ player = 'robot', difficulty = 'club', seed = 21, frames = 72 * 120, dt = 1 / 72, gameOpts = {} } = {}) {
  const ai = player === 'ai';
  const game = new TennisGame({ seed, sets: 1, difficulty, nearPlayer: ai ? 'ai' : 'human', nearSkill: 'pro', ...gameOpts });
  const shell = ai ? null : new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const human = ai ? null : typeof player === 'function' ? player({ seed: seed + 1000 }) : new RobotHuman({ seed: seed + 10 });
  const h = createHash('sha256');
  let n = 0;
  for (let i = 0; i < frames; i++) {
    let inp = null;
    if (human) {
      const xr = human.update(dt, game, shell);
      inp = shell.update(dt, xr, game);
    }
    const from = game.events.length;
    game.step(dt, inp);
    if (human) human.observe(game.events, from);
    for (const e of game.events) {
      if (e.type === 'hit') h.update(`H${e.by}|${v3(e.position)}|${f(e.speed)}|${v3(e.spin)}|${e.quality}|${e.serve}|${e.dead ? 1 : 0}\n`);
      else if (e.type === 'bounce') h.update(`B${v3(e.position)}|${f(e.speedIn)}\n`);
      else if (e.type === 'decision') h.update(`D${e.decision.type}|${e.decision.reason}|${e.decision.winner}\n`);
      else if (e.type === 'toss') h.update(`T${e.by}|${v3(e.position)}\n`);
      else continue;
      n++;
    }
    game.events.length = 0;
    if (game.state === 'matchOver') game.restart();
  }
  h.update(`end|${f(game.time)}|${v3(game.ball.state.position)}|${game.stats.humanHits}`);
  return { hash: h.digest('hex').slice(0, 24), events: n };
}
