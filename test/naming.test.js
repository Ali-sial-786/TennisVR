// Who is who: one name per player everywhere (boards, callouts, umpire),
// the CPU a fictional surname per level shown with its level, and the
// umpire's calls worded the way a chair umpire says them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TennisGame, OPPONENTS, opponentName, playerNames, levelLabel } from '../src/game/game.js';
import { MatchScore } from '../src/game/score.js';
import { boardName } from '../src/ui/speedBoard.js';
import { NEAR, FAR } from '../src/core/constants.js';

const D = '–';
const win = (s, side, n) => {
  for (let i = 0; i < n; i++) s.pointWonBy(side);
};

test('every level has its own fictional opponent, a single surname that fits the boards', () => {
  const levels = ['rookie', 'club', 'pro', 'legend'];
  const names = levels.map(opponentName);
  assert.equal(new Set(names).size, 4);
  for (const n of names) {
    assert.match(n, /^[A-Z][a-z]+$/);
    assert.ok(n.length <= 9, `${n} fits the speed board`);
    assert.equal(boardName(n.toUpperCase()), n.toUpperCase());
  }
  assert.equal(opponentName('nope'), OPPONENTS.club);
  assert.deepEqual(levels.map(levelLabel), ['Beginner', 'Club', 'Pro', 'Legend']);
});

test('the game uses one name for the opponent on the boards and in the umpire calls', () => {
  const g = new TennisGame({ seed: 3, difficulty: 'pro' });
  assert.deepEqual(g.names, { near: 'YOU', far: 'MORETTI', levels: { near: '', far: 'PRO' } });
  assert.deepEqual(g.voiceNames, { near: 'You', far: 'Moretti', you: NEAR });
  assert.equal(g.board.names.far, 'MORETTI');
  g.configure({ difficulty: 'legend' });
  assert.equal(g.names.far, 'SANDOVAL');
  assert.equal(g.names.levels.far, 'LEGEND');
  assert.equal(g.voiceNames.far, 'Sandoval', 'the umpire follows a level change');
  assert.equal(g.board.names.far, 'SANDOVAL');
  const ex = new TennisGame({ seed: 3, nearPlayer: 'ai' });
  assert.deepEqual(ex.names, { near: 'HALVORSEN', far: 'OKAFOR' });
  assert.equal(ex.voiceNames.you, null);
  assert.equal(playerNames({ nearIsHuman: true, difficulty: 'rookie' }).board.far, 'PEMBERTON');
});

test('umpire wording: names for named players, "you" for you, never "Game You"', () => {
  const v = playerNames({ nearIsHuman: true, difficulty: 'pro' }).voice;
  const s = new MatchScore();
  win(s, NEAR, 4);
  assert.equal(s.callText(v), 'Game to you');
  win(s, FAR, 4);
  assert.equal(s.callText(v), 'Game, Moretti');
  win(s, FAR, 3);
  win(s, NEAR, 3);
  assert.equal(s.callText(v), 'Deuce');
  s.pointWonBy(s.server);
  assert.equal(s.callText(v), s.server === NEAR ? 'Your advantage' : 'Advantage, Moretti');
  const ex = playerNames({ nearIsHuman: false }).voice;
  const t = new MatchScore();
  win(t, FAR, 2);
  assert.equal(t.callText(ex), `Love${D}thirty`);
  win(t, FAR, 2);
  assert.equal(t.callText(ex), 'Game, Okafor');
  for (const text of [s.callText(v), t.callText(ex)]) assert.doesNotMatch(text, /\b(You|Opponent|CPU)$/);
});
