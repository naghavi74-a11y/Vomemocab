// Weekly USE tasks (Phase 4 of the learning-science audit): your words in
// real IELTS contexts, spaced a week apart.
//  - Reading: a short IELTS-style passage built around 6–10 of your due or
//    learning words, with 6 comprehension questions (marked by the app).
//  - Writing (Task 2): the task gives the IDEAS to
//    express, never the words, so you must recall them. The AI marks each
//    target word (used correctly / with errors / missing).
// Results feed the memory model: reading questions about a word = meaning;
// writing = recall (and use, when the word was used).
// Speaking is "coming soon" (v47): it is listed, but there is no task.

const db = require("./db");
const memory = require("./memory");
const ai = require("./aiService");
const prompts = require("./prompts");
const similarity = require("./similarity");
const mistakes = require("./mistakes");
const writing = require("./writing");
const learner = require("./learner");
const profile = (targets, job) => require("./learnerContext").build(db.getWordsByIds(targets.map((t) => t.wordId)), { job });

const KEY = "use_tasks_v1";
const WEEK_MS = 7 * 86400000;
const KINDS = {
  reading: { label: "Reading passage", minutes: 15, words: 8, min: 4 },
  writing: { label: "Writing Task 2", minutes: 40, words: 5, min: 3 },
  speaking: { label: "Speaking", soon: true }, // v47: not ready yet
};

function today() {
  return require("./today")._internal;
}

function load() {
  try {
    return JSON.parse(db.getSetting(KEY) || "{}") || {};
  } catch (e) {
    return {};
  }
}
function save(state) {
  db.setSetting(KEY, JSON.stringify(state));
}

function headword(w) {
  return String(w).replace(/\(.*?\)/g, "").trim();
}
function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
// The form of a word used in a text (deprive -> "deprived"), or null.
function findForm(text, word) {
  const target = headword(word).toLowerCase();
  if (!target) return null;
  if (target.includes(" ")) {
    const i = String(text).toLowerCase().indexOf(target);
    return i >= 0 ? String(text).substr(i, target.length) : null;
  }
  const stem = target.length > 5 ? target.slice(0, target.length - 2) : target;
  const m = String(text).match(new RegExp(`\\b(${escRe(stem)}[a-z]*)\\b`, "i"));
  return m ? m[1] : null;
}
function wordCount(t) {
  return String(t || "").split(/\s+/).filter(Boolean).length;
}

// ------------------------------------------------------------ status

function publicTask(kind, t) {
  if (!t) return null;
  if (kind === "reading") {
    return {
      title: t.title,
      passage: t.passage,
      questions: t.questions.map((q) => ({ type: q.type, question: q.question, options: q.options })),
      createdAt: t.createdAt,
    };
  }
  return { prompt: t.prompt, ideas: t.targets.map((x) => x.idea), createdAt: t.createdAt, minWords: 250 };
}

function status() {
  const st = load();
  const now = Date.now();
  return Object.entries(KINDS).map(([kind, k]) => {
    if (k.soon) return { kind, label: k.label, soon: true, due: false, inProgress: false, doneAt: null, task: null, result: null };
    const s = st[kind] || {};
    const due = !s.doneAt || now - new Date(s.doneAt).getTime() >= WEEK_MS;
    return {
      kind,
      label: k.label,
      minutes: k.minutes,
      due,
      doneAt: s.doneAt || null,
      inProgress: !!s.task && !s.result,
      task: s.task && !s.result ? publicTask(kind, s.task) : null,
      result: s.result || null,
      resultTask: s.result && s.task ? { ...publicTask(kind, s.task), targets: s.task.targets } : null,
    };
  });
}

// ------------------------------------------------------------ choosing words

/**
 * Words for a task: due words first, then the weakest; never words met for
 * the first time today; never two easily confused words together.
 * needRecall: prefer words whose form is already known (recall 3+ days), so
 * the learner writes with words they can produce (recall before writing).
 */
function pickTargets(n, { needRecall = false } = {}) {
  memory.refreshStatuses(true);
  const T = today();
  const words = db.getAllWords();
  const skills = memory.skillsByWord();
  const sim = similarity.similarMap(words);
  const cache = {};
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const newToday = new Set(db.wordIdsFirstSeenSince(startToday.toISOString()));
  const now = Date.now();
  const cands = [];
  for (const w of words) {
    if (!w.times_tested || newToday.has(w.id)) continue;
    const info = T.infoFor(w, cache);
    if (!info) continue;
    const rows = skills[w.id] || [];
    const recall = rows.find((r) => r.skill === "recall");
    const formKnown = recall && recall.stability >= 3;
    if (needRecall && !formKnown && rows.every((r) => r.stability < 3)) continue;
    const due = w.next_review_date && new Date(w.next_review_date).getTime() <= now;
    // What went wrong before comes first: using a word when writing, its meaning when reading.
    const open = learner.ofWord(w.id).list.filter((t) => (needRecall ? ["use", "preposition", "collocation", "form", "register"] : ["meaning", "listening", "recall"]).includes(t.area));
    cands.push({ w, info, score: (due ? 1000 : 0) + (formKnown ? 100 : 0) + 700 * Math.min(1, open.reduce((n, t) => n + t.weight, 0)) + (100 - (w.mastery_score || 0)) });
  }
  cands.sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const c of cands) {
    if (chosen.length >= n) break;
    const s = sim.get(c.w.id) || new Set();
    if (chosen.some((x) => s.has(x.w.id))) continue;
    chosen.push(c);
  }
  return chosen.map((c) => ({ wordId: c.w.id, word: headword(c.w.word), meaning: c.info.meaning, pos: c.info.pos }));
}

// ------------------------------------------------------------ generating

const READING_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    passage: { type: "string" },
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["mcq", "tfng"] },
          question: { type: "string" },
          options: { type: "array", items: { type: "string" }, description: "4 options for mcq; [] for tfng" },
          answer: { type: "string", description: "mcq: the exact text of the correct option; tfng: TRUE, FALSE or NOT GIVEN" },
          word: { type: "string", description: "the target word this question depends on, or empty" },
          explanation: { type: "string" },
        },
        required: ["type", "question", "options", "answer", "word", "explanation"],
      },
    },
  },
  required: ["title", "passage", "questions"],
};

const TASK_SCHEMA = {
  type: "object",
  properties: {
    prompt: { type: "string" },
    ideas: {
      type: "array",
      items: { type: "object", properties: { word: { type: "string" }, idea: { type: "string" } }, required: ["word", "idea"] },
    },
  },
  required: ["prompt", "ideas"],
};

function targetList(targets) {
  return targets.map((t) => `- ${t.word}${t.pos ? ` (${t.pos})` : ""}: ${t.meaning}`).join("\n");
}

function checkReading(data, targets) {
  const problems = [];
  const passage = String((data && data.passage) || "");
  const wc = wordCount(passage);
  if (wc < 180 || wc > 480) problems.push(`The passage must be 260–350 words (it has ${wc}).`);
  const missing = targets.filter((t) => !findForm(passage, t.word)).map((t) => t.word);
  if (missing.length) problems.push(`These target words are missing from the passage: ${missing.join(", ")}.`);
  const qs = Array.isArray(data && data.questions) ? data.questions : [];
  if (qs.length < 5) problems.push(`Write 6 questions (got ${qs.length}).`);
  qs.forEach((q, i) => {
    if (q.type === "mcq") {
      if (!Array.isArray(q.options) || q.options.length !== 4) problems.push(`Question ${i + 1} needs exactly 4 options.`);
      else if (!q.options.map((o) => String(o).trim()).includes(String(q.answer).trim())) problems.push(`Question ${i + 1}: the answer must be the exact text of one option.`);
    } else if (q.type === "tfng") {
      if (!["TRUE", "FALSE", "NOT GIVEN"].includes(String(q.answer).trim().toUpperCase())) problems.push(`Question ${i + 1}: the answer must be TRUE, FALSE or NOT GIVEN.`);
    } else problems.push(`Question ${i + 1} has an unknown type.`);
  });
  return { problems, missing };
}

async function generateReading() {
  const k = KINDS.reading;
  const targets = pickTargets(k.words);
  if (targets.length < k.min) return { error: `You need at least ${k.min} practised words with a study sheet for a reading passage.` };
  const user = `${profile(targets, "use_reading")}\n\nTarget words (use each once, in the sense given):\n${targetList(targets)}`;
  let data = await ai.callJson({ feature: "tasks", system: prompts.getPrompt("use_reading"), user, schema: READING_SCHEMA, maxTokens: 4000 });
  let chk = checkReading(data, targets);
  if (chk.problems.length) {
    data = await ai.callJson({
      feature: "tasks",
      system: prompts.getPrompt("use_reading"),
      user: `${user}\n\nYour previous version broke these rules — write the whole passage and questions again, fixing them:\n- ${chk.problems.join("\n- ")}`,
      schema: READING_SCHEMA,
      maxTokens: 4000,
    });
    chk = checkReading(data, targets);
  }
  const present = targets.filter((t) => !chk.missing.includes(t.word));
  const fatal = chk.problems.filter((p) => !/missing from the passage/.test(p));
  if (fatal.length || present.length < k.min) throw new Error(`The AI's passage broke the rules: ${chk.problems.join(" ")}`);
  const questions = data.questions
    .filter((q) => q.type === "tfng" || (Array.isArray(q.options) && q.options.length === 4))
    .map((q) => ({
      type: q.type,
      question: String(q.question).trim(),
      options: q.type === "tfng" ? ["TRUE", "FALSE", "NOT GIVEN"] : q.options.map((o) => String(o).trim()),
      answer: q.type === "tfng" ? String(q.answer).trim().toUpperCase() : String(q.answer).trim(),
      word: String(q.word || "").trim(),
      explanation: String(q.explanation || "").trim(),
    }));
  return { title: String(data.title || "Reading").trim(), passage: String(data.passage).trim(), questions, targets: present, createdAt: new Date().toISOString() };
}

async function generateTask(kind) {
  const k = KINDS[kind];
  let targets = pickTargets(k.words, { needRecall: true });
  if (targets.length < k.min) return { error: `You need at least ${k.min} words you can already recall for this task. Practise on Today for a few more days.` };
  const user = `${profile(targets, "use_writing")}\n\nTarget ideas (the learner must express each one with the word given — do NOT show the word):\n${targetList(targets)}`;
  const system = prompts.getPrompt("use_writing");
  const leaks = (data) => {
    const bad = [];
    const prompt = String((data && data.prompt) || "");
    for (const t of targets) {
      const idea = ((data && data.ideas) || []).find((x) => String(x.word || "").toLowerCase() === t.word.toLowerCase());
      if (!idea || !String(idea.idea || "").trim()) bad.push(`No idea was written for "${t.word}".`);
      else if (findForm(idea.idea, t.word)) bad.push(`The idea for "${t.word}" contains the word itself.`);
      if (findForm(prompt, t.word)) bad.push(`The task text contains the target word "${t.word}".`);
    }
    return bad;
  };
  let data = await ai.callJson({ feature: "tasks", system, user, schema: TASK_SCHEMA, maxTokens: 1500 });
  let bad = leaks(data);
  if (bad.length) {
    data = await ai.callJson({ feature: "tasks", system, user: `${user}\n\nFix these problems and write it again:\n- ${bad.join("\n- ")}`, schema: TASK_SCHEMA, maxTokens: 1500 });
    bad = leaks(data);
  }
  // Drop any word that still leaks; keep the task if enough remain.
  const prompt = String(data.prompt || "").trim();
  targets = targets
    .map((t) => ({ ...t, idea: String((((data.ideas || []).find((x) => String(x.word || "").toLowerCase() === t.word.toLowerCase()) || {}).idea) || "").trim() }))
    .filter((t) => t.idea && !findForm(t.idea, t.word) && !findForm(prompt, t.word));
  if (targets.length < k.min) throw new Error(`The AI kept giving the words away: ${bad.join(" ")}`);
  return { prompt, targets, createdAt: new Date().toISOString() };
}

/** Make (or remake) this week's task of one kind. */
async function generate(kind) {
  if (!KINDS[kind] || KINDS[kind].soon) return { error: "This task is not available yet." };
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings to make this task." };
  const task = kind === "reading" ? await generateReading() : await generateTask(kind);
  if (task.error) return task;
  const st = load();
  st[kind] = { task, result: null, doneAt: (st[kind] && st[kind].doneAt) || null };
  save(st);
  return { ok: true, status: status() };
}

function discard(kind) {
  const st = load();
  if (st[kind]) {
    st[kind].task = null;
    st[kind].result = null;
  }
  save(st);
  return { status: status() };
}

// ------------------------------------------------------------ marking

function log(wordId, kind, skill, rating, userAnswer, correctAnswer, explanation, errorType) {
  db.addWordEvent({
    wordId,
    examId: null,
    questionType: `${kind}:task`,
    source: "weekly",
    aspect: skill,
    difficulty: skill === "meaning" ? "recognition" : "production",
    prompt: `Weekly ${kind} task`,
    userAnswer: String(userAnswer || "").slice(0, 500),
    correct: rating >= 3,
    correctAnswer,
    explanation,
    errorType,
    skill,
    rating,
  });
  const w = db.getWordById(wordId);
  if (w) db.updateWord(wordId, { times_tested: w.times_tested + 1, times_correct: w.times_correct + (rating >= 3 ? 1 : 0) });
}

function submitReading(answers) {
  const st = load();
  const s = st.reading;
  if (!s || !s.task) return { error: "There is no reading passage to mark." };
  const t = s.task;
  const marks = t.questions.map((q, i) => {
    const given = String((answers || [])[i] || "").trim();
    const correct = q.type === "tfng" ? given.toUpperCase() === q.answer : given === q.answer;
    return { given, correct, answer: q.answer, explanation: q.explanation, word: q.word };
  });
  // A question about a word = evidence of its meaning (one per word: worst counts).
  const byWord = {};
  marks.forEach((m) => {
    if (!m.word) return;
    const tgt = t.targets.find((x) => x.word.toLowerCase() === m.word.toLowerCase());
    if (!tgt) return;
    byWord[tgt.wordId] = Math.min(byWord[tgt.wordId] || 3, m.correct ? 3 : 1);
  });
  // Understanding the text itself, question by question.
  t.questions.forEach((q, i) => db.addLog({ kind: "reading", source: "weekly", item: q.type, correct: marks[i].correct, answer: marks[i].given || "(I don't know)", right: q.answer, n: i + 1 }));
  Object.entries(byWord).forEach(([id, rating]) => {
    log(Number(id), "reading", "meaning", rating, "", "", "Reading passage question");
    memory.recomputeWord(Number(id));
  });
  const score = marks.filter((m) => m.correct).length;
  s.result = { marks, score, total: marks.length, doneAt: new Date().toISOString() };
  s.doneAt = s.result.doneAt;
  save(st);
  return { result: s.result, status: status() };
}

const MARK_SCHEMA = () => ({
  type: "object",
  properties: {
    words: {
      type: "array",
      items: {
        type: "object",
        properties: { word: { type: "string" }, verdict: { type: "string", enum: ["correct", "partial", "incorrect", "missing"] }, note: { type: "string" } },
        required: ["word", "verdict", "note"],
      },
    },
    feedback: { type: "array", items: { type: "string" } },
    mistakes: writing.mistakeSchema(),
  },
  required: ["words", "feedback", "mistakes"],
});

async function submitTask(kind, text) {
  const st = load();
  const s = st[kind];
  if (!s || !s.task) return { error: "There is no task to mark." };
  const answer = String(text || "").trim();
  if (wordCount(answer) < 40) return { error: "Write a little more first (at least 40 words) so there is something to mark." };
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings to have your answer marked." };
  const t = s.task;
  const user =
    `Task: ${t.prompt}\n\nTarget words (and the idea each should express):\n` +
    t.targets.map((x) => `- ${x.word}: ${x.idea}`).join("\n") +
    `\n\nThe learner's answer:\n${answer}`;
  const m = await ai.callJson({ feature: "writing", system: writing.system("use_marking"), user, schema: MARK_SCHEMA(), maxTokens: 6000 });
  const said = t.targets.map((x) => {
    const r = ((m && m.words) || []).find((y) => String(y.word || "").toLowerCase() === x.word.toLowerCase()) || {};
    const form = findForm(answer, x.word);
    // The app checks the text itself: a word that is not there is missing.
    let verdict = form ? (["correct", "partial", "incorrect"].includes(r.verdict) ? r.verdict : "correct") : "missing";
    return { wordId: x.wordId, word: x.word, idea: x.idea, verdict, note: String(r.note || "").trim(), form };
  });
  const check = (
    await writing.check([{ text: answer, mistakes: m && m.mistakes, words: said.map((w) => ({ word: w.word, meaning: w.idea, ok: ["correct", "missing"].includes(w.verdict) })), source: `weekly-${kind}` }])
  )[0];
  const words = writing.settle(said, check);
  for (const w of words) {
    if (w.verdict === "missing") {
      // Needed but not produced: a failed recall.
      log(w.wordId, kind, "recall", 1, "", w.word, `Not used — the idea "${w.idea}" needed "${w.word}".`);
    } else {
      log(w.wordId, kind, "recall", 3, w.form, w.word, "Used in the task");
      const own = check.edits.find((e) => e.word && e.word.toLowerCase() === w.word.toLowerCase());
      log(w.wordId, kind, "use", w.verdict === "correct" ? 3 : w.verdict === "partial" ? 2 : 1, own ? own.wrong : w.form, own ? own.right : "", w.note, own ? own.aspect : null);
    }
    memory.recomputeWord(w.wordId);
  }
  // v22: mistakes that are not about the target words -> "New mistakes".
  let otherIssues = [];
  try {
    otherIssues = mistakes.record({
      source: `weekly-${kind}`,
      text: answer,
      check,
      focusErrors: words.filter((w) => w.verdict === "partial" || w.verdict === "incorrect").length,
    }).issues;
  } catch (e) {
    otherIssues = [];
  }
  s.result = {
    answer,
    words,
    otherIssues,
    feedback: (m && m.feedback) || [],
    corrections: check.edits.map(writing.line),
    corrected: check.corrected,
    later: !check.ok,
    used: words.filter((w) => w.verdict !== "missing").length,
    total: words.length,
    doneAt: new Date().toISOString(),
  };
  s.doneAt = s.result.doneAt;
  save(st);
  return { result: s.result, status: status() };
}

/** What is sent when the learner says that something in a weekly task is wrong. n: the question of the reading passage. */
function about(kind, n) {
  const s = load()[kind];
  const t = s && s.task;
  if (!t) return null;
  const r = s.result;
  if (kind === "reading") {
    const q = t.questions[n];
    if (!q) return null;
    const m = r && r.marks && r.marks[n];
    return {
      type: `reading_${q.type}`,
      word: (t.targets || []).map((x) => x.word).join(", "),
      question: { situation: t.passage, sentence: q.question, options: q.options, right: q.answer, why: q.explanation },
      answer: m ? m.given : "",
      result: m ? (m.correct ? "correct" : "wrong") : "not answered",
    };
  }
  return {
    type: `task_${kind}`,
    word: t.targets.map((x) => x.word).join(", "),
    meaning: t.targets.map((x) => `${x.word}: ${x.idea}`).join("; "),
    question: { situation: t.prompt },
    answer: r ? r.answer : "",
    result: r ? JSON.stringify({ words: r.words.map(({ word, verdict, note }) => ({ word, verdict, note })), corrections: r.corrections }) : "not answered",
  };
}

async function submit(kind, payload) {
  if (kind === "reading") return submitReading(payload && payload.answers);
  if (KINDS[kind] && !KINDS[kind].soon) return submitTask(kind, payload && payload.text);
  return { error: "Unknown task." };
}

// ------------------------------------------------------------ register backfill

let registerBusy = false;
/**
 * Words without a register (sheets written before Phase 4) get one from the
 * AI, 60 at a time. Returns how many were filled.
 */
async function fillRegister(limit = 60) {
  if (registerBusy || !ai.isConfigured()) return { filled: 0 };
  const T = today();
  const cache = {};
  const todo = db
    .getAllWords()
    .filter((w) => !w.register)
    .map((w) => ({ w, info: T.infoFor(w, cache) }))
    .slice(0, limit);
  if (!todo.length) return { filled: 0 };
  registerBusy = true;
  try {
    const data = await ai.callJson({
      feature: "auto",
      quiet: true,
      system: prompts.getPrompt("register_classify"),
      user: todo.map(({ w, info }) => `- ${headword(w.word)}${info && info.meaning ? `: ${info.meaning}` : ""}`).join("\n"),
      schema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: { word: { type: "string" }, register: { type: "string", enum: ["academic", "neutral", "informal"] }, note: { type: "string" } },
              required: ["word", "register", "note"],
            },
          },
        },
        required: ["items"],
      },
      maxTokens: 4000,
    });
    let filled = 0;
    for (const it of (data && data.items) || []) {
      const hit = todo.find(({ w }) => headword(w.word).toLowerCase() === String(it.word || "").toLowerCase().trim());
      if (hit && ["academic", "neutral", "informal"].includes(it.register)) {
        db.updateWord(hit.w.id, { register: it.register, register_note: String(it.note || "").trim() });
        filled++;
      }
    }
    return { filled, remaining: db.getAllWords().filter((w) => !w.register).length };
  } finally {
    registerBusy = false;
  }
}

module.exports = { KINDS, status, about, generate, submit, discard, fillRegister, _internal: { pickTargets, findForm, checkReading } };
