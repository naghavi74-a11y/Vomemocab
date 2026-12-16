// NOTE (Phase 1, Nov 2026): the live memory model is memory.js (FSRS, per skill).
// This file is now used only by the one-off chat-history import for its
// starting values; memory.migrate() rebuilds those words afterwards.

// Pure logic — no database or network access here, so it stays easy to test and reason about.

const REVIEW_LADDER_DAYS = [1, 3, 7, 14, 30, 60];
const GAIN_RECOGNITION = 5;
const GAIN_PRODUCTION = 10;
const LOSS_WRONG = 12;

const ERROR_FIELD = {
  meaning: "err_meaning",
  form: "err_form",
  collocation: "err_collocation",
  preposition: "err_preposition",
};

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function stateFromScoreAndFlags(score, timesTested, consecutiveMeaningErrors) {
  if (timesTested === 0) return "new";
  if (consecutiveMeaningErrors >= 2) return "misunderstood";
  if (score >= 90) return "mastered";
  if (score >= 75) return "learned";
  if (score >= 40) return "partially_learned";
  return "learning";
}

/**
 * Apply one question's result to a word row and return the fields to persist.
 * @param {object} word - current word row from the database
 * @param {{verdict?: 'correct'|'partial'|'incorrect', correct?: boolean, difficulty: 'recognition'|'production', errorType?: 'meaning'|'form'|'collocation'|'preposition'|null}} result
 *
 * Verdicts: 'correct' = full gain; 'partial' (right core idea, flawed
 * execution) = half gain but the flaw is recorded and targeted later;
 * 'incorrect' = full loss. Legacy callers passing a boolean `correct` still work.
 */
function applyResult(word, result) {
  const { difficulty, errorType } = result;
  const verdict = result.verdict || (result.correct ? "correct" : "incorrect");
  const nowDate = new Date().toISOString();

  let score = word.mastery_score;
  let consecutiveMeaningErrors = word.consecutive_meaning_errors;
  let reviewStep = word.review_step;
  const errIncrements = {};
  const gain = difficulty === "production" ? GAIN_PRODUCTION : GAIN_RECOGNITION;

  if (verdict === "correct") {
    score = clamp(score + gain, 0, 100);
    consecutiveMeaningErrors = 0;
    reviewStep = clamp(reviewStep + 1, 0, REVIEW_LADDER_DAYS.length - 1);
  } else if (verdict === "partial") {
    // Half credit: some progress, but the flaw is logged so future exams
    // target it. Review interval neither advances nor resets.
    score = clamp(score + Math.floor(gain / 2), 0, 100);
    if (errorType && ERROR_FIELD[errorType]) {
      errIncrements[ERROR_FIELD[errorType]] = word[ERROR_FIELD[errorType]] + 1;
    }
  } else {
    score = clamp(score - LOSS_WRONG, 0, 100);
    reviewStep = clamp(reviewStep - 2, 0, REVIEW_LADDER_DAYS.length - 1);
    if (errorType && ERROR_FIELD[errorType]) {
      errIncrements[ERROR_FIELD[errorType]] = word[ERROR_FIELD[errorType]] + 1;
    }
    consecutiveMeaningErrors = errorType === "meaning" ? consecutiveMeaningErrors + 1 : 0;
  }

  const timesTested = word.times_tested + 1;
  const timesCorrect = word.times_correct + (verdict === "correct" ? 1 : 0);
  const state = stateFromScoreAndFlags(score, timesTested, consecutiveMeaningErrors);
  const nextReviewDate = addDays(nowDate, REVIEW_LADDER_DAYS[reviewStep]);

  return {
    mastery_score: score,
    times_tested: timesTested,
    times_correct: timesCorrect,
    consecutive_meaning_errors: consecutiveMeaningErrors,
    review_step: reviewStep,
    next_review_date: nextReviewDate,
    last_reviewed: nowDate,
    state,
    ...errIncrements,
  };
}

module.exports = { applyResult, stateFromScoreAndFlags, REVIEW_LADDER_DAYS };
