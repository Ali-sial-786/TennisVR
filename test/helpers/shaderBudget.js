// A material's vertex shader as three r187 builds it, and its uniform
// vectors (round 9 final, test/round9Fixes.test.js G): the ShaderLib
// source through the material's onBeforeCompile, its #includes expanded
// (THREE.ShaderChunk), three's prefix's built-in uniforms (WebGLProgram:
// modelMatrix ... isOrthographic) in front, then a small preprocessor
// (#define, #ifdef / #ifndef / #if / #elif / #else / #endif with defined(),
// numbers, && || ! and comparisons) with the defines the material's
// parameters give, and every `uniform` left counted the way GL ES 3.0
// counts MAX_VERTEX_UNIFORM_VECTORS without packing (an upper bound): a
// float, int, bool or vecN is 1, a matN N, an array its length times that,
// samplers 0 (texture units, not vectors).
import * as THREE from 'three';

const PREFIX = ['uniform mat4 modelMatrix;', 'uniform mat4 modelViewMatrix;', 'uniform mat4 projectionMatrix;', 'uniform mat4 viewMatrix;', 'uniform mat3 normalMatrix;', 'uniform vec3 cameraPosition;', 'uniform bool isOrthographic;'].join('\n');

export function expandIncludes(src) {
  let out = src;
  for (let i = 0; i < 8 && out.includes('#include'); i++) out = out.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_, name) => THREE.ShaderChunk[name] ?? '');
  return out;
}

// Evaluate a #if expression with the macros known (unknown identifiers are 0).
function evalIf(expr, defs) {
  let e = expr.replace(/\/\/.*$/, '').replace(/defined\s*\(\s*(\w+)\s*\)/g, (_, n) => (n in defs ? '1' : '0')).replace(/defined\s+(\w+)/g, (_, n) => (n in defs ? '1' : '0'));
  e = e.replace(/[A-Za-z_]\w*/g, (n) => {
    const v = defs[n];
    if (v === undefined || v === '') return '0';
    return /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? String(v).trim() : '0';
  });
  // eslint-disable-next-line no-new-func
  return !!Function(`"use strict"; return (${e});`)();
}

export function preprocess(src, defines = {}) {
  const defs = { ...defines };
  const out = [];
  const stack = []; // {active, taken}
  const active = () => stack.every((s) => s.active);
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    let m;
    if ((m = /^#\s*ifdef\s+(\w+)/.exec(line))) {
      const on = active() && m[1] in defs;
      stack.push({ active: on, taken: on, parent: active() });
    } else if ((m = /^#\s*ifndef\s+(\w+)/.exec(line))) {
      const on = active() && !(m[1] in defs);
      stack.push({ active: on, taken: on, parent: active() });
    } else if ((m = /^#\s*if\s+(.*)$/.exec(line))) {
      const parent = active();
      const on = parent && evalIf(m[1], defs);
      stack.push({ active: on, taken: on, parent });
    } else if ((m = /^#\s*elif\s+(.*)$/.exec(line))) {
      const s = stack[stack.length - 1];
      const on = s.parent && !s.taken && evalIf(m[1], defs);
      s.active = on;
      s.taken = s.taken || on;
    } else if (/^#\s*else\b/.test(line)) {
      const s = stack[stack.length - 1];
      s.active = s.parent && !s.taken;
      s.taken = true;
    } else if (/^#\s*endif\b/.test(line)) stack.pop();
    else if (!active()) continue;
    else if ((m = /^#\s*define\s+(\w+)(?:\s+(.*))?$/.exec(line))) defs[m[1]] = (m[2] || '').trim();
    else if (/^#\s*undef\s+(\w+)/.test(line)) delete defs[/^#\s*undef\s+(\w+)/.exec(line)[1]];
    else out.push(raw);
  }
  return { text: out.join('\n'), defines: defs };
}

const COST = { float: 1, int: 1, uint: 1, bool: 1, vec2: 1, vec3: 1, vec4: 1, ivec2: 1, ivec3: 1, ivec4: 1, uvec2: 1, uvec3: 1, uvec4: 1, bvec2: 1, bvec3: 1, bvec4: 1, mat2: 2, mat3: 3, mat4: 4, mat2x3: 2, mat2x4: 2, mat3x2: 3, mat3x4: 3, mat4x2: 4, mat4x3: 4 };

// Uniform declarations of a preprocessed shader: [{type, name, n, vectors}]
export function uniformVectors(text, defines) {
  const list = [];
  const body = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const m of body.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g)) {
    const type = m[1];
    for (const decl of m[2].split(',')) {
      const d = /(\w+)\s*(?:\[\s*(\w+)\s*\])?/.exec(decl.trim());
      if (!d) continue;
      let n = 1;
      if (d[2]) n = /^\d+$/.test(d[2]) ? Number(d[2]) : Number(defines[d[2]]);
      if (!Number.isFinite(n)) throw new Error(`array size ${d[2]} unknown`);
      const c = /sampler/.test(type) ? 0 : COST[type];
      if (c === undefined) throw new Error(`uniform type ${type} (a struct?) not counted`);
      list.push({ type, name: d[1], n, vectors: c * n });
    }
  }
  return list;
}

// The vertex shader of `material` (a built-in lib material with onBeforeCompile)
// as three builds it, preprocessed with `defines`; returns {text, uniforms, total}.
export function vertexBudget(material, defines = {}) {
  const lib = { MeshLambertMaterial: 'lambert', MeshBasicMaterial: 'basic', MeshStandardMaterial: 'standard', MeshPhongMaterial: 'phong' }[material.type];
  const S = THREE.ShaderLib[lib];
  const shader = { uniforms: THREE.UniformsUtils.clone(S.uniforms), vertexShader: S.vertexShader, fragmentShader: S.fragmentShader, defines: { ...(material.defines || {}) } };
  if (material.onBeforeCompile) material.onBeforeCompile(shader, null);
  const src = `${PREFIX}\n${expandIncludes(shader.vertexShader)}`;
  const pre = preprocess(src, { ...defines, ...shader.defines });
  const uniforms = uniformVectors(pre.text, pre.defines);
  return { text: pre.text, uniforms, total: uniforms.reduce((a, u) => a + u.vectors, 0) };
}
