// GLSL ES leaves smoothstep(edge0, edge1, x) undefined when edge0 >= edge1: it draws as meant here (software GL,
// desktop drivers) and may not on a headset's. Every shader writes the falling edge as 1.0 - smoothstep(low, high, x).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../src/', import.meta.url);
const files = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [`${dir}${e.name}`] : []));

test('no shader uses smoothstep with its larger edge first (undefined in GLSL ES)', () => {
  const bad = [];
  for (const f of files('')) {
    const text = readFileSync(new URL(f, root), 'utf8');
    // (the shaders: the template literals with a GLSL word in them; JS's own smoothstep functions are defined either way)
    for (const t of text.matchAll(/`(?:[^`\\]|\\.)*`/gs)) {
      if (!/\b(vec[234]|float|gl_)\b/.test(t[0])) continue;
      for (const m of t[0].matchAll(/(?<![\w.])smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) if (Number(m[1]) >= Number(m[2])) bad.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
