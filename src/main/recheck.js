// v39: corrections from before the second check are looked at again, once.
// A small step at a time, whenever the AI can be reached (every 30 seconds):
//   1. the short texts that are still shown on Today are marked again;
//   2. the other sentences behind "New mistakes" get a new, checked list of
//      mistakes, filed under the fixed topics;
//   3. words that were marked as used wrongly are looked at once more, and their
//      memory is repaired where the learner had used them correctly;
//   4. the exams' mistake patterns are built again from the exams themselves.
// The old entries stay in the database (dismissed = 2). What changed is shown on
// the New mistakes page. The same steps take care of texts whose second check
// failed, and of entries that a device with an older version adds.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const writing = require("./writing");
const mistakes = require("./mistakes");
const today = require("./today");
const memory = require("./memory");
const logger = require("./logger");

const KEY = "recheck_v39";
const WRITING_TYPES = ["today:use_sentence", "today:write_text", "sheet:sentence", "writing"];
const COUNTER = { form: "err_form", grammar: "err_form", collocation: "err_collocation", preposition: "err_preposition", meaning: "err_meaning" };

const load = () => {
  try {
    return JSON.parse(db.getSetting(KEY) || "null") || {};
  } catch (e) {
    return {};
  }
};
const save = (s) => db.setSetting(KEY, JSON.stringify(s));
const same = (a, b) => {
  const [x, y] = [writing.keyOf(a).toLowerCase(), writing.keyOf(b).toLowerCase()];
  return !!x && !!y && (x.includes(y) || y.includes(x));
};

/** Entries without a checked text behind them, by sentence. */
function oldSentences() {
  const rows = mistakes.handle().prepare(`SELECT * FROM found_mistakes WHERE text_id IS NULL AND dismissed IN (0, 1) ORDER BY id`).all();
  const by = new Map();
  for (const r of rows) {
    const k = writing.keyOf(r.sentence);
    if (!by.has(k)) by.set(k, { text: r.sentence, source: r.source, wordId: r.word_id, word: r.word, at: r.created_at, rows: [] });
    by.get(k).rows.push(r);
  }
  return [...by.values()].filter((x) => x.text && x.rows.some((r) => r.dismissed === 0));
}

/** What the learner had said is not a mistake never comes back. */
const refused = (rows) => rows.filter((r) => r.dismissed === 1 && r.wrong_part).map((r) => [r.wrong_part, r.fix_part]);

/** The old entries of a sentence give way to the checked ones. */
function replace(old, check, s, record = true) {
  const d = db.handle();
  const live = old.rows.filter((r) => r.dismissed === 0 && r.wrong_part);
  for (const r of live) {
    const still = check.edits.some((e) => same(e.wrong, r.wrong_part) && same(e.right, r.fix_part));
    if (still) s.kept = (s.kept || 0) + 1;
    else (s.gone = s.gone || []).push({ sentence: old.text, wrong: r.wrong_part, right: r.fix_part });
  }
  for (const e of check.edits) if (!live.some((r) => same(e.wrong, r.wrong_part) && same(e.right, r.fix_part))) s.added = (s.added || 0) + 1;
  for (const r of old.rows) d.prepare(`UPDATE found_mistakes SET dismissed = 2 WHERE id = ?`).run(r.id);
  if (!record) return;
  d.prepare(`DELETE FROM writing_log WHERE created_at = ? AND source = ?`).run(old.at, old.source || "");
  mistakes.record({ source: old.source, text: old.text, check, wordId: old.wordId, word: old.word, at: old.at, quiet: true });
}

const SCHEMA = () => ({
  type: "object",
  properties: {
    texts: {
      type: "array",
      items: { type: "object", properties: { n: { type: "integer" }, mistakes: writing.mistakeSchema() }, required: ["n", "mistakes"], additionalProperties: false },
    },
  },
  required: ["texts"],
  additionalProperties: false,
});

let marked = null; // (when only the second check failed, the first answer is used again)
/** Mark several texts with one request (and one for the second check). */
async function markAgain(list) {
  const key = list.map((x) => x.text).join("\n\n");
  const data = marked && marked.key === key ? marked.data : await ai.callJson({
    feature: "writing",
    quiet: true,
    system: writing.system("mistakes_again"),
    user: list.map((x, i) => `TEXT ${i + 1}${x.word ? ` (target word: ${x.word})` : ""}\n${x.text}`).join("\n\n"),
    schema: SCHEMA(),
    maxTokens: 8000,
  });
  marked = null;
  const found = (i) => ((data && data.texts) || []).find((x) => Number(x.n) === i + 1);
  const ready = list.filter((_, i) => found(i));
  if (!ready.length) throw new Error("The AI's answer could not be read.");
  marked = { key, data };
  const checks = await writing.check(ready.map((x) => ({ text: x.text, mistakes: found(list.indexOf(x)).mistakes, source: x.source, at: x.at, not: refused(x.rows || []) })));
  if (checks.some((c) => !c.ok)) throw new Error("The second check was not possible.");
  marked = null;
  return ready.map((x, i) => ({ x, check: checks[i] }));
}

/** At most five texts, and not too long together. */
function portion(list) {
  const out = [];
  let size = 0;
  for (const x of list) {
    if (out.length && (out.length === 5 || size + x.text.length > 3500)) break;
    out.push(x);
    size += x.text.length;
  }
  return out;
}

async function shortTexts(s) {
  const item = today.oldTexts()[0];
  if (!item) return false;
  const old = oldSentences().find((x) => writing.keyOf(x.text) === writing.keyOf(item.text)) || { text: item.text, source: "today", at: item.at, rows: [] };
  const r = await today.markOldText(item, refused(old.rows));
  if (!r.check.ok) throw new Error("The second check was not possible.");
  replace(old, r.check, s);
  (s.words = s.words || []).push(...r.words);
  return true;
}

async function sentences(s) {
  const wait = writing.waiting();
  if (wait.length) {
    for (const { x, check } of await markAgain(portion(wait.map((w) => ({ id: w.id, text: w.text, source: w.source, wordId: w.word_id, word: w.word, at: w.created_at }))))) {
      mistakes.record({ source: x.source, text: x.text, check, wordId: x.wordId, word: x.word, at: x.at, quiet: true });
      writing.done(x.id);
    }
    return true;
  }
  const list = portion(oldSentences());
  if (!list.length) return false;
  for (const { x, check } of await markAgain(list)) replace(x, check, s);
  return true;
}

async function wordMarks(s) {
  const d = db.handle();
  const seen = new Set(s.seen || []);
  const list = d
    .prepare(`SELECT * FROM word_events WHERE correct = 0 AND idk = 0 AND voided = 0 AND question_type IN (${WRITING_TYPES.map(() => "?").join(",")}) ORDER BY id`)
    .all(...WRITING_TYPES)
    .filter((e) => !seen.has(e.id));
  const items = [];
  for (const e of list) {
    if (items.length === 20) break;
    const w = db.getWordById(e.word_id);
    const text = String(e.user_answer || "").trim();
    const at = w && writing.formAt(text, w.word);
    seen.add(e.id);
    if (!at) continue; // (the word was not used: that mark is right)
    const x = { start: at[0], end: at[1], wrong: text.slice(...at), right: text.slice(...at) };
    const c = writing.single(text, [], x);
    items.push({ kind: "word", word: w.word, meaning: (today._internal.infoFor(w, {}) || {}).meaning || w.note || "", sentence: `${c.head}[${x.wrong}]${c.tail}`, e, w });
  }
  if (!items.length) return false;
  const res = await writing.review(items);
  items.forEach(({ e }, i) => {
    if (!res[i] || !res[i].pass) return;
    const w = db.getWordById(e.word_id);
    d.prepare(`UPDATE word_events SET correct = 1, rating = 3, error_type = NULL, explanation = '' WHERE id = ?`).run(e.id);
    const f = { times_correct: Math.min(w.times_tested, (w.times_correct || 0) + 1) };
    const n = COUNTER[e.error_type];
    if (n && w[n] > 0) f[n] = w[n] - 1;
    db.updateWord(w.id, f);
    memory.recomputeWord(w.id);
    (s.words = s.words || []).push(w.word);
  });
  s.seen = [...seen];
  return true;
}

/** Patterns changed by an exam had taken over rules about other words. */
function patterns() {
  const examEngine = require("./examEngine");
  const d = db.handle();
  const exams = d.prepare(`SELECT id FROM exams WHERE status = 'graded' ORDER BY graded_at`).all().map((x) => db.getExamById(x.id));
  let seed = null;
  try {
    seed = require("./seed/chatHistory");
  } catch (e) {
    seed = null; // (only on the owner's PC)
  }
  const used = new Set();
  exams.forEach((x) => (x.corrections || []).forEach((c) => c && c.patternKey && used.add(String(c.patternKey).replace(/\s+/g, " ").trim().toLowerCase())));
  const imported = {};
  if (db.getSetting("import_chat_history_v1")) for (const m of (seed && seed.mistakes) || []) imported[String(m.key).replace(/\s+/g, " ").trim().toLowerCase()] = m;
  for (const p of d.prepare(`SELECT * FROM mistake_patterns`).all()) {
    if (!used.has(p.key_lower)) continue;
    d.prepare(`DELETE FROM mistake_patterns WHERE id = ?`).run(p.id);
    const m = imported[p.key_lower];
    if (m) db.recordPatternMistake({ key: m.key, rule: m.rule, word: m.word || "", exampleWrong: m.wrong, exampleRight: m.right, count: m.count || 1 });
  }
  for (const x of exams) {
    for (const c of x.corrections || []) {
      const q = c && x.questions[c.questionIndex];
      if (!q || !q.section || c.voided) continue;
      const p = examEngine.patternOf(q, c, (x.answers || [])[c.questionIndex]);
      if (!p) continue;
      const right = (c.verdict || (c.correct ? "correct" : "incorrect")) === "correct";
      if (!right) db.recordPatternMistake(p);
      else if (q.section === "error_correction") db.recordPatternSuccess(p.key);
    }
  }
}

function finish(s) {
  const ids = require("./topics").ids();
  const d = db.handle();
  for (const t of d.prepare(`SELECT id, topic_key FROM mistake_topics`).all()) if (!ids.includes(t.topic_key)) d.prepare(`DELETE FROM mistake_topics WHERE id = ?`).run(t.id);
  const words = [...new Set(s.words || [])];
  const gone = s.gone || [];
  save({ done: true, at: new Date().toISOString(), report: gone.length || words.length ? { kept: s.kept || 0, added: s.added || 0, gone: gone.slice(0, 60), words: words.slice(0, 60) } : null });
  db.setSetting("mistakes_analysis", "null");
  logger.ok("mistakes", `Older corrections checked again: ${s.kept || 0} right, ${gone.length} wrong and removed, ${s.added || 0} new; ${words.length} word(s) had been marked wrong by mistake.`);
}

let running = false;
let notBefore = 0;
let fails = 0;
/** One step. Returns true when something changed (the pages are told). */
async function step() {
  if (running || Date.now() < notBefore || !ai.isConfigured()) return false;
  const s = load();
  if (s.done && !writing.waiting().length && !oldSentences().length) return false;
  running = true;
  try {
    if (!s.patterns && !s.done) {
      patterns();
      s.patterns = true;
      save(s);
    }
    const did = (!s.done && (await shortTexts(s))) || (await sentences(s)) || (!s.done && (await wordMarks(s)));
    if (s.done) return did;
    if (did) save(s);
    else finish(s);
    fails = 0;
    return true;
  } catch (e) {
    if (!db.handle()) return false; // (the data was just replaced by newer data; the app starts again)
    fails++;
    notBefore = Date.now() + (e.offline ? 30000 : Math.min(360, 5 * 2 ** (fails - 1)) * 60000);
    if (!e.offline) logger.warn("mistakes", `Older corrections could not be checked again: ${e.message}`);
    return false;
  } finally {
    running = false;
  }
}

/** For the New mistakes page. */
function status() {
  const s = load();
  const left = s.done ? 0 : oldSentences().length;
  return { left, report: (s.done && s.report) || null };
}
function closeReport() {
  const s = load();
  if (s.report) save({ ...s, report: null });
  return { ok: true };
}

module.exports = { step, status, closeReport, _internal: { oldSentences, patterns } };
