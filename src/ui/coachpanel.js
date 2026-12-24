// The coach panel: the built-in advisor's recommendations and its reviews of
// the player's own moves. Everything here is worked out in the page.

import { currentActor } from '../engine/game.js';
import { advise, adviceText, planBrief, aimOf, PLANS } from '../coach/advisor.js';
import { escapeHtml } from './text.js';
import { ui, saveGame } from './store.js';

function push(msg) {
  ui.coach.messages.push(msg);
}

export function coachWelcome() {
  push({
    who: 'coach',
    tag: 'Coach',
    lines: [
      'Welcome to the table.',
      'Press "Show best move" whenever you want a recommendation: I mark it on the board and explain it.',
      'You start by placing two villages. Look for spots with many pips (big chips) and a mix of resources.',
    ],
  });
}

export function coachNote(r) {
  push({ who: 'note', grade: r.grade, text: r.text });
}

// Messages worth keeping from a saved game (older saves may hold other kinds).
export const keepMessage = (m) => !!m && (m.who === 'note' || (m.who === 'coach' && Array.isArray(m.lines)));

// Swaps already refused this turn, so the advisor does not suggest them again.
function offerMemo(seat) {
  const g = ui.game;
  const key = g.turn ? `${g.turn.n}:${seat}` : null;
  if (!key || ui.refused.key !== key || !ui.refused.sigs.length) return null;
  return { offers: ui.refused.sigs.length, tried: ui.refused.sigs };
}

// Whose position is the coach looking at? The human to move, else the seat on screen.
function coachedSeat() {
  const g = ui.game;
  const actor = currentActor(g);
  if (actor !== null && g.players[actor].kind === 'human') return actor;
  return ui.viewer;
}

let adviceCount = 0;

export function showBestMove() {
  const g = ui.game;
  if (!g) return;
  const seat = coachedSeat();
  const a = advise(g, seat, { memo: offerMemo(seat) });
  ui.picks = a.picks;
  // the id ties this message to the advice, so "Play it for me" sits in it while the advice stands
  const id = a.action ? `${Date.now()}-${++adviceCount}` : null;
  ui.advice = a.action ? { action: a.action, at: ui.moves, id } : null;
  push({ who: 'coach', tag: 'Best move', lines: adviceText(a), ...(id ? { advice: id } : {}) });
  ui.tab = 'coach';
  ui.coach.unread = false;
  ui.render();
}

// The person says what they are going for (or 'auto' to leave it to the coach).
// The plan is kept on their seat, so it is saved with the game and every piece
// of advice for that seat follows it.
export function setPlan(plan, seat = coachedSeat()) {
  const g = ui.game;
  if (!g || !g.players[seat] || g.players[seat].kind !== 'human') return false;
  if (plan !== 'auto' && !PLANS[plan]) return false;
  const next = plan === 'auto' ? null : plan;
  if ((g.players[seat].plan || null) === next) return true; // already the plan
  g.players[seat].plan = next;
  push({ who: 'coach', tag: 'Plan', lines: planBrief(g, seat) });
  ui.advice = null; // advice given under the old plan no longer stands
  ui.picks = [];
  ui.tab = 'coach';
  ui.coach.unread = false;
  saveGame();
  ui.render();
  return true;
}

// The advisor's suggestion, while it still applies to the position on screen.
export function currentAdvice() {
  return ui.advice && ui.advice.at === ui.moves ? ui.advice.action : null;
}

// ---------------------------------------------------------------- rendering

function messageHtml(m) {
  if (m.who === 'note') {
    return `<article class="msg note g-${m.grade}"><span class="tag">Move review</span><p>${escapeHtml(m.text)}</p></article>`;
  }
  const [head, ...rest] = m.lines;
  const live = m.advice && currentAdvice() && ui.advice.id === m.advice;
  const play = live ? '<p class="msg-act"><button class="btn coach-btn" data-act="do-advice">Play it for me</button></p>' : '';
  return `<article class="msg coach"><span class="tag">${escapeHtml(m.tag || 'Coach')}</span><p class="lead">${escapeHtml(head)}</p>${play}${
    rest.length ? `<ul>${rest.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''
  }</article>`;
}

export function coachListHtml() {
  return ui.coach.messages.map(messageHtml).join('');
}

const PLAN_TIPS = {
  auto: 'The coach recommends whatever looks strongest each turn.',
  roads: 'Longest chain of roads, 2 points. Runs on timber and clay.',
  towns: 'Upgrade villages for a point each and double income. Runs on grain and stone.',
  villages: 'Spread to new spots for points and income. Runs on timber, clay, wool and grain.',
  charters: 'Buy charters and play Watch cards for Strongest Watch. Runs on wool, grain and stone.',
};

// The plan picker, and what the coach is steering towards right now.
function planHtml() {
  const g = ui.game;
  const seat = coachedSeat();
  const P = g.players[seat];
  if (!P || P.kind !== 'human' || g.phase === 'over') return { picker: '', aim: '' };
  const aim = aimOf(g, seat);
  const current = aim.plan || 'auto';
  const options = [['auto', 'Coach decides'], ...Object.keys(PLANS).map((k) => [k, PLANS[k].label])]
    .map(([k, label]) => `<option value="${k}"${k === current ? ' selected' : ''}>${label}</option>`)
    .join('');
  // one short line under the picker; the full wording, with the spot, is its tooltip
  let now = '';
  let full = '';
  if (aim.goal) {
    const what = aim.goal.kind === 'road-award' ? aim.title : aim.short;
    const need = aim.needs ? `needs ${aim.needs}` : 'you can afford it';
    now = aim.stuck ? `${aim.stuck} Meanwhile, ${what}: ${need}.` : `Aiming for ${what}: ${need}.`;
    full = `Aiming for ${aim.title}. ${aim.needs ? `It still needs ${aim.needs}.` : 'You can afford it.'}`;
  }
  const many = g.players.filter((O) => O.kind === 'human').length > 1;
  return {
    picker: `<label class="plan" title="${escapeHtml(PLAN_TIPS[current])}"><span class="plan-label">${many ? `${escapeHtml(P.name)}'s plan` : 'My plan'}</span><select class="plan-select" data-plan-select>${options}</select></label>`,
    aim: now ? `<p class="plan-aim" title="${escapeHtml(full)}">${escapeHtml(now)}</p>` : '',
  };
}

export function coachFootHtml() {
  const plan = planHtml();
  return `
    <div class="coach-buttons">
      <button class="btn coach-btn" data-act="best">Show best move</button>
      ${plan.picker}
      ${ui.picks.length && !currentAdvice() ? '<button class="btn ghost" data-act="clear-picks">Clear markers</button>' : ''}
    </div>
    ${plan.aim}`;
}
