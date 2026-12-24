// Dialogs: trading, discarding, charters, incoming offers, the result, help
// and settings.

import { RES, COST, PIPS, emptyHand, handSize } from '../engine/constants.js';
import { currentActor, stageOf, publicPoints, totalPoints, landmarkCount, tradeRatio, playableCharters } from '../engine/game.js';
import { heldByOthers, judgeOffer, suggestCounter, incomePerRoll } from '../ai/evaluate.js';
import { advise, aimOf, PLANS } from '../coach/advisor.js';
import { swatch, pieceIcon } from './boardview.js';
import { RES_NAME, RES_TERRAIN, CHARTERS, BUILDS, GLOSSARY, colorHex, escapeHtml, cardsText, costText } from './text.js';
import { ui, saveSettings } from './store.js';
import { act, askTable, bankPlan, sendCounter, toast, isHuman, humanActor } from './flow.js';
import { currentAdvice } from './coachpanel.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const who = (P) => `<span class="who" style="--c:${colorHex(P.color)}">${escapeHtml(P.name)}</span>`;

function shell({ title, body, foot = '', closable = true, wide = false }) {
  return `
  <div class="scrim"${closable ? ' data-act="close" data-scrim' : ''}>
    <div class="dialog${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dlg-title" tabindex="-1">
      <header><h2 id="dlg-title">${title}</h2>${closable ? '<button class="x" data-act="close" aria-label="Close">&times;</button>' : ''}</header>
      <div class="dialog-body">${body}</div>
      ${foot ? `<footer>${foot}</footer>` : ''}
    </div>
  </div>`;
}

function stepper(action, res, n, { min = 0, max, side = '' }) {
  const extra = side ? ` data-side="${side}"` : '';
  return `
    <div class="stepper">
      <button data-act="${action}" data-res="${res}" data-d="-1"${extra} ${n <= min ? 'disabled' : ''} aria-label="One less ${res}">&minus;</button>
      <output>${n}</output>
      <button data-act="${action}" data-res="${res}" data-d="1"${extra} ${n >= max ? 'disabled' : ''} aria-label="One more ${res}">+</button>
    </div>`;
}

const resLabel = (r, note = '') =>
  `<span class="res-label">${swatch(RES_TERRAIN[r], 22)}<span class="res-name">${RES_NAME[r]}</span>${note ? `<span class="res-note">${note}</span>` : ''}</span>`;

const cardRow = (cards) =>
  RES.filter((r) => cards[r] > 0)
    .map((r) => `<span class="chipcard">${swatch(RES_TERRAIN[r], 20)}<b>${cards[r]}</b> ${r}</span>`)
    .join('');

// ---------------------------------------------------------------- trade

export function openTrade(prefill = null) {
  const g = ui.game;
  if (humanActor() === null || stageOf(g) !== 'main') {
    toast('You can trade on your own turn, after rolling.');
    return;
  }
  ui.dialog = {
    type: 'trade',
    give: { ...emptyHand(), ...((prefill && prefill.give) || {}) },
    get: { ...emptyHand(), ...((prefill && prefill.get) || {}) },
    answers: null,
  };
  ui.render();
}

function tradeHtml(d) {
  const g = ui.game;
  const p = currentActor(g);
  const P = g.players[p];
  const giving = handSize(d.give);
  const getting = handSize(d.get);

  const giveRows = RES.map((r) => {
    const ratio = tradeRatio(g, p, r);
    return `<li class="${P.hand[r] ? '' : 'none'}">${resLabel(r, `have ${P.hand[r]}, bank ${ratio}:1`)}${stepper('trade-step', r, d.give[r], { max: d.get[r] ? 0 : P.hand[r], side: 'give' })}</li>`;
  }).join('');
  const getRows = RES.map(
    (r) => `<li>${resLabel(r, `bank has ${g.bank[r]}`)}${stepper('trade-step', r, d.get[r], { max: d.give[r] ? 0 : 6, side: 'get' })}</li>`
  ).join('');

  const plan = bankPlan(d.give, d.get);
  let answers = '';
  if (d.answers) {
    answers = `<ul class="answers">${d.answers
      .map((a) => {
        const O = g.players[a.p];
        return a.accept
          ? `<li class="yes">${who(O)}<span>will take it</span><button class="btn primary" data-act="trade-with" data-p="${a.p}">Trade with ${escapeHtml(O.name)}</button></li>`
          : `<li class="no">${who(O)}<span>says no: ${escapeHtml(a.reason)}</span></li>`;
      })
      .join('')}</ul>`;
  }

  const body = `
    <div class="trade-cols">
      <section><h3>You give</h3><ul class="res-list">${giveRows}</ul></section>
      <section><h3>You get</h3><ul class="res-list">${getRows}</ul></section>
    </div>
    <div class="trade-ways">
      <section>
        <button class="btn" data-act="trade-bank" ${plan.ok ? '' : 'disabled'}>Trade with the bank</button>
        <p class="note">${plan.ok ? 'The bank never says no, but it is the expensive way to trade.' : escapeHtml(plan.why) || 'The bank gives 1 card for 4 of a kind, or fewer if you own a port.'}</p>
      </section>
      <section>
        <button class="btn" data-act="trade-ask" ${giving && getting ? '' : 'disabled'}>Offer to the other players</button>
        <p class="note">${d.answers ? '' : 'Players swap at any rate both sides accept. One for one is normal.'}</p>
        ${answers}
      </section>
    </div>`;
  return shell({ title: 'Trade', body, wide: true, foot: '<button class="btn ghost" data-act="trade-clear">Clear</button><button class="btn ghost" data-act="close">Done</button>' });
}

// ---------------------------------------------------------------- discard, steal

function discardHtml(d) {
  const g = ui.game;
  const P = g.players[d.p];
  const due = Math.floor(handSize(P.hand) / 2);
  const chosen = handSize(d.cards);
  const rows = RES.filter((r) => P.hand[r] > 0)
    .map((r) => `<li>${resLabel(r, `have ${P.hand[r]}`)}${stepper('discard-step', r, d.cards[r], { max: Math.min(P.hand[r], d.cards[r] + due - chosen) })}</li>`)
    .join('');
  const body = `
    <p>A 7 was rolled while ${who(P)} held ${handSize(P.hand)} cards. Anyone with more than 7 gives half back to the bank. Keep the cards your next build needs.</p>
    <ul class="res-list">${rows}</ul>`;
  const foot = `<button class="btn ghost" data-act="discard-coach">Use the coach's pick</button><button class="btn primary" data-act="discard-ok" ${chosen === due ? '' : 'disabled'}>Discard ${chosen} of ${due}</button>`;
  return shell({ title: `Discard ${plural(due, 'card')}`, body, foot, closable: false });
}

function stealHtml() {
  const g = ui.game;
  const p = currentActor(g);
  const tip = ui.settings.review ? advise(g, p) : null;
  const buttons = g.turn.stealTargets
    .map((o) => {
      const O = g.players[o];
      return `<button class="pick-player" data-act="steal" data-p="${o}">${who(O)}<span>${plural(handSize(O.hand), 'card')}, ${plural(publicPoints(g, o), 'point')}</span></button>`;
    })
    .join('');
  const body = `
    <p>More than one player is built on that tile. You take one card at random from the player you choose.</p>
    <div class="pick-players">${buttons}</div>
    ${tip && tip.why.length ? `<p class="coach-hint"><b>Coach:</b> ${escapeHtml(tip.headline)} ${escapeHtml(tip.why[0])}</p>` : ''}`;
  return shell({ title: 'Steal from whom?', body, closable: false });
}

// ---------------------------------------------------------------- charters

function charterHtml(d) {
  const g = ui.game;
  const p = ui.viewer;
  const P = g.players[p];
  const info = CHARTERS[d.card];
  const mine = currentActor(g) === p && isHuman(p);
  const playable = mine && playableCharters(g, p)[d.card];
  let why = '';
  if (d.card === 'landmark') why = 'It already counts in your score. The other players only see it when the game ends.';
  else if (!mine || g.phase !== 'play') why = 'You can play a charter only on your own turn.';
  else if (!playable) {
    const stage = stageOf(g);
    if (stage !== 'preroll' && stage !== 'main') why = 'Finish what you are doing first.';
    else if (g.turn.charterPlayed) why = 'You have already played a charter this turn, and a turn allows only one. This one can be played on a later turn.';
    else if (!P.charters.some((c) => c.type === d.card && c.turn < g.turn.n)) why = 'You bought this one this turn. It can be played from your next turn on.';
    else why = 'There is nowhere to use it right now.';
  }

  // what playing it means when more charters are waiting in the hand
  const count = P.charters.filter((c) => c.type === d.card).length;
  const others = P.charters.filter((c) => c.type !== 'landmark').length - 1;
  let limit = '';
  if (playable && others > 0) {
    limit = `A turn allows only one charter. ${count > 1 ? `You hold ${count} ${info.name} cards and this plays one of them.` : 'This uses it for the turn.'} Your other ${plural(others, 'charter')} ${others === 1 ? 'stays' : 'stay'} in your hand for later turns.`;
  }
  let progress = '';
  if (d.card === 'watch') {
    const n = P.played.watch;
    const holder = g.awards.watch.holder;
    progress =
      holder === p
        ? `You hold Strongest Watch with ${n} played.`
        : `You have played ${plural(n, 'Watch card')} so far. Strongest Watch (2 points) goes to whoever has played the most, once that is at least 3${holder !== null ? `: ${g.players[holder].name} has ${g.awards.watch.count}` : ''}.`;
  }

  let controls = '';
  let foot = '<button class="btn ghost" data-act="close">Close</button>';
  if (playable && d.card === 'windfall') {
    const total = handSize(d.pick);
    controls = `<ul class="res-list">${RES.map(
      (r) => `<li>${resLabel(r, `bank has ${g.bank[r]}`)}${stepper('windfall-step', r, d.pick[r], { max: Math.min(g.bank[r], d.pick[r] + 2 - total) })}</li>`
    ).join('')}</ul>`;
    foot = `<button class="btn ghost" data-act="close">Not now</button><button class="btn primary" data-act="charter-play" ${total === 2 ? '' : 'disabled'}>Take these 2 cards</button>`;
  } else if (playable && d.card === 'corner') {
    controls = `<p>Which resource? The counts are what the other players hold in total. Anyone can work that out at the table: it is whatever is missing from the bank and your own hand.</p>
      <div class="corner-picks">${RES.map(
        (r) => `<button class="pick-player" data-act="corner" data-res="${r}">${resLabel(r)}<span>others hold ${heldByOthers(g, p, r)}</span></button>`
      ).join('')}</div>`;
    foot = '<button class="btn ghost" data-act="close">Not now</button>';
  } else if (playable) {
    foot = `<button class="btn ghost" data-act="close">Not now</button><button class="btn primary" data-act="charter-play">Play ${count > 1 ? 'one ' : ''}${info.name}</button>`;
  }
  const body = `<p>${escapeHtml(info.text)}</p>${progress ? `<p class="note">${escapeHtml(progress)}</p>` : ''}${limit ? `<p class="note warn">${escapeHtml(limit)}</p>` : ''}${
    why ? `<p class="note">${escapeHtml(why)}</p>` : ''
  }${controls}`;
  return shell({ title: count > 1 ? `${info.name} (${count} in hand)` : info.name, body, foot });
}

// ---------------------------------------------------------------- an offer from a bot

const has = (hand, cards) => RES.every((r) => (cards[r] || 0) <= hand[r]);

// What the coach weighs a swap against, in words: the plan the player set, or
// else the build it would go for next. `needs` says which cards that is short of.
function aimWords(seat) {
  const aim = aimOf(ui.game, seat);
  if (!aim.goal) return { what: 'your next build', needs: '' };
  const what = aim.planned ? `your plan (${PLANS[aim.plan].name})` : `your next build (${aim.short})`;
  return { what, needs: aim.needs ? ` It still needs ${aim.needs}.` : ' You already hold the cards for it.' };
}

function offerHtml(d) {
  const g = ui.game;
  const F = g.players[d.from];
  const T = g.players[d.to];
  if (d.mode === 'counter') return counterHtml(d, F, T);

  const can = has(T.hand, d.get);
  const leader = publicPoints(g, d.from) >= g.target - 2;
  let hint = '';
  if (ui.settings.review) {
    const { what, needs } = aimWords(d.to);
    if (leader) hint = `${F.name} is close to winning. Helping the leader is rarely right, even for a card you want.`;
    else if (!can) {
      const idea = suggestCounter(g, d.to, { give: d.give, get: d.get });
      hint = idea
        ? `You can't accept this as it stands, but the ${Object.keys(idea.get)[0]} would help ${what}. Counter with a card you can spare.`
        : `Nothing on offer helps ${what}.${needs} No need to counter.`;
    } else {
      const verdict = judgeOffer(g, d.to, { from: d.from, give: d.give, get: d.get }, { careful: true });
      hint = verdict.accept
        ? `Worth taking: it moves ${what} forward, for a card that can be spared.`
        : `This costs ${what} more than it gains.${needs} Say no, or counter with something better for you.`;
    }
  }
  const body = `
    <p>${who(F)} offers ${who(T)} a swap.</p>
    <div class="offer">
      <section><h3>You get</h3><div class="chipcards">${cardRow(d.give)}</div></section>
      <section><h3>You give</h3><div class="chipcards">${cardRow(d.get)}</div></section>
    </div>
    ${can ? '' : `<p class="note warn">You don't have the ${escapeHtml(cardsText(d.get))} ${escapeHtml(F.name)} is asking for, so you can't accept this as it stands. You can still counter.</p>`}
    ${d.reply ? `<p class="note warn">${escapeHtml(F.name)} turned down your counter of ${escapeHtml(cardsText(d.reply.give))} for ${escapeHtml(cardsText(d.reply.get))}.</p>` : ''}
    ${hint ? `<p class="coach-hint"><b>Coach:</b> ${escapeHtml(hint)}</p>` : ''}`;
  const foot = `<button class="btn" data-act="offer-no">Decline</button><button class="btn" data-act="offer-counter">Counter-offer</button><button class="btn primary" data-act="offer-yes" ${can ? '' : 'disabled'}>Accept</button>`;
  return shell({ title: 'Trade offer', body, foot, closable: false });
}

function counterHtml(d, F, T) {
  const g = ui.game;
  const c = d.counter;
  const giving = handSize(c.give);
  const getting = handSize(c.get);
  const giveRows = RES.map(
    (r) => `<li class="${T.hand[r] ? '' : 'none'}">${resLabel(r, `have ${T.hand[r]}`)}${stepper('counter-step', r, c.give[r], { max: c.get[r] ? 0 : T.hand[r], side: 'give' })}</li>`
  ).join('');
  const getRows = RES.map((r) => `<li>${resLabel(r)}${stepper('counter-step', r, c.get[r], { max: c.give[r] ? 0 : 4, side: 'get' })}</li>`).join('');

  const sig = JSON.stringify([c.give, c.get]);
  const refused = d.replies[sig] && !d.replies[sig].accept ? d.replies[sig] : null;

  let hint = '';
  if (ui.settings.review) {
    const { what, needs } = aimWords(d.to);
    const idea = suggestCounter(g, d.to, { give: d.give, get: d.get });
    if (giving && getting) {
      const verdict = judgeOffer(g, d.to, { from: d.from, give: c.get, get: c.give }, { careful: false });
      hint = verdict.accept ? `This swap moves ${what} forward.` : `This swap costs ${what} more than it gains.${needs}`;
    } else if (idea) {
      hint = `Try ${cardsText(idea.give)} for ${cardsText(idea.get)}: ${what} needs the ${Object.keys(idea.get)[0]} and can spare the ${Object.keys(idea.give)[0]}.`;
    } else {
      hint = `Nothing on offer helps ${what}.${needs} Declining is fine too.`;
    }
  }

  const body = `
    <p>${who(F)} offered ${escapeHtml(cardsText(d.give))} for ${escapeHtml(cardsText(d.get))}. Say what you would swap instead. ${escapeHtml(F.name)} holds ${plural(handSize(F.hand), 'card')}.</p>
    <div class="trade-cols">
      <section><h3>You give</h3><ul class="res-list">${giveRows}</ul></section>
      <section><h3>You get</h3><ul class="res-list">${getRows}</ul></section>
    </div>
    ${refused ? `<p class="note warn">${escapeHtml(F.name)} says no: ${escapeHtml(refused.reason)}. Change the swap and try again, or go back.</p>` : ''}
    ${hint ? `<p class="coach-hint"><b>Coach:</b> ${escapeHtml(hint)}</p>` : ''}`;
  const foot = `<button class="btn ghost" data-act="offer-back">Back to the offer</button>${
    ui.settings.review ? '<button class="btn ghost" data-act="counter-coach">Use the coach\'s pick</button>' : ''
  }<button class="btn primary" data-act="offer-send" ${giving && getting && !refused ? '' : 'disabled'}>Send counter-offer</button>`;
  return shell({ title: `Counter-offer to ${escapeHtml(F.name)}`, body, foot, closable: false, wide: true });
}

// ---------------------------------------------------------------- something happened to you

function noticeHtml(d) {
  const g = ui.game;
  const lines = d.items.map((n) => `<li class="n-${n.kind}">${n.html}</li>`).join('');
  const seats = [...new Set(d.items.map((n) => n.seat))];
  const hands = seats
    .map((s) => {
      const P = g.players[s];
      return `<section class="hand-now"><h3>${seats.length > 1 ? `${escapeHtml(P.name)}'s hand now` : 'Your hand now'}</h3><div class="chipcards">${
        handSize(P.hand) ? cardRow(P.hand) : '<span class="muted">No cards</span>'
      }</div></section>`;
    })
    .join('');
  const body = `<ul class="notice-list">${lines}</ul>${hands}`;
  return shell({ title: escapeHtml(d.title), body, foot: '<button class="btn primary" data-act="notice-ok" data-autofocus>Continue</button>', closable: false });
}

// ---------------------------------------------------------------- result

function overHtml() {
  const g = ui.game;
  const W = g.players[g.winner];
  const rows = g.players
    .slice()
    .sort((a, b) => totalPoints(g, b.id) - totalPoints(g, a.id))
    .map((P) => {
      const awards = (g.awards.road.holder === P.id ? 2 : 0) + (g.awards.watch.holder === P.id ? 2 : 0);
      const inc = incomePerRoll(g, P.id);
      const pips = Math.round(RES.reduce((s, r) => s + inc[r], 0) * 36);
      return `<tr${P.id === g.winner ? ' class="won"' : ''}><th scope="row">${who(P)}</th><td>${P.villages.length}</td><td>${P.towns.length}</td><td>${awards || '0'}</td><td>${landmarkCount(g, P.id)}</td><td>${pips}</td><td class="sum">${totalPoints(g, P.id)}</td></tr>`;
    })
    .join('');
  const top = Object.entries(g.stats.rolls).sort((a, b) => b[1] - a[1])[0];
  const body = `
    <p class="result-line">${W.kind === 'human' ? 'A win for your side of the table.' : `${escapeHtml(W.name)} got there first.`} The game took ${plural(g.turn.n, 'turn')}.</p>
    <table class="result">
      <thead><tr><th></th><th scope="col">Villages</th><th scope="col">Towns</th><th scope="col">Award points</th><th scope="col">Landmarks</th><th scope="col">Income (pips)</th><th scope="col">Points</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="note">Compare income with points. More pips usually means more builds, though the awards and Landmarks can decide a close game. The number rolled most was ${top[0]} (${plural(top[1], 'time')}).</p>`;
  const foot = '<button class="btn ghost" data-act="close">Look at the board</button><button class="btn primary" data-act="quit">New game</button>';
  return shell({ title: `${escapeHtml(W.name)} won`, body, foot, wide: true });
}

// ---------------------------------------------------------------- help

function helpHtml() {
  const costs = ['road', 'village', 'town', 'charter']
    .map((k) => {
      const dots = RES.map((r) => swatch(RES_TERRAIN[r], 16).repeat(COST[k][r] || 0)).join('');
      return `<tr><th scope="row">${BUILDS[k].name}</th><td class="cost">${dots}</td><td>${costText(COST[k])}</td><td>${escapeHtml(BUILDS[k].note)}</td></tr>`;
    })
    .join('');
  const charters = Object.values(CHARTERS)
    .map((c) => `<li><b>${c.name}.</b> ${escapeHtml(c.text)}</li>`)
    .join('');
  const glossary = GLOSSARY.map(([a, b]) => `<tr><th scope="row">${a}</th><td>${b}</td></tr>`).join('');
  const pips = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12].map((n) => `<li><b>${n}</b><span>${PIPS[n]}</span></li>`).join('');
  const body = `
    <div class="help">
      <section>
        <h3>The goal</h3>
        <p>Be first to ${ui.game ? ui.game.target : 10} points on your own turn. A village is 1 point, a town 2, each of the two awards 2, and each Landmark charter 1.</p>
      </section>
      <section>
        <h3>A turn</h3>
        <ol>
          <li><b>Roll.</b> Every tile showing that number pays the buildings on its corners: 1 card per village, 2 per town.</li>
          <li><b>Trade.</b> Swap cards with other players, or with the bank at 4 for 1 (3 for 1 or 2 for 1 if you built on a port). When a bot offers you a swap, you can accept it, decline it or counter with a swap of your own.</li>
          <li><b>Build.</b> Spend cards on roads, villages, towns and charters, in any order and as many as you can pay for.</li>
        </ol>
      </section>
      <section>
        <h3>What things cost</h3>
        <table class="costs"><tbody>${costs}</tbody></table>
        <p class="note">A village must touch one of your roads, and no two buildings may stand on neighbouring spots.</p>
      </section>
      <section>
        <h3>Reading the board</h3>
        <p>A bigger number chip is rolled more often, and the dots under it count how many of the 36 dice combinations hit it. Those dots are called pips. A spot's value is the pips of the tiles it touches.</p>
        <ul class="pipline">${pips}</ul>
      </section>
      <section>
        <h3>When a 7 is rolled</h3>
        <p>Nobody collects. Anyone holding more than 7 cards gives half back. The roller moves the raiders onto a tile, which stops paying while they sit there, and steals a card from one player built on it.</p>
        <p class="note">Whenever a bot's move changes your cards, blocks one of your tiles or takes an award from you, the game stops and shows you what happened until you press Continue.</p>
      </section>
      <section>
        <h3>Charters</h3>
        <ul class="plain">${charters}</ul>
        <p class="note">One charter per turn, and never on the turn you bought it.</p>
      </section>
      <section>
        <h3>The two awards</h3>
        <p><b>Great Road:</b> the longest unbroken chain of at least 5 roads. <b>Strongest Watch:</b> the most Watch cards played, at least 3. Each is worth 2 points and changes hands when someone beats it.</p>
      </section>
      <section>
        <h3>Five habits that win games</h3>
        <ul class="plain">
          <li>Count pips before anything else. Early on, income matters more than points.</li>
          <li>Spread over many resources and many numbers rather than piling onto one.</li>
          <li>Spend your cards. A hand over 7 is a gift to the next 7.</li>
          <li>Timber and clay grow you early; grain and stone win it late, through towns and charters.</li>
          <li>Put the raiders on whoever is winning, and never trade with them near the end.</li>
        </ul>
      </section>
      <section>
        <h3>Following the bots</h3>
        <p>"What happened", on the right, lists every move since you last finished a turn, under a heading for each player's turn. Lines that involve you are in bold. It starts again each time you end your turn; the Log tab keeps the whole game.</p>
        <p>To watch every turn at your own pace, open Settings and set the bot speed to "Step by step". The game then stops after each bot's turn and waits until you press Next (or Enter).</p>
      </section>
      <section>
        <h3>Telling the coach your plan</h3>
        <p>Next to "Show best move", "My plan" sets what you are going for: the Great Road, towns, new villages or charters. The coach's best move, its reviews of your moves and its comments on trade offers then all work towards that plan, and the line beneath shows what it is aiming for and which cards that still needs. A move that wins the game on the spot always comes first. "Coach decides" goes back to whatever looks strongest each turn.</p>
      </section>
      <section>
        <h3>If you know the tabletop game</h3>
        <p>Sixfold is its own game, but it plays like the classic hex-and-dice settlement games, so what you practise here carries over. The names map like this:</p>
        <table class="glossary"><thead><tr><th scope="col">In Sixfold</th><th scope="col">At the table</th></tr></thead><tbody>${glossary}</tbody></table>
      </section>
    </div>`;
  return shell({ title: 'How to play', body, wide: true, foot: '<button class="btn primary" data-act="close">Back to the game</button>' });
}

// ---------------------------------------------------------------- settings

function settingsHtml() {
  const s = ui.settings;
  const seg = (key, options) =>
    `<div class="segmented" role="group">${options
      .map(([value, label]) => `<button data-act="set" data-key="${key}" data-value="${value}" aria-pressed="${s[key] === value}">${label}</button>`)
      .join('')}</div>`;
  const body = `
    <div class="settings">
      <div class="field"><span class="field-label">Bot speed</span>${seg('speed', [['step', 'Step by step'], ['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']])}</div>
      <p class="note">${
        s.speed === 'step'
          ? 'Step by step: the game stops after every bot turn and waits for you to press Next (or Enter). What the bot did is listed under "What happened".'
          : 'Choose "Step by step" to stop after every bot turn and move on only when you press Next.'
      }</p>
      <div class="field"><span class="field-label">Pause when a bot's move affects me</span>${seg('alerts', [['all', 'Always'], ['losses', 'Losses only'], ['off', 'Never']])}</div>
      <p class="note">The game waits for you to press Continue when a bot's move changes your cards, blocks one of your tiles or takes an award from you. "Losses only" skips the pause when you simply collect cards.</p>
      <label class="check"><input type="checkbox" data-setting="review" ${s.review ? 'checked' : ''}> The coach comments on my moves and on offers I receive</label>
      <label class="check"><input type="checkbox" data-setting="values" ${s.values ? 'checked' : ''}> Show pip totals on spots while I choose where to build</label>
    </div>`;
  return shell({ title: 'Settings', body, foot: '<button class="btn primary" data-act="close">Done</button>' });
}

// ---------------------------------------------------------------- rendering and actions

export function dialogHtml() {
  const d = ui.dialog;
  if (!d) return '';
  switch (d.type) {
    case 'trade':
      return tradeHtml(d);
    case 'discard':
      return discardHtml(d);
    case 'steal':
      return stealHtml();
    case 'charter':
      return charterHtml(d);
    case 'offer':
      return offerHtml(d);
    case 'notice':
      return noticeHtml(d);
    case 'over':
      return overHtml();
    case 'help':
      return helpHtml();
    case 'settings':
      return settingsHtml();
    default:
      return '';
  }
}

// Play the advisor's suggestion for the position on screen.
export function playAdvice() {
  const action = currentAdvice();
  if (!action) return;
  if (action.type === 'offer') {
    openTrade({ give: action.give, get: action.get });
    return;
  }
  act(action);
}

// Returns true when the click was for a dialog.
export function dialogAct(name, data) {
  const d = ui.dialog;
  const g = ui.game;
  switch (name) {
    case 'close':
      if (!d || d.type === 'discard' || d.type === 'steal') return true;
      if (d.type === 'notice') d.done();
      else if (d.type === 'offer') {
        // Escape steps back out of the counter editor before it declines the offer
        if (d.mode === 'counter') {
          d.mode = 'view';
          ui.render();
        } else d.answer(false);
      } else {
        ui.dialog = null;
        ui.render();
      }
      return true;
    case 'help':
      ui.dialog = { type: 'help' };
      break;
    case 'settings':
      ui.dialog = { type: 'settings' };
      break;
    case 'over':
      ui.dialog = { type: 'over' };
      break;
    case 'trade':
      openTrade();
      return true;
    case 'charter':
      ui.dialog = { type: 'charter', card: data.card, pick: emptyHand() };
      break;
    case 'set':
      ui.settings[data.key] = data.value;
      saveSettings();
      break;

    case 'trade-step': {
      if (!d || d.type !== 'trade') return true;
      const side = data.side === 'give' ? d.give : d.get;
      side[data.res] = Math.max(0, side[data.res] + Number(data.d));
      d.answers = null;
      break;
    }
    case 'trade-clear':
      if (d && d.type === 'trade') {
        d.give = emptyHand();
        d.get = emptyHand();
        d.answers = null;
      }
      break;
    case 'trade-bank': {
      if (!d || d.type !== 'trade') return true;
      const plan = bankPlan(d.give, d.get);
      if (!plan.ok) return true;
      ui.dialog = null;
      for (const a of plan.actions) if (!act(a)) break;
      ui.render();
      return true;
    }
    case 'trade-ask':
      if (d && d.type === 'trade') d.answers = askTable(d.give, d.get);
      break;
    case 'trade-with': {
      if (!d || d.type !== 'trade') return true;
      const give = { ...d.give };
      const get = { ...d.get };
      ui.dialog = null;
      if (!act({ type: 'trade', with: Number(data.p), give, get })) ui.render();
      return true;
    }

    case 'discard-step':
      if (d && d.type === 'discard') d.cards[data.res] = Math.max(0, d.cards[data.res] + Number(data.d));
      break;
    case 'discard-coach':
      if (d && d.type === 'discard') {
        const a = advise(g, d.p);
        if (a.action && a.action.cards) d.cards = { ...emptyHand(), ...a.action.cards };
      }
      break;
    case 'discard-ok':
      if (d && d.type === 'discard') act({ type: 'discard', player: d.p, cards: d.cards });
      return true;
    case 'steal':
      act({ type: 'steal', from: Number(data.p) });
      return true;

    case 'windfall-step':
      if (d && d.type === 'charter') d.pick[data.res] = Math.max(0, d.pick[data.res] + Number(data.d));
      break;
    case 'charter-play': {
      if (!d || d.type !== 'charter') return true;
      const action = { type: 'play', card: d.card };
      if (d.card === 'windfall') action.res = RES.flatMap((r) => Array(d.pick[r]).fill(r));
      ui.dialog = null;
      if (!act(action)) ui.render();
      return true;
    }
    case 'corner':
      ui.dialog = null;
      if (!act({ type: 'play', card: 'corner', res: data.res })) ui.render();
      return true;

    case 'offer-yes':
      if (d && d.type === 'offer' && has(g.players[d.to].hand, d.get)) d.answer(true);
      return true;
    case 'offer-no':
      if (d && d.type === 'offer') d.answer(false);
      return true;
    case 'offer-counter':
      if (d && d.type === 'offer') d.mode = 'counter';
      break;
    case 'offer-back':
      if (d && d.type === 'offer') d.mode = 'view';
      break;
    case 'counter-step': {
      if (!d || d.type !== 'offer') return true;
      const side = data.side === 'give' ? d.counter.give : d.counter.get;
      side[data.res] = Math.max(0, side[data.res] + Number(data.d));
      break;
    }
    case 'counter-coach': {
      if (!d || d.type !== 'offer') return true;
      const idea = suggestCounter(g, d.to, { give: d.give, get: d.get });
      if (idea) d.counter = { give: { ...emptyHand(), ...idea.give }, get: { ...emptyHand(), ...idea.get } };
      else toast(`The coach has no counter to suggest: nothing on offer helps ${aimWords(d.to).what}.`);
      break;
    }
    case 'offer-send':
      if (d && d.type === 'offer' && handSize(d.counter.give) && handSize(d.counter.get)) sendCounter(d);
      break;
    case 'notice-ok':
      if (d && d.type === 'notice') d.done();
      return true;

    default:
      return false;
  }
  ui.render();
  return true;
}
