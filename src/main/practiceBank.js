// v37: sentences and questions made in advance for the daily practice.
//
// The study sheet gives a word a few example sentences. Seeing the same one
// again and again, a learner remembers the sentence, not the word. So the AI
// writes, for a few words at a time and in the background:
//   - gaps:  about six more sentences per word, on different topics;
//   - send:  "Which would you send?" questions: a real situation and three
//            complete versions, one of them right;
//   - spot:  one message with one word that does not belong.
// Everything is then answered blind by a second request that does not see the
// solutions. What it cannot answer, or finds unclear, is thrown away, so a
// wrong version is always clearly wrong.
//
// Kept on the word itself (words.practice_json). The practice never waits for
// this: without it, it uses the sentences of the study sheet.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const profile = (words, job) => require("./learnerContext").build(words, { job });

const BATCH = 6; // words per request
const BATCHES_PER_DAY = 3; // two requests each: free AI plans allow few a day
const MAX_TRIES = 2; // to reach MIN_GAPS sentences and a question
const MIN_GAPS = 3;
const MAX_ROUNDS = 8; // new ones after all have been asked…
const MIN_USED = 4; // …for at least this many words together, once a day
const DAY_KEY = "practice_bank_day";

function headword(word) {
  return String(word || "").replace(/\(.*?\)/g, "").trim();
}
function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clean(s, max = 400) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function plain(s) {
  return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, " ").replace(/\s+/g, " ").trim();
}
/** Does the text use the word, in any of its regular forms? */
function uses(text, word) {
  const t = plain(headword(word));
  if (!t) return false;
  const stem = t.length > 5 && !t.includes(" ") ? t.slice(0, t.length - 2) : t;
  return new RegExp(`(^|[^\\p{L}])${escRe(stem)}\\p{L}*`, "iu").test(String(text || ""));
}

/** The sentence with the word's form taken out, or null. */
function gapped(sentence, form) {
  const m = new RegExp(`(^|[^\\p{L}])(${escRe(form)})(?!\\p{L})`, "u").exec(sentence);
  return m ? sentence.slice(0, m.index + m[1].length) + "_____" + sentence.slice(m.index + m[0].length) : null;
}

/** What is stored for a word: { gaps:[{s,f}], send:[…], spot:[…], tries }. */
function get(word) {
  try {
    const b = word && word.practice_json ? JSON.parse(word.practice_json) : null;
    if (b && Array.isArray(b.gaps)) return { gaps: b.gaps, send: b.send || [], spot: b.spot || [], tries: b.tries || 0 };
  } catch (e) {
    /* unreadable: made again */
  }
  return { gaps: [], send: [], spot: [], tries: 0 };
}

// Which sentences and questions a word was asked with last: short codes, the
// latest at the end (words.seen_json).
function codeOf(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
function seenOf(word) {
  try {
    const a = JSON.parse(word.seen_json || "[]");
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
}
const keyOf = (q) => q.situation + (q.right || q.text);

/** "new" = nothing usable yet, "used" = every question was asked already, "" = fine. */
function wants(word) {
  const b = get(word);
  if (b.tries < MAX_TRIES && (b.gaps.length < MIN_GAPS || !b.send.length)) return "new";
  const seen = new Set(seenOf(word));
  const all = [...b.send, ...b.spot];
  return b.tries < MAX_ROUNDS && all.length && all.every((q) => seen.has(codeOf(keyOf(q)))) ? "used" : "";
}

// ------------------------------------------------------------ what the AI writes

const WRITE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: { type: "string", description: "the word exactly as given" },
          sentences: { type: "array", items: { type: "string" }, description: "six sentences; the word is in [square brackets] once in each" },
          send: {
            type: "array",
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["casual", "formal", "partners"] },
                situation: { type: "string", description: "who writes or speaks to whom, and why; one short sentence to the learner (you)" },
                verb: { type: "string", enum: ["send", "say", "write"] },
                right: { type: "string" },
                wrong: { type: "array", items: { type: "string" }, description: "exactly two" },
                why: { type: "string", description: "one short sentence" },
              },
              required: ["kind", "situation", "verb", "right", "wrong", "why"],
              additionalProperties: false,
            },
          },
          spot: {
            type: "object",
            properties: {
              situation: { type: "string" },
              message: { type: "string" },
              wrongWord: { type: "string", description: "the one word that does not belong, exactly as in the message" },
              better: { type: "string" },
              why: { type: "string" },
            },
            required: ["situation", "message", "wrongWord", "better", "why"],
            additionalProperties: false,
          },
        },
        required: ["word", "sentences", "send", "spot"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const CHECK_SCHEMA = {
  type: "object",
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          answer: { type: "string" },
          clear: { type: "boolean", description: "true only if no other answer could be right" },
        },
        required: ["id", "answer", "clear"],
        additionalProperties: false,
      },
    },
  },
  required: ["answers"],
  additionalProperties: false,
};

// ------------------------------------------------------------ checks by code, before the blind check

function readGap(raw, word) {
  const s = clean(raw);
  const m = s.match(/\[([^\]]+)\]/g);
  if (!m || m.length !== 1) return null;
  const form = clean(m[0].slice(1, -1), 60);
  const sentence = s.replace(m[0], form);
  const around = s.replace(m[0], " ");
  const n = sentence.split(" ").length;
  if (!form || n < 5 || n > 26 || uses(around, word)) return null;
  // the form in the gap must be a form of the word (irregular ones share its start)
  const h = plain(headword(word)).split(" ")[0];
  if (plain(form).slice(0, 2) !== h.slice(0, 2)) return null;
  return gapped(sentence, form) ? { s: sentence, f: form } : null;
}

function readSend(q, word) {
  if (!q || !["casual", "formal", "partners"].includes(q.kind)) return null;
  const right = clean(q.right);
  const wrong = (q.wrong || []).map((x) => clean(x)).filter(Boolean).slice(0, 2);
  const all = [right, ...wrong];
  const situation = clean(q.situation);
  if (!right || !situation || wrong.length !== 2 || new Set(all.map(plain)).size !== 3) return null;
  const len = all.map((x) => x.length);
  if (Math.max(...len) > 2.2 * Math.min(...len)) return null; // the right one must not stand out by its length
  const withWord = all.filter((x) => uses(x, word)).length;
  if (q.kind === "partners" ? withWord !== 3 : withWord !== 1) return null;
  return { kind: q.kind, situation, verb: ["say", "write"].includes(q.verb) ? q.verb : "send", right, wrong, why: clean(q.why) };
}

function readSpot(q) {
  if (!q) return null;
  const text = clean(q.message);
  const wrong = clean(q.wrongWord, 40).replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  if (!text || !wrong || /\s/.test(wrong) || !clean(q.better)) return null;
  const hits = text.split(" ").filter((t) => plain(t) === plain(wrong)).length;
  const n = text.split(" ").length;
  if (hits !== 1 || n < 6 || n > 30) return null;
  return { situation: clean(q.situation), text, wrong, better: clean(q.better, 60), why: clean(q.why) };
}

// ------------------------------------------------------------ making them

/** Words still waiting for their questions, the ones needed soonest first. */
function waiting(infoFor, first = []) {
  const now = Date.now();
  const cache = {};
  const front = new Map(first.map((id, i) => [id, i]));
  const rank = (w, want) => {
    if (want === "used") return 1000 + (Number(w.step) || 0);
    if (front.has(w.id)) return -1000 + front.get(w.id);
    if (w.times_tested && w.plan_due) return (new Date(w.plan_due).getTime() - now) / 86400000;
    return w.times_tested ? 20 : 3 + (Number(w.freq_band) || 3); // new words: soon, common ones first
  };
  return db
    .getAllWords()
    .map((w) => ({ w, want: wants(w) }))
    .filter((x) => x.want)
    .map(({ w, want }) => ({ w, want, info: infoFor(w, cache), rank: rank(w, want) }))
    .filter((x) => x.info)
    .sort((a, b) => a.rank - b.rank);
}

function dayState() {
  const d = new Date();
  const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  let st = null;
  try {
    st = JSON.parse(db.getSetting(DAY_KEY) || "null");
  } catch (e) {
    st = null;
  }
  return st && st.day === day ? st : { day, batches: 0 };
}

// The words of the next request today, or none.
function nextBatch(infoFor, first) {
  const { batches } = dayState();
  if (batches >= BATCHES_PER_DAY) return [];
  const all = waiting(infoFor, first);
  const fresh = all.filter((x) => x.want === "new").slice(0, BATCH);
  if (fresh.length) return fresh;
  return batches === 0 && all.length >= MIN_USED ? all.slice(0, BATCH) : [];
}

async function writeBatch(batch) {
  const lines = batch.map(({ w, info }) => {
    const b = get(w);
    const old = [...(info.examples || []).slice(0, 5), ...b.gaps.slice(-4).map((g) => g.s)].map((x) => `    - ${x}`).join("\n");
    const asked = [...b.send, ...b.spot].map((q) => `    - ${q.situation}`).join("\n");
    const partners = [info.collocation, info.preposition].filter(Boolean).join("; ");
    return (
      `WORD: ${headword(w.word)}${info.pos ? ` (${info.pos})` : ""}\n  meaning studied: ${info.meaning}\n  register: ${w.register || "neutral"}` +
      `${partners ? `\n  known partners: ${partners}` : ""}${old ? `\n  sentences the learner already has (write different ones):\n${old}` : ""}${asked ? `\n  situations already used (choose others):\n${asked}` : ""}`
    );
  });
  const data = await ai.callJson({ feature: "practice", quiet: true, system: prompts.getPrompt("practice_write"), user: `${profile(batch.map((x) => x.w), "practice_write")}\n\n${lines.join("\n\n")}`, schema: WRITE_SCHEMA, maxTokens: 7000 });
  const made = new Map(); // word id -> what passed the checks by code
  for (const it of (data && data.items) || []) {
    const hit = batch.find(({ w }) => plain(headword(w.word)) === plain(headword(it && it.word)));
    if (!hit || made.has(hit.w.id)) continue;
    const have = new Set((hit.info.examples || []).map(plain));
    const gaps = (it.sentences || []).map((s) => readGap(s, hit.w.word)).filter((g) => g && !have.has(plain(g.s)));
    const send = (it.send || []).map((q) => readSend(q, hit.w.word)).filter(Boolean).slice(0, 3);
    const spot = readSpot(it.spot);
    made.set(hit.w.id, { gaps: gaps.slice(0, 8), send, spot: spot ? [spot] : [] });
  }
  return made;
}

// The same questions, answered by the AI without the solutions.
async function blindCheck(batch, made) {
  const tests = new Map(); // id -> (answer) => does it fit?
  const lines = [];
  const same = (a, b) => plain(a) === plain(b);
  for (const { w, info } of batch) {
    const m = made.get(w.id);
    if (!m) continue;
    m.gaps.forEach((g, i) => {
      const id = `g${w.id}_${i}`;
      lines.push(`${id} | GAP | meaning: ${info.meaning} | ${gapped(g.s, g.f)}`);
      tests.set(id, (a) => same(a, g.f) || same(a, headword(w.word)) || (uses(a, w.word) && plain(a).split(" ").length <= 4));
    });
    m.send.forEach((q, i) => {
      const id = `s${w.id}_${i}`;
      const opts = shuffle([q.right, ...q.wrong]);
      lines.push(`${id} | CHOOSE (${q.verb}) | ${q.situation} | A: ${opts[0]} | B: ${opts[1]} | C: ${opts[2]}`);
      tests.set(id, (a) => String(a).trim().charAt(0).toUpperCase() === "ABC"[opts.indexOf(q.right)]);
    });
    m.spot.forEach((q, i) => {
      const id = `x${w.id}_${i}`;
      lines.push(`${id} | FIND | ${q.situation} | ${q.text}`);
      tests.set(id, (a) => same(a, q.wrong));
    });
  }
  if (!lines.length) return;
  const data = await ai.callJson({ feature: "practice", quiet: true, system: prompts.getPrompt("practice_check"), user: lines.join("\n"), schema: CHECK_SCHEMA, maxTokens: 4000 });
  const ok = new Set();
  for (const r of (data && data.answers) || []) {
    const id = String((r && r.id) || "").trim();
    const test = tests.get(id);
    if (test && r.clear && test(r.answer)) ok.add(id);
  }
  for (const [id, m] of made) {
    m.gaps = m.gaps.filter((_, i) => ok.has(`g${id}_${i}`));
    m.send = m.send.filter((_, i) => ok.has(`s${id}_${i}`));
    m.spot = m.spot.filter((_, i) => ok.has(`x${id}_${i}`));
  }
}

function store(wordId, m) {
  const w = db.getWordById(wordId);
  if (!w) return;
  const b = get(w);
  const seen = new Set(b.gaps.map((g) => plain(g.s)));
  const have = new Set([...seenOf(w), ...[...b.send, ...b.spot].map((q) => codeOf(keyOf(q)))]);
  const isNew = (q) => !have.has(codeOf(keyOf(q)));
  // the newest are kept
  b.gaps = [...b.gaps, ...m.gaps.filter((g) => !seen.has(plain(g.s)))].slice(-14);
  b.send = [...b.send, ...m.send.filter(isNew)].slice(-5);
  b.spot = [...b.spot, ...m.spot.filter(isNew)].slice(-3);
  b.tries += 1;
  db.updateWord(wordId, { practice_json: JSON.stringify(b) });
}

let busy = false;
/**
 * Make the sentences and questions of the next words, in the background.
 * @param {(word, cache) => object|null} infoFor  today.js: what the sheet says about a word
 * @param {{first?: number[]}} opts  word ids needed before all others
 */
async function fill(infoFor, { first = [] } = {}) {
  if (busy || !ai.isConfigured()) return { made: 0, busy };
  busy = true;
  let made = 0;
  try {
    for (;;) {
      const batch = nextBatch(infoFor, first);
      if (!batch.length) break;
      const st = dayState();
      // counted before it runs, so a failing AI is not asked again and again
      db.setSetting(DAY_KEY, JSON.stringify({ day: st.day, batches: st.batches + 1 }));
      const found = await writeBatch(batch);
      await blindCheck(batch, found);
      for (const { w } of batch) store(w.id, found.get(w.id) || { gaps: [], send: [], spot: [] });
      made += found.size;
    }
  } finally {
    busy = false;
  }
  return { made };
}

/** Is there something to make now? */
function status(infoFor) {
  return { canFill: !busy && ai.isConfigured() && nextBatch(infoFor, []).length > 0 };
}

module.exports = { get, fill, status, uses, gapped, codeOf, seenOf, keyOf, _internal: { readGap, readSend, readSpot, waiting, BATCH, BATCHES_PER_DAY } };
