# Ball physics and opponent realism (round 2 report)

**Why.** The owner asked that "the movement of the shots is exactly how real
life tennis is", and wants the game to feel more professional. This pass has
two parts:

- **Part A** checks the ball physics (`src/physics/*`) against published
  measurements. It flies representative shots through the game's own
  simulator and compares them with published figures.
- **Part B** measures the computer opponent (`src/ai/*`) against tour norms,
  level by level, and retunes it to play recognisable patterns.

Only one physics parameter was wrong: how clay bounces a ball dropped
straight down. It is fixed. The AI changed much more: before this pass the
Pro and Legend ended **78–89 % of points with winners** (the tour figure is
about 33 %), and their landing scatter was less than half of what has been
measured for advanced players.

**Reproduce**

| What | Command |
| --- | --- |
| Courts, lift and shot tables below | `node tools/physics-audit.mjs` |
| AI statistics per level (`--levels club,pro`, `--json` also work) | `node tools/ai-stats.mjs --points 250 --seed 1 --surface hard` |
| Published figures held as bands | `test/physicsReference.test.js` (physics), `test/aiRealism.test.js` (AI) |

**About the sources.** The build environment could not open web pages. Every
figure below comes from search-engine extracts of the cited paper or page. The
links are at the end. Where an extract was ambiguous, the text says so.

---

## Part A: ball physics

### The model, unchanged in structure

- **Flight.** RK4 at the game's 2 ms sub-step, with gravity, drag and
  Magnus lift:
  - C_D = 0.55;
  - C_L = S/(2S+1), capped at 0.35;
  - spin decay dω/dt = −0.0067 |v| ω.
- **Bounce.** The Cross grip/slip model:
  - an effective vertical coefficient of restitution (COR) that falls with
    impact speed;
  - a sin⁴θ loss at near-normal incidence;
  - per court: vertical COR e, sliding friction μ and horizontal COR e_x.

### Aerodynamics

| Quantity | Ours | Published | Source | Verdict |
| --- | --- | --- | --- | --- |
| C_D (new ball) | 0.55 | 0.507 ± 0.024 in free flight; 0.6–0.66 in wind tunnels | Cross & Lindsey 2014; Goodwill, Chin & Haake 2004 | Between the two; kept. The direct in-play checks of drag (below) match. |
| C_L at S = 0.1 / 0.3 / 0.5 / 1.0 | 0.083 / 0.187 / 0.250 / 0.332 | Stepanek fit 0.085 / 0.189 / 0.251 / 0.333 | Stepanek 1988 (via Scholte 2017); Cross & Lindsey S/(2S+1) | Within 0.003 up to S = 1 |
| C_L at S = 1.5 | 0.349 (cap) | 0.374 | as above | Capped on purpose; S > 1 does not occur in play |
| Drag check: flat serve, speed at the bounce ÷ launch | 0.70 | 0.69 (46.5 → 31.9 m/s) | Rioult et al. 2015 (Hawk-Eye) | ✓ |
| Drag check: rally ball speed at the bounce | 21.6 m/s (pro forehand, 120 km/h) | 21.6 m/s mean | Cross 2019 (Hawk-Eye) | ✓ |

### Courts (ITF tests run through our bounce)

The Court Pace Rating test bounces a ball at 30 m/s, 16°, with no spin:
CPR = 100(1 − μ) + 150(0.81 − e). The drop test releases a ball from 2.54 m;
the ITF requires 1.35–1.47 m of rebound on a rigid floor.

| Court | e at 16° | μ | CPR | Published class | Drop rebound, before → after | Published |
| --- | --- | --- | --- | --- | --- | --- |
| Hard | 0.798 | 0.60 | 41.9 | Medium-fast 40–44 (ITF); e_y about 0.75 near normal (Cross 2008) | 1.405 → 1.405 m | 1.35–1.47 m on a rigid floor |
| Clay | 0.827 | 0.745 | 22.9 | Slow ≤ 29; μ up to 0.9 (Cross 2008); e_y up to 0.9 on an oblique bounce (Cross 2003) | **1.512 → 1.318 m** | No higher than the rigid floor (see below) |
| Grass | 0.778 | 0.58 | 46.9 | Fast ≥ 45; e_y 0.6–0.75 (Cross 2008) | 1.335 → 1.335 m | Lower than hard |

At 16° the clay ball leaves at 18.9 m/s and 21.3°, against 21.0 m/s and 18.3°
on hard. That is slower and steeper, which is the "slower, higher bounce" in
the published descriptions of clay.

### The clay claim, settled

Finding 13 of the round-1 audit said clay's high bounce came from a higher
coefficient of restitution rather than from friction. Its evidence was a
2.54 m drop rebounding 1.495 m on clay. The sources settle it like this:

- **Clay's high vertical COR at an oblique bounce is real.**
  - Cross (2003) measured e_y up to 0.9 for an oblique bounce on a slow
    court; slow courts are "fast" vertically.
  - Cross (2008) explains why: the ball digs a dent in the loose top layer,
    and the front of the dent deflects it upward. Clay's slowness comes from
    friction (μ up to 0.9).
  - Our model already had both: μ 0.745 makes clay slow (CPR 22.9); e 0.83
    makes it bounce higher.
  - So this part of the claim was wrong, and changing it would have made
    clay play wrong.
- **The drop test was wrong.**
  - Dropped straight down there is no dent front to deflect the ball, and a
    clay court absorbs at least as much as the rigid floor of the ITF test.
    The ITF rates courts' vertical rebound relative to that rigid floor.
  - Our clay returned 1.51 m: more than the rigid floor (1.40 m) and above
    the ITF ball's own 1.35–1.47 m range.
- **Fix** (`src/physics/bounce.js`):
  - Clay gets its own near-normal loss, `BOUNCE_TUNING.normalLossBySurface =
    { clay: 0.09 }`. The default stays 0.035.
  - The loss scales with sin⁴θ, which is 0.006–0.06 for the 16–30° bounces
    of play. So the CPR (22.9), serves and rally balls are unchanged to
    within 0.01 m.
  - The drop now rebounds 1.318 m (94 % of hard). Lobs that land at 40–50°
    bounce a little lower on clay than before:

| Lob on clay | Apex after the bounce, before → after |
| --- | --- |
| Topspin | 2.35 → 2.30 m |
| Defensive | 2.96 → 2.83 m |

  Even after the fix, every clay bounce still comes up higher than on hard.
- **The other number in finding 13** (a 200 km/h flat serve reaching 2.92 m
  on clay against 2.16 m on hard) is not reproduced by our current model.
  - A 190 km/h, 1220 rpm flat serve reaches 1.19 m after the bounce on clay,
    1.08 m on hard and 1.03 m on grass. It crosses the baseline at 1.08,
    0.97 and 0.93 m.
  - That is about 10 % higher on clay, which is plausible.

### Representative shots (hard court)

Each shot uses a published speed and spin. The game's own solver
(`solveShot`) aims it at a typical target, and `BallSim` then flies it on
each court at the 2 ms sub-step. Nothing is tuned per shot.

Every hard-court value is identical before and after this pass; only clay
bounces changed (see above). All shots land within 0.1 m of their target.

| Shot (launch) | Ours | Published | Source | Verdict |
| --- | --- | --- | --- | --- |
| Flat 1st serve 190 km/h, 1220 rpm, axis 65.6° | Over the net at 1.18 m; into the court at 133 km/h and 12.3°; off it at 102 km/h; speed kept to the bounce 0.70 | Net height median 1.42 m (IQR 1.26–1.60), all serves; speed kept 0.69 | Kovalchik & Reid 2017; Rioult et al. 2015; spin and axis from Sakurai, Reid & Elliott 2013 | ✓ (flat first serves are the lowest serves) |
| Slice 1st serve 167 km/h, 2220 rpm, axis 68.4° | Net 1.20 m; lands 1.0 m inside the box, wide | IQR 1.26–1.60 m | Kovalchik & Reid 2017; Sakurai, Reid & Elliott 2013 | ✓ |
| Kick 2nd serve 147 km/h, 3210 rpm, axis 54.5° | Net 1.28 m; kicks 2.3° sideways off the court; up to 1.28 m after the bounce | Second serves clear higher than the median (1.42 m) | Kovalchik & Reid 2017; Sakurai, Reid & Elliott 2013 | **Lowest edge** of the band (≥ 1.26 m) |
| Pro topspin forehand 120 km/h, 2750 rpm, cross | Clears the net by 0.86 m; lands 2.6 m inside at 21.6 m/s and 18.0°; leaves at 19.0° (grips); 0.76 m high at the baseline, 0.93 m one metre behind it | Clearance mostly 0.5–0.8 m (Nadal 0.78 m); incidence 18.9 ± 8.5°; rebound 0–10° steeper; 21.6 m/s; rally contact height 1.08–1.22 m | On the T 2016; Lane et al. 2016; Cross 2019; ATP/Infosys 2023; speed and spin from ATP/TDI 2024 (117–122 km/h, 2708–2844 rpm) | ✓; height at the baseline at the **low edge** (players take it higher, further back) |
| Pro topspin backhand 107 km/h, 1900 rpm, cross | Clears by 1.00 m; lands at 19.8°; leaves at 21.8° | Tour backhand clearance about 0.73 m | ATP/Infosys (Medvedev, 2024); TDI 2024 (66–68 mph, 1775–1977 rpm) | In band; clears higher than the average because of the 2.6 m-inside target at this pace |
| Club forehand 95 km/h, 1500 rpm | Clears by 0.76 m; lands at 19.9° | — | — | Plausible |
| Flat drive 145 km/h, 900 rpm, down the line | Clears by 0.24 m; slides; 0.37 m at the baseline | The flattest hitters clear by 0.55–0.6 m on average | On the T 2016 | ✓ (a flat outlier on purpose) |
| Slice backhand 95 km/h, −1500 rpm | Clears by 0.39 m; slides; up to only 0.59 m after the bounce (topspin forehand: 1.08 m) | A backspin ball skids and stays low | Cross 2019; Cross 2008 | ✓ |
| Topspin lob 2500 rpm, 3.4 m over the net | 29° launch; 4.4 m apex; 1.63 s flight; lands at 40°; up to 2.2 m after the bounce | — | — | Plausible |
| Defensive lob 600 rpm, 5 m over the net | 39° launch; 6.0 m apex; 2.08 s flight; lands at 50° | — | — | Plausible |
| Drop shot 45 km/h, −2000 rpm, from 2 m inside the baseline | Lands 2.3 m past the net; checks up (leaves at 57°); 1.1 m apex after the bounce | — | — | Plausible |

On every court the heavy topspin forehand grips and leaves at nearly the same
pace: 60–61 km/h off hard, clay and grass. A flat or sliced ball slides, and
clay takes more pace off it: the flat drive leaves at 72 km/h off hard and
67 km/h off clay. Cross (2019) found the same: topspin hides the court's speed.

---

## Part B: the computer opponent

### How it was measured

`test/helpers/aiStats.js` (`StatsMatch`) records every shot of seeded
same-level AI-vs-AI matches on the headless runner. It counts what a stats
sheet would:

- **Point endings.** Winners include aces. An error counts as unforced when
  the pressure the opponent's ball put on the hitter was below 0.6, and
  never on the return of a first serve. (Rounds 1–2 counted the hitter's
  whole pressure measure, which includes what the hitter itself went for and
  frame mishits; round 3 counts those errors as unforced, as a charter
  would. The round-3 section gives both.)
- **Rally length**, in the ATP 0–4 / 5–8 / 9+ bands.
- **Serve:** first serves in, points won behind the first and second serve,
  and placement.
- **Direction of rally groundstrokes hit from a corner** (|x| ≥ 1.3 m):
  cross-court, down the line or middle.
- **Shot mix:** slice, lob, drop shot and approach.
- **Court position:**
  - where the receiver stands when the opponent strikes;
  - contact depth;
  - short balls attacked;
  - what a stretched player plays.

The tables are **means of four seeds × 250 points**, with the round-1 AI
("before", the same tree with `src/ai` from 3948bc6) against this pass
("after").

### Hard court, against tour norms

**Point endings and rallies**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners, incl. aces | ~33 % (MCP men 32.5 %; RG/USO 2015 33.8 %) | 37 → 39 % | **78 → 50 %** | **89 → 56 %** |
| Unforced errors | ~33–46 % (MCP 45.8 %; RG/USO 32.9 %) | 30 → 29 % | **8 → 25 %** | **2 → 17 %** |
| Forced errors | ~22–33 % | 30 → 31 % | 10 → 23 % | 7 → 25 % |
| Unforced errors per rally shot | ~8 % of all shots (WTA); ~10 % on cross-court forehands (ATP average; Djokovic 7 %) | 6 → 6 % | 2 → 6 % | 1 → 4 % |
| Aces per point | ~8–10 % | 3 → 4 % | 10 → 10 % | 17 → 10 % |
| Double faults per point | ~2–3 % | 3 → 1 % | 3 → 3 % | 2 → 3 % |
| Rally 0–4 / 5–8 / 9+ | 70 / 20 / 10 (AO 2015); 59 % within 4 (Slams, 2024 study) | 54/27/19 → 51/29/20 | 58/26/16 → 64/23/13 | 63/25/12 → 65/24/11 |

**Serve**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| First serves in | ~60–65 % | 56 → 53 % | 61 → 60 % | 60 → 63 % |
| Points won behind 1st / 2nd serve | ~70–75 % / ~51 % (ATP) | 57/47 → 58/49 | 73/48 → 69/52 | 82/55 → 70/51 |
| Serve placement T / body / wide | ~45 / 15–20 / 35–40 | 38/30/31 → 38/32/31 | 44/22/34 → 41/23/36 | 45/17/38 → 45/18/37 |
| 1st serve speed (mean, flat and slice) | ATP ~185–200 km/h | 136 → 136 km/h | 160 → 172 km/h | 177 → 182 km/h |

**Shot mix**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| From a corner: cross / line / middle | 69 / 19 / 12 (ATP backhand from the ad lane, TennisOne) | 42/23/34 → 47/20/34 | 47/26/27 → 50/21/29 | 47/26/27 → 49/23/29 |
| Slice share of groundstrokes | A minority | 16 → 17 % | 20 → 10 % | 22 → 11 % |
| Lob / drop shot per rally shot | 1–3 % | 0.3/0 → 0.9/0.3 % | 0.5/0 → 1.7/1.3 % | 0.7/0.1 → 2.6/1.1 % |
| Forehand / backhand launch speed | ATP/TDI 117–122 / 106–109 km/h | 91/86 → 91/86 | 103/99 → 103/94 | 109/105 → 109/99 |

**Net play**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Points with a net approach (won) | ~10–15 % of points; 65–70 % won (Tennis Abstract) | 6 → 8 % (53 → 47 %) | 13 → 14 % (66 → 57 %) | 13 → 22 % (68 → 62 %) |

**Position and choices**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Short balls attacked or approached | Attack them | 54 → 61 % | 55 → 64 % | 73 → 65 % |
| Stretched balls played defensively (slice, high ball, lob) | Defend | 81 → 79 % | 91 → 88 % | 95 → 86 % |
| Recovery: m behind the baseline when the opponent strikes | Elite rally from behind it (Reid et al., AO 2012–14 Hawk-Eye) | 0.62 → 0.81 | 0.67 → 0.93 | 0.55 → 0.78 |
| Contact: m behind the baseline | — | 0.16 → 0.17 | 0.16 → 0.12 | 0.05 → 0.01 |

**Bounces**

| Metric | Tour norm (source) | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| In-play bounce: in / out angle, incident speed | 18.9° / 23.1°, 21.6 m/s (Lane 2016; Cross 2019) | 23.4/26.2° → 23.3/26.3°, 18.1 → 18.2 m/s | 21.4/23.8° → 21.6/23.5°, 20.7 → 21.4 m/s | 20.6/23.0° → 20.8/22.6°, 22.6 → 22.7 m/s |

The Beginner is **bit-identical** on every metric:

| Metric | Beginner (hard) |
| --- | --- |
| Winners | 15 % |
| Unforced / forced errors | 44 / 39 % |
| Rally mean (0–4 / 5–8 / 9+) | 4.4 (64 / 24 / 12) |
| Serve T / body / wide | 24 / 57 / 19 |
| Recovery behind the baseline | 0.40 m |

Its FEEDING table in `profiles.js` is untouched.

### Clay and grass (four-seed means)

| Metric | Pro clay | Pro grass | Legend clay | Legend grass |
| --- | --- | --- | --- | --- |
| Winners | 76 → 43 % | 80 → 52 % | 86 → 48 % | 88 → 57 % |
| Unforced errors | 8 → 26 % | 7 → 23 % | 3 → 26 % | 3 → 18 % |
| Aces | 7 → 5 % | 13 → 10 % | 10 → 5 % | 21 → 13 % |
| Rally mean (9+ share) | 7.7 → 6.8 (33 → 28 %) | 4.7 → 4.6 | 6.1 → 6.5 (22 → 25 %) | 4.1 → 4.4 |
| Recovery behind the baseline | 1.46 → 1.75 m | 0.36 → 0.68 m | 1.25 → 1.60 m | 0.28 → 0.55 m |
| Drop shots | 0.5 → 1.4 % | 0 → 0.7 % | 0.5 → 1.7 % | 0 → 0.8 % |
| Net points | 10 → 10 % | 24 → 22 % | 8 → 15 % | 24 → 35 % |

This matches the published pattern: clay has longer rallies, deeper
positions, more drop shots and fewer aces; grass has more net play and more
aces. For comparison, Tsitsipas's clay backhands were 10 % inside the
baseline, 47 % within 2 m behind it and 43 % beyond 2 m (ATP/Infosys).

### What changed in the AI, and why

**1. Accuracy (`err`, `neutralErr`)**

| Level | err.dir | err.elev | err.speed | err.spin | neutralErr |
| --- | --- | --- | --- | --- | --- |
| Pro | 1.0 → 1.85 | 0.47 → 0.92 | 0.024 → 0.035 | 0.085 → 0.09 | 0.01 → 0.025 |
| Legend | 0.65 → 1.6 | 0.31 → 0.8 | 0.016 → 0.031 | 0.075 → 0.08 | 0.005 → 0.02 |

- Measured on a neutral cross-court forehand at pressure 0.3, the mean
  distance from the target went:
  - Pro: 0.98 → 1.66 m (out 0 → 3.8 %);
  - Legend: 0.68 → 1.50 m.
- Delgado-García et al. 2019 measured 1.23 m (forehand) and 1.64 m
  (backhand) for advanced players. Landlinger et al. 2012 found elite
  players no more accurate than high-performance ones, only faster.
- Calibrated calm neutral error, over 2000 feeds:

| Level | Before | After |
| --- | --- | --- |
| Pro | ~1 % | 2.4 % |
| Legend | ~0.5 % | 2.0 % |

  Club (4.2 %) and Beginner (8.4 %) are unchanged.
- This is the main reason winners fell from about 80 % to about 50 % of
  points.

**2. Movement (Pro, Legend)**

| Level | accel | decel | burst | positioning |
| --- | --- | --- | --- | --- |
| Pro | 5.6 → 7.0 | 7.8 → 9.0 | 7.3 → 9.0 | 0.86 → 0.95 |
| Legend | 5.9 → 7.4 | 8.2 → 9.5 | 7.7 → 9.5 | 0.93 → 1.0 |

  A Pro returned only 63 % of rally balls landing 3–4 m wide. Elite players
  cover 5 m in about 1.0–1.1 s.

**3. Positioning (`baseDepth`)**

| Club | Pro | Legend |
| --- | --- | --- |
| 0.8 → 1.1 m | 1.0 → 1.6 m | 0.9 → 1.5 m |

  The surface styles still add depth on clay and take it away on grass.
  Elite players rally from behind the baseline (Reid et al.; Tsitsipas
  above). The deeper base also gives the extra reach that real players have.

**4. Direction (`dirs`, `awayRate`, new `awayPressure`)**

| Level | dirs before → after (cross, line, middle) | awayRate |
| --- | --- | --- |
| Club | [0.55, 0.17, 0.28] → [0.62, 0.12, 0.26] | 0.4 → 0.25 |
| Pro | [0.63, 0.2, 0.17] → [0.74, 0.14, 0.12] | 0.45 → 0.3 |
| Legend | [0.65, 0.22, 0.13] → [0.72, 0.16, 0.12] | 0.5 → 0.35 |

  - "Away from the opponent" placement in a neutral rally is now played only
    off a comfortable ball (`awayPressure` 0.3).
  - Pros play cross-court far more than down the line: 69 / 19 from the ad
    lane (TennisOne).
  - The old AI hit "away" from any ball, which turned rallies into
    side-to-side winner races.

**5. Short balls (new `stepIn`, intercept cost)**

  - When an incoming ball will bounce short (inside `attackDepth`), the
    planner adds a cost, in seconds per metre, to letting it come back
    behind the baseline. The player then steps in and takes it early.
  - Values: Club 0.2, Pro 0.4, Legend 0.45. Beginner: 0, with its path
    unchanged.
  - `aiPlayer._shortBall()` is off for serves, the cooperative partner and
    feeding.
  - `attackMargin` is wider:

| Club | Pro | Legend |
| --- | --- | --- |
| [0.75, 1.35] → [0.9, 1.5] | [0.55, 1.05] → [0.8, 1.4] | [0.45, 0.9] → [0.7, 1.25] |

  The attacks now land in, instead of being forced into the lines.

**6. Defence (new `defLob`, `sliceCost`)**

  - When a player is pushed wide and deep (pressure > 1.3, more than 1 m
    behind the baseline), it sometimes plays a high defensive lob:
    - chance Club 0.07, Pro 0.1, Legend 0.1;
    - aimed 1.2–3.5 m inside, crossing the net 4–6 m high.
  - The old lob was offensive only (against a net player); it is still used
    there.
  - `sliceCost` is now per level (Club 0.45, Pro 0.6, Legend 0.62), so pros
    slice when a low or stretched ball calls for it. Their slice share
    halved, from 20 % to 10 %.

**7. Patterns**

| Setting | Club | Pro | Legend |
| --- | --- | --- | --- |
| `netRush` | 0.04 → 0.03 | 0.18 → 0.2 | 0.25 → 0.34 |
| `dropRate` | 0.02 → 0.04 | 0.04 → 0.12 | 0.05 → 0.14 |
| `dropBehind` | 1.4 → 1.0 | 1.2 → 0.7 | 1.1 → 0.6 |

  - The approach-and-volley gap between the levels is now a personality: the
    Legend comes forward most.
  - More drop shots are hit from on or inside the baseline.

**8. First-serve pace**

| Level | Flat | Slice |
| --- | --- | --- |
| Pro | 165 → 178 km/h | 152 → 162 km/h |
| Legend | 182 → 189 km/h | 167 → 173 km/h |

  The extra scatter had cut aces; the old Pro's mean first serve of 160 km/h
  was also far below the tour's.

**Personalities**

| Level | Plays like |
| --- | --- |
| Beginner | Friendly feeder, unchanged |
| Club | Steady and central, rarely comes in, loses on errors |
| Pro | Deep cross-court rallies, attacks short balls, mixes in drop shots and defensive lobs |
| Legend | The Pro's game plus the most aggressive net play, and the fastest feet and serve |

The level ladder (`aiBehaviour.test.js`):

| Pairing | Points won by the stronger player |
| --- | --- |
| Club vs Beginner | 70 % |
| Pro vs Club | 75 % |
| Legend vs Pro | 65 % |

### Solve cost (budget)

RK4 steps per AI shot, over seeded same-level matches (`SOLVER_STATS.steps`):

| Level | Hard | Clay |
| --- | --- | --- |
| Beginner | 2435 → 2435 | 2701 → 2701 |
| Club | 2097 → 2071 | 2014 → 2048 |
| Pro | 2094 → 1594 | 2212 → 1675 |
| Legend | 2135 → 1458 | 2130 → 1677 |

Pro and Legend now fly 27–30 trial trajectories per shot instead of 37:

- They choose fewer tight-margin targets that need many solver passes.
- The calls are still sliced by the existing per-call budget, and
  `aiMatch.test.js` "planning budgets" passes.
- No per-frame allocation was added: `stepIn` is a number on the existing
  reused `opts` object, and "steady state allocation" passes.
- Wall-clock planning frames were noisy because the machine was shared, so
  only step counts are compared.

### The human's Assisted results (`tools/assist-stats.mjs`, sloppy human, 300 points)

| Cell | Start of round 2 | Today's tree, round-1 AI | Today's tree, this AI |
| --- | --- | --- | --- |
| Assisted vs Beginner (seed 1) | contact 95 %, in 96 %, won 69 %, rally 6.70 | contact 95 %, in 96 %, won 73 %, rally 6.13 | **identical**: 95 %, 96 %, 73 %, 6.13 |
| Assisted vs Club, seeds 1–4 | contact 93 %, won 27 % (seed 1) | contact 94.5 %, in 88 %, won 25.8 % | contact 93.3 %, in 89 %, won 23.8 % |

- The Beginner's numbers moved from 69 % to 73 % because of changes outside
  `src/ai`. The round-1 AI on today's tree gives exactly the same numbers as
  this AI, because the Beginner's code path is unchanged.
- Club is about 2 points harder for a sloppy human. That is within the
  seed-to-seed spread, and comes from the Club's steadier cross-court play.

### Fingerprints (`test/assist.test.js`)

| Fingerprint | Was | Now |
| --- | --- | --- |
| `robotClub` | `6358a7d73e0ddb5c5a1c5952` | `486d8d75c87bc186deb05798` |
| `aiPro` | `c7b727aeace6d1dcf9c5d345` | `f2974a80754ad6b764fea663` |
| `robotRookie` | `ac1318a34347c296d1848af5` | unchanged |

**Why they changed.** These two record seeded matches against the Club and the
Pro. They change because the Club and Pro *play differently* (Part B: error,
movement, position, direction). It is **not** a physics change:

- The clay fix does not touch them; they are played on hard.
- With the round-1 `src/ai` on today's tree, all three original hashes are
  reproduced exactly.
- The 'off' mode is still identical to the game before the Play style for the
  same AI. The test's comment says so.

The two failures that the graphics worker saw in `assist.test.js` and
`aiBehaviour.test.js` came from a moment when `profiles.js` was mid-edit and
not yet re-pinned. Both pass now.

### Tests

| File | What it holds |
| --- | --- |
| `test/physicsReference.test.js` (new, 4 tests) | The lift fit; the ITF pace classes and drop rebound per court (clay no higher than the rigid floor); every published shot band above; rebound steeper than incidence; topspin grips on all courts; the slice stays low |
| `test/aiRealism.test.js` (new, 6 tests, ~13 s) | Per level, against the tour norms above with room for a 250-point sample: point endings, aces, rally bands, serve, shot mix, position, choices, bounce angles. It also checks orderings: unforced errors fall and winners rise with level; clay is longer and deeper |
| `test/aiBehaviour.test.js` | Bands for the Pro and Legend neutral errors widened to 1.5–5.5 % (tour-like) |
| `test/aiPlayer.test.js` | The calibration bands are updated |

`npm test`: **389 / 389 pass.** `NO_SSL=1 npx vite build`: **passes**.

---

### Round 3: coverage, shot selection and pace

Round 2 left the Pro and Legend ending half their points with winners, with
too few unforced errors at the top, too little cross-court play, slow
groundstrokes, contact on the baseline and too much net play on grass. Round
3 works on the receiver's coverage first, then on what the hitter chooses.

**What changed**

1. **Reach: a full stretch.** A lunge still reaches `BODY.maxStretch`
   (0.45 m) beyond the comfortable contact point. Club and up now also play
   a ball at full stretch, up to their `reach` (Club 0.62, Pro 0.82, Legend
   0.88 m; `BODY.maxReach` 0.9 m), once they have had 0.4–0.8 s to get the
   legs out (`intercept.js` `FULL_T0/T1`; a first-serve return mostly has
   less). The planner charges it as discomfort, and the shot carries extra
   pressure (`STRETCH_PRESSURE`), so the reply is a defensive one or a forced
   error. The Beginner keeps the lunge only.
2. **Anticipation and recovery.** A player reads the percentage reply off
   the striker's position before the ball is struck (`anticipation`: a
   striker in a corner goes cross-court, one in the middle goes back to the
   middle) and gets moving up to 0.06–0.08 s earlier; a down-the-line ball
   from a corner costs it a little instead. The recovery position bisects
   the angle of possible replies with the sharp cross-court angle (crossing
   the sideline `angle` m from the net), not the far corner, so a player
   shades toward the wider side.
3. **Footwork.** Pro / Legend keep their explosive first steps for 0.45 s
   (was 0.3) and peak at 5.4 / 5.9 m/s (was 4.8 / 5.1): 5 m now takes
   about 1.2 / 1.1 s from a standing start, the elite figure already quoted
   in `profiles.js`.
4. **Shot selection and risk.** Off a comfortable neutral ball, club and up
   go for more pace and depth (`risk`), which is where tour unforced errors
   come from. Defensive balls and first-serve returns now go mostly
   cross-court (`defendDirs`, `returnDirs`), attacks more cross-court than
   down the line (`attackDirs`), neutral balls go to the middle half as
   often and to the open court less often (`awayRate`). Short balls are
   attacked a little less often (`attackDepth`, `sitterRate`) and with more
   side margin.
5. **Execution error.** With the better coverage the rallies ran long (9+
   shots in 24 % of points), so the comfortable-ball error was raised again
   (`neutralErr` targets Club 3.5 → 5.5 %, Pro 2.5 → 5 %, Legend 2 → 4 %
   played safe; measured 5.6 / 4.8 / 3.8 %, and 5.6 / 8.4 / 7.3 % with the
   risk (`risk` Club 0.25, Pro 0.8, Legend 0.7); Monte-Carlo in `test/aiPlayer.test.js`). The order Beginner > Club
   > Pro > Legend still holds for the ball played safe. A low ball (under
   0.5 m) reached on the run is now sliced more often (`lowRunSlice`): a
   topspin swing there needs set feet, and the body could not quite get the
   racket to it.
6. **Pace.** Neutral forehand / backhand tables Pro 114/102 → 123/109 km/h,
   Legend 121/108 → 132/117 km/h; first serves Pro 178/162 → 190/174 km/h
   (flat/slice), Legend 189/173 → 203/186 km/h, with the serve error
   re-calibrated to the same first-serve percentages.
7. **Net play.** Pro / Legend come in less often (`netRush` 0.2 → 0.14,
   0.34 → 0.2) and only off shorter balls (`approachDepth`).
8. **Animation.** A ball out beyond a plain lunge is met with a full stretch
   (`src/character/strokes.js`, `STRETCH_*`): the pelvis goes up to 0.16 m
   further toward it and 0.08 m lower, over a front foot planted up to
   0.22 m further out (stance up to 1.04 m, test limit 1.15 m). The body
   now meets a ball 0.9 m beyond the nominal contact with the racket head on
   it (it was ~0.65 m, then 3–11 cm short); 1 cm short at most on a ball at
   0.5 m height. Running strokes, serves and smashes are unchanged. A
   planted foot the leg cannot reach rises at most 3.0 m/s (`skeleton.js`
   `FOOT_RISE`, was 3.5): in the new matches a trailing foot left behind by
   a rushed lunge came up at 4.1 m/s with the heel rolling up on top (the
   motion test allows < 4).

**Hard court, round 2 → round 3** (round 2: four seeds × 250 points on the
round-2 tree; round 3: six seeds × 250 points)

| Metric | Tour norm | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners, incl. aces | ~33 % | 38 → 27 % | **50 → 34 %** | **57 → 35 %** |
| Unforced errors (opponent's forcing) | ~33–46 % | 41 → 48 % | **25 → 33 %** | **21 → 33 %** |
| Unforced errors (hitter's whole pressure, the round-2 measure) | | 31 → 36 % | 22 → 30 % | 18 → 31 % |
| Forced errors | ~22–33 % | 29 → 23 % | 26 → 31 % | 23 → 29 % |
| Unforced errors per rally shot | ~8 % | 6 → 8 % | 5 → 7 % | 4 → 7 % |
| Aces per point | ~8–10 % | 3 → 2 % | 11 → 12 % | 11 → 10 % |
| Rally 0–4 / 5–8 / 9+ | 70/20/10; 59 % within 4 | 49/30/21 → 51/28/22 | 61/25/14 → 63/19/18 | 63/25/13 → 59/22/19 |
| First serves in | ~60–65 % | 56 → 54 % | 60 → 65 % | 62 → 64 % |
| Points won behind 1st / 2nd serve | ~70–75 / ~51 % | 56/47 → 55/51 | 70/52 → 68/51 | 68/52 → 69/57 |
| 1st serve speed (mean) | ~185–200 km/h | 136 → 136 | 172 → 183 | 183 → 197 |
| Forehand / backhand speed (all rally shots) | 117–122 / 106–109 km/h | 92/86 → 92/86 | 104/95 → 110/103 | 109/98 → 116/108 |
| From a corner: cross / line / middle | 69 / 19 / 12 | 46/19/35 → 49/19/32 | 52/20/28 → 56/19/26 | 49/23/28 → 53/22/24 |
| Points with a net approach (won) | ~10–15 % (65–70 %) | 6 (54) → 5 (51) | 16 (58) → 14 (62) | 23 (60) → 17 (67) |
| Short balls attacked or approached | Attack them | 61 → 59 % | 65 → 70 % | 63 → 74 % |
| Stretched balls played defensively | Defend | 80 → 79 % | 86 → 88 % | 88 → 91 % |
| Recovery: m behind the baseline at the opponent's strike | Behind it | 0.81 → 0.82 | 0.91 → 0.97 | 0.80 → 0.91 |
| Contact: m behind the baseline | 1–2 m common | 0.16 → 0.24 | 0.16 → 0.39 | 0.01 → 0.36 |

The Beginner is bit-identical, seed for seed (15 % winners, 44 % unforced
errors by the round-2 measure, rally 4.4; 61 % unforced by the round-3
measure, which counts its frame mishits as unforced).

**Clay and grass, round 2 → round 3** (four seeds × 250 points)

| Metric | Pro clay | Legend clay | Pro grass | Legend grass |
| --- | --- | --- | --- | --- |
| Winners | 41 → 25 % | 51 → 28 % | 51 → 36 % | 56 → 37 % |
| Unforced errors (forcing) | 36 → 42 % | 28 → 39 % | 27 → 32 % | 21 → 32 % |
| Aces | 7 → 5 % | 7 → 5 % | 12 → 16 % | 13 → 12 % |
| Rally 9+ | 28 → 23 % | 27 → 24 % | 13 → 16 % | 12 → 15 % |
| Net points (won) | 9 (55) → 12 (69) % | 15 (56) → 16 (55) % | 22 (60) → 23 (63) % | 37 (60) → 29 (69) % |
| Contact: m behind the baseline | 0.76 → 0.82 | 0.61 → 0.71 | 0.03 → 0.25 | -0.09 → 0.18 |

**Level ladder** (`HeadlessMatch`, seeds 51–54 × 200 points, share of points
won by the higher level)

| Pairing | Round 2 (hard) | Round 3 hard | clay | grass |
| --- | --- | --- | --- | --- |
| Club vs Beginner | 74.8 % | 75.3 % | 71.9 % | 75.9 % |
| Pro vs Club | 75.0 % | 75.4 % | 77.5 % | 76.3 % |
| Legend vs Pro | 66.3 % | 61.9 % | 62.5 % | 63.0 % |

**Assisted (`tools/assist-stats.mjs`, sloppy human on full, 300 points)**

| Cell | Contact | Landed in | Won |
| --- | --- | --- | --- |
| vs Beginner, seed 1 | 96 → 96 % | 94 → 94 % | 66 → 66 % (identical) |
| vs Club, seeds 1–4 (mean) | 93.5 → 94.8 % | 88.5 → 90.8 % | 24.3 → 25.5 % |

**Fingerprints.** `robotClub` and `aiPro` in `test/assist.test.js` were
re-pinned (Club and Pro play differently: reach, anticipation, recovery
angle, risk, directions, pace, error). `robotRookie` is still the original
hash.

**Solve cost.** The planner's per-sample work grew by a few multiplies (the
full-stretch limit); there is no new search and nothing allocates per
frame. The budgets in `test/aiMatch.test.js` hold.

**Tests.** `test/aiRealism.test.js` bands moved toward the tour (winners
20–45 %, unforced 22–50 %, forced 18–38 %, unforced per rally shot 4–12 %,
cross-court ≥ 48 % and > 2 × down the line, middle ≤ 30 %, forehand /
backhand pace floors, contact ≥ 0.15 m behind the baseline, a new net-play
test: 5–25 % of points, 50–85 % won). `test/aiPlayer.test.js` calibrates
the execution error with the risk off and checks the risk separately.
`test/aiMatch.test.js` allows hits up to `BODY.maxReach`; there and in
`test/aiBehaviour.test.js` the error orderings now say "a beginner misses
the most, a legend no more than a pro" (a Pro going for more misses about
as many rally balls as a steadier Club player, 12–16 %), and the neutral
error bands are 2–11 %. `test/robotHuman.test.js` plays its left-hander
for three minutes, not two (the Club opponent now retrieves ~18 of the
robot's steady balls a point, not ~8). `test/assist.test.js` re-pins
`robotClub` and `aiPro`.

### Round 4: clay slides and rally patterns

Round 3 left five gaps in the opponent: no sliding on clay, rallies a little
long, too few cross-court balls from a corner, rally contact close to the
baseline with pace a notch low, and a ladder slightly steep at Pro vs Club
and flat at Legend vs Pro. Round 4 addresses the first four. The Beginner
and its Assisted feeding are unchanged: the Beginner rows below are the
same seed for seed, and so is `robotRookie`.

**What changed**

1. **Clay slides: the movement model** (`aiPlayer.js` `SLIDE`,
   `_updateSlide`; `profiles.js` `slide`). On clay, braking is a slide. A
   player moving faster than 2.2 m/s that brakes harder than 2.5 m/s²
   slides until it is below 0.45 m/s, or turns to accelerate again, or 1.6 s
   have passed. The shoe's grip is all the braking there is: on clay
   `decel` is capped at the profile's `slide.decel` (Club 6.6, Pro 7.2,
   Legend 7.6 m/s²; on hard 7.5 / 9.5 / 10.5). After a slide of at least
   0.15 s, the loaded leg gives `slide.push` s of explosive first step for
   the recovery. A ball met while still sliding below `slide.hitV`
   (2.0 / 2.6 / 2.8 m/s) is played from a low, balanced base, not on the
   run. The planner charges only `slide.run` of the run cost
   (`intercept.js` `slideShare`), and the shot carries only `slide.press`
   of the run's pressure. A full stretch reaches `slide.reach` further
   (0.05–0.08 m). The `pose.slide` timer tells the body.
2. **Clay slides: the animation** (`locomotion.js` `SLIDE_FOOT`,
   `playerBody.js`, `strokes.js`). When the slide starts, the planted lead
   foot lifts into one slide step. The step's duration fits its distance,
   and it lands moving with the body. Then it slides with the root, 0.42 m
   ahead of the hips and 0.1 m out. The trail foot drags 0.36 m behind,
   heel up, turned out. The stance is low and open (hips 0.14 m lower,
   stance up to 1.05 m). The feet drift into the slide stance at 0.7 m/s
   (faster while a leg is at full reach). When the slide ends they settle
   over 0.12 s. A foot already in the air finishes its step and is then
   dragged in. A stroke during a slide is played from the slide's base: no
   running stroke, no scripted steps. A lead foot that lands moving faster
   than 1.2 m/s sends up a small dust puff (`marks.puff`, via
   `world.addDust`; one line in `presenter.js`).
3. **Building points** (`shotMaker.js`, `profiles.js` `construct`). Off a
   comfortable ball, Pro and Legend now:
   - hit a short cross-court angle about 30 % of the time (Club 6 %);
   - go to the open court when the opponent is pulled more than 2.3–2.6 m
     wide;
   - treat a slow ball landing near the service line as a short one, step
     in to it and attack it. On clay only a really slow ball counts
     (`SURFACE_STYLE.weak` 0.6): with the hard-court threshold, clay points
     became attack-the-slow-ball exchanges and played faster than grass.

   Attacks aim 1.2–3 m inside the baseline (`attackLand`). Defensive balls
   from a full stretch are a little slower and shorter (`defendSpeed`,
   `defendShort`), and so give the attacker a chance.
4. **Intention vs scatter** (`errSplit`; `dirs`, `defendDirs`, `returnDirs`,
   `sideMargin`). Where a shot is meant to go is now set apart from how it
   scatters:
   - **Intention.** Returns and defensive balls aim more cross-court, and
     the side margins are narrower (Pro 1.1–1.9 m, was 1.4–2.3).
   - **Scatter.** Pressure grows the depth and pace error (`elev`,
     `speed`: × 1.4–1.6 of the pressure gain) much more than the direction
     error (× 0.4). A stretched ball now misses long or into the net; it no
     longer drifts into the middle.
   - **Base error.** The comfortable-ball direction error came down (Pro
     2.1 → 1.6°, Legend 1.85 → 1.35°). The elevation error stays close, and
     Pro mishits rose 0.8 → 1.2 %. The calibration in
     `test/aiPlayer.test.js` measures 5.9 / 5.6 / 4.0 % neutral errors for
     Club / Pro / Legend played safe, so the order holds.
5. **Rally position** (`intercept.js` `riseCost`, `holdBase`; `baseDepth`).
   - Pro and Legend rally from 2.0 / 1.9 m behind the baseline (was 1.6 /
     1.5).
   - Their planner dislikes taking a rally ball on the rise
     (`riseCost` 0.7 s × (1 − aggression), was a fixed 0.3). It no longer
     minds letting a ball take it back (`holdBase` 0.04 s/m, was 0.12).
   - A neutral rally ball is now met 1.09 / 1.01 m behind the baseline on
     average, median 1.28 / 1.22 m. In round 3 the averages were 0.59 /
     0.58 m and the medians 0.88 / 0.85 m (four seeds).
6. **Pace.** The neutral tables rose:
   - Pro forehand 123 → 130 and backhand 109 → 112 km/h;
   - Legend forehand 132 → 135 and backhand 117 → 120 km/h.

   Attacks add a little less on top (`attackSpeed` 1.15 / 1.18 → 1.09 /
   1.11).
7. **Tests**:
   - **`characterMotion.test.js`.** The no-slide rule stays for hard and
     grass (0 slides, 0 sliding-foot frames). Clay gets its own checks:
     slides happen, steps into a slide touch down within 1 m/s of the
     body's velocity, a sliding foot runs at most 1.5 m/s faster than the
     body, sliding-foot acceleration stays under 200 m/s² (p99 under
     90 m/s²), the foot rises or falls under 2 m/s, the pelvis stays at or
     above 0.5 m, and the racket is within 1 cm of the ball at contacts
     made sliding. A new run plays Pro on clay at 72 Hz, left-handed.
   - **The left-handed runs.** They now play a left-handed AI. Before, a
     right-handed brain drove the left-handed body, which then met every
     forehand across its body. At a full stretch on the run it missed the
     ball by 4–6 cm; with matching hands all contacts are exact.
   - **Other test files.** `aiBehaviour.test.js` has the measured numbers
     and wider bands where the behaviour moved on purpose (see below).
     `aiRealism.test.js` has the new known gaps. `aiPlayer.test.js` lets a
     slider brake below its burst (kinetic friction).

**Hard court, round 3 → round 4** (eight seeds × 250 points each; round 3 is
round 3's `src/ai` on the same tree)

| Metric | Tour norm | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners, incl. aces | ~33 % | 27 → 30 % | 34 → 37 % | 35 → 37 % |
| Unforced errors (opponent's forcing) | ~33–46 % | 48 → 42 % | **33 → 26 %** | **33 → 27 %** |
| Forced errors | ~22–33 % | 23 → 25 % | 31 → 35 % | 30 → 34 % |
| Unforced errors per rally shot | ~8 % | 9 → 9 % | 7 → 7 % | 7 → 7 % |
| Aces per point | ~8–10 % | 2 → 3 % | 12 → 11 % | 10 → 10 % |
| Rally 0–4 / 5–8 / 9+ | 70 / 20 / 10 | 52/27/21 → 56/27/17 | **63/19/18 → 65/22/13** | **59/23/19 → 64/22/14** |
| First serves in | ~60–65 % | 54 → 56 % | 65 → 63 % | 63 → 63 % |
| Points won behind 1st / 2nd serve | ~70–75 / ~51 % | 55/51 → 59/48 | 69/51 → 74/52 | 69/57 → 73/56 |
| Forehand / backhand speed (all rally shots) | 117–122 / 106–109 km/h | 92/86 → 92/86 | 110/103 → 112/103 | 116/108 → 118/109 |
| From a corner: cross / line / middle | 69 / 19 / 12 | 48/19/32 → 50/20/31 | **55/19/26 → 62/20/18** | **54/22/25 → 60/21/19** |
| Points with a net approach (won) | ~10–15 % (65–70 %) | 6 (47) → 6 (62) | 14 (61) → 14 (70) | 17 (64) → 19 (65) |
| Short balls attacked or approached | Attack them | 60 → 62 % | 70 → 64 % | 75 → 73 % |
| Stretched balls played defensively | Defend | 79 → 80 % | 87 → 88 % | 91 → 89 % |
| Recovery: m behind the baseline at the opponent's strike | Behind it | 0.82 → 0.77 | 0.98 → 1.14 | 0.91 → 1.03 |
| Contact, all groundstrokes: m behind the baseline | 1–2 m common | 0.21 → 0.06 | 0.40 → 0.49 | 0.36 → 0.39 |
| Contact, neutral rally balls: mean / median | | | 0.59/0.88 → **1.09/1.28** | 0.58/0.85 → **1.01/1.22** |

The all-groundstroke contact mean barely moves because a quarter of Pro and
Legend groundstrokes are now attacks taken inside the court (median 0.7 m
inside; it was 13–15 % of them).

**Clay and grass, round 3 → round 4** (eight seeds × 250 points)

| Metric | Pro clay | Legend clay | Pro grass | Legend grass |
| --- | --- | --- | --- | --- |
| Winners / unforced / forced | 27/42/29 → 29/36/32 | 27/41/30 → 35/34/30 | 36/31/30 → 37/23/36 | 36/32/30 → 39/23/35 |
| Aces | 6 → 5 % | 5 → 4 % | 15 → 13 % | 12 → 11 % |
| Rally 0–4 / 5–8 / 9+ | 54/22/24 → 61/23/16 | 52/22/26 → 58/25/17 | 65/19/16 → 67/21/11 | 62/22/16 → 67/21/12 |
| From a corner: cross / line / middle | 54/19/26 → 64/18/18 | 57/21/23 → 61/22/16 | 54/20/27 → 61/20/19 | 54/22/24 → 57/23/20 |
| Forehand / backhand km/h | 108/100 → 114/102 | 116/106 → 119/109 | 109/103 → 110/102 | 115/108 → 115/109 |
| Contact: m behind the baseline | 0.84 → 1.28 | 0.77 → 1.01 | 0.20 → 0.32 | 0.20 → 0.21 |
| Net points (won) | 11 (63) → 12 (61) % | 15 (55) → 17 (51) % | 23 (65) → 21 (69) % | 28 (69) → 28 (68) % |

Club: clay rallies 45/26/30 → 49/28/24, grass 53/27/20 → 58/28/14. Time
between baseline contacts (Pro, eight seeds × 110 points): hard 1.35 →
1.38 s, clay 1.43 → 1.44 s, grass 1.34 → 1.37 s, so clay still plays
slowest.

**Slides** (`aiStats` on clay, one seed × 200 points; both players)

| | Club | Pro | Legend |
| --- | --- | --- | --- |
| Slides per point | 11.9 | 10.1 | 10.6 |
| Duration mean (p90) | 0.53 s (0.90) | 0.56 s (0.87) | 0.56 s (0.84) |
| Distance mean (p90, max) | 0.93 m (1.7, 2.6) | 1.13 m (2.0, 2.9) | 1.18 m (2.2, 3.6) |
| Entry speed mean (p90) | 3.2 m/s (4.3) | 3.7 m/s (5.3) | 3.8 m/s (5.7) |
| Rally hits made sliding | 30 % at 1.2 m/s | 45 % at 1.6 m/s | 46 % at 1.7 m/s |

No slides on hard or grass. In the motion test (`PlayerBody` driven at
90 Hz for 6 min, Legend clay; 72 Hz for 4 min, Pro clay left-handed) there
were 93 / 88 slides and 20 / 19 steps into a slide:

- The steps into a slide touched down within 0.48 / 0.64 m/s of the
  body's velocity.
- A sliding foot ran at most 0.70 m/s faster than the body.
- Sliding-foot acceleration peaked at 107 / 103 m/s² (p99 59 / 56).
- A sliding foot rose or fell at most 1.7 / 1.2 m/s.
- The pelvis stayed at or above 0.52 / 0.57 m.
- At the 20 / 19 contacts made sliding, the racket was within 2e-9 m of
  the ball.

Planted feet on hard and grass still move about 1e-13 m.

**Level ladder** (`HeadlessMatch`, seeds 51–56 × 200 points; round 3 is
round 3's `src/ai` on today's tree)

| Pairing | Hard | Clay | Grass |
| --- | --- | --- | --- |
| Club vs Beginner | 73.8 → 73.8 % | 71.5 → 72.0 % | 76.6 → 73.4 % |
| Pro vs Club | **75.3 → 81.5 %** | 74.6 → 79.6 % | 77.2 → 83.1 % |
| Legend vs Pro | **62.3 → 65.4 %** | 61.8 → 63.7 % | 63.5 → 64.7 % |

Legend vs Pro now reaches the target band on hard. Pro vs Club moved the
wrong way. Several things that looked likely did not change it (six seeds
each, hard):

| What was tried | Pro vs Club |
| --- | --- |
| Point construction off | 82.9 % |
| Club's defensive balls back to round 3 | 81.8 % |
| Pro's weak-ball threshold lowered | 79.3 % |
| Pro's side margins halfway back, with the lower threshold | 82.5 % |

The rest of the gap is the Pro's lower direction error and its pace
against the Club's. Raising the Pro's base error breaks the order of
comfortable-ball errors (Club > Pro) that the calibration test holds.

**Assisted (`tools/assist-stats.mjs`, sloppy human on full, 300 points;
round 3's `src/ai` vs round 4, both on today's tree)**

| Cell | Contact | Landed in | Won | Rally |
| --- | --- | --- | --- | --- |
| vs Beginner, seed 1 | 94 → 94 % | 94 → 94 % | 62 → 62 % | 6.43 → 6.43 (identical) |
| vs Club, seeds 1–4 (mean) | 94.5 → 93.5 % | 89.5 → 89.3 % | 23.8 → 22.0 % | 3.35 → 3.11 |

**Fingerprints.**

- `robotRookie` is the same with round 3's and round 4's `src/ai`
  (9808408d…; the performance worker's resync change moved it from the
  original hash).
- `robotClub` and `aiPro` include the round-4 opponent changes:
  f94a31ca… and 199fa52c…. With round 3's `src/ai` they are 05c1bd3a… and
  41d61223….

**Tests that moved on purpose.** In `aiBehaviour.test.js`:

- **Pro on the run.** The Pro's share of groundstrokes hit at more than
  2 m/s is 19 % (limit 0.17 → 0.23; it was 13–14 %). Built points mean more
  balls defended at full stretch, and those are nearly all hit on the run.
  The run shots per point barely changed (0.54 → 0.63); the share rose
  because rallies are shorter. On clay the slide into the ball also counts,
  so clay is not held to these numbers.
- **"A beginner misses the most."** This seed's Beginner match is its
  cleanest of six (6.8 % neutral errors; the six-seed mean is 9.3 %, Club
  7.3 %, Pro 7.6 %, Legend 6.4 %). The check now allows the sampling error
  of one 120-point match: Club at most +1.5 points above the Beginner, Pro
  at most +3.

### Round 6: the ladder, error balance, a beginner who misses, a living opponent

Round 6 has two parts. **Play**: a flatter Pro vs Club ladder, errors that
come from going for something, fewer balls to the middle, Pro pace, a
Beginner a gentle player can beat, and clay slides only where real players
slide. **Life** (between points, `src/character`): the serve routine, the
receiver, reactions by situation and personality, breathing. "Before" is
round 5's `src/ai` and `src/character` on today's tree, same seeds.

**What changed in play**

1. **Ambition costs errors** (`shotMaker.js` `AMBITION`, `aimOf`;
   `aiPlayer.js` `_rallyHit`, `DIR_CHANGE`, `RISE_VY`, `LOW_ATTACK`). What a
   shot goes for is pressure the player puts on itself, and an error that
   comes from it counts as unforced (the stats' `forcing` leaves it out):
   - pace the shot *chose* above the player's normal ball (an attack, an
     approach, going for more: `intent.boost`; the draw's spread round the
     table is not ambition), weight 2.4;
   - a line: a side margin under 1.5 m, weight 0.6;
   - a change of direction: a ball sent down the line from out wide, more
     than 8 deg off the line it came on (full at 23 deg), weight 0.8;
   - a ball taken on the rise (still rising faster than 1.8 m/s at
     contact, full at 4.5 m/s), weight 0.35;
   - an attack met below 0.75 m, weight 0.5.

   The line and the change of direction also spread the direction error
   (`errSplit.aim`: Club and Pro 1.0, Legend 0.5): a ball aimed at a line
   misses wide, not only long. A feed or a practice ball goes for nothing.
2. **Returns** (`pressureOf`): a return of serve is a compact swing; being
   late costs it half (`RETURN_LATE`), the server's pace 0.6
   (`RETURN_PACE`), and the late swing's push to the side is halved.
3. **A stronger Club** (`profiles.js`): a faster, more accurate first serve
   (150 / 137 km/h, the error re-calibrated to 62 %), a real second serve
   (kick 120 km/h, 2800 rpm, 0.9-1.9 m inside the service line), deeper rally
   balls (2.6-4.8 m inside the baseline), fewer balls to the middle
   (neutral / defensive / return directions 72/14/14, 80/4/16, 64/10/26),
   more sensible attacks (1.1-1.7 m inside the lines, x1.1 pace), returns
   from 2 m back, better legs and court sense (5.0 m/s, accel 5.8, burst
   7.5, reach 0.68, anticipation 0.55, positioning 0.88, recovery 0.9, rally
   base 1.6 m), more comfortable with pace (68 km/h) and steadier under
   pressure (gain 0.76, elev / speed split 1.3). It goes for a little more
   off a comfortable ball (risk 0.35).
4. **Pro and Legend**: forehand tables 140 / 141 km/h with more topspin
   (2850 / 3050 rpm), backhand 118 / 122; risk 0.55 / 0.4; more cross-court
   returns and defensive balls (72/12/16, 84/4/12) with the defensive margin
   capped at 1.2 m; Legend steadier against pace (78 km/h) and quicker to
   read (anticipation 0.9).
5. **The Beginner's own errors** (`profiles.js` `rookie.human`,
   `aiPlayer.js` `_humanError`; one random draw per Beginner hit, so the
   Beginner's matches and `robotRookie` changed): on a softly struck ball
   (launched under 70 km/h) - a **floater** met above 1.3 m slower than 45 km/h
   is sailed long (6 %), a **sitter** met at 0.75-1.3 m slower than 40 km/h
   bouncing 3 m or more inside the baseline is overhit long or mis-hit off
   the frame (3 %); a **short low ball** (5 m or more inside, met below
   0.6 m) is netted (3 %); and it is **slow** to a short or wide ball
   (0.02 s later, no burst). The chances grow with the rally
   (**impatience**: x1.5 per own hit beyond the fourth), which is what a
   gentle player who sends everything back exploits. The Beginner returns
   from 1.2 m back and is a little more comfortable with pace (50 km/h).
   The feeding (`FEEDING`) is unchanged.
6. **Clay slides** (`aiPlayer.js` `SLIDE`, `_runFrom`): only the brake of a
   real sprint to a ball - running to a ball it is going for, faster than
   2.5 m/s, at least 1.9 m from where the run set off. Recovery stops and
   split steps no longer slide. Braking into a ball on clay is still played
   from a balanced, low base (`slideShare`) whether the feet slide or take
   small steps, as the planner always counted it. Clay rallies were slower
   again with a little less pace and more spin (`SURFACE_STYLE.clay` speed
   0.94, spin 1.15).
7. **The slide puff** (`src/world/marks.js`): a cluster of eight soft
   billboards (a lumpy wisp texture, each turned, fading in over 50 ms) that
   spreads over the court and rises and stacks in the view plane, so from
   eye height it is a small cloud, not a smear on the court; a ball's bounce
   raises one half the size. Same instanced draw, same uniforms (the puff's
   `y` slot now carries its scale).
8. **Smashes** (`intercept.js` `OVERHEAD_REACH`): an overhead is planned and
   played with at most a lunge (0.45 m), never a full stretch: a jumped
   smash at full stretch put the ball 0.49 m beyond the body's arm (found by
   the motion test).

**The ladder** (`HeadlessMatch`, seeds 51-62 x 200 points: 2400 points a
cell; one share is good to about +-1 %)

| Pairing (target) | Hard | Clay | Grass |
| --- | --- | --- | --- |
| Club vs Beginner (70-76 %) | 74.5 → 74.9 % | 73.0 → **69.8 %** | 74.4 → 73.7 % |
| Pro vs Club (65-75 %) | **82.0 → 74.4 %** | **79.6 → 75.3 %** | **83.0 → 73.9 %** |
| Legend vs Pro (60-68 %) | 65.1 → 65.3 % | 63.3 → 64.1 % | 63.7 → 67.4 % |

Two clay cells sit on the edge of their bands (Club vs Beginner 0.2 below,
Pro vs Club 0.3 above), inside the sampling error. What moved Pro vs Club:
the Club's serve (against the Pro it won 24 / 21 % of its first /
second-serve points, now 37 / 24 %; the Pro's own fell from 89 / 81 % to
85 / 71 %: seeds 51-54, hard), its defence and returns, and the Pro's
attacks and lines costing errors. What did not: raising the
Club's depth further, the Pro's weak-ball threshold (as in round 4).

**Same-level play, round 5 → round 6** (`tools/ai-stats.mjs` measures; the
Beginner line under each table)

**hard** (eight seeds x 250 points, before -> after)

| Metric | Tour | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners / unforced / forced | 33 / 33-46 / 22-33 | 30/42/25 → 18/56/24 | 37/26/35 → 36/32/29 | 37/27/34 → 36/35/26 |
| Unforced errors per rally shot | ~8 % | 9 % → 10 % | 7 % → 10 % | 7 % → 8 % |
| Rally 0-4 / 5-8 / 9+ | 70 / 20 / 10 | 56/27/17 → 51/27/22 | 65/22/13 → 71/22/6 | 64/22/14 → 61/24/15 |
| From a corner: cross / line / middle | 69 / 19 / 12 | 50/20/31 → 54/19/27 | 62/20/18 → 64/19/16 | 60/21/19 → 64/21/15 |
| Forehand / backhand km/h | 117-122 / 106-109 | 92/86 → 93/86 | 112/103 → 116/107 | 118/109 → 120/110 |
| Aces / first serves in | 8-10 / 60-65 % | 3/56 → 3/61 | 11/63 → 11/63 | 10/63 → 10/60 |
| Points won behind 1st / 2nd serve | 70-75 / 51 % | 59/48 → 57/50 | 74/52 → 67/47 | 73/56 → 65/51 |
| Net points (won) | 10-15 (65-70) % | 6 (62) → 5 (57) | 14 (70) → 12 (62) | 19 (65) → 22 (57) |

Beginner: W/U/F 16/62/20 → 19/61/17, rally 0-4/5-8/9+ 62/25/13 → 63/26/11, ufe/shot 14 → 15 %

**clay** (eight seeds x 250 points, before -> after)

| Metric | Tour | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners / unforced / forced | 33 / 33-46 / 22-33 | 24/50/24 → 13/61/23 | 29/36/32 → 31/38/28 | 35/34/30 → 32/41/25 |
| Unforced errors per rally shot | ~8 % | 8 % → 9 % | 8 % → 10 % | 7 % → 8 % |
| Rally 0-4 / 5-8 / 9+ | 70 / 20 / 10 | 49/28/24 → 48/26/26 | 61/23/16 → 66/23/12 | 58/25/17 → 58/23/18 |
| From a corner: cross / line / middle | 69 / 19 / 12 | 51/19/30 → 57/18/26 | 64/18/18 → 67/18/15 | 61/22/16 → 65/22/13 |
| Forehand / backhand km/h | 117-122 / 106-109 | 91/84 → 89/83 | 114/102 → 118/105 | 119/109 → 120/108 |
| Aces / first serves in | 8-10 / 60-65 % | 1/54 → 2/58 | 5/64 → 5/62 | 4/61 → 4/58 |
| Points won behind 1st / 2nd serve | 70-75 / 51 % | 52/53 → 49/52 | 66/58 → 59/50 | 65/59 → 60/50 |
| Net points (won) | 10-15 (65-70) % | 5 (54) → 4 (50) | 12 (61) → 11 (58) | 17 (51) → 17 (53) |
| Slides per point (both players) |  | 11.8 → 3.6 | 9.6 → 1.7 | 10.2 → 2.4 |

Beginner: W/U/F 12/66/19 → 13/67/18, rally 0-4/5-8/9+ 59/27/15 → 59/25/16, ufe/shot 14 → 14 %

**grass** (eight seeds x 250 points, before -> after)

| Metric | Tour | Club | Pro | Legend |
| --- | --- | --- | --- | --- |
| Winners / unforced / forced | 33 / 33-46 / 22-33 | 27/43/27 → 20/53/23 | 37/23/36 → 37/31/29 | 39/23/35 → 36/33/28 |
| Unforced errors per rally shot | ~8 % | 9 % → 10 % | 7 % → 10 % | 6 % → 8 % |
| Rally 0-4 / 5-8 / 9+ | 70 / 20 / 10 | 58/28/14 → 55/25/19 | 67/21/11 → 73/21/6 | 67/21/12 → 62/26/11 |
| From a corner: cross / line / middle | 69 / 19 / 12 | 50/20/30 → 55/19/26 | 61/20/19 → 63/18/19 | 57/23/20 → 62/23/16 |
| Forehand / backhand km/h | 117-122 / 106-109 | 91/86 → 92/87 | 110/102 → 114/106 | 115/109 → 118/110 |
| Aces / first serves in | 8-10 / 60-65 % | 3/55 → 3/59 | 13/62 → 13/62 | 11/60 → 11/59 |
| Points won behind 1st / 2nd serve | 70-75 / 51 % | 58/50 → 57/49 | 75/58 → 68/49 | 76/58 → 68/48 |
| Net points (won) | 10-15 (65-70) % | 6 (52) → 7 (49) | 21 (69) → 20 (61) | 28 (68) → 29 (63) |

Beginner: W/U/F 16/61/21 → 19/59/20, rally 0-4/5-8/9+ 64/25/12 → 65/24/11, ufe/shot 14 → 14 %

**The Beginner against a person** (`tools/assist-stats.mjs` cells via
`playCell`, 300 points a seed; before = round 5's `src/ai` on today's tree)

| Player (target) | Cell | Before | After |
| --- | --- | --- | --- |
| Pusher, soft blocks and pushes (55-65 %) | Easy vs Beginner, seeds 7-10 | 46.7 % (rally 19.4) | **58.1 %** (rally 15.1) |
| Standard novice (62-75 %) | Easy vs Beginner, seeds 7-10 | 70.1 % | 70.6 % |
| Competent RobotHuman (> 85 %) | Assisted vs Beginner, seed 7 | 100 % | 100 % |
| Sloppy human | Assisted vs Beginner, seed 7 | 64.7 % | 64.3 % |

The pusher returns 94-95 % of balls either way; it now wins because the
Beginner over-hits the pusher's floaters and sitters, more so as the rally
grows (0.6 of its own errors a point against the pusher, 0.1 against the
standard novice, whose balls are less often soft, high and long-lasting).

**Clay slides** (both players, eight seeds x 250 points): Club 11.8 → 3.6,
Pro 9.6 → 1.7, Legend 10.2 → 2.4 a point. In the motion test (Legend clay
90 Hz, 12 game minutes; Pro clay 72 Hz left-handed, 10 minutes) 35 / 15
slides, 7 / 4 steps into one, 21 / 10 contacts made sliding, all within the
round-4 limits (the runs are longer and the count thresholds lower: 10
slides, 2 steps, 2 contacts).

**What changed in life** (`src/character`, `src/ai/aiPlayer.js`)

What existed before this round (the audit): in `src/character`, a base
layer with the ready stance (weight shifts from leg to leg, bursts of small
toe bounces, a racket twirl now and then), shuffle / crossover / run /
backpedal / walk, a split-step hop, three point-won reactions (fist pump,
racket up, a quiet fist) and three point-lost ones (slump, look at the sky,
straighten the strings) chosen in a fixed sequence, a pre-serve stance with
three ball bounces (a hand-held ball on real bounce physics, drawn through
`tossHand`), glances while walking, the head on the ball within the neck's
limits, hand shapes (grip / open / cup / fist), clay slide footwork. In
`src/world/figures.js`: the umpire, line judges, ball kids, photographers,
camera operators and a few walking spectators, all posed once and merged
into the venue's single draw call; only their heads move (turned toward the
ball in the venue shader). The game never teleports the opponent between
points (only at the first point): it already walks back.

1. **The serve routine** (`ROUTINE`; `pose.bounces`; the body's `Dribble`
   count): the server walks to the line, bounces the ball 2-5 times (Beginner
   2-3, Club 2-4, Pro 3-5, Legend 2-4: its own number -1, 0, +1 in turn),
   settles with ball and racket together and the eyes on the receiver, then
   the motion. A second serve is 1-2 bounces and a shorter settle. The brain
   waits for the routine (lead 1.35 s + 0.92 s a bounce + half the drawn
   pause), so the ball is in the hand when the motion starts and never pops.
   The hand-held ball is the same visual ball as before (real bounce
   physics, `PlayerBody.tossHand`).
2. **The receiver** (`ADJUST`): settled at the return position it takes a
   small step out and back (0.11 m at most, never faster than 0.28 m/s, so
   it stays `readyToReceive`) every 2.3 s until the toss goes up; the split
   step (existing, off the toss) lands on the server's contact; the eyes
   follow the ball. Weight shifts and the twirl were there.
3. **Reactions by situation and personality** (`REACT`, `_react`;
   `pose.reaction`, `pose.personality`; `game.js` passes the rally length,
   break point, net cord and an overturned call to `onPointOver`).
   Personality per level: Beginner showman, Club calm, Pro fiery, Legend
   calm. New poses: **apology** (a hand up after a net cord won), **crowd**
   (showman: both arms up, turning to the stands), **knees** (hands on the
   thighs after a long rally lost, the trunk heaving), **arms out** (palms up
   after a net cord or an overturned call lost), **swipe** (fiery: one angry
   swipe at the air beside the body, a shake of the head). The table: net
   cord won → apology; lost → arms out; a call overturned for → fist / crowd
   / quiet; against → arms out / look up / strings; own double fault → swipe
   (fiery) / look up (showman) / strings (calm); a long rally (9+) lost →
   knees (75 %); a break point or a long rally won → always a reaction
   (fist, racket up, crowd or quiet by personality); an ace → a reaction half
   the time unless calm; ordinary points by personality (calm reacts to 25 /
   20 % of points won / lost, fiery 55 / 50 %, showman 60 / 35 %). Only the
   fist-type reactions close the off hand. The old slump held the racket
   straight down along the thigh (the frame through the leg): it now hangs
   forward and out.
4. **Breathing** (`BREATH`, `pose.exertion`, `EXERTION`): on every base pose
   the chest lifts and the shoulders rise with each breath, ~14 breaths a
   minute at rest, ~40 after a long rally or a lot of running (the brain's
   load grows with (v / vmax)^2 and with each stroke, and fades with an 11 s
   time constant); bent over, the trunk heaves. The racket arm settles with
   the chest; nothing is frozen between points.
5. **Ball kids and line judges: not done.** They are posed once into the
   venue's single static mesh; only their heads turn, in the venue shader.
   An arm signal or a run for a netted ball would need per-figure
   transforms in that shader (stadium.js, not this round's files) and, for
   the run, a moving pose that a static mesh does not have (a kneeling
   figure sliding along the court looks worse than a still one). No new
   draw call was added for them.

**Motion tests** (`test/characterMotion.test.js`, extended, and the new
`test/life.test.js`; 72 and 90 Hz, both hands)

| Check | Limit | Measured |
| --- | --- | --- |
| Racket at the ball at contact (five match runs) | < 1 cm | 0.0 mm (max) |
| Pelvis step a frame | 1.5 cm | 1.11 / 1.39 cm (90 / 72 Hz) |
| Planted feet creep, p99 | 3 cm/s | 0.0 |
| Racket head / hands outside the swing (matches) | 26 / 18 m/s | 11-20 / 10.5-13.8 m/s |
| Hands over 7 m/s outside the swing | 0.5 % of frames (was 0.4) | 0.16-0.42 % (pro 90 Hz 159 / 37800: 160 with round 5's body on the same play) |
| Elbow / hip-shoulder / neck | > 30 / < 70 / < 76 deg | 32 / 65 / 70 deg |
| Each reaction, in the reaction (11 x 2 hands x 2 rates) | racket < 12, hands < 9 m/s | racket <= 9.5, hands <= 7.8 m/s |
| ... racket clear of the legs and trunk (rim and shaft vs limb surfaces) | > 0 | head-leg >= 0.05, shaft-leg >= 0.03, head-trunk >= 0.17 m |
| ... arms reaching their targets | reach < 1.005 | <= 0.97 |
| ... planted feet | < 3 cm/s | 0.000 |
| Serve routine: bounces made vs planned, held ball speed | n-1..n, < 9 m/s | as planned |
| Receiver: adjusting steps, ready at the toss, split step at contact | 0.05-0.3 m, > 90 %, >= 80 % | pass |
| Breathing: spent vs rest | > 2x depth, > 1.8x rate | pass |

**Cost.** `PlayerBody.update` on the same recorded poses (2 x 27000 frames,
best of four, Node): round 5 23.5-24.1 us, round 6 23.6-24.3 us (-2 to +3 %,
noise). Allocation (the test's child process): 22 B per call over the three
recordings (limit 48; round 5's body on the two older recordings 14 B,
round 6's 21 B: the extra is the reaction poses, which run a few seconds a
point and stay in V8's baseline tier - with the reactions forced to the old
three it is 14 B again). The brain adds a few multiplies a frame (exertion)
and nothing per frame for the routines. The dust cluster is the same draw
(48 instances for dust instead of 42).

**Fingerprints.** `robotRookie`, `robotClub` and `aiPro` in
`test/assist.test.js` were re-pinned (c4e9c685…, 00d78bb0…, aa6bb1ad…); with
round 5's `src/ai` on today's tree they are still the old hashes.

**Tests that moved on purpose** (each with a comment):
`aiPlayer.test.js` (the calm calibration aims every level the same distance
inside the lines; pro / legend "as played" neutral errors up to 11.5 %; the
serve harness waits 12 s for the routine), `aiBehaviour.test.js` (pro /
legend neutral errors up to 12.5 %; volleys counted for pro and legend
together; a single 150-point ladder match from 55 %), `aiRealism.test.js`
(club winners from 12 %, the beginner's winners within 4 points of the
club's, second-serve points from 35 % for one 250-point match),
`characterMotion.test.js` (clay slide counts, longer clay runs, the
fast-hand share), `game.test.js` and `matchStats.test.js` (wait longer: the
serve routine).

**Screenshots** (`tools/character-preview.html`, new options `react`,
`exert`, `bounces`, `clip=receive`; `tools/world-preview.html?dust=far|near`):
the serve routine, the receiver, each reaction, the dust cluster. Not
looked at in a headset.

## What is still least realistic

After round 6:

1. **Pro rallies run short.** On hard and grass 6 % of Pro-vs-Pro points
   reach 9 shots (tour ~10 %, round 5 13 %), 71-73 % end within 4; the Pro
   misses 10 % of its rally shots unforced (tour ~8 %). Its ambition errors
   are what flattened the Pro vs Club ladder; the Legend, steadier, is at
   15 % (hard) and 18 % (clay). The Pro vs Club gap and the Pro's rally
   length pull against each other in this model.
2. **Two ladder cells on clay sit on the edges** (12 seeds): Club vs
   Beginner 69.8 % (band 70-76), Pro vs Club 75.3 % (65-75), both within
   the sampling error; every other cell is inside its band.
3. **Winners a little high, forced errors by the test's measure.** Pro /
   Legend end 36 % of hard-court points with winners (tour ~33 %), 32-35 %
   with unforced and 26-29 % with forced errors (tour 33-46 / 22-33). A
   missed return of a first serve always counts as forced (about 17 % of
   Pro points), which charters often count as a service winner instead.
4. **Still a little too much to the middle.** From a corner Pro / Legend go
   64 / 64 % cross, 19 / 21 % down the line, 16 / 15 % to the middle (tour
   69 / 19 / 12); returns and defensive balls under pressure are most of the
   middle balls. Club 54 / 19 / 27.
5. **Pro pace a hair low:** forehand 116 km/h on hard (tour 117-122), 114 on
   grass; Legend 120.
6. **Club vs Club is a grind**: 22 % of its hard-court points reach 9 shots
   and 18 % end with a winner, after the Club's defence was raised to close
   the gap to the Pro.
7. **The Beginner's errors are chances on classes of ball** (soft and high,
   sitters, short and low, slow to a wide or short ball, impatience), not a
   model of a beginner's swing.
8. **Between points**: the serve routine adds about 2-3 s to every AI
   service point; ball kids and line judges do not react (static venue
   mesh); the dust is a billboard cluster, not lit particles; none of the
   new motion has been seen in a headset.
9. **The kick serve crosses at 1.28 m**, at the bottom of the published
   band, and the **forehand passes the baseline at 0.76 m**, at the low edge
   of the band (unchanged, see Part A).
10. **Unforced and forced errors are split by the AI's own pressure
    measure** (only what the opponent's ball forced; what the hitter went
    for is its own). Charters disagree on this split too.
11. **Sources.** Web pages could not be fetched in this environment, so
    every figure comes from search extracts of the cited source.

## Sources

**Physics**

| Key | Source | Link |
| --- | --- | --- |
| PT08 | Cross, R. (2008). Tennis physics, anyone? *Physics Today* 61(9):84 | https://physicstoday.aip.org/quick-study/tennis-physics-anyone |
| CR03 | Cross, R. (2003). Measurements of the horizontal and vertical speeds of tennis courts. *Sports Engineering* 6:95–111 | https://www.researchgate.net/publication/225514950_Measurements_of_the_horizontal_and_vertical_speeds_of_tennis_courts |
| — | Cross, R. Measurement of the speed and bounce of tennis courts | https://www.physics.usyd.edu.au/~cross/PUBLICATIONS/52.%20SpeedAndBounce.pdf |
| CR19 | Cross, R. (2019). Effect of topspin on the apparent speed of a tennis court | https://www.researchgate.net/publication/330849036_Effect_of_topspin_on_the_apparent_speed_of_a_tennis_court |
| — | Cross, R. & Lindsey, C. (2014). Measurements of drag and lift on tennis balls in flight. *Sports Engineering* 17:89–96 (summary) | https://twu.tennis-warehouse.com/learning_center/aerodynamics2.php |
| — | Goodwill, S., Chin, S. & Haake, S. (2004). Aerodynamics of spinning and non-spinning tennis balls. *J Wind Eng Ind Aerodyn* 92:935–958 | https://shura.shu.ac.uk/634 |
| — | Stepanek (1988) lift fit, via Scholte 2017 | https://fse.studenttheses.ub.rug.nl/16434/1/Bsc_appliedMath_2017_Scholte_SIO.pdf |
| ITF | ITF 2023 Technical Booklet (Court Pace Rating, ball rebound) | https://www.itftennis.com/media/4420/2023-technical-booklet.pdf |
| LANE16 | Lane et al. (2016), Hawk-Eye surface impacts on hard court (the group's related paper) | https://link.springer.com/article/10.1007/s12283-017-0228-z |
| KR17 | Kovalchik & Reid (2017). *J Sports Sci Med* 16:489, serve net clearance table | https://jssm.org/tablejssm-16-489.xml/table004.xml |
| ML15 | Rioult et al. (2015), Hawk-Eye serves | https://dtai.cs.kuleuven.be/events/MLSA15/papers/mlsa15_submission_15.pdf |
| SRE13 | Sakurai, Reid & Elliott (2013). Ball spin in the tennis serve. *Sports Biomechanics* 12(1) | https://informahealthcare.com/doi/abs/10.1080/14763141.2012.700189 |
| TDI24 | ATP / Tennis Data Innovations 2024 averages | https://www.atptour.com/en/news/sinner-2024-insights |
| ATP23 | ATP/Infosys, Alcaraz contact height, Madrid 2023 | https://www.atptour.com/en/news/alcaraz-infosys-beyond-the-numbers-april-2023 |
| — | ATP/Infosys, backhand clearance (Medvedev) | https://www.atptour.com/en/news/medvedev-infosys-atp-beyond-the-numbers-september-2024 |
| OTT16 | On the T, AO 2014–16 forehand net clearance | https://plot.ly/~on-the-t/976.embed |

**Match play**

| Topic | Source | Link |
| --- | --- | --- |
| Point endings | Tennis Abstract (2016). Winners, errors and misinformation (Match Charting Project) | https://www.tennisabstract.com/blog/2016/01/12/winners-errors-and-misinformation/ |
| Error and rally benchmarks | Match Charting Project rally stats glossary and benchmarks | https://www.tennisabstract.com/blog/2019/08/17/match-charting-project-rally-stats-glossary/ |
| Unforced errors | Winners and errors leaders | https://tennisabstract.com/reports/winners_errors_leaders_men_last52.html |
| Rally length | O'Shannessy, AO 2015 | https://forum.tennisplayer.net/members/strategy/craig_o_shannessy/four_shot_battle |
| Rally length | Grand Slam rally-length study (2024) | https://journals.sagepub.com/doi/10.3233/JSA-240728 |
| Serve | ATP, serve effectiveness | https://www.atptour.com/en/news/insights-serve-effectiveness |
| Serve | ATP, second-serve points won (~51 %) | https://www.atptour.com/en/news/players-find-success-serving-to-forehand |
| Net play | Tennis Abstract, net play | https://tennisabstract.com/blog/category/net-play |
| Net play | Tennis Abstract, approach shots (70 % won) | https://tennisabstract.com/blog/2026/10/15/where-should-you-hit-an-approach-shot |
| Direction | TennisOne, shot direction | https://tennisone.tennisplayer.net/club/lessons/eng/direction3/part3.php |
| Accuracy | Delgado-García et al. (2019), hitting-accuracy field test | https://digibug.ugr.es/bitstream/10481/59705/1/A%20tennis%20field%20test%20to%20objectively%20measure%20the%20hitting%20accuracy%20based%20on%20an%20Excel%20spreadsheet-%20Practical%20guidelines%20and%20applications.pdf |
| Accuracy | Landlinger et al. (2012). *Eur J Sport Sci* | https://informahealthcare.com/doi/full/10.1080/17461391.2011.566363 |
| Position | Reid et al., AO 2012–14 Hawk-Eye groundstrokes | https://ojs.ub.uni-konstanz.de/cpa/article/view/6659/6018 |
| Position | ATP/Infosys, Tsitsipas on clay | https://www.atptour.com/en/news/tsitsipas-beyond-the-numbers-roland-garros-2023 |
