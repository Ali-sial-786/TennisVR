// The desktop's TV-style score bug (top right). The in-world scoreboard is
// for the headset; on a monitor the far stand's board is 40 m from the
// camera, so the exhibition gets a broadcast graphic as well. DOM writes
// happen only when the game's board changes (game.board.version).
const CSS = `
#scorebug{position:fixed;z-index:1;top:16px;right:16px;min-width:250px;font:600 14px/1 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#fff;
  background:rgba(8,13,22,.86);border:1px solid rgba(255,255,255,.1);border-radius:12px;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.4);
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);pointer-events:none;transition:opacity .3s}
#scorebug .hd{display:flex;justify-content:space-between;align-items:center;padding:7px 12px;font-size:11px;letter-spacing:.12em;color:#93a1b3;background:rgba(0,0,0,.35)}
#scorebug .hd b{color:#d9f23e;font-weight:800}
#scorebug .r{display:flex;align-items:center;gap:10px;padding:8px 12px}
#scorebug .r+.r{border-top:1px solid rgba(255,255,255,.07)}
#scorebug .sv{width:9px;height:9px;border-radius:50%;background:transparent;flex:none}
#scorebug .sv.on{background:#d9f23e;box-shadow:0 0 8px rgba(217,242,62,.7)}
#scorebug .nm{flex:1;font-weight:800;letter-spacing:.04em}
#scorebug .nm small{margin-left:6px;font-size:10px;font-weight:700;letter-spacing:.1em;color:#93a1b3}
#scorebug .ch{display:flex;gap:3px;align-items:center}
#scorebug .ch i{display:block;width:5px;height:12px;border-radius:2px;background:#9ec5ff}
#scorebug .st{min-width:16px;text-align:center;color:#c9d3e0;font-variant-numeric:tabular-nums}
#scorebug .pt{min-width:38px;text-align:center;padding:4px 6px;border-radius:6px;background:#d9f23e;color:#10160a;font-weight:900;font-variant-numeric:tabular-nums}
#scorebug .in{padding:7px 12px;font-size:12px;color:#c5cfdb;background:rgba(0,0,0,.25);display:flex;justify-content:space-between;gap:12px}
#scorebug .in span:last-child{color:#d9f23e;font-weight:800}
.panel-hidden #scorebug{opacity:1}
@media (max-width:900px){#scorebug{top:auto;bottom:12px;right:12px;transform:scale(.9);transform-origin:bottom right}}
`;

export class ScoreBug {
  constructor(doc = document) {
    const style = doc.createElement('style');
    style.textContent = CSS;
    doc.head.appendChild(style);
    this.el = doc.createElement('div');
    this.el.id = 'scorebug';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML =
      '<div class="hd"><span>TENNIS<b>VR</b></span><span class="tag"></span></div>' +
      '<div class="r"><span class="sv"></span><span class="nm"></span><span class="ch" title="Challenges left"></span><span class="sets"></span><span class="pt"></span></div>' +
      '<div class="r"><span class="sv"></span><span class="nm"></span><span class="ch" title="Challenges left"></span><span class="sets"></span><span class="pt"></span></div>' +
      '<div class="in"><span></span><span></span></div>';
    doc.body.appendChild(this.el);
    this.rows = [...this.el.querySelectorAll('.r')];
    this.tag = this.el.querySelector('.tag');
    this.info = this.el.querySelectorAll('.in span');
    this.version = -1;
    this.visible = true;
  }

  show(on) {
    if (on === this.visible) return;
    this.visible = on;
    this.el.style.display = on ? '' : 'none';
  }

  // Cheap to call every frame: does nothing unless the board changed.
  update(game) {
    const b = game.board;
    if (b.version === this.version) return;
    this.version = b.version;
    const snap = b.snapshot;
    const sides = ['near', 'far'];
    this.tag.textContent = snap ? (snap.isOver ? 'FINAL' : snap.isTiebreak ? 'TIEBREAK' : `SET ${snap.sets.length}`) : b.mode === 'rally' ? 'RALLY PRACTICE' : b.mode === 'drill' ? 'BALL MACHINE' : 'SERVE PRACTICE';
    for (let i = 0; i < 2; i++) {
      const side = sides[i];
      const r = this.rows[i];
      const nm = r.querySelector('.nm');
      nm.textContent = (b.names && b.names[side]) || side.toUpperCase();
      // the opponent's level after the name ('MORETTI  PRO')
      const level = b.names && b.names.levels && b.names.levels[side];
      if (level) {
        const tag = nm.ownerDocument.createElement('small');
        tag.textContent = level;
        nm.appendChild(tag);
      }
      r.querySelector('.sv').classList.toggle('on', !!snap && !snap.isOver && snap.server === side);
      // challenges left this set, as pips (line-call challenges on)
      const ch = i === 0 ? b.chNear : b.chFar;
      r.querySelector('.ch').innerHTML = Number.isFinite(ch) && snap && !snap.isOver ? '<i></i>'.repeat(Math.max(0, ch)) : '';
      r.querySelector('.sets').innerHTML = snap ? snap.sets.map((s) => `<span class="st">${s[i]}</span>`).join('') : '';
      const pt = r.querySelector('.pt');
      pt.textContent = snap && !snap.isOver ? snap.points[side] : '';
      pt.style.display = snap && !snap.isOver ? '' : 'none';
    }
    this.info[0].textContent = b.info || '';
    this.info[1].textContent = b.sub || '';
  }
}
