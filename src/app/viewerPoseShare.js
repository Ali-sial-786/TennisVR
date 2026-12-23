// One XRViewerPose per XR frame, shared by three.js and the game.
//
// three r187's WebXRManager calls frame.getViewerPose(referenceSpace) at the
// start of every XR frame (for the eye cameras), and XRInput calls it again
// in the same frame for the head pose. Each call makes the runtime build a
// new XRViewerPose with its views, transforms, points and matrices: garbage
// every frame (in the emulated runtime about half of XRInput's 11.7 KB a
// frame, docs/dev/reports/performance.md "Round 4"). three keeps its pose to
// itself, so instead the method is wrapped (once, on the frame's prototype,
// the first frame this sees): a second call on the same frame object with the
// same space returns the pose the first call got. main.js calls
// frameStart(frame) at the top of its XR frame callback and frameEnd() at the
// end, which forgets the pose, so a runtime that reused one XRFrame object
// for two frames would still get a fresh pose each frame. The values are the
// runtime's own, bit for bit: only the second allocation is gone.
//
// frameStart allocates nothing after the first frame; the wrapper allocates
// nothing on a hit.

const memo = { frame: null, space: null, pose: null, hits: 0, calls: 0 };
let patched = null; // the prototype wrapped
let onPose = null; // (polish pass 2) called with each frame's first pose, before anyone has read its views' viewports

// (src/app/viewScale.js asks for its viewport scale here; null: nobody)
export function setPoseHook(fn) {
  onPose = fn;
}

// Install the sharing (once) on this frame's prototype. A frame whose
// prototype has no getViewerPose of its own (a test double) is left alone.
export function frameStart(frame) {
  if (!frame) return;
  const proto = Object.getPrototypeOf(frame);
  if (!proto || proto === patched || proto === Object.prototype) return;
  const orig = proto.getViewerPose;
  if (typeof orig !== 'function') return;
  proto.getViewerPose = function getViewerPose(space) {
    memo.calls++;
    if (this === memo.frame && space === memo.space && memo.pose !== null) {
      memo.hits++;
      return memo.pose;
    }
    const pose = orig.call(this, space);
    memo.frame = this;
    memo.space = space;
    memo.pose = pose;
    if (onPose !== null) onPose(pose);
    return pose;
  };
  patched = proto;
}

// The frame is over: forget its pose.
export function frameEnd() {
  memo.frame = null;
  memo.space = null;
  memo.pose = null;
}

// {calls, hits} so far (debugging, tools/xr-emu.mjs).
export function viewerPoseStats() {
  return { calls: memo.calls, hits: memo.hits, installed: patched !== null };
}
