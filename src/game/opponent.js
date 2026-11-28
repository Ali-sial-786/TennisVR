// The one place the game touches the AI brain's module, so swapping or
// upgrading the brain never ripples through game.js.
import { StandInAI } from './standInAI.js';

export function createOpponent(opts) {
  return new StandInAI(opts);
}
