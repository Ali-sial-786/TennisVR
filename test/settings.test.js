// Settings validation: defaults, clamping, bad storage, URL overrides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  SETTING_OPTIONS,
  STORAGE_KEY,
  loadSettings,
  saveSettings,
  validateSettings,
  validateSetting,
  queryOverrides,
  formatSetting,
  cycleSetting,
  stepSetting,
  SETTINGS_VERSION,
} from '../src/ui/settings.js';

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
  };
};

test('defaults match the contract', () => {
  // first-time defaults: the Easy play style (round 5), the Beginner
  // opponent, and a racket alignment for a Touch controller held naturally
  // (see settings.js)
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    assist: 'easy',
    hand: 'right',
    handTone: 'medium',
    mode: 'match',
    drillPattern: 'forehand',
    drillSpeed: 'slow',
    difficulty: 'rookie',
    surface: 'hard',
    time: 'day',
    matchLength: 'tiebreak', // round 7: a new player's first match is a tiebreak to 7
    turnMode: 'smooth', // (the owner's playtest)
    turnStick: 'right',
    snapDeg: 45,
    vignette: true,
    moveSpeed: 1.0,
    moveDir: 'court', // round 8: stick forward runs at the net
    moveNotice: false,
    recover: false,
    stance: 'standing',
    backhand: 'auto', // (feel pass; was 'one')
    sidestep: false,
    autoMove: 'autoBlink', // round 8: the blink by default (settings.js version 7)
    blinkNotice: false,
    assistNotice: false, // (closing fixes, version 8)
    handChosen: false, // round 8: the ready step asks
    coach: 'on',
    splitCue: false,
    eyeHeight: 0,
    reach: 0,
    gripRollDeg: 0,
    gripPitchDeg: -30, // round 8 (was -25)
    gripOffsetMm: 30,
    swingScale: 1.0,
    tossAssist: true,
    serveHelp: true, // (audit pass; 9 of 10 pass: on)
    twoHandTold: false,
    motionAsked: false,
    challenges: true,
    autoReplay: false,
    volume: 0.8,
    voice: true,
    sfxVolume: 1,
    crowdVolume: 1,
    voiceVolume: 1,
    effort: true,
    graphics: 'auto',
  });
  // every key is described for the VR menu / panel, and nothing extra
  assert.deepEqual(Object.keys(SETTING_OPTIONS).sort(), Object.keys(DEFAULT_SETTINGS).sort());
  // defaults are themselves valid
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) assert.equal(validateSetting(k, v), v, k);
});

test('no storage and no query gives the defaults', () => {
  assert.deepEqual(loadSettings({ storage: null, search: '' }), { ...DEFAULT_SETTINGS });
  // Node has no localStorage / location globals: must not throw
  assert.deepEqual(loadSettings(), { ...DEFAULT_SETTINGS });
});

test('ranges clamp and snap to their step', () => {
  const s = validateSettings({ moveSpeed: 5, gripRollDeg: -90, gripPitchDeg: 12.4, gripOffsetMm: 61, swingScale: 0.3, volume: 1.7 });
  assert.equal(s.moveSpeed, 1.6); // (round 8: 100 % is 4 m/s, 160 % about the old 6.5)
  assert.equal(s.gripRollDeg, -45);
  assert.equal(s.gripPitchDeg, 12);
  assert.equal(s.gripOffsetMm, 60);
  assert.equal(s.swingScale, 0.6);
  assert.equal(s.volume, 1);
  assert.equal(validateSetting('moveSpeed', '1.03'), 1.05);
  assert.equal(validateSetting('moveSpeed', 0.6 + 8 * 0.05), 1); // float noise trimmed
  assert.equal(validateSetting('volume', 'loud'), undefined);
  assert.equal(validateSetting('volume', ''), undefined);
  assert.equal(validateSetting('volume', NaN), undefined);
});

test('choices and booleans are validated', () => {
  const s = validateSettings({ hand: 'LEFT', mode: 'tournament', matchLength: 'QUICK', snapDeg: 30, turnMode: 'Smooth', vignette: 'off', voice: 0, tossAssist: 'maybe' });
  assert.equal(s.hand, 'left');
  assert.equal(s.mode, 'match'); // unknown choice -> default
  assert.equal(s.matchLength, 'quick'); // a choice matched case-insensitively
  assert.equal(s.snapDeg, 30);
  assert.equal(s.turnMode, 'smooth');
  assert.equal(s.vignette, false);
  assert.equal(s.voice, false);
  assert.equal(s.tossAssist, true); // garbage -> default
  assert.equal(validateSettings({ matchLength: 'five' }).matchLength, 'tiebreak');
  assert.ok(!('sets' in validateSettings({ sets: 3 })), 'the old key is gone');
  assert.equal(validateSettings({ snapDeg: 90 }).snapDeg, 45);
});

test('bad JSON, wrong types and storage that throws fall back to defaults', () => {
  assert.deepEqual(loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: '{not json' }), search: '' }), { ...DEFAULT_SETTINGS });
  assert.deepEqual(loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: '"a string"' }), search: '' }), { ...DEFAULT_SETTINGS });
  assert.deepEqual(loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: 'null' }), search: '' }), { ...DEFAULT_SETTINGS });
  const throwing = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceeded');
    },
  };
  assert.deepEqual(loadSettings({ storage: throwing, search: '' }), { ...DEFAULT_SETTINGS });
  assert.equal(saveSettings(DEFAULT_SETTINGS, { storage: throwing }), false);
  assert.equal(saveSettings(DEFAULT_SETTINGS, { storage: null }), false);
});

test('unknown keys are dropped, known ones kept', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ surface: 'grass', cheat: true, __proto__x: 1, volume: 0.35 }) });
  const s = loadSettings({ storage, search: '' });
  assert.equal(s.surface, 'grass');
  assert.equal(s.volume, 0.35);
  assert.ok(!('cheat' in s));
  assert.deepEqual(Object.keys(s).sort(), Object.keys(DEFAULT_SETTINGS).sort());
});

test('save then load round-trips (and saves only valid keys)', () => {
  const storage = memoryStorage();
  const s = { ...DEFAULT_SETTINGS, hand: 'left', matchLength: 'three', gripRollDeg: -12, extra: 'x' };
  assert.equal(saveSettings(s, { storage }), true);
  const stored = JSON.parse(storage.data[STORAGE_KEY]);
  assert.ok(!('extra' in stored));
  assert.deepEqual(loadSettings({ storage, search: '' }), { ...DEFAULT_SETTINGS, hand: 'left', matchLength: 'three', gripRollDeg: -12 });
});

test('URL query overrides win over storage', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ surface: 'grass', difficulty: 'rookie' }) });
  const s = loadSettings({ storage, search: '?surface=clay&difficulty=pro&mode=rally&volume=2&hand=nope&voice=0&bogus=1' });
  assert.equal(s.surface, 'clay');
  assert.equal(s.difficulty, 'pro');
  assert.equal(s.mode, 'rally');
  assert.equal(s.volume, 1); // clamped
  assert.equal(s.hand, 'right'); // invalid override ignored
  assert.equal(s.voice, false);
  assert.deepEqual(queryOverrides('vignette&sets=3'), { vignette: true, matchLength: 'three' }); // (the older ?sets=)
  assert.deepEqual(queryOverrides('matchLength=quick&sets=3'), { matchLength: 'quick' });
  assert.deepEqual(queryOverrides(new URLSearchParams('snapDeg=30')), { snapDeg: 30 });
  assert.deepEqual(queryOverrides(''), {});
});

test('format and cycle for the VR menu', () => {
  assert.equal(formatSetting('surface', 'clay'), 'Clay');
  assert.equal(formatSetting('matchLength', 'three'), 'Best of 3');
  assert.equal(formatSetting('matchLength', 'tiebreak'), 'Tiebreak to 7');
  assert.equal(formatSetting('gripRollDeg', -12), '−12°');
  assert.equal(formatSetting('gripOffsetMm', 8), '+8 mm');
  assert.equal(formatSetting('swingScale', 0.85), '85 %');
  assert.equal(formatSetting('voice', false), 'Off');
  assert.equal(cycleSetting('surface', 'hard'), 'clay');
  assert.equal(cycleSetting('surface', 'grass'), 'hard');
  assert.equal(cycleSetting('surface', 'hard', -1), 'grass');
  assert.equal(cycleSetting('difficulty', 'legend'), 'rookie');
  assert.equal(cycleSetting('matchLength', 'tiebreak'), 'quick');
  assert.equal(cycleSetting('matchLength', 'tiebreak', -1), 'three');
  assert.equal(cycleSetting('voice', true), false);
  assert.equal(cycleSetting('volume', 1), 0); // ranges wrap
  assert.equal(cycleSetting('volume', 0.8), 0.85);
});

test('the rookie level is called Beginner; every level names its player', () => {
  assert.equal(formatSetting('difficulty', 'rookie'), 'Beginner · Pemberton');
  assert.equal(formatSetting('difficulty', 'club'), 'Club · Adeyemi');
  assert.equal(formatSetting('difficulty', 'pro'), 'Pro · Moretti');
  assert.equal(formatSetting('difficulty', 'legend'), 'Legend · Sandoval');
  assert.equal(validateSetting('difficulty', 'rookie'), 'rookie', 'the stored value stays rookie');
});

test('settings saved by version 1 give up the old defaults, keep real choices', () => {
  // v1 wrote every key: club / 0 / 0 were defaults, not choices
  const v1 = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, difficulty: 'club', gripPitchDeg: 0, gripOffsetMm: 0, surface: 'clay', gripRollDeg: 12 }) });
  const a = loadSettings({ storage: v1, search: '' });
  assert.equal(a.difficulty, 'rookie');
  assert.equal(a.gripPitchDeg, DEFAULT_SETTINGS.gripPitchDeg);
  assert.equal(a.gripOffsetMm, DEFAULT_SETTINGS.gripOffsetMm);
  assert.equal(a.surface, 'clay');
  assert.equal(a.gripRollDeg, 12);
  const chosen = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ difficulty: 'pro', gripPitchDeg: 5, gripOffsetMm: -10 }) });
  assert.deepEqual(loadSettings({ storage: chosen, search: '' }), { ...DEFAULT_SETTINGS, difficulty: 'pro', gripPitchDeg: 5, gripOffsetMm: -10 });
  // version 2 saves its version, and then club / 0 / 0 are real choices
  const v2 = memoryStorage();
  saveSettings({ ...DEFAULT_SETTINGS, difficulty: 'club', gripPitchDeg: 0, gripOffsetMm: 0 }, { storage: v2 });
  assert.equal(JSON.parse(v2.data[STORAGE_KEY]).v, SETTINGS_VERSION);
  const b = loadSettings({ storage: v2, search: '' });
  assert.equal(b.difficulty, 'club');
  assert.equal(b.gripPitchDeg, 0);
  assert.equal(b.gripOffsetMm, 0);
});

test('VR steppers land on their step and stop at the ends', () => {
  assert.equal(stepSetting('gripRollDeg', 0, 1, 5), 5);
  assert.equal(stepSetting('gripRollDeg', 3, 1, 5), 5, 'an aligned 3° steps to the next multiple');
  assert.equal(stepSetting('gripRollDeg', 3, -1, 5), 0);
  assert.equal(stepSetting('gripRollDeg', 45, 1, 5), 45, 'no wrap');
  assert.equal(stepSetting('gripRollDeg', -45, -1, 5), -45);
  assert.equal(stepSetting('gripPitchDeg', -25, -1, 5), -30);
  assert.equal(stepSetting('gripPitchDeg', -50, -1, 5), -50, '(round 8: the tilt reaches -50)');
  assert.equal(stepSetting('gripOffsetMm', 30, 1, 10), 40);
  assert.equal(stepSetting('gripOffsetMm', 60, 1, 10), 60);
  assert.equal(stepSetting('swingScale', 1, 1), 1.05);
  assert.equal(stepSetting('swingScale', 1.2, 1), 1.2);
  assert.equal(stepSetting('swingScale', 0.6, -1), 0.6);
  assert.equal(stepSetting('surface', 'hard', 1), 'clay', 'choices still cycle');
});

test('graphics: auto by default, four tiers, validated, URL preset, saved', () => {
  assert.equal(DEFAULT_SETTINGS.graphics, 'auto');
  assert.deepEqual(SETTING_OPTIONS.graphics.choices.map((c) => c.value), ['auto', 'quality', 'balanced', 'performance']);
  assert.equal(validateSetting('graphics', 'Performance'), 'performance');
  assert.equal(validateSetting('graphics', 'ultra'), undefined);
  assert.equal(validateSettings({ graphics: 7 }).graphics, 'auto');
  assert.equal(formatSetting('graphics', 'balanced'), 'Balanced');
  assert.equal(formatSetting('graphics', 'auto'), 'Auto');
  assert.equal(cycleSetting('graphics', 'performance'), 'auto');
  assert.equal(cycleSetting('graphics', 'auto', -1), 'performance');
  assert.deepEqual(queryOverrides('?graphics=balanced'), { graphics: 'balanced' });
  const storage = memoryStorage();
  saveSettings({ ...DEFAULT_SETTINGS, graphics: 'quality' }, { storage });
  assert.equal(loadSettings({ storage, search: '' }).graphics, 'quality');
  // settings saved before the key existed get the default
  const old = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: SETTINGS_VERSION, surface: 'clay' }) });
  assert.equal(loadSettings({ storage: old, search: '' }).graphics, 'auto');
  // the recovery drift is off by default; a v3 install's stored (never chosen) true is dropped, a v4 choice kept
  assert.equal(DEFAULT_SETTINGS.recover, false);
  const v3 = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: 3, recover: true, surface: 'grass' }) });
  assert.equal(loadSettings({ storage: v3, search: '' }).recover, false);
  assert.equal(loadSettings({ storage: v3, search: '' }).surface, 'grass');
  const v4 = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: SETTINGS_VERSION, recover: true }) });
  assert.equal(loadSettings({ storage: v4, search: '' }).recover, true);
  // the governor's own record is kept under a different key
  assert.ok(!('tennisvr.perf' in storage.data));
});

test('Play style: Easy by default, four levels, validated, URL preset; every older install starts on Easy, a stored Assisted becomes Easy once', () => {
  assert.equal(DEFAULT_SETTINGS.assist, 'easy');
  assert.deepEqual(SETTING_OPTIONS.assist.choices.map((c) => [c.value, c.label]), [['easy', 'Easy'], ['full', 'Assisted'], ['light', 'Light'], ['off', 'Simulation']]);
  for (const c of SETTING_OPTIONS.assist.choices) assert.ok(c.blurb && c.blurb.length <= 120 && c.short, `${c.value}: a one-line description and a few words`);
  assert.equal(validateSetting('assist', 'LIGHT'), 'light');
  assert.equal(validateSetting('assist', 'EASY'), 'easy');
  assert.equal(validateSetting('assist', 'on'), undefined);
  assert.equal(formatSetting('assist', 'off'), 'Simulation');
  assert.equal(formatSetting('assist', 'easy'), 'Easy');
  assert.equal(cycleSetting('assist', 'easy'), 'full');
  assert.equal(cycleSetting('assist', 'full'), 'light');
  assert.equal(cycleSetting('assist', 'easy', -1), 'off');
  assert.deepEqual(queryOverrides('?assist=off'), { assist: 'off' });
  assert.deepEqual(queryOverrides('?assist=easy'), { assist: 'easy' });
  // Auto-move: Easy only by default
  assert.deepEqual(SETTING_OPTIONS.autoMove.choices.map((c) => c.value), ['auto', 'autoBlink', 'less', 'blinkOnly', 'off']); // (fourth round: 'less') (round 5b: the blink in the same row; closing fixes: the legacy 'on' / 'onBlink' load as aliases, not listed)
  assert.equal(validateSetting('autoMove', 'onBlink'), 'autoBlink');
  assert.equal(validateSetting('autoMove', 'OFF'), 'off');
  // an install from before the Play style (version 2, and version 1) gets Easy ...
  const v2 = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, assist: undefined, v: 2, difficulty: 'club', gripPitchDeg: 0, surface: 'grass' }) });
  const a = loadSettings({ storage: v2, search: '' });
  assert.equal(a.assist, 'easy');
  // ... and keeps its version-2 choices (club and a 0° tilt were real choices there)
  assert.equal(a.difficulty, 'club');
  assert.equal(a.gripPitchDeg, 0);
  assert.equal(a.surface, 'grass');
  const v1 = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ surface: 'clay', assist: 'off' }) });
  assert.equal(loadSettings({ storage: v1, search: '' }).assist, 'easy');
  // version 3 and 4 stored Assisted as the default (nobody chose it over Easy, which did not exist): Easy, once
  for (const v of [3, 4]) {
    const st = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, assist: 'full', v, surface: 'clay' }) });
    const b = loadSettings({ storage: st, search: '' });
    assert.equal(b.assist, 'easy', `v${v}: Assisted -> Easy`);
    assert.equal(b.surface, 'clay');
    // ... and a choice of Light or Simulation there is kept
    assert.equal(loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, assist: 'light', v }) }), search: '' }).assist, 'light');
  }
  // from version 5 on, a choice of Assisted sticks
  const v5 = memoryStorage();
  saveSettings({ ...DEFAULT_SETTINGS, assist: 'full' }, { storage: v5 });
  assert.equal(loadSettings({ storage: v5, search: '' }).assist, 'full');
  // from version 3 on, a choice of Simulation sticks
  const v3 = memoryStorage();
  saveSettings({ ...DEFAULT_SETTINGS, assist: 'off' }, { storage: v3 });
  assert.equal(JSON.parse(v3.data[STORAGE_KEY]).v, SETTINGS_VERSION);
  assert.equal(loadSettings({ storage: v3, search: '' }).assist, 'off');
  assert.equal(loadSettings({ storage: v3, search: '?assist=light' }).assist, 'light');
});
