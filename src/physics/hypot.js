// Allocation-free Math.hypot for 2 and 3 arguments.
//
// V8's Math.hypot builtin allocates a FixedDoubleArray for its arguments on
// every call (and its arguments are boxed when the call is not inlined), which
// made it the largest source of per-frame garbage in the AI's footwork code.
// These are line-for-line replicas of the builtin's algorithm (V8
// src/builtins/math.tq, MathHypot: abs values, scale by the largest, Kahan
// summation of the squares, sqrt times the largest; Infinity beats NaN), so
// they return bit-identical results: swapping them in changes no outcome.
// test/flight.test.js checks that against the builtin over millions of
// random and edge-case inputs.
//
// They are small enough for V8 to inline, so call sites pass raw doubles.
// (No `Infinity` / `NaN` globals: a global load on a never-taken path stays a
// generic IC call in optimised code, and merging its tagged result with the
// computed double made V8 box every return value.)
const MAX = 1.7976931348623157e308; // largest finite double: |x| > MAX means Infinity
const INF = 1 / 0;
const NAN = 0 / 0;

export function hypot2(x, y) {
  const a = Math.abs(x);
  const b = Math.abs(y);
  if (a > MAX || b > MAX) return INF;
  if (a !== a || b !== b) return NAN;
  const max = a > b ? a : b;
  if (max === 0) return 0;
  const n0 = a / max;
  const n1 = b / max;
  // Kahan summation: the compensation after the first term is exactly 0
  return Math.sqrt(n0 * n0 + n1 * n1) * max;
}

export function hypot3(x, y, z) {
  const a = Math.abs(x);
  const b = Math.abs(y);
  const c = Math.abs(z);
  if (a > MAX || b > MAX || c > MAX) return INF;
  if (a !== a || b !== b || c !== c) return NAN;
  let max = a > b ? a : b;
  if (c > max) max = c;
  if (max === 0) return 0;
  const n0 = a / max;
  const n1 = b / max;
  const n2 = c / max;
  const s1 = n0 * n0 + n1 * n1;
  const comp = s1 - n0 * n0 - n1 * n1;
  return Math.sqrt(s1 + (n2 * n2 - comp)) * max;
}

// out[i] = hypot2(v.x, v.z) for a Vector3 v: for big callers V8 may not
// inline into, the double never crosses a call boundary.
export function hypotXZInto(v, out, i) {
  out[i] = hypot2(v.x, v.z);
}
