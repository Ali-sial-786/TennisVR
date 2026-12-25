# Systems audit of S/p14/syscopy

S = (audit folder). File paths below are relative to S/p14/syscopy.

I edited no source, committed nothing and stopped my dev server. My scripts and output are in S/p14/systems/ and S/p14/systems/out/.

| Area | Score | Why |
|---|---|---|
| Physics | **8.8** | Flight, bounce and strings land close to real values, with no tunnelling. Easy, the default, replaces the real impact with a planned shot. |
| Performance | **8.4** | 30-40 stereo draws, no shader links and no large uploads in play, and a governor that does not oscillate. The court shader is expensive, and one kind of overload has no answer. |
| VR controls | **8.2** | Accurate racket, forgiving hits, truly smooth turning. But the turn freezes around almost every ball, and a left-hander's right stick runs instead of turning. |
| Game feel / sound / UX | **8.3** | Clear hit grades, a solid mix, and beginners succeed at once. Weak points are aiming on Easy, very long Assisted rallies and the Simulation cliff. |

"Players" below are simulated players from the project's own test helper (test/helpers/population.js), not people. The difficulty results are only as good as those models.

## What is genuinely good

**Physics**
- A 200 km/h serve is at 158 km/h at the net, 140 at the bounce, 106 after it and 93 at the baseline. That is within about 5 % of the often-quoted Sampras figures (193→132→105→88 km/h; from memory, not looked up).
- Topspin forehand at 120 km/h and 2800 rpm: 0.89 m over the net, and it dives. The same launch at 0 / 1500 / 3000 rpm lands progressively shorter.
- ITF drop test: 1.405 m on hard court (spec 1.35-1.47 m).
- Surfaces differ correctly. At 25 m/s and 16 degrees the ball keeps 70 % of its speed on hard, 63 % on clay and 72 % on grass.
- 0 of about 3,800 aimed hits were missed at each of 90, 72, 45, 36 and 24 Hz, with balls up to 60 m/s.
- CPU first-serve medians are 109 / 144 / 183 / 197 km/h by level, with sensible spins, ace rates and fault rates.

**Performance**
- Emulated stereo session: 30-40 draws (median 36), 194-262k triangles for both eyes, 59 MB of textures, 29 programs.
- During play: 0 shader links by the game and 0 uploads of 16 KB or more. The only per-frame upload is 12x12 pixels.
- Overdraw is only 1.12-1.36x.
- The governor answers a 2-15 % GPU overload in 6-23 s by drawing 90 % of the view. It probes back up with doubling waits. Over 10-15 minutes only 0.2-0.7 % of frames were late.

**Controls**
- At 72-90 Hz with 1 mm / 0.2 degree noise, swing speed is within ±4 %, and direction within 0.9-2.6 degrees (p95).
- Smooth turning is exactly smooth: 120 deg/s at full tilt, 42 at half, largest step 1.67 degrees at 72 Hz, and the head does not shift.
- In the emulator, controller loss and reconnection, and recentring at the next point, both worked.

**Feel**
- After the short lesson, every simulated type won 7 points of 7-12 on Easy, including the seated, left-handed and 45 cm error types. The first serve landed in 1-5 s and the lesson rally was done in 7-18 s.
- Hits are strong and separable by ear: clean about 2.9 kHz, fetched 1.9 kHz, off-centre 1.6 kHz.
- Rally loudness is -20.7 LUFS at the default volume, and the worst-case peak is -2.5 dBFS.

## Defects, ranked

### Physics
1. **Easy ignores the real impact** (`src/game/assist.js`, easy block about lines 287-330).
   - Head speed 2-4 m/s gives 63 km/h, 12 gives 99, 20 gives 123 and 40 gives 155. Every combination I tried landed in.
   - Swings of ±12, ±20 and ±40 degrees gave nearly the same shot.
   - The real impact's share is 0 below 8 m/s and is capped at 0.25.
   - Fix: raise the cap to about 0.45 for clean hits with a good swing, and widen the lateral target range. M, 2 tenths.
2. **Drag is one constant, Cd 0.55** (`src/physics/flight.js`). Real drag rises with spin, so heavy topspin and slices carry slightly too far and fast. Fix: add a small spin term and re-fit the solver. M, 1 tenth.
3. **Topspin off a slice's bounce on clay is high.** A slice at -1800 rpm leaves with +1619 rpm on clay, against 943 on hard and 697 on grass. The direction is right, and few players would notice. Fix: check the clay friction in `src/physics/bounce.js`. S, under 1 tenth.

### Performance
1. **The court is 37-47 % of the modelled pixel cost, and 88 % when looking down.**
   - The court costs about 4.6 units a pixel and the venue 5-6.4 (455 shader ALU operations).
   - The modelled load is 12.7-14.3 M "unlit pixels" per eye.
   - Fix: bake or simplify the court's distant detail, and apply part of the light path sooner. M, 2 tenths.
2. **A load the page's own JS timing cannot see has no answer** (`src/app/perfGovernor.js`). With a simulated 16 ms driver-bound frame, 7.2 % of frames stayed late. The governor took back its steps and had nothing left to try. Fix: add a fewer-draws step (merge or hide crowd parts, boards and marks) and hold a lower rate if it helps. M, 1-2 tenths.
3. **Every object is submitted twice**, as three.js has no multiview here. At 6x CPU throttle, live logic was p50 3.6 / p90 6.1 ms and `render()` 6.0 / 10.3 ms. Software GL inflates the second figure, so treat it only as a sign that CPU margin matters. Fix: keep the draw count capped now; add multiview later. L, 1 tenth.
4. **The code allocates about 27 KB per live frame, 20 KB of it in the presenter** (`src/game/presenter.js:774`; heap counter in Node). That is about 2 MB/s and invites regular small collections. The emulated run also had isolated logic frames of 7-12 ms, against a median of 0.6, on a noisy machine. A quieter Node run peaked at 0.54 ms, so I do not count these as proven hitches. Fix: remove the top presenter sites. S/M, 1 tenth.
5. **The session report's short code leaves out the diagnosis.** The screen shows the tier, changes, and GPU-limited or CPU-limited, but the code carries only refresh rate (4 buckets) and lateness (8 buckets) (`src/app/sessionStats.js`, `src/ui/sessionReport.js`). Fix: add the final tier and the limit. S, under 1 tenth.

### VR controls
1. **The smooth turn stops around nearly every ball** (`src/game/humanShell.js:338` and 765-776). This is close to the owner's own complaint.
   - The stick is ignored for 13-21 % of live time, once every 1.8-2.4 s. Each stop is 0.32-0.44 s at the median and up to 0.74 s (p90).
   - The cause is a guard that suits snap turns but still applies in smooth mode: racket over 6 m/s, or ball under 0.4 s away.
   - Fix: in smooth mode drop the ball condition, and ease the rate down during a swing instead of cutting it. S, 2 tenths.
2. **With the racket hand set to left, the right stick runs and the left stick turns** (`src/game/humanShell.js:591` and 596; README line 112). I found no swap option.
   - The owner describes being left-handed and using the right stick to rotate. That will now move them, so smooth turning may look as if it was not fixed.
   - The run direction is also locked to court axes in 90 degree steps by default (moveDir "court"), which could itself read as "snapping in different directions". That last link is my inference.
   - Fix: add "Turn stick: right / left / racket hand", and default to turning on the right stick for both hands. S, 2 tenths.
3. **Being moved is still frequent.** Against Club, Auto-move glides during about 24-30 % of live time (up to 3 m/s) and blinks 0.56-0.59 times a point. Pro and Legend reach 0.67-0.74. Fix: skip carries when the ball is reachable with a step, and offer "move me less". M, 1 tenth.
4. **Noisy tracking spoils soft-swing direction.** With 3 mm / 0.5 degree noise, an 8 m/s swing is off by ±8-10 % in speed and 6.7-8.2 degrees in direction (p95). Fix: a longer fit window for slow swings in `src/racket/racketRig.js`. M, 1 tenth.

### Game feel, sound, UX
1. **Aiming barely matters on Easy.** The numbers are under Physics 1; the target is clamped at x ±3.72 m. Swinging harder does change pace and depth, but direction hardly changes. The fix there covers this. M, 2 tenths.
2. **Assisted rallies run far too long for a good player.**
   - Skilled v Club averaged 11.2 opponent shots and 38.6 s a point, a 12.8 minute "quick" match, over six seeds. Another set reached 17.6 shots, 57 s and 21 minutes.
   - Easy v Club is 5.3 shots and 19.8 s.
   - Fix: raise the opponent's risk and error rate as an Assisted rally grows, or let good hits finish more. S/M, 2 tenths.
3. **Simulation is a cliff.** Points won against the Beginner are 7 % (novice, 10 % contact), 4 % (able first-timer), 10 % (sloppy club player) and 94 % (skilled). Fix: warn when it is chosen, and suggest Light after a few misses. S, 1 tenth.
4. **A novice's hits are often "fetched".** On Easy, 49 % are clean, 25 % near and 27 % fetched, with the drawn ball jumping 10-18 cm at p90. Fix: spread the convergence over more of the ball's approach in `src/game/contactFeel.js`. M, 1 tenth.
5. **Your power does not get louder, and the opponent's serve does** (`src/audio/audio.js`, LEVEL).
   - Own hits measure -17.3 / -15.7 / -16.6 dB (50 ms RMS) at 22 / 30 / 42 m/s.
   - A far 50 m/s serve measures -12.2 dB, against -15.2 for your own at 45 m/s.
   - Fix: cut the far serve by about 3 dB, and make your own hits step up with speed. S, 1 tenth.
6. **Dead time is acceptable but not tight.** Ball dead to live again is 5.4-6.2 s at the median and 8.0 s at p90. The ball is live 55 % of the time against Club. Fix: let a trigger pull skip the rest of the gap, if it does not already. S, under 1 tenth.

## Not scored: needs a headset
- Real frame rate, heat, and whether the governor's thresholds match the real GPU.
- Whether the haptics, glides, blinks and turn speed feel right.
- Real controller noise, audio delay, spatial audio through the Quest's speakers, and text legibility.

## What I could not check
- Real players, or anything felt by hand.
- The headset's multisampled render-to-texture path; this Chromium lacks the extension, so only the fallback ran.
- Menu pointing, seated play and left-handed play beyond the emulator, simulated players and code reading.
- The published physics figures against their sources; I used remembered values.

## To reach the next half point in each area, fix exactly these
- **Physics (8.8 → 9.3):** give the real impact a larger share on Easy, widen its aim, and add spin-dependent drag. My estimates total about 3-4 tenths, so expect to land slightly short.
- **Performance (8.4 → 8.9):** cheaper court and venue shading, a fewer-draws governor step, and less presenter garbage.
- **VR controls (8.2 → 8.7):** remove the turn freeze in smooth mode, put turning on the right stick for left-handers with a swap option, and carry the player less.
- **Game feel / sound / UX (8.3 → 8.8):** make aim matter on Easy, shorten Assisted rallies, soften the step into Simulation, and rebalance own-hit and far-serve loudness.

The two stick fixes come first: both are small, and both bear directly on what the owner reported.

