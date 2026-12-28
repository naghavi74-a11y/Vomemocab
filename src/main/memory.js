// Memory model — replaces the fixed 1-3-7-14-30-60-day ladder (Phase 1 of the
// learning-science audit).
//
// Principles:
//  - Each word has separate SKILLS, each with its own FSRS memory state and
//    its own review date: meaning (recognise the meaning), recall (produce the
//    word from its meaning), use (collocations, prepositions, grammar),
//    spelling and listening. A skill that was never tested is "not measured".
//  - One review per skill per day: all answers for the same word and skill on
//    the same calendar day count as ONE review, and the WORST result counts.
//    Several correct items in one exam can no longer push a word weeks ahead.
//  - The whole state is REPLAYED from the answer log (word_events), so a
//    reported question (voided) or a same-day retake is handled exactly, and
//    the cached tables can always be rebuilt.
//  - The word's score falls with time since the last review (predicted recall
//    × how durable the memory is), so the Words screen shows real retention.
//  - "Mastered" = recall AND use both strong, each having survived a gap of at
//    least 30 days.
//  - v37: the daily practice follows ONE schedule per word (wordPlan), built from
//    all its answers whatever the skill. Before, a word was due when ANY skill
//    was, but was then asked another skill, so it stayed due and came back
//    every day. The skills still decide WHICH question a due word gets.
//  - v48: every answer counts, wherever it was given, and the breaks follow the
//    learner's own pace (pace.js): how long memories last for this person.

const fsrs = require("./fsrs");
const pacer = require("./pace");
const db = require("./db");

const SKILLS = ["meaning", "recall", "use", "spelling", "listening"];
const SKILL_LABEL = { meaning: "Meaning", recall: "Recall", use: "Use", spelling: "Spelling", listening: "Listening" };
const WEIGHT = { meaning: 1, recall: 2, use: 2, spelling: 1, listening: 1 };
const STRONG = 75; // skill strength needed for "learned" / "mastered"
const MASTERED_GAP_DAYS = 30;
const DURABLE_DAYS = 60; // stability at which a memory counts as fully durable
const RATING = { incorrect: 1, partial: 2, correct: 3 };
const DAY_MS = 86400000;

// ------------------------------------------------------------ dates (local)

function pad(n) {
  return String(n).padStart(2, "0");
}
function dayKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function dayNumber(date) {
  const d = new Date(date);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}
// Local midnight of the day `days` after `date` — a review is due from the
// start of that day.
function dueDate(date, days) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

// ------------------------------------------------------------ item → skill

/** Which skill an exam item practises. */
function skillForQuestion(q) {
  if (!q) return "use";
  if (q.section === "definitions") return q.options && q.options.length ? "meaning" : "recall";
  if (q.section === "mcq") return q.focus === "meaning" ? "meaning" : "use";
  if (q.section === "error_correction" || q.section === "writing") return "use";
  if (q.skill && SKILLS.includes(q.skill)) return q.skill;
  // Legacy flat-format exams.
  if (q.type === "definition") return "recall";
  if (["collocation", "preposition", "form", "grammar", "production"].includes(q.type)) return "use";
  if (q.options && q.options.length) return "meaning";
  return "use";
}

/** Skill of a logged answer (old rows have no skill column yet). */
function skillForEvent(e) {
  if (e.skill && SKILLS.includes(e.skill)) return e.skill;
  const qt = String(e.question_type || "");
  if (qt.startsWith("definitions") || qt === "definition") return e.difficulty === "production" ? "recall" : "meaning";
  if (qt === "mcq:meaning") return "meaning";
  if (qt.startsWith("mcq")) return "use";
  if (qt === "claude-chat") return e.error_type === "meaning" ? "meaning" : "use";
  if (["meaning", "multiple_choice", "matching", "meaning_choice"].includes(qt)) return "meaning";
  return e.difficulty === "recognition" ? "meaning" : "use";
}

function ratingForVerdict(verdict) {
  return RATING[verdict] || 1;
}

function ratingForEvent(e) {
  const r = Number(e.rating);
  if (r >= 1 && r <= 4) return r;
  return e.correct ? 3 : 1;
}

// ------------------------------------------------------------ replay

/**
 * Rebuild a word's skill states from its answer log. k: the learner's pace.
 * @returns {Array<{skill,stability,difficulty,reps,lapses,last_review,due,max_gap_success}>}
 */
function replay(word, events, k = pace()) {
  const state = {};
  let prior = null;
  try {
    prior = word.prior_json ? JSON.parse(word.prior_json) : null;
  } catch (e) {
    prior = null;
  }
  if (prior && Array.isArray(prior.skills)) {
    for (const sk of prior.skills) {
      state[sk] = {
        card: { stability: prior.stability, difficulty: prior.difficulty },
        reps: prior.reps || 1,
        lapses: 0,
        last: prior.date,
        maxGap: 0,
      };
    }
  }

  // Group by skill and calendar day; the worst rating of the day counts.
  const days = {}; // skill -> Map(dayKey -> {time, rating})
  for (const e of events) {
    if (e.voided) continue;
    const sk = skillForEvent(e);
    const k = dayKey(e.created_at);
    const m = (days[sk] = days[sk] || new Map());
    const r = ratingForEvent(e);
    const cur = m.get(k);
    if (!cur) m.set(k, { time: e.created_at, rating: r });
    else cur.rating = Math.min(cur.rating, r);
  }

  for (const sk of Object.keys(days)) {
    const st = (state[sk] = state[sk] || { card: null, reps: 0, lapses: 0, last: null, maxGap: 0 });
    const ordered = Array.from(days[sk].values()).sort((a, b) => String(a.time).localeCompare(String(b.time)));
    for (const d of ordered) {
      const elapsed = st.last ? Math.max(0, dayNumber(d.time) - dayNumber(st.last)) : 0;
      if (st.card && elapsed === 0 && d.rating > 1) continue; // same day as the estimated start
      const res = fsrs.review(st.card, elapsed, d.rating);
      if (st.card && d.rating > 1) st.maxGap = Math.max(st.maxGap, elapsed);
      if (st.card && d.rating === 1) st.lapses++;
      st.card = { stability: res.stability, difficulty: res.difficulty };
      st.reps++;
      st.last = d.time;
    }
  }

  return Object.entries(state)
    .filter(([, st]) => st.card)
    .map(([skill, st]) => ({
      skill,
      stability: st.card.stability * k,
      difficulty: st.card.difficulty,
      reps: st.reps,
      lapses: st.lapses,
      last_review: new Date(st.last).toISOString(),
      due: dueDate(st.last, fsrs.intervalFor(st.card.stability * k)),
      max_gap_success: st.maxGap,
    }));
}

// ------------------------------------------------------------ one schedule per word (v37)

// A right answer picked from a list is weaker evidence than a typed one.
const PICKED = new Set(["today:choose_meaning", "today:choose_word", "today:listen_meaning"]);
const LUCK = 0.2; // how often a word that is forgotten is still picked right
const isPick = (type) => PICKED.has(type) || /^(today:(send|spot)|definitions|mcq)/.test(type || "");

/**
 * When a word comes back in the daily practice. All answers of one day count as
 * one review, with the worst result. A word met for the first time always comes
 * back the next day.
 * k: the learner's pace. onReview gets every review with what the model expected.
 * @returns {{plan_due:string|null, plan_stability:number|null, plan_last:string|null}}
 */
function wordPlan(word, events, k = pace(), onReview = null) {
  let card = null;
  let last = null;
  let interval = 0;
  try {
    const prior = word.prior_json ? JSON.parse(word.prior_json) : null;
    if (prior && prior.stability) {
      card = { stability: prior.stability, difficulty: prior.difficulty };
      last = prior.date;
      interval = fsrs.intervalFor(prior.stability * k);
    }
  } catch (e) {
    card = null;
  }
  const days = new Map();
  for (const e of events) {
    if (e.voided || skillForEvent(e) === "spelling") continue; // spelling is measured next to another answer
    let r = ratingForEvent(e);
    if (r > 2 && PICKED.has(e.question_type)) r = 2;
    const k = dayKey(e.created_at);
    const cur = days.get(k);
    if (!cur) days.set(k, { time: e.created_at, rating: r, luck: isPick(e.question_type) ? LUCK : 0 });
    else {
      cur.rating = Math.min(cur.rating, r);
      if (!isPick(e.question_type)) cur.luck = 0;
    }
  }
  const ordered = Array.from(days.values()).sort((a, b) => String(a.time).localeCompare(String(b.time)));
  for (const d of ordered) {
    const first = !card;
    const elapsed = last ? Math.max(0, dayNumber(d.time) - dayNumber(last)) : 0;
    if (card && onReview) onReview({ day: dayNumber(d.time), elapsed, stability: card.stability, right: d.rating > 1, luck: d.luck });
    const res = fsrs.review(card, elapsed, d.rating);
    card = { stability: res.stability, difficulty: res.difficulty };
    interval = first ? 1 : fsrs.intervalFor(res.stability * k);
    last = d.time;
  }
  if (!card) return { plan_due: null, plan_stability: null, plan_last: null };
  return { plan_due: dueDate(last, interval), plan_stability: card.stability * k, plan_last: new Date(last).toISOString() };
}

// ------------------------------------------------------------ the learner's own pace (v48)

let known = null; // { of: the open database, k }
const readJson = (key) => {
  try {
    return JSON.parse(db.getSetting(key) || "null");
  } catch (e) {
    return null;
  }
};
/** 1 = memories last as long as the model expects; see pace.js. */
function pace() {
  if (!known || known.of !== db.handle()) {
    const p = readJson("memory_pace");
    known = { of: db.handle(), k: p && p.k > 0 ? p.k : 1 };
  }
  return known.k;
}

/**
 * Works the pace out again: once a week, and (again) when answers of another
 * device came in. When it has changed, every word gets its new date.
 */
function syncPace(again = false) {
  const week = pacer.weekOf(dayNumber(Date.now()));
  const was = readJson("memory_pace");
  if (!again && was && was.week === week) return false;
  let since = readJson("pace_since");
  if (!since) db.setSetting("pace_since", JSON.stringify((since = dayKey(Date.now()))));
  const words = db.getAllWords();
  const byWord = db.getEventsByWord();
  const reviews = [];
  for (const w of words) wordPlan(w, byWord.get(w.id) || [], 1, (r) => reviews.push(r));
  const k = pacer.pace(reviews, pacer.weekOf(dayNumber(`${since}T12:00:00`)), week);
  db.setSetting("memory_pace", JSON.stringify({ k, week, reviews: reviews.length }));
  known = { of: db.handle(), k };
  if (was && was.k === k) return false;
  const h = db.handle();
  h.exec("BEGIN");
  try {
    for (const w of words) recomputeWord(w.id, byWord.get(w.id) || []);
    h.exec("COMMIT");
  } catch (err) {
    h.exec("ROLLBACK");
    throw err;
  }
  return true;
}

/** 0–1: how likely the word is remembered now, from its own schedule. */
function planRecall(word, now = Date.now()) {
  if (!word.plan_last || !word.plan_stability) return 0;
  return fsrs.retrievability((now - new Date(word.plan_last).getTime()) / DAY_MS, word.plan_stability);
}

// ------------------------------------------------------------ status

/** 0–100: predicted recall now × how durable the memory is. Falls with time. */
function skillStrength(row, now = Date.now()) {
  const t = (now - new Date(row.last_review).getTime()) / DAY_MS;
  const r = fsrs.retrievability(t, row.stability);
  const durable = Math.min(1, Math.log(1 + row.stability) / Math.log(1 + DURABLE_DAYS));
  return Math.max(0, Math.min(100, Math.round(100 * r * durable)));
}

function isMastered(rows, now = Date.now()) {
  const by = Object.fromEntries(rows.map((r) => [r.skill, r]));
  return ["recall", "use"].every(
    (sk) => by[sk] && skillStrength(by[sk], now) >= STRONG && (by[sk].max_gap_success || 0) >= MASTERED_GAP_DAYS
  );
}

/**
 * v13 "Depth": how firmly a word is remembered, for the sea picture.
 * 0 surface (never practised) · 1 shallows (recall lasts under a week) ·
 * 2 mid-water (weeks) · 3 deep (a month or more) · 4 bedrock (mastered).
 */
function depthOf(rows, now = Date.now()) {
  if (!rows || !rows.length) return 0;
  if (isMastered(rows, now)) return 4;
  const by = Object.fromEntries(rows.map((r) => [r.skill, r]));
  const r = by.recall || by.use || by.meaning || rows[0];
  const st = Number(r.stability) || 0;
  return st < 7 ? 1 : st < 30 ? 2 : 3;
}

/** Number of words at each depth: [surface, shallows, mid, deep, bedrock]. */
function depthCounts(now = Date.now()) {
  const sk = skillsByWord();
  const out = [0, 0, 0, 0, 0];
  for (const w of db.getAllWords()) out[depthOf(sk[w.id] || [], now)]++;
  return out;
}

/** Score, state and next review of a word from its cached skill rows. */
function wordStatus(word, rows, now = Date.now()) {
  if (!rows.length) {
    if (!word.times_tested) return { mastery_score: 0, state: "new", next_review_date: null };
    return {
      mastery_score: 0,
      state: (word.consecutive_meaning_errors || 0) >= 2 ? "misunderstood" : "learning",
      next_review_date: word.next_review_date || null,
    };
  }
  let sum = 0;
  let wsum = 0;
  for (const r of rows) {
    sum += WEIGHT[r.skill] * skillStrength(r, now);
    wsum += WEIGHT[r.skill];
  }
  let score = Math.round(sum / wsum);
  // Recognising a meaning is not knowing a word: until recall or use has been
  // tested, the score stays below "learned".
  const productive = rows.some((r) => r.skill === "recall" || r.skill === "use");
  if (!productive) score = Math.min(score, STRONG - 1);
  let state;
  if ((word.consecutive_meaning_errors || 0) >= 2) state = "misunderstood";
  else if (isMastered(rows, now)) state = "mastered";
  else if (score >= STRONG) state = "learned";
  else if (score >= 40) state = "partially_learned";
  else state = "learning";
  const due = word.plan_due || rows.map((r) => r.due).filter(Boolean).sort()[0] || null;
  return { mastery_score: score, state, next_review_date: due };
}

/** Per-skill summary for the screens and the AI profile. */
function describeSkills(rows, now = Date.now()) {
  const by = Object.fromEntries(rows.map((r) => [r.skill, r]));
  return SKILLS.map((sk) => {
    const r = by[sk];
    if (!r) return { skill: sk, label: SKILL_LABEL[sk], measured: false };
    return {
      skill: sk,
      label: SKILL_LABEL[sk],
      measured: true,
      strength: skillStrength(r, now),
      due: r.due,
      isDue: new Date(r.due).getTime() <= now,
      stabilityDays: Math.round(r.stability * 10) / 10,
      reps: r.reps,
      lapses: r.lapses,
      longestGap: r.max_gap_success || 0,
    };
  });
}

function skillsByWord() {
  const map = {};
  for (const r of db.getAllSkills()) (map[r.word_id] = map[r.word_id] || []).push(r);
  return map;
}

// ------------------------------------------------------------ persistence

/** How often in a row the meaning was wrong, up to now. Any right answer ends the row. */
function meaningErrorsInARow(events) {
  let n = 0;
  for (const e of events) {
    if (e.voided || e.idk) continue;
    if (e.correct) n = 0;
    else if (ratingForEvent(e) === 1 && (e.aspect === "meaning" || (e.aspect == null && (e.error_type === "meaning" || skillForEvent(e) === "meaning")))) n++;
  }
  return n;
}

/** Replay one word from its answer log and save skills + status. */
function recomputeWord(wordId, events = db.getWordEventsChrono(wordId)) {
  const word = db.getWordById(wordId);
  if (!word) return null;
  const rows = replay(word, events);
  db.replaceSkills(wordId, rows);
  const plan = { ...wordPlan(word, events), consecutive_meaning_errors: meaningErrorsInARow(events) };
  const status = wordStatus({ ...word, ...plan }, rows);
  const lastReview = rows.map((r) => r.last_review).sort().pop();
  return db.updateWord(wordId, { ...status, ...plan, ...(lastReview ? { last_reviewed: lastReview } : {}) });
}

let lastRefresh = 0;
/**
 * Scores fall with time, so refresh the stored score/state/due date of every
 * word from the cached skills (cheap; no replay). Throttled to once a minute.
 */
function refreshStatuses(force = false, { again = false } = {}) {
  return db.quietly(() => refreshAll(force, again));
}
function refreshAll(force, again) {
  const now = Date.now();
  if (!force && now - lastRefresh < 60000) return;
  lastRefresh = now;
  syncPace(again); // (again: answers of another device came in)
  const skills = skillsByWord();
  const h = db.handle();
  h.exec("BEGIN");
  try {
    for (const w of db.getAllWords()) {
      // Practised before v37, or since then on a device that still has an older
      // version (or in an older backup): work out its schedule.
      const behind = w.plan_last && w.last_reviewed && dayKey(w.last_reviewed) > dayKey(w.plan_last);
      if ((!w.plan_due || behind) && (skills[w.id] || []).length) {
        const plan = wordPlan(w, db.getWordEventsChrono(w.id));
        db.updateWord(w.id, plan);
        Object.assign(w, plan);
      }
      const s = wordStatus(w, skills[w.id] || [], now);
      if (s.mastery_score !== w.mastery_score || s.state !== w.state || s.next_review_date !== w.next_review_date) {
        db.updateWord(w.id, s);
      }
    }
    h.exec("COMMIT");
  } catch (err) {
    h.exec("ROLLBACK");
    throw err;
  }
}

// Words whose earlier practice was never logged answer by answer (the history
// imported from Claude chats) get an estimated starting memory, so they are
// neither treated as brand new nor trusted blindly.
function priorFor(word, events) {
  const logged = events.filter((e) => e.question_type !== "claude-chat");
  const unloggedTests = (word.times_tested || 0) - logged.length;
  if (unloggedTests <= 0) return null;
  const unloggedCorrect = Math.max(0, (word.times_correct || 0) - logged.filter((e) => e.correct).length);
  const stability = unloggedCorrect >= 4 ? 14 : unloggedCorrect >= 2 ? 3 : 1;
  return { skills: ["meaning", "use"], stability, difficulty: 5, reps: unloggedTests, date: word.created_at, estimated: true };
}

const MIGRATION_KEY = "memory_model_v1";

/**
 * Build the memory model for every word. Runs once automatically (first launch
 * of this version); `force` rebuilds everything, e.g. after a history import.
 */
function migrate({ force = false, logger = null } = {}) {
  if (!force && db.getSetting(MIGRATION_KEY)) return null;
  const words = db.getAllWords();
  let events = 0;
  let estimated = 0;
  const h = db.handle();
  h.exec("BEGIN");
  try {
    for (const w of words) {
      const ev = db.getWordEventsChrono(w.id);
      events += ev.length;
      if (!w.prior_json) {
        const prior = priorFor(w, ev);
        if (prior) {
          db.updateWord(w.id, { prior_json: JSON.stringify(prior) });
          estimated++;
        }
      }
      recomputeWord(w.id);
    }
    db.setSetting(MIGRATION_KEY, JSON.stringify({ at: new Date().toISOString(), words: words.length, events, estimated }));
    h.exec("COMMIT");
  } catch (err) {
    h.exec("ROLLBACK");
    throw err;
  }
  lastRefresh = 0;
  const msg = `Memory model built for ${words.length} words from ${events} logged answers (${estimated} with an estimated start from the chat history).`;
  if (logger) logger.ok("memory", msg);
  return { words: words.length, events, estimated };
}

/** Words that changed on another device while another language was open here. */
function catchUp() {
  if (!db.getSetting("recompute_words")) return;
  for (const w of db.getAllWords()) recomputeWord(w.id);
  db.handle().prepare(`DELETE FROM settings WHERE key = 'recompute_words'`).run();
}

module.exports = {
  catchUp,
  pace,
  syncPace,
  SKILLS,
  SKILL_LABEL,
  STRONG,
  MASTERED_GAP_DAYS,
  skillForQuestion,
  skillForEvent,
  ratingForVerdict,
  replay,
  wordPlan,
  planRecall,
  skillStrength,
  wordStatus,
  describeSkills,
  skillsByWord,
  isMastered,
  depthOf,
  depthCounts,
  recomputeWord,
  refreshStatuses,
  migrate,
  _internal: { dayKey, dayNumber, dueDate, priorFor },
};
