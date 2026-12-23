// Today — the short daily practice loop (Phase 2 of the learning-science audit).
//
//  - A 10–15 minute queue: due words first, then a capped number of new words.
//  - Recall is the default task: a meaning (and a sentence with a gap) and you
//    type the word. A correct synonym gets a second chance: "right meaning —
//    which word did you study?".
//  - Tasks get harder across days as the memory grows (FSRS stability of the
//    recall skill): recognition -> recall with a cue -> recall without a cue
//    -> use in your own sentence. Recall always comes before sentence writing.
//  - A missed item comes back a few items later until it is right once. Only
//    the FIRST attempt of the day counts for the memory model.
//  - One-tap confidence: "I'm sure" / "I'm guessing". Right-but-guessed counts
//    as weaker evidence (Hard); sure-but-wrong gets a fuller explanation and
//    comes back sooner.
//  - Items are built offline from the study sheets, so the queue needs no AI.
//    The AI is used only to check a possible synonym and to mark sentences.

const db = require("./db");
const memory = require("./memory");
const ai = require("./aiService");
const prompts = require("./prompts");
const similarity = require("./similarity");
const mistakes = require("./mistakes");

const IDK = "__idk__";
// listenAccent: voice for listening practice — "en_US", "en_GB" or "mix".
const DEFAULTS = { newPerDay: 6, reminderEnabled: true, reminderHour: 19, listenAccent: "en_US" };
const LISTEN_ACCENTS = ["en_US", "en_GB", "mix"];
const TARGET_SECONDS = 12 * 60; // aim inside the 10–15 minute window
const MAX_REVIEWS = 30;
const SECONDS = { intro: 25, choose_meaning: 15, recall_cued: 25, recall_free: 30, use_sentence: 90, dictation: 20, listen_meaning: 25, register_choice: 12 };
const CUED_UNTIL_DAYS = 3; // recall stability below this: give a cue
const FREE_UNTIL_DAYS = 14; // below this: recall without a cue; above: use in a sentence
const SESSION_KEY = "today_session_v1";
const SKILL_OF = {
  choose_meaning: "meaning",
  recall_cued: "recall",
  recall_free: "recall",
  use_sentence: "use",
  dictation: "listening",
  listen_meaning: "listening",
  register_choice: "use",
};
// Phase 4: the spoken form and register, in small doses inside the daily queue.
const MAX_LISTENING = 4;
const MAX_REGISTER = 2;
const REGISTER_EVERY_DAYS = 21;
const REGISTER_OPTIONS = { academic: "A formal essay or report", informal: "A chat with a friend", neutral: "Both — it is neutral" };
let audioAvailable = null; // null = ask pronunciation.js
function hasAudio() {
  if (audioAvailable != null) return audioAvailable;
  try {
    return require("./pronunciation").isAvailable();
  } catch (e) {
    return false;
  }
}
const COUNTER = { form: "err_form", grammar: "err_form", collocation: "err_collocation", preposition: "err_preposition", meaning: "err_meaning" };

// ------------------------------------------------------------ settings

function getSettings() {
  let s = {};
  try {
    s = JSON.parse(db.getSetting("today_settings") || "{}");
  } catch (e) {
    s = {};
  }
  return { ...DEFAULTS, ...s };
}

function setSettings(input) {
  const cur = getSettings();
  const n = Number(input && input.newPerDay);
  const h = Number(input && input.reminderHour);
  const next = {
    newPerDay: Number.isFinite(n) ? Math.max(0, Math.min(20, Math.round(n))) : cur.newPerDay,
    reminderEnabled: input && "reminderEnabled" in input ? !!input.reminderEnabled : cur.reminderEnabled,
    reminderHour: Number.isFinite(h) ? Math.max(0, Math.min(23, Math.round(h))) : cur.reminderHour,
    listenAccent: input && LISTEN_ACCENTS.includes(input.listenAccent) ? input.listenAccent : cur.listenAccent,
  };
  db.setSetting("today_settings", JSON.stringify(next));
  return next;
}

// The voice for listening practice comes from the setting; "mix" keeps the
// item's own random pick. Changing the setting also changes items already in
// today's session.
function pickAccent() {
  const lp = require("./lang").profile();
  if (lp.code !== "en") return lp.defaultVoice; // v26: one voice for German
  const a = getSettings().listenAccent;
  return a === "mix" ? (Math.random() < 0.5 ? "en_GB" : "en_US") : a;
}
function voiceFor(it) {
  const lp = require("./lang").profile();
  if (lp.code !== "en") return lp.defaultVoice;
  const a = getSettings().listenAccent;
  return a === "mix" ? it.accent || "en_US" : a;
}

// ------------------------------------------------------------ helpers

function pad(n) {
  return String(n).padStart(2, "0");
}
function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function headword(word) {
  return String(word).replace(/\(.*?\)/g, "").trim();
}
function norm(s) {
  const t = String(s == null ? "" : s)
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/^["'(\[\s]+|["'.!?,;:)\]\s]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(to|a|an|the)\s+/, "")
    .trim();
  if (require("./lang").active() !== "de") return t;
  // v26 German: the article is not needed to recall a noun, and ä ö ü ß may be
  // typed as ae oe ue ss on a keyboard without them.
  return t
    .replace(/^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines)\s+/, "")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
}
function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("The AI took too long to answer.")), ms))]);
}

// ------------------------------------------------------------ word info (offline, from study sheets)

function sheetEntries(sessionId, cache) {
  if (!(sessionId in cache)) {
    let entries = [];
    try {
      const row = db.getSheetBySession(sessionId);
      const c = row ? JSON.parse(row.content) : [];
      entries = Array.isArray(c) ? c : c.entries || [];
    } catch (e) {
      entries = [];
    }
    cache[sessionId] = entries;
  }
  return cache[sessionId];
}

function infoFor(word, cache) {
  const entries = sheetEntries(word.session_id, cache);
  const e = entries.find((x) => String((x && x.word) || "").toLowerCase().trim() === word.word_lower) || null;
  const meanings = (e && Array.isArray(e.mainMeanings) ? e.mainMeanings : []).filter((m) => m && m.meaning);
  const studied = word.note && word.note.trim() ? word.note.trim() : "";
  const meaning = studied || (meanings[0] && meanings[0].meaning) || "";
  if (!meaning) return null;
  const context = word.context && word.context.trim() ? word.context.trim() : "";
  const examples = [
    context,
    ...meanings.map((m) => m.example),
    ...((e && e.collocations) || []).map((c) => c && c.example),
    ...((e && e.prepositions) || []).map((p) => p && p.example),
  ]
    .filter(Boolean)
    .map((x) => String(x).trim().replace(/^["“]|["”]$/g, ""));
  // A problem word's fresh explanation (Phase 5) brings a new hook and examples.
  let help = null;
  try {
    help = word.help_json ? JSON.parse(word.help_json) : null;
  } catch (err) {
    help = null;
  }
  if (help && Array.isArray(help.examples)) help.examples.forEach((x) => x && examples.push(String(x).trim()));
  // Your own sentence comes first; "example" is the sheet's own example.
  const sheetExample = examples.find((x) => x && x !== context) || "";
  return {
    meaning,
    context,
    source: word.source_note || "",
    pos: (meanings[0] && meanings[0].partOfSpeech) || (e && e.partsOfSpeech && e.partsOfSpeech[0]) || "",
    examples: Array.from(new Set(examples.filter(Boolean))),
    example: sheetExample,
    hook: (help && help.memoryHook) || (e && e.memoryHook) || "",
    tip: (help && help.tip) || "",
    notes: (e && e.criticalNotes) || [],
    collocation: (e && e.collocations && e.collocations[0] && e.collocations[0].phrase) || "",
    preposition: (e && e.prepositions && e.prepositions[0] && e.prepositions[0].correctForm) || "",
  };
}

// A sentence from the sheet with the word replaced by a gap.
function clozeFor(examples, word) {
  const target = headword(word.word).toLowerCase();
  const multi = target.split(/\s+/).length > 1;
  for (const ex of examples) {
    if (multi) {
      const i = ex.toLowerCase().indexOf(target);
      if (i >= 0) return { sentence: ex.slice(0, i) + "_____" + ex.slice(i + target.length), form: ex.substr(i, target.length) };
      continue;
    }
    const stem = target.length > 5 ? target.slice(0, target.length - 2) : target;
    const m = ex.match(new RegExp(`\\b(${escRe(stem)}[a-z]*)\\b`, "i"));
    if (m) return { sentence: ex.replace(m[0], "_____"), form: m[1] };
  }
  return null;
}

function cueFor(answer) {
  const words = String(answer).split(/\s+/);
  const pattern = words.map((w) => w[0] + " " + "_ ".repeat(Math.max(0, w.length - 1)).trim()).join("   ");
  const letters = words.map((w) => w.length).join(" + ");
  // shape: one string per word for the letter boxes — the first letter is
  // given, "_" = a box to type in, "-" and "'" are shown as they are.
  const shape = words.map((w) => w[0] + [...w.slice(1)].map((c) => (/[-']/.test(c) ? c : "_")).join(""));
  return { first: words[0][0], pattern, text: `${letters} letters`, shape };
}

/** 0–14: how valuable a word is to learn now (unknown = middle). */
function valueScore(w) {
  const band = Number(w.freq_band);
  const freq = band >= 1 && band <= 5 ? (6 - band) * 2 : 5;
  return freq + (w.academic ? 2 : 0) + (w.ielts_topic ? 2 : 0);
}

// ------------------------------------------------------------ the ladder

/** Which task a word gets today, from its memory (easy -> hard across days). */
function taskFor(word, rows, aiOn) {
  const by = Object.fromEntries(rows.map((r) => [r.skill, r]));
  if (!word.times_tested && !rows.length) return "new";
  const m = by.meaning;
  const r = by.recall;
  if (m && memory.skillStrength(m) < 40 && (!r || r.stability < CUED_UNTIL_DAYS)) return "choose_meaning";
  if (!r || r.stability < CUED_UNTIL_DAYS) return "recall_cued";
  if (r.stability < FREE_UNTIL_DAYS) return "recall_free";
  return aiOn ? "use_sentence" : "recall_free";
}

let seq = 0;
function makeItem(type, word, info, pool, opts = {}) {
  const base = {
    id: `${Date.now().toString(36)}${(++seq).toString(36)}`,
    type,
    wordId: word.id,
    word: word.word,
    retry: !!opts.retry,
    pos: info.pos,
    meaning: info.meaning,
  };
  if (type === "intro") {
    // The core card (Phase 3): the sense you met, your sentence plus one
    // example, pronunciation, and ONE key phrase (preposition first).
    const key = info.preposition ? { label: "Preposition", text: info.preposition } : info.collocation ? { label: "Common phrase", text: info.collocation } : null;
    return { ...base, context: info.context, source: info.source, example: info.example, keyPhrase: key, register: word.register || "", registerNote: word.register_note || "" };
  }
  if (type === "choose_meaning") {
    // Early words get wrong options from UNRELATED, well-known words; once a
    // word is stable, one similar word may be included as a contrast.
    const similar = (opts.similar && opts.similar.get(word.id)) || new Set();
    const candidates = pool.filter((p) => p.id !== word.id && norm(p.meaning) !== norm(info.meaning));
    const unrelated = candidates.filter((p) => !similar.has(p.id));
    let others;
    if (opts.stable) {
      const contrast = shuffle(candidates.filter((p) => similar.has(p.id))).slice(0, 1);
      others = [...contrast, ...shuffle(unrelated).filter((p) => !contrast.includes(p))].slice(0, 3);
    } else {
      const known = shuffle(unrelated.filter((p) => p.known));
      others = [...known, ...shuffle(unrelated.filter((p) => !p.known))].slice(0, 3);
    }
    if (others.length < 3) return makeItem("recall_cued", word, info, pool, opts);
    return { ...base, options: shuffle([info.meaning, ...others.map((o) => o.meaning)]), correctOption: info.meaning };
  }
  if (type === "use_sentence") {
    // v22: the question tests a FOCUS (the meaning plus at most one detail);
    // only the focus decides the mark. Other mistakes go to "New mistakes".
    const focus = mistakes.focusFor(word, info);
    return { ...base, collocation: info.collocation, preposition: info.preposition, focus, focusLine: mistakes.focusLine(focus) };
  }
  if (type === "dictation") {
    const answer = headword(word.word);
    return { ...base, audioText: answer, accent: pickAccent(), answer, accepted: [norm(answer)] };
  }
  if (type === "listen_meaning") {
    // A sentence with the word, heard (not read): which meaning does it carry?
    const sentence = (info.examples || []).find((x) => clozeFor([x], word));
    if (!sentence) return makeItem("dictation", word, info, pool, opts);
    const similar = (opts.similar && opts.similar.get(word.id)) || new Set();
    const others = shuffle(pool.filter((p) => p.id !== word.id && !similar.has(p.id) && norm(p.meaning) !== norm(info.meaning))).slice(0, 3);
    if (others.length < 3) return makeItem("dictation", word, info, pool, opts);
    return {
      ...base,
      audioText: sentence,
      accent: pickAccent(),
      transcript: sentence,
      options: shuffle([info.meaning, ...others.map((o) => o.meaning)]),
      correctOption: info.meaning,
    };
  }
  if (type === "register_choice") {
    return {
      ...base,
      options: [REGISTER_OPTIONS.academic, REGISTER_OPTIONS.informal, REGISTER_OPTIONS.neutral],
      correctOption: REGISTER_OPTIONS[word.register] || REGISTER_OPTIONS.neutral,
      register: word.register,
      registerNote: word.register_note || "",
    };
  }
  // recall_cued / recall_free
  const cz = clozeFor(info.examples, word);
  const answer = cz ? cz.form : headword(word.word);
  const accepted = Array.from(new Set([norm(answer), norm(headword(word.word))]));
  return {
    ...base,
    cloze: cz ? cz.sentence : "",
    filled: cz ? cz.sentence.replace("_____", cz.form) : info.example,
    cue: type === "recall_cued" ? cueFor(answer) : null,
    answer,
    accepted,
  };
}

// ------------------------------------------------------------ the queue

function buildQueue() {
  memory.refreshStatuses(true);
  const s = getSettings();
  const aiOn = ai.isConfigured();
  const words = db.getAllWords();
  const skills = memory.skillsByWord();
  const cache = {};
  const now = Date.now();
  const infos = new Map();
  for (const w of words) {
    const i = infoFor(w, cache);
    if (i) infos.set(w.id, i);
  }
  const byId = new Map(words.map((w) => [w.id, w]));
  const pool = Array.from(infos.entries()).map(([id, i]) => {
    const rows = skills[id] || [];
    const m = rows.find((r) => r.skill === "meaning");
    const known = (m && memory.skillStrength(m) >= 60) || ["learned", "mastered"].includes((byId.get(id) || {}).state);
    return { id, meaning: i.meaning, known };
  });
  const similar = similarity.similarMap(words);
  const itemOpts = (w) => ({ similar, stable: similarity.isStable(skills[w.id] || []) });

  // New words first in the time budget (they are capped), then due reviews
  // fill the rest of the 10–15 minutes; reviews are SHOWN first.
  const introduced = db.countWordsFirstSeenSince(startOfToday().toISOString());
  const cap = Math.max(0, s.newPerDay - introduced);
  // When more new words wait than the daily cap allows, the most valuable
  // come first: common, academic, useful for IELTS topics (Phase 5).
  const fresh = words
    .filter((w) => !w.times_tested && !(skills[w.id] || []).length)
    .sort((a, b) => valueScore(b) - valueScore(a) || String(a.created_at).localeCompare(String(b.created_at)));
  const missing = [];
  // Keep similar words apart: a new word waits while a word it is easily
  // confused with was introduced in the last 7 days (or is new today).
  const recent = new Set(db.wordIdsFirstSeenSince(new Date(now - similarity.APART_DAYS * 86400000).toISOString()));
  const chosen = [];
  const deferred = [];
  for (const w of fresh) {
    if (chosen.length >= cap) break;
    const info = infos.get(w.id);
    if (!info) {
      missing.push(w);
      continue;
    }
    const sim = similar.get(w.id) || new Set();
    const clash = [...sim].find((id) => recent.has(id) || chosen.some((c) => c.w.id === id));
    if (clash) {
      deferred.push({ id: w.id, word: w.word, because: (byId.get(clash) || {}).word || "" });
      continue;
    }
    chosen.push({ w, info });
  }
  let secs = chosen.length * (SECONDS.intro + SECONDS.recall_cued + SECONDS.recall_free);

  const due = words
    .filter((w) => w.times_tested > 0 && w.next_review_date && new Date(w.next_review_date).getTime() <= now)
    .sort((a, b) => String(a.next_review_date).localeCompare(String(b.next_review_date)));
  const items = [];
  let reviews = 0;
  let dueWithInfo = 0;
  for (const w of due) {
    const info = infos.get(w.id);
    if (!info) {
      missing.push(w);
      continue;
    }
    dueWithInfo++;
    if (secs >= TARGET_SECONDS || items.length >= MAX_REVIEWS) continue;
    const it = makeItem(taskFor(w, skills[w.id] || [], aiOn), w, info, pool, itemOpts(w));
    items.push(it);
    secs += SECONDS[it.type];
    reviews++;
  }

  // Spoken form and register (Phase 4): once a word's form is known (recall
  // memory 3+ days), add a few listening items — hear a sentence and pick the
  // meaning, then (once listening is measured) dictation — and now and then a
  // register question.
  const formKnown = (w) => {
    const r = (skills[w.id] || []).find((x) => x.skill === "recall");
    return r && r.stability >= CUED_UNTIL_DAYS;
  };
  if (hasAudio()) {
    const listenCands = words
      .filter((w) => infos.has(w.id) && formKnown(w))
      .map((w) => ({ w, row: (skills[w.id] || []).find((x) => x.skill === "listening") }))
      .filter(({ row }) => !row || new Date(row.due).getTime() <= now)
      .sort((a, b) => (a.row ? 1 : 0) - (b.row ? 1 : 0) || String(a.row && a.row.due).localeCompare(String(b.row && b.row.due)));
    let n = 0;
    for (const { w, row } of listenCands) {
      if (n >= MAX_LISTENING || secs >= TARGET_SECONDS + 120) break;
      const it = makeItem(row ? "dictation" : "listen_meaning", w, infos.get(w.id), pool, itemOpts(w));
      items.push(it);
      secs += SECONDS[it.type];
      n++;
    }
  }
  const lastRegister = db.lastEventDates("today:register_choice");
  const regCands = shuffle(
    words.filter(
      (w) =>
        w.register &&
        infos.has(w.id) &&
        formKnown(w) &&
        (!lastRegister[w.id] || now - new Date(lastRegister[w.id]).getTime() > REGISTER_EVERY_DAYS * 86400000)
    )
  ).slice(0, MAX_REGISTER);
  for (const w of regCands) {
    items.push(makeItem("register_choice", w, infos.get(w.id), pool, itemOpts(w)));
    secs += SECONDS.register_choice;
  }

  // New words: the core card, then TWO recall checks — with a cue two items
  // later, and without a cue at the end of the new-word block — so the first
  // study is a retrieval, not only a read. A miss is retried until right.
  const intros = chosen.map(({ w, info }) => makeItem("intro", w, info, pool));
  const checks = chosen.map(({ w, info }) => makeItem("recall_cued", w, info, pool));
  const finals = chosen.map(({ w, info }) => ({ ...makeItem("recall_free", w, info, pool), check: true }));
  for (let i = 0; i < intros.length; i++) {
    items.push(intros[i]);
    if (i >= 1) items.push(checks[i - 1]);
  }
  if (checks.length) items.push(checks[checks.length - 1]);
  finals.forEach((f) => items.push(f));

  return {
    items,
    reviews,
    newWords: chosen.length,
    dueTotal: dueWithInfo,
    remainingDue: Math.max(0, dueWithInfo - reviews),
    newWaiting: fresh.length,
    newCapLeft: cap,
    minutes: Math.max(1, Math.round(secs / 60)),
    missing: missing.map((w) => ({ id: w.id, word: w.word, sessionId: w.session_id })),
    deferred,
  };
}

// ------------------------------------------------------------ session state

let session = null;

// v23: an unfinished practice stays open for 24 hours after it was started,
// even past midnight, so a late start can still be finished the next morning.
// A finished one is replaced by the next day's practice as before.
const SESSION_HOURS = 24;
function sessionValid(s) {
  if (!s) return false;
  if (s.day === todayKey()) return true;
  if (s.finished) return false;
  const t = Date.parse(s.startedAt || "");
  return Number.isFinite(t) && Date.now() - t < SESSION_HOURS * 3600 * 1000;
}

function loadSession() {
  if (session && sessionValid(session)) return session;
  try {
    const s = JSON.parse(db.getSetting(SESSION_KEY) || "null");
    session = sessionValid(s) ? s : null;
    // v25d: retries made before this fix copied the first answer's text; clear it.
    if (session) {
      session.items.forEach((x) => {
        if (!x.retry || x.answered || !x.draft) return;
        const orig = session.items.find((y) => y !== x && x.id.startsWith(`${y.id}r`) && y.answered);
        if (orig && orig.draft === x.draft) x.draft = ""; // only a copied draft, never one typed into the retry
      });
    }
  } catch (e) {
    session = null;
  }
  return session;
}
function saveSession() {
  db.setSetting(SESSION_KEY, JSON.stringify(session));
}

function publicItem(it) {
  if (!it) return null;
  const out = { id: it.id, type: it.type, retry: it.retry, pos: it.pos, meaning: it.meaning, answered: !!it.answered };
  if (it.type === "intro") Object.assign(out, { word: it.word, context: it.context, source: it.source, example: it.example, keyPhrase: it.keyPhrase, register: it.register, registerNote: it.registerNote });
  if (it.type === "choose_meaning") Object.assign(out, { word: it.word, options: it.options });
  if (it.type === "use_sentence") Object.assign(out, { word: it.word, focusLine: it.focusLine || "" });
  if (it.type === "dictation") Object.assign(out, { hasAudio: true });
  if (it.type === "listen_meaning") Object.assign(out, { hasAudio: true, options: it.options });
  if (it.type === "register_choice") Object.assign(out, { word: it.word, options: it.options });
  if (it.type === "recall_cued" || it.type === "recall_free") Object.assign(out, { cloze: it.cloze, cue: it.awaitingSecond ? cueFor(it.answer) : it.cue, secondChance: !!it.awaitingSecond });
  if (it.answered && it.feedback) out.feedback = it.feedback;
  // v23: the half-written answer survives tab switches and restarts, and an
  // answer still being checked by the AI is shown as "checking" on return.
  if (!it.answered) {
    if (it.draft) out.draft = it.draft;
    if (isPending(it)) out.pending = true;
  }
  return out;
}

const PENDING_MS = 90 * 1000; // a check older than this was lost (e.g. the app closed)
function isPending(it) {
  return !!(it && it.pendingAt && Date.now() - it.pendingAt < PENDING_MS);
}

/** v23: keep what the learner has typed (or chosen) for the current item. */
function saveDraft({ itemId, text } = {}) {
  const s = loadSession();
  if (!s || s.finished) return { ok: false };
  const it = s.items[s.pos];
  if (!it || it.id !== itemId || it.answered) return { ok: false };
  const t = String(text == null ? "" : text).slice(0, 4000);
  if ((it.draft || "") === t) return { ok: true };
  it.draft = t;
  saveSession();
  return { ok: true };
}

function publicSession() {
  const s = loadSession();
  if (!s) return null;
  return {
    id: s.id,
    pos: s.pos,
    total: s.items.length,
    finished: !!s.finished,
    stats: s.stats,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt || null,
    deeper: s.finished ? s.deeper || [] : undefined,
    misses: s.finished ? (s.misses || []).slice(0, 5) : undefined,
    practice: s.finished ? practiceWeek() : undefined,
    item: s.finished ? null : publicItem(s.items[s.pos]),
  };
}

// Depth of each word in a session, to show which went deeper at the end.
function depthSnapshot(items) {
  const sk = memory.skillsByWord();
  const out = {};
  for (const it of items) if (it.wordId != null && out[it.wordId] == null) out[it.wordId] = memory.depthOf(sk[it.wordId] || []);
  return out;
}

function deeperWords(s) {
  if (!s.depthStart) return [];
  const now = depthSnapshot(s.items);
  const names = {};
  for (const it of s.items) names[it.wordId] = it.word;
  return Object.keys(s.depthStart)
    .map((id) => ({ word: names[id], from: s.depthStart[id], to: now[id] }))
    .filter((x) => x.word && x.to > x.from)
    .sort((a, b) => b.to - a.to || a.word.localeCompare(b.word));
}

function lastExamDays() {
  const exams = db.getExams().filter((e) => e.status === "graded");
  if (!exams.length) return null;
  const last = exams.map((e) => e.graded_at || e.created_at).sort().pop();
  return Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
}

// v13: the last 7 days (today last), the streak, and how many of the last
// 7 days had practice, from the history saved when a session finishes.
function practiceWeek() {
  let hist = [];
  try {
    hist = JSON.parse(db.getSetting("today_history") || "[]");
  } catch (e) {
    hist = [];
  }
  const days = new Set(hist.map((h) => h.day));
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayKey(d);
    week.push({ day: key, practised: days.has(key), today: i === 0 });
  }
  let streak = 0;
  const d = new Date();
  if (!days.has(todayKey(d))) d.setDate(d.getDate() - 1); // today not done yet: count from yesterday
  while (days.has(todayKey(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return { week, streak, daysThisWeek: week.filter((w) => w.practised).length, doneToday: days.has(todayKey()) };
}

// Stage sizes for the Today card: review, new words, listen and use.
function stagesOf(items) {
  const n = (types) => items.filter((it) => types.includes(it.type) && !it.retry).length;
  return {
    listen: n(["listen_meaning", "dictation"]),
    use: n(["use_sentence", "register_choice"]),
    newPreview: items.filter((it) => it.type === "intro").slice(0, 3).map((it) => it.word),
  };
}

function summary() {
  const q = buildQueue();
  return {
    ...q,
    items: undefined,
    stages: stagesOf(q.items),
    depth: memory.depthCounts(),
    practice: practiceWeek(),
    queueLength: q.items.length,
    answeredToday: db.countTodayAnswersSince(startOfToday().toISOString()),
    lastExamDays: lastExamDays(),
    settings: getSettings(),
    aiOn: ai.isConfigured(),
    session: publicSession(),
  };
}

function start({ fresh = false } = {}) {
  const cur = loadSession();
  if (cur && !cur.finished && !fresh) return { session: publicSession() };
  const q = buildQueue();
  if (!q.items.length) {
    return {
      empty: true,
      message: q.missing.length
        ? "Nothing to practise yet: the words that are due have no study sheet. Open Study sheets and generate them."
        : "Nothing is due right now. New reviews appear as your words fall due.",
    };
  }
  session = {
    id: Date.now(),
    day: todayKey(),
    startedAt: new Date().toISOString(),
    pos: 0,
    items: q.items,
    stats: { answered: 0, firstTryRight: 0, retries: 0, newWords: q.newWords, reviews: q.reviews },
    finished: false,
    depthStart: depthSnapshot(q.items),
  };
  saveSession();
  return { session: publicSession() };
}

// ------------------------------------------------------------ AI checks

async function checkSynonym(it, typed) {
  const data = await withTimeout(
    ai.callJson({
      feature: "practice",
      system: prompts.getPrompt("today_synonym"),
      user: `Meaning: ${it.meaning}${it.pos ? ` (${it.pos})` : ""}\nSentence: ${it.cloze || "(none)"}\nTarget word: ${it.answer}\nThe learner typed: ${typed}`,
      schema: { type: "object", properties: { synonym: { type: "boolean" }, note: { type: "string" } }, required: ["synonym", "note"] },
      maxTokens: 300,
    }),
    20000
  );
  return { synonym: !!(data && data.synonym), note: String((data && data.note) || "") };
}

// v22: mark ONLY the focus of the question; everything else is returned
// separately (wordIssues: the target word outside the focus; otherIssues: the
// rest of the sentence) and saved in "New mistakes".
async function markSentence(it, text, info) {
  const focus = it.focus && it.focus.length ? it.focus : [{ aspect: "meaning", label: "the meaning" }];
  const data = await withTimeout(
    ai.callJson({
      feature: "practice",
      system: prompts.getPrompt("today_sentence"),
      user:
        `Target word: ${it.word}\nMeaning studied: ${it.meaning}${it.pos ? ` (${it.pos})` : ""}\n` +
        `FOCUS of this question (only these decide the mark):\n${mistakes.focusBrief(focus, info || it)}\n\n` +
        `${mistakes.knownTopicsText()}\n\nThe learner's sentence: ${text}`,
      schema: {
        type: "object",
        properties: {
          focusResults: {
            type: "array",
            items: {
              type: "object",
              properties: { aspect: { type: "string", enum: Object.keys(mistakes.ASPECTS) }, ok: { type: "boolean" }, note: { type: "string" } },
              required: ["aspect", "ok", "note"],
              additionalProperties: false,
            },
          },
          verdict: { type: "string", enum: ["correct", "partial", "incorrect"] },
          explanation: { type: "string" },
          wordIssues: {
            type: "array",
            items: {
              type: "object",
              properties: { aspect: { type: "string", enum: Object.keys(mistakes.ASPECTS) }, note: { type: "string" } },
              required: ["aspect", "note"],
              additionalProperties: false,
            },
          },
          otherIssues: mistakes.issueSchema(),
          corrected: { type: "string" },
          errorType: { type: "string" },
        },
        required: ["focusResults", "verdict", "explanation", "wordIssues", "otherIssues", "corrected", "errorType"],
      },
      maxTokens: 1500,
    }),
    45000
  );
  const m = data || {};
  // The verdict is worked out here from the focus checks, never taken on trust.
  m.verdict = mistakes.verdictFromFocus(focus, m.focusResults, m.verdict);
  m.focus = focus.map((f) => {
    const r = (m.focusResults || []).find((x) => x && x.aspect === f.aspect);
    return { aspect: f.aspect, label: f.label, ok: r ? !!r.ok : true, note: r ? String(r.note || "") : "" };
  });
  const firstBad = m.focus.find((f) => !f.ok);
  m.errorType = firstBad ? firstBad.aspect : "none";
  return m;
}

/** Save what the marking found outside the focus, and clear notes the focus has now confirmed. */
function saveSentenceFindings(m, { source, text, wordId, word }) {
  let saved = { issues: [], wordIssues: [] };
  try {
    saved = mistakes.record({
      source,
      sentence: text,
      corrected: m.corrected || "",
      wordId,
      word,
      issues: m.otherIssues,
      wordIssues: m.wordIssues,
      focusErrors: (m.focus || []).filter((f) => !f.ok).length,
    });
    for (const f of m.focus || []) if (f.ok) mistakes.resolveWordAspect(wordId, f.aspect);
  } catch (e) {
    /* saving extra findings must never break marking */
  }
  return saved;
}

// ------------------------------------------------------------ answering

function logAnswer(it, { skill, rating, correct, userAnswer, correctAnswer, explanation, confidence, idk }) {
  return db.addWordEvent({
    wordId: it.wordId,
    examId: null,
    questionType: `today:${it.type}`,
    difficulty: skill === "meaning" ? "recognition" : "production",
    prompt: it.cloze || it.meaning,
    userAnswer,
    correct,
    correctAnswer,
    explanation,
    skill,
    rating,
    confidence,
    idk,
  });
}

function bumpCounters(wordId, events, rightCount, counterField) {
  const w = db.getWordById(wordId);
  if (!w) return;
  const f = { times_tested: w.times_tested + events, times_correct: w.times_correct + rightCount };
  if (counterField && counterField in w) f[counterField] = (w[counterField] || 0) + 1;
  db.updateWord(wordId, f);
}

// Put a missed item back a few items later (sooner for a confident mistake).
function scheduleRetry(it, sureWrong) {
  if (it.type === "use_sentence") return false;
  const s = session;
  const same = ["choose_meaning", "listen_meaning", "register_choice", "dictation"];
  const type = same.includes(it.type) ? it.type : "recall_cued";
  // The retry starts empty: what was typed the first time is not carried over.
  const copy = { ...it, id: `${it.id}r${(++seq).toString(36)}`, type, retry: true, answered: false, feedback: null, awaitingSecond: false, eventId: null, draft: "", pendingAt: 0 };
  if (type === "recall_cued") copy.cue = cueFor(it.answer);
  if (["choose_meaning", "listen_meaning"].includes(type)) copy.options = shuffle(it.options);
  const gap = sureWrong ? 2 : 3;
  const at = Math.min(s.items.length, s.pos + 1 + gap);
  s.items.splice(at, 0, copy);
  s.stats.retries++;
  return true;
}

function fuller(it, info) {
  const parts = [];
  if (info.hook) parts.push(`Memory hook: ${info.hook}`);
  if (info.tip) parts.push(`Tip: ${info.tip}`);
  if (info.example) parts.push(`Example: ${info.example}`);
  if (info.collocation) parts.push(`Common phrase: ${info.collocation}`);
  if (info.preposition) parts.push(`Preposition: ${info.preposition}`);
  (info.notes || []).slice(0, 2).forEach((n) => parts.push(`Note: ${n}`));
  return parts;
}

/**
 * Grade the current item.
 * @param {{itemId:string, answer?:string, confidence?:'sure'|'guess', claimSynonym?:boolean}} p
 */
async function answer(p) {
  const s = loadSession();
  const it = s && !s.finished ? s.items[s.pos] : null;
  if (!it || it.id !== p.itemId || it.answered || p.claimSynonym || it.type === "intro") return answerInner(p);
  // One check at a time per item: coming back to the tab while the AI is
  // still marking must not start a second, duplicate check.
  if (isPending(it)) return { pending: true, session: publicSession() };
  it.pendingAt = Date.now();
  if (p.answer !== IDK) it.draft = String(p.answer == null ? "" : p.answer).slice(0, 4000);
  saveSession();
  try {
    return await answerInner(p);
  } finally {
    it.pendingAt = 0;
    saveSession();
  }
}

async function answerInner(p) {
  const s = loadSession();
  if (!s || s.finished) return { error: "There is no practice session running." };
  const it = s.items[s.pos];
  if (!it || it.id !== p.itemId) return { error: "This item is out of date.", session: publicSession() };
  if (it.answered && !p.claimSynonym) return { session: publicSession() };

  if (it.type === "intro") {
    it.answered = true;
    it.feedback = { status: "ok" };
    saveSession();
    return { session: publicSession() };
  }

  const word = db.getWordById(it.wordId);
  const info = (word && infoFor(word, {})) || { notes: [] };
  const sure = p.confidence !== "guess";
  const confidence = sure ? "sure" : "guess";
  const raw = String(p.answer == null ? "" : p.answer).trim();
  const idk = raw === IDK;
  const skill = SKILL_OF[it.type];
  const first = !it.retry;

  // "My word also fits": the learner claims a synonym after a wrong answer.
  if (p.claimSynonym) {
    if (!it.answered || !it.feedback || !it.feedback.canClaim) return { session: publicSession() };
    it.answered = false;
    it.awaitingSecond = true;
    it.selfClaim = true;
    it.canClaim = false;
    if (it.retryScheduled) {
      s.items.splice(s.items.findIndex((x) => x.id === it.retryScheduled), 1);
      it.retryScheduled = null;
      s.stats.retries--;
    }
    saveSession();
    return { result: { status: "synonym", note: "" }, session: publicSession() };
  }

  let status;
  let rating = 1;
  let correct = false;
  let explanation = "";
  let correctAnswer = "";
  let extra = [];
  let counterField = null;
  let sentenceInfo = null; // v22: focus checks and other findings for a sentence
  let spellingRating = null;

  if (it.type === "choose_meaning" || it.type === "listen_meaning" || it.type === "register_choice") {
    correctAnswer = it.correctOption;
    correct = !idk && raw === it.correctOption;
    status = idk ? "idk" : correct ? "correct" : "wrong";
    if (it.type === "choose_meaning") explanation = correct ? "" : `"${it.word}" means: ${it.correctOption}`;
    // v25e: the sentence itself is shown above, with Replay and follow-along.
    if (it.type === "listen_meaning") explanation = `"${it.word}" means: ${it.correctOption}`;
    if (it.type === "register_choice")
      explanation = `"${it.word}" is ${it.register || "neutral"}.${it.registerNote ? " " + it.registerNote : ""}`;
  } else if (it.type === "dictation") {
    correctAnswer = it.answer;
    const a = norm(raw);
    if (idk || !a) status = "idk";
    else if (it.accepted.includes(a)) {
      status = "correct";
      correct = true;
      if (first) spellingRating = sure ? 3 : 2;
    } else if (a.length >= 3 && it.accepted.some((x) => levenshtein(a, x) <= (x.length <= 5 ? 1 : 2))) {
      status = "spelling";
      correct = true; // heard and recognised; the spelling is a separate skill
      if (first) spellingRating = 1;
    } else status = "wrong";
    explanation = `${voiceFor(it) === "en_US" ? "American" : "British"} voice — "${it.answer}" means: ${it.meaning}`;
  } else if (it.type === "use_sentence") {
    if (idk || !raw) {
      status = "idk";
      explanation = `A natural example: ${info.example || "(no example on the sheet)"}`;
    } else {
      let m;
      try {
        m = await markSentence(it, raw, info);
      } catch (e) {
        return { error: `Could not mark your sentence: ${e.message} Try again, or press "I don't know" to move on.`, session: publicSession() };
      }
      status = m.verdict === "correct" ? "correct" : m.verdict === "partial" ? "partial" : "wrong";
      correct = status === "correct";
      explanation = m.explanation || "";
      counterField = !correct ? COUNTER[m.errorType] || null : null;
      if (first && !it.eventId) {
        const saved = saveSentenceFindings(m, { source: "today", text: raw, wordId: it.wordId, word: it.word });
        sentenceInfo = { original: raw, focus: m.focus, wordIssues: saved.wordIssues, otherIssues: saved.issues, corrected: m.corrected && m.corrected !== raw ? m.corrected : "" };
      } else {
        sentenceInfo = { original: raw, focus: m.focus, wordIssues: [], otherIssues: [], corrected: m.corrected && m.corrected !== raw ? m.corrected : "" };
      }
    }
    correctAnswer = info.example || "";
  } else {
    // recall
    correctAnswer = it.answer;
    const a = norm(raw);
    const near = !idk && a.length >= 3 && !it.accepted.includes(a) && it.accepted.some((x) => levenshtein(a, x) <= (x.length <= 5 ? 1 : 2));
    if (idk || !a) {
      status = "idk";
    } else if (it.accepted.includes(a)) {
      status = "correct";
      correct = true;
      if (it.type === "recall_free" && first && !it.awaitingSecond) spellingRating = sure ? 3 : 2;
    } else if (near) {
      status = "spelling";
      correct = true; // the word was recalled; the spelling is a separate skill
      explanation = `Right word, but check the spelling: "${it.answer}".`;
      if (it.type === "recall_free" && first && !it.awaitingSecond) spellingRating = 1;
    } else if (!it.awaitingSecond && first && ai.isConfigured()) {
      // Maybe a correct synonym: ask the AI before marking it wrong.
      let syn = null;
      try {
        syn = await checkSynonym(it, raw);
      } catch (e) {
        syn = null;
      }
      if (syn && syn.synonym) {
        it.awaitingSecond = true;
        saveSession();
        return { result: { status: "synonym", note: syn.note }, session: publicSession() };
      }
      status = "wrong";
      explanation = syn && syn.note ? syn.note : "";
      if (!syn) it.canClaim = true;
    } else {
      status = "wrong";
      if (!it.awaitingSecond && first) it.canClaim = true;
    }
    if (it.awaitingSecond) {
      // Second chance after a right synonym: the studied word with a cue.
      explanation = correct ? "Yes — that is the word you studied." : `The word you studied is "${it.answer}".`;
    }
  }

  if (status === "correct") rating = it.awaitingSecond ? 2 : sure ? 3 : 2;
  else if (status === "spelling") rating = it.awaitingSecond ? 2 : sure ? 3 : 2;
  else if (status === "partial") rating = 2;
  else rating = 1;

  const sureWrong = sure && (status === "wrong" || status === "partial") && !idk;
  if (sureWrong || status === "idk" || status === "wrong") extra = fuller(it, info);
  if (status === "wrong" || status === "idk") {
    if (it.type === "recall_cued" || it.type === "recall_free") {
      if (it.filled) extra.unshift(`In the sentence: ${it.filled}`);
    }
  }

  // Log the FIRST attempt of the day only (retries are practice, not evidence).
  if (first) {
    const userAnswer = idk ? "(I don't know)" : raw;
    const isNewEvent = !it.eventId;
    if (!isNewEvent) {
      db.updateEventResult(it.eventId, { rating, correct, explanation });
    } else {
      const ev = logAnswer(it, { skill, rating, correct, userAnswer, correctAnswer, explanation, confidence, idk });
      it.eventId = ev;
      let events = 1;
      if (spellingRating != null) {
        logAnswer(it, { skill: "spelling", rating: spellingRating, correct: spellingRating > 1, userAnswer, correctAnswer, explanation: "", confidence, idk: false });
        events++;
      }
      bumpCounters(it.wordId, events, (correct ? 1 : 0) + (spellingRating > 1 ? 1 : 0), counterField);
    }
    memory.recomputeWord(it.wordId);
    if (isNewEvent) s.stats.answered++;
    if (isNewEvent && correct && status !== "spelling" && !it.awaitingSecond) s.stats.firstTryRight++;
    // v13: first-attempt misses, listed on the "Practice done" screen.
    if (isNewEvent && (!correct || status === "spelling") && it.type !== "use_sentence") {
      s.misses = s.misses || [];
      if (!s.misses.some((m) => m.word === it.word))
        s.misses.push({ word: it.word, status, typed: idk ? "" : String(userAnswer || "").slice(0, 60), answer: String(correctAnswer || it.word).slice(0, 80) });
    }
  }

  it.awaitingSecond = false;
  it.answered = true;
  it.draft = ""; // an answered item keeps no half-written answer
  const needsRetry = status === "wrong" || status === "idk" || status === "spelling" || (status === "partial" && it.type !== "use_sentence");
  if (needsRetry && !it.retryScheduled) {
    const before = s.items.length;
    if (scheduleRetry(it, sureWrong)) it.retryScheduled = s.items[Math.min(before, s.pos + 1 + (sureWrong ? 2 : 3))].id;
  }
  it.feedback = {
    status,
    word: it.word,
    correctAnswer,
    explanation,
    extra,
    sureWrong,
    guessedRight: correct && !sure,
    canClaim: !!it.canClaim && status === "wrong",
    retry: !!it.retryScheduled,
    sentence: sentenceInfo,
    // v25e: what the voice said, revealed after answering, to replay and follow.
    heard: it.type === "listen_meaning" ? it.transcript : it.type === "dictation" ? it.answer : undefined,
    accent: it.type === "listen_meaning" || it.type === "dictation" ? voiceFor(it) : undefined,
  };
  saveSession();
  return { result: it.feedback, session: publicSession() };
}

/** Audio for the current listening item (the text never reaches the screen). */
async function itemAudio(itemId, opts = {}) {
  const s = loadSession();
  const it = s && s.items.find((x) => x.id === itemId);
  if (!it || !it.audioText) return { ok: false, error: "No audio for this item." };
  // v27d: opts.slow = the same voice, speaking slowly
  return require("./pronunciation").getAudio(it.audioText, voiceFor(it), { slow: !!(opts && opts.slow) });
}

function next() {
  const s = loadSession();
  if (!s || s.finished) return { session: publicSession() };
  const it = s.items[s.pos];
  if (it && !it.answered) return { session: publicSession() };
  s.pos++;
  if (s.pos >= s.items.length) {
    s.finished = true;
    s.finishedAt = new Date().toISOString();
    try {
      s.deeper = deeperWords(s);
    } catch (e) {
      s.deeper = [];
    }
    // Practice history for the Progress screen (days practised, minutes).
    let hist = [];
    try {
      hist = JSON.parse(db.getSetting("today_history") || "[]");
    } catch (e) {
      hist = [];
    }
    hist.push({ day: s.day, startedAt: s.startedAt, finishedAt: s.finishedAt, answered: s.stats.answered, firstTryRight: s.stats.firstTryRight });
    db.setSetting("today_history", JSON.stringify(hist.slice(-400)));
  }
  saveSession();
  return { session: publicSession() };
}

// ------------------------------------------------------------ own sentence on a study sheet

/** The learner writes a sentence with a word on its (unlocked) study sheet. */
async function markOwnSentence(wordId, sentence) {
  const text = String(sentence || "").trim();
  if (!text) return { error: "Write a sentence first." };
  if (!ai.isConfigured()) return { error: "Connect an AI model in Settings to have your sentence checked." };
  const word = db.getWordById(wordId);
  if (!word) return { error: "Word not found." };
  const info = infoFor(word, {}) || { meaning: word.note || "", pos: "" };
  const focus = mistakes.focusFor(word, info);
  let m;
  try {
    m = await markSentence({ word: word.word, meaning: info.meaning, pos: info.pos, focus }, text, info);
  } catch (e) {
    return { error: `Could not check your sentence: ${e.message}` };
  }
  const verdict = m.verdict;
  const rating = verdict === "correct" ? 3 : verdict === "partial" ? 2 : 1;
  db.addWordEvent({
    wordId,
    examId: null,
    questionType: "sheet:sentence",
    difficulty: "production",
    prompt: `Own sentence with "${word.word}"`,
    userAnswer: text,
    correct: verdict === "correct",
    correctAnswer: m.corrected || "",
    explanation: m.explanation || "",
    skill: "use",
    rating,
  });
  bumpCounters(wordId, 1, verdict === "correct" ? 1 : 0, verdict !== "correct" ? COUNTER[m.errorType] || null : null);
  memory.recomputeWord(wordId);
  const saved = saveSentenceFindings(m, { source: "sheet", text, wordId, word: word.word });
  return {
    verdict,
    explanation: m.explanation || "",
    corrected: m.corrected || "",
    focusLine: mistakes.focusLine(focus),
    focus: m.focus,
    wordIssues: saved.wordIssues,
    otherIssues: saved.issues,
  };
}

// ------------------------------------------------------------ reminder

/** Called every few minutes by main.js. Returns the message to show, or null. */
function reminderDue(now = new Date()) {
  const s = getSettings();
  if (!s.reminderEnabled) return null;
  if (now.getHours() < s.reminderHour) return null;
  if (db.getSetting("today_reminder_last") === todayKey(now)) return null;
  const cur = loadSession();
  if (cur && cur.finished) return null;
  const q = buildQueue();
  if (!q.items.length) return null;
  db.setSetting("today_reminder_last", todayKey(now));
  const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const what =
    q.reviews && q.newWords
      ? `${pl(q.reviews, "word", "words")} due and ${q.newWords} new`
      : q.reviews
      ? `${pl(q.reviews, "word", "words")} due`
      : `${pl(q.newWords, "new word", "new words")} ready`;
  return `${what} — about ${pl(q.minutes, "minute", "minutes")}`;
}

// v30: words taken out of the learning plan leave today's practice too (the
// questions not answered yet). Answered ones stay in today's summary.
function dropWords(wordIds) {
  const s = loadSession();
  if (!s || s.finished || !wordIds || !wordIds.length) return;
  const gone = new Set(wordIds);
  const keep = s.items.filter((it, i) => i < s.pos || it.answered || !gone.has(it.wordId));
  if (keep.length === s.items.length) return;
  s.items = keep;
  if (!s.items.length) {
    session = null;
    db.setSetting(SESSION_KEY, "null");
    return;
  }
  if (s.pos >= s.items.length) s.pos = s.items.length - 1; // the last answered item; "Next" finishes
  saveSession();
}

module.exports = {
  IDK,
  dropWords,
  getSettings,
  setSettings,
  summary,
  start,
  answer,
  saveDraft,
  next,
  reminderDue,
  markOwnSentence,
  itemAudio,
  _internal: { buildQueue, taskFor, clozeFor, cueFor, infoFor, norm, levenshtein, makeItem, valueScore, resetSession: () => (session = null), setAudioAvailable: (v) => (audioAvailable = v) },
};
