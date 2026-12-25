# TennisVR

Real tennis in WebXR for Meta Quest 3 / 3S. Your controller is the racket:
every forehand, slice and serve is your own swing, the ball flies with real
drag, spin and bounce, and you move around a full show court with the
thumbstick against a CPU opponent who plays like a real player. Plain
three.js ES modules, no other runtime dependencies, and no asset files:
the court, crowd, players, textures and sounds are all generated in code.

On a desktop browser (or any browser without a headset) the landing page
says how to open the game on a Quest, with the page's address to copy, and
plays an AI-vs-AI exhibition match behind its panel with a TV-style camera.
The panel leads with **Enter VR** (and, after a session, *Your last
session*), then the Play style, the tournaments, a controller map that
follows your racket hand (with a *Left-handed* switch), and the match;
everything else (comfort, racket alignment, sound, graphics, *New player:
reset everything*) is folded under *More settings*. On a phone the stadium
and its sound wait for *Watch the exhibition*: the panel covers the view.

**At a glance**

- *Play styles*: **Easy** (the default: swing near the ball and it goes in,
  the game moves you to it, your serve floats down), **Assisted** (the middle
  step: the game moves you to the ball and floats your toss, a little
  quicker; swing when the ball lights up; you aim, and a smaller swing zone
  grows if you miss; a player who had chosen Assisted before is told so once),
  **Light** (a bigger ball and a little aim help)
  and **Simulation** (real physics; only the *Toss assist* and *Serve help*, on until you turn them off, help). B / Y ›
  Play style.
- *Modes*: a match against one of four CPU opponents (Beginner · Pemberton,
  a friendly hitting partner; Club · Adeyemi, steady; Pro · Moretti, pace,
  depth and angles, comes to the net behind a good approach and covers the
  line; Legend · Sandoval, a step above Pro), who serve once you have read
  the score: never while a card is up, nor before the view is clear and
  you are in place,
  rally practice, serve practice and the ball machine (patterns, speeds, lit
  targets). On Easy the opponents above the Beginner miss Easy's safe ball
  less, hit harder and deeper, and Auto-move only reaches a ball a quick
  player could; when you are losing they ease off a little (what a scripted
  player wins against each: the table in [Play style](#play-style)).
- *Match length*: Tiebreak to 7, Quick (first to 4 games, a deciding point
  at deuce), One set, Best of 3.
- *Tournaments*: four events of three matches each, a draw, a trophy for
  the champion (B / Y › Match › Tournament, or the landing page).
- *Courts*: hard, clay and grass, by day, at golden hour or at night.
- *The first minutes*: a ready step (which hand holds the racket, seated or
  standing) and a one-minute lesson; the trigger is the OK of every card;
  B / Y is the menu (held during a point).
- *Your session*: B / Y › Help › Your session, and on the landing page after
  it: how it went in words, and a code for support.

```bash
npm install
npm run dev      # https://<your-computer-ip>:5173 on your LAN (see "Play on a Quest")
npm run build    # a static dist/ to host over HTTPS
npm test         # every unit and end-to-end test (node --test, about 2 minutes)
```

Nobody has played this build in a real headset yet: it was built and tested
in an emulator. `docs/dev/DEVICE-TEST.md` is the 15-minute checklist for a
first session on a Quest 3, and `docs/dev/STATUS.md` starts with what is
done, what only a headset can settle and the known issues.

## How the physics is real

Everything the ball does comes from the same simulator, whether you, the
CPU or the shot planner is asking (`src/physics/`):

- **Flight.** Gravity, aerodynamic drag with C_D = 0.55 and Magnus lift with
  C_L = S/(2S + 1) capped at 0.35 (S = Rω/v, Cross & Lindsey), and spin
  decay dω/dt = −0.0067·v·ω. Integrated with RK4 at ≤ 2 ms sub-steps. It
  reproduces Cross's published trajectory tables to within 1.3 %. Topspin dips,
  slice floats, and sidespin curves.
- **Bounce.** Cross's grip-slip model in 3D. A flat ball skids and a topspin
  ball grips and kicks on. Slice skids, loses pace and stays low, and a kick
  serve jumps sideways. The vertical COR falls with impact speed. The three
  surfaces differ only in their numbers: hard COR 0.80 / μ 0.60, clay 0.83 /
  0.75, grass 0.77 / 0.55. That gives ITF court pace ratings of 42 (medium-fast),
  23 (slow) and 51 (fast): on grass a flat ball skids, its bounce 14–16 %
  lower than on hard, and keeps a little more pace. An ITF drop test rebounds 1.405 m (the spec is 1.35–1.47).
- **Net.** The band, cable, mesh and posts are real colliders. A ball that
  clips the tape can trickle over or fall back depending on its spin, and the
  mesh kills a ball dead.
- **Racket.** A 27 in, 320 g frame with 32.5 cm balance, 320 kg·cm²
  swingweight and a 100 in² head. Contact is swept continuously between
  frames, so a 55 m/s ball can't pass through a 35 m/s racket head at 72 Hz. The
  impact uses the free racket's effective mass at the exact contact point (the
  hand can't add mass in a 4 ms dwell), a ball–string COR of 0.85 that drops
  toward the frame, and string friction and snap-back for spin. A centred hit
  comes off much faster than the same swing off the tip or the throat. The
  racket's velocity comes from world poses, so running into a shot adds pace.
- **Feel.** Each contact sends a haptic pulse shaped by the impact. A clean
  hit is a short crisp tap; off-centre hits buzz longer and frame hits jar.
  The off hand ticks as the toss leaves it, and a point you win gives a
  double tick.
- **The CPU plays the same physics.** Every CPU shot is a launch velocity
  solved through the real flight model (`shotSolver.js`), with humanly
  possible speed and spin. It misses because of its execution error, not
  because a script decides it should.

All of this is the **Simulation** play style. The default, **Easy**, keeps the
same ball flight and bounce but makes it a game for anyone on their first day
in a headset: swing at the ball and it goes over, the game walks you to it,
and your serve floats down for you. **Assisted** and **Light** sit in between:
see [Play style](#play-style).

## Controls (in the headset)

| Do this | To |
| --- | --- |
| Left thumbstick | Move around the court: forward is toward the net and sideways along the baseline, whatever you look at (*Move toward: Court*, the default; *Head* moves where you look, *Hand* where that controller points: B / Y › Settings › Controls › Movement & comfort › Move toward). A full tilt is 4 m/s, reached in about 0.1 s (*Move speed* under Controls › Movement & comfort goes up to about 6.5). On Easy and Assisted, Auto-move takes you to the ball by default: a slow glide (at most 2 m/s) for a move of up to 1.2 m, one quick blink right after the opponent's hit for a longer one (*Auto-move: On (glide + blink)*; *On (glide)* or *Off* on the menu's first page) |
| Right thumbstick | Turn: smooth (the default: the further you tilt, the faster, up to 120° a second), or in steps of 45° or 30° (Settings › Turn). It is the right stick whichever hand holds the racket; *Turn stick: Left* (B / Y › Settings › Controls) swaps the two. A smooth turn carries on through the ball and your swing; only a thumb knocked against the racket hand's stick in the middle of a swing does nothing |
| Swing the racket-hand controller | Play a stroke. Every shot is your real swing |
| Serve | The ball sits in your off hand. On *Easy*, pull either trigger (or squeeze and let go of the ball hand's grip): the ball goes up above your racket shoulder and floats down slowly, lit up (green) while it is in reach; swing at it any way you like (overhead, sideways, underarm, even a push) and it goes into the box. On *Assisted*, the same, the ball floating down about twice as fast (closing pass; it was the ideal toss, down a second after the release). On *Light* and *Simulation*, lift it and let go (holding trigger or grip is optional), then hit it on the way down. A dropped toss or a swing that misses comes back to your hand with no fault. Until you have hit two serves in a session, a hint shows how each time you hold the ball (it stays until you toss), and where the racket alignment is. |
| B / Y | Pause menu. Between points a press opens it; with a ball in play hold it 0.3 s (a squeeze in a hard swing cannot stop the point; a short press then is ignored, and the game says once "Hold B / Y for the menu"). On Easy your serve's float before you hit it counts as between points. Point with the racket hand and pull the trigger. B / Y again goes back a page. |
| Trigger (either hand) | The OK of any card that waits for you (the match card, the end screen, the ball machine's round, the tournament's draw and trophy): its first chip says "Trigger or A / X". Never with a ball in play, and only once the card has been up 0.6 s (1.5 s on the end screen, where a trigger meant for a serve is likely) |
| Thumbstick click (stick centred) | Also opens the pause menu, but not while a ball is in play, nor during the lesson before its last card (players told to use a stick press it down) |
| A / X | Re-centre to your spot, or skip the wait after a point (a trigger does too, from a second after the point); in the lesson, hold it for 0.8 s to skip the step (a bar fills along the panel's bottom; a tap does nothing); after match point, play again. When CHALLENGE? shows after a close line call (a match vs the CPU), A / X challenges it (on Easy hold it 0.5 s: a tap skips the wait, as ever); during the replay, it skips to the verdict |
| Trigger / grip (off hand) | Your fingers follow them: the trigger curls the index, the grip the other three, up to a loose fist; resting your thumb on the stick or a button lays it down |
| Hold the Meta button (the headset's own recenter) | The same re-centre as A / X, between points (during a point, when the next one is set up) |
| Off hand on the racket handle (*Backhand: Automatic*) | A two-handed backhand: rest the off-hand controller on the handle just above your racket hand (within ~10 cm of the spot, for 0.4 s; at once with *Backhand: Two-handed*, never with *One-handed*) and the racket follows both hands: a steadier face, and the swing speed from both. The off hand is drawn wrapped round the handle. Take it away (beyond ~17 cm), or let the hands come apart mid-swing (25° or 8 cm), and it is one-handed again in 0.12 s. It never engages while that hand holds the serve ball. |

**Ready?** The first time you enter VR (and until a racket hand has been
chosen), a card asks you to *pull the trigger on your racket hand*: that
trigger sets the racket hand, and no racket is drawn before it.
Either hand is fine; if no trigger comes for 20 s the card says so and its
line pulses (it never guesses). If your eyes are lower than 1.35 m it also
asks *Playing seated?* (trigger: yes; A / X: no). Then the lesson starts
(Help › Lesson runs it again), and in the first match you serve first.

Left-handed players set *Racket hand: Left* (B / Y › Settings › Controls,
or the landing page's *Left-handed* switch) and every hand role swaps (the
two-handed grip, the side-step and the split-step tick included).

**Serve kinds.** The racket's motion through the ball picks the serve, on
every Play style: a flat hit is a **flat** serve; brushing up the back of
the ball (mostly topspin) is a **kick**; brushing round its side is a
**slice**. On Assisted and Light the serve assist keeps that: a kick goes up
over the net with heavy topspin (2200-3400 rpm) at about 82 % of the pace, a
slice curves with 1400-2600 rpm of sidespin at 90 %, a flat serve is the
fastest. The courtside board says which ("Your serve 142 km/h · kick"). It is
read from the spin the impact really gave (a weightless controller, so the
racket's brush, not your forearm's pronation).

### Play style

How much the game helps you hit the ball. It is the first row of the pause
menu and the first block of the landing page's settings, and it changes at
once, mid-point included. The owner's first session on the strict physics
was "unplayable, even on easy it's hard to hit a serve or return"; Assisted
was the answer, and the owner, still on a real Quest, then asked again to
"make the game playable". So **start on Easy** (the default): a controller
has no weight and no strings to feel, depth is hard to judge in a headset,
and a first-timer's swing is far rougher than anything we had tested with.

**Easy** (`docs/dev/reports/easy-mode.md`):

- *Swing at the ball and it is hit.* A ball that comes within reach of your
  racket arm (about 0.6 m round the racket head and the arm, on either side,
  from the shin to above your head) while the racket really swings (2 m/s or
  more, not the backswing) is hit at the closest moment, from where it is:
  it is drawn leaving your strings and easing onto its path. A swing up to
  ~150 ms early or late still connects, and so does your follow-through;
  holding the racket still in its path bunts it back over the net. Never a
  frame or a shank.
- *Your shot* goes where you swing (where you look breaks a tie), 0.9 m
  inside the lines, past the service line, well over the net, faster the
  faster you swing (63 km/h from a push, 92 from a 10 m/s swing, up to 156).
- *Serve:* press the ball hand's trigger; the ball floats down slowly (1.6 s
  in the hitting zone); any swing that meets it serves into the box. Not hit,
  it comes back to your hand: no fault, ever.
- *Auto-move:* when the opponent hits, the game carries you (eased) to where the ball will pass ~0.55 m to
  your racket side between knee and chest (after your shot you stay where you
  are); the stick always takes over, and you are never moved while you
  swing. *Auto-move* on the menu's first page (and its Play style page)
  turns it off, says how it moves you (*On (glide + blink)*, the default:
  moves up to 2.5 m glide, started gently and seldom over 2 m/s, the view narrowing a little more the further;
  only a longer one, or one too late to glide, is one quick blink, never
  within 0.15 s of the opponent's hit or the bounce, never while you swing;
  *On (moves you less)*: a ball about two steps away moves you nowhere and a move stops a step short, the rest is yours;
  *On (blink only)*, never a glide, also A / X when the game asks, once,
  after the first point in which it carried you; or
  *On (glide)*). It works
  on Assisted too, at the same setting. Against Club and up a blink takes
  you only as far as a quick player runs in the time the ball leaves (5 m/s,
  from the middle behind the baseline, from where you stand at the net): a
  fast, wide ball can be out of reach. In a match on Easy against Club and up
  a rally ball is reached as a person runs (2.4 / 3.8 / 4.5 m/s against Club /
  Pro / Legend, from where you have got back to since your last shot, less
  what you run yourself with the stick): moved about, you can be beaten.
- *Cues:* the ring where the ball will bounce; the ball warms as it comes
  and lights up (**green**) when it is time to swing.
- The Beginner's serve is slower (about 60 km/h) and comes to that
  comfortable spot. If you meet nearly every ball and win nearly every
  point, it steps up within the match, part of the way to Club, and back
  down when you lose a few (with the *Coach* on).
- *Your aim:* the ball goes where you swing: straight, a little to one side, to the corner, and from about 34° of swing
  as close to the sideline as it gets. A clean, quick hit keeps up to 45 % of your real shot's direction and spin and goes a
  little faster. From Club up, aiming a clean hit more than 40° or so off straight sends it wide.
- From Club up a wild swing (over ~16 m/s of racket head at the contact) can
  miss now and then; a gentle or normal one never does.

| | Assisted | Light | Simulation |
| --- | --- | --- | --- |
| Making contact | Easy's swing-to-hit, smaller: a ball within ~14 cm of the racket head (less along the arm) while you swing, up to ~45 ms early or late, is hit on the strings; if you miss a lot the coach grows it, up to about Easy's size | a ball 1.8× its size, near misses within ~7 cm; a frame touch is a softer hit near the rim | the true racket and the true ball |
| Your shot | your direction (kept inside the sidelines) and a pace from your swing speed, solved through the real flight model to clear the net and land in; 80 % of the assisted launch and 20 % of your real one. A gentle block or push always goes in (a loopy ball), a wild swipe lands in most of the time | 40 % assisted, 60 % yours; a push still goes in | exactly what the impact gives |
| Serve | any swing that touches the ball (overhead, sidearm, even underarm) goes into the right box, up to ~150 km/h from a fast swing; flat, kick or slice from your racket's brush | half-way; the second serve is safer (80 % assisted, further inside the lines) so a double fault is rare | yours |
| Volley (before the bounce, near the net) | a block keeps 70 % of the incoming pace and every volley goes deep (2-3 m inside the baseline), low over the net, flat to a little slice | the same, 60 % of the pace, a little less deep | yours |
| Overhead (contact above ~1.95 m, swinging level or down at 7 m/s or more) | a smash: flat (300 rpm) and fast, up to ~150 km/h, steeply into the court | the same, a little less safe | yours |
| Toss | a trigger click: the ball floats down above your racket shoulder as on Easy, about twice as fast | the toss assist evens it out | the *Toss assist* setting |
| Beginner opponent | feeds you: slow balls (about 45-50 km/h at the bounce) to your forehand, knee to chest high, about two seconds to get there, and 75 km/h serves into the middle of the box; Club and above play properly | the same | its normal game |
| Moving | Auto-move at your setting, as on Easy | the stick | the stick |
| Cues | a soft ring on the court where the opponent's ball will bounce, the ball glows warm as it comes into your reach and lights up (green) when it is time to swing | the ring | none |

Measured with a scripted first-timer, the "novice" (30 cm contact error in
each direction, 150 ms timing error and one swing in ten 300 ms off, the
face 35° off, a 2-12 m/s swing, never touching the move stick) against the
Beginner: on **Easy** it touches 93 % of the balls it swings at, lands all of
them, serves without a fault on every point, and wins about three
points in four. A competent player's
shots stay its own on Easy: within 7° of where it aimed (mean 2°), and pace
follows its swing. The earlier, more capable "sloppy" beginner (10 cm, 50 ms,
15°, walks with the stick): on Simulation it lands 6 % of its contacts and
double-faults almost every service point; on Assisted it makes contact on
91 % of the balls it can reach, lands 96 % of them and serves in on every point;
Light sits in between.

What scripted players win, % of the points (the only difficulty figures kept
up to date; 800 points a cell on seeds not used for tuning, standard error
0.4-2.1; Simulation with its Serve help on):

| | Easy: Beginner | Club | Pro | Legend | Assisted: Beginner | Club | Pro | Legend | Light: Beginner | Club | Pro | Legend | Simulation: Beginner |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| novice (above) | 74 | 53 | 43 | 33 | 59 | 45 | 41 | 36 | 36 | 17 | 15 | 17 | 4 |
| able first-timer | 79 | 58 | 45 | 38 | 65 | 50 | 44 | 42 | 44 | 21 | 17 | 16 | 6 |
| club player, sloppy | 85 | 68 | 59 | 44 | 82 | 53 | 45 | 42 | 62 | 42 | 33 | 31 | 6 |
| skilled | 94 | 76 | 65 | 57 | 100 | 76 | 66 | 58 | 97 | 90 | 65 | 57 | 95 |

Details: `docs/dev/reports/easy-mode.md` and `docs/dev/reports/assist.md`.

**The coach** (round 6; *Help › Coach*, on by default; Easy,
Assisted and Light, never Simulation). Nobody can test the game on you, so the game learns how you
play and moves its help toward you, within fixed bounds
(`src/game/coach.js`, `docs/dev/reports/coach-and-drills.md`):

- *Timing*: if you swing consistently late (or early), Easy's hit window
  and the "swing now" cue (the ball lighting up) move toward you, up to 150 ms (from the
  median of your last 12 swings).
- *Reach*: if you meet fewer than 3 balls in 4, the zone that counts as a
  hit grows a step at a time, up to 1.35×; it shrinks back once you meet
  nearly everything. On Assisted, whose zone starts small, it grows under
  85 % and faster, up to 4× (about Easy's size; against Club and up under
  92 %, up to 5×).
- *Pace*: struggling against the Beginner on Easy or Assisted, its balls
  come up to 20 % slower.
- *Relief*: while you lose most of the last 14 points, the opponent plays a
  little slower, nearer to you and misses more (every helped style, every
  opponent; on Easy against Club and up only while you also return less than
  about 92 % of the balls); it goes as you win. The other way for a
  player who wins well over two thirds against Club: it misses less and hits
  a little harder. Never in a tournament.
- *Light*: it widens the zone and helps your aim more while your shots go out.
- *Serve*: two floating tosses left unhit in a row and the next floats
  slower.
- After a game it may suggest moving up ("You're ready for more: B / Y › Next
  opponent › Club") or down, never on its own; on Assisted "Want more help?
  Try Easy" may come after any game from the 12th point.
- *Edge* (round 9 final): only after you have beaten an opponent on Easy,
  been told "You're ready for more" and chosen to play it again anyway, and
  only while you win ≥ 70 % of that match's last 10 points with ≥ 95 %
  contact, Easy helps your aim a little less (your own shot keeps at most
  12.5 %). Never in a first match, a tournament, the lesson, the ball machine
  or a serve; back to 0 at every match start or opponent, Play style or mode
  change, and down a step a point as soon as it is not earned (to 0 under
  55 % or 90 %). It says so once a match ("You're playing well — Easy is
  helping your aim a little less. For a real test: B / Y › Match ›
  Opponent."), the Paused page shows "Aim help: reduced" while it is on, and
  *Your session › Details* has a COACH EDGE row (its highest value and the
  points its shots lost out or in the net). What it learnt is kept per
  Play style between sessions (fading 30 % toward neutral each time; *Reset
  coach* forgets it), and the COACH row of *Your session › Details* says what it moved
  ("COACH  60 ms late · zone 1.2× · pace 0.9×"). Scripted players 200-250 ms
  late or early, with a 45 cm contact error or reacting only after the
  bounce all reach ≥ 88 % contact by their 21st-40th ball and win ≥ 55 % of
  the points against the Beginner with it (a 250 ms-late one 32 % → 56 %);
  a competent player plays exactly as without it.

**Your hands.** Both are bare hands (palm, thumb and four jointed, tapering
fingers with nails) ending in a white towelling sweatband, in the skin tone
you choose (*Hands*: Light, Fair, Medium, Tan, Brown or Deep). The fingers
follow your controller, smoothed over about 75 ms. The off hand is relaxed
and open with nothing pressed; its index follows the analog trigger and the
other three fingers the grip button, up to a loose fist, and the thumb
closes with them (or lies down while it rests on the stick or a button).
While you hold the ball to serve it blends into a cup round the ball
(0.12 s) and opens again as the toss leaves; nothing ever closes into the
ball. The racket hand stays wrapped on the grip, thumb round the other
side, whatever the alignment trims; its index lifts up the handle when you
let go of the trigger and the fist tightens a little with the grip button,
never into the handle. Each hand is one draw call and about 4.3k triangles
(GPU-skinned: a finger movement or a tone change is a uniform update, no
upload). No controller model is drawn.

### The lesson

On **Easy** (the default) the first session starts with a **lesson**
of three steps, about half a minute when it goes well and never more than
~85 s, each moving on by itself:

1. **Pull either trigger**: the ball floats; swing at it.
2. **Swing when it lights up (green)**: your partner feeds, the game walks you to the
   ball.
3. **That's it**: B / Y or a stick click opens the menu (Play style and
   Auto-move are there); the left stick walks you, if you want to.

Each step passes for real. While you are trying (a toss or a swing in the
last 8 s) a step never times out: after four misses a tip shows (a new one
at each miss) and *Hold A / X to skip* is offered; after twelve it lets you
go on. A player doing nothing moves on after 30 s, 35 s and 12 s. A lesson
in which a step ended without a real success ends on the ball machine
(*Let's practise a few more first*: slow forehands), whose round card then
offers your match (trigger) or another round (A / X). **A player who
looks comfortable** (every step passed first time, a full serve swing, and
a rally swing that met the ball cleanly, on time and at full speed: see
`docs/dev/STATUS.md`, "Polish pass 2: feel and sound") gets a choice on the
last card instead: *You look comfortable · Trigger: play the Club opponent ·
A / X: start with the Beginner*. Doing nothing (20 s) starts the Beginner's
match, as for everyone else. The Club opponent is for this session only (the
menu shows it; your saved opponent stays the Beginner; choosing an opponent
in the menu makes that one yours), it is offered only on a first session's
lesson (never from *Help › Lesson*, in a tournament or off Easy), and the
coach's suggestions after the match work as before. The panel is 1.15 m
wide at 1.9 m: its key line ("Pull either trigger") is 1.9° tall, the lines
under it and the tips 1.22°, its kicker and footer 1.03°.
"Seen" is remembered per lesson version (`tennisvr.warmup` holds e.g.
`classic-1,easy-1`): a player who finished the older lesson still gets the
Easy one once.

On **Assisted, Light and Simulation** the first time you enter VR a
one-minute lesson runs before your match, one thing at a time on a panel to
your off-hand side, each step ticked off (a green tick, a pulse and a little
applause) when you have really done it:

1. **Move**: walk about a metre: tilt the left stick.
2. **Turn**: flick (or tilt) the right stick, or just turn your body
   (the head's turn in the world counts).
3. **Serve**: toss and hit a serve (the panel says how for your Play style;
   it shows the serve's speed when you do).
4. **Forehand**: your practice partner feeds a ball to your racket side.
5. **Backhand**: then to the other side; a ball hit with the back face of
   the racket counts (the face the ball met, so a backhand reached across
   the body counts too). A forehand run round the ball gets "That was a
   forehand! … hit it with the back of the racket"; after three good
   forehands the step passes anyway ("Good hitting!"). During this step the
   panel moves to your racket side, out of the feeds' way.

Nothing comes at you while you read: the game stands still for the first
two steps, and for a moment at the start of each stroke step. A step you keep
missing (two dropped tosses, two fed balls missed) shows a tip, with where
Racket setup › *Align to my hand* is; after four it lets you go on ("Let's
move on"), and a step that nothing happens in moves on by itself (move and
turn after 40 s, the first and last cards after 25 and 20 s): it can never
hold you up. On Easy the words follow Easy (press the trigger, it floats,
swing when it lights up (green)), and on the backhand step Auto-move takes you to
a backhand. **Holding A / X** (0.8 s, a bar fills) skips a step and the
pause menu has **End lesson**; either way it is remembered and won't start
by itself again (the landing page's *More settings* can bring it back). It
is in the pause menu at any time: *Help › Lesson*. Then the match starts
with a card: who you play, the court, the format, your Play style and who
serves first.

**The pause menu** has an icon on every row, lights the row you point at,
and a pulled row presses in (a shader effect, no repaint) with a soft click
and a light tick in the controller. It is split into pages of at most seven
rows, so everything on it reads at 1.2° or more from where you stand (the
0.9 m panel 1.23 m away; cap heights: row labels 1.28-1.33°, the page title
1.51°, the status line, the footer and the text rows 1.22°), and what a
first-timer needs (Play style, Auto-move, Match length, the lesson, the ball
machine, the racket hand, seated play) is at most two pulls from the first
page:

| Page | What's on it |
| --- | --- |
| Paused | Resume · Play style › (shows yours: "Easy") · Auto-move (On (glide + blink) / On (glide) / On (moves you less) / On (blink only: never carried) / Off; only on Easy and Assisted, where it works) · Match › · Settings › · Help › · Exit VR; the score at the top right ("You 3–2 Pemberton / 30–15 · your serve"), or the practice so far, or a note for you (a controller gone, "Something went wrong") |
| Paused, during the lesson | Resume · Play style › · Auto-move · End lesson · Settings › · Help › · Exit VR |
| Paused, after match point | Play again · Next opponent (one level up) · Play style › · Match › · Settings › · Help › · Exit VR (a tournament match: its own first rows, e.g. Next match · View the draw) |
| Play style | Easy · start here · Assisted · Light · Simulation, each with one line on what it is and a tick on yours (a pull chooses that one) · Auto-move · Back |
| Match | Tournament › · Mode (Match vs CPU / Rally practice / Serve practice / Ball machine) · Opponent · Court · Match length · Restart match · Back; with the Ball machine: Tournament › · Mode · Pattern · Speed · Court · Restart practice; in a tournament match: Tournament › · Mode · Match length · Court (this match's: the status line says so) · Restart match. The status line has the challenges left |
| Tournament | No tournament on: the four events (with the level and what is next) · Trophies ›; one on: Play the next round · View the draw · Match length · Court · Leave tournament |
| Settings | Controls › · Sound & display › · Racket setup › · Graphics ("Auto · Balanced") · Challenges (On / On + replays / Off: the line-call challenges and the replay of close calls nobody challenged) |
| Controls | Racket hand · Backhand (Automatic / One-handed / Two-handed) · Seated mode (Off / On) · Turn (Smooth / Snap 45° / Snap 30°) · Turn stick (Right / Left) · Movement & comfort › |
| Movement & comfort | Measure me · Move toward · Move speed · Comfort vignette; on Assisted with Auto-move off also Recover to centre · Auto side-step (they only work there) |
| Measure me | Stand straight, raise the racket arm straight up and pull the racket trigger: your eye height and reach are stored ("Eyes 172 · reach 55 cm"); Assisted's toss and the seated lift follow them (Easy's floating toss goes to a fixed height over your eyes). Cancel goes back. |
| Sound & display | Volume · Sound mix › (Ball & racket · Crowd · Umpire · Opponent breathing) · Umpire voice · Split-step tick · Hands (skin tone) · Time of day (Day / Golden hour / Night) |
| Racket setup | Align to my hand › · Grip roll · Racket tilt · Slide · Swing power · Reset |
| Help | Lesson (1 min) · Coach (On / Off) · Reset coach · Toss assist (on Simulation only: the other styles set the toss themselves) · Your session › · New player: reset everything |
| Your session | The session in words: points won, serves in, the longest rally, the fastest serve, balls returned, clean hits, the frame rate ("Smooth", "Some stutter"), and one line of "Try: …"; **Details ›** holds the diagnostic rows (serve, returns and their misses, Auto-move, the controllers, frames, the racket, errors, the coach, graphics) and the report code (`XXXX-XXXX-XX`) on as many pages as they need: what support asks you to read out. The same is on the landing page after the session (the details folded under *Details for support*). See `docs/dev/reports/session-report.md` (`node tools/decode-report.mjs CODE`). |

Choices step forward on a click and back on the left chevron; the racket
setup values have explicit − and + buttons and stop at the ends. Nothing
destructive happens on one pull: Restart, Exit VR, the racket Reset, Reset
coach and New player turn into "Restart? Pull again to confirm" (and so
on) for 4 seconds, and only a second pull in that time acts; Restart is on
the Match page, so no pull on the first page can restart a match. Once a
point of a match has been played, Mode, Match length and Opponent ask the
same way ("Again to restart" with the value it would take), since each
starts the match again.

**New player: reset everything** (Help, and a button under the landing
page's *More settings*): every setting back to its default (the racket setup
with them), the coach's memory, the lesson's and the formats' "seen" marks
and the ball machine's bests forgotten; your trophies stay. In the headset
the lesson starts again.

**The score in front of you.** Before each serve the umpire's call shows for
1.6 s as a caption low in front of you ("15–30" over "Your serve",
"Deuce · deciding point", "4–3 · tiebreak", at a new game "You 3–2
Pemberton" over "Pemberton to serve", with "Break point", "Set point" or
"Match point" when it is one): the boards are under 1° from the baseline
and the umpire's voice may be off. It is painted before the serve and fades at the toss
like every caption.

**When something goes wrong.** The first error in the headset shows
"Something went wrong" with the way out (B / Y › Match › Restart match);
the menu's status line says the same; the error itself is only in *Your
session › Details* (ERRORS). If the game's logic fails 30 frames in a row,
the match starts again behind a fade (your session goes on) and a caption
says so. On the landing page a start-up that fails says "Couldn't load the
game" with a Reload button, and an Enter VR the browser refuses says
"Couldn't start VR. Allow VR for this site in the Quest Browser, then press
Enter VR again." with the button ready for a second try.

**Racket setup** is live: the racket keeps following your hand while the
menu is open (nothing can be hit), and the laser moves to the off hand so
you can watch the racket change. **Align to my hand** asks you to hold the
racket so the strings face the far wall, edge up (as if waving at your
opponent, palm to the net, tip to the sky) and pull the racket-hand
trigger: it sets the grip roll and racket tilt from how you hold the
controller, saves them and confirms with a pulse. If your strings are turned the
same way at hit after hit, a card between points offers this once (it never
changes the racket by itself). The defaults are worked
out from the Quest Touch Plus grip pose for a handshake grip; the reasoning
is in `src/ui/settings.js`. Every change is saved and also shows on the
landing page's settings panel, which has the same trims as sliders.

**Movement & comfort.** *Auto-move* (first page, and the Play style page):
see [Play style](#play-style); the same setting on Easy and Assisted. The
rest is off by default. *Recover to centre* and *Auto side-step* are shown
only on Assisted with Auto-move off (under Auto-move they do nothing). After the
first point in which a glide carried you, or your first second of smooth
turning, one question, once: *Easily motion-sick?* **A / X** takes both away:
quick blinks instead of glides, and *Turn: Snap 45°*.
*Auto side-step*: if you leave the stick alone
while the opponent's ball comes, you glide sideways (at most 1.6 m/s, never
forward or back, no turn) to put the ball at your forehand, or at your
backhand if your racket is already prepared that side; any stick input
takes over at once, and the comfort vignette covers the glide like any
stick motion. *Split-step tick*: a 10 ms, 0.1 pulse in the off hand the
moment the opponent hits the ball, the cue to split-step. *Measure me*
stores your eye height and reach; Assisted's ideal toss then peaks where
your racket meets it (eyes + reach + 35 cm, instead of a fixed 85 cm above
the head), and *Seated mode* lifts you to your measured standing height.

## Play on a Quest

The game is published at **https://ali-sial-786.github.io/TennisVR/**. Open
that address in the Quest Browser and press **Enter VR**; there is nothing to
install. On a computer, the landing page's "Play it on your Quest" card has
a QR code of its own address (drawn by `src/ui/qr.js`, no library) and,
a few seconds in, a still of what you will see in the headset. Every push whose tests pass is built and republished there by
`.github/workflows/pages.yml`.

To run your own copy on your LAN instead:

```bash
npm install
npm run dev
```

Open the printed `https://<your-computer-ip>:5173` address in the Quest
Browser, accept the self-signed certificate warning, and press **Enter VR**.
WebXR needs a secure page, which is why the dev server uses HTTPS on your LAN.
Clear a space of about 2 × 2 m. `npm run build` makes a static `dist/` that
you can host anywhere over HTTPS.

## Your first session on the headset

The owner's first session reported the game "unplayable, even on easy it's
hard to hit a serve or return", and after Assisted asked again to "make the
game playable"; the Play style, and now Easy, is the response, and none of
it has been tried on a headset by me. Everything below was reasoned from
three.js's XR code and the Quest controller profile, then exercised through
tests, a scripted fake-XR mode and an emulated WebXR session (see
[Emulated headset run](#emulated-headset-run)), none of which can tell how it
looks and feels on a real Quest. These are the things to check, most
important first:

0. **The lesson** (Easy's three steps) runs by itself on your first entry
   with Easy, even if you saw the older lesson (B / Y › Help › Lesson brings
   it back). Check that each step ticks off when you do it, that the panel
   is easy to read and never in the way of the ball. After a session, **B /
   Y › Help › Your session** (or the landing page after you exit) says how
   it went; its **Details** (on the landing page: *Details for support*) is
   what to read out to us: the code and the rows. A notification or the Meta
   menu over the game pauses it without the menu; it goes on by itself a
   second after ("Ready…").
1. **Play style: start on Easy** (the default; B / Y › Play style).
   Swing at the ball when it lights up (green); the game walks you to it; press
   the ball hand's trigger and swing at the floating serve. Tell me, after
   one session: (a) do hits look like the ball meets your racket, or like it
   jumps onto it (and how far)? (b) did being carried feel natural, or
   queasy, and did it ever put you somewhere wrong? (c) when you missed, was
   the swing early or late, and did the cue (the ball lighting up) help? (d) is it too easy?
   Assisted (you place the racket, it forgives ~15 cm) is one pull away,
   *Light* is half that, *Simulation* the strict physics. The numbers are
   one table in `src/game/assist.js` (`ASSIST.easy`).
   A few things were made safer for a real headset that the emulator never
   shows: a controller that loses tracking for a moment keeps its racket
   (held, a swing carried on for 60 ms) instead of it vanishing, and its
   return or a recenter never reads as a swing; a controller has to be gone
   1.5 s (not counting the system menu) before the game pauses, and hands
   listed next to the controllers are ignored; a worn trigger that rests
   half-pressed still counts as let go; a standing player whose floor looks
   wrong (eyes below 1.15 m or above 2.25 m) is set to a standard height
   and told so.
2. **Racket alignment.** This is the biggest unknown, and the most likely
   reason a person still misses: a racket that points somewhere your hand
   does not expect makes you swing past the ball however much help there is.
   If you whiff on Assisted, or the strings seem to meet the ball late or
   low, fix this first (the first-serve hint says where). Pause (B / Y) ›
   Settings › Racket setup › **Align to my hand**: hold the controller as if waving the
   racket at your opponent (palm to the net, tip to the sky) and pull the
   racket-hand trigger. Then fine-tune live:

   | If the racket… | Change |
   | --- | --- |
   | points too far forward or down | Racket tilt toward 0 / + |
   | stands too upright | Racket tilt toward −30 |
   | face is closed (balls go into the net) | Grip roll − |
   | face is open (balls fly up) | Grip roll + |
   | head feels too far away | Slide − |
   | shots fly long in a small room | Swing power below 100 % |

   If the result says "at the limit of the range", the default ranges may
   need widening. While you're there, look at your hands: the off hand
   should point its fingers forward with the ball in them, and the racket
   hand should wrap the handle. A hand turned 90° would mean the grip pose
   was read wrong.
3. **Frame rate.** Graphics is on *Auto*, so this should take care of
   itself: if the headset can't hold 90 Hz the game steps down and says
   "Graphics adjusted" ("Lowered a step for a smooth frame rate: B / Y ›
   Settings › Graphics.") once. Watch for judder
   anyway, especially at the moment the CPU commits to a shot: its planning
   is spread over frames now, but that is where a spike would show. To see what it decided, open the page with `?debug` and
   read `window.__tvr.perf` from the Quest Browser's remote inspector, or
   pin a tier with `?hz=72` / `?fbscale=1.0` to compare.
4. **Serving.** Lean or step into the court as you serve: the world must
   stay still. Check that the racket doesn't jump when the controller comes
   back into view after the trophy position. On Assisted, check that a
   trigger click puts the ball where you would like to hit it (above and a
   little in front of your racket shoulder, about a second to fall to the
   contact height: `IDEAL_TOSS` in `src/game/assist.js`).
5. **Comfort.** Snap 45° / Snap 30° / Smooth turning is on Settings ›
   Controls, the vignette (on by default) on its Movement & comfort page. The
   vignette closes in on sustained speed, a start and a smooth turn, eased,
   never on a stop, and it stays open (at most 20 %) while the ball is within
   0.6 s of you or your racket swings. A sprint ramps up in 0.3 s. After
   each point you face the net unless you were within 25° of it already.
   Holding the Meta button (the headset's recenter) should put you back on
   your spot facing the net, like A / X; this was only checked in the
   emulator.
6. **Ball size.** The ball grows up to 1.75× at the far baseline (see below).
   If it looks cartoonish, lower `BALL_SCALE.max` in
   `src/game/presenter.js`; if it is still hard to see, raise `perMetre`.
7. **Menu.** B / Y open it and go back; a centred thumbstick click also
   opens it between points. Check the laser, the − / + steppers and that the
   text is easy to read.
8. **Haptics.** The contact strength, the toss tick and the double tick for
   a point won.
9. **Sound.** Sound starts on the Enter VR click or the first trigger press.
   All of it but the umpire's calls is synthesised as you load it, and has
   only been judged by analysis, never by ear: listen for whether the hit
   "pop", the bounces per surface and the crowd sound natural, whether the
   level is right (a rally is mixed at about -20 LUFS at the default volume),
   and whether the umpire's calls are clear (a recorded synthetic voice over
   the arena's loudspeakers, judged only by a speech recogniser). A call the
   recording does not have is the browser's speech voice, or a chime.
10. **Far-away flicker.** Look for flicker on distant stand details (the near
   plane is 3 cm in the headset so a racket brought to your face doesn't
   clip). The court itself can't flicker.

## Modes

- **Match vs CPU.** Four match lengths (round 7, `src/game/score.js`):
  *Tiebreak to 7* (about 5 minutes: a new player's first match after the
  lesson), *Quick: first to 4* (the Fast4 rules: no-ad deciding points, a
  tiebreak to 5 at 3–3), *One set* and *Best of 3* (a tiebreak at 6–6), with
  correct serve rotation and sides. The opponent is Beginner (the
  default for a first session), Club, Pro or Legend, each a named fictional
  player (Pemberton, Adeyemi, Moretti, Sandoval). Beginner is a friendly
  hitting partner: slow, central, and it lands about nine balls in ten; on
  the Easy, Assisted and Light play styles it feeds you (on Easy its serve
  slower still, into your comfortable spot) (slow balls to your
  forehand, slow serves into the middle of the box) and still plays the
  point, missing when you move it around. Club
  is steady at moderate pace; Pro and Legend win points with pace, depth and
  placement. The CPU gets to the ball early and sets its feet, approaches on
  short balls, volleys and smashes, passes or lobs when you come in, and
  serve-and-volleys now and then on grass at Pro and Legend. A chair umpire calls the
  score before each serve, and there are line calls, lets, aces with the
  serve speed, and a crowd that hushes for the serve and reacts to the point.
  A **courtside speed display** beside the umpire chair shows the last serve
  speed for either player (with who served, as a three-letter code, and
  1ST / 2ND) and, for you, each shot's speed and spin ("104", TOPSPIN,
  1850) during the rally: it updates as your shot crosses the net (never
  while a ball comes at you or during your toss). The side scoreboard's info
  strip catches up when the point ends.
  The umpire's and line judges' calls appear as a small broadcast-style
  caption low in front of you (see "The venue"). Each match starts with an
  **match card** ("Match · Beginner": the opponent and their level, the
  court, the format and, the first time you play one, how it works, your
  Play style, who serves first) at the same size as the tournament's, until
  you are ready (a trigger or A / X). At match point an **end
  screen** shows the winner on a banner, the final score set by set (with
  tiebreak points), the longest rally, the court, the level and the match's minutes, and
  the match stats side by side with bars: total points, aces, double
  faults, first serves in, points won on first and second serve, winners,
  unforced errors, break points and net points won (when there were any) and
  the fastest serve (a row with nothing on either side is left out); in the
  headset it stays until you act on it: **A / X plays again**, B / Y opens
  the menu with *Play again* and *Next opponent* (one level up) on top. The side scoreboard's strip keeps a short version
  until the restart. Between sets (when you play) the changeover lasts 8 s
  and a set card shows the set score and five numbers (aces, first serves,
  winners, unforced errors, break points).

  **Line-call challenges** (Match vs CPU; *Challenges* on the Settings page
  of the pause menu, on by default). When a line call goes against you on a
  close ball (its centre within 10 cm of the line: your shot called out,
  your serve called a fault, or the CPU's ace or winner called in when you
  never touched it), **CHALLENGE?** shows for about 3 s with a nudge in
  both hands: press **A / X** to challenge. The score waits, as an umpire
  does. A replay panel then plays the ball's recorded flight as a tube
  from a broadcast angle, slows into the bounce and zooms down to its mark.
  The mark is the ball's real footprint, worked out from how hard it landed
  (the compressed contact patch, about 4-5 cm wide) and how far it skidded
  (9-13 cm long). The panel then gives the verdict: **OUT · 7 MM** or
  **IN**, with *CALL STANDS* or *OVERTURNED*. The umpire says it and the
  crowd reacts. A ball whose mark touches any part of the line is in.
  - You get **3 incorrect challenges per set, plus 1 in a tiebreak**, in
    One set and Best of 3; **2, plus 1 in its tiebreak**, in Quick; **2** in
    Tiebreak to 7 (`src/game/review.js` REVIEW.perFormat). A correct one
    costs nothing, and unused ones don't carry over. The score
    bug shows each player's remaining challenges as small pips, and the
    pause menu's Match page shows them in its title.
  - **Overturned OUT (or FAULT) call:** the point is **replayed** from a
    first serve. If the shot was a clear winner (the receiver could not
    have reached it), the point goes to the hitter instead, as an ace for a
    serve.
  - **Overturned IN call:** the right call is applied. The hitter loses
    the point, and a return counts as a service winner. A first serve
    becomes a fault, so the second serve follows; on a second serve it is
    a double fault.
  - These follow the tours' electronic-review procedure as we understand
    it. We wrote them from memory and could not check them against the ITF
    text.
  - The CPU challenges now and then too, only on very close calls, and more
    often when it is right. *Challenges: On + replays* (Settings; off by
    default) shows an unchallenged call within 3 cm anyway, and that call
    stands. The end screen counts *Challenges won* for each player
    once anyone has challenged. The replay only ever plays between points.
    On the Easy play style the prompt is just *CHALLENGE? · PRESS A / X*,
    for 1.5 s inside the usual pause, so it never holds up play. Only you
    challenge there: the CPU doesn't, and there are no automatic replays.
- **TennisVR Open: tournaments** (round 7, `src/game/tournament.js`;
  docs/dev/reports/tournament.md). Four 8-player knockouts, one per level:
  the Club Open (Beginner, hard), the City Championship (Club, clay), the
  National Masters (Pro, grass) and the TennisVR Grand Final (Legend, hard).
  Three matches to a trophy: at the Club Open a quarter-final and a
  semi-final that are each a tiebreak to 7 and a Quick final; elsewhere a
  Quick quarter-final and semi-final and a one-set final. The semi-final is
  at golden hour and the final at night; you can change a match's length and
  court before it starts. The
  other entrants have names, a racket hand, a playing style (big server,
  counter-puncher, net-rusher, pusher, all-rounder: each within its level's
  strength) and their own kit; the other half of the draw is played out at
  once. A draw panel shows who plays whom and your path; a card before each
  match, a "through to the semi-final" end screen, a kind one if you lose
  (play it again, or leave: your best round is kept), and a trophy moment
  with the crowd's roar, the cup on a table beside you (out of your swing's
  reach, to your off-hand side), confetti and a gracious opponent for the
  champion. All
  four can be entered from the start (the menu says which one comes next).
  B / Y › Match › Tournament in the headset, or pick one on the landing page
  before you enter VR; an unfinished tournament waits for you ("Semi-final
  vs …"), and practice in between keeps your place.
- **Rally practice.** A cooperative partner feeds you a ball and rallies.
  The board counts the rally and your best; the speed display shows every
  shot's speed and spin as you play.
- **Ball machine** (round 6, `src/game/drill.js`). A relaxed way to
  learn: a machine at the far baseline feeds a steady ball (every 5 / 4 /
  3.2 s: Slow / Medium / Fast) in the pattern you choose: forehands,
  backhands, alternating, random, approach + volley, lobs to smash. No
  score to lose, no faults. Three lit targets on the far court (deep cross,
  deep line, short angle), one lit at a time, changing every 3 balls: a
  return that lands in the lit one scores 10 × your streak's multiplier (×1,
  ×1, ×2, ×2, ×3, ×3, ×4…), the court elsewhere 2; a chime and a burst of
  sparks on a hit. Score, streak and best on the big board and on a small
  counter by the right net post; a round is 20 balls, then a summary (score,
  targets, hit %, best streak, pace, personal best, kept per pattern and
  speed): A / X again, B / Y to change the pattern. On Easy your swing's
  direction aims, its speed sets the depth (gentle: short, brisk: deep).
  Start it from the Match page, the landing page, or by holding A / X on the
  lesson's last card. Round 9 final: the Slow and Medium balls have peaked
  and are falling through 0.9-1.15 m where you take them (slow ~76 km/h,
  ~0.6 s from the bounce to you; medium ~86 km/h, ~0.5 s); the approach
  ball bounces in front of where you stand (from the baseline its second
  bounce is behind you); the lob is higher and slower on Slow, lower on Fast.
- **Serve practice.** You serve every point, alternating deuce and ad. The
  board shows the last speed, how many landed in, and your best; three
  targets in the box (wide, body, T) score the same way as the ball
  machine's.
  Both practice modes keep session bests, shown on the pause menu and as a
  session card (one big number, three smaller ones) when you restart or
  leave.
- **Desktop exhibition** (no headset). Two CPU players play a match, with a
  broadcast camera that follows the play and cuts to other angles between
  points, and a top-down replay of close line calls. Sound starts after the
  first click.

## The venue

You play on the show court of the **TENNISVR OPEN**, a fictional
tournament: stands with an instanced crowd of 974 in baked sun and shade, a
roof and truss, a chair umpire, line judges, ball kids, photographers and
camera crews, the tournament branding, two scoreboards and an LED speed
display. All the static venue is one merged, atlas-textured mesh (without the stand
behind you while you face the net), and the crowd is three draws, of the people
in view. There are no shadow maps: the sun is baked
into the court, the venue and the crowd from the same set of occluders, so
they agree, and the ball's and the players' shadows are cast by the same sun
(below).

**A dark backdrop behind each baseline.** From the near baseline, a ball over
the far court sits in front of the whole 3.2 m of the far windscreen, and a
serve or a lob in front of the first rows above it. So, as at real venues,
that backdrop is plain and dark: the logotype on both back walls is
tone-on-tone (the fabric a little lighter), the light lettering is on the
side walls only, and the first three rows behind each baseline are a dark
"sight screen" block (charcoal steps, dark seats, the people in them in dark
clothes). Measured at headset density from seven eye positions behind the
near baseline (1.5–1.9 m high), the ball's contrast against the wall behind
the far court is now at least about 0.7 everywhere (it was 0.10 against the
white lettering); see `docs/dev/STATUS.md`.

**People.** The crowd is the same 974 people on every graphics tier: the
Performance venue draws them as 30-triangle figures (only the faces the
court sees; the front rows beside you the full one), the others by distance: 536
triangles in the first rows near you, 100 in the other stands near you (sloped
shoulders up to the neck, bent arms and a smooth round head), 32 at the far end, 30 m away. Spectators and officials have a
face at a distance (eyes, brows, mouth and the hairline painted by the
shader), and every head in the stadium, crowd and officials, turns toward
the ball, each person a little differently and some a little late. Each
spectator also has a build, a head size and a shirt (plain, striped, a chest
print, a V-neck, an open shirt, raglan sleeves); some wear sunglasses or a sun
hat, a few film the match on a phone; when they applaud some clap and some
wave, and on a big point some stand up and a few wave a flag (no prop is ever
in the dark rows behind the baselines). It is a few uniforms the venue updates each frame: nothing is
re-uploaded.

**The officials between and during points** (round 9,
`src/world/officials.js`). The line judges lean in as the ball comes toward
the corner they watch, and on a close call (within 12 cm of a line) the
judge nearest the mark signals the call the game made: one arm straight out
for OUT, both arms level in front for IN. The chair umpire follows the ball
and looks down at the tablet between points (up again before the serve).
After a point that ended in the net, the ball kid at that post runs crouched
along the net, picks the ball up and runs back, but only when the run fits in
the pause after the point: play never waits for it. Everyone is still
during the serve. They are still part of the venue's one mesh, moved in its
vertex shader from a few uniforms: no new mesh or draw call.

**The boards** are laid out for the headset's resolution: everything you are
meant to read from the near baseline is at least 0.6° tall (a test computes
it from the layout and the placement). The big scoreboard on the far stand,
31 m away, is 5.6 m wide and shows the two player rows only: names 0.65°,
games 0.82° and the point 0.88°. The side scoreboard on the right by the net, 16 m
away, shows the same rows plus the info strip (the last serve or shot speed,
the rally length, 2ND SERVE, FINAL); it hangs on brackets 1.6 m in from the
side wall, so its whole face is clear of the stands from anywhere behind the
near baseline and from the TV cameras. Long names are condensed sideways,
never drawn smaller; the strip drops its secondary parts first. The speed
display (on a post in front of the umpire chair, 13.5 m from you) has digits
0.44 m tall (about 1.9°) and two short words beside them.

**Captions.** Line calls (OUT, FAULT, LET) and the score calls (GAME, BREAK
POINT, ACE · 189 KM/H) appear as a small broadcast lower-third at 2.2 m,
only as wide as their words, 17° below eye level, on a see-through dark
backing: the call 1.56° tall, its second line 1.27°. Instructions (the serve
hint, "CHALLENGE? · PRESS A / X", "Ready…", what to press when a serve
waits) are bigger and higher: 0.96 m at 1.8 m, 9° below eye level, a key line
1.63° tall and the rest 1.22°.

**Text in the headset** (round 9). Every line you need to read is at least
1.2° of cap height at its distance (the cards' kickers, footers and labels
at least 1.0°): the menu, the lesson's panel, the cards (1.12 m at 1.9 m),
the end screen, the tournament's panels, the Hawk-Eye panel and the ball
machine's plate. `node tools/text-sizes.mjs` prints the table from the
code's own constants and `test/round9Polish.test.js` holds the floors;
`docs/dev/reports/ui.md` "Text sizes" has it before and after. The boards
are the exception above (0.6° and up): they repeat what the score caption
says before each serve. Every caption is depth-tested, so your racket and hands are in front of it,
and it never shows during your toss or while a ball is coming at you (it
waits, and a call that waited more than 2.5 s is dropped). Calls are in
capitals; instructions keep sentence case under a capital title.

**Sun and surface.** The ball's shadow sits where the venue's sun puts it:
offset from the point under the ball along the sun's ground direction by
0.73 m per metre of height and stretched along it, so the gap between ball
and shadow reads the height and the two meet at the bounce. The players'
blob shadows are stretched and moved the same way. The court has a soft
gradient toward the sun's side, a broad satin highlight broken up by wear
(strongest on the acrylic hard court) and, on clay and grass, the
back-scatter glow around your own shadow's direction; none of it adds a
draw call or touches the analytic court lines.

**Time of day.** Every surface can be played in three sessions (Sound &
display › Time of day, the landing page, or `?time=day|golden|night`): Day
(the look above); Golden hour, a low warm sun from the same side that
leaves the far court and the far and left stands in gold light and your
end in a cool shade, with long shadows; and Night, under floodlights: a
dark blue sky with a few stars, an evenly lit court that is the brightest
thing in view, the stands falling off into dimmer light, the floodlight
banks glowing along the roof edges, the fascia signage lit, the ball's
shadow straight under it and four faint crossing shadows under each
player. It is a change of light values only (no new lights, shadow maps or
post-processing; one extra draw at night for the glow), applied at once
from the menu behind a short fade. See `docs/dev/reports/world.md`
(Round 7).

**Ball size at a distance.** A 6.7 cm ball at the far baseline, 24 m away,
covers about 0.16° of your view: roughly 4 pixels on a Quest 3 display
(about 25 pixels per degree). In real life your eyes resolve it easily; in
the headset it shrinks to a speck. So in VR only the ball's *mesh* grows
with distance: life-size within 6 m and whenever it is in a hand, then
1 + 4.5 % per metre up to 1.75×, easing up over 0.25 s and shrinking at
once, so it is exactly life-size by the time it reaches your racket. It is
a display-resolution fix, not physics: the collision radius, the flight and
the shadow all keep the real ball. The desktop views use a minimum on-screen
size instead.

## Graphics and frame rate

A VR game that misses its frame rate judders: the compositor falls back to
half rate and repeats frames. So the headset's graphics come in three
tiers, and by default (*Graphics: Auto*) the game picks and adjusts the
tier by itself:

| Tier | Refresh rate | Framebuffer scale | Fixed foveation | MSAA | Venue |
| --- | --- | --- | --- | --- | --- |
| Quality | 90 Hz | ×1.0, earned up to ×1.1 and ×1.2 | 1 (maximum), 0.75, 0.5 | 4× | full |
| Balanced | 72 Hz | ×1.1 | 1 (maximum) | 4× | full |
| Performance | 72 Hz | ×1.0 | 1 (maximum) | 2× | lighter (`quality: 'low'`: smaller textures, no clay dust, the same full crowd as cheaper figures) |

Fixed foveation only lowers the resolution at the edges of the lenses,
where the optics blur anyway. Why these numbers: `docs/dev/reports/perf.md`,
"Tier defaults". None has been measured on a headset.

**The governor** (`src/app/perfGovernor.js`) watches the interval between
XR frames (the frame callback's own timestamps). A frame more than 1.5× the
session's target interval is late. In windows of 1 s, more than 10 % late
frames is a bad window, and two bad windows in a row bring an answer. So does
a steady small stutter: over about 3 % late for 14 s, spread over most of those
seconds (a single hitch, however long, does not count):

1. **A smaller viewport** in the same eye buffer, 0.9 and then 0.8 of its
   width and height (81 % and 64 % of the pixels), through WebXR's dynamic
   viewport scaling (`src/app/viewScale.js`): the next frame, nothing
   reallocated. It comes at the point's end, or after 3 s of a rally that
   goes on. After a minute of clean play it goes back up one step between
   points; every step down doubles that wait, so it cannot go back and forth.
   If the two steps take away less than a fifth of the late frames, pixels are not
   the problem: the picture goes back to full size and the answers below are used.
2. **A tier down**, when 0.8 is not enough, when the browser has no viewport
   scaling (found out by asking and looking), or when it is the game's own
   JavaScript that is late (a smaller picture would not help). The lower
   refresh rate (only one the headset offers), the stronger foveation, a smaller
   viewport and the light path's third level (below) come
   between points; the framebuffer, the MSAA and the venue itself
   change the next time you enter VR, because three.js only reads the
   framebuffer scale when a session starts and rebuilding the venue takes
   far too long to do in front of you. The first step shows "Graphics
   adjusted" ("Lowered a step for a smooth frame rate: B / Y › Settings ›
   Graphics.") once per device, between points; nothing else is ever shown.
   A small stutter that nothing has helped for a minute gets this step on trial:
   if the next half minute has not a third fewer late frames, it is taken back.
3. **The light path** (`src/app/lightPath.js`), at 72 Hz, where there is no lower
   refresh rate to take: a shorter shader for the ground, the front rows as the far
   crowd's figures, fewer small effects; then everyone beside you as simpler
   figures, and the far player's body, the officials
   and the opponent's planning at half rate (never the ball, your racket or the
   contact); with a step to Performance also the whole crowd as that tier's figure in one
   draw and plainer officials. All of it is compiled before you enter, it changes between points, and it
   is taken back like the viewport when the frames are on time again.

It doesn't count the moments the game itself causes: the first 4 s of a
session, anything during a fade and the second after it (spawns, teleports
and surface changes all happen behind one), the pause menu, and the system
menu being up.

A tier never steps up within a session. The game remembers the lowest tier
that held, in `localStorage` key `tennisvr.perf` (separate from your
settings), and starts the next session there. **Quality is earned:** after a
session of at least 3 minutes at Balanced with under 1 % late frames, no
smaller viewport, no light path and room in the JavaScript time, the next one tries Quality,
at ×1.0: 90 Hz with within 3 % of Balanced's pixels a second. Each such
session at Quality earns the next scale (×1.1, ×1.2); one that had to shrink
or step loses it. A try that fails waits three sessions before the next.

**First launch.** With nothing stored a session starts at Balanced. The game
wraps three.js's `setSession` so this choice, framebuffer scale included, is
made before the XR layer is created.

You can also fix a tier: *Quality*, *Balanced* or *Performance* in the
landing panel's Graphics section or on the pause menu's Settings page. A fixed
tier never moves. The URL switches `?hz=`, `?fbscale=`, `?foveation=`,
`?viewscale=` and `?quality=` pin one value over any tier, and a session with any of them is
not remembered.

**On the desktop** the exhibition is gentle on weak machines too: the
canvas pixel ratio is the screen's capped at 2, and if frames average more
than 33 ms for two 3 s windows the same governor lowers it, 2 → 1.5 → 1,
changing only between points so a rally never flickers.

## Performance

Measured on a desktop (headless Chromium for the views, Node for the
simulation); none of this is a Quest measurement.

| | Draw calls | Triangles |
| --- | --- | --- |
| Emulated headset session, a rally on clay at night, **both eyes** | 38 at the median, 32–42 | 199k–277k |
| ... clay by day; hard at night | 36, 30–40; 38, 32–42 | 199k–271k; 194k–235k |
| The dearest place and heading, everything up at once, both eyes (counted) | 44 | 309k; 333k with your back against the stand |
| One eye at the baseline, facing the net (headless page) | 16 | 122k |
| ... with the light path at 1 / 2 / 3 | 15 / 15 / 13 | 112k / 108k / 96k |
| ... with the Performance venue | 15 | 110k |
| Exhibition view on the page, whole frame | 21 at the median, 13–23 | 128k–186k |
| ... with the Performance venue | 15 at the median, 9–18 | 62k–98k |

The limits kept to: 44 draw calls and 400k triangles for both eyes, 60 MB of
textures (55 to 59 MB now, by surface), 31 shader programs, none of them linked during play.
What is out of view is not drawn (`src/world/zones.js`), so looking round
changes these numbers; `test/drawBudget.test.js` counts them over 24 headings from
10 places and keeps them to 44 draws and 340k triangles (310k away from the stand).

Each player body is about 14k triangles in one draw call, plus its racket;
the far player is drawn with about 9k of them from the other end of the
court (`src/app/farDetail.js`). Each of your hands is one draw call and about
4.3k triangles; the speed display is one draw call.

| Per call (desktop Node, 1/72 s frames) | Median | p99 | p99.9 |
| --- | --- | --- | --- |
| `BallSim.step(1/72)` | about 2 µs | 3 µs | 0.015 ms |
| CPU player `update()` (Pro) | 0.4 µs | 0.09 ms | 0.36 ms |
| CPU player `onBallHit` (starts planning a shot) | 0.10 ms | 0.47 ms | — |
| Rally partner `update()` | 0.5 µs | 0.33 ms | 0.43 ms |
| One animated player body | 0.04 ms | 0.21 ms | 0.54 ms |

(No maxima: on a shared machine they are the machine's.)

The CPU's shot planning (predicting the ball, then solving a shot through
the flight model) is spread over frames with a fixed amount of work per
frame, and gives bit-identical results for a seeded match. The frame of your
own hit takes 0.12–0.19 ms of logic at the median, 0.16–0.30 ms at p90 (Easy
and Assisted, aim assist included). The Play style adds only that and a slice
of the landing-ring prediction (p99 0.035 ms) on the frames after the
opponent's hit; its sweep allocates nothing with the ball away and less than
the plain sweep beside the racket, and the ring is no extra draw call. Garbage
is small: about 2.7 KB for a whole frame after a minute of play, next to nothing for a
ball step without an event and about 50 B for each animated body; planning a
shot makes 1–3 KB. The scoreboard texture is
never re-uploaded while you have a ball in play (it catches up as the point
ends); the speed display is a separate 256 × 96 texture (about 100 KB per
upload, against 2 MB for the scoreboard) that updates mid-rally only while
your shot is on the far half going away; every texture and shader is
uploaded and compiled before play (three would otherwise do it the first time
each thing comes into view, which can be mid-swing), and nothing touches the
DOM while you play. A Quest's CPU is several times slower than a desktop's,
which is one reason the governor exists. Re-measure with
`node tools/bench.mjs`; the details are in `docs/dev/reports/perf.md`.

## Developer switches (URL parameters)

| Parameter | Effect |
| --- | --- |
| `?robot=1` | Puts **RobotHuman** on the near side of the desktop view. It is a scripted player that drives the *real* human pipeline: thumbstick through Locomotion, grip poses through the racket rig, sweep and impact, and the off hand and trigger through the serve toss. Add `&fp=1` to watch from its eyes. |
| `?fakexr=1` | Runs main.js's XR frame handler with a scripted fake `XRFrame`. It walks, snap-turns, opens the pause menu, changes the court on the Match page and the grip roll on Settings › Racket setup with the laser, then plays. |
| `?debug` | Exposes `window.__tvr` (game, stats: draw calls, triangles, fps, step time, last error; `perf`: the graphics tier, both governors' state, the stored tier and the eye buffer size; `prof`: per-frame input / game step / presenter / render times, draw calls, triangles and every texture upload with the game state it happened in). |
| `?hz=72` `?fbscale=1.0` `?foveation=1` `?viewscale=0.8` `?quality=low` `?light=1` | Pin the refresh rate (if the headset offers it), the framebuffer scale (0.5–1.5), the fixed foveation (0–1), the drawn share of the eye buffer (0.5–1), the venue detail, or the light path (0 off, 1 cheaper drawing, 2 also less JavaScript, 3 the Performance venue's crowd, 4 the fewest draws) over the graphics tier. `?nowarm`: no JIT warm-up on the landing page. |
| `?seed=N` `?speed=K` `?server=near\|far` | Seeds the run, fast-forwards K sim steps per frame, or picks the first server. |
| `?surface=clay&time=night&difficulty=pro&mode=rally&hand=left&handTone=deep&graphics=balanced&assist=off&matchLength=quick …` | Presets any setting (`assist`: `easy` Easy, `full` Assisted, `light`, `off` Simulation; `autoMove`: `autoBlink` (the default: on Easy, a slow glide for a short move, a blink for a long one), `auto` (on Easy, a glide), `onBlink` / `on` (Easy and Assisted), `off`; `matchLength`: `tiebreak`, `quick`, `one`, `three`; `time`: `day`, `golden`, `night`). |
| `?msaa=auto\|tile\|blit\|off` | The eye buffer's anti-aliasing path (`auto`, the default, picks the tiled path where the browser has it). |
| `?warmup=1\|0` `?ready=1\|0` | Runs (or skips) the lesson, or the ready step (which hand holds the racket), whatever was stored. |
| `?nopanel` `?capture` | Hides the landing panel, or keeps the drawing buffer for screenshots. |

## Project layout

| Path | What it is |
| --- | --- |
| `src/core/constants.js` | Court, ball, air and surfaces. One world frame: the net is z = 0, you play the z > 0 half. |
| `src/physics/` | Flight, bounce, net, ball simulator with prediction, shot solver. Pure; runs in Node. |
| `src/racket/` | Racket spec, controller → racket rig (One-Euro filtered), swept collision and impact physics, haptics, procedural mesh. |
| `src/player/` | XR input, thumbstick locomotion, comfort vignette and fades, serve toss, the hands (`hands.js`), "Align to my hand" (`racketSetup.js`). |
| `src/game/score.js`, `referee.js` | Tennis scoring and the umpire and line judges. |
| `src/game/assist.js` | The Play style: every tunable in one table per level (`ASSIST`), the contact conversion, the aim and serve assist, the ideal toss. |
| `src/game/easyHit.js` | Easy's swing-to-hit contact: the zone round the swinging racket arm, swept over the frame, the timing window; the coach's timing probe. |
| `src/game/coach.js` | The coach: help that adapts to you (timing, zone, pace, serve, suggestions), pure logic. |
| `src/game/tournament.js` | The tournaments: the draw from a seed, the styles, the simulated results, the state machine and its stored record, pure logic (the panels: `src/ui/tournamentCards.js`, the menu rows: `src/ui/tournamentMenu.js`). |
| `src/game/drill.js` | The ball machine's feeds and patterns, the practice targets and their scoring, pure logic (the machine, targets and counter: `src/world/ballMachine.js`, `drillTargets.js`, `src/ui/drillCounter.js`). |
| `src/ai/` | The CPU player's brain: reaction, split step, movement, stroke and shot choice, errors, serve. |
| `src/character/` | The animated procedural player: locomotion, strokes, serve, IK, head tracking. |
| `src/world/` | The TENNISVR OPEN show court, net, stands with an instanced crowd, branding, sky, bounce marks, ball view. |
| `src/ui/`, `src/audio/` | Settings, scoreboard, the courtside speed display (`speedBoard.js`), callouts and cards (the end screen in `callout.js`, its numbers from `matchStats.js`), VR menu and its pages (`pauseMenu.js`) with procedural icons (`icons.js`), shared type and colours (`theme.js`), the landing page's QR encoder (`qr.js`); synthesised sound and the umpire voice. |
| `src/game/game.js` | **TennisGame**: all game logic and the point state machine. No DOM; the same code in VR, on desktop and in tests. |
| `src/game/humanShell.js` | Turns tracked input into world poses, moves the player and carries out spawns behind a fade. |
| `src/game/presenter.js` | Game state and events → meshes, scoreboard, speed display, callouts, match summary, sound, haptics, crowd, VR ball size. |
| `src/game/robotHuman.js` | The scripted human used by the tests, `?robot=1` and `?fakexr=1`. |
| `src/game/broadcastCamera.js` | The exhibition's TV director, and the robot's first-person camera. |
| `src/main.js` | Browser entry: renderer, WebXR session, graphics tiers, the frame loop, menu and settings wiring. |
| `src/app/` | The frame-rate governor (`perfGovernor.js`), the fake-XR driver, the desktop score bug, and freeing a rebuilt venue's GPU memory. |
| `tools/shoot.mjs` | Playwright smoke test and screenshots of every mode (see below). |
| `tools/xr-emu.mjs`, `tools/xr-emu-driver.js` | The game in an emulated Quest 3 WebXR session, played by RobotHuman (see "Emulated headset run"). |
| `tools/bench.mjs` | Node benchmark of the physics, the AI and the player bodies: time and bytes allocated per call. |
| `tools/assist-stats.mjs` | The Play style table: a scripted sloppy beginner (`test/helpers/sloppyHuman.js`) against the CPU on each level, 300 points per cell, and what the CPU sends you. |
| `tools/*-preview.html` | Stand-alone previews of the world, character, racket, hands and UI pieces (`npx vite`, then open them; `hands-preview.html?set=` angles, strip, cup, play, tones or lefty shows the racket hand from every side, the fingers at five trigger / grip values, the ball-cup blend, the racket hand from the eye in play poses, every skin tone and the left-handed hands; `&gl=1` counts GPU uploads while the hands animate). |
| `test/` | `node --test` unit and end-to-end tests. |

## Tests

```bash
npm test                                             # everything
node --test test/game.test.js test/robotHuman.test.js # the whole game, headless
node tools/bench.mjs                                 # cost and allocation per call
```

`game.test.js` plays complete AI-vs-AI matches at several seeds and checks
every event against an independent score keeper: serve order and sides,
faults, second serves, double faults and replayed lets (via a scripted
server), the practice modes, pause, and settings changed mid-match.
`robotHuman.test.js` has RobotHuman play a full match against the CPU
through the real human pipeline. It checks that the robot wins points, that
at least 50 % of its serves and 60 % of its comfortable groundstrokes go in,
and that its shot speeds and spins are realistic. It also covers the
dropped-toss retry, the foot-fault bounds while serving, controller tracking
loss and a left-hander.
`vr.test.js` covers the headset-specific pieces: the hands in true grip
space and on the handle whatever the trims (within budget, mirrored, closed
at the wrist, the ball held without going into it, open / cupped swap),
the speed display's readouts and its timing rule, "Align to my hand", spawn
facing and interrupted fades, the menu pages, row sizes and steppers, the VR
ball size law, haptics, serve hints, the match summary and practice bests,
and that the scoreboard never re-uploads while a ball is in play.
`venueUi.test.js` holds the venue and interface to the headset's
resolution: every board's text at least 0.6° tall from the near baseline
(computed from the layout and the placement), the longest names and strip
texts fitting without shrinking, the side scoreboard in front of the wall
line, the backdrop behind the far court dark against the ball on every
surface, the crowd as full on the Performance tier within its old triangle
budget, the menu's press-again confirm, the captions' visibility rule and
the players' shadows along the sun.
`assist.test.js`, `assistPlay.test.js` and `assistClub.test.js` cover the
Play style: Simulation hashes bit-identical to the game before it; the
assisted sweep (the bigger ball, near misses only while swinging, both faces,
no tunnelling), what a touch becomes, the aim and serve assist (your
direction, over and in, pace from the swing, the right service box), the
ideal toss, the landing prediction, the menu row and the sweep's allocation;
then a sloppy beginner (`test/helpers/sloppyHuman.js`) against the Beginner on
each level and against Club, a competent player's heading on Assisted, a
left-hander, and what the Beginner sends you.
`easy.test.js` and `easyPlay.test.js` cover Easy: the swing-to-hit zone (hit
at the closest approach, from where the ball is, never without a swing or on
the backswing, ±120 ms and the follow-through, no tunnelling at 36 fps or
through a clamped hitch), the aim (direction from the swing, ≥ 97 % in), the
floating serve, Auto-move, the "swing now" cue, the real-headset fixes
(tracking loss, controllers and hands, a resting trigger, a recenter, the
lesson never trapping you, a wrong floor), and the novice
(`test/helpers/sloppyHuman.js` NoviceHuman) against the Beginner and Club,
at 36 fps, and through the lesson.
`coach.test.js` and `drill.test.js` (round 6) cover the coach's rules and
bounds, its persistence, its timing probe against the scripted timing, that
it is off by default and never on Light / Simulation / AI vs AI, a late
player connecting and a competent one untouched; and the drill's zones,
scoring, every pattern's feeds, a round, Serve practice's targets, that
aiming matters on Easy (RobotHuman aiming ≥ 95 %, the novice ~20-27 %), and
the views' cost.
`perfGovernor.test.js` feeds the governor synthetic frame times: steady
90 Hz stays put; 45 Hz steps down after two windows and again if 72 Hz
fails; single hitches, a paused or blurred period and spawn fades never
step; it never steps up in a session; the stored tier across sessions; the
desktop ladder; and that a frame allocates nothing.

Browser smoke test with screenshots (Chromium via Playwright, software GL):

```bash
NO_SSL=1 npx vite --port 5201 &
node tools/shoot.mjs --base http://localhost:5201 --out shots
```

It fails on any console error or warning from the app, a page error, a
recorded frame error, or a match that stops scoring. Its `drill` scenario
plays the ball machine (flat and fake XR: the machine, a lit target, a hit's
sparks, the summary card) and checks its draw calls against a match frame.
Its `graphics` scenario
drives the governor through main.js with synthetic frame times, checks the
steps, the notice, the venue rebuilt at session end and the stored tier
after a reload.

The built site, as GitHub Pages serves it (round 9 final): everything above
runs through Vite's dev server, but players get the built files under a
sub-path. `tools/dist-check.mjs` serves a build from a tiny static server
under `/TennisVR/` (real MIME types, 404s), opens it in headless Chromium and
checks for console errors, failed requests and 404s, that the landing page
answers (the panel's toggle, a setting reaching the game), that the
exhibition plays points for ~20 s, and that a fake-XR session's frame loop
runs (also with the officials' shader fallback forced); it prints OK or
FAILED and exits non-zero on failure:

```bash
NO_SSL=1 npx vite build --outDir /tmp/tvr-dist
node tools/dist-check.mjs --dist /tmp/tvr-dist [--seconds 20]
```

Nothing here has been tested on a physical headset by the automated checks;
the XR path is exercised through the fake-XR mode and the emulated session
below.

## Emulated headset run

```bash
NO_SSL=1 npx vite --port 5251 &
npm run xr-emu               # about half an hour; --only prologue,serve,lefty,play runs parts
```

`tools/xr-emu.mjs` plays the game inside a genuine WebXR session in headless
Chromium. Meta's Immersive Web Emulation Runtime (`iwer`, a dev-only
dependency injected by the tool, never part of the page or the build) is
`navigator.xr` and emulates a Meta Quest 3 with Touch Plus controllers. The
tool loads the real game page and presses the real **Enter VR** button, so
everything from there on is the shipped code on real WebXR objects: three.js's
WebXRManager on the WebXR Layers path that Quest Browser takes (a projection
layer at the graphics tier's framebuffer scale, 4× MSAA), both eyes rendered
in stereo, `XRInputSource` grip and target-ray spaces, the xr-standard
`Gamepad`, haptic actuators, the session's visibility changes,
`updateTargetFrameRate`, session end and re-entry. RobotHuman, the scripted
player the tests use, wears the headset (`tools/xr-emu-driver.js`): every
frame its head pose, controller grip poses, sticks, trigger and buttons are
handed to the emulated device the way a runtime reports them, so XRInput,
HumanShell, locomotion, the racket rig, the serve toss, the pause menu and
its laser, haptics and the presenter all run as they would in the headset.

It checks, and fails on any console error or warning from the app: the
session starts with two views; the stick walks you, a snap turn turns about
your head, Y opens the menu, the laser changes a setting and the racket
setup steppers change the grip roll; a serve tossed from the off hand and
hit; rallies and the score over minutes of play; haptic pulses on contact
and toss; the system menu (`visible-blurred`) pausing the game without
opening the menu, and "Ready…" for a second when it goes; a controller dropping out and coming back; the headset's recenter
(`reset` on the reference space) re-centring you; a left-hander's hand roles;
Exit VR from the menu back to the desktop exhibition, and Enter VR again; the
frame-rate governor stepping down through the real session; no texture
upload (beyond the scoreboard's scheduled repaint) and no shader compile while
a ball is in play. It saves screenshots of both eyes as three rendered them,
and measures the game's own per-frame CPU cost under Chrome's CPU throttling
(4× and 6×) and every texture upload during play (`?debug`'s `__tvr.prof`).
The findings are in `docs/dev/reports/xr-emu.md`.

What it cannot tell you: real tracking noise and latency (the robot's poses
are exact), the real compositor's timing and reprojection, the GPU cost (the
emulator renders with software GL at a few frames a second, so the game runs
in slow motion), how Quest's lenses and asymmetric per-eye views differ from
the emulator's symmetric ones, and anything you feel: racket alignment, toss
timing, comfort, haptic strength, sound.

## Credits

The umpire's calls (`src/audio/umpire.ogg`, made by `tools/umpire-voice.py`)
were spoken by [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), a
neural voice under the Apache License 2.0 (a blend of two of its British male
speakers; the model from the npm packages `kokoro-q8-shards` and `kokoro-js`).
Only the audio, changed to sound like a stadium's loudspeakers, is in this
repository, none of Kokoro's code or weights. The notices, three.js's too, are
in `public/third-party-notices.txt`, which is published with the game.

**Your own umpire.** `python3 tools/umpire-voice.py --list` prints the script:
123 short calls, each with its file name (`p10.wav  fifteen love`). Record a
person saying them, one file a call, in one folder (WAV, FLAC or Ogg, any
sample rate; silence at the ends is cut), then

    python3 tools/umpire-voice.py --from <folder>

It gives each the arena's loudspeaker sound and one level, and writes
`umpire.ogg` and the table in `umpireClips.js`; if a call is missing it says
which and changes nothing. It needs ffmpeg and `pip install numpy scipy
soundfile`. Keep the file near 400 KB (a test holds it there), and put the
speaker's credit in place of Kokoro's here and in the notices.
