// Shared rules data for Sixfold.

export const RES = ['timber', 'clay', 'wool', 'grain', 'stone'];

// terrain -> resource it produces (null = produces nothing)
export const TERRAIN = {
  woodland: 'timber',
  claybank: 'clay',
  meadow: 'wool',
  farmland: 'grain',
  crag: 'stone',
  waste: null,
};

export const COST = {
  road: { timber: 1, clay: 1 },
  village: { timber: 1, clay: 1, wool: 1, grain: 1 },
  town: { grain: 2, stone: 3 },
  charter: { wool: 1, grain: 1, stone: 1 },
};

// pieces each player owns
export const PIECES = { road: 15, village: 5, town: 4 };

// number of dice combinations (out of 36) that roll each number
export const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

export const HAND_LIMIT = 7; // more than this when a 7 is rolled -> discard half
export const ROAD_AWARD_MIN = 5;
export const WATCH_AWARD_MIN = 3;

export const CHARTER_TYPES = ['watch', 'survey', 'windfall', 'corner', 'landmark'];

export const BOARDS = {
  standard: {
    rows: [3, 4, 5, 4, 3],
    terrain: { woodland: 4, meadow: 4, farmland: 4, claybank: 3, crag: 3, waste: 1 },
    numbers: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
    ports: ['any', 'any', 'any', 'any', 'timber', 'clay', 'wool', 'grain', 'stone'],
    bank: 19,
    deck: { watch: 14, landmark: 5, survey: 2, windfall: 2, corner: 2 },
  },
  large: {
    rows: [3, 4, 5, 6, 5, 4, 3],
    terrain: { woodland: 6, meadow: 6, farmland: 6, claybank: 5, crag: 5, waste: 2 },
    numbers: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12],
    ports: ['any', 'any', 'any', 'any', 'any', 'timber', 'clay', 'wool', 'wool', 'grain', 'stone'],
    bank: 24,
    deck: { watch: 20, landmark: 5, survey: 3, windfall: 3, corner: 3 },
  },
};

export const emptyHand = () => ({ timber: 0, clay: 0, wool: 0, grain: 0, stone: 0 });
export const handSize = (h) => h.timber + h.clay + h.wool + h.grain + h.stone;
