# WORLD worker report (src/world/*) — read src/world/world.js and ballView.js headers for full detail

```js
createWorld(scene, { surface = 'hard', quality = 'high' | 'low' }) -> {
  group, scoreboard /* Object3D anchor, userData.size = {width:4, height:2} */,
  setSurface(id), update(dt, time) /* allocation-free */,
  addBounceMark(position, speed, velocity?) /* optional velocity orients the skid */,
  cheer(level 0..1), surface /* getter */, sunDirection: Vector3,
  lights: { hemi, sun }, crowdCount }
new BallView(scene); ballView.update(position, spin, dt, visible); // also: group, mesh, shadow, streak, velocity, groundY, maxSpinStep, dispose()
```
Budget: whole venue 8 draw calls, ~68k triangles (high), ball 3 draw calls.

Integrator notes:
- Renderer: antialias:true (net uses alpha-to-coverage), default sRGB output, toneMapping = NoToneMapping (lights balanced for it), no fog, no shadowMap.
- Sky draws on the far plane with renderOrder 10; keep your own opaque objects below 10; camera far >= 60 (200 fine).
- Scoreboard: add the board mesh as a child of world.scoreboard at local origin facing local +z. Anchor is at (-5.2, 4.8, -18.6) facing the near baseline.
  Intended size 4 x 2 m: a 3.2 x 1.6 board → mesh.scale.setScalar(1.25).
- setSurface: first switch to a surface paints textures (0.1–0.3 s on Quest) → do it behind a fade / in the menu. Clears bounce marks.
- addBounceMark(position, speed, ball.state.velocity) for oriented skids. Clay marks last 45 s + dust puff; hard/grass faint, 3.5–5 s.
- Sun comes from behind the near player's right (world.sunDirection); world.lights.sun/hemi light the characters too (they are added to the scene by createWorld).
- Umpire chair at x ≈ -7.35, z = 0; benches x = -8.15, z = ±2.6 (no collision).
- Preview page: tools/world-preview.html?surface=&quality=&view=baseline|broadcast|net|lines|crowd|ball|chair|far|top|side
