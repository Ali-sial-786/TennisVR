# Audio: design and measurements

All sound is still synthesised in code: no sample files, no network. This
report covers the rebuild that followed the audit (racket and bounce sounds,
crowd, room, headroom, umpire voice, naming).

## Files

| File | What it does |
|---|---|
| `src/audio/synth.js` | Pure DSP. It returns Float32Array PCM at 48 kHz from a seeded random source, so the same seed gives the same samples. It never touches WebAudio. The long jobs are generators that yield every few ms of work. |
| `src/audio/audio.js` | `GameAudio`: the job list, idle-time synthesis, the WebAudio graph, and the event methods the presenter calls. |
| `src/audio/speech.js` | `UmpireVoice` (speechSynthesis: voice choice, priming, cancelling, an end callback) and `callKind()`, which tells line calls from score calls. |
| `src/audio/crowdCues.js` | `pointReaction()`: the crowd's "ooh" at a near miss or a huge ace and "aww" when a long rally ends on an error (round 3). |
| `test/audio.test.js`, `test/naming.test.js` | Headless tests: determinism, clean buffers, levels by event, node counts, the master chain, voice choice, the fallback cues, and the wording. |

## Round 3: sound in the world, calls, crowd, mix

### Audit (before this round)
Rendered offline through `GameAudio` in headless Chromium (OfflineAudioContext,
48 kHz, volume 1, 0.3 s pre-roll trimmed), listener at the near baseline.
The same scene was rendered with the head turned, and sources were mirrored
front / back. Harness: `render.cjs` and `analyse.py` in the scratch folder
`r3audio/`.

| Check | Before | What real tennis / VR needs |
|---|---|---|
| Crowd with the head facing the far end, turned 90° right, turned round | Bit-identical renders. A signal on the left stand stayed in the left ear at every yaw. | The stands stay put in the world when you turn. |
| Umpire cue facing ahead vs turned right | Identical: head-locked, centre | Comes from the chair. |
| Hit 4 m front-left vs 4 m back-left | Identical: equal-power has no front/back cue | HRTF: behind is duller. |
| Opponent's hit 24 m away | Onset as for your own hit (0 ms added) | Sound arrives ~70 ms after the contact is seen. |
| Murmur bed, 20 s | Self-similarity 1.000 at an 8.0 s lag: one exact loop | No obvious loop. |
| Polite applause twice | One buffer. Clap-pattern correlation (5 ms log envelope minus its 200 ms swell, best of ±7 % stretch) 0.84 | Different every time. |
| Applause under a score call | +0.4 dB (the cue just adds on top) | Crowd ducks under the umpire. |
| Score call timing | A fixed 1.0 s after the point, over the applause peak | A chair umpire waits for the crowd to settle. |
| Volley, opponent effort | Same as a groundstroke; no breath | A drier block; a breath on big shots. |
| Mix controls | Master volume and a voice on/off | Effects, crowd and voice levels. |

Two Chromium measurements drove the design (`col_*` renders, 12 azimuths at 6 m):
- The HRTF panner is about **6.0–6.3 ms late** at every azimuth.
- Against equal-power it tilts the sound: about **+4 dB at 125–500 Hz** and
  **−3 dB at 8–16 kHz** on average. With it, a hard bounce lost 5 dB above 4 kHz.

### What changed

**Spatial sound (`audio.js`).**
- The 12 pooled ball voices use **HRTF** panners (`hrtf: false` falls back to
  equal-power).
- Their output passes through a fixed EQ that undoes the HRTF's average tilt:
  a low shelf at 420 Hz, −4 dB, and a high shelf at 5.5 kHz, +3.5 dB. The
  direction cues stay; the average colour is flat.
- A voice is chosen as the free voice that last played nearest the new
  position, so the HRTF's 43 ms kernel cross-fade happens between nearby
  directions. The opponent keeps "their" voice, and so do you.
- Every positioned sound starts after its **travel time** (d / 343 m/s), less
  the 6 ms the HRTF panner already adds:
  - the opponent's hit: 70 ms;
  - a bounce at the net: 35 ms;
  - your racket: nothing added. Its 2 ms is covered by the HRTF's 6 ms,
    which is unavoidable with HRTF.
- **The crowd is four stand sections**: HRTF panners with no distance loss.
  - The side stands stay level with you and the end stands in line with you
    as you move. They are updated in `setListener`.
  - The left and right channels of each crowd buffer feed the left and right
    stands. The same channels, 0.21 s later, feed the far and near stands.
  - That gives four independent signals, so the crowd stays wide at every head
    yaw. Feeding two signals to four stands left one yaw nearly mono (ear
    correlation 0.95).
  - The end stands join a reaction a beat after the sides.
- **The umpire's cues** come from the chair, (−7.35, 2.95, 0), through an
  equal-power panner with no distance loss: the PA carries it.
  - speechSynthesis is mixed by the OS and cannot be placed. The spoken voice
    is still centred.
- **Reaction variety:**
  - Half of the reactions play mirrored, through an L/R-swapped input, so the
    other stand leads.
  - The polite applause now has two variants.
  - The murmur bed is two layers of the 8 s loop. One is played backwards and
    mirrored (its syllables are symmetric, so it sounds the same), at rates
    0.98 and 1.02 from random offsets.

**Calls (`audio.js`, `speech.js`).**
- A line call (Out, Fault, Let) goes at once.
- A score call waits until the crowd's latest reaction has fallen 9 dB under
  its peak:
  - The settle time is measured per buffer when it is built.
  - It waits at most `HOLD_MAX` = 1.3 s, so the call comes at most 2.3 s after
    the point, inside the 2.6 s change-over.
  - The next serve's `hush()` speaks a waiting call at once.
  - A line call drops a stale waiting call.
- Every call **ducks the crowd 6 dB** (time constant 70 ms).
  - With speech, the duck lifts when the utterance's `onend` fires.
    `UmpireVoice.speak(text, volume, onEnd)` ignores the end of a call that a
    newer one cancelled.
  - Otherwise it lifts after an estimate of 0.3 + 0.062 s per character.
- The wording and the naming scheme are unchanged ("Fifteen–love", "Deuce",
  "Advantage, Moretti", "Game, Moretti", "Game, set and match to you").

**Crowd reactions (`crowdCues.js`, wired in `presenter.js` on 'decision').**
On top of the game's applause, which already scales with rally length, the
shot and the moment:
- "ooh" for a ball out by ≤ 12 cm. The closer, the louder (level 0.5–0.9).
- A quieter "ooh" for a first serve out by ≤ 5 cm.
- "ooh" at an ace of 195 km/h or more.
- "aww" (the groan) when a rally of 9 or more shots ends in the net or out.
- Vowel reactions now scale with their level.

**Shots (`audio.js`, `synth.js`).**
- **Volleys:** a hit with no bounce since the last one, or a stroke named
  `*Volley`, plays 3.5 % lower and never gets the topspin / slice brush.
- **The opponent's breath:** `synthExhale` is an unvoiced "hhuh". There is
  no voice source, so it cannot be a grunt.
  - Aspiration noise through a whispered vowel's three formants, relaxing
    over 0.2–0.32 s, plus mouth hiss.
  - A 24 dB/octave high-pass at 300 Hz.
  - 5 variants.
  - It plays for CPU players only (never you):
    - on 85 % of serves;
    - on up to 60 % of groundstrokes, for those above 27 m/s;
    - never on a frame hit.
  - It starts with the delayed contact.
  - Level: 15 dB under the hit's 50 ms RMS from the far baseline (−47 against
    −32 dBFS), centroid 770 Hz there.
  - Off with the *Opponent breathing* setting.

**Mix (`settings.js`, `pauseMenu.js`, `index.html`, `main.js`).**
- New settings, 0–100 %, default 100 %:
  - `sfxVolume` (*Ball & racket*);
  - `crowdVolume` (*Crowd*);
  - `voiceVolume` (*Umpire*: the cue bus and the TTS utterance volume).
- And `effort` (*Opponent breathing*, default on).
- Each level is a bus gain. The effects' room sends follow the effects level.
- In VR: *Sound & display › Sound mix* (4 rows + Back; Back returns to *Sound
  & display*).
- On the landing page: under *Sound & looks*.
- The master chain (limiter and ceiling) is unchanged.

### Measurements, before → after (volume 1)

| Check | Before | After |
|---|---|---|
| Left-stand-only signal, ear level difference L − R, facing N / NE / E / S / W | stuck in the left ear (R silent) | +3.9 / +8.6 / +4.0 / −3.0 / −2.7 dB: follows the head |
| Full applause, ear correlation over 6 yaws | 0.71 at every yaw (head-locked) | 0.44–0.81 |
| Applause loudness facing N / E / S | −20.6 LUFS (identical) | −20.5 / −20.6 / −20.5 (level kept) |
| Umpire cue, L − R facing N / facing E | +0.6 / +0.6 dB | +2.9 / +4.4 dB (chair front-left, then behind-left) |
| Hit 4 m left, front vs back: energy > 4 kHz | −7.7 / −7.7 dB | −8.0 / −8.9 dB, and the far ear −14 / −15 dB (head shadow) |
| Own sweet hit 35 m/s: centroid, > 4 kHz | 3227 Hz, −5.8 dB | 3109 Hz, −5.6 dB (the EQ restores it); interaural 6 dB above 4 kHz |
| Onset after the event: own hit / bounce at 6 m / opponent at 24 m | 6.1 / 6.2 / 6.2 ms | 12.2 / 24.4 / 76.9 ms (the HRTF's 6 ms, plus travel 18 / 70 ms) |
| Murmur self-similarity (best lag) | 1.000 at 8.00 s | 0.547 at 8.16 s |
| Polite applause twice: clap-pattern correlation | 0.84 | 0.23 |
| Good applause ×4: worst pair | 0.90 | 0.68 |
| Applause in the 0.6 s under a score call | +0.4 dB | −4.2 dB (ducked) |
| Whole point (murmur, hush, rally, applause, call): integrated / max momentary / true peak | −21.7 LUFS / −17.9 / −5.6 dBTP | −21.8 / −18.4 / −4.9 |
| Worst case (58 m/s serve, set/match applause, chime, gasp) true peak | −4.1 dBTP | −3.9 dBTP |
| Stress (six full serves, two applauses, post, chime) true peak | −2.9 dBTP | −2.9 dBTP |

The loudness target was not changed. A whole point sits at −21.8 LUFS at volume
1, and at −23.7 at the default 0.8. That is the console reference (about −23
to −24), with ≥ 2.9 dB of true-peak headroom in the worst pile-up. A rally on
its own measures −34 LUFS integrated, but that is gaps between transients:
the hits peak at −5 to −7 dBFS. Raising it further would mean limiting the
hits, which is what makes them read as hits.

### Cost
- **Static graph:** 51 → 73 nodes.
  - 4 stand panners;
  - 6 gains, 3 splitters, 1 merger and 1 delay for the stands;
  - 2 × 2 EQ shelves;
  - the chair panner;
  - a duck and an effects room send;
  - one probe panner that is never connected.
  Nothing is added per frame.
- **Per event:** still 2 nodes per sound (a breath adds one sound). There is
  no closure per event: one shared `onended` handler releases the gain.
- **Main thread**, live AudioContext in headless Chromium (100 µs timer):
  - hit + bounce: median 0.1 ms before and after. The p99 / max are GC noise
    in both (0.4–2.7 / 3–8 ms, run to run).
  - `setListener`: ~18 → ~27 µs (the four stand positions).
- **The audio thread:** 16 HRTF panners. Chromium does one 256-point FFT
  convolution per ear per 128-frame block for each, and silent voices skip
  processing. This is not measured on a Quest.
- **Buffers:** 18.2 → 22.8 MB as float32 (the reversed murmur 3 MB, a second
  polite applause, the breath). Two jobs were added to idle-time synthesis:
  the breath bank, 19 ms, and the second polite applause, about 12 ms.
- **Live app check:** the context runs, 16 HRTF panners and the chair are in
  use, the listener follows the camera, and there are no audio console errors.

### Still to hear on a headset
- The HRTF voice and its EQ on Quest speakers. Chromium's HRTF set is generic,
  and front/back may be weak for some heads.
- Whether 0.21 s of lag on the end stands reads as one crowd or as a slap.
- Whether the opponent's breath (−15 dB under the hit) is audible, and tasteful.
- The duck depth.
- Whether score calls feel naturally timed (TTS start-up latency on the Quest
  adds to the hold).

## How it works

### Everything is a buffer, built before it is needed
`GameAudio` starts synthesising in idle callbacks as soon as it is
constructed, at page load. Each slice gets a 6 ms budget. No AudioContext is
needed for this: the PCM is plain arrays. `resume()` (the user gesture) only
copies finished PCM into AudioBuffers, about 19 ms in total, and builds the
graph. Jobs that are still running finish in later idle slices, and each sound
starts working as soon as its buffer exists.

Polish pass 2: only the banks a rally needs first (`ESSENTIAL`) are made that way;
the rest come from a worker (`src/audio/synthWorker.js`), the same jobs from the
same seeds, byte for byte the same samples. The page takes one bank a slice,
never in a rally. Without workers, or if it fails, they are made in idle slices
as described here.

Each job draws from its own seeded stream, so the samples do not depend on how
the work was sliced (tested).

The banks (variants × tiers):

| Bank | Variants |
|---|---|
| Sweet-spot hit | 3 speed tiers × 5, plus serve × 5 |
| Strings hit | 3 tiers × 4 |
| Frame hit | 2 tiers × 4 |
| Brush (topspin / slice) | 4 |
| Bounce | 3 surfaces × 2 tiers × 5 |
| Clay slide | 3 |
| Net tape / mesh / post | 3 / 3 / 2 |
| Wall | 3 |
| Steps | 3 per surface, plus squeak × 3 |
| UI clicks, mic click, 3 chimes, 2 beeps | 1 each |
| Room impulse response | 1 |
| Murmur bed | 8 s loop |
| Clap grains | 48 |
| Applause | polite (3.2 s), good point (2 × 4.8 s), set/match (7.5 s) |
| Crowd vowels | gasp, groan, ooh |

### Build cost

| Where | Cost |
|---|---|
| Desktop Chromium, all at once (offline render harness) | 466–478 ms of JS |
| Node, after JIT warm-up | 476 ms in 66 idle slices, longest slice 15 ms |
| Node, cold | 661 ms in 79 slices, longest slice 29 ms |
| Heaviest jobs | good-point applause (2 variants) 192 ms, set/match applause 143 ms, murmur 87 ms, vowels 18–34 ms each |

These are not measured on a Quest. Expect 3–4× longer: 1.5–2.5 s of idle-time
CPU, spread over the seconds after page load.

The buffers take about 18 MB as float32. The PCM copies are dropped once they
are in AudioBuffers.

### Per event: a couple of nodes through shared buses
`_play()` creates one AudioBufferSourceNode and one GainNode. That gain feeds
a pooled spatial voice or a shared bus, and is disconnected `onended`.

| Event | Nodes created |
|---|---|
| Flat hit, bounce, net, wall, applause, vowel | 2 |
| Topspin or slice hit (pop + brush) | 4 |
| Clay bounce with a slide | 4 |
| Umpire cue | 2, or 4 with a chime |

The static graph is 51 nodes, built once:
- 12 pooled spatial voices: lowpass for air absorption → equal-power panner →
  sfx bus, plus a room send per voice. That is 36 nodes.
- The buses, the room and the master chain.

Per-event variety comes from three things: the variant drawn (never the same
one twice in a row), ±2.5–4 % playback rate, and ±8–10 % level. On top of that
come the impact speed, contact quality, spin, surface and distance.

`setListener` no longer allocates (the old one built a 9-element array per
call). It also keeps the listener position for the distance cues.

### The sounds

| Sound | How it is built |
|---|---|
| Racket hit, sweet spot | Four layers. (1) A broadband pop: a noise burst with a 0.5–1.2 ms attack and 7.5–9.5 ms decay, band-passed around 1.9–2.6 kHz (wide Q). (2) Four noise-excited ball and string-bed modes near 1.2–3.5 kHz with 4–11 ms rings, for the "tok" without a pitch. (3) A felt crack above 3.4 kHz on hard contact. (4) A quiet body (270–310 Hz gliding to 200 Hz) and a damped string-bed ring near 600 Hz. Faster impact means a shorter attack, a higher pop centre, more crack and a higher level. |
| Serve | The hard tier with a 0.5 ms attack, more crack and 1.2× the level. |
| Strings (off-centre) | Lower and duller: the pop is centred near 1.3 kHz, the modes are 15 % lower, the ring is lower and buzzier (two detuned partials), there is no crack, and it is 0.8× the level. |
| Frame / throat / handle | The clack: a 0.3 ms contact, four inharmonic frame modes (760 Hz × 1, 1.63, 2.71, 4.1) with 15–28 ms rings, a dull low thud, little pop, and 0.75× the level. The throat plays 7 % lower and the handle 14 % lower. |
| Topspin / slice | When \|topspin\| exceeds about 110 rad/s, a brush layer starts 3–8 ms before the pop: a hiss with an 8–13 ms attack and felt-grain crackle, band-passed at 3.6–4.8 kHz. The pop drops by up to 18 %, because the contact is glancing. |
| Bounce, hard | A sharp, bright "pok": a 0.5–0.9 ms attack, a band near 1.3–1.8 kHz, ball modes near 1.1 and 1.7 kHz, and a crack on fast balls. |
| Bounce, clay | A softer "puff": a 1.4–2.2 ms attack, a band near 0.65–0.9 kHz, a little crushed-brick grit. On a fast, flat ball (horizontal speed above 10 m/s and much more than the vertical speed), a slide layer adds 0.17–0.26 s of grit and hiss. |
| Bounce, grass | A muffled "thup": low-passed at 0.8–1.2 kHz, with a low body and a faint blade swish. |
| Net tape | A bright tick, tensioned-cable modes near 1.35 and 2.2 kHz, then the net shaking (sparse cord rustle). |
| Net mesh | A dull thwack (a band near 600 Hz, a 3 ms attack, a 140 Hz body), then the rustle of the netting. |
| Net post | Metal rings at 870 Hz × 1, 2.76, 5.4, 8.93, lasting 0.06–0.32 s. |
| Wall | A thwap into the windscreen (a band near 450 Hz), then 50 tiny chain-link ticks thinning out over 0.3 s. It is silent for a ball over the fence. |
| Applause | Each clapper has their own hands (one or two of the 48 grains), clapping rate, log-normal reaction time and log-normal stamina. Each also has a seat: the level falls with distance, the stereo place is random, and the far stands lose treble. A person's first claps are softer, and at the end they slow down and fade. The swell and decay come from those starts and stops; nothing loops. The good point and the set/match applause have a formant "cheer" under the claps. The three sizes are set by RMS, then a soft ceiling is applied. |
| Gasp / ooh / groan | 9 sections of the crowd. Each has breath noise plus a cloud of 12 voices at random pitches with per-period jitter, through three broad time-varying formants and a breath floor. Each section has its own reaction time, vocal-tract scale and stereo place. Built at 16 kHz and upsampled. |
| Murmur | 18 people chatting: noise through two formants that jump syllable by syllable, syllable-rate loudness, pauses between phrases, and faint room tone. An 8 s seamless loop, built at 12 kHz. `hush()` ducks it by 11 dB before a serve, and a crowd reaction brings it back. |
| Room | A generated stadium impulse response, 1.3 s stereo. There are 9 early reflections at 12–90 ms. The decorrelated tail has RT60 1.5 s low, 1.25 s mid and 0.45 s high, low-passed at 7 kHz, so the tail is darker than the direct sound. One ConvolverNode on a send carries the hits (by distance), the crowd (a little) and the umpire cues. |

### Distance
The panner's inverse law (ref 3 m, rolloff 0.6) puts the far baseline about
14 dB down. Two more cues come from the source distance:
- A lowpass for air absorption: 19 kHz·e^(−d/20), which is 5.6 kHz at 24 m.
- A room send that rises with distance: 0.13 at 1 m, 0.39 at 24 m.

Since round 3 the travel time is modelled too (343 m/s, see below).

### Gain staging and the master
The master chain is: volume → DynamicsCompressor → makeup trim → WaveShaper
ceiling.

- **Compressor:** threshold −6 dBFS, ratio 20, knee 0, attack 1 ms, release
  100 ms.
- **Makeup trim, −3.42 dB:** Chromium adds automatic makeup gain,
  (1 / output at 0 dBFS)^0.6, which is +3.4 dB for these settings. The trim
  takes it back out, so small signals pass at unity. This was measured.
- **WaveShaper ceiling:** unity up to −6 dBFS, then a tanh knee toward −1 dBFS.
  Input beyond ±1 is held at the curve's ends (−1.6 dBFS), so the output
  cannot clip at any volume.

The bus levels (sfx 0.93, crowd 0.42, umpire 0.5, room 0.62, murmur 0.2) were
set from offline renders, so that the limiter only catches big serves and
pile-ups.

**A measurement trap.** Chromium's compressor attenuates heavily for the
first ~50 ms of a context's life: −18.7 dB for a hit at t = 0, −9.9 dB at
20 ms, none after 50 ms. Offline renders that start at t = 0 under-read the
level. The audit's renders did. The harness here pre-rolls 0.3 s and trims it.
With that correction, the old code clipped on a single hit:
- a serve alone: +1.4 dBFS
- a 35 m/s drive: +0.7 dBFS
- the audit's hit over applause: +0.3 dBFS (+0.4 dBTP)

## Measurements
Method:
- Rendered offline through `GameAudio` in headless Chromium (OfflineAudioContext,
  48 kHz, volume 1, listener at the near baseline).
- Analysed with the audit's method, extended. Columns:
  - Attack: 10 % to peak of a 1 ms-smoothed envelope.
  - Decay: peak to −40 dB.
  - Band shares: % of energy in the band, dB.
  - Centroid.
  - Flatness: 50 Hz–12 kHz.
  - BS.1770 loudness and a 4× true peak.
- "In-graph" means through the whole graph, including the room tail. "Dry"
  means the synthesised buffer alone.
- The old figures come from the same harness, so they differ slightly from the
  audit's own.
- c60 is the centroid of the first 60 ms: the direct sound.

### Hits and bounces

| Sound | Old: peak / attack / centroid / bands <0.3, 0.3–1, 1–4, >4 kHz / flatness | New, in-graph: peak / attack / c60 / bands | New, dry: attack / decay −20, −40 dB / centroid / bands / flatness |
|---|---|---|---|
| Sweet hit, 35 m/s | +0.7 / 3.5 ms / 556 / −4 −2 **−28** −42 / 0.000 | −6.6 / 1.4 ms / 2499 / −6 −8 **−3** −15 | 1.8 ms / 17, 44 ms / 2250 / −9 −7 **−3** −8 / 0.117 |
| Serve, 55 m/s | +1.4 / 2.0 / 610 / −5 −2 −28 −40 / 0.000 | −5.4 / 1.0 / 2859 / −6 −8 −3 −16 | 0.7 / 15, 41 / 2815 / −10 −9 −3 −6 / 0.176 |
| Strings, 30 m/s | −0.9 / 2.1 / 203 / 0 −23 −34 −51 / 0.000 | −9.5 / 3.5 / 1121 / −9 −7 −2 −26 | 1.7 / 11, 32 / 1022 / −7 −4 −4 −22 / 0.007 |
| Frame, 30 m/s | −0.7 / 1.0 / 1221 / −21 −5 −2 −17 / 0.012 | −10.2 / 1.0 / 1030 / −7 −7 −2 −19 | 1.2 / 10, 34 / 861 / −6 −3 −7 −18 / 0.021 |
| Topspin 330 rad/s, 30 m/s | as the sweet hit (no spin) | −8.2 / **5.9** / 3722 | brush: 7.7 ms attack, 6.9 kHz centroid |
| Opponent's drive at 24 m | −6.9 (only 7.6 dB under your hit) / c60 511 | −22.2 (15.6 dB under) / c60 2200 (near: 2499) / room send 0.39 (near: 0.13) | |
| Bounce, hard, 6 m/s at 6 m | −6.1 / 1.2 / 415 / −18 0 −23 −41 / 0.000 | −16.9 / 1.4 / 1969 / −6 −8 −3 −20 | 1.6 / 13, 28 / 1833 / −8 −13 −1 −13 / 0.045 |
| Bounce, clay, 6 m/s | −5.8 / 2.1 / 3426 / −1 −20 −17 −6 | −20.9 / 3.4 / 705 | 1.9 / 10, 30 / 948 / −2 −9 −7 −15 / 0.035 |
| Clay, fast flat ball (slide) | the same as any clay bounce | −22.4 / c60 4059 (the grit) | |
| Bounce, grass, 6 m/s | −9.3 / a 146 Hz tone / 0 −30 −47 −65 / 0.000 | −20.6 / 1.8 / 648 | 1.0 / 11, 24 / 584 / −3 −5 −8 −20 / 0.025 |
| Net tape | −4.6 / a 116 Hz triangle / centroid 208 | −14.3 / 1.0 / 1589 | 0.8 / 8, 58 / 3703 |
| Net mesh | −10.2 / hiss, centroid 4936 | −14.5 / 3.7 / 525 | 2.3 / 20, 77 / 1375 |
| Wall (windscreen) | a hard bounce, −17.8 | −18.1 / c60 850 | 2.9 / 16, 51 / 1443 |

Against a real recording (the reference figures from the audit and the brief):
a racket "pop" is a broadband transient with most of its energy at 1–4 kHz, a
few ms of attack and a 30–60 ms decay, and natural noisy sounds have a flatness
of about 0.1–0.4.
- The new sweet hit matches: 1–4 kHz is the strongest band by 4–6 dB, the
  attack is 1.8 ms, −40 dB comes at 44 ms, and the flatness is 0.12.
- The serve matches: 0.7 ms attack, 41 ms decay, flatness 0.18.
- The old hit had 1–4 kHz 28 dB down and a flatness of 0.
- The mishits are duller (centroid 0.9–1.0 kHz against 2.25 kHz) and the frame
  hit has the inharmonic clack. Their low flatness comes from the frame and
  string modes, which is what a frame hit is.
- Surfaces now rank by centroid: hard 1.8 kHz > clay 0.95 kHz > grass 0.58 kHz.

### Crowd

| Sound | Old: peak / RMS / crest / LUFS | New: peak / RMS / crest / LUFS |
|---|---|---|
| Polite applause | (same as "applause") | −9.9 / −32.2 / 22.2 / −27.2 |
| Applause (good point) | −7.6 / −33.3 / **25.7** / −28.0 | −10.0 / −26.5 / **16.4** / −21.3 |
| Big (set / match) | −7.5 / −25.2 / 17.7 / −19.4 | −9.6 / −22.8 / **13.2** / −18.3 |
| Murmur, then hushed | RMS −38.0 → −50.8 | RMS −42.3 → −53.1 (LUFS −39.3) |

Peak clap rates in the new applause, from the clappers' rates:
- Polite: about 70 people, ~150–250 claps/s.
- Good point: 330 people, ~1,200–1,500 claps/s.
- Big: 850 people, ~3,500–4,500 claps/s.

Dense applause approaches Gaussian noise, which has about 14 dB crest over a
few seconds of 48 kHz samples. That is where the good-point and big applause
now sit. The old 26 dB is the signature of sparse clapping.

The gasp, groan and ooh are noise-based. The audit's flatness measure punishes
any low-passed sound, so they are compared by spectral ripple instead. Ripple
is the dB standard deviation of a Welch spectrum around its own 1/6-octave
smoothing, over 150–3000 Hz.

| Sound | Ripple |
|---|---|
| White noise (reference) | 0.82 dB |
| New gasp | 1.40 dB |
| New groan | 1.03 dB |
| New ooh | 1.11 dB |
| Old gasp (sawtooth oscillators) | 2.88 dB |
| Old groan | 1.61 dB |
| One synthesised voice | 5.9 dB |

Their levels:

| Sound | Peak dBFS | RMS dBFS |
|---|---|---|
| Gasp | −19.8 | −38.0 |
| Groan | −18.3 | −36.7 |
| Ooh | −18.4 | −35.4 |

### Mix and headroom (volume 100 %)

| Render | Old: peak / true peak / integrated LUFS | New: peak / true peak / LUFS (max momentary) |
|---|---|---|
| A 35 m/s hit and a bounce over applause (the audit's mix) | +0.3 / +0.4 / −23.8 | −5.5 / −5.4 / −19.4 |
| **Worst case: a 58 m/s serve, its bounce, the set/match applause, the umpire's match chime and a gasp** | +0.1 / +0.1 / −19.4 | **−4.8 / −4.8 / −16.3 (−13.6)** |
| Stress: six full-power serves at once, two applauses, the post ring and the chime | **+3.3** / +3.3 / −16.2 | −2.7 / −2.5 / −13.5 (−12.0) |
| A rally over the hushed murmur | −0.6 / −0.6 / −27.5 | −5.8 / −5.5 / −33.8 |

speechSynthesis output does not pass through WebAudio. The browser or OS mixes
it, so it is outside this limiter and these numbers.

## Umpire voice (`speech.js`)

**Choosing the voice.** The voice is picked deterministically by a score:
- English only.
- Local voices only. A network voice (`localService === false`) would send the
  call text off the device, so it is never chosen.
- en-GB > en-US > other English.
- Names containing natural, neural, enhanced, premium or wavenet score higher.
  So do a few calm male voices (Daniel, George, …).
- Novelty voices score lower.
- Ties go by name.

The choice is redone on `voiceschanged`, so a list that arrives late is picked
up.

**Delivery and safety.**
- Delivery: rate 0.9, pitch 0.92.
- Every call cancels whatever is still speaking. Nothing queues behind it.
  After a cancel, the speak waits 40 ms, because Chrome on Android can drop a
  speak issued in the same task as the cancel.
- Priming: `resume()`, called on the user gesture that starts the audio,
  speaks a volume-0 primer once. The engine's slow first start therefore
  happens at Enter VR, not at the first score call.
- Score calls only happen after the point is over, so speech stays out of live
  rallies except the line calls ("Out", "Fault", "Let").

**When there is no voice.** Availability is `unknown` until the primer reports.
It becomes `none` when:
- there is no speechSynthesis;
- the voice list holds no usable English voice; or
- the primer fails, or never starts within 2.5 s, and no voice is known.

In that state `say()` plays non-speech cues instead. They do not pretend to be
speech, and the visual callouts carry the words:

| Call | Cue |
|---|---|
| Out, Fault, Double fault | The electronic line-calling beep (Cyclops style, 2.35 kHz, 0.26 s) |
| Let | The net-cord sensor's shorter, lower beep |
| A score | The umpire's microphone click (switch tick, PA thump, a breath of PA hiss) |
| Game | Mic click, then a two-tone PA chime: G5–E5 |
| Set | Mic click, then rising C5–E5–G5 |
| Match | Mic click, then C5–E5–G5–C6 |

The cues go through the room send. With the voice setting off, the umpire is
silent.

**The line-judge shout (not shipped).** I built a Klatt-style cascade formant
shout of "Out!" and "Fault!" in the scratch folder:
- an LF-like glottal source with jitter;
- 4 formants with shouted targets: high F0 (230–300 Hz) and raised F1;
- the /aʊ/ glide, the /t/ burst, and /f/ and dark /l/ for "Fault".

It is intelligible by construction, but a rule-based 4-formant synthesiser has
the recognisable "Klatt" timbre. I could not verify it by ear, and the brief
says not to ship a shout that sounds synthetic, so it is not in the game.

I could not A/B it against speechSynthesis: headless Chromium here has 0 TTS
voices and there is no espeak. WAVs for listening are in the scratch folder
(`audio2/shout/`).

## Names and wording

One name per player everywhere:

| Who | Boards (scoreboard, score bug, speed display, callout subs, match card) | Umpire | Menus |
|---|---|---|---|
| You | `YOU` | "Game to you", "Your advantage", "Game and set to you", "Game, set and match to you", "Five–three to you" | — |
| CPU, Beginner | `PEMBERTON` + small `BEGINNER` tag | "Game, Pemberton", "Advantage, Pemberton" | Beginner · Pemberton |
| CPU, Club | `ADEYEMI` + `CLUB` | "Game, Adeyemi" | Club · Adeyemi |
| CPU, Pro | `MORETTI` + `PRO` | "Game, Moretti" | Pro · Moretti |
| CPU, Legend | `SANDOVAL` + `LEGEND` | "Game, Sandoval" | Legend · Sandoval |
| Exhibition | `HALVORSEN`, `OKAFOR` | "Game, Okafor" | — |

The rules:
- The level tag appears where there is room: the scoreboard row (when it fits
  beside the sets) and the score bug.
- The speed display and the match card show the surname alone.
- The surnames are fictional and follow the exhibition's style: one surname,
  at most 9 letters, so `boardName` never truncates.
- A real chair umpire calls a player by surname with a comma pause ("Game,
  Okafor"). There is no surname for you, so the umpire addresses you directly:
  "Game to you", "Your advantage". These are the forms a club umpire or
  opponent would use.
- The commas also give TTS its pauses.

Code:
- `game.js` exports `OPPONENTS`, `opponentName`, `levelLabel` and
  `playerNames`.
- `names` = `{near, far, levels: {near, far}}`.
- `voiceNames` = `{near, far, you}`.
- `score.callText` takes `{near, far, you}`.
- A difficulty change updates both `names` and `voiceNames`. Before this
  change, the umpire kept saying "Opponent" after a level change.

## Call sites (done: the presenter passes the whole events)

| File | Was | Now |
|---|---|---|
| `presenter.js` 'hit' | `hit({ speed, quality, position })` | `hit(e)`: passes `serve`, `topspin` and `offCentre`, so serves are sharper and spin shots brushed |
| `presenter.js` 'bounce' | `bounce({ speed: e.speedIn, surface, position })` | `bounce(e)`: passes `velocity`, for the clay slide |
| `presenter.js` 'wall' | `bounce({ speed: min(6, speed·0.3), surface: 'hard', position })` | `wall(e)`: the windscreen and fence sound; silent when `over` |
| `presenter.js` 'crowd' | `crowd(e.kind)` | `crowd(e.kind, e.level)`: a low-excitement point gets polite applause |

## What still needs ears and a headset

- How the hit, bounce and crowd timbres sound through Quest speakers and
  headphones: brightness, the body/pop balance, and whether the brush on
  topspin reads.
- The applause texture, and whether the murmur's hush is enough.
- How the room sits: the send levels and the 1.3 s IR's character.
- The CPU cost of the ConvolverNode (1.3 s stereo IR) on the XR2 Gen 2. If it
  is too costly, a shorter IR or no room on the low tier would help.
- Build time on the device.
- Whether the Quest Browser has a local English TTS voice, how the primer
  behaves there, and whether the cancel-then-speak timing is clean.
- The voice-versus-cue balance.

## Round 8: footsteps

The footstep banks (`step.hard/clay/grass`, `step.squeak`) and the slide were
synthesised but never played. Now (src/audio/footsteps.js, presenter
`_footstep` / `_humanSteps`, `Audio.step`):

- The bodies' stepper reports every foot that lands, a split step's landing
  and a clay slide's start (character.md "Round 8"); `footstepSound` picks:
  hard court a footfall, or a **squeak** when the body brakes at ≥ 6 m/s² as
  the foot lands or on a split step's landing, at most one squeak per 0.35 s
  per player; clay a gritty footfall and the **slide** buffer when a slide
  starts (gain by entry speed, 2-6 m/s); grass a soft thud. A shuffle in
  place (< 0.4 m/s) plays one footfall in three. For the far player and the
  near AI body.
- You (first person): a soft, duller footfall (rate 0.86) when a stick or
  Auto-move glide starts (> 0.8 m/s) or stops (< 0.3 m/s), and when a blink
  or a spawn sets you down; never within 0.4 s of your hit or while the
  racket moves faster than 2.5 m/s; at most one per 0.3 s.
- All through the pooled spatial voices (distance, air, the travel time: the
  far player's steps arrive ~70 ms late like their racket).
- Levels (linear; the reference: a 5 m/s bounce `bounceGain(5)` = 0.35, a
  20 m/s groundstroke `hitGain(20)` = 0.41, both 1.4 dB apart):
  footfall 0.045-0.075 (−13.4 to −17.8 dB under that bounce), squeak
  0.042-0.06 (−15.3 to −18.4 dB, over a footfall at 0.6x), clay slide
  0.04-0.1 (−10.9 to −18.8 dB), grass thud 0.04-0.066 (−14.5 to −18.8 dB),
  yours 0.03 (−21.3 dB). The ball's own clay skid stays 0.55 x its bounce.
- Rate (2 min of pro play, one body): hard 1.4 sounds/s (24 squeaks: 13
  split steps, 11 hard stops), clay 1.4/s (3 slides), grass 1.6/s.
- Tests: `test/round8Art.test.js` (events from a played minute, the squeak
  cap, slides only on clay, every level ≥ 10.8 dB under a bounce, your own
  steps' rules).
- Needs ears: whether 1.4 footfalls a second from a far player is audible at
  all under the crowd bed (it should be barely), and whether the squeak's
  2.1-2.7 kHz chirp reads as a shoe or a bird through Quest speakers.

## Your own hit against the mix (2026-12-23, after the blind audit)

The audit measured your clean 30 m/s hit at -22 dB peak, quieter over 50 ms than the opponent's. That is an artefact:
Chromium's compressor attenuates the first ~50 ms of a new context, and your hit (0.9 m away) fell inside it while the
opponent's arrives 70 ms later. With 0.4 s of lead-in (same positions, volume 0.8), peak / loudest 50 ms in dBFS:
your hit at 20, 30, 45 m/s -12.8 / -31.6, -8.8 / -28.1, -6.0 / -26.3; the opponent's at 30 m/s -23.8 / -35.2; a near
bounce -16.0 / -34.5; applause -12.7 / -25.4; big applause -10.9 / -21.8. The mix is unchanged. Always render with a lead-in.
