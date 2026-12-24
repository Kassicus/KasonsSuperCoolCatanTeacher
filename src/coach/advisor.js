// The built-in advisor: turns the engine's evaluation into advice a person can
// read. It runs in the page and needs no network.

import { RES, PIECES, HAND_LIMIT, ROAD_AWARD_MIN, handSize } from '../engine/constants.js';
import { stageOf, currentActor, publicPoints, tradeRatio, buildSpots, roadLength } from '../engine/game.js';
import {
  rankSetupSpots,
  rankSetupRoads,
  rankGoals,
  rankRaidHexes,
  rankStealTargets,
  chooseDiscard,
  chooseCharter,
  decideMain,
  spotInfo,
  incomePerRoll,
  productionOf,
  boardInfo,
  pipsOf,
  planOf,
  PLAN_RES,
} from '../ai/evaluate.js';
import { TERRAIN } from '../engine/constants.js';

// ---------------------------------------------------------------- wording

export const list = (arr) =>
  arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`;
export const cards = (obj) => list(RES.filter((r) => obj[r] > 0).map((r) => `${obj[r]} ${r}`));
export const tileName = (t) => (t.res ? `${t.res} ${t.number}` : 'wasteland');
export const spotName = (info) => info.tiles.map(tileName).join(', ');
export const portName = (type) => (type === 'any' ? '3:1 port' : `2:1 ${type} port`);
export const hexName = (state, id) => {
  const h = state.board.hexes[id];
  const r = TERRAIN[h.terrain];
  return r ? `${r} ${h.number}` : 'wasteland';
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const LABELS = 'ABCDEF';

// The plans a player can set for their seat. `label` goes on the button,
// `name` reads naturally after "your plan is".
export const PLANS = {
  roads: { label: 'Great Road', name: 'the Great Road' },
  towns: { label: 'Towns', name: 'towns' },
  villages: { label: 'Villages', name: 'new villages' },
  charters: { label: 'Charters', name: 'charters' },
};

export function goalTitle(goal) {
  switch (goal.kind) {
    case 'town':
      return `a town on your village at ${spotName(goal.info)}`;
    case 'village':
      return `a village at ${spotName(goal.info)}`;
    case 'expand':
      return `a village at ${spotName(goal.info)} (${plural(goal.roads, 'road')} away)`;
    case 'charter':
      return 'a charter';
    case 'road-award':
      return goal.defend ? 'a longer road, to keep the Great Road' : `the Great Road (${plural(goal.roads, 'more road')})`;
    default:
      return 'your next build';
  }
}

function goalPick(goal, label) {
  if (goal.kind === 'charter') return null;
  if (goal.kind === 'town' || goal.kind === 'village') return { label, kind: 'vertex', id: goal.vertex };
  if (goal.step.type === 'road') return { label, kind: 'edge', id: goal.step.edge, also: goal.vertex ?? null };
  return null;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Resources this spot produces that few tiles on this board produce.
function scarceOn(state, info) {
  const { total, avg } = boardInfo(state.board);
  return info.resources.filter((r) => total[r] <= avg * 0.8);
}

function spotReasons(state, p, s, { setup = false } = {}) {
  const why = [];
  const { info, parts, fresh } = s;
  const owns = state.players[p] && state.players[p].villages.length + state.players[p].towns.length > 0;
  why.push(`${info.pips} pips of income: ${spotName(info)}.`);
  const plan = planOf(state, p);
  if (plan && parts.plan > 0) {
    const made = PLAN_RES[plan].filter((r) => info.byRes[r] > 0);
    why.push(`Produces ${list(made)}, which your plan (${PLANS[plan].name}) runs on.`);
  }
  if (owns && fresh.length) why.push(`Adds ${list(fresh)}, which you don't produce yet.`);
  if (!owns && info.resources.length === 3) why.push('Three different resources from one spot.');
  if (parts.combo > 0) {
    // mirror the scoring: a pair counts when this spot completes it
    const have = productionOf(state, p);
    const pair = (a, b, use) => {
      const after = (r) => have[r] + info.byRes[r] > 0;
      if (!after(a) || !after(b) || (have[a] > 0 && have[b] > 0)) return;
      if (info.byRes[a] > 0 && info.byRes[b] > 0) why.push(`Gives you ${a} and ${b} together: ${use}`);
      else {
        const added = info.byRes[a] > 0 ? a : b;
        why.push(`Its ${added} pairs with the ${added === a ? b : a} you already produce: ${use}`);
      }
    };
    pair('timber', 'clay', 'the pair that builds roads and villages.');
    pair('grain', 'stone', 'the pair that builds towns and buys charters.');
  }
  const scarce = scarceOn(state, info);
  if (scarce.length) why.push(`${cap(list(scarce))} ${scarce.length > 1 ? 'are' : 'is'} scarce on this board, so this spot is worth more than its pips suggest.`);
  if (info.port === 'any') why.push('Sits on a 3:1 port: trade any three matching cards for one.');
  else if (info.port) why.push(`Sits on the ${portName(info.port)}: worth a lot if you produce plenty of ${info.port}.`);
  if (parts.spread < 0) why.push('Two of its tiles share a number, so it pays in bursts.');
  if (info.tiles.length < 3) why.push(`It touches only ${plural(info.tiles.length, 'tile')}.`);
  if (setup && parts.growth > 1.1) why.push('There is a good free spot two roads away to grow into.');
  return why;
}

function goalReasons(state, p, goal) {
  const why = [];
  switch (goal.kind) {
    case 'town':
      why.push(`+1 point, and that spot pays double from now on (${goal.info.pips} pips: ${spotName(goal.info)}).`);
      break;
    case 'village':
      why.push('+1 point.');
      why.push(...spotReasons(state, p, goal.spot));
      break;
    case 'expand':
      why.push(`The road is the first step towards a new village worth ${goal.info.pips} pips.`);
      why.push(...spotReasons(state, p, goal.spot).slice(1));
      break;
    case 'charter':
      why.push('Most charters are Watch cards (move the raiders and steal a card); five are Landmarks worth a hidden point.');
      if (goal.watchNeeded <= 2 && state.awards.watch.holder !== p) {
        why.push(`You are ${plural(goal.watchNeeded, 'Watch card')} from Strongest Watch, which is 2 points.`);
      }
      break;
    case 'road-award':
      if (goal.defend) why.push(`Another player is within a road of your chain. A chain of ${goal.length} keeps the Great Road and its 2 points.`);
      else why.push(`A chain of ${goal.length} roads takes the Great Road: 2 points.`);
      break;
  }
  return why;
}

// Where a road that is the next step of a goal leads, to finish "Build a road along A, ...".
const roadTowards = (goal) => (goal.defend ? 'to keep the Great Road' : `towards ${goalTitle(goal)}`);

// The same goal in two or three words, for one-line hints.
function goalShort(goal) {
  switch (goal.kind) {
    case 'town':
      return 'a town';
    case 'village':
    case 'expand':
      return 'a new village';
    case 'charter':
      return 'a charter';
    case 'road-award':
      return goal.defend ? 'a longer road' : 'the Great Road';
    default:
      return 'your next build';
  }
}

// ---------------------------------------------------------------- the player's plan

// Where the Great Road stands for this player, in a sentence.
function roadStanding(state, p) {
  const cur = state.roadLen[p] ?? roadLength(state, p);
  const aw = state.awards.road;
  if (aw.holder === p) return `You hold it with a chain of ${cur}.`;
  if (aw.holder === null) return `Nobody holds it yet. Your longest chain is ${cur}, and the first chain of ${ROAD_AWARD_MIN} takes it.`;
  return `${state.players[aw.holder].name} holds it with a chain of ${aw.length}. Your longest chain is ${cur}, so you need ${aw.length + 1}.`;
}

// Why a plan has no move from this position.
function planStuck(state, p, plan) {
  const P = state.players[p];
  switch (plan) {
    case 'roads':
      if (state.awards.road.holder === p) return 'You hold the Great Road and nobody is within a road of your chain.';
      if (P.roads.length >= PIECES.road) return `All ${PIECES.road} of your road pieces are on the board.`;
      return 'No road you could build in the next two would lengthen your chain.';
    case 'towns':
      if (P.towns.length >= PIECES.town) return `All ${PIECES.town} of your town pieces are on the board.`;
      return 'You have no village left to upgrade.';
    case 'villages':
      if (P.villages.length >= PIECES.village) return `All ${PIECES.village} of your village pieces are on the board. Upgrading one to a town gives a piece back.`;
      return 'There is no free spot within two roads of your network.';
    default:
      return 'The charter deck is empty.';
  }
}

const PLAN_TEXT = {
  roads: [
    'Plan set: go for the Great Road.',
    `It is 2 points for the longest unbroken chain of roads, once that chain is at least ${ROAD_AWARD_MIN} long. A road costs 1 timber and 1 clay, so those are the cards to keep and to ask for in trades.`,
  ],
  towns: [
    'Plan set: turn your villages into towns.',
    'A town is 1 more point and collects double from its tiles. It costs 2 grain and 3 stone, so keep those and trade other cards for them.',
  ],
  villages: [
    'Plan set: spread out with new villages.',
    'Each village is a point and a new source of cards. It costs 1 timber, 1 clay, 1 wool and 1 grain, plus a road or two (1 timber and 1 clay each) to reach a free spot.',
  ],
  charters: [
    'Plan set: buy charters.',
    'A charter costs 1 wool, 1 grain and 1 stone. Most are Watch cards: play 3, and more than anyone else, for Strongest Watch and its 2 points. A few are Landmarks, each a hidden point.',
  ],
};

// What the coach says when a player sets (or clears) their plan.
export function planBrief(state, p) {
  const plan = planOf(state, p);
  if (!plan) return ['Plan cleared: I will recommend whatever looks strongest each turn.'];
  const lines = [...PLAN_TEXT[plan]];
  if (state.phase === 'setup') {
    lines.push(`For your starting villages I will lean towards spots that produce ${list(PLAN_RES[plan])}.`);
    return lines;
  }
  if (state.phase !== 'play') return lines;
  if (plan === 'roads') lines.push(roadStanding(state, p));
  const goal = rankGoals(state, p).find((g) => g.planned);
  if (goal) {
    const need = cards(goal.missing.missing);
    const afford = goal.missing.total === 0 ? 'You can afford it now.' : goal.ready ? `You can afford the first step now. All of it still needs ${need}.` : `You still need ${need}.`;
    lines.push(`Next step: ${goalTitle(goal)}. ${afford}`);
  } else {
    lines.push(`${planStuck(state, p, plan)} Until that changes I will suggest the best move overall.`);
  }
  lines.push('Best move, move reviews and my comments on trade offers all follow this plan from now on.');
  return lines;
}

// What the coach is steering this seat towards right now.
//   plan: the plan the player set, or null     goal: the top-ranked goal
//   title, short, needs: that goal in words    planned: the goal belongs to the plan
//   stuck: why the plan has no move, if so
export function aimOf(state, p) {
  const plan = planOf(state, p);
  const goal = state.phase === 'play' ? rankGoals(state, p)[0] || null : null;
  return {
    plan,
    goal,
    title: goal ? goalTitle(goal) : '',
    short: goal ? goalShort(goal) : '',
    needs: goal && goal.missing.total ? cards(goal.missing.missing) : '',
    planned: !!(goal && goal.planned),
    stuck: plan && goal && !goal.planned && !goal.wins ? planStuck(state, p, plan) : '',
  };
}

// ---------------------------------------------------------------- advice

const idle = (headline) => ({ headline, why: [], picks: [], action: null, alternatives: [] });

// `memo` ({ offers, tried }) lists the swaps already refused this turn.
export function advise(state, p, { memo = null } = {}) {
  if (state.phase === 'over') return idle('The game is over.');
  const actor = currentActor(state);
  if (actor !== p) return idle(`Waiting for ${state.players[actor].name}.`);
  const stage = stageOf(state);
  const P = state.players[p];

  switch (stage) {
    case 'setup-village': {
      const ranked = rankSetupSpots(state, p).slice(0, 3);
      const picks = ranked.map((s, i) => ({
        label: LABELS[i],
        kind: 'vertex',
        id: s.vertex,
        title: `${s.info.pips} pips: ${spotName(s.info)}${s.info.port ? `, ${portName(s.info.port)}` : ''}`,
      }));
      const second = state.setup.index >= state.players.length;
      const why = spotReasons(state, p, ranked[0], { setup: true });
      if (second) why.push('This is your second village, so you also start with one card from each tile it touches.');
      return {
        headline: `Place your village on spot A.`,
        why,
        picks,
        action: { type: 'village', vertex: ranked[0].vertex },
        alternatives: picks.slice(1).map((k) => `Spot ${k.label}: ${k.title}.`),
      };
    }
    case 'setup-road': {
      const ranked = rankSetupRoads(state, p, state.setup.lastVertex);
      const best = ranked[0];
      const why = best.toward
        ? [`It points at a free spot worth ${best.toward.info.pips} pips (${spotName(best.toward.info)}), your best place to grow next.`]
        : ['No strong spot is close by, so any direction is fine.'];
      const picks = [{ label: 'A', kind: 'edge', id: best.edge, also: best.toward ? best.toward.vertex : null }];
      return { headline: 'Point your road along A.', why, picks, action: { type: 'road', edge: best.edge }, alternatives: [] };
    }
    case 'preroll': {
      const c = chooseCharter(state, p, rankGoals(state, p));
      if (c && c.action.card === 'watch') {
        const why =
          c.why === 'raided'
            ? [`The raiders sit on your ${hexName(state, state.raiders)}. Move them first and that tile can pay you on this very roll.`]
            : c.why === 'award'
              ? ['This Watch card takes Strongest Watch: 2 points.']
              : ['You have Watch cards to spare; playing one moves you towards Strongest Watch.'];
        return { headline: 'Play a Watch card before you roll.', why, picks: [], action: c.action, alternatives: ['Or simply roll.'] };
      }
      return { headline: 'Roll the dice.', why: [], picks: [], action: { type: 'roll' }, alternatives: [] };
    }
    case 'discard': {
      const goals = rankGoals(state, p);
      const give = chooseDiscard(state, p, goals);
      const why = goals.length ? [`Keep what your next build needs: ${goalTitle(goals[0])}.`] : ['Shed the resource you hold most of.'];
      return { headline: `Discard ${cards(give)}.`, why, picks: [], action: { type: 'discard', player: p, cards: give }, alternatives: [] };
    }
    case 'raid-move': {
      let ranked = rankRaidHexes(state, p);
      const clean = ranked.filter((r) => r.own === 0);
      if (clean.length) ranked = clean;
      ranked = ranked.slice(0, 3);
      const describe = (r) => {
        const why = [];
        const names = Object.keys(r.victims).map((o) => state.players[o].name);
        if (names.length) why.push(`Shuts off ${hexName(state, r.hex)} (${plural(r.pips, 'pip')}) for ${list(names)}.`);
        else why.push('Nobody builds there, so it hurts no one. Use it only to free your own tile.');
        const leader = Object.keys(r.victims)
          .map(Number)
          .sort((a, b) => publicPoints(state, b) - publicPoints(state, a))[0];
        if (leader !== undefined && publicPoints(state, leader) >= Math.max(...state.players.map((O) => publicPoints(state, O.id)))) {
          why.push(`${state.players[leader].name} is in the lead with ${plural(publicPoints(state, leader), 'point')}.`);
        }
        if (r.targets.length) why.push(`You then steal a card from ${list(r.targets.map((o) => state.players[o].name))}${r.targets.length > 1 ? ' (your choice)' : ''}.`);
        return why;
      };
      const picks = ranked.map((r, i) => ({ label: LABELS[i], kind: 'hex', id: r.hex, title: hexName(state, r.hex) }));
      return {
        headline: `Move the raiders to A (${hexName(state, ranked[0].hex)}).`,
        why: describe(ranked[0]),
        picks,
        action: { type: 'raid', hex: ranked[0].hex },
        alternatives: ranked.slice(1).map((r, i) => `Tile ${LABELS[i + 1]}: ${describe(r)[0]}`),
      };
    }
    case 'raid-steal': {
      const ranked = rankStealTargets(state, p, state.turn.stealTargets);
      const o = ranked[0].player;
      const O = state.players[o];
      return {
        headline: `Steal from ${O.name}.`,
        why: [`${O.name} has ${plural(publicPoints(state, o), 'point')} and ${plural(handSize(O.hand), 'card')}. Take from whoever is ahead, or whoever holds the most.`],
        picks: [],
        action: { type: 'steal', from: o },
        alternatives: [],
      };
    }
    case 'survey': {
      const goals = rankGoals(state, p);
      const g = goals.find((x) => x.kind === 'expand' || x.kind === 'road-award');
      if (g) {
        return {
          headline: `Lay a free road along A, ${roadTowards(g)}.`,
          why: goalReasons(state, p, g),
          picks: [goalPick(g, 'A')].filter(Boolean),
          action: g.step,
          alternatives: [],
        };
      }
      return { headline: 'Lay your free roads where they lengthen your longest chain.', why: [], picks: [], action: null, alternatives: [] };
    }
    case 'main':
    case 'extra':
      return adviseMain(state, p, stage === 'main');
    default:
      return idle('Nothing to do right now.');
  }

  function adviseMain(state, p, allowTrades) {
    const d = decideMain(state, p, memo ? { allowTrades, memo } : { allowTrades });
    const endWord = allowTrades ? 'End your turn' : 'Pass';
    const size = handSize(P.hand);
    const risk = size > HAND_LIMIT ? `You hold ${size} cards: a 7 (one roll in six) would cost you ${Math.floor(size / 2)}.` : null;
    const others = d.goals
      .filter((g) => g !== d.goal && g !== d.main)
      .slice(0, 2)
      .map((g) => `${g.ready ? 'You could also build' : 'Later'}: ${goalTitle(g)}${g.ready ? '' : ` (need ${cards(g.missing.missing)})`}.`);
    const pick = d.goal ? goalPick(d.goal, 'A') : null;
    const picks = pick ? [pick] : [];

    // how this advice sits with the plan the player set, if any
    const plan = planOf(state, p);
    const top = d.goals[0] || null;
    let follows = [];
    let aside = [];
    if (plan && top) {
      const name = PLANS[plan].name;
      if (top.wins) follows = [`This wins the game, so it comes before your plan (${name}).`];
      else if (top.planned) {
        follows = [`This follows your plan: ${name}.`];
        aside = [`Your plan (${name}) is still what you are saving for.`];
      } else {
        follows = [`Your plan (${name}) has no move from here. ${planStuck(state, p, plan)} So this is the best move overall.`];
        aside = follows;
      }
    }

    switch (d.code) {
      case 'charter': {
        const card = d.action.card;
        if (card === 'watch') {
          return {
            headline: 'Play a Watch card.',
            why: [d.charter.why === 'award' ? 'It takes Strongest Watch: 2 points.' : 'It moves the raiders, steals a card, and counts towards Strongest Watch.'],
            picks: [],
            action: d.action,
            alternatives: others,
          };
        }
        if (card === 'windfall') {
          return {
            headline: `Play Windfall and take ${list(d.action.res)}.`,
            why: [`That is exactly what you are missing for ${goalTitle(d.charter.goal)}.`],
            picks,
            action: d.action,
            alternatives: others,
          };
        }
        if (card === 'corner') {
          return {
            headline: `Play Corner and name ${d.action.res}.`,
            why: [`The other players hold ${plural(d.charter.held, `${d.action.res} card`)} between them. You can count this at the table: it is whatever is missing from the bank and your own hand.`],
            picks: [],
            action: d.action,
            alternatives: others,
          };
        }
        return {
          headline: 'Play Survey for two free roads.',
          why: [`Your next build needs roads: ${goalTitle(d.charter.goal)}.`],
          picks,
          action: d.action,
          alternatives: others,
        };
      }
      case 'build':
        return {
          headline: d.goal.kind === 'charter' ? 'Buy a charter.' : d.goal.step.type === 'road' ? `Build a road along A, ${roadTowards(d.goal)}.` : `Build ${goalTitle(d.goal)} (A).`,
          why: [...goalReasons(state, p, d.goal), ...follows],
          picks,
          action: d.action,
          alternatives: others,
        };
      case 'bank': {
        const lines = d.trades.map((t) => `${tradeRatio(state, p, t.give)} ${t.give} for 1 ${t.get}`);
        return {
          headline: `Trade with the bank (${list(lines)}), then build ${goalTitle(d.goal)}.`,
          why: [...goalReasons(state, p, d.goal), 'A bank trade is expensive, but finishing a build now beats holding cards.', ...follows],
          picks,
          action: d.action,
          alternatives: others,
        };
      }
      case 'offer':
        return {
          headline: `Offer ${cards(d.offer.give)} for ${cards(d.offer.get)}.`,
          why: [
            `You are ${cards(d.goal.missing.missing)} short of ${goalTitle(d.goal)}.`,
            'A one-for-one swap with another player is far cheaper than the bank.',
            ...follows,
          ],
          picks,
          action: d.action,
          alternatives: others,
        };
      case 'side':
        return {
          headline: d.goal.kind === 'charter' ? `Buy a charter, and keep saving for ${goalTitle(d.main)}.` : `Build ${goalTitle(d.goal)} now, and keep saving for ${goalTitle(d.main)}.`,
          why: [...goalReasons(state, p, d.goal), risk || 'It uses cards your main build does not need.', ...aside],
          picks,
          action: d.action,
          alternatives: others,
        };
      case 'shed':
        return {
          headline: `Trade ${tradeRatio(state, p, d.action.give)} ${d.action.give} for 1 ${d.action.get} with the bank.`,
          why: [risk, `It moves you towards ${goalTitle(d.goal)}.`, ...follows].filter(Boolean),
          picks: [],
          action: d.action,
          alternatives: others,
        };
      case 'wait': {
        const why = [`You still need ${cards(d.goal.missing.missing)}.`];
        const inc = incomePerRoll(state, p);
        const dry = Object.keys(d.goal.missing.missing).filter((r) => inc[r] === 0);
        if (dry.length) why.push(`You produce no ${list(dry)}, so plan to trade for it or build next to a ${list(dry)} tile.`);
        else why.push(`At your income that is about ${plural(Math.max(1, Math.round(d.goal.turns)), 'round')} away.`);
        if (risk) why.push(risk);
        why.push(...follows);
        return { headline: `${endWord} and keep saving for ${goalTitle(d.goal)}.`, why, picks, action: { type: allowTrades ? 'end' : 'pass' }, alternatives: others };
      }
      default:
        return { headline: `${endWord}.`, why: ['There is nothing useful to build right now.'], picks: [], action: { type: allowTrades ? 'end' : 'pass' }, alternatives: [] };
    }
  }
}

// Plain-text version of a piece of advice, for the coach panel.
export function adviceText(a) {
  const lines = [a.headline, ...a.why];
  if (a.alternatives.length) lines.push(...a.alternatives);
  return lines;
}

// ---------------------------------------------------------------- reviewing the player's own moves

function biggestEdge(top, mine) {
  const names = {
    production: top.info.pips > mine.info.pips ? 'it pays more often' : 'its resources are harder to come by on this board',
    variety: 'it adds resources you lack',
    port: 'it comes with a useful port',
    combo: 'its resources work as a pair',
    growth: 'it has more room to grow',
    plan: 'it produces more of what your plan runs on',
  };
  let best = null;
  let gap = 0.3;
  for (const k of Object.keys(names)) {
    const d = (top.parts[k] || 0) - (mine.parts[k] || 0);
    if (d > gap) {
      gap = d;
      best = k;
    }
  }
  return best ? names[best] : 'it scores a little higher overall';
}

// Compare what the player just did with what the engine would have done.
// `before` is the state before the action. Returns { grade, text } or null.
export function review(before, action, p) {
  const stage = stageOf(before);
  if (currentActor(before) !== p) return null;
  if (action.type === 'village' && (stage === 'setup-village' || stage === 'main' || stage === 'extra')) {
    let ranked;
    if (stage === 'setup-village') ranked = rankSetupSpots(before, p);
    else {
      ranked = rankGoals(before, p)
        .filter((g) => g.kind === 'village')
        .map((g) => ({ vertex: g.vertex, ...g.spot }))
        .sort((a, b) => b.score - a.score);
    }
    const i = ranked.findIndex((s) => s.vertex === action.vertex);
    if (i < 0 || ranked.length < 2) return null;
    const mine = ranked[i];
    const top = ranked[0];
    const what = `${mine.info.pips} pips (${spotName(mine.info)})`;
    if (i === 0) return { grade: 'best', text: `Strong pick: ${what} was my first choice too.` };
    const better = `${spotName(top.info)} (${top.info.pips} pips) because ${biggestEdge(top, mine)}`;
    if (i < 3 || mine.score >= top.score * 0.92) {
      return { grade: 'good', text: `Good pick: ${what}. I ranked it ${ordinal(i + 1)} of ${ranked.length}. It is a close call; I leaned to ${better}.` };
    }
    return {
      grade: i < Math.max(6, ranked.length / 4) ? 'ok' : 'miss',
      text: `You took ${what}, which I ranked ${ordinal(i + 1)} of ${ranked.length}. I preferred ${better}.`,
    };
  }
  if (action.type === 'town') {
    const towns = rankGoals(before, p).filter((g) => g.kind === 'town');
    if (towns.length < 2) return null;
    const mine = towns.find((g) => g.vertex === action.vertex);
    const top = towns[0];
    if (!mine || mine === top || mine.info.pips >= top.info.pips) return { grade: 'best', text: 'Good: you upgraded your most productive village.' };
    return { grade: 'ok', text: `You upgraded a ${mine.info.pips}-pip village. Your village at ${spotName(top.info)} pays more (${top.info.pips} pips), so doubling it would have earned more.` };
  }
  if (action.type === 'raid') {
    const ranked = rankRaidHexes(before, p);
    const i = ranked.findIndex((r) => r.hex === action.hex);
    if (i < 0) return null;
    const mine = ranked[i];
    const top = ranked[0];
    if (mine.own > 0) return { grade: 'miss', text: `The raiders now block your own ${hexName(before, mine.hex)}. Put them on tiles you have nothing on.` };
    if (i === 0 || mine.score >= top.score * 0.85) return { grade: 'best', text: `Good raid: ${hexName(before, mine.hex)} hurts the right player.` };
    const names = Object.keys(top.victims).map((o) => before.players[o].name);
    return { grade: 'ok', text: `That works, but ${hexName(before, top.hex)} would have hurt more${names.length ? ` (it blocks ${list(names)})` : ''}.` };
  }
  if (action.type === 'play') {
    const P = before.players[p];
    const left = P.charters.filter((c) => c.type !== 'landmark').length - 1;
    const bits = [];
    if (action.card === 'watch') {
      const n = P.played.watch + 1;
      bits.push(n >= 3 ? `That is ${n} Watch cards played.` : `That is ${n} Watch ${n === 1 ? 'card' : 'cards'} played: Strongest Watch needs at least 3, and more than anyone else.`);
    }
    if (left > 0) bits.push(`A turn allows one charter, so your other ${left === 1 ? 'one waits' : `${left} wait`} for later turns.`);
    return bits.length ? { grade: 'good', text: bits.join(' ') } : null;
  }
  if (action.type === 'end') {
    const d = decideMain(before, p);
    if (d.code === 'build' && d.goal.kind !== 'charter') {
      const what = d.goal.step.type === 'road' ? `a road ${roadTowards(d.goal)}` : goalTitle(d.goal);
      return { grade: 'miss', text: `You ended your turn while you could afford ${what}.` };
    }
    if (d.code === 'bank') return { grade: 'ok', text: `You could have traded with the bank and built ${goalTitle(d.goal)} this turn.` };
    const size = handSize(before.players[p].hand);
    if (size > HAND_LIMIT) return { grade: 'ok', text: `You are holding ${size} cards. A 7 would cost you ${Math.floor(size / 2)} of them, so try to spend or trade down.` };
    return null;
  }
  return null;
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ---------------------------------------------------------------- facts for the stats panel

export function incomeTable(state) {
  return state.players.map((P) => {
    const inc = incomePerRoll(state, P.id);
    return { p: P.id, inc, total: RES.reduce((s, r) => s + inc[r], 0) };
  });
}

export { spotInfo, pipsOf, buildSpots, roadLength };
