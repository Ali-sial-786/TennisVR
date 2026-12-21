// Footsteps (round 8): which sound a player's footfall makes, and how loud.
// The bodies' stepper reports each foot that lands, a split step's landing
// and a clay slide's start (PlayerBody.onStep); the presenter asks
// footstepSound() what to play and hands it to Audio.step(). You, in first
// person, have no body to step: your rig's moves give a soft step when one
// starts or stops and when a blink sets you down (humanStepSound()).
//
// Per surface:
//   hard   a rubber-soled footfall; a shoe squeak on a hard stop (the body
//          braking at SQUEAK.decel m/s^2 or more as the foot lands) or on a
//          split step's landing, at most one squeak per SQUEAK.gap s per player
//   clay   a gritty footfall; the slide sound when a slide starts, by its
//          entry speed (the ball's skid uses the same buffer, much louder)
//   grass  a soft thud
// Levels (linear gains into a pooled spatial voice, like the ball's: the
// distance, air absorption and travel time apply). For reference a 5 m/s
// court bounce is bounceGain(5) = 0.35 and a 20 m/s groundstroke
// hitGain(20) = 0.41; under that bounce (and 1.4 dB more under that hit):
//   footfall        LEVEL.step x (0.6 .. 1 with the speed)    0.045 .. 0.075  -13.4 .. -17.8 dB
//   squeak          LEVEL.squeak x (0.7 .. 1 with the braking)  0.042 .. 0.06  -15.3 .. -18.4 dB
//   clay slide      LEVEL.slide x (0.4 .. 1 with entry speed)   0.04 .. 0.1    -10.9 .. -18.8 dB
//   grass thud      LEVEL.grass x (0.6 .. 1)                  0.04 .. 0.066   -14.5 .. -18.8 dB
//   your own steps  LEVEL.you                                 0.03            -21.3 dB (from under you)
// so footsteps sit clearly under every ball sound at the same distance
// (the opponent's footfall 24 m away arrives as quietly, relative to their
// racket, as a real one does).
// Pure: no WebAudio, no THREE.

export const SQUEAK = Object.freeze({ decel: 6, gap: 0.35 });
export const LEVEL = Object.freeze({ step: 0.075, squeak: 0.06, slide: 0.1, grass: 0.066, you: 0.03 });
// a footfall slower than this (m/s) is a shuffle in place: one in STILL_EVERY is heard
const STILL = 0.4;

// Per-player state (one each for the far player, the near AI body and you).
export function footstepState() {
  return { lastSqueak: -10, lastStep: -10, still: 0, moving: false, lastY: NaN, lastX: NaN, lastZ: NaN };
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// What a body's footfall plays: writes { kind: 'step' | 'squeak' | 'slide',
// surface, gain } into `out` and returns it, or null for nothing. e: the
// body's step event (PlayerBody.stepEvent), time: s (any clock that only goes
// forward), st: that player's footstepState().
export function footstepSound(st, e, surface, time, out) {
  const s = surface === 'clay' || surface === 'grass' ? surface : 'hard';
  out.surface = s;
  if (e.kind === 'slide') {
    if (s !== 'clay') return null;
    out.kind = 'slide';
    out.gain = LEVEL.slide * (0.4 + 0.6 * clamp01((e.speed - 2) / 4));
    st.lastStep = time;
    return out;
  }
  const split = e.kind === 'split';
  if (s === 'hard' && (split || e.decel >= SQUEAK.decel) && time - st.lastSqueak >= SQUEAK.gap) {
    st.lastSqueak = time;
    st.lastStep = time;
    out.kind = 'squeak';
    out.gain = LEVEL.squeak * (split ? 0.75 : 0.7 + 0.3 * clamp01((e.decel - SQUEAK.decel) / 6));
    return out;
  }
  // a shuffle in place (settling the feet between points): mostly silent
  if (!split && e.speed < STILL) {
    st.still++;
    if (st.still % 3 !== 1) return null;
  } else st.still = 0;
  if (time - st.lastStep < 0.09) return null; // (both feet of a hop, or a scuff: one sound)
  st.lastStep = time;
  out.kind = 'step';
  const k = 0.6 + 0.4 * clamp01(e.speed / 5);
  out.gain = (s === 'grass' ? LEVEL.grass : LEVEL.step) * (split ? 0.8 : k);
  return out;
}

// Your own (first person): the rig's horizontal speed (m/s, the stick or
// Auto-move's glide, not your own steps in the room), whether a blink or a
// spawn set you down this frame, whether you are swinging. A soft step when
// a move starts (over MOVE.start m/s) or stops (under MOVE.stop), and when a
// blink lands; never while you swing. Returns `out` ({ kind: 'soft', gain })
// or null.
export const MOVE = Object.freeze({ start: 0.8, stop: 0.3, gap: 0.3 });
export function humanStepSound(st, speed, landed, swinging, surface, time, out) {
  let fire = false;
  if (!st.moving && speed > MOVE.start) {
    st.moving = true;
    fire = true;
  } else if (st.moving && speed < MOVE.stop) {
    st.moving = false;
    fire = true;
  }
  if (landed) fire = true;
  if (!fire || swinging || time - st.lastStep < MOVE.gap) return null;
  st.lastStep = time;
  out.kind = 'soft';
  out.surface = surface === 'clay' || surface === 'grass' ? surface : 'hard';
  out.gain = LEVEL.you;
  return out;
}
