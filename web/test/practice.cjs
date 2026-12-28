// Checks the rules of the daily practice (src/main/today.js, todayPlan.js,
// practiceBank.js) with the app's real code, an empty database, a clock that can
// be moved and a stand-in for the AI:
//   node test/practice.cjs          (Node 22.13 or newer)
//   node test/practice.cjs 150      150 days instead of 45: words get mastered
// 1. A learner practises for some weeks: the numbers of questions stay fixed,
//    repeats come after them, no word twice a day, no backlog, no sentence twice
//    in a row, at most 10 new words a day.
// 2. Special situations: no words, one word, stopping, midnight, no AI, no voice…

const Module = require("module");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const SRC = path.join(__dirname, "..", "..", "src", "main");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-test-"));
const noop = () => {};
const electron = { app: { getPath: () => tmp, getVersion: () => "test", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
const load = Module._load;
Module._load = function (id, ...rest) {
  if (id === "electron") return electron;
  try {
    return load.call(this, id, ...rest);
  } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {}; // the AI companies' packages
    throw e;
  }
};

// ---- the clock and chance ----
const RealDate = Date;
let now = new RealDate(2026, 0, 5, 19, 0, 0).getTime();
global.Date = class extends RealDate {
  constructor(...a) {
    if (a.length) super(...a);
    else super(now);
  }
  static now() {
    return now;
  }
};
const add = (ms) => (now += ms);
const nextDay = () => {
  const d = new RealDate(now);
  d.setDate(d.getDate() + 1);
  d.setHours(19, 0, 0, 0);
  now = d.getTime();
};
let seed = 7;
Math.random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

const db = require(path.join(SRC, "db.js"));
db.init();
const ai = require(path.join(SRC, "aiService.js"));
const today = require(path.join(SRC, "today.js"));
const T = today._internal;

// ---- the stand-in for the AI ----
let aiOn = true;
let aiFails = false;
let calls = 0;
const aims = []; // what the AI was asked about repeated questions
ai.isConfigured = () => aiOn;
ai.callJson = async ({ schema, user }) => {
  if (aiFails) throw Object.assign(new Error(aiFails), { offline: aiFails === "offline" });
  calls++;
  const p = schema.properties;
  if (p.items && p.items.items.properties.tip) {
    aims.push(user);
    return { items: user.split("\n\n").map((x) => ({ n: parseInt(x, 10), part: "?", tip: "Think of the sound in the middle." })) };
  }
  if (p.items) {
    const words = [...user.matchAll(/^WORD: (.+?) \(/gm)].map((m) => m[1]);
    return {
      items: words.map((w) => ({
        word: w,
        sentences: ["storm", "harbour", "kitchen", "museum"].map((t) => `Near the ${t} we saw [${w}] again and nobody was surprised.`),
        send: [{ kind: "formal", situation: `You write a report about ${w}.`, verb: "write", right: `Please ${w} the plan today.`, wrong: ["Please kick off the plan today.", "Please get going the plan today."], why: "Because." }],
        spot: { situation: "To a friend", message: `Hey, shall we ${w} the pizza tonight or tomorrow?`, wrongWord: w, better: "start", why: "Too stiff." },
      })),
    };
  }
  if (p.answers)
    return {
      answers: user.split("\n").map((line) => {
        const [id, , ...rest] = line.split(" | ");
        const word = db.getWordById(Number(id.slice(1).split("_")[0])).word;
        // one sentence of each word is found unclear and must be thrown away
        return { id, answer: id[0] === "s" ? "ABC"[rest.slice(1).findIndex((o) => o.includes(word))] : word, clear: !/^g\d+_3$/.test(id) };
      }),
    };
  if (p.comment) return { words: [], comment: "", otherIssues: [], corrected: "" };
  return { synonym: false, note: "" };
};

const NOUNS = ["stone", "river", "cloud", "metal", "garden", "window", "bridge"];
const ADJ = ["quick", "slow", "bright", "heavy", "silent"];
const WORDS = Array.from({ length: 130 }, (_, i) => "bcdfglmnprstv"[i % 13] + "aeiou"[Math.floor(i / 13) % 5] + ["lpado", "rnive", "mbrou", "stell", "ckorm"][i % 5] + "aeiouy"[Math.floor(i / 5) % 6] + "nt");
function addWords(list, name) {
  const s = db.createSession(name);
  db.addWords(s.id, list);
  const sheet = list.map((w, k) => ({
    word: w,
    partsOfSpeech: [["verb", "noun"][k % 2]],
    mainMeanings: [{ partOfSpeech: ["verb", "noun"][k % 2], meaning: `${NOUNS[k % 7]} ${ADJ[k % 5]} ${w}like`, example: `They ${w} it today.` }],
    collocations: [1, 2, 3].map((n) => ({ phrase: "p", example: `Case ${n}: ${w} again.`, avoid: "" })),
    prepositions: [],
    criticalNotes: [],
    connections: [],
    similarWords: [],
  }));
  db.saveSheet(s.id, JSON.stringify(sheet), "test", "test");
}

const stored = (key) => JSON.parse(db.getSetting(key) || "null");
const daily = () => stored("today_session_v2");
const openOne = () => {
  const e = stored("today_extra_v1");
  return e && !e.finished ? e : daily();
};
const rightAnswer = (it) => (it.type === "intro" ? "" : it.type === "write_text" ? `Today I had ${it.words.map((w) => w.word).join(" and ")} at work. It was a long day for everyone.` : it.correctOption || it.answer);
async function step(wrong) {
  const s = openOne();
  const it = s.items[s.pos];
  const r = await today.answer({ itemId: it.id, answer: wrong != null ? wrong : rightAnswer(it) });
  assert(!r.error, r.error);
  add(20000);
  return { it, result: r.result, session: today.next().session };
}
async function toTheEndOfThePart(onItem) {
  let s;
  do {
    const cur = openOne();
    const it = cur.items[cur.pos];
    s = (await step(onItem ? onItem(it) : null)).session;
  } while (!s.paused && !s.finished);
  return s;
}
const ok = (m) => console.log("PASS", m);

async function weeks(days) {
  const lastSentence = {};
  const opening = {};
  for (let day = 1; day <= days; day++) {
    await today.prepare();
    const { parts } = today.summary();
    const shown = parts.map((p) => p.questions + (p.text ? 1 : 0));
    assert(today.start().session);
    const planned = daily().parts.map((p) => p.planned);
    assert.deepEqual(planned, shown, `day ${day}: the numbers on the Today screen`);
    // with new words every part is full; without, the day may be shorter
    // (up to two places move from the strongest part to the weakest)
    if (day > 14 && daily().items.some((x) => x.type === "intro")) {
      const moved = planned.map((n, i) => n - [8, 8, 6, 4][i]);
      assert.equal(moved.reduce((x, y) => x + y, 0), 0, `day ${day}: 26 questions, not ${planned}`);
      assert(Math.max(...moved) <= 2 && moved.filter(Boolean).length <= 2, `day ${day}: fixed numbers, not ${planned}`);
    }
    const asked = {};
    const isNew = new Set(daily().items.filter((x) => x.type === "intro").map((x) => x.wordId));
    for (let s = { paused: true }; !s.finished; ) {
      s = await toTheEndOfThePart((it) => {
        const text = it.transcript || it.filled;
        if (text) {
          assert.notEqual(text, lastSentence[it.wordId], `day ${day}: the same sentence twice in a row`);
          lastSentence[it.wordId] = text;
        }
        if (it.retry || it.type === "intro" || it.type === "write_text") return null;
        if (!Object.keys(asked).length) opening[it.wordId] = (opening[it.wordId] || 0) + 1;
        asked[it.wordId] = (asked[it.wordId] || 0) + 1;
        assert(asked[it.wordId] <= (isNew.has(it.wordId) ? 3 : 1), `day ${day}: ${it.word} asked twice`);
        if (Math.random() > 0.12) return null;
        return it.options ? it.options.find((o) => o !== it.correctOption) : "__idk__";
      });
      if (s.paused) today.start();
    }
    const s = daily();
    assert.deepEqual(s.parts.map((p) => p.planned), planned, `day ${day}: repeats changed the fixed numbers`);
    for (let p = 0; p < 4; p++) {
      const list = s.items.filter((x) => x.part === p);
      const firstRepeat = list.findIndex((x) => x.retry);
      assert(firstRepeat < 0 || list.slice(firstRepeat).every((x) => x.retry), `day ${day}: a repeat before a planned question`);
    }
    nextDay();
  }
  const late = db.getAllWords().filter((w) => w.next_review_date && now - new Date(w.next_review_date).getTime() > 3 * 86400000).length;
  assert(late <= 3, `${late} words are overdue`);
  assert(Math.max(...Object.values(opening)) <= days / 5, "one word opens the practice too often");
  const states = db.getAllWords().map((w) => w.state);
  if (days >= 120) assert(states.filter((x) => x === "mastered").length > states.length / 3, "older words are asked too early to be mastered");
  const b = require(path.join(SRC, "practiceBank.js")).get(db.getAllWords().find((w) => w.practice_json));
  assert.equal(b.gaps.length, 3, "an unclear sentence was kept");
  assert(b.send.length && b.spot.length);
  ok(`${days} days: fixed numbers, repeats after them, varied sentences, no backlog (${Math.round(calls / days)} AI requests a day)`);
}

/** After a break, or with words that were only met in exams, many words are due at once. */
function manyDue() {
  const plan = require(path.join(SRC, "todayPlan.js"));
  const ago = (days) => new Date(now - days * 86400000).toISOString();
  const word = (id, typed, due) => ({
    w: { id, word: `w${id}`, step: typed ? 4 : 1, state: "learning", plan_last: ago(9), plan_stability: 5 + (id % 7), next_review_date: due ? ago(1 + (id % 5)) : ago(-3) },
    rows: [{ skill: "meaning", stability: 5, last_review: ago(9) }, ...(typed ? ["recall", "listening", "use"] : []).map((skill) => ({ skill, stability: 6, last_review: ago(9) }))],
    info: {}, value: 0, needs: {}, lastType: "", hasSend: true,
  });
  const day = (list, more = {}) => {
    const p = plan.daily({ now, day: "d", known: list, fresh: Array.from({ length: 9 }, (_, i) => ({ w: { id: 900 + i, word: `n${i}` }, rows: [], info: {}, value: 0 })), similar: new Map(), recent: new Set(), answeredToday: new Set(), introducedToday: 0, withText: true, voice: true, nameOf: String, maxNew: 5, ...more });
    return { p, n: ["choose", "type", "listen", "send", "text"].map((k) => p[k].length) };
  };
  const ids = (from, n) => Array.from({ length: n }, (_, i) => from + i);
  // most of them can only be chosen or typed yet
  const only = ids(1, 60).map((i) => word(i, false, true));
  const typed = ids(100, 20).map((i) => word(i, true, true));
  const later = ids(200, 30).map((i) => word(i, true, false));
  let { p, n } = day([...only, ...typed, ...later]);
  assert.deepEqual(n, [8, 8, 6, 3, 3], `every place is used: ${n}`);
  assert(p.reviews === 28 && !p.older && !p.newWords && p.remainingDue === 52, "a word that isn't due took a place from one that is");
  // …and nothing else: more of them today, and still something to hear and to use
  ({ p, n } = day([...only, ...later], { lean: { from: "choose", to: "use", n: 2 } }));
  assert.deepEqual(n, [10, 10, 4, 1, 3], `the parts follow what is due: ${n}`);
  assert(p.reviews === 20 && p.older === 8 && !p.newWords);
  // new words only as long as the due ones have their places
  ({ p } = day(only.slice(0, 13)));
  assert(p.reviews === 13 && p.newWords === 3, `13 due words and ${p.newWords} new ones`);
  ({ p } = day(only.slice(0, 5)));
  assert(p.reviews === 5 && p.newWords === 5);
  ok("many words are due: they get all the places, and the parts follow what they need");
}

(async () => {
  T.setAudioAvailable(true);
  manyDue();
  // ---- special situations ----
  assert.equal(today.summary().state, "empty");
  assert(today.start().empty);
  assert.equal(today.reminderDue(), null);
  ok("no words: says so, no reminder");

  addWords(WORDS.slice(0, 1), "A");
  assert.match(today.reminderDue(), /^Part 1 is ready: 1 question, about 1 minute$/);
  today.start();
  await toTheEndOfThePart();
  today.start();
  let s = await toTheEndOfThePart();
  assert.equal(s.practice.streak, 1);
  today.start();
  await toTheEndOfThePart();
  today.start();
  s = await toTheEndOfThePart();
  assert(s.finished && s.full);
  assert(today.start().empty);
  ok("one word: two parts keep the streak, four make a full day, then nothing useful is left");

  addWords(WORDS.slice(1), "B");
  for (let k = 0; k < 8; k++) {
    const r = today.start();
    if (r.empty) break;
    assert.equal(r.session.kind, "extra");
    await toTheEndOfThePart();
  }
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  assert.equal(db.countWordsFirstSeenSince(day.toISOString()), 10);
  assert.equal(stored("today_history").length, 1);
  ok("extra rounds: at most 10 new words a day");

  // a missed question: until right, more help and another sentence each time
  nextDay();
  today.start();
  await toTheEndOfThePart();
  today.start();
  const first = daily().items[daily().pos];
  let misses = 0;
  const trail = [];
  await toTheEndOfThePart((it) => {
    if (it.wordId !== first.wordId) return null;
    trail.push(it);
    return misses++ < 4 ? "__idk__" : null;
  });
  assert.equal(trail.length, 5);
  const levels = trail.map((it) => (it.type === "copy" ? 3 : it.level));
  assert(levels.every((l, i) => !i || l > levels[i - 1] || l === 3), `help does not grow: ${levels}`);
  const sentences = trail.map((it) => it.filled).filter(Boolean);
  assert.equal(new Set(sentences).size, sentences.length);
  assert.equal(db.getWordEventsChrono(first.wordId).filter((e) => e.created_at >= new Date(now - 3600000).toISOString() && e.question_type.startsWith("today:recall")).length, 1);
  ok("a missed question returns until it is right, with more help; only the first answer counts");

  // v47: the repeated question aims at the mistake
  nextDay();
  today.start();
  const chosen = daily().items.filter((x) => x.part === 0 && x.options && !x.retry);
  const took = {};
  await toTheEndOfThePart((it) => {
    if (it.retry || !chosen.slice(0, 4).some((x) => x.id === it.id)) return null;
    return (took[it.wordId] = { type: it.type, option: it.options.find((o) => o !== it.correctOption) }).option;
  });
  const byWord = new Map(db.getAllWords().map((w) => [String(w.word), w]));
  const meaningOf = (w) => T.infoFor(w, {}).meaning;
  const wordOf = (m) => db.getAllWords().find((w) => meaningOf(w) === m);
  let contrasts = 0;
  for (const it of daily().items.filter((x) => x.part === 0 && x.retry && took[x.wordId])) {
    const t = took[it.wordId];
    if (!["choose_meaning", "choose_word"].includes(t.type)) continue;
    const mixedUp = t.type === "choose_meaning" ? wordOf(t.option).word : meaningOf(byWord.get(t.option));
    assert(it.options.includes(mixedUp), `${t.type}: the option taken for the right one is asked again`);
    contrasts++;
  }
  assert(contrasts, "no wrong choice was tested");
  today.start();
  aims.length = 0;
  let typo = null;
  let tries = 0;
  const seen = [];
  const mistype = (it) => {
    if (typo ? it.wordId === typo.wordId : !it.retry && it.answer && it.type !== "write_text") {
      seen.push(it);
      if (!typo) {
        typo = it;
        return it.answer.slice(0, 3) + "z" + it.answer.slice(4); // the fourth letter is wrong
      }
      if (tries++ === 0) return "__idk__";
    }
    return null;
  };
  await toTheEndOfThePart(mistype);
  const [, again, third] = seen;
  assert(again.cue && again.cue.kind === "part", "the wrong part is known");
  const at3 = again.cue.shape[0];
  assert(at3[3] === "_" && at3[0] === again.answer[0] && !at3.endsWith("_"), `the fourth letter is asked, not the end: ${at3}`);
  assert(third.type === "copy" || third.cue.shape[0].split("_").length <= at3.split("_").length, "more help the second time");
  assert.equal(aims.length, 1, "one request to the AI for all repeated questions of a part");
  assert(aims[0].includes(`The learner wrote: ${typo.answer.slice(0, 3)}z`));
  assert.equal(today._internal.publicItem({ ...again, answered: false }).tip, "Think of the sound in the middle.");
  ok("a repeated question asks for what went wrong: the letters, or the word it was mixed up with");

  // can't listen now
  today.start();
  const n = daily().parts[2].planned;
  assert(/^recall/.test(today.skipListening().session.item.type));
  await toTheEndOfThePart();
  assert.equal(daily().parts[2].planned, n);
  ok("can't listen now: the same number of typed questions");

  // the AI can't be reached
  today.start();
  while (daily().items[daily().pos].type !== "write_text") await step();
  aiFails = "offline";
  const saved = await step();
  assert.equal(saved.result.status, "saved");
  assert(saved.session.full);
  assert.equal(today.texts()[0].waiting, true);
  assert(today.texts()[0].text, "the learner's own text can be read while it waits");
  assert.equal((await today.markWaitingTexts()).offline, true, "still no connection");
  aiFails = "HTTP 429"; // connected, but the AI says no: a pause before the next try
  assert.equal((await today.markWaitingTexts()).error, "HTTP 429");
  assert.deepEqual(await today.markWaitingTexts(), { marked: 0 });
  assert.equal((await today.markWaitingTexts({ now: true })).error, "HTTP 429", "asked for by hand: no pause");
  add(21 * 60000);
  aiFails = false;
  assert.equal((await today.markWaitingTexts()).marked, 1, "marked as soon as the AI answers again");
  assert.equal(today.summary().texts.ready, 1);
  assert.equal(today.texts()[0].isNew, true);
  assert(today.texts()[0].result.words.length, "the answer can be read again");
  assert.equal(today.summary().texts.ready, 0);
  ok("the AI can't be reached: the text is kept, the part counts, it is marked when the connection is back and stays readable");

  // a new day after a pause; a part begun late can still be finished in the morning
  today.start();
  await toTheEndOfThePart();
  add(6 * 3600000);
  assert.equal(today.summary().state, "new");
  nextDay();
  today.start();
  await step();
  add(12 * 3600000);
  assert.equal(today.summary().state, "open");
  s = await toTheEndOfThePart();
  assert(s.finished && !s.full);
  assert.equal(today.summary().state, "new");
  ok("a new day starts at the right moment");

  // words taken out of the plan
  nextDay();
  today.start();
  const gone = daily().items.slice(daily().pos).filter((x) => x.wordId).slice(0, 3).map((x) => x.wordId);
  today.dropWords(gone);
  assert(!daily().items.some((x) => gone.includes(x.wordId)));
  assert(today.summary().session.item);
  ok("removed words leave the open practice");

  // no AI, no voice
  nextDay();
  aiOn = false;
  T.setAudioAvailable(false);
  assert(!today.summary().parts.some((p) => p.text));
  today.start();
  assert(!daily().items.some((x) => /^(listen|dictation|write)/.test(x.type)));
  for (s = {}; !s.finished; ) {
    s = await toTheEndOfThePart();
    if (s.paused) today.start();
  }
  ok("without AI and voice the day still works");

  aiOn = true;
  T.setAudioAvailable(true);
  nextDay();
  await weeks(Number(process.argv[2]) || 45);

  // answered on a device that still has the version before v37: the answer
  // arrives with the sync, but that version knows nothing about the schedule
  {
    const memory = require(path.join(SRC, "memory.js"));
    nextDay();
    const w = db.getAllWords().filter((x) => x.plan_due && x.plan_last).sort((a, b) => String(a.plan_due).localeCompare(String(b.plan_due)))[0];
    const at = new Date().toISOString();
    db.addWordEvent({ wordId: w.id, examId: null, questionType: "today:recall_free", difficulty: "production", prompt: "", userAnswer: w.word, correct: true, correctAnswer: w.word, explanation: "", skill: "recall", rating: 3, confidence: "sure" });
    db.updateWord(w.id, { last_reviewed: at });
    memory.refreshStatuses(true);
    const n = db.getWordById(w.id);
    assert(n.plan_last > w.plan_last && n.plan_due > w.plan_due, "the schedule follows the answer");
    ok("answers from a device with an older version count");
  }
  console.log("\nThe rules of the daily practice hold.");
})().catch((e) => {
  console.error("FAIL", e);
  process.exit(1);
});
