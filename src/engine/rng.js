// Small seeded random number generator (mulberry32).
// The seed lives on a plain object (`holder.rng`) so game state stays serialisable
// and a game can be replayed exactly from its seed.

export function rand(holder) {
  let t = (holder.rng = (holder.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const randInt = (holder, n) => Math.floor(rand(holder) * n);

export function shuffle(holder, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(holder, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const pick = (holder, arr) => arr[randInt(holder, arr.length)];

export const randomSeed = () => Math.floor(Math.random() * 4294967296) >>> 0;
