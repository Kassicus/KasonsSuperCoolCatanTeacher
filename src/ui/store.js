// Shared interface state, plus saving and loading from the browser.

const SAVE_KEY = 'sixfold.save.v1';
const SETTINGS_KEY = 'sixfold.settings.v1';
const SETUP_KEY = 'sixfold.setup.v1';

const DEFAULT_SETTINGS = {
  speed: 'normal', // how fast bots move: step (wait for Next after every bot turn) | slow | normal | fast
  review: true, // comment on the player's own moves
  values: true, // show pip totals on spots while choosing where to build
  alerts: 'all', // stop the game when a bot's move affects a person: all | losses | off
};

function read(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or unavailable: the game still works, it just won't resume
  }
}

export const ui = {
  screen: 'setup',
  game: null,
  viewer: 0, // the human seat whose hand is on screen
  mode: null, // 'road' | 'village' | 'town' while choosing where to build
  dialog: null,
  log: [],
  picks: [], // coach markers on the board
  peek: false, // show pip totals on every open spot
  tab: 'coach',
  flash: { paying: new Set(), fresh: null, gain: null },
  busy: false, // bots are moving
  toast: null,
  moves: 0, // counts every action taken, so advice can tell when it has gone stale
  advice: null, // { action, at } - the advisor's last suggestion
  last: [], // what the most recent action did, as HTML lines
  refused: { key: null, sigs: [] }, // swaps the table turned down this turn
  notices: [], // things that happened to a person's seat and have not been shown yet
  feed: { sections: [], key: null, owner: null, after: false, fresh: false }, // the play-by-play since the person's last turn (see flow.js)
  step: null, // set while the table waits for Next: { title, done, lines, nextLabel, go }
  overShown: false,
  coach: { messages: [], unread: false },
  settings: { ...DEFAULT_SETTINGS, ...(read(SETTINGS_KEY) || {}) },
  setup: read(SETUP_KEY),
  render: () => {},
};

export function saveSettings() {
  write(SETTINGS_KEY, ui.settings);
}

export function saveSetup() {
  write(SETUP_KEY, ui.setup);
}

export function saveGame() {
  if (!ui.game) return;
  write(SAVE_KEY, {
    game: ui.game,
    log: ui.log.slice(-250),
    feed: { sections: ui.feed.sections, key: ui.feed.key, owner: ui.feed.owner, after: ui.feed.after },
    viewer: ui.viewer,
    coach: ui.coach.messages.slice(-40),
  });
}

export function loadGame() {
  const save = read(SAVE_KEY);
  if (!save || !save.game || save.game.v !== 1) return null;
  return save;
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // nothing to clear
  }
}

// Milliseconds a bot takes over a move. In step mode the person sets the pace
// between turns, so the moves inside a turn only need to be easy to follow.
export const SPEEDS = { step: 900, slow: 1200, normal: 700, fast: 260 };
