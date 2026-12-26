// v42: only sentences that use the meaning the learner studies.
//
// A study sheet lists several meanings of a word, each with its own examples.
// Somebody who learns "drill" as a training activity must not be asked about a
// drill that makes holes. So every sentence a word could be asked with is
// compared with the meaning studied: by the AI, once, in the background, many
// words in one request. Until that is done only sentences that are certain are
// used: the learner's own one, the example of the meaning studied, and those
// written for this meaning (practiceBank.js).
//
// Kept on the word (words.sense_json):
//   k   which meaning the answers belong to
//   m   the sheet's meaning that is the one studied (its number, -1 = none)
//   v   sentence code -> 1 (this meaning) or 0 (another one)
//   no  sentences the learner reported: never asked again

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const bank = require("./practiceBank");

const WORDS = 12; // per request
const LINES = 110; // sentences per request
const PER_DAY = 10;
const DAY_KEY = "sense_check_day";

const code = (s) => bank.codeOf(String(s || ""));
const keyOf = (meaning) => code(String(meaning).toLowerCase().replace(/\s+/g, " ").trim());

function read(word) {
  try {
    const s = JSON.parse(word.sense_json || "null");
    if (s && typeof s === "object") return { k: s.k || "", m: Number.isInteger(s.m) ? s.m : null, v: s.v || {}, no: s.no || [] };
  } catch (e) {
    /* unreadable: checked again */
  }
  return { k: "", m: null, v: {}, no: [] };
}
/** What is known for this meaning (the answers for an earlier meaning don't count). */
function of(word, meaning) {
  const s = read(word);
  return s.k === keyOf(meaning) ? s : { k: keyOf(meaning), m: null, v: {}, no: s.no };
}
function save(word, s) {
  word.sense_json = JSON.stringify(s);
  db.updateWord(word.id, { sense_json: word.sense_json });
}

/** The learner reported a question: its sentence is not used again. */
function block(word, meaning, texts) {
  const s = of(word, meaning);
  s.no = Array.from(new Set([...s.no, ...texts.filter(Boolean).map(code)])).slice(-40);
  save(word, s);
}

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: { type: "integer", description: "the number of the word" },
          meaning: { type: "integer", description: "the number of the listed meaning that is the meaning studied; 0 if none is" },
          same: { type: "array", items: { type: "integer" }, description: "the sentences that use the meaning studied" },
          other: { type: "array", items: { type: "integer" }, description: "all other sentences" },
        },
        required: ["word", "meaning", "same", "other"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

/** Every sentence of a word that nobody has compared with its meaning yet. */
function undecided(word, info) {
  const s = of(word, info.meaning);
  const b = bank.get(word);
  const lines = [
    ...info.lines.filter((x) => x.from !== "own").map((x) => ({ key: x.s, text: x.s })),
    ...b.gaps.map((g) => ({ key: g.s, text: g.s })),
    ...b.send.map((q) => ({ key: bank.keyOf(q), text: [q.right, ...q.wrong].find((t) => bank.uses(t, word.word)) || q.right })),
    ...b.spot.map((q) => ({ key: bank.keyOf(q), text: q.text })),
  ];
  const seen = new Set(s.no);
  return lines.filter((x) => {
    const c = code(x.key);
    if (seen.has(c) || s.v[c] !== undefined) return false;
    seen.add(c);
    return true;
  });
}

function dayState() {
  const day = new Date().toDateString();
  try {
    const st = JSON.parse(db.getSetting(DAY_KEY) || "null");
    if (st && st.day === day) return st;
  } catch (e) {
    /* starts again */
  }
  return { day, n: 0 };
}

function waiting(infoFor, first = []) {
  const cache = {};
  const front = new Set(first);
  return db
    .getAllWords()
    .map((w) => ({ w, info: infoFor(w, cache) }))
    .filter((x) => x.info)
    .map((x) => ({ ...x, lines: undecided(x.w, x.info) }))
    .filter((x) => x.lines.length)
    .sort((a, b) => (front.has(b.w.id) - front.has(a.w.id)) || (b.info.meanings.length > 1) - (a.info.meanings.length > 1) || String(a.w.plan_due || "9").localeCompare(String(b.w.plan_due || "9")));
}

async function ask(batch) {
  const text = batch
    .map(({ w, info, lines }, i) =>
      `WORD ${i + 1}: ${w.word}\nMeaning studied: ${info.meaning}${info.context ? `\nMet in: ${info.context}` : ""}` +
      `${info.meanings.length ? `\nListed meanings:\n${info.meanings.map((m, k) => `  ${k + 1}. ${m.partOfSpeech ? `(${m.partOfSpeech}) ` : ""}${m.meaning}`).join("\n")}` : ""}` +
      `\nSentences:\n${lines.map((x, k) => `  ${k + 1}. ${x.text}`).join("\n")}`
    )
    .join("\n\n");
  const data = await ai.callJson({ feature: "practice", quiet: true, system: prompts.getPrompt("practice_sense"), user: text, schema: SCHEMA, maxTokens: 5000 });
  let done = 0;
  for (const r of (data && data.items) || []) {
    const x = batch[Number(r && r.word) - 1];
    const w = x && db.getWordById(x.w.id);
    if (!w || !Array.isArray(r.same) || !Array.isArray(r.other)) continue;
    const same = new Set(r.same.map(Number));
    const s = of(w, x.info.meaning);
    // A sentence that was left out, or named twice, is not certain: not used.
    x.lines.forEach((l, k) => (s.v[code(l.key)] = same.has(k + 1) && !r.other.map(Number).includes(k + 1) ? 1 : 0));
    const m = Number(r.meaning);
    if (Number.isInteger(m) && m >= 0 && m <= x.info.meanings.length) s.m = m - 1;
    save(w, s);
    done++;
  }
  return done;
}

let busy = false;
/** Compare the sentences of the next words, the ones needed first at the front. */
async function check(infoFor, { first = [], most = 4 } = {}) {
  if (busy || !ai.isConfigured()) return { checked: 0 };
  busy = true;
  let checked = 0;
  try {
    for (let i = 0; i < most; i++) {
      const st = dayState();
      if (st.n >= PER_DAY) break;
      const batch = [];
      let size = 0;
      for (const x of waiting(infoFor, first)) {
        if (batch.length === WORDS || (batch.length && size + x.lines.length > LINES)) break;
        batch.push(x);
        size += x.lines.length;
      }
      if (!batch.length) break;
      db.setSetting(DAY_KEY, JSON.stringify({ day: st.day, n: st.n + 1 }));
      const done = await ask(batch);
      checked += done;
      if (!done) break;
    }
  } finally {
    busy = false;
  }
  return { checked };
}

const canCheck = (infoFor) => !busy && ai.isConfigured() && dayState().n < PER_DAY && waiting(infoFor).length > 0;

module.exports = { of, code, block, check, canCheck, _internal: { waiting, undecided } };
