// The warm-up lesson: a short guided first session in the headset, one
// thing at a time, each ticked off when you have done it. Two lessons:
//
// Easy (the Easy Play style, the default; round 5b, ~20-30 s when it goes
// well):
//   serve     "Press either trigger": the ball floats, swing at it
//   rally     the game moves you to a fed ball: swing when it lights up (green)
//   done      that's it: the pause menu (B / Y or a stick click) has Play
//             style and Auto-move; the stick walks, if you want to
// Round 8 (the first ten minutes): a step no longer lets you through by
// itself while you are trying (a toss or a swing in the last
// WARMUP.activeS s): only a player doing nothing moves on after
// WARMUP.easyIdle s. After WARMUP.easyTipAfter failed tries it shows one
// concrete tip (a different one at each further miss: easyStepText's
// `tips`) and only then offers "Hold A / X to skip"; after
// WARMUP.easyPassAfter it lets you go on. A lesson in which any step ended
// without a real success ends on the ball machine (slow forehands: "Let's
// practise a few more first"; a hold of A / X plays the match instead).
//
// Polish pass 2 (the right first match): the Easy lesson keeps what it saw
// of you (lessonResult: every step first time, your serve swings' speed, the
// rally contact's swing speed, timing and how far Easy brought the ball to
// your strings). On a first session's lesson the end card asks the caller
// (actions.firstMatchOffer, main.js; the rule is coach.js
// firstMatchComfortable) and, for a player who looks comfortable, offers a
// choice instead of only the match: "Trigger: play the Club opponent", "A /
// X: start with the Beginner" (`choice` 'up' or 'match'); doing nothing is
// the Beginner (WARMUP.offerIdle s). Nothing is hidden: main.js uses the
// opponent for this session only (src/app/sessionChoices.js).
//
// The ready step (round 8), before either lesson on a first session, and
// alone at the start of any session where the racket hand was never chosen
// (main.js: settings.handChosen): "Pull the trigger of the hand holding your
// racket". That trigger sets the hand (actions.setHand; "Right hand — got
// it" for WARMUP.confirmS s; no racket is drawn before it: `handsHidden`),
// and only then do the lesson's clocks start. If your eyes are lower than
// WARMUP.seatedBelow above the floor it also asks "Playing seated?"
// (trigger: yes, A / X: no; actions.setStance) instead of guessing.
// Round 8 integration: a player who pulls no trigger for WARMUP.readyNudgeS
// s is told "Either hand is fine — pull its trigger" and the key line's
// underline pulses (one untextured bar, like the skip bar). It never moves
// on by itself: only that trigger can say which hand holds the racket.
// (9 of 10 pass) While it waits, A / X also answers the comfort question on
// the same card ("Easily motion-sick?"): Auto-move only blinks, never
// glides (actions.setBlinkOnly; again: back). No card more for anyone else;
// asked only where Auto-move works.
//
// Classic (Assisted, Light, Simulation):
//   welcome   what is coming; pull a trigger to start
//   move      walk a metre: tilt the off-hand stick
//   turn      turn 25 deg: flick the racket-hand stick, or turn your body
//   serve     toss and hit a serve (the toss for your Play style)
//   forehand  hit a ball your partner feeds to your racket side
//   backhand  hit one fed to the other side
//   done      what is next; pull a trigger to play
//
// "Seen" is remembered per lesson version (LESSONS, WARMUP_STORAGE): a
// player who finished or skipped the classic lesson before Easy existed
// still gets the Easy lesson once (lessonSeen / markLessonSeen; main.js).
//
// It runs on the game's own practice modes, so nothing in the game logic is
// special to it: move, turn and the end card stand on the rally-practice
// court with the game held still (nothing is fed, a trigger can't toss), the
// serve step is serve practice, the strokes are rally practice with the
// partner aiming at your forehand and then, through its public
// `opponentHanded` (the side it takes for your forehand), your backhand. The
// caller supplies those switches as `actions` (main.js; tests drive the same
// class with a real TennisGame):
//   setMode(mode)       'rally' | 'serve'
//   feedSide(side)      +1 forehand, -1 backhand
//   cheer(kind)         success feedback: a pulse and a little applause
//   finish(reason)      'done' | 'skipped': restore the game, remember it
//
// Holding A / X for WARMUP.skipHoldS skips the current step (holdSkip(),
// main.js routes the button here while the lesson runs; a bar fills along
// the panel's bottom while you hold, so a player hunting for the toss button
// sees what A / X does before it happens); the pause menu has "End
// warm-up". A stick click does not open the menu during the lesson (players
// told to use a stick press it down); B / Y does. After any step a ball step holds
// the game for READ_S so the new instruction can be read before a ball
// comes. If a step keeps failing (two dropped tosses, two fed balls missed)
// its tip appears: the most likely fix, then where Racket setup is.
// It can never trap you (round 5): after WARMUP.passAfter failed tries a
// step lets you go on ("Let's move on"), move and turn pass by themselves
// after WARMUP.idle s, and the welcome and end cards (the only steps that
// stand the game still for more than a moment) move on by themselves too.
// The turn step counts your head's yaw in the world, so turning your body
// passes it as the words say.
//
// The backhand is told from a forehand by the racket face that met the ball
// (the game's hit event says which; the palm side is the forehand face,
// whatever side of the body the ball was on) or, for a hit on the frame's
// edge, by the side of the body. A beginner may run round the ball and hit
// forehands: the first one shows a "that was a forehand" tip at once, and
// after BACKHAND_TRIES forehands the step is passed with a note instead of
// holding the lesson up (shown as passed, not as a backhand).
//
// The panel: one canvas (768 x 464, no mipmaps, 1.4 MB per paint) on a 1.15 m
// plane 1.9 m away, a little above eye level and 20 deg to your off-hand
// side (the feeds come to the racket side and below the eyes), lazily
// following your head's yaw like the captions. Its key line (what to do) is
// 1.9 deg tall (caps), the lines under it and the tips 1.22 deg, the kicker
// and the footer 1.03 deg (round 9: 1.06 / 1.00 / 0.84 deg on the 1.0 m
// plane; docs/dev/reports/ui.md "Text sizes"). The
// skip bar is a second, untextured mesh (scaled, never painted). It is
// repainted only when the step, its result or
// its tip changes, and never while a ball is in play or you are tossing
// (that waits for the ball to die; a success is shown then), so there is no
// texture upload in a rally. While a ball is live it fades to a ghost so it
// never hides the ball. One draw call (two while A / X is held), only while
// the lesson runs.
// update() and observe() make no garbage of their own (the engine boxes a
// few numbers a frame for the panel's pose: ~50 B).
import * as THREE from 'three';
import { NEAR } from '../core/constants.js';
import { roundRect } from './scoreboard.js';
import { FONT, COLORS } from './theme.js';

export const WARMUP_STORAGE = 'tennisvr.warmup';
// The lesson versions a player has seen are stored as a comma list
// ("classic-1,easy-1"); before round 5b the key held 'done' or 'skipped',
// which is the classic lesson. Bump a version when its lesson changes enough
// that a returning player should see it again.
export const LESSONS = Object.freeze({ classic: 'classic-1', easy: 'easy-1' });
// (round 8 changed what the Easy lesson asks, not what it teaches: same version)
export const lessonFor = (assist) => (assist === 'easy' ? 'easy' : 'classic');
function seenList(stored) {
  const s = String(stored || '').trim();
  if (!s) return [];
  if (s === 'done' || s === 'skipped') return [LESSONS.classic];
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}
// Has a player with this stored value seen `lesson` ('easy' | 'classic') in its current version?
export const lessonSeen = (stored, lesson) => seenList(stored).includes(LESSONS[lesson] || lesson);
// Is `lesson` due on this device (round 8)? read(): the stored value (it may
// throw: a private window's blocked storage); thisLoad: the lessons finished
// or skipped since the page loaded (a Set). Storage that throws no longer
// means "never": the first session of a page load still gets the lesson once.
export function lessonDue(read, lesson, thisLoad = null) {
  if (thisLoad && thisLoad.has(lesson)) return false;
  try {
    return !lessonSeen(read(), lesson);
  } catch {
    return true;
  }
}

// The stored value after `lesson` was finished or skipped.
export function markLessonSeen(stored, lesson) {
  const list = seenList(stored);
  const id = LESSONS[lesson] || lesson;
  if (!list.includes(id)) list.push(id);
  return list.join(',');
}

export const WARMUP = Object.freeze({
  dist: 1.9, // m from the head
  yawDeg: 20, // toward the off-hand side (the racket side on the backhand step: the ball comes to the other)
  liftDeg: 3, // the centre above eye level
  width: 1.15, // m (round 9: 1.0 m read at 1.06 deg; ~34 deg wide now)
  canvas: { w: 768, h: 464 },
  // key: the line that says what to do (1.9 deg caps at 1.9 m); body and
  // tips 1.22 deg; kicker, footer 1.03 deg (test/round9Polish.test.js)
  font: { kicker: 32, title: 42, key: 60, readyKey: 54, body: 38, tip: 38, action: 38, footer: 32, choice: 44 },
  skipHoldS: 0.8, // s of holding A / X that skips a step
  doneHoldAfter: 1.0, // s the end card is up before a hold of A / X counts (one begun earlier is a skip held over: let go first)
  readS: 1.8, // s the game is held at the start of a ball step
  successS: 1.7, // s the tick shows before the next step
  windDownShots: 0, // a ball step done: the partner plays this many more of your balls, then lets the next go (game.windDown)
  moveM: 0.8, // m to walk
  turnDeg: 25, // deg to turn
  tipAfter: 2, // failed tries before the tip shows
  passAfter: 4, // failed tries before the step lets you go on anyway ("Let's move on")
  // round 8, the Easy lesson: a tip after this many misses (another at each
  // one after), then the skip offer; it lets you go on only after easyPassAfter
  easyTipAfter: 4,
  easyPassAfter: 12,
  activeS: 8, // s: a toss or a swing this recent and the step never times out
  swingSpeed: 2.5, // m/s: the racket head this fast (relative to your body) is a swing
  // the ready step
  confirmS: 1.5, // s the "Right hand — got it" line shows
  readyNudgeS: 20, // s without a trigger on the ready step before it says either hand will do (and pulses)
  seatedBelow: 1.35, // m: eyes lower than this above the floor: "Playing seated?"
  eyeTau: 0.3, // s: the eye height is smoothed this much
  backhandTries: 3, // forehands on the backhand step before it lets you go on
  // s before a step moves on by itself: nothing ever holds the game for good
  // (welcome and done stand the game still; move and turn pass)
  idle: Object.freeze({ welcome: 25, move: 40, turn: 40, done: 20 }),
  // the Easy lesson: every step moves on by itself (s); with the read and
  // success pauses the whole lesson is at most ~85 s
  easyIdle: Object.freeze({ serve: 30, rally: 35, done: 12 }),
  alignIdle: 20, // (polish pass 2) s the Align card waits before it goes (not now)
  offerIdle: 20, // (polish pass 2) s the end card's first-match choice waits before the Beginner's match starts by itself
  ghost: 0.18, // opacity while a ball is live
});
export const WARMUP_STEPS = Object.freeze(['welcome', 'move', 'turn', 'serve', 'forehand', 'backhand', 'done']);
export const EASY_STEPS = Object.freeze(['serve', 'rally', 'done']);
export const READY_STEP = 'ready';
// (polish pass 2) the Align offer: a card of its own (lesson 'align'), not a step of a lesson: "Racket looks
// tilted?", Trigger: align it now, A / X: not now; doing nothing for WARMUP.alignIdle s is "not now". The game
// stands still behind it; main.js asks once ever, when your contacts say so (racketSetup.js RollCheck).
export const ALIGN_STEP = 'align';
export const alignText = () => ({
  title: 'Your racket',
  key: 'Racket looks tilted?',
  body: 'The strings are turned the same way at every hit. Ten seconds to set it.',
  choices: ['Trigger: align it now', 'A / X: not now'],
});
// the steps counted on the progress pills
const COUNTED = Object.freeze(['move', 'turn', 'serve', 'forehand', 'backhand']);
const MODE_OF = Object.freeze({ ready: null, welcome: 'rally', move: 'rally', turn: 'rally', serve: 'serve', forehand: 'rally', rally: 'rally', backhand: 'rally', done: 'rally' });
// steps the game stands still for (nothing fed, no toss)
const HELD = Object.freeze({ align: true, ready: true, welcome: true, move: true, turn: true, done: true });
// the steps whose success may start a rally (the partner then ends it: game.windDown)
const WIND_DOWN = Object.freeze({ serve: true, forehand: true, backhand: true, rally: true });

const ACCENT = COLORS.accent;
const GOOD = COLORS.good;
const TIP = COLORS.warn;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// The end card's two ways on, in big type on its footer (round 6 review: a
// hold of A / X there starts the ball machine; it must say so plainly).
// next: what a trigger starts ("your match against …", "Rally practice", …).
// practise (round 8): a step ended without a real success: the trigger (and
// the card's own time-out) starts the ball machine, A / X held the match.
export function doneChoices(next = '', practise = false) {
  const n = String(next || '');
  if (/^ball machine/i.test(n)) return ['Trigger: ball machine practice'];
  const play = !n || /^your match/i.test(n) ? 'play a match' : n.toLowerCase();
  if (practise) return ['Trigger: ball machine, slow forehands', `Hold A / X: ${play}`];
  return [`Trigger: ${play}`, 'Hold A / X: ball machine practice'];
}

// (polish pass 2) The end card's choice for a player who looks comfortable
// (offer: {label}): the trigger plays the stronger opponent, A / X the Beginner.
export function offerChoices(offer) {
  return [`Trigger: play the ${offer && offer.label ? offer.label : 'Club'} opponent`, 'A / X: start with the Beginner'];
}

// The ready step's words (round 8). phase: 'hand' | 'confirm' | 'seated'
// | 'seatedConfirm'; hand: the hand just chosen; seated: the answer; motion:
// the comfort line ('' none | 'ask' | 'set').
export function readyText(phase, { hand = 'right', seated = false, nudge = false, motion = '' } = {}) {
  switch (phase) {
    case 'confirm':
      return { title: 'Ready?', key: `${cap(hand === 'left' ? 'left' : 'right')} hand — got it`, body: 'Your racket is in that hand now.' };
    case 'seated':
      return { title: 'One more thing', key: 'Playing seated?', body: 'The court comes up to your eyes if you are.', choices: ['Trigger: yes, seated', 'A / X: no, standing'] };
    case 'seatedConfirm':
      return { title: 'One more thing', key: seated ? 'Seated — got it' : 'Standing — got it', body: 'To change it: B / Y › Settings › Controls › Seated mode.' };
    default:
      // (nudge: no trigger for WARMUP.readyNudgeS s; round 8 integration)
      return {
        title: 'Ready?',
        key: 'Pull the trigger on your racket hand',
        body: (nudge ? 'Either hand is fine — pull its trigger.' : 'The other hand serves the ball.') + (motion === 'ask' ? ' Easily motion-sick? A / X: no gliding.' : motion === 'set' ? ' No gliding, only quick blinks: set. A / X: undo.' : nudge ? ' The other hand serves the ball.' : ''),
      };
  }
}

// The Easy lesson's words (ctx {hand, next, blink, practise}): a key line
// each, short. blink: Auto-move blinks you to the ball (the default since
// round 8) rather than gliding; practise: the end card leads to the ball
// machine first (a step ended without a real success). `tips`: one shown
// at a time after WARMUP.easyTipAfter misses, the next at each miss after.
export function easyStepText(id, ctx = {}) {
  const off = ctx.hand === 'left' ? 'right' : 'left';
  switch (id) {
    case 'serve':
      return {
        title: 'Serve',
        key: 'Pull either trigger',
        body: 'The ball floats down and lights up (green): swing at it, any way you like.',
        tip: 'Wait till the ball lights up (green), then swing at it: overhead, sideways or underarm.',
        tips: [
          'Swing up at the ball while it floats — it waits for you.',
          'Any swing near the ball counts: overhead, sideways or underarm.',
          'Lit up (green) means in reach: swing right then, a short push will do.',
          'Racket feels off? B / Y › Settings › Racket setup › Align to my hand.',
        ],
      };
    case 'rally':
      return {
        title: 'Hit it back',
        key: 'Swing as it lights up',
        body: ctx.blink
          ? 'Your partner feeds a ball; the game moves you to it: a short glide, or a quick blink when it is far. Swing when it lights up (green).'
          : 'Your partner feeds a ball; the game glides you to it. Swing when it lights up (green).',
        tip: `Let the game ${ctx.blink ? 'move' : 'carry'} you, then swing at the ball as it lights up (green).`,
        tips: [
          'Swing through when it lights up — any swing counts.',
          `Let the game ${ctx.blink ? 'move' : 'carry'} you, then swing as the ball lights up (green).`,
          'Start your swing as soon as it lights up: a moment early is fine.',
          'Racket feels off? B / Y › Settings › Racket setup › Align to my hand.',
        ],
      };
    case 'done':
      if (ctx.offer && !ctx.practise) {
        // (polish pass 2) a player who looks comfortable: the Club opponent, or the Beginner as planned
        return {
          title: 'That’s it',
          key: 'You look comfortable',
          body: `The Beginner is for learning. The ${ctx.offer.label} opponent plays the ball back.`,
          choices: offerChoices(ctx.offer),
          next: ctx.next || '',
        };
      }
      if (ctx.practise) {
        return {
          title: 'That’s it',
          key: 'Let’s practise a few more first',
          body: 'Slow forehands from the machine.',
          choices: doneChoices(ctx.next, true),
          next: ctx.next || '',
        };
      }
      return {
        title: 'That’s it',
        key: 'Ready to play!',
        body: `B / Y or a stick click: the menu, with Play style and Auto-move. The ${off} stick walks you.`,
        choices: doneChoices(ctx.next),
        next: ctx.next || '',
      };
    default:
      return { title: '', key: '', body: '' };
  }
}

// The words of each step for a player: ctx {hand, assist, turnMode, next,
// lesson, autoMove (closing fixes: false when Auto-move is off)} (next: what starts after the lesson, e.g. "your match against
// Pemberton"; lesson 'easy' gives easyStepText's). Each has a `key` line
// (what to do, big on the panel) and a `body` (the rest).
export function stepText(id, ctx = {}) {
  if (ctx.lesson === 'easy') return easyStepText(id, ctx);
  const racket = ctx.hand === 'left' ? 'left' : 'right';
  const off = racket === 'left' ? 'right' : 'left';
  const R = cap(racket);
  const O = cap(off);
  switch (id) {
    case 'welcome':
      return {
        title: 'Lesson',
        key: 'Five quick steps',
        body: 'Move, turn, serve, forehand, backhand. Each one ticks off when you do it.',
        action: 'Trigger: start',
      };
    case 'move':
      return {
        title: 'Move',
        key: `Tilt the ${off} stick`,
        body: `Tilt the ${off} thumbstick to walk around the court: a little tilt walks, a full tilt sprints.`,
        tip: 'Tilt it, don’t press it down. A gentle tilt walks.',
      };
    case 'turn':
      return {
        title: 'Turn',
        key: ctx.turnMode === 'smooth' ? `Tilt the ${racket} stick` : `Flick the ${racket} stick`,
        body: `${ctx.turnMode === 'smooth' ? 'Tilt' : 'Flick'} the ${racket} thumbstick left or right to turn, or just turn your body.`,
        tip: 'Turning your body counts too: the stick is for when your cable or room runs out.',
      };
    case 'serve':
      return {
        title: 'Serve',
        key: ctx.assist === 'easy' ? 'Pull the trigger' : ctx.assist === 'full' ? 'Click the trigger' : 'Lift the ball, let go',
        body:
          ctx.assist === 'easy'
            ? `The ball is in your ${off} hand. Pull its trigger: the ball goes up and floats down. Swing at it, any way you like.`
            : ctx.assist === 'full'
              ? `The ball is in your ${off} hand. Click its trigger: the ball goes up and floats down, quicker than on Easy. Swing at it.`
              : `The ball is in your ${off} hand. Lift it and let go, then swing up and hit it as it comes down.`,
        tip:
          ctx.assist === 'easy'
            ? 'Wait for the ball to light up (green), then swing at it: overhead, sideways or underarm all work.'
            : 'Toss, wait, then swing up at the ball, not before. Still missing? B / Y › Settings › Racket setup › Align to my hand.',
      };
    case 'forehand': {
      // (closing fixes) Assisted as it plays since the closing pass: the game moves you (Auto-move at its
      // setting), the ball lights up when it is in reach (the swing cue), and you aim it yourself
      const moved = ctx.autoMove !== false;
      return {
        title: 'Forehand',
        key: ctx.assist === 'easy' || ctx.assist === 'full' ? 'Swing as it lights up' : 'Hit a forehand',
        body:
          ctx.assist === 'easy'
            ? `Your partner feeds a ball to your ${racket} side, and the game moves you to it. When it lights up (green), swing.`
            : ctx.assist === 'full'
              ? `Your partner feeds a ball to your ${racket} side${moved ? ', and the game moves you to it' : ''}. When it lights up (green), swing: you aim it.`
              : `Your partner feeds a ball to your ${racket} side. Let it bounce, then swing through it toward the net.`,
        tip:
          ctx.assist === 'easy'
            ? 'Swing when it lights up (green), toward where you want it to go. Racket feels off? B / Y › Settings › Racket setup › Align to my hand.'
            : ctx.assist === 'full'
              ? 'Swing when it lights up (green). Racket feels off? B / Y › Settings › Racket setup › Align to my hand.'
              : 'Stand side-on and start the swing early. Racket feels off? B / Y › Settings › Racket setup › Align to my hand.',
      };
    }
    case 'backhand':
      return {
        title: 'Backhand',
        key: 'Now a backhand',
        body:
          ctx.assist === 'easy'
            ? `Now one to your ${off} side. When it lights up (green), swing across your body with the back of the racket.`
            : ctx.assist === 'full'
              ? `Now one to your ${off} side. When it lights up (green), swing across your body: you aim it.`
              : `Now one to your ${off} side. Turn your shoulders, reach across and swing through.`,
        tip: `Let the ball come to your ${off} side and swing across your body.`,
        forehandTip: `That was a forehand! Stay put, let the ball come to your ${off} side, and hit it with the back of the racket.`,
      };
    case 'done':
      return {
        title: 'Done',
        key: ctx.practise ? 'Let’s practise a few more first' : 'You’re ready',
        // (what a trigger starts is the first choice, under it: round 6 review)
        body: ctx.practise ? 'Slow forehands from the machine.' : 'B / Y opens the menu, with Play style. Help › Lesson runs this again.',
        choices: doneChoices(ctx.next, !!ctx.practise),
      };
    default:
      return { title: '', key: '', body: '' };
  }
}

// What a success says (detail: e.g. the serve's speed).
export function successText(id, detail = '') {
  switch (id) {
    case 'move':
      return { title: 'Nice!', body: 'That’s how you get to the ball.' };
    case 'turn':
      return { title: 'Nice!', body: 'You’ll face the net again at every new point.' };
    case 'serve':
      return { title: 'Great serve!', body: detail ? `${detail}. Next: forehands.` : 'Next: forehands.' };
    case 'forehand':
      return { title: 'Good forehand!', body: detail ? `${detail}. Next: the backhand.` : 'Next: the backhand.' };
    case 'rally':
      return { title: 'Good shot!', body: detail ? `${detail}. That’s all there is to it.` : 'That’s all there is to it.' };
    case 'serve-easy':
      return { title: 'Great serve!', body: detail ? `${detail}. Next: hitting it back.` : 'Next: hitting it back.' };
    case 'backhand':
      return { title: 'Good backhand!', body: detail ? `${detail}. That’s the lot.` : 'That’s the lot.' };
    case 'backhand-passed':
      return { title: 'Good hitting!', body: 'Those were forehands: try a backhand in a rally when the ball comes to your other side.' };
    case 'passed':
      return { title: 'Let’s move on', body: 'We’ll practise more of that before a match.' };
    default:
      return { title: 'Nice!', body: '' };
  }
}

const DEG = Math.PI / 180;
const _sw = new THREE.Vector3();
const _head = new THREE.Vector3();
const _right = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class Warmup {
  // actions: see the header
  constructor({ canvas = null, actions = {} } = {}) {
    const { w, h } = WARMUP.canvas;
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: 0 });
    this.material.userData.textures = [this.texture]; // warmGPU uploads it
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WARMUP.width, (WARMUP.width * h) / w), this.material);
    this.mesh.name = 'warmup-panel';
    this.mesh.renderOrder = 905;
    this.mesh.frustumCulled = false;
    this.object3D = new THREE.Group();
    this.object3D.name = 'warmup';
    this.object3D.add(this.mesh);
    this.object3D.visible = false;
    this.actions = actions;
    // the hold-to-skip bar: grows from the left along the panel's footer
    // rule while A / X is held (scaled, never painted; warmGPU draws it once)
    const panelH = (WARMUP.width * h) / w;
    const barGeo = new THREE.PlaneGeometry(1, 0.014);
    barGeo.translate(0.5, 0, 0);
    this.skipMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: 0 });
    this.skipBar = new THREE.Mesh(barGeo, this.skipMaterial);
    this.skipBar.name = 'warmup-skip';
    this.skipBar.renderOrder = 906;
    this.skipBar.frustumCulled = false;
    this._barX = -WARMUP.width / 2 + (40 / w) * WARMUP.width;
    this._barW = WARMUP.width - 2 * (40 / w) * WARMUP.width;
    this.skipBar.position.set(this._barX, panelH / 2 - ((h - 62) / h) * panelH, 0.003);
    this.skipBar.scale.set(1e-4, 1, 1);
    this.skipBar.visible = false;
    this.object3D.add(this.skipBar);
    // the ready step's nudge (round 8 integration): an accent bar under the key line, pulsing
    this.nudgeMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: 0 });
    this.nudgeBar = new THREE.Mesh(barGeo, this.nudgeMaterial);
    this.nudgeBar.name = 'warmup-nudge';
    this.nudgeBar.renderOrder = 906;
    this.nudgeBar.frustumCulled = false;
    this.nudgeBar.visible = false;
    this.object3D.add(this.nudgeBar);
    this.readyNudge = false; // the ready step has waited WARMUP.readyNudgeS s for a trigger
    this._panelH = panelH;
    this._skipT = 0; // s A / X has been held
    this._skipArmed = false; // a release has been seen (a press held from before cannot skip)
    this.lesson = 'classic'; // 'classic' | 'easy' | 'none' (the ready step alone)
    this.steps = WARMUP_STEPS;
    // the ready step (round 8): 'hand' | 'confirm' | 'seated' | 'seatedConfirm'
    this.readyPhase = '';
    this.readyHand = ''; // the hand its trigger chose ('' : none)
    this.readyMotion = ''; // the comfort question on the same card ('' not asked | 'ask' | 'set')
    this.seated = null; // the "Playing seated?" answer (null: not asked)
    this.eye = 0; // the eyes' height above the floor (m, smoothed; 0: not seen)
    this.practise = false; // the end card leads to the ball machine first (a step ended without a real success)
    this.notDone = []; // ... the ball steps that did: let through (tries, time) or skipped
    this.tipIndex = 0; // which of the step's tips shows (Easy: one more at each miss)
    this.offerSkip = false; // the footer offers the skip (Easy: after easyTipAfter misses)
    this._lastActive = -1e9; // stepTime of the last toss or swing

    this.active = false;
    this.index = 0;
    this.phase = 'try'; // 'try' | 'success'
    this.phaseTime = 0;
    this.stepTime = 0;
    this.fails = 0;
    this.forehands = 0; // forehands hit on the backhand step
    this.passed = false; // the step let you go on without the real thing (a backhand step of forehands, or too many tries)
    this.passReason = ''; // 'forehands' | 'tries' | 'time'
    this.detail = '';
    this.ctxText = { hand: 'right', assist: 'easy', turnMode: 'smooth', next: '', lesson: 'classic' };
    this.paints = 0;
    this.dirty = false;
    this.offer = null; // (polish pass 2: see start())
    this.firstSession = false;
    this.rec = { serves: [], rally: [], swings0: -1, notFirst: 0 };
    this._game = null;
    this._lastA = false;
    this._swingMax = 0;
    this._serveRec = null;
    this._serveRecUntil = -1;
    this.completed = []; // ids ticked off this run
    this.passedSteps = []; // ...of them, the ones let go without the real thing (a backhand step of forehands)
    this.skipped = [];
    this._startPos = new THREE.Vector3();
    this._startYaw = 0;
    this._anchored = false;
    this._hitThisBall = false;
    this._yaw = 0;
    this._sideYaw = null; // the panel's offset from your heading (rad), eased between steps
    this._placed = false;
    this._vis = 0;
    this._lastTrigger = false;
    this._safe = true;
    this._shown = { step: '', phase: '', tip: false }; // what the canvas shows
    // a first paint so the texture warmGPU uploads already says something
    this._paint();
  }

  get step() {
    return this.steps[this.index];
  }

  // No racket and no hands are drawn while the ready step asks for the hand
  // (presenter.handsHidden: main.js).
  get handsHidden() {
    return this.active && this.step === READY_STEP && this.readyPhase === 'hand';
  }

  // The ready step alone (a session where only the hand was not chosen).
  get readyOnly() {
    return this.lesson === 'none';
  }

  // The Align offer's card (polish pass 2): no lesson, nothing to hand back when it goes.
  get alignOffer() {
    return this.lesson === 'align';
  }

  // The game must stand still (main.js ORs it into game.paused).
  get holding() {
    if (!this.active) return false;
    const id = this.step;
    if (HELD[id]) return true;
    if (this.phase === 'success') return false; // the ball you hit flies on
    return (id === 'forehand' || id === 'backhand' || id === 'rally') && this.stepTime < WARMUP.readS;
  }

  // ctx: {hand, assist, turnMode, next, lesson?, ready?, blink?} (lesson:
  // 'easy' | 'classic' | 'none' (the ready step alone); by default the one
  // for the Play style, lessonFor(assist); ready: the ready step first;
  // blink: Auto-move blinks rather than glides, for the words)
  start(ctx = {}) {
    Object.assign(this.ctxText, ctx);
    this.lesson = ctx.lesson === 'easy' || ctx.lesson === 'classic' || ctx.lesson === 'none' || ctx.lesson === 'align' ? ctx.lesson : lessonFor(this.ctxText.assist);
    this.ctxText.lesson = this.lesson;
    this.ctxText.practise = false;
    this.ctxText.offer = null;
    const lessonSteps = this.lesson === 'align' ? [ALIGN_STEP] : this.lesson === 'easy' ? EASY_STEPS : this.lesson === 'none' ? [] : WARMUP_STEPS;
    this.steps = ctx.ready || this.lesson === 'none' ? [READY_STEP, ...lessonSteps] : lessonSteps;
    this.readyHand = '';
    this.readyMotion = ctx.askMotion ? 'ask' : '';
    this.seated = null;
    this.eye = 0;
    this.practise = false;
    this.choice = 'match'; // what the end card leads to: 'match' or 'drill' (the trigger: 'match', or 'drill' when it says practise first; A / X held: the other); 'up': the offer's opponent (polish pass 2)
    this.offer = null; // (polish pass 2) the end card's first-match offer ({level, label}), or null
    this.firstSession = !!ctx.firstSession; // (polish pass 2) the lesson a first session starts with (main.js): only then the offer
    this.rec = { serves: [], rally: [], swings0: -1, notFirst: 0 };
    this._game = null;
    this._lastA = false;
    this._swingMax = 0;
    this._serveRec = null;
    this._serveRecUntil = -1;
    this._skipT = 0;
    this._skipArmed = false;
    this.skipBar.visible = false;
    this.active = true;
    this.completed.length = 0;
    this.passedSteps.length = 0;
    this.skipped.length = 0;
    this.notDone.length = 0;
    this.object3D.visible = true;
    this._placed = false;
    this._sideYaw = null;
    this._vis = 0;
    this._go(0);
  }

  // End it early (the menu's End warm-up, a session end). Reports 'skipped'.
  stop(reason = 'skipped') {
    if (!this.active) return;
    this.active = false;
    this.skipBar.visible = false;
    this.object3D.visible = false;
    this.material.opacity = 0;
    this.actions.feedSide?.(1);
    this.actions.finish?.(reason);
  }

  // A / X, once a frame while the lesson runs: held for WARMUP.skipHoldS
  // it skips the step (the bar fills meanwhile); it must be let go before
  // it can skip again (a press held from before the lesson never does).
  holdSkip(dt, held) {
    if (!this.active) return;
    // (A / X answers "Playing seated?"; round 8 integration: while it asks for the hand A / X does nothing:
    // a hold skipped the question silently and the hand stayed unchosen)
    if (this.step === READY_STEP || this.step === ALIGN_STEP) held = false;
    if (this.step === 'done' && this.offer) held = false; // (polish pass 2: A / X answers the offer, a press is enough)
    if (!held) {
      this._skipT = 0;
      this._skipArmed = true;
    } else if (this._skipArmed && this._skipT === 0 && this.step === 'done' && this.stepTime < WARMUP.doneHoldAfter) {
      // a hold begun before the end card had been up a moment (one held over
      // from skipping the last step, or a press meant for it): let go first
      this._skipArmed = false;
    } else if (this._skipArmed) {
      this._skipT += dt;
      if (this._skipT >= WARMUP.skipHoldS) {
        this._skipT = 0;
        this._skipArmed = false;
        this.skipStep();
      }
    }
    const k = this._skipT / WARMUP.skipHoldS;
    this.skipBar.visible = k > 0 && this.active;
    if (k > 0) this.skipBar.scale.x = Math.max(1e-4, k * this._barW);
  }

  // Skip the current step now (on the end card: the ball machine instead of
  // the match, round 6: `choice` 'drill'; main.js onWarmupEnd). holdSkip calls it.
  skipStep() {
    if (!this.active) return;
    const id = this.step;
    if (id === 'done') this.choice = this.practise ? 'match' : 'drill';
    if (id !== 'welcome' && id !== 'done' && id !== READY_STEP && this.phase !== 'success') {
      this.skipped.push(id);
      if (id !== 'move' && id !== 'turn') this.notDone.push(id); // (a ball step: practise first)
    }
    this._next();
  }

  // The game's events this frame (before the presenter consumes them).
  // head: the head's world pose {position, quaternion} (forehand or backhand).
  observe(events, head = null) {
    if (!this.active) return;
    const id = this.step;
    for (let i = 0; i < events.length; i++) if (events[i].type === 'toss' && events[i].by === NEAR) this._swingMax = 0; // (polish pass 2: a serve swing starts)
    // (polish pass 2) what the lesson saw of your contacts (lessonResult), whatever the step's phase
    // (a serve's 'serveSpeed' ticks the step off before its 'hit' in the same frame)
    if (id === 'serve' || id === 'rally' || id === 'forehand' || id === 'backhand') {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.type !== 'hit' || !e.human || e.dead) continue;
        const a = e.assist;
        const head = a && Number.isFinite(a.headSpeed) ? a.headSpeed : e.racketSpeed || 0;
        if (e.serve) {
          // the serve swing's speed: its fastest moment from the toss to just after the contact (update)
          this._serveRec = { head: Math.max(head, this._swingMax) };
          this._serveRecUntil = this.stepTime + 0.25;
          this.rec.serves.push(this._serveRec);
        } else this.rec.rally.push({ head, snap: a && (a.kind === 'rescue' || a.converted) ? 1 : a ? a.snap || 0 : 0 });
      }
    }
    if (this.phase !== 'try') return;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if ((e.type === 'toss' && e.by === NEAR) || (e.type === 'hit' && e.human)) this._lastActive = this.stepTime; // (trying: round 8)
      if (id === 'serve') {
        if (e.type === 'serveSpeed' && e.by === NEAR) this._success(`${Math.round(e.kmh)} km/h`);
        else if (e.type === 'tossRetry' && e.by === NEAR) this._fail();
      } else if (id === 'forehand' || id === 'backhand' || id === 'rally') {
        if (e.type === 'feed') this._hitThisBall = false;
        else if (e.type === 'hit' && e.human && !e.serve && !e.dead) {
          this._hitThisBall = true;
          const kmh = `${Math.round(e.speed * 3.6)} km/h`;
          // the forehand (and Easy's rally) step takes any contact (the feed
          // goes to the forehand); the backhand wants a backhand
          if (id !== 'backhand' || this.stroke(e, head) < 0) this._success(kmh);
          else this._forehandOnBackhandStep();
        } else if (e.type === 'decision' && !this._hitThisBall) this._fail();
      }
      if (this.phase !== 'try') return;
    }
  }

  // Once per headset frame. f: {game, head: {position, quaternion} (world),
  // rigYaw, spawning (a spawn fade is running), trigger (a trigger was
  // pressed this frame), camera}. dt: the real frame time.
  update(dt, f) {
    if (!this.active) return;
    const game = f.game;
    if (game && game !== this._game) {
      this._game = game;
      if (game.coach) this.rec.swings0 = game.coach.swings; // (polish pass 2: the swings from here are the lesson's)
    }
    this.stepTime += dt;
    this.phaseTime += dt;
    const id = this.step;
    this._safe = isSafe(game);
    // (round 8) a swing is trying too: the racket head fast relative to your body (being carried is not a swing)
    const rk = game && game.racket;
    if (rk && rk.valid) {
      let sp = 0;
      if (rk.bodyHeadVelocity) sp = rk.bodyHeadVelocity(_sw).length();
      else sp = rk.headSpeed || 0;
      if (sp >= WARMUP.swingSpeed && this.phase === 'try') this._lastActive = this.stepTime;
      // (polish pass 2) the serve swing's fastest moment (lessonResult)
      if (sp > this._swingMax) this._swingMax = sp;
      if (this._serveRec && this.stepTime <= this._serveRecUntil && sp > this._serveRec.head) this._serveRec.head = sp;
    }
    // a ball step is done: the practice partner ends the rally kindly (it lets your next ball go:
    // game.windDown), so the next step never waits for a long rally to end (round 7 review)
    // (closing pass: and again if a new rally began before the step could move on - a hard ball that came
    // back off the fence kept it unsafe until the next feed, which the partner then played on and on)
    if (this.phase === 'success' && WIND_DOWN[id] && game && game.windDown && (!this._woundDown || (game.state === 'live' && game._windDown < 0))) this._woundDown = game.windDown(WARMUP.windDownShots);

    if (this.phase === 'try') {
      if (id === READY_STEP) this._readyUpdate(dt, f);
      else if (id === ALIGN_STEP) {
        if (this.stepTime > 0.8 && f.trigger && !this._lastTrigger) this.choice = 'align';
        if (this.choice === 'align' || (this.stepTime > 0.8 && f.aPressed && !this._lastA) || this.stepTime > WARMUP.alignIdle) this._next();
      }
      else if (this.lesson === 'easy') {
        // Easy: a step moves on by itself only while you are not trying (round 8: a toss or a swing in the last activeS s)
        const idle = this.stepTime - this._lastActive > WARMUP.activeS;
        if (id === 'done' && this.offer) {
          // (polish pass 2) the offer: the trigger plays the stronger opponent; A / X, or nothing, the Beginner
          if (f.trigger && !this._lastTrigger && this.stepTime > 0.6) {
            this.choice = 'up';
            this._next();
          } else if ((f.aPressed && !this._lastA && this.stepTime > 0.6) || this.stepTime > WARMUP.offerIdle) {
            this.choice = 'match';
            this._next();
          }
        } else if (id === 'done') {
          if ((f.trigger && !this._lastTrigger && this.stepTime > 0.6) || this.stepTime > WARMUP.easyIdle.done) this._next();
        } else if (this.stepTime > WARMUP.easyIdle[id] && idle) this._pass('time');
        else if (this.stepTime > WARMUP.easyIdle[id] * 0.5 && !this._tipTime && idle) this._tip();
      } else if (id === 'move' || id === 'turn') {
        if (f.spawning || !this._anchored) {
          this._startPos.copy(f.head.position);
          this._startYaw = headYaw(f.head);
          this._anchored = !f.spawning;
        } else if (id === 'move') {
          const dx = f.head.position.x - this._startPos.x;
          const dz = f.head.position.z - this._startPos.z;
          if (dx * dx + dz * dz >= WARMUP.moveM * WARMUP.moveM) this._success();
          else if (this.stepTime > 25 && !this._tipTime) this._tip();
        } else {
          // the head's yaw in the world: a stick turn (the rig) or turning your body
          let d = headYaw(f.head) - this._startYaw;
          d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
          if (Math.abs(d) >= (WARMUP.turnDeg * Math.PI) / 180) this._success();
          else if (this.stepTime > 25 && !this._tipTime) this._tip();
        }
        if (this.phase === 'try' && this.stepTime > WARMUP.idle[id]) this._pass('time'); // never stuck on a stick that does nothing
      } else if ((id === 'welcome' || id === 'done') && ((f.trigger && !this._lastTrigger && this.stepTime > 0.6) || this.stepTime > WARMUP.idle[id])) {
        this._next();
      }
    } else if (this.phase === 'success' && this._safe && this._shown.phase === 'success' && this.phaseTime >= WARMUP.successS) {
      this._next();
    } else if (this.phase === 'success' && this.lesson === 'easy' && this.phaseTime >= WARMUP.successS + 0.5) {
      // Easy: the hit that passed a step may start a long rally (the
      // receiver returns your serve, the partner keeps a rally going); the
      // lesson does not wait for it to end. The next step switches the
      // practice mode (a restart: the ball goes) or stands the game still,
      // and its card is painted then: nothing uploads in a moving rally.
      this._next();
    }
    this._lastTrigger = !!f.trigger;
    this._lastA = !!f.aPressed;
    if (!this.active) return;

    // repaint only at a safe moment (no upload in a rally)
    if (this.dirty && this._safe) this._paint();
    this._place(dt, f.camera, game);
    this.skipMaterial.opacity = this.material.opacity;
    // the nudge's bar pulses (~1.2 Hz) under the key line while the ready step waits for a trigger
    const nudge = this.readyNudge && this.step === READY_STEP && this.readyPhase === 'hand' && this._shown.nudge;
    this.nudgeBar.visible = nudge;
    if (nudge) this.nudgeMaterial.opacity = this.material.opacity * (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(this.stepTime * Math.PI * 2.4)));
  }

  // ------------------------------------------------------------ internals --

  _go(i) {
    this.index = i;
    this.phase = 'try';
    this.phaseTime = 0;
    this.stepTime = 0;
    this.fails = 0;
    this.forehands = 0;
    this.passed = false;
    this.passReason = '';
    this.detail = '';
    this._tipTime = 0;
    this._anchored = false;
    this._hitThisBall = false;
    this._woundDown = false;
    this._serveRec = null; // (polish pass 2: a new step's clock)
    this.tipIndex = 0;
    this.offerSkip = false;
    this._lastActive = -1e9;
    const id = this.step;
    if (id === READY_STEP) this.readyPhase = 'hand';
    this.readyNudge = false;
    if (id === 'done') {
      // (round 8) any step that ended without a real success: practise first
      this.practise = this.notDone.length > 0;
      this.ctxText.practise = this.practise;
      this.choice = this.practise ? 'drill' : 'match';
      // (polish pass 2) a first session's Easy lesson, passed: may the end card offer a stronger first opponent?
      this.offer = null;
      if (!this.practise && this.lesson === 'easy' && this.firstSession && this.actions.firstMatchOffer) this.offer = this.actions.firstMatchOffer(this.lessonResult()) || null;
      this.ctxText.offer = this.offer;
    }
    if (MODE_OF[id]) this.actions.setMode?.(MODE_OF[id]);
    if (id === 'forehand') this.actions.feedSide?.(1);
    else if (id === 'backhand') this.actions.feedSide?.(-1);
    this.dirty = true;
  }

  // The ready step (see the header): the hand, then (low eyes) "Playing seated?".
  _readyUpdate(dt, f) {
    const eye = f.eye;
    if (eye > 0) this.eye = this.eye > 0 ? this.eye + (eye - this.eye) * (1 - Math.exp(-dt / WARMUP.eyeTau)) : eye;
    const r = this.readyPhase;
    if (r === 'hand') {
      if (!this.readyNudge && this.stepTime >= WARMUP.readyNudgeS) {
        this.readyNudge = true; // (no auto-advance: only the trigger can say which hand)
        this.dirty = true;
      }
      if (f.aPressed && this.readyMotion && this.stepTime > 0.3) {
        this.readyMotion = this.readyMotion === 'set' ? 'ask' : 'set';
        this.actions.setBlinkOnly?.(this.readyMotion === 'set');
        this.dirty = true;
      }
      if (f.triggerHand && this.stepTime > 0.3) {
        this.readyHand = f.triggerHand === 'left' ? 'left' : 'right';
        this.ctxText.hand = this.readyHand;
        this.actions.setHand?.(this.readyHand);
        this._readyGo('confirm');
      }
    } else if (r === 'confirm' || r === 'seatedConfirm') {
      if (this.phaseTime >= WARMUP.confirmS) {
        if (r === 'confirm' && this.eye > 0 && this.eye < WARMUP.seatedBelow) this._readyGo('seated');
        else this._next();
      }
    } else if (r === 'seated' && this.phaseTime > 0.4 && (f.triggerHand || f.aPressed)) {
      this.seated = !!f.triggerHand; // the trigger: yes; A / X: no, standing
      this.actions.setStance?.(this.seated ? 'seated' : 'standing');
      this._readyGo('seatedConfirm');
    }
  }

  _readyGo(phase) {
    this.readyPhase = phase;
    this.phaseTime = 0;
    this.dirty = true;
  }

  _next() {
    const id = this.step;
    if (id === 'done' || this.index + 1 >= this.steps.length) {
      this.active = false;
      this.skipBar.visible = false;
      this.object3D.visible = false;
      this.material.opacity = 0;
      this.actions.feedSide?.(1);
      this.actions.finish?.('done');
      return;
    }
    this._go(this.index + 1);
  }

  _success(detail = '') {
    if (this.phase !== 'try') return;
    this.phase = 'success';
    this.phaseTime = 0;
    this.detail = detail;
    if (this.fails > 0 || this.passed) this.rec.notFirst++; // (polish pass 2: not first time)
    this.completed.push(this.step);
    if (this.passed) this.passedSteps.push(this.step);
    this.dirty = true;
    this.actions.cheer?.(this.step);
  }

  _fail() {
    this.fails++;
    if (this.lesson === 'easy') {
      // (round 8) a tip after easyTipAfter misses, another at each one after, and then the skip is offered
      if (this.fails >= WARMUP.easyPassAfter) this._pass('tries');
      else if (this.fails >= WARMUP.easyTipAfter) {
        this.tipIndex = this.fails - WARMUP.easyTipAfter;
        this.offerSkip = true;
        this._tip();
      }
      return;
    }
    if (this.fails >= WARMUP.passAfter) this._pass('tries');
    else if (this.fails >= WARMUP.tipAfter && !this._tipTime) this._tip();
  }

  // Let you go on without the real thing (reason: 'forehands' | 'tries' |
  // 'time'): a lesson must never hold you up.
  _pass(reason) {
    if (this.phase !== 'try') return;
    if (reason !== 'forehands' && this.step !== 'move' && this.step !== 'turn') this.notDone.push(this.step); // (a ball step; forehands on the backhand step were real hits)
    this.passed = true;
    this.passReason = reason;
    this._success('');
  }

  // A forehand on the backhand step: say so at once; after a few, move on.
  _forehandOnBackhandStep() {
    this.forehands++;
    if (this.forehands >= WARMUP.backhandTries) {
      this._pass('forehands');
      return;
    }
    this._tip();
  }

  // (polish pass 2) What the lesson saw of you (coach.js firstMatchComfortable):
  // {firstTime, serves: [{head}], rally: [{head, snap}], swings: [{err, peak}]}.
  // Allocates (once, at the end card).
  lessonResult() {
    const c = this._game && this._game.coach;
    return {
      firstTime: this.rec.notFirst === 0 && this.notDone.length === 0 && this.skipped.length === 0,
      serves: this.rec.serves.slice(),
      rally: this.rec.rally.slice(),
      swings: c && c.swingsSince && this.rec.swings0 >= 0 ? c.swingsSince(this.rec.swings0) : [],
    };
  }

  // Which stroke a hit was: +1 forehand, -1 backhand. The racket face that
  // met the ball (e.face, from the game) decides; a hit on the frame's edge
  // (face 0) or an event without it goes by the side of the body.
  stroke(e, head) {
    const fh = this.ctxText.hand === 'left' ? 1 : -1; // forehandSign: the palm-side face
    if (e.face) return e.face === fh ? 1 : -1;
    return head ? this._side(e.position, head) : 1;
  }

  _tip() {
    this._tipTime = this.stepTime || 1e-3;
    this.dirty = true;
  }

  // +1: the contact was on your racket side (forehand), -1: across (backhand)
  _side(position, head) {
    _q.copy(head.quaternion);
    _right.set(1, 0, 0).applyQuaternion(_q);
    _right.y = 0;
    if (_right.lengthSq() < 1e-6) return 1;
    _right.normalize();
    _head.copy(position).sub(head.position);
    const lateral = _head.x * _right.x + _head.z * _right.z;
    const racketSide = this.ctxText.hand === 'left' ? -1 : 1;
    return lateral * racketSide > 0.1 ? 1 : -1;
  }

  _place(dt, camera, game) {
    if (!camera) return;
    const e = camera.matrixWorld.elements;
    let fx = -e[8];
    let fz = -e[10];
    if (fx * fx + fz * fz < 1e-6) {
      fx = e[4];
      fz = e[6];
    }
    const target = Math.atan2(fx, fz);
    if (!this._placed) {
      this._yaw = target;
      this._placed = true;
    } else {
      let d = target - this._yaw;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      const rate = Math.abs(d) > 0.7 ? 4 : Math.abs(d) > 0.3 ? 1.5 : 0;
      this._yaw += d * (1 - Math.exp(-rate * dt));
    }
    // to the off-hand side: left for a right-hander (yaw grows to the left);
    // on the backhand step to the racket side, where the ball isn't coming
    const off = this.ctxText.hand === 'left' ? -1 : 1;
    const sideYaw = this.step === READY_STEP || this.step === ALIGN_STEP ? 0 : (this.step === 'backhand' ? -off : off) * WARMUP.yawDeg * DEG; // (Easy's rally step: fed to the forehand, the panel on the off side; the ready step straight ahead)
    if (this._sideYaw === null) this._sideYaw = sideYaw;
    else if (this._sideYaw !== sideYaw) {
      const v = this._sideYaw + (sideYaw - this._sideYaw) * (1 - Math.exp(-dt * 4));
      this._sideYaw = Math.abs(v - sideYaw) < 1e-3 ? sideYaw : v;
    }
    const yaw = this._yaw + this._sideYaw;
    const lift = (WARMUP.liftDeg * Math.PI) / 180;
    const horiz = WARMUP.dist * Math.cos(lift);
    const o = this.object3D;
    o.position.set(e[12] + Math.sin(yaw) * horiz, e[13] + WARMUP.dist * Math.sin(lift), e[14] + Math.cos(yaw) * horiz);
    _head.set(e[12], e[13], e[14]);
    o.lookAt(_head);
    // a ghost while a ball is in play, never hiding it
    const ghost = game && (game.state === 'live' || (game.state === 'toss' && game.server === NEAR) || !this._safe);
    const want = ghost ? WARMUP.ghost : 1;
    if (this._vis !== want) {
      const v = this._vis + (want - this._vis) * (1 - Math.exp(-dt * (ghost ? 12 : 5)));
      this._vis = Math.abs(v - want) < 0.004 ? want : v;
      this.material.opacity = this._vis;
    }
  }

  _paint() {
    this.dirty = false;
    this.paints++;
    const id = this.step;
    const tip = this._tipTime > 0 && this.phase === 'try';
    this._shown.step = id;
    this._shown.phase = this.phase;
    this._shown.tip = tip;
    this._shown.ready = this.readyPhase;
    this._shown.nudge = this.readyNudge;
    if (this.phase === 'success') this.phaseTime = 0; // the tick shows for successS from now
    const g = this.ctx;
    const { w: W, h: H } = WARMUP.canvas;
    const F = WARMUP.font;
    const success = this.phase === 'success';
    const easy = this.lesson === 'easy';
    const align = id === ALIGN_STEP;
    const ready = id === READY_STEP || align; // (no lesson step: no count, no pills)
    const sid = this.passed ? (this.passReason === 'forehands' ? 'backhand-passed' : 'passed') : easy && id === 'serve' ? 'serve-easy' : id;
    const t = success ? successText(sid, this.detail) : align ? alignText() : ready ? readyText(this.readyPhase, { hand: this.readyHand, seated: !!this.seated, nudge: this.readyNudge, motion: this.readyMotion }) : stepText(id, this.ctxText);
    g.clearRect(0, 0, W, H);
    g.textBaseline = 'middle';
    // panel
    g.fillStyle = 'rgba(8, 13, 23, 0.9)';
    roundRect(g, 0, 0, W, H, 28);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = success ? 'rgba(126, 224, 138, 0.7)' : 'rgba(255,255,255,0.14)';
    roundRect(g, 1.5, 1.5, W - 3, H - 3, 27);
    g.stroke();
    const x = 36;
    const maxW = W - 2 * x;
    let bottom = 0; // the lowest text drawn (px)
    // kicker and progress
    const counted = easy ? EASY_STEPS : COUNTED;
    const n = counted.indexOf(id);
    g.textAlign = 'left';
    g.font = `800 ${F.kicker}px ${FONT}`;
    g.fillStyle = ACCENT;
    g.fillText(align ? 'RACKET' : ready ? 'GET READY' : easy ? `LESSON · ${n + 1} OF ${counted.length}` : n >= 0 ? `LESSON · STEP ${n + 1} OF ${counted.length}` : 'LESSON', x, 40);
    for (let k = 0; k < (ready ? 0 : counted.length); k++) {
      const done = this.completed.includes(counted[k]);
      const skipped = this.skipped.includes(counted[k]);
      const cur = counted[k] === id;
      const px = W - 40 - (counted.length - k) * 46 + 6;
      const passed = done && this.passedSteps.includes(counted[k]);
      g.fillStyle = passed ? 'rgba(126, 224, 138, 0.5)' : done ? GOOD : cur ? ACCENT : skipped ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.24)';
      roundRect(g, px, 33, 38, 12, 6);
      g.fill();
    }
    let y;
    if (success) {
      // a tick and the success line big, what it means under it
      const cx = x + 30;
      const cy = 150;
      g.fillStyle = GOOD;
      g.beginPath();
      g.arc(cx, cy, 30, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0b1a0e';
      g.lineWidth = 8;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(cx - 14, cy + 1);
      g.lineTo(cx - 4, cy + 12);
      g.lineTo(cx + 15, cy - 10);
      g.stroke();
      g.font = `800 ${F.key}px ${FONT}`;
      g.fillStyle = GOOD;
      g.fillText(t.title, x + 80, cy, maxW - 80);
      y = cy + 74;
      g.font = `600 ${F.body}px ${FONT}`;
      g.fillStyle = '#e2e9f1';
      for (const l of wrap(g, t.body, maxW, 3)) {
        g.fillText(l, x, y, maxW);
        bottom = y + F.body / 2;
        y += F.body + 8;
      }
    } else {
      // the step's name, then what to do (the key line, big), then the rest
      g.font = `800 ${F.title}px ${FONT}`;
      g.fillStyle = '#b4c0cf';
      g.fillText(t.title, x, 92, maxW);
      // (the ready step's question is long: smaller, up to three lines)
      const keyPx = ready ? F.readyKey : F.key;
      g.font = `800 ${keyPx}px ${FONT}`;
      g.fillStyle = '#ffffff';
      const keys = wrap(g, t.key || '', maxW, ready ? 3 : 2);
      y = 160;
      for (const l of keys) {
        g.fillText(l, x, y, maxW);
        y += keyPx + 6;
      }
      if (ready) {
        // the nudge bar sits just under the key line (canvas px -> the panel's metres)
        const under = y - (keyPx + 6) + keyPx / 2 + 10;
        const keyW = Math.min(maxW, Math.max(...keys.map((l) => g.measureText(l).width)));
        this.nudgeBar.position.set(this._barX, this._panelH / 2 - (under / H) * this._panelH, 0.003);
        this.nudgeBar.scale.set(Math.max(1e-4, (keyW / W) * WARMUP.width), 1, 1);
      }
      y += 62 - (keyPx + 6);
      // body lines that fit above the footer (the end card's first choice)
      const room = t.choices ? (keys.length > 1 ? 1 : 3) : keys.length > 2 ? 1 : keys.length > 1 ? 3 : 4;
      // with a tip, the rest shrinks to its first sentence (read twice already), in the room the tip leaves
      let tipLines = null;
      if (tip) {
        const fhTip = this.forehands > 0 && t.forehandTip;
        g.font = `700 ${F.tip}px ${FONT}`;
        const tipText = easy && this.offerSkip && t.tips ? t.tips[this.tipIndex % t.tips.length] : t.tip; // (round 8: one at a time)
        tipLines = wrap(g, fhTip ? t.forehandTip : `Tip: ${tipText || ''}`, maxW, room);
      }
      g.font = `600 ${F.body}px ${FONT}`;
      g.fillStyle = '#e2e9f1';
      const body = tip ? t.body.split(/(?<=\.)\s/)[0] : t.body;
      // (round 9) with a tip, the rest's first sentence only if it fits whole
      // beside the tip; else the tip alone (a line squeezed to half its width
      // read worse than none: the key line above says what to do)
      let lines = wrap(g, body, maxW, tip ? 99 : room);
      if (tip && lines.length + tipLines.length > room) lines = [];
      for (const l of lines) {
        g.fillText(l, x, y, maxW);
        bottom = y + F.body / 2;
        y += F.body + 8;
      }
      if (tip) {
        g.font = `700 ${F.tip}px ${FONT}`;
        g.fillStyle = TIP;
        for (const l of tipLines) {
          g.fillText(l, x, y, maxW);
          bottom = y + F.body / 2;
          y += F.body + 4;
        }
      }
    }
    this.lastBottom = bottom; // (tests: the text stays above the footer)
    // the action, or the footer
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(3, H - 62, W - 6, 2);
    if (t.choices && !success) {
      // the end card: its ways on in big type (>= 1.2 deg at 1.9 m), the
      // trigger's above the rule, the hold's on the footer under it, where
      // the hold bar fills; B / Y is in the text above
      g.font = `800 ${F.choice}px ${FONT}`;
      g.fillStyle = ACCENT;
      const one = t.choices.length === 1;
      g.fillText(t.choices[0], x, one ? H - 31 : H - 62 - 36, W - 2 * x);
      if (!one) {
        bottom = Math.max(bottom, H - 62 - 36 + F.choice / 2);
        g.fillStyle = '#ffffff';
        g.fillText(t.choices[1], x, H - 31, W - 2 * x);
      }
    } else if (t.action && !success) {
      g.font = `800 ${F.action}px ${FONT}`;
      g.fillStyle = ACCENT;
      g.fillText(t.action, x, H - 31, W - 2 * x - 300);
      g.textAlign = 'right';
      g.font = `600 ${F.footer}px ${FONT}`;
      g.fillStyle = '#9fb0c4';
      g.fillText(id === 'done' ? 'B / Y: menu' : 'Hold A / X: skip', W - x, H - 31, 290);
    } else {
      g.font = `600 ${F.footer}px ${FONT}`;
      g.fillStyle = '#9fb0c4';
      // (round 8) Easy offers the skip once you have missed a few (it works all along); the ready step's confirm lines have none
      let foot = success ? 'Next step coming up…' : 'Hold A / X: skip this step  ·  B / Y: menu';
      if (!success && ready) foot = this.readyPhase === 'hand' ? 'B / Y: menu' : '';
      else if (!success && easy && !this.offerSkip) foot = 'Hold B / Y: menu'; // (round 8 integration: mid-point a short press is ignored)
      else if (!success && easy) {
        g.font = `800 ${F.footer}px ${FONT}`;
        g.fillStyle = ACCENT;
      }
      if (foot) g.fillText(foot, x, H - 31, W - 2 * x);
    }
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.skipMaterial.dispose();
    this.nudgeMaterial.dispose();
    this.skipBar.geometry.dispose();
  }
}

// The head's yaw in the world (rad; facing -z is 0), from its quaternion: no allocation.
function headYaw(head) {
  const q = head.quaternion;
  const fx = -2 * (q.x * q.z + q.w * q.y);
  const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return Math.atan2(fx, -fz);
}

// No upload now: not during play, not during your toss, not with a dead ball
// still flying at you.
function isSafe(game) {
  if (!game) return true;
  if (game.paused) return true;
  if (game.state === 'live') return false;
  if (game.state === 'toss' && game.server === NEAR) return false;
  if (game.ballHeld === null && game.ballInPlay && game.ball && game.ball.state.velocity.z > 0.3) return false;
  return true;
}

function wrap(g, text, maxW, max) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && g.measureText(t).width > maxW && lines.length < max - 1) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
