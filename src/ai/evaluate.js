// Position evaluation shared by the bots and the built-in advisor.
//
// Everything here is a heuristic: it turns a board position into numbers that
// say "this spot is worth about this much" or "this plan is about this good".
// The hard bot acts on these numbers; the advisor explains them to the player.

import {
  RES,
  TERRAIN,
  COST,
  PIECES,
  PIPS,
  BOARDS,
  ROAD_AWARD_MIN,
  WATCH_AWARD_MIN,
  emptyHand,
  handSize,
} from '../engine/constants.js';
import {
  canAfford,
  missingFor,
  canPlaceRoad,
  buildSpots,
  tradeRatio,
  publicPoints,
  totalPoints,
  roadLength,
  raidTargets,
  playableCharters,
} from '../engine/game.js';

export const pipsOf = (n) => PIPS[n] || 0;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ---------------------------------------------------------------- board facts

const boardCache = new WeakMap();

// How scarce each resource is on this particular board.
export function boardInfo(board) {
  let info = boardCache.get(board);
  if (info) return info;
  const total = emptyHand();
  for (const h of board.hexes) {
    const r = TERRAIN[h.terrain];
    if (r) total[r] += pipsOf(h.number);
  }
  const avg = RES.reduce((s, r) => s + total[r], 0) / RES.length;
  const base = { timber: 1.0, clay: 1.0, wool: 0.85, grain: 1.1, stone: 1.05 };
  const weight = {};
  for (const r of RES) weight[r] = base[r] * clamp(Math.sqrt(avg / Math.max(total[r], 1)), 0.8, 1.35);
  info = { total, weight, avg };
  boardCache.set(board, info);
  return info;
}

export function spotInfo(state, v) {
  const V = state.board.vertices[v];
  const byRes = emptyHand();
  const tiles = [];
  let pips = 0;
  for (const h of V.hexes) {
    const H = state.board.hexes[h];
    const r = TERRAIN[H.terrain];
    const p = pipsOf(H.number);
    tiles.push({ hex: h, terrain: H.terrain, res: r, number: H.number, pips: p });
    if (r) {
      byRes[r] += p;
      pips += p;
    }
  }
  tiles.sort((a, b) => b.pips - a.pips);
  return { v, pips, byRes, tiles, port: V.port, resources: RES.filter((r) => byRes[r] > 0) };
}

// Pips of production by resource (towns count double). Ignores the raiders.
export function productionOf(state, p) {
  const out = emptyHand();
  const P = state.players[p];
  if (!P) return out;
  const add = (v, mult) => {
    for (const h of state.board.vertices[v].hexes) {
      const H = state.board.hexes[h];
      const r = TERRAIN[H.terrain];
      if (r) out[r] += pipsOf(H.number) * mult;
    }
  };
  for (const v of P.villages) add(v, 1);
  for (const v of P.towns) add(v, 2);
  return out;
}

// Expected cards per roll, by resource, right now (the raided tile pays nothing).
export function incomePerRoll(state, p) {
  const out = emptyHand();
  const P = state.players[p];
  const add = (v, mult) => {
    for (const h of state.board.vertices[v].hexes) {
      if (h === state.raiders) continue;
      const H = state.board.hexes[h];
      const r = TERRAIN[H.terrain];
      if (r) out[r] += (pipsOf(H.number) * mult) / 36;
    }
  };
  for (const v of P.villages) add(v, 1);
  for (const v of P.towns) add(v, 2);
  return out;
}

// 0 at the start of the game, 1 when someone is about to win.
export function progress(state) {
  let lead = 0;
  for (const P of state.players) lead = Math.max(lead, publicPoints(state, P.id));
  return clamp((lead - 2) / (state.target - 2), 0, 1);
}

// ---------------------------------------------------------------- a plan chosen by the player
//
// A person can tell the coach what they are going for. The plan is kept on
// their seat (`player.plan`). Bots never have one, so nothing here changes how
// a seat without a plan is judged.

// the kinds of goal (see rankGoals) that belong to each plan
export const PLAN_KINDS = { roads: ['road-award'], towns: ['town'], villages: ['village', 'expand'], charters: ['charter'] };
// the cards each plan runs on
export const PLAN_RES = { roads: ['timber', 'clay'], towns: ['grain', 'stone'], villages: ['timber', 'clay', 'wool', 'grain'], charters: ['wool', 'grain', 'stone'] };

export function planOf(state, p) {
  const P = state.players[p];
  return P && P.plan && PLAN_KINDS[P.plan] ? P.plan : null;
}

// ---------------------------------------------------------------- spots

// How good is this spot for a village belonging to player p (p = -1: nobody yet)?
export function scoreSpot(state, p, v, { setup = false, simple = false } = {}) {
  const info = spotInfo(state, v);
  if (simple) return { score: info.pips + (info.port ? 0.5 : 0), parts: { production: info.pips }, info, fresh: [] };
  const { weight } = boardInfo(state.board);
  const have = p >= 0 ? productionOf(state, p) : emptyHand();
  const parts = {};
  parts.production = RES.reduce((s, r) => s + info.byRes[r] * weight[r], 0);

  const fresh = info.resources.filter((r) => have[r] === 0);
  parts.variety = 0.7 * fresh.length;

  parts.port = 0;
  if (info.port === 'any') parts.port = 0.9;
  else if (info.port) parts.port = 0.3 + Math.min(3, 0.35 * (have[info.port] + info.byRes[info.port]));

  const nums = info.tiles.map((t) => t.number).filter(Boolean);
  parts.spread = new Set(nums).size < nums.length ? -0.4 : 0;

  // pairs that work together: timber + clay build roads, grain + stone build towns
  parts.combo = 0;
  const after = (r) => have[r] + info.byRes[r] > 0;
  if (after('timber') && after('clay') && !(have.timber > 0 && have.clay > 0)) parts.combo += 0.8;
  if (after('grain') && after('stone') && !(have.grain > 0 && have.stone > 0)) parts.combo += 0.8;

  parts.growth = 0;
  if (setup) {
    // room to grow: the best free spot two roads away
    let best = 0;
    const V = state.board.vertices[v];
    for (const a of V.adj) {
      for (const w of state.board.vertices[a].adj) {
        if (w === v || state.vOwner[w]) continue;
        if (state.board.vertices[w].adj.some((x) => x !== a && state.vOwner[x])) continue;
        best = Math.max(best, spotInfo(state, w).pips);
      }
    }
    parts.growth = 0.12 * best;
  }

  // a spot that produces what the player's plan runs on is worth more to them
  const plan = p >= 0 ? planOf(state, p) : null;
  if (plan) parts.plan = 0.3 * PLAN_RES[plan].reduce((s, r) => s + info.byRes[r] * weight[r], 0);

  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  return { score, parts, info, fresh };
}

export function rankSetupSpots(state, p, { simple = false } = {}) {
  const out = [];
  for (const V of state.board.vertices) {
    const v = V.id;
    if (state.vOwner[v] || V.adj.some((a) => state.vOwner[a])) continue;
    out.push({ vertex: v, ...scoreSpot(state, p, v, { setup: true, simple }) });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// After placing a setup village at v: which road points at the best future spot?
export function rankSetupRoads(state, p, v, { simple = false } = {}) {
  const V = state.board.vertices[v];
  const out = [];
  for (const e of V.edges) {
    if (state.eOwner[e] !== null) continue;
    const E = state.board.edges[e];
    const far = E.a === v ? E.b : E.a;
    const options = [];
    for (const w of state.board.vertices[far].adj) {
      if (w === v || state.vOwner[w]) continue;
      if (state.board.vertices[w].adj.some((x) => state.vOwner[x])) continue;
      options.push({ vertex: w, ...scoreSpot(state, p, w, { simple }) });
    }
    options.sort((a, b) => b.score - a.score);
    const score = options.length ? options[0].score + (options[1] ? 0.25 * options[1].score : 0) : 0;
    out.push({ edge: e, score, toward: options[0] || null });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// ---------------------------------------------------------------- plans for a turn

export function timeToAfford(state, p, cost) {
  const hand = state.players[p].hand;
  const { missing, total } = missingFor(hand, cost);
  if (total === 0) return 0;
  let viaBank = 0;
  for (const r of RES) {
    const spare = hand[r] - (cost[r] || 0);
    if (spare > 0) viaBank += Math.floor(spare / tradeRatio(state, p, r));
  }
  if (viaBank >= total) return 0.4;
  const inc = incomePerRoll(state, p);
  const n = state.players.length;
  const perRoundAll = RES.reduce((s, r) => s + inc[r], 0) * n;
  let turns = 0;
  for (const r in missing) {
    const perRound = inc[r] * n;
    const direct = perRound > 0.01 ? missing[r] / perRound : Infinity;
    let ratio = 4;
    for (const x of RES) if (x !== r) ratio = Math.min(ratio, tradeRatio(state, p, x));
    const viaTrade = perRoundAll > 0.01 ? (missing[r] * ratio) / perRoundAll + 1 : Infinity;
    turns = Math.max(turns, Math.min(direct, viaTrade));
  }
  return Math.min(turns, 15);
}

const addCost = (a, b, times = 1) => {
  const out = { ...a };
  for (const r in b) out[r] = (out[r] || 0) + b[r] * times;
  return out;
};

// Spots this player could reach by building `maxRoads` or fewer new roads.
function reachableSpots(state, p, maxRoads) {
  const { board, vOwner, eOwner } = state;
  const P = state.players[p];
  const dist = new Map();
  const path = new Map();
  let frontier = [];
  const seed = (v) => {
    const o = vOwner[v];
    if (o && o.p !== p) return; // can't build through someone else's building
    if (!dist.has(v)) {
      dist.set(v, 0);
      path.set(v, []);
      frontier.push(v);
    }
  };
  for (const e of P.roads) {
    seed(board.edges[e].a);
    seed(board.edges[e].b);
  }
  for (const v of [...P.villages, ...P.towns]) seed(v);
  for (let d = 1; d <= maxRoads; d++) {
    const next = [];
    for (const u of frontier) {
      for (const e of board.vertices[u].edges) {
        if (eOwner[e] !== null) continue;
        const E = board.edges[e];
        const w = E.a === u ? E.b : E.a;
        if (dist.has(w)) continue;
        dist.set(w, d);
        path.set(w, [...path.get(u), e]);
        const o = vOwner[w];
        if (!o) next.push(w); // an occupied spot ends the road
      }
    }
    frontier = next;
  }
  const out = [];
  for (const [v, d] of dist) {
    if (d === 0 || vOwner[v]) continue;
    if (board.vertices[v].adj.some((a) => vOwner[a])) continue;
    out.push({ vertex: v, roads: d, path: path.get(v) });
  }
  return out;
}

// Put a road on edge e for player p, run fn, and take the road off again.
function withRoad(state, p, e, fn) {
  const P = state.players[p];
  state.eOwner[e] = p;
  P.roads.push(e);
  const r = fn();
  P.roads.pop();
  state.eOwner[e] = null;
  return r;
}

const legalRoads = (state, p) => state.board.edges.filter((E) => canPlaceRoad(state, p, E.id)).map((E) => E.id);

// Could one or two more roads win (or win back) the Great Road?
function roadAwardPush(state, p) {
  const P = state.players[p];
  const aw = state.awards.road;
  if (aw.holder === p) return null;
  const left = PIECES.road - P.roads.length;
  if (left <= 0) return null;
  const targetLen = Math.max(ROAD_AWARD_MIN, aw.holder === null ? ROAD_AWARD_MIN : aw.length + 1);
  const cur = state.roadLen[p] ?? roadLength(state, p);
  if (cur + 2 < targetLen) return null;
  const tryEdge = (e, fn) => withRoad(state, p, e, fn);
  const legal = () => legalRoads(state, p);
  const first = legal();
  let best = null;
  for (const e1 of first) {
    const len1 = tryEdge(e1, () => roadLength(state, p));
    if (len1 >= targetLen) {
      if (!best || best.roads > 1) best = { roads: 1, path: [e1], length: len1 };
      continue;
    }
    if (best || left < 2 || len1 + 1 < targetLen) continue;
    tryEdge(e1, () => {
      for (const e2 of legal()) {
        const len2 = tryEdge(e2, () => roadLength(state, p));
        if (len2 >= targetLen) {
          best = { roads: 2, path: [e1, e2], length: len2 };
          return;
        }
      }
    });
  }
  return best;
}

// For a player whose plan is the Great Road: the road that does most for their
// longest chain, looking two roads ahead, however far off the award is. Null
// when no road within reach lengthens the chain, when the pieces would run out
// first, or when they hold the award and nobody is close.
function roadPlanPush(state, p) {
  const P = state.players[p];
  const aw = state.awards.road;
  const left = PIECES.road - P.roads.length;
  if (left <= 0) return null;
  const cur = state.roadLen[p] ?? roadLength(state, p);
  let targetLen;
  let defend = false;
  if (aw.holder === p) {
    let rival = 0;
    for (const O of state.players) if (O.id !== p) rival = Math.max(rival, state.roadLen[O.id] ?? roadLength(state, O.id));
    if (rival < cur - 1) return null;
    targetLen = cur + 1;
    defend = true;
  } else {
    targetLen = Math.max(ROAD_AWARD_MIN, aw.holder === null ? ROAD_AWARD_MIN : aw.length + 1);
  }
  let best = null;
  for (const e1 of legalRoads(state, p)) {
    const len1 = withRoad(state, p, e1, () => roadLength(state, p));
    let len2 = len1;
    if (left >= 2) {
      withRoad(state, p, e1, () => {
        for (const e2 of legalRoads(state, p)) len2 = Math.max(len2, withRoad(state, p, e2, () => roadLength(state, p)));
      });
    }
    if (len2 <= cur) continue; // this road leads nowhere useful
    const key = len2 * 10 + len1;
    if (!best || key > best.key) best = { key, edge: e1, len1 };
  }
  if (!best) return null;
  const roads = Math.max(1, targetLen - cur) + (best.len1 > cur ? 0 : 1);
  if (roads > left) return null;
  return { roads, path: [best.edge], length: targetLen, defend };
}

// Every sensible thing this player could be working towards, best first.
// A player who has set a plan gets that plan's goals first (marked `planned`),
// behind only a build that would win the game outright (marked `wins`).
export function rankGoals(state, p, { simple = false } = {}) {
  const P = state.players[p];
  const plan = simple ? null : planOf(state, p);
  const g = progress(state);
  const pointValue = 7 + 9 * g;
  const pipValue = 1.15 - 0.75 * g;
  const { weight } = boardInfo(state.board);
  const spots = buildSpots(state, p);
  const goals = [];

  for (const v of spots.towns) {
    const info = spotInfo(state, v);
    const prod = simple ? info.pips : RES.reduce((s, r) => s + info.byRes[r] * weight[r], 0);
    goals.push({ kind: 'town', vertex: v, cost: COST.town, nextCost: COST.town, gain: pointValue + pipValue * prod, step: { type: 'town', vertex: v }, info });
  }

  if (P.villages.length < PIECES.village) {
    for (const v of spots.villages) {
      const s = scoreSpot(state, p, v, { simple });
      goals.push({ kind: 'village', vertex: v, cost: COST.village, nextCost: COST.village, gain: pointValue + pipValue * s.score, step: { type: 'village', vertex: v }, info: s.info, spot: s });
    }
    const roadsLeft = PIECES.road - P.roads.length;
    if (roadsLeft > 0) {
      const far = reachableSpots(state, p, Math.min(2, roadsLeft))
        .map((t) => {
          const s = scoreSpot(state, p, t.vertex, { simple });
          return { ...t, spot: s, gain: (pointValue + pipValue * s.score) * Math.pow(0.9, t.roads) };
        })
        .sort((a, b) => b.gain - a.gain)
        .slice(0, 4);
      for (const t of far) {
        goals.push({
          kind: 'expand',
          vertex: t.vertex,
          roads: t.roads,
          path: t.path,
          cost: addCost(COST.village, COST.road, t.roads),
          nextCost: COST.road,
          gain: t.gain,
          step: { type: 'road', edge: t.path[0] },
          info: t.spot.info,
          spot: t.spot,
        });
      }
    }
  }

  if (state.deck.length > 0) {
    const aw = state.awards.watch;
    const army = P.played.watch + P.charters.filter((c) => c.type === 'watch').length;
    const needed = Math.max(WATCH_AWARD_MIN, aw.holder === null || aw.holder === p ? WATCH_AWARD_MIN : aw.count + 1) - army;
    let gain = 0.55 * pointValue;
    if (aw.holder !== p) gain += pointValue * (needed <= 1 ? 0.9 : needed === 2 ? 0.45 : 0.15);
    goals.push({ kind: 'charter', cost: COST.charter, nextCost: COST.charter, gain, step: { type: 'buy' }, watchNeeded: needed });
  }

  if (!simple) {
    const push = roadAwardPush(state, p) || (plan === 'roads' ? roadPlanPush(state, p) : null);
    if (push) {
      const goal = {
        kind: 'road-award',
        roads: push.roads,
        path: push.path,
        length: push.length,
        cost: addCost({}, COST.road, push.roads),
        nextCost: COST.road,
        gain: 2 * pointValue * (push.roads === 1 ? 0.85 : 0.7),
        step: { type: 'road', edge: push.path[0] },
      };
      if (push.defend) goal.defend = true;
      goals.push(goal);
    }
  }

  for (const goal of goals) {
    goal.turns = timeToAfford(state, p, goal.cost);
    goal.score = goal.gain / (1 + 0.28 * goal.turns);
    goal.ready = canAfford(P.hand, goal.nextCost);
    goal.missing = missingFor(P.hand, goal.cost);
  }
  if (!plan) {
    goals.sort((a, b) => b.score - a.score);
    return goals;
  }

  const kinds = PLAN_KINDS[plan];
  const myTurn = state.phase === 'play' && state.turn.player === p && state.turn.stage !== 'extra';
  const points = totalPoints(state, p);
  for (const goal of goals) {
    goal.planned = kinds.includes(goal.kind);
    const worth = goal.kind === 'town' || goal.kind === 'village' ? 1 : goal.kind === 'road-award' && goal.roads === 1 && !goal.defend ? 2 : 0;
    if (myTurn && goal.ready && worth > 0 && points + worth >= state.target) goal.wins = true;
  }
  const flag = (x) => (x ? 1 : 0);
  goals.sort((a, b) => flag(b.wins) - flag(a.wins) || flag(b.planned) - flag(a.planned) || b.score - a.score);
  return goals;
}

// A sequence of bank trades that would cover everything missing for `cost`, or null.
export function bankTradesFor(state, p, cost) {
  const hand = { ...state.players[p].hand };
  const { missing, total } = missingFor(hand, cost);
  if (total === 0) return [];
  const trades = [];
  for (const get of Object.keys(missing)) {
    for (let i = 0; i < missing[get]; i++) {
      if (state.bank[get] - trades.filter((t) => t.get === get).length <= 0) return null;
      let pickRes = null;
      let pickKey = -Infinity;
      for (const r of RES) {
        if (r === get) continue;
        const ratio = tradeRatio(state, p, r);
        const spare = hand[r] - (cost[r] || 0);
        if (spare < ratio) continue;
        const k = spare - ratio * 1.5; // prefer big piles and cheap rates
        if (k > pickKey) {
          pickKey = k;
          pickRes = r;
        }
      }
      if (!pickRes) return null;
      hand[pickRes] -= tradeRatio(state, p, pickRes);
      trades.push({ type: 'bank', give: pickRes, get });
    }
  }
  return trades;
}

// ---------------------------------------------------------------- raiders

export function threatOf(state, me, o) {
  const pts = state.players.map((P) => publicPoints(state, P.id));
  const others = pts.filter((_, i) => i !== me);
  const avg = others.reduce((a, b) => a + b, 0) / Math.max(1, others.length);
  let t = 1 + 0.35 * (pts[o] - avg);
  if (pts[o] >= state.target - 2) t += 1.5;
  return Math.max(0.4, t);
}

export function rankRaidHexes(state, p) {
  const out = [];
  for (const h of state.board.hexes) {
    if (h.id === state.raiders) continue;
    const pips = pipsOf(h.number);
    let own = 0;
    let harm = 0;
    const victims = {};
    for (const v of h.vertices) {
      const o = state.vOwner[v];
      if (!o) continue;
      const mult = o.t === 'town' ? 2 : 1;
      if (o.p === p) own += mult;
      else {
        harm += pips * mult * threatOf(state, p, o.p);
        victims[o.p] = (victims[o.p] || 0) + mult;
      }
    }
    const targets = raidTargets(state, p, h.id);
    const steal = targets.length ? 1.5 + 0.5 * Math.max(...targets.map((t) => threatOf(state, p, t))) : 0;
    const score = harm + steal - own * (pips * 3 + 5);
    out.push({ hex: h.id, score, harm, own, pips, victims, targets });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

export function rankStealTargets(state, p, targets) {
  return targets
    .map((o) => ({ player: o, score: threatOf(state, p, o) + 0.15 * Math.min(6, handSize(state.players[o].hand)) }))
    .sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------- hand management

// Which cards to give up when a 7 is rolled: protect what the current plan needs.
export function chooseDiscard(state, p, goals = rankGoals(state, p)) {
  const hand = { ...state.players[p].hand };
  const keep = goals.length ? goals[0].cost : {};
  const out = emptyHand();
  let due = Math.floor(handSize(hand) / 2);
  while (due > 0) {
    let pickRes = null;
    let pickKey = -Infinity;
    for (const r of RES) {
      if (hand[r] <= 0) continue;
      const k = hand[r] - 2 * (keep[r] || 0) + 0.01 * hand[r];
      if (k > pickKey) {
        pickKey = k;
        pickRes = r;
      }
    }
    hand[pickRes]--;
    out[pickRes]++;
    due--;
  }
  return out;
}

// How many cards of a resource the other players hold in total. This is public
// knowledge at the table: it is whatever is missing from the bank and your hand.
export function heldByOthers(state, p, res) {
  const spec = BOARDS[state.board.kind];
  return spec.bank - state.bank[res] - state.players[p].hand[res];
}

// What a card is worth to this player given what they are saving for.
export function cardWorth(state, p, res, goal, delta = 0) {
  const hand = state.players[p].hand;
  const needs = goal ? goal.cost[res] || 0 : 0;
  const have = hand[res] + delta;
  if (have < needs) return 3; // closes a gap
  if (needs > 0 && have === needs) return 1.6; // exactly what the plan uses
  if (have >= needs + 3) return 0.5; // a pile
  return 1;
}

// Should `responder` accept an offer? `offer.give` is what they would receive,
// `offer.get` is what they would hand over.
export function judgeOffer(state, responder, offer, { careful = true, goals = null } = {}) {
  const R = state.players[responder];
  for (const r of RES) if ((offer.get[r] || 0) > R.hand[r]) return { accept: false, reason: `doesn't have the ${r}` };
  const from = offer.from;
  if (careful) {
    const pts = publicPoints(state, from);
    if (pts >= state.target - 2) return { accept: false, reason: 'won\'t help someone that close to winning' };
  }
  const list = goals || rankGoals(state, responder);
  const goal = list[0] || null;
  let gainV = 0;
  let lossV = 0;
  const got = emptyHand();
  for (const r of RES) {
    for (let i = 0; i < (offer.give[r] || 0); i++) {
      gainV += cardWorth(state, responder, r, goal, got[r]);
      got[r]++;
    }
  }
  const lost = emptyHand();
  for (const r of RES) {
    for (let i = 0; i < (offer.get[r] || 0); i++) {
      lost[r]++;
      lossV += cardWorth(state, responder, r, goal, -lost[r]);
    }
  }
  const margin = careful ? 0.4 : 0;
  if (gainV - lossV > margin) return { accept: true, reason: 'it helps their plan', value: gainV - lossV };
  return { accept: false, reason: 'not worth it for them', value: gainV - lossV };
}

// A trade this player might propose to the table to close the gap on their plan.
// A counter worth making to `offer`, a swap proposed by another player: ask for
// a card on offer that the current plan lacks, and pay with the card the plan
// can best spare. Null when nothing on offer helps, or there is nothing to pay with.
export function suggestCounter(state, p, offer, goals = rankGoals(state, p)) {
  const goal = goals[0] || null;
  if (!goal) return null;
  const hand = state.players[p].hand;
  const { missing } = goal.missing;
  const want = RES.filter((r) => (offer.give[r] || 0) > 0 && (missing[r] || 0) > 0).sort((a, b) => missing[b] - missing[a])[0];
  if (!want) return null;
  let pay = null;
  let best = 0;
  for (const r of RES) {
    if (r === want) continue;
    const spare = hand[r] - (goal.cost[r] || 0);
    if (spare < 1) continue;
    // lean towards what they asked for, since that is what they are short of
    const score = spare + ((offer.get[r] || 0) > 0 ? 0.5 : 0);
    if (score > best) {
      best = score;
      pay = r;
    }
  }
  if (!pay) return null;
  return { give: { [pay]: 1 }, get: { [want]: 1 } };
}

export function proposeOffer(state, p, goal, tried = []) {
  if (!goal) return null;
  const hand = state.players[p].hand;
  const { missing, total } = goal.missing;
  if (total === 0 || total > 2) return null;
  const want = Object.keys(missing).sort((a, b) => missing[b] - missing[a])[0];
  if (heldByOthers(state, p, want) <= 0) return null;
  let giveRes = null;
  let best = 0;
  for (const r of RES) {
    if (r === want) continue;
    const spare = hand[r] - (goal.cost[r] || 0);
    if (spare > best) {
      best = spare;
      giveRes = r;
    }
  }
  if (!giveRes) return null;
  const options = [{ give: { [giveRes]: 1 }, get: { [want]: 1 } }];
  if (best >= 3) options.push({ give: { [giveRes]: 2 }, get: { [want]: 1 } });
  for (const o of options) {
    const sig = JSON.stringify(o);
    if (!tried.includes(sig)) return { ...o, sig };
  }
  return null;
}

// ---------------------------------------------------------------- charters

// Which charter (if any) is worth playing right now, and how.
export function chooseCharter(state, p, goals = rankGoals(state, p), { simple = false } = {}) {
  const can = playableCharters(state, p);
  if (Object.keys(can).length === 0) return null;
  const P = state.players[p];
  const stage = state.turn.stage;
  const best = goals[0] || null;

  if (can.watch) {
    const raided = state.board.hexes[state.raiders].vertices.some((v) => state.vOwner[v]?.p === p);
    const aw = state.awards.watch;
    const wouldTake = aw.holder !== p && P.played.watch + 1 >= WATCH_AWARD_MIN && P.played.watch + 1 > aw.count;
    if (raided) return { action: { type: 'play', card: 'watch' }, why: 'raided' };
    if (wouldTake) return { action: { type: 'play', card: 'watch' }, why: 'award' };
    if (!simple && stage === 'main' && can.watch >= 2) return { action: { type: 'play', card: 'watch' }, why: 'spare' };
  }
  if (stage !== 'main') return null;

  if (can.windfall && best && best.missing.total > 0 && best.missing.total <= 2) {
    const picks = [];
    for (const r in best.missing.missing) for (let i = 0; i < best.missing.missing[r]; i++) picks.push(r);
    while (picks.length < 2) picks.push(picks[0]);
    const need = emptyHand();
    for (const r of picks) need[r]++;
    if (RES.every((r) => need[r] <= state.bank[r])) {
      return { action: { type: 'play', card: 'windfall', res: picks.slice(0, 2) }, why: 'completes', goal: best };
    }
  }
  if (can.corner) {
    let pickRes = null;
    let pickCount = 0;
    for (const r of RES) {
      const held = heldByOthers(state, p, r);
      const wanted = best && best.missing.missing[r] ? 1.5 : 1;
      if (held * wanted > pickCount) {
        pickCount = held * wanted;
        pickRes = r;
      }
    }
    const held = pickRes ? heldByOthers(state, p, pickRes) : 0;
    const closes = best && best.missing.missing[pickRes] && held >= best.missing.missing[pickRes] && best.missing.total === best.missing.missing[pickRes];
    if (pickRes && (held >= 5 || (closes && held >= 2))) {
      return { action: { type: 'play', card: 'corner', res: pickRes }, why: 'corner', held };
    }
  }
  if (can.survey && best && (best.kind === 'expand' || best.kind === 'road-award')) {
    return { action: { type: 'play', card: 'survey' }, why: 'survey', goal: best };
  }
  return null;
}

// ---------------------------------------------------------------- the main decision

// What to do next in the build-and-trade part of a turn, and why.
// Returns { action, code, goal, ... }. `action` may be { type: 'offer', ... },
// which is a proposal to the table rather than an engine action.
//   code: 'charter' | 'build' | 'bank' | 'offer' | 'side' | 'shed' | 'wait' | 'none'
export function decideMain(state, p, { simple = false, memo = { offers: 0, tried: [] }, allowTrades = true } = {}) {
  const P = state.players[p];
  const goals = rankGoals(state, p, { simple });
  if (allowTrades) {
    const charter = chooseCharter(state, p, goals, { simple });
    if (charter) return { code: 'charter', action: charter.action, charter, goal: goals[0] || null, goals };
  }
  const best = goals[0];
  if (!best) return { code: 'none', action: { type: 'end' }, goal: null, goals };
  if (best.ready) return { code: 'build', action: best.step, goal: best, goals };

  if (allowTrades) {
    const trades = bankTradesFor(state, p, best.cost);
    if (trades && trades.length) return { code: 'bank', action: trades[0], trades, goal: best, goals };

    if (memo.offers < (simple ? 1 : 2)) {
      const offer = proposeOffer(state, p, best, memo.tried);
      if (offer) return { code: 'offer', action: { type: 'offer', give: offer.give, get: offer.get }, offer, goal: best, goals };
    }
  }

  const crowded = handSize(P.hand) > 7;
  for (const g of goals.slice(1)) {
    if (!g.ready) continue;
    const after = { ...P.hand };
    for (const r in g.nextCost) after[r] -= g.nextCost[r];
    const setsBack = missingFor(after, best.cost).total > best.missing.total;
    if (!setsBack || crowded || best.turns > 4) return { code: 'side', action: g.step, goal: g, main: best, goals };
  }

  if (crowded && allowTrades) {
    for (const get of Object.keys(best.missing.missing)) {
      if (state.bank[get] <= 0) continue;
      for (const give of RES) {
        if (give === get) continue;
        const spare = P.hand[give] - (best.cost[give] || 0);
        if (spare >= tradeRatio(state, p, give)) return { code: 'shed', action: { type: 'bank', give, get }, goal: best, goals };
      }
    }
  }
  return { code: 'wait', action: { type: 'end' }, goal: best, goals };
}
