// Runs the game at the table: applies moves, writes the log, moves the bots
// and carries trade offers back and forth.

import { RES, emptyHand } from '../engine/constants.js';
import {
  RuleError,
  createGame,
  apply,
  cloneState,
  currentActor,
  stageOf,
  listActions,
  publicPoints,
  tradeRatio,
} from '../engine/game.js';
import { botAct, botRespond, choosePartner, newBotContext } from '../ai/bot.js';
import { chooseDiscard } from '../ai/evaluate.js';
import { review } from '../coach/advisor.js';
import { describeEvent, partsToHtml, partsToText, cardsText, hexLabel, spotText, CHARTERS } from './text.js';
import { ui, saveGame, loadGame, clearSave, SPEEDS } from './store.js';
import { coachWelcome, coachNote, keepMessage } from './coachpanel.js';

let botCtx = null;
let token = 0; // changes whenever a different game is put on the table
let running = null; // token of the game the bot loop is serving
let toastTimer = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fill = (cards) => ({ ...emptyHand(), ...cards });

export const isHuman = (p) => p !== null && p !== undefined && ui.game.players[p].kind === 'human';
export const humanActor = () => {
  const a = ui.game ? currentActor(ui.game) : null;
  return isHuman(a) ? a : null;
};
// Everyone at the keyboard is the same person, so human seats hide nothing from each other.
const open = (p) => ui.game.players[p].kind === 'human';

export function toast(text) {
  ui.toast = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast = null;
    ui.render();
  }, 3800);
  ui.render();
}

// ---------------------------------------------------------------- the log

let batch = null; // log lines written by the action being recorded

function line(parts, extra = {}) {
  const g = ui.game;
  const entry = { html: partsToHtml(g, parts), text: partsToText(g, parts), ...extra };
  const mine = parts.some((x) => typeof x !== 'string' && open(x.p));
  ui.log.push(entry);
  if (batch) batch.push({ html: entry.html, mine });
  if (ui.feed.key !== null) {
    feedSection().lines.push({ html: entry.html, mine });
    listed++;
  }
}

// The headline of the last action: what happened, and what it meant for the person playing.
function summarise(lines) {
  if (!lines.length) return;
  const out = [lines[0]];
  const own = lines.slice(1).find((l) => l.mine);
  if (own) out.push(own);
  else if (lines[1]) out.push(lines[1]);
  ui.last = out.map((l) => l.html);
}

// ---------------------------------------------------------------- the play-by-play
//
// `ui.feed` lists what has happened since the person last finished a turn of
// their own, a section for each turn, so the bots' turns can be read back in
// order. A "turn" is one placement during setup, or one turn of play together
// with its extra build phase.
//
//   key, owner   the turn in progress and whose it is
//   after        the person has finished their own part of this turn
//   fresh        a bot has done something this turn that the person has not clicked past
//
// In step mode the bots also stop at the end of every turn until Next is pressed.

const newFeed = () => ({ sections: [], key: null, owner: null, after: false, fresh: false });
let listed = 0; // lines added to the play-by-play so far, to tell whether a move showed anything
const turnKey = (g) => (g.phase === 'setup' ? `s${g.setup.index}` : g.phase === 'over' ? 'over' : `t${g.turn.n}`);
const turnOwner = (g) => (g.phase === 'setup' ? g.setup.order[g.setup.index] : g.phase === 'over' ? null : g.turn.player);
const stepping = () => ui.settings.speed === 'step';

// The section that lines written now belong to.
function feedSection() {
  const f = ui.feed;
  let s = f.sections[f.sections.length - 1];
  if (!s || s.key !== f.key || s.after !== f.after) {
    s = { key: f.key, owner: f.owner, after: f.after, lines: [] };
    f.sections.push(s);
  }
  return s;
}

function turnOf(g, p) {
  const P = g.players[p];
  if (!P) return 'the turn';
  if (P.kind === 'human' && g.players.filter((O) => O.kind === 'human').length === 1) return 'your turn';
  return `${P.name}'s turn`;
}

// A section's heading: "Marlow's turn", "Your turn", "Marlow's second village"
// during setup, or "After your turn" for what the others built once the person
// had ended theirs.
export function feedTitle(g, section) {
  let t = turnOf(g, section.owner);
  const key = String(section.key);
  if (key[0] === 's') t = t.replace(/turn$/, Number(key.slice(1)) >= g.players.length ? 'second village' : 'first village');
  return section.after ? `After ${t}` : t.charAt(0).toUpperCase() + t.slice(1);
}

// The play-by-play as it was saved with a game.
function savedFeed(saved) {
  const feed = newFeed();
  if (!saved || !Array.isArray(saved.sections)) return feed;
  const players = ui.game.players.length;
  for (const s of saved.sections) {
    if (!s || !Array.isArray(s.lines) || !(s.owner >= 0 && s.owner < players)) continue;
    const lines = s.lines.filter((l) => l && typeof l.html === 'string').map((l) => ({ html: l.html, mine: !!l.mine }));
    if (lines.length) feed.sections.push({ key: String(s.key), owner: s.owner, after: !!s.after, lines });
  }
  if (typeof saved.key === 'string') {
    feed.key = saved.key;
    feed.owner = saved.owner >= 0 && saved.owner < players ? saved.owner : null;
    feed.after = !!saved.after;
  }
  return feed;
}

// Step mode: the turn that just ended is on show, and the table waits for Next.
function waitForNext() {
  const g = ui.game;
  const done = ui.feed.sections[ui.feed.sections.length - 1];
  return new Promise((resolve) => {
    ui.step = {
      title: feedTitle(g, done),
      done: done.after
        ? 'The extra build phase is over'
        : String(done.key)[0] === 's'
          ? `${g.players[done.owner].name} has placed a village and a road`
          : `${g.players[done.owner].name}'s turn is over`,
      lines: done.lines,
      nextLabel: `Next: ${turnOf(g, currentActor(g))}`,
      go: () => {
        ui.step = null;
        ui.render();
        resolve();
      },
    };
    ui.render();
  });
}

// ---------------------------------------------------------------- notices
//
// Whatever a bot's move does to a person's seat is queued here, and the game
// stops until they have read it. Nothing should happen to a hand unseen.

function notice(seat, kind, title, parts) {
  const want = ui.settings.alerts || 'all';
  if (want === 'off' || (want === 'losses' && kind === 'gain')) return false;
  ui.notices.push({ seat, kind, title, html: partsToHtml(ui.game, parts) });
  return true;
}

// What `seat` has standing on a tile, in words; '' if nothing.
function standingOn(g, seat, hex) {
  let villages = 0;
  let towns = 0;
  for (const v of g.board.hexes[hex].vertices) {
    const o = g.vOwner[v];
    if (!o || o.p !== seat) continue;
    if (o.t === 'town') towns++;
    else villages++;
  }
  if (villages + towns === 0) return '';
  if (villages + towns > 1) return `${villages + towns} buildings`;
  return towns ? 'a town' : 'a village';
}

// A stolen card or a blocked tile comes right after the raiders move, so those are shown together.
const noticesWait = (g) => g.phase !== 'over' && !isHuman(currentActor(g)) && stageOf(g) === 'raid-steal';

function showNotices() {
  const g = ui.game;
  const items = ui.notices;
  ui.notices = [];
  if (!items.length || g.phase === 'over') return Promise.resolve();
  return new Promise((resolve) => {
    ui.viewer = items[0].seat;
    ui.dialog = {
      type: 'notice',
      title: items[0].title,
      items,
      done: () => {
        ui.dialog = null;
        syncDialog();
        ui.render();
        resolve();
      },
    };
    saveGame();
    ui.render();
  });
}

function record(events, actor) {
  const g = ui.game;
  const byBot = actor !== null && !isHuman(actor);
  const name = actor !== null ? g.players[actor].name : '';
  let rolled = null;
  let built = null; // the spot a village just went on
  let explained = false;
  ui.flash.gain = null;
  batch = [];
  for (const e of events) {
    switch (e.t) {
      case 'turn':
        ui.log.push({ turn: e.n, p: e.p });
        ui.flash.paying = new Set();
        continue;
      case 'produce':
        ui.flash.paying = new Set(e.tiles);
        continue;
      case 'extra':
        line(['Extra build phase: the other players may build before the next turn.'], { t: 'note' });
        continue;
      case 'roll':
        rolled = e;
        break;
      case 'gain':
        if (e.why === 'roll') explained = true;
        if (open(e.p)) {
          (ui.flash.gain ||= {})[e.p] = e.res;
          if (e.why === 'setup') {
            const tiles = built === null ? '' : ` (${spotText(g, built)})`;
            notice(e.p, 'gain', 'Starting cards', [{ p: e.p }, ` started with ${cardsText(e.res)}: one card from each tile around the second village${tiles}.`]);
          } else if (byBot && rolled) {
            notice(e.p, 'gain', `${name} rolled ${rolled.sum}`, [{ p: e.p }, ` collected ${cardsText(e.res)}.`]);
          }
        }
        break;
      case 'blocked':
        explained = true;
        if (byBot && rolled) {
          for (const o of Object.keys(e.losses).map(Number)) {
            if (!open(o)) continue;
            notice(o, 'loss', `${name} rolled ${rolled.sum}`, [`The raiders on ${hexLabel(g, e.hex)} kept ${e.losses[o]} ${e.res} from `, { p: o }, '.']);
          }
        }
        break;
      case 'shortage':
        explained = true;
        break;
      case 'build':
        ui.flash.fresh = { kind: e.what === 'road' ? 'edge' : 'vertex', id: e.at };
        if (e.what === 'village') built = e.at;
        break;
      case 'raid':
        if (byBot) {
          for (const O of g.players) {
            const what = open(O.id) ? standingOn(g, O.id, e.hex) : '';
            if (!what) continue;
            notice(O.id, 'loss', `${name} moved the raiders`, [
              { p: e.p },
              ` moved the raiders onto ${hexLabel(g, e.hex)}, blocking ${what} belonging to `,
              { p: O.id },
              '. That tile pays nothing while they stay.',
            ]);
          }
        }
        break;
      case 'steal': {
        const told = byBot && open(e.from) && notice(e.from, 'loss', `${name} moved the raiders`, [{ p: e.p }, ` stole 1 ${e.res} from `, { p: e.from }, '.']);
        if (!told && (open(e.from) || open(e.p))) toast(`${g.players[e.p].name} stole 1 ${e.res} from ${g.players[e.from].name}.`);
        break;
      }
      case 'buy':
        if (open(e.p)) toast(`You drew ${CHARTERS[e.card].name}. ${CHARTERS[e.card].text}`);
        break;
      case 'play':
        if (e.card === 'corner' && byBot) {
          let told = false;
          let lost = false;
          for (const o of Object.keys(e.from || {}).map(Number)) {
            if (!open(o)) continue;
            lost = true;
            told = notice(o, 'loss', `${name} played Corner`, [{ p: e.p }, ` played Corner and took all ${e.from[o]} ${e.res} from `, { p: o }, '.']) || told;
          }
          if (lost && !told) toast(`${name} played Corner and took all the ${e.res}.`);
        }
        break;
      case 'award':
        if (byBot && e.from !== null && e.from !== e.p && open(e.from)) {
          const award = e.award === 'road' ? 'the Great Road' : 'Strongest Watch';
          notice(
            e.from,
            'loss',
            e.p === null ? `${g.players[e.from].name} lost ${award}` : `${g.players[e.p].name} took ${award}`,
            e.p === null
              ? [`A new village cut the longest road, so nobody holds ${award} now. That costs `, { p: e.from }, ' 2 points.']
              : [{ p: e.p }, ` took ${award} from `, { p: e.from }, '. That is 2 points gone.']
          );
        }
        break;
    }
    const parts = describeEvent(g, e, open);
    if (parts) line(parts, { t: e.t });
    if (e.t === 'roll' && e.sum === 7) {
      line(['A 7: nobody collects, anyone holding more than 7 cards discards half, and the raiders move.'], { t: 'note' });
    }
  }
  if (rolled && rolled.sum !== 7 && !explained) line([`Nobody has a building on a ${rolled.sum}.`], { t: 'note' });
  summarise(batch);
  batch = null;
}

// ---------------------------------------------------------------- moves

// Apply one action. Returns its events, or null if the rules refused it.
function dispatch(action) {
  const actor = currentActor(ui.game);
  let events;
  try {
    events = apply(ui.game, action);
  } catch (err) {
    if (err instanceof RuleError) {
      toast(err.message);
      return null;
    }
    throw err;
  }
  ui.moves++;
  ui.picks = [];
  ui.mode = null;
  record(events, actor);
  return events;
}

// Keep the dialogs that the rules force on a player in step with the game.
function syncDialog() {
  const g = ui.game;
  if (g.phase === 'over') {
    if (!ui.overShown) {
      ui.overShown = true;
      ui.dialog = { type: 'over' };
    }
    return;
  }
  const a = currentActor(g);
  const stage = stageOf(g);
  const forced = ui.dialog && (ui.dialog.type === 'discard' || ui.dialog.type === 'steal');
  if (isHuman(a) && stage === 'discard') {
    if (!(ui.dialog && ui.dialog.type === 'discard' && ui.dialog.p === a)) ui.dialog = { type: 'discard', p: a, cards: emptyHand() };
  } else if (isHuman(a) && stage === 'raid-steal') {
    if (!(ui.dialog && ui.dialog.type === 'steal')) ui.dialog = { type: 'steal' };
  } else if (forced) {
    ui.dialog = null;
  }
}

function settle() {
  const g = ui.game;
  const a = currentActor(g);
  if (isHuman(a) && ui.viewer !== a) {
    ui.viewer = a;
    if (g.players.filter((P) => P.kind === 'human').length > 1) toast(`${g.players[a].name} to play. Their hand is on screen.`);
  }
  syncDialog();
  if (g.phase === 'over') clearSave();
  else saveGame();
  ui.render();
}

// A move made by the person at the keyboard.
export function act(action) {
  const g = ui.game;
  if (!g || g.phase === 'over') return false;
  if (ui.step) return false; // the table is waiting for Next
  const p = currentActor(g);
  if (!isHuman(p)) {
    toast(`Wait for ${g.players[p].name} to finish.`);
    return false;
  }
  const before = ui.settings.review ? cloneState(g) : null;
  // a move that hands the table on: the end of a turn, or the road that completes a starting placement
  const finishing = action.type === 'end' || stageOf(g) === 'setup-road';
  const events = dispatch(action);
  if (!events) return false;
  ui.feed.fresh = false; // the person has seen everything up to their own move
  if (finishing) {
    // the play-by-play starts again from here
    ui.feed.sections = [];
    ui.feed.after = true;
  }
  if (before) {
    let note = null;
    try {
      note = review(before, action, p);
    } catch (err) {
      console.error('Move review failed', err);
    }
    if (note) {
      coachNote(note);
      if (ui.tab !== 'coach') ui.coach.unread = true;
    }
  }
  settle();
  pump();
  return true;
}

// ---------------------------------------------------------------- bots

function fallbackAction(g) {
  const p = currentActor(g);
  if (stageOf(g) === 'discard') return { type: 'discard', player: p, cards: chooseDiscard(g, p, []) };
  const acts = listActions(g);
  for (const type of ['roll', 'end', 'pass', 'endSurvey']) {
    const found = acts.find((a) => a.type === type);
    if (found) return found;
  }
  return acts[0];
}

function chooseBotAction(g) {
  try {
    return botAct(g, botCtx);
  } catch (err) {
    console.error('A bot could not choose a move', err);
    return fallbackAction(g);
  }
}

function pause(action) {
  const base = SPEEDS[ui.settings.speed] || SPEEDS.normal;
  if (action.type === 'pass') return Math.min(80, base); // a pass shows nothing, so it never needs long
  if (action.type === 'end') return base * 0.45;
  if (action.type === 'discard' || action.type === 'steal') return base * 0.6;
  return base;
}

// Put a bot's offer in front of a person. Resolves to { ok, counter, logged }:
// ok when they accepted it as it stands, counter when the bot agreed to their
// counter-offer, logged when the offer is already written in the log.
function askHuman(to, offer) {
  return new Promise((resolve) => {
    const hand = ui.game.players[to].hand;
    const start = { give: emptyHand(), get: { ...offer.give } };
    for (const r of RES) start.give[r] = Math.min(offer.get[r], hand[r]);
    ui.viewer = to;
    ui.dialog = {
      type: 'offer',
      to,
      from: offer.from,
      give: offer.give,
      get: offer.get,
      mode: 'view', // 'view' | 'counter'
      counter: start, // from the person's side: what they give, what they get
      replies: {},
      reply: null,
      logged: false,
      answer(result) {
        ui.dialog = null;
        resolve({ ok: result === true, counter: (result && result.counter) || null, logged: this.logged });
      },
    };
    ui.render();
  });
}

// The person answers a bot's offer with one of their own. The bot judges it
// the way it judges any offer made to it. Returns its answer.
export function sendCounter(d) {
  const g = ui.game;
  const give = fill(d.counter.give);
  const get = fill(d.counter.get);
  const sig = JSON.stringify([give, get]);
  if (!d.replies[sig]) {
    const ans = botRespond(g, d.from, { from: d.to, give, get }, botCtx.rng);
    d.replies[sig] = ans;
    if (!d.logged) {
      d.logged = true;
      line([{ p: d.from }, ` offered ${cardsText(d.give)} for ${cardsText(d.get)}.`], { t: 'offer' });
    }
    line(
      [{ p: d.to }, ` countered with ${cardsText(give)} for ${cardsText(get)}. `, { p: d.from }, ans.accept ? ' agreed.' : ' said no.'],
      { t: 'offer' }
    );
  }
  const ans = d.replies[sig];
  if (ans.accept) d.answer({ counter: { give, get } });
  else d.reply = { reason: ans.reason, give, get };
  return ans;
}

// A bot proposes a swap to the table. `give` is what the bot hands over.
async function botOffer(p, action, mine) {
  const g = ui.game;
  const offer = { from: p, give: fill(action.give), get: fill(action.get) };
  const bots = [];
  let human = null;
  let logged = false;
  for (const O of g.players) {
    if (O.id === p) continue;
    if (O.kind === 'bot') {
      if (botRespond(g, O.id, offer, botCtx.rng).accept) bots.push(O.id);
      continue;
    }
    if (human !== null) continue;
    // a careful bot does not feed a player who is about to win
    if (g.players[p].level === 'hard' && publicPoints(g, O.id) >= g.target - 2) continue;
    // every person hears the offer, even without the cards: they can counter
    const ans = await askHuman(O.id, offer);
    if (mine !== token) return;
    logged = logged || ans.logged;
    if (ans.counter) {
      dispatch({ type: 'trade', with: O.id, give: ans.counter.get, get: ans.counter.give });
      return;
    }
    if (ans.ok) human = O.id;
  }
  const partner = human !== null ? human : bots.length ? choosePartner(g, bots) : null;
  if (partner === null) {
    if (logged) line(['Nobody took ', { p }, "'s offer."], { t: 'offer' });
    else line([{ p }, ` offered ${cardsText(offer.give)} for ${cardsText(offer.get)}. Nobody took it.`], { t: 'offer' });
    return;
  }
  dispatch({ type: 'trade', with: partner, give: offer.give, get: offer.get });
}

// Let the bots play until it is a person's turn again.
export async function pump() {
  if (running === token) return;
  const mine = token;
  running = mine;
  try {
    for (;;) {
      const g = ui.game;
      if (!g || mine !== token || ui.screen !== 'table') break;
      if (ui.notices.length && !noticesWait(g)) {
        await showNotices();
        if (mine !== token) break;
        continue;
      }
      if (g.phase === 'over') break;
      const key = turnKey(g);
      if (key !== ui.feed.key) {
        // a turn has ended: in step mode, stop here if a bot did anything the person has not clicked past
        if (stepping() && ui.feed.fresh && ui.feed.key !== null) {
          await waitForNext();
          if (mine !== token) break;
        }
        Object.assign(ui.feed, { key, owner: turnOwner(g), after: false, fresh: false });
      }
      const p = currentActor(g);
      if (isHuman(p)) {
        // nothing affordable in the extra build phase: pass without asking
        if (stageOf(g) === 'extra' && !listActions(g).some((a) => a.type !== 'pass')) {
          dispatch({ type: 'pass' });
          settle();
          continue;
        }
        break;
      }
      if (!ui.busy) {
        ui.busy = true;
        ui.render();
      }
      const action = chooseBotAction(g);
      await sleep(pause(action));
      if (mine !== token) break;
      const shown = listed;
      if (action.type === 'offer') {
        await botOffer(p, action, mine);
        if (mine !== token) break;
      } else if (!dispatch(action) && !dispatch(fallbackAction(g))) {
        toast('A bot got stuck. Start a new game to carry on.');
        break;
      }
      if (listed > shown) ui.feed.fresh = true;
      settle();
    }
  } finally {
    if (running === mine) {
      running = null;
      ui.busy = false;
      ui.render();
    }
  }
}

// ---------------------------------------------------------------- trading, from the player's side

let asked = { key: null, answers: {} };

// Ask every other seat whether they would take this swap.
export function askTable(give, get) {
  const g = ui.game;
  const p = currentActor(g);
  const offer = { from: p, give: fill(give), get: fill(get) };
  const key = `${g.turn.n}:${p}`;
  if (asked.key !== key) asked = { key, answers: {} };
  const sig = JSON.stringify([offer.give, offer.get]);
  if (!asked.answers[sig]) {
    asked.answers[sig] = g.players
      .filter((O) => O.id !== p)
      .map((O) => {
        if (O.kind === 'human') {
          const can = RES.every((r) => offer.get[r] <= O.hand[r]);
          return { p: O.id, accept: can, reason: can ? 'your own seat' : `doesn't have the cards` };
        }
        const ans = botRespond(g, O.id, offer, botCtx.rng);
        return { p: O.id, accept: ans.accept, reason: ans.reason };
      });
    const yes = asked.answers[sig].filter((a) => a.accept).map((a) => ({ p: a.p }));
    if (!yes.length) {
      // remember it, in the form the advisor uses, so it suggests something else next
      const slim = (cards) => Object.fromEntries(RES.filter((r) => cards[r] > 0).map((r) => [r, cards[r]]));
      if (ui.refused.key !== key) ui.refused = { key, sigs: [] };
      ui.refused.sigs.push(JSON.stringify({ give: slim(offer.give), get: slim(offer.get) }));
    }
    const names = [];
    yes.forEach((y, i) => {
      if (i > 0) names.push(i === yes.length - 1 ? ' and ' : ', ');
      names.push(y);
    });
    line(
      [{ p }, ` offered ${cardsText(offer.give)} for ${cardsText(offer.get)}. `, ...(yes.length ? [...names, ' would take it.'] : ['Nobody would take it.'])],
      { t: 'offer' }
    );
  }
  return asked.answers[sig];
}

// Turn "give these, get those" into bank trades, or explain why it can't be done.
export function bankPlan(give, get) {
  const g = ui.game;
  const p = currentActor(g);
  const credits = [];
  let total = 0;
  for (const r of RES) {
    if (!give[r]) continue;
    const ratio = tradeRatio(g, p, r);
    if (give[r] % ratio !== 0) return { ok: false, why: `The bank takes ${r} ${ratio} at a time.` };
    credits.push({ res: r, n: give[r] / ratio });
    total += give[r] / ratio;
  }
  const wants = RES.filter((r) => get[r] > 0).map((r) => ({ res: r, n: get[r] }));
  const wanted = wants.reduce((s, w) => s + w.n, 0);
  if (total === 0 || wanted === 0) return { ok: false, why: '' };
  if (total !== wanted) return { ok: false, why: `What you give is worth ${total} card${total === 1 ? '' : 's'} at the bank, and you asked for ${wanted}.` };
  for (const w of wants) if (g.bank[w.res] < w.n) return { ok: false, why: `The bank has only ${g.bank[w.res]} ${w.res}.` };
  const actions = [];
  let i = 0;
  for (const c of credits) {
    let left = c.n;
    while (left > 0) {
      const times = Math.min(left, wants[i].n);
      actions.push({ type: 'bank', give: c.res, get: wants[i].res, times });
      left -= times;
      wants[i].n -= times;
      if (wants[i].n === 0) i++;
    }
  }
  return { ok: true, actions };
}

// ---------------------------------------------------------------- starting and leaving

function reset() {
  token++;
  ui.picks = [];
  ui.mode = null;
  ui.dialog = null;
  ui.peek = false;
  ui.tab = 'coach';
  ui.flash = { paying: new Set(), fresh: null, gain: null };
  ui.moves = 0;
  ui.advice = null;
  ui.last = [];
  ui.refused = { key: null, sigs: [] };
  ui.notices = [];
  ui.step = null;
  ui.feed = newFeed();
  ui.busy = false;
  ui.coach.unread = false;
  asked = { key: null, answers: {} };
}

export function startGame(config) {
  reset();
  const g = createGame(config);
  ui.game = g;
  ui.log = [];
  ui.overShown = false;
  ui.coach.messages = [];
  botCtx = newBotContext((g.seed ^ 0x9e3779b9) >>> 0);
  const first = g.players.find((P) => P.kind === 'human');
  ui.viewer = first ? first.id : 0;
  ui.screen = 'table';
  coachWelcome();
  line(['Setup: everyone places a village and a road, then a second pair in reverse order.'], { t: 'note' });
  settle();
  pump();
}

export function resumeGame() {
  const save = loadGame();
  if (!save) return false;
  reset();
  const g = save.game;
  ui.game = g;
  ui.log = Array.isArray(save.log) ? save.log : [];
  ui.feed = savedFeed(save.feed);
  ui.coach.messages = Array.isArray(save.coach) ? save.coach.filter(keepMessage) : [];
  ui.overShown = g.phase === 'over';
  const viewer = g.players[save.viewer] && g.players[save.viewer].kind === 'human' ? save.viewer : null;
  const first = g.players.find((P) => P.kind === 'human');
  ui.viewer = viewer !== null ? viewer : first ? first.id : 0;
  botCtx = newBotContext((g.seed ^ g.rng ^ 0x9e3779b9) >>> 0);
  ui.screen = 'table';
  if (!ui.coach.messages.length) coachWelcome();
  settle();
  pump();
  return true;
}

export function leaveGame() {
  const over = ui.game && ui.game.phase === 'over';
  reset();
  if (over) {
    clearSave();
    ui.game = null;
  }
  ui.screen = 'setup';
  ui.render();
}
