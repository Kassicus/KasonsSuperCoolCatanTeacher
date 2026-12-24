// Sixfold rules engine.
//
// `createGame(config)` returns a plain, JSON-serialisable state object.
// `apply(state, action)` validates an action, mutates the state and returns a
// list of events describing what happened (for the log and animations).
// Nothing in here touches the DOM, so the same code runs in Node for tests.

import {
  RES,
  TERRAIN,
  COST,
  PIECES,
  BOARDS,
  HAND_LIMIT,
  ROAD_AWARD_MIN,
  WATCH_AWARD_MIN,
  emptyHand,
  handSize,
} from './constants.js';
import { buildBoard } from './board.js';
import { randInt, shuffle, randomSeed } from './rng.js';

export class RuleError extends Error {}
const fail = (msg) => {
  throw new RuleError(msg);
};

// ---------------------------------------------------------------- creation

export function boardKindFor(playerCount, choice = 'auto') {
  if (choice && choice !== 'auto') return choice;
  return playerCount >= 5 ? 'large' : 'standard';
}

export function createGame(config) {
  const n = config.players.length;
  if (n < 2 || n > 6) fail('Sixfold needs 2 to 6 players.');
  const seed = (config.seed ?? randomSeed()) >>> 0;
  const kind = boardKindFor(n, config.board);
  const spec = BOARDS[kind];

  const state = { v: 1, seed, rng: seed };
  // The board is always the first thing drawn from the seed, so a preview built
  // from the same seed shows exactly the board the game will use.
  state.board = buildBoard(kind, state);

  const seats = config.players.map((p) => ({ ...p }));
  if (config.shuffleSeats) shuffle(state, seats);
  state.players = seats.map((p, id) => ({
    id,
    name: p.name,
    kind: p.kind, // 'human' | 'bot'
    level: p.kind === 'bot' ? p.level || 'medium' : null,
    color: p.color,
    hand: emptyHand(),
    charters: [], // { type, turn } - turn it was bought on
    played: { watch: 0, survey: 0, windfall: 0, corner: 0 },
    roads: [],
    villages: [],
    towns: [],
  }));

  state.target = config.target ?? 10;
  state.extraBuild = config.extraBuild ?? n >= 5;
  state.vOwner = state.board.vertices.map(() => null); // { p, t: 'village' | 'town' }
  state.eOwner = state.board.edges.map(() => null); // player id

  const wastes = state.board.hexes.filter((h) => h.terrain === 'waste');
  state.raiders = wastes[randInt(state, wastes.length)].id;

  state.bank = emptyHand();
  for (const r of RES) state.bank[r] = spec.bank;
  state.deck = [];
  for (const [type, count] of Object.entries(spec.deck)) for (let i = 0; i < count; i++) state.deck.push(type);
  shuffle(state, state.deck);

  const order = state.players.map((p) => p.id);
  state.phase = 'setup';
  state.setup = { order: [...order, ...order.slice().reverse()], index: 0, step: 'village', lastVertex: null };
  state.turn = null;
  state.awards = { road: { holder: null, length: 0 }, watch: { holder: null, count: 0 } };
  state.roadLen = state.players.map(() => 0);
  state.winner = null;
  state.stats = {
    rolls: { 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 11: 0, 12: 0 },
    gained: state.players.map(() => emptyHand()),
    blocked: state.players.map(() => 0),
  };
  return state;
}

// Deep copy that shares the (immutable) board.
export function cloneState(state) {
  const { board, ...rest } = state;
  return { ...structuredClone(rest), board };
}

// ---------------------------------------------------------------- queries

export function stageOf(state) {
  if (state.phase === 'setup') return state.setup.step === 'village' ? 'setup-village' : 'setup-road';
  if (state.phase === 'over') return 'over';
  return state.turn.stage;
}

// Whose decision is the game waiting for?
export function currentActor(state) {
  if (state.phase === 'setup') return state.setup.order[state.setup.index];
  if (state.phase === 'over') return null;
  const t = state.turn;
  if (t.stage === 'discard') return t.discardQueue[0];
  if (t.stage === 'extra') return t.extraQueue[0];
  return t.player;
}

export function canAfford(hand, cost) {
  for (const r in cost) if ((hand[r] || 0) < cost[r]) return false;
  return true;
}

export function missingFor(hand, cost) {
  const m = {};
  let total = 0;
  for (const r in cost) {
    const d = cost[r] - (hand[r] || 0);
    if (d > 0) {
      m[r] = d;
      total += d;
    }
  }
  return { missing: m, total };
}

export function canPlaceVillage(state, p, v, { setup = false } = {}) {
  if (state.vOwner[v]) return false;
  const V = state.board.vertices[v];
  for (const a of V.adj) if (state.vOwner[a]) return false; // distance rule
  if (setup) return true;
  return V.edges.some((e) => state.eOwner[e] === p);
}

export function canPlaceRoad(state, p, e, { fromVertex = null } = {}) {
  if (state.eOwner[e] !== null) return false;
  const E = state.board.edges[e];
  if (fromVertex !== null) return E.a === fromVertex || E.b === fromVertex;
  for (const v of [E.a, E.b]) {
    const o = state.vOwner[v];
    if (o && o.p === p) return true;
    if (o) continue; // someone else's building blocks the way through
    if (state.board.vertices[v].edges.some((x) => x !== e && state.eOwner[x] === p)) return true;
  }
  return false;
}

// Where could this player build, ignoring cost?
export function buildSpots(state, p) {
  const P = state.players[p];
  const { board } = state;
  return {
    roads: P.roads.length < PIECES.road ? board.edges.filter((e) => canPlaceRoad(state, p, e.id)).map((e) => e.id) : [],
    villages:
      P.villages.length < PIECES.village
        ? board.vertices.filter((v) => canPlaceVillage(state, p, v.id)).map((v) => v.id)
        : [],
    towns: P.towns.length < PIECES.town ? P.villages.slice() : [],
  };
}

export function setupVillageSpots(state) {
  return state.board.vertices.filter((v) => canPlaceVillage(state, -1, v.id, { setup: true })).map((v) => v.id);
}

export function playerPorts(state, p) {
  const P = state.players[p];
  const set = new Set();
  for (const v of [...P.villages, ...P.towns]) {
    const port = state.board.vertices[v].port;
    if (port) set.add(port);
  }
  return set;
}

export function tradeRatio(state, p, res) {
  const ports = playerPorts(state, p);
  if (ports.has(res)) return 2;
  if (ports.has('any')) return 3;
  return 4;
}

export function raidTargets(state, p, hex) {
  const set = new Set();
  for (const v of state.board.hexes[hex].vertices) {
    const o = state.vOwner[v];
    if (o && o.p !== p && handSize(state.players[o.p].hand) > 0) set.add(o.p);
  }
  return [...set];
}

export function publicPoints(state, p) {
  const P = state.players[p];
  return (
    P.villages.length +
    2 * P.towns.length +
    (state.awards.road.holder === p ? 2 : 0) +
    (state.awards.watch.holder === p ? 2 : 0)
  );
}

export const landmarkCount = (state, p) => state.players[p].charters.filter((c) => c.type === 'landmark').length;

export const totalPoints = (state, p) => publicPoints(state, p) + landmarkCount(state, p);

// Charter types this player may play right now, with how many of each.
export function playableCharters(state, p) {
  const out = {};
  if (state.phase !== 'play') return out;
  const t = state.turn;
  if (t.player !== p || t.charterPlayed || (t.stage !== 'preroll' && t.stage !== 'main')) return out;
  const P = state.players[p];
  for (const c of P.charters) {
    if (c.type === 'landmark' || c.turn >= t.n) continue;
    if (c.type === 'survey' && (P.roads.length >= PIECES.road || buildSpots(state, p).roads.length === 0)) continue;
    out[c.type] = (out[c.type] || 0) + 1;
  }
  return out;
}

// Longest unbroken chain of this player's roads. Another player's building on
// a junction breaks the chain there.
export function roadLength(state, p) {
  const { board, eOwner, vOwner } = state;
  const mine = state.players[p].roads;
  if (mine.length === 0) return 0;
  let best = 0;
  const used = new Set();
  const walk = (v, len) => {
    if (len > best) best = len;
    for (const e of board.vertices[v].edges) {
      if (eOwner[e] !== p || used.has(e)) continue;
      const E = board.edges[e];
      const o = E.a === v ? E.b : E.a;
      used.add(e);
      const blocker = vOwner[o];
      if (blocker && blocker.p !== p) {
        if (len + 1 > best) best = len + 1;
      } else {
        walk(o, len + 1);
      }
      used.delete(e);
    }
  };
  const starts = new Set();
  for (const e of mine) {
    starts.add(board.edges[e].a);
    starts.add(board.edges[e].b);
  }
  for (const v of starts) walk(v, 0);
  return best;
}

// Everything the current actor may legally do, as concrete actions.
// Player-to-player trades and discards are left out (too many combinations).
export function listActions(state) {
  const acts = [];
  const actor = currentActor(state);
  if (actor === null) return acts;
  const stage = stageOf(state);
  const P = state.players[actor];
  switch (stage) {
    case 'setup-village':
      for (const v of setupVillageSpots(state)) acts.push({ type: 'village', vertex: v });
      break;
    case 'setup-road':
      for (const e of state.board.vertices[state.setup.lastVertex].edges) {
        if (state.eOwner[e] === null) acts.push({ type: 'road', edge: e });
      }
      break;
    case 'preroll':
      acts.push({ type: 'roll' });
      pushCharterPlays(state, actor, acts);
      break;
    case 'discard':
      acts.push({ type: 'discard', player: actor, count: Math.floor(handSize(P.hand) / 2) });
      break;
    case 'raid-move':
      for (const h of state.board.hexes) if (h.id !== state.raiders) acts.push({ type: 'raid', hex: h.id });
      break;
    case 'raid-steal':
      for (const o of state.turn.stealTargets) acts.push({ type: 'steal', from: o });
      break;
    case 'survey': {
      for (const e of buildSpots(state, actor).roads) acts.push({ type: 'road', edge: e });
      acts.push({ type: 'endSurvey' });
      break;
    }
    case 'main':
    case 'extra': {
      const spots = buildSpots(state, actor);
      if (canAfford(P.hand, COST.road)) for (const e of spots.roads) acts.push({ type: 'road', edge: e });
      if (canAfford(P.hand, COST.village)) for (const v of spots.villages) acts.push({ type: 'village', vertex: v });
      if (canAfford(P.hand, COST.town)) for (const v of spots.towns) acts.push({ type: 'town', vertex: v });
      if (canAfford(P.hand, COST.charter) && state.deck.length > 0) acts.push({ type: 'buy' });
      if (stage === 'main') {
        pushCharterPlays(state, actor, acts);
        for (const give of RES) {
          const ratio = tradeRatio(state, actor, give);
          if (P.hand[give] < ratio) continue;
          for (const get of RES) if (get !== give && state.bank[get] > 0) acts.push({ type: 'bank', give, get });
        }
        acts.push({ type: 'end' });
      } else {
        acts.push({ type: 'pass' });
      }
      break;
    }
  }
  return acts;
}

function pushCharterPlays(state, p, acts) {
  const can = playableCharters(state, p);
  if (can.watch) acts.push({ type: 'play', card: 'watch' });
  if (can.survey) acts.push({ type: 'play', card: 'survey' });
  if (can.corner) for (const r of RES) acts.push({ type: 'play', card: 'corner', res: r });
  if (can.windfall) {
    const avail = RES.filter((r) => state.bank[r] > 0);
    for (const a of avail) {
      for (const b of avail) {
        if (b < a) continue;
        if (a === b && state.bank[a] < 2) continue;
        acts.push({ type: 'play', card: 'windfall', res: [a, b] });
      }
    }
  }
}

// ---------------------------------------------------------------- mutation helpers

function give(state, p, res) {
  const hand = state.players[p].hand;
  for (const r of RES) {
    const n = res[r] || 0;
    if (!n) continue;
    hand[r] += n;
    state.bank[r] -= n;
  }
}

function pay(state, p, cost) {
  const hand = state.players[p].hand;
  for (const r in cost) {
    hand[r] -= cost[r];
    state.bank[r] += cost[r];
  }
}

function normalise(cards) {
  const out = emptyHand();
  if (!cards || typeof cards !== 'object') fail('Missing cards.');
  for (const r of Object.keys(cards)) {
    if (!RES.includes(r)) fail(`Unknown resource: ${r}`);
    const n = cards[r];
    if (!Number.isInteger(n) || n < 0) fail('Card counts must be whole numbers.');
    out[r] = n;
  }
  return out;
}

function need(state, stages) {
  if (state.phase !== 'play') fail('The game has not started yet.');
  if (!stages.includes(state.turn.stage)) fail(`You can't do that right now (${state.turn.stage}).`);
  return state.turn;
}

function startTurn(state, p, ev) {
  const n = (state.turn ? state.turn.n : 0) + 1;
  state.turn = {
    n,
    player: p,
    stage: 'preroll',
    dice: null,
    charterPlayed: false,
    discardQueue: [],
    extraQueue: [],
    stealTargets: [],
    returnStage: null,
    surveyLeft: 0,
  };
  ev.push({ t: 'turn', p, n });
}

function checkWin(state, ev) {
  const p = state.turn.player;
  if (totalPoints(state, p) >= state.target) {
    state.phase = 'over';
    state.winner = p;
    state.turn.stage = 'over';
    ev.push({ t: 'win', p, points: totalPoints(state, p) });
  }
}

export function updateRoadAward(state, ev = []) {
  const lens = state.players.map((_, p) => roadLength(state, p));
  state.roadLen = lens;
  const aw = state.awards.road;
  const prev = aw.holder;
  const max = Math.max(...lens);
  let holder;
  if (max < ROAD_AWARD_MIN) holder = null;
  else if (prev !== null && lens[prev] === max) holder = prev; // ties stay with the holder
  else {
    const top = lens.map((l, i) => (l === max ? i : -1)).filter((i) => i >= 0);
    holder = top.length === 1 ? top[0] : null; // a tie after a break: nobody holds it
  }
  if (holder !== prev) {
    aw.holder = holder;
    ev.push({ t: 'award', award: 'road', p: holder, from: prev });
  }
  aw.length = holder === null ? 0 : lens[holder];
}

function updateWatchAward(state, p, ev) {
  const aw = state.awards.watch;
  const count = state.players[p].played.watch;
  if (count >= WATCH_AWARD_MIN && aw.holder !== p && count > aw.count) {
    const prev = aw.holder;
    aw.holder = p;
    aw.count = count;
    ev.push({ t: 'award', award: 'watch', p, from: prev });
  } else if (aw.holder === p) {
    aw.count = count;
  }
}

function produce(state, sum, ev) {
  const { board } = state;
  const want = state.players.map(() => emptyHand());
  const tiles = [];
  for (const h of board.hexes) {
    if (h.number !== sum) continue;
    const r = TERRAIN[h.terrain];
    if (h.id === state.raiders) {
      const losses = {};
      for (const v of h.vertices) {
        const o = state.vOwner[v];
        if (!o) continue;
        const n = o.t === 'town' ? 2 : 1;
        losses[o.p] = (losses[o.p] || 0) + n;
        state.stats.blocked[o.p] += n;
      }
      ev.push({ t: 'blocked', hex: h.id, res: r, losses });
      continue;
    }
    tiles.push(h.id);
    for (const v of h.vertices) {
      const o = state.vOwner[v];
      if (o) want[o.p][r] += o.t === 'town' ? 2 : 1;
    }
  }
  for (const r of RES) {
    const takers = state.players.filter((P) => want[P.id][r] > 0);
    const total = takers.reduce((s, P) => s + want[P.id][r], 0);
    if (total <= state.bank[r]) continue;
    // Not enough in the bank: a lone claimant takes what is left, otherwise nobody gets any.
    if (takers.length === 1) want[takers[0].id][r] = state.bank[r];
    else for (const P of takers) want[P.id][r] = 0;
    ev.push({ t: 'shortage', res: r });
  }
  ev.push({ t: 'produce', sum, tiles });
  for (const P of state.players) {
    if (handSize(want[P.id]) === 0) continue;
    give(state, P.id, want[P.id]);
    for (const r of RES) state.stats.gained[P.id][r] += want[P.id][r];
    ev.push({ t: 'gain', p: P.id, res: want[P.id], why: 'roll' });
  }
}

function stealFrom(state, p, from, ev) {
  const hand = state.players[from].hand;
  let k = randInt(state, handSize(hand));
  let res = null;
  for (const r of RES) {
    if (k < hand[r]) {
      res = r;
      break;
    }
    k -= hand[r];
  }
  hand[res]--;
  state.players[p].hand[res]++;
  ev.push({ t: 'steal', p, from, res });
}

function placeVillage(state, p, v) {
  state.vOwner[v] = { p, t: 'village' };
  state.players[p].villages.push(v);
}

function placeRoad(state, p, e) {
  state.eOwner[e] = p;
  state.players[p].roads.push(e);
}

// ---------------------------------------------------------------- actions

const HANDLERS = {
  village(state, A, ev) {
    const v = A.vertex;
    if (!state.board.vertices[v]) fail('No such spot.');
    if (state.phase === 'setup') {
      const s = state.setup;
      if (s.step !== 'village') fail('Place a road next to your new village first.');
      const p = s.order[s.index];
      if (!canPlaceVillage(state, p, v, { setup: true })) fail('A village needs an empty spot with no building next door.');
      placeVillage(state, p, v);
      s.lastVertex = v;
      s.step = 'road';
      ev.push({ t: 'build', p, what: 'village', at: v, setup: true });
      if (s.index >= state.players.length) {
        // second village: one card from every tile it touches
        const gain = emptyHand();
        for (const h of state.board.vertices[v].hexes) {
          const r = TERRAIN[state.board.hexes[h].terrain];
          if (r && state.bank[r] - gain[r] > 0) gain[r]++;
        }
        give(state, p, gain);
        if (handSize(gain) > 0) ev.push({ t: 'gain', p, res: gain, why: 'setup' });
      }
      return;
    }
    const t = need(state, ['main', 'extra']);
    const p = currentActor(state);
    const P = state.players[p];
    if (P.villages.length >= PIECES.village) fail('All your village pieces are on the board. Upgrade one to a town to free a piece.');
    if (!canPlaceVillage(state, p, v)) fail('A village must touch one of your roads and sit at least two roads from any building.');
    if (!canAfford(P.hand, COST.village)) fail('A village costs 1 timber, 1 clay, 1 wool and 1 grain.');
    pay(state, p, COST.village);
    placeVillage(state, p, v);
    ev.push({ t: 'build', p, what: 'village', at: v, extra: t.stage === 'extra' });
    updateRoadAward(state, ev); // a new village can cut someone's road in two
  },

  road(state, A, ev) {
    const e = A.edge;
    if (!state.board.edges[e]) fail('No such road spot.');
    if (state.phase === 'setup') {
      const s = state.setup;
      if (s.step !== 'road') fail('Place a village first.');
      const p = s.order[s.index];
      if (!canPlaceRoad(state, p, e, { fromVertex: s.lastVertex })) fail('This road must touch the village you just placed.');
      placeRoad(state, p, e);
      ev.push({ t: 'build', p, what: 'road', at: e, setup: true });
      s.index++;
      s.step = 'village';
      s.lastVertex = null;
      if (s.index >= s.order.length) {
        state.phase = 'play';
        state.setup.step = 'done';
        updateRoadAward(state, ev);
        startTurn(state, 0, ev);
      }
      return;
    }
    const t = need(state, ['main', 'extra', 'survey']);
    const p = currentActor(state);
    const P = state.players[p];
    const free = t.stage === 'survey';
    if (P.roads.length >= PIECES.road) fail('All your road pieces are on the board.');
    if (!canPlaceRoad(state, p, e)) fail('A road must connect to one of your roads, villages or towns.');
    if (!free && !canAfford(P.hand, COST.road)) fail('A road costs 1 timber and 1 clay.');
    if (!free) pay(state, p, COST.road);
    placeRoad(state, p, e);
    ev.push({ t: 'build', p, what: 'road', at: e, free, extra: t.stage === 'extra' });
    updateRoadAward(state, ev);
    if (free) {
      t.surveyLeft--;
      if (t.surveyLeft <= 0 || buildSpots(state, p).roads.length === 0) {
        t.surveyLeft = 0;
        t.stage = t.returnStage;
      }
    }
  },

  town(state, A, ev) {
    const t = need(state, ['main', 'extra']);
    const p = currentActor(state);
    const P = state.players[p];
    const v = A.vertex;
    const o = state.vOwner[v];
    if (!o || o.p !== p || o.t !== 'village') fail('Only one of your own villages can become a town.');
    if (P.towns.length >= PIECES.town) fail('All your town pieces are on the board.');
    if (!canAfford(P.hand, COST.town)) fail('A town costs 2 grain and 3 stone.');
    pay(state, p, COST.town);
    o.t = 'town';
    P.villages.splice(P.villages.indexOf(v), 1);
    P.towns.push(v);
    ev.push({ t: 'build', p, what: 'town', at: v, extra: t.stage === 'extra' });
  },

  buy(state, A, ev) {
    const t = need(state, ['main', 'extra']);
    const p = currentActor(state);
    const P = state.players[p];
    if (state.deck.length === 0) fail('There are no charters left.');
    if (!canAfford(P.hand, COST.charter)) fail('A charter costs 1 wool, 1 grain and 1 stone.');
    pay(state, p, COST.charter);
    const card = state.deck.pop();
    P.charters.push({ type: card, turn: t.n });
    ev.push({ t: 'buy', p, card });
  },

  play(state, A, ev) {
    const t = need(state, ['preroll', 'main']);
    const p = t.player;
    const P = state.players[p];
    const card = A.card;
    if (card === 'landmark') fail('Landmarks are never played. They count as a point while they stay in your hand.');
    if (t.charterPlayed) fail('You can play only one charter per turn.');
    const idx = P.charters.findIndex((c) => c.type === card && c.turn < t.n);
    if (idx < 0) {
      if (P.charters.some((c) => c.type === card)) fail("You can't play a charter on the turn you bought it.");
      fail("You don't have that charter.");
    }
    const use = () => {
      P.charters.splice(idx, 1);
      P.played[card]++;
      t.charterPlayed = true;
    };
    switch (card) {
      case 'watch':
        use();
        ev.push({ t: 'play', p, card });
        updateWatchAward(state, p, ev);
        t.returnStage = t.stage;
        t.stage = 'raid-move';
        break;
      case 'survey': {
        if (P.roads.length >= PIECES.road) fail('All your road pieces are on the board.');
        if (buildSpots(state, p).roads.length === 0) fail('You have nowhere to build a road.');
        use();
        ev.push({ t: 'play', p, card });
        t.surveyLeft = Math.min(2, PIECES.road - P.roads.length);
        t.returnStage = t.stage;
        t.stage = 'survey';
        break;
      }
      case 'windfall': {
        const picks = A.res;
        if (!Array.isArray(picks) || picks.length !== 2 || !picks.every((r) => RES.includes(r))) fail('Choose two resources.');
        const gain = emptyHand();
        for (const r of picks) gain[r]++;
        for (const r of RES) if (gain[r] > state.bank[r]) fail(`The bank doesn't have enough ${r}.`);
        use();
        give(state, p, gain);
        ev.push({ t: 'play', p, card, res: gain });
        break;
      }
      case 'corner': {
        const r = A.res;
        if (!RES.includes(r)) fail('Choose a resource.');
        use();
        let total = 0;
        const from = {};
        for (const O of state.players) {
          if (O.id === p || O.hand[r] === 0) continue;
          from[O.id] = O.hand[r];
          total += O.hand[r];
          P.hand[r] += O.hand[r];
          O.hand[r] = 0;
        }
        ev.push({ t: 'play', p, card, res: r, total, from });
        break;
      }
      default:
        fail('Unknown charter.');
    }
  },

  roll(state, A, ev) {
    const t = need(state, ['preroll']);
    const dice = A.dice ?? [1 + randInt(state, 6), 1 + randInt(state, 6)];
    const sum = dice[0] + dice[1];
    t.dice = dice;
    state.stats.rolls[sum]++;
    ev.push({ t: 'roll', p: t.player, dice, sum });
    if (sum === 7) {
      const n = state.players.length;
      t.discardQueue = [];
      for (let i = 0; i < n; i++) {
        const q = (t.player + i) % n;
        if (handSize(state.players[q].hand) > HAND_LIMIT) t.discardQueue.push(q);
      }
      t.returnStage = 'main';
      t.stage = t.discardQueue.length ? 'discard' : 'raid-move';
    } else {
      produce(state, sum, ev);
      t.stage = 'main';
    }
  },

  discard(state, A, ev) {
    const t = need(state, ['discard']);
    const p = t.discardQueue[0];
    if (A.player !== undefined && A.player !== p) fail('It is not your turn to discard.');
    const P = state.players[p];
    const cards = normalise(A.cards);
    const due = Math.floor(handSize(P.hand) / 2);
    if (handSize(cards) !== due) fail(`You must discard exactly ${due} cards.`);
    for (const r of RES) if (cards[r] > P.hand[r]) fail(`You don't have that many ${r}.`);
    pay(state, p, cards);
    ev.push({ t: 'discard', p, res: cards });
    t.discardQueue.shift();
    if (t.discardQueue.length === 0) t.stage = 'raid-move';
  },

  raid(state, A, ev) {
    const t = need(state, ['raid-move']);
    const p = t.player;
    if (!state.board.hexes[A.hex]) fail('No such tile.');
    if (A.hex === state.raiders) fail('The raiders must move to a different tile.');
    state.raiders = A.hex;
    ev.push({ t: 'raid', p, hex: A.hex });
    const targets = raidTargets(state, p, A.hex);
    if (targets.length === 0) {
      t.stage = t.returnStage;
    } else if (targets.length === 1) {
      stealFrom(state, p, targets[0], ev);
      t.stage = t.returnStage;
    } else {
      t.stealTargets = targets;
      t.stage = 'raid-steal';
    }
  },

  steal(state, A, ev) {
    const t = need(state, ['raid-steal']);
    if (!t.stealTargets.includes(A.from)) fail('Pick a player with a building on that tile.');
    stealFrom(state, t.player, A.from, ev);
    t.stealTargets = [];
    t.stage = t.returnStage;
  },

  endSurvey(state, A, ev) {
    const t = need(state, ['survey']);
    t.surveyLeft = 0;
    t.stage = t.returnStage;
  },

  bank(state, A, ev) {
    const t = need(state, ['main']);
    const p = t.player;
    const P = state.players[p];
    const { give: g, get } = A;
    const times = A.times ?? 1;
    if (!RES.includes(g) || !RES.includes(get) || g === get) fail('Choose two different resources.');
    if (!Number.isInteger(times) || times < 1) fail('Bad trade amount.');
    const ratio = tradeRatio(state, p, g);
    if (P.hand[g] < ratio * times) fail(`You need ${ratio * times} ${g} for that trade.`);
    if (state.bank[get] < times) fail(`The bank is out of ${get}.`);
    P.hand[g] -= ratio * times;
    state.bank[g] += ratio * times;
    P.hand[get] += times;
    state.bank[get] -= times;
    ev.push({ t: 'bank', p, give: g, get, ratio, times });
  },

  trade(state, A, ev) {
    const t = need(state, ['main']);
    const p = t.player;
    const o = A.with;
    if (o === p || !state.players[o]) fail('Pick another player to trade with.');
    const g = normalise(A.give);
    const r = normalise(A.get);
    if (handSize(g) === 0 || handSize(r) === 0) fail('Both sides must give at least one card.');
    for (const k of RES) if (g[k] > 0 && r[k] > 0) fail("You can't trade a resource for the same resource.");
    const P = state.players[p];
    const O = state.players[o];
    for (const k of RES) {
      if (g[k] > P.hand[k]) fail(`You don't have ${g[k]} ${k}.`);
      if (r[k] > O.hand[k]) fail(`${O.name} doesn't have ${r[k]} ${k}.`);
    }
    for (const k of RES) {
      P.hand[k] += r[k] - g[k];
      O.hand[k] += g[k] - r[k];
    }
    ev.push({ t: 'trade', p, with: o, give: g, get: r });
  },

  end(state, A, ev) {
    const t = need(state, ['main']);
    const n = state.players.length;
    if (state.extraBuild) {
      t.extraQueue = [];
      for (let i = 1; i < n; i++) t.extraQueue.push((t.player + i) % n);
      t.stage = 'extra';
      ev.push({ t: 'extra', p: t.player });
      return;
    }
    startTurn(state, (t.player + 1) % n, ev);
  },

  pass(state, A, ev) {
    const t = need(state, ['extra']);
    t.extraQueue.shift();
    if (t.extraQueue.length === 0) startTurn(state, (t.player + 1) % state.players.length, ev);
  },
};

export function apply(state, action) {
  if (state.phase === 'over') fail('The game is over.');
  const fn = HANDLERS[action.type];
  if (!fn) fail(`Unknown action: ${action.type}`);
  const ev = [];
  fn(state, action, ev);
  // You can only win on your own turn.
  if (state.phase === 'play' && state.turn.stage !== 'extra') checkWin(state, ev);
  return ev;
}

// ---------------------------------------------------------------- self-check (used by tests)

export function checkInvariants(state) {
  const problems = [];
  const spec = BOARDS[state.board.kind];
  for (const r of RES) {
    const total = state.bank[r] + state.players.reduce((s, P) => s + P.hand[r], 0);
    if (total !== spec.bank) problems.push(`${r}: ${total} cards exist, expected ${spec.bank}`);
    if (state.bank[r] < 0) problems.push(`bank has negative ${r}`);
    for (const P of state.players) if (P.hand[r] < 0) problems.push(`${P.name} has negative ${r}`);
  }
  const deckTotal = Object.values(spec.deck).reduce((a, b) => a + b, 0);
  const cards =
    state.deck.length +
    state.players.reduce((s, P) => s + P.charters.length + Object.values(P.played).reduce((a, b) => a + b, 0), 0);
  if (cards !== deckTotal) problems.push(`charters: ${cards} exist, expected ${deckTotal}`);
  for (const P of state.players) {
    if (P.roads.length > PIECES.road) problems.push(`${P.name} has too many roads`);
    if (P.villages.length > PIECES.village) problems.push(`${P.name} has too many villages`);
    if (P.towns.length > PIECES.town) problems.push(`${P.name} has too many towns`);
    for (const e of P.roads) if (state.eOwner[e] !== P.id) problems.push(`road ${e} ownership mismatch`);
    for (const v of P.villages) if (state.vOwner[v]?.p !== P.id || state.vOwner[v]?.t !== 'village') problems.push(`village ${v} mismatch`);
    for (const v of P.towns) if (state.vOwner[v]?.p !== P.id || state.vOwner[v]?.t !== 'town') problems.push(`town ${v} mismatch`);
  }
  state.vOwner.forEach((o, v) => {
    if (!o) return;
    for (const a of state.board.vertices[v].adj) if (state.vOwner[a]) problems.push(`buildings on neighbouring spots ${v} and ${a}`);
  });
  const ownedEdges = state.eOwner.filter((o) => o !== null).length;
  if (ownedEdges !== state.players.reduce((s, P) => s + P.roads.length, 0)) problems.push('road count mismatch');
  const road = state.awards.road.holder;
  if (road !== null && roadLength(state, road) < ROAD_AWARD_MIN) problems.push('Great Road held with a short road');
  const watch = state.awards.watch.holder;
  if (watch !== null && state.players[watch].played.watch < WATCH_AWARD_MIN) problems.push('Strongest Watch held with too few Watch cards');
  return problems;
}
