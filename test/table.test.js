// The table's flow: nothing a bot does to a person's seat goes by unseen, a
// person can always answer a bot's offer with a counter-offer, the play-by-play
// lists every move since their last turn, and in step mode the bots never play
// past one turn without a click.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { RES, emptyHand, handSize } from '../src/engine/constants.js';
import { currentActor, stageOf } from '../src/engine/game.js';
import { judgeOffer, suggestCounter } from '../src/ai/evaluate.js';
import { advise } from '../src/coach/advisor.js';
import { ui, SPEEDS } from '../src/ui/store.js';
import { act, startGame, sendCounter, feedTitle } from '../src/ui/flow.js';
import { setPlan, showBestMove, coachListHtml, coachFootHtml } from '../src/ui/coachpanel.js';

SPEEDS.test = 1; // bots move at once
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function table(seed, kinds, settings = {}) {
  ui.settings = { speed: 'test', review: false, values: true, alerts: 'all', ...settings };
  ui.render = () => {};
  startGame({
    seed,
    target: 10,
    players: kinds.map((k, i) => (k === 'human' ? { name: 'You', kind: 'human', color: 'blue' } : { name: `Bot${i}`, kind: 'bot', level: k, color: 'red' })),
  });
  return ui.game;
}

// Wait until the table needs the person: a dialog is up, it is their move, the
// game is waiting for them to step on, or it ended.
async function idle() {
  for (let i = 0; i < 4000; i++) {
    const g = ui.game;
    if (ui.dialog || ui.step || g.phase === 'over') return;
    if (!ui.busy && g.players[currentActor(g)].kind === 'human') return;
    await sleep(2);
  }
  throw new Error('the table never came back to the player');
}

const holds = (hand, cards) => RES.every((r) => (cards[r] || 0) <= hand[r]);

// An agreed swap is applied as soon as the dialog closes, before any bot moves again.
async function swapped(hand, before) {
  for (let i = 0; i < 50 && RES.every((r) => hand[r] === before[r]); i++) await Promise.resolve();
}

test('a person sees every change to their hand, and can counter any offer', async () => {
  const me = 3; // last to place, like a new player's first game
  const g = table(20261, ['medium', 'easy', 'hard', 'human']);
  const P = g.players[me];
  let seen = { ...P.hand }; // the hand as the person last saw it
  const titles = [];
  let unaffordable = 0;
  let countered = 0;
  let deals = 0;

  for (let step = 0; step < 6000 && g.phase !== 'over'; step++) {
    await idle();
    if (g.phase === 'over') break;
    const d = ui.dialog;

    if (d && d.type === 'notice') {
      assert.ok(d.items.length > 0);
      for (const item of d.items) assert.ok(!/undefined|NaN|\[object/.test(item.html), `bad notice: ${item.html}`);
      titles.push(d.title);
      seen = { ...P.hand };
      d.done();
      continue;
    }

    if (d && d.type === 'offer') {
      assert.equal(d.to, me);
      assert.deepEqual(P.hand, seen, 'the hand changed without a notice before this offer');
      const can = holds(P.hand, d.get);
      if (!can) unaffordable++;
      const idea = suggestCounter(g, me, { give: d.give, get: d.get });
      if (idea) {
        countered++;
        d.counter = { give: { ...emptyHand(), ...idea.give }, get: { ...emptyHand(), ...idea.get } };
        assert.ok(holds(P.hand, d.counter.give), 'the coach suggested paying with cards the player lacks');
        const before = { ...P.hand };
        const ans = sendCounter(d);
        if (ans.accept) {
          deals++;
          await swapped(P.hand, before);
          for (const r of RES) assert.equal(P.hand[r], before[r] - d.counter.give[r] + d.counter.get[r], `counter trade moved the wrong ${r}`);
        } else {
          assert.equal(ui.dialog, d, 'a refused counter leaves the offer open');
          assert.ok(d.reply && d.reply.reason);
          d.answer(false);
        }
      } else if (can && judgeOffer(g, me, { from: d.from, give: d.give, get: d.get }).accept) {
        const before = { ...P.hand };
        d.answer(true);
        await swapped(P.hand, before);
        for (const r of RES) assert.equal(P.hand[r], before[r] - d.get[r] + d.give[r], `accepted trade moved the wrong ${r}`);
      } else {
        d.answer(false);
      }
      seen = { ...P.hand };
      continue;
    }

    // the person's own move, chosen by the advisor
    assert.equal(currentActor(g), me);
    if (!d) assert.deepEqual(P.hand, seen, `turn ${g.turn ? g.turn.n : 'setup'}: the hand changed without a notice`);
    const a = advise(g, me);
    let action = a.action;
    if (!action || action.type === 'offer') action = g.turn && g.turn.stage === 'main' ? { type: 'end' } : action;
    assert.ok(action, 'the advisor had no move');
    assert.ok(act(action), `the move was refused: ${JSON.stringify(action)}`);
    // a notice raised by the player's own move (their starting cards) is already on screen
    if (!(ui.dialog && ui.dialog.type === 'notice')) seen = { ...P.hand };
  }

  assert.equal(g.phase, 'over', 'the game did not finish');
  assert.equal(titles[0], 'Starting cards');
  assert.ok(titles.some((t) => /rolled/.test(t)), 'no notice for cards collected on a bot\'s roll');
  assert.ok(titles.some((t) => /raiders/.test(t)), 'no notice for the raiders');
  assert.ok(unaffordable > 0, 'the player was never shown an offer they could not afford');
  assert.ok(countered > 0, 'the player never had a counter to make');
  assert.ok(deals > 0, 'no bot ever agreed to a counter-offer');
});

test('with notices switched off the game does not stop', async () => {
  const g = table(7, ['easy', 'human']);
  ui.settings.alerts = 'off';
  for (let step = 0; step < 400 && g.phase === 'setup'; step++) {
    await idle();
    assert.equal(ui.dialog, null);
    act(advise(g, 1).action);
  }
  assert.equal(g.phase, 'play');
  assert.ok(handSize(g.players[1].hand) > 0);
});

// ---------------------------------------------------------------- step mode

// Counts turns: one for each placement during setup, then one for each turn.
const clock = (g) => (g.phase === 'setup' ? g.setup.index : g.players.length * 2 + g.turn.n - 1);

// Play `me` with the advisor in step mode, clicking Next at every stop, and
// check that the bots never get through more than one turn between stops.
async function stepThrough(g, me, { turns = Infinity } = {}) {
  const stops = [];
  // where the table was when the person last touched it
  let at = clock(g);
  let mark = ui.log.length;
  let inSetup = true;
  const touched = () => {
    at = clock(g);
    mark = ui.log.length;
    inSetup = g.phase === 'setup';
  };
  // How many turns have had something written to the log since then. The log
  // starts each turn of play with a header entry.
  const turnsSince = () => {
    let n = 0;
    let any = false;
    for (const e of ui.log.slice(mark)) {
      if (e.turn === undefined) any = true;
      else {
        if (any) n++;
        any = false;
      }
    }
    return n + (any ? 1 : 0);
  };
  for (let i = 0; i < 8000 && g.phase !== 'over' && clock(g) < turns; i++) {
    await idle();
    if (g.phase === 'over') break;
    if (inSetup) assert.ok(clock(g) - at <= 1, `the bots made ${clock(g) - at} placements without stopping`);
    assert.ok(turnsSince() <= 1, `the bots played ${turnsSince()} turns without stopping (turn ${g.turn ? g.turn.n : 'setup'})`);

    if (ui.step) {
      const s = ui.step;
      assert.ok(s.lines.length > 0, 'a stop with nothing to report');
      assert.equal(s.lines, ui.feed.sections[ui.feed.sections.length - 1].lines, 'the stop reports the last turn in the play-by-play');
      for (const l of s.lines) assert.ok(typeof l.html === 'string' && !/undefined|NaN|\[object/.test(l.html), `bad recap line: ${l.html}`);
      assert.ok(s.title && !/undefined/.test(s.title));
      assert.match(s.nextLabel, /^Next: /);
      stops.push({ title: s.title, next: s.nextLabel, lines: s.lines.length, turn: clock(g) });

      // nothing moves while the table waits, and the person cannot play past the stop
      const frozen = JSON.stringify([g.players.map((P) => [P.hand, P.roads, P.villages, P.towns]), clock(g)]);
      const mine = currentActor(g) === me ? advise(g, me).action : null;
      if (mine) assert.equal(act(mine), false, 'a move went through while the table was waiting for Next');
      await sleep(8);
      assert.equal(JSON.stringify([g.players.map((P) => [P.hand, P.roads, P.villages, P.towns]), clock(g)]), frozen, 'the game moved while waiting for Next');
      assert.equal(ui.step, s);

      s.go();
      assert.equal(ui.step, null);
      touched();
      continue;
    }

    const d = ui.dialog;
    if (d && d.type === 'notice') {
      d.done();
      continue;
    }
    if (d && d.type === 'offer') {
      d.answer(false);
      continue;
    }
    assert.equal(currentActor(g), me);
    let action = advise(g, me).action;
    if (!action || action.type === 'offer') action = g.turn && g.turn.stage === 'main' ? { type: 'end' } : action;
    assert.ok(act(action), `the move was refused: ${JSON.stringify(action)}`);
    touched();
  }
  return stops;
}

test('in step mode the game stops after every bot turn until the person clicks Next', async () => {
  SPEEDS.step = 1;
  const g = table(31, ['human', 'medium', 'easy'], { speed: 'step', alerts: 'off' });
  const stops = await stepThrough(g, 0);
  assert.equal(g.phase, 'over', 'the game did not finish');
  assert.equal(ui.step, null);

  // setup goes You, Bot1, Bot2, Bot2, Bot1, You: four bot placements, four stops
  assert.deepEqual(
    stops.slice(0, 4).map((s) => s.title),
    ["Bot1's first village", "Bot2's first village", "Bot2's second village", "Bot1's second village"]
  );
  assert.ok(stops.slice(4).every((s) => /^Bot\d's turn$/.test(s.title)), 'after setup every stop is a bot\'s turn');
  assert.deepEqual(
    stops.slice(0, 4).map((s) => s.next),
    ["Next: Bot2's turn", "Next: Bot2's turn", "Next: Bot1's turn", 'Next: your turn']
  );
  // a village and a road, and with the second village the cards it starts with
  assert.deepEqual(stops.slice(0, 4).map((s) => s.lines), [2, 2, 3, 3]);
  // two bots take a turn between each of the person's turns
  const turnsPlayed = g.turn.n;
  assert.ok(stops.length >= 4 + Math.floor((turnsPlayed * 2) / 3) - 2, `only ${stops.length} stops in ${turnsPlayed} turns`);
});

test('step mode also holds through the extra build phase of a five-player game', async () => {
  SPEEDS.step = 1;
  const g = table(32, ['medium', 'human', 'easy', 'medium', 'easy'], { speed: 'step', alerts: 'off' });
  const stops = await stepThrough(g, 1, { turns: 10 + 40 });
  assert.ok(g.extraBuild);
  assert.ok(stops.length > 25, `only ${stops.length} stops`);
  // bots that build in the extra phase after the person's own turn get a stop of their own
  const after = stops.filter((s) => s.title === 'After your turn');
  assert.ok(after.length > 0, 'no stop for bots building after the person\'s turn');
  assert.ok(stops.every((s) => s.title === 'After your turn' || /^Bot\d's (turn|first village|second village)$/.test(s.title)), 'a stop with an unexpected title');
});

test('outside step mode the game never waits for Next', async () => {
  const g = table(33, ['human', 'easy'], { alerts: 'off' });
  for (let step = 0; step < 60 && g.phase !== 'over'; step++) {
    await idle();
    assert.ok(!ui.step);
    const d = ui.dialog;
    if (d && d.type === 'offer') d.answer(false);
    else if (d && d.type === 'notice') d.done();
    else {
      const a = advise(g, 0).action;
      assert.ok(act(!a || a.type === 'offer' ? { type: 'end' } : a));
    }
  }
});

// ---------------------------------------------------------------- the player's plan

test('a person can set a plan for their own seat, and the coach confirms it', async () => {
  const g = table(34, ['human', 'easy'], { alerts: 'off' });
  await idle();
  const before = ui.coach.messages.length;

  assert.equal(setPlan('towns', 0), true);
  assert.equal(g.players[0].plan, 'towns');
  const msg = ui.coach.messages[ui.coach.messages.length - 1];
  assert.equal(ui.coach.messages.length, before + 1);
  assert.equal(msg.tag, 'Plan');
  assert.match(msg.lines.join(' '), /town/i);
  assert.equal(ui.advice, null, 'advice given under the old plan is dropped');

  assert.equal(setPlan('towns', 0), true);
  assert.equal(ui.coach.messages.length, before + 1, 'choosing the same plan again says nothing new');

  assert.equal(setPlan('roads', 1), false, 'a bot seat takes no plan');
  assert.ok(!g.players[1].plan);
  assert.equal(setPlan('nonsense', 0), false);
  assert.equal(g.players[0].plan, 'towns');

  assert.equal(setPlan('auto', 0), true);
  assert.equal(g.players[0].plan, null);
});

// ---------------------------------------------------------------- the play-by-play

test('the play-by-play lists every move since the person last finished a turn, a section for each turn', async () => {
  const g = table(35, ['human', 'medium', 'easy'], { alerts: 'off' });
  let mark = null; // where the log stood when the person last finished a turn
  let checked = 0;
  let most = 0;
  for (let step = 0; step < 600 && g.phase !== 'over'; step++) {
    await idle();
    if (g.phase === 'over') break;
    const sections = ui.feed.sections;
    if (mark !== null) {
      const logged = ui.log.slice(mark).filter((e) => e.html).map((e) => e.html);
      const listed = sections.flatMap((s) => s.lines.map((l) => l.html));
      assert.deepEqual(listed, logged, 'the play-by-play and the log disagree about what has happened since the last turn');
      const titles = sections.map((s) => feedTitle(g, s));
      for (const [i, s] of sections.entries()) {
        assert.ok(s.lines.length > 0, 'an empty section');
        assert.match(titles[i], g.phase === 'setup' ? /^(Your|Bot\d's) (first|second) village$/ : /^(Your|Bot\d's) (turn|second village)$/);
        if (i) assert.notEqual(s.key, sections[i - 1].key, 'one turn split over two sections');
      }
      // (the person moves first, so nothing comes before their turn 1)
      if (g.phase === 'play' && g.turn.n > 1 && g.turn.player === 0 && g.turn.stage === 'preroll') {
        assert.deepEqual(titles, ["Bot1's turn", "Bot2's turn"], 'at the start of a turn, each bot\'s turn since the last one is listed in order');
      }
      checked++;
      if (g.phase === 'play') most = Math.max(most, sections.length); // setup has four bot placements in a row
    }
    const d = ui.dialog;
    if (d && d.type === 'offer') {
      d.answer(false);
      continue;
    }
    const a = advise(g, 0).action;
    const action = !a || a.type === 'offer' ? { type: 'end' } : a;
    const finishing = action.type === 'end' || stageOf(g) === 'setup-road';
    assert.ok(act(action), `the move was refused: ${JSON.stringify(action)}`);
    if (finishing) mark = ui.log.length;
  }
  assert.ok(checked > 40, `only ${checked} positions checked`);
  assert.equal(most, 3, 'two bot turns and the person\'s own');
});

// ---------------------------------------------------------------- the coach's corner

test('"Play it for me" sits in the coach\'s newest recommendation, and only while it still applies', async () => {
  const g = table(36, ['human', 'easy'], { alerts: 'off' });
  await idle();
  const buttons = () => coachListHtml().split('data-act="do-advice"').length - 1;
  assert.equal(buttons(), 0);
  showBestMove();
  assert.equal(buttons(), 1);
  showBestMove();
  assert.equal(buttons(), 1, 'an older recommendation keeps no button');
  const html = coachListHtml();
  assert.ok(html.lastIndexOf('data-act="do-advice"') > html.lastIndexOf('class="lead"'), 'the button belongs to the newest message');
  assert.ok(act(advise(g, 0).action));
  assert.equal(buttons(), 0, 'the position has moved on');
});

test('the plan picker under the coach shows the plan in force', async () => {
  const g = table(37, ['human', 'easy'], { alerts: 'off' });
  await idle();
  assert.match(coachFootHtml(), /<option value="auto" selected>/);
  setPlan('towns', 0);
  const foot = coachFootHtml();
  assert.match(foot, /<option value="towns" selected>/);
  assert.equal(foot.split(' selected>').length - 1, 1);
  for (const plan of ['auto', 'roads', 'towns', 'villages', 'charters']) assert.ok(foot.includes(`<option value="${plan}"`), plan);
  assert.equal(g.players[0].plan, 'towns');
});
