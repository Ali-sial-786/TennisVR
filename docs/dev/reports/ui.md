# UI + AUDIO worker report (index.html, src/ui/*, src/audio/audio.js) — read the source headers for full detail

Integrator must know:
- index.html already wires `#toggle` and `?nopanel` inline; main.js must NOT bind #toggle again. `window.tennisPanel.show()/.hide()`.
  It has #app, #panel, #vr-slot (mount three's VRButton there; CSS restyles it), #status. Control ids == settings keys.
- Add `menu.object3D` to the scene root (not the locomotion rig); poses passed to open()/update() are WORLD poses.
- Scoreboard.set() allocates → call only on change; draw() every frame is free when clean.
- Crowd buffers are built ~155 ms after resume(); early applause is silent, early crowd('ambient') starts when ready.

settings.js: DEFAULT_SETTINGS (16 keys: hand, mode, difficulty, surface, sets, turnMode, snapDeg, vignette, moveSpeed, gripRollDeg,
 gripPitchDeg, gripOffsetMm, swingScale, tossAssist, volume, voice), STORAGE_KEY, SETTING_OPTIONS[key] ({type:'choice',label,choices:[{value,label}]} |
 {type:'range',label,min,max,step,format} | {type:'bool',label}), loadSettings(opts?) (storage + URL overrides), saveSettings(settings),
 bindSettingsPanel(root, settings, onChange(key, value)) -> {refresh()}, validateSetting(key, raw), validateSettings(obj), queryOverrides(search),
 formatSetting(key, value), cycleSetting(key, value, dir=1).
 VR menu press: s[k] = cycleSetting(k, s[k]); menu.setItems(... value: formatSetting(k, s[k]) ...).

Scoreboard: new Scoreboard({width=3.2, height=1.6}); mesh, texture, canvas; set(snapshot | null, extras {names:{near,far}, info, sub, mode}); draw(); dispose().
 Takes MatchScore.snapshot() as is. snapshot=null → practice board.
Callout: new Callout(); object3D; show(text, {sub, color='#fff', seconds=1.6}); update(dt, camera); clear(); active.
VRMenu: new VRMenu({items:[{id,label,value?,tone?:'primary'|'danger'}], title='Paused', footer}); setItems(items); setTitle(title, footer?);
 open(headPose {position, quaternion}); close(); update(aimPoseWorld|null, triggerPressed) -> id|null; object3D (contains the laser); isOpen; hoveredId; hoverChanged.
GameAudio: new GameAudio({volume=0.8, voice=true}); resume(); setVolume(v); setVoiceEnabled(b); setListener(position, forward, up);
 hit({speed, quality:'sweet'|'strings'|'frame'|'throat'|'handle', position}); bounce({speed, surface (id string), position}); net({kind, speed, position});
 crowd('ambient'|'applause'|'bigApplause'|'gasp'|'groan'|'stop'); hush(seconds=12); unhush(); say(text); step({surface, intensity, position}); click(select).

## Round 8 integration: the caption slot

About a dozen producers share the one caption slot in front of you (the
ready step's and the lesson's panels are separate). Before this, any
newcomer cut the current caption after 0.45 s (`MIN_HOLD`), the slot froze
whenever the game was paused (a room check, a held card), and a one-time
notice whose flag was cleared when it was *queued* could be cut and lost.
Now every caption has a class (`src/ui/callout.js` `CAPTION_CLASS`), the
presenter tells the slot when it is between points (`quiet`) and which gap
between points it is in (`gap`, one more at each decided point), and
main.js tells it while the ready step or the lesson runs (`lessonActive`).

| Class | Captions | Rules |
| --- | --- | --- |
| urgent (4) | "Ready…" after a system overlay, "Something went wrong" (both `force`: at once); the Hawk-Eye "CHALLENGE?" prompt; the room's "Step back to the middle of your space" while its hold lasts | take the slot from anything lower after `MIN_HOLD` (forced ones at once); a card or notice they cut comes back after them |
| card (3) | the pre-match / format card, the end screen, the practice and ball-machine summaries, the ball machine's "another round" prompt, the tournament's draw and trophy panels | wait for you; never dropped; one card cuts another after `MIN_HOLD` as before; the trigger OK acts only on the card that is drawn now (main.js `cardDrawn`) |
| call (2) | point calls (OUT, FAULT, ACE …), GAME / SET / MATCH, the score caption before a serve (`now`: only into an empty slot), the serve hint, the toss prompt, Easy's toss hint, the ball machine's first-ball instruction | cut one another after `MIN_HOLD` as before; a call that waited `WAIT_MAX` (2.5 s: held, or behind a higher class) is stale and dropped |
| notice (1) | the coach's suggestion, the blink and stick notices, "Graphics adjusted", "Height set for you", "Floor looks off", "Racket looks tilted?", "Hold B / Y for the menu" | start only between points, never in the ready step or the lesson, at most one in a gap between points; up for at least 3 s or 0.35 s a word; never cut by another notice, never dropped (a call or card that cuts one puts it back, first of its class; `clear()` keeps them); `onDone` runs only once one has been up its whole time, and the one-time flags (`blinkNotice`, `moveNotice`, the Align offer, the graphics note) are cleared there |

The slot ages on real time whenever the pause menu is not open (the
presenter passes the frame's real dt), so a room check or a held card no
longer freezes the caption over it. At match point the coach's suggestion is
a line on the end screen (`card.advice`) rather than a caption the match's
calls would cut. Tests: `test/round8Review.test.js` (A4 / A5: every producer
at once, their order, durations and that nothing is lost; the real-time
ageing; the coach at match point).

## Round 9: text sizes (every style the player reads)

Measured as the angle of the capitals (cap height 0.71 em, 2·atan(h / 2d))
at the distance the text is read from; computed from the code's own
constants by `node tools/text-sizes.mjs` (the same rows the test reads:
`test/round9Polish.test.js`). Floors: **key and body ≥ 1.2°, secondary ≥
1.0°**, nothing a player needs below 1.0°. The boards are *ambient* (≥ 0.6°,
`test/venueUi.test.js`): they repeat what the score caption says before each
serve (1.56°) and the menu's status (1.22°); making the far board's digits
1.0° would need a 6.7 m board, a venue change left for later.

How each was fixed (never by clipping or by shrinking the padding):

- **Lesson panel** (`src/ui/tutorial.js` WARMUP): the plane 1.0 → 1.15 m at
  1.9 m (33.7° wide); the tip at the body's size; kicker 26 → 32 px, footer
  30 → 32 px, the welcome's action 34 → 38 px ("Trigger: start"). With a
  tip the rest's first sentence shows only if it fits beside it whole (a
  line squeezed to 45 % read worse than none); the ready step's key line is
  shorter ("Pull the trigger on your racket hand"). Every card of both
  lessons, both hands, every tip, the ready step and every success card is
  painted in the test: no line condensed below 80 %, nothing over the footer.
- **Cards** (set break, practice, ball machine; `src/ui/callout.js`): 0.96 m
  at 2.2 m → 1.12 m at 1.9 m (`CALLOUT.cardW`, `cardDist`), the canvas 1.5×
  its layout (768 × 696, ~23 px a degree, the Quest 3's own density), the
  kicker 20 → 22 px, the stats label 22 → 24 px; a practice card's tiles at
  least 40 px tall each (five tiles overflowed their 24 px rows: the screenshot
  `cards/card-practice.png`) and the card's canvas 424 → 464 layout px for
  five tiles and a two-line footer.
- **End screen** (`FINAL.font`): names, facts and stats rows 40-44 → 45 px,
  kickers, the names over the stats and a tiebreak's points 24-34 → 38 px;
  the facts line lost its minutes ("Longest rally 38 · Hard court ·
  Beginner") so it is never squeezed; rows 57 → 62 px and the facts and the
  stats' head 6-8 px lower so the 45 px type clears its bars and rules (the
  screenshot of round 9's first try had them touching); the canvas 1280 →
  1408 px for eleven rows, the coach's line and two action rows.
- **Hawk-Eye panel** (`src/world/hawkEye.js` HAWK_TEXT): every word box
  0.055-0.07 → 0.135 of the panel's height (the tag as wide as its word),
  MM as tall as the digits, the digits 0.1 → 0.13, the verdict 0.15 → 0.2
  (the first try left IN no bigger than its tags: the verdict leads again).
- **Ball machine plate** (`src/ui/drillCounter.js`): BALL / IN 0.26 → 0.34 m,
  the target 0.40 → 0.42 m (the plate sizes itself); "A / X: AGAIN".
- Already at the floors: the menu and Your session / Details (42 px, 1.22°),
  captions and instructions, the tournament's panels and the pre-match card
  (46 px, 1.25°).

| Panel | Text | Role | px | Cap height (mm) | Distance (m) | Angle (°) | Round 8 (°) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Lesson panel | key line | key | 60 | 63.8 | 1.90 | 1.92 | 1.67 |
| Lesson panel | ready step question | key | 54 | 57.4 | 1.90 | 1.73 | 1.51 |
| Lesson panel | step title | body | 42 | 44.7 | 1.90 | 1.35 | 1.17 |
| Lesson panel | body | body | 38 | 40.4 | 1.90 | 1.22 | 1.06 |
| Lesson panel | tip | body | 38 | 40.4 | 1.90 | 1.22 | 1.00 |
| Lesson panel | end card choices | key | 44 | 46.8 | 1.90 | 1.41 | 1.23 |
| Lesson panel | action (welcome) | body | 38 | 40.4 | 1.90 | 1.22 | 0.95 |
| Lesson panel | kicker (LESSON · STEP 2 OF 5) | secondary | 32 | 34.0 | 1.90 | 1.03 | 0.72 |
| Lesson panel | footer (Hold A / X: skip …) | secondary | 32 | 34.0 | 1.90 | 1.03 | 0.84 |
| Caption | call (OUT, 15–30 …) | key | 54 | 59.9 | 2.20 | 1.56 | 1.56 |
| Caption | second line (score caption, who serves) | body | 44 | 48.8 | 2.20 | 1.27 | 1.27 |
| Caption | note title | body | 46 | 51.0 | 2.20 | 1.33 | 1.33 |
| Caption | note | body | 44 | 48.8 | 2.20 | 1.27 | 1.27 |
| Instruction | key line | key | 48 | 51.1 | 1.80 | 1.63 | 1.63 |
| Instruction | lines under it | body | 36 | 38.3 | 1.80 | 1.22 | 1.22 |
| Card (set break, practice) | title | key | 32 | 49.7 | 1.90 | 1.50 | 1.11 |
| Card (set break, practice) | kicker over the title | secondary | 22 | 34.2 | 1.90 | 1.03 | 0.69 |
| Card (set break, practice) | rows (label and value) | body | 26 | 40.4 | 1.90 | 1.22 | 0.90 |
| Card (set break, practice) | footer (its actions) | key | 36 | 55.9 | 1.90 | 1.69 | 1.25 |
| Card (set break, practice) | stats row value | body | 26 | 40.4 | 1.90 | 1.22 | 0.90 |
| Card (set break, practice) | stats row label | secondary | 24 | 37.3 | 1.90 | 1.12 | 0.76 |
| Card (set break, practice) | names over the stats | secondary | 22 | 34.2 | 1.90 | 1.03 | 0.76 |
| Card (set break, practice) | practice: big number | key | 92 | 142.9 | 1.90 | 4.31 | 3.19 |
| Card (set break, practice) | practice: its label | secondary | 22 | 34.2 | 1.90 | 1.03 | 0.76 |
| Card (set break, practice) | practice: tile value | body | 34 | 52.8 | 1.90 | 1.59 | 1.18 |
| Card (set break, practice) | practice: tile label | secondary | 22 | 34.2 | 1.90 | 1.03 | 0.76 |
| End screen | banner (YOU WIN) | key | 72 | 64.9 | 1.90 | 1.96 | 1.96 |
| End screen | names, games | body | 45 | 40.6 | 1.90 | 1.22 | 1.09 |
| End screen | facts line, coach line | body | 45 | 40.6 | 1.90 | 1.22 | 1.14 |
| End screen | stats rows | body | 45 | 40.6 | 1.90 | 1.22 | 1.14 |
| End screen | actions, key chips | key | 46 | 41.5 | 1.90 | 1.25 | 1.25 |
| End screen | kicker, MATCH STATS | secondary | 38 | 34.3 | 1.90 | 1.03 | 0.92 |
| End screen | names over the stats | secondary | 38 | 34.3 | 1.90 | 1.03 | 0.82 |
| End screen | tiebreak points | secondary | 38 | 34.3 | 1.90 | 1.03 | 0.65 |
| End screen | tournament lines | body | 46 | 41.5 | 1.90 | 1.25 | 1.25 |
| Pre-match / draw / champion | title | key | 60 | 54.1 | 1.90 | 1.63 | 1.63 |
| Pre-match / draw / champion | every other line | body | 46 | 41.5 | 1.90 | 1.25 | 1.25 |
| Menu (and Your session, Details) | page title | key | 52 | 32.4 | 1.23 | 1.51 | 1.51 |
| Menu (and Your session, Details) | rows, status, footer, text pages | body | 42 | 26.2 | 1.23 | 1.22 | 1.22 |
| Hawk-Eye panel | verdict (OUT / IN) | key | – | 83.7 | 2.30 | 2.09 | 1.56 |
| Hawk-Eye panel | distance (7 MM) | secondary | – | 54.4 | 2.30 | 1.36 | 1.04 (MM 0.65) |
| Hawk-Eye panel | CHALLENGE / REVIEW tag | secondary | – | 41.7 | 2.30 | 1.04 | 0.46 |
| Hawk-Eye panel | CALLED OUT / IN | secondary | – | 41.7 | 2.30 | 1.04 | 0.54 |
| Hawk-Eye panel | OVERTURNED / CALL STANDS | secondary | – | 41.7 | 2.30 | 1.04 | 0.42 |
| Ball machine plate | numbers (7/20, ×3) | key | – | 291.4 | 12.97 | 1.29 | 1.29 |
| Ball machine plate | target (DEEP CROSS) | body | – | 284.6 | 12.97 | 1.26 | 1.20 |
| Ball machine plate | word (BALL / IN) | secondary | – | 230.4 | 12.97 | 1.02 | 0.78 |
| Far scoreboard (31 m) | names | ambient | 92 | 357.2 | 31.48 | 0.65 | 0.65 |
| Far scoreboard (31 m) | score digits | ambient | 116 | 450.4 | 31.48 | 0.82 | 0.82 |
| Side scoreboard (16 m) | names, strip | ambient | 92 | 183.7 | 15.56 | 0.68 | 0.68 |
| Side scoreboard (16 m) | score digits | ambient | 116 | 231.6 | 15.56 | 0.85 | 0.85 |
| Speed display (13 m) | word (KM/H, SPEED) | ambient | 33 | 146.4 | 13.47 | 0.62 | 0.62 |
| Speed display (13 m) | digits (full height) | ambient | – | 437.5 | 13.47 | 1.86 | 1.86 |

Screenshots checked at the longest strings: the lesson's end card
(`tools/shoot.mjs --only warmup`), the Hawk-Eye verdicts (`hawkeye`), the
end screen with the longest opponent name in three tiebreak sets
(`test/venueUi.test.js`, `menus`), the cards and the plate (`drill`,
`menus`), the tournament's panels (`tournament`).

## Round 9: render order (far to near), once and for all

| Order | What | renderOrder | Depth |
| --- | --- | --- | --- |
| 1 | The world (court, venue, players, racket, hands, ball) | 0-11 (opaque, the sky at 10, its glow 11) | tested and written |
| 2 | Shadows and marks on the court (ball shadow 3, the racket's and your blob 2, bounce marks 1, room ring 5, hit flash 5) | 1-5 | tested |
| 3 | Hawk-Eye panel | 898 | tested |
| 4 | Captions and cards (one mesh: calls, notes, instructions, cards, the end screen, the tournament's panels) | 900 | tested |
| 5 | The lesson's panel and its bars | 905 / 906 | tested |
| 6 | The comfort vignette | 950 (`OVERLAY_ORDER.vignette`) | none (screen space) |
| 7 | The pause menu (its status carries the controller-missing note) | 990 | tested |
| 8 | The menu's laser and cursor | 991 / 992 | tested |
| 9 | The fade to black (blinks, re-centres, the session's edges) | 9999 (`OVERLAY_ORDER.fade`) | none |

All of 3-9 are in the transparent pass (renderOrder sorts within a pass).
Round 8 drew the vignette at 9990, over the menu: a frame of it could be
caught over the panel right after the menu opened mid-carry. Now the menu
(depth-tested, the vignette writes no depth) always covers it, `openMenu`
clears it at once (`vignette.reset()`) and it stays clear while the menu is
open; behind a card that waits for you (the lesson's held steps, a waiting
card) only your own stick speed and turning ring it, so a slow glide back
to your spot no longer puts a heavy ring round the lesson's end card. The
fade to black stays on top of everything; a blink is cleared when the menu
opens (round 8) and a fade lasts at most 0.4 s (a blink's dark at most
`BLINK_MAX_DARK` 0.3 s), so the controller-missing note in the menu's status
is readable in every state. Tested: `test/round9Polish.test.js` "render
order".

## Round 9: one term per thing, one way to name a button

| Thing | The word | Not |
| --- | --- | --- |
| How much help | **Play style** (Easy, Assisted, Light, Simulation) | assist level, tier |
| Being carried to the ball | **Auto-move** (On (blink), On (glide), Off) | auto-run, assist move |
| The first-session teaching | **Lesson** | warm-up, tutorial |
| The feeding machine | **Ball machine** | drill (in text), feeder |
| What B / Y opens | **the menu**; a path names the button: *B / Y › Settings › …* (inside the menu, from its first page: *Settings › …*) | pause menu, Menu › |
| The buttons | **Trigger**, **A / X**, **B / Y**, **Hold A / X**, **Hold B / Y** ("Key: what it does" in text; "Key  what" on a chip) | A/X, press trigger |
| Pulling the trigger | **pull** (a second pull confirms: "Restart? Pull again to confirm") | press, click (except Assisted's toss "click") |
| The match's length | **Match length** (Tiebreak to 7, Quick, One set, Best of 3) | sets, format (in text) |
| The opponent | **Opponent** (Beginner · Pemberton …) | difficulty, CPU level |
| The court | **Court** (Hard, Clay, Grass) | surface |
| How it went | **Your session** (and its **Details** for support) | report, diagnostics |
| A score | en dash: 6–4, 15–30, 9–5 | 6-4 |

Copy changes of note (round 9): the lesson's footers "Hold A / X: skip this
step · B / Y: menu", "Hold B / Y: menu", "B / Y: menu"; the welcome's
action "Trigger: start"; the classic lesson's end card "B / Y opens the
menu, with Play style. Help › Lesson runs this again."; "Pull the trigger on
your racket hand"; the notices' and the ball machine's paths "B / Y › …"
(were "Menu › …"); "Pull again to confirm"; "Release the grip, then pull
the trigger."; the plate's "A / X: AGAIN". Still "Menu › …": the coach's
suggestions (`src/game/coach.js`, the playability engineer's file).
