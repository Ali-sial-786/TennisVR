// What does not move costs no matrix (perf pass 7). three composes the matrix of every object of the scene every
// frame and, because the scene's own counts as changed each time, multiplies all of them down the tree again.
// 75 of 113 never moved in 8 s of play: the body that stands in for you when nobody plays, the closed menu, the
// boards.

// These stay where they are in their parent, from now on. (Anything that moves one later: updateMatrix().)
export function still(...objects) {
  for (const o of objects) {
    if (!o) continue;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
    o.matrixWorldNeedsUpdate = true;
  }
}

// Nothing under this one is worked out while it is hidden, unless asked for by name (updateMatrixWorld(true),
// updateWorldMatrix). The first frame that shows it does all of it: its own matrix counts as changed.
export function restHidden(o) {
  const update = o.updateMatrixWorld;
  o.updateMatrixWorld = function (force) {
    if (this.visible || force) update.call(this, force);
  };
}
