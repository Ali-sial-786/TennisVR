// The part of the eye buffer that is drawn, changed inside a session: WebXR's
// dynamic viewport scaling (docs/dev/reports/perf.md "Viewport scaling").
//
// XRView.requestViewportScale(s) asks for a viewport s times the full one in
// each direction; the browser applies it at the frame's first
// XRWebGLBinding.getViewSubImage(layer, view) (a projection layer) or
// XRWebGLLayer.getViewport(view), and its compositor reads the same smaller
// rectangle: no new layer, no allocation, the next frame. (WebXR Device API,
// "requested viewport scale" / "viewport modifiable"; Chromium's
// XRWebGLBinding::getViewSubImage applies it for projection layers too.)
// three r187 never asks, but takes each view's viewport from the sub-image
// every frame, so asking before it does is enough: request() is called with
// the frame's pose the moment three gets it (src/app/viewerPoseShare.js).
//
// A browser may leave the method out or do nothing with it (the spec lets
// it), so what came out is checked: the views' viewports against the first
// frame's. A request that changed nothing within CHECK_FRAMES frames means
// "not available": check() returns false once, and the governor
// steps tiers as before.
//
// No allocation per frame.
export const VIEW_CHECK_FRAMES = 6;

export class ViewScale {
  constructor() {
    this.reset();
  }

  // A new session: full size, nothing known.
  reset() {
    this.target = 1; // what is asked for
    this.actual = 1; // what the views were drawn at in the last frame checked
    this.available = null; // true: it has worked; false: it does nothing; null: not tried
    this._full = 0; // the first view's full width (px)
    this._wait = 0; // frames since the request without the viewport following
  }

  set(scale) {
    if (this.available === false || scale === this.target) return;
    this.target = scale;
    this._wait = 0;
  }

  // The frame's viewer pose, before anyone reads its viewports.
  request(pose) {
    if (this.available === false || pose === null || (this.target === 1 && this.actual === 1)) return;
    const views = pose.views;
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      if (typeof v.requestViewportScale !== 'function') {
        this._wait = VIEW_CHECK_FRAMES; // (check() says so)
        return;
      }
      v.requestViewportScale(this.target);
    }
  }

  // After three has set its eye cameras: cameras (each with .viewport, a
  // Vector4). Returns false once, when the browser turns out not to do it.
  check(cameras) {
    if (!cameras || cameras.length === 0) return true;
    const w = cameras[0].viewport.z;
    if (!(w > 0)) return true;
    if (this._full === 0) this._full = w; // (nothing asked yet: the full size)
    this.actual = Math.round((w / this._full) * 100) / 100;
    if (this.available === false || this.target === 1) {
      this._wait = 0;
      return true;
    }
    if (this.actual <= this.target + 0.04) {
      this.available = true;
      this._wait = 0;
      return true;
    }
    if (++this._wait <= VIEW_CHECK_FRAMES) return true;
    this.available = false;
    this.target = 1;
    return false;
  }
}
