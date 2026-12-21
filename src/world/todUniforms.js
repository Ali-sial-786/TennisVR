// The time of day's session uniforms (timeOfDay.js TOD_GLSL), one shared set:
// world.setTime writes them, and the court, the venue, the crowd (world.js)
// and, since round 8, the players' bodies, your hands and the rackets
// (src/character/charShade.js) read the same objects, so the session's shade
// falls on the players with the court around them. At Day (0, 0, 1, 1):
// every shader runs exactly the code it ran before (todOn() is false).
import * as THREE from 'three';

export const TOD_UNIFORMS = Object.freeze({
  uTod: { value: new THREE.Vector4(0, 0, 1, 1) },
  uTodPlane: { value: new THREE.Vector4(0, 0, 0, 0) },
  uTodLed: { value: 0 },
});
