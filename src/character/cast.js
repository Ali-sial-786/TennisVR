// Who the players are (venue pass 5): every named opponent and tournament
// entrant is the same person each time you meet them. One row per surname:
// build, skin, hair, headwear, kit, shoes, racket and wristbands, as colours
// and shapes of the one body mesh (bodyMesh.js, headMesh.js: same program,
// same draws). A body is built when the opponent changes, behind the fade or
// at load (main.js syncOpponent), never in play.
//
// Shirts are all lighter than any windscreen in any light (test/polishVenue:
// at least 25 L* over the wall behind them), and none is the ball's yellow.
// Pure data, no DOM, no three.

const SKIN = [0xf0c7a4, 0xe0b08a, 0xc68a62, 0xa66c44, 0x8a5535, 0x6b432b];
const HAIR = { black: 0x17120f, dark: 0x2b1d14, brown: 0x5a3a22, auburn: 0x843f20, sandy: 0x9b7445, blond: 0xcaa468, grey: 0x918d88, white: 0xe2dccb };
// shirt, shorts or skirt, then what differs from the usual: cap or headband,
// wristbands, trim
const KITS = {
  coral: { shirt: 0xe4553f, shorts: 0x23262e, cap: 0xf4f1ea },
  white: { shirt: 0xeceeea, shorts: 0xc23a34, cap: 0xc23a34, wristband: 0xc23a34, trim: 0xc23a34, logo: 0xc23a34, shoeAccent: 0xc23a34, sockStripe: 0xc23a34, shortsStripe: 0xf2f2ee },
  sky: { shirt: 0x7cc0ea, shorts: 0xf2f2ee, cap: 0xf4f4f0, wristband: 0xf4f4f0 },
  orange: { shirt: 0xf0813a, shorts: 0x2a2d36, cap: 0x2a2d36, wristband: 0x2a2d36 },
  pink: { shirt: 0xee6fa6, shorts: 0xf4f4f2, cap: 0xf4f4f2, wristband: 0xf4f4f2 },
  teal: { shirt: 0x2bb8b0, shorts: 0x20242c, cap: 0x2bb8b0, wristband: 0xf2f2ee },
  lavender: { shirt: 0xa98ee6, shorts: 0xf2f2ee, cap: 0xa98ee6 },
  mint: { shirt: 0xa5e3c4, shorts: 0x2a2d36, cap: 0x2a2d36, wristband: 0x2a2d36, trim: 0x2a6a58 },
  crimson: { shirt: 0xd4344e, shorts: 0xf2f2ee, cap: 0xf4f4f0, wristband: 0xf4f4f0 },
  grey: { shirt: 0xc4cad2, shorts: 0x2b2f3a, cap: 0xd4344e, wristband: 0xd4344e, trim: 0xd4344e, shoeAccent: 0xd4344e, sockStripe: 0xd4344e },
  peach: { shirt: 0xf7b48c, shorts: 0x5b2f4a, cap: 0x5b2f4a, wristband: 0x5b2f4a, trim: 0x5b2f4a },
  magenta: { shirt: 0xc84aa8, shorts: 0x23262e, cap: 0xf4f4f0, wristband: 0x23262e },
};
const SHOES = { white: 0xf4f4f2, black: 0x26282e, kit: null, volt: 0xff8a4a, blue: 0x3f7fd0 };
const FRAMES = { black: 0x202227, red: 0xb52a2a, blue: 0x2a62b8, white: 0xdcdcd6, green: 0x2f8a5a, orange: 0xd8692a, violet: 0x6a4ab0 };

// surname: m / w, height (x the rig's 1.85 m), skin, hair, cut, headwear,
// beard, kit, shoes, frame, and for a woman what she plays in
// prettier-ignore
const ROWS = {
  // the exhibition's two and the four levels' own
  Okafor:      ['m', 1.03, 5, 'black', 'buzz', 'cap', 0.2, 'coral', 'white', 'black'],
  Halvorsen:   ['m', 1.04, 0, 'blond', 'curly', 'headband', 0, 'sky', 'white', 'black'],
  Pemberton:   ['m', 0.97, 0, 'auburn', 'crop', 'visor', 0, 'sky', 'blue', 'white'],
  Adeyemi:     ['w', 0.97, 4, 'black', 'ponytail', 'visor', 0, 'pink', 'white', 'violet', 'skirt'],
  Moretti:     ['m', 1.0, 2, 'dark', 'quiff', 'none', 0.65, 'white', 'white', 'red'],
  Sandoval:    ['m', 1.05, 3, 'black', 'curly', 'headband', 0.45, 'orange', 'black', 'orange'],
  // the tournaments' field
  Lindqvist:   ['w', 0.98, 0, 'blond', 'ponytail', 'cap', 0, 'crimson', 'white', 'white', 'skirt'],
  Brennan:     ['m', 1.01, 0, 'auburn', 'quiff', 'none', 0.6, 'mint', 'black', 'green'],
  Takeda:      ['m', 0.96, 1, 'black', 'crop', 'cap', 0, 'crimson', 'volt', 'white'],
  Varga:       ['w', 0.96, 1, 'brown', 'bun', 'headband', 0, 'teal', 'white', 'black', 'shorts'],
  Castellan:   ['m', 1.02, 2, 'dark', 'curly', 'none', 0.3, 'peach', 'white', 'black'],
  Ashworth:    ['m', 1.04, 0, 'sandy', 'crop', 'visor', 0.1, 'magenta', 'white', 'blue'],
  Delacroix:   ['w', 0.97, 3, 'dark', 'bun', 'visor', 0, 'white', 'white', 'red', 'skirt'],
  Fairbank:    ['m', 0.99, 5, 'black', 'buzz', 'headband', 0.5, 'grey', 'white', 'red'],
  Marchetti:   ['w', 0.95, 2, 'dark', 'ponytail', 'none', 0, 'orange', 'white', 'orange', 'dress'],
  Oyelaran:    ['m', 1.05, 5, 'black', 'curly', 'none', 0.1, 'lavender', 'white', 'violet'],
  Petrakis:    ['m', 0.98, 2, 'black', 'quiff', 'headband', 0.7, 'teal', 'black', 'black'],
  Quiroga:     ['w', 0.96, 3, 'black', 'ponytail', 'visor', 0, 'mint', 'volt', 'green', 'shorts'],
  Sorensen:    ['m', 1.05, 0, 'white', 'crop', 'cap', 0, 'white', 'blue', 'red'],
  Ueda:        ['w', 0.95, 1, 'black', 'bun', 'cap', 0, 'lavender', 'white', 'violet', 'skirt'],
  Valcourt:    ['m', 1.0, 1, 'brown', 'quiff', 'none', 0, 'coral', 'white', 'white'],
  Whitlock:    ['w', 0.98, 0, 'auburn', 'ponytail', 'visor', 0, 'teal', 'white', 'white', 'dress'],
  Yilmaz:      ['m', 1.01, 2, 'dark', 'crop', 'none', 0.8, 'crimson', 'black', 'black'],
  Zeller:      ['m', 1.03, 1, 'grey', 'buzz', 'none', 0.3, 'orange', 'white', 'blue'],
  Abernathy:   ['w', 0.97, 1, 'sandy', 'ponytail', 'headband', 0, 'magenta', 'white', 'black', 'skirt'],
  Bergstrom:   ['m', 1.04, 0, 'sandy', 'quiff', 'headband', 0.35, 'coral', 'blue', 'white'],
  Chandra:     ['m', 0.97, 4, 'black', 'quiff', 'none', 0.3, 'sky', 'white', 'orange'],
  Dunmore:     ['m', 1.02, 4, 'black', 'buzz', 'visor', 0.4, 'white', 'white', 'black'],
  Esposito:    ['w', 0.96, 2, 'brown', 'bun', 'none', 0, 'crimson', 'white', 'black', 'dress'],
  Ferraro:     ['m', 0.99, 2, 'grey', 'crop', 'cap', 0.6, 'mint', 'white', 'red'],
  Gallagher:   ['m', 1.01, 0, 'auburn', 'curly', 'headband', 0.5, 'grey', 'volt', 'green'],
  Haddad:      ['w', 0.95, 2, 'black', 'ponytail', 'visor', 0, 'coral', 'white', 'black', 'shorts'],
  Ivers:       ['m', 1.0, 1, 'blond', 'crop', 'cap', 0.1, 'teal', 'white', 'blue'],
  Kariuki:     ['w', 0.98, 5, 'black', 'buzz', 'headband', 0, 'peach', 'white', 'orange', 'shorts'],
  Laurent:     ['w', 0.97, 0, 'dark', 'bun', 'cap', 0, 'pink', 'white', 'white', 'skirt'],
  Mendez:      ['m', 0.96, 3, 'black', 'crop', 'headband', 0.5, 'magenta', 'white', 'violet'],
  Orsini:      ['m', 1.03, 2, 'brown', 'curly', 'visor', 0.2, 'crimson', 'white', 'white'],
  Pereira:     ['w', 0.96, 4, 'dark', 'ponytail', 'headband', 0, 'sky', 'volt', 'orange', 'dress'],
  Silvestre:   ['m', 0.98, 3, 'dark', 'quiff', 'cap', 0.3, 'peach', 'black', 'red'],
  Thorne:      ['w', 0.99, 1, 'blond', 'ponytail', 'none', 0, 'grey', 'white', 'red', 'skirt'],
  Vance:       ['m', 1.02, 1, 'dark', 'buzz', 'cap', 0.7, 'lavender', 'black', 'black'],
  Wexler:      ['m', 0.97, 0, 'grey', 'quiff', 'visor', 0, 'orange', 'white', 'white'],
  Achterberg:  ['m', 1.05, 0, 'blond', 'crop', 'none', 0.5, 'magenta', 'white', 'blue'],
  Moreau:      ['w', 0.97, 5, 'black', 'bun', 'headband', 0, 'orange', 'white', 'white', 'skirt'],
};

// The shapes: shares of the rig's own mesh (bodyMesh.js shapeBody). The
// joints are the rig's: a whole body's height is one scale of it.
const MAN = Object.freeze({ shoulder: 1, chest: 1, waist: 1, hip: 1, limb: 1, neck: 1, jaw: 1 });
const WOMAN = Object.freeze({ shoulder: 0.85, chest: 0.89, waist: 0.77, hip: 0.985, limb: 0.86, neck: 0.82, jaw: 0.93 });

function person(name, [sex, height, skin, hair, cut, headwear, beard, kit, shoes, frame, wear]) {
  const K = KITS[kit];
  const w = sex === 'w';
  // (the tall ones lean, the short ones solid: a few per cent, by the row)
  const solid = w ? 0 : (((name.length * 7 + name.charCodeAt(1)) % 9) - 4) / 100;
  const shape = w ? WOMAN : { ...MAN, shoulder: 1 + solid * 0.7, chest: 1 + solid, waist: 1 + solid * 1.4, limb: 1 + solid * 1.3 };
  return Object.freeze({
    ...K,
    name,
    shorts: wear === 'dress' ? K.shirt : K.shorts,
    skin: SKIN[skin],
    hair: HAIR[hair],
    shoes: SHOES[shoes] ?? K.shirt,
    racket: FRAMES[frame],
    look: Object.freeze({ hair: cut, headwear, beard }),
    build: Object.freeze({ height, woman: w, wear: w ? wear : 'shorts', ...shape }),
  });
}

export const CAST = Object.freeze(Object.fromEntries(Object.entries(ROWS).map(([n, r]) => [n, person(n, r)])));
export const CAST_KITS = Object.freeze(KITS);

// The kit (colours, look, build) of a player by surname; someone not in the
// book gets the row their name hashes to.
export function castKit(surname) {
  const n = String(surname || '');
  const key = n.charAt(0).toUpperCase() + n.slice(1).toLowerCase();
  if (CAST[key]) return CAST[key];
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) >>> 0;
  const all = Object.keys(CAST);
  return CAST[all[h % all.length]];
}
