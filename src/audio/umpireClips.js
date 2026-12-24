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
  p01: [0.080, 1.199], // love fifteen
  p10: [1.359, 1.094], // fifteen love
  p13: [2.533, 1.377], // fifteen forty
  p22: [3.990, 1.118], // thirty all
  p31: [5.188, 1.472], // forty fifteen
  deciding: [6.741, 1.391], // deciding point
  setYou: [8.212, 1.735], // game and set to you
  let2: [10.027, 2.029], // let second service
  n_pemberton: [12.136, 1.001], // pemberton
  set_pemberton: [13.217, 2.071], // game and set pemberton
  n_adeyemi: [15.368, 1.036], // adeyemi
  set_adeyemi: [16.484, 1.749], // game and set adeyemi
  n_moretti: [18.313, 0.807], // moretti
  set_moretti: [19.200, 2.029], // game and set moretti
  n_sandoval: [21.309, 1.254], // sandoval
  set_sandoval: [22.643, 2.171], // game and set sandoval
  g1_0: [24.894, 1.184], // one game to love
  g2_1: [26.158, 1.083], // two games to one
  g3_1: [27.320, 1.179], // three games to one
  g4_0: [28.579, 1.520], // four games to love
  g4_3: [30.179, 1.570], // four games to three
  g5_1: [31.829, 1.504], // five games to one
  g5_4: [33.413, 1.684], // five games to four
  g6_1: [35.177, 1.398], // six games to one
  g6_4: [36.655, 1.689], // six games to four
  g7_5: [38.425, 1.681], // seven games to five
  t1_1: [40.186, 1.558], // one point all
  t2_2: [41.824, 1.142], // two points all
  t3_2: [43.046, 0.954], // three two
  t4_1: [44.080, 1.103], // four one
  t4_4: [45.262, 1.585], // four points all
  t5_2: [46.927, 1.119], // five two
  t5_5: [48.127, 0.972], // five all
  t6_2: [49.179, 1.624], // six two
  t6_5: [50.883, 1.463], // six five
  t7_7: [52.426, 1.031], // seven all
  t9_8: [53.537, 1.073], // nine eight
  t10_10: [54.689, 0.804], // ten all
  t12_11: [55.573, 1.325], // twelve eleven
  p02: [56.978, 1.150], // love thirty
  p11: [58.208, 1.095], // fifteen all
  p20: [59.383, 1.059], // thirty love
  p23: [60.522, 1.235], // thirty forty
  p32: [61.837, 1.237], // forty thirty
  advYou: [63.154, 1.291], // your advantage
  matchYou: [64.525, 2.812], // game set and match to you
  youLead: [67.417, 0.974], // you lead
  adv_pemberton: [68.470, 1.913], // advantage pemberton
  match_pemberton: [70.463, 3.431], // game set and match pemberton
  adv_adeyemi: [73.974, 1.725], // advantage adeyemi
  match_adeyemi: [75.779, 2.701], // game set and match adeyemi
  adv_moretti: [78.560, 1.937], // advantage moretti
  match_moretti: [80.577, 2.982], // game set and match moretti
  adv_sandoval: [83.639, 2.070], // advantage sandoval
  match_sandoval: [85.789, 3.185], // game set and match sandoval
  g1_1: [89.054, 1.524], // one game all
  g2_2: [90.659, 1.097], // two games all
  g3_2: [91.836, 1.542], // three games to two
  g4_1: [93.458, 1.464], // four games to one
  g4_4: [95.002, 1.263], // four games all
  g5_2: [96.345, 1.576], // five games to two
  g5_5: [98.001, 1.413], // five games all
  g6_2: [99.494, 1.574], // six games to two
  g6_5: [101.149, 1.671], // six games to five
  g7_6: [102.900, 2.253], // seven games to six
  t2_0: [105.233, 1.181], // two love
  t3_0: [106.494, 0.932], // three love
  t3_3: [107.506, 1.276], // three points all
  t4_2: [108.862, 1.268], // four two
  t5_0: [110.210, 1.130], // five love
  t5_3: [111.420, 1.091], // five three
  t6_0: [112.591, 1.610], // six love
  t6_3: [114.281, 1.316], // six three
  t6_6: [115.677, 0.897], // six all
  t8_7: [116.654, 1.134], // eight seven
  t9_9: [117.869, 0.823], // nine all
  t11_10: [118.772, 1.159], // eleven ten
  t12_12: [120.010, 1.512], // twelve points all
  p03: [121.602, 1.202], // love forty
  p12: [122.885, 1.289], // fifteen thirty
  p21: [124.254, 1.421], // thirty fifteen
  p30: [125.754, 1.081], // forty love
  deuce: [126.916, 0.856], // deuce
  gameYou: [127.852, 0.845], // game to you
  let1: [128.777, 1.909], // let first service
  toYou: [130.766, 0.536], // to you
  game_pemberton: [131.382, 1.362], // game pemberton
  lead_pemberton: [132.824, 1.534], // pemberton leads
  game_adeyemi: [134.438, 1.219], // game adeyemi
  lead_adeyemi: [135.737, 1.644], // adeyemi leads
  game_moretti: [137.461, 1.307], // game moretti
  lead_moretti: [138.848, 1.483], // moretti leads
  game_sandoval: [140.411, 1.698], // game sandoval
  lead_sandoval: [142.188, 1.563], // sandoval leads
  g2_0: [143.832, 1.271], // two games to love
  g3_0: [145.183, 1.409], // three games to love
  g3_3: [146.672, 1.225], // three games all
  g4_2: [147.977, 1.528], // four games to two
  g5_0: [149.585, 1.599], // five games to love
  g5_3: [151.264, 1.613], // five games to three
  g6_0: [152.957, 1.943], // six games to love
  g6_3: [154.980, 1.615], // six games to three
  g6_6: [156.675, 1.309], // six games all
  t1_0: [158.064, 1.052], // one love
  t2_1: [159.197, 0.869], // two one
  t3_1: [160.145, 0.644], // three one
  t4_0: [160.869, 1.390], // four love
  t4_3: [162.340, 1.138], // four three
  t5_1: [163.557, 0.838], // five one
  t5_4: [164.476, 1.303], // five four
  t6_1: [165.859, 1.424], // six one
  t6_4: [167.363, 1.488], // six four
  t7_6: [168.931, 1.262], // seven six
  t8_8: [170.273, 0.778], // eight all
  t10_9: [171.131, 0.975], // ten nine
  t11_11: [172.186, 0.893], // eleven all
  n_opponent: [173.160, 0.888], // opponent
  adv_opponent: [174.128, 1.764], // advantage opponent
  game_opponent: [175.971, 1.254], // game opponent
  set_opponent: [177.305, 1.763], // game and set opponent
  match_opponent: [179.148, 2.703], // game set and match opponent
  lead_opponent: [181.932, 1.114], // opponent leads
});
// </clips>

const POINT = Object.freeze({ love: 0, fifteen: 1, thirty: 2, forty: 3 });
const NUMBER = Object.freeze({ love: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 });
const NAMES = Object.freeze(['pemberton', 'adeyemi', 'moretti', 'sandoval']);
const nameOf = (s) => (NAMES.includes(s) ? s : 'opponent');
const games = (hi, lo) => `g${NUMBER[hi]}_${NUMBER[lo]}`;

// One part of a call (lower case, no stop at its end) -> ids, [] (nothing to say), or null (not recorded).
function part(s) {
  let m;
  if (s === '' || /^(first|second|third|fourth|fifth|set \d+) set$/.test(s) || /^(match|set) point both ways$/.test(s)) return [];
  if (s === 'deuce') return ['deuce'];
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
