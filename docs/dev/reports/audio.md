# Audio: design and measurements

All sound is still synthesised in code: no sample files, no network. This
report covers the rebuild that followed the audit (racket and bounce sounds,
crowd, room, headroom, umpire voice, naming).

## Files

| File | What it does |
|---|---|
| `src/audio/synth.js` | Pure DSP. It returns Float32Array PCM at 48 kHz from a seeded random source, so the same seed gives the same samples. It never touches WebAudio. The long jobs are generators that yield every few ms of work. |
| `src/audio/audio.js` | `GameAudio`: the job list, idle-time synthesis, the WebAudio graph, and the event methods the presenter calls. |
| `src/audio/speech.js` | `UmpireVoice` (speechSynthesis: voice choice, priming, cancelling) and `callKind()`, which tells line calls from score calls. |
| `test/audio.test.js`, `test/naming.test.js` | Headless tests: determinism, clean buffers, levels by event, node counts, the master chain, voice choice, the fallback cues, and the wording. |

## How it works

### Everything is a buffer, built before it is needed
`GameAudio` starts synthesising in idle callbacks as soon as it is
constructed, at page load. Each slice gets a 6 ms budget. No AudioContext is
needed for this: the PCM is plain arrays. `resume()` (the user gesture) only
copies finished PCM into AudioBuffers, about 19 ms in total, and builds the
graph. Jobs that are still running finish in later idle slices, and each sound
starts working as soon as its buffer exists.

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

The game does not model sound travel time, so none is added.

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

## Call sites that should change (optional; the old calls still work)

| File | Now | Better |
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
