// v22 — "New mistakes": the learner's own writing, beyond the word being tested.
//
// When the learner writes a sentence (Today, a study sheet, an exam's free
// writing, a weekly writing/speaking task) the AI marks ONLY what the question
// was built to test (its "focus") for the word's memory. Everything else it
// finds is kept here, apart from the word mistakes:
//   - kind "general": grammar, structure, another word chosen badly, spelling…
//     each with its own rule and a TOPIC from the fixed list in topics.js, which
//     groups the same kind of mistake across sentences;
//   - kind "word": something else wrong with the TESTED word, outside today's
//     focus. It does not change today's mark; the next sentence question on
//     that word focuses on it (see focusFor).
// v39: only mistakes that passed the second check are saved (writing.js), and a
// sentence is always used with its other mistakes corrected.
//
// v48: a sentence with a mistake that the learner writes again (error correction in
// exams, Fix my mistakes) is a text too: what goes wrong in it is saved as well.
//
// Topics are practised in the "Fix my mistakes" exam (successive relearning):
// a topic counts as FIXED after a good result on 3 different days; it reopens
// if the mistake shows up again in the learner's writing.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const topics = require("./topics");
const writing = require("./writing");
const logger = require("./logger");
const learner = () => require("./learner");

const CATEGORIES = [
  ["articles", "Articles (a, an, the)"],
  ["tenses", "Verb tenses"],
  ["agreement", "Subject–verb agreement"],
  ["prepositions", "Prepositions"],
  ["countability", "Countable and uncountable nouns"],
  ["word_order", "Word order"],
  ["sentence_structure", "Sentence structure"],
  ["word_choice", "Word choice"],
  ["collocation", "Collocations"],
  ["register", "Register (formal or informal)"],
  ["spelling", "Spelling"],
  ["punctuation", "Punctuation"],
  ["other_grammar", "Other grammar"],
];
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);
const categoryLabel = (id) => (id === "articles" && require("./lang").active() === "de" ? "Articles (der, die, das)" : CATEGORY_LABEL[id] || id);

// What a sentence question can check about the tested word.
const ASPECTS = {
  meaning: "the meaning",
  preposition: "the preposition that goes with it",
  collocation: "a natural word partner (collocation)",
  form: "the right word form and grammar around it",
  register: "the right register (formal or informal)",
};
const ASPECT_IDS = Object.keys(ASPECTS);

const FIX_DAYS_NEEDED = 3;
const AUTO_ANALYSE_EVERY = 10;

// ------------------------------------------------------------ storage

let ready = null;
function h() {
  const d = db.handle();
  if (ready !== d) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS found_mistakes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        category TEXT NOT NULL,
        topic_key TEXT,
        wrong_part TEXT,
        fix_part TEXT,
        rule TEXT,
        sentence TEXT,
        corrected TEXT,
        word_id INTEGER,
        word TEXT,
        new_word TEXT,
        source TEXT,
        created_at TEXT NOT NULL,
        dismissed INTEGER NOT NULL DEFAULT 0,
        resolved INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS mistake_topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic_key TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        rule TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        fix_days TEXT NOT NULL DEFAULT '[]',
        due TEXT,
        sheet_json TEXT,
        sheet_model TEXT,
        sheet_at TEXT,
        created_at TEXT NOT NULL,
        fixed_at TEXT,
        reopened INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS writing_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        source TEXT,
        words INTEGER NOT NULL,
        errors INTEGER NOT NULL
      );
    `);
    const cols = d.prepare(`PRAGMA table_info(found_mistakes)`).all().map((c) => c.name);
    // v39: which checked text the entry is from, and where in it.
    if (!cols.includes("text_id")) d.exec("ALTER TABLE found_mistakes ADD COLUMN text_id INTEGER");
    if (!cols.includes("start")) d.exec("ALTER TABLE found_mistakes ADD COLUMN start INTEGER");
    require("./merge").track(d);
    ready = d;
  }
  return d;
}

function nowIso() {
  return new Date().toISOString();
}
function dayKey(d = new Date()) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
function countWords(text) {
  return (String(text || "").match(/[A-Za-z][A-Za-z'’-]*/g) || []).length;
}
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);

// ------------------------------------------------------------ recording

/** One entry as the pages show it. */
function shown(e) {
  const t = topics.get(e.topic) || topics.get("other");
  return { wrong: e.wrong, right: e.right, rule: e.rule || t.rule, category: t.category, categoryLabel: categoryLabel(t.category), key: t.id, topic: t.title, newWord: e.newWord || "" };
}

function ensureTopic(id) {
  const d = h();
  const t = topics.get(id) || topics.get("other");
  const row = d.prepare(`SELECT * FROM mistake_topics WHERE topic_key = ?`).get(t.id);
  if (!row) d.prepare(`INSERT INTO mistake_topics (topic_key, title, category, rule, created_at) VALUES (?, ?, ?, ?, ?)`).run(t.id, t.title, t.category, t.rule, nowIso());
  else if (row.status === "fixed") {
    // The mistake is back in real writing: practise the topic again.
    d.prepare(`UPDATE mistake_topics SET status = 'open', fix_days = '[]', due = NULL, fixed_at = NULL, reopened = reopened + 1 WHERE id = ?`).run(row.id);
  }
  return t;
}

/**
 * Save the checked mistakes of one text (see writing.check).
 * @param {{source:string, text:string, check:{ok:boolean,id:number,edits:any[]}, focus?:string[], wordId?:number, word?:string, focusErrors?:number, at?:string, quiet?:boolean}} p
 *   focus: the aspects of the tested word that decided its mark; other mistakes
 *   with that word become "word" entries.
 * @returns {{issues:any[], wordIssues:any[]}} what the result page shows
 */
function record(p) {
  const c = p.check;
  if (!c.ok) {
    writing.later({ text: p.text, source: p.source, wordId: p.wordId, word: p.word, at: p.at });
    return { issues: [], wordIssues: [] };
  }
  const d = h();
  const at = p.at || nowIso();
  const isWord = (e) => !!(e.word && p.word && e.word.toLowerCase() === p.word.toLowerCase());
  const own = c.edits.filter((e) => !e.given);
  const general = own.filter((e) => !e.word);
  const about = p.wordId ? own.filter((e) => isWord(e) && !(p.focus || []).includes(e.aspect)) : [];
  const wordIssues = about.map((e) => ({ aspect: e.aspect, aspectLabel: ASPECTS[e.aspect] || e.aspect, note: writing.line(e) }));
  // The same text again: its mistakes are saved already.
  if (c.id && d.prepare(`SELECT 1 FROM found_mistakes WHERE text_id = ?`).get(c.id)) return { issues: general.map(shown).map(often), wordIssues };
  const ins = d.prepare(
    `INSERT INTO found_mistakes (kind, category, topic_key, wrong_part, fix_part, rule, sentence, corrected, word_id, word, new_word, source, created_at, text_id, start)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const put = (kind, category, key, e, note) => {
    const s = writing.single(c.text, c.edits, e);
    ins.run(kind, category, key, e.wrong, e.right, note, clip(s.wrong, 1500), clip(s.right, 1500), p.wordId || null, p.word || null, e.newWord || null, p.source || "", at, c.id, e.start);
  };
  for (const e of general) {
    const t = ensureTopic(e.topic);
    put("general", t.category, t.id, e, e.rule);
  }
  about.forEach((e, i) => put("word", e.aspect, null, e, wordIssues[i].note));
  const words = p.rewritten ? 0 : countWords(c.text); // (a given sentence is not the learner's own text)
  if (words) d.prepare(`INSERT INTO writing_log (created_at, source, words, errors) VALUES (?, ?, ?, ?)`).run(at, p.source || "", words, general.length + about.length + (p.focusErrors || 0));
  if (general.length && !p.quiet) maybeAutoAnalyse();
  return { issues: general.map(shown).map(often), wordIssues };
}

/** How often this kind of mistake was found in the last 30 days, this time included. */
function often(x) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const n = x.key && x.key !== "other" ? h().prepare(`SELECT COUNT(*) AS n FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND topic_key = ? AND created_at >= ?`).get(x.key, since).n : 0;
  return { ...x, times: n };
}

/**
 * v48: a sentence that had one mistake was written again. Other mistakes in it are
 * the learner's own and are saved like those of every text. The one that stood
 * there on purpose (given) is not one of them, also when it is still there.
 */
function recordRewritten({ source, check, given, wordId, word, aspect }) {
  const none = { issues: [], wordIssues: [] };
  if (!check || !check.ok || !check.edits.length) return none;
  const at = writing.places(check.text, given.wrong);
  const edits = check.edits.map((e) => (at.some(([a, b]) => e.start < b && a < e.end) ? { ...e, given: true } : e));
  if (edits.every((e) => e.given)) return none;
  if (at.length && !edits.some((e) => e.given)) {
    if (at.length > 1) return none;
    const [a, b] = at[0];
    edits.push({ start: a, end: b, wrong: check.text.slice(a, b), right: given.right, rule: "", topic: "other", word: "", aspect: "", newWord: "", given: true });
    edits.sort((x, y) => x.start - y.start);
  }
  const kept = writing.keep(check.text, edits, source);
  return record({ source, text: check.text, check: { ...check, id: kept.id, edits }, wordId, word, focus: aspect ? [aspect] : [], rewritten: true });
}

/** A focused check on this aspect was right: the earlier note about it is done. */
function resolveWordAspect(wordId, aspect) {
  h().prepare(`UPDATE found_mistakes SET resolved = 1 WHERE kind = 'word' AND word_id = ? AND category = ? AND resolved = 0`).run(wordId, aspect);
}

/** Aspects of a word still waiting for a focused check, most recent first. */
function openWordAspects(wordId) {
  return h()
    .prepare(`SELECT category, MAX(created_at) AS last FROM found_mistakes WHERE kind = 'word' AND word_id = ? AND resolved = 0 AND dismissed = 0 GROUP BY category ORDER BY last DESC`)
    .all(wordId)
    .map((r) => r.category);
}

/**
 * The focus of a sentence question on this word: always the meaning, plus at
 * most one detail — first one the learner got wrong before, else one taken in
 * turn from what the study sheet teaches.
 */
function focusFor(word, info) {
  const can = {
    preposition: !!(info && info.preposition),
    collocation: !!(info && info.collocation),
    form: true,
    register: ["academic", "informal"].includes(word && word.register),
  };
  let second = openWordAspects(word.id).find((a) => a !== "meaning" && can[a]);
  if (!second) second = learner().weakUse(word.id).find((a) => a !== "meaning" && can[a]);
  if (!second) {
    const pool = ["preposition", "collocation", "register", "form"].filter((a) => can[a]);
    const n = (word.times_tested || 0) + new Date().getDate();
    second = pool[n % pool.length];
  }
  const aspects = ["meaning", second].filter(Boolean);
  return aspects.map((a) => ({ aspect: a, label: ASPECTS[a] }));
}

/** "Checked: the meaning, and the preposition that goes with it." */
function focusLine(focus) {
  const labels = (focus || []).map((f) => f.label || ASPECTS[f.aspect]);
  if (!labels.length) return "";
  return `Checked: ${labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`}.`;
}

/** What the marking AI is told it must check (with the answer it should expect). */
function focusBrief(focus, info) {
  return (focus || [])
    .map((f) => {
      if (f.aspect === "preposition" && info && info.preposition) return `- preposition: the dependent preposition (expected pattern: ${info.preposition})`;
      if (f.aspect === "collocation" && info && info.collocation) return `- collocation: a natural word partner (taught: ${info.collocation}; any natural collocation is fine)`;
      if (f.aspect === "register") return `- register: the word suits the formality of the sentence`;
      if (f.aspect === "form") return `- form: the right word form, word class and grammar around the word (countability, verb pattern)`;
      return `- meaning: used in the meaning studied`;
    })
    .join("\n");
}

/** The word's verdict from the focus checks: the meaning decides correct vs wrong. */
function verdictFromFocus(focus) {
  if (focus.some((f) => f.aspect === "meaning" && !f.ok)) return "incorrect";
  return focus.every((f) => f.ok) ? "correct" : "partial";
}

// ------------------------------------------------------------ overview (the "New mistakes" tab)

function dismiss(id) {
  const row = h().prepare(`SELECT text_id, start FROM found_mistakes WHERE id = ?`).get(Number(id));
  h().prepare(`UPDATE found_mistakes SET dismissed = 1 WHERE id = ?`).run(Number(id));
  if (row && row.text_id) writing.dismiss(row.text_id, row.start);
  return { ok: true };
}

function weekStart(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function rate(rows) {
  const words = rows.reduce((s, r) => s + r.words, 0);
  const errs = rows.reduce((s, r) => s + r.errors, 0);
  return words ? Math.round((errs / words) * 1000) / 10 : null;
}

function topicRows(includeFixed = true) {
  const d = h();
  const saved = d.prepare(`SELECT * FROM mistake_topics`).all();
  const all = d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 ORDER BY created_at DESC`).all();
  const now = Date.now();
  const today = dayKey();
  return saved
    .map((t) => {
      const std = topics.get(t.topic_key); // the current title and rule
      const ms = all.filter((m) => m.topic_key === t.topic_key);
      const score = ms.reduce((s, m) => s + Math.exp(-(now - Date.parse(m.created_at)) / (21 * 864e5)), 0);
      let fixDays = [];
      try {
        fixDays = JSON.parse(t.fix_days || "[]");
      } catch (e) {
        fixDays = [];
      }
      return {
        id: t.id,
        key: t.topic_key,
        title: std ? std.title : t.title,
        category: t.category,
        categoryLabel: categoryLabel(t.category),
        rule: std ? std.rule : t.rule || "",
        status: t.status,
        count: ms.length,
        lastSeen: ms.length ? ms[0].created_at : null,
        examples: ms.slice(0, 6).map((m) => ({ id: m.id, wrong: m.wrong_part, right: m.fix_part, rule: m.rule || "", sentence: m.sentence, corrected: m.corrected, source: m.source, at: m.created_at })),
        fixDays: fixDays.length,
        fixNeeded: FIX_DAYS_NEEDED,
        due: t.status === "open" ? t.due || today : null,
        isDue: t.status === "open" && (!t.due || t.due <= today),
        hasSheet: !!t.sheet_json,
        reopened: t.reopened,
        fixedAt: t.fixed_at,
        score: Math.round(score * 100) / 100,
      };
    })
    .filter((t) => t.count > 0 && (includeFixed || t.status === "open"))
    .sort((a, b) => b.score - a.score || b.count - a.count);
}

function wordsToPractise() {
  const d = h();
  const known = new Set(db.getAllWords().map((w) => w.word_lower));
  const pending = new Set(db.getPendingWords().map((w) => w.word_lower));
  const out = [];
  const seen = new Set();
  // A better word the learner needed in their own sentence.
  for (const m of d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND new_word IS NOT NULL AND new_word != '' ORDER BY created_at DESC LIMIT 60`).all()) {
    const w = m.new_word.trim();
    const k = w.toLowerCase();
    if (!w || seen.has(k) || known.has(k)) continue;
    seen.add(k);
    out.push({ word: w, why: `You wrote "${m.wrong_part}"; "${m.fix_part}" fits better.`, inInbox: pending.has(k), kind: "new" });
  }
  let analysis = null;
  try {
    analysis = JSON.parse(db.getSetting("mistakes_analysis") || "null");
  } catch (e) {
    analysis = null;
  }
  for (const x of (analysis && analysis.words) || []) {
    const w = String(x.word || "").trim();
    const k = w.toLowerCase();
    if (!w || seen.has(k) || known.has(k)) continue;
    seen.add(k);
    out.push({ word: w, why: x.why || "", inInbox: pending.has(k), kind: "new" });
  }
  // Words you study whose use had another problem (checked next time).
  const watch = d
    .prepare(`SELECT * FROM found_mistakes WHERE kind = 'word' AND dismissed = 0 AND resolved = 0 ORDER BY created_at DESC LIMIT 40`)
    .all()
    .map((m) => ({ id: m.id, word: m.word, aspect: m.category, aspectLabel: ASPECTS[m.category] || m.category, note: m.rule, sentence: m.sentence, at: m.created_at }));
  return { suggest: out.slice(0, 20), watch };
}

function overview() {
  const d = h();
  const now = new Date();
  const since = (days) => new Date(now.getTime() - days * 864e5).toISOString();
  const general = d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0`).all();
  const logs = d.prepare(`SELECT * FROM writing_log ORDER BY created_at`).all();

  // Mistakes per week, the last 8 weeks.
  const weeks = [];
  const w0 = weekStart(now);
  for (let i = 7; i >= 0; i--) {
    const a = new Date(w0);
    a.setDate(a.getDate() - i * 7);
    const b = new Date(a);
    b.setDate(b.getDate() + 7);
    const ms = general.filter((m) => Date.parse(m.created_at) >= a.getTime() && Date.parse(m.created_at) < b.getTime());
    const lg = logs.filter((r) => Date.parse(r.created_at) >= a.getTime() && Date.parse(r.created_at) < b.getTime());
    weeks.push({ start: dayKey(a), mistakes: ms.length, per100: rate(lg), texts: lg.length });
  }
  const last30 = logs.filter((r) => r.created_at >= since(30));
  const prev30 = logs.filter((r) => r.created_at >= since(60) && r.created_at < since(30));

  const cats = CATEGORIES.map(([id]) => {
    const label = categoryLabel(id);
    const recent = general.filter((m) => m.category === id && m.created_at >= since(30)).length;
    const before = general.filter((m) => m.category === id && m.created_at >= since(60) && m.created_at < since(30)).length;
    const total = general.filter((m) => m.category === id).length;
    return { id, label, recent, before, total, trend: recent > before ? "up" : recent < before ? "down" : "same" };
  }).filter((c) => c.total > 0);

  const rows = topicRows(true);
  let analysis = null;
  try {
    analysis = JSON.parse(db.getSetting("mistakes_analysis") || "null");
  } catch (e) {
    analysis = null;
  }
  return {
    totals: {
      mistakes: general.length,
      thisWeek: weeks[weeks.length - 1].mistakes,
      lastWeek: weeks[weeks.length - 2].mistakes,
      texts30: last30.length,
      textsWithErrors30: last30.filter((r) => r.errors > 0).length,
      per100: rate(last30),
      per100Before: rate(prev30),
      openTopics: rows.filter((t) => t.status === "open").length,
      fixedTopics: rows.filter((t) => t.status === "fixed").length,
    },
    weeks,
    categories: cats,
    topics: rows,
    weaknesses: rows.filter((t) => t.status === "open").slice(0, 5).map((t) => t.id),
    words: wordsToPractise(),
    analysis,
    newSinceAnalysis: analysis ? general.filter((m) => m.created_at > analysis.at).length : general.length,
    waiting: writing.waiting().length,
    recheck: require("./recheck").status(),
    aiOn: ai.isConfigured(),
  };
}

/** Errors per 100 words in the learner's writing, for the Progress screen. */
function errorRate(days = 30) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const before = new Date(Date.now() - 2 * days * 864e5).toISOString();
  const logs = h().prepare(`SELECT * FROM writing_log WHERE created_at >= ?`).all(before);
  const a = logs.filter((r) => r.created_at >= since);
  const b = logs.filter((r) => r.created_at < since);
  return { value: rate(a), before: rate(b), texts: a.length, words: a.reduce((s, r) => s + r.words, 0) };
}

// ------------------------------------------------------------ AI analysis

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "3–5 sentences to the learner ('you') about their writing mistakes" },
    weaknesses: {
      type: "array",
      items: { type: "object", properties: { title: { type: "string" }, why: { type: "string" } }, required: ["title", "why"], additionalProperties: false },
    },
    advice: { type: "array", items: { type: "string" } },
    words: {
      type: "array",
      description: "words or phrases the learner needed in their sentences and should learn",
      items: { type: "object", properties: { word: { type: "string" }, why: { type: "string" } }, required: ["word", "why"], additionalProperties: false },
    },
  },
  required: ["summary", "weaknesses", "advice", "words"],
  additionalProperties: false,
};

let analysing = false;
async function analyse({ quiet = false } = {}) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  if (analysing) return { error: "The analysis is already running." };
  const ov = overview();
  if (!ov.totals.mistakes) return { error: "No mistakes saved yet. They appear here after the AI marks sentences you write." };
  analysing = true;
  try {
    const open = ov.topics.filter((t) => t.status === "open").slice(0, 12);
    const user =
      `${require("./learnerContext").build([], { job: "analysis" })}\n\n` +
      `Mistakes saved: ${ov.totals.mistakes}. Errors per 100 words in the last 30 days: ${ov.totals.per100 ?? "n/a"} (30 days before: ${ov.totals.per100Before ?? "n/a"}).\n\n` +
      `By category (last 30 days / 30 days before / all time):\n${ov.categories.map((c) => `- ${c.label}: ${c.recent} / ${c.before} / ${c.total}`).join("\n")}\n\n` +
      `Open topics, weakest first:\n` +
      open
        .map((t) => `- ${t.title} (${t.count}×, last ${String(t.lastSeen).slice(0, 10)}): ${t.examples.slice(0, 3).map((e) => `"${e.wrong}" → "${e.right}"`).join("; ")}`)
        .join("\n") +
      `\n\nWord-choice notes:\n${ov.words.suggest.slice(0, 10).map((w) => `- ${w.word}: ${w.why}`).join("\n") || "none"}`;
    const data = await ai.callJson({ feature: "mistakes", quiet, system: prompts.getPrompt("mistake_analysis"), user, schema: ANALYSIS_SCHEMA, maxTokens: 2500 });
    const out = {
      summary: clip(data && data.summary, 1500),
      weaknesses: ((data && data.weaknesses) || []).slice(0, 5).map((w) => ({ title: clip(w.title, 120), why: clip(w.why, 400) })),
      advice: ((data && data.advice) || []).slice(0, 5).map((x) => clip(x, 300)),
      words: ((data && data.words) || []).slice(0, 10).map((w) => ({ word: clip(w.word, 60), why: clip(w.why, 300) })),
      at: nowIso(),
      basedOn: ov.totals.mistakes,
      model: ai.getConfig().modelId || "",
    };
    db.setSetting("mistakes_analysis", JSON.stringify(out));
    return { ok: true, analysis: out };
  } finally {
    analysing = false;
  }
}

function maybeAutoAnalyse() {
  try {
    if (!ai.isConfigured() || analysing) return;
    let a = null;
    try {
      a = JSON.parse(db.getSetting("mistakes_analysis") || "null");
    } catch (e) {
      a = null;
    }
    const n = h()
      .prepare(`SELECT COUNT(*) AS n FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND created_at > ?`)
      .get(a ? a.at : "0").n;
    if (n >= AUTO_ANALYSE_EVERY) analyse({ quiet: true }).catch(() => {});
  } catch (e) {
    /* never let the analysis break marking */
  }
}

// ------------------------------------------------------------ topic study sheets

const TEST_ITEM = {
  type: "object",
  properties: { sentence: { type: "string" }, wrong: { type: "string" }, right: { type: "string" } },
  required: ["sentence", "wrong", "right"],
  additionalProperties: false,
};
const SHEET_SCHEMA = {
  type: "object",
  properties: {
    rule: { type: "string", description: "the rule in plain words, 2–4 short sentences" },
    examples: { type: "array", items: { type: "string" } },
    trap: { type: "string", description: "the usual trap, especially for learners like this one" },
    test: { type: "array", items: TEST_ITEM },
  },
  required: ["rule", "examples", "trap", "test"],
  additionalProperties: false,
};

/** The learner's own sentences of a topic, newest first, each with only this mistake left. */
function ownSentences(topicKey, limit) {
  const rows = h().prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND topic_key = ? AND text_id IS NOT NULL ORDER BY created_at DESC, id DESC`).all(topicKey);
  const out = [];
  for (const m of rows) {
    const t = writing.byId(m.text_id);
    const e = t && writing.live(t.edits).find((x) => x.start === m.start);
    if (!e) continue;
    const s = writing.single(t.text, t.edits, e);
    if (s.right.length > 400 || out.some((x) => x.right === s.right && x.e.right === e.right)) continue;
    out.push({ ...s, e, rule: e.rule || m.rule || (topics.get(topicKey) || {}).rule || "" });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * v48: "Which one is right?", one question of the daily practice: the learner's own
 * sentence, once with its mistake and once without. The topic that needs it
 * most, and the sentence asked longest ago. only: another sentence of this
 * topic; not: these are not asked now. Null when nothing is open.
 */
function ownQuestion({ only = null, not = [] } = {}) {
  const lastTopic = new Map();
  const lastTime = new Map();
  const reported = new Set();
  for (const r of db.handle().prepare(`SELECT topic, right_answer, created_at, voided FROM learner_log WHERE kind = 'topic' AND item = 'own' ORDER BY created_at, id`).all()) {
    if (r.voided) reported.add(r.right_answer);
    lastTopic.set(r.topic, r.created_at);
    lastTime.set(r.right_answer, r.created_at);
  }
  // A topic asked yesterday can wait for the others.
  const turn = (t) => t.weight * Math.min(1, lastTopic.has(t.key) ? (Date.now() - Date.parse(lastTopic.get(t.key))) / (3 * 864e5) : 1);
  const list = learner()
    .profile()
    .grammar.filter((t) => (only ? t.key === only : !t.fixed && t.weight >= 0.5) && t.key !== "spelling")
    .sort((a, b) => turn(b) - turn(a));
  for (const t of list) {
    const best = ownSentences(t.key, 20)
      .filter((x) => x.right.length <= 160 && x.wrong.length <= 160 && x.right !== x.wrong && !reported.has(x.right) && !not.includes(x.right))
      .sort((a, b) => String(lastTime.get(a.right) || "").localeCompare(String(lastTime.get(b.right) || "")))[0];
    if (best) return { topic: t.key, title: t.title, rule: best.rule, wrong: best.wrong, right: best.right, fix: best.e.right || best.e.wrong };
  }
  return null;
}

/** The learner's level and needs, and what still went wrong in the last exercises on a topic. */
const profile = () => require("./learnerContext").build([], { job: "mistakes" });
function stillWrong(topicKey) {
  const rows = db.handle().prepare(`SELECT answer, right_answer FROM learner_log WHERE kind = 'topic' AND topic = ? AND correct = 0 AND voided = 0 AND answer <> '(I don''t know)' ORDER BY id DESC LIMIT 4`).all(topicKey);
  return rows.length ? `\nAnswers that were still wrong in the last exercises:\n${rows.map((r) => `- "${r.answer}" (right: "${r.right_answer}")`).join("\n")}` : "";
}

const mistakeLines = (list) => list.map((x) => `- "${x.e.wrong}" → "${x.e.right}" (${x.rule})`).join("\n");

/** A question with one mistake, from the AI's { sentence, wrong, right }; null if it does not hold together. */
function madeItem(x) {
  const sentence = clip(x && x.sentence, 600);
  const at = writing.places(sentence, x && x.wrong);
  const right = clip(x && x.right, 200);
  if (sentence.split(/\s+/).length < 5 || at.length !== 1 || !right || writing.keyOf(sentence.slice(...at[0])) === writing.keyOf(right)) return null;
  const [a, b] = at[0];
  return { sentence, head: sentence.slice(0, a), wrong: sentence.slice(a, b), right, tail: sentence.slice(b), answer: sentence.slice(0, a) + right + sentence.slice(b) };
}
/** Keep the questions whose mistake is a real one and whose answer has none left. */
async function onlyGood(items) {
  if (!items.length) return [];
  const res = await writing.review(items.flatMap((x) => (x.options ? [{ kind: "gap", sentence: x.sentence, options: x.options, answer: x.answer }] : [{ kind: "part", ...x }]).concat({ kind: "clean", sentence: x.options ? x.sentence.replace(/_{2,}/, x.answer) : x.answer })));
  const good = items.filter((_, i) => res[2 * i] && res[2 * i].pass && res[2 * i + 1] && res[2 * i + 1].pass);
  if (good.length < items.length) logger.info("mistakes", `${items.length - good.length} of ${items.length} new questions did not pass the second check and were left out.`);
  return good;
}

async function makeSheet(topicId) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  const d = h();
  const t = topicRows(true).find((x) => x.id === Number(topicId));
  if (!t) return { error: "That topic no longer exists." };
  const own = ownSentences(t.key, 6);
  const user = `${profile()}\n\nTopic: ${t.title}\nCategory: ${t.categoryLabel}\nRule: ${t.rule || "(see the mistakes)"}\n\nMistakes the learner made:\n${mistakeLines(own) || "(none)"}${stillWrong(t.key)}`;
  const data = await ai.callJson({ feature: "mistakes", system: prompts.getPrompt("mistake_sheet"), user, schema: SHEET_SCHEMA, maxTokens: 3000 });
  if (!data || !clip(data.rule, 10)) throw new Error("The AI returned an empty sheet. Try again, or choose a stronger model.");
  const examples = (data.examples || []).slice(0, 6).map((x) => clip(x, 300)).filter(Boolean);
  const clean = examples.length ? await writing.review(examples.map((sentence) => ({ kind: "clean", sentence }))) : [];
  const test = await onlyGood((data.test || []).slice(0, 6).map(madeItem).filter(Boolean));
  const sheet = {
    rule: clip(data.rule, 1500),
    yourSentences: own.map((x) => ({ wrong: x.wrong, right: x.right, why: x.rule })),
    examples: examples.filter((_, i) => clean[i] && clean[i].pass).slice(0, 4),
    trap: clip(data.trap, 600),
    selfTest: test.slice(0, 4).map((x) => ({ question: x.sentence, answer: x.answer })),
  };
  const model = ai.getConfig().modelId || "";
  d.prepare(`UPDATE mistake_topics SET sheet_json = ?, sheet_model = ?, sheet_at = ? WHERE id = ?`).run(JSON.stringify(sheet), model, nowIso(), t.id);
  return { ok: true, sheet: { ...sheet, model, at: nowIso(), title: t.title } };
}

function getSheet(topicId) {
  const t = h().prepare(`SELECT * FROM mistake_topics WHERE id = ?`).get(Number(topicId));
  if (!t || !t.sheet_json) return { sheet: null };
  return { sheet: { ...JSON.parse(t.sheet_json), model: t.sheet_model, at: t.sheet_at, title: (topics.get(t.topic_key) || t).title } };
}

function addWordToInbox(word) {
  const r = db.addPendingWord(String(word || "").trim(), "From your mistakes");
  return { result: r };
}

// ------------------------------------------------------------ "Fix my mistakes" exam

const FIX_KEY = "fix_exam_session_v1";
const FIX_HISTORY = "fix_exam_history";

const QUESTIONS_PER_TOPIC = 4;
const FIX_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          topic: { type: "string", description: "the topic id exactly as given" },
          type: { type: "string", enum: ["correct", "choice"] },
          sentence: { type: "string", description: "correct: the sentence with ONE mistake; choice: the sentence with a gap shown as ____" },
          wrong: { type: "string", description: "correct: the wrong words, copied exactly from the sentence; choice: empty" },
          options: { type: "array", items: { type: "string" }, description: "choice: exactly 4 options; correct: empty" },
          right: { type: "string", description: "correct: what must stand there instead; choice: the correct option exactly" },
          rule: { type: "string", description: "why it is right, to the learner" },
        },
        required: ["topic", "type", "sentence", "wrong", "options", "right", "rule"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const MARK_SCHEMA = () => ({
  type: "object",
  properties: { fixed: { type: "boolean" }, mistakes: writing.mistakeSchema("mistakes that are in the learner's sentence now; empty array if none") },
  required: ["fixed", "mistakes"],
  additionalProperties: false,
});

function loadFix() {
  try {
    const s = JSON.parse(db.getSetting(FIX_KEY) || "null");
    return s && s.v === 2 ? s : null; // (an exam from before the second check is not continued)
  } catch (e) {
    return null;
  }
}
function saveFix(s) {
  db.setSetting(FIX_KEY, JSON.stringify(s));
}

function fixPlan() {
  const open = topicRows(false);
  const ordered = [...open.filter((t) => t.isDue), ...open.filter((t) => !t.isDue)];
  const fixed = topicRows(true).filter((t) => t.status === "fixed");
  let history = [];
  try {
    history = JSON.parse(db.getSetting(FIX_HISTORY) || "[]");
  } catch (e) {
    history = [];
  }
  return { topics: ordered, fixed, suggested: ordered.filter((t) => t.isDue).slice(0, 3).map((t) => t.id), history: history.slice(-20).reverse().map(({ items, ...x }) => x), aiOn: ai.isConfigured(), session: publicFix(loadFix()) };
}

function publicFix(s) {
  if (!s) return null;
  const cur = s.finished ? null : s.items.find((x) => x.id === s.queue[s.pos]);
  return {
    id: s.id,
    startedAt: s.startedAt,
    topics: s.topics,
    pos: s.pos,
    total: s.queue.length,
    firstTotal: s.items.length,
    finished: !!s.finished,
    item: cur
      ? {
          id: cur.id,
          topic: (s.topics.find((t) => t.id === cur.topicId) || {}).title || "",
          type: cur.type,
          instruction: cur.instruction,
          sentence: cur.sentence,
          options: cur.options,
          ownSentence: cur.ownSentence,
          retry: s.queue.slice(0, s.pos).includes(cur.id),
          answered: s.answeredPos === s.pos,
          reported: !!cur.reported,
          feedback: s.answeredPos === s.pos ? s.lastFeedback : null,
        }
      : null,
    results: s.finished ? s.results : null,
  };
}

/** A choice question from the AI; null if it does not hold together. */
function madeChoice(x) {
  const sentence = clip(x.sentence, 600).replace(/_{2,}/g, "____");
  const options = (x.options || []).map((o) => clip(o, 120)).filter(Boolean);
  const answer = options.find((o) => o === clip(x.right, 120));
  const different = new Set(options.map((o) => writing.keyOf(o).toLowerCase())).size === options.length;
  return (sentence.match(/____/g) || []).length === 1 && options.length === 4 && different && answer ? { sentence, options, answer } : null;
}

async function newQuestions(list) {
  const blocks = list.map((t) => `TOPIC ${t.key}: ${t.title}\nRule: ${t.rule || "(see the mistakes)"}\nMistakes the learner made:\n${mistakeLines(ownSentences(t.key, 4)) || "(none)"}${stillWrong(t.key)}`);
  const data = await ai.callJson({
    feature: "mistakes",
    system: prompts.getPrompt("mistake_fix_exam"),
    user: `${profile()}\n\nWrite the questions for ${list.length === 1 ? "this topic" : `these ${list.length} topics`}.\n\n${blocks.join("\n\n")}`,
    schema: FIX_SCHEMA,
    maxTokens: 6000,
  });
  const made = ((data && data.items) || [])
    .map((x) => {
      const t = list.find((y) => y.key === String((x && x.topic) || "").trim()) || (list.length === 1 ? list[0] : null);
      const q = t && (x.type === "choice" ? madeChoice(x) : madeItem(x));
      return q ? { ...q, topicId: t.id, type: x.type === "choice" ? "choice" : "correct", rule: clip(x.rule, 500) } : null;
    })
    .filter(Boolean);
  return onlyGood(made);
}

async function fixStart(topicIds) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  const ids = (Array.isArray(topicIds) ? topicIds : []).map(Number).filter(Boolean).slice(0, 3);
  if (!ids.length) return { error: "Choose 1–3 topics to practise." };
  const rows = topicRows(true);
  const chosen = ids.map((id) => rows.find((t) => t.id === id)).filter(Boolean);
  if (!chosen.length) return { error: "Those topics no longer exist." };
  // The learner's own sentences are made by the app: only this topic's mistake is
  // left in them, and the answer is the checked, fully corrected sentence.
  const byTopic = chosen.map((t) =>
    ownSentences(t.key, 2).map((x) => ({ topicId: t.id, type: "correct", sentence: x.wrong, wrong: x.e.wrong, right: x.e.right, head: x.head, tail: x.tail, answer: x.right, rule: x.rule, ownSentence: true }))
  );
  const need = () => chosen.filter((_, i) => byTopic[i].length < QUESTIONS_PER_TOPIC);
  for (let round = 0; round < 2 && need().length; round++) {
    const made = await newQuestions(need());
    chosen.forEach((t, i) => {
      const mine = made.filter((x) => x.topicId === t.id && !byTopic[i].some((y) => y.sentence === x.sentence));
      // One choice, one sentence to correct, one choice…
      const kinds = [mine.filter((x) => x.type === "choice"), mine.filter((x) => x.type !== "choice")];
      for (let k = 0; byTopic[i].length < QUESTIONS_PER_TOPIC && kinds.some((l) => l.length); k++) if (kinds[k % 2].length) byTopic[i].push(kinds[k % 2].shift());
    });
  }
  if (byTopic.some((l) => !l.length) || byTopic.flat().length < 2) throw new Error("The AI wrote too few usable questions. Try again, or choose a stronger model.");
  let n = 0;
  const items = byTopic.flat().map((x) => ({
    id: `f${++n}`,
    topicId: x.topicId,
    type: x.type,
    instruction: x.type === "choice" ? "Choose the right option." : "This sentence has one mistake. Write it correctly.",
    sentence: x.sentence,
    options: x.options || [],
    answer: x.answer,
    wrong: x.wrong || "",
    right: x.right || x.answer,
    head: x.head || "",
    tail: x.tail || "",
    explanation: x.rule,
    ownSentence: !!x.ownSentence,
    attempts: [],
  }));
  // Mix the topics so the same rule does not come several times in a row.
  const queues = chosen.map((t) => items.filter((x) => x.topicId === t.id));
  const order = [];
  while (queues.some((l) => l.length)) queues.forEach((l) => l.length && order.push(l.shift().id));
  const s = {
    id: Date.now().toString(36),
    v: 2,
    startedAt: nowIso(),
    topics: chosen.map((t) => ({ id: t.id, title: t.title, key: t.key })),
    items,
    queue: order,
    pos: 0,
    answeredPos: -1,
    lastFeedback: null,
    finished: false,
    shownAt: Date.now(),
    model: ai.getConfig().modelId || "",
  };
  saveFix(s);
  return { session: publicFix(s) };
}

const normSent = (x) =>
  String(x || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/[\s.!?]+$/g, "")
    .trim();

/** Mark a sentence that is not word for word the answer. */
async function markFix(it, a, title) {
  const m = await ai.callJson({
    feature: "writing",
    system: writing.system("mistake_fix_mark"),
    user: `Topic: ${title}\nSentence shown: ${it.sentence}\nIts mistake: "${it.wrong}" → "${it.right}"\nThe correct sentence: ${it.answer}\nThe learner wrote: ${a}`,
    schema: MARK_SCHEMA(),
    maxTokens: 1500,
  });
  // What also stands in the correct sentence is never a mistake; the rest must pass the second check.
  const found = writing.locate(a, m && m.mistakes).filter((e) => !writing.has(it.answer, e.wrong));
  const c = (await writing.check([{ text: a, mistakes: found, store: false }]))[0];
  const code = writing.isFixed(it, a);
  const fixed = code === null ? !!(m && m.fixed) || (c.ok && !c.edits.length) : code;
  const explanation = [fixed ? "" : it.explanation, ...c.edits.filter((e) => !e.given).map(writing.line)].filter(Boolean).join("\n");
  return { correct: fixed && !c.edits.length, explanation: explanation || it.explanation, check: c };
}

async function fixAnswer({ itemId, answer }) {
  const s = loadFix();
  if (!s || s.finished) return { error: "There is no Fix my mistakes exam running." };
  const it = s.items.find((x) => x.id === s.queue[s.pos]);
  if (!it || it.id !== itemId) return { error: "This question is out of date.", session: publicFix(s) };
  if (s.answeredPos === s.pos) return { session: publicFix(s) };
  const a = String(answer == null ? "" : answer).trim();
  const topic = s.topics.find((t) => t.id === it.topicId) || {};
  let correct = false;
  let explanation = it.explanation;
  let check = null;
  const took = Date.now() - (s.shownAt || 0);
  if (!a) {
    correct = false;
  } else if (it.type === "choice") {
    correct = a === it.answer;
  } else if (normSent(it.answer) === normSent(a)) {
    correct = true;
  } else if (normSent(a) === normSent(it.sentence)) {
    correct = false;
    explanation = `The sentence still has its mistake. ${it.explanation}`;
  } else if (ai.isConfigured()) {
    try {
      const m = await markFix(it, a, topic.title);
      correct = m.correct;
      explanation = m.explanation;
      check = m.check;
    } catch (e) {
      return { error: `Could not mark your answer: ${e.message}. Try again.`, session: publicFix(s) };
    }
  }
  it.attempts.push({ answer: a, correct, at: nowIso() });
  const topicKey = topic.key || (h().prepare(`SELECT topic_key FROM mistake_topics WHERE id = ?`).get(it.topicId) || {}).topic_key;
  it.logIds = [...(it.logIds || []), db.addLog({ kind: "topic", source: "fix", item: it.type, topic: topicKey, correct, answer: a || "(I don't know)", right: it.answer, ms: took > 0 && took < 240000 ? took : null, n: it.attempts.length })];
  let others = [];
  try {
    others = recordRewritten({ source: "fix", check, given: { wrong: it.wrong, right: it.right } }).issues;
  } catch (e) {
    logger.warn("mistakes", `Could not save the mistakes of a sentence: ${e.message}`);
  }
  // Successive relearning: a miss comes back at the end until it is right (up to 3 tries).
  let retry = false;
  if (!correct && it.attempts.length < 3) {
    s.queue.push(it.id);
    retry = true;
  }
  s.answeredPos = s.pos;
  s.lastFeedback = { correct, answer: it.answer, explanation, retry, yours: a, saved: others.length };
  saveFix(s);
  return { result: s.lastFeedback, session: publicFix(s) };
}

/** The learner says that this question is wrong: it leaves the exam and counts for nothing. */
function fixReport({ itemId }) {
  const s = loadFix();
  const it = s && !s.finished ? s.items.find((x) => x.id === itemId) : null;
  if (!it || it.reported) return { error: "This question is out of date.", session: publicFix(s) };
  const answered = s.answeredPos === s.pos;
  const last = it.attempts[it.attempts.length - 1];
  const about = {
    type: it.type === "choice" ? "fix_choice" : "fix_sentence",
    word: "",
    meaning: (s.topics.find((t) => t.id === it.topicId) || {}).title || "",
    question: { situation: it.instruction, sentence: it.sentence, options: it.options, right: it.answer, why: it.explanation },
    answer: last ? last.answer : "",
    result: answered && s.lastFeedback ? `${s.lastFeedback.correct ? "correct" : "wrong"} | ${s.lastFeedback.explanation || ""}` : "not answered",
  };
  it.reported = true;
  db.voidLog(it.logIds || []);
  s.queue = s.queue.filter((id, i) => i <= s.pos || id !== it.id);
  if (answered) {
    s.lastFeedback = { ...s.lastFeedback, retry: false };
    saveFix(s);
    return { about, session: publicFix(s) };
  }
  s.answeredPos = s.pos;
  s.lastFeedback = null;
  saveFix(s);
  return { about, session: fixNext().session };
}

function finishFix(s) {
  const d = h();
  const today = dayKey();
  const asked = s.items.filter((x) => !x.reported);
  const results = s.topics.map((t) => {
    const its = asked.filter((x) => x.topicId === t.id);
    const first = its.filter((x) => x.attempts[0] && x.attempts[0].correct).length;
    const passed = its.length > 0 && first / its.length >= 0.75;
    const row = d.prepare(`SELECT * FROM mistake_topics WHERE id = ?`).get(t.id);
    let days = [];
    try {
      days = JSON.parse((row && row.fix_days) || "[]");
    } catch (e) {
      days = [];
    }
    let status = row ? row.status : "open";
    let due = addDays(1);
    if (passed && !days.includes(today)) days.push(today);
    if (passed) {
      if (days.length >= FIX_DAYS_NEEDED) {
        status = "fixed";
        due = null;
      } else due = addDays(days.length === 1 ? 2 : 5);
    }
    if (row) {
      d.prepare(`UPDATE mistake_topics SET fix_days = ?, status = ?, due = ?, fixed_at = ? WHERE id = ?`).run(JSON.stringify(days), status, due, status === "fixed" ? nowIso() : null, t.id);
    }
    return { id: t.id, title: t.title, firstTry: first, total: its.length, passed, fixDays: days.length, fixNeeded: FIX_DAYS_NEEDED, fixed: status === "fixed", due };
  });
  const first = asked.filter((x) => x.attempts[0] && x.attempts[0].correct).length;
  s.results = { topics: results, firstTry: first, total: asked.length, score: asked.length ? Math.round((first / asked.length) * 100) : 0 };
  s.finished = true;
  s.finishedAt = nowIso();
  let hist = [];
  try {
    hist = JSON.parse(db.getSetting(FIX_HISTORY) || "[]");
  } catch (e) {
    hist = [];
  }
  hist.push({ at: s.finishedAt, topics: results.map((r) => ({ title: r.title, passed: r.passed, fixed: r.fixed })), score: s.results.score, total: s.items.length, items: s.items.map((x) => ({ sentence: x.sentence, answer: x.answer, yours: x.attempts.map((y) => [y.answer, y.correct]) })) });
  // The questions of the last ten exams are kept, to look one up.
  hist = hist.slice(-100).map((x, i, all) => (i < all.length - 10 ? { ...x, items: undefined } : x));
  db.setSetting(FIX_HISTORY, JSON.stringify(hist));
}

function fixNext() {
  const s = loadFix();
  if (!s || s.finished) return { session: publicFix(s) };
  if (s.answeredPos !== s.pos) return { session: publicFix(s) };
  s.pos++;
  s.lastFeedback = null;
  s.shownAt = Date.now();
  if (s.pos >= s.queue.length) finishFix(s);
  saveFix(s);
  return { session: publicFix(s) };
}

function fixDiscard() {
  db.setSetting(FIX_KEY, "null");
  return { ok: true };
}

function clearAll() {
  const d = h();
  writing.handle();
  d.exec("DELETE FROM found_mistakes; DELETE FROM mistake_topics; DELETE FROM writing_log; DELETE FROM checked_texts; DELETE FROM texts_to_check;");
  db.setSetting(FIX_KEY, "null");
  db.setSetting("mistakes_analysis", "null");
}

module.exports = {
  CATEGORIES,
  ASPECTS,
  handle: h,
  record,
  recordRewritten,
  ownQuestion,
  shown,
  resolveWordAspect,
  focusFor,
  focusLine,
  focusBrief,
  verdictFromFocus,
  overview,
  errorRate,
  dismiss,
  analyse,
  makeSheet,
  getSheet,
  addWordToInbox,
  fixPlan,
  fixStart,
  fixAnswer,
  fixNext,
  fixReport,
  fixDiscard,
  fixGet: () => ({ session: publicFix(loadFix()) }),
  clearAll,
  _internal: { normSent, madeItem, madeChoice, ownSentences },
};
