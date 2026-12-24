// The table screen: seats, the board, the player's hand and the side panel.

import { RES, COST, PIPS, PIECES, HAND_LIMIT, handSize } from '../engine/constants.js';
import {
  currentActor,
  stageOf,
  buildSpots,
  setupVillageSpots,
  canAfford,
  publicPoints,
  totalPoints,
  landmarkCount,
  playableCharters,
} from '../engine/game.js';
import { incomeTable } from '../coach/advisor.js';
import { renderBoard, swatch, pieceIcon } from './boardview.js';
import { RES_NAME, RES_TERRAIN, TERRAIN_NAME, CHARTERS, BUILDS, LEVELS, colorHex, escapeHtml, costText } from './text.js';
import { ui } from './store.js';
import { isHuman, feedTitle } from './flow.js';
import { coachListHtml, coachFootHtml } from './coachpanel.js';

export const TABLE_SKELETON = `
<div class="table">
  <header class="topbar" id="topbar"></header>
  <aside class="seats" id="seats" aria-label="Players"></aside>
  <main class="stage">
    <section class="status" id="status" aria-live="polite"></section>
    <section class="board-wrap" id="board"></section>
    <section class="tray" id="tray" aria-label="Your hand and actions"></section>
  </main>
  <div class="sidecol">
    <section class="feed" id="feed" aria-label="What happened since your last turn"></section>
    <aside class="side" id="side">
      <nav class="tabs" id="tabs" role="tablist" aria-label="Side panel"></nav>
      <div class="pane" id="pane"></div>
      <div class="coach-foot" id="coachfoot"></div>
    </aside>
  </div>
</div>`;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------------------------------------------------------------- top bar and seats

function topbarHtml() {
  const g = ui.game;
  const turn = g.phase === 'setup' ? 'Setting up' : g.phase === 'over' ? 'Game over' : `Turn ${g.turn.n}`;
  return `
    <div class="brand"><span class="wordmark small">Sixfold</span><span class="turn-info">${turn}, first to ${g.target} points</span></div>
    <div class="top-actions">
      <button class="btn ghost" data-act="help">How to play</button>
      <button class="btn ghost" data-act="settings">Settings</button>
      <button class="btn ghost" data-act="quit">New game</button>
    </div>`;
}

function seatsHtml() {
  const g = ui.game;
  const acting = currentActor(g);
  const cards = g.players
    .map((P) => {
      const human = P.kind === 'human';
      const pts = human ? totalPoints(g, P.id) : publicPoints(g, P.id);
      const hidden = human ? landmarkCount(g, P.id) : 0;
      const dots = Array.from({ length: g.target }, (_, i) => `<i${i < pts ? ' class="on"' : ''}></i>`).join('');
      const awards = [
        g.awards.road.holder === P.id ? `<span class="award" title="Longest chain of roads (${g.awards.road.length}): 2 points">Great Road</span>` : '',
        g.awards.watch.holder === P.id ? '<span class="award" title="Most Watch cards played: 2 points">Strongest Watch</span>' : '',
      ].join('');
      const cls = ['seat', acting === P.id ? 'acting' : '', human && ui.viewer === P.id ? 'viewing' : '', g.winner === P.id ? 'winner' : ''].filter(Boolean).join(' ');
      const inner = `
        <div class="seat-top">
          <span class="seat-piece">${pieceIcon('town', colorHex(P.color), 26)}</span>
          <span class="seat-id"><span class="seat-name">${escapeHtml(P.name)}</span><span class="seat-kind">${human ? 'Played by you' : LEVELS[P.level].name}</span></span>
          <span class="seat-points" title="${human && hidden ? `${pts} points, ${hidden} of them from hidden Landmarks` : `${pts} points on the board`}">${pts}</span>
        </div>
        <div class="track" aria-hidden="true">${dots}</div>
        <div class="seat-stats">
          <span title="Resource cards in hand"><b>${handSize(P.hand)}</b> cards</span>
          <span title="Charters held, unplayed"><b>${P.charters.length}</b> charters</span>
          <span title="Watch cards played. Three or more can win Strongest Watch."><b>${P.played.watch}</b> watch</span>
          <span title="Longest unbroken chain of roads. Five or more can win the Great Road."><b>${g.roadLen[P.id] || 0}</b> road</span>
        </div>
        ${awards ? `<div class="seat-awards">${awards}</div>` : ''}`;
      return human
        ? `<li><button class="${cls}" style="--c:${colorHex(P.color)}" data-act="seat" data-p="${P.id}" aria-label="${escapeHtml(P.name)}, ${pts} points. Show this hand.">${inner}</button></li>`
        : `<li><div class="${cls}" style="--c:${colorHex(P.color)}">${inner}</div></li>`;
    })
    .join('');
  return `<ol class="seat-cards${g.players.length > 4 ? ' many' : ''}">${cards}</ol>`;
}

// ---------------------------------------------------------------- status line

const PIP_SPOTS = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

function dieSvg(n) {
  const dots = PIP_SPOTS[n].map(([x, y]) => `<circle cx="${20 + x * 9.5}" cy="${20 + y * 9.5}" r="3.7"/>`).join('');
  return `<svg class="die" viewBox="0 0 40 40" width="38" height="38" role="img" aria-label="${n}"><rect x="1.5" y="1.5" width="37" height="37" rx="9"/>${dots}</svg>`;
}

function affordList(g, p) {
  const P = g.players[p];
  const spots = buildSpots(g, p);
  const out = [];
  if (canAfford(P.hand, COST.town) && spots.towns.length) out.push('a town');
  if (canAfford(P.hand, COST.village) && spots.villages.length) out.push('a village');
  if (canAfford(P.hand, COST.road) && spots.roads.length) out.push('a road');
  if (canAfford(P.hand, COST.charter) && g.deck.length) out.push('a charter');
  return out;
}

const orList = (arr) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} or ${arr[arr.length - 1]}`);

function statusText() {
  const g = ui.game;
  const stage = stageOf(g);
  if (stage === 'over') {
    const W = g.players[g.winner];
    return { title: `${W.name} won with ${totalPoints(g, g.winner)} points`, sub: 'The board stays up so you can look it over.' };
  }
  if (ui.step) return { title: ui.step.done, sub: 'It is listed under "What happened". Press Next, or Enter, to carry on.' };
  const a = currentActor(g);
  const A = g.players[a];
  if (!isHuman(a)) {
    const doing = {
      'setup-village': 'is choosing a spot for a village',
      'setup-road': 'is placing a road',
      preroll: 'is about to roll',
      discard: 'is discarding half their cards',
      'raid-move': 'is moving the raiders',
      'raid-steal': 'is choosing who to steal from',
      survey: 'is laying free roads',
      main: 'is building and trading',
      extra: 'may build in the extra phase',
    }[stage];
    // one line only, so the strip keeps its height; the whole turn is in the play-by-play
    return { title: `${A.name} ${doing}`, subHtml: ui.last[0] || '', waiting: true };
  }
  const many = g.players.filter((P) => P.kind === 'human').length > 1;
  const who = many ? `${A.name}: ` : '';
  const cap = (s) => (who ? who + s : s.charAt(0).toUpperCase() + s.slice(1));
  switch (stage) {
    case 'setup-village': {
      const second = g.setup.index >= g.players.length;
      return {
        title: cap(`place your ${second ? 'second' : 'first'} village`),
        sub: second
          ? 'Click a ringed spot. This village also pays you one card from each tile it touches.'
          : 'Click a ringed spot. Its number is the pips it earns: how many of 36 dice rolls pay you there.',
      };
    }
    case 'setup-road':
      return { title: cap('place a road beside it'), sub: 'Click one of the marked edges. Point it at the spot you want to reach next.' };
    case 'preroll': {
      const can = Object.keys(playableCharters(g, a));
      return { title: cap('roll the dice'), sub: can.length ? 'You may play one charter first: click it in your hand.' : 'Every tile showing the rolled number pays the buildings on it.' };
    }
    case 'discard':
      return { title: cap(`discard ${Math.floor(handSize(A.hand) / 2)} cards`), sub: 'A 7 was rolled while you held more than 7 cards.' };
    case 'raid-move':
      return { title: cap('move the raiders'), sub: 'Click a tile. It stops paying while they sit there, and you steal a card from a player built on it.' };
    case 'raid-steal':
      return { title: cap('choose who to steal from'), sub: '' };
    case 'survey':
      return { title: cap(`lay ${plural(g.turn.surveyLeft, 'free road')}`), sub: 'Click a marked edge.' };
    case 'main':
    case 'extra': {
      if (ui.mode === 'road') return { title: cap('click a marked edge for the road'), sub: 'Roads must connect to your own network.' };
      if (ui.mode === 'village') return { title: cap('click a ringed spot for the village'), sub: 'It must touch one of your roads and sit two edges from any building.' };
      if (ui.mode === 'town') return { title: cap('click the village to upgrade'), sub: 'Pick the one on the best tiles: a town collects double.' };
      const can = affordList(g, a);
      const card = stage === 'main' && Object.keys(playableCharters(g, a)).length ? ' You may also play one charter from your hand.' : '';
      const sub = (can.length ? `You can afford ${orList(can)}.` : 'You cannot afford a build yet. Trade, or end the turn and keep saving.') + card;
      if (stage === 'extra') return { title: cap('extra build phase'), sub: `${sub} No trading in this phase.` };
      return { title: cap('build, trade or end your turn'), sub };
    }
    default:
      return { title: '', sub: '' };
  }
}

function mainButtons() {
  const g = ui.game;
  const p = ui.viewer;
  const stage = stageOf(g);
  if (g.phase === 'over') return '<button class="btn" data-act="over">See the result</button><button class="btn primary" data-act="quit">New game</button>';
  if (ui.step) return `<button class="btn primary big" data-act="step-next">${escapeHtml(ui.step.nextLabel)}</button>`;
  if (currentActor(g) !== p || !isHuman(p) || ui.busy) return '';
  if (ui.mode) return '<button class="btn" data-act="mode" data-m="">Cancel</button>';
  if (stage === 'preroll') return '<button class="btn primary big" data-act="roll">Roll dice</button>';
  if (stage === 'survey') return '<button class="btn" data-act="end-survey">Finish laying roads</button>';
  if (stage === 'main') return '<button class="btn" data-act="trade">Trade</button><button class="btn primary" data-act="end">End turn</button>';
  if (stage === 'extra') return '<button class="btn primary" data-act="pass">Pass</button>';
  return '';
}

function statusHtml() {
  const g = ui.game;
  const s = statusText();
  const dice =
    g.phase !== 'setup' && g.turn && g.turn.dice
      ? `<div class="dice" title="This turn's roll">${dieSvg(g.turn.dice[0])}${dieSvg(g.turn.dice[1])}<span class="dice-sum">${g.turn.dice[0] + g.turn.dice[1]}</span></div>`
      : '';
  const buttons = mainButtons();
  return `
    <div class="status-main${s.waiting ? ' waiting' : ''}">
      <h2>${escapeHtml(s.title)}${s.waiting ? '<span class="dots" aria-hidden="true"></span>' : ''}</h2>
      ${s.subHtml ? `<p>${s.subHtml}</p>` : s.sub ? `<p>${escapeHtml(s.sub)}</p>` : ''}
    </div>
    ${dice}
    ${buttons ? `<div class="status-actions">${buttons}</div>` : ''}`;
}

// ---------------------------------------------------------------- the play-by-play

const SPEED_NAME = { step: 'Step by step', slow: 'Slow', normal: 'Normal', fast: 'Fast' };

function feedHtml() {
  const g = ui.game;
  const sections = ui.feed.sections.filter((s) => s.lines.length);
  const turns = sections
    .map((s, i) => {
      const lines = s.lines.map((l) => `<li${l.mine ? ' class="mine"' : ''}>${l.html}</li>`).join('');
      const P = g.players[s.owner];
      return `<section class="turn${i === sections.length - 1 ? ' latest' : ''}"><h3 style="--c:${colorHex(P.color)}">${escapeHtml(feedTitle(g, s))}</h3><ol>${lines}</ol></section>`;
    })
    .join('');
  const empty =
    g.phase === 'over'
      ? 'The game is over. Every move is in the Log.'
      : 'Nothing since your last move. What the other players do is listed here as it happens, turn by turn.';
  const paused = ui.step ? '<p class="feed-paused">Paused here. Press Next, or Enter, to carry on.</p>' : '';
  return `
    <header class="feed-head">
      <h2>What happened</h2>
      <button class="link" data-act="settings" title="Change how fast the bots play, or stop after every turn">Bot speed: ${SPEED_NAME[ui.settings.speed] || 'Normal'}</button>
    </header>
    <div class="feed-list" tabindex="0" role="log" aria-label="Moves since your last turn">${turns || `<p class="feed-empty">${empty}</p>`}${paused}</div>`;
}

// ---------------------------------------------------------------- board

function boardView() {
  const g = ui.game;
  const view = { picks: ui.picks, paying: ui.flash.paying, fresh: ui.flash.fresh, showValues: ui.peek };
  const a = currentActor(g);
  if (!isHuman(a) || ui.dialog || ui.step) return view;
  switch (stageOf(g)) {
    case 'setup-village':
      view.vertices = setupVillageSpots(g);
      view.showValues = ui.peek || ui.settings.values;
      break;
    case 'setup-road':
      view.edges = g.board.vertices[g.setup.lastVertex].edges.filter((e) => g.eOwner[e] === null);
      break;
    case 'raid-move':
      view.hexes = g.board.hexes.filter((h) => h.id !== g.raiders).map((h) => h.id);
      break;
    case 'survey':
      view.edges = buildSpots(g, a).roads;
      break;
    case 'main':
    case 'extra': {
      const spots = buildSpots(g, a);
      if (ui.mode === 'road') view.edges = spots.roads;
      if (ui.mode === 'village') {
        view.vertices = spots.villages;
        view.showValues = ui.peek || ui.settings.values;
      }
      if (ui.mode === 'town') view.towns = spots.towns;
      break;
    }
  }
  return view;
}

function boardHtml() {
  const legend = RES.map((r) => `<li>${swatch(RES_TERRAIN[r], 16)}<span>${TERRAIN_NAME[RES_TERRAIN[r]]} gives ${r}</span></li>`).join('');
  return `
    ${renderBoard(ui.game, boardView())}
    <button class="peek" data-act="peek" aria-pressed="${ui.peek}" title="Show how many pips every open spot would earn">Pips on every spot</button>
    <ul class="legend" aria-label="Terrain key">${legend}</ul>`;
}

// ---------------------------------------------------------------- hand and actions

function costDots(P, cost) {
  const out = [];
  for (const r of RES) {
    for (let i = 0; i < (cost[r] || 0); i++) out.push(`<span class="${P.hand[r] > i ? 'have' : 'lack'}">${swatch(RES_TERRAIN[r], 14)}</span>`);
  }
  return `<span class="cost">${out.join('')}</span>`;
}

function buildButton(kind, { P, mine, stageOk, spots }) {
  const g = ui.game;
  const cost = COST[kind];
  const afford = canAfford(P.hand, cost);
  const count = kind === 'charter' ? g.deck.length : spots[`${kind}s`].length;
  const left = kind === 'charter' ? null : PIECES[kind] - P[`${kind}s`].length;
  let why = '';
  if (!mine) why = 'It is not your turn.';
  else if (!stageOk) why = stageOf(g) === 'preroll' ? 'Roll the dice first.' : 'Not at this point in the turn.';
  else if (!afford) why = `Costs ${costText(cost)}.`;
  else if (left === 0) why = `All your ${kind} pieces are on the board.`;
  else if (count === 0) {
    why = {
      road: 'No free edge touches your network.',
      village: 'No legal spot yet: a village needs one of your roads and two edges of distance from every building.',
      town: 'You have no village to upgrade.',
      charter: 'The charter deck is empty.',
    }[kind];
  }
  const tip = why || `${BUILDS[kind].note} Costs ${costText(cost)}.`;
  const icon =
    kind === 'charter'
      ? '<svg width="22" height="22" viewBox="0 0 40 40" aria-hidden="true"><rect x="9" y="4" width="22" height="32" rx="4" fill="#16262B"/><path d="M15 13h10M15 20h10M15 27h6" stroke="#F4F6F2" stroke-width="3" stroke-linecap="round"/></svg>'
      : pieceIcon(kind, colorHex(P.color), 22);
  const act = kind === 'charter' ? 'data-act="buy"' : `data-act="mode" data-m="${kind}" aria-pressed="${ui.mode === kind}"`;
  return `
    <button class="build" ${act} ${why ? 'disabled' : ''} title="${escapeHtml(tip)}">
      <span class="build-top">${icon}<span class="build-name">${BUILDS[kind].name}</span></span>
      ${costDots(P, cost)}
    </button>`;
}

// Whether a charter in hand can be played right now, as a short tag for its chip.
function charterState(g, p, type, held, mine, can) {
  const text = CHARTERS[type].text;
  if (type === 'landmark') return { cls: 'point', tag: held > 1 ? `${held} points` : '1 point', tip: text };
  if (mine && can[type]) return { cls: 'ready', tag: 'Play', tip: `${text} Click to play${held > 1 ? ' one of them' : ' it'}.` };
  if (g.phase === 'over') return { cls: '', tag: '', tip: text };
  if (g.phase !== 'play' || g.turn.player !== p) return { cls: '', tag: 'on your turn', tip: `${text} Charters are played on your own turn.` };
  if (g.turn.charterPlayed) return { cls: '', tag: 'next turn', tip: `${text} You have played a charter this turn, and a turn allows only one.` };
  if (!g.players[p].charters.some((c) => c.type === type && c.turn < g.turn.n)) {
    return { cls: '', tag: 'next turn', tip: `${text} Bought this turn, so it can be played from your next turn on.` };
  }
  return { cls: '', tag: 'not now', tip: `${text} It cannot be used at this point in the turn.` };
}

function trayHtml() {
  const g = ui.game;
  const p = ui.viewer;
  const P = g.players[p];
  const stage = stageOf(g);
  const mine = currentActor(g) === p && isHuman(p) && !ui.busy && !ui.step;
  const stageOk = stage === 'main' || stage === 'extra';
  const spots = buildSpots(g, p);
  const gain = ui.flash.gain && ui.flash.gain[p];
  const size = handSize(P.hand);

  const hand = RES.map(
    (r) => `
      <div class="card${P.hand[r] ? '' : ' none'}" title="${RES_NAME[r]}, from ${TERRAIN_NAME[RES_TERRAIN[r]].toLowerCase()} tiles">
        ${swatch(RES_TERRAIN[r], 30)}
        <span class="card-n">${P.hand[r]}</span>
        <span class="card-name">${RES_NAME[r]}</span>
        ${gain && gain[r] ? `<span class="card-gain">+${gain[r]}</span>` : ''}
      </div>`
  ).join('');

  const can = playableCharters(g, p);
  const held = {};
  for (const c of P.charters) held[c.type] = (held[c.type] || 0) + 1;
  const charters = Object.keys(CHARTERS)
    .filter((t) => held[t])
    .map((t) => {
      const st = charterState(g, p, t, held[t], mine, can);
      return `<button class="charter ${st.cls}" data-act="charter" data-card="${t}" title="${escapeHtml(st.tip)}"><span class="charter-name">${CHARTERS[t].name}</span>${
        held[t] > 1 ? `<span class="charter-n">&times;${held[t]}</span>` : ''
      }${st.tag ? `<span class="charter-tag">${st.tag}</span>` : ''}</button>`;
    })
    .join('');
  // the rule people trip over: however many charters you hold, a turn takes one
  const playableKinds = P.charters.filter((c) => c.type !== 'landmark').length;
  let rule = '';
  if (g.phase === 'play' && g.turn.player === p && playableKinds) {
    if (g.turn.charterPlayed) rule = 'You played a charter this turn. The rest wait: one per turn.';
    else if (playableKinds > 1) rule = 'One charter per turn.';
  }

  const risk = size > HAND_LIMIT ? `<span class="risk">${size} cards: a 7 would cost you ${Math.floor(size / 2)}</span>` : `<span>${plural(size, 'card')}</span>`;

  return `
    <div class="tray-hand">
      <div class="tray-label"><span class="who" style="--c:${colorHex(P.color)}">${escapeHtml(P.name)}</span>${risk}</div>
      <div class="cards">${hand}</div>
      <div class="charters">${
        charters ? `<span class="charters-label">Charters</span>${charters}${rule ? `<span class="charters-rule">${rule}</span>` : ''}` : '<span class="muted">No charters in hand</span>'
      }</div>
    </div>
    <div class="tray-build">
      <div class="builds">${['road', 'village', 'town', 'charter'].map((k) => buildButton(k, { P, mine, stageOk, spots })).join('')}</div>
    </div>`;
}

// ---------------------------------------------------------------- side panel

function tabsHtml() {
  const tabs = [
    ['coach', 'Coach'],
    ['log', 'Log'],
    ['odds', 'Odds'],
  ];
  return tabs
    .map(
      ([id, name]) =>
        `<button role="tab" aria-selected="${ui.tab === id}" data-act="tab" data-tab="${id}">${name}${id === 'coach' && ui.coach.unread ? '<i class="dot" title="New note from the coach"></i>' : ''}</button>`
    )
    .join('');
}

function logHtml() {
  const g = ui.game;
  const rows = ui.log
    .map((l) =>
      l.turn !== undefined
        ? `<li class="log-turn" style="--c:${colorHex(g.players[l.p].color)}">Turn ${l.turn}, ${escapeHtml(g.players[l.p].name)}</li>`
        : `<li class="log-line k-${l.t || 'x'}">${l.html}</li>`
    )
    .join('');
  return `<ol class="log">${rows}</ol>`;
}

function oddsHtml() {
  const g = ui.game;
  const rolls = g.stats.rolls;
  const total = Object.values(rolls).reduce((a, b) => a + b, 0);
  const cols = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    .map((n) => {
      const pips = n === 7 ? 6 : PIPS[n];
      return `<li class="${n === 7 ? 'seven' : pips === 5 ? 'hot' : ''}" title="${n}: ${pips} of 36 rolls (${Math.round((pips / 36) * 100)}%). Rolled ${rolls[n]} of ${total} times this game.">
        <span class="seen">${rolls[n] || ''}</span><span class="bar" style="height:${pips * 13}px"></span><span class="num">${n}</span></li>`;
    })
    .join('');

  const income = incomeTable(g)
    .map((row) => {
      const P = g.players[row.p];
      const cells = RES.map((r) => {
        const pips = Math.round(row.inc[r] * 36);
        return `<td${pips ? '' : ' class="zero"'}>${pips || '0'}</td>`;
      }).join('');
      return `<tr><th scope="row"><span class="who" style="--c:${colorHex(P.color)}">${escapeHtml(P.name)}</span></th>${cells}<td class="sum">${Math.round(row.total * 36)}</td></tr>`;
    })
    .join('');

  const bank = RES.map((r) => `<li>${swatch(RES_TERRAIN[r], 16)}<span>${g.bank[r]}</span></li>`).join('');

  return `
    <div class="odds">
      <h3>How often each number comes up</h3>
      <ol class="rollchart">${cols}</ol>
      <p class="note">Bar height is the odds out of 36. The figure above a bar counts how often it has been rolled this game${total ? ` (${plural(total, 'roll')} so far)` : ''}.</p>

      <h3>Income, in pips</h3>
      <table class="income">
        <thead><tr><th></th>${RES.map((r) => `<th scope="col" title="${RES_NAME[r]}">${swatch(RES_TERRAIN[r], 16)}</th>`).join('')}<th scope="col">All</th></tr></thead>
        <tbody>${income}</tbody>
      </table>
      <p class="note">Out of 36 rolls, how many cards of each resource a player collects. Towns count double. A tile under the raiders counts for nothing.</p>

      <h3>Left in the bank</h3>
      <ul class="bank">${bank}<li class="deck" title="Charters left in the deck"><span>${plural(g.deck.length, 'charter')}</span></li></ul>
    </div>`;
}

// ---------------------------------------------------------------- putting it on the page

// Replace a region's HTML only when it changed, and keep keyboard focus where it was.
export function setHtml(el, html) {
  if (!el || el._html === html) return false;
  const active = document.activeElement;
  let key = null;
  if (active && el.contains(active) && active.dataset && Object.keys(active.dataset).length) key = JSON.stringify(active.dataset);
  el._html = html;
  el.innerHTML = html;
  if (key) {
    for (const node of el.querySelectorAll('[data-act],[data-vertex],[data-edge],[data-hex],[data-plan-select]')) {
      if (JSON.stringify(node.dataset) === key) {
        if (!node.disabled) node.focus({ preventScroll: true });
        break;
      }
    }
  }
  return true;
}

let seenCoach = -1;
let seenLog = -1;
let seenTab = null;

export function renderTable(root) {
  if (!root.querySelector('.table')) {
    root.innerHTML = TABLE_SKELETON;
    seenCoach = -1;
    seenLog = -1;
    seenTab = null;
  }
  const $ = (id) => root.querySelector(`#${id}`);
  setHtml($('topbar'), topbarHtml());
  setHtml($('seats'), seatsHtml());
  setHtml($('status'), statusHtml());
  if (setHtml($('feed'), feedHtml())) {
    // keep the newest turn in view: its heading at the top if it is long, otherwise the end of the list
    const list = $('feed').querySelector('.feed-list');
    const latest = list.querySelector('.turn.latest');
    list.scrollTop = latest ? latest.offsetTop - 8 : 0;
  }
  setHtml($('board'), boardHtml());
  setHtml($('tray'), trayHtml());
  setHtml($('tabs'), tabsHtml());

  const pane = $('pane');
  const side = $('side');
  side.dataset.tab = ui.tab;
  const switched = seenTab !== ui.tab;
  seenTab = ui.tab;
  if (ui.tab === 'coach') {
    setHtml(pane, `<div class="chat">${coachListHtml()}</div>`);
    const count = ui.coach.messages.length;
    if (switched) pane.scrollTop = pane.scrollHeight;
    else if (count !== seenCoach) {
      // bring the start of the newest note into view, so it reads from the top
      const nodes = pane.querySelectorAll('.msg');
      const target = nodes[nodes.length - 1];
      if (target) pane.scrollTop = Math.max(0, target.offsetTop - 10);
    }
    seenCoach = count;
  } else if (ui.tab === 'log') {
    setHtml(pane, logHtml());
    if (switched || seenLog !== ui.log.length) pane.scrollTop = pane.scrollHeight;
    seenLog = ui.log.length;
  } else {
    setHtml(pane, oddsHtml());
    if (switched) pane.scrollTop = 0;
  }
  setHtml($('coachfoot'), coachFootHtml());
}
