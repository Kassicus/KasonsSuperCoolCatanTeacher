// A plan the player sets: the coach's ranking, its moves and its trade advice
// all follow it, and a seat with no plan is judged exactly as before.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { emptyHand } from '../src/engine/constants.js';
import { createGame, apply, currentActor, cloneState, stageOf, buildSpots, canPlaceRoad, totalPoints } from '../src/engine/game.js';
import { botAct, botRespond, choosePartner, newBotContext } from '../src/ai/bot.js';
import { rankGoals, judgeOffer, suggestCounter } from '../src/ai/evaluate.js';
import { advise, adviceText, planBrief, aimOf, PLANS } from '../src/coach/advisor.js';

const KINDS = { roads: ['road-award'], towns: ['town'], villages: ['village', 'expand'], charters: ['charter'] };
const NAMES = Object.keys(KINDS);

// One step of a bot game. Returns false when the game is over.
function botStep(state, ctx) {
  if (state.phase === 'over') return false;
  const p = currentActor(state);
  let action = botAct(state, ctx);
  if (action.type === 'offer') {
    const offer = { from: p, give: action.give, get: action.get };
    const yes = state.players.filter((O) => O.id !== p && botRespond(state, O.id, offer, ctx.rng).accept).map((O) => O.id);
    if (!yes.length) return true;
    action = { type: 'trade', with: choosePartner(state, yes), give: offer.give, get: offer.get };
  }
  apply(state, action);
  return true;
}

// A position from a bot game: `p` is to build and trade, on turn `minTurn` or later.
function midGame(seed, minTurn, levels = ['hard', 'medium', 'easy']) {
  const players = levels.map((level, i) => ({ name: `Bot${i + 1}`, kind: 'bot', level, color: ['red', 'blue', 'orange', 'violet'][i] }));
  const state = createGame({ players, seed });
  const ctx = newBotContext(seed);
  for (let i = 0; i < 20000; i++) {
    if (state.phase === 'play' && state.turn.n >= minTurn && state.turn.stage === 'main') return { state, p: state.turn.player };
    if (!botStep(state, ctx)) break;
  }
  throw new Error(`seed ${seed} never reached turn ${minTurn}`);
}

const hand = (cards) => ({ ...emptyHand(), ...cards });

test('a plan puts its own kind of goal first and leaves the rest in order', () => {
  for (const seed of [21, 22, 23, 24]) {
    for (const turn of [5, 14, 26]) {
      const { state, p } = midGame(seed, turn);
      const base = rankGoals(state, p);
      assert.ok(base.every((g) => !('planned' in g) && !('wins' in g)), 'a seat with no plan carries no plan marks');

      for (const plan of NAMES) {
        state.players[p].plan = plan;
        const goals = rankGoals(state, p);
        const where = `seed ${seed}, turn ${turn}, plan ${plan}`;
        for (const g of goals) assert.equal(!!g.planned, KINDS[plan].includes(g.kind), `${where}: ${g.kind} marked wrongly`);

        const rest = goals.filter((g) => !g.wins);
        const firstOther = rest.findIndex((g) => !g.planned);
        const lastMine = rest.map((g) => !!g.planned).lastIndexOf(true);
        if (firstOther >= 0 && lastMine >= 0) assert.ok(lastMine < firstOther, `${where}: a goal outside the plan came before one inside it`);
        for (const group of [rest.filter((g) => g.planned), rest.filter((g) => !g.planned)]) {
          for (let i = 1; i < group.length; i++) assert.ok(group[i - 1].score >= group[i].score, `${where}: goals out of score order`);
        }

        const mine = goals.filter((g) => g.planned);
        if (plan === 'towns') assert.equal(mine.length > 0, buildSpots(state, p).towns.length > 0, `${where}: a town goal for every village that can be upgraded`);
        if (plan === 'charters') assert.equal(mine.length > 0, state.deck.length > 0, where);
      }

      state.players[p].plan = null;
      assert.deepEqual(rankGoals(state, p), base, 'clearing the plan restores the original ranking');
    }
  }
});

test('a road plan names a road to build even when the Great Road is far off', () => {
  let far = 0;
  for (const seed of [31, 32, 33, 34, 35]) {
    const { state, p } = midGame(seed, 3);
    const P = state.players[p];
    const hadOne = rankGoals(state, p).some((g) => g.kind === 'road-award');
    P.plan = 'roads';
    const top = rankGoals(state, p)[0];
    assert.equal(top.kind, 'road-award', `seed ${seed}: the road plan has no road goal`);
    assert.ok(top.planned);
    assert.ok(canPlaceRoad(state, p, top.step.edge), `seed ${seed}: the road it names cannot be built`);
    assert.ok(top.roads >= 1 && top.roads <= 15 - P.roads.length);
    assert.deepEqual(top.cost, { timber: top.roads, clay: top.roads });
    if (!hadOne) far++;
  }
  assert.ok(far > 0, 'no position where the Great Road was out of the ordinary ranking, so the test proved nothing');
});

test('trade advice follows the plan', () => {
  const { state, p } = midGame(41, 4);
  const P = state.players[p];
  const q = state.players.find((O) => O.id !== p).id;
  P.charters = [];
  P.hand = hand({ clay: 1, wool: 2, grain: 2 });

  // a swap that brings in timber for wool
  const timberForWool = { from: q, give: hand({ timber: 1 }), get: hand({ wool: 1 }) };
  P.plan = 'roads';
  assert.equal(judgeOffer(state, p, timberForWool).accept, true, 'timber helps a road plan');
  P.plan = 'towns';
  assert.equal(judgeOffer(state, p, timberForWool).accept, false, 'timber does nothing for a town plan');

  // the same offer on the table, two different cards worth asking for
  const offer = { from: q, give: hand({ timber: 1, stone: 1 }), get: hand({ wool: 2 }) };
  P.plan = 'roads';
  assert.deepEqual(Object.keys(suggestCounter(state, p, offer).get), ['timber']);
  P.plan = 'towns';
  assert.deepEqual(Object.keys(suggestCounter(state, p, offer).get), ['stone']);
});

test('the best move follows the plan', () => {
  const { state, p } = midGame(42, 4);
  const P = state.players[p];
  P.charters = [];
  P.hand = hand({ timber: 1, clay: 1, grain: 2, stone: 3 }); // affords a road or a town, not both kinds of plan at once
  assert.ok(buildSpots(state, p).towns.length > 0 && buildSpots(state, p).roads.length > 0);

  P.plan = 'roads';
  let a = advise(state, p);
  assert.equal(a.action.type, 'road', `with a road plan: ${a.headline}`);
  assert.match(adviceText(a).join(' '), /your plan/i);

  P.plan = 'towns';
  a = advise(state, p);
  assert.equal(a.action.type, 'town', `with a town plan: ${a.headline}`);
  assert.match(adviceText(a).join(' '), /your plan/i);

  const aim = aimOf(state, p);
  assert.equal(aim.plan, 'towns');
  assert.ok(aim.planned);
  assert.match(aim.title, /town/);
});

test('a move that wins the game comes before the plan', () => {
  const { state, p } = midGame(43, 4);
  const P = state.players[p];
  P.charters = [];
  P.hand = hand({ timber: 1, clay: 1, grain: 2, stone: 3 });
  state.target = totalPoints(state, p) + 1; // one point from winning
  P.plan = 'roads';
  const a = advise(state, p);
  assert.equal(a.action.type, 'town', a.headline);
  assert.match(adviceText(a).join(' '), /wins/i);
});

test('setting a plan is explained, including when it has nothing to offer', () => {
  const { state, p } = midGame(44, 6);
  const P = state.players[p];
  assert.deepEqual(Object.keys(PLANS), NAMES);
  for (const plan of NAMES) {
    P.plan = plan;
    const lines = planBrief(state, p);
    assert.ok(lines.length >= 2, `${plan}: too little said`);
    for (const l of lines) assert.ok(typeof l === 'string' && !/undefined|NaN|\[object/.test(l), `${plan}: ${l}`);
  }
  P.plan = null;
  assert.match(planBrief(state, p).join(' '), /strongest|best/i);

  // every village already upgraded: a town plan has no move
  for (const v of P.villages) state.vOwner[v].t = 'town';
  P.towns = [...P.towns, ...P.villages];
  P.villages = [];
  P.plan = 'towns';
  const goals = rankGoals(state, p);
  assert.ok(!goals.some((g) => g.planned));
  assert.match(planBrief(state, p).join(' '), /no village/i);
  const aim = aimOf(state, p);
  assert.equal(aim.planned, false);
});

test('every plan keeps the advice legal and readable through a whole game', () => {
  NAMES.forEach((plan, i) => {
    const seed = 50 + i;
    const players = ['hard', 'hard', 'medium', 'easy'].map((level, k) => ({ name: `Bot${k + 1}`, kind: 'bot', level, color: ['red', 'blue', 'orange', 'violet'][k] }));
    const state = createGame({ players, seed });
    state.players[0].plan = plan; // seat 1 plays the whole game to this plan
    const ctx = newBotContext(seed);
    let planned = 0;
    for (let steps = 0; steps < 20000 && state.phase !== 'over'; steps++) {
      if (currentActor(state) === 0) {
        const stage = stageOf(state);
        const a = advise(state, 0);
        for (const line of adviceText(a)) assert.ok(!/undefined|NaN|\[object/.test(line), `${plan}, ${stage}: ${line}`);
        if (a.action && a.action.type !== 'offer') {
          const copy = cloneState(state);
          assert.doesNotThrow(() => apply(copy, a.action), `${plan}, ${stage}: illegal advice ${JSON.stringify(a.action)}`);
        }
        if (stage === 'main' && rankGoals(state, 0)[0]?.planned) planned++;
        for (const l of planBrief(state, 0)) assert.ok(!/undefined|NaN|\[object/.test(l), `${plan}: ${l}`);
      }
      botStep(state, ctx);
    }
    assert.equal(state.phase, 'over', `${plan}: the game did not finish`);
    assert.ok(planned > 0, `${plan}: the plan never had a goal on top`);
  });
});
