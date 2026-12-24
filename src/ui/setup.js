// The "set the table" screen: choose who plays, see the board you will get.

import { buildBoard } from '../engine/board.js';
import { boardKindFor } from '../engine/game.js';
import { randomSeed } from '../engine/rng.js';
import { renderBoard, pieceIcon } from './boardview.js';
import { BOT_NAMES, COLORS, LEVELS, colorHex, escapeHtml } from './text.js';
import { ui, saveSetup, loadGame } from './store.js';

const DEFAULT_LEVELS = ['medium', 'easy', 'medium', 'hard', 'medium'];

function defaultSetup() {
  const seats = [{ kind: 'human', name: 'You', color: 'blue', level: 'medium' }];
  const colors = COLORS.map((c) => c.id).filter((c) => c !== 'blue');
  for (let i = 0; i < 5; i++) seats.push({ kind: 'bot', name: BOT_NAMES[i], color: colors[i], level: DEFAULT_LEVELS[i] });
  return { count: 4, seats, target: 10, shuffle: true, seed: randomSeed() };
}

export function initSetup() {
  if (!ui.setup || !Array.isArray(ui.setup.seats) || ui.setup.seats.length !== 6) ui.setup = defaultSetup();
  ui.setup.seed = randomSeed();
}

let preview = null;
function previewBoard() {
  const s = ui.setup;
  const kind = boardKindFor(s.count);
  if (!preview || preview.seed !== s.seed || preview.kind !== kind) {
    const board = buildBoard(kind, { rng: s.seed });
    preview = {
      seed: s.seed,
      kind,
      state: {
        board,
        vOwner: board.vertices.map(() => null),
        eOwner: board.edges.map(() => null),
        raiders: null,
        players: [],
      },
    };
  }
  return preview.state;
}

export function setupConfig() {
  const s = ui.setup;
  return {
    players: s.seats.slice(0, s.count).map((seat) => ({
      name: (seat.name || '').trim() || (seat.kind === 'human' ? 'You' : 'Bot'),
      kind: seat.kind,
      level: seat.level,
      color: seat.color,
    })),
    seed: s.seed,
    target: s.target,
    shuffleSeats: s.shuffle,
  };
}

export function renderSetup() {
  const s = ui.setup;
  const save = loadGame();
  const humans = s.seats.slice(0, s.count).filter((x) => x.kind === 'human').length;
  const large = s.count >= 5;

  const seatRows = s.seats
    .slice(0, s.count)
    .map((seat, i) => {
      const who = seat.kind === 'human' ? 'human' : seat.level;
      return `
      <li class="seat-row">
        <button class="seat-color" data-act="setup-color" data-i="${i}" title="Change colour" aria-label="Change colour, now ${seat.color}">
          ${pieceIcon('town', colorHex(seat.color), 30)}
        </button>
        <input class="seat-name" data-seat-name="${i}" value="${escapeHtml(seat.name)}" maxlength="14" aria-label="Name of player ${i + 1}">
        <select class="seat-kind" data-seat-kind="${i}" aria-label="Who plays seat ${i + 1}">
          <option value="human"${who === 'human' ? ' selected' : ''}>Played by me</option>
          ${Object.entries(LEVELS)
            .map(([id, l]) => `<option value="${id}"${who === id ? ' selected' : ''}>${l.name}</option>`)
            .join('')}
        </select>
      </li>`;
    })
    .join('');

  return `
  <div class="setup">
    <section class="setup-panel">
      <header class="setup-head">
        <h1 class="wordmark">Sixfold</h1>
        <p class="lede">A practice table for hex-and-dice settlement games. Play against bots, see the odds on the board, and ask the coach why.</p>
      </header>

      ${
        save
          ? `<div class="resume"><div><strong>You have a game in progress.</strong><span>Turn ${save.game.turn ? save.game.turn.n : 'setup'}, ${save.game.players.length} players.</span></div><button class="btn" data-act="resume">Resume it</button></div>`
          : ''
      }

      <div class="field">
        <span class="field-label" id="count-label">Players</span>
        <div class="segmented" role="group" aria-labelledby="count-label">
          ${[2, 3, 4, 5, 6].map((n) => `<button data-act="setup-count" data-n="${n}" aria-pressed="${s.count === n}">${n}</button>`).join('')}
        </div>
      </div>

      <ul class="seat-list">${seatRows}</ul>
      <p class="hint">${
        humans === 0
          ? 'Give at least one seat to yourself to play.'
          : humans > 1
            ? `You are playing ${humans} seats yourself, taking each turn in order.`
            : `Easy bots build at random. Medium bots count pips. Hard bots plan, trade and gang up on the leader.`
      }</p>

      <div class="field-row">
        <div class="field">
          <span class="field-label" id="target-label">Points to win</span>
          <div class="segmented" role="group" aria-labelledby="target-label">
            ${[8, 10, 12].map((n) => `<button data-act="setup-target" data-n="${n}" aria-pressed="${s.target === n}">${n}</button>`).join('')}
          </div>
        </div>
        <label class="check"><input type="checkbox" data-setup-shuffle ${s.shuffle ? 'checked' : ''}> Shuffle who goes first</label>
      </div>

      <div class="setup-actions">
        <button class="btn primary big" data-act="start" ${humans === 0 ? 'disabled' : ''}>Start game</button>
        <button class="btn ghost" data-act="setup-reroll">Deal a different board</button>
      </div>
      <p class="hint">${large ? 'Five and six players use the larger 30-tile board, with an extra build phase between turns.' : 'Two to four players use the 19-tile board.'} The board on the right is the one you will play.</p>
    </section>

    <section class="setup-board" aria-label="Board preview">
      ${renderBoard(previewBoard(), {})}
      <p class="preview-note">Bigger number chips are rolled more often. Dark chips are the 6s and 8s.</p>
    </section>
  </div>`;
}

// Handles clicks and edits on the setup screen. Returns true if it re-rendered.
export function setupAct(act, data) {
  const s = ui.setup;
  switch (act) {
    case 'setup-count':
      s.count = Number(data.n);
      break;
    case 'setup-target':
      s.target = Number(data.n);
      break;
    case 'setup-reroll':
      s.seed = randomSeed();
      break;
    case 'setup-color': {
      // cycle to the next colour nobody at the table is using
      const i = Number(data.i);
      const used = new Set(s.seats.slice(0, s.count).map((x, k) => (k === i ? null : x.color)));
      const ids = COLORS.map((c) => c.id);
      let k = ids.indexOf(s.seats[i].color);
      for (let n = 0; n < ids.length; n++) {
        k = (k + 1) % ids.length;
        if (!used.has(ids[k])) break;
      }
      const taken = s.seats.findIndex((x, j) => j !== i && x.color === ids[k]);
      if (taken >= 0) s.seats[taken].color = s.seats[i].color;
      s.seats[i].color = ids[k];
      break;
    }
    default:
      return false;
  }
  saveSetup();
  ui.render();
  return true;
}

export function setupChange(target) {
  const s = ui.setup;
  if (target.dataset.seatName !== undefined) {
    s.seats[Number(target.dataset.seatName)].name = target.value;
    saveSetup();
    return; // no re-render: keep the cursor where it is
  }
  if (target.dataset.seatKind !== undefined) {
    const seat = s.seats[Number(target.dataset.seatKind)];
    const i = Number(target.dataset.seatKind);
    if (target.value === 'human') {
      seat.kind = 'human';
      if (BOT_NAMES.includes(seat.name)) seat.name = s.seats.some((x, k) => k !== i && x.name === 'You' && x.kind === 'human') ? `You ${i + 1}` : 'You';
    } else {
      seat.kind = 'bot';
      seat.level = target.value;
      if (/^You( \d)?$/.test(seat.name)) seat.name = BOT_NAMES.find((n) => !s.seats.some((x) => x.name === n)) || `Bot ${i + 1}`;
    }
    saveSetup();
    ui.render();
    return;
  }
  if (target.dataset.setupShuffle !== undefined) {
    s.shuffle = target.checked;
    saveSetup();
  }
}
