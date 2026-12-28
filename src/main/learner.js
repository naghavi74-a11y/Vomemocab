// v48: what the app knows about its learner.
//
// Everything the learner does is kept in two logs: word_events (every answer
// about a word, wherever it was given: daily practice, extra rounds, exams, weekly
// tasks, the monthly check, study sheets) and learner_log (the rest: questions
// asked again, grammar questions, reading questions, help asked for, things left
// out). With the marked texts and the mistakes found in them that is the whole
// truth. The profile in this file is always worked out from it and never counted
// by hand. So it is up to date by itself after every answer, after a report, after
// a deleted word and after answers from another device.
//
//  - Recent answers count most: an answer counts half after HALF days.
//  - A weakness heals: once the same thing went right on two later days, it is no
//    longer one.
//  - Nothing is claimed from a handful of answers (MIN_*).
//
// Who uses it: the daily practice and the exams (which words, which questions,
// which wrong options), every AI request (learnerContext.js puts it into words), and the
// Progress page.

const db = require("./db");
const slips = require("./slips");
const fixed = require("./topics");

const DAY = 86400000;
const HALF = 21; // days until an answer counts half
const HALF_WORD = 45; // the same for what went wrong with one word
const LOOK_BACK = 240; // days; what is older no longer has any weight
const LATELY = 60; // days that are counted in what the learner sees
const MIN_ANSWERS = 8; // before anything is said about an area
const WEEKS = 8; // in the small charts
const NOT_KNOWN = "(I don't know)";

// The parts of knowing a word. One answer is about one of them.
const AREAS = ["meaning", "recall", "listening", "spelling", "preposition", "collocation", "form", "register", "use"];
const OF_ERROR = { meaning: "meaning", form: "form", grammar: "form", collocation: "collocation", preposition: "preposition", spelling: "spelling", register: "register" };
const OF_PRACTICE = {
  choose_meaning: "meaning", choose_word: "meaning",
  recall_cued: "recall", recall_free: "recall",
  listen_meaning: "listening", listen_gap: "listening", dictation: "listening",
  send: "use", spot: "use", use_sentence: "use", write_text: "use",
  register_choice: "register", // (of earlier versions)
};
const OF_OLD_EXAMS = { definition: "meaning", synonym_antonym: "meaning", reverse_definition: "recall", production: "use" };
// Which later right answers show that something is known now.
const HEALS = {
  meaning: ["meaning", "recall", "listening"],
  recall: ["recall"],
  listening: ["listening"],
  spelling: ["spelling"],
  preposition: ["preposition", "use"],
  collocation: ["collocation", "use"],
  form: ["form", "use"],
  register: ["register", "use"],
  use: ["use", "preposition", "collocation", "form", "register"],
};
const HEALED = [1, 0.5, 0.04]; // what is left of a weakness after 0, 1 and 2 such days
// Grammar topics that belong to one of the areas above.
const AREA_OF_CATEGORY = { prepositions: "preposition", collocation: "collocation", register: "register", spelling: "spelling" };

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const plain = (s) => require("./today")._internal.norm(s);
const lang = () => require("./lang").active();
const round = (x, n = 2) => Math.round(x * 10 ** n) / 10 ** n;

// ------------------------------------------------------------ one answer

/** Which part of knowing a word an exam question asks for. */
function aspectOfQuestion(q) {
  if (!q) return "use";
  if (q.section === "definitions") return q.options && q.options.length ? "meaning" : "recall";
  if (q.section === "mcq") return OF_ERROR[q.focus] || "use";
  if (q.section === "error_correction") return OF_ERROR[(q.meta || {}).errorType] || "use";
  if (q.section === "writing") return "use";
  return OF_ERROR[q.type] || OF_OLD_EXAMS[q.type] || (q.options && q.options.length ? "meaning" : "use");
}

/** The word an exam option stands for, when the learner took it for the right one. */
function mixedInExam(q, answer) {
  if (!q || !(q.options || []).length || !answer) return null;
  if (q.section === "mcq") {
    const other = q.focus === "meaning" && /_{3,}/.test(q.prompt || "") ? wordFor(answer) : null;
    return other && plain(headword(other)) !== plain(headword(q.word)) ? other : null;
  }
  if (q.section !== "definitions") return null;
  if ((q.meta || {}).direction === "def_to_word") return answer;
  // A definition: the note says whose it is ("the meaning of “deprave”").
  const note = String(((q.meta || {}).optionNotes || {})[answer] && q.meta.optionNotes[answer].whyWrong);
  const own = plain(q.word);
  for (const m of note.matchAll(/["“”'‘’]([\p{L}][\p{L} -]{1,28}[\p{L}])["“”'‘’]/gu)) if (plain(m[1]) !== own) return m[1];
  return null;
}

const sourceOf = (e) => {
  const t = String(e.question_type || "");
  if (t === "claude-chat") return "chat"; // (mistakes noted before there was this app)
  if (t.startsWith("today:")) return "daily";
  if (t.startsWith("check:")) return "check";
  if (t.startsWith("sheet:")) return "sheet";
  if (t.endsWith(":task")) return "weekly";
  return "exam";
};
function aspectOfOld(e, q) {
  if (e.skill === "spelling") return "spelling";
  const t = String(e.question_type || "");
  if (t.startsWith("today:")) return OF_PRACTICE[t.slice(6)] || "use";
  if (t.endsWith(":task")) return e.skill || "use";
  if (t === "check:recall") return "recall";
  if (t.startsWith("sheet:")) return "use";
  if (q) return aspectOfQuestion(q);
  if (t.startsWith("mcq:")) return OF_ERROR[t.slice(4)] || "use";
  if (t.startsWith("definitions")) return e.difficulty === "production" ? "recall" : "meaning";
  return OF_OLD_EXAMS[t] || OF_ERROR[t] || OF_ERROR[e.error_type] || "use";
}

// ------------------------------------------------------------ the learner's words, by what is typed or chosen

let forms = { of: null, key: "", map: null };
/** The learner's own word behind a typed text, in any regular form; null if it is none. */
function wordFor(text) {
  const n = db.handle().prepare(`SELECT COUNT(*) AS n, MAX(id) AS id, SUM(LENGTH(word)) AS l FROM words`).get();
  const key = `${n.n}|${n.id}|${n.l}|${lang()}`;
  if (forms.of !== db.handle() || forms.key !== key) {
    const T = require("./today")._internal;
    const map = new Map();
    const all = db.getAllWords().map((w) => [w.word, plain(headword(w.word))]);
    for (const [word, h] of all) if (h && !map.has(h)) map.set(h, word);
    for (const [word, h] of all) if (h && !h.includes(" ")) for (const f of T.regularForms(h)) if (!map.has(f)) map.set(f, word);
    forms = { of: db.handle(), key, map };
  }
  return forms.map.get(plain(text)) || null;
}
/** meaning -> word, for the options of older practice questions. */
function wordsByMeaning() {
  const T = require("./today")._internal;
  const cache = {};
  const map = new Map();
  for (const w of db.getAllWords()) {
    const info = T.infoFor(w, cache);
    if (info && !map.has(plain(info.meaning))) map.set(plain(info.meaning), w.word);
  }
  return map;
}
const headword = (w) => String(w || "").replace(/\(.*?\)/g, "").trim();

/**
 * Answers given before v48, or on a device with an older version: what is missing
 * is worked out once from the answer and its question. Returns how many.
 */
function fill() {
  const d = db.handle();
  const rows = d.prepare(`SELECT id, exam_id, question_type, question_index, user_answer, correct, idk, skill, difficulty, error_type, word_id FROM word_events WHERE source IS NULL`).all();
  if (!rows.length) return 0;
  const exams = new Map();
  const question = (e) => {
    if (e.exam_id == null || e.question_index == null) return null;
    if (!exams.has(e.exam_id)) {
      const x = db.getExamById(e.exam_id);
      exams.set(e.exam_id, x ? x.questions : []);
    }
    return exams.get(e.exam_id)[e.question_index] || null;
  };
  let meanings = null;
  const found = rows.map((e) => {
    const t = String(e.question_type || "");
    const q = question(e);
    let mixed = null;
    if (!e.correct && !e.idk && e.user_answer && e.user_answer !== NOT_KNOWN) {
      if (t === "today:choose_word") mixed = e.user_answer;
      else if (t === "today:choose_meaning" || t === "today:listen_meaning") mixed = (meanings = meanings || wordsByMeaning()).get(plain(e.user_answer)) || null;
      else if (/^(today:(recall|listen_gap|dictation)|check:)/.test(t)) mixed = wordFor(e.user_answer);
      else mixed = mixedInExam(q, e.user_answer);
    }
    const own = db.getWordById(e.word_id);
    if (mixed && own && plain(mixed) === plain(headword(own.word))) mixed = null;
    return [sourceOf(e), aspectOfOld(e, q), mixed, e.id];
  });
  const set = d.prepare(`UPDATE word_events SET source = ?, aspect = COALESCE(aspect, ?), mixed = COALESCE(mixed, ?) WHERE id = ?`);
  d.exec("SAVEPOINT learner_fill");
  try {
    for (const x of found) set.run(...x);
    d.exec("RELEASE learner_fill");
  } catch (err) {
    d.exec("ROLLBACK TO learner_fill");
    d.exec("RELEASE learner_fill");
    throw err;
  }
  return rows.length;
}

// ------------------------------------------------------------ the profile

let cache = { key: "", of: null, value: null };
/** The learner's profile as it is now. Worked out again only when something has changed. */
function profile() {
  const key = () => `${db.changes()}|${Math.floor(Date.now() / 3600000)}`;
  if (cache.of === db.handle() && cache.key === key()) return cache.value;
  try {
    fill();
  } catch (e) {
    require("./logger").warn("learner", `Older answers could not be completed: ${e.message}`);
  }
  let value;
  try {
    value = build();
  } catch (e) {
    // The practice must go on, whatever is in the log.
    require("./logger").error("learner", `The learner's profile could not be worked out: ${e.message}`, e.stack);
    value = cache.of === db.handle() && cache.value ? cache.value : nothingKnown();
  }
  cache = { of: db.handle(), key: key(), value };
  return value;
}

/** The profile of someone without a single answer. */
const nothingKnown = () => ({
  at: new Date().toISOString(),
  first: null,
  answers: 0,
  all: 0,
  areas: Object.fromEntries(AREAS.map((id) => [id, { id, known: false, rate: 80, n: 0, wrong: 0, mixed: 0, weight: 0, trend: "same", at: null, weeks: Array(WEEKS).fill(null), examples: [] }])),
  words: new Map(),
  healed: [],
  mixUps: [],
  grammar: [],
  spelling: [],
  writing: { texts: 0, words: 0, per100: null, before: null, quarter: { texts: 0, words: 0, per100: null } },
  sure: { n: 0, wrong: 0, words: new Map(), share: null },
  guess: { n: 0, right: 0, share: null },
  idk: null,
  speed: {},
  skips: {},
  slowAudio: null,
  synonyms: [],
  hours: null,
  level: { step: 2, name: LEVELS[2], why: [] },
  newWords: { most: 5, share: null, n: 0 },
  hard: [],
  focus: [],
});

const isTyped = (t) => /^(today:(recall|listen_gap|dictation|copy)|check:)/.test(t || "");
const WRITTEN = /^(error_correction|writing|sheet:|today:write_text|today:use_sentence)/;
const ARROW = /[“"]([^“”"\n]{1,60})[”"] → [“"]([^“”"\n]{1,60})[”"]/;

/** What was wrong and what is right, short enough to show: [wrong, right], or null. */
function exampleOf(e) {
  // (a definition that was chosen shows nothing: the word it belongs to does)
  if (e.idk || /^today:(spot|choose_|listen_meaning)|^definitions/.test(e.type)) return null;
  const m = WRITTEN.test(e.type) || /:task$/.test(e.type) ? ARROW.exec(e.note || "") : null;
  if (m) return [m[1], m[2]];
  if (WRITTEN.test(e.type) || !e.typed || !e.answer || e.typed.length > 70 || e.answer.length > 70 || e.typed === e.answer) return null;
  return [e.typed, e.answer];
}
/** The same pair only once. */
const once = (list) => list.filter((x, i) => x && list.findIndex((y) => y && y[0] === x[0] && y[1] === x[1]) === i);

function build() {
  const now = Date.now();
  const d = db.handle();
  const since = new Date(now - LOOK_BACK * DAY).toISOString();
  const words = db.getAllWords();
  const byId = new Map(words.map((w) => [w.id, w]));
  const language = lang();
  const age = (at) => Math.max(0, (now - Date.parse(at)) / DAY);
  const fade = (days, half) => Math.pow(0.5, days / half);
  const seen = new Map();
  const bare = (t) => (seen.has(t) ? seen.get(t) : (seen.set(t, plain(t)), seen.get(t)));
  const own = new Map(words.map((w) => [w.id, headword(w.word)]));

  const answers = d
    .prepare(
      `SELECT id, word_id, question_type AS type, substr(user_answer, 1, 160) AS typed, correct, substr(correct_answer, 1, 160) AS answer, substr(explanation, 1, 300) AS note,
              error_type AS error, created_at AS at, skill, rating, idk, confidence, source, aspect, ms, mixed
       FROM word_events WHERE voided = 0 AND created_at >= ? ORDER BY created_at, id`
    )
    .all(since)
    .filter((e) => byId.has(e.word_id));
  for (const e of answers) {
    e.type = String(e.type || "");
    e.age = age(e.at);
    e.day = dayKey(e.at);
  }
  const log = d.prepare(`SELECT * FROM learner_log WHERE voided = 0 AND created_at >= ? ORDER BY created_at, id`).all(since);

  // ---- the areas: how much goes right, the newest answers first
  const areas = Object.fromEntries(AREAS.map((id) => [id, { id, w: 0, v: 0, n: 0, wrong: 0, mixed: 0, now: [0, 0], then: [0, 0], last: null, slips: [], weeks: Array.from({ length: WEEKS }, () => [0, 0]) }]));
  const count = (id, e, value, part = 1) => {
    const a = areas[id];
    const w = part * fade(e.age, HALF);
    a.w += w;
    a.v += w * value;
    a.last = e.at;
    if (e.age <= LATELY && part === 1) {
      a.n++;
      if (value < 0.5) a.wrong++, (a.mixed += e.mixed ? 1 : 0);
    }
    const week = Math.floor(e.age / 7);
    if (week < WEEKS) (a.weeks[WEEKS - 1 - week][0] += part), (a.weeks[WEEKS - 1 - week][1] += part * value);
    const span = e.age <= 14 ? a.now : e.age <= 56 ? a.then : null;
    if (span) (span[0] += part), (span[1] += part * value);
    if (value < 0.5) a.slips.push(e);
  };
  const valueOf = (e) => (e.correct ? (Number(e.rating) === 2 ? 0.75 : 1) : Number(e.rating) === 2 ? 0.5 : 0);

  // ---- one word at a time: what went wrong, and what went right since then
  const spelled = []; // misspellings: { at, right, typed }
  const perWord = new Map();
  const wordOf = (id) => perWord.get(id) || perWord.set(id, { id, wrong: [], right: [], slow: 0, tries: 0 }).get(id);
  const times = {}; // the time of right answers, per kind of question
  const sure = { n: 0, wrong: 0, words: new Map() }; // words: the ones that were sure and wrong, with the part
  const guess = { n: 0, right: 0 };
  let idk = 0;
  let lately = 0;

  for (const e of answers) {
    const area = AREAS.includes(e.aspect) ? e.aspect : "use";
    const x = wordOf(e.word_id);
    const self = bare(own.get(e.word_id));
    let near = isTyped(e.type) && !!e.correct && e.skill !== "spelling" && !!e.typed && !!e.answer && bare(e.typed) !== bare(e.answer) && bare(e.typed) !== self;
    if (near || (e.skill === "spelling" && !e.correct)) {
      // Before v48 "adapt" for "adopt" was taken for a spelling mistake.
      const other = wordFor(e.typed);
      if (other && bare(headword(other)) !== self) {
        near = false;
        if (e.skill === "spelling") continue;
        Object.assign(e, { mixed: other, correct: 0, rating: 1 });
      }
    }
    // A slip of spelling; the other typed questions log their spelling apart.
    const slip = near && /^(today:recall_cued|check:)/.test(e.type);
    const value = valueOf(e);
    if (e.source !== "chat") {
      count(area, e, value);
      // The exact mistake may belong to another part (a wrong preposition in a text).
      const more = !e.correct && !e.idk && OF_ERROR[e.error];
      if (more && more !== area) count(more, e, 0, 0.5);
      // Typed with its first letter given: the spelling is not logged apart.
      if (e.type === "today:recall_cued" && e.correct) count("spelling", e, near ? 0 : 1, 0.5);
      if (e.age <= LATELY && e.skill !== "spelling") {
        lately++;
        if (e.idk) idk++;
        else if (e.confidence === "sure") {
          sure.n++;
          if (value === 0) sure.wrong++, sure.words.set(e.word_id, area);
        } else if (e.confidence === "guess") guess.n++, (guess.right += e.correct ? 1 : 0);
        if (e.ms && e.correct && e.type.startsWith("today:")) (times[e.type] = times[e.type] || []).push(e.ms);
      }
    }
    if (slip || (e.skill === "spelling" && !e.correct)) spelled.push({ age: e.age, at: e.at, right: e.answer, typed: e.typed, id: e.word_id });
    if (value >= 0.7) x.right.push({ area, day: e.day, at: e.at });
    else x.wrong.push({ area: (!e.idk && OF_ERROR[e.error]) || area, e, part: e.idk ? 0.7 : value === 0.5 ? 0.6 : 1 });
    if (slip) x.wrong.push({ area: "spelling", e, part: 0.7 });
    else if (e.type === "today:recall_cued" && e.correct) x.right.push({ area: "spelling", day: e.day, at: e.at });
  }
  const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const speed = Object.fromEntries(Object.entries(times).filter(([, l]) => l.length >= 10).map(([t, l]) => [t, Math.round(median(l))]));
  for (const e of answers) if (e.ms && e.correct && speed[e.type] && e.ms > 9000 && e.ms > 2.2 * speed[e.type] && e.age <= LATELY) wordOf(e.word_id).slow++;
  // Still wrong when it was asked again.
  for (const r of log) if (r.kind === "repeat" && r.correct === 0 && byId.has(r.word_id) && age(r.created_at) <= LATELY) wordOf(r.word_id).tries++;

  const wordTrouble = new Map();
  const healed = new Set(); // words with something that went wrong lately and is right again
  for (const x of perWord.values()) {
    const by = new Map();
    for (const m of x.wrong) {
      const t = by.get(m.area) || by.set(m.area, { area: m.area, n: 0, sum: 0, e: null, last: null }).get(m.area);
      t.n++;
      t.sum += m.part * fade(m.e.age, HALF_WORD);
      t.last = m.e;
      if (exampleOf(m.e)) t.e = m.e;
    }
    const list = [];
    for (const t of by.values()) {
      const days = new Set(x.right.filter((r) => r.at > t.last.at && HEALS[t.area].includes(r.area)).map((r) => r.day)).size;
      const weight = Math.min(1.5, t.sum) * HEALED[Math.min(2, days)];
      if (days >= 2 && t.last.age <= LATELY) healed.add(x.id);
      if (weight >= 0.1) list.push({ area: t.area, weight: round(weight), n: t.n, at: t.last.at, healing: days > 0, example: t.e && exampleOf(t.e), note: (t.e || t.last).note || "", mixed: t.last.mixed || "" });
    }
    list.sort((a, b) => b.weight - a.weight);
    if (list.some((t) => t.weight >= 0.3)) healed.delete(x.id);
    if (list.length || x.slow > 1 || x.tries > 1) wordTrouble.set(x.id, { id: x.id, word: own.get(x.id), weight: round(list.reduce((n, t) => n + t.weight, 0)), list, slow: x.slow, tries: x.tries });
  }

  // ---- words taken for each other
  const pairs = new Map();
  const typedInstead = new Map(); // a wrong word that is not one of the learner's own counts from the second time
  for (const e of answers) {
    if (e.correct || e.idk || e.skill === "spelling") continue;
    let other = e.mixed;
    if (!other && isTyped(e.type) && /^[\p{L}][\p{L}' -]{2,30}$/u.test(e.typed || "")) {
      const k = `${e.word_id}|${bare(e.typed)}`;
      typedInstead.set(k, (typedInstead.get(k) || 0) + 1);
      if (typedInstead.get(k) > 1) other = e.typed;
    }
    if (!other) continue;
    const a = own.get(e.word_id);
    const b = headword(other);
    if (!b || bare(a) === bare(b)) continue;
    const key = [bare(a), bare(b)].sort().join("|");
    const p = pairs.get(key) || pairs.set(key, { a, b, id: e.word_id, n: 0, sum: 0, at: "", asked: 0 }).get(key);
    p.n++;
    p.sum += fade(e.age, HALF_WORD);
    p.at = e.at;
    p.asked = e.word_id;
  }
  const mixUps = [];
  for (const p of pairs.values()) {
    const name = wordFor(p.b);
    const other = name && words.find((w) => w.word === name && w.id !== p.id);
    // Told apart: the word it went wrong with was right on later days.
    const days = new Set(((perWord.get(p.asked) || {}).right || []).filter((r) => r.at > p.at && HEALS.meaning.includes(r.area)).map((r) => r.day)).size;
    const weight = Math.min(2, p.sum) * HEALED[Math.min(2, days)];
    if (weight >= 0.1) mixUps.push({ a: p.a, b: p.b, id: p.id, other: other ? other.id : null, n: p.n, at: p.at, weight: round(weight), healing: days > 0 });
  }
  mixUps.sort((x, y) => y.weight - x.weight || y.n - x.n);

  // ---- grammar: mistakes found in the learner's own texts, and answers about them
  require("./mistakes").handle();
  const found = d.prepare(`SELECT topic_key, wrong_part, fix_part, created_at FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND created_at >= ? ORDER BY created_at, id`).all(since);
  const states = new Map(d.prepare(`SELECT id, topic_key, status, due, reopened FROM mistake_topics`).all().map((t) => [t.topic_key, t]));
  const texts = d.prepare(`SELECT created_at, words, errors FROM writing_log WHERE created_at >= ? ORDER BY created_at`).all(since);
  const byTopic = new Map();
  for (const m of found) {
    const t = byTopic.get(m.topic_key) || byTopic.set(m.topic_key, { key: m.topic_key, n: 0, month: 0, before: 0, sum: 0, at: "", examples: [], asked: 0, right: 0 }).get(m.topic_key);
    const days = age(m.created_at);
    t.n++;
    t.sum += fade(days, HALF);
    if (days <= 30) t.month++;
    else if (days <= 60) t.before++;
    t.at = m.created_at;
    t.examples.unshift([m.wrong_part, m.fix_part]);
    if (m.topic_key === "spelling") spelled.push({ age: days, at: m.created_at, right: m.fix_part, typed: m.wrong_part });
  }
  for (const r of log) {
    const t = r.kind === "topic" && byTopic.get(r.topic);
    if (!t || (r.n || 1) > 1) continue; // (only the first try says something)
    t.asked++;
    t.right += r.correct ? 1 : 0;
    t.sum += (r.correct ? -0.35 : 0.35) * fade(age(r.created_at), HALF);
    if (!r.correct && r.created_at > t.at) t.at = r.created_at;
  }
  const grammar = [];
  for (const t of byTopic.values()) {
    const std = fixed.get(t.key);
    const st = states.get(t.key) || {};
    if (!std || t.key === "other") continue;
    grammar.push({
      key: t.key, id: st.id || null, title: std.title, rule: std.rule, category: std.category, area: AREA_OF_CATEGORY[std.category] || null,
      fixed: st.status === "fixed", due: st.status === "open" && (!st.due || st.due <= dayKey(now)),
      n: t.n, month: t.month, before: t.before, at: t.at, asked: t.asked, right: t.right,
      weight: st.status === "fixed" ? 0 : round(Math.max(0, t.sum)), examples: once(t.examples).slice(0, 4),
    });
  }
  grammar.sort((a, b) => b.weight - a.weight);

  // ---- own texts
  const written = (from, to) => {
    const list = texts.filter((t) => age(t.created_at) < from && age(t.created_at) >= to);
    const n = list.reduce((s, t) => s + t.words, 0);
    return { texts: list.length, words: n, per100: n >= 30 ? round((100 * list.reduce((s, t) => s + t.errors, 0)) / n, 1) : null };
  };
  const writing = { ...written(30, 0), before: written(90, 30).per100, quarter: written(90, 0) };

  // ---- kinds of misspelling
  const kinds = new Map();
  for (const s of spelled) {
    if (!s.right || !s.typed) continue;
    for (const id of slips.kinds(s.right, s.typed, language)) {
      const k = kinds.get(id) || kinds.set(id, { id, title: slips.titleOf(id, language), n: 0, sum: 0, at: "", examples: [], ids: [] }).get(id);
      if (s.age <= LATELY) k.n++;
      if (s.id && !k.ids.includes(s.id)) k.ids.push(s.id);
      k.sum += fade(s.age, HALF);
      k.at = s.at;
      if (!k.examples.some(([, r]) => bare(r) === bare(s.right))) k.examples.unshift([s.typed, s.right]);
    }
  }
  const spelling = [...kinds.values()].map(({ sum, ...k }) => ({ ...k, weight: round(sum), examples: k.examples.slice(0, 4) })).sort((a, b) => b.weight - a.weight);

  // ---- the areas, finished
  const done = {};
  for (const a of Object.values(areas)) {
    const [n1, v1] = a.now;
    const [n2, v2] = a.then;
    const step = n1 >= 6 && n2 >= 6 ? v1 / n1 - v2 / n2 : 0;
    done[a.id] = {
      id: a.id,
      known: a.n >= MIN_ANSWERS,
      rate: Math.round((100 * (a.v + 2 * 0.8)) / (a.w + 2)),
      n: a.n,
      wrong: a.wrong,
      mixed: a.mixed,
      weight: round(a.w),
      trend: step >= 0.1 ? "up" : step <= -0.1 ? "down" : "same",
      at: a.last,
      weeks: a.weeks.map(([n, v]) => (n >= 3 ? Math.round((100 * v) / n) : null)),
      examples: once(a.slips.slice(-60).reverse().map(exampleOf)).slice(0, 4),
    };
  }

  const value = {
    at: new Date(now).toISOString(),
    first: answers.length ? answers[0].at : null,
    answers: lately,
    all: answers.length,
    areas: done,
    words: wordTrouble,
    healed: [...healed].map((id) => own.get(id)),
    mixUps,
    grammar,
    spelling,
    writing,
    sure: { ...sure, share: sure.n >= 20 ? round(sure.wrong / sure.n) : null },
    guess: { ...guess, share: guess.n >= 10 ? round(guess.right / guess.n) : null },
    idk: lately >= 20 ? round(idk / lately) : null,
    speed,
    skips: log.filter((r) => r.kind === "skip" && age(r.created_at) <= 30).reduce((n, r) => ((n[r.item] = (n[r.item] || 0) + 1), n), {}),
    slowAudio: slowAudio(log, answers, age),
    synonyms: log.filter((r) => r.kind === "synonym" && age(r.created_at) <= LATELY && byId.has(r.word_id)).map((r) => [r.answer, own.get(r.word_id)]),
    hours: hoursOf(answers),
  };
  value.level = levelOf(value, words);
  value.newWords = newWordsOf(answers);
  value.hard = hardWords(words);
  value.focus = focusOf(value);
  return value;
}

/** How often a sentence had to be played slowly. */
function slowAudio(log, answers, age) {
  const n = answers.filter((e) => e.aspect === "listening" && e.age <= 30).length;
  const slow = new Set(log.filter((r) => r.kind === "help" && r.item === "slow" && age(r.created_at) <= 30).map((r) => r.created_at)).size;
  return n >= 10 ? round(Math.min(1, slow / n)) : null;
}

/** When the learner answers best; null while there is no clear difference. */
function hoursOf(answers) {
  const parts = { morning: [0, 0], afternoon: [0, 0], evening: [0, 0] };
  for (const e of answers) {
    if (!["daily", "extra"].includes(e.source) || e.skill === "spelling" || e.age > 90) continue;
    const h = new Date(e.at).getHours();
    const p = parts[h >= 4 && h < 12 ? "morning" : h >= 12 && h < 18 ? "afternoon" : "evening"];
    p[0]++;
    p[1] += e.correct ? 1 : 0;
  }
  const list = Object.entries(parts).filter(([, [n]]) => n >= 40).map(([id, [n, r]]) => ({ id, n, rate: Math.round((100 * r) / n) }));
  if (list.length < 2) return null;
  list.sort((a, b) => b.rate - a.rate);
  return list[0].rate - list[list.length - 1].rate >= 8 ? { best: list[0], worst: list[list.length - 1] } : null;
}

// ------------------------------------------------------------ the level of what the AI writes

const LEVELS = ["A2–B1", "B1", "B2", "B2–C1", "C1"];
/**
 * How hard sentences for this learner should be. It goes by how common the words
 * are that the learner works on, the mistakes in the learner's own texts, the
 * length of the sentences the learner writes, and the last exams.
 */
function levelOf(p, words) {
  const met = words.filter((w) => w.times_tested > 0 && w.freq_band >= 1);
  const list = met.length >= 10 ? met : words.filter((w) => w.freq_band >= 1);
  const why = [];
  let x = 2;
  if (list.length >= 5) {
    const mean = list.reduce((s, w) => s + Math.min(5, w.freq_band), 0) / list.length;
    x = [0.6, 1.4, 2.2, 2.9, 3.3][Math.min(4, Math.max(0, Math.round(mean) - 1))] * 0.6 + (0.6 + (mean - 1) * 0.68) * 0.4;
    why.push("words");
  }
  const q = p.writing.quarter;
  if (q.words >= 120) {
    x += q.per100 < 2 ? 0.7 : q.per100 < 5 ? 0.3 : q.per100 < 9 ? -0.1 : q.per100 < 14 ? -0.6 : -1.1;
    why.push("writing");
    const s = sentenceLength();
    if (s) x += s > 17 ? 0.2 : s < 9 ? -0.3 : 0;
    p.writing.sentence = s;
  }
  const exams = db.getExams().filter((e) => e.status === "graded" && e.score != null).slice(0, 5);
  if (exams.length >= 2) {
    const avg = exams.reduce((s, e) => s + e.score, 0) / exams.length;
    x += avg >= 85 ? 0.4 : avg <= 55 ? -0.5 : 0;
    p.exams = { n: exams.length, average: Math.round(avg) };
    why.push("exams");
  } else if (p.areas.meaning.known && p.areas.recall.known) {
    const r = (p.areas.meaning.rate + p.areas.recall.rate) / 2;
    x += r >= 92 ? 0.3 : r <= 62 ? -0.4 : 0;
    why.push("practice");
  }
  const step = Math.max(0, Math.min(4, Math.round(x)));
  return { step, name: LEVELS[step], why };
}
/** Words per sentence in the last marked texts. */
function sentenceLength() {
  require("./writing").handle();
  const rows = db.handle().prepare(`SELECT text FROM checked_texts ORDER BY created_at DESC LIMIT 12`).all();
  let n = 0;
  let w = 0;
  for (const { text } of rows)
    for (const s of String(text).split(/[.!?]+(?:\s|$)|\n+/)) {
      const c = s.split(/\s+/).filter(Boolean).length;
      if (c >= 3) n++, (w += c);
    }
  return n >= 5 ? Math.round(w / n) : null;
}

/** How many new words a day are good now (5 at most): by how many are still known on the next day. */
function newWordsOf(answers) {
  const first = new Map();
  let n = 0;
  let ok = 0;
  for (const e of answers) {
    if (e.source === "chat" || e.skill === "spelling") continue;
    const f = first.get(e.word_id);
    if (!f) first.set(e.word_id, { day: e.day, next: false });
    else if (!f.next && e.day !== f.day) {
      f.next = true;
      if (e.age <= 28) n++, (ok += e.correct ? 1 : 0);
    }
  }
  const share = n >= 10 ? ok / n : null;
  return { most: share == null || share >= 0.7 ? 5 : share >= 0.55 ? 4 : 3, share: share == null ? null : round(share), n };
}

/** Words forgotten three times or more, the worst first. */
function hardWords(words) {
  const by = {};
  for (const r of db.getAllSkills()) by[r.word_id] = (by[r.word_id] || 0) + (r.lapses || 0);
  return words.filter((w) => by[w.id] >= 3).map((w) => ({ id: w.id, word: w.word, lapses: by[w.id] })).sort((a, b) => b.lapses - a.lapses);
}

// ------------------------------------------------------------ what is needed most

const WANTED = { meaning: 90, recall: 86, listening: 86, spelling: 88, preposition: 86, collocation: 85, form: 85, register: 85, use: 84 };
const upTo = (most, x, half) => most * (1 - Math.exp(-x / half)); // more evidence counts more, but less and less
/**
 * Everything that is weak now, the most important first. An entry needs enough
 * answers behind it; what goes right again sinks and disappears by itself.
 */
function focusOf(p) {
  const out = [];
  const add = (kind, key, score, data) => score >= 8 && out.push({ kind, key, score: Math.round(score), ...data });
  const mixed = p.mixUps.filter((m) => m.n >= 2 && m.weight >= 0.3);
  if (mixed.length) add("mixed", "mixed", upTo(56, mixed.reduce((n, m) => n + m.weight, 0), 2.2), { pairs: mixed.slice(0, 6), n: mixed.length });
  for (const a of Object.values(p.areas)) {
    if (!a.known) continue;
    // Meanings that are wrong only because two words are mixed up: said above.
    if (a.id === "meaning" && mixed.length && a.mixed >= a.wrong / 2) continue;
    const lack = WANTED[a.id] - a.rate;
    // Mistakes of the same kind in own texts speak for it too.
    const same = p.grammar.filter((t) => t.area === a.id && t.weight >= 0.6);
    if (lack > 3) add("area", a.id, 1.6 * (lack + Math.min(12, 6 * same.reduce((n, t) => n + t.weight, 0))) * (a.weight / (a.weight + 4)) * (a.trend === "up" ? 0.8 : a.trend === "down" ? 1.15 : 1), { rate: a.rate, n: a.n, wrong: a.wrong, trend: a.trend, examples: a.examples });
  }
  for (const t of p.grammar) if (t.weight >= 0.7 && t.n >= 2 && t.key !== "spelling") add("grammar", t.key, upTo(60, t.weight, 3.5), { id: t.id, title: t.title, rule: t.rule, n: t.n, month: t.month, before: t.before, at: t.at, due: t.due, examples: t.examples });
  const habit = p.spelling.find((k) => k.n >= 3 && k.weight >= 1.2 && !["other", "missing", "extra"].includes(k.id));
  if (habit) add("spelling", habit.id, upTo(42, habit.weight, 5), { title: habit.title, n: habit.n, examples: habit.examples });
  if (p.sure.share != null && p.sure.share >= 0.15) add("sure", "sure", 110 * (p.sure.share - 0.08), { n: p.sure.n, wrong: p.sure.wrong, share: p.sure.share });
  if (p.hard.length) add("hard", "hard", 8 + 3 * Math.min(7, p.hard.length), { words: p.hard.slice(0, 6), n: p.hard.length });
  out.sort((x, y) => y.score - x.score);
  // The area "spelling" and the habit behind it say the same: the habit is more exact.
  return habit ? out.filter((f) => !(f.kind === "area" && f.key === "spelling")) : out;
}

// ------------------------------------------------------------ questions of the other parts of the app

/** What went wrong with a word and is not healed yet: { weight, list, slow, tries }. */
const ofWord = (id) => profile().words.get(id) || { id, weight: 0, list: [], slow: 0, tries: 0 };
/** The word it is taken for again and again, or null: { id, word }. */
function rivalOf(id) {
  const m = profile().mixUps.find((x) => x.weight >= 0.3 && ((x.id === id && x.other != null) || x.other === id));
  if (!m) return null;
  return m.id === id ? { id: m.other, word: m.b, n: m.n } : { id: m.id, word: m.a, n: m.n };
}
/** The parts of using a word that went wrong, the worst first: ["preposition", …]. */
const weakUse = (id) => ofWord(id).list.filter((t) => ["preposition", "collocation", "form", "meaning"].includes(t.area) && t.weight >= 0.2).map((t) => t.area);

/** Which kinds of daily questions a word needs now: { choose, type, listen, send, text }, 0 to about 1. */
function needsOf(id) {
  const out = { choose: 0, type: 0, listen: 0, send: 0, text: 0 };
  const to = { meaning: ["choose"], recall: ["type"], spelling: ["type"], listening: ["listen"], preposition: ["send", "text"], collocation: ["send", "text"], register: ["send"], form: ["text", "type"], use: ["text", "send"] };
  for (const t of ofWord(id).list) for (const k of to[t.area] || []) out[k] = Math.min(1, out[k] + t.weight);
  return out;
}

/**
 * Up to two questions of the day move from what the learner is best at to what is
 * weakest: { from: "choose", to: "listen", n: 2 } or null.
 */
function leaning() {
  const p = profile();
  const of = { choose: ["meaning"], type: ["recall", "spelling"], listen: ["listening"], use: ["use", "register", "collocation", "preposition"] };
  const rate = {};
  for (const [part, ids] of Object.entries(of)) {
    const known = ids.map((id) => p.areas[id]).filter((a) => a.known);
    const n = known.reduce((s, a) => s + a.n, 0);
    if (n >= 15) rate[part] = known.reduce((s, a) => s + a.rate * a.n, 0) / n;
  }
  const parts = Object.keys(rate).sort((a, b) => rate[a] - rate[b]);
  const from = parts.filter((x) => x === "choose" || x === "type").pop();
  const to = parts[0];
  if (!from || !to || from === to || rate[from] < 70 || rate[from] - rate[to] < 10) return null;
  return { from, to, n: rate[from] - rate[to] >= 18 ? 2 : 1 };
}

/** Mistake patterns that are still there: the ones of exams, checked against every later answer. */
function patterns(limit = 60) {
  const p = profile();
  const all = db.getPatterns(400);
  const words = db.getAllWords();
  const byWord = new Map(words.map((w) => [w.word_lower, w]));
  const byId = new Map(words.map((w) => [w.id, w]));
  const out = [];
  const covered = new Set();
  for (const x of all) {
    const w = x.word && byWord.get(String(x.word).toLowerCase());
    if (!w) {
      if (x.wrong_count > x.right_count && !(x.word && !w)) out.push({ ...x, weight: Math.min(1, 0.3 * (x.wrong_count - x.right_count)) });
      continue;
    }
    const m = /: (meaning|form|collocation|preposition|grammar|spelling)$/.exec(x.pattern_key);
    const area = m ? OF_ERROR[m[1]] : /^meaning of "|" mixed up with "/.test(x.pattern_key) ? "meaning" : null;
    const t = ofWord(w.id).list.filter((y) => (area ? y.area === area : ["preposition", "collocation", "form", "use"].includes(y.area)))[0];
    if (!t || t.weight < 0.25) continue; // it went right since then
    covered.add(`${w.id}|${t.area}`);
    out.push({ ...x, area: t.area, weight: t.weight });
  }
  // What went wrong with a word outside the exams.
  for (const y of p.words.values())
    for (const t of y.list) {
      if (t.weight < 0.45 || covered.has(`${y.id}|${t.area}`) || !["preposition", "collocation", "form"].includes(t.area)) continue;
      const [wrong, right] = t.example || ["", ""];
      out.push({ id: null, pattern_key: `${y.word}: ${t.area}`, word: byId.get(y.id).word, area: t.area, rule: t.note, example_wrong: wrong, example_right: right, wrong_count: t.n, right_count: 0, last_seen: t.at, weight: t.weight });
    }
  return out.sort((a, b) => b.weight - a.weight).slice(0, limit);
}

// ------------------------------------------------------------ for the pages

/** How a need can be trained: a round on Today, an exam, or Fix my mistakes. */
function trainedBy(f) {
  const off = require("./account").isOff;
  if (f.kind === "grammar") return f.id && !off("mistakes") ? "fix" : "";
  if (f.kind !== "area" || ["meaning", "recall", "listening", "spelling"].includes(f.key)) return "round";
  // Style: the messages that the AI made for the practice, when there are enough.
  const bank = require("./practiceBank");
  if (f.key === "register" && db.getAllWords().filter((w) => w.practice_json && bank.get(w).send.length).length >= 5) return "round";
  return off("exam") ? "" : "exam";
}

/** The needs that are shown: three, each of another kind as long as there are so many. */
function top(p = profile(), most = 3) {
  const kind = (f) => (f.kind === "area" ? f.key : f.kind);
  const first = p.focus.filter((f, i) => p.focus.findIndex((x) => kind(x) === kind(f)) === i);
  return [...first, ...p.focus.filter((f) => !first.includes(f))].slice(0, most);
}

/** What Progress shows: the needs, the parts of knowing a word, and what else is known. */
function overview() {
  const p = profile();
  const pace = require("./memory").pace();
  return {
    answers: p.answers,
    level: p.level.why.length ? p.level.name : null,
    focus: top(p).map((f) => ({ ...f, train: trainedBy(f), words: f.words && f.words.map((w) => headword(w.word)) })),
    areas: AREAS.map((id) => p.areas[id]).map(({ id, known, rate, n, wrong, trend, weeks }) => ({ id, known, rate, n, wrong, trend, weeks })),
    better: {
      healed: p.healed.length,
      words: p.healed.slice(-6).reverse(),
      topics: p.grammar.filter((t) => t.fixed || (t.before >= 2 && t.month < t.before)).slice(0, 3).map((t) => ({ title: t.title, fixed: t.fixed, month: t.month, before: t.before })),
    },
    mixUps: p.mixUps.filter((m) => m.n >= 2).slice(0, 4).map(({ a, b, n, healing }) => ({ a, b, n, healing })),
    spelling: p.spelling.filter((k) => k.n >= 3 && !["other", "missing", "extra"].includes(k.id)).slice(0, 2).map(({ title, n, examples }) => ({ title, n, example: examples[0] })),
    grammar: p.grammar.filter((t) => !t.fixed && t.weight >= 0.5).slice(0, 3).map(({ title, month, examples }) => ({ title, month, example: examples[0] })),
    writing: p.writing.per100 != null ? { per100: p.writing.per100, before: p.writing.before } : null,
    sure: p.sure.share != null ? { n: p.sure.n, wrong: p.sure.wrong } : null,
    pace: Math.abs(pace - 1) >= 0.08 ? Math.round((pace - 1) * 100) : 0,
    hours: p.hours,
    coach: require("./coach").current(),
  };
}

module.exports = {
  overview,
  top,
  AREAS,
  LEVELS,
  MIN_ANSWERS,
  profile,
  fill,
  aspectOfQuestion,
  mixedInExam,
  wordFor,
  ofWord,
  rivalOf,
  weakUse,
  needsOf,
  leaning,
  patterns,
  _internal: { build, focusOf, levelOf, nothingKnown },
};
