// The coach panel: the built-in advisor's recommendations and its reviews of
// the player's own moves. Everything here is worked out in the page.

import { currentActor } from '../engine/game.js';
import { advise, adviceText } from '../coach/advisor.js';
import { escapeHtml } from './text.js';
import { ui } from './store.js';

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

export function showBestMove() {
  const g = ui.game;
  if (!g) return;
  const seat = coachedSeat();
  const a = advise(g, seat, { memo: offerMemo(seat) });
  ui.picks = a.picks;
  ui.advice = a.action ? { action: a.action, at: ui.moves } : null;
  push({ who: 'coach', tag: 'Best move', lines: adviceText(a) });
  ui.tab = 'coach';
  ui.coach.unread = false;
  ui.render();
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
  return `<article class="msg coach"><span class="tag">${escapeHtml(m.tag || 'Coach')}</span><p class="lead">${escapeHtml(head)}</p>${
    rest.length ? `<ul>${rest.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''
  }</article>`;
}

export function coachListHtml() {
  return ui.coach.messages.map(messageHtml).join('');
}

export function coachFootHtml() {
  return `
    <div class="coach-buttons">
      <button class="btn coach-btn" data-act="best">Show best move</button>
      ${currentAdvice() ? '<button class="btn" data-act="do-advice">Play it for me</button>' : ''}
      ${ui.picks.length && !currentAdvice() ? '<button class="btn ghost" data-act="clear-picks">Clear markers</button>' : ''}
    </div>`;
}
