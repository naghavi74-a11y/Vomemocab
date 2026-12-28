// v48: the coach.
//
// learner.js knows WHAT goes wrong. The coach finds out WHY: once a day at most, and
// only when there are enough new answers, the AI looks at the whole profile and
// at the latest mistakes together. What do they have in common? What helps most
// now? Its message is shown on Progress. Its notes go to the AI that writes the
// next sentences, questions, exams and explanations (learnerContext.js), until
// newer answers bring newer notes.
//
// Nothing depends on it: without the AI the profile alone leads the practice.
// Marking never gets the notes (writing.js).

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const learner = require("./learner");

const KEY = "learner_coach"; // { at, day, message, notes: [], model }
const DAY = 86400000;
const NEW_ANSWERS = 20; // since the last time, with at least
const NEW_MISTAKES = 5;
const FIRST_ANSWERS = 40; // before the first time
const GOOD_FOR = 14; // days: older notes say nothing about today
const TRY_AGAIN_MS = 3 * 3600 * 1000;

const SCHEMA = {
  type: "object",
  properties: {
    message: { type: "string", description: "2 or 3 short sentences to the learner ('you')" },
    notes: { type: "array", items: { type: "string" }, description: "0 to 5 notes for whoever writes the next exercises, one sentence each" },
  },
  required: ["message", "notes"],
  additionalProperties: false,
};

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);

function load() {
  try {
    return JSON.parse(db.getSetting(KEY) || "null");
  } catch (e) {
    return null;
  }
}
/** The last look, as long as it is still about now. */
function current() {
  const c = load();
  return c && c.at && Date.now() - Date.parse(c.at) < GOOD_FOR * DAY ? c : null;
}
const notes = () => (current() || {}).notes || [];

const ASKED = {
  "today:choose_meaning": "choosing the meaning",
  "today:choose_word": "choosing the word for a meaning",
  "today:recall_cued": "typing the word into a sentence, first letter given",
  "today:recall_free": "typing the word into a sentence",
  "today:listen_meaning": "hearing a sentence, choosing the meaning",
  "today:listen_gap": "hearing a sentence, typing the word",
  "today:dictation": "hearing the word, typing it",
  "today:send": "choosing the message that sounds right",
  "today:spot": "finding the words that don't fit",
  "check:recall": "monthly check, typing from memory",
};
const askedFor = (e) => {
  const t = String(e.question_type || "");
  if (ASKED[t]) return ASKED[t];
  if (t.startsWith("mcq")) return `exam, choosing the right use${t.includes(":") ? ` (${t.split(":")[1]})` : ""}`;
  if (t.startsWith("definitions")) return "exam, choosing the meaning";
  if (t.startsWith("error_correction")) return "exam, correcting a sentence";
  return "own sentence or text";
};

/** The latest wrong answers, the newest first, one line each. */
function latestMistakes(most = 40) {
  const rows = db
    .handle()
    .prepare(
      `SELECT e.question_type, e.user_answer, e.correct_answer, e.explanation, e.created_at, e.idk, e.confidence, e.mixed, w.word FROM word_events e JOIN words w ON w.id = e.word_id
       WHERE e.voided = 0 AND e.correct = 0 AND COALESCE(e.source, '') <> 'chat' ORDER BY e.created_at DESC, e.id DESC LIMIT ?`
    )
    .all(most);
  return rows.map((e) => {
    const own = askedFor(e) === "own sentence or text" || String(e.question_type).startsWith("error_correction");
    const what = e.idk ? "didn't know it" : own ? clip(e.explanation, 160) || "used it wrongly" : `answered "${clip(e.user_answer, 70)}", right: "${clip(e.correct_answer, 70)}"`;
    return `- ${dayKey(e.created_at)}, ${askedFor(e)}: "${clip(e.word, 40)}": ${what}${e.mixed ? ` (that is "${e.mixed}")` : ""}${e.confidence === "sure" && !e.idk ? ", was sure" : ""}`;
  });
}

/** Mistakes in own texts that are not about a word being learned. */
function latestGrammar(most = 25) {
  return learner
    .profile()
    .grammar.filter((t) => t.weight > 0)
    .flatMap((t) => t.examples.map(([wrong, right]) => `- ${t.title.replace(/[“”]/g, '"')}: "${wrong}" → "${right}"`))
    .slice(0, most);
}

function request() {
  const before = current();
  const wrong = latestMistakes();
  const grammar = latestGrammar();
  return [
    require("./learnerContext").build([], { job: "coach" }),
    wrong.length && `The latest wrong answers, the newest first:\n${wrong.join("\n")}`,
    grammar.length && `Mistakes in own texts:\n${grammar.join("\n")}`,
    before && before.notes.length && `Your notes of ${before.day}. Keep, change or drop them, as the new answers show:\n${before.notes.map((n) => `- ${n}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** What the message quotes or counts must be in the learner's data. Returns what isn't. */
function notInData(message, data) {
  const low = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
  const all = low(data);
  const quoted = [...String(message).matchAll(/[“"„]([^“”"„]{2,80})[”"“]/g)].map((m) => m[1].replace(/[.,!?;:…]+$/, "").trim());
  const numbers = (String(message).match(/\d+(?:[.,]\d+)?/g) || []).filter((n) => Number(n.replace(",", ".")) > 10); // ("say it 3 times" is advice)
  return [...quoted.filter((q) => !all.includes(low(q))), ...numbers.filter((n) => !new RegExp(`(^|[^\\d.])${n.replace(/[.,]/, "[.,]")}([^\\d]|$)`).test(all))];
}

/** One look at everything. Saves and returns it. */
async function look() {
  const user = request();
  const ask = (more) => ai.callJson({ feature: "auto", quiet: true, system: prompts.getPrompt("learner_coach"), user: more ? `${user}\n\n${more}` : user, schema: SCHEMA, maxTokens: 1200 });
  let data = await ask();
  const invented = notInData((data && data.message) || "", user);
  if (invented.length) data = await ask(`Your last answer said things that are not in the data: ${invented.map((x) => `"${x}"`).join(", ")}. Write it again and quote only from the data.`);
  let message = clip(data && data.message, 600);
  if (message.length < 20 || notInData(message, user).length) message = "";
  const list = ((data && data.notes) || [])
    .map((n) => clip(n, 260))
    // (how an answer is marked is not the coach's business)
    .filter((n) => n.length > 15 && !/\b(accept|grade|grading|mark (it|them|as|answers?)|marking|score)\b/i.test(n))
    .slice(0, 5);
  if (!message && !list.length) return null;
  const c = { at: new Date().toISOString(), day: dayKey(Date.now()), message, notes: list, model: ai.getConfig().modelId || "" };
  db.setSetting(KEY, JSON.stringify(c));
  return c;
}

/** Is there enough that the coach has not seen yet? */
function isTime() {
  const c = load();
  if (c && c.day === dayKey(Date.now())) return false;
  const n = db.handle().prepare(`SELECT COUNT(*) AS n, SUM(correct = 0) AS wrong FROM word_events WHERE voided = 0 AND COALESCE(source, '') <> 'chat' AND created_at > ?`).get(c && c.at ? c.at : "0");
  return n.n >= (c && c.at ? NEW_ANSWERS : FIRST_ANSWERS) && (n.wrong || 0) >= NEW_MISTAKES;
}

let running = false;
let failed = { of: null, at: 0 };
/** After something was finished: a new look, when it is time for one. Returns it, or null. */
async function maybe() {
  const d = db.handle();
  if (running || !ai.isConfigured() || (failed.of === d && Date.now() - failed.at < TRY_AGAIN_MS) || !isTime()) return null;
  running = true;
  try {
    const c = await look();
    if (!c) failed = { of: d, at: Date.now() };
    return c;
  } catch (e) {
    failed = { of: d, at: Date.now() };
    require("./logger").info("learner", `The coach will look at your answers later: ${e.message}`);
    return null;
  } finally {
    running = false;
  }
}

module.exports = { current, notes, maybe, isTime, _internal: { request, notInData, look } };
