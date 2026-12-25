// What only one eye sees is drawn: three's combined XR camera carries the left eye's projection alone, so the
// zones ask each eye (src/world/zones.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ViewZones } from '../src/world/zones.js';

const rad = Math.PI / 180;
function eye(x, left, right) {
  const c = new THREE.PerspectiveCamera();
  const n = 0.05;
  c.projectionMatrix.makePerspective(-Math.tan(left * rad) * n, Math.tan(right * rad) * n, Math.tan(44 * rad) * n, -Math.tan(52 * rad) * n, n, 400);
  c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  c.matrixWorld.makeTranslation(x, 1.7, 12.5);
  c.matrixWorldInverse.copy(c.matrixWorld).invert();
  return c;
}

test('zones: what only the left or only the right eye sees is drawn, what neither sees is not', () => {
  const [l, r] = [eye(-0.032, 54, 40), eye(0.032, 40, 54)]; // (a headset's eyes: wide outward, narrow inward)
  const xr = new THREE.ArrayCamera([l, r]);
  xr.matrixWorld.copy(l.matrixWorld);
  xr.matrixWorldInverse.copy(l.matrixWorldInverse);
  xr.projectionMatrix.copy(l.projectionMatrix); // (as WebXRManager.updateCamera does)
  const zones = new ViewZones();
  const at = (deg) => {
    const p = new THREE.Vector3(20 * Math.sin(deg * rad), 1.7, 12.5 - 20 * Math.cos(deg * rad));
    return zones.add(new THREE.Mesh(), new THREE.Box3().setFromCenterAndSize(p, new THREE.Vector3(1, 1, 1)));
  };
  const [ahead, right, left, wide, behind] = [0, 47, -47, 70, 180].map(at);
  const seen = (m) => m.boundingSphere.radius > 0;
  for (let k = 0; k < 2; k++) {
    zones.cull(xr);
    assert.deepEqual([ahead, right, left, wide, behind].map(seen), [true, true, true, false, false]);
  }
  zones.cull(l); // (one plain camera, as on the desktop)
  assert.deepEqual([ahead, right, left].map(seen), [true, false, true]);
});
