# Round 7: match lengths and the "TennisVR Open" tournaments

Owner's goal: "a high quality professional looking game"; the last
complaint was that it was unplayable for a beginner. Easy and the coach
answer the hitting; this round gives the game structure and a reason to
come back, and makes a first match short enough for a first session (a full
set in VR is 20-40 minutes of real exercise).

Nothing here has been tried in a headset. **The tennis rules below were
written from memory and were not checked against the ITF rulebook or the
Fast4 rules document.**

## 1. Match lengths (`src/game/score.js` FORMATS)

Setting `matchLength` (replaces `sets`; settings version 6). Menu ›
Match › Match length, the landing page's Match length.

| id | label | rules (as implemented) |
| --- | --- | --- |
| `tiebreak` | Tiebreak to 7 (~5 min) | The match is one tiebreak from 0-0: first to 7 points, win by 2 (8-6, 9-7 …). Serving: the first server serves 1 point, then each player 2 in turn. Serve side: deuce court after an even number of points, ad after odd. Ends change every 6 points. It counts as a set won 1-0 (`completedSets [[1, 0]]`, `tiebreaks [[7, 5]]`); everything that shows a score shows its points: "7–5". |
| `quick` | Quick: first to 4 (~15 min) | The Fast4 rules as remembered: one set, first to 4 games (4-0, 4-1, 4-2); **no-ad**: at 40-40 one deciding point wins the game (Fast4 lets the receiver choose the court; here it is always the deuce court, which is where the point-by-point alternation puts it anyway); at **3-3 a tiebreak to 5** with a deciding point at 4-4 (no two-point margin): 5-4 wins, set 4-3. Tiebreak serving 1, then 2 each; ends every 6 points (standard tiebreak rule kept; I am not sure Fast4 changes it). Ends change after games 1, 3, 5. ("Lets are played" from Fast4 is not implemented: a let is replayed as in a normal match.) |
| `one` | One set (~30 min) | Unchanged: first to 6 games by 2, a 7-point tiebreak at 6-6. `new MatchScore()` is exactly this (a test plays 1,200 random points through both). |
| `three` | Best of 3 (~1 hour) | Unchanged: best of three such sets, the deciding set a full set with a tiebreak. |

Defaults: a **new player** gets `tiebreak` (their first match after the
lesson is ~5 minutes), and keeps whatever they choose after that (it is a
saved setting). An existing install migrates `sets: 1 | 3` to `one` /
`three`, so nobody's choice changes; `?sets=3` still works as a URL
override. The AI-vs-AI exhibition on the landing page keeps one set
(main.js passes `format: 'one'`; the pinned fingerprints in
`test/assist.test.js` run that path and pass untouched).

What follows the format, and how:

- **Scoring code**: `MatchScore({format})` with `setGames`, `tiebreakAt`
  (0: the set is a tiebreak from the start), `tiebreakTo`, `tiebreakBy`,
  `noAd`. New: `decidingPoint` (the next point decides the game for either
  player), `tiebreaks` by set, `scoreText(side)` ("6–4  7–6(5)", a
  tiebreak-only "7–5"), a `deciding-point` score event, and `format`,
  `tiebreaks`, `deciding` in the snapshot.
- **Break points**: `isBreakPoint` is now "the receiver wins the game with the
  next point" (identical for ad scoring; at a no-ad deciding point it is a
  break point as well as the server's game point). This feeds the match
  stats' break-point counts and `onPointOver({breakPoint})`, the opponent's
  reactions.
- **Set and match points** (review fix 3): `setPointFor` / `matchPointFor`
  test both sides (they asked `gamePointFor`, which names NEAR first at a
  no-ad 40-40, so the opponent's match point on a deciding point was never
  called); `setPointBoth` / `matchPointBoth` say when both hold it (Quick's
  4-4). With advantage only one side can hold game point: the answers there
  are the older ones exactly.
- **The umpire**: "Deuce, deciding point"; Quick's tiebreak "Four all,
  deciding point, match point both ways"; "Game, set and match to you"
  after a tiebreak-only match (an umpire says that after a match tiebreak
  too).
- **Pressure captions** (game.js `_pressureCall`): DECIDING POINT; a match /
  set point that is also a deciding point says whose it is (yours or the
  opponent's) and "DECIDING POINT", one that both players hold (Quick's 4-4)
  says "MATCH POINT" over "BOTH WAYS · DECIDING POINT". The crowd's set-point
  roar (`_scorePoint`) reads the same getter, so caption, voice and crowd
  agree.
- **Scoreboard**: the side board's tag says TIEBREAK TO 7 / FIRST TO 4 /
  TIEBREAK TO 5; a tiebreak-only match has no set column while it is played
  (the points box is the score) and its points as the column at the end.
- **Match card and end screen**: the intro's Format row is the format's
  rules; the end screen shows a tiebreak-only match's points (7–5), not
  "1–0"; the umpire's final caption uses `scoreText`.
- **Challenges per set** (`REVIEW.perFormat`, our own numbers, not a rule):
  one / three: 3 per set (+1 in a tiebreak) as before; Quick: 2 per set (+1
  in its tiebreak); Tiebreak only: 2 in all.
- **Changeovers**: the score emits `change-ends` as before; the game still
  keeps you at the near end (it never modelled the walk).
- **Session report**: counts points won / lost from the decisions: the
  same in every format (nothing to change).
- **Menus**: Match length on the Match page (Tiebreak to 7 · Quick: first to
  4 · One set · Best of 3). To make room for the Tournament row (8 rows a
  page at most), **Toss assist moved to Help & report** (it is a help, next
  to the Coach; it only matters on Simulation).

Tests: `test/formats.test.js` (11): one == default and three == setsToWin 2
over 1,200 random points with every snapshot and call compared; the
tiebreak format's serving pattern, sides, ends, 7-5, 9-7; Quick's deciding
point (events, texts, calls, deuce court, break point), first to 4, its
tiebreak's serving, 4-4 deciding point, 5-0; three's next-set server after a
tiebreak; TennisGame options / configure / legacy `sets`; the board's round
tag; pressure captions; challenges per format; the opponent hearing a
break point on a deciding point; match stats keeping a tiebreak-only
match's points; the match-over event's score text; the scoreboard's tags. `test/settings.test.js`
covers the migration and the legacy URL value.

## 2. TennisVR Open (`src/game/tournament.js`)

### Design as built

| event | level | home court | QF | SF | F |
| --- | --- | --- | --- | --- | --- |
| Club Open | Beginner | hard | Tiebreak to 7 | Tiebreak to 7 | Quick |
| City Championship | Club | clay | Quick | Quick | One set |
| National Masters | Pro | grass | Quick | Quick | One set |
| TennisVR Grand Final | Legend | hard | Quick | Quick | One set |

- **All four can be entered from the start.** The Tournament page shows
  each with its level and "start here" (the first one without a trophy) or
  "after Club Open / City / National": a recommended order, never a lock.
- **The draw**: 8 players, you in slot 0, three matches to a trophy. The
  seven others come from the tournament's seed: an initial and a surname
  from a list of 40 fictional surnames (the exhibition's Halvorsen and
  Okafor among them; a test checks them against ~50 of the best-known tour
  names), no nationalities, a racket hand (~22 % left-handed), a playing
  style and a shirt colour. **Changed from the brief**: the level's own named
  opponent (Pemberton, Adeyemi, Moretti, Sandoval) is the **top seed** in the
  other half, so the final is likely against the player you know from the
  Opponent menu; it plays the level's own profile ("all-rounder").
- **The other matches** are simulated at once from the seed (no AI-vs-AI
  match is run): a winner by the entrants' hidden ratings (50 ± 22 % per
  rating point, the top seed strongest) and a plausible score in that
  round's format (`simulateScore`: tiebreaks 7-0…7-5 or 8-6…10-8; Quick 4-0…4-2
  or 4-3 with a tiebreak to 5; sets 6-0…6-4, 7-5, 7-6(x); best of 3 with a
  lost set a third of the time). The whole draw follows from the seed; it is
  revealed round by round (a round's other results appear once you have
  played yours; everything once you are out or champion).
- **Per match**: the round's format and the event's court, both changeable
  in the menu before (or during: it restarts the match) without touching
  your saved settings; the **time of day** (the other worker's `time`
  setting, present when I integrated) is set per match: semi-finals at
  golden hour, the final at night; the quarter-final keeps yours. The draw
  and the pre-match card say so ("Next: final · night session", "Semi-final
  · golden hour"), and Sound & display › **Time (this match)** shows and
  changes the light in use; once you change it during a tournament, that
  light is kept for its later rounds and for Play it again (`current.time`),
  your saved Time of day untouched (review fix 10).
- **The opponent in the game**: `TennisGame` options `farHanded`,
  `farStyle`, `names`, `round`; the presenter rebuilds the far body only
  when the hand or kit changes (`setFarPlayer`, between matches, then
  `warmGPU`), behind the venue's fade (review fix 14, below).
- **Flow in the headset** (`src/app/tourFlow.js`, main.js gives it its side
  effects; the round 7 review's changes are in section 3):
  1. Menu › Match › **Tournament** (the row's value: "Semi-final vs Okafor",
     "Replay: …", or "Club Open · win a trophy"), or the landing page's pick
     (starts when you press Enter VR, after the lesson on a first session).
  2. **The draw** (a panel, below) with your next match and its light under
     it ("Next: semi-final · golden hour") and "A / X Play · B / Y Menu";
     the game is held until A / X.
  3. **The pre-match card** (a panel at the draw's sizes): "Semi-final ·
     golden hour", the event, the opponent and hand, style, format, court,
     who serves; the first match you ever play in a format adds "How it
     works" in two lines ("First to 7 points, win by 2" / "Serves: 1, then 2
     each"). It stays up until A / X, a trigger or your toss (the game waits
     for your serve anyway; when the opponent serves first the game is held
     until then).
  4. The match: the side board's tag says the round ("SEMI-FINAL", "FINAL ·
     SET 2", "QUARTER-FINAL · TIEBREAK"); the far name is the entrant's.
  5. **After a win**: the end screen as "THROUGH TO THE SEMI-FINAL" under
     "QUARTER-FINAL · CITY", its facts line "Next: semi-final vs H. Pereira",
     "A / X Next match · B / Y Menu" (these lines at the panels' 46 px). **Changed from the brief**: this is
     the end screen itself (with the match's stats), not a second card after
     it: one card to act on. A / X shows the updated draw, then the match.
  6. **After a loss**: "WELL PLAYED", "Your best here: semi-final", "A / X
     Play it again · B / Y Menu"; the menu's first page has Play it again /
     Leave tournament, and Tournament › View the draw shows the draw with
     "Lost the semi-final to H. Pereira" and the same two actions. The best
     round is kept.
  7. **The final won**: the end screen "CHAMPION!" and the **trophy
     moment**: the crowd's big applause twice (existing `audio.crowd`
     cues), the stands' cheer (`world.cheer`), gold sparks bursting high in
     front of you for 7 s (a second `DrillTargets` mesh with no zones: the
     existing instanced spark path; +1 draw call while it lasts, none in a
     rally), and the opponent's raised hand (the existing "apology"
     celebrate pose, held 5 s through a new `AIPlayer.setReaction` hook) as
     a gracious loser. A / X: the **champion panel** (your path: round,
     opponent, score; your totals: points won, winners, aces, minutes) with
     "A / X Next: <the next event> · B / Y Menu". The trophy is recorded.
- **Trophy cabinet**: Tournament › Trophies (each event: stars and
  "champion", or the best round); the landing page's line ("3 trophies ·
  Club Open ★ · City Championship ★★") and a "Continue: semi-final vs …"
  line for an unfinished one.
- **Interplay**: Easy / Assisted / the coach work as in any match (the
  coach object carries over between matches). The coach's "ready for more"
  in a tournament points to the next event ("You're ready for more: After
  this one, the City Championship"); in the Grand Final it says nothing.
  Practice mid-tournament: choosing another mode leaves the tournament match
  for a normal game; the tournament waits at the same match, which starts
  again from 0-0 (an abandoned match is never scored).

### The state machine

```
idle --start(id, seed)--> playing(QF)
playing(r) --win--> playing(r+1) | champion (r = F: trophy +1, current dropped)
playing(r) --loss--> lost(r) (best round kept) --replay--> playing(r) (0-0)
                                               --leave--> idle
playing --leave--> idle
playing --(abandon: practice, restart, session end)--> playing (same match, 0-0)
```

`src/app/tourFlow.js` adds the flow's waits: `hold` (a panel up, the game
paused, the panel on real time and shown again while held), `await`
('play' | 'resume' | 'replay' | 'close' | 'champion' | 'intro': what A / X
does then), `after` (the last match's outcome: what A / X does on its end
screen). A tournament game carries `opts.tourKey` (`event:seed:round`); a
result counts only when it is the tournament's `matchKey`.

### The record (`localStorage['tennisvr.tournament']`)

```js
{ v: 1,
  current: null | { id, seed, round: 0..2, status: 'playing' | 'lost',
    results: [{ won, text, opp, points: [won, played], aces, winners, minutes }],
    formats: { qf?, sf?, f? }, surface: null | 'hard' | 'clay' | 'grass',
    time: null | 'day' | 'golden' | 'night' },  // (review fix 10: the light you chose)
  trophies: { club?: { count, best }, city?: …, national?: …, grand?: … } }
// best: 0 quarter-final, 1 semi-final, 2 final, 3 champion; no dates
```

`validateRecord` (like the coach's store): a non-object, an array or another
version is a fresh record; counts clamped to 0-999, best to -1..3, texts cut
to 32 characters, unknown events / formats / courts / keys dropped; results
must be wins then at most one loss (else `current` is dropped); round and
status are derived from the results, never trusted; a champion's results
are no current tournament. **Writes only from a real headset session**:
`storeTournament(storage, tour, mode, renderer.xr.isPresenting)`
(`src/app/tourFlow.js`, the only path main.js stores through; it applies
`keepsBests`, the drill bests' guard), so the desktop robot, `?fakexr` and
the tests never write it (the screenshot scenario checks storage stays
empty; `test/round7Fixes.test.js` tests the function main.js calls).

### Styles (`STYLES`) and their evidence

A style is a function that edits a deep copy of the level's profile before
the surface's changes (`resolveProfile(skill, surface, style)`, a 3-line hook
in `src/ai/profiles.js`; `AIPlayer.setStyle` / `setReaction` are two small
methods in `src/ai/aiPlayer.js`: the only src/ai changes). Legs, reaction
and judgement are never touched.

| style | what changes |
| --- | --- |
| all-rounder | nothing (the level's own player) |
| big server | first serve +8 % pace, flatter, more T / wide; first-serve error ×1.1, rally error ×1.05; a little serve-and-volley |
| counter-puncher | 0.5 m deeper base (+0.4 m max behind), rally pace ×0.92, risk ×0.6, defensive pace +0.06, more lobs, never rushes the net |
| net-rusher | +0.3 approach chance, +0.12 serve-and-volley, approaches from 1 m deeper, a touch more aggressive, rally error ×1.04 |
| pusher | rally pace ×0.86, error ×1.06, risk ×0.4, deeper and wider margins, rarely to the open court |

Evidence (`node tools/style-stats.mjs`): each style against the level's
own profile, AI vs AI headless (test/helpers/headlessMatch.js), hard court,
6 seeds × 150 points (the style on the far side on even seeds, the near side
on odd ones), the style's share of the points; band 50 ± 5 %:

| level | big server | counter-puncher | net-rusher | pusher |
| --- | --- | --- | --- | --- |
| Beginner | 48.2 | 49.7 | 50.1 | 45.9 |
| Club | 50.8 | 49.0 | 51.6 | 50.1 |
| Pro | 50.8 | 51.6 | 48.8 | 49.4 |
| Legend | 50.3 | 49.2 | 48.9 | 48.8 |

(900 points a cell: one standard error is 1.7 points. Tuning runs on the
way: the first pusher took 58.7 % at Club and the first counter-puncher
54.6 %; 12-seed runs of the final pusher gave Club 49.8 %, Pro 48.8 %. The big server, counter-puncher and net-rusher cells are from the same 6 × 150 protocol with their final numbers; the pusher row was re-run after its last change.) The ladder
numbers in ai.md / physics-realism.md are level vs level with the levels'
own profiles: unchanged. `test/tournament.test.js` runs a quick sample (each
style at Club, 2 seeds × 90 points, ±13 points) and checks the styles keep
the level's legs and identity.

### Panels and type sizes

The draw and the champion panel are painted on the end screen's canvas
(1024 px wide, once, between matches: `card.paint`, a small generalisation
in `src/ui/callout.js`) and shown 1.3 m wide at 1.9 m. Capital height =
font px × 0.71 × 1.3 / 1024; angle = 2·atan(h / 2d):

| text | font px | cap height | angle |
| --- | --- | --- | --- |
| the smallest line anywhere on them (round heads, formats, kickers, keys, tile labels) | 46 | 41.5 mm | 1.25° |
| names, scores | 48 | 43.3 mm | 1.31° |
| tile values | 52 | 46.9 mm | 1.41° |
| the event's name | 60 | 54.1 mm | 1.63° |

The test paints both panels through a context that records every font and
asserts none is under 46 px. Since the review (fix 11) the **pre-match
card** is a panel of its own at these sizes (`paintIntro`: rows 48 px,
headings and chips 46 px, the title 60 px: 1.25-1.63°; it was the match
intro's 26 px rows on 0.96 m at 2.2 m, 0.90°), and the **end screen's
tournament lines** (kicker, the next-match line, the A / X and B / Y chips:
`card.tourLines`, `TOUR_FINAL` in callout.js) are 46 px on its 1024 px
canvas, 1.3 m at 1.9 m: 1.25° (they were 26-34 px: 0.71-0.92°), the facts
line in full white. Words are cut to fit (a short event name in the kicker,
"Play" / "Continue" / "Resume" on the draw's chips with the round and its
light on the line above them), never a smaller font. The end screen's
match stats keep their sizes (~1.06°). An ordinary match's card says
"EXHIBITION MATCH" and its end screen "MATCH OVER" (they read "TennisVR
Open · Final" before: fix 12); the first ordinary match in a format also
gets the panel with its explanation (`formatIntroCard`).

Uploads: a panel is painted and uploaded when it starts (the end screen's
canvas, already on the GPU from warmGPU); a new far body (a left-hander, a
kit) is built and uploaded when a match is set up, between matches; nothing
in a rally or a toss. The scoreboard's round tag is part of the strip
repaint that already happens between points.

### Tests

`test/tournament.test.js` (14): the draw (8 entrants, the level's star as
top seed, no real names, deterministic, left-handers and every style turn
up); simulated scores well formed in every format (2,000); the bracket
(deterministic, revealed round by round, your opponent = the draw's,
champion and out cases; 4 events × 40 seeds); the state machine (start,
format / court choice, through, out, replay, leave, champion, trophies, the
best round, resume from JSON); the record's validation and clamping;
the write guard; the styles (identity, legs untouched, the game passes
style and hand to its far player) and a quick in-band sample; the panels'
type sizes; the pre-match and end-screen fields; the menu rows (Match page,
Tournament page with none / one on, confirm on Leave, a tournament match's
own length and court, the match-point rows after a win and a loss); the
presenter's end screen for a tiebreak-only final, the trophy moment (+1
draw, gone after 7 s, two roars), the far body's rebuild; the gracious
loser; the coach's suggestion pointing to the next event.

`test/round7Fixes.test.js` (16): one or more tests per review finding,
below.

`tools/shoot.mjs --only tournament` (fake XR through main.js): the Match
page and its Tournament row, the Tournament page, the draw, the pre-match
card (the format explained), the side board's round, the Tournament page
mid-match, the restart's and the length's confirm, Time (this match), a
win, a loss, the draw after the loss, the semi-final's card at golden
hour, a new session's continue draw, the far body's rebuild timed, the
trophy moment and its sparks, the champion panel, the trophy cabinet, the
landing page's line from a stored record and its confirm before another
event replaces it; flat copies of every panel's canvas.

### Round 7 review fixes

Two reviewers read the round's diff; each finding was re-checked, fixed at
its root and tested in `test/round7Fixes.test.js` (the flow that was inline
in main.js is `src/app/tourFlow.js` now, so it can be). In short:

| # | finding | fix |
| --- | --- | --- |
| 1 | "Restart match" (or the lesson) after a won match replayed it and recorded it as the next round; after a loss the replay's result was dropped | a tournament game carries `opts.tourKey` (`event:seed:round`); `Tournament.finish(res, key)` records only the current match's; Restart / Play again in a tournament game start the match the tournament is at (`restartMatch`), replay a lost one, or go to a normal match when none is on |
| 2 | the Tournament page's first row restarted the match in play at 0-0; Length / Mode mid-match dropped it silently | mid-match the first row is **Back to the match** (closes the menu); **Restart this match** confirms; Length (either page) and Mode ask first ("Again to restart" / "Again to leave match" in red, with the value they would take; the second pull applies it) |
| 3 | Quick: the opponent's set / match point on a deciding point never called | `setPointFor` / `matchPointFor` test both sides; `matchPointBoth`: "MATCH POINT · BOTH WAYS · DECIDING POINT", the umpire "Four all, deciding point, match point both ways" |
| 4 | the result was recorded with the end screen, 4 s of play after match point: Exit VR / a menu row in between lost it | recorded at the point that ends the match (`presenter.onMatchDecided`, the 'score' event), once |
| 5 | the warm-up lesson mid-tournament ran on the tournament's game | `startWarmup` leaves the tournament game first (progress kept) |
| 6 | a landing-page pick silently replaced an unfinished tournament | the page asks ("You are in the semi-final of the City Championship. Start the Club Open instead?", Keep is the default); without the confirm the session continues the current one |
| 7 | after the trophy the Length / Court rows did nothing | "a tournament game" (`inMatch`) needs a current tournament; a setting or Play again on the final's game goes to a normal match |
| 8 | Exit VR and back: the tournament silently dropped | a new session with a tournament on starts on its draw: "Next: semi-final · golden hour", A / X Continue · B / Y Menu |
| 9 | "View the draw" after a loss: a 600 s panel with no way out; a held panel could time out and leave the game held with nothing on screen | after a loss: A / X Play it again · B / Y Menu; every held panel has both; a held panel is shown again (`tick`) whenever it is gone and the menu is closed |
| 10 | the semi-final's golden hour and the final's night unexplained; Time of day showed the saved value | named on the draw and the pre-match card; **Time (this match)** on Sound & display shows and changes the light in use, kept for the rest of the tournament (`current.time`), your saved one untouched |
| 11 | the pre-match card at 0.90°, 7 s, nothing held; the end card's tournament lines 0.71-0.92° | both at the panels' 46 px (1.25°); the pre-match card stays until A / X, a trigger or your toss (held when the opponent serves first); the first match in a format explains it (`FORMAT_EXPLAIN`, `localStorage['tennisvr.formatsSeen']`) |
| 12 | an ordinary match's cards read "TennisVR Open · Final" | "EXHIBITION MATCH", "MATCH OVER" |
| 13 | the write guard's test only unit-tested `keepsBests` | `storeTournament(storage, tour, mode, presenting)` is what main.js stores through; the test runs it |
| 14 | `setFarPlayer` + `warmGPU` in the 0.15 s fade at each match start | measured (below); now behind the venue's fade, fully dark, and the old body is freed after the new one compiled (no program linked again) |
| 15 | Exit VR inside that fade left the night / golden venue on the desktop page | `venueSetter` (`src/app/venue.js`): the newest call wins, the session's end cancels a pending change |
| 16 | the big venue screens do not show the round | not changed: the big board draws only the two score rows (scoreboard.js) and the stadium's screens are a baked atlas (src/world): no one-line hook; the side board's tag has it |

**Fix 14, measured** in the fake-XR page (headless Chromium, software GL,
`?debug` profile): building a new far body took 12-17 ms and `warmGPU`'s
compile 2-7 ms with one program linked each time (the old body's
`dispose()` freed the shared program first), 30-40 ms in all with the 2D
page's buffer draw, 18 vertex buffers and 2 textures uploaded. A headset is
slower still. Now (`__tvr.farLog`, the scenario fails otherwise): the
rebuild runs inside the venue's fade when it is fully dark (opacity 1 in
both measured runs), 34.7 and 19.8 ms, no program linked; a dropped frame
there is a black one. Spreading the build over frames (as the startup
warm-up spreads its uploads) was not needed once it is out of sight.

### Not done / untested in a headset

- Nothing seen in a headset: the panels' size and distance, the sparks at
  night, whether "A / X" on a panel is discovered without being told.
- The big venue screens (src/world, another worker's) carry no round name:
  the round is on the side board's tag; the big board shows only the two
  score rows (review finding 16: no low-risk hook, left).
- The pre-match card's hold, the "continue" draw on a new session and the
  landing page's confirm were seen in the fake headset and the 2D page
  only.
- The bracket is a draw sheet (one row a match, round by round), not a
  drawn tree: a tree at >= 1.2° type did not fit 1.3 m.
- Fast4's "receiver chooses the side" and "lets are played" are not
  implemented (see the table).
