import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGame, apply, currentActor, cloneState, stageOf } from '../src/engine/game.js';
import { botAct, botRespond, choosePartner, newBotContext } from '../src/ai/bot.js';
import { advise, adviceText, review } from '../src/coach/advisor.js';
import { describeEvent, partsToText } from '../src/ui/text.js';

// Plays bot games while asking the advisor about every single decision.
function shadowGame(levels, seed) {
  const players = levels.map((level, i) => ({ name: `Bot${i + 1}`, kind: 'bot', level, color: ['red', 'blue', 'orange', 'violet', 'mint', 'ink'][i] }));
  const state = createGame({ players, seed });
  const ctx = newBotContext(seed);
  const stages = new Set();
  let steps = 0;
  while (state.phase !== 'over' && steps < 20000) {
    const p = currentActor(state);
    const stage = stageOf(state);
    stages.add(stage);

    const a = advise(state, p);
    assert.ok(a.headline && a.headline.length > 3, `empty advice in ${stage}`);
    for (const line of adviceText(a)) {
      assert.equal(typeof line, 'string');
      assert.ok(!/undefined|NaN|\[object/.test(line), `bad advice text in ${stage}: ${line}`);
    }
    for (const k of a.picks) assert.ok(['vertex', 'edge', 'hex'].includes(k.kind) && Number.isInteger(k.id));
    if (a.action && a.action.type !== 'offer') {
      // whatever the advisor suggests must be a legal move
      const copy = cloneState(state);
      assert.doesNotThrow(() => apply(copy, a.action), `advisor suggested an illegal move in ${stage}: ${JSON.stringify(a.action)}`);
    }

    let action = botAct(state, ctx);
    if (action.type === 'offer') {
      const offer = { from: p, give: action.give, get: action.get };
      const yes = state.players.filter((O) => O.id !== p && botRespond(state, O.id, offer, ctx.rng).accept).map((O) => O.id);
      steps++;
      if (!yes.length) continue;
      action = { type: 'trade', with: choosePartner(state, yes), give: offer.give, get: offer.get };
    }
    const before = cloneState(state);
    const events = apply(state, action);
    const r = review(before, action, p);
    if (r) assert.ok(r.text && !/undefined|NaN/.test(r.text), `bad review: ${r.text}`);
    for (const e of events) {
      const parts = describeEvent(state, e, () => true);
      if (parts) assert.ok(!/undefined|NaN|\[object/.test(partsToText(state, parts)), `bad log line for ${e.t}`);
    }
    steps++;
  }
  return { state, stages };
}

test('the advisor always has legal, readable advice', () => {
  const seen = new Set();
  for (const [levels, seed] of [
    [['hard', 'medium', 'easy'], 11],
    [['hard', 'hard', 'medium', 'easy'], 12],
    [['easy', 'easy', 'easy', 'easy'], 13],
    [['hard', 'medium', 'hard', 'medium', 'easy', 'easy'], 14],
    [['hard', 'hard'], 15],
  ]) {
    const r = shadowGame(levels, seed);
    assert.equal(r.state.phase, 'over');
    for (const s of r.stages) seen.add(s);
  }
  for (const stage of ['setup-village', 'setup-road', 'preroll', 'discard', 'raid-move', 'main', 'extra']) {
    assert.ok(seen.has(stage), `never saw stage ${stage}`);
  }
});

test('the advisor only speaks for the player whose move it is', () => {
  const state = createGame({ players: [{ name: 'A', kind: 'human', color: 'red' }, { name: 'B', kind: 'bot', level: 'hard', color: 'blue' }], seed: 4 });
  const a = advise(state, 1);
  assert.equal(a.action, null);
  assert.match(a.headline, /Waiting for A/);
});

test('playing one charter while others wait explains the one-per-turn rule', () => {
  const state = createGame({ players: [{ name: 'A', kind: 'human', color: 'red' }, { name: 'B', kind: 'bot', level: 'hard', color: 'blue' }], seed: 4 });
  while (state.phase === 'setup') apply(state, advise(state, currentActor(state)).action);
  const p = currentActor(state);
  state.players[p].charters.push({ type: 'watch', turn: 0 }, { type: 'watch', turn: 0 }, { type: 'watch', turn: 0 }, { type: 'landmark', turn: 0 });
  const r = review(state, { type: 'play', card: 'watch' }, p);
  assert.match(r.text, /1 Watch card played/);
  assert.match(r.text, /allows one charter/);
  assert.match(r.text, /other 2 wait/); // the Landmark is never played, so it is not counted

  state.players[p].charters = [{ type: 'windfall', turn: 0 }];
  assert.equal(review(state, { type: 'play', card: 'windfall', res: ['grain', 'stone'] }, p), null);
});
