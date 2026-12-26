// v42: "Something is wrong with this question."
//
// What the learner reports goes to the app's maker, who reads it in the owner's
// panel. It waits here while there is no connection or nobody is logged in.
// Sent: the question, the answer given, the word with its meaning, the reason
// and the learner's note. Nothing else about the learner's words.
const cfg = require("./cloudConfig");
const account = require("./account");
const db = require("./db");
const lang = require("./lang");
const logger = require("./logger");
const version = require("./version");

const KEY = "reports_waiting";
const KEEP = 50;
let sending = null;

function load() {
  try {
    const l = JSON.parse(db.getSetting(KEY) || "[]");
    return Array.isArray(l) ? l : [];
  } catch (e) {
    return [];
  }
}
const save = (l) => db.setSetting(KEY, JSON.stringify(l.slice(-KEEP)));
const cut = (v, n) => (v == null || v === "" ? undefined : String(v).slice(0, n));

/** place: today, exam, mistakes, week or check. about: see today.report(). */
async function add({ place, reason, note, about, model }) {
  const q = Object.fromEntries(
    Object.entries((about && about.question) || {})
      .map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 8).map((x) => String(x).slice(0, 400)) : cut(v, 1500)])
      .filter(([, v]) => v !== undefined && (!Array.isArray(v) || v.length))
  );
  save([
    ...load(),
    {
      cid: globalThis.crypto.randomUUID(),
      at: new Date().toISOString(),
      place,
      type: cut(about.type, 40),
      reason: cut(reason, 40) || "other",
      note: cut(note, 1000),
      word: cut(about.word, 200),
      meaning: cut(about.meaning, 1000),
      question: q,
      answer: cut(about.answer, 3000),
      result: cut(about.result, 3000),
      lang: lang.active(),
      model: cut(model, 100),
      version,
      platform: require("./logShare").platform(),
    },
  ]);
  logger.info("report", `A question was reported (${place}, ${about.type || "question"}: ${reason}).`);
  await send();
  return { sent: !load().length };
}

/** Send what waits. Never throws. */
function send() {
  if (sending) return sending;
  const list = load();
  if (!list.length || !account.isSignedIn()) return Promise.resolve();
  sending = (async () => {
    try {
      const token = await account.accessToken();
      const r = await fetch(`${cfg.url}/functions/v1/ai/report`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey, "content-type": "application/json" },
        body: JSON.stringify({ reports: list }),
        signal: AbortSignal.timeout(15000),
      });
      // 400 and 413: these can never be sent; anything else is tried again.
      if (r.ok || r.status === 400 || r.status === 413) {
        const gone = new Set(list.map((x) => x.cid));
        save(load().filter((x) => !gone.has(x.cid)));
      }
    } catch (e) {
      /* no connection: they wait */
    } finally {
      sending = null;
    }
  })();
  return sending;
}

function start() {
  setTimeout(send, 5000);
  setInterval(send, 60000);
}

module.exports = { add, send, start };
