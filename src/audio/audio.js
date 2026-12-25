// All game sound, synthesised (no sample files, no network).
//
// Every sound is rendered once into PCM by synth.js: banks of a few random
// variants per kind and intensity tier for hits, bounces, net, wall, steps
// and the players' breath on big shots; long stereo buffers for three sizes
// of applause, the crowd's vowels (ooh / gasp / groan), the murmur bed; a
// generated stadium impulse response. That work starts in idle slices as
// soon as the page loads (it needs no AudioContext), at most a few ms per
// slice (polish pass 2: the banks after the essential ones in a worker,
// synthWorker.js), so nothing long runs once the session has started (round 6: the
// owner can set idleBudget, a function giving the next slice's budget in ms,
// 0 for not now: main.js gives none while a ball is in play in a session and
// 2 ms between points, so synthesis never runs in a rally). At play time an
// event is one or two buffer sources and a gain into shared, pre-built
// buses; per-event variety comes from the variant drawn, a small
// playback-rate and level spread, and the impact's speed, contact, spin,
// surface and distance.
//
// Everything you hear is placed in the world, not in your head: the listener
// is the headset's pose (setListener, each frame the head moved), so turning
// your head turns the court and the stands with it.
//   - Ball sounds (hits, bounces, net, wall, breath) go through a pool of 6
//     HRTF voices with distance attenuation, air absorption and a room send
//     by distance, and arrive after the time sound takes to travel: the
//     opponent's hit 24 m away is heard ~70 ms after it is seen. Footsteps,
//     the clay slide, the swing cue's tick and the drill's chime go through
//     6 more voices, the same chain with an equal-power panner (round 9: at
//     most 6 HRTF panners in the whole graph; round 9 final: the tick and the
//     chime never take, re-aim or cut a ball voice). A contact or a bounce
//     always gets an HRTF voice: with all six busy it takes the oldest one
//     not playing a contact or bounce (else the oldest), its sounds cut with
//     a 5 ms ramp (STEAL_RAMP), never dropped.
//   - The crowd (reactions and the murmur bed) is four stand sections around
//     you (left, right, ahead, behind; equal-power panners without distance
//     loss (round 9: they were HRTF; level the same, the HRTF EQ made it so),
//     kept beside / ahead of / behind the listener as you move). The left
//     and right channels of the crowd buffers feed the side stands, and the
//     same channels 0.21 s later the end stands, so four independent
//     signals surround you and the left stand claps on your left however
//     you turn. Equal-power panning has no front / back (a stand ahead and
//     one behind both land in the middle), so each stand also has a gain and
//     a lowpass from the angle between your facing and it (STAND_SHADE: the
//     one behind you ~3 dB down and dulled to ~2.5 kHz, the one ahead open),
//     set at most STAND_SHADE.hz times a second with setTargetAtTime, nothing
//     created per update (round 9 final).
//   - The umpire's cues come from the chair.
//
// Graph (built once in resume()):
//   ball voices (6): lowpass (air) -> HRTF panner -> HRTF EQ -> sfx ┐
//   step voices (6): lowpass (air) -> equal-power panner ---> sfx ──┤
//                        └-> send (by distance) -> sfx room -> room ┤
//   crowd reactions (or the L/R-swapped input) -> crowd -> duck ─┬─> L/R -> side stands ─┐
//   murmur bed (2 layers) -> ambient (hush / unhush) -> crowd    ├─> 0.21 s -> L/R -> end stands ┤
//          (each stand: gain -> lowpass -> shade gain -> equal-power panner -> master)  └─> room
//   umpire cues -> umpire -> chair panner ─────────(+ room)────────┤
//   room: ConvolverNode (1.3 s stadium IR) ────────────────────────┤
//   master (volume) -> limiter (compressor, makeup compensated) -> ceiling
//   (soft clip, never above -2.2 dBFS) -> destination
// Effects, crowd and umpire each have a level (the Sound mix settings).
//
// The umpire (9 of 10 pass) is a recorded one on the arena's loudspeakers: umpire.ogg, 380 KB, fetched and decoded a
// moment after you start (_loadVoice), each call's parts played in a row (umpireClips.js); one it does not have, or a
// call before it is there, goes on as before. The umpire speaks through speechSynthesis (speech.js). A line call is
// immediate; a score call waits (at most HOLD_MAX) for the crowd's reaction
// to die down, the way a chair umpire waits, and the crowd ducks 6 dB under
// every call. Where no usable voice exists the calls become non-speech cues:
// the line-calling beep for Out / Fault, the net-cord sensor's for a Let, the
// umpire's microphone click for a score, and a PA chime for a game, set or
// match; the visual callouts carry the words.
//
// Nothing touches WebAudio until resume() (call it from a user gesture or the
// XR session start). Every method is a silent no-op when audio is missing.
// No per-event closures: a finished source disconnects itself and its gain
// through one shared handler, and the gain goes back to a pool (round 9): an
// event creates one AudioBufferSourceNode (single-use by the spec) and takes
// a pooled GainNode, so the graph does not grow over a session and nothing is
// created per frame (test/audio.test.js counts it over 10 minutes).

import {
  SR,
  makeRng,
  runSync,
  synthHit,
  synthBrush,
  synthBounce,
  synthSlide,
  synthNet,
  synthWall,
  synthStep,
  synthExhale,
  synthClick,
  synthMicClick,
  synthPA,
  synthChime,
  synthBeep,
  clapGrains,
  synthApplause,
  synthVocal,
  synthMurmur,
  synthRoom,
  synthThock,
  synthCrack,
  synthShout,
  synthStandOne,
  synthWhoops,
  synthRhythm,
  synthSting,
  synthRise,
  synthUi,
} from './synth.js';
import { UmpireVoice, callKind } from './speech.js';
import { CLIPS, CLIP_GAP, clipsFor, clipsSeconds } from './umpireClips.js';
import { reach, soften, REACH, SOFTEN } from '../game/hitGrade.js';
import { VOCAL_GAIN } from './crowdDirector.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (Number.isFinite(v) ? v : d);
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

const VOICES = 12; // pooled spatial chains
export const HRTF_VOICES = 6; // of them HRTF (the ball's sounds); the rest equal-power (steps)
const REF_DISTANCE = 3; // m: full level inside this
const ROLLOFF = 0.22; // inverse law: 24 m -> 3 / (3 + 0.22 * 21) = 0.39 (-8 dB; it was 0.6, -14, then 0.25: the far half of a rally was hardly heard)
const SLICE_MS = 6; // idle synthesis budget per slice
const WORKER_WAIT = 15000; // ms without a bank from the synthesis worker before the page makes them itself
const SOUND_SPEED = 343; // m/s: the far baseline's hit arrives ~70 ms after it is seen
const VOICE_BUSY = 0.4; // s a pooled voice stays reserved after an event starts
export const FAR_SERVE = 0.71; // ... and its serves this much under that (-3 dB: they were the loudest thing in a game, louder than your own)
export const FAR_HIT = 1.25; // the opponent's hits: this much over their distance's level (a rally has two ends)
export const STEAL_RAMP = 0.005; // s (round 9 final) a busy ball voice taken for a contact: its sounds ramp out this fast
// (round 9 final) a stand behind you: this much quieter and duller (none ahead), updated at most hz times a second
export const STAND_SHADE = Object.freeze({ behindDb: -3, behindHz: 2500, openHz: 20000, hz: 10, tau: 0.08 });
export const HOLD_MAX = 1.3; // s a score call may wait for the crowd to settle
const SETTLE_DB = -9; // a reaction has settled once its level is this far below its peak
const DUCK = 0.5; // the crowd under an umpire call (-6 dB)
// Where the umpire's cues come from: the chair (world/layout.js UMPIRE, at
// seat-and-head height; copied, so this module needs nothing but WebAudio;
// test/audio.test.js keeps the two in step).
export const UMPIRE_AT = Object.freeze({ x: -7.35, y: 2.95, z: 0 });
// The crowd's four sections: how far out (about the middle of the stands
// behind the 9.1 x 18.3 m fences) and how high above the listener.
export const STAND_OUT = Object.freeze({ x: 16, z: 25, up: 4 });
// stereo crowd -> sections: the left channel is the left stand, the right
// channel the right stand; the far and near stands get the left and right
// channels CROWD_LAG later. Four mutually independent signals, so the crowd
// stays wide whichever way you face (two signals over four stands left one
// head yaw nearly mono: ear correlation 0.95), and the end stands join a
// reaction a beat after the sides, as a big crowd does. Level set from
// offline renders: a reaction keeps its old loudness.
const SECTION_GAIN = 0.6;
const CROWD_LAG = 0.21; // s
// Chromium's HRTF panner (measured against equal-power, 12 azimuths at 6 m):
// +4 dB at 125-500 Hz, -3 dB at 8-16 kHz on average, and 6.0-6.3 ms of
// latency. The voices' output is equalised back to flat on average (the
// direction cues are what is left), and the latency comes off the travel time.
const HRTF_EQ = { lowHz: 420, lowDb: -4, highHz: 5500, highDb: 3.5 };
export const HRTF_LATENCY = 0.006;
// (feel pass) Your own contact goes through a voice of its own, equal-power: the HRTF panner made it 6 ms later
// than the haptic and the flash, and at arm's length its direction is worth less than that. `gain` matches the
// loudness it had through the HRTF path (offline renders: docs/dev/STATUS.md "Feel and controls pass").
export const OWN_VOICE = Object.freeze({ gain: 1 });

// Bus levels, set from offline renders of scripted scenes with a K-weighted, gated meter (BS.1770) at the
// default volume, 0.8:
//   a rally -20 LUFS (it was -35 at one audit, then -24.5), a whole stretch of play with its applause -20.5, applause -21.5,
//   the big one -16.5, the murmur -25.5 (-29), hushed -33.5 (HUSH.level); own hits rise by 5-6 dB from 10 to 25 m/s, level
//   from there (more sfx only flattens them). What a rally still lacked came from its room (sfxRoom), not its peaks.
//   True peak at most -1 dBTP. The hits and bounces got it from their density (synth.js dense), not the limiter.
const LEVEL = { sfx: 2.1, sfxRoom: 2.1, crowd: 0.6, umpire: 1, room: 1, crowdSend: 0.12, umpireSend: 0.14, murmur: 0.88, pa: 0.32, paSend: 0.55, ui: 0.8 };
// The recorded umpire's calls: their level, the slaps off the near and the far stand (s later, share;
// under slapHz), when they load (ms after the start), and how much a call's pace and pitch (rate) and the breath between its
// parts (gap, s) differ each time: the same score twice is not the same recording twice.
// In the finished mix (the crowd's murmur under them, the room's share LEVEL.umpireSend: more of it blurs them) they
// stand at -18 LUFS, 14 dB over the ducked murmur; a recogniser hears 98 of 100 single calls right in that (more of the room blurs them).
export const UMPIRE_CLIP = Object.freeze({ gain: 1, slaps: Object.freeze([Object.freeze([0.085, 0.09]), Object.freeze([0.19, 0.05])]), slapHz: 3200, loadAfter: 1500, rate: 0.018, gap: 0.05 });
// (closing pass) the PA bed under the umpire's calls (paCue): from the roof's
// speakers over the umpire's side, equal-power (no distance loss), its tail
// the venue's convolution (LEVEL.paSend into the room); PA_BED.gain on it.
export const PA_AT = Object.freeze({ x: -4, y: 14, z: -3 });
export const PA_BED = Object.freeze({ gain: 0.7, seconds: 0.6 });
// (polish pass 2) the murmur hushed before a serve (level), deeper before a set or match point (deep), and
// how far a long rally's tension lifts it (tense); the whole crowd while the menu is open (MENU_DUCK)
export const HUSH = Object.freeze({ level: 0.4, deep: 0.12, tense: 0.62 });
export const MENU_DUCK = 0.35;
const STING_GAIN = Object.freeze({ won: 0.2, lost: 0.13, game: 0.24, set: 0.28, match: 0.3 });

// (polish pass 2) your own contact, layered (hit(): a person's hit, e.human):
// under the pop, the body ("thock", 200-600 Hz) at `thock` x the hit's gain,
// scaled by how clean it was (sweet 1, strings 0.55, frame and a rescued
// near miss none / faint, less off-centre) and by its speed; over it, for a
// flat (spin under `flatSpin` rad/s) hard (from `hardFrom` m/s, full
// `hardSpan` later) clean hit, the crack at `crack`. A mishit keeps the
// frame's clank (and its new short ring) alone: you hear at once which it was.
// Levels set from offline renders (docs/dev/STATUS.md "Polish pass 2").
export const OWN_HIT = Object.freeze({ thock: 0.22, crack: 0.6, flatSpin: 160, hardFrom: 24, hardSpan: 14, bodyLag: 0.0012 });
// (polish pass 2) the line judges' shouts: level on the umpire bus (from the judge's chair, through an
// equal-power spatial voice, never an HRTF one)
export const SHOUT = Object.freeze({ gain: 1.2, headY: 1.25, send: 0.15 }); // (send: x roomSend(distance), the judge's room)

// --------------------------------------------------------- event levels --

// Linear gain of a racket hit before the bus (exported for tests).
export function hitGain(speed, quality = 'sweet', serve = false) {
  const s = clamp(num(speed, 20) / 50, 0, 1.15);
  const q = quality === 'frame' ? 0.75 : quality === 'strings' ? 0.8 : 1;
  return (0.1 + 0.9 * Math.pow(s, 1.15)) * q * (serve ? 1.2 : 1);
}

// Your own hits get louder with the ball's speed (fourth round): at full level their peaks sit on the limiter from ~20 m/s
// on, so a block and a winner measured the same (-17.3, -15.7, -16.6 dB RMS at 22, 30, 42 m/s). A slow one is up to
// `db` lower, rising to the full level between from and to (m/s).
export const OWN_LEVEL = Object.freeze({ db: -4.5, from: 14, to: 42 });
export function ownLevel(speed) {
  return Math.pow(10, (OWN_LEVEL.db * (1 - clamp((speed - OWN_LEVEL.from) / (OWN_LEVEL.to - OWN_LEVEL.from), 0, 1))) / 20);
}

// Linear gain of a court bounce (vertical impact speed, m/s).
export function bounceGain(speed, surface = 'hard') {
  const s = clamp(num(speed, 5) / 10, 0, 1.2);
  const f = surface === 'grass' ? 0.8 : surface === 'clay' ? 0.85 : 1;
  return 1.2 * (0.08 + 0.62 * Math.pow(s, 1.2)) * f;
}

// Crowd reaction size and gain for a crowd(kind, level) call.
export function applauseSize(kind, level) {
  if (kind === 'bigApplause') return 'big';
  if (kind === 'polite') return 'polite';
  if (Number.isFinite(level) && level < 0.4) return 'polite';
  return 'good';
}

// Air absorption and room send by source distance (m).
export function airCutoff(d) {
  return clamp(19000 * Math.exp(-d / 20), 3500, 19000);
}
export function roomSend(d) {
  return clamp(0.12 + 0.011 * d, 0.12, 0.45);
}

// Linear gain of a player's breath on a big shot: about 14 dB under the
// hit's loudness (50 ms RMS, measured offline), so it is heard in the
// hushed stadium but never competes with the ball.
export function effortGain(speed, serve = false) {
  return (serve ? 0.05 : 0.04) * (0.75 + 0.25 * clamp((num(speed, 30) - 25) / 25, 0, 1));
}

// How long the umpire takes to say `text` at rate 0.9 (the duck's length
// when the engine never reports the end).
export function speechSeconds(text) {
  return 0.3 + 0.062 * String(text || '').length;
}

// Seconds from the start of a crowd reaction ([L, R] PCM) until it has died
// down: its 50 ms level falls SETTLE_DB under its peak after the peak.
export function settleSeconds(chans, sr = SR) {
  const blk = Math.round(0.05 * sr);
  const n = chans[0].length;
  const lv = [];
  let pk = 0;
  for (let i = 0; i < n; i += blk) {
    let e = 0;
    const end = Math.min(n, i + blk);
    for (const d of chans) for (let q = i; q < end; q++) e += d[q] * d[q];
    lv.push(e);
    if (e > lv[pk]) pk = lv.length - 1;
  }
  const thr = lv[pk] * Math.pow(10, SETTLE_DB / 10);
  for (let k = pk; k < lv.length; k++) if (lv[k] < thr) return (k * blk) / sr;
  return n / sr;
}

const unit = (v) => clamp(Number.isFinite(Number(v)) ? Number(v) : 1, 0, 1);

function setPos(p, x, y, z) {
  if (p.positionX) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else if (p.setPosition) p.setPosition(x, y, z);
}

// A finished one-shot lets go of its gain (one handler for every source: no
// closure per event). `this` is the source node.
function releaseSource() {
  const g = this._g;
  this._g = null;
  this.onended = null;
  this.disconnect();
  const st = this._stats;
  if (st) st.playing--;
  this._stats = null;
  if (g) {
    g.disconnect();
    const pool = this._pool;
    if (pool && pool.length < GAIN_POOL_MAX) pool.push(g);
  }
  this._pool = null;
}
const GAIN_POOL_MAX = 64; // gains kept for reuse (a busy moment: a hit, its brush, a bounce, a crowd roar, steps)

function audioContextClass() {
  try {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ the jobs --

// Every buffer GameAudio uses: [name, generator or function returning a
// Float32Array (mono), an array of them (variants) or [L, R] (stereo)].
// Each job draws from its own seeded stream so the samples do not depend on
// how the work was sliced.
const HIT_TIERS = [0.2, 0.55, 0.85];
// C6-E6-G6 and up a tone a level (the drill's target chime, GameAudio.target)
const TARGET_CHIMES = [
  [1046.5, 1318.5, 1568],
  [1174.7, 1480, 1760],
  [1318.5, 1661.2, 1975.5],
  [1396.9, 1760, 2093, 2637],
];
const BOUNCE_TIERS = [0.25, 0.8];
const GRAINS_LAST = 'applause.rhythm'; // the clap grains are dropped once this, the last job that uses them, is done
export function jobList(seed) {
  const jobs = [];
  const add = (name, make) => jobs.push({ name, make, seed: (seed * 7919 + jobs.length * 104729) >>> 0 });
  const variants = (k, f) =>
    function* (rng) {
      const out = [];
      for (let i = 0; i < k; i++) {
        out.push(f(rng, i));
        yield;
      }
      return out;
    };
  HIT_TIERS.forEach((e, t) => add(`hit.sweet.${t}`, variants(5, (r) => synthHit(r, { quality: 'sweet', energy: e }))));
  add('hit.serve', variants(5, (r) => synthHit(r, { quality: 'sweet', energy: 1, serve: true })));
  HIT_TIERS.forEach((e, t) => add(`hit.strings.${t}`, variants(4, (r) => synthHit(r, { quality: 'strings', energy: e }))));
  [0.3, 0.8].forEach((e, t) => add(`hit.frame.${t}`, variants(4, (r) => synthHit(r, { quality: 'frame', energy: e }))));
  add('brush', variants(4, (r) => synthBrush(r)));
  for (const s of ['hard', 'clay', 'grass']) BOUNCE_TIERS.forEach((e, t) => add(`bounce.${s}.${t}`, variants(5, (r) => synthBounce(r, { surface: s, energy: e }))));
  add('slide', variants(3, (r) => synthSlide(r)));
  add('net.tape', variants(3, (r) => synthNet(r, 'tape')));
  add('net.mesh', variants(3, (r) => synthNet(r, 'mesh')));
  add('net.post', variants(2, (r) => synthNet(r, 'post')));
  add('wall', variants(3, (r) => synthWall(r)));
  for (const s of ['hard', 'clay', 'grass']) add(`step.${s}`, variants(3, (r) => synthStep(r, { surface: s })));
  add('step.squeak', variants(3, (r) => synthStep(r, { surface: 'hard', squeak: true })));
  add('click', (r) => synthClick(r, false));
  add('clickSelect', (r) => synthClick(r, true));
  add('mic', (r) => synthMicClick(r));
  add('pa', (r) => synthPA(r)); // (closing pass: the PA bed under every umpire call)
  add('chime.game', (r) => synthChime(r, [784, 659.3], 0.34)); // G5-E5, the PA "ding-dong"
  add('chime.set', (r) => synthChime(r, [523.3, 659.3, 784], 0.26)); // C5-E5-G5, rising
  add('chime.match', (r) => synthChime(r, [523.3, 659.3, 784, 1046.5], 0.26));
  // the drill's target (round 6): a quick bright arpeggio, a step higher with each streak level (x1 .. x4)
  TARGET_CHIMES.forEach((notes, k) => add(`chime.target.${k}`, (r) => synthChime(r, notes, 0.065)));
  add('beep', (r) => synthBeep(r, false));
  add('beepShort', (r) => synthBeep(r, true));
  add('room', (r) => synthRoom(r));
  add('murmur', (r) => synthMurmur(r));
  add('grains', (r) => clapGrains(r));
  add('applause.good', function* (r, store) {
    return [yield* synthApplause(r, store.grains, 'good'), yield* synthApplause(r, store.grains, 'good')];
  });
  add('vocal.gasp', (r) => synthVocal(r, { kind: 'gasp' }));
  add('vocal.groan', (r) => synthVocal(r, { kind: 'groan' }));
  // two polite applauses: the commonest reaction must not be one recording
  add('applause.polite', function* (r, store) {
    return [yield* synthApplause(r, store.grains, 'polite'), yield* synthApplause(r, store.grains, 'polite')];
  });
  add('applause.big', (r, store) => synthApplause(r, store.grains, 'big'));
  add('vocal.ooh', (r) => synthVocal(r, { kind: 'ooh' }));
  add('effort', variants(5, (r) => synthExhale(r)));
  // the ball machine's "out" (round 6 review): a soft falling third, under the target's chime
  add('chime.out', (r) => synthChime(r, [587.3, 466.2], 0.11));
  // ---- polish pass 2 (added after every older job: their seeds stay the same) ----
  // your own contact's layers (hit(): a human's hit): the body ("thock") by impact tier, the flat hard hit's crack
  [0.35, 0.85].forEach((e, t) => add(`hit.thock.${t}`, variants(4, (r) => synthThock(r, { energy: e }))));
  add('hit.crack', variants(4, (r) => synthCrack(r)));
  // the line judges' shouts (two voices each: a lower and a higher one)
  add('shout.out', variants(4, (r, i) => synthShout(r, 'out', i % 2)));
  add('shout.fault', variants(4, (r, i) => synthShout(r, 'fault', i % 2)));
  // the umpire's non-speech patterns (no voice, or the voice off): a score, a let
  add('chime.score', (r) => synthChime(r, [659.3], 0)); // E5: one soft note after the mic's click
  add('chime.let', (r) => synthChime(r, [1174.7, 1174.7], 0.12)); // D6 twice, quick: the net-cord sensor's
  add('chime.rise', (r) => synthRise(r, 0.6)); // Easy's floating toss going up
  add('clickBack', (r) => synthUi(r, 'back'));
  add('clickToggle', (r) => synthUi(r, 'toggle'));
  // the point's sting (UI bus): won (a rising third), lost (a falling minor third), game (a fifth), set (an octave), match (octave and fifth)
  add('sting.won', (r) => synthSting(r, [659.3, 830.6], { gap: 0.085, tau: 0.22, bright: 0.35 }));
  add('sting.lost', (r) => synthSting(r, [523.3, 440], { gap: 0.11, tau: 0.2, bright: 0.1 }));
  add('sting.game', (r) => synthSting(r, [523.3, 784], { gap: 0.1, tau: 0.35, bright: 0.4 }));
  add('sting.set', (r) => synthSting(r, [523.3, 1046.5], { gap: 0.12, tau: 0.5, bright: 0.5 }));
  add('sting.match', (r) => synthSting(r, [392, 1174.7], { gap: 0.14, tau: 0.7, bright: 0.6 }));
  // the living stands (crowdDirector.js): one person at a time, from one stand; whoops; rhythmic clapping
  add('stand.clap', function* (r, store) {
    const out = [];
    for (let i = 0; i < 4; i++) {
      out.push(synthStandOne(r, 'clap', store.grains));
      yield;
    }
    return out;
  });
  add('stand.cough', variants(3, (r) => synthStandOne(r, 'cough')));
  add('stand.shout', variants(3, (r) => synthStandOne(r, 'shout')));
  add('vocal.whoops', function* (r) {
    return [yield* synthWhoops(r), yield* synthWhoops(r), yield* synthWhoops(r)];
  });
  add('applause.rhythm', (r, store) => synthRhythm(r, store.grains));
  // (added last, so every other job keeps its seed; the order below is the work's)
  // what a rally needs first (round 6 review: ESSENTIAL): its banks are made
  // before the Enter VR button exists (main.js), the rest in idle time
  for (const j of jobs) j.essential = ESSENTIAL.test(j.name);
  return jobs.filter((j) => j.essential).concat(jobs.filter((j) => !j.essential));
}

// The banks a rally can play (racket, bounce, net, wall, the umpire's
// non-speech cues, the drill's chimes, the menu's click) and the room they
// ring in. Not essential: the clay slide, steps, the crowd, the breath (a
// late one is quiet, not wrong).
export const ESSENTIAL = /^(hit\.|brush$|bounce\.|net\.|wall$|click|mic$|chime\.|beep|room$)/;

// Is x a generator object?
const isGen = (x) => x && typeof x.next === 'function' && typeof x[Symbol.iterator] === 'function';

// How long each variant of a crowd bank takes to die down (s): its variants, or the one stereo buffer.
export const settlesOf = (v, variants) => (variants ? v.map((x) => settleSeconds(Array.isArray(x) ? x : [x])) : [settleSeconds(v)]);
export const backwards = (d) => d.slice().reverse(); // (the murmur's second layer)
export const SETTLES = /^applause\.|^vocal\./;

// One job of the list, start to finish (the worker's: synthWorker.js).
export function runJob(j, store) {
  const r = j.make(makeRng(j.seed), store);
  if (!isGen(r)) return r;
  let s = r.next();
  while (!s.done) s = r.next();
  return s.value;
}

export class GameAudio {
  // opts: {volume = 0.8, voice = true, context: an existing (Offline)AudioContext
  // (tests, offline renders), seed (buffer synthesis), speech: an UmpireVoice
  // (tests), prepare: start synthesising in idle time now (default: in a browser),
  // sfxVolume / crowdVolume / voiceVolume (0..1, the Sound mix), effort (the
  // opponent's breath on big shots), hrtf (false: equal-power ball panning)}
  constructor({ volume = 0.8, voice = true, context = null, seed = 20261, speech = null, prepare, sfxVolume = 1, crowdVolume = 1, voiceVolume = 1, effort = true, hrtf = true } = {}) {
    this.ctx = null;
    this.volume = clamp(Number.isFinite(volume) ? volume : 0.8, 0, 1);
    this.voiceEnabled = !!voice;
    this.mix = { sfx: unit(sfxVolume), crowd: unit(crowdVolume), voice: unit(voiceVolume) };
    this.effort = effort !== false;
    this.hrtf = hrtf !== false;
    this._delay = 0; // propagation delay of the voice _voice() just placed (s)
    this._bounced = true; // a bounce since the last hit (else the next hit is a volley)
    this._crowdSettleAt = 0; // context time the latest crowd reaction has died down
    this._settle = new WeakMap(); // crowd buffer -> s from its start to settled
    this._held = null; // a score call waiting for the crowd {text, kind, timer}
    this._sayGen = 0;
    this._external = context;
    this._offline = !!(context && typeof context.startRendering === 'function');
    this._rng = makeRng((seed ^ 0x5bd1e995) >>> 0);
    this._voiceIdx = 0;
    this._lastBounce = -1;
    this._lastNet = -1;
    this._lastStep = -1;
    this._lastPick = Object.create(null);
    this._ambient = null;
    this._wantAmbient = false;
    this._hushTimer = null;
    this._lx = 0;
    this._ly = 1.7;
    this._lz = 0;
    this.speech = speech || new UmpireVoice();
    this.pcm = Object.create(null); // name -> synthesised PCM (dropped once in an AudioBuffer)
    this.buffers = Object.create(null); // name -> AudioBuffer | AudioBuffer[]
    this._seed = seed >>> 0;
    this._jobs = jobList(this._seed);
    // (polish pass 2, frame rate) the banks after the essential ones come from a worker where there is
    // one (_startWorker); arrived: made there, not yet AudioBuffers. null: not started, false: not used
    this._worker = null;
    this._arrived = [];
    this._reversed = null; // the murmur backwards (its second layer), from the worker
    this._settles = Object.create(null); // crowd bank from the worker -> settlesOf its variants
    this.essentialNames = this._jobs.filter((j) => j.essential).map((j) => j.name);
    this._job = null;
    this._idle = null;
    this.idleBudget = null; // () => ms for the next idle slice (0: not now); null: SLICE_MS always
    // missing: a bank asked for before it existed (silence); missingEssential: one a rally needs (never, once essentialsReady)
    // nodes: sounds' nodes taken (a source and a gain each); gainsMade: GainNodes ever created for
    // sounds (the rest came from the pool); playing: sources started and not yet ended
    this.stats = { buildMs: 0, sliceMaxMs: 0, slices: 0, fromWorker: 0, jobMs: Object.create(null), nodes: 0, lastEventNodes: 0, buffersMs: 0, missing: 0, missingEssential: 0, missingLast: '', steps: 0, gainsMade: 0, playing: 0, steals: 0, shadeUpdates: 0 };
    this._shadeAt = -1; // (round 9 final) the stands' front / back shade: last set at (ctx time)
    // (polish pass 2) the hush's level now (0: not hushed), the tension's target, the menu's fade, the
    // last crowd plan's signature, the rising tone's source, a plan's picked buffers (reused)
    this._hushed = 0;
    this._tension = 0;
    this._menuOpen = false;
    this._lastPlan = '';
    this._rise = null;
    this._planBufs = [null, null, null, null, null, null];
    this._bufIds = new WeakMap();
    this._bufN = 0;
    this.stats.planFlips = 0;
    this.stats.shouts = 0;
    this._voiceBuf = null; // (9 of 10 pass) the recorded umpire (_loadVoice)
    this._voiceAsked = false;
    this._saying = null; // the recorded call playing
    this.voiceIn = null;
    this._gains = []; // the gain pool (releaseSource refills it)
    const auto = prepare ?? (typeof window !== 'undefined' && !this._offline);
    if (auto) this._scheduleIdle();
  }

  get ready() {
    return !!this.ctx;
  }

  // Every buffer synthesised?
  get prepared() {
    return this._jobs.length === 0 && !this._job;
  }

  // Every bank a rally needs synthesised (ESSENTIAL; they come first)?
  get essentialsReady() {
    if (this._job && this._job.j.essential) return false;
    return this._jobs.length === 0 || !this._jobs[0].essential;
  }

  // The essential banks with no buffer yet (once the context exists: tools/xr-emu.mjs checks it at the first serve).
  missingEssentials() {
    return this.essentialNames.filter((n) => !this.buffers[n]);
  }

  // Synthesise what a rally needs, for at most budgetMs (Infinity: all of
  // it). Returns essentialsReady.
  prepareEssentials(budgetMs = Infinity) {
    const t0 = now();
    while (!this.essentialsReady) {
      const left = budgetMs - (now() - t0);
      if (!(left > 0)) break;
      this.prepare(Math.min(left, 50), true);
    }
    return this.essentialsReady;
  }

  // Create (first call) and resume the context. Safe to call repeatedly.
  // Call it from a user gesture: it also primes the speech engine.
  resume() {
    try {
      if (!this.ctx) {
        this._init();
        // (a moment later: not in the frames that enter VR)
        if (this.ctx && !this._offline && typeof window !== 'undefined') setTimeout(() => this._loadVoice(), UMPIRE_CLIP.loadAfter)?.unref?.();
      }
      if (this.ctx && !this._offline && this.ctx.state !== 'running' && this.ctx.resume) {
        const p = this.ctx.resume();
        if (p && p.catch) p.catch(() => {});
      }
    } catch {
      /* no audio */
    }
    try {
      if (!this._offline) this.speech.prime();
    } catch {
      /* no speech */
    }
    return this.ctx ? this.ctx.state : 'unavailable';
  }

  setVolume(v) {
    this.volume = clamp(Number(v) || 0, 0, 1);
    if (this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  setVoiceEnabled(on) {
    this.voiceEnabled = !!on;
    if (!on) {
      this._dropHeld();
      this._stopClips();
      this.speech.cancel();
    } else if (this.ctx && !this._offline) this._loadVoice();
  }

  // One bus of the Sound mix: 'sfx' | 'crowd' | 'voice' (or the setting keys
  // sfxVolume / crowdVolume / voiceVolume), 0..1.
  setBusVolume(bus, v) {
    const k = bus === 'sfxVolume' ? 'sfx' : bus === 'crowdVolume' ? 'crowd' : bus === 'voiceVolume' ? 'voice' : bus;
    if (!(k in this.mix)) return;
    this.mix[k] = unit(v);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (k === 'sfx') {
      this.sfx.gain.setTargetAtTime(LEVEL.sfx * this.mix.sfx, t, 0.03);
      this.sfxRoom.gain.setTargetAtTime(this.mix.sfx, t, 0.03);
    } else if (k === 'crowd') this.crowdBus.gain.setTargetAtTime(LEVEL.crowd * this.mix.crowd, t, 0.03);
    else {
      this.umpire.gain.setTargetAtTime(LEVEL.umpire * this.mix.voice, t, 0.03);
      if (this.pa) this.pa.gain.setTargetAtTime(LEVEL.pa * this.mix.voice, t, 0.03);
      if (this.judge) this.judge.gain.setTargetAtTime(LEVEL.umpire * this.mix.voice, t, 0.03);
    }
  }

  // The players' breath on big shots (the opponent; both players in the exhibition).
  setEffort(on) {
    this.effort = !!on;
  }

  // Once per frame (or when the head moved). forward / up: unit vectors (world).
  setListener(position, forward, up) {
    if (!this.ctx || !position || !forward || !up) return;
    const px = position.x, py = position.y, pz = position.z;
    const fx = forward.x, fy = forward.y, fz = forward.z;
    const ux = up.x, uy = up.y, uz = up.z;
    // AudioParams throw on NaN
    if (!Number.isFinite(px + py + pz + fx + fy + fz + ux + uy + uz)) return;
    this._lx = px;
    this._ly = py;
    this._lz = pz;
    const L = this.ctx.listener;
    if (L.positionX) {
      L.positionX.value = px;
      L.positionY.value = py;
      L.positionZ.value = pz;
      L.forwardX.value = fx;
      L.forwardY.value = fy;
      L.forwardZ.value = fz;
      L.upX.value = ux;
      L.upY.value = uy;
      L.upZ.value = uz;
    } else if (L.setPosition) {
      L.setPosition(px, py, pz);
      L.setOrientation(fx, fy, fz, ux, uy, uz);
    }
    // the stands stay beside, ahead of and behind you as you move about
    const S = this.sections;
    if (S) {
      const y = py + STAND_OUT.up;
      setPos(S[0], -STAND_OUT.x, y, pz);
      setPos(S[1], STAND_OUT.x, y, pz);
      setPos(S[2], px, y, -STAND_OUT.z);
      setPos(S[3], px, y, STAND_OUT.z);
      this._shadeStands(fx, fz);
    }
  }

  // (round 9 final) Front / back for the equal-power stands: each one's gain
  // and lowpass from the angle between your facing (fx, fz: the listener's
  // forward, horizontal) and the stand: ahead open, behind STAND_SHADE.behindDb
  // and behindHz. At most STAND_SHADE.hz times a second, setTargetAtTime only.
  _shadeStands(fx, fz) {
    const sh = this.standShade;
    if (!sh || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (this._shadeAt >= 0 && now - this._shadeAt < 1 / STAND_SHADE.hz) return;
    const fl = Math.sqrt(fx * fx + fz * fz);
    if (!(fl > 1e-6)) return;
    this._shadeAt = now;
    this.stats.shadeUpdates++;
    const S = STAND_SHADE;
    for (let i = 0; i < sh.length; i++) {
      // the stand's direction from you (horizontal): its panner's position less yours
      const p = sh[i].panner;
      const dx = (p.positionX ? p.positionX.value : 0) - this._lx;
      const dz = (p.positionZ ? p.positionZ.value : 0) - this._lz;
      const dl = Math.sqrt(dx * dx + dz * dz);
      const cos = dl > 1e-6 ? (dx * fx + dz * fz) / (dl * fl) : 0;
      const k = (1 - cos) / 2; // 0 ahead .. 1 behind
      const gain = Math.pow(10, (S.behindDb * k) / 20);
      const hz = Math.exp(Math.log(S.openHz) + (Math.log(S.behindHz) - Math.log(S.openHz)) * k);
      sh[i].gain.gain.setTargetAtTime(gain, now, S.tau);
      sh[i].lp.frequency.setTargetAtTime(hz, now, S.tau);
    }
  }

  // ------------------------------------------------------------ one-shots --

  // Racket on ball. Takes the game's 'hit' event as it is, or the old
  // {speed, quality, position}. speed: exit speed (m/s); quality 'sweet' |
  // 'strings' | 'frame' | 'throat' | 'handle'; serve; topspin (rad/s, +top /
  // -slice); offCentre (m); human (false: a CPU player, who breathes out on
  // a big shot); stroke ('...Volley', 'overhead'). A hit with no bounce since
  // the last one is a volley: a punchier block, no brush. at: where to place
  // it instead of e.position (Easy's contact: the strings, not the ball).
  hit(e = {}, at = null) {
    const t0 = this._now();
    if (t0 < 0) return;
    const volley = !e.serve && (!this._bounced || /volley/i.test(String(e.stroke || '')));
    this._bounced = false;
    const speed = num(e.speed, 20);
    const qual = e.quality === 'throat' || e.quality === 'handle' ? 'frame' : e.quality === 'strings' || e.quality === 'frame' ? e.quality : 'sweet';
    const serve = !!e.serve;
    const energy = clamp(speed / 50, 0, 1);
    // (polish pass 2) a ball Easy had to fetch, or a near miss it turned into a hit, is not a clean one:
    // the duller strings bank (its centroid is under half the clean pop's), no crack, hardly any body
    const far = reach(e);
    const saved = !!(e.human && e.assist && (e.assist.kind === 'rescue' || e.assist.converted));
    const near = far >= REACH.dull && e.assist.snap < REACH.fetched; // (hitGrade 'near': no crack, half the body)
    // (soft: 0 clean .. 1 fetched, hitGrade.js: the clean pop crosses over to the strings bank, and 3.5 dB down)
    const soft = saved ? 0 : soften(e);
    const dull = qual === 'sweet' && (soft >= 1 || saved);
    let bank;
    if (dull) bank = `hit.strings.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`;
    else if (qual === 'sweet') bank = serve && speed > 30 ? 'hit.serve' : `hit.sweet.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`;
    else if (qual === 'strings') bank = `hit.strings.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`;
    else bank = `hit.frame.${energy < 0.5 ? 0 : 1}`;
    const buf = this._pick(bank);
    if (!buf) return;
    const r = this._rng;
    const n0 = this.stats.nodes;
    const out = e.human === true ? this._ownVoice(at || e.position) : this._voice(at || e.position, false, true);
    const t = t0 + this._delay;
    // the Play style turned a near miss or a frame touch into this hit: a
    // duller, softer pop than a clean one (the hand feels a dull thud too)
    const a = e.assist;
    const rescued = !!(a && (a.kind === 'rescue' || a.converted));
    let gain = hitGain(speed, qual, serve) * (1 + 0.08 * r.sym()) * (rescued ? 0.85 : 1) * Math.pow(10, (SOFTEN.db / 20) * soft) * (e.human === false ? FAR_HIT * (serve ? FAR_SERVE : 1) : e.human === true ? ownLevel(speed) : 1);
    let rate = 1 + 0.025 * r.sym() + 0.03 * (energy - 0.5);
    if (volley) rate *= 0.965; // a blocked ball: shorter dwell, a lower, drier "pock"
    if (e.quality === 'handle') rate *= 0.86;
    else if (e.quality === 'throat') rate *= 0.93;
    // off the centre of the strings: lower and less clean, with a little of
    // the frame's ring under it (offCentre: m from the sweet spot)
    const off = qual === 'frame' ? 0 : clamp((num(e.offCentre, 0) - 0.03) / 0.08, 0, 1);
    rate *= (1 - 0.06 * off) * (rescued ? 0.94 : 1);
    gain *= 1 - 0.12 * off;
    // a brushed contact (heavy topspin or slice): a hiss that leads the pop
    const spin = Math.abs(num(e.topspin, 0));
    const brush = qual === 'frame' || rescued || volley ? 0 : clamp((spin - 110) / 260, 0, 1);
    const lead = brush > 0.05 ? 0.003 + 0.005 * brush : 0;
    const mix = soft > 0 && !dull && qual === 'sweet' ? soft : 0;
    this._play(buf, t + lead, gain * (1 - 0.18 * brush) * Math.sqrt(1 - mix), rate, out);
    if (mix > 0) {
      const m = this._pick(`hit.strings.${energy < 0.38 ? 0 : energy < 0.66 ? 1 : 2}`);
      if (m) this._play(m, t + lead, gain * (1 - 0.18 * brush) * Math.sqrt(mix), rate, out);
    }
    if (lead) {
      const b = this._pick('brush');
      if (b) this._play(b, t, gain * (0.22 + 0.3 * brush), 1 + 0.04 * r.sym(), out);
    }
    if (off > 0.25) {
      const f = this._pick('hit.frame.0');
      if (f) this._play(f, t + lead, gain * 0.3 * off, 1.08 + 0.03 * r.sym(), out);
    }
    // (polish pass 2) your own contact, layered: the body and, flat and hard, the crack (OWN_HIT)
    if (e.human === true) {
      const clean = (qual === 'sweet' ? 1 : qual === 'strings' ? 0.55 : 0) * (1 - 0.6 * off) * (rescued ? 0.35 : 1) * (1 - 0.8 * soft) * (volley ? 0.8 : 1);
      if (clean > 0.05) {
        const th = this._pick(`hit.thock.${energy < 0.5 ? 0 : 1}`);
        if (th) this._play(th, t + lead + OWN_HIT.bodyLag, gain * OWN_HIT.thock * clean * (0.55 + 0.45 * energy), 1 + 0.02 * r.sym(), out); // (just behind the pop's transient: the attack stays sharp)
      }
      const flat = qual === 'sweet' && !dull && !near ? clamp((speed - OWN_HIT.hardFrom) / OWN_HIT.hardSpan, 0, 1) * clamp(1 - spin / OWN_HIT.flatSpin, 0, 1) * (1 - off) * (1 - soft) : 0;
      if (flat > 0.1) {
        const c = this._pick('hit.crack');
        if (c) this._play(c, t + lead, gain * OWN_HIT.crack * flat, 1 + 0.03 * r.sym(), out);
      }
    }
    // the CPU player's breath on a big shot: an unvoiced "hhuh" from the
    // contact, starting just as the ball leaves (no grunt)
    if (this.effort && e.human === false && qual !== 'frame') {
      const big = serve ? 0.85 : clamp((speed - 27) / 12, 0, 1) * 0.6;
      const x = big > 0 && r() < big && this._pick('effort');
      if (x) this._play(x, Math.max(t0, t - 0.015), effortGain(speed, serve) * (1 + 0.1 * r.sym()), 1 + 0.05 * r.sym(), out);
    }
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball on court. Takes the game's 'bounce' event (speedIn: vertical impact
  // speed, velocity: the incoming velocity for the clay slide) or the old
  // {speed, surface, position}.
  bounce(e = {}) {
    const t = this._now();
    const speed = num(e.speed, num(e.speedIn, 5));
    if (t < 0 || speed < 0.25) return;
    if (t - this._lastBounce < 0.02) return; // a rolling ball can report many tiny bounces
    this._lastBounce = t;
    this._bounced = true;
    const surface = e.surface === 'clay' || e.surface === 'grass' ? e.surface : 'hard';
    const buf = this._pick(`bounce.${surface}.${speed < 4.5 ? 0 : 1}`);
    if (!buf) return;
    const n0 = this.stats.nodes;
    const r = this._rng;
    const out = this._voice(e.position, false, true);
    const td = t + this._delay;
    const gain = bounceGain(speed, surface) * (1 + 0.1 * r.sym());
    this._play(buf, td, gain, 1 + 0.04 * r.sym() + 0.02 * (clamp(speed / 10, 0, 1) - 0.5), out);
    // clay: a fast, flat ball skids and the grit hisses
    const v = e.velocity;
    if (surface === 'clay' && v && Number.isFinite(v.x) && Number.isFinite(v.z)) {
      const h = Math.sqrt(v.x * v.x + v.z * v.z); // (round 9: not Math.hypot, which allocates; a level, not an outcome)
      const slide = clamp((h - 10) / 16, 0, 1) * clamp(h / Math.max(1, speed) / 2.5 - 0.5, 0, 1);
      const s = slide > 0.05 && this._pick('slide');
      if (s) this._play(s, td + 0.002, gain * 0.55 * slide, 1 + 0.05 * r.sym(), out);
    }
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball on net. kind: 'tape' | 'mesh' | 'post'. speed: ball speed (m/s).
  net({ kind = 'mesh', speed = 15, position = null } = {}) {
    const t = this._now();
    if (t < 0) return;
    if (t - this._lastNet < 0.05) return;
    this._lastNet = t;
    const k = kind === 'tape' || kind === 'post' ? kind : 'mesh';
    const buf = this._pick(`net.${k}`);
    if (!buf) return;
    const loud = 0.2 + 0.8 * clamp(num(speed, 15) / 30, 0, 1);
    const n0 = this.stats.nodes;
    const out = this._voice(position);
    this._play(buf, t + this._delay, (k === 'post' ? 0.45 : k === 'tape' ? 0.55 : 0.6) * loud * (1 + 0.08 * this._rng.sym()), 1 + 0.03 * this._rng.sym(), out);
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Ball against the back / side windscreen and fence. Takes the game's
  // 'wall' event: {speed, position, over}; a ball over the fence is gone.
  wall(e = {}) {
    const t = this._now();
    if (t < 0 || e.over) return;
    const speed = num(e.speed, 10);
    if (speed < 1) return;
    const buf = this._pick('wall');
    if (!buf) return;
    const n0 = this.stats.nodes;
    const out = this._voice(e.position);
    this._play(buf, t + this._delay, (0.12 + 0.5 * clamp(speed / 25, 0, 1)) * (1 + 0.1 * this._rng.sym()), 1 + 0.04 * this._rng.sym(), out);
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // A footfall (round 8: the players' steps, src/audio/footsteps.js says
  // which and how loud). kind: 'step' (the surface's footfall), 'squeak'
  // (a shoe squeak on the hard court, under a light footfall), 'slide' (the
  // clay slide's grit), 'soft' (your own, a damped footfall); gain: linear;
  // position: the foot (world), placed and delayed like the ball's sounds.
  // (Old form: { surface, intensity 0..1 } plays a footfall, a squeak above 0.6.)
  step({ kind = null, surface = 'hard', gain = null, intensity = 0.5, position = null } = {}) {
    const t = this._now();
    if (t < 0) return;
    const s = surface === 'clay' || surface === 'grass' ? surface : 'hard';
    const k = clamp(num(intensity, 0.5), 0, 1);
    const g = gain === null ? 0.12 * k : clamp(num(gain, 0), 0, 0.5);
    const kd = kind || (s === 'hard' && k > 0.6 ? 'squeak' : 'step');
    if (g <= 0) return;
    const r = this._rng;
    if (kd === 'slide') {
      const b = this._pick('slide');
      if (!b) return;
      const out = this._voice(position, true);
      this._play(b, t + this._delay, g, 0.92 + 0.06 * r.sym(), out);
      return;
    }
    const buf = this._pick(`step.${s}`);
    const sq = kd === 'squeak' ? this._pick('step.squeak') : null;
    if (!buf && !sq) return;
    const out = this._voice(position, true);
    const td = t + this._delay;
    // (a squeak keeps a light footfall under it; your own steps are duller: slower, lower)
    if (buf) this._play(buf, td, kd === 'squeak' ? g * 0.6 : g, (kd === 'soft' ? 0.86 : 1) + 0.05 * r.sym(), out);
    if (sq) this._play(sq, td, g, 1 + 0.06 * r.sym(), out);
    this.stats.steps++;
  }

  // The ball machine: your return landed out (round 6 review). A soft falling
  // third, not spatial, quieter than the target's chime and far under an
  // umpire's call (the umpire bus' line-call beep: 0.42 x 0.5 there; this
  // 0.3 x 0.5 on the UI bus).
  drillOut() {
    const t = this._now();
    if (t < 0) return;
    const buf = this._pick('chime.out');
    if (buf) this._play(buf, t, 0.3, 1, this.ui);
  }

  // The drill's target hit (round 6): a chime for the streak's multiplier
  // (1..4), from where the ball landed. Rendered once with the rest (a bank
  // of buffers, nothing synthesised in play); like every one-shot it is a
  // buffer source and a gain into a pooled spatial voice.
  target(mult = 1, position = null) {
    const t = this._now();
    if (t < 0) return;
    const buf = this.buffers[`chime.target.${Math.max(0, Math.min(3, (mult | 0) - 1))}`];
    if (!buf) return;
    const out = position ? this._voice(position, true) : this.ui; // (round 9 final: an equal-power voice, never a ball's)
    this._play(buf, t + (position ? this._delay : 0), position ? 0.9 : 0.35, 1, out);
  }

  // Easy's "swing now" cue (round 8, presenter.js CUE_TICK): the menu's soft click, from the ball.
  cueTick(position) {
    const t = this._now();
    const buf = t >= 0 ? this.buffers.click : null;
    if (buf) this._play(buf, t, 0.16, 1.3, this._voice(position, true)); // (the ball is within reach: no travel time worth waiting; round 9 final: an equal-power voice, never a ball's)
  }

  // Small UI tick (menu hover/select). Not spatial.
  click(select = false) {
    const t = this._now();
    if (t < 0) return;
    const buf = this.buffers[select ? 'clickSelect' : 'click'];
    if (buf) this._play(buf, t, select ? 0.22 : 0.1, 1, this.ui);
  }

  // ---------------------------------------------------------------- crowd --

  // 'ambient' (start the murmur bed loop) | 'stop' | 'polite' | 'applause' |
  // 'bigApplause' | 'gasp' | 'ooh' | 'groan'. level (0..1, optional, the
  // game's excitement): a low-level 'applause' is a polite one, and it
  // scales the reaction a little.
  crowd(kind = 'applause', level) {
    const t = this._now();
    if (t < 0) return;
    if (kind === 'ambient') return this._startAmbient(t);
    if (kind === 'stop') return this._stopAmbient(t);
    const r = this._rng;
    const lv = Number.isFinite(level) ? clamp(level, 0, 1) : 0.6;
    let buf = null;
    let gain = 1;
    if (kind === 'applause' || kind === 'bigApplause' || kind === 'polite') {
      const size = applauseSize(kind, level);
      buf = this._pick(`applause.${size}`);
      gain = size === 'big' ? 0.85 + 0.15 * lv : size === 'good' ? 0.75 + 0.4 * lv : 0.8 + 0.5 * lv;
    } else if (kind === 'gasp' || kind === 'ooh' || kind === 'groan') {
      buf = this._pick(`vocal.${kind}`);
      gain = VOCAL_GAIN[kind] * (0.55 + 0.6 * lv);
    } else return;
    this.unhush(t + 0.05); // reactions bring the murmur back
    if (!buf) return; // still being synthesised
    const n0 = this.stats.nodes;
    const rate = 1 + 0.03 * r.sym();
    // half the time the mirror image: the other stand leads the reaction
    this._play(buf, t, gain, rate, r() < 0.5 ? this.crowdBus : this.crowdSwap);
    const settle = this._settle.get(buf);
    if (settle !== undefined) this._crowdSettleAt = Math.max(this._crowdSettleAt, t + settle / rate);
    this.stats.lastEventNodes = this.stats.nodes - n0;
  }

  // Hush the murmur before a serve. It comes back with the next reaction,
  // unhush(), or after `seconds`.
  // A held score call is spoken now: the next point is about to start.
  // (polish pass 2) deep: a set or match point's serve, the stadium holds its breath (HUSH.deep)
  hush(seconds = 12, deep = false) {
    this.flushHeld();
    const t = this._now();
    if (t < 0) return;
    this._hushed = deep ? HUSH.deep : HUSH.level;
    for (const n of [this.ambientDuck, this.ambientSwap]) {
      n.gain.cancelScheduledValues(t);
      n.gain.setTargetAtTime(this._hushed, t, deep ? 0.35 : 0.6);
    }
    clearTimeout(this._hushTimer);
    if (!this._offline && seconds > 0) this._hushTimer = setTimeout(() => this.unhush(), seconds * 1000);
  }

  unhush(at) {
    if (!this.ctx) return;
    const t = at ?? this.ctx.currentTime;
    clearTimeout(this._hushTimer);
    this._hushed = 0;
    for (const n of [this.ambientDuck, this.ambientSwap]) {
      n.gain.cancelScheduledValues(t);
      n.gain.setTargetAtTime(1, t, 0.5);
    }
  }

  // (polish pass 2) The rally's tension (crowdDirector.js shot): the hushed
  // murmur rises toward HUSH.tense as a long rally goes on (0 .. 1); nothing
  // while the murmur is not hushed. A parameter move, nothing built.
  tension(level) {
    if (!this.ctx || !this._hushed) return;
    const t = Math.max(0, this._now());
    const k = clamp(num(level, 0), 0, 1);
    const target = this._hushed + (HUSH.tense - this._hushed) * k;
    if (Math.abs(target - this._tension) < 0.01) return;
    this._tension = target;
    for (const n of [this.ambientDuck, this.ambientSwap]) n.gain.setTargetAtTime(target, t, 0.8);
  }

  // (polish pass 2) The menu is open: the whole crowd (the murmur and any
  // reaction) eases down to MENU_DUCK, and back up when it closes.
  menuAmbience(open) {
    if (!this.ctx || !this.crowdMenu || this._menuOpen === !!open) return;
    this._menuOpen = !!open;
    this.crowdMenu.gain.setTargetAtTime(open ? MENU_DUCK : 1, Math.max(0, this._now()), open ? 0.25 : 0.4);
  }

  // (polish pass 2) A crowd plan (crowdDirector.js): each layer a buffer of
  // its bank into the stands (side 0: as synthesised, the left stand first;
  // 1: mirrored), at its delay (a start time: no timer) and rate. A plan the
  // same as the last one (its banks' buffers and stands) is played from the
  // other stands: never the same pattern twice in a row. Returns the number
  // of sources started.
  crowdPlan(plan) {
    const t = this._now();
    if (t < 0 || !plan || !plan.n) return 0;
    let sig = '';
    const pick = this._planBufs;
    for (let i = 0; i < plan.n; i++) {
      const L = plan.layers[i];
      pick[i] = this._pick(L.name);
      sig += `${L.name}:${pick[i] ? this._bufId(pick[i]) : -1}:${L.side}|`;
    }
    const flip = sig === this._lastPlan;
    if (flip) {
      sig = '';
      for (let i = 0; i < plan.n; i++) sig += `${plan.layers[i].name}:${pick[i] ? this._bufId(pick[i]) : -1}:${1 - plan.layers[i].side}|`;
    }
    this._lastPlan = sig;
    this.stats.planFlips += flip ? 1 : 0;
    let started = 0;
    const n0 = this.stats.nodes;
    for (let i = 0; i < plan.n; i++) {
      const L = plan.layers[i];
      const buf = pick[i];
      pick[i] = null;
      if (!buf) continue;
      const side = flip ? 1 - L.side : L.side;
      const at = t + Math.max(0, num(L.delay, 0));
      this._play(buf, at, num(L.gain, 0.5), num(L.rate, 1), side ? this.crowdSwap : this.crowdBus);
      const settle = this._settle.get(buf);
      if (settle !== undefined) this._crowdSettleAt = Math.max(this._crowdSettleAt, at + settle / num(L.rate, 1));
      started++;
    }
    if (started && !/^stand\./.test(plan.layers[0].name)) this.unhush(t + 0.05); // (a reaction brings the murmur back; one person in the stands does not)
    this.stats.lastEventNodes = this.stats.nodes - n0;
    return started;
  }

  // a buffer's index in its bank (the plan's signature)
  _bufId(b) {
    let id = this._bufIds.get(b);
    if (id === undefined) {
      id = this._bufN++;
      this._bufIds.set(b, id);
    }
    return id;
  }

  // (polish pass 2) The point's sting on the UI bus: 'won' | 'lost' | 'game' | 'set' | 'match'.
  sting(kind) {
    const t = this._now();
    if (t < 0) return;
    const b = this.buffers[`sting.${kind}`];
    if (b) this._play(b, t, STING_GAIN[kind] || 0.2, 1, this.ui);
  }

  // (polish pass 2) Easy's floating toss: a soft rising tone from the toss
  // (UI bus: it is right in front of you, no travel time), cut by floatNow()
  // on the frame the ball reaches the window (with the presenter's tick, the
  // haptic and the green: the same frame).
  floatRise() {
    const t = this._now();
    if (t < 0) return;
    this.floatNow();
    const b = this.buffers['chime.rise'];
    if (b) this._rise = this._play(b, t, 0.09, 1, this.ui);
  }

  floatNow() {
    const s = this._rise;
    this._rise = null;
    if (!s || !s._g || !this.ctx) return;
    const t = Math.max(0, this._now());
    const g = s._g;
    g._auto = true;
    g.gain.setTargetAtTime(0, t, 0.006);
    try {
      s.stop(t + 0.04);
    } catch {
      /* ended */
    }
  }

  // (polish pass 2) The menu's sounds, one soft family: 'hover' (the tick),
  // 'select', 'back', 'toggle'. Not spatial, the UI bus.
  menuSound(kind = 'hover') {
    const t = this._now();
    if (t < 0) return;
    const name = kind === 'select' ? 'clickSelect' : kind === 'back' ? 'clickBack' : kind === 'toggle' ? 'clickToggle' : 'click';
    const buf = this.buffers[name];
    if (buf) this._play(buf, t, kind === 'hover' ? 0.1 : kind === 'select' ? 0.22 : 0.18, 1, this.ui);
  }

  // (polish pass 2) A line judge's call ('out' | 'fault'), shouted from the
  // judge's chair at `position` (world; null: the umpire's): the formant
  // shout (synth.js synthShout) through the judges' panner, on the umpire's
  // level; with the umpire's voice off (or no shout synthesised yet) the
  // electronic line-call beep instead. The crowd ducks under it.
  lineCall(word = 'out', position = null) {
    const t = this._now();
    if (t < 0 || this.volume <= 0 || this.mix.voice <= 0) return;
    const w = word === 'fault' ? 'fault' : 'out';
    const buf = this.voiceEnabled ? this._pick(`shout.${w}`) : null;
    if (!buf) {
      const b = this.buffers.beep;
      if (b) this._play(b, t, 0.42, 1, this.umpire);
      this._duck(0, 0.35);
      return;
    }
    const p = position && Number.isFinite(position.x) ? position : UMPIRE_AT;
    setPos(this.judgePan, p.x, Number.isFinite(p.y) ? p.y : SHOUT.headY, p.z);
    const dx = p.x - this._lx;
    const dz = p.z - this._lz;
    const d = Math.sqrt(dx * dx + dz * dz);
    this.judgeSend.gain.value = SHOUT.send * roomSend(d);
    this._play(buf, t + d / SOUND_SPEED, SHOUT.gain * (1 + 0.06 * this._rng.sym()), 1 + 0.03 * this._rng.sym(), this.judge);
    this.stats.shouts++;
    this._duck(d / SOUND_SPEED, 0.45);
  }

  // ---------------------------------------------------------------- voice --

  // Umpire call. Spoken by speechSynthesis when a voice exists (each call
  // cancels any older one still speaking); otherwise a non-speech cue. A line
  // call (Out, Fault, Let) goes at once. A score call waits, at most
  // HOLD_MAX, until the crowd's latest reaction has died down (SETTLE_DB
  // under its peak), as a chair umpire does; the next serve's hush()
  // speaks it at once if it is still waiting. The crowd ducks under the call.
  // (polish pass 2) opts.now: speak at once, the crowd ducking under it (the
  // presenter's score call starts with its caption, before the serve). With
  // the umpire's voice turned off the call is still an event you hear: its
  // non-speech pattern (cue: a chime per kind of call), never silence.
  say(text, opts = null) {
    if (!text || this.volume <= 0 || this.mix.voice <= 0) return;
    const kind = callKind(text);
    if (!this.voiceEnabled) {
      this._dropHeld();
      this.cue(kind, text, 0);
      return;
    }
    this._dropHeld();
    const wait = kind === 'line' || !this.ctx || (opts && opts.now) ? 0 : Math.min(HOLD_MAX, this._crowdSettleAt - this.ctx.currentTime);
    if (wait > 0.08) {
      if (this._offline) return this._sayNow(text, kind, wait); // offline: the cue is scheduled ahead
      const held = { text, kind, timer: null };
      held.timer = setTimeout(() => {
        if (this._held !== held) return;
        this._held = null;
        this._sayNow(text, kind, 0);
      }, wait * 1000);
      this._held = held;
      return;
    }
    this._sayNow(text, kind, 0);
  }

  // Speak a held score call now (the next point is starting).
  flushHeld() {
    const h = this._held;
    if (!h) return;
    this._dropHeld();
    this._sayNow(h.text, h.kind, 0);
  }

  // The call waiting for the crowd, if any (tests, the presenter).
  get heldCall() {
    return this._held ? this._held.text : null;
  }

  _dropHeld() {
    if (!this._held) return;
    clearTimeout(this._held.timer);
    this._held = null;
  }

  _sayNow(text, kind, after) {
    const parts = this._voiceBuf ? clipsFor(text) : null;
    this._stopClips();
    let spoken = !!parts && this._playClips(parts, after);
    if (spoken) {
      this._sayGen++; // (an older spoken call's end is not this one's)
      this.speech.cancel();
      this._duck(after, clipsSeconds(parts)); // (no PA bed under it: it is on the PA itself, and the bed's tail hid its first word)
      return;
    }
    if (after <= 0) {
      try {
        const gen = ++this._sayGen;
        spoken = !!(this.speech.available && this.speech.speak(text, clamp(this.volume * this.mix.voice, 0, 1), () => gen === this._sayGen && this._unduck()));
      } catch {
        spoken = false; // fall through to the cue
      }
    }
    if (!spoken) this.cue(kind, text, after);
    // (closing pass) the PA under every umpire call, spoken or not (a voice that is silent on the
    // device still leaves the call audible as an event); the line judges' calls are not on the PA
    if (kind !== 'line') this.paCue(after);
    this._duck(after, spoken ? speechSeconds(text) : kind === 'line' ? 0.35 : kind === 'score' ? 0.5 : 1.1);
  }

  // The parts of a recorded call, one after the other from `after` s from now; false when sound is off.
  _playClips(ids, after) {
    let t = this._now();
    if (t < 0 || !this.voiceIn) return false;
    t += Math.max(0, after);
    const c = this.ctx;
    const g = c.createGain(); // (one a call: a newer call fades it out)
    g.gain.value = UMPIRE_CLIP.gain;
    g.connect(this.voiceIn);
    this._saying = { gain: g, sources: [], until: t + clipsSeconds(ids) * 1.02 + UMPIRE_CLIP.gap * ids.length };
    const rate = 1 + UMPIRE_CLIP.rate * this._rng.sym();
    for (const id of ids) {
      const [at, len] = CLIPS[id];
      const s = c.createBufferSource();
      s.buffer = this._voiceBuf;
      s.connect(g);
      s.playbackRate.value = rate;
      s.start(t, at, len);
      this._saying.sources.push(s);
      t += len / rate + CLIP_GAP + UMPIRE_CLIP.gap * this._rng();
    }
    this.stats.calls = (this.stats.calls || 0) + 1;
    return true;
  }

  _stopClips() {
    const S = this._saying;
    if (!S) return;
    this._saying = null;
    if (!this.ctx || S.until <= this.ctx.currentTime) return;
    const t = this.ctx.currentTime;
    S.gain.gain.setTargetAtTime(0, t, 0.02);
    for (const s of S.sources) {
      try {
        s.stop(t + 0.1);
      } catch {
        /* over already */
      }
    }
  }

  // The recorded umpire: fetched once, decoded off this thread at its own 24 kHz (17 MB; at the device's rate it would
  // be 35). Fails quietly: the calls are the browser's voice or the chimes then.
  async _loadVoice() {
    if (this._voiceAsked || !this.voiceEnabled) return;
    this._voiceAsked = true;
    try {
      const Off = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      const url = new URL('./umpire.ogg', import.meta.url);
      if (!Off || !/^http/.test(url.protocol)) return;
      const r = await fetch(url);
      if (r.ok) this.setVoiceBuffer(await new Off(1, 1, 24000).decodeAudioData(await r.arrayBuffer()));
    } catch {
      /* no recorded voice */
    }
  }

  setVoiceBuffer(b) {
    this._voiceBuf = b || null;
  }

  // The crowd under the umpire: down 6 dB for the call, back over ~1 s.
  _duck(after, seconds) {
    if (!this.ctx || !this.crowdDuck) return;
    const t = this.ctx.currentTime + Math.max(0, after);
    const g = this.crowdDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(DUCK, t, 0.07);
    g.setTargetAtTime(1, t + seconds, 0.35);
  }

  _unduck() {
    if (!this.ctx || !this.crowdDuck) return;
    const t = this.ctx.currentTime;
    const g = this.crowdDuck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1, t, 0.3);
  }

  // The PA bed (closing pass): a soft pop and the room's tail under a call,
  // a buffer source and a pooled gain on the PA bus (nothing else per call).
  paCue(after = 0) {
    const t0 = this._now();
    if (t0 < 0 || !this.pa) return;
    const b = this.buffers.pa;
    if (b) this._play(b, t0 + Math.max(0, num(after, 0)), PA_BED.gain, 1, this.pa);
  }

  // The non-speech umpire: kind 'line' | 'score' | 'game' | 'set' | 'match'.
  // after: seconds from now.
  cue(kind, text = '', after = 0) {
    const t0 = this._now();
    if (t0 < 0) return;
    const t = t0 + Math.max(0, num(after, 0));
    // (polish pass 2) a pattern per kind of call: a let is the net-cord sensor's quick double note,
    // Out / Fault the line-call beep, a score the mic's click and one soft note, a game a ding-dong,
    // a set a rising third and fifth, the match the arpeggio
    if (kind === 'line') {
      const isLet = /^let\b/i.test(String(text));
      const b = isLet ? this.buffers['chime.let'] || this.buffers.beepShort : this.buffers.beep;
      if (b) this._play(b, t, isLet ? 0.36 : 0.42, 1, this.umpire);
      return;
    }
    const mic = this.buffers.mic;
    if (mic) this._play(mic, t, 0.5, 1, this.umpire);
    const c = this.buffers[`chime.${kind === 'score' ? 'score' : kind}`];
    if (c) this._play(c, t + 0.22, kind === 'score' ? 0.3 : 0.42, 1, this.umpire);
  }

  // ------------------------------------------------------- the synthesis --

  // Run synthesis until done or `budgetMs` spent (Infinity: all of it).
  // essentialOnly: stop once a rally's banks are made, before the first of the
  // others is begun: the worker takes those whole, in order (a later one reads
  // an earlier one's samples), so none may be half made or made here already.
  prepare(budgetMs = Infinity, essentialOnly = false) {
    const t0 = now();
    if (this._worker) this._stopWorker(); // (asked for here and now: made here, as without a worker)
    while (this._job || this._jobs.length) {
      if (!this._job) {
        if (essentialOnly && !this._jobs[0].essential) break;
        const j = this._jobs.shift();
        const m0 = now();
        const r = j.make(makeRng(j.seed), this.pcm);
        this._job = { j, gen: isGen(r) ? r : null, value: isGen(r) ? null : r, ms: now() - m0 };
      }
      const job = this._job;
      const s0 = now();
      if (job.gen) {
        let s = job.gen.next();
        while (!s.done && now() - t0 < budgetMs) s = job.gen.next();
        if (s.done) job.value = s.value;
      }
      job.ms += now() - s0;
      if (!job.gen || job.value) {
        this.pcm[job.j.name] = job.value;
        this.stats.jobMs[job.j.name] = Math.round(job.ms * 10) / 10;
        this._job = null;
        if (this.ctx) this._toBuffer(job.j.name);
      }
      if (now() - t0 >= budgetMs) break;
    }
    const ms = now() - t0;
    this.stats.buildMs += ms;
    this.stats.slices++;
    if (ms > this.stats.sliceMaxMs) this.stats.sliceMaxMs = ms;
    return this.prepared;
  }

  _scheduleIdle() {
    if (this._idle || this.prepared) return;
    const run = () => {
      this._idle = null;
      const budget = this.idleBudget ? Math.min(SLICE_MS, this.idleBudget()) : SLICE_MS;
      if (!(budget > 0)) {
        // not now (a rally): look again in a moment
        this._idle = setTimeout(() => {
          this._idle = null;
          this._scheduleIdle();
        }, 200);
        return;
      }
      try {
        if (this._arrived.length) {
          this._take(); // one bank a slice
          if (this._arrived.length || !this._worker) this._scheduleIdle(); // (else: when the next one arrives)
        } else if (this._worker || (this._worker === null && !this._job && this.essentialsReady && this._startWorker())) {
          return;
        } else if (!this.prepare(budget, this._worker === null)) this._scheduleIdle(); // (null: the worker is still to start)
      } catch {
        this._jobs.length = 0; // give up: the missing sounds stay silent
        this._job = null;
      }
    };
    const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null;
    this._idle = ric ? ric(run, { timeout: 250 }) : setTimeout(run, 16);
  }

  // The rest of the banks in a worker (synthWorker.js): the same jobs from the same seeds, so the same
  // samples. Each arrives as a message and is taken in an idle slice, so its AudioBuffer (a copy) is never
  // made in a rally. Without workers, or if it fails or says nothing for WORKER_WAIT ms, the banks are made
  // here in slices, as before. Returns whether it started.
  _startWorker() {
    this._worker = false;
    if (typeof Worker !== 'function' || this._offline) return false;
    try {
      const w = new Worker(new URL('./synthWorker.js', import.meta.url), { type: 'module' });
      this._worker = w;
      const quit = () => {
        if (this._worker !== w) return;
        this._stopWorker();
        this._scheduleIdle();
      };
      let timer = setTimeout(quit, WORKER_WAIT);
      w.onmessage = (e) => {
        if (this._worker !== w) return;
        clearTimeout(timer);
        this._arrived.push(e.data);
        if (this._arrived.length < this._jobs.length) timer = setTimeout(quit, WORKER_WAIT);
        this._scheduleIdle();
      };
      w.onerror = (e) => {
        if (e && e.preventDefault) e.preventDefault(); // (not the page's error: the banks are made here instead)
        clearTimeout(timer);
        quit();
      };
      w.postMessage({ seed: this._seed, names: this._jobs.map((j) => j.name) });
      return true;
    } catch {
      this._worker = false;
      return false;
    }
  }

  // The worker is done with, or not to be waited for: what has arrived is kept.
  _stopWorker() {
    const w = this._worker;
    this._worker = false;
    if (w) w.terminate();
    while (this._arrived.length) this._take();
  }

  // The oldest bank the worker has made: the head of the list, or it is not used.
  _take() {
    const { name, pcm, ms, settle, rev } = this._arrived.shift();
    if (!this._jobs.length || this._jobs[0].name !== name) return;
    this._jobs.shift();
    if (settle) this._settles[name] = settle;
    if (rev) this._reversed = rev;
    this.pcm[name] = pcm;
    this.stats.jobMs[name] = Math.round(ms * 10) / 10;
    this.stats.fromWorker++;
    if (this.ctx) this._toBuffer(name);
    if (!this._jobs.length) this._worker = false; // (it has closed itself)
  }

  // PCM -> AudioBuffer(s) (a copy; the PCM is dropped).
  _toBuffer(name) {
    const v = this.pcm[name];
    if (!v || !this.ctx) return;
    const t0 = now();
    const make = (chans) => {
      const b = this.ctx.createBuffer(chans.length, chans[0].length, SR);
      for (let c = 0; c < chans.length; c++) {
        if (b.copyToChannel) b.copyToChannel(chans[c], c);
        else b.getChannelData(c).set(chans[c]);
      }
      return b;
    };
    let out;
    if (v instanceof Float32Array) out = make([v]);
    else if (name === 'grains') out = null; // only used by the applause synthesis
    else if (Array.isArray(v[0])) out = v.map((st) => make(st)); // stereo variants (applause, the stands' one-offs, whoops)
    else if (name === 'room' || name === 'murmur' || name === 'applause.big' || name === 'applause.rhythm' || /^vocal\./.test(name)) out = make(v); // one stereo buffer
    else out = v.map((m) => make([m])); // mono variants
    if (name === 'murmur') this.buffers['murmur.rev'] = make(this._reversed || v.map(backwards));
    if (name === 'murmur') this._reversed = null;
    if (out && SETTLES.test(name)) {
      // how long each crowd reaction takes to die down (held score calls)
      const s = this._settles[name] || settlesOf(v, Array.isArray(out)); // (the worker has measured its own)
      delete this._settles[name];
      if (Array.isArray(out)) out.forEach((b, i) => this._settle.set(b, s[i]));
      else this._settle.set(out, s[0]);
    }
    if (name !== 'grains') delete this.pcm[name];
    if (out) this.buffers[name] = out;
    if (name === 'room' && this.convolver) this._setRoom(out);
    if (name === 'murmur' && this._wantAmbient) this._startAmbient(this.ctx.currentTime);
    if (name === GRAINS_LAST) delete this.pcm.grains; // (polish pass 2: the last job that claps)
    this.stats.buffersMs += now() - t0;
  }

  // The stadium's impulse response into the convolver. A ConvolverNode wants
  // the context's own rate (an AudioContext may run at 44.1 kHz: it threw
  // there, and the throw stopped every bank after the room from becoming a
  // buffer: found in an emulated session, round 6 review); so the IR is
  // resampled (linear, once) when the rates differ.
  _setRoom(buf) {
    const rate = this.ctx.sampleRate;
    let b = buf;
    if (rate && buf.sampleRate !== rate) {
      const n = Math.max(1, Math.round((buf.length * rate) / buf.sampleRate));
      b = this.ctx.createBuffer(buf.numberOfChannels, n, rate);
      const k = buf.sampleRate / rate;
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const src = buf.getChannelData(c);
        const dst = b.getChannelData(c);
        for (let i = 0; i < n; i++) {
          const x = i * k;
          const i0 = Math.floor(x);
          const i1 = Math.min(src.length - 1, i0 + 1);
          const u = x - i0;
          dst[i] = (src[Math.min(src.length - 1, i0)] || 0) * (1 - u) + (src[i1] || 0) * u;
        }
      }
    }
    try {
      this.convolver.buffer = b;
    } catch {
      /* no room on this device: the dry sounds still play */
    }
  }

  // ------------------------------------------------------------ internals --

  // Current context time, or -1 when sound can't play right now. (A
  // suspended realtime context would queue sounds and blurt them all out on
  // resume, so those are dropped instead.)
  _now() {
    const c = this.ctx;
    if (!c) return -1;
    if (!this._offline && c.state !== 'running') return -1;
    return c.currentTime + 0.002;
  }

  _init() {
    const Ctx = audioContextClass();
    const c = this._external || (Ctx ? new Ctx({ latencyHint: 'interactive' }) : null);
    if (!c) return;
    this.ctx = c;

    // master: volume -> limiter -> ceiling
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05; // (a hit lets the crowd back at once)
    // Chromium's compressor adds automatic makeup gain ((1/out@0dBFS)^0.6,
    // +1.7 dB for these settings); take it back out so small signals pass at unity
    const makeup = c.createGain();
    makeup.gain.value = Math.pow(10, -1.71 / 20);
    const ceiling = c.createWaveShaper();
    ceiling.curve = ceilingCurve();
    ceiling.oversample = 'none';
    this.master.connect(limiter).connect(makeup).connect(ceiling).connect(c.destination);
    this.limiter = limiter;

    this.sfx = c.createGain();
    this.sfx.gain.value = LEVEL.sfx * this.mix.sfx;
    this.sfx.connect(this.master);
    this.roomIn = c.createGain();
    this.roomIn.gain.value = LEVEL.room;
    this.convolver = c.createConvolver();
    this.convolver.normalize = false;
    this.roomIn.connect(this.convolver).connect(this.master);
    // the effects' sends to the room follow the effects level
    this.sfxRoom = c.createGain();
    this.sfxRoom.gain.value = this.mix.sfx;
    this.sfxRoom.connect(this.roomIn);

    // HRTF where the browser has it (Chromium: one 256-point FFT convolution
    // per 128-frame block and panner, cheap), equalised back to flat
    this.hrtfActive = false;
    if (this.hrtf) {
      try {
        const probe = c.createPanner();
        probe.panningModel = 'HRTF';
        this.hrtfActive = probe.panningModel === 'HRTF';
      } catch {
        this.hrtfActive = false;
      }
    }
    const hrtfEq = (into) => {
      const lo = c.createBiquadFilter();
      lo.type = 'lowshelf';
      lo.frequency.value = HRTF_EQ.lowHz;
      lo.gain.value = HRTF_EQ.lowDb;
      const hi = c.createBiquadFilter();
      hi.type = 'highshelf';
      hi.frequency.value = HRTF_EQ.highHz;
      hi.gain.value = HRTF_EQ.highDb;
      lo.connect(hi).connect(into);
      return lo;
    };

    // crowd: reactions -> crowd (level) -> duck (under the umpire) -> four
    // stand sections around the listener (HRTF: ahead and behind stay
    // apart, so the crowd is as wide whichever way you face), and a little room
    this.crowdBus = c.createGain();
    this.crowdBus.gain.value = LEVEL.crowd * this.mix.crowd;
    this.crowdDuck = c.createGain();
    // (polish pass 2) the menu's fade of the whole crowd, before the umpire's duck
    this.crowdMenu = c.createGain();
    this.crowdBus.connect(this.crowdMenu).connect(this.crowdDuck);
    const cs = c.createGain();
    cs.gain.value = LEVEL.crowdSend;
    this.crowdDuck.connect(cs).connect(this.roomIn);
    this.sections = null;
    this.crowdSwap = this.crowdBus;
    if (c.createChannelSplitter && c.createChannelMerger) {
      const split = c.createChannelSplitter(2);
      this.crowdDuck.connect(split);
      const sec = [];
      // (round 9: equal-power, not HRTF: four HRTF convolutions running all the time for a
      // bed that is mostly left / right; the HRTF EQ had made the two the same level on average)
      const secOut = this.master;
      for (let i = 0; i < 4; i++) {
        const p = c.createPanner();
        p.panningModel = 'equalpower';
        p.distanceModel = 'linear';
        p.refDistance = 1;
        p.maxDistance = 10000;
        p.rolloffFactor = 0; // direction only: a stand is as loud wherever you stand
        p.connect(secOut);
        sec.push(p);
      }
      // left -> left stand, right -> right stand; both, later, -> far and near stands
      const late = c.createDelay(1);
      late.delayTime.value = CROWD_LAG;
      const splitLate = c.createChannelSplitter(2);
      this.crowdDuck.connect(late).connect(splitLate);
      // (round 9 final) each stand: its feed -> lowpass -> shade gain -> panner (STAND_SHADE, _shadeStands)
      this.standShade = [];
      const feed = (sp, out, p) => {
        const g = c.createGain();
        g.gain.value = SECTION_GAIN;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = STAND_SHADE.openHz;
        lp.Q.value = 0.5;
        const sh = c.createGain();
        sh.gain.value = 1;
        sp.connect(g, out);
        g.connect(lp).connect(sh).connect(p);
        this.standShade.push({ lp, gain: sh, panner: p });
      };
      feed(split, 0, sec[0]);
      feed(split, 1, sec[1]);
      feed(splitLate, 0, sec[2]);
      feed(splitLate, 1, sec[3]);
      this.sections = sec;
      // (polish pass 3) once now, facing the net: its first call makes the browser's
      // automation timelines (4-6 ms profiled), which otherwise fell in the first rally
      this._shadeStands(0, -1);
      this._shadeAt = -1;
      this.stats.shadeUpdates = 0;
      // the mirror input: a reaction (or murmur layer) led by the other stand
      const sw = c.createChannelSplitter(2);
      const mg = c.createChannelMerger(2);
      sw.connect(mg, 0, 1);
      sw.connect(mg, 1, 0);
      mg.connect(this.crowdBus);
      this.crowdSwap = sw;
    } else this.crowdDuck.connect(this.master);
    this.ambientDuck = c.createGain();
    this.ambientDuck.connect(this.crowdBus);
    this.ambientSwap = c.createGain();
    this.ambientSwap.connect(this.crowdSwap);

    // umpire: from the chair, and the room
    this.umpire = c.createGain();
    this.umpire.gain.value = LEVEL.umpire * this.mix.voice;
    const chair = c.createPanner();
    chair.panningModel = 'equalpower';
    chair.distanceModel = 'linear';
    chair.rolloffFactor = 0; // the PA carries it: level as set, direction from the chair
    setPos(chair, UMPIRE_AT.x, UMPIRE_AT.y, UMPIRE_AT.z);
    this.umpire.connect(chair).connect(this.master);
    this.chair = chair;
    const us = c.createGain();
    us.gain.value = LEVEL.umpireSend;
    this.umpire.connect(us).connect(this.roomIn);
    // (9 of 10 pass) the recorded calls: over their own band nothing (24 kHz clips), and the slaps off the stands, dulled by the air
    this.voiceIn = c.createBiquadFilter();
    this.voiceIn.type = 'lowpass';
    this.voiceIn.frequency.value = 11000;
    this.voiceIn.connect(this.umpire);
    if (c.createDelay) {
      const air = c.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = UMPIRE_CLIP.slapHz;
      this.voiceIn.connect(air);
      for (const [at, share] of UMPIRE_CLIP.slaps) {
        const slap = c.createDelay(0.3);
        slap.delayTime.value = at;
        const sg = c.createGain();
        sg.gain.value = share;
        air.connect(slap).connect(sg).connect(this.umpire);
      }
    }
    // (closing pass) the PA bed: from the roof's speakers, and mostly the room (built once)
    this.pa = c.createGain();
    this.pa.gain.value = LEVEL.pa * this.mix.voice;
    const paPan = c.createPanner();
    paPan.panningModel = 'equalpower';
    paPan.distanceModel = 'linear';
    paPan.rolloffFactor = 0;
    setPos(paPan, PA_AT.x, PA_AT.y, PA_AT.z);
    this.pa.connect(paPan).connect(this.master);
    const ps = c.createGain();
    ps.gain.value = LEVEL.paSend;
    this.pa.connect(ps).connect(this.roomIn);
    // (polish pass 2) the line judges: their shouts from the judge's chair (placed per call), on the umpire's
    // level, an equal-power panner with distance (never an HRTF voice), a little dulled by the air, and the room
    this.judge = c.createGain();
    this.judge.gain.value = LEVEL.umpire * this.mix.voice;
    const jAir = c.createBiquadFilter();
    jAir.type = 'lowpass';
    jAir.frequency.value = 9000;
    jAir.Q.value = 0.5;
    const jp = c.createPanner();
    jp.panningModel = 'equalpower';
    jp.distanceModel = 'inverse';
    jp.refDistance = REF_DISTANCE;
    jp.rolloffFactor = ROLLOFF;
    jp.maxDistance = 80;
    setPos(jp, UMPIRE_AT.x, UMPIRE_AT.y, UMPIRE_AT.z);
    this.judge.connect(jAir).connect(jp).connect(this.master);
    this.judgePan = jp;
    const js = c.createGain();
    js.gain.value = LEVEL.umpireSend;
    this.judge.connect(js).connect(this.roomIn);
    this.judgeSend = js; // (its level by the judge's distance, each call)
    this.ui = c.createGain();
    this.ui.gain.value = LEVEL.ui;
    this.ui.connect(this.master);

    // spatial voice pool: air (lowpass) -> panner -> sfx, and a room send. The first
    // HRTF_VOICES are the ball's (HRTF -> HRTF EQ), the rest the steps' (equal-power)
    const spatialOut = this.hrtfActive ? hrtfEq(this.sfx) : this.sfx;
    this.hrtfEq = this.hrtfActive ? spatialOut : null;
    this.voices = [];
    for (let i = 0; i <= VOICES; i++) { // (the last: your own contact's, OWN_VOICE; never in the pool's search)
      const hrtf = this.hrtfActive && i < HRTF_VOICES;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 19000;
      f.Q.value = 0.5;
      const p = c.createPanner();
      p.panningModel = hrtf ? 'HRTF' : 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = REF_DISTANCE;
      p.rolloffFactor = ROLLOFF;
      p.maxDistance = 80;
      const s = c.createGain();
      s.gain.value = roomSend(0);
      f.connect(p).connect(hrtf ? spatialOut : this.sfx);
      f.connect(s).connect(this.sfxRoom);
      // (round 9 final) amp: the voice's own level, ramped out when a contact takes it busy
      const amp = c.createGain();
      amp.gain.value = i === VOICES ? OWN_VOICE.gain : 1;
      amp.connect(f);
      // x, y, z: where it last played (the next event takes the free voice
      // nearest its position, so an HRTF panner barely has to cross-fade);
      // contact: it is playing a contact or a bounce; at: when it was taken; srcs: its sources
      const v = { input: amp, amp, filter: f, panner: p, send: s, busy: -1, x: 0, y: 1, z: 12, hrtf, contact: false, at: -1, srcs: [] };
      amp._voice = v;
      this.voices.push(v);
    }
    // non-spatial one-shots
    const df = c.createGain();
    const ds = c.createGain();
    ds.gain.value = roomSend(1);
    df.connect(this.sfx);
    df.connect(ds).connect(this.sfxRoom);
    this.dry = df;
    this.setListener({ x: this._lx, y: this._ly, z: this._lz }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });

    // whatever is already synthesised becomes buffers now; the rest as it lands
    // (one bank that fails is that bank only)
    for (const name of Object.keys(this.pcm)) {
      try {
        this._toBuffer(name);
      } catch {
        /* that bank stays silent */
      }
    }
    if (this._offline || !this._jobs.length) this.prepare(Infinity);
    else this._scheduleIdle();
  }

  // A buffer of a bank, avoiding the variant played last.
  _pick(name) {
    const b = this.buffers[name];
    if (!b) {
      this.stats.missing++;
      if (ESSENTIAL.test(name)) this.stats.missingEssential++;
      this.stats.missingLast = name;
      return null;
    }
    if (!Array.isArray(b)) return b;
    if (b.length === 1) return b[0];
    let i = this._rng.int(b.length - 1);
    const last = this._lastPick[name];
    if (last !== undefined && i >= last) i++;
    this._lastPick[name] = i;
    return b[i];
  }

  // One buffer source through its own gain into `out`.
  _play(buf, t, gain, rate, out) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    let g = this._gains.pop();
    if (!g) {
      g = c.createGain();
      this.stats.gainsMade++;
    }
    if (g._auto) {
      // (polish pass 2) a pooled gain that was faded (floatNow): its automation goes before reuse
      if (g.gain.cancelScheduledValues) g.gain.cancelScheduledValues(0);
      g._auto = false;
    }
    g.gain.value = gain;
    src.connect(g).connect(out);
    src.start(t);
    const vo = out && out._voice; // (round 9 final) a pooled voice's sources: a steal cuts them
    if (vo) vo.srcs.push(src);
    src._g = g;
    src._pool = this._gains;
    src._stats = this.stats;
    src.onended = releaseSource;
    this.stats.nodes += 2;
    this.stats.playing++;
    return src;
  }

  // Input node for a one-shot at `position` (null -> not spatial). Takes the
  // free pooled voice that last played nearest `position` (else the one
  // freed soonest), places it, and sets this._delay to the sound's travel
  // time (less what the HRTF panner already delays it).
  // (round 9) step: a footfall's voice, from the equal-power half of the pool;
  // the ball's sounds take the HRTF half, so they always have an HRTF voice and
  // never more than HRTF_VOICES HRTF panners exist. (Round 9 final: the cue
  // tick and the drill's chime are steps' too.) contact: a hit or a bounce:
  // with every ball voice busy it takes the oldest not playing a contact (else
  // the oldest), cutting its sounds with a STEAL_RAMP ramp (_steal).
  _voice(position, step = false, contact = false) {
    this._delay = 0;
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return this.dry;
    const px = position.x, py = position.y, pz = position.z;
    const now = this.ctx.currentTime;
    const V = this.voices;
    let best = -1;
    let bestD = Infinity;
    const i0 = step ? HRTF_VOICES : 0;
    const i1 = step ? VOICES : HRTF_VOICES;
    let soonest = i0;
    for (let i = i0; i < i1; i++) {
      const w = V[i];
      if (w.busy > now) {
        if (w.busy < V[soonest].busy || V[soonest].busy <= now) soonest = i;
        continue;
      }
      const ex = w.x - px, ey = w.y - py, ez = w.z - pz;
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
    let pick = best >= 0 ? best : soonest;
    let stolen = false;
    if (best < 0 && contact && !step) {
      // (round 9 final) every ball voice busy: the oldest not playing a contact, else the oldest
      let old = -1;
      let oldC = -1;
      for (let i = i0; i < i1; i++) {
        const w = V[i];
        if (!w.contact && (old < 0 || w.at < V[old].at)) old = i;
        if (oldC < 0 || w.at < V[oldC].at) oldC = i;
      }
      pick = old >= 0 ? old : oldC;
      stolen = true;
    }
    const v = V[pick];
    this._voiceIdx = pick;
    if (stolen) this._steal(v, now);
    else if (v.busy <= now) v.srcs.length = 0; // (free: its sounds are past)
    v.contact = contact;
    v.at = now;
    setPos(v.panner, px, py, pz);
    v.x = px;
    v.y = py;
    v.z = pz;
    const dx = px - this._lx, dy = py - this._ly, dz = pz - this._lz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    v.filter.frequency.value = airCutoff(d);
    v.send.gain.value = LEVEL.sfxRoom * roomSend(d);
    // the HRTF panner is already 6 ms late: that much of the travel time is spent
    this._delay = Math.max(0, d / SOUND_SPEED - (v.hrtf ? HRTF_LATENCY : 0));
    if (stolen) this._delay = Math.max(this._delay, STEAL_RAMP); // (the new sound starts once the old ones are out)
    v.busy = now + this._delay + VOICE_BUSY;
    return v.input;
  }

  // (feel pass) Your own contact's voice (OWN_VOICE): placed at `position`, heard at once (within reach: 2 ms of
  // travel is left out, as the HRTF path's latency covered it before). Nothing is built here.
  _ownVoice(position) {
    this._delay = 0;
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return this.dry;
    const v = this.voices[VOICES];
    const now = this.ctx.currentTime;
    if (v.busy <= now) v.srcs.length = 0;
    v.contact = true;
    v.at = now;
    v.x = position.x;
    v.y = position.y;
    v.z = position.z;
    setPos(v.panner, v.x, v.y, v.z);
    const dx = v.x - this._lx, dy = v.y - this._ly, dz = v.z - this._lz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    v.filter.frequency.value = airCutoff(d);
    v.send.gain.value = LEVEL.sfxRoom * roomSend(d);
    v.busy = now + VOICE_BUSY;
    this._voiceIdx = VOICES;
    return v.input;
  }

  // (round 9 final) A busy voice taken: its sounds ramp out over STEAL_RAMP and stop; the voice is open again after.
  _steal(v, now) {
    const g = v.amp.gain;
    if (g.cancelScheduledValues) g.cancelScheduledValues(now);
    g.setValueAtTime(1, now);
    g.linearRampToValueAtTime(0, now + STEAL_RAMP);
    g.setValueAtTime(1, now + STEAL_RAMP + 0.001);
    for (let i = 0; i < v.srcs.length; i++) {
      try {
        v.srcs[i].stop(now + STEAL_RAMP);
      } catch {
        /* already stopped */
      }
    }
    v.srcs.length = 0;
    this.stats.steals++;
  }

  // The murmur bed: two layers of the 8 s loop, one played backwards (its
  // syllables are symmetric, so it sounds the same) and mirrored, at rates
  // 4 % apart from random points, so the bed never repeats as one loop. The
  // two are uncorrelated and each at 1 / sqrt(2): an equal-power mix.
  // (round 9) Never more than these two bed sources: 'stop' fades them out
  // and leaves them looping silently, and 'ambient' fades the same two back
  // in (before, a stop and a start within 2.5 s had four beds playing).
  _startAmbient(t) {
    this._wantAmbient = true;
    const a = this._ambient;
    if (a) {
      if (a.off) {
        a.off = false;
        for (const l of a.layers) {
          l.g.gain.cancelScheduledValues(t);
          l.g.gain.setTargetAtTime(l.level, t, 0.6);
        }
      }
      return;
    }
    const buf = this.buffers.murmur;
    const rev = this.buffers['murmur.rev'];
    if (!buf) return;
    const level = LEVEL.murmur * (rev ? Math.SQRT1_2 : 1);
    const layer = (b, rate, into) => {
      const src = this.ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      src.playbackRate.value = rate;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 2);
      src.connect(g).connect(into);
      src.start(t, this._rng() * b.duration);
      return { src, g, level };
    };
    const layers = [layer(buf, 0.98, this.ambientDuck)];
    if (rev) layers.push(layer(rev, 1.02, this.ambientSwap));
    this._ambient = { layers, off: false };
  }

  _stopAmbient(t) {
    this._wantAmbient = false;
    const a = this._ambient;
    if (!a || a.off) return;
    a.off = true;
    for (const l of a.layers) {
      l.g.gain.cancelScheduledValues(t);
      l.g.gain.setTargetAtTime(0, t, 0.4);
    }
  }

  // The bed's sources now (tests: never more than two).
  get ambientSources() {
    return this._ambient ? this._ambient.layers.length : 0;
  }
}

// Soft ceiling for the WaveShaper: unity up to 0.5 (-6 dBFS), then a tanh
// knee toward 0.78 (-2.2 dBFS: between the samples a peak goes ~0.8 dB higher) that it never reaches;
// input beyond +-1 is held at the curve's ends, so the output cannot clip.
export function ceilingCurve(n = 4096) {
  const curve = new Float32Array(n);
  const k = 0.5;
  const top = 0.78;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= k ? a : k + (top - k) * Math.tanh((a - k) / (top - k));
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}

export { runSync };
