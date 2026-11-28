# Tennis opponent animation and behaviour reference (for procedural keyframes + IK)

Right-handed player. **t = 0 ms at ball contact**, negative = before contact.
Body frame: **+X = player's right**, **+Y = up**, **+Z = toward the net/target**, origin = between the feet at ground level.
"Shoulder-line rotation" / "hip-line rotation" (yaw): **0° = chest square to the net**, **+90° = side-on with the left shoulder toward the net** (closed, coiled for a forehand), **negative = rotated past square** (chest toward the left, as in a forehand finish).
Joint flexion: **0° = straight** (elbow and knee).

## How this was researched / source tags

- **Web access was partial.** WebSearch worked (it returns summaries and snippets of pages). **WebFetch was blocked by the sandbox network allowlist** (pmc.ncbi.nlm.nih.gov and forums.unrealengine.com failed DNS), so no full papers or pages were read. Numbers tagged `[S#]` were confirmed in search snippets. Numbers tagged `[M]` are **from memory, unverified**: standard biomechanics and coaching values I'm fairly confident of, but treat them as tunable defaults.
- No video was watched. Phase timings for strokes are built from published event timings plus coaching breakdowns.

| Tag | Source |
|---|---|
| S1 | Kovacs & Ellenbecker 2011, "An 8-Stage Model for Evaluating the Tennis Serve", Sports Health. https://pmc.ncbi.nlm.nih.gov/articles/PMC3445225 |
| S2 | Landlinger et al. 2010, "Key factors and timing patterns in the tennis forehand of different skill levels", JSSM 9:643. https://www.jssm.org/jssm-09-643.xml-Fulltext |
| S3 | Fleisig et al. pro serve kinematics, as cited by Kovacs/Ellenbecker & secondary summaries. https://www.researchgate.net/publication/231215748 , https://tennisservehlpe3531.blogspot.com/ |
| S4 | 2024 meta-analysis on serve trophy position (Frontiers Sports Act. Living). https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1432030/full |
| S5 | Newton et al. 2025, tossing arm & serve kinematics, Eur J Sport Sci. https://pmc.ncbi.nlm.nih.gov/articles/PMC12294548/ |
| S6 | Kovalchik/Filipcic et al. split-step timing, pro vs junior (J Hum Kinet 2017). https://pmc.ncbi.nlm.nih.gov/articles/PMC5304278/ |
| S7 | Movement speed before/after split-step (J Hum Kinet 2017). https://pmc.ncbi.nlm.nih.gov/articles/PMC5304280/ |
| S8 | Uzu et al. split-step & choice-reaction stepping; Mecheri et al. split step in world-class returners. https://pure.port.ac.uk/ws/files/13666713/Mecheri_et_al._Accepted.pdf |
| S9 | ITPA / Doug Eng, "Lateral acceleration: Djokovic, Nadal". https://itpa-tennis.org/itpa-blog/lateral-acceleration-djokovic-nadal-and-on-court-training-part-1 , https://www.itpamembers.org/wp-content/uploads/2020/10/ITPA-3.0-Tennis-Lateral-Movement-by-Doug-Eng-Part-1-and-2-PDF.pdf |
| S10 | Rally pace, Australian Open 2017 (ball flight time between contacts). https://www.researchgate.net/publication/326687553 |
| S11 | Return position: ATP/Infosys Medvedev; UBITENNIS; On the T. https://www.atptour.com/en/news/medvedev-infosys-beyond-the-numbers-august-2023 , https://www.ubitennis.net/2021/01/the-strange-talent-of-daniil-medvedev-the-further-he-stands-behind-the-baseline-the-more-he-wins/ , http://on-the-t.com/2022/08/11/Risk-Reward-Serve-Return/ |
| S12 | Tennis Abstract shot-by-shot stats; TennisOne directionals study. https://www.tennisabstract.com/blog/category/shot-by-shot-stats/ , https://tennisone.tennisplayer.net/club/lessons/eng/direction3/part3.php |
| S13 | ATP serve direction (Infosys Beyond the Numbers). https://www.atptour.com/en/news/alcaraz-sinner-infosys-atp-beyond-the-numbers-july-2024 , https://www.atptour.com/en/news/medvedev-infosys-beyond-the-numbers-march-2023 |
| S14 | Rally length / Hawk-Eye Wimbledon (Stone et al.); rally length & player characteristics (JRSS-A). https://shura.shu.ac.uk/32831/11/Stone-AnalysingHawkeyeBallTracking(VoR).pdf , https://www.sfu.ca/~tswartz/papers/tennis_rally.pdf |
| S15 | Animation packs: Motion Cast Tennisman/Tenniswoman (Superhive/Fab/Unity), "Tennis Shots" (Fab), Ailive Tennis Animation Pack 1/2 (Fab), Unity "Male Tennis Player", Rokoko free sports. https://superhivemarket.com/products/tennisman-animations---motion-cast13-vol , https://superhivemarket.com/products/tenniswoman-animations---motion-cast01-vol , https://www.fab.com/listings/78060d27-657b-413d-b442-73f8d18cab75 , https://www.fab.com/listings/125cd00a-7787-4e6e-a31f-a1d9944673ee , https://www.fab.com/listings/8db59171-352b-4975-b729-98a3f9c0311f , https://assetstore.unity.com/packages/3d/animations/tennis-animation-pack-163047 , https://www.rokoko.com/resources/rokoko-mocap-12-free-sports-animations |
| S16 | Reid & Elliott 2002 one- vs two-handed backhand, and JSSM 2015 backhand review. https://www.jssm.org/jssm-14-194.xml%3EFulltext , https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3588639/ |
| S17 | Slice coaching: TopspinPro, Fault Tolerant Tennis, Aceify. https://topspinpro.com/blog/the-tennis-backhand-slice-an-in-depth-guide/ , https://faulttoleranttennis.com/a-primer-on-the-one-handed-backhand/ |
| S18 | Forehand contact / X-factor coaching summaries. https://www.oncourtai.co.uk/tennis-forehand-analysis , https://playsmarttennis.com/2021/01/27/biomechanics-of-the-forehand/ , https://research.poin-t-go.com/en/sports/general/tennis-forehand-power-kinetic-chain |
| S19 | VR tennis reviews: UploadVR Racket Club; WayTooManyGames Tennis League VR; Steam First Person Tennis; Eleven Table Tennis forum. https://www.uploadvr.com/racket-club-vr-review/ , https://waytoomany.games/2023/04/24/review-tennis-league-vr/ , https://steamcommunity.com/app/454140/reviews/ , https://steamcommunity.com/app/488310/discussions/0/1496741765130266552 |
| S20 | Gamedev threads on tennis swing alignment. https://www.gamedev.net/forums/topic/675001-how-to-adjust-the-players-animation-for-a-3d-tennis-game/ , https://gamedev.net/forums/topic/701222-tech-challenge-how-to-avoid-ball-mishits-unity/5401320/ |
| M | From memory, unverified (Elliott/Reid/Knudson textbook values, Tennisplayer.net / Feel Tennis / Essential Tennis / FYB breakdowns). |

---

## 1. Clip list for a complete tennis character

What commercial packs contain [S15]:
- **Motion Cast Tennisman**: 68 clips at 30 fps (idle, warm-up, serves, shots from the spot, runs into shots, drop shots, smashes, reactions to winning or losing a point).
- **Motion Cast Tenniswoman**: 100 clips (3 serves, 36 hits at several speeds, drop shots, and so on).
- **"Tennis Shots" (Fab)**: 19 clips from optical mocap of a coach (backhands, volleys, run cycles, idle, celebration), each as loop, in-place and root-motion versions.
- **Ailive Pack 1**: 5 clips (ready, serve, defend right, backhand right, two-hander left). **Ailive Pack 2**: 6 clips (two-handed upswings, jumping smash, big one-handed swing).
- **Unity "Male Tennis Player"**: keyframed, 8 clips (Idle, Forward, Backward, Left, Right, Forehand, Backhand, Service).

None of the listings shown publish durations. The durations below are typical mocap clip lengths at 30 fps [M]. Set the contact frame in each stroke clip as an event marker.

| # | Clip | Loop? | Typical length | Contact / key event | Notes |
|---|---|---|---|---|---|
| 1 | Ready_Idle (baseline) | loop | 1.5–3 s | – | Slight bounce, racket in front, small weight shifts |
| 2 | Ready_Net (volley ready) | loop | 1.5 s | – | Lower stance, racket head higher |
| 3 | SplitStep | one-shot | 0.35–0.5 s | landing at ~0.3 s | Chain into any movement clip |
| 4 | Shuffle_L / Shuffle_R (side-step) | loop | 0.5–0.6 s per cycle | – | Feet never cross |
| 5 | Crossover_L / R (first big step + run) | one-shot→loop | 0.3 s start | – | Hip opens 45–90° toward the run |
| 6 | Run_Fwd / Run_Back (backpedal + drop-step) | loop | 0.6–0.7 s per cycle | – | Backpedal is shuffle-like, chest stays to the net |
| 7 | Sprint_Lateral (wide ball) | loop | 0.5 s per cycle | – | |
| 8 | Decel / Adjust steps | one-shot | 0.3–0.6 s | – | Small steps before contact |
| 9 | FH_Open (in place) | one-shot | 1.4–2.0 s | ~0.7–0.9 s in | Main rally clip |
| 10 | FH_Neutral / closed | one-shot | 1.5–2.0 s | ~0.8 s | |
| 11 | FH_Run (on the run, wide) | one-shot | 1.2–1.6 s | ~0.6 s | Open stance, often a hop/slide finish |
| 12 | FH_Low / FH_High variants | one-shot | as FH | | Or drive with IK and spine bend |
| 13 | BH_2H (neutral / open) | one-shot | 1.4–2.0 s | ~0.8 s | |
| 14 | BH_Slice_1H | one-shot | 1.4–1.8 s | ~0.8 s | Defensive / approach |
| 15 | Volley_FH / Volley_BH | one-shot | 0.8–1.2 s | ~0.4 s | Includes step-in |
| 16 | HalfVolley FH / BH | one-shot | 1.0 s | ~0.5 s | |
| 17 | Overhead_Smash (standing + scissor jump) | one-shot | 1.8–2.5 s | ~1.2 s | |
| 18 | Serve_Flat / Serve_Kick (with landing) | one-shot | 2.5–3.5 s (from stance) | ~1.8–2.4 s | Includes toss |
| 19 | Serve_Bounce (pre-serve ball bounces) | loop/one-shot | 2–5 s (2–5 bounces) | – | |
| 20 | Return_FH / Return_BH (compact block) | one-shot | 1.2 s | ~0.5 s | Shorter backswing |
| 21 | Recovery_Shuffle back to center | loop | – | – | After the follow-through |
| 22 | DropShot FH / BH | one-shot | 1.4 s | ~0.8 s | Packs ship 1–3 |
| 23 | Lob (defensive) | one-shot | 1.6 s | | |
| 24 | React_FistPump / "Come on" | one-shot | 1.5–2.5 s | – | |
| 25 | React_Disappoint (head drop, racket swipe, hands on hips) | one-shot | 2–3 s | – | |
| 26 | Walk_BetweenPoints (walk to towel or back to the baseline, racket twirl) | loop | 1.0–1.1 s per cycle | – | ~1.2 m/s |
| 27 | Celebrate_Match / Shake hands | one-shot | 3–5 s | – | Optional |

---

## 2. Modern forehand (topspin, semi-western grip)

### Event timeline (open stance, neutral rally ball, ~1.25 s between contacts)

| t (ms) | Event / pose | Notes |
|---|---|---|
| −1250 | Opponent contacts the ball. Own split-step lands at ~−1100 (see §6) | |
| −1050…−900 | **Unit turn** starts: shoulders and hips turn together, both hands on the racket, racket head up. Movement begins | Read the ball direction first |
| −800…−600 | Unit turn complete: shoulder line **+90…+110°**, hips **+45…+70°** (open stance) | Left arm straight, pointing across the body/at the ball, parallel to the baseline |
| −650…−500 | **Ball bounce** (on own side). **Preparation should be complete by the bounce** (coaching standard) | |
| −500…−300 | Take-back: hitting hand at **shoulder height or a bit above** (~1.4–1.6 m), ~0.3–0.5 m behind the right shoulder. Racket tip up / over the head (loop), elbow away from the body (~45–60° from the torso), elbow flex ~90–110° | "Loop" or "straight-back" variants |
| −300…−250 | Racket drops below the ball: **"pat-the-dog" / lag position**. Strings face the ground/back fence, racket head drops to ~knee–hip height (0.4–0.7 m), butt cap points toward the incoming ball. Wrist laid back (extension) **~30–45°** | |
| −250…−200 | **Forward swing starts** with the legs/pelvis (hip rotation begins before the shoulders). Max hip–shoulder separation here: **~20–30°** (shoulders more coiled than hips) [S18] | Open stance: weight loaded on the RIGHT leg, right knee flex ~45–60° |
| −120…−70 | **Peak pelvis angular velocity at ≈ −75 ms** (elite −75 ± 8 ms) [S2] | |
| −60…−40 | Peak trunk (upper torso) angular velocity [M] | |
| −30…−10 | Peak shoulder horizontal adduction / internal rotation speed. Wrist lag released | |
| **0** | **CONTACT** (details below) | Racket head speed **~31–33 m/s** (elite 33.1 ± 2.4, high-performance juniors 31.1 ± 1.9 m/s) [S2]. Club players ~20–25 m/s [M] |
| 0…+50 | Racket keeps travelling through the ball line ~0.3–0.5 m, then the forearm pronates | Head still at the contact point |
| +50…+150 | **Windshield-wiper**: the racket head rotates around the hand from right to left, strings turning to face the ground | |
| +150…+300 | **Finish**: either (a) over the left shoulder, butt cap pointing at the target, elbow at chin height, or (b) "reverse/buggy-whip" finish at the left hip or on the right side (high, short balls; on the run). Shoulder line **−20…−45°** | Left hand catches the racket throat at the left shoulder in (a) |
| +300…+500 | Recovery: right foot swings forward/around (open-stance "kick-back"), first shuffle step back to the recovery position | |
| +500… | Shuffle/crossover back toward the bisector, then split again | |

Total visible stroke (unit turn to finish): **~1.0–1.3 s**. Forward swing (lag position to contact): **~150–250 ms** [M]. Elite table-tennis forward swing ~139 ms for comparison; tennis is longer.

### Pose at contact (neutral waist-high ball)

| Item | Value | Tag |
|---|---|---|
| Contact height | **Ideal: waist to chest, 0.9–1.2 m** (ball top of bounce or just after). Shoulder-high: 1.4–1.6 m. Low ball: 0.4–0.6 m (deeper knee bend, ~90° knee) | S18/M |
| In front of the body | **~30–60 cm in front of the front hip** (open stance: in front of the right hip/belly), or ~20–40 cm in front of the shoulder measured shoulder-to-wrist | S18 |
| Lateral distance | Hand ~0.5–0.7 m right of the body centreline; ball (sweet spot) ~0.9–1.2 m right of the centreline | M |
| Arm | Straight-arm (Federer/Nadal style): elbow ~160–175°. Double-bend: elbow ~100–130°. Default: ~140° | M |
| Wrist | Still slightly extended, ~10–25°. Racket roughly in line with the forearm, tip slightly below the hand on low balls | M |
| Racket face | Near vertical: **0–10° closed** (top edge forward) for topspin, square for flat | M |
| Racket path | Low-to-high **~25–35°** above horizontal for a rally topspin, 40–60° for heavy spin / defensive, ~10–15° flat drive | M |
| Shoulders at contact | Shoulder line **~0…+15°** (almost square to the net, open stance), hips ~ −10…0° (already open) | M |
| Head / eyes | Head still, eyes on the contact point, held there ~100–200 ms after contact (Federer-style) | M |
| Left arm | From pointing at the ball (left hand ~0.4 m in front of the right shoulder), pulls in to the left side of the chest at ~−50 ms; elbow tucks to the ribs to stop the torso and whip the arm | M |
| Weight | Open: load the right leg, drive up and rotate. Often both feet leave the ground by +50…+150 ms (pro "air forehand"). Neutral: step onto the left foot, weight 70% front at contact | M |
| Knees | Load ~45–60° flexion at −250 ms, extend toward ~20° at contact | M |

**Stance selection** [M]: open stance for wide balls, high balls and return of serve (≈ default in pro rallies). Neutral/square when stepping in to a short ball or approaching. Closed only when stretched very wide (defensive) or on low slices.

---

## 3. Backhands

### 3a. Two-handed backhand (right hander: right hand bottom on a continental grip, left hand top on a semi-western grip; the left arm is the "forehand" arm)

| t (ms) | Event / pose |
|---|---|
| −1000…−800 | Unit turn to the LEFT: shoulder line rotated past side-on, **~ +100…+120° toward the left** (right shoulder points at the net, chin on the right shoulder). Hips ~ +60…+80°. Both arms nearly straight or slightly bent, racket head up behind the left hip |
| −600 | Ball bounce: preparation complete. Racket hands ~ hip–chest height behind the left hip, racket tip up/back |
| −300…−200 | Loop drop: racket head drops below the ball (~knee height), hands ~0.3–0.4 m behind the left hip |
| −250 | Forward swing starts: step onto the RIGHT foot (neutral stance) or load the left leg (open stance) |
| −80…−50 | Peak pelvis then trunk rotation. The 2HBH relies more on trunk rotation than the 1HBH. Reid & Elliott: hip rotation similar to the 1HBH, but **greater shoulder rotation** in the 2HBH [S16] |
| **0** | **Contact**: ~20–40 cm in front of the front (right) hip, slightly closer to the body than the forehand (ball ~0.7–0.9 m left of the centreline). Height ideal 0.8–1.1 m. Both arms extended (right elbow ~160–170°, left elbow ~140–160°). Face square/slightly closed. Path ~20–30° upward. Shoulders ~ +10…+30° (still slightly side-on, less open than the FH) |
| +100…+250 | Follow-through: hands finish high over the RIGHT shoulder, racket behind the head, elbows at shoulder/chin height. Chest faces the net or slightly beyond (−10…−20°) |
| +300… | Recovery steps |

Racket speed is a little lower than the forehand: ~25–30 m/s at elite level [M].

### 3b. One-handed slice backhand (continental grip)

| t (ms) | Event / pose |
|---|---|
| −900…−700 | Turn: shoulders ~ +100…+110° to the left (sideways, right shoulder to the net). Left hand on the throat, taking the racket back **high**: racket head above the hand at ~shoulder–head height (1.4–1.7 m), behind the left shoulder. Face open |
| −250 | Forward swing starts: step onto the RIGHT foot (closed/neutral) |
| −250…0 | Path **high-to-low then forward, ~30–45° downward** ("swing down and forward on roughly a 45° angle", not a chop) [S17]. The left arm separates backward (arms open like wings, "show the chest") |
| **0** | **Contact**: ~20–40 cm in front of the right (front) hip. Lower point OK: knee to waist (0.4–1.0 m). Right arm almost straight (~160–170°). Face **open ~10–15°** (sources disagree: some say near vertical) [S17]. Racket ~90° to the forearm (racket tip above the wrist) [S17]. **Body stays sideways at contact** (shoulders ~ +70…+90°), it does not rotate open |
| 0…+200 | Extend forward toward the target ("long through the ball"), then the racket rises to ~shoulder height with the face open, finishing out to the right side. Left arm back, both arms spread (~150–180° between them) |
| +300 | Recovery: back foot comes round, shuffle |

The slice is slower: racket speed ~15–22 m/s [M]. Ball ~70–100 km/h, backspin, low bounce. AI use: defensive wide backhands, approach shots, change of pace.

### 3c. One-handed topspin backhand (optional)

Like the slice but with the racket dropped low (~knee height) and the path ~30° upward. Contact ~40–60 cm in front of the front hip (further forward than the 2HBH). Body stays sideways. Finish high with the arms spread [M/S17].

---

## 4. Serve (flat / kick), right hander, deuce court

### 4a. Kovacs & Ellenbecker 8-stage model [S1]

3 phases: **Preparation** (stages 1–4, store energy), **Acceleration** (5–6, release), **Follow-through** (7–8, decelerate). Two stages, **cocking and contact, are instants**, not intervals. Timings are compiled from [S3/S5/M].

| # | Stage | t (ms, contact = 0) | Key pose for keyframes |
|---|---|---|---|
| 1 | **Start** | −2000…−1300 | Stance behind the baseline: left foot ~45° to the baseline, ~0.1 m behind the line. Right foot ~shoulder width behind it, parallel to the baseline. Shoulder line ~ +80…+90° (side-on). Weight on the front foot at the ready, then rocks back. Ball and racket together at waist–chest height in front |
| 2 | **Release** (ball leaves hand) | **≈ −1000…−900** | Both arms go down together then up ("down together, up together"). The tossing arm goes up straight, releasing at ~eye–head height (1.6–1.9 m), ~0.3–0.5 m in front of the front foot and ~0.2 m right (flat) / above the head or behind it (kick). Weight shifts onto the front foot |
| 3 | **Loading** | −900…−350 | Knee bend: **front knee flex ~65° (64.5 ± 9.7°), back knee ~67°**, trunk tilt (lateral/back) **~25°** [S4]. Front hip pushed toward the court, shoulder line tilted: left shoulder higher, ~ +15…+30° above the right. Racket arm forms the **trophy position**: upper arm ~90–100° abducted (elbow at/above shoulder height), elbow flexed ~90–100°, racket tip up. Tossing arm still pointing up at the ball. Shoulder line rotated ~ +100…+120° (back partly to the net). Platform stance: the back foot slides up next to the front foot; pinpoint stance: it stays |
| — | Toss apex | ≈ −350…−250 | Apex ~**0.3–0.6 m above the contact point** (flat: lower; kick: a little higher and more over the head). Ball falls ~0.4 m to contact in ~0.25–0.3 s [M] |
| 4 | **Cocking** (instant, end of preparation) | **≈ −90 ms** | **Max shoulder external rotation ~172 ± 12°** (glenohumeral + scapular + trunk extension combined), shoulder abduction **~101 ± 13°**, horizontal abduction ~7°, **elbow flexion ~104 ± 12°** [S3]. Racket head pointing at the ground behind the back ("racket drop"), low point ~0.5–0.7 m below the shoulder. Leg drive near complete (knees approaching 0° flexion) [S3]. Feet leaving the ground. Tossing arm pulled down and tucked toward the left hip/chest |
| 5 | **Acceleration** | −90…0 | Trunk rotates toward the net and flexes forward. Peak upper-torso angular velocity at **≈ −58 ms (men) / −75 ms (women)** [S3]. Elbow extends (~2000°/s), shoulder internal rotation is the fastest motion (~2000–2500°/s) [M]. Jump: **feet 15–30 cm off the ground** (pros), body moving up and forward into the court [M] |
| 6 | **Contact** (instant) | **0** | Arm straight, ~**100–110° abduction** (racket arm and shoulder line at ~ +10…+20° to vertical, not straight up). Trunk tilted toward the left. **Contact height ≈ 1.5 × body height** (e.g. ~2.9 m: a high-performance male group measured ball height at impact ~291–293 cm) [S5/M]. Contact **~0.3–0.6 m inside the baseline (into the court)** and ~0.2–0.4 m right of the left foot line (flat). Kick: contact more above the head/slightly left, brush up and to the right (~7 o'clock to 1 o'clock path). Racket speed elite ~40–50 m/s. Shoulders ~ +0…+20° (nearly square to the net). Head up, eyes on the contact point |
| 7 | **Deceleration** | 0…+150 | **Pronation + internal rotation**: the palm turns out and the racket edge leads, the racket face turns to the right/outward. Arm sweeps down across the body |
| 8 | **Finish** | +150…+400 | **Land on the LEFT (front) foot ~0.5–1.0 m inside the baseline** at ~ +200…+300 ms. The right leg kicks back up behind for balance. Racket finishes past the left hip/thigh. Trunk flexed forward ~30–45° |
| — | Recovery | +400…+900 | Right foot comes down, split step at ~+0.8–1.0 s (timed to the returner's contact, which comes ~0.7–1.0 s after serve contact for a first serve), moving to ~0.5–1 m behind the baseline at the centre mark, or forward (serve and volley) |

Total motion from stance to contact is **≈1.0 s for toss-to-impact in high-performance males** (0.97–1.05 s; higher or more forward tosses lengthen it) [S5]. The tossing arm began extending at ~70–75% of the swing duration in normal serves [S5].

**Flat vs kick** [M]: kick toss ~0.2–0.3 m further left (over the head), more knee bend and trunk extension (back arch), the racket brushes at ~45° upward and to the right, and the ball is ~20% slower (~150–170 km/h vs 190–220 km/h flat, men). Second serves are almost always kick/slice.

**Pre-serve routine** [M]: walk to the mark (3–6 s), look at the opponent, bounce the ball **2–5 times** (each bounce ~0.5–0.6 s; Djokovic famously does many more), pause ~0.5–1 s, start. Rule: 25 s shot clock between points. The bounce is a dribble with the left hand, the racket held in the right hand at the hip, knees soft.

---

## 5. Volley, half-volley, overhead

### Volley (continental grip) [M]

| t (ms) | Event |
|---|---|
| −600…−400 | Net ready: ~1.5–3 m from the net, stance wide, knees ~40–50°, racket in front at chest height, head above the hand |
| −400…−300 | Split step lands as the opponent hits (passing shots arrive in ~0.4–0.7 s at the net) |
| −300…−150 | Short shoulder turn ~30–45° (not side-on). Racket set at the side of the body, head UP above the wrist (~45°), at most ~0.3 m back from the body. **No big backswing** |
| −150…0 | Step forward and across with the opposite foot (FH volley: left foot; BH volley: right foot), "punch". The racket travels ~0.3–0.5 m, slightly high-to-low |
| **0** | **Contact ~40–60 cm in front of the body**, wrist firm, face slightly open (~10–20°). Height: chest ideal. Low volley: knees bent to ~90°, face open more, the racket head stays above the wrist where possible |
| 0…+150 | Short follow-through (~0.3 m), back to ready |

FH volley contact ~0.5 m right of the body; BH volley: shoulder turn more side-on, contact ~0.3–0.5 m in front of the right shoulder, left hand releases the throat and pulls back.

### Half-volley [M]

Ball taken **within ~0.1–0.3 m of the bounce** (0–0.3 m above the ground). Very low body: back knee near the ground, knee flexion ~100–120°, short backswing, face slightly closed/neutral. The racket meets the ball just after the bounce, low-to-high ~10–20° lift, short finish. Time from the bounce to contact ~20–60 ms.

### Overhead smash [M]

| t (ms) | Event |
|---|---|
| −1200…−800 | Turn side-on (shoulder line +90°) immediately on seeing a lob. Racket straight up into an abbreviated trophy (no racket drop loop: elbow up, racket behind the head). Left arm points up at the ball |
| −800…−200 | Move back with shuffles or crossovers (not backpedalling straight), positioning the ball ~0.3–0.5 m in front of the head |
| −200…−100 | Load the right leg. On deep lobs: **scissor kick**, jumping off the right leg; the legs switch in the air |
| −90…0 | Racket drops behind the back, then accelerates as in the serve |
| **0** | Contact **~1.4–1.5 × body height**, ~0.3–0.5 m in front of the head, slightly right. Arm straight |
| 0…+300 | Pronate, finish on the left side. Land on the left foot (scissor) or both feet |

---

## 6. Movement & footwork (numbers)

### Ready position [M]
- Feet **~1.3–1.6 × shoulder width** (~0.6–0.8 m between the heel centres for an adult), weight on the balls of the feet.
- Knee flexion **~25–40°**, hip flexion ~30–40°, trunk leaning forward ~15–25°.
- Racket in front of the body at **waist–chest height (~1.0–1.2 m)**, ~0.3–0.4 m in front of the belly, head up ~45° above horizontal. Left hand on the throat. Elbows relaxed in front of the hips.
- Baseline ready is a little taller; at the net, a lower and wider stance.

### Split step
| Item | Value | Tag |
|---|---|---|
| Timing | Pros **start the hop around opponent contact or just before**. Coaching rule: feet land as, or just after, the opponent hits | S8 |
| Response (first movement) after opponent impact | ATP ~0.31 s average (juniors: boys 0.36, girls 0.29 s). Returns and volleys **~0.14–0.18 s** after the opponent's impact. Baseline rallies most often **0.16–0.48 s** | S6 |
| Serve return | Hop begins near the server's contact. Landing when early ball-flight info is available (~130 ms), lateral movement ~180 ms after the server's contact (secondary source) | S6/S8 |
| Flight time | 60–170 ms (juniors) | S8 |
| Hop height | ~3–10 cm (it is a small hop, not a jump). Feet land wider than the take-off stance; often the far foot lands a fraction later / turned toward the move | M |
| Benefit | Choice-reaction step-and-reach 764 ± 106 ms with split vs 868 ± 63 ms without | S8 |
| Movement speed near the split | ATP players ~1.0–1.9 m/s (faster than juniors) | S7 |

**Animation recipe**: take-off at t_opp − 80 ms, apex at t_opp − 30 ms, landing at t_opp + 30…60 ms, first step starting at t_opp + 150…200 ms (pro AI). For a lower-skill AI, add 50–150 ms of extra reaction time.

### First-step patterns [M]
- **Short lateral (< 2 m)**: open step / jab with the outside foot, then shuffle (side-steps), last step loading the outside leg (open-stance hit).
- **Medium–wide (2–4 m)**: **pivot + crossover**. Push off the inside foot, the outside foot turns out 45–90°, the inside leg crosses over, then run 2–4 steps, then 1–3 small adjustment steps.
- **Very wide**: run, sliding/open stance, hitting on the run (FH_Run), then **cross-step (crossover) recovery** back 1–2 steps then shuffle.
- **Forward (short ball)**: run, deceleration "split" steps, step in (neutral stance).
- **Backward (deep ball / lob)**: drop step (pivot) + crossover backwards or a backward shuffle, chest stays to the side.
- **Adjustment steps**: 2–4 small steps (~0.2–0.4 m each, ~120–150 ms each) in the last ~0.4–0.6 s before contact. The **set step** (load leg planted) lands ~200–350 ms before contact.

### Speeds and accelerations
| Item | Value | Tag |
|---|---|---|
| Top sprint speed on court | ATP **~15–16 km/h (4.2–4.5 m/s)**, WTA ~13–14 km/h (3.6–3.9 m/s) | S9 |
| Peak lateral acceleration | Djokovic ~4.8 m/s², Nadal ~4.7 m/s² (to the FH), ~4.3 m/s² (to the BH) | S9 |
| Deceleration | Typically larger than acceleration: ~5–8 m/s² for elite players (sliding/braking) | M |
| Club player | Top ~3–3.5 m/s, acceleration ~3 m/s² | M |
| Distance per shot | **Most shots need < 3 m of movement**. Runs > 4.5 m on only ~5% of shots (clay study) | S9 |
| Distance per point | ~8–14 m (ATP) | S9 |
| Time opponent contact → own contact (baseline rally) | **~1.2–1.3 s** mean (AO 2017: 1.2 s). Range 1.06–1.5 s. AO 1.22 s, RG 1.35 s, Wimbledon 1.27 s. 1985–89: 1.45 s → 2015–18: 1.26 s | S10 |
| Groundstroke ball speed | Pro ~110–130 km/h average (FH peak 150+) | S10/M |

### Court positioning
- **Baseline rally**: pros stand **~0.5–2 m behind the baseline** (deeper on clay: 2–4 m; aggressive players near the line) [M].
- **Recovery position**: the **bisector of the opponent's possible shot angles**, not the centre mark. When you hit cross-court, recover ~0.5–1.5 m to the same side as the ball has been hit (toward your own cross-court side). When hitting down the line, recover further (must cover the cross-court). Recover ~0.5–1 m behind the baseline [M].
- **Return of first serve**: typical top player **~1.9 m behind the baseline** (Djokovic 1–2 m, Nadal on hard courts 2–4 m, Medvedev 4.5–6 m). Laterally on the bisector of the serve angles (deuce: ~0.5–1 m inside the singles sideline) [S11]. **Second serve**: ~0.5–1 m closer (on or near the baseline, ~0–1 m behind) [M].
- **After serving**: land ~0.5–1 m inside the court, back to ~0.5–1 m behind the baseline near the centre (~0.5 m to the side of the serve), split as the returner hits [M].
- **Approach to the net**: when the opponent's ball lands short (inside ~the service line + 1–2 m) and is ≤ waist high, hit an approach (usually down the line, slice or drive). Run through and split at **~the service line or 1–2 m inside it** when the opponent hits, then close to **~2–3 m from the net** for the volley. Pros come in on ~10–15% of points (much higher serve-and-volley share in doubles) [M].

---

## 7. Tactics data for a believable AI

| Item | Value | Tag |
|---|---|---|
| Direction from the BH corner (WTA) | Cross-court ~47%, down the line ~17%, rest middle/inside-out. Of DTL shots, 23% winners, 19% UEs | S12 |
| Direction from the ad-court BH (ATP study) | 69% cross-court, 19% DTL | S12 |
| Default rally rule (AI) | Rally ball: **~60–70% cross-court, ~15–25% down the line, ~15% middle**. Change direction (DTL) mainly on a short, comfortable ball. On a defensive/stretched ball: high cross-court or middle, ~90% | S12/M |
| Inside-out FH | On balls to the BH corner, aggressive players run around to hit an inside-out FH ~30–50% of the time when there's time | M |
| Targets / margins | Rally target ~1–2 m inside the sideline and ~1.5–3 m inside the baseline. Aggressive ~0.5–1 m from the lines | M |
| Net clearance | Medium-pace topspin rally ~0.9–1.2 m (3–4 ft) above the net. Flat drive ~0.3–0.6 m. Defensive ~2–3 m. Slice ~0.2–0.5 m | coaching/M |
| Rally length | Most points are short: **0–4 shot rallies ≈ 70% of points** (1 shot, i.e. ace or missed return, is the most common rally length; double faults the least) | S14/M |
| First-serve % (ATP) | ~60–65% in; first-serve fault rate ~0.40 | S14/M |
| First serve points won | ~70% (~69.5% in one Hawk-Eye study) | S14 |
| Serve direction | First serves aimed mostly **Wide and T** (some players ~55% T), body is rarer. Second serves: more body, e.g. deuce 2nd: Wide 14–19%, Body 27–44%, T 37–59% | S13 |
| Serve speeds | Men 1st ~185–210 km/h, 2nd ~145–165. Women 1st ~160–175, 2nd ~130–145 | M |
| Errors (pro) | Unforced errors ~1 per 5–8 rally shots in neutral rallies. Each extra metre of running / lateness raises the error rate sharply | M |

**Quality degradation model** (suggested AI parameters [M]):
- **Stretched** (> 3 m run or contact > 0.5 m off the ideal lateral distance): ball speed −20…−40%, ~+50% net clearance (higher, safer), aim cross-court/middle, deeper margins, error probability ×2–3.
- **Late** (contact behind the front hip): direction pushed **toward the wrong side**. A late FH goes inside-out/right; a late BH goes inside-out/left. Angle error ~5–15°, speed −15%.
- **Early**: pulled cross-court, risk of netting.
- **On the run**: forced to use open stance / a slice backhand. Topspin FH "buggy whip" finish.
- **High ball (above the shoulder)**: speed −10–20%, more spin. **Low ball (below the knee)**: must lift, so slower and more net clearance; the slice gets more likely.
- **Comfortable short ball (< service line + 2 m, waist high)**: attack (speed +20%), DTL probability ↑ to 40–50%, approach to the net ~30–50% of the time.

---

## 8. Procedural animation tips (gamedev + derived)

1. **Contact-time driven clips**: each stroke clip has a contact frame. When the AI decides to hit, compute the predicted ball arrival time T_hit at the chosen contact point, then **time-warp the pre-contact part of the clip** so the contact frame lands exactly at T_hit (allowed speed range ~0.8–1.25×; outside that, choose a shorter/longer variant). The post-contact part runs at 1.0×. Gamedev threads describe this approach: predict the ball path, find where and when it crosses the character, then blend swing animations + IK to bring the racket there [S20].
2. **Spatial blend + IK**: author 4–9 contact-height/distance variants (low/mid/high × close/far) and blend by predicted contact location (2D blend-space corners [S20]). Then apply a small **IK correction** on the hitting arm / racket over the last ~100–150 ms only (weight ramps 0 → 1 from −150 ms to −20 ms, back to 0 by +100 ms) so the sweet spot hits the ball. Unity's built-in IK only targets hands/feet, so place a "racket sweet-spot" target offset from the hand and solve the hand target as ball_pos − R·offset [S20].
3. **Root positioning**: the AI must arrive so the ball is at the clip's authored contact offset relative to the root (e.g. FH: +1.0 m right, +0.4 m forward). Plan the run target = predicted ball position at contact height minus that offset. Arrive ~250–350 ms before contact (the set step), then stop or adjust.
4. **Upper/lower body layering**: locomotion (shuffle/run/adjust steps) on the legs and pelvis, stroke on the spine + arms, with a **spine-twist blend**. The pelvis yaw comes from the stroke clip during the last ~300 ms (open-stance hip rotation) and from locomotion otherwise. Masking at spine_01 with a falloff (spine_01 30%, spine_02 60%, spine_03 100% stroke).
5. **Foot planting**: lock the planted foot in world space during the load and the swing (−300…+100 ms), using two-bone leg IK + pelvis height compensation. Allow the right-foot pivot (heel lifts and rotates) in open stance. Allow both feet to leave the ground for ~100 ms after contact on aggressive FH/serves.
6. **Head look-at**: track the ball with the head/eyes (neck yaw/pitch limits ±70°/±40°). Clamp the look to the contact point from −100 to +150 ms (still head). Then look back to the opponent. While serving, look at the toss.
7. **Kinetic-chain lag**: if procedurally generating rotations, offset the peaks: pelvis −75 ms, thorax −50 ms, shoulder −30 ms, elbow/wrist −10…0 ms [S2/S3]. Use the same offset to drive secondary motion (the racket lags the hand) with springs.
8. **Ball toss**: physically spawn the ball from the AI's left hand at the release frame with velocity v = sqrt(2·g·h_rise), and trigger the swing so the contact frame lands when the ball has fallen to contact height. Re-solve if the toss is off (a "bad toss" catch animation adds realism).
9. **Anticipation & readability**: give the AI a visible unit turn ~150–250 ms after the opponent's contact. The player reads intent from the shoulder turn and racket take-back. Disguise: delay the final pelvis rotation for down-the-line shots.
10. **Swing input forgiveness (for the player's racket)**: phone/motion tennis games buffer swings ~0.3 s and grade them as Early/Perfect/Late, and a web prototype used a ~280 ms forward-swing window [S20 / search summary].

---

## 9. VR tennis conventions & comfort (brief)

- **Locomotion approaches seen** [S19]:
  - *Racket Club*: no artificial locomotion during play (real walking in a room-scale court). Off-court it uses the left stick for smooth movement and the right stick for teleport. Players complain about the space needed and about the AI moving while they can't.
  - *Tennis League VR*: analog movement exists but is buried in the settings, and the default movement felt unnatural to the reviewer.
  - *First Person Tennis*: thumbstick movement, but locomotion reportedly doesn't work when receiving serve.
  - Other titles (from memory, e.g. Tennis Esports, VR Tennis Online): **auto-positioning / "assisted movement"** that moves the player toward the ball laterally, plus optional stick movement.
- **Lessons**: offer (a) smooth stick locomotion with tunable speed (~3–4.5 m/s cap, short acceleration, tied to a real-tennis max), (b) optional **assisted movement** (auto-track laterally toward the predicted contact offset; the player only does the swing), (c) physical room-scale movement always added on top. Locomotion must keep working at all times, including during the opponent's serve.
- **Serve/toss**: common is **grip to hold the ball, release the grip to toss** (First Person Tennis). Eleven Table Tennis never added an auto-toss (players expect a manual toss). Offer an **assisted toss** option (button press = ideal toss) plus an underarm option for limited ceilings (users warned "be careful of your ceiling" with real-style serving [S19]).
- **Comfort**: snap turn (30°/45°) plus a smooth-turn option. Mostly unneeded in a match since the player faces the net. Optional **vignette during stick movement**. Keep the camera horizon fixed and never move the player's head without input (no auto camera rotation). Lateral strafing is the most nauseating motion, so vignette strength should scale with lateral speed.
- **Hand options**: dominant hand setting (left/right racket), a racket angle/grip offset calibration (pitch ~ −30…−45° from the controller), a haptic pulse on contact (~20–40 ms) scaled by impact speed.
- **Fairness**: if the AI moves while the player can't (Racket Club complaint), it feels unfair. Cap the AI's movement speed and reaction time at levels matched to the selected difficulty (see §6 speeds).
