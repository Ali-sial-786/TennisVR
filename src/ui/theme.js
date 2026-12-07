// One look for every piece of interface the game draws on a canvas (the
// captions and cards, the end-of-match screen, the VR menu, the warm-up
// panel) and the landing page's CSS custom properties (index.html :root,
// kept in step by hand): the same type stack, the same optic-yellow accent
// and the same few state colours, so a "good" thing is the same green and a
// "danger" the same coral wherever it appears.
//
// Type: the system UI face (Roboto on Quest Browser) at three weights only:
// 600 for running text, 800 for labels and values, 900 for the headline
// words of a call or a banner. Calls and kickers are capitals; instructions
// are sentence case.
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export const COLORS = Object.freeze({
  accent: '#d9f23e', // optic yellow: the brand, the active thing, "you did well"
  accentInk: '#10160a', // text on the accent
  accentSoft: 'rgba(217, 242, 62, 0.16)',
  ink: '#ffffff', // values, titles
  body: '#e2e9f1', // running text on a dark panel
  muted: '#9fb0c4', // labels, kickers
  faint: '#7f8da3', // the least important line
  good: '#7ee08a', // a tick: done
  warn: '#ffd54a', // a tip, a let
  danger: '#ff7a5c', // out, fault, a destructive row
  dangerInk: '#ffa390', // danger text on the dark panel
  panel: 'rgba(8, 13, 23, 0.9)', // dark translucent backing
  panelEdge: 'rgba(255, 255, 255, 0.14)',
  rule: 'rgba(255, 255, 255, 0.12)',
  track: 'rgba(255, 255, 255, 0.1)', // an empty bar
  other: '#c9d3e0', // the second player's bar (the better value takes the accent)
});
