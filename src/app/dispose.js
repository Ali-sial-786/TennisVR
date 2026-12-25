// Free the GPU side of a subtree that is being thrown away (the venue when
// it is rebuilt at another quality): geometries, materials and every texture
// they reference, including textures held in shader uniforms and the
// `userData.textures` / `userData.uniforms` lists the world modules keep.
// The canvases behind CanvasTextures are left to the garbage collector.
const isTexture = (v) => !!v && v.isTexture === true;

export function disposeObject3D(root) {
  const textures = new Set();
  const materials = new Set();
  const geometries = new Set();
  const fromUniforms = (u) => {
    if (!u || typeof u !== 'object') return;
    for (const k of Object.keys(u)) {
      const v = u[k] && u[k].value;
      if (isTexture(v)) textures.add(v);
      else if (Array.isArray(v)) for (const x of v) if (isTexture(x)) textures.add(x);
    }
  };
  root.traverse((o) => {
    if (o.geometry) geometries.add(o.geometry);
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) materials.add(m);
    if (o.userData) {
      fromUniforms(o.userData.uniforms);
      for (const g of o.userData.geometries || []) geometries.add(g); // (zones.js: a ring's starts)
      if (Array.isArray(o.userData.textures)) for (const t of o.userData.textures) if (isTexture(t)) textures.add(t);
    }
    if (o.isInstancedMesh && typeof o.dispose === 'function') o.dispose(); // instance buffers
  });
  for (const m of materials) {
    for (const k of Object.keys(m)) if (isTexture(m[k])) textures.add(m[k]);
    fromUniforms(m.uniforms);
    if (m.userData) {
      fromUniforms(m.userData.uniforms);
      if (Array.isArray(m.userData.textures)) for (const t of m.userData.textures) if (isTexture(t)) textures.add(t);
    }
    m.dispose();
  }
  for (const g of geometries) g.dispose();
  for (const t of textures) t.dispose();
  return { geometries: geometries.size, materials: materials.size, textures: textures.size };
}
