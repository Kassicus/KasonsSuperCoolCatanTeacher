// Starts the app and routes every click and key press.

import { stageOf } from '../engine/game.js';
import { patternDefs } from './boardview.js';
import { escapeHtml } from './text.js';
import { ui, saveSettings, loadGame } from './store.js';
import { initSetup, renderSetup, setupAct, setupChange, setupConfig } from './setup.js';
import { renderTable, setHtml } from './table.js';
import { dialogHtml, dialogAct, playAdvice } from './dialogs.js';
import { act, startGame, resumeGame, leaveGame } from './flow.js';
import { showBestMove, setPlan } from './coachpanel.js';

const app = document.getElementById('app');
const dialogEl = document.getElementById('dialog');
const toastEl = document.getElementById('toast');
document.getElementById('defs').innerHTML = patternDefs();

let shownDialog = null;
let shownStep = null;

function render() {
  if (ui.screen === 'setup') {
    app.dataset.screen = 'setup';
    setHtml(app, renderSetup());
  } else {
    if (app.dataset.screen !== 'table') {
      app.dataset.screen = 'table';
      app._html = null;
      app.innerHTML = '';
    }
    renderTable(app);
  }

  const type = ui.dialog ? ui.dialog.type : null;
  setHtml(dialogEl, ui.screen === 'table' ? dialogHtml() : '');
  document.body.classList.toggle('modal', !!type && ui.screen === 'table');
  if (type !== shownDialog) {
    shownDialog = type;
    const box = dialogEl.querySelector('.dialog');
    if (box) {
      box.classList.add('opening'); // animate only when a dialog first appears, not on each update
      (box.querySelector('[data-autofocus]') || box).focus({ preventScroll: true });
    }
  }

  // step mode: when the table stops between turns, Next takes the focus so Enter or Space moves on
  if (ui.step !== shownStep) {
    shownStep = ui.step;
    const next = ui.step && !ui.dialog ? app.querySelector('[data-act="step-next"]') : null;
    if (next) next.focus({ preventScroll: true });
  }

  setHtml(toastEl, ui.toast ? `<div class="toast" role="status">${escapeHtml(ui.toast)}</div>` : '');
}
ui.render = render;

// ---------------------------------------------------------------- the board

function boardClick(kind, id) {
  const g = ui.game;
  if (!g || ui.screen !== 'table') return;
  if (kind === 'vertex') {
    if (stageOf(g) === 'setup-village' || ui.mode === 'village') act({ type: 'village', vertex: id });
    else if (ui.mode === 'town') act({ type: 'town', vertex: id });
  } else if (kind === 'edge') {
    act({ type: 'road', edge: id });
  } else {
    act({ type: 'raid', hex: id });
  }
}

// ---------------------------------------------------------------- buttons

function tableAct(name, data) {
  switch (name) {
    case 'roll':
      act({ type: 'roll' });
      break;
    case 'end':
      act({ type: 'end' });
      break;
    case 'pass':
      act({ type: 'pass' });
      break;
    case 'end-survey':
      act({ type: 'endSurvey' });
      break;
    case 'buy':
      act({ type: 'buy' });
      break;
    case 'mode':
      ui.mode = !data.m || ui.mode === data.m ? null : data.m;
      ui.render();
      break;
    case 'seat':
      ui.viewer = Number(data.p);
      ui.render();
      break;
    case 'tab':
      ui.tab = data.tab;
      if (data.tab === 'coach') ui.coach.unread = false;
      ui.render();
      break;
    case 'peek':
      ui.peek = !ui.peek;
      ui.render();
      break;
    case 'best':
      showBestMove();
      break;
    case 'do-advice':
      playAdvice();
      break;
    case 'clear-picks':
      ui.picks = [];
      ui.render();
      break;
    case 'step-next':
      if (ui.step) ui.step.go();
      break;
    case 'quit':
      initSetup();
      leaveGame();
      break;
    default:
      break;
  }
}

function handle(el) {
  const d = el.dataset;
  if (d.vertex !== undefined) return boardClick('vertex', Number(d.vertex));
  if (d.edge !== undefined) return boardClick('edge', Number(d.edge));
  if (d.hex !== undefined) return boardClick('hex', Number(d.hex));
  const name = d.act;
  if (ui.screen === 'setup') {
    if (name === 'start') return startGame(setupConfig());
    if (name === 'resume') return resumeGame();
    return setupAct(name, d);
  }
  if (name === 'quit' || !dialogAct(name, d)) tableAct(name, d);
}

const TARGETS = '[data-act],[data-vertex],[data-edge],[data-hex]';

document.addEventListener('click', (e) => {
  const el = e.target.closest(TARGETS);
  if (!el || el.disabled) return;
  if (el.dataset.scrim !== undefined && e.target !== el) return; // clicks inside a dialog are not clicks on its backdrop
  handle(el);
});

document.addEventListener('keydown', (e) => {
  const t = e.target;
  // spots, edges and tiles on the board act as buttons
  if ((e.key === 'Enter' || e.key === ' ') && t instanceof SVGElement) {
    const el = t.closest('[data-vertex],[data-edge],[data-hex]');
    if (el) {
      e.preventDefault();
      handle(el);
    }
    return;
  }
  // step mode: Enter or Space moves on, unless the key belongs to a control that has the focus
  if ((e.key === 'Enter' || e.key === ' ') && ui.step && !ui.dialog && ui.screen === 'table') {
    if (t instanceof Element && t.closest('button,a,input,select,textarea,summary')) return;
    e.preventDefault();
    if (!e.repeat) ui.step.go();
    return;
  }
  if (e.key === 'Escape') {
    if (ui.dialog) dialogAct('close', {});
    else if (ui.mode || ui.picks.length) {
      ui.mode = null;
      ui.picks = [];
      ui.render();
    }
    return;
  }
  // keep Tab inside an open dialog
  if (e.key === 'Tab' && ui.dialog) {
    const box = dialogEl.querySelector('.dialog');
    if (!box) return;
    const items = [...box.querySelectorAll('button:not([disabled]),select,input,textarea,[tabindex="0"]')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = box.contains(document.activeElement);
    if (!inside || (e.shiftKey && (document.activeElement === first || document.activeElement === box))) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

function onEdit(e) {
  const t = e.target;
  if (ui.screen === 'setup') {
    setupChange(t);
    return;
  }
  if (t.dataset.planSelect !== undefined) {
    setPlan(t.value);
    return;
  }
  if (t.dataset.setting) {
    ui.settings[t.dataset.setting] = t.type === 'checkbox' ? t.checked : t.value;
    saveSettings();
    ui.render();
  }
}
document.addEventListener('change', onEdit);
document.addEventListener('input', (e) => {
  if (ui.screen === 'setup' && e.target.dataset.seatName !== undefined) setupChange(e.target);
});

// ---------------------------------------------------------------- go

initSetup();
if (!(loadGame() && resumeGame())) render();
