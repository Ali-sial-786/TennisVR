// What the view leaves out (perf pass 6). The venue surrounds you: the stand behind you, and the people in
// it, went through the vertex shader every frame for nothing. A zone is a mesh with the box its parts stay
// in; before the scene is drawn each box is tested against the view (WebGLRenderer calls scene.onBeforeRender with
// the camera, once its pose is this frame's). In a session against each eye's own: the combined camera's projection
// is only the left eye's (three r187), and what only the right eye saw at its outer edge went missing there.
//
// A box and not three's sphere: the sphere round a stand 30 m wide reaches over the court to where you
// stand, and is never out of view. The answer goes through three's own culling (an endless or an empty
// bounding sphere), so `visible` stays its owner's (the light path) and a mesh with frustumCulled = false
// (main.js primeBuffers) is always drawn.
import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _f = new THREE.Frustum();

export class ViewZones {
  constructor() {
    this.list = [];
  }

  // box: in world space (the venue never moves), with room for whatever the shader moves.
  add(mesh, box) {
    mesh.frustumCulled = true;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); // (three reads the object's own first)
    this.list.push({ mesh, box });
    return mesh;
  }

  cull(camera) {
    const eyes = camera.isArrayCamera && camera.cameras.length ? camera.cameras : null;
    const n = eyes ? eyes.length : 1;
    for (let e = 0; e < n; e++) {
      const c = eyes ? eyes[e] : camera;
      _m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      _f.setFromProjectionMatrix(_m, c.coordinateSystem, c.reversedDepth);
      for (let i = 0; i < this.list.length; i++) {
        const z = this.list[i];
        const s = z.mesh.boundingSphere;
        if (e === 0) s.radius = -Infinity;
        if (s.radius < 0 && _f.intersectsBox(z.box)) s.radius = Infinity;
      }
    }
  }
}
