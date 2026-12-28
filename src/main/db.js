const path = require("path");
const { app } = require("electron");
const { DatabaseSync } = require("node:sqlite");

let db;

// v32: the account sync is told when anything is saved, so it can upload the
// change. Only writes made after watchWrites() count (not the app's own
// start-up checks).
let onWrite = null;
let quiet = false;
function watchWrites(cb) {
  onWrite = cb;
}
// v48: moves whenever something changes that the learner profile (learner.js) is
// worked out from, wherever the change comes from: an answer, a report, another
// device, a deleted word.
let stamp = 0;
const PROFILE_TABLES = /\b(word_events|learner_log|found_mistakes|mistake_topics|mistake_patterns|writing_log|checked_texts|sheets)\b|\b(INSERT INTO|DELETE FROM) words\b/i;
const changes = () => stamp;
/** Values that every device works out for itself (scores that fall with time). */
function quietly(fn) {
  const was = quiet;
  quiet = true;
  try {
    return fn();
  } finally {
    quiet = was;
  }
}
function noteWrite(sql) {
  if (PROFILE_TABLES.test(sql) && !/^\s*(SELECT|PRAGMA|CREATE)\b/i.test(sql)) stamp++;
  if (onWrite && !quiet && !/^\s*(SELECT|PRAGMA|BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|VACUUM|CREATE)\b/i.test(sql)) {
    try {
      onWrite();
    } catch (e) {
      /* never stops a save */
    }
  }
}
function watched(handle) {
  const rawPrepare = handle.prepare.bind(handle);
  const rawExec = handle.exec.bind(handle);
  handle.prepare = (sql) => {
    const st = rawPrepare(sql);
    if (!/^\s*SELECT\b/i.test(sql)) {
      const run = st.run.bind(st);
      st.run = (...args) => {
        const r = run(...args);
        noteWrite(sql);
        return r;
      };
    }
    return st;
  };
  handle.exec = (sql) => {
    const r = rawExec(sql);
    noteWrite(sql);
    return r;
  };
  return handle;
}

function init() {
  // v26: one database per language being learned (English keeps vocab.db).
  const dbPath = require("./lang").dbFile();
  db = watched(new DatabaseSync(dbPath));
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions(id),
      word TEXT NOT NULL,
      word_lower TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'new',
      mastery_score INTEGER NOT NULL DEFAULT 0,
      times_tested INTEGER NOT NULL DEFAULT 0,
      times_correct INTEGER NOT NULL DEFAULT 0,
      err_meaning INTEGER NOT NULL DEFAULT 0,
      err_form INTEGER NOT NULL DEFAULT 0,
      err_collocation INTEGER NOT NULL DEFAULT 0,
      err_preposition INTEGER NOT NULL DEFAULT 0,
      consecutive_meaning_errors INTEGER NOT NULL DEFAULT 0,
      review_step INTEGER NOT NULL DEFAULT 0,
      next_review_date TEXT,
      last_reviewed TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_words_lower ON words(word_lower);

    CREATE TABLE IF NOT EXISTS sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions(id),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL,
      word_ids TEXT NOT NULL,
      questions TEXT NOT NULL,
      answers TEXT,
      corrections TEXT,
      score INTEGER,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      graded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    -- One row per graded answer. This is the app's long-term memory of how the
    -- learner behaves. It lives here, not inside any AI model, so switching
    -- models never loses history and every model sees the same full picture.
    CREATE TABLE IF NOT EXISTS word_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word_id INTEGER NOT NULL REFERENCES words(id),
      exam_id INTEGER,
      question_type TEXT,
      difficulty TEXT,
      prompt TEXT,
      user_answer TEXT,
      correct INTEGER NOT NULL,
      correct_answer TEXT,
      explanation TEXT,
      error_type TEXT,
      model_used TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_word_events_word ON word_events(word_id);

    -- Saved chat conversations. context_type is 'sheet' or 'exam', context_id
    -- is the session_id (for sheets) or exam_id (for exams). One row per turn.
    CREATE TABLE IF NOT EXISTS chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      context_type TEXT NOT NULL,
      context_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      model_used TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chats_ctx ON chats(context_type, context_id);

    -- Inbox of words captured from other apps (via the global hotkey), waiting
    -- to be turned into a learning session or discarded.
    CREATE TABLE IF NOT EXISTS pending_words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL,
      word_lower TEXT NOT NULL UNIQUE,
      source TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Migrations for columns added after the first release (safe to run every
  // launch — ALTER fails harmlessly if the column already exists).
  try {
    db.exec("ALTER TABLE exams ADD COLUMN config TEXT");
  } catch (e) {
    /* column already exists */
  }
  // Answers typed by the student, saved the moment "Finish exam" is pressed so
  // they survive a grading failure, a tab change, or an app restart.
  try {
    db.exec("ALTER TABLE exams ADD COLUMN draft_answers TEXT");
  } catch (e) {
    /* column already exists */
  }
  // The student's own notes for a study sheet.
  try {
    db.exec("ALTER TABLE sessions ADD COLUMN notes TEXT");
  } catch (e) {
    /* column already exists */
  }
  // A short note on which meaning of a word is being learned, e.g.
  // fine -> "penalty: money paid for breaking a rule".
  try {
    db.exec("ALTER TABLE words ADD COLUMN note TEXT");
  } catch (e) {
    /* column already exists */
  }
  // Which AI model wrote each study sheet (shown as a tag on the sheet).
  try {
    db.exec("ALTER TABLE sheets ADD COLUMN model_id TEXT");
  } catch (e) {
    /* column already exists */
  }
  try {
    db.exec("ALTER TABLE sheets ADD COLUMN provider_label TEXT");
  } catch (e) {
    /* column already exists */
  }
  // The marker's overall comment, kept so past exams show it too.
  try {
    db.exec("ALTER TABLE exams ADD COLUMN summary TEXT");
  } catch (e) {
    /* column already exists */
  }

  // The student's recurring mistake PATTERNS ("deprive + OF", "scrutiny =
  // uncountable", "no article before general concepts"). Each wrong answer
  // that matches a pattern raises wrong_count; each later correct answer on
  // the same pattern raises right_count. Every AI request receives this list,
  // so any model keeps targeting the same weaknesses.
  db.exec(`
    CREATE TABLE IF NOT EXISTS mistake_patterns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern_key TEXT NOT NULL,
      key_lower TEXT NOT NULL UNIQUE,
      rule TEXT,
      word TEXT,
      example_wrong TEXT,
      example_right TEXT,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      right_count INTEGER NOT NULL DEFAULT 0,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL
    );
  `);

  // Problems the student reported on individual questions ("two options were
  // correct", "this sentence had no error"…). Fed back into exam generation so
  // the exam maker stops repeating them.
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_id INTEGER,
      question_index INTEGER,
      section TEXT,
      reason TEXT NOT NULL,
      note TEXT,
      question_json TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Memory model (FSRS) — one row per word per skill (meaning, recall, use,
  // spelling, listening). This table is a CACHE: memory.js rebuilds it from
  // word_events at any time, so it can never drift from the answer history.
  db.exec(`
    CREATE TABLE IF NOT EXISTS word_skills (
      word_id INTEGER NOT NULL REFERENCES words(id),
      skill TEXT NOT NULL,
      stability REAL NOT NULL,
      difficulty REAL NOT NULL,
      reps INTEGER NOT NULL DEFAULT 0,
      lapses INTEGER NOT NULL DEFAULT 0,
      last_review TEXT,
      due TEXT,
      max_gap_success REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (word_id, skill)
    );
  `);
  for (const sql of [
    "ALTER TABLE word_events ADD COLUMN skill TEXT",
    "ALTER TABLE word_events ADD COLUMN rating INTEGER",
    "ALTER TABLE word_events ADD COLUMN voided INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE word_events ADD COLUMN question_index INTEGER",
    "ALTER TABLE word_events ADD COLUMN idk INTEGER NOT NULL DEFAULT 0",
    // Phase 2: "sure" / "guess" tapped with each answer on the Today screen.
    "ALTER TABLE word_events ADD COLUMN confidence TEXT",
    // Phase 3: the sentence where the word was met, and where it came from.
    "ALTER TABLE words ADD COLUMN context TEXT",
    "ALTER TABLE words ADD COLUMN source_note TEXT",
    "ALTER TABLE pending_words ADD COLUMN context TEXT",
    "ALTER TABLE pending_words ADD COLUMN source_note TEXT",
    // 1 = a captured sentence whose word the learner still has to pick.
    "ALTER TABLE pending_words ADD COLUMN needs_pick INTEGER NOT NULL DEFAULT 0",
    // Phase 4: register (academic / neutral / informal) and a short note.
    "ALTER TABLE words ADD COLUMN register TEXT",
    "ALTER TABLE words ADD COLUMN register_note TEXT",
    // Phase 5: how valuable a word is to learn (frequency band 1 = very common
    // … 5 = rare; academic word; common in IELTS topics) and, for problem
    // words, a fresh explanation from the AI.
    "ALTER TABLE words ADD COLUMN freq_band INTEGER",
    "ALTER TABLE words ADD COLUMN academic INTEGER",
    "ALTER TABLE words ADD COLUMN ielts_topic INTEGER",
    "ALTER TABLE words ADD COLUMN help_json TEXT",
    // v12: the same value fields for words still waiting in the Inbox.
    "ALTER TABLE pending_words ADD COLUMN freq_band INTEGER",
    "ALTER TABLE pending_words ADD COLUMN academic INTEGER",
    "ALTER TABLE pending_words ADD COLUMN ielts_topic INTEGER",
    // Estimated starting point for words whose earlier practice (Claude chats)
    // was never logged answer by answer. Set once by memory.migrate().
    "ALTER TABLE words ADD COLUMN prior_json TEXT",
    // v37: one review schedule per word for the daily practice (memory.wordPlan).
    "ALTER TABLE words ADD COLUMN plan_due TEXT",
    "ALTER TABLE words ADD COLUMN plan_stability REAL",
    "ALTER TABLE words ADD COLUMN plan_last TEXT",
    // How hard the next question on the word is (0-6, today.js LADDER), the
    // sentences used last, and its ready-made sentences and questions
    // (practiceBank.js).
    "ALTER TABLE words ADD COLUMN step INTEGER",
    "ALTER TABLE words ADD COLUMN seen_json TEXT",
    "ALTER TABLE words ADD COLUMN practice_json TEXT",
    // v42: which sentences use the meaning studied (senses.js).
    "ALTER TABLE words ADD COLUMN sense_json TEXT",
    // v48: everything about an answer. source = where it was given (daily, extra,
    // exam, check, weekly, sheet), aspect = what was asked for (meaning, recall,
    // listening, spelling, form, preposition, collocation, register, use), ms =
    // how long it took, mixed = the word this one was taken for.
    "ALTER TABLE word_events ADD COLUMN source TEXT",
    "ALTER TABLE word_events ADD COLUMN aspect TEXT",
    "ALTER TABLE word_events ADD COLUMN ms INTEGER",
    "ALTER TABLE word_events ADD COLUMN mixed TEXT",
  ]) {
    try {
      db.exec(sql);
    } catch (e) {
      /* column already exists */
    }
  }

  // v48: what the learner does besides answering about one word: a question asked
  // again (repeat), a grammar question (topic), a reading question (reading),
  // another right word (synonym), help asked for (help), something left out (skip).
  db.exec(`
    CREATE TABLE IF NOT EXISTS learner_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      kind TEXT NOT NULL,
      source TEXT,
      item TEXT,
      word_id INTEGER,
      topic TEXT,
      correct INTEGER,
      answer TEXT,
      right_answer TEXT,
      ms INTEGER,
      n INTEGER,
      voided INTEGER NOT NULL DEFAULT 0
    );
  `);

  require("./merge").track(db);
  return db;
}

function nowIso() {
  return new Date().toISOString();
}

// node:sqlite returns lastInsertRowid as a BigInt — our IDs are small, so
// Number() is safe and keeps the rest of the app (JSON, DOM datasets) simple.
function lastId(info) {
  return Number(info.lastInsertRowid);
}

// ---- Sessions ----
function createSession(name) {
  const stmt = db.prepare(`INSERT INTO sessions (name, created_at) VALUES (?, ?)`);
  const info = stmt.run(name, nowIso());
  return getSessionById(lastId(info));
}

function getSessionById(id) {
  return db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
}

function getSessions() {
  return db
    .prepare(
      `SELECT s.*,
        (SELECT COUNT(*) FROM words w WHERE w.session_id = s.id) AS word_count,
        (SELECT COUNT(*) FROM sheets sh WHERE sh.session_id = s.id) AS has_sheet
       FROM sessions s ORDER BY s.created_at DESC`
    )
    .all();
}

// ---- Words ----
function addWords(sessionId, words) {
  const insert = db.prepare(
    `INSERT INTO words (session_id, word, word_lower, state, created_at, context, source_note)
     VALUES (?, ?, ?, 'new', ?, ?, ?)`
  );
  const checkExists = db.prepare(`SELECT id FROM words WHERE word_lower = ?`);

  const added = [];
  const skipped = [];

  db.exec("BEGIN");
  try {
    for (const raw of words) {
      const item = typeof raw === "string" ? { word: raw } : raw || {};
      const word = String(item.word || "").trim();
      if (!word) continue;
      const lower = word.toLowerCase();
      const existing = checkExists.get(lower);
      if (existing) {
        // Already learning it: keep the new sentence if the word had none.
        if (item.context) {
          db.prepare(`UPDATE words SET context = COALESCE(context, ?), source_note = COALESCE(source_note, ?) WHERE id = ?`).run(
            String(item.context).trim(),
            item.source ? String(item.source).trim() : null,
            existing.id
          );
        }
        skipped.push(word);
        continue;
      }
      const info = insert.run(
        sessionId,
        word,
        lower,
        nowIso(),
        item.context ? String(item.context).trim() : null,
        item.source ? String(item.source).trim() : null
      );
      added.push(getWordById(lastId(info)));
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { added, skipped };
}

function getWordById(id) {
  return db.prepare(`SELECT * FROM words WHERE id = ?`).get(id);
}

function getWordsBySession(sessionId) {
  return db.prepare(`SELECT * FROM words WHERE session_id = ? ORDER BY id ASC`).all(sessionId);
}

function getWordsByIds(ids) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  return db.prepare(`SELECT * FROM words WHERE id IN (${placeholders})`).all(...ids);
}

function getAllWords() {
  return db.prepare(`SELECT * FROM words ORDER BY word_lower ASC`).all();
}

function getDueWords(limit = 15) {
  const today = nowIso();
  return db
    .prepare(
      `SELECT * FROM words
       WHERE next_review_date IS NOT NULL AND next_review_date <= ?
       ORDER BY next_review_date ASC LIMIT ?`
    )
    .all(today, limit);
}

function getWeakWords(limit = 15) {
  // rank = (100 - mastery) + 8*recent_errors + 4*distinct_error_types, tested words only
  return db
    .prepare(
      `SELECT *,
        (100 - mastery_score)
        + 8 * (err_meaning + err_form + err_collocation + err_preposition)
        + 4 * ((err_meaning>0)+(err_form>0)+(err_collocation>0)+(err_preposition>0))
        AS rank
       FROM words
       WHERE times_tested > 0
       ORDER BY rank DESC LIMIT ?`
    )
    .all(limit);
}

function updateWord(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return getWordById(id);
  const setClause = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => fields[k]);
  db.prepare(`UPDATE words SET ${setClause} WHERE id = ?`).run(...values, id);
  return getWordById(id);
}

// ---- Sheets ----
function saveSheet(sessionId, content, meta) {
  const stmt = db.prepare(
    `INSERT INTO sheets (session_id, content, created_at, model_id, provider_label) VALUES (?, ?, ?, ?, ?)`
  );
  const m = meta || {};
  const info = stmt.run(sessionId, content, nowIso(), m.modelId || null, m.providerLabel || null);
  return db.prepare(`SELECT * FROM sheets WHERE id = ?`).get(lastId(info));
}

function getSheetBySession(sessionId) {
  return db
    .prepare(`SELECT * FROM sheets WHERE session_id = ? ORDER BY id DESC LIMIT 1`)
    .get(sessionId);
}

// ---- Exams ----
function createExamDraft({ mode, wordIds, questions, config }) {
  const stmt = db.prepare(
    `INSERT INTO exams (mode, word_ids, questions, config, status, created_at)
     VALUES (?, ?, ?, ?, 'draft', ?)`
  );
  const info = stmt.run(
    mode,
    JSON.stringify(wordIds),
    JSON.stringify(questions),
    JSON.stringify(config || null),
    nowIso()
  );
  return getExamById(lastId(info));
}

// Store the student's answers without grading them, so nothing is ever lost if
// grading fails (no connection, model error, app closed).
function saveExamDraftAnswers(examId, answers) {
  db.prepare(`UPDATE exams SET draft_answers = ? WHERE id = ?`).run(
    JSON.stringify(answers || []),
    examId
  );
}

function saveExamGrading(examId, { answers, corrections, score, summary }) {
  db.prepare(
    `UPDATE exams SET answers = ?, corrections = ?, score = ?, summary = ?, status = 'graded', graded_at = ?
     WHERE id = ?`
  ).run(JSON.stringify(answers), JSON.stringify(corrections), score, summary ?? null, nowIso(), examId);
  return getExamById(examId);
}

function getExamById(id) {
  const row = db.prepare(`SELECT * FROM exams WHERE id = ?`).get(id);
  if (!row) return null;
  return {
    ...row,
    word_ids: JSON.parse(row.word_ids),
    questions: JSON.parse(row.questions),
    answers: row.answers ? JSON.parse(row.answers) : null,
    corrections: row.corrections ? JSON.parse(row.corrections) : null,
    config: row.config ? JSON.parse(row.config) : null,
    draft_answers: row.draft_answers ? JSON.parse(row.draft_answers) : null,
  };
}

function getExams() {
  const rows = db
    .prepare(
      `SELECT id, mode, score, status, created_at, graded_at, questions
       FROM exams ORDER BY created_at DESC`
    )
    .all();
  return rows.map((r) => {
    let questionCount = 0;
    try {
      questionCount = JSON.parse(r.questions).length;
    } catch (e) {
      questionCount = 0;
    }
    const { questions, ...rest } = r;
    return { ...rest, question_count: questionCount };
  });
}

// ---- Word events (answer history) ----
function addWordEvent(evt) {
  const info = db.prepare(
    `INSERT INTO word_events
      (word_id, exam_id, question_type, difficulty, prompt, user_answer, correct,
       correct_answer, explanation, error_type, model_used, created_at,
       skill, rating, question_index, idk, confidence, source, aspect, ms, mixed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    evt.wordId,
    evt.examId ?? null,
    evt.questionType ?? null,
    evt.difficulty ?? null,
    evt.prompt ?? null,
    evt.userAnswer ?? null,
    evt.correct ? 1 : 0,
    evt.correctAnswer ?? null,
    evt.explanation ?? null,
    evt.errorType ?? null,
    evt.modelUsed ?? null,
    evt.createdAt || nowIso(),
    evt.skill ?? null,
    evt.rating ?? null,
    evt.questionIndex ?? null,
    evt.idk ? 1 : 0,
    evt.confidence ?? null,
    evt.source ?? null,
    evt.aspect ?? null,
    evt.ms ?? null,
    evt.mixed ?? null
  );
  return lastId(info);
}

/** v48: one line of the second log (see init). Returns its number. */
function addLog(x) {
  const clip = (v) => (v == null || v === "" ? null : String(v).replace(/\s+/g, " ").trim().slice(0, 160));
  const info = db
    .prepare(
      `INSERT INTO learner_log (created_at, kind, source, item, word_id, topic, correct, answer, right_answer, ms, n)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(x.at || nowIso(), x.kind, x.source ?? null, x.item ?? null, x.wordId ?? null, x.topic ?? null, x.correct == null ? null : x.correct ? 1 : 0, clip(x.answer), clip(x.right), x.ms ?? null, x.n ?? null);
  return lastId(info);
}
const voidLog = (ids) => ids.forEach((id) => db.prepare(`UPDATE learner_log SET voided = 1 WHERE id = ?`).run(id));

// Today screen: correct a logged answer after the "which word did you study?"
// second chance (a right synonym, then the studied word).
function updateEventResult(id, { rating, correct, explanation }) {
  db.prepare(`UPDATE word_events SET rating = ?, correct = ?, explanation = COALESCE(?, explanation) WHERE id = ?`).run(
    rating,
    correct ? 1 : 0,
    explanation ?? null,
    id
  );
}

// Words whose very first logged answer was on or after `sinceIso` (= new
// words introduced today).
function countWordsFirstSeenSince(sinceIso) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM (SELECT word_id, MIN(created_at) AS first FROM word_events
         WHERE question_type IS NULL OR question_type != 'claude-chat' GROUP BY word_id) WHERE first >= ?`
    )
    .get(sinceIso).n;
}

// Ids of words first answered on or after `sinceIso` (imported chat history
// does not count as meeting a word).
function wordIdsFirstSeenSince(sinceIso) {
  return db
    .prepare(
      `SELECT word_id FROM (SELECT word_id, MIN(created_at) AS first FROM word_events
         WHERE question_type IS NULL OR question_type != 'claude-chat' GROUP BY word_id) WHERE first >= ?`
    )
    .all(sinceIso)
    .map((r) => r.word_id);
}

// word id -> question type of its latest answer in the daily practice.
function lastPracticeTypes() {
  const map = {};
  const rows = db
    .prepare(
      `SELECT word_id, question_type FROM word_events WHERE id IN
         (SELECT MAX(id) FROM word_events WHERE question_type LIKE 'today:%' AND (skill IS NULL OR skill != 'spelling') GROUP BY word_id)`
    )
    .all();
  for (const r of rows) map[r.word_id] = String(r.question_type).slice(6);
  return map;
}

// Ids of words with any answer on or after `sinceIso`.
function wordIdsAnsweredSince(sinceIso) {
  return db.prepare(`SELECT DISTINCT word_id FROM word_events WHERE created_at >= ? AND question_type != 'claude-chat'`).all(sinceIso).map((r) => r.word_id);
}

function countTodayAnswersSince(sinceIso) {
  return db.prepare(`SELECT COUNT(*) AS n FROM word_events WHERE question_type LIKE 'today:%' AND created_at >= ?`).get(sinceIso).n;
}

// ---- Memory model (used by memory.js) ----
// Every answer for one word, oldest first — the input of the memory replay.
function getWordEventsChrono(wordId) {
  return db.prepare(`SELECT * FROM word_events WHERE word_id = ? ORDER BY created_at ASC, id ASC`).all(wordId);
}

// The same for all words with one question to the database: word id -> its answers.
function getEventsByWord() {
  const out = new Map();
  for (const e of db.prepare(`SELECT id, word_id, question_type, difficulty, correct, error_type, created_at, skill, rating, voided, idk, aspect FROM word_events ORDER BY created_at ASC, id ASC`).all()) {
    if (!out.has(e.word_id)) out.set(e.word_id, []);
    out.get(e.word_id).push(e);
  }
  return out;
}

function getAllSkills() {
  return db.prepare(`SELECT * FROM word_skills`).all();
}

function getSkillsForWord(wordId) {
  return db.prepare(`SELECT * FROM word_skills WHERE word_id = ?`).all(wordId);
}

function replaceSkills(wordId, rows) {
  db.prepare(`DELETE FROM word_skills WHERE word_id = ?`).run(wordId);
  const ins = db.prepare(
    `INSERT INTO word_skills (word_id, skill, stability, difficulty, reps, lapses, last_review, due, max_gap_success)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of rows) {
    ins.run(wordId, r.skill, r.stability, r.difficulty, r.reps, r.lapses, r.last_review, r.due, r.max_gap_success);
  }
}

// A reported (voided) question no longer counts. Returns the answers that were
// taken out: their words need new counters and a new schedule.
function voidEvents(examId, questionIndex) {
  const rows = db
    .prepare(`SELECT id, word_id, correct, error_type FROM word_events WHERE exam_id = ? AND question_index = ? AND voided = 0`)
    .all(examId, questionIndex);
  db.prepare(`UPDATE word_events SET voided = 1 WHERE exam_id = ? AND question_index = ?`).run(examId, questionIndex);
  return rows;
}

/** Single answers that no longer count (a question the learner reported). Returns them. */
function voidEventRows(ids) {
  const out = [];
  for (const id of ids) {
    const e = db.prepare(`SELECT id, word_id, correct FROM word_events WHERE id = ? AND voided = 0`).get(id);
    if (!e) continue;
    db.prepare(`UPDATE word_events SET voided = 1 WHERE id = ?`).run(id);
    out.push(e);
  }
  return out;
}
/** The marks that one written text gave to its words. */
function eventsOfText(wordIds, questionType, text) {
  const q = db.prepare(`SELECT id FROM word_events WHERE word_id = ? AND question_type = ? AND user_answer = ? AND voided = 0 ORDER BY id DESC LIMIT 1`);
  return wordIds.map((id) => q.get(id, questionType, text)).filter(Boolean).map((e) => e.id);
}

// Most recent answers for the given words — used to give any model the
// learner's concrete mistake history, not just aggregate counters.
function getEventsForWords(wordIds, limit = 40) {
  if (!wordIds.length) return [];
  const placeholders = wordIds.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT e.*, w.word FROM word_events e
       JOIN words w ON w.id = e.word_id
       WHERE e.word_id IN (${placeholders}) AND e.voided = 0
       ORDER BY e.created_at DESC LIMIT ?`
    )
    .all(...wordIds, limit);
}

function getOverallStats() {
  const words = db
    .prepare(
      `SELECT COUNT(*) AS total,
        SUM(CASE WHEN times_tested > 0 THEN 1 ELSE 0 END) AS tested,
        AVG(mastery_score) AS avg_mastery
       FROM words`
    )
    .get();
  const errs = db
    .prepare(
      `SELECT SUM(err_meaning) AS meaning, SUM(err_form) AS form,
              SUM(err_collocation) AS collocation, SUM(err_preposition) AS preposition
       FROM words`
    )
    .get();
  const exams = db.prepare(`SELECT COUNT(*) AS n FROM exams WHERE status = 'graded'`).get();
  return {
    totalWords: words.total || 0,
    testedWords: words.tested || 0,
    avgMastery: Math.round(words.avg_mastery || 0),
    errors: {
      meaning: errs.meaning || 0,
      form: errs.form || 0,
      collocation: errs.collocation || 0,
      preposition: errs.preposition || 0,
    },
    gradedExams: exams.n || 0,
  };
}

// ---- Destructive ----
// Wipes all learning data. Saved API keys and the selected model are NOT
// touched here — those are handled separately by the caller.
function deleteAllData() {
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM word_skills;");
    db.exec("DELETE FROM word_events;");
    db.exec("DELETE FROM learner_log;");
    db.exec("DELETE FROM mistake_patterns;");
    db.exec("DELETE FROM question_feedback;");
    db.exec("DELETE FROM exams;");
    db.exec("DELETE FROM sheets;");
    db.exec("DELETE FROM words;");
    db.exec("DELETE FROM sessions;");
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('word_events','mistake_patterns','exams','sheets','words','sessions');");
    db.exec("UPDATE settings SET value = 'null' WHERE key IN ('learner_coach', 'pace_since', 'memory_pace');");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ---- Session notes (the student's own notes on a study sheet) ----
function getSessionNotes(sessionId) {
  const row = db.prepare(`SELECT notes FROM sessions WHERE id = ?`).get(sessionId);
  return row && row.notes ? row.notes : "";
}

function setSessionNotes(sessionId, notes) {
  db.prepare(`UPDATE sessions SET notes = ? WHERE id = ?`).run(notes == null ? "" : String(notes), sessionId);
}

// ---- Chats ----
function addChatMessage({ contextType, contextId, role, content, modelUsed }) {
  const info = db
    .prepare(
      `INSERT INTO chats (context_type, context_id, role, content, model_used, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(contextType, contextId, role, content, modelUsed ?? null, nowIso());
  return db.prepare(`SELECT * FROM chats WHERE id = ?`).get(lastId(info));
}

function getChatMessages(contextType, contextId) {
  return db
    .prepare(
      `SELECT * FROM chats WHERE context_type = ? AND context_id = ? ORDER BY id ASC`
    )
    .all(contextType, contextId);
}

function clearChat(contextType, contextId) {
  db.prepare(`DELETE FROM chats WHERE context_type = ? AND context_id = ?`).run(
    contextType,
    contextId
  );
}

// ---- Deletion ----
function deleteExams(ids) {
  if (!ids || !ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  db.exec("BEGIN");
  try {
    // Chats attached to these exams.
    db.prepare(`DELETE FROM chats WHERE context_type = 'exam' AND context_id IN (${placeholders})`).run(...ids);
    db.prepare(`DELETE FROM exams WHERE id IN (${placeholders})`).run(...ids);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// Deletes sessions and everything that belongs to them (words, their answer
// history, study sheets, and sheet chats). Past exam *records* are kept as
// history even if they tested words from a deleted session.
// v30: a word taken out of the learning plan goes back to the Inbox (with the
// sentence and source it had), so it can be studied again later. Its answers,
// memory and study-sheet entry are removed. Must run inside a transaction.
function wordsBackToInbox(wordRows) {
  let returned = 0;
  const sessionName = {};
  for (const w of wordRows) {
    if (!(w.session_id in sessionName)) {
      const s = db.prepare(`SELECT name FROM sessions WHERE id = ?`).get(w.session_id);
      sessionName[w.session_id] = s ? s.name : "";
    }
    const exists = db.prepare(`SELECT id FROM pending_words WHERE word_lower = ?`).get(w.word_lower);
    if (exists) continue; // already waiting in the Inbox
    db.prepare(
      `INSERT INTO pending_words (word, word_lower, source, created_at, context, source_note, freq_band, academic, ielts_topic)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      w.word,
      w.word_lower,
      sessionName[w.session_id] ? `Back from the session "${sessionName[w.session_id]}"` : "Back from a session",
      nowIso(),
      w.context || null,
      w.source_note || null,
      w.freq_band == null ? null : w.freq_band,
      w.academic == null ? null : w.academic,
      w.ielts_topic == null ? null : w.ielts_topic
    );
    returned++;
  }
  return returned;
}

// Take single words out of their session (v30). Returns how many went back to
// the Inbox and which sessions became empty (those are deleted too).
function removeWordsToInbox(wordIds) {
  if (!wordIds || !wordIds.length) return { returned: 0, removed: 0, emptiedSessions: [] };
  const wph = wordIds.map(() => "?").join(",");
  const rows = db.prepare(`SELECT * FROM words WHERE id IN (${wph})`).all(...wordIds);
  if (!rows.length) return { returned: 0, removed: 0, emptiedSessions: [] };
  const ids = rows.map((w) => w.id);
  const ph = ids.map(() => "?").join(",");
  const sessionIds = [...new Set(rows.map((w) => w.session_id))];
  let returned = 0;
  const emptied = [];
  db.exec("BEGIN");
  try {
    returned = wordsBackToInbox(rows);
    db.prepare(`DELETE FROM word_events WHERE word_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM word_skills WHERE word_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM learner_log WHERE word_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM words WHERE id IN (${ph})`).run(...ids);
    // Take the words' entries out of their study sheets too.
    for (const sid of sessionIds) {
      const left = db.prepare(`SELECT COUNT(*) AS n FROM words WHERE session_id = ?`).get(sid).n;
      if (!left) {
        emptied.push(sid);
        continue;
      }
      const gone = new Set(rows.filter((w) => w.session_id === sid).map((w) => w.word_lower));
      for (const sh of db.prepare(`SELECT id, content FROM sheets WHERE session_id = ?`).all(sid)) {
        try {
          const c = JSON.parse(sh.content);
          if (c && Array.isArray(c.entries)) {
            const before = c.entries.length;
            c.entries = c.entries.filter((e) => !gone.has(String((e && e.word) || "").toLowerCase().trim()));
            if (c.entries.length !== before) db.prepare(`UPDATE sheets SET content = ? WHERE id = ?`).run(JSON.stringify(c), sh.id);
          }
        } catch (e) {
          /* a sheet that is not JSON is left as it is */
        }
      }
    }
    if (emptied.length) {
      const eph = emptied.map(() => "?").join(",");
      db.prepare(`DELETE FROM chats WHERE context_type = 'sheet' AND context_id IN (${eph})`).run(...emptied);
      db.prepare(`DELETE FROM sheets WHERE session_id IN (${eph})`).run(...emptied);
      db.prepare(`DELETE FROM sessions WHERE id IN (${eph})`).run(...emptied);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { returned, removed: ids.length, emptiedSessions: emptied, wordIds: ids };
}

function deleteSessions(ids) {
  if (!ids || !ids.length) return { returned: 0, wordIds: [] };
  const ph = ids.map(() => "?").join(",");
  let returned = 0;
  let wordIds = [];
  db.exec("BEGIN");
  try {
    const wordRows = db.prepare(`SELECT * FROM words WHERE session_id IN (${ph})`).all(...ids);
    wordIds = wordRows.map((w) => w.id);
    // v30: the session's words go back to the Inbox instead of disappearing.
    returned = wordsBackToInbox(wordRows);
    if (wordIds.length) {
      const wph = wordIds.map(() => "?").join(",");
      db.prepare(`DELETE FROM word_events WHERE word_id IN (${wph})`).run(...wordIds);
      db.prepare(`DELETE FROM word_skills WHERE word_id IN (${wph})`).run(...wordIds);
      db.prepare(`DELETE FROM learner_log WHERE word_id IN (${wph})`).run(...wordIds);
    }
    db.prepare(`DELETE FROM chats WHERE context_type = 'sheet' AND context_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM sheets WHERE session_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM words WHERE session_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM sessions WHERE id IN (${ph})`).run(...ids);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { returned, wordIds };
}

// ---- Inbox (pending captured words) ----
// Returns 'added' | 'duplicate'. Deduped case-insensitively against the inbox.
function addPendingWord(word, source) {
  const clean = String(word).trim();
  if (!clean) return "empty";
  const lower = clean.toLowerCase();
  const exists = db.prepare(`SELECT id FROM pending_words WHERE word_lower = ?`).get(lower);
  if (exists) return "duplicate";
  db.prepare(
    `INSERT INTO pending_words (word, word_lower, source, created_at) VALUES (?, ?, ?, ?)`
  ).run(clean, lower, source ?? null, nowIso());
  return "added";
}

// A captured sentence: the learner picks the word to learn in the Inbox.
function addPendingSentence(sentence, source) {
  const clean = String(sentence).replace(/\s+/g, " ").trim();
  if (!clean) return "empty";
  const exists = db.prepare(`SELECT id FROM pending_words WHERE needs_pick = 1 AND context = ?`).get(clean);
  if (exists) return "duplicate";
  db.prepare(
    `INSERT INTO pending_words (word, word_lower, source, created_at, context, needs_pick) VALUES (?, ?, ?, ?, ?, 1)`
  ).run("", `pick:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, source ?? null, nowIso(), clean);
  return "added";
}

// Inbox edits: the sentence where the word was met, its source, and (for a
// captured sentence) the word picked from it.
function updatePending(id, { word, context, sourceNote }) {
  const row = db.prepare(`SELECT * FROM pending_words WHERE id = ?`).get(id);
  if (!row) return { error: "That inbox item no longer exists." };
  const f = {};
  if (word !== undefined) {
    const clean = String(word).trim();
    if (!clean) return { error: "Pick a word first." };
    const lower = clean.toLowerCase();
    const other = db.prepare(`SELECT id FROM pending_words WHERE word_lower = ? AND id != ?`).get(lower, id);
    if (other) return { error: `"${clean}" is already in your inbox.` };
    f.word = clean;
    f.word_lower = lower;
    f.needs_pick = 0;
    if (lower !== row.word_lower) f.freq_band = null; // a different word: rate it again
  }
  if (context !== undefined) f.context = String(context || "").trim() || null;
  if (sourceNote !== undefined) f.source_note = String(sourceNote || "").trim() || null;
  const keys = Object.keys(f);
  if (keys.length) db.prepare(`UPDATE pending_words SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => f[k]), id);
  return { ok: true, row: db.prepare(`SELECT * FROM pending_words WHERE id = ?`).get(id) };
}

// Value of an inbox word (frequency band 1-5, academic, IELTS topic).
function setPendingValue(id, { freq_band, academic, ielts_topic }) {
  db.prepare(`UPDATE pending_words SET freq_band = ?, academic = ?, ielts_topic = ? WHERE id = ?`).run(
    freq_band,
    academic ? 1 : 0,
    ielts_topic ? 1 : 0,
    id
  );
}

function getPendingWords() {
  return db.prepare(`SELECT * FROM pending_words ORDER BY created_at DESC`).all();
}

function getPendingCount() {
  return db.prepare(`SELECT COUNT(*) AS n FROM pending_words`).get().n;
}

function deletePendingWords(ids) {
  if (!ids || !ids.length) return;
  const ph = ids.map(() => "?").join(",");
  db.prepare(`DELETE FROM pending_words WHERE id IN (${ph})`).run(...ids);
}

function getPendingByIds(ids) {
  if (!ids || !ids.length) return [];
  const ph = ids.map(() => "?").join(",");
  return db.prepare(`SELECT * FROM pending_words WHERE id IN (${ph})`).all(...ids);
}

// ---- Mistake patterns ----
function normKey(key) {
  return String(key || "").replace(/\s+/g, " ").trim();
}

// A wrong (or partial) answer that shows this pattern.
function recordPatternMistake({ key, rule, word, exampleWrong, exampleRight, count }) {
  const k = normKey(key);
  if (!k) return;
  const lower = k.toLowerCase();
  const now = nowIso();
  const n = Math.max(1, Number(count) || 1);
  const existing = db.prepare(`SELECT * FROM mistake_patterns WHERE key_lower = ?`).get(lower);
  if (existing) {
    db.prepare(
      `UPDATE mistake_patterns SET wrong_count = wrong_count + ?, last_seen = ?,
         rule = COALESCE(NULLIF(?, ''), rule),
         word = COALESCE(NULLIF(?, ''), word),
         example_wrong = COALESCE(NULLIF(?, ''), example_wrong),
         example_right = COALESCE(NULLIF(?, ''), example_right)
       WHERE id = ?`
    ).run(n, now, rule || "", word || "", exampleWrong || "", exampleRight || "", existing.id);
  } else {
    db.prepare(
      `INSERT INTO mistake_patterns
        (pattern_key, key_lower, rule, word, example_wrong, example_right, wrong_count, right_count, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(k, lower, rule || null, word || null, exampleWrong || null, exampleRight || null, n, now, now);
  }
}

// A correct answer on an item that re-tested this pattern.
function recordPatternSuccess(key) {
  const lower = normKey(key).toLowerCase();
  if (!lower) return;
  db.prepare(
    `UPDATE mistake_patterns SET right_count = right_count + 1, last_seen = ? WHERE key_lower = ?`
  ).run(nowIso(), lower);
}

// Still-active patterns first: the ones wrong more often than right, most
// frequent and most recent at the top.
function getPatterns(limit = 40) {
  return db
    .prepare(
      `SELECT * FROM mistake_patterns
       ORDER BY (wrong_count - right_count) DESC, wrong_count DESC, last_seen DESC
       LIMIT ?`
    )
    .all(limit);
}

function countPatterns() {
  return db.prepare(`SELECT COUNT(*) AS n FROM mistake_patterns`).get().n;
}

// ---- Question feedback ----
function addFeedback({ examId, questionIndex, section, reason, note, question }) {
  db.prepare(
    `INSERT INTO question_feedback (exam_id, question_index, section, reason, note, question_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(examId, questionIndex, section || null, reason, note || null, JSON.stringify(question || {}), nowIso());
}

function getRecentFeedback(limit = 15) {
  return db.prepare(`SELECT * FROM question_feedback ORDER BY id DESC LIMIT ?`).all(limit);
}

function getFeedbackForExam(examId) {
  return db.prepare(`SELECT * FROM question_feedback WHERE exam_id = ? ORDER BY id ASC`).all(examId);
}

// Replace an exam's stored corrections and score (after a reported question
// is voided).
function updateExamCorrections(examId, corrections, score) {
  db.prepare(`UPDATE exams SET corrections = ?, score = ? WHERE id = ?`).run(JSON.stringify(corrections), score, examId);
  return getExamById(examId);
}

// Raw handle for the one-off history importer (bulk inserts in one transaction).
function handle() {
  return db;
}

// ---- Settings ----
function getSetting(key) {
  // v26: the AI provider/model and the capture hotkey are shared by every
  // language. The first read moves an existing value from this database.
  const lang = require("./lang");
  if (lang.isGlobal(key)) {
    const g = lang.getGlobal(key);
    if (g !== undefined) return g;
    const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
    if (row) lang.setGlobal(key, row.value);
    return row ? row.value : null;
  }
  const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  const lang = require("./lang");
  if (lang.isGlobal(key)) {
    lang.setGlobal(key, value);
    return;
  }
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

// v31: backups (backup.js). A consistent copy of the open database, and
// closing it before a backup replaces it.
function vacuumInto(file) {
  db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
}
function close() {
  if (!db) return;
  try {
    db.close();
  } catch (e) {
    /* already closed */
  }
  db = null;
}

module.exports = {
  init,
  watchWrites,
  changes,
  addLog,
  voidLog,
  quietly,
  vacuumInto,
  close,
  createSession,
  getSessionById,
  getSessions,
  addWords,
  getWordById,
  getWordsBySession,
  getWordsByIds,
  getAllWords,
  getDueWords,
  getWeakWords,
  updateWord,
  saveSheet,
  getSheetBySession,
  createExamDraft,
  saveExamDraftAnswers,
  saveExamGrading,
  getSessionNotes,
  setSessionNotes,
  getExamById,
  getExams,
  addWordEvent,
  getWordEventsChrono,
  getEventsByWord,
  getAllSkills,
  getSkillsForWord,
  replaceSkills,
  voidEvents,
  voidEventRows,
  eventsOfText,
  updateEventResult,
  countWordsFirstSeenSince,
  countTodayAnswersSince,
  wordIdsFirstSeenSince,
  lastPracticeTypes,
  wordIdsAnsweredSince,
  getEventsForWords,
  getOverallStats,
  deleteAllData,
  addChatMessage,
  getChatMessages,
  clearChat,
  deleteExams,
  deleteSessions,
  removeWordsToInbox,
  addPendingWord,
  addPendingSentence,
  updatePending,
  setPendingValue,
  getPendingWords,
  getPendingCount,
  getPendingByIds,
  deletePendingWords,
  addFeedback,
  getRecentFeedback,
  getFeedbackForExam,
  updateExamCorrections,
  recordPatternMistake,
  recordPatternSuccess,
  getPatterns,
  countPatterns,
  handle,
  getSetting,
  setSetting,
};
