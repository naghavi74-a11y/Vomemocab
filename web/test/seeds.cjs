// Invented learning data for the tests of the phone app: a day with every kind
// of question, an exam, mistakes to fix, the monthly check. Each one is a
// backup file that the app can open.
const Module = require("module");
const fs = require("fs");
const os = require("os");
const path = require("path");

// The app's own code makes the data, without Electron.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phone-"));
const noop = () => {};
const load = Module._load;
Module._load = function (id, ...r) {
  if (id === "electron") return { app: { getPath: () => tmp, getVersion: () => "t", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
  try {
    return load.call(this, id, ...r);
  } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {};
    throw e;
  }
};
const SRC = path.resolve(__dirname, "../../src/main");
const db = require(SRC + "/db.js");
db.init();
const today = require(SRC + "/today.js");
const T = today._internal;
const backup = require(SRC + "/backup.js");
const W = [
  ["alleviate", "verb", "to make pain or a problem less severe, without removing its cause completely", "The new bridge should alleviate the heavy traffic in the city centre during the morning rush hour.", "alleviate the pressure on sb/sth"],
  ["prudent", "adjective", "careful and sensible, especially when you make decisions about money or the future", "It would be prudent to save some money before you give up your job.", "a prudent decision"],
  ["verdict", "noun", "an official decision made in a court of law after all the facts have been heard", "The jury took nine hours to reach a verdict.", "reach a verdict"],
  ["stubborn", "adjective", "determined not to change your opinion or behaviour even when others think you should", "He was too stubborn to admit that he had made a mistake.", "a stubborn refusal"],
  ["deprive", "verb", "to prevent somebody from having something that they need or want", "Nobody should be deprived of clean water.", "deprive sb of sth"],
  ["sufficient", "adjective", "enough for a particular purpose", "We have sufficient food for the weekend.", "sufficient evidence"],
  ["reluctant", "adjective", "hesitating before you do something because you do not want to do it", "She was reluctant to talk about her work.", "reluctant to do sth"],
];
const s = db.createSession("Test words"); db.addWords(s.id, W.map((w) => w[0]));
db.saveSheet(s.id, JSON.stringify(W.map((w) => ({ word: w[0], partsOfSpeech: [w[1]], mainMeanings: [{ partOfSpeech: w[1], meaning: w[2], example: w[3] }], collocations: [], prepositions: [{ correctForm: w[4], example: "" }], criticalNotes: [] }))), "t", "t");
for (const w of db.getAllWords()) db.updateWord(w.id, { register: "academic", freq_band: 2, context: w.word === "alleviate" ? "Drinking enough water can alleviate the symptoms of tiredness on a long shift offshore." : null, source_note: w.word === "alleviate" ? "BBC News" : null });
const all = db.getAllWords(); const word = (n) => all.find((w) => w.word === n); const info = (n) => T.infoFor(word(n), {});
const pool = all.map((w) => { const i = T.infoFor(w, {}); return { id: w.id, w, word: w.word, meaning: i.meaning, pos: i.pos, info: i }; });
const mk = (type, n, o = {}) => T.makeItem(type, word(n), info(n), pool, o);
const send = (n) => ({ ...mk("recall_free", n), type: "send", kind: "x", verb: "send", situation: "Your neighbour asks you to look after her cat for two weeks while she is on holiday. You don't really want to do it.", options: ["I'm a bit reluctant to say yes, because I'm often away at weekends.", "I'm a bit reluctant of saying yes, because I'm often away at weekends.", "I have a reluctant feeling of your cat, because I'm often away at weekends."], correctOption: "I'm a bit reluctant to say yes, because I'm often away at weekends.", why: "\"Reluctant\" is followed by \"to\" and a verb: reluctant to say, reluctant to go." });
const items = {
  intro: mk("intro", "alleviate"),
  choose_meaning: mk("choose_meaning", "prudent"),
  choose_word: mk("choose_word", "stubborn"),
  recall_cued: mk("recall_cued", "alleviate", { level: 1 }),
  recall_free: mk("recall_free", "verdict"),
  dictation: mk("dictation", "sufficient"),
  listen_meaning: mk("listen_meaning", "deprive"),
  listen_gap: mk("listen_gap", "reluctant"),
  send: send("reluctant"),
  spot: { ...mk("recall_free", "sufficient"), type: "spot", situation: "You write to your landlord about the heating in your flat.", text: "Dear Mr Hill, the heating in the living room does not work since Monday. A small heater is not sufficient for such a large room, and I would be happy if you could do a repairman this week.", correctOption: "do", better: "send", why: "You send a repairman to somebody. \"Do\" is not used with people." },
  own: { id: "x", type: "own", wordId: null, word: "", retry: false, topic: "the_specific", title: "The", fix: "the maintenance of the engine", options: ["My brother is responsible for the maintenance of the engine on this ship, and he often tells me how loud and hot it is down there.", "My brother is responsible for maintenance of the engine on this ship, and he often tells me how loud and hot it is down there."], correctOption: "My brother is responsible for the maintenance of the engine on this ship, and he often tells me how loud and hot it is down there.", rule: "Use “the” when it is clear which one you mean, for example because an “of” phrase follows: the maintenance of a motor." },
  // a word that keeps slipping, shown again with its memory hook
  hard: { ...mk("intro", "deprive"), again: true, hook: "Think of a private room: if somebody takes your privacy away, you are deprived of it." },
  copy: mk("copy", "stubborn"),
  write_text: { ...mk("recall_free", "prudent"), wordId: null, type: "write_text", words: ["prudent", "sufficient", "alleviate"].map((n) => ({ id: word(n).id, word: n, meaning: info(n).meaning, pos: info(n).pos })), need: 2, situation: "Write a message to a friend who wants to buy an expensive car." },
};
const exam = [
  { section: "definitions", type: "mcq", prompt: "What does \"prudent\" mean?", options: ["careful and sensible, especially when you make decisions about money or the future", "determined not to change your opinion even when others think you should", "enough for a particular purpose", "hesitating before you do something because you do not want to do it"], answer: "x", word: "prudent" },
  { section: "definitions", type: "mcq", prompt: "Which word means: to make pain or a problem less severe, without removing its cause completely?", options: ["alleviate", "deprive", "verdict", "stubborn"], answer: "alleviate", word: "alleviate" },
  { section: "mcq", type: "mcq", prompt: "Many children in the region are ______ clean water, so the government has promised to build new wells before the summer.", options: ["deprived of", "deprived from", "depriving of", "deprived with"], answer: "deprived of", word: "deprive" },
  { section: "error_correction", type: "error", prompt: "The jury took nine hours to do a verdict, although most of the evidence was clear from the first day.", answer: "x", word: "verdict" },
  { section: "writing", type: "writing", prompt: "a difficult neighbour", words: ["stubborn", "reluctant", "sufficient"], answer: "" },
];
const fixS = (type, fb, own) => ({ id: "a1", v: 2, startedAt: new Date().toISOString(), topics: [{ id: 1, title: "Articles (a, an, the)" }], items: [{ id: "f1", topicId: 1, type, instruction: type === "choice" ? "Choose the right option." : "This sentence has one mistake. Write it correctly.", sentence: type === "choice" ? "She has worked as ______ engineer for more than ten years, mostly on large bridges." : "He bought new car last week because the old one was always at the garage.", options: ["an", "a", "the", "no article"], answer: type === "choice" ? "an" : "He bought a new car last week because the old one was always at the garage.", wrong: "new car", right: "a new car", head: "", tail: "", explanation: "Use \"a\" or \"an\" before a job, and before a thing that you mention for the first time.", ownSentence: own, attempts: [] }, ...[2, 3, 4].map((n) => ({ id: "f" + n, topicId: 1, type: "choice", instruction: "Choose the right option.", sentence: "x ______ y", options: ["a", "b"], answer: "a", explanation: "z", attempts: [] }))], queue: ["f1", "f2", "f3", "f4"], pos: 0, answeredPos: -1, lastFeedback: null, finished: false, model: "" });

const stamp = () => new Date().toISOString();
function clean() {
  db.setSetting("today_session_v2", "");
  db.setSetting("fix_exam_session_v1", "null");
  db.setSetting("retention_current", "");
  for (const e of db.getExams()) db.deleteExams([e.id]);
}
function daySeed(kinds) {
  clean();
  const list = kinds.map((t, i) => ({ ...items[t], id: "q" + i, part: 1 }));
  db.setSetting("today_session_v2", JSON.stringify({ v: 2, id: 1, kind: "daily", day: new Date().toLocaleDateString("sv"), startedAt: stamp(), touchedAt: Date.now(), pos: 0, items: list, parts: [{ key: "choose", cards: 0, planned: 0, done: true }, { key: "type", cards: 0, planned: list.length }, { key: "listen", cards: 0, planned: 0 }, { key: "use", cards: 0, planned: 0 }], paused: false, lastPart: null, tick: Date.now(), secs: 0, stats: { answered: 0, firstTryRight: 0, retries: 0, fixed: 0, newWords: 0 }, finished: false, depthStart: {} }));
  T.resetSession();
  return backup.make();
}
function seed(what) {
  clean();
  if (what === "exam") db.createExamDraft({ mode: "smart", wordIds: all.map((w) => w.id), questions: exam, config: { timeLimitEnabled: true, timeLimitMinutes: 15 } });
  if (what === "fixchoice") db.setSetting("fix_exam_session_v1", JSON.stringify(fixS("choice")));
  if (what === "fixcorrect") db.setSetting("fix_exam_session_v1", JSON.stringify(fixS("correct", 0, true)));
  if (what === "check") db.setSetting("retention_current", JSON.stringify({ startedAt: stamp(), fromMastered: 0, items: ["alleviate", "prudent", "verdict"].map((n) => mk("recall_free", n)) }));
  return backup.make();
}
const KINDS = ["intro", "choose_meaning", "choose_word", "listen_meaning", "send", "spot", "recall_cued", "recall_free", "dictation", "listen_gap", "copy", "write_text", "own"];
const seeds = { day: daySeed([...KINDS, "hard"]), exam: seed("exam"), fixchoice: seed("fixchoice"), fixcorrect: seed("fixcorrect"), check: seed("check") };

module.exports = { seeds, KINDS, exam };
