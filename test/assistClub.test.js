// The Play style beyond the Beginner (see test/assistPlay.test.js for the
// sloppy human and the targets): Assisted against Club, where the CPU plays
// properly (no feeding); a competent player on Assisted, whose shots must
// stay its own (direction within ~8 deg of what it aimed at, pace that follows
// its swing); and a left-handed beginner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playCell, summarizeCell, incomingSummary, pearson, stats } from './helpers/assistStats.js';

const pct = (x) => `${(100 * x).toFixed(0)}%`;
// (9 of 10 pass: four matches, not one: a single 160-point one wins 40-52 % of its points, their mean 46 % before and since)
const clubs = [7, 8, 9, 10].map((seed) => playCell({ assist: 'full', difficulty: 'club', points: 160, seed }));
const club = clubs[0];
const robot = playCell({ assist: 'full', difficulty: 'club', points: 60, seed: 5, player: 'robot' });
const lefty = playCell({ assist: 'full', difficulty: 'rookie', points: 120, seed: 9, hand: 'left' });
{
  const c = summarizeCell(club);
  const l = summarizeCell(lefty);
  console.log(`\nPlay style beyond the Beginner:\n  Assisted vs Club: contact ${pct(c.contact)}, in ${pct(c.landedIn)}, serve in ${pct(c.serveIn)}, rally ${c.rally.toFixed(2)}, won ${pct(c.won)}\n  left-handed vs Beginner: contact ${pct(l.contact)}, in ${pct(l.landedIn)}, serve in ${pct(l.serveIn)}, won ${pct(l.won)}\n  competent robot on Assisted: heading error mean ${stats.mean(robot.headingErr).toFixed(1)} deg (p90 ${stats.pctl(robot.headingErr, 0.9).toFixed(1)}), pace ~ swing r = ${pearson(robot.swingSpeeds, robot.hitSpeeds).toFixed(2)}\n`);
}

test('Assisted against Club: you still hit and land it, and Club plays properly (no feeding)', () => {
  const m = summarizeCell(club);
  assert.ok(m.contact >= 0.8, `contact ${pct(m.contact)}`);
  assert.ok(m.landedIn >= 0.8, `in ${pct(m.landedIn)}`);
  assert.ok(m.serveIn >= 0.9, `serve in ${pct(m.serveIn)}`);
  const won = clubs.reduce((s, c) => s + summarizeCell(c).won, 0) / clubs.length;
  assert.ok(won < 0.5, `Club still wins: you won ${pct(won)}`);
  const f = incomingSummary(club);
  assert.ok(f.within1m <= 0.45, `Club places the ball: ${pct(f.within1m)} within 1 m of your forehand`);
  assert.ok(f.serveKmh[1] >= 110, `Club serves at ${f.serveKmh[1].toFixed(0)} km/h`);
});

test('a competent player on Assisted keeps its own direction and pace', () => {
  const he = robot.headingErr;
  assert.ok(he.length >= 150, `${he.length} shots`);
  assert.ok(stats.mean(he) < 6 && stats.pctl(he, 0.9) < 8, `heading error mean ${stats.mean(he).toFixed(1)} deg, p90 ${stats.pctl(he, 0.9).toFixed(1)} deg`);
  assert.ok(pearson(robot.swingSpeeds, robot.hitSpeeds) > 0.3, 'pace follows the swing');
  const m = summarizeCell(robot);
  assert.ok(m.landedIn >= 0.95 && m.won >= 0.8, `in ${pct(m.landedIn)}, won ${pct(m.won)}`);
  // and the sloppy player's pace follows its swing too
  assert.ok(pearson(club.swingSpeeds, club.hitSpeeds) > 0.7);
});

test('a left-handed beginner gets the same help', () => {
  const m = summarizeCell(lefty);
  assert.ok(m.contact >= 0.8 && m.landedIn >= 0.8 && m.serveIn >= 0.9, `contact ${pct(m.contact)}, in ${pct(m.landedIn)}, serve in ${pct(m.serveIn)}`);
  assert.ok(m.won >= 0.45, `won ${pct(m.won)}`);
  assert.ok(incomingSummary(lefty).within1m >= 0.65, 'fed to the left-hander\'s forehand');
});
