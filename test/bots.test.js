import { test } from 'node:test';
import assert from 'node:assert/strict';

import { playBotGame } from '../src/ai/sim.js';
import { totalPoints, checkInvariants } from '../src/engine/game.js';

test('bot games finish cleanly at every player count', () => {
  const tables = [
    ['hard', 'medium'],
    ['hard', 'medium', 'easy'],
    ['hard', 'hard', 'medium', 'easy'],
    ['hard', 'medium', 'easy', 'hard', 'medium'],
    ['hard', 'hard', 'medium', 'medium', 'easy', 'easy'],
  ];
  for (const levels of tables) {
    for (let i = 0; i < 6; i++) {
      const { state, finished } = playBotGame({ levels, seed: 300 + i * 17 + levels.length, check: true });
      assert.ok(finished, `${levels.length}-player game did not finish (seed ${300 + i * 17 + levels.length})`);
      assert.deepEqual(checkInvariants(state), []);
      assert.ok(totalPoints(state, state.winner) >= state.target);
    }
  }
});

test('harder bots win more often', () => {
  let hard = 0;
  let medium = 0;
  const games = 40;
  for (let i = 0; i < games; i++) {
    const levels = i % 2 ? ['hard', 'medium', 'hard', 'medium'] : ['medium', 'hard', 'medium', 'hard'];
    const { state } = playBotGame({ levels, seed: 9100 + i });
    if (state.players[state.winner].level === 'hard') hard++;
    else medium++;
  }
  assert.ok(hard > medium, `hard won ${hard}, medium won ${medium}`);

  let beatsEasy = 0;
  for (let i = 0; i < 20; i++) {
    const levels = ['easy', 'easy', 'easy', 'easy'];
    levels[i % 4] = 'medium';
    const { state } = playBotGame({ levels, seed: 9500 + i });
    if (state.players[state.winner].level === 'medium') beatsEasy++;
  }
  assert.ok(beatsEasy >= 15, `medium beat three easy bots only ${beatsEasy}/20 times`);
});
