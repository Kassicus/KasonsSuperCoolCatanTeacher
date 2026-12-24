// Headless bot-vs-bot games, for tests and for checking that the difficulty
// levels really are ordered easy < medium < hard.

import { createGame, apply, currentActor, checkInvariants } from '../engine/game.js';
import { botAct, botRespond, choosePartner, newBotContext } from './bot.js';

export function playBotGame({ levels, seed, maxActions = 20000, check = false }) {
  const players = levels.map((level, i) => ({ name: `${level}-${i + 1}`, kind: 'bot', level, color: `c${i}` }));
  const state = createGame({ players, seed });
  const ctx = newBotContext(seed ^ 0x51ed270b);
  let actions = 0;
  let trades = 0;
  while (state.phase !== 'over' && actions < maxActions) {
    const p = currentActor(state);
    let action = botAct(state, ctx);
    if (action.type === 'offer') {
      const offer = { from: p, give: action.give, get: action.get };
      const yes = state.players
        .filter((O) => O.id !== p)
        .filter((O) => botRespond(state, O.id, offer, ctx.rng).accept)
        .map((O) => O.id);
      actions++;
      if (yes.length === 0) continue;
      action = { type: 'trade', with: choosePartner(state, yes), give: offer.give, get: offer.get };
      trades++;
    }
    apply(state, action);
    actions++;
    if (check && actions % 25 === 0) {
      const problems = checkInvariants(state);
      if (problems.length) throw new Error(`Invariants broken (seed ${seed}): ${problems.join('; ')}`);
    }
  }
  return { state, actions, trades, finished: state.phase === 'over' };
}
