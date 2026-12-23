// v22 — "New mistakes": the learner's own writing, beyond the word being tested.
//
// When the learner writes a sentence (Today, a study sheet, an exam's free
// writing, a weekly writing/speaking task) the AI marks ONLY what the question
// was built to test (its "focus") for the word's memory. Everything else it
// finds is kept here, apart from the word mistakes:
//   - kind "general": grammar, structure, another word chosen badly, spelling…
//     each with a category, a rule and a TOPIC (a short general title such as
//     'Missing "the" before a specific noun') that groups the same mistake
//     across sentences;
//   - kind "word": something else wrong with the TESTED word, outside today's
//     focus. It does not change today's mark; the next sentence question on
//     that word focuses on it (see focusFor).
//
// Topics are practised in the "Fix my mistakes" exam (successive relearning):
// a topic counts as FIXED after a good result on 3 different days; it reopens
// if the mistake shows up again in the learner's writing.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");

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
const CATEGORY_IDS = CATEGORIES.map((c) => c[0]);
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES);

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

let ready = false;
function h() {
  const d = db.handle();
  if (!ready) {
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
    ready = true;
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
function topicKey(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[“”"'‘’]/g, "")
    .replace(/[.:;!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
// In a long text, keep just the sentence that holds the mistake.
function sentenceFor(text, wrong) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= 320 || !wrong) return t;
  const parts = t.match(/[^.!?]+[.!?]*/g) || [t];
  const w = String(wrong).toLowerCase();
  return (parts.find((x) => x.toLowerCase().includes(w)) || parts[0]).trim();
}
function countWords(text) {
  return (String(text || "").match(/[A-Za-z][A-Za-z'’-]*/g) || []).length;
}
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);

// ------------------------------------------------------------ what the marking AI needs

/** The JSON Schema of "other mistakes" that every marking call asks for. */
function issueSchema(desc) {
  return {
    type: "array",
    description: desc || "every mistake in the learner's text that is NOT about the target word(s); empty array if none",
    items: {
      type: "object",
      properties: {
        wrong: { type: "string", description: "the wrong words exactly as the learner wrote them" },
        right: { type: "string", description: "the corrected words" },
        rule: { type: "string", description: "the rule behind it, one short sentence to the learner" },
        category: { type: "string", enum: CATEGORY_IDS },
        topic: { type: "string", description: "a short GENERAL title of the rule that groups the same mistake in other sentences; copy a known topic title exactly when one fits" },
        newWord: { type: "string", description: "word_choice only: the word or phrase the learner needed; otherwise empty" },
      },
      required: ["wrong", "right", "rule", "category", "topic", "newWord"],
      additionalProperties: false,
    },
  };
}

/** One paragraph for the marking prompt's user message: the learner's known topics. */
function knownTopicsText(limit = 30) {
  const rows = h()
    .prepare(`SELECT title FROM mistake_topics ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, id DESC LIMIT ?`)
    .all(limit);
  if (!rows.length) return "Known mistake topics for this learner: none yet.";
  return `Known mistake topics for this learner (reuse the exact title when a mistake fits one):\n${rows.map((r) => `- ${r.title}`).join("\n")}`;
}

function cleanIssues(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => ({
      wrong: clip(x && x.wrong, 200),
      right: clip(x && x.right, 200),
      rule: clip(x && x.rule, 400),
      category: CATEGORY_IDS.includes(x && x.category) ? x.category : "other_grammar",
      topic: clip(x && x.topic, 90),
      newWord: clip(x && x.newWord, 60),
    }))
    .filter((x) => x.wrong && x.right && x.wrong.toLowerCase() !== x.right.toLowerCase())
    .map((x) => ({ ...x, topic: x.topic || CATEGORY_LABEL[x.category], categoryLabel: CATEGORY_LABEL[x.category], newWord: x.category === "word_choice" ? x.newWord : "" }));
}

function cleanWordIssues(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => {
      const aspect = ASPECT_IDS.includes(x && x.aspect) ? x.aspect : "form";
      return { aspect, aspectLabel: ASPECTS[aspect], note: clip(x && x.note, 400) };
    })
    .filter((x) => x.note);
}

// ------------------------------------------------------------ recording

function ensureTopic(title, category, rule) {
  const d = h();
  const key = topicKey(title);
  if (!key) return null;
  const row = d.prepare(`SELECT * FROM mistake_topics WHERE topic_key = ?`).get(key);
  if (!row) {
    d.prepare(`INSERT INTO mistake_topics (topic_key, title, category, rule, created_at) VALUES (?, ?, ?, ?, ?)`).run(key, title.trim(), category, rule || "", nowIso());
    return key;
  }
  if (row.status === "fixed") {
    // The mistake is back in real writing: practise the topic again.
    d.prepare(`UPDATE mistake_topics SET status = 'open', fix_days = '[]', due = NULL, fixed_at = NULL, reopened = reopened + 1 WHERE id = ?`).run(row.id);
  }
  if (rule && !row.rule) d.prepare(`UPDATE mistake_topics SET rule = ? WHERE id = ?`).run(rule, row.id);
  return key;
}

/**
 * Save what one marking found.
 * @param {{source:string, sentence:string, corrected?:string, wordId?:number, word?:string,
 *          issues?:any[], wordIssues?:any[], focusErrors?:number}} p
 * @returns {{saved:number, issues:any[], wordIssues:any[]}}
 */
function record(p) {
  const d = h();
  const issues = cleanIssues(p.issues);
  const wordIssues = cleanWordIssues(p.wordIssues);
  const t = nowIso();
  const ins = d.prepare(
    `INSERT INTO found_mistakes (kind, category, topic_key, wrong_part, fix_part, rule, sentence, corrected, word_id, word, new_word, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const x of issues) {
    const key = ensureTopic(x.topic, x.category, x.rule);
    ins.run("general", x.category, key, x.wrong, x.right, x.rule, clip(sentenceFor(p.sentence, x.wrong), 1500), clip(p.corrected, 1500), p.wordId || null, p.word || null, x.newWord || null, p.source || "", t);
  }
  for (const x of wordIssues) {
    if (!p.wordId) continue;
    ins.run("word", x.aspect, null, "", "", x.note, clip(sentenceFor(p.sentence, p.word), 1500), clip(p.corrected, 1500), p.wordId, p.word || null, null, p.source || "", t);
  }
  const words = countWords(p.sentence);
  if (words) d.prepare(`INSERT INTO writing_log (created_at, source, words, errors) VALUES (?, ?, ?, ?)`).run(t, p.source || "", words, issues.length + wordIssues.length + (p.focusErrors || 0));
  if (issues.length) maybeAutoAnalyse();
  return { saved: issues.length + wordIssues.length, issues, wordIssues };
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
  if (!second) {
    const errs = [
      ["preposition", word.err_preposition || 0],
      ["collocation", word.err_collocation || 0],
      ["form", word.err_form || 0],
    ].filter(([a, n]) => n > 0 && can[a]);
    errs.sort((a, b) => b[1] - a[1]);
    if (errs.length) second = errs[0][0];
  }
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
function verdictFromFocus(focus, focusResults, fallback) {
  const res = Array.isArray(focusResults) ? focusResults : [];
  if (!res.length) return ["correct", "partial", "incorrect"].includes(fallback) ? fallback : "incorrect";
  const ok = (a) => {
    const r = res.find((x) => x && x.aspect === a);
    return r ? !!r.ok : true;
  };
  if (!ok("meaning")) return "incorrect";
  return focus.every((f) => ok(f.aspect)) ? "correct" : "partial";
}

// ------------------------------------------------------------ overview (the "New mistakes" tab)

function dismiss(id) {
  h().prepare(`UPDATE found_mistakes SET dismissed = 1 WHERE id = ?`).run(Number(id));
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
  const topics = d.prepare(`SELECT * FROM mistake_topics`).all();
  const all = d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 ORDER BY created_at DESC`).all();
  const now = Date.now();
  const today = dayKey();
  return topics
    .map((t) => {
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
        title: t.title,
        category: t.category,
        categoryLabel: CATEGORY_LABEL[t.category] || t.category,
        rule: (ms.find((m) => m.rule) || {}).rule || t.rule || "",
        status: t.status,
        count: ms.length,
        lastSeen: ms.length ? ms[0].created_at : null,
        examples: ms.slice(0, 4).map((m) => ({ id: m.id, wrong: m.wrong_part, right: m.fix_part, sentence: m.sentence, corrected: m.corrected, source: m.source, at: m.created_at })),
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

  const cats = CATEGORIES.map(([id, label]) => {
    const recent = general.filter((m) => m.category === id && m.created_at >= since(30)).length;
    const before = general.filter((m) => m.category === id && m.created_at >= since(60) && m.created_at < since(30)).length;
    const total = general.filter((m) => m.category === id).length;
    return { id, label, recent, before, total, trend: recent > before ? "up" : recent < before ? "down" : "same" };
  }).filter((c) => c.total > 0);

  const topics = topicRows(true);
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
      openTopics: topics.filter((t) => t.status === "open").length,
      fixedTopics: topics.filter((t) => t.status === "fixed").length,
    },
    weeks,
    categories: cats,
    topics,
    weaknesses: topics.filter((t) => t.status === "open").slice(0, 5).map((t) => t.id),
    words: wordsToPractise(),
    analysis,
    newSinceAnalysis: analysis ? general.filter((m) => m.created_at > analysis.at).length : general.length,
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
async function analyse() {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  if (analysing) return { error: "The analysis is already running." };
  const ov = overview();
  if (!ov.totals.mistakes) return { error: "No mistakes saved yet. They appear here after the AI marks sentences you write." };
  analysing = true;
  try {
    const topics = ov.topics.filter((t) => t.status === "open").slice(0, 12);
    const user =
      `Mistakes saved: ${ov.totals.mistakes}. Errors per 100 words in the last 30 days: ${ov.totals.per100 ?? "n/a"} (30 days before: ${ov.totals.per100Before ?? "n/a"}).\n\n` +
      `By category (last 30 days / 30 days before / all time):\n${ov.categories.map((c) => `- ${c.label}: ${c.recent} / ${c.before} / ${c.total}`).join("\n")}\n\n` +
      `Open topics, weakest first:\n` +
      topics
        .map((t) => `- ${t.title} (${t.count}×, last ${String(t.lastSeen).slice(0, 10)}): ${t.examples.slice(0, 3).map((e) => `"${e.wrong}" → "${e.right}"`).join("; ")}`)
        .join("\n") +
      `\n\nWord-choice notes:\n${ov.words.suggest.slice(0, 10).map((w) => `- ${w.word}: ${w.why}`).join("\n") || "none"}`;
    const data = await ai.callJson({ feature: "mistakes", system: prompts.getPrompt("mistake_analysis"), user, schema: ANALYSIS_SCHEMA, maxTokens: 2500 });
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
    if (n >= AUTO_ANALYSE_EVERY) analyse().catch(() => {});
  } catch (e) {
    /* never let the analysis break marking */
  }
}

// ------------------------------------------------------------ topic study sheets

const SHEET_SCHEMA = {
  type: "object",
  properties: {
    rule: { type: "string", description: "the rule in plain words, 2–4 short sentences" },
    yourSentences: {
      type: "array",
      items: { type: "object", properties: { wrong: { type: "string" }, right: { type: "string" }, why: { type: "string" } }, required: ["wrong", "right", "why"], additionalProperties: false },
    },
    examples: { type: "array", items: { type: "string" } },
    trap: { type: "string", description: "the usual trap, especially for learners like this one" },
    selfTest: {
      type: "array",
      items: { type: "object", properties: { question: { type: "string" }, answer: { type: "string" } }, required: ["question", "answer"], additionalProperties: false },
    },
  },
  required: ["rule", "yourSentences", "examples", "trap", "selfTest"],
  additionalProperties: false,
};

async function makeSheet(topicId) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  const d = h();
  const t = d.prepare(`SELECT * FROM mistake_topics WHERE id = ?`).get(Number(topicId));
  if (!t) return { error: "That topic no longer exists." };
  const ms = d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND topic_key = ? ORDER BY created_at DESC LIMIT 6`).all(t.topic_key);
  const user =
    `Topic: ${t.title}\nCategory: ${CATEGORY_LABEL[t.category] || t.category}\nRule as noted when marking: ${t.rule || "(none)"}\n\n` +
    `The learner's own sentences with this mistake:\n` +
    ms.map((m) => `- Sentence: ${m.sentence}\n  Wrong part: "${m.wrong_part}" → "${m.fix_part}"`).join("\n");
  const data = await ai.callJson({ feature: "mistakes", system: prompts.getPrompt("mistake_sheet"), user, schema: SHEET_SCHEMA, maxTokens: 3000 });
  const sheet = {
    rule: clip(data && data.rule, 1500),
    yourSentences: ((data && data.yourSentences) || []).slice(0, 6).map((x) => ({ wrong: clip(x.wrong, 400), right: clip(x.right, 400), why: clip(x.why, 400) })),
    examples: ((data && data.examples) || []).slice(0, 5).map((x) => clip(x, 300)),
    trap: clip(data && data.trap, 600),
    selfTest: ((data && data.selfTest) || []).slice(0, 5).map((x) => ({ question: clip(x.question, 400), answer: clip(x.answer, 400) })),
  };
  if (!sheet.rule) throw new Error("The AI returned an empty sheet. Try again, or choose a stronger model.");
  const model = ai.getConfig().modelId || "";
  d.prepare(`UPDATE mistake_topics SET sheet_json = ?, sheet_model = ?, sheet_at = ? WHERE id = ?`).run(JSON.stringify(sheet), model, nowIso(), t.id);
  return { ok: true, sheet: { ...sheet, model, at: nowIso(), title: t.title } };
}

function getSheet(topicId) {
  const t = h().prepare(`SELECT * FROM mistake_topics WHERE id = ?`).get(Number(topicId));
  if (!t || !t.sheet_json) return { sheet: null };
  return { sheet: { ...JSON.parse(t.sheet_json), model: t.sheet_model, at: t.sheet_at, title: t.title } };
}

function addWordToInbox(word) {
  const r = db.addPendingWord(String(word || "").trim(), "From your mistakes");
  return { result: r };
}

// ------------------------------------------------------------ "Fix my mistakes" exam

const FIX_KEY = "fix_exam_session_v1";
const FIX_HISTORY = "fix_exam_history";

const FIX_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          topic: { type: "string", description: "the topic title exactly as given" },
          type: { type: "string", enum: ["correct", "choice", "rewrite"] },
          instruction: { type: "string" },
          sentence: { type: "string", description: "correct: the sentence with ONE error of this topic; rewrite: the sentence to rewrite; choice: the sentence with a gap shown as ____" },
          options: { type: "array", items: { type: "string" }, description: "choice only: exactly 4 options; empty otherwise" },
          answer: { type: "string", description: "correct/rewrite: the full correct sentence; choice: the correct option exactly" },
          accept: { type: "array", items: { type: "string" }, description: "other fully correct answers" },
          explanation: { type: "string", description: "the rule applied to this item, to the learner" },
          ownSentence: { type: "boolean", description: "true when the sentence is the learner's own real sentence" },
        },
        required: ["topic", "type", "instruction", "sentence", "options", "answer", "accept", "explanation", "ownSentence"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const MARK_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["correct", "incorrect"] },
    explanation: { type: "string" },
  },
  required: ["verdict", "explanation"],
  additionalProperties: false,
};

function loadFix() {
  try {
    return JSON.parse(db.getSetting(FIX_KEY) || "null");
  } catch (e) {
    return null;
  }
}
function saveFix(s) {
  db.setSetting(FIX_KEY, JSON.stringify(s));
}

function fixPlan() {
  const topics = topicRows(false);
  const ordered = [...topics.filter((t) => t.isDue), ...topics.filter((t) => !t.isDue)];
  const fixed = topicRows(true).filter((t) => t.status === "fixed");
  let history = [];
  try {
    history = JSON.parse(db.getSetting(FIX_HISTORY) || "[]");
  } catch (e) {
    history = [];
  }
  return { topics: ordered, fixed, suggested: ordered.filter((t) => t.isDue).slice(0, 3).map((t) => t.id), history: history.slice(-20).reverse(), aiOn: ai.isConfigured(), session: publicFix(loadFix()) };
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
          feedback: s.answeredPos === s.pos ? s.lastFeedback : null,
        }
      : null,
    results: s.finished ? s.results : null,
  };
}

async function fixStart(topicIds) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings first." };
  const d = h();
  const ids = (Array.isArray(topicIds) ? topicIds : []).map(Number).filter(Boolean).slice(0, 3);
  if (!ids.length) return { error: "Choose 1–3 topics to practise." };
  const topics = ids.map((id) => d.prepare(`SELECT * FROM mistake_topics WHERE id = ?`).get(id)).filter(Boolean);
  if (!topics.length) return { error: "Those topics no longer exist." };
  const blocks = topics.map((t) => {
    const ms = d.prepare(`SELECT * FROM found_mistakes WHERE kind = 'general' AND dismissed = 0 AND topic_key = ? ORDER BY created_at DESC LIMIT 4`).all(t.topic_key);
    return (
      `TOPIC: ${t.title}\nCategory: ${CATEGORY_LABEL[t.category] || t.category}\nRule: ${t.rule || (ms[0] && ms[0].rule) || ""}\n` +
      `The learner's own wrong sentences:\n${ms.map((m) => `- ${m.sentence}  (wrong part: "${m.wrong_part}" → "${m.fix_part}")`).join("\n")}`
    );
  });
  const data = await ai.callJson({
    feature: "mistakes",
    system: prompts.getPrompt("mistake_fix_exam"),
    user: `Write the items for these ${topics.length} topic(s).\n\n${blocks.join("\n\n")}`,
    schema: FIX_SCHEMA,
    maxTokens: 6000,
  });
  const byKey = Object.fromEntries(topics.map((t) => [topicKey(t.title), t]));
  let n = 0;
  const items = ((data && data.items) || [])
    .map((x) => {
      const t = byKey[topicKey(x.topic)] || (topics.length === 1 ? topics[0] : null);
      if (!t) return null;
      const type = ["correct", "choice", "rewrite"].includes(x.type) ? x.type : "correct";
      const options = type === "choice" ? (x.options || []).map((o) => clip(o, 200)).filter(Boolean) : [];
      if (type === "choice" && (options.length < 2 || !options.includes(clip(x.answer, 200)))) return null;
      if (!clip(x.sentence, 10) || !clip(x.answer, 10)) return null;
      return {
        id: `f${++n}`,
        topicId: t.id,
        type,
        instruction: clip(x.instruction, 300) || (type === "correct" ? "This sentence has one mistake. Write it correctly." : type === "rewrite" ? "Rewrite the sentence correctly." : "Choose the right option."),
        sentence: clip(x.sentence, 600),
        options,
        answer: clip(x.answer, 600),
        accept: (x.accept || []).map((a) => clip(a, 600)).filter(Boolean),
        explanation: clip(x.explanation, 800),
        ownSentence: !!x.ownSentence,
        attempts: [],
      };
    })
    .filter(Boolean);
  if (items.length < topics.length) throw new Error("The AI wrote too few usable questions. Try again, or choose a stronger model.");
  // Mix the topics so the same rule does not come several times in a row.
  const byTopic = topics.map((t) => items.filter((x) => x.topicId === t.id));
  const order = [];
  while (byTopic.some((l) => l.length)) byTopic.forEach((l) => l.length && order.push(l.shift().id));
  const s = {
    id: Date.now().toString(36),
    startedAt: nowIso(),
    topics: topics.map((t) => ({ id: t.id, title: t.title })),
    items,
    queue: order,
    pos: 0,
    answeredPos: -1,
    lastFeedback: null,
    finished: false,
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
  if (!a) {
    correct = false;
  } else if (it.type === "choice") {
    correct = a === it.answer;
  } else if ([it.answer, ...it.accept].some((x) => normSent(x) === normSent(a))) {
    correct = true;
  } else if (it.type === "correct" && normSent(a) === normSent(it.sentence)) {
    correct = false;
    explanation = `The sentence still has its mistake. ${it.explanation}`;
  } else if (ai.isConfigured()) {
    try {
      const m = await ai.callJson({
        feature: "mistakes",
        system: prompts.getPrompt("mistake_fix_mark"),
        user: `Topic: ${topic.title}\nTask: ${it.instruction}\nSentence given: ${it.sentence}\nModel answer: ${it.answer}\nOther accepted answers: ${it.accept.join(" | ") || "none"}\nThe learner wrote: ${a}`,
        schema: MARK_SCHEMA,
        maxTokens: 600,
      });
      correct = m && m.verdict === "correct";
      if (m && m.explanation) explanation = m.explanation;
    } catch (e) {
      return { error: `Could not mark your answer: ${e.message}. Try again.`, session: publicFix(s) };
    }
  }
  it.attempts.push({ answer: a, correct, at: nowIso() });
  // Successive relearning: a miss comes back at the end until it is right (up to 3 tries).
  let retry = false;
  if (!correct && it.attempts.length < 3) {
    s.queue.push(it.id);
    retry = true;
  }
  s.answeredPos = s.pos;
  s.lastFeedback = { correct, answer: it.answer, explanation, retry, yours: a };
  saveFix(s);
  return { result: s.lastFeedback, session: publicFix(s) };
}

function finishFix(s) {
  const d = h();
  const today = dayKey();
  const results = s.topics.map((t) => {
    const its = s.items.filter((x) => x.topicId === t.id);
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
  const first = s.items.filter((x) => x.attempts[0] && x.attempts[0].correct).length;
  s.results = { topics: results, firstTry: first, total: s.items.length, score: s.items.length ? Math.round((first / s.items.length) * 100) : 0 };
  s.finished = true;
  s.finishedAt = nowIso();
  let hist = [];
  try {
    hist = JSON.parse(db.getSetting(FIX_HISTORY) || "[]");
  } catch (e) {
    hist = [];
  }
  hist.push({ at: s.finishedAt, topics: results.map((r) => ({ title: r.title, passed: r.passed, fixed: r.fixed })), score: s.results.score, total: s.items.length });
  db.setSetting(FIX_HISTORY, JSON.stringify(hist.slice(-100)));
}

function fixNext() {
  const s = loadFix();
  if (!s || s.finished) return { session: publicFix(s) };
  if (s.answeredPos !== s.pos) return { session: publicFix(s) };
  s.pos++;
  s.lastFeedback = null;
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
  d.exec("DELETE FROM found_mistakes; DELETE FROM mistake_topics; DELETE FROM writing_log;");
  db.setSetting(FIX_KEY, "null");
  db.setSetting("mistakes_analysis", "null");
}

module.exports = {
  CATEGORIES,
  CATEGORY_IDS,
  ASPECTS,
  issueSchema,
  knownTopicsText,
  record,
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
  fixDiscard,
  fixGet: () => ({ session: publicFix(loadFix()) }),
  clearAll,
  _internal: { topicKey, cleanIssues, countWords, normSent },
};
