// Today — the daily practice.
//
//  v37: four short parts with a fixed number of questions each (todayPlan.js):
//  choose, type, listen, use. Every finished part counts for the day.
//  - Each due word is asked once a day, in the part that helps it most, and the
//    words of a part are mixed. (Before, the first word was often the same.)
//  - A missed question comes back at the end of the same part until it is right,
//    each time with another sentence and more help. These extra questions are
//    not part of the fixed number, and only the FIRST answer counts for the
//    memory model.
//  - A word is asked in different sentences (pickSentence); more of them, and
//    the "Which would you send?" questions, are made in advance by
//    practiceBank.js.
//  - After the daily practice, extra rounds go on with words still due, new
//    words and harder questions (LADDER), never with what was asked that day.
//  - One-tap confidence: "I'm sure" / "I'm guessing". Right-but-guessed counts
//    as weaker evidence (Hard).
//  - v48: the learner's profile (learner.js) decides with: which question a word
//    gets, which wrong options, how many places a part has, how many new words.
//    Every answer goes back into it, the repeated ones too.
//  - Questions are built offline from the study sheets. The AI checks a possible
//    synonym and marks the short text of Part 4 (one request a day). When it
//    can't be reached, the text is kept and marked later.

const db = require("./db");
const memory = require("./memory");
const ai = require("./aiService");
const prompts = require("./prompts");
const similarity = require("./similarity");
const mistakes = require("./mistakes");
const writing = require("./writing");
const plan = require("./todayPlan");
const bank = require("./practiceBank");
const senses = require("./senses");
const aimer = require("./aim");
const learner = require("./learner");
const slips = require("./slips");
const SITUATIONS = require("./textSituations");

const IDK = "__idk__";
const NOT_KNOWN = "(I don't know)";
// listenAccent: voice for listening practice — "en_US", "en_GB" or "mix".
const DEFAULTS = { reminderEnabled: true, reminderHour: 19, listenAccent: "en_US" };
const LISTEN_ACCENTS = ["en_US", "en_GB", "mix"];
// Usual time per question, with reading the feedback.
const SECONDS = { intro: 25, choose_meaning: 21, choose_word: 21, recall_cued: 35, recall_free: 38, listen_meaning: 35, listen_gap: 38, dictation: 30, send: 28, spot: 28, own: 28, write_text: 210, copy: 15 };
const LONGEST_MS = 150 * 1000; // an answer that took longer was interrupted
const CUED_UNTIL_DAYS = 3; // recall stability below this: the first letter is given
const SESSION_KEY = "today_session_v2";
const EXTRA_KEY = "today_extra_v1";
const SKILL_OF = {
  choose_meaning: "meaning",
  choose_word: "meaning",
  recall_cued: "recall",
  recall_free: "recall",
  dictation: "listening",
  listen_meaning: "listening",
  listen_gap: "listening",
  send: "use",
  spot: "use",
  write_text: "use",
};
// How hard a question is. A right answer moves a word one step up from it, a
// wrong one a step back (words.step); extra rounds ask at the word's step.
const LADDER = { choose_meaning: 0, choose_word: 0, recall_cued: 1, recall_free: 2, listen_meaning: 2, dictation: 2, listen_gap: 3, send: 4, spot: 5, write_text: 6 };
const PICK = ["choose_meaning", "choose_word", "listen_meaning", "send", "spot"];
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
  const h = Number(input && input.reminderHour);
  const next = {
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
  const tidy = (x) => String(x || "").trim().replace(/^["“]|["”]$/g, "");
  // A problem word's fresh explanation (Phase 5) brings a new hook and examples.
  let help = null;
  try {
    help = word.help_json ? JSON.parse(word.help_json) : null;
  } catch (err) {
    help = null;
  }
  const phrases = (list, field) => (Array.isArray(list) ? list : []).filter((x) => x && x[field]).map((x) => ({ text: x[field], s: tidy(x.example) || tidy(x[field]), phrase: !x.example }));
  const collocations = phrases(e && e.collocations, "phrase");
  const prepositions = phrases(e && e.prepositions, "correctForm");
  const lines = [
    { s: tidy(context), from: "own" },
    ...meanings.map((m, i) => ({ s: tidy(m.example), from: "meaning", i })),
    ...[...collocations, ...prepositions].map((x) => ({ s: x.s, from: "sheet", phrase: x.phrase })),
    ...((help && Array.isArray(help.examples) && help.examples) || []).map((x) => ({ s: tidy(x), from: "help" })),
  ].filter((x) => x.s);

  // Only what belongs to the meaning studied is asked and shown (senses.js).
  const sense = senses.of(word, meaning);
  const mine = sense.m != null ? sense.m : meaningStudied(meanings, studied, context);
  const no = new Set(sense.no);
  const fits = (x) => {
    const c = senses.code(x.s);
    if (no.has(c)) return false;
    if (x.from === "own") return true;
    if (sense.v[c] !== undefined) return sense.v[c] === 1;
    return meanings.length < 2 && !studied ? true : x.from === "help" || (x.from === "meaning" && x.i === mine);
  };
  const good = lines.filter(fits);
  const goodText = new Set(good.map((x) => x.s));
  const examples = Array.from(new Set(good.filter((x) => !x.phrase).map((x) => x.s)));
  const first = (list) => (list.find((x) => goodText.has(x.s)) || { text: "" }).text;
  const kinds = new Set(meanings.map((m) => m.partOfSpeech));
  return {
    meaning,
    meanings,
    lines,
    // Made-up sentences and questions were written for this meaning: used unless found wrong.
    refused: (key) => no.has(senses.code(key)) || sense.v[senses.code(key)] === 0,
    context: goodText.has(tidy(context)) ? context : "",
    source: word.source_note || "",
    pos: (meanings[mine] && meanings[mine].partOfSpeech) || (kinds.size === 1 && meanings[0].partOfSpeech) || (!meanings.length && e && e.partsOfSpeech && e.partsOfSpeech[0]) || "",
    examples,
    // Your own sentence comes first; "example" is the sheet's own example.
    example: (good.find((x) => x.from !== "own" && !x.phrase && x.s !== tidy(context)) || { s: "" }).s,
    hook: (help && help.memoryHook) || (e && e.memoryHook) || "",
    tip: (help && help.tip) || "",
    notes: (e && e.criticalNotes) || [],
    collocation: first(collocations),
    preposition: first(prepositions),
  };
}

/** Which meaning of the sheet is the one studied: its place in the list, or -1. */
function meaningStudied(meanings, studied, context) {
  const met = context ? meanings.findIndex((m) => norm(m.example) === norm(context)) : -1;
  if (met >= 0) return met;
  if (!studied) return meanings.length ? 0 : -1;
  return meanings.findIndex((m) => sameIdea(m.meaning, studied));
}

// The regular forms of a word (commence: commences, commenced, commencing…).
function regularForms(t) {
  const out = [t, `${t}s`, `${t}es`, `${t}d`, `${t}ed`, `${t}ing`, `${t}n`, `${t}en`];
  if (/e$/.test(t)) out.push(`${t.slice(0, -1)}ing`);
  if (/[^aeiou]y$/.test(t)) out.push(`${t.slice(0, -1)}ies`, `${t.slice(0, -1)}ied`);
  if (/[aeiou][^aeiouwxy]$/.test(t)) out.push(`${t}${t.slice(-1)}ed`, `${t}${t.slice(-1)}ing`);
  return out;
}

// A sentence from the sheet with the word replaced by a gap.
function clozeFor(examples, word) {
  const target = headword(word.word).toLowerCase();
  const multi = target.split(/\s+/).length > 1;
  const german = require("./lang").active() === "de";
  for (const ex of examples) {
    if (multi) {
      const i = ex.toLowerCase().indexOf(target);
      if (i >= 0) return { sentence: ex.slice(0, i) + "_____" + ex.slice(i + target.length), form: ex.substr(i, target.length) };
      continue;
    }
    let m = german ? null : ex.match(new RegExp(`\\b(${regularForms(target).map(escRe).join("|")})\\b`, "i"));
    if (!m) {
      const stem = target.length > 5 ? target.slice(0, target.length - 2) : target;
      m = ex.match(new RegExp(`\\b(${escRe(stem)}[a-z]*)\\b`, "i"));
      // "comment" is no form of "commence": all but the last letter must agree
      if (m && !german && !m[1].toLowerCase().startsWith(target.slice(0, Math.max(stem.length, target.length - 1)))) m = null;
    }
    if (m) return { sentence: ex.slice(0, m.index) + "_____" + ex.slice(m.index + m[0].length), form: m[1] };
  }
  return null;
}

// ------------------------------------------------------------ a different sentence every time

function markSeen(word, text) {
  const code = bank.codeOf(text);
  const list = [...bank.seenOf(word).filter((x) => x !== code), code].slice(-24);
  word.seen_json = JSON.stringify(list);
  db.updateWord(word.id, { seen_json: word.seen_json });
}

/** Every sentence that can be asked with this word: {s, f, gap}. */
function sentencesOf(word, info) {
  const out = [];
  for (const g of bank.get(word).gaps) {
    if (info.refused && info.refused(g.s)) continue;
    const gap = bank.gapped(g.s, g.f);
    if (gap) out.push({ s: g.s, f: g.f, gap });
  }
  for (const x of info.examples || []) {
    const c = clozeFor([x], word);
    // the word a second time in the same sentence would give the answer away
    if (c && !clozeFor([c.sentence], word)) out.push({ s: x, f: c.form, gap: c.sentence, own: x === info.context, card: x === info.context || x === info.example });
  }
  return out;
}

/** The sentence used longest ago, or never. noCard: not one shown on the word's card. */
function pickSentence(word, info, { noCard = false } = {}) {
  const seen = bank.seenOf(word);
  let best = null;
  for (const x of sentencesOf(word, info)) {
    // the learner's own sentence stays on the card, unless there is no other
    const score = (seen.indexOf(bank.codeOf(x.s)) + 1) + (x.own ? 40 : 0) + (noCard && x.card ? 100 : 0) + 0.5 * Math.random();
    if (!best || score < best.score) best = { ...x, score };
  }
  return best;
}

/** What is given of the answer: level 1 = the first letter of each word, 2 = half of it. */
function cueFor(answer, level = 1) {
  const words = String(answer).split(/\s+/);
  const given = (w) => (level >= 2 ? Math.max(1, Math.min(w.length - 1, Math.ceil(w.length / 2))) : 1);
  const pattern = words.map((w) => w[0] + " " + "_ ".repeat(Math.max(0, w.length - 1)).trim()).join("   ");
  const letters = words.map((w) => w.length).join(" + ");
  // shape: one string per word for the letter boxes — letters are given,
  // "_" = a box to type in, "-" and "'" are shown as they are.
  const shape = words.map((w) => w.slice(0, given(w)) + [...w.slice(given(w))].map((c) => (/[-']/.test(c) ? c : "_")).join(""));
  return { first: words[0][0], pattern, text: `${letters} letters`, shape };
}

/** 0–14: how valuable a word is to learn now (unknown = middle). */
/** v47: the letters of a repeated question: the part that went wrong is missing (aim.js). */
function aimedCue(answer, level, a) {
  const r = aimer.aim({ ...a, right: answer, lang: require("./lang").active() });
  return { ...cueFor(answer, level), shape: r.shape, blanks: r.blanks, kind: r.kind };
}
function valueScore(w) {
  const band = Number(w.freq_band);
  const freq = band >= 1 && band <= 5 ? (6 - band) * 2 : 5;
  return freq + (w.academic ? 2 : 0) + (w.ielts_topic ? 2 : 0);
}

// ------------------------------------------------------------ questions

// The word class, so that wrong options are of the same kind as the answer.
function classOf(pos) {
  const p = String(pos || "").toLowerCase();
  for (const [k, re] of [
    ["phrasal", /phrasal/],
    ["phrase", /phrase|idiom|expression|wendung/],
    ["adverb", /adverb/],
    ["adjective", /adjecti|adjektiv/],
    ["verb", /verb/],
    ["noun", /noun|nomen|substantiv/],
  ])
    if (re.test(p)) return k;
  return p.split(/[^a-zäöüß]+/).filter(Boolean)[0] || "";
}
const wordsOf = (s) => new Set(norm(s).split(/[^\p{L}]+/u).filter((x) => x.length > 3));
// Two meanings that share most of their words could both be right.
function sameIdea(a, b) {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (!x.size || !y.size) return norm(a) === norm(b);
  const both = [...x].filter((w) => y.has(w)).length;
  return norm(a) === norm(b) || both / Math.min(x.size, y.size) > 0.6;
}

/**
 * Three wrong options: the same word class and a similar length, clearly
 * another meaning, and not a word that is typed in today's Part 2.
 */
function wrongOptions(word, info, pool, opts, field) {
  const similar = (opts.similar && opts.similar.get(word.id)) || new Set();
  const banned = opts.banned || new Set();
  const cls = classOf(info.pos);
  const mine = field === "word" ? headword(word.word) : info.meaning;
  const list = [];
  for (const p of pool) {
    if (p.id === word.id || sameIdea(p.meaning, info.meaning) || norm(p.word) === norm(word.word)) continue;
    // A word that is easily confused is a fair wrong option only once this one is
    // stable, or when the learner has already taken one for the other.
    if (similar.has(p.id) && !opts.stable && !(opts.mixedUp && opts.mixedUp.id === p.id)) continue;
    const text = field === "word" ? p.word : p.meaning;
    const len = Math.abs(text.length - mine.length) / Math.max(text.length, mine.length);
    const score =
      (banned.has(p.id) ? 500 : 0) + (cls && p.cls !== cls ? 100 : 0) + 30 * len + (p.known || opts.stable ? 0 : 10) + (similar.has(p.id) ? -10 : 0) + 25 * Math.random();
    list.push({ text, score, word: p.word });
  }
  list.sort((a, b) => a.score - b.score);
  // v47: after a mistake the option that was taken for the right one is there again.
  // v48: also in later practices, until the two are told apart.
  const mixed = opts.mixedUp && list.find((x) => norm(x.text) === norm(field === "word" ? opts.mixedUp.word : opts.mixedUp.meaning));
  const out = mixed ? [mixed.text] : [];
  for (const x of list) if (out.length < 3 && !out.includes(x.text) && norm(x.text) !== norm(mine)) out.push(x.text);
  // Whose meaning or name each wrong option is (for the learner's profile).
  out.of = Object.fromEntries(out.map((t) => [t, list.find((x) => x.text === t).word]));
  return out;
}

let seq = 0;
/**
 * One question. opts: pool, similar and banned for wrong options; noCard = not a
 * sentence from the word's card; level = how much of the answer is given (0-2);
 * keep = remember the sentence as used.
 */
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
  const sentence = () => {
    const x = pickSentence(word, info, opts);
    if (x && opts.keep) markSeen(word, x.s);
    return x;
  };
  if (type === "intro") {
    // The core card (Phase 3): the sense you met, your sentence plus one
    // example, pronunciation, and ONE key phrase (preposition first).
    const key = info.preposition ? { label: "Preposition", text: info.preposition } : info.collocation ? { label: "Common phrase", text: info.collocation } : null;
    return { ...base, context: info.context, source: info.source, example: info.example, keyPhrase: key, register: word.register || "", registerNote: word.register_note || "", ...(opts.again ? { again: true, hook: info.hook } : {}) };
  }
  if (type === "choose_meaning" || type === "choose_word") {
    const field = type === "choose_word" ? "word" : "meaning";
    const right = field === "word" ? headword(word.word) : info.meaning;
    const others = wrongOptions(word, info, pool, opts, field);
    if (others.length < 3) return makeItem("recall_cued", word, info, pool, opts);
    return { ...base, options: shuffle([right, ...others]), correctOption: right, of: others.of };
  }
  if (type === "dictation") {
    const answer = headword(word.word);
    return { ...base, audioText: answer, accent: pickAccent(), answer, accepted: [norm(answer)] };
  }
  if (type === "listen_meaning") {
    // A sentence with the word, heard (not read): which meaning does it carry?
    const others = wrongOptions(word, info, pool, opts, "meaning");
    const x = others.length < 3 ? null : sentence();
    if (!x) return makeItem("dictation", word, info, pool, opts);
    return { ...base, audioText: x.s, accent: pickAccent(), transcript: x.s, options: shuffle([info.meaning, ...others]), correctOption: info.meaning, of: others.of };
  }
  if (type === "listen_gap") {
    // The sentence is heard; on the screen the word is missing.
    const x = sentence();
    if (!x) return makeItem("dictation", word, info, pool, opts);
    return {
      ...base,
      audioText: x.s,
      accent: pickAccent(),
      transcript: x.s,
      cloze: x.gap,
      level: opts.level || 0,
      cue: opts.aim ? aimedCue(x.f, opts.level, opts.aim) : opts.level ? cueFor(x.f, opts.level) : null,
      aim: opts.aim,
      answer: x.f,
      accepted: Array.from(new Set([norm(x.f), norm(headword(word.word))])),
    };
  }
  if (type === "copy") {
    // The last help: the word is shown again and typed once.
    return { ...base, example: info.example || info.context, answer: headword(word.word), accepted: [norm(headword(word.word))] };
  }
  // recall_cued / recall_free
  const x = sentence();
  const answer = x ? x.f : headword(word.word);
  const level = type === "recall_cued" ? opts.level || 1 : 0;
  return {
    ...base,
    cloze: x ? x.gap : "",
    filled: x ? x.s : info.example,
    level,
    cue: opts.aim ? aimedCue(answer, level, opts.aim) : level ? cueFor(answer, level) : null,
    aim: opts.aim,
    answer,
    accepted: Array.from(new Set([norm(answer), norm(headword(word.word))])),
  };
}

/** A ready-made "Which would you send?" question, the one used longest ago. Null if there is none. */
function makeUseItem(word, info, { hard = false, not = "", retry = false } = {}) {
  const b = bank.get(word);
  const seen = bank.seenOf(word);
  const all = [...b.send.map((q) => ({ q, type: "send", text: bank.keyOf(q) })), ...b.spot.map((q) => ({ q, type: "spot", text: bank.keyOf(q) }))]
    .filter((x) => bank.codeOf(x.text) !== not && !(info.refused && info.refused(x.text)))
    // one never asked goes first; then the kind that suits the word
    .map((x) => ({ ...x, score: seen.indexOf(bank.codeOf(x.text)) + 1 + ((x.type === "spot") === hard ? 0 : 0.6) + 0.5 * Math.random() }))
    .sort((a, c) => a.score - c.score);
  if (!all.length) return null;
  const { q, type, text } = all[0];
  markSeen(word, text);
  const base = { id: `${Date.now().toString(36)}${(++seq).toString(36)}`, type, wordId: word.id, word: word.word, retry, pos: info.pos, meaning: info.meaning, situation: q.situation, why: q.why, code: bank.codeOf(text) };
  if (type === "spot") return { ...base, text: q.text, correctOption: q.wrong, better: q.better };
  return { ...base, kind: q.kind, verb: q.verb, options: shuffle([q.right, ...q.wrong]), correctOption: q.right };
}

const TEXTS_KEY = "today_texts_v1";
function loadTexts() {
  try {
    const t = JSON.parse(db.getSetting(TEXTS_KEY) || "null");
    return t && Array.isArray(t.list) ? t : { list: [], used: [] };
  } catch (e) {
    return { list: [], used: [] };
  }
}
const saveTexts = (t) => db.setSetting(TEXTS_KEY, JSON.stringify({ list: t.list.slice(-12), used: t.used.slice(-12) }));

/** Who the text is for: a reader that suits the words, the one used longest ago. */
function pickSituation(tone) {
  const t = loadTexts();
  const fits = SITUATIONS.filter((x) => !tone || x.tone === tone);
  const situation = shuffle(fits).sort((a, b) => t.used.indexOf(a.id) - t.used.indexOf(b.id))[0];
  t.used = [...t.used.filter((x) => x !== situation.id), situation.id];
  saveTexts(t);
  return situation.text;
}

/** The short text: who it is for, and three words to use (two are enough). */
function makeTextItem(cands) {
  const regs = cands.map((c) => c.w.register);
  const tone = regs.includes("academic") ? "formal" : regs.includes("informal") ? "casual" : "";
  const words = cands.map((c) => ({ id: c.w.id, word: headword(c.w.word), meaning: c.info.meaning, pos: c.info.pos }));
  return { id: `${Date.now().toString(36)}${(++seq).toString(36)}`, type: "write_text", wordId: null, word: "", retry: false, words, need: Math.min(2, words.length), tone, situation: pickSituation(tone) };
}

/** "Another situation": the same words, another reader. */
function otherSituation() {
  const s = loadSession();
  const it = s && !s.finished && !s.paused ? s.items[s.pos] : null;
  if (it && it.type === "write_text" && !it.answered && !isPending(it)) {
    it.situation = pickSituation(it.tone);
    saveSession(s);
  }
  return { session: publicSession() };
}

/** The learner's own sentence, with its mistake and without: which one is right? */
function makeOwnItem(q, more = {}) {
  return { id: `${Date.now().toString(36)}${(++seq).toString(36)}`, type: "own", wordId: null, word: "", retry: false, topic: q.topic, title: q.title, rule: q.rule, fix: q.fix, options: shuffle([q.right, q.wrong]), correctOption: q.right, ...more };
}

function ownQuestion() {
  try {
    return mistakes.ownQuestion();
  } catch (e) {
    require("./logger").warn("today", `No question about the learner's own sentences today: ${e.message}`);
    return null;
  }
}

// ------------------------------------------------------------ the plan of a day

/** Everything the planner needs to know about the learner's words. */
function gather() {
  memory.refreshStatuses(true);
  const now = Date.now();
  const words = db.getAllWords();
  const skills = memory.skillsByWord();
  const lastTypes = db.lastPracticeTypes();
  const cache = {};
  const known = [];
  const fresh = [];
  const missing = [];
  const pool = [];
  const me = learner.profile();
  for (const w of words) {
    const info = infoFor(w, cache);
    const rows = skills[w.id] || [];
    const met = w.times_tested > 0 || rows.length > 0;
    if (!info) {
      if (!met || (w.next_review_date && new Date(w.next_review_date).getTime() <= now)) missing.push({ w, met });
      continue;
    }
    const b = bank.get(w);
    const c = { w, info, rows, value: valueScore(w), needs: learner.needsOf(w.id), trouble: learner.ofWord(w.id).weight, lastType: lastTypes[w.id] || "", hasSend: [...b.send, ...b.spot].some((q) => !info.refused(bank.keyOf(q))) };
    (met ? known : fresh).push(c);
    const m = rows.find((r) => r.skill === "meaning");
    pool.push({ id: w.id, word: headword(w.word), meaning: info.meaning, cls: classOf(info.pos), known: !!(m && memory.skillStrength(m) >= 60) || ["learned", "mastered"].includes(w.state) });
  }
  // More new words wait than fit: common, academic and exam-topic words first (Phase 5).
  fresh.sort((a, b) => b.value - a.value || String(a.w.created_at).localeCompare(String(b.w.created_at)));
  const today = startOfToday().toISOString();
  const names = new Map(words.map((w) => [w.id, w.word]));
  return {
    now,
    day: todayKey(),
    known,
    fresh,
    pool,
    // Words without a study sheet: the ones due, and new ones if none is ready.
    missing: missing.filter((x) => x.met || fresh.length < plan.MAX_NEW).map(({ w }) => ({ id: w.id, word: w.word, sessionId: w.session_id })),
    similar: similarity.similarMap(words),
    recent: new Set(db.wordIdsFirstSeenSince(new Date(now - similarity.APART_DAYS * 86400000).toISOString())),
    answeredToday: new Set(db.wordIdsAnsweredSince(today)),
    introducedToday: db.countWordsFirstSeenSince(today),
    withText: ai.isConfigured(), // a text needs the AI to be marked
    own: ownQuestion(),
    nameOf: (id) => names.get(id) || "",
    maxNew: me.newWords.most,
    lean: learner.leaning(),
    voice: hasAudio(),
  };
}

/** The word of the pool that this one is taken for, or null. */
function rivalIn(pool, wordId) {
  const r = learner.rivalOf(wordId);
  return (r && pool.find((p) => p.id === r.id)) || null;
}

// The number of questions and minutes of each part, before the practice starts.
function outline(d) {
  const n = { choose: d.choose.length + d.newChoose.length, type: d.type.length + d.newType.length, listen: d.listen.length + d.newListen.length, use: d.send.length + (d.own ? 1 : 0) };
  const audio = hasAudio();
  const secs = {
    choose: d.cards.length * SECONDS.intro + n.choose * SECONDS.choose_word,
    type: n.type * SECONDS.recall_cued,
    listen: n.listen * SECONDS.listen_gap,
    use: n.use * SECONDS.send + (d.text.length ? SECONDS.write_text : 0),
  };
  return plan.PARTS.map(({ key }) => ({
    key,
    cards: key === "choose" ? d.cards.length : 0,
    questions: n[key],
    text: key === "use" && d.text.length > 0,
    minutes: Math.max(n[key] || (key === "use" && d.text.length) ? 1 : 0, Math.round(secs[key] / 60)),
    typed: key === "listen" && !audio, // no voice here: these questions are typed
    done: false,
  }));
}

// With the first letter or without it?
function typedType(c) {
  const r = c.rows.find((x) => x.skill === "recall");
  return r && r.stability >= CUED_UNTIL_DAYS && (c.w.step == null || c.w.step >= 2) ? "recall_free" : "recall_cued";
}

function buildDaily(ctx, d) {
  const audio = hasAudio();
  const typed = new Set([...d.type, ...d.newType].map((c) => c.w.id));
  const isNew = new Set(d.cards.map((c) => c.w.id));
  const make = (type, c, more = {}) =>
    makeItem(type, c.w, c.info, ctx.pool, { similar: ctx.similar, stable: similarity.isStable(c.rows), banned: typed, noCard: isNew.has(c.w.id), keep: true, ...more });
  const choice = (c) => make(c.lastType === "choose_meaning" ? "choose_word" : c.lastType === "choose_word" ? "choose_meaning" : Math.random() < 0.5 ? "choose_word" : "choose_meaning", c, { mixedUp: rivalIn(ctx.pool, c.w.id) });
  const heard = (c) => {
    if (!audio) return make(isNew.has(c.w.id) ? "recall_free" : typedType(c), c);
    const measured = c.rows.some((r) => r.skill === "listening");
    return make(measured && c.lastType !== "listen_gap" ? "listen_gap" : "listen_meaning", c);
  };
  const parts = [
    [...d.cards.map((c) => make("intro", c)), ...shuffle([...d.choose.map(choice), ...d.newChoose.map((c) => make("choose_meaning", c))])],
    shuffle([...d.newType.map((c) => make("recall_cued", c)), ...d.type.map((c) => make(typedType(c), c))]),
    shuffle([...d.listen, ...d.newListen].map(heard)),
    // The questions of Part 4 are chosen when it starts: the AI may still be making them.
    [...shuffle([...d.send.map((c) => ({ id: `${Date.now().toString(36)}${(++seq).toString(36)}`, type: "send", waiting: true, wordId: c.w.id, word: c.w.word, retry: false })), ...(d.own ? [makeOwnItem(d.own)] : [])]), ...(d.text.length ? [makeTextItem(d.text)] : [])],
  ];
  return parts.flatMap((list, part) => list.map((it) => ({ ...it, part })));
}

// The step a word is on, for words practised before the ladder existed.
function stepOf(c) {
  if (c.w.step != null) return c.w.step;
  const by = Object.fromEntries(c.rows.map((r) => [r.skill, r]));
  const r = by.recall;
  if (!r || r.stability < CUED_UNTIL_DAYS) return r || by.meaning ? 1 : 0;
  if (!by.listening) return 3;
  return by.use ? (by.use.stability >= 14 ? 5 : 4) : 3;
}

// An extra round: every word gets a question at its own step, and never the
// kind of question it had the last time.
function buildExtra(ctx, d) {
  const audio = hasAudio();
  const isNew = new Set(d.cards.map((c) => c.w.id));
  const make = (type, c, more = {}) =>
    makeItem(type, c.w, c.info, ctx.pool, { similar: ctx.similar, stable: similarity.isStable(c.rows), banned: isNew, noCard: isNew.has(c.w.id), keep: true, ...more });
  const forText = [];
  // at most one text here: each costs an AI request
  const canWrite = ctx.withText && loadTexts().list.filter((t) => t.day === todayKey()).length < 2;
  const question = (c) => {
    const at = stepOf(c);
    // Words at the top of the ladder take turns between all the hard questions.
    const order = at >= 5 ? [...(at === 6 ? [6] : []), ...shuffle([5, 3, 2]), 1] : [at, at + 1, at + 2, at - 1, at - 2, at - 3, at - 4].filter((x) => x >= 0);
    const kindOf = ["choose", "type", "type", "listen", "send", "send", "text"];
    // What went wrong with this word lately comes first.
    const [need, much] = Object.entries(c.needs || {}).sort((a, b) => b[1] - a[1])[0] || [];
    if (much >= 0.4) order.unshift({ choose: 0, type: at >= 2 ? 2 : 1, listen: 3, send: at >= 5 ? 5 : 4, text: 4 }[need]);
    for (const avoidLast of [true, false]) {
      for (const st of order) {
        if (avoidLast && plan.GROUP[c.lastType] === kindOf[st]) continue;
        if (st === 0) return make(c.lastType === "choose_meaning" ? "choose_word" : "choose_meaning", c, { mixedUp: rivalIn(ctx.pool, c.w.id) });
        if (st === 1) return make("recall_cued", c);
        if (st === 2) return make("recall_free", c);
        if (st === 3 && audio) return make("listen_gap", c);
        if ((st === 4 || st === 5) && c.hasSend) {
          const it = makeUseItem(c.w, c.info, { hard: st === 5 });
          if (it) return it;
        }
        if (st === 6 && canWrite && forText.length < plan.TEXT_WORDS && forText.every((x) => !(ctx.similar.get(c.w.id) || new Set()).has(x.w.id) && (x.w.register || "neutral") === (c.w.register || "neutral"))) {
          forText.push(c);
          return null;
        }
      }
    }
    return make("recall_free", c);
  };
  let asked = shuffle([...d.due, ...d.older]).map(question).filter(Boolean);
  // A text for one word is not worth a request: ask it another way.
  if (forText.length === 1) asked = shuffle([...asked, make("recall_free", forText.pop())]);
  const cut = Math.ceil(asked.length / 2);
  const items = [
    ...d.cards.map((c) => make("intro", c)),
    ...asked.slice(0, cut),
    ...d.cards.map((c) => make("recall_cued", c)),
    ...asked.slice(cut),
    ...d.cards.map((c) => make(audio ? "listen_meaning" : "recall_free", c)),
    ...(forText.length ? [makeTextItem(forText)] : []),
  ];
  return items.map((it) => ({ ...it, part: 0 }));
}

// ------------------------------------------------------------ a round about one need (v48)

const ROUND = 10; // questions
/**
 * The questions that train one need of the learner's profile (learner.js focus):
 * the words where it went wrong first, then the ones that are weakest in it.
 */
function focusItems(ctx, { kind, key }) {
  const audio = hasAudio();
  const by = new Map(ctx.known.map((c) => [c.w.id, c]));
  const make = (type, c) => makeItem(type, c.w, c.info, ctx.pool, { similar: ctx.similar, stable: similarity.isStable(c.rows), mixedUp: rivalIn(ctx.pool, c.w.id), noCard: true, keep: true });
  const strength = (c, skill) => {
    const r = c.rows.find((x) => x.skill === skill);
    return r ? memory.skillStrength(r, ctx.now) : 0;
  };
  const words = (area, first = () => 0, from = ctx.known) =>
    from
      .map((c) => ({ c, key: 100 * first(c) + 60 * learner.ofWord(c.w.id).list.filter((t) => t.area === area).reduce((n, t) => n + t.weight, 0) - 0.5 * strength(c, area) - (ctx.answeredToday.has(c.w.id) ? 40 : 0) }))
      .sort((a, b) => b.key - a.key)
      .slice(0, ROUND)
      .map((x) => x.c);
  // The kinds of questions take turns; a word doesn't get the one it had last.
  const mix = (list, types) =>
    shuffle(list).map((c, i) => {
      const t = types[i % types.length];
      return make(t === c.lastType && types.length > 1 ? types[(i + 1) % types.length] : t, c);
    });
  const of = {
    meaning: (list) => mix(list, audio ? ["choose_word", "choose_meaning", "listen_meaning"] : ["choose_word", "choose_meaning"]),
    recall: (list) => shuffle(list).map((c) => make(typedType(c), c)),
    listening: (list) => mix(list, ["listen_gap", "listen_meaning", "dictation"]),
    spelling: (list) => mix(list, audio ? ["dictation", "recall_free", "listen_gap"] : ["recall_free"]),
    use: (list) => shuffle(list).map((c) => (c.hasSend && makeUseItem(c.w, c.info, { hard: stepOf(c) >= 5 })) || make("recall_free", c)),
  };
  if (kind === "area" && key === "listening" && !audio) return [];
  if (kind === "area" && key === "register") return of.use(words(key, () => 0, ctx.known.filter((c) => c.hasSend)));
  if (kind === "area") return of[key] ? of[key](words(key)) : [];
  if (kind === "spelling") {
    const slip = learner.profile().spelling.find((k) => k.id === key);
    const own = new Set((slip && slip.ids) || []);
    return of.spelling(words("spelling", (c) => (own.has(c.w.id) ? 2 : 0) + (slips.carries(key, headword(c.w.word)) ? 1 : 0)));
  }
  if (kind === "mixed") {
    const choose = [];
    const typed = [];
    for (const m of learner.profile().mixUps.filter((x) => x.n >= 2 && x.weight >= 0.3)) {
      const pair = [by.get(m.id), by.get(m.other)].filter(Boolean);
      if (choose.length + typed.length + 2 * pair.length > ROUND + 2) break;
      pair.forEach((c, i) => {
        choose.push(make(i ? "choose_meaning" : "choose_word", c));
        typed.push(make(typedType(c), c));
      });
    }
    return [...shuffle(choose), ...shuffle(typed)];
  }
  if (kind === "hard") {
    const list = learner.profile().hard.map((x) => by.get(x.id)).filter(Boolean).slice(0, ROUND / 2);
    return [...list.map((c) => makeItem("intro", c.w, c.info, [], { again: true })), ...shuffle(list).map((c) => make("recall_cued", c)), ...shuffle(list).map((c) => make(audio ? "listen_gap" : "recall_free", c))];
  }
  if (kind === "sure") {
    const parts = {};
    for (const [id, area] of [...learner.profile().sure.words].reverse().filter(([x]) => by.has(x)).slice(0, ROUND)) (parts[of[area] ? area : "use"] = parts[of[area] ? area : "use"] || []).push(by.get(id));
    return shuffle(Object.entries(parts).flatMap(([part, list]) => of[part === "listening" && !audio ? "recall" : part](list)));
  }
  return [];
}

/** "Train it" on Progress: starts such a round. It can also be done before the practice of the day. */
function startFocus(need) {
  const { kind, key } = need || {};
  const items = focusItems(gather(), { kind, key }).map((it) => ({ ...it, part: 0 }));
  if (!items.some((it) => it.type !== "intro")) return { error: key === "listening" && !hasAudio() ? "This device has no voice, so listening can't be trained here." : "There are not enough words for this yet. Practise on Today for a few more days." };
  const parts = [{ key: "extra", cards: items.filter((it) => it.type === "intro").length, planned: planned(items, 0), text: false, minutes: Math.max(1, Math.round(items.reduce((n, it) => n + SECONDS[it.type], 0) / 60)) }];
  const seen = learner.profile().focus.find((f) => f.kind === kind && f.key === key);
  const s = newSession("extra", items, parts, { focus: { kind, key, title: seen && seen.title } });
  s.stats.newWords = 0; // (cards of words that are known already)
  saveSession(s);
  return { session: publicSession(s) };
}

// ------------------------------------------------------------ session state

// Two sessions: the practice of the day, and the extra round after it.
let sessions = { daily: null, extra: null, loaded: false };
const KEY_OF = { daily: SESSION_KEY, extra: EXTRA_KEY };

// An unfinished practice stays open past midnight while someone is working on
// it. The next morning a part that was begun can still be finished (it counts
// for the day before); otherwise a new day starts with new words and dues.
const STILL_WORKING_MS = 4 * 3600 * 1000;
const SESSION_HOURS = 24;
function sessionValid(s) {
  if (!s || s.v !== 2 || !Array.isArray(s.items)) return false;
  if (s.day === todayKey()) return true;
  if (s.finished) return false;
  const now = Date.now();
  if (now - (s.touchedAt || 0) < STILL_WORKING_MS) return true;
  const begun = !s.paused && s.pos > 0 && s.items[s.pos] && s.items[s.pos - 1].part === s.items[s.pos].part;
  return !!begun && now - Date.parse(s.startedAt || "") < SESSION_HOURS * 3600 * 1000;
}

function loadKind(kind) {
  if (!sessions.loaded) {
    for (const k of ["daily", "extra"]) {
      try {
        sessions[k] = JSON.parse(db.getSetting(KEY_OF[k]) || "null");
      } catch (e) {
        sessions[k] = null;
      }
    }
    sessions.loaded = true;
    for (const k of ["daily", "extra"]) if (sessionValid(sessions[k])) renewSentences(sessions[k]);
  }
  if (!sessionValid(sessions[kind])) sessions[kind] = null;
  return sessions[kind];
}
/** The session on the screen: an open extra round, else the practice of the day. */
function loadSession() {
  const extra = loadKind("extra");
  return extra && !extra.finished ? extra : loadKind("daily");
}
function saveSession(s) {
  s.touchedAt = Date.now();
  sessions[s.kind] = s;
  db.setSetting(KEY_OF[s.kind], JSON.stringify(s));
}

/** The saved practice was changed from outside (v43: by another device). */
const reload = () => (sessions = { daily: null, extra: null, loaded: false });

const idsOf = (it) => (it.type === "write_text" ? it.words.map((w) => w.id) : it.wordId != null ? [it.wordId] : []);

function publicItem(it) {
  if (!it) return null;
  const out = { id: it.id, type: it.type, retry: it.retry, pos: it.pos, meaning: it.meaning, answered: !!it.answered, reported: !!it.reported };
  if (it.type === "intro") Object.assign(out, { word: it.word, context: it.context, source: it.source, example: it.example, keyPhrase: it.keyPhrase, register: it.register, registerNote: it.registerNote, again: it.again, hook: it.hook });
  if (it.type === "choose_meaning") Object.assign(out, { word: it.word, options: it.options });
  if (it.type === "choose_word") Object.assign(out, { options: it.options });
  if (it.type === "dictation") Object.assign(out, { hasAudio: true });
  if (it.type === "listen_meaning") Object.assign(out, { hasAudio: true, options: it.options });
  if (it.type === "listen_gap") Object.assign(out, { hasAudio: true, cloze: it.cloze, cue: it.cue });
  if (it.type === "send") Object.assign(out, { word: it.word, situation: it.situation, verb: it.verb, options: it.options });
  if (it.type === "spot") Object.assign(out, { word: it.word, situation: it.situation, text: it.text });
  if (it.type === "own") Object.assign(out, { options: it.options });
  if (it.type === "copy") Object.assign(out, { word: it.word, example: it.example });
  if (it.type === "write_text") Object.assign(out, { words: it.words.map(({ word, meaning, pos }) => ({ word, meaning, pos })), need: it.need, situation: it.situation });
  if (it.type === "recall_cued" || it.type === "recall_free") Object.assign(out, { cloze: it.cloze, cue: it.awaitingSecond ? cueFor(it.answer) : it.cue, secondChance: !!it.awaitingSecond });
  if (it.tip && !it.answered) out.tip = it.tip;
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
  saveSession(s);
  return { ok: true };
}

const partNow = (s) => (s.items[Math.min(s.pos, s.items.length - 1)] || { part: 0 }).part;
const isExtraQuestion = (it) => it.retry || it.reported || it.type === "intro";
const partsWithWork = (s) => s.parts.filter((p) => p.cards + p.planned > 0);
/** Parts needed to keep the streak: any two (or all, on a day with fewer). */
const partsNeeded = (s) => Math.min(2, partsWithWork(s).length);

// Where the learner is inside a part: card 1 of 3, question 4 of 8, fix 1 of 2.
function place(s) {
  const it = s.items[s.pos];
  if (!it) return null;
  const mine = s.items.filter((x) => x.part === it.part);
  const phase = it.type === "intro" ? "card" : it.retry ? "fix" : "question";
  const same = mine.filter((x) => (phase === "card" ? x.type === "intro" : phase === "fix" ? x.retry : x === it || !isExtraQuestion(x)));
  return { phase, n: same.indexOf(it) + 1, of: same.length, planned: s.parts[it.part].planned, done: mine.filter((x) => !isExtraQuestion(x) && x.answered).length, toFix: mine.filter((x) => x.retry && !x.answered).length };
}

function publicParts(s) {
  return s.parts.map((p, i) => ({
    key: p.key,
    cards: p.cards,
    questions: p.text ? p.planned - 1 : p.planned,
    text: !!p.text,
    typed: !!p.typed,
    minutes: p.minutes,
    done: !!p.done,
    empty: p.cards + p.planned === 0,
    current: !s.finished && !s.paused && partNow(s) === i,
    begun: !p.done && s.items.some((x) => x.part === i && x.answered),
    result: p.done ? p.result : null,
  }));
}

function publicSession(s = loadSession()) {
  if (!s) return null;
  const last = s.lastPart != null ? s.lastPart : null;
  return {
    id: s.id,
    kind: s.kind,
    day: s.day,
    finished: !!s.finished,
    paused: !!s.paused && !s.finished,
    parts: publicParts(s),
    part: partNow(s),
    lastPart: last,
    nextPart: s.paused ? partNow(s) : null,
    place: s.paused || s.finished ? null : place(s),
    stats: s.stats,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt || null,
    minutes: Math.max(1, Math.round((s.secs || 0) / 60)),
    full: partsWithWork(s).every((p) => p.done),
    need: partsNeeded(s),
    deeper: s.finished ? s.deeper || [] : undefined,
    misses: s.finished ? (s.misses || []).slice(0, 5) : undefined,
    more: s.finished ? moreLeft() : undefined,
    focus: s.focus,
    // A round about one need can come before the practice of the day.
    dayLeft: s.finished && s.focus ? dayLeft() : undefined,
    practice: s.finished || s.paused ? practiceWeek() : undefined,
    item: s.finished || s.paused ? null : publicItem(s.items[s.pos]),
  };
}

// Depth of each word, to show which went deeper.
function depthSnapshot(ids) {
  const sk = memory.skillsByWord();
  return Object.fromEntries(ids.map((id) => [id, memory.depthOf(sk[id] || [])]));
}

function deeperWords(before, ids) {
  const now = depthSnapshot(ids);
  return ids
    .filter((id) => before[id] != null && now[id] > before[id])
    .map((id) => ({ id, word: (db.getWordById(id) || {}).word, from: before[id], to: now[id] }))
    .filter((x) => x.word)
    .sort((a, b) => b.to - a.to || a.word.localeCompare(b.word));
}

function lastExamDays() {
  const exams = db.getExams().filter((e) => e.status === "graded");
  if (!exams.length) return null;
  const last = exams.map((e) => e.graded_at || e.created_at).sort().pop();
  return Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
}

// ---- practice history: one entry per day, once enough parts are finished ----
function loadHistory() {
  try {
    const h = JSON.parse(db.getSetting("today_history") || "[]");
    return Array.isArray(h) ? h : [];
  } catch (e) {
    return [];
  }
}

function saveHistory(s) {
  const hist = loadHistory();
  let e = hist.find((h) => h.day === s.day && h.parts != null);
  // A round about one need, and nothing else is left for today: that was the practice.
  if (!e && s.focus && !loadKind("daily") && !dayLeft()) {
    hist.push({ day: s.day, startedAt: s.startedAt, extra: 0, parts: 1, full: true, secs: Math.round(s.secs || 0), answered: s.stats.answered, firstTryRight: s.stats.firstTryRight, finishedAt: new Date().toISOString() });
    db.setSetting("today_history", JSON.stringify(hist.slice(-400)));
    return;
  }
  if (s.kind === "daily") {
    const done = partsWithWork(s).filter((p) => p.done).length;
    if (done < partsNeeded(s)) return;
    if (!e) hist.push((e = { day: s.day, startedAt: s.startedAt, extra: 0 }));
    e.parts = done;
    e.full = partsWithWork(s).every((p) => p.done);
    e.secs = Math.round(s.secs || 0);
    e.answered = s.stats.answered;
    e.firstTryRight = s.stats.firstTryRight;
  } else {
    if (!e) return;
    e.extra = (e.extra || 0) + 1;
    e.extraSecs = Math.round((e.extraSecs || 0) + (s.secs || 0));
  }
  e.finishedAt = new Date().toISOString();
  db.setSetting("today_history", JSON.stringify(hist.slice(-400)));
}

// v13: the last 7 days (today last), the streak, and how many of the last
// 7 days had practice, from the history. A full day = all parts finished.
function practiceWeek() {
  const hist = loadHistory();
  const days = new Map();
  for (const h of hist) days.set(h.day, { full: (days.get(h.day) || {}).full || h.full !== false });
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayKey(d);
    week.push({ day: key, practised: days.has(key), full: !!(days.get(key) || {}).full, today: i === 0 });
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

/** Is there still something to do in today's practice? */
function dayLeft() {
  const s = loadKind("daily");
  return s ? !s.finished : outline(plan.daily(gather())).some((p) => p.cards + p.questions || p.text);
}

/** What an extra round could still bring today. */
function moreLeft(ctx) {
  const d = plan.extra(ctx || gather());
  return { size: d.size, due: d.due.length, newWords: d.cards.length, older: d.older.length };
}

function summary() {
  const ctx = gather();
  const s = loadKind("daily");
  const d = plan.daily(ctx);
  const parts = s ? publicParts(s) : outline(d).map((p) => ({ ...p, empty: !(p.cards + p.questions || p.text) }));
  const cards = s ? s.items.filter((it) => it.type === "intro") : d.cards.map((c) => ({ word: c.w.word }));
  const texts = loadTexts().list;
  return {
    state: !s ? (parts.some((p) => !p.empty) ? "new" : "empty") : s.finished ? "done" : "open",
    parts,
    minutes: parts.filter((p) => !p.done).reduce((n, p) => n + p.minutes, 0),
    questions: parts.reduce((n, p) => n + p.questions + (p.text ? 1 : 0), 0),
    need: s ? partsNeeded(s) : Math.min(2, parts.filter((p) => !p.empty).length),
    dueWords: d.reviews,
    olderWords: s ? s.older || 0 : d.older,
    newWords: cards.length,
    newPreview: cards.slice(0, 3).map((c) => c.word),
    newWaiting: ctx.fresh.length,
    remainingDue: s ? 0 : d.remainingDue,
    deferred: s ? [] : d.deferred,
    missing: ctx.missing,
    more: s && s.finished ? moreLeft(ctx) : null,
    depth: memory.depthCounts(),
    practice: practiceWeek(),
    answeredToday: db.countTodayAnswersSince(startOfToday().toISOString()),
    lastExamDays: lastExamDays(),
    focus: learner.top().map(({ kind, key, title }) => ({ kind, key, title })),
    settings: getSettings(),
    aiOn: ai.isConfigured(),
    bank: { canFill: bank.status(infoFor).canFill || senses.canCheck(infoFor) },
    texts: { waiting: texts.filter((t) => t.status === "wait").length, ready: texts.filter((t) => t.status === "done" && !t.seen).length, all: texts.length },
    session: publicSession(),
    result: s && s.finished ? publicSession(s) : null, // to look at again
  };
}

function newSession(kind, items, parts, more) {
  const ids = Array.from(new Set(items.flatMap(idsOf)));
  const s = {
    v: 2,
    id: Date.now(),
    kind,
    day: todayKey(),
    startedAt: new Date().toISOString(),
    pos: 0,
    items,
    parts,
    paused: false,
    lastPart: null,
    tick: Date.now(),
    secs: 0,
    stats: { answered: 0, firstTryRight: 0, retries: 0, fixed: 0, newWords: items.filter((it) => it.type === "intro").length },
    finished: false,
    depthStart: depthSnapshot(ids),
    ...more,
  };
  resolveWaiting(s);
  saveSession(s);
  return s;
}

const planned = (items, part) => items.filter((it) => it.part === part && !isExtraQuestion(it)).length;

/** Start or go on; after the daily practice, an extra round. */
function start() {
  const cur = loadSession();
  if (cur && !cur.finished) {
    if (cur.paused) {
      cur.paused = false;
      cur.tick = Date.now();
      resolveWaiting(cur);
      saveSession(cur);
    }
    return { session: publicSession(cur) };
  }
  const ctx = gather();
  if (cur) {
    // today's practice is finished
    const d = plan.extra(ctx);
    if (!d.size) return { empty: true, message: "Nothing useful is left for today. Your words need some time before the next question. Add new words to go on now." };
    const items = buildExtra(ctx, d);
    const parts = [{ key: "extra", cards: d.cards.length, planned: planned(items, 0), text: items.some((it) => it.type === "write_text"), minutes: Math.round(items.reduce((n, it) => n + SECONDS[it.type], 0) / 60) }];
    return { session: publicSession(newSession("extra", items, parts)) };
  }
  const d = plan.daily(ctx);
  const items = buildDaily(ctx, d);
  if (!items.length) {
    return {
      empty: true,
      message: ctx.missing.length
        ? "Nothing to practise yet: the words that are due have no study sheet. Open Study sheets and generate them."
        : "Nothing is due right now. New reviews appear as your words fall due.",
    };
  }
  const parts = outline(d).map((p, i) => ({ key: p.key, cards: p.cards, planned: planned(items, i), text: p.text, typed: p.typed, minutes: p.minutes, done: false }));
  return { session: publicSession(newSession("daily", items, parts, { older: d.older })) };
}

/** The words of today's waiting questions, for the background maker. */
function waitingWordIds() {
  const s = loadKind("daily");
  return s && !s.finished ? s.items.filter((it) => it.waiting).map((it) => it.wordId) : [];
}
/** The words of questions that are still to come today. */
function comingWordIds() {
  const out = [];
  for (const kind of ["daily", "extra"]) {
    const s = loadKind(kind);
    if (s && !s.finished) out.push(...s.items.slice(s.pos).flatMap(idsOf));
  }
  return out;
}
/** In the background: which sentences use the meaning studied, then new
 *  sentences and "Which would you send?" questions. */
async function prepare() {
  let checked = 0;
  try {
    checked = (await senses.check(infoFor, { first: comingWordIds() })).checked;
    if (checked) renewSentences();
  } catch (e) {
    if (e.offline) throw e;
    require("./logger").warn("today", `The sentences could not be compared with your meanings now: ${e.message}`);
  }
  const r = await bank.fill(infoFor, { first: waitingWordIds() });
  if (r.made) {
    checked += (await senses.check(infoFor, { first: comingWordIds(), most: 1 }).catch(() => ({ checked: 0 }))).checked;
  }
  return { ...r, checked };
}

/** Questions already set for later today get another sentence when theirs has another meaning. */
function renewSentences(s = null) {
  for (const x of s ? [s] : ["daily", "extra"].map(loadKind)) {
    if (!x || x.finished) continue;
    let changed = false;
    x.items = x.items.map((it, i) => {
      // (the question on the screen stays as it is)
      if (it.answered || it.waiting || it.wordId == null || i < x.pos || (i === x.pos && !x.paused)) return it;
      const word = db.getWordById(it.wordId);
      const info = word && infoFor(word, {});
      if (!info) return it;
      const next = withRightSentence(it, word, info);
      if (next !== it) changed = true;
      return next;
    });
    if (changed) saveSession(x);
  }
}
function withRightSentence(it, word, info) {
  if (it.type === "intro") {
    const fresh = makeItem("intro", word, info, []);
    return it.example === fresh.example && JSON.stringify(it.keyPhrase) === JSON.stringify(fresh.keyPhrase) ? it : { ...it, example: fresh.example, keyPhrase: fresh.keyPhrase, pos: fresh.pos };
  }
  if ((it.type === "send" || it.type === "spot") && info.refused(it.type === "send" ? it.situation + it.correctOption : it.situation + it.text)) {
    const other = makeUseItem(word, info, { retry: it.retry }) || makeItem("recall_free", word, info, [], { retry: it.retry, keep: true });
    return { ...other, id: it.id, part: it.part, tries: it.tries };
  }
  const now = it.transcript || (it.cloze && it.filled);
  if (!now || !["listen_meaning", "listen_gap", "recall_cued", "recall_free"].includes(it.type)) return it;
  if (sentencesOf(word, info).some((x) => x.s === now)) return it;
  const x = pickSentence(word, info, { noCard: true });
  if (it.type === "listen_meaning" && x) return { ...it, audioText: x.s, transcript: x.s };
  const other = makeItem(it.type === "listen_meaning" ? "dictation" : it.type, word, info, [], { retry: it.retry, keep: true, noCard: true, level: it.level, aim: it.aim });
  return { ...other, id: it.id, part: it.part, tries: it.tries, tip: it.tip, tipAfter: it.tipAfter };
}

// ------------------------------------------------------------ "something is wrong with this question"

// Reasons that say nothing about the sentence: it may be asked again.
const SENTENCE_IS_FINE = ["audio", "wrong_marking"];

/**
 * The learner says that a question is wrong. Its answer does not count, it is
 * not asked again, and the word simply comes back another time.
 * Returns what the app's maker gets to see (reports.js), and the session.
 */
function report({ itemId, reason }) {
  const s = loadSession();
  const it = s && s.items.find((x) => x.id === itemId);
  if (!it || it.reported || isPending(it)) return { error: "This question is out of date.", session: publicSession() };
  const word = it.wordId != null ? db.getWordById(it.wordId) : null;
  const fb = it.feedback || {};
  const about = {
    type: it.type,
    word: it.word || it.title || (it.words || []).map((w) => w.word).join(", "),
    meaning: it.meaning || (it.words || []).map((w) => `${w.word}: ${w.meaning}`).join("; "),
    question: {
      situation: it.situation,
      sentence: it.type === "intro" || it.type === "copy" ? it.example : it.transcript || it.filled || it.text,
      gap: it.cloze,
      options: it.options,
      right: it.correctOption || it.answer,
      better: it.better,
      why: it.why,
    },
    answer: it.given || "",
    result: it.answered ? [fb.status, fb.explanation, fb.text && JSON.stringify(fb.text)].filter(Boolean).join(" | ") : "not answered",
  };
  if (word && !SENTENCE_IS_FINE.includes(reason)) {
    const use = it.type === "send" ? it.situation + it.correctOption : it.type === "spot" ? it.situation + it.text : "";
    senses.block(word, it.meaning, [use, it.transcript, it.filled, ["intro", "copy"].includes(it.type) ? it.example : ""]);
  }
  if (it.type === "own") {
    // (never asked again, also when it was not answered yet)
    it.logId = it.logId || db.addLog({ kind: "topic", source: s.kind, item: "own", topic: it.topic, right: it.correctOption });
    db.voidLog([it.logId]);
  }
  takeBack(s, it);
  it.reported = true;
  if (!it.answered) {
    it.answered = true;
    it.feedback = { status: "reported" };
    it.draft = "";
  }
  const part = s.parts[it.part];
  part.planned = planned(s.items, it.part);
  if (it.type === "write_text") part.text = false;
  renewSentences(s);
  saveSession(s);
  return { about, session: publicSession(s) };
}

/** An answer that no longer counts: its marks, its place in the numbers, and its repeat. */
function takeBack(s, it) {
  const ids = new Set(it.type === "write_text" ? it.words.map((w) => w.id) : [it.wordId]);
  const rows = it.type === "write_text" ? db.eventsOfText([...ids], "today:write_text", String(it.given || "").slice(0, 1500)) : it.eventIds || (it.eventId ? [it.eventId] : []);
  for (const e of db.voidEventRows(rows)) {
    bumpCounters(e.word_id, -1, e.correct ? -1 : 0, null);
  }
  if (rows.length && it.stepBefore !== undefined && it.wordId != null) db.updateWord(it.wordId, { step: it.stepBefore });
  for (const id of ids) if (rows.length && db.getWordById(id)) memory.recomputeWord(id);
  if (it.answered && !it.retry && it.type !== "intro" && !(it.feedback && it.feedback.skipped)) {
    s.stats.answered = Math.max(0, s.stats.answered - 1);
    if (it.right) s.stats.firstTryRight = Math.max(0, s.stats.firstTryRight - 1);
  }
  if (s.misses) s.misses = s.misses.filter((m) => m.word !== it.word);
  if (it.retryScheduled) {
    const at = s.items.findIndex((x) => x.id === it.retryScheduled);
    if (at > s.pos) {
      s.items.splice(at, 1);
      s.stats.retries--;
    }
    it.retryScheduled = null;
  }
  if (it.feedback) Object.assign(it.feedback, { retry: false, canClaim: false, back: null });
}

// The questions of Part 4 are set when it starts. A word whose questions are
// not ready yet is typed into a sentence instead.
function resolveWaiting(s) {
  const part = partNow(s);
  s.items = s.items.map((it) => {
    if (!it.waiting || it.part !== part) return it;
    const word = db.getWordById(it.wordId);
    const info = (word && infoFor(word, {})) || { meaning: "", pos: "", examples: [] };
    if (!word) return it;
    const use = makeUseItem(word, info, { hard: (word.step || 0) >= 5 });
    return { ...(use || makeItem("recall_free", word, info, [], { keep: true })), id: it.id, part };
  });
}

/** "Can't listen now": the listening questions of this part are typed instead. */
function skipListening() {
  const s = loadSession();
  if (!s || s.finished) return { session: publicSession() };
  const part = partNow(s);
  s.items = s.items.map((it, i) => {
    if (i < s.pos || it.part !== part || it.answered || !["listen_meaning", "listen_gap", "dictation"].includes(it.type)) return it;
    const word = db.getWordById(it.wordId);
    const info = word && infoFor(word, {});
    if (!info) return it;
    const known = db.getSkillsForWord(word.id).some((r) => r.skill === "recall" && r.stability >= CUED_UNTIL_DAYS);
    const typed = makeItem(it.level || !known ? "recall_cued" : "recall_free", word, info, [], { keep: true, noCard: true, level: it.level || 1 });
    return { ...typed, id: it.id, part, retry: it.retry, tries: it.tries };
  });
  db.addLog({ kind: "skip", source: s.kind, item: "listening" });
  s.parts[part].typed = true;
  saveSession(s);
  return { session: publicSession(s) };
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

/** What this learner misspells again and again, for the tips. */
function spellingHabits() {
  const list = learner.profile().spelling.filter((k) => k.n >= 3).slice(0, 2);
  return list.length ? `(This learner often gets wrong: ${list.map((k) => `${k.title.replace(/[“”]/g, '"')}, as in ${k.examples.slice(0, 2).map(([w, r]) => `"${w}" for "${r}"`).join(" and ")}`).join("; ")}.)\n\n` : "";
}

/**
 * v47: before the repeated questions of a part begin, the AI looks once at what
 * was typed: which part of the word is the hard one, and one short tip. What it
 * says is checked (aim.js); without it the app's own choice stays.
 */
async function aimWithAi() {
  const s = loadSession();
  if (!s || s.finished || s.paused || !ai.isConfigured()) return 0;
  const part = partNow(s);
  const ahead = s.items.slice(s.pos + 1).filter((it) => it.part === part);
  const todo = ahead.filter((it) => it.retry && it.aim && !it.answered && it.tries === 1).slice(0, 12);
  if (!todo.length || ahead.filter((it) => !it.retry).length > 2 || (s.aimed || []).includes(part)) return 0;
  s.aimed = [...(s.aimed || []), part];
  saveSession(s);
  const data = await withTimeout(
    ai.callJson({
      feature: "practice",
      quiet: true,
      system: prompts.getPrompt("practice_aim"),
      user: spellingHabits() + todo
        .map((it, i) => `${i + 1}. Answer: ${it.answer}\nMeaning: ${it.meaning}${it.pos ? ` (${it.pos})` : ""}\nSentence: ${it.cloze || "(none)"}\nThe learner wrote: ${it.aim.typed || "(nothing)"}`)
        .join("\n\n"),
      schema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: { type: "object", properties: { n: { type: "integer" }, part: { type: "string" }, tip: { type: "string" } }, required: ["n", "part", "tip"] },
          },
        },
        required: ["items"],
      },
      maxTokens: 300 + 90 * todo.length,
    }),
    25000
  );
  const now = loadSession();
  if (!now || now.id !== s.id) return 0;
  let used = 0;
  for (const r of (data && data.items) || []) {
    const asked = todo[Number(r.n) - 1];
    const it = asked && now.items.find((x, i) => x.id === asked.id && i > now.pos); // (never the one on the screen)
    if (!it || it.answered || !it.cue || !it.aim) continue;
    const better = aimer.aimAt(it.answer, r.part);
    if (better && aimer.covers(better.blanks, { ...it.aim, right: it.answer, lang: require("./lang").active() }, it.cue.kind)) it.cue = { ...it.cue, ...better };
    const tip = String(r.tip || "").replace(/\s+/g, " ").trim();
    if (tip && tip.length <= 160) {
      // A tip that gives the missing letters away is shown after the answer.
      const missing = it.cue.blanks.map(([a, b]) => [...it.answer].slice(a, b).join("").toLowerCase()).filter((x) => x.length > 2);
      const says = tip.toLowerCase();
      const tells = says.includes(it.answer.toLowerCase()) || says.includes(headword(it.word).toLowerCase()) || missing.some((x) => says.includes(x));
      it[tells ? "tipAfter" : "tip"] = tip;
    }
    used++;
  }
  if (used) saveSession(now);
  return used;
}

// v22: mark ONLY the focus of the question; other mistakes in the sentence are
// shown and saved in "New mistakes". v39: every mistake passes the second check
// first (writing.js), and the mark follows from what passed.
async function markSentence(it, text, info) {
  const focus = it.focus && it.focus.length ? it.focus : [{ aspect: "meaning", label: "the meaning" }];
  const data = await withTimeout(
    ai.callJson({
      feature: "writing",
      system: writing.system("today_sentence"),
      user:
        `Target word: ${it.word}\nMeaning studied: ${it.meaning}${it.pos ? ` (${it.pos})` : ""}\n` +
        `FOCUS of this question (only these decide the mark):\n${mistakes.focusBrief(focus, info || it)}\n\n` +
        `The learner's sentence: ${text}`,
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
          explanation: { type: "string" },
          mistakes: writing.mistakeSchema(),
        },
        required: ["focusResults", "explanation", "mistakes"],
        additionalProperties: false,
      },
      maxTokens: 3000,
    }),
    75000
  );
  const m = data || {};
  const said = (a) => (m.focusResults || []).find((x) => x && x.aspect === a);
  const bad = focus.some((f) => said(f.aspect) && !said(f.aspect).ok);
  const used = !!writing.formAt(text, it.word);
  const check = (await writing.check([{ text, mistakes: m.mistakes, words: [{ word: it.word, meaning: it.meaning, ok: !bad || !used }], source: it.source }]))[0];
  const right = used && check.words[it.word] === true; // the examiner found the word used correctly
  const about = check.edits.filter((e) => e.word && e.word.toLowerCase() === it.word.toLowerCase());
  m.focus = focus.map((f) => {
    const r = said(f.aspect);
    const own = about.filter((e) => e.aspect === f.aspect);
    if (own.length) return { aspect: f.aspect, label: f.label, ok: false, note: own.map(writing.line).join(" ") };
    const ok = !r || !!r.ok || right;
    return { aspect: f.aspect, label: f.label, ok, note: ok ? "" : String(r.note || "") };
  });
  m.check = check;
  m.corrected = check.corrected;
  m.verdict = mistakes.verdictFromFocus(m.focus);
  if (bad && right) m.explanation = "";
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
      text,
      check: m.check,
      wordId,
      word,
      focus: (m.focus || []).map((f) => f.aspect),
      focusErrors: (m.focus || []).filter((f) => !f.ok).length,
    });
    for (const f of m.focus || []) if (f.ok) mistakes.resolveWordAspect(wordId, f.aspect);
  } catch (e) {
    /* saving extra findings must never break marking */
  }
  return saved;
}

// ------------------------------------------------------------ answering

/** What a question asks for (learner.js): "Which would you send?" is about style or about partners. */
function aspectOf(it, word) {
  if (it.type === "send") {
    if (it.kind !== "partners") return "register";
    const others = it.options.filter((o) => o !== it.correctOption).map((o) => norm(o).split(" "));
    const right = norm(it.correctOption).split(" ");
    const changed = [...right.filter((t) => others.some((o) => !o.includes(t))), ...others.flatMap((o) => o.filter((t) => !right.includes(t)))];
    return changed.length && changed.every((t) => aimer.isSmall(t, require("./lang").active())) ? "preposition" : "collocation";
  }
  if (it.type === "spot") return ["academic", "informal"].includes(word && word.register) ? "register" : "collocation";
  return { meaning: "meaning", recall: "recall", listening: "listening", use: "use" }[SKILL_OF[it.type]];
}

/** The word that was chosen, typed or heard instead of the right one, if it is one of the learner's. */
function takenFor(it, raw) {
  if (it.of) return it.of[raw] || null;
  if (PICK.includes(it.type)) return null;
  const w = headword(learner.wordFor(raw) || "");
  return w && norm(w) !== norm(headword(it.word)) ? w : null;
}

function logAnswer(it, { source, word, mixed, skill, rating, correct, userAnswer, correctAnswer, explanation, confidence, idk }) {
  return db.addWordEvent({
    source,
    aspect: skill === "spelling" ? "spelling" : aspectOf(it, word),
    ms: it.ms || null,
    mixed,
    wordId: it.wordId,
    examId: null,
    questionType: `today:${it.type}`,
    difficulty: PICK.includes(it.type) ? "recognition" : "production",
    prompt: it.situation || it.cloze || it.meaning,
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

/**
 * How the same thing went the last time, if it went wrong then: what was typed,
 * or which word it was taken for. For the line under the answer.
 */
function lastTime(it, skill) {
  const today = startOfToday().toISOString();
  const e = db.getWordEventsChrono(it.wordId).filter((x) => !x.voided && x.skill === skill && x.created_at < today && x.source !== "chat").pop();
  if (!e) return null;
  const typed = /^(today:(recall|listen_gap|dictation)|check:)/.test(e.question_type || "") && !e.idk && e.user_answer !== NOT_KNOWN ? String(e.user_answer || "") : "";
  const near = e.correct && typed && norm(typed) !== norm(e.correct_answer) && norm(typed) !== norm(headword(it.word));
  if (e.correct && !near) return null;
  return { at: e.created_at, idk: !!e.idk, mixed: e.mixed || "", typed: typed.length <= 40 ? typed : "" };
}

/** The word's place on the ladder after a first answer. */
function moveStep(wordId, type, right) {
  const w = db.getWordById(wordId);
  if (!w || LADDER[type] == null) return;
  const cur = w.step == null ? LADDER[type] : w.step;
  const step = right ? Math.max(cur, Math.min(6, LADDER[type] + 1)) : Math.max(0, Math.min(cur, LADDER[type] + 1) - 1);
  if (step !== w.step) db.updateWord(wordId, { step });
}

const daysUntil = (iso) => {
  const a = new Date(iso);
  a.setHours(12, 0, 0, 0);
  const b = new Date();
  b.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((a - b) / 86400000));
};

/**
 * A missed question asked again: in another form or another sentence, with more
 * of the answer given each time, until the word itself is shown and typed once.
 */
function againItem(s, it, wordId) {
  const word = db.getWordById(wordId);
  const info = word && infoFor(word, {});
  if (!info) return null;
  const opts = { retry: true, keep: true };
  const heard = ["listen_meaning", "listen_gap", "dictation"].includes(it.type) && hasAudio() && !s.parts[it.part].typed;
  const tries = (it.tries || 0) + 1;
  let level = (it.level || 0) + 1;
  let copy = null;
  if (["choose_meaning", "choose_word"].includes(it.type) && tries === 1) {
    const ctx = gather();
    const typed = new Set(s.items.filter((x) => x.part === 1 && x.wordId != null).map((x) => x.wordId));
    const mixedUp = ctx.pool.find((x) => x.id !== wordId && norm(it.type === "choose_meaning" ? x.meaning : x.word) === norm(it.given));
    copy = makeItem(it.type === "choose_meaning" ? "choose_word" : "choose_meaning", word, info, ctx.pool, { ...opts, similar: ctx.similar, banned: typed, mixedUp });
    level = 1; // missed again: more of the word is given
  } else if ((it.type === "send" || it.type === "spot") && tries === 1) {
    copy = makeUseItem(word, info, { not: it.code, retry: true });
    level = 0;
  }
  if (!copy && level >= 3) copy = makeItem("copy", word, info, [], opts);
  if (!copy) {
    const wrote = !PICK.includes(it.type) && it.type !== "write_text" && it.given && it.given !== NOT_KNOWN ? it.given : "";
    const aim = { was: it.answer || headword(word.word), typed: wrote, turn: it.aim ? 2 : 1, last: (it.cue && it.cue.blanks) || null };
    copy = makeItem(heard ? "listen_gap" : "recall_cued", word, info, [], { ...opts, level, aim });
  }
  if (copy.level == null) copy.level = level;
  return { ...copy, part: it.part, tries, retry: true };
}

/** Put it at the end of the part it belongs to. Returns its id. */
function scheduleRetry(s, it, wordId = it.wordId) {
  const copy = againItem(s, it, wordId);
  if (!copy) return null;
  putAtEnd(s, it, copy);
  return copy.id;
}
function putAtEnd(s, it, copy) {
  let at = s.pos;
  for (let i = s.pos; i < s.items.length; i++) if (s.items[i].part === it.part) at = i;
  s.items.splice(at + 1, 0, { ...copy, part: it.part });
  s.stats.retries++;
}

function fuller(info) {
  const parts = [];
  if (info.hook) parts.push(`Memory hook: ${info.hook}`);
  if (info.tip) parts.push(`Tip: ${info.tip}`);
  if (info.example) parts.push(`Example: ${info.example}`);
  if (info.collocation) parts.push(`Common phrase: ${info.collocation}`);
  if (info.preposition) parts.push(`Preposition: ${info.preposition}`);
  (info.notes || []).slice(0, 2).forEach((n) => parts.push(`Note: ${n}`));
  return parts;
}

// Time really spent: a break between two answers counts as three minutes at most.
function countTime(s) {
  const now = Date.now();
  const add = Math.min(180, Math.max(0, (now - (s.tick || now)) / 1000));
  s.secs = (s.secs || 0) + add;
  const p = s.parts[partNow(s)];
  if (p) p.secs = (p.secs || 0) + add;
  s.tick = now;
}

/**
 * Grade the current item.
 * @param {{itemId:string, answer?:string, confidence?:'sure'|'guess', claimSynonym?:boolean, anyway?:boolean}} p
 */
async function answer(p) {
  const s = loadSession();
  const it = s && !s.finished && !s.paused ? s.items[s.pos] : null;
  if (!it || it.id !== p.itemId || it.answered || p.claimSynonym || it.type === "intro") return answerInner(p);
  // One check at a time per item: coming back to the tab while the AI is
  // still marking must not start a second, duplicate check.
  if (isPending(it)) return { pending: true, session: publicSession() };
  // How long the answer took. A break in between makes it unknown.
  if (it.ms === undefined) {
    const ms = Date.now() - (s.tick || 0);
    it.ms = ms > 0 && ms <= LONGEST_MS ? ms : null;
  }
  it.pendingAt = Date.now();
  if (p.answer !== IDK) it.draft = String(p.answer == null ? "" : p.answer).slice(0, 4000);
  saveSession(s);
  try {
    return await (it.type === "write_text" ? answerText(s, it, p) : it.type === "own" ? answerOwn(s, it, p) : answerInner(p));
  } finally {
    it.pendingAt = 0;
    saveSession(s);
    aimWithAi().catch((e) => require("./logger").warn("today", `The repeated questions stay as the app made them: ${e.message}`));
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
    saveSession(s);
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
  if (!p.claimSynonym) it.given = idk ? NOT_KNOWN : raw;

  // "My word also fits": the learner claims a synonym after a wrong answer.
  if (p.claimSynonym) {
    if (!it.answered || !it.feedback || !it.feedback.canClaim) return { session: publicSession() };
    it.answered = false;
    it.awaitingSecond = true;
    it.selfClaim = true;
    it.canClaim = false;
    if (it.retryScheduled) {
      const at = s.items.findIndex((x) => x.id === it.retryScheduled);
      if (at > s.pos) s.items.splice(at, 1);
      it.retryScheduled = null;
      s.stats.retries--;
    }
    saveSession(s);
    return { result: { status: "synonym", note: "" }, session: publicSession() };
  }

  let status;
  let rating = 1;
  let correct = false;
  let explanation = "";
  let correctAnswer = "";
  let extra = [];
  let spellingRating = null;
  const a = norm(raw);
  const typedRight = () => it.accepted.includes(a);
  // "adapt" for "adopt" is no spelling mistake when the learner studies both.
  const otherWord = idk || PICK.includes(it.type) ? null : takenFor(it, raw);
  const typedNear = () => a.length >= 3 && !typedRight() && !otherWord && it.accepted.some((x) => levenshtein(a, x) <= (x.length <= 5 ? 1 : 2));

  if (PICK.includes(it.type)) {
    correctAnswer = it.correctOption;
    correct = !idk && (it.type === "spot" ? a === norm(it.correctOption) : raw === it.correctOption);
    status = idk ? "idk" : correct ? "correct" : "wrong";
    // v25e: the sentence itself is shown above, with Replay and follow-along.
    if (it.type === "listen_meaning") explanation = `"${it.word}" means: ${it.correctOption}`;
    if (it.type === "send" || it.type === "spot") explanation = it.why || "";
  } else if (it.type === "dictation" || it.type === "listen_gap") {
    correctAnswer = it.answer;
    if (idk || !a) status = "idk";
    else if (typedRight()) {
      status = "correct";
      correct = true;
      if (first) spellingRating = sure ? 3 : 2;
    } else if (typedNear()) {
      status = "spelling";
      correct = true; // heard and recognised; the spelling is a separate skill
      if (first) spellingRating = 1;
    } else status = "wrong";
    explanation = `"${it.answer}" means: ${it.meaning}`;
  } else if (it.type === "copy") {
    correctAnswer = it.answer;
    correct = !idk && typedRight();
    status = idk ? "idk" : correct ? "correct" : typedNear() ? "spelling" : "wrong";
  } else {
    // recall
    correctAnswer = it.answer;
    if (idk || !a) {
      status = "idk";
    } else if (typedRight()) {
      status = "correct";
      correct = true;
      if (it.type === "recall_free" && first && !it.awaitingSecond) spellingRating = sure ? 3 : 2;
    } else if (typedNear()) {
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
        db.addLog({ kind: "synonym", source: s.kind, item: it.type, wordId: it.wordId, correct: true, answer: raw, right: it.answer });
        saveSession(s);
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

  if (correct) rating = it.awaitingSecond ? 2 : sure ? 3 : 2;
  const sureWrong = sure && status === "wrong";
  if (status === "wrong" || status === "idk") {
    if (it.type !== "copy" && it.type !== "send" && it.type !== "spot") extra = fuller(info);
    if ((it.type === "recall_cued" || it.type === "recall_free") && it.filled) extra.unshift(`In the sentence: ${it.filled}`);
  }

  if (it.tip || it.tipAfter) extra.unshift(`Tip: ${it.tip || it.tipAfter}`);

  let back = null;
  const mixed = status === "wrong" ? takenFor(it, raw) : null;
  const before = first && !it.eventId && (status === "correct" || mixed) ? lastTime(it, skill) : null;
  // Only the FIRST answer is evidence for the memory; repeats go into the second log.
  if (!first) db.addLog({ kind: "repeat", source: s.kind, item: it.type, wordId: it.wordId, correct: correct && status !== "spelling", answer: idk ? NOT_KNOWN : raw, right: correctAnswer, ms: it.ms, n: it.tries });
  if (first) {
    const userAnswer = idk ? NOT_KNOWN : raw;
    const isNewEvent = !it.eventId;
    if (!isNewEvent) {
      db.updateEventResult(it.eventId, { rating, correct, explanation });
    } else {
      it.stepBefore = word ? word.step : undefined;
      const about = { source: s.kind, word, mixed };
      it.eventId = logAnswer(it, { ...about, skill, rating, correct, userAnswer, correctAnswer, explanation, confidence, idk });
      let events = 1;
      if (spellingRating != null) {
        it.eventIds = [it.eventId, logAnswer(it, { ...about, skill: "spelling", rating: spellingRating, correct: spellingRating > 1, userAnswer, correctAnswer, explanation: "", confidence, idk: false })];
        events++;
      }
      bumpCounters(it.wordId, events, (correct ? 1 : 0) + (spellingRating > 1 ? 1 : 0), null);
      moveStep(it.wordId, it.type, correct && status !== "spelling");
    }
    const after = memory.recomputeWord(it.wordId);
    if (after && correct && after.plan_due) back = daysUntil(after.plan_due);
    it.right = correct && status !== "spelling";
    if (isNewEvent) s.stats.answered++;
    if (isNewEvent && it.right && !it.awaitingSecond) s.stats.firstTryRight++;
    // v13: first-attempt misses, listed on the "Practice done" screen.
    if (isNewEvent && !it.right) addMiss(s, { word: it.word, status, typed: idk || PICK.includes(it.type) ? "" : String(userAnswer || "").slice(0, 60), answer: it.type === "send" || it.type === "spot" || PICK.includes(it.type) ? it.word : String(correctAnswer || it.word).slice(0, 80) });
  } else if (correct && status !== "spelling") {
    s.stats.fixed++;
  }

  it.awaitingSecond = false;
  it.answered = true;
  it.draft = ""; // an answered item keeps no half-written answer
  if (status !== "correct" && !it.retryScheduled) it.retryScheduled = scheduleRetry(s, it);
  countTime(s);
  it.feedback = {
    status,
    word: it.word,
    correctAnswer,
    explanation,
    extra,
    sureWrong,
    guessedRight: first && correct && !sure,
    canClaim: !!it.canClaim && status === "wrong",
    retry: !!it.retryScheduled,
    back,
    better: it.type === "spot" ? it.better : undefined,
    // v48: the word it was taken for and what that one means; how it went the last time.
    mixed: mixed ? { word: mixed, meaning: meaningFor(mixed) } : undefined,
    before: before || undefined,
    // v25e: what the voice said, revealed after answering, to replay and follow.
    heard: it.type === "listen_meaning" || it.type === "listen_gap" ? it.transcript : it.type === "dictation" ? it.answer : undefined,
    accent: it.audioText ? voiceFor(it) : undefined,
  };
  saveSession(s);
  return { result: it.feedback, session: publicSession() };
}

function meaningFor(name) {
  const w = db.getAllWords().find((x) => norm(headword(x.word)) === norm(name));
  return (w && (infoFor(w, {}) || {}).meaning) || "";
}

function addMiss(s, m) {
  s.misses = s.misses || [];
  if (!s.misses.some((x) => x.word === m.word)) s.misses.push(m);
}

// ------------------------------------------------------------ the learner's own sentence (Part 4)

function answerOwn(s, it, p) {
  const raw = String(p.answer == null ? "" : p.answer).trim();
  const idk = raw === IDK || !raw;
  const sure = p.confidence !== "guess";
  const correct = !idk && raw === it.correctOption;
  const first = !it.retry;
  it.given = idk ? NOT_KNOWN : raw;
  it.logId = db.addLog({ kind: "topic", source: s.kind, item: "own", topic: it.topic, correct, answer: it.given, right: it.correctOption, ms: it.ms, n: (it.tries || 0) + 1 });
  if (first) {
    it.right = correct;
    s.stats.answered++;
    if (correct) s.stats.firstTryRight++;
    else addMiss(s, { word: it.fix, status: idk ? "idk" : "wrong", typed: "", answer: it.fix });
  } else if (correct) s.stats.fixed++;
  if (!correct && (it.tries || 0) < 2) {
    // Again at the end of the part, with another sentence on the same rule if there is one.
    const copy = makeOwnItem(mistakes.ownQuestion({ only: it.topic, not: [it.correctOption] }) || { ...it, right: it.correctOption, wrong: it.options.find((o) => o !== it.correctOption) }, { retry: true, tries: (it.tries || 0) + 1 });
    putAtEnd(s, it, copy);
    it.retryScheduled = copy.id;
  }
  it.answered = true;
  it.draft = "";
  countTime(s);
  it.feedback = { status: idk ? "idk" : correct ? "correct" : "wrong", word: "", correctAnswer: it.correctOption, explanation: it.rule, extra: [], sureWrong: sure && !correct && !idk, guessedRight: first && correct && !sure, retry: !!it.retryScheduled, back: null };
  saveSession(s);
  return { result: it.feedback, session: publicSession() };
}

// ------------------------------------------------------------ the short text (Part 4)

const TEXT_SCHEMA = () => ({
  type: "object",
  properties: {
    words: {
      type: "array",
      items: {
        type: "object",
        properties: { word: { type: "string" }, used: { type: "boolean" }, verdict: { type: "string", enum: ["correct", "partial", "incorrect"] }, note: { type: "string" } },
        required: ["word", "used", "verdict", "note"],
        additionalProperties: false,
      },
    },
    comment: { type: "string" },
    mistakes: writing.mistakeSchema(),
  },
  required: ["words", "comment", "mistakes"],
  additionalProperties: false,
});

/** Mark a text (one request, and one for the second check). Returns the verdict on each word and the rest. */
async function markText({ situation, words, text, at, not }) {
  const data = await withTimeout(
    ai.callJson({
      feature: "writing",
      system: writing.system("today_text"),
      user:
        `Situation: ${situation}\nWords:\n${words.map((w) => `- ${w.word}${w.pos ? ` (${w.pos})` : ""}: ${w.meaning}`).join("\n")}\n\n` +
        `The learner's text: ${text}`,
      schema: TEXT_SCHEMA(),
      maxTokens: 3000,
    }),
    75000
  );
  const m = data || {};
  if (!Array.isArray(m.words)) throw new Error("The AI's answer could not be read.");
  const V = ["correct", "partial", "incorrect"];
  const said = words.map((w, i) => {
    const r = m.words.find((x) => x && norm(x.word) === norm(w.word)) || m.words[i] || {};
    const used = bank.uses(text, w.word) || r.used === true;
    return { id: w.id, word: w.word, verdict: !used ? "missing" : V.includes(r.verdict) ? r.verdict : "correct", note: used ? String(r.note || "") : "" };
  });
  const check = (
    await writing.check([{ text, mistakes: m.mistakes, words: said.map((x, i) => ({ word: x.word, meaning: words[i].meaning, ok: x.verdict === "correct" || x.verdict === "missing" })), source: "today", at, not }])
  )[0];
  return { words: writing.settle(said, check), comment: String(m.comment || ""), check, corrected: check.corrected };
}

/** Save what the marking found: evidence for each word used, other mistakes for "New mistakes". */
function keepTextResult(text, words, m, at, source) {
  const RATE = { correct: 3, partial: 2, incorrect: 1 };
  for (const w of m.words) {
    if (!RATE[w.verdict] || !db.getWordById(w.id)) continue; // a word left out stays due
    const right = w.verdict === "correct";
    const own = right ? null : m.check.edits.find((e) => e.word && norm(e.word) === norm(w.word));
    db.addWordEvent({
      wordId: w.id,
      examId: null,
      questionType: "today:write_text",
      source: source || "daily",
      aspect: "use",
      errorType: own ? own.aspect : null,
      difficulty: "production",
      prompt: "Short text",
      userAnswer: text.slice(0, 1500),
      correct: right,
      correctAnswer: m.corrected,
      explanation: own ? writing.line(own) : w.note,
      skill: "use",
      rating: RATE[w.verdict],
      createdAt: at,
    });
    bumpCounters(w.id, 1, right ? 1 : 0, null);
    moveStep(w.id, "write_text", right);
    memory.recomputeWord(w.id);
  }
  let saved = { issues: [] };
  try {
    saved = mistakes.record({ source: "today", text, check: m.check, focusErrors: m.words.filter((w) => ["partial", "incorrect"].includes(w.verdict)).length, at });
  } catch (e) {
    /* saving extra findings must never break marking */
  }
  return saved.issues || [];
}

const publicText = (text, m, issues) => ({
  original: text,
  words: m.words.map(({ word, verdict, note }) => ({ word, verdict, note })),
  comment: m.comment,
  otherIssues: issues,
  corrected: m.corrected && m.corrected !== text ? m.corrected : "",
  later: !m.check.ok, // the second check was not possible: the mistakes follow in "New mistakes"
  v: 2,
});

async function answerText(s, it, p) {
  const text = String(p.answer == null ? "" : p.answer).trim();
  const skip = text === IDK || !text;
  it.given = skip ? "(I don't know)" : text;
  const used = skip ? [] : it.words.filter((w) => bank.uses(text, w.word));
  // Checked here first, so that no request is spent on an unfinished text.
  if (!skip && !p.anyway && !it.warned) {
    const short = text.split(/\s+/).filter(Boolean).length < 8;
    if (used.length < it.need || short) {
      it.warned = true;
      const left = it.words.filter((w) => !used.includes(w)).map((w) => w.word);
      return { error: used.length < it.need ? `Use at least ${it.need} of your words. Not found yet: ${left.join(", ")}. If you did use them, check again.` : "Write 2 or 3 full sentences, then check again.", session: publicSession() };
    }
  }
  let feedback;
  if (skip) {
    db.addLog({ kind: "skip", source: s.kind, item: "text" });
    feedback = { status: "idk", explanation: "", skipped: true, retry: false };
    for (const w of it.words) it.retryScheduled = scheduleRetry(s, it, w.id) || it.retryScheduled;
  } else {
    let m = null;
    let offline = false;
    try {
      m = await markText({ situation: it.situation, words: it.words, text });
    } catch (e) {
      offline = !!e.offline;
    }
    if (!m) {
      // The AI can't be reached (no internet, or its daily limit): keep the
      // text, count the part as done, and mark it another time.
      const t = loadTexts();
      t.list.push({ id: it.id, at: new Date().toISOString(), day: s.day, situation: it.situation, words: it.words, text, status: "wait", tried: Date.now(), fails: offline ? 0 : 1 });
      saveTexts(t);
      feedback = { status: "saved" };
    } else {
      const issues = keepTextResult(text, it.words, m, undefined, s.kind);
      const t = loadTexts();
      t.list.push({ id: it.id, at: new Date().toISOString(), day: s.day, situation: it.situation, words: it.words, text, status: "done", seen: true, result: publicText(text, m, issues) });
      saveTexts(t);
      const wrong = m.words.filter((w) => w.verdict === "incorrect" || w.verdict === "partial");
      for (const w of wrong) it.retryScheduled = scheduleRetry(s, it, w.id) || it.retryScheduled;
      for (const w of wrong) addMiss(s, { word: w.word, status: w.verdict === "partial" ? "partial" : "wrong", typed: "", answer: w.word });
      it.wordResults = m.words;
      feedback = { status: wrong.some((w) => w.verdict === "incorrect") ? "wrong" : wrong.length ? "partial" : "correct", text: publicText(text, m, issues), retry: wrong.length > 0 };
    }
    s.stats.answered++;
    it.right = feedback.status !== "wrong" && feedback.status !== "partial";
    if (it.right) s.stats.firstTryRight++;
  }
  it.answered = true;
  it.draft = "";
  countTime(s);
  it.feedback = feedback;
  saveSession(s);
  return { result: it.feedback, session: publicSession() };
}

let marking = false;
/** When a text may be tried again: at once after a missing connection, later
 *  and later when the AI was reached but gave no result (its daily limit). */
const markAgainAt = (t) => (t.fails ? (t.tried || 0) + Math.min(360, 10 * 2 ** (t.fails - 1)) * 60000 : 0);

/** Mark the texts that were kept while the AI could not be reached.
 *  now: the learner asked for it, so the pause after a failure is skipped. */
async function markWaitingTexts({ now = false } = {}) {
  if (marking || !ai.isConfigured()) return { marked: 0 };
  const ids = loadTexts().list.filter((t) => t.status === "wait" && (now || Date.now() >= markAgainAt(t))).map((t) => t.id);
  if (!ids.length) return { marked: 0 };
  marking = true;
  let marked = 0;
  try {
    for (const id of ids) {
      const item = loadTexts().list.find((t) => t.id === id);
      if (!item || item.status !== "wait") continue; // marked on another device meanwhile
      let m;
      try {
        m = await markText(item);
      } catch (e) {
        if (!e.offline) {
          const t = loadTexts();
          const x = t.list.find((y) => y.id === id);
          if (x) Object.assign(x, { tried: Date.now(), fails: (x.fails || 0) + 1 });
          saveTexts(t);
        }
        return { marked, error: e.message, offline: !!e.offline };
      }
      const issues = keepTextResult(item.text, item.words, m, item.at);
      const t = loadTexts();
      const x = t.list.find((y) => y.id === id);
      if (x) Object.assign(x, { status: "done", seen: false, result: publicText(item.text, m, issues) });
      saveTexts(t);
      marked++;
    }
  } finally {
    marking = false;
  }
  return { marked };
}

/** Short texts marked before v39, without the second check. */
const oldTexts = () => loadTexts().list.filter((t) => t.status === "done" && t.result && !t.result.v);

/** Mark such a text again: its result, and the marks of its words. */
async function markOldText(item, not) {
  const m = await markText({ ...item, not });
  if (!m.check.ok) return { check: m.check, words: [] };
  const RATE = { correct: 3, partial: 2, incorrect: 1 };
  const d = db.handle();
  const repaired = [];
  for (const w of m.words) {
    const e = d.prepare(`SELECT * FROM word_events WHERE word_id = ? AND question_type = 'today:write_text' AND user_answer = ? AND voided = 0`).get(w.id, item.text.slice(0, 1500));
    if (!e || !RATE[w.verdict]) continue;
    const right = w.verdict === "correct";
    d.prepare(`UPDATE word_events SET correct = ?, rating = ?, correct_answer = ?, explanation = ? WHERE id = ?`).run(right ? 1 : 0, RATE[w.verdict], m.corrected, w.note, e.id);
    if (right !== !!e.correct) {
      bumpCounters(w.id, 0, right ? 1 : -1, null);
      moveStep(w.id, "write_text", right);
      if (right) repaired.push(w.word);
    }
    memory.recomputeWord(w.id);
  }
  const t = loadTexts();
  const x = t.list.find((y) => y.id === item.id);
  if (x) x.result = publicText(item.text, m, m.check.edits.filter((e) => !e.word).map(mistakes.shown));
  saveTexts(t);
  return { check: m.check, words: repaired };
}

/** The last short texts with their results, newest first. Reading them marks them as seen. */
function texts() {
  const t = loadTexts();
  const list = t.list.map((x) => ({ id: x.id, at: x.at, situation: x.situation, words: (x.words || []).map((w) => w.word), text: x.text, waiting: x.status === "wait", isNew: x.status === "done" && !x.seen, result: x.result || null }));
  if (list.some((x) => x.isNew)) {
    t.list.forEach((x) => (x.status === "done" ? (x.seen = true) : 0));
    saveTexts(t);
  }
  return list.reverse();
}

/** Audio for the current listening item (the text never reaches the screen). */
async function itemAudio(itemId, opts = {}) {
  const s = loadSession();
  const it = s && s.items.find((x) => x.id === itemId);
  if (!it || !it.audioText) return { ok: false, error: "No audio for this item." };
  // v27d: opts.slow = the same voice, speaking slowly
  if (opts && opts.slow && !it.answered && !it.slowly) {
    it.slowly = true;
    db.addLog({ kind: "help", source: s.kind, item: "slow", wordId: it.wordId });
    saveSession(s);
  }
  return require("./pronunciation").getAudio(it.audioText, voiceFor(it), { slow: !!(opts && opts.slow) });
}

// ------------------------------------------------------------ the end of a part

function finishPart(s, k) {
  const p = s.parts[k];
  const mine = s.items.filter((x) => x.part === k);
  const asked = mine.filter((x) => !isExtraQuestion(x));
  const ids = Array.from(new Set(mine.flatMap(idsOf)));
  const rows = new Map(ids.map((id) => [id, db.getWordById(id)]));
  const words = [];
  for (const x of asked) {
    const list = x.type === "write_text" ? (x.wordResults || []).filter((w) => w.verdict !== "missing").map((w) => ({ id: w.id, right: w.verdict === "correct" })) : [{ id: x.wordId, right: !!x.right }];
    for (const { id, right } of list) {
      const w = rows.get(id);
      if (w && right && !words.some((y) => y.word === w.word)) words.push({ word: w.word, back: w.plan_due ? daysUntil(w.plan_due) : null });
    }
  }
  s.depthNow = s.depthNow || { ...s.depthStart };
  const grew = deeperWords(s.depthNow, ids).map(({ word, from, to }) => ({ word, from, to }));
  Object.assign(s.depthNow, depthSnapshot(ids));
  p.done = true;
  p.result = {
    asked: asked.length,
    right: asked.filter((x) => x.right).length,
    fixed: mine.filter((x) => x.retry && x.right !== false && x.feedback && x.feedback.status === "correct").length,
    minutes: Math.max(1, Math.round((p.secs || 0) / 60)),
    words: words.sort((a, b) => (b.back || 0) - (a.back || 0)),
    grew,
  };
  s.lastPart = k;
}

function finishSession(s) {
  s.finished = true;
  s.paused = false;
  s.finishedAt = new Date().toISOString();
  try {
    s.deeper = deeperWords(s.depthStart, Array.from(new Set(s.items.filter((x) => x.answered).flatMap(idsOf))));
  } catch (e) {
    s.deeper = [];
  }
}

function next() {
  const s = loadSession();
  if (!s || s.finished || s.paused) return { session: publicSession() };
  const it = s.items[s.pos];
  if (it && !it.answered) return { session: publicSession() };
  countTime(s);
  s.pos++;
  advance(s, it ? it.part : 0);
  return { session: publicSession(s) };
}

// After leaving a question of part k: the next one, the end of the part, or of the day.
function advance(s, k) {
  const nx = s.items[s.pos];
  if (nx && nx.part === k) return saveSession(s);
  finishPart(s, k);
  // A part finished the next morning closes the day before; today starts fresh.
  const late = s.day !== todayKey() && Date.now() - Date.parse(s.startedAt) > STILL_WORKING_MS;
  if (!nx || late) finishSession(s);
  else s.paused = true;
  saveHistory(s);
  saveSession(s);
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
    m = await markSentence({ word: word.word, meaning: info.meaning, pos: info.pos, focus, source: "sheet" }, text, info);
  } catch (e) {
    return { error: `Could not check your sentence: ${e.message}` };
  }
  const verdict = m.verdict;
  const rating = verdict === "correct" ? 3 : verdict === "partial" ? 2 : 1;
  db.addWordEvent({
    wordId,
    examId: null,
    questionType: "sheet:sentence",
    source: "sheet",
    aspect: "use",
    errorType: verdict !== "correct" && m.errorType !== "none" ? m.errorType : null,
    difficulty: "production",
    prompt: `Own sentence with "${word.word}"`,
    userAnswer: text,
    correct: verdict === "correct",
    correctAnswer: m.corrected || "",
    explanation: m.focus.filter((f) => !f.ok).map((f) => f.note).filter(Boolean).join(" ") || m.explanation || "",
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
    later: !m.check.ok,
  };
}

// ------------------------------------------------------------ reminder

/** Called every few minutes by main.js. Returns the message to show, or null. */
function reminderDue(now = new Date()) {
  const s = getSettings();
  if (!s.reminderEnabled) return null;
  if (now.getHours() < s.reminderHour) return null;
  if (db.getSetting("today_reminder_last") === todayKey(now)) return null;
  if (practiceWeek().doneToday) return null;
  const cur = loadKind("daily");
  const parts = cur ? publicParts(cur) : outline(plan.daily(gather()));
  const left = parts.filter((p) => !p.done && p.cards + p.questions + (p.text ? 1 : 0) > 0);
  if (!left.length || (cur && cur.finished)) return null;
  db.setSetting("today_reminder_last", todayKey(now));
  const p = left[0];
  const n = p.questions + (p.text ? 1 : 0);
  return `Part ${parts.indexOf(p) + 1} is ready: ${n} ${n === 1 ? "question" : "questions"}, about ${p.minutes} ${p.minutes === 1 ? "minute" : "minutes"}`;
}

// v30: words taken out of the learning plan leave today's practice too (the
// questions not answered yet). Answered ones stay in today's summary.
function dropWords(wordIds) {
  if (!wordIds || !wordIds.length) return;
  const gone = new Set(wordIds);
  for (const kind of ["daily", "extra"]) {
    const s = loadKind(kind);
    if (!s || s.finished) continue;
    const cur = s.items[s.pos];
    const keep = s.items.filter((it, i) => {
      if (i < s.pos || it.answered) return true;
      if (it.type !== "write_text") return !gone.has(it.wordId);
      it.words = it.words.filter((w) => !gone.has(w.id));
      it.need = Math.min(it.need, it.words.length);
      return it.words.length > 0;
    });
    if (keep.length === s.items.length) {
      saveSession(s);
      continue;
    }
    s.items = keep;
    s.parts.forEach((p, i) => {
      p.planned = planned(keep, i);
      p.cards = keep.filter((it) => it.part === i && it.type === "intro").length;
      if (!keep.some((it) => it.type === "write_text" && it.part === i)) p.text = false;
    });
    if (!keep.length) {
      sessions[kind] = null;
      db.setSetting(KEY_OF[kind], "null");
    } else if (!s.paused && cur && !keep.includes(cur)) {
      // the open question is gone: go on with the next one, or end its part
      if (s.pos > 0) advance(s, s.items[s.pos - 1].part);
      else saveSession(s);
      resolveWaiting(s);
      saveSession(s);
    } else saveSession(s);
  }
}

module.exports = {
  IDK,
  dropWords,
  reload,
  report,
  getSettings,
  setSettings,
  summary,
  start,
  startFocus,
  answer,
  saveDraft,
  next,
  skipListening,
  otherSituation,
  prepare,
  markWaitingTexts,
  oldTexts,
  markOldText,
  texts,
  reminderDue,
  markOwnSentence,
  itemAudio,
  _internal: {
    gather,
    focusItems,
    buildDaily,
    clozeFor,
    cueFor,
    infoFor,
    norm,
    regularForms,
    levenshtein,
    makeItem,
    makeUseItem,
    publicItem,
    renewSentences,
    sentencesOf,
    pickSentence,
    wrongOptions,
    valueScore,
    resetSession: () => (sessions = { daily: null, extra: null, loaded: false }),
    setAudioAvailable: (v) => (audioAvailable = v),
  },
};
