// The interface's icons, drawn with canvas strokes (no image assets): one
// line weight, round caps and joins, each in a box of +-s around (x, y), so
// every icon reads at the same size and weight on the VR menu, the cards and
// the end screen. drawIcon(g, name, x, y, s, color) draws one; ICON_FOR maps
// the pause menu's item ids to their icon.
const TAU = Math.PI * 2;

function arrowHead(g, x, y, angle, len) {
  g.moveTo(x + Math.cos(angle + 2.5) * len, y + Math.sin(angle + 2.5) * len);
  g.lineTo(x, y);
  g.lineTo(x + Math.cos(angle - 2.5) * len, y + Math.sin(angle - 2.5) * len);
}

function circularArrow(g, s, from, to, ccw = false) {
  g.beginPath();
  g.arc(0, 0, s * 0.72, from, to, ccw);
  const ex = Math.cos(to) * s * 0.72;
  const ey = Math.sin(to) * s * 0.72;
  const tangent = to + (ccw ? -Math.PI / 2 : Math.PI / 2);
  arrowHead(g, ex, ey, tangent, s * 0.42);
  g.stroke();
}

function person(g, s) {
  g.beginPath();
  g.arc(0, -s * 0.38, s * 0.3, 0, TAU);
  g.stroke();
  g.beginPath();
  g.moveTo(-s * 0.72, s * 0.9);
  g.quadraticCurveTo(-s * 0.7, s * 0.06, 0, s * 0.06);
  g.quadraticCurveTo(s * 0.7, s * 0.06, s * 0.72, s * 0.9);
  g.stroke();
}

function ball(g, s) {
  g.beginPath();
  g.arc(0, 0, s * 0.8, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(-s * 1.05, 0, s * 0.72, -0.85, 0.85);
  g.stroke();
  g.beginPath();
  g.arc(s * 1.05, 0, s * 0.72, Math.PI - 0.85, Math.PI + 0.85);
  g.stroke();
}

const ICONS = {
  play(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.5, -s * 0.72);
    g.lineTo(s * 0.72, 0);
    g.lineTo(-s * 0.5, s * 0.72);
    g.closePath();
    g.fill();
  },
  replay(g, s) {
    circularArrow(g, s, -2.4, 2.9);
  },
  turn(g, s) {
    // a turn round you: an arc over the top with an arrow
    circularArrow(g, s, Math.PI * 0.95, Math.PI * 0.05 + TAU, false);
  },
  next(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.75, -s * 0.6);
    g.lineTo(-s * 0.1, 0);
    g.lineTo(-s * 0.75, s * 0.6);
    g.moveTo(-s * 0.05, -s * 0.6);
    g.lineTo(s * 0.6, 0);
    g.lineTo(-s * 0.05, s * 0.6);
    g.moveTo(s * 0.85, -s * 0.62);
    g.lineTo(s * 0.85, s * 0.62);
    g.stroke();
  },
  sparkle(g, s) {
    g.beginPath();
    g.moveTo(0, -s * 0.9);
    g.quadraticCurveTo(s * 0.1, -s * 0.1, s * 0.9, 0);
    g.quadraticCurveTo(s * 0.1, s * 0.1, 0, s * 0.9);
    g.quadraticCurveTo(-s * 0.1, s * 0.1, -s * 0.9, 0);
    g.quadraticCurveTo(-s * 0.1, -s * 0.1, 0, -s * 0.9);
    g.closePath();
    g.fill();
  },
  trophy(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.5, -s * 0.75);
    g.lineTo(s * 0.5, -s * 0.75);
    g.quadraticCurveTo(s * 0.5, s * 0.1, 0, s * 0.2);
    g.quadraticCurveTo(-s * 0.5, s * 0.1, -s * 0.5, -s * 0.75);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.arc(-s * 0.55, -s * 0.42, s * 0.24, Math.PI * 0.5, Math.PI * 1.5);
    g.moveTo(s * 0.55, -s * 0.66);
    g.arc(s * 0.55, -s * 0.42, s * 0.24, -Math.PI * 0.5, Math.PI * 0.5);
    g.moveTo(0, s * 0.22);
    g.lineTo(0, s * 0.6);
    g.moveTo(-s * 0.4, s * 0.78);
    g.lineTo(s * 0.4, s * 0.78);
    g.stroke();
  },
  controller(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.55, -s * 0.5);
    g.lineTo(s * 0.55, -s * 0.5);
    g.quadraticCurveTo(s * 0.95, -s * 0.5, s * 0.95, 0);
    g.lineTo(s * 0.95, s * 0.25);
    g.quadraticCurveTo(s * 0.95, s * 0.62, s * 0.6, s * 0.5);
    g.lineTo(-s * 0.6, s * 0.5);
    g.quadraticCurveTo(-s * 0.95, s * 0.62, -s * 0.95, s * 0.25);
    g.lineTo(-s * 0.95, 0);
    g.quadraticCurveTo(-s * 0.95, -s * 0.5, -s * 0.55, -s * 0.5);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.6, -s * 0.02);
    g.lineTo(-s * 0.22, -s * 0.02);
    g.moveTo(-s * 0.41, -s * 0.22);
    g.lineTo(-s * 0.41, s * 0.18);
    g.stroke();
    g.beginPath();
    g.arc(s * 0.45, -s * 0.02, s * 0.11, 0, TAU);
    g.fill();
  },
  speaker(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.85, -s * 0.28);
    g.lineTo(-s * 0.45, -s * 0.28);
    g.lineTo(-s * 0.02, -s * 0.7);
    g.lineTo(-s * 0.02, s * 0.7);
    g.lineTo(-s * 0.45, s * 0.28);
    g.lineTo(-s * 0.85, s * 0.28);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(s * 0.05, 0, s * 0.42, -0.85, 0.85);
    g.stroke();
    g.beginPath();
    g.arc(s * 0.05, 0, s * 0.78, -0.85, 0.85);
    g.stroke();
  },
  racket(g, s) {
    g.save();
    g.rotate(-0.65);
    g.beginPath();
    g.ellipse(0, -s * 0.32, s * 0.42, s * 0.55, 0, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(0, s * 0.23);
    g.lineTo(0, s * 0.95);
    g.stroke();
    g.restore();
    g.beginPath();
    g.arc(s * 0.62, s * 0.55, s * 0.16, 0, TAU);
    g.fill();
  },
  stopwatch(g, s) {
    g.beginPath();
    g.arc(0, s * 0.12, s * 0.72, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.22, -s * 0.85);
    g.lineTo(s * 0.22, -s * 0.85);
    g.moveTo(0, -s * 0.85);
    g.lineTo(0, -s * 0.6);
    g.moveTo(0, s * 0.12);
    g.lineTo(s * 0.3, -s * 0.2);
    g.stroke();
  },
  flag(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.6, s * 0.9);
    g.lineTo(-s * 0.6, -s * 0.85);
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.6, -s * 0.8);
    g.quadraticCurveTo(-s * 0.1, -s * 1.0, s * 0.2, -s * 0.72);
    g.quadraticCurveTo(s * 0.5, -s * 0.5, s * 0.85, -s * 0.7);
    g.lineTo(s * 0.85, s * 0.05);
    g.quadraticCurveTo(s * 0.5, s * 0.25, s * 0.2, s * 0.03);
    g.quadraticCurveTo(-s * 0.1, -s * 0.2, -s * 0.6, s * 0.0);
    g.closePath();
    g.fill();
  },
  exit(g, s) {
    g.beginPath();
    g.moveTo(s * 0.1, -s * 0.85);
    g.lineTo(-s * 0.75, -s * 0.85);
    g.lineTo(-s * 0.75, s * 0.85);
    g.lineTo(s * 0.1, s * 0.85);
    g.moveTo(-s * 0.25, 0);
    g.lineTo(s * 0.9, 0);
    arrowHead(g, s * 0.9, 0, 0, s * 0.4);
    g.stroke();
  },
  back(g, s) {
    g.beginPath();
    g.moveTo(s * 0.8, 0);
    g.lineTo(-s * 0.75, 0);
    arrowHead(g, -s * 0.75, 0, Math.PI, s * 0.5);
    g.stroke();
  },
  target(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.62, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -s * 0.95);
    g.lineTo(0, -s * 0.35);
    g.moveTo(0, s * 0.35);
    g.lineTo(0, s * 0.95);
    g.moveTo(-s * 0.95, 0);
    g.lineTo(-s * 0.35, 0);
    g.moveTo(s * 0.35, 0);
    g.lineTo(s * 0.95, 0);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, s * 0.13, 0, TAU);
    g.fill();
  },
  ball,
  person,
  court(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.55, -s * 0.8);
    g.lineTo(s * 0.55, -s * 0.8);
    g.lineTo(s * 0.92, s * 0.8);
    g.lineTo(-s * 0.92, s * 0.8);
    g.closePath();
    g.moveTo(-s * 0.74, 0);
    g.lineTo(s * 0.74, 0);
    g.moveTo(0, -s * 0.4);
    g.lineTo(0, s * 0.4);
    g.stroke();
  },
  list(g, s) {
    g.beginPath();
    for (const y of [-0.6, 0, 0.6]) {
      g.moveTo(-s * 0.35, s * y);
      g.lineTo(s * 0.85, s * y);
    }
    g.stroke();
    for (const y of [-0.6, 0, 0.6]) {
      g.beginPath();
      g.arc(-s * 0.75, s * y, s * 0.13, 0, TAU);
      g.fill();
    }
  },
  toss(g, s) {
    g.beginPath();
    g.arc(0, s * 0.45, s * 0.42, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -s * 0.15);
    g.lineTo(0, -s * 0.95);
    arrowHead(g, 0, -s * 0.95, -Math.PI / 2, s * 0.4);
    g.stroke();
  },
  hand(g, s) {
    // an open palm: four fingers and a thumb
    g.beginPath();
    g.moveTo(-s * 0.45, s * 0.9);
    g.lineTo(-s * 0.45, -s * 0.35);
    g.moveTo(-s * 0.15, s * 0.1);
    g.lineTo(-s * 0.15, -s * 0.85);
    g.moveTo(s * 0.15, s * 0.1);
    g.lineTo(s * 0.15, -s * 0.9);
    g.moveTo(s * 0.45, s * 0.15);
    g.lineTo(s * 0.45, -s * 0.65);
    g.moveTo(-s * 0.45, s * 0.25);
    g.lineTo(-s * 0.85, -s * 0.15);
    g.moveTo(-s * 0.45, s * 0.9);
    g.quadraticCurveTo(s * 0.45, s * 1.0, s * 0.45, s * 0.15);
    g.stroke();
  },
  compass(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.85, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -s * 0.6);
    g.lineTo(s * 0.24, 0);
    g.lineTo(0, s * 0.6);
    g.lineTo(-s * 0.24, 0);
    g.closePath();
    g.fill();
  },
  gauge(g, s) {
    g.beginPath();
    g.arc(0, s * 0.3, s * 0.85, Math.PI, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(0, s * 0.3);
    g.lineTo(s * 0.5, -s * 0.25);
    g.stroke();
    g.beginPath();
    g.arc(0, s * 0.3, s * 0.14, 0, TAU);
    g.fill();
  },
  chair(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.5, -s * 0.9);
    g.lineTo(-s * 0.5, s * 0.9);
    g.moveTo(-s * 0.5, s * 0.1);
    g.lineTo(s * 0.55, s * 0.1);
    g.lineTo(s * 0.55, s * 0.9);
    g.stroke();
  },
  eye(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.95, 0);
    g.quadraticCurveTo(0, -s * 0.85, s * 0.95, 0);
    g.quadraticCurveTo(0, s * 0.85, -s * 0.95, 0);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.arc(0, 0, s * 0.27, 0, TAU);
    g.fill();
  },
  mic(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.25, -s * 0.6);
    g.arc(0, -s * 0.6, s * 0.25, Math.PI, TAU);
    g.lineTo(s * 0.25, s * 0.05);
    g.arc(0, s * 0.05, s * 0.25, 0, Math.PI);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(0, s * 0.0, s * 0.55, 0.15, Math.PI - 0.15);
    g.moveTo(0, s * 0.55);
    g.lineTo(0, s * 0.9);
    g.stroke();
  },
  tone(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.8, 0, TAU);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, s * 0.8, -Math.PI / 2, Math.PI / 2);
    g.closePath();
    g.fill();
  },
  display(g, s) {
    g.beginPath();
    g.rect(-s * 0.9, -s * 0.7, s * 1.8, s * 1.15);
    g.moveTo(-s * 0.4, s * 0.88);
    g.lineTo(s * 0.4, s * 0.88);
    g.stroke();
  },
  tilt(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.8, s * 0.75);
    g.lineTo(s * 0.9, s * 0.75);
    g.moveTo(-s * 0.8, s * 0.75);
    g.lineTo(s * 0.35, -s * 0.85);
    g.stroke();
    g.beginPath();
    g.arc(-s * 0.8, s * 0.75, s * 0.85, -0.95, 0);
    g.stroke();
  },
  slide(g, s) {
    g.beginPath();
    g.moveTo(0, -s * 0.95);
    g.lineTo(0, s * 0.95);
    arrowHead(g, 0, -s * 0.95, -Math.PI / 2, s * 0.45);
    arrowHead(g, 0, s * 0.95, Math.PI / 2, s * 0.45);
    g.stroke();
  },
  bolt(g, s) {
    g.beginPath();
    g.moveTo(s * 0.2, -s * 0.95);
    g.lineTo(-s * 0.55, s * 0.12);
    g.lineTo(-s * 0.02, s * 0.12);
    g.lineTo(-s * 0.2, s * 0.95);
    g.lineTo(s * 0.55, -s * 0.12);
    g.lineTo(s * 0.02, -s * 0.12);
    g.closePath();
    g.fill();
  },
  check(g, s) {
    g.beginPath();
    g.moveTo(-s * 0.7, s * 0.05);
    g.lineTo(-s * 0.2, s * 0.55);
    g.lineTo(s * 0.75, -s * 0.5);
    g.stroke();
  },
  // (third audit) the sound mix: three faders; its crowd: three heads
  sliders(g, s) {
    for (const [x, y] of [[-0.62, 0.3], [0, -0.35], [0.62, 0.1]]) {
      g.beginPath();
      g.moveTo(s * x, -s * 0.85);
      g.lineTo(s * x, s * 0.85);
      g.stroke();
      g.beginPath();
      g.arc(s * x, s * y, s * 0.24, 0, TAU);
      g.fill();
    }
  },
  crowd(g, s) {
    for (const [x, y, r] of [[-0.58, -0.1, 0.22], [0.58, -0.1, 0.22], [0, -0.42, 0.27]]) {
      g.beginPath();
      g.arc(s * x, s * y, s * r, 0, TAU);
      g.fill();
    }
    g.beginPath();
    g.moveTo(-s * 0.95, s * 0.75);
    g.quadraticCurveTo(-s * 0.9, s * 0.25, -s * 0.55, s * 0.25);
    g.moveTo(s * 0.95, s * 0.75);
    g.quadraticCurveTo(s * 0.9, s * 0.25, s * 0.55, s * 0.25);
    g.moveTo(-s * 0.48, s * 0.85);
    g.quadraticCurveTo(-s * 0.44, s * 0.05, 0, s * 0.05);
    g.quadraticCurveTo(s * 0.44, s * 0.05, s * 0.48, s * 0.85);
    g.stroke();
  },
  // breath: three lines of air
  breath(g, s) {
    g.beginPath();
    for (const [y, w] of [[-0.5, 0.5], [0, 0.85], [0.5, 0.35]]) {
      g.moveTo(-s * 0.85, s * y);
      g.lineTo(s * w * 0.6, s * y);
      g.quadraticCurveTo(s * w, s * y, s * w, s * (y - 0.22));
    }
    g.stroke();
  },
  dot(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.22, 0, TAU);
    g.fill();
  },
  // round 7: the time of day (a crescent moon)
  moon(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.82, 0.35 * Math.PI, 1.65 * Math.PI);
    g.arc(s * 0.38, -s * 0.12, s * 0.62, 1.55 * Math.PI, 0.45 * Math.PI, true);
    g.closePath();
    g.fill();
  },
};
export const ICON_NAMES = Object.freeze(Object.keys(ICONS));

// The pause menu's rows (src/ui/pauseMenu.js ids) and their icons.
export const ICON_FOR = Object.freeze({
  resume: 'play',
  playAgain: 'replay',
  nextOpponent: 'next',
  assist: 'sparkle',
  'page:game': 'trophy',
  'page:comfort': 'controller',
  'page:av': 'speaker',
  'page:racket': 'racket',
  warmup: 'stopwatch',
  endWarmup: 'flag',
  'page:help': 'list',
  'page:report': 'gauge',
  exit: 'exit',
  back: 'back',
  restart: 'replay',
  align: 'target',
  alignCancel: 'back',
  resetRacket: 'replay',
  mode: 'ball',
  difficulty: 'person',
  surface: 'court',
  matchLength: 'stopwatch',
  tossAssist: 'toss',
  serveHelp: 'toss',
  hand: 'hand',
  turn: 'turn',
  turnStick: 'turn',
  moveDir: 'compass',
  moveSpeed: 'gauge',
  stance: 'chair',
  recover: 'target',
  vignette: 'eye',
  backhand: 'racket',
  'page:body': 'person',
  measure: 'tilt',
  measureCancel: 'back',
  sidestep: 'compass',
  splitCue: 'bolt',
  volume: 'speaker',
  voice: 'mic',
  'page:mix': 'sliders',
  sfxVolume: 'racket',
  crowdVolume: 'crowd',
  voiceVolume: 'mic',
  effort: 'breath',
  handTone: 'tone',
  graphics: 'display',
  time: 'moon', // round 7: the time of day (Sound & display)
  gripRollDeg: 'turn',
  gripPitchDeg: 'tilt',
  gripOffsetMm: 'slide',
  swingScale: 'bolt',
  // round 6: the coach (Help) and the ball machine's rows (the Match page in a drill)
  coach: 'sparkle',
  resetCoach: 'replay',
  drillPattern: 'target',
  drillSpeed: 'gauge',
});

// Draw icon `name` centred on (x, y), +-s, in `color` (strokes s * 0.2 wide).
export function drawIcon(g, name, x, y, s, color) {
  const f = ICONS[name] || ICONS.dot;
  g.save();
  g.translate(x, y);
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = Math.max(2, s * 0.2);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  f(g, s);
  g.restore();
}
