// The pause menu's tournament rows (round 7): the `tour` provider PauseMenu
// takes (src/ui/pauseMenu.js), built over a Tournament (src/game/tournament.js).
// Pure: no DOM; main.js (src/app/tourFlow.js) passes inMatch() (a game of
// the current tournament is on), live() (its match is in play: it still
// counts), light() (the light of this match), overMatch() (the first page's
// match-point rows apply) and fallback() (the game's own length, court and
// light outside a tournament match).
//
//   Match page   Tournament…  "Semi-final vs Silvestre" | "Replay: QF vs Ueda" | "Club Open · start here"
//   Tournament   none on: the four events ("Beginner · Hard · ★ 2", "Club ·
//                Clay · after Club Open": recommended order, never a lock) ·
//                Trophies…; one on: Play the semi-final (vs …) · View the
//                draw · Match length · Court · Leave tournament (confirms); with
//                its match in play: Back to the match (closes the menu) ·
//                View the draw · Match length (asks first: "Again to restart")
//                · Court · Restart this match (confirms) · Leave tournament
//   Trophies     a line per event: its trophies, or the furthest you got
//   match point  Next match · View the draw | Play it again · Leave
//                tournament | Your trophy · Tournament…
import { EVENTS, ROUND_NAME, BEST_WORDS, trophyLine } from '../game/tournament.js';
import { formatSetting } from './settings.js';

const SHORT = Object.freeze({ club: 'Club Open', city: 'City', national: 'National', grand: 'Grand Final' });
// (round 8: the row says "Match length", like the Match page; its value short enough to fit beside it at the menu's size)
// (the menu's rows: the Grand Final without its long name)
const MENU_NAME = Object.freeze({ grand: 'Grand Final' });
const LENGTH_SHORT = Object.freeze({ tiebreak: 'Tiebreak to 7', quick: 'Quick', one: 'One set', three: 'Best of 3' });
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

// (a choice row's confirm: the row keeps its value column, so the words are few)
export const RESTARTS_MATCH = 'Again to restart';
export const LEAVES_MATCH = 'Again to leave match';

export function tournamentMenu(tour, { inMatch = () => false, live = () => false, light = () => null, overMatch = null, fallback = () => ({ matchLength: 'one', surface: 'hard', time: 'day' }) } = {}) {
  const eventValue = (ev, i) => {
    const t = tour.record.trophies[ev.id];
    const rec = tour.recommended;
    const ri = rec ? EVENTS.indexOf(rec) : EVENTS.length;
    // (short: the event's name needs the row's room; its court is on the draw and the match card)
    // (the levels in order are on the page's status line: Beginner, Club, Pro, Legend)
    if (t && t.count > 0) return `${ev.levelLabel} · ★ ${t.count}`;
    if (rec === ev) return `${ev.levelLabel} · start here`;
    if (i > ri) return `after ${SHORT[EVENTS[i - 1].id]}`;
    return `${ev.levelLabel} · ${cap(ev.surface)}`;
  };
  return {
    row() {
      const c = tour.current;
      const m = tour.match();
      if (c && m && inMatch() && c.status === 'playing') return `${m.roundName} · ${SHORT[m.event.id]}`;
      // (round 8: short enough to sit beside "Tournament" at the menu's size)
      if (c && m) return `${c.status === 'lost' ? 'Replay ' : ''}${c.status === 'lost' ? m.roundName.toLowerCase() : m.roundName} vs ${m.opponent.surname}`;
      const rec = tour.recommended;
      const T = tour.trophies();
      if (T.total) return `★ ${T.total}${rec ? ` · next: ${SHORT[rec.id]}` : ''}`;
      return rec ? `${rec.name} · win a trophy` : '';
    },
    inMatch,
    live,
    ...(overMatch ? { overMatch } : {}),
    value(key) {
      const m = tour.match();
      if (!m || !inMatch()) return fallback()[key];
      if (key === 'time') return light() || fallback().time;
      return key === 'surface' ? m.surface : m.format;
    },
    // A change that restarts (the length) or leaves (the mode) the match in play asks first.
    confirm(id) {
      if (!live()) return '';
      if (id === 'matchLength' || id === 'tour:matchLength') return RESTARTS_MATCH;
      if (id === 'mode') return LEAVES_MATCH;
      return '';
    },
    page(name) {
      if (name === 'trophies') {
        const T = tour.trophies();
        const items = T.events.map((e) => ({
          id: `trophy:${e.id}`,
          kind: 'text',
          label: e.count > 0 ? `${e.name}  ${'★'.repeat(Math.min(5, e.count))}${e.count > 5 ? ` ×${e.count}` : ''}  champion` : e.best >= 0 ? `${e.name}: best ${BEST_WORDS[e.best]}` : `${e.name}: not played yet`,
          tone: e.count > 0 ? 'good' : undefined,
        }));
        return { items, title: 'Trophies', status: trophyLine(tour) || 'Win a tournament: three matches' };
      }
      const c = tour.current;
      const m = tour.match();
      if (!c || !m) {
        const items = EVENTS.map((ev, i) => ({ id: `tour:start:${ev.id}`, label: MENU_NAME[ev.id] || ev.name, value: eventValue(ev, i), icon: 'trophy' }));
        items.push({ id: 'page:trophies', label: 'Trophies', value: `★ ${tour.trophies().total}`, icon: 'list' });
        return { items, title: 'Tournament', status: 'Three matches to a trophy' }; // (round 8: two lines at most at the menu's size)
      }
      const round = m.roundName.toLowerCase();
      const items = [];
      if (live()) {
        // the match is on: the first row takes you back to it; a restart asks first
        items.push({ id: 'tour:back', label: 'Back to the match', value: `vs ${m.opponent.surname}`, tone: 'primary', icon: 'play' });
        items.push({ id: 'tour:draw', label: 'View the draw', nav: true, icon: 'list' });
        items.push({ id: 'tour:matchLength', kind: 'choice', label: 'Match length', value: LENGTH_SHORT[m.format] + (m.formatChosen ? '' : ' (event)'), icon: 'stopwatch' });
        items.push({ id: 'tour:surface', kind: 'choice', label: 'Court', value: formatSetting('surface', m.surface) + (m.surface === m.event.surface ? ' (event)' : ''), icon: 'court' });
        items.push({ id: 'tour:restart', label: 'Restart this match', icon: 'replay' });
        items.push({ id: 'tour:leave', label: 'Leave tournament' });
        return { items, title: m.event.name, status: `${m.event.levelLabel} draw · ${ROUND_NAME[m.roundId]}` };
      }
      if (c.status === 'lost') items.push({ id: 'tour:replay', label: `Replay the ${round}`, value: `vs ${m.opponent.surname}`, tone: 'primary', icon: 'replay' });
      else items.push({ id: 'tour:play', label: `Play the ${round}`, value: `vs ${m.opponent.surname}`, tone: 'primary', icon: 'play' });
      items.push({ id: 'tour:draw', label: 'View the draw', nav: true, icon: 'list' });
      if (c.status !== 'lost') {
        items.push({ id: 'tour:matchLength', kind: 'choice', label: 'Match length', value: LENGTH_SHORT[m.format] + (m.formatChosen ? '' : ' (event)'), icon: 'stopwatch' });
        items.push({ id: 'tour:surface', kind: 'choice', label: 'Court', value: formatSetting('surface', m.surface) + (m.surface === m.event.surface ? ' (event)' : ''), icon: 'court' });
      }
      items.push({ id: 'tour:leave', label: 'Leave tournament' });
      return { items, title: m.event.name, status: `${m.event.levelLabel} draw · ${ROUND_NAME[m.roundId]} next` };
    },
    overItems() {
      const c = tour.current;
      const m = tour.match();
      if (!c) return [
        { id: 'tour:trophy', label: 'Your trophy', tone: 'primary', icon: 'trophy' },
        { id: 'page:tour', label: 'Tournament', nav: true, icon: 'trophy' },
      ];
      if (c.status === 'lost') return [
        { id: 'tour:replay', label: 'Play it again', value: `vs ${m.opponent.surname}`, tone: 'primary', icon: 'replay' },
        { id: 'tour:leave', label: 'Leave tournament' },
      ];
      return [
        { id: 'tour:play', label: 'Next match', value: `${m.roundName} vs ${m.opponent.surname}`, tone: 'primary', icon: 'play' },
        { id: 'tour:draw', label: 'View the draw', nav: true, icon: 'list' },
      ];
    },
  };
}
