// Every question uses the meaning the learner studies, and a question that is
// reported as wrong counts for nothing and is not asked again.
//   node test/meaning.cjs          (Node 22.13 or newer)
// With the app's real code, an empty database and a stand-in for the AI.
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
    if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {};
    throw e;
  }
};
const db = require(path.join(SRC, "db.js"));
db.init();
const ai = require(path.join(SRC, "aiService.js"));
const today = require(path.join(SRC, "today.js"));
const senses = require(path.join(SRC, "senses.js"));
const exam = require(path.join(SRC, "examEngine.js"));
const T = today._internal;

const HOLE = /wall|hole|wood|dentist|metal/i;
let aiOn = false;
const seen = [];
ai.isConfigured = () => aiOn;
ai.callJson = async ({ schema, user }) => {
  seen.push(user);
  const p = schema.properties;
  if (p.items && p.items.items.properties.same)
    return {
      items: user.split(/\n\n(?=WORD )/).map((b, i) => {
        const l = [...b.split("Sentences:\n")[1].matchAll(/^ {2}(\d+)\. (.+)$/gm)];
        return { word: i + 1, meaning: /drill/.test(b) ? 2 : 1, same: l.filter((x) => !HOLE.test(x[2])).map((x) => Number(x[1])), other: l.filter((x) => HOLE.test(x[2])).map((x) => Number(x[1])) };
      }),
    };
  if (p.answers) return { answers: [...user.matchAll(/^\[(\d+)\] WORD[^\n]*\n(.+)$/gm)].map((m) => ({ id: m[1], answer: HOLE.test(m[2]) ? "no" : "yes", better: "" })) };
  return { items: [], answers: [] };
};

const s = db.createSession("Test");
const others = ["alleviate", "prudent", "verdict", "stubborn", "deprive", "dwell"];
db.addWords(s.id, ["drill", ...others]);
db.saveSheet(
  s.id,
  JSON.stringify([
    {
      word: "drill",
      partsOfSpeech: ["verb", "noun"],
      mainMeanings: [
        { partOfSpeech: "verb", meaning: "to make a hole in something hard", example: "She drilled into the wood." },
        { partOfSpeech: "noun", meaning: "an exercise that trains people by repeating it", example: "The pupils left quickly during the fire drill." },
      ],
      collocations: [{ phrase: "drill a hole", example: "He drilled a hole in the wall." }, { phrase: "a fire drill", example: "We had a fire drill at school today." }],
      prepositions: [{ correctForm: "drill into sth", example: "They drilled into the metal." }],
      criticalNotes: [],
    },
    ...others.map((w) => ({ word: w, partsOfSpeech: ["verb"], mainMeanings: [{ partOfSpeech: "verb", meaning: `a meaning of ${w} alone`, example: `Yesterday they talked about ${w} at the office.` }], collocations: [], prepositions: [], criticalNotes: [] })),
  ]),
  "test",
  "test"
);
const word = () => db.getAllWords().find((w) => w.word === "drill");
db.updateWord(word().id, { note: "a training activity" });
db.updateWord(word().id, { practice_json: JSON.stringify({ gaps: [{ s: "The soldiers repeat this drill every morning.", f: "drill" }, { s: "The dentist will drill the tooth tomorrow.", f: "drill" }], send: [], spot: [], tries: 1 }) });

const info = () => T.infoFor(word(), {});
const asked = () => T.sentencesOf(word(), info()).map((x) => x.s);
const say = (m) => console.log("PASS", m);

(async () => {
  // before the AI has compared anything: only what is certain
  assert(!asked().some((x) => HOLE.test(x) && !/dentist/.test(x)), asked().join("|"));
  assert(!HOLE.test(info().example + info().collocation + info().preposition), "the card");
  say("without the AI no example of another meaning is used");

  // a practice that was set by an older version still holds the wrong sentence
  aiOn = true;
  const start = today.start();
  assert(start.session && start.session.item, "a practice starts");
  const key = "today_session_v2";
  const all = db.handle().prepare("SELECT key, value FROM settings").all().find((r) => /"items":\[/.test(r.value) && /"parts"/.test(r.value));
  const old = JSON.parse(all.value);
  const it = { id: "old1", type: "listen_gap", part: old.items[old.pos].part, wordId: word().id, word: "drill", meaning: "a training activity", audioText: "He drilled into the wood.", transcript: "He drilled into the wood.", cloze: "He _____ into the wood.", answer: "drilled", accepted: ["drilled"] };
  old.items = [old.items[old.pos], it, ...old.items.filter((x) => x.wordId !== word().id)];
  old.pos = 0;
  db.setSetting(all.key, JSON.stringify(old));
  T.resetSession();
  await today.prepare();
  const now = JSON.parse(db.getSetting(all.key)).items.find((x) => x.id === "old1");
  assert(now && !HOLE.test(`${now.transcript} ${now.cloze} ${now.audioText}`), JSON.stringify(now));
  say("a question set earlier with another meaning gets a right sentence");

  const list = asked();
  assert(list.length >= 3 && !list.some((x) => HOLE.test(x)), list.join("|"));
  assert.equal(info().collocation, "a fire drill");
  assert.equal(info().preposition, "");
  assert.equal(info().pos, "noun");
  for (let i = 0; i < 60; i++) for (const type of ["listen_gap", "recall_cued", "recall_free", "listen_meaning", "intro"]) assert(!HOLE.test(JSON.stringify(T.makeItem(type, word(), info(), [])).replace(/to make a hole[^"]*/g, "")), type);
  say("after the check all right sentences are used, and none with another meaning");
  const n = seen.length;
  assert.equal((await senses.check(T.infoFor)).checked, 0);
  assert.equal(seen.length, n);
  say("every sentence is compared only once");

  // the exam
  const label = seen.filter((x) => /Slot 1/.test(x));
  assert.equal(label.length, 0);
  assert.equal(exam.meaningOf(db.getAllWords().find((w) => w.word === "dwell")), "a meaning of dwell alone");
  const E = exam._internal;
  const probs = await E.crossCheckMeaning([{ format: "gap", stem: "He _____ a hole.", correct: "drilled" }, { format: "gap", stem: "The school has a fire _____ today.", correct: "drill" }], [{ word: word() }, { word: word() }]);
  assert(probs[0].length === 1 && probs[1].length === 0, JSON.stringify(probs));
  say("an exam question about another meaning is sent back");

  // reporting
  const open = today.start().session;
  const id = open.item.id;
  const wid = JSON.parse(db.getSetting(all.key)).items[0].wordId;
  const before = db.getWordById(wid);
  const cur = JSON.parse(db.getSetting(all.key)).items[0];
  await today.answer({ itemId: id, answer: cur.type === "intro" ? "" : "zzz", confidence: "sure" });
  const r = today.report({ itemId: id, reason: "other_meaning", note: "x" });
  assert(r.about && r.about.word, JSON.stringify(r));
  const after = db.getWordById(wid);
  assert.equal(after.times_tested, before.times_tested);
  assert.equal(after.step, before.step);
  assert(!JSON.parse(db.getSetting(all.key)).items.some((x) => x.retry), "no repeat of it");
  assert.equal(r.session.stats.answered, 0);
  say("a reported answer counts for nothing and does not come back");
  const next = today.next().session;
  const q = JSON.parse(db.getSetting(all.key)).items.find((x) => x.id === next.item.id);
  assert.equal(q.id, "old1");
  const sentence = q.transcript;
  const r2 = today.report({ itemId: q.id, reason: "unnatural" });
  assert.equal(r2.about.question.sentence, sentence);
  assert(!asked().includes(sentence), "blocked");
  assert.notEqual((today.next().session.item || {}).id, "old1");
  say("a question can be reported before it is answered; its sentence is never used again");
  console.log("Questions stay with the meaning studied.");
})().catch((e) => {
  console.error("FAIL", e);
  process.exit(1);
});
