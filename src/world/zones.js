// What the view leaves out (perf pass 6). The venue surrounds you: the stand behind you, and the people in
// it, went through the vertex shader every frame for nothing. A zone is a mesh with the box its parts stay
// in; before the scene is drawn each box is tested against the view (in a session both eyes' union:
// WebGLRenderer calls scene.onBeforeRender with that camera, once its pose is this frame's).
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
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _f.setFromProjectionMatrix(_m, camera.coordinateSystem, camera.reversedDepth);
    for (let i = 0; i < this.list.length; i++) {
      const z = this.list[i];
      z.mesh.boundingSphere.radius = _f.intersectsBox(z.box) ? Infinity : -Infinity;
    }
  }
}
