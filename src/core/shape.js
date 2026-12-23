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
// keys: the field names; omitted, every own field that holds an integer now,
// and (polish pass 2) every own array of integers: a [0, 0] is an array of
// Smis, another hidden class again once it holds a fraction.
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
    if (Array.isArray(v)) {
      seedArray(v);
      continue;
    }
    if (typeof v !== 'number' || !Number.isInteger(v)) continue;
    obj[k] = 0.5;
    obj[k] = v;
  }
  return obj;
}

// An array of integers as an array of doubles, its values unchanged.
export function seedArray(a) {
  for (let i = 0; i < a.length; i++) if (typeof a[i] !== 'number') return a;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    a[i] = 0.5;
    a[i] = v;
  }
  return a;
}

// (polish pass 2) The same for a whole object graph, once, at load time: every
// integer field of the game's own objects under `root` (class instances, plain
// objects, arrays of them) becomes a double field. V8 keeps one hidden class
// per constructor and field list, so settling one TennisGame settles every
// later one (src/app/jitWarm.js does it to its throwaway instances, main.js to
// the presenter). A first session made about 150 such changes in its first
// two minutes, each throwing away the optimised code that knew the old class.
// Left alone: three.js objects, buffers, DOM and audio objects, frozen ones,
// and the keys in SKIP (shared settings, the scene, what belongs to others).
const SKIP = new Set(['settings', 'opts', 'scene', 'world', 'audio', 'renderer', 'canvas', 'ctx2d', 'texture', 'g']);
export function settleShapes(root, maxDepth = 7) {
  const seen = new Set();
  let fields = 0;
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > maxDepth || seen.has(o)) return;
    seen.add(o);
    if (o.isObject3D || o.isMaterial || o.isTexture || o.isBufferGeometry || o.isBufferAttribute || o.isMatrix4 || ArrayBuffer.isView(o)) return;
    if (o instanceof Map || o instanceof Set || Object.isFrozen(o)) return;
    if (typeof EventTarget !== 'undefined' && o instanceof EventTarget) return;
    if (typeof CanvasRenderingContext2D !== 'undefined' && o instanceof CanvasRenderingContext2D) return;
    const list = Array.isArray(o);
    for (const k of Object.keys(o)) {
      const d = Object.getOwnPropertyDescriptor(o, k);
      if (!d || !('value' in d)) continue; // (an accessor)
      const v = d.value;
      if (typeof v === 'number') {
        if (!list && d.writable && Number.isInteger(v)) {
          o[k] = 0.5;
          o[k] = v;
          fields++;
        }
      } else if (v && typeof v === 'object' && !SKIP.has(k)) walk(v, depth + 1);
    }
  };
  walk(root, 0);
  return fields;
}
