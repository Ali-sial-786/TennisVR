// Field shapes that stay put (round 9 performance, docs/dev/reports/perf.md).
//
// V8 picks a field's representation from the first values it holds: a field
// that starts at an integer (0, -1, 4) is a "Smi" field. The first time it is
// given a fraction (0.37) the representation has to widen to a double; that
// cannot happen in place, so V8 deprecates the object's hidden class ("map")
// and throws away every optimised function that relied on it ("wrong map"
// deopts). A function thrown away runs unoptimised until it has been called
// about 3000 more times (V8's --invocation-count-for-turbofan): at once a
// frame that is ~40 s at 72-90 Hz, in which every double it computes is a
// heap allocation. Fields that get their first fraction late (a racket twirl
// after 2.6 s standing still, the AI's first slice, the first net cord) did
// exactly that mid-session, in a cascade over the character and AI code.
//
// seedDoubles(obj, keys) gives such fields their double representation when
// the object is built (load time, nothing optimised yet): it stores 0.5 and
// puts the value back. Values never change (0 stays 0, -1 stays -1), so
// nothing a game computes can differ; only the hidden class is settled early.
// keys: the field names; omitted, every own field that holds an integer now.
export function seedDoubles(obj, keys = null) {
  if (keys) {
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = obj[k];
      if (typeof v !== 'number') continue;
      obj[k] = 0.5;
      obj[k] = v;
    }
    return obj;
  }
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (typeof v !== 'number' || !Number.isInteger(v)) continue;
    obj[k] = 0.5;
    obj[k] = v;
  }
  return obj;
}
