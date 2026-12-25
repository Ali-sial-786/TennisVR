// A minimal `document` for Node tests of code that paints canvases (the
// presenter's scoreboard and callout, the VR menu, procedural textures):
// createElement('canvas') returns a canvas whose 2D context accepts every
// call and property write and measures text at ~0.55 em per character.
// Nothing is drawn; the point is to run the logic around the painting.
export function fakeContext2D() {
  const state = { font: '10px sans-serif' };
  const noop = () => {};
  const gradient = () => ({ addColorStop: noop });
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') {
        return (text) => {
          const m = /(\d+(?:\.\d+)?)px/.exec(target.font);
          const size = m ? Number(m[1]) : 10;
          return { width: String(text).length * size * 0.55 };
        };
      }
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') return gradient;
      if (prop === 'getImageData' || prop === 'createImageData') return (x, y, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
      if (prop === 'canvas') return null;
      return noop;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
}

export function fakeCanvas(width = 300, height = 150) {
  const ctx = fakeContext2D();
  const canvas = {
    width,
    height,
    style: {},
    getContext: () => ctx,
    addEventListener() {},
    removeEventListener() {},
    toDataURL: () => '',
  };
  ctx.canvas = canvas; // (as a real one's)
  return canvas;
}

// Install globalThis.document (only if there is none). Returns an uninstall function.
export function installFakeDom() {
  if (typeof globalThis.document !== 'undefined') return () => {};
  globalThis.document = {
    createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : { style: {}, appendChild() {}, addEventListener() {} }),
    createElementNS: (ns, tag) => (tag === 'canvas' ? fakeCanvas() : { style: {} }),
  };
  return () => {
    delete globalThis.document;
  };
}
