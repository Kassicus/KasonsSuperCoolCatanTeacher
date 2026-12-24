// Names, labels and log wording used across the interface.

import { RES, TERRAIN, COST } from '../engine/constants.js';

export const RES_NAME = { timber: 'Timber', clay: 'Clay', wool: 'Wool', grain: 'Grain', stone: 'Stone' };
export const TERRAIN_NAME = {
  woodland: 'Woodland',
  claybank: 'Claybank',
  meadow: 'Meadow',
  farmland: 'Farmland',
  crag: 'Crag',
  waste: 'Wasteland',
};
export const RES_TERRAIN = { timber: 'woodland', clay: 'claybank', wool: 'meadow', grain: 'farmland', stone: 'crag' };

export const CHARTERS = {
  watch: { name: 'Watch', text: 'Move the raiders and steal a card. Play three or more to claim Strongest Watch.' },
  survey: { name: 'Survey', text: 'Build two roads for free.' },
  windfall: { name: 'Windfall', text: 'Take any two resources from the bank.' },
  corner: { name: 'Corner', text: 'Name a resource. Every other player hands you all of theirs.' },
  landmark: { name: 'Landmark', text: 'Worth 1 point. It stays hidden in your hand and is never played.' },
};

export const BUILDS = {
  road: { name: 'Road', cost: COST.road, note: 'Connects your network. Five in a row can win the Great Road.' },
  village: { name: 'Village', cost: COST.village, note: '1 point. Collects from the tiles it touches.' },
  town: { name: 'Town', cost: COST.town, note: '2 points. Replaces a village and collects double.' },
  charter: { name: 'Charter', cost: COST.charter, note: 'A face-down card: usually a Watch, sometimes a point.' },
};

export const COLORS = [
  { id: 'red', name: 'Red', hex: '#D7263D' },
  { id: 'blue', name: 'Blue', hex: '#2F6FDE' },
  { id: 'orange', name: 'Orange', hex: '#F28C28' },
  { id: 'violet', name: 'Violet', hex: '#7B3FB5' },
  { id: 'mint', name: 'Mint', hex: '#19B58A' },
  { id: 'ink', name: 'Ink', hex: '#22252B' },
];
export const colorHex = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;

export const BOT_NAMES = ['Marlow', 'Juniper', 'Quill', 'Bramble', 'Soren', 'Tansy'];
export const LEVELS = {
  easy: { name: 'Easy bot', note: 'Builds whatever it can afford.' },
  medium: { name: 'Medium bot', note: 'Counts pips and follows a plan.' },
  hard: { name: 'Hard bot', note: 'Plans ahead, trades shrewdly, targets the leader.' },
};

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const list = (arr) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`);
export const cardsText = (obj) => list(RES.filter((r) => obj[r] > 0).map((r) => `${obj[r]} ${r}`));
export const costText = (cost) => cardsText(cost);

export function hexLabel(state, id) {
  const h = state.board.hexes[id];
  const r = TERRAIN[h.terrain];
  return r ? `${r} ${h.number}` : 'wasteland';
}

// One log line for an event, as a list of parts: plain strings and { p } for a
// player's name. `open(p)` says whether p's hidden details may be shown.
export function describeEvent(state, e, open = () => false) {
  const P = (p) => ({ p });
  switch (e.t) {
    case 'roll':
      return [P(e.p), ` rolled ${e.sum} (${e.dice[0]} + ${e.dice[1]}).`];
    case 'gain':
      return e.why === 'setup' ? [P(e.p), ` started with ${cardsText(e.res)}.`] : [P(e.p), ` collected ${cardsText(e.res)}.`];
    case 'blocked': {
      const who = Object.keys(e.losses);
      if (who.length === 0) return null;
      return [`The raiders held back ${hexLabel(state, e.hex)} from `, ...join(who.map((p) => P(Number(p)))), '.'];
    }
    case 'shortage':
      return [`The bank ran short of ${e.res}, so nobody collected it.`];
    case 'build': {
      const what = { road: 'a road', village: 'a village', town: 'a town' }[e.what];
      const where = e.what === 'road' ? '' : ` at ${spotText(state, e.at)}`;
      return [P(e.p), ` ${e.what === 'town' ? 'upgraded to' : e.free ? 'laid' : 'built'} ${what}${where}${e.free ? ' for free' : ''}.`];
    }
    case 'buy':
      return [P(e.p), open(e.p) ? ` bought a charter: ${CHARTERS[e.card].name}.` : ' bought a charter.'];
    case 'play':
      if (e.card === 'windfall') return [P(e.p), ` played Windfall and took ${cardsText(e.res)}.`];
      if (e.card === 'corner') return [P(e.p), ` played Corner on ${e.res} and collected ${e.total}.`];
      return [P(e.p), ` played ${CHARTERS[e.card].name}.`];
    case 'discard':
      return [P(e.p), ` discarded ${cardsText(e.res)}.`];
    case 'raid':
      return [P(e.p), ` moved the raiders to ${hexLabel(state, e.hex)}.`];
    case 'steal':
      return [P(e.p), ' stole ', open(e.p) || open(e.from) ? `1 ${e.res}` : 'a card', ' from ', P(e.from), '.'];
    case 'bank':
      return [P(e.p), ` traded ${e.ratio * e.times} ${e.give} for ${e.times} ${e.get} ${e.ratio < 4 ? 'at a port' : 'with the bank'}.`];
    case 'trade':
      return [P(e.p), ` gave ${cardsText(e.give)} to `, P(e.with), ` for ${cardsText(e.get)}.`];
    case 'award': {
      const name = e.award === 'road' ? 'the Great Road' : 'Strongest Watch';
      if (e.p === null) return [`Nobody holds ${name} now.`];
      return [P(e.p), ` took ${name} (2 points).`];
    }
    case 'win':
      return [P(e.p), ` won with ${e.points} points.`];
    default:
      return null;
  }
}

function join(parts) {
  const out = [];
  parts.forEach((x, i) => {
    if (i > 0) out.push(i === parts.length - 1 ? ' and ' : ', ');
    out.push(x);
  });
  return out;
}

export function spotText(state, v) {
  const V = state.board.vertices[v];
  return V.hexes.map((h) => hexLabel(state, h)).join(', ');
}

export const partsToText = (state, parts) => parts.map((x) => (typeof x === 'string' ? x : state.players[x.p].name)).join('');

export const partsToHtml = (state, parts) =>
  parts
    .map((x) =>
      typeof x === 'string'
        ? escapeHtml(x)
        : `<b class="who" style="--c:${colorHex(state.players[x.p].color)}">${escapeHtml(state.players[x.p].name)}</b>`
    )
    .join('');

export const GLOSSARY = [
  ['Village', 'settlement'],
  ['Town', 'city'],
  ['Raiders', 'robber'],
  ['Charter', 'development card'],
  ['Watch', 'knight'],
  ['Survey', 'road building'],
  ['Windfall', 'year of plenty'],
  ['Corner', 'monopoly'],
  ['Landmark', 'victory point card'],
  ['Great Road', 'longest road'],
  ['Strongest Watch', 'largest army'],
  ['Timber, clay, stone', 'wood, brick, ore'],
  ['Pips', 'the dots under each number'],
];
