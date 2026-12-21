// The pause menu's tournament rows (round 7): the `tour` provider PauseMenu
// takes (src/ui/pauseMenu.js), built over a Tournament (src/game/tournament.js).
// Pure: no DOM; main.js passes inMatch() (a tournament match is the game on)
// and fallback() (the game's own length and court, after the final).
//
//   Match page   Tournament…  "Semi-final vs Silvestre" | "Replay: QF vs Ueda" | "Club Open · start here"
//   Tournament   none on: the four events ("Beginner · Hard · ★ 2", "Club ·
//                Clay · after Club Open": recommended order, never a lock) ·
//                Trophies…; one on: Play the semi-final (vs …) · View the
//                draw · Length · Court · Leave tournament (confirms)
//   Trophies     a line per event: its trophies, or the furthest you got
//   match point  Next match · View the draw | Play it again · Leave
//                tournament | Your trophy · Tournament…
import { EVENTS, ROUND_NAME, BEST_WORDS, trophyLine } from '../game/tournament.js';
import { FORMAT_LABEL } from '../game/score.js';
import { formatSetting } from './settings.js';

const SHORT = Object.freeze({ club: 'Club Open', city: 'City', national: 'National', grand: 'Grand Final' });
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

export function tournamentMenu(tour, { inMatch = () => false, fallback = () => ({ matchLength: 'one', surface: 'hard' }) } = {}) {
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
      if (c && m) return `${c.status === 'lost' ? 'Replay' : 'Continue'}: ${m.roundName.toLowerCase()} vs ${m.opponent.surname}`;
      const rec = tour.recommended;
      const T = tour.trophies();
      if (T.total) return `★ ${T.total}${rec ? ` · next: ${SHORT[rec.id]}` : ''}`;
      return rec ? `${rec.name} · win a trophy` : '';
    },
    inMatch,
    value(key) {
      const m = tour.match();
      if (!m || !inMatch()) return fallback()[key];
      return key === 'surface' ? m.surface : m.format;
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
        const items = EVENTS.map((ev, i) => ({ id: `tour:start:${ev.id}`, label: ev.name, value: eventValue(ev, i), icon: 'trophy' }));
        items.push({ id: 'page:trophies', label: 'Trophies', value: `★ ${tour.trophies().total}`, icon: 'list' });
        return { items, title: 'Tournament', status: 'Beginner · Club · Pro · Legend draws, 3 matches to a trophy' };
      }
      const round = m.roundName.toLowerCase();
      const items = [];
      if (c.status === 'lost') items.push({ id: 'tour:replay', label: `Replay the ${round}`, value: `vs ${m.opponent.name}`, tone: 'primary', icon: 'replay' });
      else items.push({ id: 'tour:play', label: `Play the ${round}`, value: `vs ${m.opponent.name}`, tone: 'primary', icon: 'play' });
      items.push({ id: 'tour:draw', label: 'View the draw', nav: true, icon: 'list' });
      if (c.status !== 'lost') {
        items.push({ id: 'tour:matchLength', kind: 'choice', label: 'Length', value: FORMAT_LABEL[m.format] + (m.formatChosen ? '' : ' (event)'), icon: 'stopwatch' });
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
