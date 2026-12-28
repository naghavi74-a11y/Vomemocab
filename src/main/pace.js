// v48: how fast THIS learner forgets.
//
// The memory model (fsrs.js) starts with the average of many people. Here every
// review of the learner is compared with what the model had expected: whoever
// remembers more than expected gets longer breaks between reviews, whoever
// forgets sooner gets shorter ones. The result is one number, the pace:
//   1 = as expected, 0.8 = memories last 80% as long, 1.2 = 20% longer.
//
// - It needs MIN_REVIEWS reviews before it moves at all.
// - It moves at most STEP a week, so that the review dates never jump.
// - It is worked out from the answer log alone, week by week, up to last Sunday:
//   every device of an account gets the same number.

const fsrs = require("./fsrs");

const MIN_REVIEWS = 40;
const STEP = 0.08;
const LOWEST = 0.6;
const HIGHEST = 1.6;
const HALF_WEEKS = 26; // a review counts half after half a year
const FADE = Math.pow(0.5, 1 / HALF_WEEKS);
const PATIENCE = 0.35; // how far from 1 the pace may be without strong proof (ln)

const GRID = Array.from({ length: 41 }, (_, i) => Math.exp(Math.log(0.45) + (i * Math.log(1.9 / 0.45)) / 40));
const PRIOR = GRID.map((k) => -Math.pow(Math.log(k), 2) / (2 * PATIENCE * PATIENCE));

// How likely the answer is right; a forgotten word can still be picked from a list by luck.
const chance = (r, luck = 0) => Math.min(0.985, Math.max(0.03, luck + (1 - luck) * r));

/** Monday-based number of the week a local day belongs to (day 4 of 1970 was a Monday). */
const weekOf = (dayNumber) => Math.floor((dayNumber + 3) / 7);

/** The pace that explains these reviews best. sums: how well each pace of the GRID does. */
function best(sums, weight) {
  if (weight < MIN_REVIEWS) return 1;
  let at = 0;
  const score = (i) => sums[i] + PRIOR[i];
  for (let i = 1; i < GRID.length; i++) if (score(i) > score(at)) at = i;
  return Math.min(HIGHEST, Math.max(LOWEST, GRID[at]));
}

/**
 * reviews: [{ day, elapsed, stability, right, luck }]: the day (local day number), the
 * days since the review before, the model's own stability then, the result, and
 * how often a forgotten word is still right in this kind of question.
 * since: the week from which the pace may move. week: the week of today.
 */
function pace(reviews, since, week) {
  const list = reviews.filter((r) => r.elapsed > 0 && weekOf(r.day) < week).sort((a, b) => a.day - b.day);
  const sums = GRID.map(() => 0);
  let weight = 0;
  let k = 1;
  let i = 0;
  if (!list.length || week <= since) return 1;
  for (let w = weekOf(list[0].day); w < week; w++) {
    for (let j = 0; j < GRID.length; j++) sums[j] *= FADE;
    weight *= FADE;
    for (; i < list.length && weekOf(list[i].day) === w; i++) {
      const r = list[i];
      weight++;
      for (let j = 0; j < GRID.length; j++) {
        const p = chance(fsrs.retrievability(r.elapsed, r.stability * GRID[j]), r.luck);
        sums[j] += Math.log(r.right ? p : 1 - p);
      }
    }
    if (w < since) continue; // (used from then on, but no jump on the first day)
    const to = best(sums, weight);
    k += Math.max(-STEP, Math.min(STEP, to - k));
  }
  return Math.round(k * 100) / 100;
}

module.exports = { pace, weekOf, MIN_REVIEWS, STEP, LOWEST, HIGHEST, _internal: { best, GRID } };
