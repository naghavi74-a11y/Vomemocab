// Exam planner — decides WHICH words are tested and WHERE, before any AI is
// asked anything.
//
// The user chooses only:
//   source — what to practise:
//     "smart"    Smart review: new words + words due for review + words with
//                recent mistakes + a few well-known words for consolidation
//                (words are never dropped from review, only spaced out)
//     "mistakes" Words and mistake patterns that are still active
//     "sessions" Every word of the chosen sessions
//     "words"    Hand-picked words
//     "exam"     The words answered wrongly in a given past exam
//   size   — quick / standard / full
// and may remove individual words from the preview. Everything else (items
// per level, the focus of each item, the mistake pattern each error sentence
// re-tests, sentence difficulty) follows from the learning record.
//
// The plan is shown to the user as a preview and the SAME plan is then handed
// to the exam engine, so the exam always matches what was previewed.

const db = require("./db");
const examConfig = require("./examConfig");
const memory = require("./memory");
const { importanceScore, weakDimensions, FOCUS_ROTATION } = require("./examEngine");

const plans = new Map(); // id -> plan (kept in memory until generated)
let nextId = 1;

function nowMs() {
  return Date.now();
}

function isDue(w) {
  return w.next_review_date && new Date(w.next_review_date).getTime() <= nowMs();
}

function totalErrors(w) {
  return (w.err_meaning || 0) + (w.err_form || 0) + (w.err_collocation || 0) + (w.err_preposition || 0);
}

function activePatternsByWord() {
  const map = {};
  for (const p of db.getPatterns(200)) {
    if (!p.word || p.wrong_count <= p.right_count) continue;
    const k = p.word.toLowerCase();
    (map[k] = map[k] || []).push(p);
  }
  return map;
}

// Skills of a word that are due now, e.g. ["meaning", "use"].
function dueSkills(w, skillsMap) {
  const rows = (skillsMap && skillsMap[w.id]) || [];
  const now = nowMs();
  return rows.filter((r) => r.due && new Date(r.due).getTime() <= now).map((r) => r.skill);
}

function skillRow(w, skillsMap, skill) {
  return ((skillsMap && skillsMap[w.id]) || []).find((r) => r.skill === skill) || null;
}

// Why a word is in the exam — shown in the preview.
function reasonsFor(w, patternsByWord, skillsMap) {
  const r = [];
  if (!w.times_tested) r.push("new");
  if (w.state === "misunderstood") r.push("misunderstood");
  const pats = patternsByWord[w.word_lower] || [];
  if (pats.length) r.push(`mistake: ${pats[0].pattern_key}`);
  else if (totalErrors(w) && (w.mastery_score || 0) < 60) r.push("recent mistakes");
  const due = dueSkills(w, skillsMap);
  if (due.length) r.push(`due: ${due.join(", ")}`);
  else if (isDue(w)) r.push("due for review");
  if ((w.mastery_score || 0) >= 75 && !isDue(w)) r.push("consolidation");
  return r;
}

function byImportance(a, b) {
  return importanceScore(b) - importanceScore(a);
}

// ------------------------------------------------------------ word sources

function selectSmart(n, patternsByWord) {
  const all = db.getAllWords();
  const chosen = new Map();
  const add = (w) => {
    if (chosen.size < n && !chosen.has(w.id)) chosen.set(w.id, w);
  };
  const consolidationSlots = Math.max(1, Math.round(n * 0.15));

  // 1. New words (never tested), newest first — up to ~30%.
  all
    .filter((w) => !w.times_tested)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, Math.ceil(n * 0.3))
    .forEach(add);

  // 2. Words with active mistakes or due for review, most important first.
  const needy = all
    .filter((w) => isDue(w) || patternsByWord[w.word_lower] || (totalErrors(w) && w.mastery_score < 60) || w.state === "misunderstood")
    .sort(byImportance);
  for (const w of needy) {
    if (chosen.size >= n - consolidationSlots) break;
    add(w);
  }

  // 3. Consolidation: well-known words not seen for the longest time.
  all
    .filter((w) => (w.mastery_score || 0) >= 75 && !chosen.has(w.id))
    .sort((a, b) => String(a.last_reviewed || "").localeCompare(String(b.last_reviewed || "")))
    .slice(0, consolidationSlots)
    .forEach(add);

  // 4. Fill any remaining places by importance.
  all.slice().sort(byImportance).forEach(add);
  return Array.from(chosen.values());
}

function selectMistakes(n, patternsByWord) {
  return db
    .getAllWords()
    .filter((w) => patternsByWord[w.word_lower] || totalErrors(w) > 0 || w.state === "misunderstood")
    .sort((a, b) => {
      const pa = (patternsByWord[a.word_lower] || []).length;
      const pb = (patternsByWord[b.word_lower] || []).length;
      return pb - pa || byImportance(a, b);
    })
    .slice(0, n);
}

function selectFromExam(examId) {
  const exam = db.getExamById(examId);
  if (!exam || !exam.corrections) return [];
  const ids = new Set();
  exam.corrections.forEach((c) => {
    const verdict = c.verdict || (c.correct ? "correct" : "incorrect");
    if (verdict === "correct" || c.voided) return;
    const q = exam.questions[c.questionIndex];
    if (!q) return;
    if (Array.isArray(q.wordIds) && q.wordIds.length) {
      // Writing: only the words the marker found misused (or all, if unknown).
      const bad = (c.wordResults || []).filter((r) => r.verdict !== "correct").map((r) => (r.word || "").toLowerCase());
      q.wordIds.forEach((id, k) => {
        if (!bad.length || bad.includes((q.words[k] || "").toLowerCase())) ids.add(id);
      });
    } else if (q.wordId != null) ids.add(q.wordId);
  });
  return db.getWordsByIds(Array.from(ids));
}

// ------------------------------------------------------------ difficulty

// Sentence difficulty adapts to recent results instead of being a setting.
function adaptiveDifficulty() {
  const recent = db
    .getExams()
    .filter((e) => e.status === "graded" && e.score != null)
    .slice(0, 5);
  if (recent.length < 2) {
    return { level: "standard", reason: require("./lang").adaptText("Standard IELTS level (not enough exam history yet to adapt).") };
  }
  const avg = Math.round(recent.reduce((s, e) => s + e.score, 0) / recent.length);
  if (avg >= 85) return { level: "advanced", reason: `Harder sentences — your last ${recent.length} exams averaged ${avg}%.` };
  if (avg <= 55) return { level: "simple", reason: `Clearer, shorter sentences — your last ${recent.length} exams averaged ${avg}%.` };
  return { level: "standard", reason: require("./lang").adaptText(`Standard IELTS level — your last ${recent.length} exams averaged ${avg}%.`) };
}

// ------------------------------------------------------------ level assignment

function assignLevels(words, preset, opts) {
  const n = words.length;
  const patternsByWord = opts.patternsByWord;
  const ranked = words.slice().sort(byImportance);
  const original = (subset) => {
    const ids = new Set(subset.map((w) => w.id));
    return words.filter((w) => ids.has(w.id));
  };

  // Level 1 — new words first (all of them for a session/hand-picked exam),
  // then the weakest.
  // Each skill has its own schedule: Level 1 practises MEANING, so words whose
  // meaning is due come next, most overdue first, then the weakest meanings.
  const sk = opts.skillsMap || {};
  const meaningDue = (w) => {
    const r = skillRow(w, sk, "meaning");
    return r && r.due && new Date(r.due).getTime() <= nowMs() ? new Date(r.due).getTime() : null;
  };
  const meaningStrength = (w) => {
    const r = skillRow(w, sk, "meaning");
    return r ? memory.skillStrength(r) : -1; // never measured = weakest
  };
  const newWords = words.filter((w) => !w.times_tested);
  let defCount = Math.min(preset.definitions, n);
  if (opts.allNewInLevel1) defCount = Math.min(Math.max(defCount, newWords.length), n, examConfig.MAX_DEFINITIONS);
  const tested = words.filter((w) => w.times_tested);
  const defPick = [
    ...newWords,
    ...tested.filter((w) => meaningDue(w) != null).sort((a, b) => meaningDue(a) - meaningDue(b)),
    ...tested.filter((w) => meaningDue(w) == null).sort((a, b) => meaningStrength(a) - meaningStrength(b)),
  ].slice(0, defCount);
  const definitions = original(defPick);

  // Level 2 — words with form/collocation/preposition errors first; each item
  // aims at the word's weakest dimension. A word appears at most once.
  const mcqCount = Math.min(preset.mcq, n);
  // Levels 2 and 3 practise USE: words whose use skill is due come first.
  const useDue = (w) => dueSkills(w, sk).includes("use");
  const mcqWords = ranked
    .slice()
    .sort((a, b) => useDue(b) - useDue(a) || (weakDimensions(b).length > 0) - (weakDimensions(a).length > 0))
    .slice(0, mcqCount);
  const mcq = mcqWords.map((w, i) => ({
    word: w,
    focus: weakDimensions(w)[0] || FOCUS_ROTATION[i % FOCUS_ROTATION.length],
  }));

  // Level 3A — words with an active mistake pattern first (to re-test it),
  // then words not already used in Level 2.
  const ecCount = Math.min(preset.error_correction, n);
  const inMcq = new Set(mcqWords.map((w) => w.id));
  // Level 1 patterns ("x" mixed up with "y" / meaning of "x") are about word
  // meaning, so they steer words into Level 1 — not into sentence-error items.
  const sentencePatterns = (w) => (patternsByWord[w.word_lower] || []).filter((p) => !/^meaning of "|" mixed up with "/.test(p.pattern_key));
  const withPattern = ranked.filter((w) => sentencePatterns(w).length);
  const ecWords = [...withPattern, ...ranked.filter((w) => !inMcq.has(w.id) && useDue(w)), ...ranked.filter((w) => !inMcq.has(w.id)), ...ranked]
    .filter((w, i, arr) => arr.findIndex((x) => x.id === w.id) === i)
    .slice(0, ecCount);
  const general = db.getPatterns(200).filter((p) => !p.word && p.wrong_count > p.right_count);
  let g = 0;
  const error_correction = ecWords.map((w) => {
    const own = sentencePatterns(w)[0];
    if (own) return { word: w, pattern: own };
    const gp = general.length ? { ...general[g++ % general.length], optional: true } : null;
    return { word: w, pattern: gp };
  });

  // Level 3B — groups of 3–4 words the student should be able to PRODUCE:
  // prefer words with some mastery, and avoid words already in Level 3A.
  const wrCount = Math.min(preset.writing, Math.floor(n / 3));
  const inEc = new Set(ecWords.map((w) => w.id));
  const writingPool = [
    ...ranked.filter((w) => !inEc.has(w.id) && (w.mastery_score || 0) >= 40),
    ...ranked.filter((w) => !inEc.has(w.id)),
    ...ranked,
  ].filter((w, i, arr) => arr.findIndex((x) => x.id === w.id) === i);
  const writing = [];
  let cursor = 0;
  for (let t = 0; t < wrCount; t++) {
    const size = t % 2 === 1 && n >= 8 ? 4 : 3;
    const group = [];
    while (group.length < size && cursor < writingPool.length * 2) {
      const w = writingPool[cursor % writingPool.length];
      cursor++;
      if (!group.some((x) => x.id === w.id)) group.push(w);
    }
    writing.push({ words: group });
  }

  return { definitions, mcq, error_correction, writing };
}

// ------------------------------------------------------------ public API

/**
 * Build (or rebuild) a plan.
 * @param {object} req { source, sessionIds, wordIds, examId, size, excludeIds }
 */
function makePlan(req) {
  const r = req || {};
  const size = examConfig.PRESETS[r.size] ? r.size : "standard";
  const preset = examConfig.PRESETS[size];
  const patternsByWord = activePatternsByWord();
  const exclude = new Set((r.excludeIds || []).map(Number));

  let words;
  let allNewInLevel1 = false;
  if (r.source === "sessions") {
    const ids = (r.sessionIds || []).map(Number);
    words = ids.flatMap((id) => db.getWordsBySession(id));
    allNewInLevel1 = true;
  } else if (r.source === "words") {
    words = db.getWordsByIds((r.wordIds || []).map(Number));
    allNewInLevel1 = true;
  } else if (r.source === "mistakes") {
    words = selectMistakes(preset.words + exclude.size, patternsByWord);
  } else if (r.source === "exam") {
    words = selectFromExam(Number(r.examId));
  } else {
    words = selectSmart(preset.words + exclude.size, patternsByWord);
  }
  words = words.filter((w) => !exclude.has(w.id));

  // Very large selections (several sessions at once): keep all new words and
  // the most important of the rest, so the exam stays a sensible length.
  const cap = Math.max(preset.words, 30);
  let leftOut = 0;
  if (words.length > cap) {
    const order = [
      ...words.filter((w) => !w.times_tested).slice(0, examConfig.MAX_DEFINITIONS).map((w) => w.id),
      ...words.slice().sort(byImportance).map((w) => w.id),
    ];
    const keep = new Set(Array.from(new Set(order)).slice(0, cap));
    leftOut = words.length - keep.size;
    words = words.filter((w) => keep.has(w.id));
  }

  const difficulty = adaptiveDifficulty();
  const notes = [];
  if (!words.length) {
    const msg =
      r.source === "mistakes"
        ? "No recorded mistakes yet — nothing to practise here."
        : r.source === "exam"
        ? "You made no mistakes in that exam."
        : r.source === "sessions"
        ? "Choose at least one session."
        : r.source === "words"
        ? "Choose at least one word."
        : "No words yet — add some words first.";
    return { id: null, empty: true, message: msg, size, source: r.source || "smart" };
  }
  if (leftOut)
    notes.push(`${leftOut} of the selected words were left out to keep the exam a sensible length (new and weakest words were kept). Choose fewer sessions to cover them.`);
  if (words.length < 3) notes.push("With fewer than 3 words there is no free-writing task.");

  const skillsMap = memory.skillsByWord();
  const levels = assignLevels(words, preset, { patternsByWord, allNewInLevel1, skillsMap });
  if (levels.definitions.length < words.length)
    notes.push(
      `Level 1 asks ${levels.definitions.length} of the ${words.length} words (new and weakest first)` +
        (size !== "full" ? " — choose Full for more." : ".")
    );
  const counts = {
    definitions: levels.definitions.length,
    mcq: levels.mcq.length,
    error_correction: levels.error_correction.length,
    writing: levels.writing.length,
  };
  const minutes = Math.max(
    3,
    Math.round(Object.entries(counts).reduce((s, [k, v]) => s + v * examConfig.MINUTES[k], 0))
  );

  const id = nextId++;
  const plan = {
    id,
    source: r.source || "smart",
    request: { ...r, size },
    size,
    words,
    levels,
    difficulty,
    counts,
    minutes,
    suggestedLimit: Math.ceil(minutes * 1.25),
    notes,
  };
  plans.set(id, plan);
  // Keep only recent plans in memory.
  if (plans.size > 20) plans.delete(plans.keys().next().value);
  return describe(plan, patternsByWord, skillsMap);
}

// What the renderer sees (plain data, no database rows).
function describe(plan, patternsByWord, skillsMap) {
  const pbw = patternsByWord || activePatternsByWord();
  const sk = skillsMap || memory.skillsByWord();
  const name = (w) => w.word;
  return {
    id: plan.id,
    source: plan.source,
    size: plan.size,
    words: plan.words.map((w) => ({
      id: w.id,
      word: w.word,
      state: w.state,
      mastery: w.mastery_score,
      reasons: reasonsFor(w, pbw, sk),
    })),
    levels: {
      definitions: plan.levels.definitions.map(name),
      mcq: plan.levels.mcq.map((t) => ({ word: t.word.word, focus: t.focus })),
      error_correction: plan.levels.error_correction.map((t) => ({
        word: t.word.word,
        pattern: t.pattern && !t.pattern.optional ? t.pattern.pattern_key : "",
      })),
      writing: plan.levels.writing.map((t) => t.words.map(name)),
    },
    counts: plan.counts,
    total: Object.values(plan.counts).reduce((a, b) => a + b, 0),
    minutes: plan.minutes,
    suggestedLimit: plan.suggestedLimit,
    difficulty: plan.difficulty,
    notes: plan.notes,
  };
}

function getPlan(id) {
  return plans.get(Number(id)) || null;
}

function dropPlan(id) {
  plans.delete(Number(id));
}

module.exports = { makePlan, getPlan, dropPlan, adaptiveDifficulty };
