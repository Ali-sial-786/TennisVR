// Player settings: defaults, validation, storage and the 2D settings panel.
//
// One table (SETTING_OPTIONS) describes every setting: its choices or range,
// labels and how to show its value. Everything else is driven from it, so the
// HTML panel, the in-VR menu and the URL overrides can never disagree about
// what a valid value is. Nothing here touches `localStorage`, `location` or
// `document` at import time, so the validation runs (and is tested) in Node.

export const STORAGE_KEY = 'tennisvr.settings';
// Stored settings carry this version. Version 1 (no `v`) saved the old
// defaults explicitly, so values equal to an old default are dropped on load
// and pick up the new default instead (see MIGRATE_V1). Version 3 added the
// Play style: an install from before it gets 'full' (Assisted), whatever it
// stored, because the strict simulation it played was the one reported as
// unplayable (see migrate()). Version 4 turned the recovery drift (`recover`)
// off by default: every save writes every key, so a v3 install stored the
// old default `true` without anyone choosing it, and it is dropped.
// Version 5 (round 5) added Easy, the new default: a stored 'full'
// (Assisted) becomes 'easy' once, because nobody chose Assisted over a level
// that did not exist yet (Assisted, Light and Simulation stay selectable).
// Version 6 (round 7) replaced `sets` (1 | 3) with `matchLength` ('tiebreak'
// | 'quick' | 'one' | 'three', src/game/score.js FORMATS): a stored `sets`
// becomes 'one' / 'three' (what that player was playing), and only a new
// player starts on 'tiebreak' (about 5 minutes: the first match after the
// lesson, then whatever they choose).
// Version 7 (round 8, the first ten minutes) made Auto-move's blink the
// default ('autoBlink': a quick fade, a jump, a fade back, instead of the
// 2-3 m/s glide, the likeliest moment of motion sickness for a first-timer):
// a stored 'auto' (the old default, which every save wrote) becomes
// 'autoBlink' once and `blinkNotice` is set (main.js shows one card at the
// next session start, then clears it); 'on', 'onBlink' and 'off' were
// chosen and stay. It also added `handChosen`: the racket hand as the player
// chose it (the ready step's trigger, the menu or the landing page), apart
// from the default 'right' every save wrote; a stored 'left' was chosen.
// Version 8 (closing fixes): Assisted changed in the closing pass (it moves
// you to the ball, floats your toss, a small swing-to-hit zone; the Recover
// and Side-step rows do nothing under Auto-move): a stored 'full' (chosen:
// version 5 moved the old default to Easy) sets `assistNotice` once (main.js
// says so once, between points: ASSIST_NOTICE). Auto-move's legacy 'on' /
// 'onBlink' (the same as 'auto' / 'autoBlink' since the closing pass) load
// as those (SETTING_OPTIONS.autoMove.aliases) and are no longer listed.
// Version 10 (9 of 10 pass): Serve help is on until you turn it off; a stored 'false' was the default every save
// wrote, so it is on now for a player who has not chosen Simulation yet (one who plays it already keeps his serve).
// Version 11 (the owner's playtest): turning is smooth by default (turnMode; Snap 45 / 30 stay in the menu).
export const SETTINGS_VERSION = 11;
// The one-time card for a player moved to the blink (main.js, at the next session start)
// (round 8, the same version) The stick's direction: 'court' (forward runs at
// the net whatever you look at) became the default; a stored 'head' was the
// old default every save wrote, so it cannot tell a choice from a default:
// it becomes 'court' once and `moveNotice` is set (main.js says so once,
// between points); 'hand' was chosen and stays. Move speed's 100 % is now
// 4 m/s (src/player/locomotion.js): its range reaches the old 6.5 at the top.
export const MOVE_NOTICE = Object.freeze({ key: 'The stick now moves you on the court', sub: 'Forward is always toward the net. Prefer where you look? B / Y › Settings › Controls › Movement & comfort › Move toward' });
// (closing pass: the blink style is a hybrid: a slow glide for a short move, a blink for a long one)
// (closing fixes, version 8) the one-time notice for a player who had chosen Assisted (main.js, between points)
export const ASSIST_NOTICE = Object.freeze({ key: 'Assisted now moves you to the ball and floats your toss', sub: 'Change it: B / Y › Auto-move' });
export const TWO_HAND_NOTICE = Object.freeze({ key: 'B / Y › Settings › Controls › Backhand: Two-handed', sub: 'Two hands on the racket?' });
export const BLINK_NOTICE = Object.freeze({ key: 'Auto-move now glides you a short way, or blinks you to a far ball', sub: 'Easier on the stomach. Prefer gliding all the way? B / Y › Auto-move' });

// First-time defaults.
//   difficulty 'rookie' (shown as "Beginner"): a first VR session against
//     140 km/h club serves is no fun.
//   The racket alignment, for a Touch / Touch Plus held naturally (the
//     reasoning is in docs/dev/reports/vr.md and racketRig.js): the WebXR
//     grip pose runs -Z up the controller's handle (the finger tube), which
//     in a relaxed hold stands at roughly 65-80 degrees to the forearm, like
//     a hammer. A real racket in a handshake (eastern) grip lies diagonally
//     across the palm and leaves the fist only 30-45 degrees off the line of
//     the forearm. So the racket is tilted 25 degrees forward in the palm
//     plane (pitch -25: the head leans away from the wrist), the face stays
//     in the palm plane (roll 0: eastern), and it slides 30 mm through the
//     hand so the butt cap sits at the bottom of the controller's handle
//     (+73 mm from the grip origin) the way most players hold a racket at
//     its end, instead of 3 cm below it.
//   graphics 'auto': the frame-rate governor picks the tier (perfGovernor.js).
//   handTone 'medium': the skin tone the hands were first built with.
//   assist 'easy' ("Easy"): the Play style (src/game/assist.js). The
//     owner's first report from a headset was "unplayable, even on easy it's
//     hard to hit a serve or return"; Assisted answered it and the second
//     report was still "make the game playable", so Easy (round 5: swing at
//     the ball and it is hit, the game moves you to it, the serve floats) is
//     the default; Assisted, Light and Simulation (the strict physics, the
//     game as it was) are one choice away.
export const DEFAULT_SETTINGS = Object.freeze({
  assist: 'easy',
  hand: 'right',
  handTone: 'medium',
  mode: 'match',
  drillPattern: 'forehand', // the ball machine (mode 'drill'): what it feeds, and how often
  drillSpeed: 'slow',
  difficulty: 'rookie',
  surface: 'hard',
  // the time of day (src/world/timeOfDay.js): Day / Golden hour / Night; a
  // new key with a default (nothing to migrate: an unknown stored value is
  // Day). ?time=night presets it like ?surface=.
  time: 'day',
  // the match's length (src/game/score.js FORMATS): a new player's first
  // match is a tiebreak to 7 (~5 minutes; a set is 20-40 minutes of exercise)
  matchLength: 'tiebreak',
  turnMode: 'smooth',
  turnStick: 'right', // the stick that turns you, whichever hand holds the racket (the other one runs)
  snapDeg: 45,
  vignette: true,
  moveSpeed: 1.0,
  // Movement and comfort (src/game/humanShell.js): the stick moves you where
  // your head looks or where the off-hand controller points; on Assisted you
  // glide back toward the middle after your shot while the stick is idle;
  // seated play lifts the floor to a standing eye height at each spawn.
  moveDir: 'court', // (round 8; was 'head': see MOVE_NOTICE)
  moveNotice: false, // (round 8) the one-time note about 'court' is due (a migrated 'head')
  recover: false, // off: motion you didn't ask for is a comfort risk nobody has felt in a headset yet
  stance: 'standing',
  // Your own game (round 4, docs/dev/STATUS.md "VR controls and your own
  // game"): a two-handed backhand when the off hand joins the racket hand on
  // the handle (src/player/twoHand.js); on Assisted, small automatic side
  // steps toward the incoming ball's line while your stick is idle (off: the
  // same comfort caution as `recover`); a faint tick in the off hand as the
  // opponent hits (your split-step cue); and your measured standing eye
  // height and overhead reach (0: not measured; Controls › Movement & comfort › Measure
  // me), which set the Assisted toss's contact height and the seated lift.
  backhand: 'auto', // (feel pass, version 9; was 'one')
  sidestep: false,
  // Auto-move (round 5, src/game/humanShell.js): the game carries you to
  // where the opponent's ball will be comfortable to hit and part of the way
  // back after your shot. 'auto': on with Easy only; 'on': on Easy and
  // Assisted; 'off'. Round 5b adds how it moves you, in the same setting (one
  // menu row, no new key, nothing to migrate: 'auto' and 'on' keep their
  // meaning and glide): 'autoBlink' / 'onBlink' are the same with a blink (a
  // short fade to dark, an instant move, a fade back) instead of the glide.
  // Round 8: the blink is the default (version 7, above). Closing pass: every
  // value but 'off' works on Assisted too (humanShell _autoMoveOn: Assisted
  // keeps Auto-move at your setting; 'auto' / 'on' are the same since).
  autoMove: 'autoBlink',
  // (round 8) the one-time card about the blink is due (a migrated 'auto')
  blinkNotice: false,
  // (closing fixes, version 8) the one-time notice about Assisted's changes is due (a stored 'full')
  assistNotice: false,
  // (round 8) the racket hand was chosen by the player (not just the default)
  handChosen: false,
  // The coach (round 6, src/game/coach.js): on Easy, Assisted and Light the game
  // learns how you swing (early or late, how often you meet the ball) and
  // moves its help toward you within fixed bounds; 'off' keeps the Play
  // style's own numbers. A new key with a default: nothing to migrate.
  coach: 'on',
  splitCue: false,
  eyeHeight: 0,
  reach: 0,
  gripRollDeg: 0,
  gripPitchDeg: -30, // (round 8; was -25: docs/dev/reports/vr.md "Round 8", item 14)
  gripOffsetMm: 30,
  swingScale: 1.0,
  tossAssist: true,
  // (audit pass) Simulation only: your serve gets Light's help (a bigger ball at the contact, half the way to a serve
  // in the box); (9 of 10 pass) on until you turn it off, and with it the Beginner serves softly to you there:
  // half of a club player's points on Simulation were double faults, and a novice was aced on 46 % of the returns.
  // Off, it is offered once after repeated double faults (game.js SERVE_OFFER)
  serveHelp: true,
  // (audit pass) your off hand joined the racket in two rallies while Backhand is One-handed: said once
  twoHandTold: false,
  motionAsked: false, // ("Easily motion-sick?" has been asked: src/ui/motionAsk.js)
  // Line-call challenges (src/game/review.js): A / X after a close call
  // against you, three wrong ones per set; and an automatic replay of very
  // close calls nobody challenged (off: it holds the game ~5 s each time).
  challenges: true,
  autoReplay: false,
  volume: 0.8,
  voice: true,
  // The Sound mix (src/audio/audio.js): each bus's level under the master
  // volume, 100 % = the mix as designed; and the CPU player's breath on big
  // shots (an unvoiced exhale, never a grunt).
  sfxVolume: 1,
  crowdVolume: 1,
  voiceVolume: 1,
  effort: true,
  graphics: 'auto',
});

const signed = (v, unit) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}${unit}`;

// type 'choice': value is one of choices[].value (numbers stay numbers)
// type 'range' : number clamped to [min, max] and snapped to `step`
// type 'bool'  : true / false
export const SETTING_OPTIONS = Object.freeze({
  // How much the game helps you hit the ball (src/game/assist.js ASSIST).
  assist: {
    type: 'choice',
    label: 'Play style',
    // (short: the menu's first page and the landing page show the blurb of the chosen one)
    choices: [
      { value: 'easy', label: 'Easy', short: 'Start here', blurb: 'Start here: swing at the ball and it goes over, the game walks you to it, and your serve floats down for you.' },
      { value: 'full', label: 'Assisted', short: 'More control', blurb: 'You place the racket: it finds a ball you nearly meet, and your shot clears the net and lands in.' },
      { value: 'light', label: 'Light', short: 'Half the help', blurb: 'Half the help: a slightly bigger sweet spot and a gentler nudge over the net.' },
      { value: 'off', label: 'Simulation', short: 'No help', blurb: 'The strict physics: a true-size racket and ball, your exact swing, nothing added.' },
    ],
  },
  mode: {
    type: 'choice',
    label: 'Mode',
    choices: [
      { value: 'match', label: 'Match vs CPU' },
      { value: 'rally', label: 'Rally practice' },
      { value: 'serve', label: 'Serve practice' },
      { value: 'drill', label: 'Ball machine' },
    ],
  },
  // The ball-machine drill (round 6, src/game/drill.js): what it feeds and how often.
  drillPattern: {
    type: 'choice',
    label: 'Pattern',
    choices: [
      { value: 'forehand', label: 'Forehands' },
      { value: 'backhand', label: 'Backhands' },
      { value: 'alternate', label: 'Alternating' },
      { value: 'random', label: 'Random' },
      { value: 'volley', label: 'Approach + volley' },
      { value: 'lob', label: 'Lobs to smash' },
    ],
  },
  drillSpeed: {
    type: 'choice',
    label: 'Speed',
    choices: [
      { value: 'slow', label: 'Slow' },
      { value: 'medium', label: 'Medium' },
      { value: 'fast', label: 'Fast' },
    ],
  },
  difficulty: {
    type: 'choice',
    label: 'Opponent',
    choices: [
      { value: 'rookie', label: 'Beginner · Pemberton' },
      { value: 'club', label: 'Club · Adeyemi' },
      { value: 'pro', label: 'Pro · Moretti' },
      { value: 'legend', label: 'Legend · Sandoval' },
    ],
  },
  surface: {
    type: 'choice',
    label: 'Court', // (round 8: one name for it everywhere: "Court")
    choices: [
      { value: 'hard', label: 'Hard' },
      { value: 'clay', label: 'Clay' },
      { value: 'grass', label: 'Grass' },
    ],
  },
  // The venue's light (src/world/timeOfDay.js): a uniform change, applied at once (behind a short fade in the headset)
  time: {
    type: 'choice',
    label: 'Time of day',
    choices: [
      { value: 'day', label: 'Day' },
      { value: 'golden', label: 'Golden hour' },
      { value: 'night', label: 'Night' },
    ],
  },
  // (labels: score.js FORMAT_LABEL; the rules in its header)
  matchLength: {
    type: 'choice',
    label: 'Match length',
    choices: [
      { value: 'tiebreak', label: 'Tiebreak to 7', short: '~5 min', blurb: 'One tiebreak, first to 7 points (win by 2). About 5 minutes.' },
      { value: 'quick', label: 'Quick: first to 4', short: '~15 min', blurb: 'First to 4 games, a deciding point at deuce, a tiebreak to 5 at 3–3. About 15 minutes.' },
      { value: 'one', label: 'One set', short: '~30 min', blurb: 'One full set, tiebreak at 6–6. 20 to 40 minutes.' },
      { value: 'three', label: 'Best of 3', short: '~1 hour', blurb: 'Best of three full sets. An hour or more.' },
    ],
  },
  hand: {
    type: 'choice',
    label: 'Racket hand',
    choices: [
      { value: 'right', label: 'Right' },
      { value: 'left', label: 'Left' },
    ],
  },
  // Your hands' skin tone (the colours are HAND_TONES in src/player/hands.js,
  // keyed by these values; changing it is a colour uniform, nothing rebuilt).
  handTone: {
    type: 'choice',
    label: 'Hands',
    choices: [
      { value: 'light', label: 'Light' },
      { value: 'fair', label: 'Fair' },
      { value: 'medium', label: 'Medium' },
      { value: 'tan', label: 'Tan' },
      { value: 'brown', label: 'Brown' },
      { value: 'deep', label: 'Deep' },
    ],
  },
  turnMode: {
    type: 'choice',
    label: 'Turning',
    choices: [
      { value: 'snap', label: 'Snap' },
      { value: 'smooth', label: 'Smooth' },
    ],
  },
  turnStick: {
    type: 'choice',
    label: 'Turn stick',
    choices: [
      { value: 'right', label: 'Right', blurb: 'The right stick turns you, the left one moves you.' },
      { value: 'left', label: 'Left', blurb: 'The left stick turns you, the right one moves you.' },
    ],
  },
  snapDeg: {
    type: 'choice',
    label: 'Snap angle',
    choices: [
      { value: 30, label: '30°' },
      { value: 45, label: '45°' },
    ],
  },
  vignette: { type: 'bool', label: 'Comfort vignette' },
  // (round 8) 100 % = 4 m/s at full tilt; 160 % = 6.4 m/s, about the old 100 %
  moveSpeed: { type: 'range', label: 'Move speed', min: 0.6, max: 1.6, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  moveDir: {
    type: 'choice',
    label: 'Move toward',
    choices: [
      { value: 'court', label: 'Court', blurb: 'Stick forward always runs toward the net, sideways along the baseline, wherever you look.' },
      { value: 'head', label: 'Head', blurb: 'Stick forward runs where you look.' },
      { value: 'hand', label: 'Hand', blurb: 'Stick forward runs where the hand on the move stick points.' },
    ],
  },
  moveNotice: { type: 'bool', label: 'Move notice due' }, // (round 8: kept, never shown as a row)
  recover: { type: 'bool', label: 'Recover to centre (Assisted)' }, // (closing fixes: shown only on Assisted with Auto-move off: ASSISTED_NO_AUTO)
  backhand: {
    type: 'choice',
    label: 'Backhand',
    choices: [
      { value: 'auto', label: 'Automatic', blurb: 'Rest your other hand on the handle for a moment and the racket is held in both.' },
      { value: 'one', label: 'One-handed' },
      { value: 'two', label: 'Two-handed' },
    ],
  },
  sidestep: { type: 'bool', label: 'Auto side-step (Assisted)' },
  autoMove: {
    type: 'choice',
    label: 'Auto-move',
    // (round 8: the labels say whether it is on, how it moves you and on which Play styles; the VR
    // menu's row says it for the style you are on: src/ui/pauseMenu.js autoMoveState)
    choices: [
      { value: 'auto', label: 'On (glide)' }, // (closing pass: on Easy and Assisted, as every value but 'off')
      { value: 'autoBlink', label: 'On (glide + blink)' }, // (closing pass: short moves glide, long ones blink)
      { value: 'less', label: 'On (moves you less)' }, // (fourth round: a longer step left to you)
      { value: 'blinkOnly', label: 'On (blink only)' }, // (never a glide: humanShell.js blinkOnly)
      { value: 'off', label: 'Off' },
    ],
    // (closing fixes) the legacy values ('on': Easy and Assisted, the same as 'auto' since the closing
    // pass) load as their equivalents; not listed (the desktop list showed each label twice)
    aliases: { on: 'auto', onBlink: 'autoBlink' },
  },
  splitCue: { type: 'bool', label: 'Split-step tick' },
  // (round 8: kept, never shown as rows)
  blinkNotice: { type: 'bool', label: 'Blink notice due' },
  assistNotice: { type: 'bool', label: 'Assisted notice due' }, // (closing fixes)
  handChosen: { type: 'bool', label: 'Racket hand chosen' },
  coach: {
    type: 'choice',
    label: 'Coach',
    choices: [
      { value: 'on', label: 'On', blurb: 'On Easy and Assisted the game learns your timing and reach and adjusts its help to you.' },
      { value: 'off', label: 'Off', blurb: 'The Play style as it is, the same for everyone.' },
    ],
  },
  // measured, not chosen (0 = not measured): metres
  eyeHeight: { type: 'range', label: 'Eye height', min: 0, max: 2.1, step: 0.01, format: (v) => (v > 0 ? `${Math.round(v * 100)} cm` : 'Not measured') },
  reach: { type: 'range', label: 'Overhead reach', min: 0, max: 1, step: 0.01, format: (v) => (v > 0 ? `${Math.round(v * 100)} cm` : 'Not measured') },
  stance: {
    type: 'choice',
    label: 'Seated mode', // (round 8: was "Play: Standing / Seated")
    choices: [
      { value: 'standing', label: 'Off' },
      { value: 'seated', label: 'On' },
    ],
  },
  gripRollDeg: { type: 'range', label: 'Grip roll', min: -45, max: 45, step: 1, format: (v) => signed(v, '°') },
  gripPitchDeg: { type: 'range', label: 'Racket tilt', min: -50, max: 30, step: 1, format: (v) => signed(v, '°') }, // (round 8: to -50; was -30)
  gripOffsetMm: { type: 'range', label: 'Slide along handle', min: -60, max: 60, step: 2, format: (v) => signed(v, ' mm') },
  swingScale: { type: 'range', label: 'Swing power', min: 0.6, max: 1.2, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  tossAssist: { type: 'bool', label: 'Toss assist' },
  serveHelp: { type: 'bool', label: 'Serve help' },
  twoHandTold: { type: 'bool', label: 'Two-handed offer shown' }, // (kept, never shown as a row)
  motionAsked: { type: 'bool', label: 'Motion question asked' }, // (the same)
  challenges: { type: 'bool', label: 'Challenges' },
  autoReplay: { type: 'bool', label: 'Replay close calls' },
  volume: { type: 'range', label: 'Volume', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  voice: { type: 'bool', label: 'Umpire voice' },
  sfxVolume: { type: 'range', label: 'Ball & racket', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  crowdVolume: { type: 'range', label: 'Crowd', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  voiceVolume: { type: 'range', label: 'Umpire', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)} %` },
  effort: { type: 'bool', label: 'Opponent breathing' },
  // The headset's frame rate, sharpness and venue detail (tiers in
  // src/app/perfGovernor.js). 'auto' starts from what this device held last
  // time and steps down by itself if the frame rate can't be held.
  graphics: {
    type: 'choice',
    label: 'Graphics',
    choices: [
      { value: 'auto', label: 'Auto' },
      { value: 'quality', label: 'Quality' },
      { value: 'balanced', label: 'Balanced' },
      { value: 'performance', label: 'Performance' },
    ],
  },
});

const BOOL_WORDS = { true: true, false: false, 1: true, 0: false, on: true, off: false, yes: true, no: false };

// Coerce one raw value (from JSON, a form control or a URL) to a valid value
// for `key`, or return undefined if it can't be made valid.
export function validateSetting(key, raw) {
  const spec = SETTING_OPTIONS[key];
  if (!spec || raw === undefined || raw === null) return undefined;
  if (spec.type === 'bool') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'number') return raw !== 0;
    const b = BOOL_WORDS[String(raw).trim().toLowerCase()];
    return b === undefined ? undefined : b;
  }
  if (spec.type === 'range') {
    const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(n) || (typeof raw === 'string' && raw.trim() === '')) return undefined;
    const clamped = Math.min(spec.max, Math.max(spec.min, n));
    const snapped = spec.min + Math.round((clamped - spec.min) / spec.step) * spec.step;
    // trim float noise (0.6 + 8 * 0.05 = 1.0000000000000002)
    return Math.min(spec.max, Math.max(spec.min, Number(snapped.toFixed(6))));
  }
  // choice: match by value; strings also match case-insensitively and by number
  for (const c of spec.choices) if (c.value === raw) return c.value;
  const s = String(raw).trim().toLowerCase();
  for (const c of spec.choices) if (String(c.value).toLowerCase() === s) return c.value;
  if (spec.aliases) for (const k of Object.keys(spec.aliases)) if (k.toLowerCase() === s) return spec.aliases[k]; // (closing fixes: a legacy value)
  return undefined;
}

// A complete, valid settings object from any partial / dirty input.
// Unknown keys are dropped; invalid values fall back to the defaults.
export function validateSettings(input) {
  const out = { ...DEFAULT_SETTINGS };
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const v = validateSetting(key, input[key]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

// URL overrides: ?surface=clay&difficulty=pro&mode=rally&hand=left ...
// Accepts a search string ('?a=b'), a URLSearchParams or a plain object.
export function queryOverrides(search) {
  const out = {};
  if (!search) return out;
  let params;
  if (typeof search === 'string') params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  else if (typeof search.get === 'function') params = search;
  else params = new URLSearchParams(Object.entries(search));
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!params.has(key)) continue;
    const raw = params.get(key);
    // a bare flag (?voice) means "on" for booleans
    const v = validateSetting(key, SETTING_OPTIONS[key].type === 'bool' && raw === '' ? true : raw);
    if (v !== undefined) out[key] = v;
  }
  // the older ?sets=1 | 3 (before matchLength, version 6)
  if (!('matchLength' in out) && params.has('sets')) {
    const n = Number(params.get('sets'));
    if (n === 1 || n === 3) out.matchLength = n === 3 ? 'three' : 'one';
  }
  return out;
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // e.g. sandboxed iframe / blocked site data throws on access
  }
}

// A small JSON record of its own (the coach's memory, src/game/coach.js; the
// drill's personal bests) under `key`: null if absent, unreadable or storage
// is blocked. opts.storage as loadSettings.
export function loadJSON(key, opts = {}) {
  const storage = 'storage' in opts ? opts.storage : defaultStorage();
  try {
    const text = storage ? storage.getItem(key) : null;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function saveJSON(key, value, opts = {}) {
  const storage = 'storage' in opts ? opts.storage : defaultStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function defaultSearch() {
  try {
    return typeof location !== 'undefined' ? location.search : '';
  } catch {
    return '';
  }
}

// Stored settings, validated, with URL overrides applied on top.
// `opts` lets tests inject `{storage, search}`; the browser uses the globals.
export function loadSettings(opts = {}) {
  const storage = 'storage' in opts ? opts.storage : defaultStorage();
  const search = 'search' in opts ? opts.search : defaultSearch();
  let stored = null;
  try {
    const text = storage ? storage.getItem(STORAGE_KEY) : null;
    if (text) stored = JSON.parse(text);
  } catch {
    stored = null; // bad JSON or storage blocked: defaults
  }
  if (stored && typeof stored === 'object' && storedVersion(stored) !== SETTINGS_VERSION) stored = migrate(stored);
  const settings = validateSettings(stored);
  Object.assign(settings, queryOverrides(search));
  return settings;
}

// Version 1 wrote every key, defaults included: a value equal to the old
// default was almost certainly never chosen, so it gives way to the new one.
// Version 2 had no Play style: such an install starts on the default (now
// Easy). Version 3 and 4 stored Assisted as the default: it becomes Easy.
// Each step applies only to the versions before it, so a v2 player's real
// choice of Club or a 0° tilt is kept, and a v4 player's Light or
// Simulation too.
const MIGRATE_V1 = Object.freeze({ difficulty: 'club', gripPitchDeg: 0, gripOffsetMm: 0 });
// The stored version as a number: a hand-edited or older writer's "4" is 4,
// anything unreadable is version 1.
function storedVersion(stored) {
  const v = typeof stored.v === 'string' && stored.v.trim() !== '' ? Number(stored.v) : stored.v;
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
}
function migrate(stored) {
  const out = { ...stored };
  const v = storedVersion(stored);
  // the Play style as the table spells it ("FULL" is 'full'), before the steps that look at it
  if (out.assist !== undefined) {
    const a = validateSetting('assist', out.assist);
    if (a !== undefined) out.assist = a;
  }
  if (v < 2) for (const [k, old] of Object.entries(MIGRATE_V1)) if (out[k] === old) delete out[k];
  if (v < 3) delete out.assist;
  if (v < 4) delete out.recover;
  if (v < 5 && out.assist === 'full') out.assist = 'easy'; // Easy did not exist when Assisted was stored
  // the match length as it was played (sets 1 | 3; a stored matchLength wins)
  if (v < 6 && out.matchLength === undefined && out.sets !== undefined) {
    const n = Number(out.sets);
    if (n === 3) out.matchLength = 'three';
    else if (n === 1) out.matchLength = 'one';
  }
  delete out.sets;
  // version 7 (round 8): the blink is Auto-move's default; a stored 'auto' was the old default
  if (v < 7) {
    const a = out.autoMove === undefined ? undefined : validateSetting('autoMove', out.autoMove);
    const chosen = out.autoMove !== undefined && String(out.autoMove).trim().toLowerCase() === 'on'; // (closing fixes: 'on' loads as 'auto', but it was chosen)
    if (a === undefined || (a === 'auto' && !chosen)) {
      out.autoMove = 'autoBlink';
      if (a === 'auto') out.blinkNotice = true; // (it glided before: say so once)
    }
    if (validateSetting('hand', out.hand) === 'left') out.handChosen = true; // (nobody gets left by default)
  }
  // version 7 (round 8): the stick's 'court' direction is the default; a stored 'head' cannot be told from the old default
  if (v < 7 && (out.moveDir === undefined || validateSetting('moveDir', out.moveDir) === 'head')) {
    if (out.moveDir !== undefined) out.moveNotice = true; // (it ran where you looked: say so once)
    out.moveDir = 'court';
  }
  // version 8 (closing fixes): a chosen Assisted changed under its player: say so once
  if (v < 8 && out.assist === 'full') out.assistNotice = true;
  // version 9 (feel pass): the two-handed grip is Automatic; a stored 'one' was the old default, unless you were
  // offered Two-handed and stayed with it
  if (v < 9 && out.backhand !== undefined && validateSetting('backhand', out.backhand) === 'one' && out.twoHandTold !== true) out.backhand = 'auto';
  if (v < 10 && out.assist !== 'off') delete out.serveHelp;
  else if (v < 10 && out.serveHelp === undefined) out.serveHelp = false;
  // version 11 (the owner's playtest): turning is smooth by default; a stored 'snap' cannot be told from the old default
  if (v < 11) delete out.turnMode;
  return out;
}

export function saveSettings(settings, opts = {}) {
  const storage = 'storage' in opts ? opts.storage : defaultStorage();
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...validateSettings(settings), v: SETTINGS_VERSION }));
    return true;
  } catch {
    return false; // quota / private mode
  }
}

// Text for a setting's current value ('Clay', '−12°', '85 %', 'On').
export function formatSetting(key, value) {
  const spec = SETTING_OPTIONS[key];
  if (!spec) return String(value);
  if (spec.type === 'bool') return value ? 'On' : 'Off';
  if (spec.type === 'range') return spec.format ? spec.format(value) : String(value);
  const c = spec.choices.find((x) => x.value === value);
  return c ? c.label : String(value);
}

// Next value when a VR menu button is pressed: choices and booleans cycle,
// ranges step (and wrap). Returns the new value; does not mutate.
export function cycleSetting(key, value, dir = 1) {
  const spec = SETTING_OPTIONS[key];
  if (!spec) return value;
  if (spec.type === 'bool') return !value;
  if (spec.type === 'range') {
    const next = Number((value + dir * spec.step).toFixed(6));
    if (next > spec.max + 1e-9) return spec.min;
    if (next < spec.min - 1e-9) return spec.max;
    return validateSetting(key, next);
  }
  const n = spec.choices.length;
  let i = spec.choices.findIndex((c) => c.value === value);
  if (i < 0) i = 0;
  return spec.choices[(i + (dir >= 0 ? 1 : n - 1)) % n].value;
}

// One press of a VR menu stepper: move a range setting by `step` (default:
// its own step) in direction dir, landing on a multiple of `step` and
// stopping at the ends (no wrap: a stepper that jumps from +45° to -45° is
// a nasty surprise). Choices and booleans behave like cycleSetting.
export function stepSetting(key, value, dir = 1, step = null) {
  const spec = SETTING_OPTIONS[key];
  if (!spec) return value;
  if (spec.type !== 'range') return cycleSetting(key, value, dir);
  const st = step || spec.step;
  const k = dir >= 0 ? Math.floor(value / st + 1e-6) + 1 : Math.ceil(value / st - 1e-6) - 1;
  const next = Math.min(spec.max, Math.max(spec.min, Number((k * st).toFixed(6))));
  return validateSetting(key, next);
}

// (closing fixes) Rows that only do something in some settings: shown only
// then (the VR menu, src/ui/pauseMenu.js, and the desktop panel below).
// Recover to centre and Auto side-step are Assisted's glides for a player
// without Auto-move: under Auto-move (Easy, or Assisted at its setting) they
// do nothing (humanShell.js: Auto-move's carry takes their place).
export const ASSISTED_NO_AUTO = (s) => s.assist === 'full' && s.autoMove === 'off';
export const ROW_SHOWN = Object.freeze({ recover: ASSISTED_NO_AUTO, sidestep: ASSISTED_NO_AUTO });

// Wire every control under `root` whose id is a setting key. Selects with no
// options get them from SETTING_OPTIONS; ranges get min/max/step from it;
// `<output id="<key>-out">` shows the formatted value. A button with
// `data-reset="keyA,keyB"` restores those keys to their defaults.
// Changes are validated, written into `settings`, saved, then reported with
// onChange(key, value). Returns { refresh() } to re-sync the controls after
// the game changes `settings` itself (e.g. from the VR menu).
export function bindSettingsPanel(root, settings, onChange = () => {}) {
  const doc = root.ownerDocument || root;
  const find = (id) => (root.querySelector ? root.querySelector(`#${id}`) : doc.getElementById(id));
  const controls = [];

  const show = (key) => {
    const out = find(`${key}-out`);
    if (out) out.textContent = formatSetting(key, settings[key]);
    // a choice's description (the Play style's), when the page has a place for it
    const desc = find(`${key}-desc`);
    const c = SETTING_OPTIONS[key] && SETTING_OPTIONS[key].choices && SETTING_OPTIONS[key].choices.find((x) => x.value === settings[key]);
    if (desc && c && c.blurb) desc.textContent = c.blurb;
  };
  // a radio group (a segmented control): the element holding the radios
  const radios = (el) => (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.querySelectorAll ? [...el.querySelectorAll('input[type=radio]')] : null);
  const sync = (key, el) => {
    const v = settings[key];
    const group = radios(el);
    if (group) for (const r of group) r.checked = r.value === String(v);
    else if (el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
    if (el.type === 'range') paintRange(el);
    show(key);
  };
  // (closing fixes) a row shown only where it does something (ROW_SHOWN): its label (the switch's row)
  const rows = () => {
    for (const key of Object.keys(ROW_SHOWN)) {
      const el = find(key);
      const row = el && typeof el.closest === 'function' ? el.closest('label') || el : el;
      if (row) row.hidden = !ROW_SHOWN[key](settings);
    }
  };
  const commit = (key, raw) => {
    const v = validateSetting(key, raw);
    if (v === undefined || v === settings[key]) return;
    settings[key] = v;
    saveSettings(settings);
    onChange(key, v);
    rows();
  };

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const el = find(key);
    if (!el) continue;
    const spec = SETTING_OPTIONS[key];
    if (el.tagName === 'SELECT' && el.options.length === 0 && spec.choices) {
      for (const c of spec.choices) {
        const o = doc.createElement('option');
        o.value = String(c.value);
        o.textContent = c.label;
        el.appendChild(o);
      }
    }
    if (el.type === 'range' && spec.type === 'range') {
      el.min = String(spec.min);
      el.max = String(spec.max);
      el.step = String(spec.step);
    }
    sync(key, el);
    const group = radios(el);
    if (group) {
      for (const r of group) {
        r.addEventListener('change', () => {
          if (!r.checked) return;
          commit(key, r.value);
          sync(key, el);
        });
      }
      controls.push([key, el]);
      continue;
    }
    const handler = () => {
      commit(key, el.type === 'checkbox' ? el.checked : el.value);
      sync(key, el); // snap the control back to the validated value
    };
    el.addEventListener(el.type === 'range' ? 'input' : 'change', handler);
    controls.push([key, el]);
  }

  const resets = root.querySelectorAll ? root.querySelectorAll('[data-reset]') : [];
  for (const btn of resets) {
    btn.addEventListener('click', () => {
      for (const key of btn.dataset.reset.split(',').map((s) => s.trim())) {
        if (!(key in DEFAULT_SETTINGS)) continue;
        commit(key, DEFAULT_SETTINGS[key]);
        const el = find(key);
        if (el) sync(key, el);
      }
    });
  }

  rows();
  return {
    refresh() {
      for (const [key, el] of controls) sync(key, el);
      rows();
    },
  };
}

// Fill the left part of a range track with the accent colour (CSS reads --fill).
function paintRange(el) {
  const min = Number(el.min) || 0;
  const max = Number(el.max) || 100;
  const pct = max > min ? ((Number(el.value) - min) / (max - min)) * 100 : 0;
  if (el.style && el.style.setProperty) el.style.setProperty('--fill', `${pct.toFixed(1)}%`);
}
