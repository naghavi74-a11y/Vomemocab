// FSRS-5 (Free Spaced Repetition Scheduler) — the memory model behind the
// review schedule. Pure maths, no database. The weights are the published
// FSRS-5 defaults (the same as ts-fsrs 4.x; checked against it in tests).
// Ratings: 1 Again, 2 Hard, 3 Good, 4 Easy.
// https://github.com/open-spaced-repetition

const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const RETENTION = 0.9; // book the next review when predicted recall falls to 90%
const MAX_INTERVAL = 365; // days

const clampD = (d) => Math.min(10, Math.max(1, d));

/** Probability of recall t days after the last review, given stability s (days). */
function retrievability(t, s) {
  if (!s || s <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, t)) / s, DECAY);
}

function initStability(g) {
  return Math.max(W[g - 1], 0.1);
}

function initDifficulty(g) {
  return clampD(W[4] - Math.exp((g - 1) * W[5]) + 1);
}

function nextDifficulty(d, g) {
  const delta = -W[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9;
  return clampD(W[7] * initDifficulty(4) + (1 - W[7]) * damped);
}

function recallStability(d, s, r, g) {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  return s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy);
}

function forgetStability(d, s, r) {
  return W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
}

/** Days until predicted recall falls to the target retention. */
function intervalFor(s, retention = RETENTION) {
  const raw = (s / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
  return Math.min(MAX_INTERVAL, Math.max(1, Math.round(raw)));
}

/**
 * One review.
 * @param {null|{stability:number,difficulty:number}} card  null = first review
 * @param {number} elapsedDays whole days since the last review (ignored on the first)
 * @param {1|2|3|4} g rating
 */
function review(card, elapsedDays, g) {
  if (!card) {
    const s = initStability(g);
    return { stability: s, difficulty: initDifficulty(g), interval: intervalFor(s), retrievability: null };
  }
  const r = retrievability(elapsedDays, card.stability);
  const d = nextDifficulty(card.difficulty, g);
  const s =
    g === 1
      ? Math.min(forgetStability(card.difficulty, card.stability, r), card.stability)
      : recallStability(card.difficulty, card.stability, r, g);
  return { stability: s, difficulty: d, interval: intervalFor(s), retrievability: r };
}

module.exports = { W, RETENTION, MAX_INTERVAL, retrievability, intervalFor, review, initStability, initDifficulty };
