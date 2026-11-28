// The one place the game touches the AI brain's module, so swapping or
// upgrading the brain never ripples through game.js.
import { AIPlayer } from '../ai/aiPlayer.js';

export function createOpponent(opts) {
  return new AIPlayer(opts);
}
