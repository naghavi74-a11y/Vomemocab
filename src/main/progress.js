// Phase 5 of the learning-science audit: measure what you really keep.
//  - Monthly retention check: a random sample of your best-known words, typed
//    from memory with no cue. The share recalled is your TRUE retention.
//  - Problem words: words forgotten 3+ times, with their mistake history and a
//    fresh explanation + new memory hook from the AI.
//  - Word value (frequency, academic, IELTS topics) for choosing new words.
//  - The Progress screen: the numbers from the audit's "How to tell it works".

const db = require("./db");
const memory = require("./memory");
const ai = require("./aiService");
const prompts = require("./prompts");
const learner = require("./learner");

const DAY = 86400000;
const CHECK_EVERY_DAYS = 30;
const CHECK_SIZE = 10;
const CHECK_MIN = 3;
const PROBLEM_LAPSES = 3;

function T() {
  return require("./today")._internal;
}
function getJson(key, fallback) {
  try {
    const v = JSON.parse(db.getSetting(key) || "null");
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}
function setJson(key, v) {
  db.setSetting(key, JSON.stringify(v));
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ------------------------------------------------------------ retention check

// Mastered words first; while there are few of them, words you know well
// (learned, or a recall memory of 2+ weeks) — never words reviewed in the
// last 7 days, so the check measures memory over a real delay.
function eligibleForCheck() {
  memory.refreshStatuses(true);
  const skills = memory.skillsByWord();
  const cache = {};
  const now = Date.now();
  const out = { mastered: [], wellKnown: [] };
  for (const w of db.getAllWords()) {
    const rows = skills[w.id] || [];
    const last = rows.map((r) => r.last_review).filter(Boolean).sort().pop();
    if (last && now - new Date(last).getTime() < 7 * DAY) continue;
    if (!T().infoFor(w, cache)) continue;
    const recall = rows.find((r) => r.skill === "recall");
    if (w.state === "mastered") out.mastered.push(w);
    else if (w.state === "learned" || (recall && recall.stability >= 14)) out.wellKnown.push(w);
  }
  return out;
}

function checkStatus() {
  const hist = getJson("retention_checks", []);
  const last = hist[hist.length - 1] || null;
  const cur = getJson("retention_current", null);
  const el = eligibleForCheck();
  const eligible = el.mastered.length + el.wellKnown.length;
  const due = !last || Date.now() - new Date(last.date).getTime() >= CHECK_EVERY_DAYS * DAY;
  return {
    due,
    last,
    history: hist.slice(-12),
    eligible,
    mastered: el.mastered.length,
    canRun: eligible >= CHECK_MIN,
    current: cur ? { startedAt: cur.startedAt, items: cur.items.map((i) => ({ id: i.id, meaning: i.meaning, pos: i.pos, cloze: i.cloze })) } : null,
  };
}

function startCheck() {
  const existing = getJson("retention_current", null);
  if (existing) return { status: checkStatus() };
  const el = eligibleForCheck();
  const picked = [...shuffle(el.mastered), ...shuffle(el.wellKnown)].slice(0, CHECK_SIZE);
  if (picked.length < CHECK_MIN) return { error: `The check needs at least ${CHECK_MIN} words you know well that you haven't reviewed for a week. Keep practising — it will be ready soon.` };
  const cache = {};
  const items = picked.map((w) => T().makeItem("recall_free", w, T().infoFor(w, cache), []));
  setJson("retention_current", { startedAt: new Date().toISOString(), items, fromMastered: picked.filter((w) => w.state === "mastered").length });
  return { status: checkStatus() };
}

/** A question of the check that is wrong: it leaves the check. */
function reportCheck(itemId) {
  const cur = getJson("retention_current", null);
  const it = cur && cur.items.find((x) => x.id === itemId);
  if (!it) return { error: "This question is out of date." };
  const w = db.getWordById(it.wordId);
  if (w && it.cloze) require("./senses").block(w, it.meaning, [it.filled]);
  cur.items = cur.items.filter((x) => x !== it);
  if (cur.items.length) setJson("retention_current", cur);
  else db.setSetting("retention_current", "");
  return { about: { type: "check", word: it.word, meaning: it.meaning, question: { sentence: it.filled, gap: it.cloze, right: it.answer }, answer: "", result: "not answered" }, status: checkStatus() };
}

function submitCheck(answers) {
  const cur = getJson("retention_current", null);
  if (!cur) return { error: "There is no retention check running." };
  const N = T().norm;
  const L = T().levenshtein;
  const results = cur.items.map((it, i) => {
    const a = N((answers || [])[i] || "");
    const exact = it.accepted.includes(a);
    const other = exact || !a ? null : learner.wordFor(a);
    const another = other && other !== it.word;
    const near = !exact && !another && a.length >= 3 && it.accepted.some((x) => L(a, x) <= (x.length <= 5 ? 1 : 2));
    const recalled = exact || near;
    db.addWordEvent({
      wordId: it.wordId,
      examId: null,
      questionType: "check:recall",
      source: "check",
      aspect: "recall",
      mixed: recalled || !another ? null : other,
      idk: !a,
      difficulty: "production",
      prompt: it.cloze || it.meaning,
      userAnswer: (answers || [])[i] || "",
      correct: recalled,
      correctAnswer: it.answer,
      explanation: "Monthly retention check",
      skill: "recall",
      rating: recalled ? 3 : 1,
    });
    const w = db.getWordById(it.wordId);
    if (w) db.updateWord(it.wordId, { times_tested: w.times_tested + 1, times_correct: w.times_correct + (recalled ? 1 : 0) });
    memory.recomputeWord(it.wordId);
    return { wordId: it.wordId, word: it.word, meaning: it.meaning, given: (answers || [])[i] || "", answer: it.answer, recalled, spelling: near };
  });
  const correct = results.filter((r) => r.recalled).length;
  const entry = { date: new Date().toISOString(), total: results.length, correct, rate: Math.round((correct / results.length) * 100), fromMastered: cur.fromMastered || 0, results };
  const hist = getJson("retention_checks", []);
  hist.push(entry);
  setJson("retention_checks", hist.slice(-36));
  db.setSetting("retention_current", "");
  return { result: entry, status: checkStatus() };
}

// ------------------------------------------------------------ problem words

function problemWords() {
  const skills = memory.skillsByWord();
  const out = [];
  for (const w of db.getAllWords()) {
    const rows = skills[w.id] || [];
    const lapses = rows.reduce((n, r) => n + (r.lapses || 0), 0);
    if (lapses < PROBLEM_LAPSES) continue;
    const mistakes = db
      .getWordEventsChrono(w.id)
      .filter((e) => !e.correct && !e.voided)
      .slice(-8)
      .reverse()
      .map((e) => ({ date: e.created_at, task: e.question_type, answer: e.user_answer, correct: e.correct_answer, note: e.explanation }));
    let help = null;
    try {
      help = w.help_json ? JSON.parse(w.help_json) : null;
    } catch (e) {
      help = null;
    }
    out.push({ id: w.id, word: w.word, state: w.state, memory: w.mastery_score, lapses, bySkill: rows.filter((r) => r.lapses).map((r) => ({ skill: r.skill, lapses: r.lapses })), mistakes, help });
  }
  return out.sort((a, b) => b.lapses - a.lapses);
}

async function freshHelp(wordId) {
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings to get a fresh explanation." };
  const w = db.getWordById(wordId);
  if (!w) return { error: "Word not found." };
  db.addLog({ kind: "help", source: "progress", item: "fresh", wordId });
  const info = T().infoFor(w, {}) || { meaning: w.note || "", hook: "" };
  const mistakes = db
    .getWordEventsChrono(wordId)
    .filter((e) => !e.correct && !e.voided)
    .slice(-8)
    .map((e) => `- ${e.question_type}: answered "${e.user_answer || ""}"${e.correct_answer ? `, right answer "${e.correct_answer}"` : ""}`)
    .join("\n");
  const data = await ai.callJson({
    feature: "sheet",
    system: prompts.getPrompt("problem_word"),
    user: `${require("./learnerContext").build([w], { job: "problem_word" })}\n\nWord: ${w.word}\nSense studied: ${info.meaning}\nOld memory hook: ${info.hook || "(none)"}\n${w.context ? `The learner met it in: "${w.context}"\n` : ""}Their mistakes:\n${mistakes || "(none logged)"}`,
    schema: {
      type: "object",
      properties: {
        explanation: { type: "string" },
        memoryHook: { type: "string" },
        examples: { type: "array", items: { type: "string" } },
        tip: { type: "string" },
      },
      required: ["explanation", "memoryHook", "examples", "tip"],
    },
    maxTokens: 900,
  });
  const help = {
    explanation: String(data.explanation || "").trim(),
    memoryHook: String(data.memoryHook || "").trim(),
    examples: (data.examples || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 3),
    tip: String(data.tip || "").trim(),
    at: new Date().toISOString(),
  };
  db.updateWord(wordId, { help_json: JSON.stringify(help) });
  return { help };
}

// ------------------------------------------------------------ word value backfill

// Ask the AI how valuable each word is. lines = "- word: sense" strings.
async function rateValue(lines) {
  const data = await ai.callJson({
    feature: "auto",
      quiet: true,
    system: prompts.getPrompt("word_value"),
    user: lines.join("\n"),
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              word: { type: "string" },
              frequencyBand: { type: "integer", enum: [1, 2, 3, 4, 5] },
              academicWord: { type: "boolean" },
              ieltsTopic: { type: "boolean" },
            },
            required: ["word", "frequencyBand", "academicWord", "ieltsTopic"],
          },
        },
      },
      required: ["items"],
    },
    maxTokens: 4000,
  });
  const out = new Map();
  for (const it of (data && data.items) || []) {
    const band = Number(it.frequencyBand);
    const key = String(it.word || "").toLowerCase().trim();
    if (key && band >= 1 && band <= 5) out.set(key, { freq_band: band, academic: it.academicWord ? 1 : 0, ielts_topic: it.ieltsTopic ? 1 : 0 });
  }
  return out;
}

let valueBusy = false;
async function fillValue(limit = 60) {
  if (valueBusy || !ai.isConfigured()) return { filled: 0 };
  const cache = {};
  const todo = db
    .getAllWords()
    .filter((w) => !w.freq_band)
    .slice(0, limit)
    .map((w) => ({ w, info: T().infoFor(w, cache) }));
  if (!todo.length) return { filled: 0 };
  valueBusy = true;
  try {
    const rated = await rateValue(todo.map(({ w, info }) => `- ${w.word}${info && info.meaning ? `: ${info.meaning}` : ""}`));
    let filled = 0;
    for (const { w } of todo) {
      const v = rated.get(w.word.toLowerCase());
      if (v) {
        db.updateWord(w.id, v);
        filled++;
      }
    }
    return { filled };
  } finally {
    valueBusy = false;
  }
}

// Inbox words get the same value tag. A word you already have keeps its
// value; the rest are rated by the AI in the sense of the sentence you met.
let inboxValueBusy = false;
async function fillInboxValue(limit = 40) {
  if (inboxValueBusy) return { filled: 0, busy: true };
  const waiting = db.getPendingWords().filter((p) => !p.needs_pick && !p.freq_band);
  if (!waiting.length) return { filled: 0 };
  inboxValueBusy = true;
  try {
    let filled = 0;
    const known = new Map(db.getAllWords().filter((w) => w.freq_band).map((w) => [w.word_lower, w]));
    const todo = [];
    let aiFilled = 0;
    for (const p of waiting) {
      const k = known.get(p.word_lower);
      if (k) {
        db.setPendingValue(p.id, k);
        filled++;
      } else todo.push(p);
    }
    if (!todo.length) return { filled, waiting: 0 };
    if (!ai.isConfigured()) return { filled, waiting: todo.length, noAi: true, error: "No AI model is connected — open Settings." };
    const batch = todo.slice(0, limit);
    try {
      const rated = await rateValue(
        batch.map((p) => `- ${p.word}${p.context ? `: as used in "${String(p.context).slice(0, 300)}"` : ""}`)
      );
      for (const p of batch) {
        const v = rated.get(p.word_lower);
        if (v) {
          db.setPendingValue(p.id, v);
          filled++;
          aiFilled++;
        }
      }
    } catch (e) {
      // Words you already have were tagged above; the rest wait for a retry.
      return { filled, waiting: todo.length, error: e.message };
    }
    return { filled, waiting: Math.max(0, todo.length - aiFilled) };
  } finally {
    inboxValueBusy = false;
  }
}

function valueLabel(w) {
  if (!w.freq_band) return null;
  const s = T().valueScore(w);
  return s >= 10 ? "high" : s >= 6 ? "medium" : "low";
}

// ------------------------------------------------------------ the numbers

function pct(a, b) {
  return b ? Math.round((a / b) * 100) : null;
}

function metrics() {
  memory.refreshStatuses(true);
  const now = Date.now();
  const since30 = now - 30 * DAY;
  const words = db.getAllWords();
  const skills = memory.skillsByWord();
  const all = db.handle().prepare(`SELECT * FROM word_events WHERE voided = 0 ORDER BY created_at ASC, id ASC`).all();

  // Recall on due reviews: recall answers that were a REVIEW (an earlier recall
  // on a previous day), first try of the day, last 30 days.
  const firstRecallDay = {};
  const seenDay = new Set();
  let revTotal = 0;
  let revRight = 0;
  for (const e of all) {
    if (e.skill !== "recall") continue;
    const day = String(e.created_at).slice(0, 10);
    const key = `${e.word_id}:${day}`;
    const prior = firstRecallDay[e.word_id];
    if (!prior) firstRecallDay[e.word_id] = day;
    if (seenDay.has(key)) continue;
    seenDay.add(key);
    if (prior && prior < day && new Date(e.created_at).getTime() >= since30) {
      revTotal++;
      if (e.rating >= 3 || e.correct) revRight++;
    }
  }

  // Calibration: answers marked "sure" that were right (last 30 days).
  const sure = all.filter((e) => e.confidence === "sure" && new Date(e.created_at).getTime() >= since30);
  const sureRight = sure.filter((e) => e.correct).length;

  // Practice days and minutes (finished Today sessions).
  const hist = getJson("today_history", []);
  const last7 = new Set(hist.filter((h) => now - new Date(h.finishedAt).getTime() < 7 * DAY).map((h) => h.day));
  const mins = hist
    .filter((h) => h.startedAt && h.finishedAt)
    .slice(-30)
    // v37: the time spent in the parts, without the breaks between them
    .map((h) => (h.secs != null ? h.secs / 60 : (new Date(h.finishedAt) - new Date(h.startedAt)) / 60000))
    .filter((m) => m > 0 && m < 180)
    .sort((a, b) => a - b);
  const median = mins.length ? Math.round(mins[Math.floor(mins.length / 2)]) : null;
  const days14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now - i * DAY);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    days14.push({ day: key, practised: hist.some((h) => h.day === key) });
  }

  // Backlog: words more than 2 days overdue.
  const backlog = words.filter((w) => w.next_review_date && now - new Date(w.next_review_date).getTime() > 2 * DAY).length;
  const problems = problemWords().length;
  const tested = words.filter((w) => w.times_tested > 0).length;

  // Recall in writing (weekly tasks that do not list the words).
  const writing = all.filter((e) => /^(writing|speaking):task$/.test(e.question_type || "") && e.skill === "recall");
  const byMonth = {};
  writing.forEach((e) => {
    const m = String(e.created_at).slice(0, 7);
    byMonth[m] = byMonth[m] || { used: 0, total: 0 };
    byMonth[m].total++;
    if (e.rating >= 3) byMonth[m].used++;
  });

  // Stable words: recall memory lasting 3+ weeks.
  const recallRows = Object.values(skills).flat().filter((r) => r.skill === "recall");
  const stable = recallRows.filter((r) => r.stability >= 21).length;

  const checks = getJson("retention_checks", []);
  const lastCheck = checks[checks.length - 1] || null;

  return {
    rows: [
      { key: "recall", label: "Recall on due reviews", value: pct(revRight, revTotal), unit: "%", detail: `${revRight} of ${revTotal} reviews in the last 30 days`, target: "85–90%", ok: revTotal ? pct(revRight, revTotal) >= 85 : null },
      { key: "retention", label: "30-day retention", value: lastCheck ? lastCheck.rate : null, unit: "%", detail: lastCheck ? `${lastCheck.correct} of ${lastCheck.total} words, monthly check of ${new Date(lastCheck.date).toLocaleDateString()}` : "Run the monthly retention check", target: "80% or more", ok: lastCheck ? lastCheck.rate >= 80 : null },
      { key: "days", label: "Practice days", value: last7.size, unit: " of 7", detail: "days with at least two parts, in the last 7 days", target: "5 or more", ok: hist.length ? last7.size >= 5 : null },
      { key: "minutes", label: "Daily minutes", value: median, unit: " min", detail: "median daily practice", target: "10–20 min", ok: median == null ? null : median >= 10 && median <= 20 },
      { key: "backlog", label: "Review backlog", value: backlog, unit: "", detail: "words more than 2 days overdue", target: "close to 0", ok: backlog <= 5 },
      { key: "problems", label: "Problem words", value: problems, unit: "", detail: `${pct(problems, tested) || 0}% of practised words (forgotten 3+ times)`, target: "under 5%", ok: tested ? pct(problems, tested) < 5 : null },
      { key: "calibration", label: "Calibration", value: pct(sureRight, sure.length), unit: "%", detail: `${sureRight} of ${sure.length} "I'm sure" answers were right`, target: "90% or more", ok: sure.length ? pct(sureRight, sure.length) >= 90 : null },
      { key: "writing", label: "Recall in writing", value: writing.length ? pct(writing.filter((e) => e.rating >= 3).length, writing.length) : null, unit: "%", detail: Object.keys(byMonth).length ? Object.entries(byMonth).map(([m, v]) => `${m}: ${v.used}/${v.total}`).join(", ") : "Do a weekly Writing or Speaking task", target: "rising month by month", ok: null },
      { key: "stable", label: "Stable words", value: stable, unit: "", detail: `words whose recall now lasts 3+ weeks (of ${recallRows.length} with recall measured)`, target: "rising", ok: null },
      (() => {
        // v22: accuracy of your own writing, from the sentences the AI marked.
        let er = { value: null, before: null, texts: 0, words: 0 };
        try {
          er = require("./mistakes").errorRate(30);
        } catch (e) {
          /* no writing yet */
        }
        return {
          key: "accuracy",
          label: "Errors per 100 words",
          value: er.value,
          unit: "",
          detail: er.texts ? `${er.words} words in ${er.texts} marked texts, last 30 days${er.before != null ? ` (30 days before: ${er.before})` : ""}` : "Write sentences in Today or on a study sheet",
          target: "falling month by month",
          ok: er.value != null && er.before != null ? er.value <= er.before : null,
        };
      })(),
    ],
    days14,
    // v13: the sea picture and the five skills.
    depth: memory.depthCounts(now),
    skills: skillAverages(words, skills, now),
  };
}

// Average strength (0-100) of each skill over the words where it is measured.
function skillAverages(words, skills, now) {
  const out = {};
  for (const sk of memory.SKILLS) {
    const vals = [];
    for (const w of words) {
      const r = (skills[w.id] || []).find((x) => x.skill === sk);
      if (r) vals.push(memory.skillStrength(r, now));
    }
    out[sk] = { avg: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null, words: vals.length };
  }
  return out;
}

module.exports = {
  checkStatus,
  startCheck,
  submitCheck,
  reportCheck,
  problemWords,
  freshHelp,
  fillValue,
  fillInboxValue,
  valueLabel,
  metrics,
  PROBLEM_LAPSES,
};
