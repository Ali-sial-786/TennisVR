// The umpire's recorded calls (9 of 10 pass): most headsets' browsers have no speech voice, so the calls were
// chimes there. One Opus file (umpire.ogg, made with this table by tools/umpire-voice.py) holds them all: whole
// calls where there are few of them ("Fifteen love", "Game, Pemberton"), joined ones for the rest ("Game,
// Pemberton" "Pemberton leads" "two games to one"). audio.js loads it once you have started and plays the parts of a
// call one after the other. Pure.
//
//   clipsFor(text) -> ids of CLIPS for an umpire's call in the game's words (score.callText, scoreCall.umpireCall),
//     or null when a part of it is not recorded (then the browser's voice, or the chime, says the call).
//     An opponent the file has no name for is "opponent"; what a call only adds (", first set", "match point both
//     ways") is left out.

// Each call in the file: [start, length] in s. Written by tools/umpire-voice.py.
// <clips>
export const CLIPS = Object.freeze({
  p01: [0.080, 1.340], // love fifteen
  p10: [1.500, 1.275], // fifteen love
  p13: [2.855, 1.320], // fifteen forty
  p22: [4.255, 1.070], // thirty all
  p31: [5.405, 1.394], // forty fifteen
  deciding: [6.879, 1.412], // deciding point
  setYou: [8.371, 1.615], // game and set to you
  let2: [10.065, 1.538], // let second service
  n_pemberton: [11.684, 1.087], // pemberton
  set_pemberton: [12.851, 1.913], // game and set pemberton
  n_adeyemi: [14.844, 0.991], // adeyemi
  set_adeyemi: [15.915, 1.914], // game and set adeyemi
  n_moretti: [17.909, 0.941], // moretti
  set_moretti: [18.929, 1.762], // game and set moretti
  n_sandoval: [20.771, 1.005], // sandoval
  set_sandoval: [21.857, 1.945], // game and set sandoval
  g1_0: [23.881, 1.451], // one game to love
  g2_1: [25.412, 1.635], // two games to one
  g3_1: [27.128, 1.623], // three games to one
  g4_0: [28.831, 1.604], // four games to love
  g4_3: [30.515, 1.544], // four games to three
  g5_1: [32.139, 1.493], // five games to one
  g5_4: [33.712, 1.568], // five games to four
  g6_1: [35.360, 1.498], // six games to one
  g6_4: [36.938, 1.544], // six games to four
  g7_5: [38.562, 1.645], // seven games to five
  t1_1: [40.287, 1.405], // one point all
  t2_2: [41.772, 1.248], // two points all
  t3_2: [43.100, 1.178], // three two
  t4_1: [44.358, 1.136], // four one
  t4_4: [45.574, 1.330], // four points all
  t5_2: [46.984, 1.149], // five two
  t5_5: [48.213, 1.179], // five all
  t6_2: [49.472, 1.097], // six two
  t6_5: [50.650, 1.199], // six five
  t7_7: [51.928, 1.101], // seven all
  t9_8: [53.110, 1.230], // nine eight
  t10_10: [54.419, 1.070], // ten all
  t12_11: [55.569, 1.347], // twelve eleven
  p02: [56.996, 1.166], // love thirty
  p11: [58.242, 1.237], // fifteen all
  p20: [59.559, 1.162], // thirty love
  p23: [60.801, 1.254], // thirty forty
  p32: [62.136, 1.269], // forty thirty
  advYou: [63.485, 1.219], // your advantage
  matchYou: [64.783, 1.936], // game set and match to you
  youLead: [66.799, 0.940], // you lead
  adv_pemberton: [67.820, 1.797], // advantage pemberton
  match_pemberton: [69.697, 2.200], // game set and match pemberton
  adv_adeyemi: [71.977, 1.856], // advantage adeyemi
  match_adeyemi: [73.913, 2.327], // game set and match adeyemi
  adv_moretti: [76.320, 1.686], // advantage moretti
  match_moretti: [78.086, 2.063], // game set and match moretti
  adv_sandoval: [80.229, 1.857], // advantage sandoval
  match_sandoval: [82.166, 2.348], // game set and match sandoval
  g1_1: [84.594, 1.330], // one game all
  g2_2: [86.004, 1.198], // two games all
  g3_2: [87.281, 1.531], // three games to two
  g4_1: [88.892, 1.569], // four games to one
  g4_4: [90.541, 1.330], // four games all
  g5_2: [91.951, 1.718], // five games to two
  g5_5: [93.750, 1.457], // five games all
  g6_2: [95.287, 1.545], // six games to two
  g6_5: [96.912, 1.595], // six games to five
  g7_6: [98.587, 1.638], // seven games to six
  t2_0: [100.305, 1.225], // two zero
  t3_0: [101.610, 1.325], // three zero
  t3_3: [103.015, 1.355], // three points all
  t4_2: [104.449, 1.152], // four two
  t5_0: [105.681, 1.273], // five zero
  t5_3: [107.034, 1.179], // five three
  t6_0: [108.293, 1.299], // six zero
  t6_3: [109.672, 1.196], // six three
  t6_6: [110.948, 1.040], // six all
  t8_7: [112.068, 1.190], // eight seven
  t9_9: [113.338, 1.020], // nine all
  t11_10: [114.438, 1.315], // eleven ten
  t12_12: [115.833, 1.369], // twelve points all
  p03: [117.282, 1.141], // love forty
  p12: [118.503, 1.344], // fifteen thirty
  p21: [119.928, 1.373], // thirty fifteen
  p30: [121.381, 1.204], // forty love
  deuce: [122.665, 0.795], // deuce
  gameYou: [123.540, 1.167], // game to you
  let1: [124.786, 1.537], // let first service
  toYou: [126.403, 0.934], // to you
  game_pemberton: [127.417, 1.414], // game pemberton
  lead_pemberton: [128.911, 1.256], // pemberton leads
  game_adeyemi: [130.247, 1.544], // game adeyemi
  lead_adeyemi: [131.870, 1.354], // adeyemi leads
  game_moretti: [133.304, 1.314], // game moretti
  lead_moretti: [134.698, 1.142], // moretti leads
  game_sandoval: [135.920, 1.522], // game sandoval
  lead_sandoval: [137.522, 1.411], // sandoval leads
  g2_0: [139.013, 1.527], // two games to love
  g3_0: [140.621, 1.597], // three games to love
  g3_3: [142.297, 1.305], // three games all
  g4_2: [143.682, 1.694], // four games to two
  g5_0: [145.456, 1.594], // five games to love
  g5_3: [147.129, 1.568], // five games to three
  g6_0: [148.778, 1.548], // six games to love
  g6_3: [150.405, 1.569], // six games to three
  g6_6: [152.054, 1.301], // six games all
  t1_0: [153.435, 1.256], // one zero
  t2_1: [154.771, 1.164], // two one
  t3_1: [156.015, 1.143], // three one
  t4_0: [157.238, 1.310], // four zero
  t4_3: [158.628, 1.148], // four three
  t5_1: [159.856, 1.179], // five one
  t5_4: [161.115, 1.195], // five four
  t6_1: [162.390, 1.305], // six one
  t6_4: [163.776, 1.174], // six four
  t7_6: [165.030, 1.239], // seven six
  t8_8: [166.349, 1.092], // eight all
  t10_9: [167.521, 1.195], // ten nine
  t11_11: [168.796, 1.195], // eleven all
  n_opponent: [170.071, 1.014], // opponent
  adv_opponent: [171.165, 1.737], // advantage opponent
  game_opponent: [172.982, 1.415], // game opponent
  set_opponent: [174.477, 1.914], // game and set opponent
  match_opponent: [176.471, 2.199], // game set and match opponent
  lead_opponent: [178.750, 1.258], // opponent leads
  let: [180.088, 0.691], // let
});
// </clips>

const POINT = Object.freeze({ love: 0, fifteen: 1, thirty: 2, forty: 3 });
const NUMBER = Object.freeze({ love: 0, zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 });
const NAMES = Object.freeze(['pemberton', 'adeyemi', 'moretti', 'sandoval']);
const nameOf = (s) => (NAMES.includes(s) ? s : 'opponent');
const games = (hi, lo) => `g${NUMBER[hi]}_${NUMBER[lo]}`;

// One part of a call (lower case, no stop at its end) -> ids, [] (nothing to say), or null (not recorded).
function part(s) {
  let m;
  if (s === '' || /^(first|second|third|fourth|fifth|set \d+) set$/.test(s) || /^(match|set) point both ways$/.test(s)) return [];
  if (s === 'deuce') return ['deuce'];
  if (s === 'let') return ['let'];
  if (s === 'deciding point') return ['deciding'];
  if (s === 'your advantage') return ['advYou'];
  if (s === 'you lead') return ['youLead'];
  if ((m = /^let first service$/.exec(s))) return ['let1'];
  if (s === 'let second service') return ['let2'];
  if ((m = /^(game set and match|game and set|game) to you$/.exec(s))) return [m[1] === 'game' ? 'gameYou' : m[1] === 'game and set' ? 'setYou' : 'matchYou'];
  if ((m = /^(game set and match|game and set|game|advantage) ([^ ]+)$/.exec(s))) return [`${m[1] === 'advantage' ? 'adv' : m[1] === 'game' ? 'game' : m[1] === 'game and set' ? 'set' : 'match'}_${nameOf(m[2])}`];
  if ((m = /^(?:(.+) leads |(you) lead )?(\w+) games? (?:to (\w+)|(all))$/.exec(s))) return [...(m[1] ? [`lead_${nameOf(m[1])}`] : m[2] ? ['youLead'] : []), m[5] ? games(m[3], m[3]) : games(m[3], m[4])];
  if ((m = /^(\w+) all$/.exec(s))) return m[1] in POINT && POINT[m[1]] > 0 ? [`p${POINT[m[1]]}${POINT[m[1]]}`] : [`t${NUMBER[m[1]]}_${NUMBER[m[1]]}`];
  if ((m = /^(\w+) (\w+)$/.exec(s))) {
    if (m[1] in POINT && m[2] in POINT) return [`p${POINT[m[1]]}${POINT[m[2]]}`];
    if (m[1] in NUMBER && m[2] in NUMBER) return [`t${NUMBER[m[1]]}_${NUMBER[m[2]]}`];
  }
  if ((m = /^(\w+) (\w+) to you$/.exec(s)) && m[1] in NUMBER && m[2] in NUMBER) return [`t${NUMBER[m[1]]}_${NUMBER[m[2]]}`, 'toYou'];
  return null;
}

export function clipsFor(text) {
  const t = String(text || '')
    .toLowerCase()
    .replace(/[–—-]/g, ' ')
    .replace(/game, set,? and match/, 'game set and match')
    .replace(/\blet\. (first|second)/, 'let $1')
    .replace(/(game set and match|game and set|\bgame|advantage), /, '$1 ')
    .trim();
  const out = [];
  let tie = false; // (after a tiebreak's score its leader's name)
  for (const s of t.split(/[.,!]\s*/)) {
    const ids = tie && s && !/ /.test(s) ? [`n_${nameOf(s)}`] : part(s.trim());
    if (!ids) return null;
    for (const id of ids) if (!(id in CLIPS)) return null;
    out.push(...ids);
    tie = ids.length === 1 && /^t\d+_\d+$/.test(ids[0]);
  }
  return out.length ? out : null;
}

// A call's length as played: its parts, GAP s apart.
export const CLIP_GAP = 0.06;
export const clipsSeconds = (ids) => ids.reduce((s, id) => s + CLIPS[id][1] + CLIP_GAP, 0);
