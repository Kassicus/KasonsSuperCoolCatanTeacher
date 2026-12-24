// The table's flow: nothing a bot does to a person's seat goes by unseen, and
// a person can always answer a bot's offer with a counter-offer.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RES, emptyHand, handSize } from '../src/engine/constants.js';
import { currentActor } from '../src/engine/game.js';
import { judgeOffer, suggestCounter } from '../src/ai/evaluate.js';
import { advise } from '../src/coach/advisor.js';
import { ui, SPEEDS } from '../src/ui/store.js';
import { act, startGame, sendCounter } from '../src/ui/flow.js';

SPEEDS.test = 1; // bots move at once
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function table(seed, kinds) {
  ui.settings = { speed: 'test', review: false, values: true, alerts: 'all' };
  ui.render = () => {};
  startGame({
    seed,
    target: 10,
    players: kinds.map((k, i) => (k === 'human' ? { name: 'You', kind: 'human', color: 'blue' } : { name: `Bot${i}`, kind: 'bot', level: k, color: 'red' })),
  });
  return ui.game;
}

// Wait until the table needs the person: a dialog is up, it is their move, or the game ended.
async function idle() {
  for (let i = 0; i < 4000; i++) {
    const g = ui.game;
    if (ui.dialog || g.phase === 'over') return;
    if (!ui.busy && g.players[currentActor(g)].kind === 'human') return;
    await sleep(2);
  }
  throw new Error('the table never came back to the player');
}

const holds = (hand, cards) => RES.every((r) => (cards[r] || 0) <= hand[r]);

// An agreed swap is applied as soon as the dialog closes, before any bot moves again.
async function swapped(hand, before) {
  for (let i = 0; i < 50 && RES.every((r) => hand[r] === before[r]); i++) await Promise.resolve();
}

test('a person sees every change to their hand, and can counter any offer', async () => {
  const me = 3; // last to place, like a new player's first game
  const g = table(20261, ['medium', 'easy', 'hard', 'human']);
  const P = g.players[me];
  let seen = { ...P.hand }; // the hand as the person last saw it
  const titles = [];
  let unaffordable = 0;
  let countered = 0;
  let deals = 0;

  for (let step = 0; step < 6000 && g.phase !== 'over'; step++) {
    await idle();
    if (g.phase === 'over') break;
    const d = ui.dialog;

    if (d && d.type === 'notice') {
      assert.ok(d.items.length > 0);
      for (const item of d.items) assert.ok(!/undefined|NaN|\[object/.test(item.html), `bad notice: ${item.html}`);
      titles.push(d.title);
      seen = { ...P.hand };
      d.done();
      continue;
    }

    if (d && d.type === 'offer') {
      assert.equal(d.to, me);
      assert.deepEqual(P.hand, seen, 'the hand changed without a notice before this offer');
      const can = holds(P.hand, d.get);
      if (!can) unaffordable++;
      const idea = suggestCounter(g, me, { give: d.give, get: d.get });
      if (idea) {
        countered++;
        d.counter = { give: { ...emptyHand(), ...idea.give }, get: { ...emptyHand(), ...idea.get } };
        assert.ok(holds(P.hand, d.counter.give), 'the coach suggested paying with cards the player lacks');
        const before = { ...P.hand };
        const ans = sendCounter(d);
        if (ans.accept) {
          deals++;
          await swapped(P.hand, before);
          for (const r of RES) assert.equal(P.hand[r], before[r] - d.counter.give[r] + d.counter.get[r], `counter trade moved the wrong ${r}`);
        } else {
          assert.equal(ui.dialog, d, 'a refused counter leaves the offer open');
          assert.ok(d.reply && d.reply.reason);
          d.answer(false);
        }
      } else if (can && judgeOffer(g, me, { from: d.from, give: d.give, get: d.get }).accept) {
        const before = { ...P.hand };
        d.answer(true);
        await swapped(P.hand, before);
        for (const r of RES) assert.equal(P.hand[r], before[r] - d.get[r] + d.give[r], `accepted trade moved the wrong ${r}`);
      } else {
        d.answer(false);
      }
      seen = { ...P.hand };
      continue;
    }

    // the person's own move, chosen by the advisor
    assert.equal(currentActor(g), me);
    if (!d) assert.deepEqual(P.hand, seen, `turn ${g.turn ? g.turn.n : 'setup'}: the hand changed without a notice`);
    const a = advise(g, me);
    let action = a.action;
    if (!action || action.type === 'offer') action = g.turn && g.turn.stage === 'main' ? { type: 'end' } : action;
    assert.ok(action, 'the advisor had no move');
    assert.ok(act(action), `the move was refused: ${JSON.stringify(action)}`);
    // a notice raised by the player's own move (their starting cards) is already on screen
    if (!(ui.dialog && ui.dialog.type === 'notice')) seen = { ...P.hand };
  }

  assert.equal(g.phase, 'over', 'the game did not finish');
  assert.equal(titles[0], 'Starting cards');
  assert.ok(titles.some((t) => /rolled/.test(t)), 'no notice for cards collected on a bot\'s roll');
  assert.ok(titles.some((t) => /raiders/.test(t)), 'no notice for the raiders');
  assert.ok(unaffordable > 0, 'the player was never shown an offer they could not afford');
  assert.ok(countered > 0, 'the player never had a counter to make');
  assert.ok(deals > 0, 'no bot ever agreed to a counter-offer');
});

test('with notices switched off the game does not stop', async () => {
  const g = table(7, ['easy', 'human']);
  ui.settings.alerts = 'off';
  for (let step = 0; step < 400 && g.phase === 'setup'; step++) {
    await idle();
    assert.equal(ui.dialog, null);
    act(advise(g, 1).action);
  }
  assert.equal(g.phase, 'play');
  assert.ok(handSize(g.players[1].hand) > 0);
});
