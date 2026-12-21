// The venue for a match (round 7, main.js): its court and light, without
// touching your saved ones (a tournament's semi-final at golden hour, its
// final at night). In a headset session the change happens behind a short
// fade; on the 2D page at once.
//
// The newest call wins (round 7 review): a change waiting for its fade is
// dropped when another one comes, so a session that ends within the fade
// (Exit VR just after a tournament match started) can no longer apply the
// match's venue to the desktop page after the session's end put yours back.
//
// The far player's body for the match goes behind the same fade (round 7
// review: a new body is built, compiled and uploaded at a match's start, 30-40
// ms on a desktop in the fake-XR page, docs/dev/reports/tournament.md): far
// = {handed, kit} or null; farChanges(far) says whether it needs a new body,
// setFar(far) builds it.
// deps: {world (surface, time, setSurface, setTime), fade (fadeOut / fadeIn:
// promises), presenting() (behind a fade?), after() (the time of day's
// extras), farChanges(far), setFar(far)}
export function venueSetter({ world, fade, presenting, after = () => {}, farChanges = () => false, setFar = () => {} }) {
  let gen = 0;
  let pendingFar = null; // a body still waiting for its fade: a newer call takes it over
  const w = typeof world === 'function' ? world : () => world;
  function set(surface, time, far = null) {
    const my = ++gen;
    far = far || pendingFar;
    pendingFar = null;
    const body = !!far && farChanges(far);
    const change = () => {
      const W = w();
      if (W.surface !== surface) W.setSurface(surface);
      if (time && W.setTime && W.time !== time) {
        W.setTime(time);
        after();
      }
      if (body) setFar(far);
      pendingFar = null;
    };
    const W = w();
    if (!body && W.surface === surface && (!time || W.time === time)) return 'same';
    if (presenting()) {
      if (body) pendingFar = far;
      fade.fadeOut(0.15).then(() => {
        if (my !== gen) return; // (a newer venue: this one is stale)
        change();
        fade.fadeIn(0.25);
      });
      return 'fade';
    }
    change();
    return 'now';
  }
  // drop a change still waiting for its fade (the session ended)
  set.cancel = () => {
    gen++;
    pendingFar = null;
  };
  return set;
}
