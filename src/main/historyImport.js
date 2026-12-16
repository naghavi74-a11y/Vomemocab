// One-off import of the vocabulary history Ali built in his Claude chat
// sessions (seed/chatHistory.js): sessions, words, the meaning studied, his
// recorded mistakes, and his mistake patterns. After import the exam engine
// treats them exactly like words learned inside the app.
//
// Safe to press once: it records that it ran and refuses to run twice. Words
// that already exist in the app are not duplicated — only their mistake
// history is added.

const db = require("./db");
const mastery = require("./mastery");
// v27c: the seed is Ali's personal history. It is left out of the installer
// built for other people, so the import is simply not offered there.
let seed = null;
try {
  seed = require("./seed/chatHistory");
} catch (e) {
  seed = null;
}

const SETTING = "import_chat_history_v1";

function status() {
  if (!seed) return { done: false, info: null, unavailable: true, available: { sessions: 0, words: 0, mistakes: 0 } };
  const raw = db.getSetting(SETTING);
  let info = null;
  try {
    info = raw ? JSON.parse(raw) : null;
  } catch (e) {
    info = raw ? { done: true } : null;
  }
  const words = seed.sessions.reduce((n, s) => n + s.words.length, 0);
  return { done: !!info, info, available: { sessions: seed.sessions.length, words, mistakes: seed.mistakes.length } };
}

function counterField(type) {
  if (type === "grammar") return "err_form";
  if (type === "meaning") return "err_meaning";
  if (type === "form") return "err_form";
  if (type === "collocation") return "err_collocation";
  if (type === "preposition") return "err_preposition";
  return null; // spelling: no counter
}

function addDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function run() {
  if (!seed) throw new Error("There is no chat history to import in this copy of the app.");
  if (status().done) throw new Error("The chat history has already been imported.");
  const h = db.handle();
  const now = new Date().toISOString();
  const strong = new Set(seed.strong);

  // Mistakes grouped by word.
  const byWord = {};
  for (const m of seed.mistakes) {
    if (!m.word) continue;
    (byWord[m.word] = byWord[m.word] || []).push(m);
  }

  const result = { sessions: 0, wordsAdded: 0, wordsExisting: 0, patterns: 0, newWords: [] };

  const insertSession = h.prepare(`INSERT INTO sessions (name, created_at) VALUES (?, ?)`);
  const findWord = h.prepare(`SELECT * FROM words WHERE word_lower = ?`);
  const insertWord = h.prepare(
    `INSERT INTO words (session_id, word, word_lower, note, state, mastery_score, times_tested, times_correct,
        err_meaning, err_form, err_collocation, err_preposition, review_step, next_review_date, last_reviewed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  h.exec("BEGIN");
  try {
    let staggerWeak = 0;
    let staggerOther = 0;
    for (const s of seed.sessions) {
      const created = `${s.date}T12:00:00.000Z`;
      const info = insertSession.run(s.name, created);
      const sessionId = Number(info.lastInsertRowid);
      result.sessions++;

      for (const word of s.words) {
        const lower = word.toLowerCase();
        const mistakes = byWord[word] || [];
        const errs = { err_meaning: 0, err_form: 0, err_collocation: 0, err_preposition: 0 };
        let total = 0;
        for (const m of mistakes) {
          const f = counterField(m.type);
          if (f) errs[f] += m.count || 1;
          total += m.count || 1;
        }

        const existing = findWord.get(lower);
        if (existing) {
          // Keep the app's own scores; just add the chat's error history.
          const upd = {};
          Object.keys(errs).forEach((k) => {
            if (errs[k]) upd[k] = (existing[k] || 0) + errs[k];
          });
          if (seed.notes[word] && !existing.note) upd.note = seed.notes[word];
          if (Object.keys(upd).length) db.updateWord(existing.id, upd);
          result.wordsExisting++;
          addEvents(existing.id, mistakes, created);
          continue;
        }

        // Starting scores from the chat record:
        //  - words with recorded mistakes: low mastery, due for review now
        //  - words answered well many times: higher mastery, reviews spaced out
        //  - the rest: middle, reviewed within a few days
        let score, tested, correct, step, next;
        if (total > 0) {
          score = Math.max(20, 55 - 8 * total);
          tested = total + 3;
          correct = 3;
          step = 0;
          next = addDays(0 + (staggerWeak++ % 2));
        } else if (strong.has(word)) {
          score = 80;
          tested = 4;
          correct = 4;
          step = 3;
          next = addDays(4 + (staggerOther++ % 10));
        } else {
          score = 60;
          tested = 2;
          correct = 2;
          step = 1;
          next = addDays(1 + (staggerOther++ % 5));
        }
        const state = mastery.stateFromScoreAndFlags(score, tested, 0);
        const ins = insertWord.run(
          sessionId, word, lower, seed.notes[word] || null, state, score, tested, correct,
          errs.err_meaning, errs.err_form, errs.err_collocation, errs.err_preposition,
          step, next, created, created
        );
        result.wordsAdded++;
        result.newWords.push(word);
        addEvents(Number(ins.lastInsertRowid), mistakes, created);
      }
    }

    for (const m of seed.mistakes) {
      db.recordPatternMistake({
        key: m.key,
        rule: m.rule,
        word: m.word || "",
        exampleWrong: m.wrong,
        exampleRight: m.right,
        count: m.count || 1,
      });
      result.patterns++;
    }

    const notes = db.getSetting("standing_notes");
    if (!notes || !notes.trim()) {
      db.setSetting(
        "standing_notes",
        "Goal: IELTS and practical everyday English — natural, native-like USE of words " +
          "(meaning, word forms, collocations, fixed prepositions, countability), not just recognition."
      );
    }

    db.setSetting(SETTING, JSON.stringify({ done: true, at: now, ...result, newWords: undefined }));
    h.exec("COMMIT");
  } catch (err) {
    h.exec("ROLLBACK");
    throw err;
  }
  return result;

  function addEvents(wordId, mistakes, created) {
    for (const m of mistakes) {
      db.addWordEvent({
        wordId,
        examId: null,
        questionType: "claude-chat",
        difficulty: "production",
        prompt: `(earlier Claude chat) ${m.key}`,
        userAnswer: m.wrong,
        correct: false,
        correctAnswer: m.right,
        explanation: m.rule,
        errorType: m.type === "grammar" ? "form" : m.type,
        modelUsed: "claude-chat",
      });
    }
  }
}

module.exports = { status, run };
