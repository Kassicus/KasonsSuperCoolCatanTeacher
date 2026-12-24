import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RES, TERRAIN, BOARDS, PIPS, emptyHand, handSize } from '../src/engine/constants.js';
import { buildBoard } from '../src/engine/board.js';
import { rand, randInt } from '../src/engine/rng.js';
import {
  createGame,
  apply,
  listActions,
  currentActor,
  stageOf,
  checkInvariants,
  roadLength,
  updateRoadAward,
  publicPoints,
  totalPoints,
  tradeRatio,
  RuleError,
} from '../src/engine/game.js';

const seats = (n) =>
  Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, kind: 'bot', level: 'easy', color: `c${i}` }));

function randomDiscard(state, p, rng) {
  const hand = { ...state.players[p].hand };
  const due = Math.floor(handSize(hand) / 2);
  const cards = emptyHand();
  for (let i = 0; i < due; i++) {
    const pool = RES.filter((r) => hand[r] > 0);
    const r = pool[randInt(rng, pool.length)];
    hand[r]--;
    cards[r]++;
  }
  return cards;
}

// Plays a whole game with uniformly random legal moves.
function randomPlayout(n, seed, maxSteps = 60000) {
  const state = createGame({ players: seats(n), seed });
  const rng = { rng: seed ^ 0x9e3779b9 };
  let steps = 0;
  while (state.phase !== 'over' && steps < maxSteps) {
    const acts = listActions(state);
    assert.ok(acts.length > 0, `no legal actions in stage ${stageOf(state)}`);
    let a = acts[randInt(rng, acts.length)];
    // bias towards ending the turn so games make progress
    if (stageOf(state) === 'main' && rand(rng) < 0.35) a = { type: 'end' };
    if (a.type === 'discard') a = { type: 'discard', player: a.player, cards: randomDiscard(state, a.player, rng) };
    apply(state, a);
    steps++;
    if (steps % 50 === 0) {
      const problems = checkInvariants(state);
      assert.deepEqual(problems, [], `invariants broken at step ${steps} (seed ${seed})`);
    }
  }
  assert.deepEqual(checkInvariants(state), []);
  return { state, steps };
}

test('standard board has the right shape', () => {
  const b = buildBoard('standard', { rng: 1 });
  assert.equal(b.hexes.length, 19);
  assert.equal(b.vertices.length, 54);
  assert.equal(b.edges.length, 72);
  assert.equal(b.coast.length, 30);
  assert.equal(b.ports.length, 9);
  assert.ok(b.vertices.every((v) => v.adj.length >= 2 && v.adj.length <= 3));
  assert.ok(b.vertices.every((v) => v.hexes.length >= 1 && v.hexes.length <= 3));
});

test('large board has the right shape', () => {
  const b = buildBoard('large', { rng: 7 });
  assert.equal(b.hexes.length, 30);
  assert.equal(b.coast.length, 38);
  assert.equal(b.ports.length, 11);
  assert.equal(b.hexes.filter((h) => h.terrain === 'waste').length, 2);
});

test('boards never put 6 and 8 side by side, and ports never share a spot', () => {
  for (const kind of ['standard', 'large']) {
    for (let seed = 1; seed <= 200; seed++) {
      const b = buildBoard(kind, { rng: seed });
      const hot = (n) => n === 6 || n === 8;
      for (const h of b.hexes) {
        if (!hot(h.number)) continue;
        for (const o of h.neighbors) assert.ok(!hot(b.hexes[o].number), `${kind} seed ${seed}`);
      }
      const used = new Set();
      for (const p of b.ports) {
        for (const v of p.vertices) {
          assert.ok(!used.has(v), `${kind} seed ${seed}: two ports share a spot`);
          used.add(v);
        }
      }
      const numbers = b.hexes.map((h) => h.number).filter(Boolean).sort((x, y) => x - y);
      assert.deepEqual(numbers, BOARDS[kind].numbers.slice().sort((x, y) => x - y));
      const pips = numbers.reduce((s, n) => s + PIPS[n], 0);
      assert.equal(pips, kind === 'standard' ? 58 : 88);
    }
  }
});

test('the same seed always gives the same board', () => {
  const a = buildBoard('standard', { rng: 42 });
  const b = buildBoard('standard', { rng: 42 });
  assert.deepEqual(a.hexes.map((h) => [h.terrain, h.number]), b.hexes.map((h) => [h.terrain, h.number]));
});

test('setup runs in snake order and the second village pays out', () => {
  const state = createGame({ players: seats(3), seed: 5 });
  const order = [];
  while (state.phase === 'setup') {
    const acts = listActions(state);
    if (stageOf(state) === 'setup-village') order.push(currentActor(state));
    apply(state, acts[0]);
  }
  assert.deepEqual(order, [0, 1, 2, 2, 1, 0]);
  for (const P of state.players) {
    assert.equal(P.villages.length, 2);
    assert.equal(P.roads.length, 2);
    assert.ok(handSize(P.hand) <= 3);
  }
  assert.equal(state.phase, 'play');
  assert.equal(currentActor(state), 0);
  assert.equal(stageOf(state), 'preroll');
  assert.deepEqual(checkInvariants(state), []);
});

test('the second village pays one card for every tile it touches', () => {
  let doubles = 0;
  let coastal = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const n = 2 + (seed % 5);
    const state = createGame({ players: seats(n), seed });
    const rng = { rng: seed * 31 + 7 };
    while (state.phase === 'setup') {
      const acts = listActions(state);
      const a = acts[randInt(rng, acts.length)];
      const p = currentActor(state);
      const second = stageOf(state) === 'setup-village' && state.setup.index >= n;
      const before = { ...state.players[p].hand };
      const events = apply(state, a);
      if (!second) {
        if (a.type === 'village') assert.deepEqual(state.players[p].hand, before, 'the first village pays nothing');
        continue;
      }
      const want = emptyHand();
      const tiles = state.board.vertices[a.vertex].hexes;
      for (const h of tiles) {
        const r = TERRAIN[state.board.hexes[h].terrain];
        if (r) want[r]++;
      }
      const got = emptyHand();
      for (const r of RES) got[r] = state.players[p].hand[r] - before[r];
      assert.deepEqual(got, want, `seed ${seed}: wrong starting cards`);
      if (handSize(want) > 0) assert.deepEqual(events.find((e) => e.t === 'gain' && e.why === 'setup').res, want);
      // two tiles of the same kind pay two of that card, so the hand need not hold three different ones
      if (RES.some((r) => want[r] >= 2)) doubles++;
      if (tiles.length < 3) coastal++;
    }
  }
  assert.ok(doubles > 0, 'never saw a spot touching two tiles of one kind');
  assert.ok(coastal > 0, 'never saw a spot on the coast');
});

test('illegal moves are rejected without changing anything', () => {
  const state = createGame({ players: seats(3), seed: 9 });
  const first = listActions(state)[0];
  apply(state, first);
  const before = JSON.stringify({ ...state, board: null });
  assert.throws(() => apply(state, { type: 'village', vertex: first.vertex }), RuleError);
  assert.throws(() => apply(state, { type: 'roll' }), RuleError);
  assert.throws(() => apply(state, { type: 'road', edge: 9999 }), RuleError);
  assert.equal(JSON.stringify({ ...state, board: null }), before);
});

test('a 7 makes big hands discard half and moves the raiders', () => {
  const state = createGame({ players: seats(3), seed: 11 });
  while (state.phase === 'setup') apply(state, listActions(state)[0]);
  // hand player 1 nine cards straight from the bank
  const P = state.players[1];
  for (const r of RES) {
    state.bank[r] += P.hand[r];
    P.hand[r] = 0;
  }
  P.hand.wool = 9;
  state.bank.wool -= 9;
  apply(state, { type: 'roll', dice: [3, 4] });
  assert.equal(stageOf(state), 'discard');
  assert.equal(currentActor(state), 1);
  assert.throws(() => apply(state, { type: 'discard', player: 1, cards: { wool: 3 } }), RuleError);
  apply(state, { type: 'discard', player: 1, cards: { wool: 4 } });
  assert.equal(P.hand.wool, 5);
  assert.equal(stageOf(state), 'raid-move');
  assert.throws(() => apply(state, { type: 'raid', hex: state.raiders }), RuleError);
  const target = state.board.hexes.find((h) => h.id !== state.raiders).id;
  apply(state, { type: 'raid', hex: target });
  assert.ok(['main', 'raid-steal'].includes(stageOf(state)));
  assert.deepEqual(checkInvariants(state), []);
});

test('the raiders stop a tile from producing', () => {
  const state = createGame({ players: seats(2), seed: 21 });
  while (state.phase === 'setup') apply(state, listActions(state)[0]);
  const v = state.players[0].villages[0];
  const hex = state.board.vertices[v].hexes.map((h) => state.board.hexes[h]).find((h) => h.number);
  state.raiders = hex.id;
  const before = handSize(state.players[0].hand);
  // roll that tile's number; only tiles other than the raided one may pay player 0
  const others = state.board.hexes.filter(
    (h) => h.number === hex.number && h.id !== hex.id && h.vertices.some((x) => state.vOwner[x]?.p === 0)
  );
  const a = Math.min(6, hex.number - 1);
  apply(state, { type: 'roll', dice: [a, hex.number - a] });
  if (others.length === 0) assert.equal(handSize(state.players[0].hand), before);
  assert.ok(state.stats.blocked[0] >= 1);
});

test('charters cannot be played on the turn they are bought, and only one per turn', () => {
  const state = createGame({ players: seats(2), seed: 3 });
  while (state.phase === 'setup') apply(state, listActions(state)[0]);
  const P = state.players[0];
  const grant = (res) => {
    for (const r in res) {
      P.hand[r] += res[r];
      state.bank[r] -= res[r];
    }
  };
  state.deck.push('watch', 'watch');
  // keep the invariant honest: two extra cards came from nowhere, so remove two from the bottom
  state.deck.splice(0, 2);
  apply(state, { type: 'roll', dice: [1, 1] });
  grant({ wool: 2, grain: 2, stone: 2 });
  apply(state, { type: 'buy' });
  apply(state, { type: 'buy' });
  assert.throws(() => apply(state, { type: 'play', card: 'watch' }), RuleError);
  apply(state, { type: 'end' });
  apply(state, { type: 'roll', dice: [1, 1] });
  apply(state, { type: 'end' });
  apply(state, { type: 'play', card: 'watch' });
  assert.equal(stageOf(state), 'raid-move');
  apply(state, { type: 'raid', hex: state.board.hexes.find((h) => h.id !== state.raiders).id });
  if (stageOf(state) === 'raid-steal') apply(state, { type: 'steal', from: 1 });
  assert.equal(stageOf(state), 'preroll');
  assert.throws(() => apply(state, { type: 'play', card: 'watch' }), RuleError);
  assert.equal(P.played.watch, 1);
});

test('road length follows the longest chain and is cut by an enemy village', () => {
  const state = createGame({ players: seats(2), seed: 13 });
  const { board } = state;
  // lay a straight chain of five roads for player 0 by walking the graph
  const path = [0];
  const seen = new Set([0]);
  while (path.length < 6) {
    const next = board.vertices[path[path.length - 1]].adj.find((v) => !seen.has(v));
    path.push(next);
    seen.add(next);
  }
  for (let i = 0; i < 5; i++) {
    const e = board.edges.find((E) => (E.a === path[i] && E.b === path[i + 1]) || (E.b === path[i] && E.a === path[i + 1]));
    state.eOwner[e.id] = 0;
    state.players[0].roads.push(e.id);
  }
  assert.equal(roadLength(state, 0), 5);
  updateRoadAward(state);
  assert.equal(state.awards.road.holder, 0);
  assert.equal(publicPoints(state, 0), 2);
  // an enemy village in the middle splits it 2 + 3
  state.vOwner[path[2]] = { p: 1, t: 'village' };
  state.players[1].villages.push(path[2]);
  assert.equal(roadLength(state, 0), 3);
  updateRoadAward(state);
  assert.equal(state.awards.road.holder, null);
});

test('ports improve the bank rate', () => {
  const state = createGame({ players: seats(2), seed: 17 });
  const any = state.board.ports.find((p) => p.type === 'any');
  const wool = state.board.ports.find((p) => p.type === 'wool');
  assert.equal(tradeRatio(state, 0, 'wool'), 4);
  state.vOwner[any.vertices[0]] = { p: 0, t: 'village' };
  state.players[0].villages.push(any.vertices[0]);
  assert.equal(tradeRatio(state, 0, 'wool'), 3);
  state.vOwner[wool.vertices[0]] = { p: 0, t: 'village' };
  state.players[0].villages.push(wool.vertices[0]);
  assert.equal(tradeRatio(state, 0, 'wool'), 2);
  assert.equal(tradeRatio(state, 0, 'grain'), 3);
});

test('random games stay consistent for every player count', () => {
  let finished = 0;
  let total = 0;
  for (let n = 2; n <= 6; n++) {
    for (let i = 0; i < 12; i++) {
      const { state } = randomPlayout(n, 1000 * n + i);
      total++;
      if (state.phase === 'over') {
        finished++;
        assert.ok(totalPoints(state, state.winner) >= state.target);
        assert.equal(state.winner, state.turn.player);
      }
    }
  }
  // random play is slow to win, but most games should still reach an end
  assert.ok(finished > total * 0.5, `only ${finished}/${total} random games finished`);
});
