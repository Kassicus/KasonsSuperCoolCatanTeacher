// Computer opponents.
//
// easy   - builds whatever it can afford, more or less at random
// medium - counts pips and follows a plan, but ignores finer points
// hard   - weighs scarcity, synergy, ports, tempo, the awards and who is winning
//
// `botAct` returns one engine action at a time. It may also return
// { type: 'offer', give, get }, which is not an engine action: the caller asks
// the other players and, if someone accepts, applies a `trade` action.

import { RES, COST, emptyHand, handSize } from '../engine/constants.js';
import {
  stageOf,
  currentActor,
  listActions,
  buildSpots,
  canAfford,
  publicPoints,
  playableCharters,
  roadLength,
} from '../engine/game.js';
import { rand, pick } from '../engine/rng.js';
import {
  rankSetupSpots,
  rankSetupRoads,
  rankGoals,
  rankRaidHexes,
  rankStealTargets,
  chooseDiscard,
  judgeOffer,
  chooseCharter,
  decideMain,
} from './evaluate.js';

export function newBotContext(seed = 1) {
  return { rng: { rng: seed >>> 0 }, memo: { key: null, offers: 0, tried: [] } };
}

function memoFor(state, p, ctx) {
  const key = `${state.turn ? state.turn.n : 0}:${p}`;
  if (ctx.memo.key !== key) ctx.memo = { key, offers: 0, tried: [] };
  return ctx.memo;
}

export function botAct(state, ctx) {
  const p = currentActor(state);
  const level = state.players[p].level || 'medium';
  const stage = stageOf(state);
  if (level === 'easy') return easyAct(state, p, stage, ctx.rng);
  return smartAct(state, p, stage, ctx, level === 'medium');
}

// ---------------------------------------------------------------- medium / hard

function smartAct(state, p, stage, ctx, simple) {
  const rng = ctx.rng;
  switch (stage) {
    case 'setup-village': {
      const ranked = rankSetupSpots(state, p, { simple });
      let i = 0;
      if (simple) {
        const x = rand(rng);
        i = x < 0.6 ? 0 : x < 0.85 ? 1 : 2;
      }
      return { type: 'village', vertex: ranked[Math.min(i, ranked.length - 1)].vertex };
    }
    case 'setup-road': {
      const ranked = rankSetupRoads(state, p, state.setup.lastVertex, { simple });
      return { type: 'road', edge: ranked[0].edge };
    }
    case 'preroll': {
      const goals = rankGoals(state, p, { simple });
      const c = chooseCharter(state, p, goals, { simple });
      return c ? c.action : { type: 'roll' };
    }
    case 'discard':
      return { type: 'discard', player: p, cards: chooseDiscard(state, p, rankGoals(state, p, { simple })) };
    case 'raid-move': {
      const ranked = rankRaidHexes(state, p);
      const i = simple && ranked.length > 1 && rand(rng) < 0.3 ? 1 : 0;
      return { type: 'raid', hex: ranked[i].hex };
    }
    case 'raid-steal': {
      const ranked = rankStealTargets(state, p, state.turn.stealTargets);
      return { type: 'steal', from: ranked[0].player };
    }
    case 'survey':
      return surveyAct(state, p, simple);
    case 'main':
      return mainAct(state, p, ctx, simple);
    case 'extra':
      return extraAct(state, p, simple);
    default:
      throw new Error(`Bot has nothing to do in stage ${stage}`);
  }
}

function surveyAct(state, p, simple) {
  const goals = rankGoals(state, p, { simple });
  const g = goals.find((x) => x.kind === 'expand' || x.kind === 'road-award');
  if (g) return g.step;
  // otherwise only lay a road if it makes the longest chain longer
  const P = state.players[p];
  const before = roadLength(state, p);
  let bestEdge = null;
  let bestLen = before;
  for (const e of buildSpots(state, p).roads) {
    state.eOwner[e] = p;
    P.roads.push(e);
    const len = roadLength(state, p);
    P.roads.pop();
    state.eOwner[e] = null;
    if (len > bestLen) {
      bestLen = len;
      bestEdge = e;
    }
  }
  return bestEdge !== null ? { type: 'road', edge: bestEdge } : { type: 'endSurvey' };
}

function mainAct(state, p, ctx, simple) {
  const memo = memoFor(state, p, ctx);
  const d = decideMain(state, p, { simple, memo });
  if (d.code === 'offer') {
    memo.offers++;
    memo.tried.push(d.offer.sig);
  }
  return d.action;
}

function extraAct(state, p, simple) {
  const d = decideMain(state, p, { simple, allowTrades: false });
  return d.action.type === 'end' ? { type: 'pass' } : d.action;
}

// ---------------------------------------------------------------- easy

function randomDiscard(state, p, rng) {
  const hand = { ...state.players[p].hand };
  const out = emptyHand();
  let due = Math.floor(handSize(hand) / 2);
  while (due-- > 0) {
    const pool = RES.filter((r) => hand[r] > 0);
    const r = pick(rng, pool);
    hand[r]--;
    out[r]++;
  }
  return out;
}

function easyBuild(state, p, rng, eagerness) {
  const P = state.players[p];
  const spots = buildSpots(state, p);
  if (canAfford(P.hand, COST.town) && spots.towns.length && rand(rng) < 0.7 * eagerness) return { type: 'town', vertex: pick(rng, spots.towns) };
  if (canAfford(P.hand, COST.village) && spots.villages.length && rand(rng) < 0.8 * eagerness) return { type: 'village', vertex: pick(rng, spots.villages) };
  if (canAfford(P.hand, COST.charter) && state.deck.length && rand(rng) < 0.4 * eagerness) return { type: 'buy' };
  if (canAfford(P.hand, COST.road) && spots.roads.length && rand(rng) < 0.45 * eagerness) return { type: 'road', edge: pick(rng, spots.roads) };
  return null;
}

function easyAct(state, p, stage, rng) {
  const P = state.players[p];
  switch (stage) {
    case 'setup-village': {
      const ranked = rankSetupSpots(state, p, { simple: true });
      const pool = ranked.slice(0, Math.max(3, Math.ceil(ranked.length * 0.6)));
      return { type: 'village', vertex: pick(rng, pool).vertex };
    }
    case 'setup-road': {
      const edges = state.board.vertices[state.setup.lastVertex].edges.filter((e) => state.eOwner[e] === null);
      return { type: 'road', edge: pick(rng, edges) };
    }
    case 'preroll':
      return { type: 'roll' };
    case 'discard':
      return { type: 'discard', player: p, cards: randomDiscard(state, p, rng) };
    case 'raid-move': {
      const all = state.board.hexes.filter((h) => h.id !== state.raiders);
      const good = all.filter((h) => {
        const owners = h.vertices.map((v) => state.vOwner[v]).filter(Boolean);
        return owners.length > 0 && owners.every((o) => o.p !== p);
      });
      return { type: 'raid', hex: pick(rng, good.length ? good : all).id };
    }
    case 'raid-steal':
      return { type: 'steal', from: pick(rng, state.turn.stealTargets) };
    case 'survey': {
      const roads = buildSpots(state, p).roads;
      return roads.length ? { type: 'road', edge: pick(rng, roads) } : { type: 'endSurvey' };
    }
    case 'main': {
      if (rand(rng) < 0.35) {
        const can = playableCharters(state, p);
        if (can.watch) return { type: 'play', card: 'watch' };
        if (can.survey) return { type: 'play', card: 'survey' };
        if (can.corner) return { type: 'play', card: 'corner', res: pick(rng, RES) };
        if (can.windfall) {
          const plays = listActions(state).filter((a) => a.type === 'play' && a.card === 'windfall');
          if (plays.length) return pick(rng, plays);
        }
      }
      const build = easyBuild(state, p, rng, 1);
      if (build) return build;
      if (handSize(P.hand) > 8) {
        const banks = listActions(state).filter((a) => a.type === 'bank');
        if (banks.length) return pick(rng, banks);
      }
      return { type: 'end' };
    }
    case 'extra':
      return easyBuild(state, p, rng, 0.6) || { type: 'pass' };
    default:
      throw new Error(`Bot has nothing to do in stage ${stage}`);
  }
}

// ---------------------------------------------------------------- trading

// A bot's answer to a trade offer. `offer` = { from, give, get } where `give`
// is what the bot would receive.
export function botRespond(state, responder, offer, rng) {
  const R = state.players[responder];
  const level = R.level || 'medium';
  if (level === 'easy') {
    for (const r of RES) if ((offer.get[r] || 0) > R.hand[r]) return { accept: false, reason: `doesn't have the ${r}` };
    const spare = RES.every((r) => !(offer.get[r] > 0) || R.hand[r] >= 2);
    if (spare && rand(rng) < 0.6) return { accept: true, reason: 'has cards to spare' };
    return { accept: false, reason: 'would rather keep their cards' };
  }
  const simple = level === 'medium';
  return judgeOffer(state, responder, offer, { careful: !simple, goals: rankGoals(state, responder, { simple }) });
}

// Among players who said yes, trade with whoever is furthest from winning.
export function choosePartner(state, accepters) {
  return accepters.slice().sort((a, b) => publicPoints(state, a) - publicPoints(state, b))[0];
}
