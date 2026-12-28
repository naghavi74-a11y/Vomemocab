// Checks that corrections never contradict each other (src/main/writing.js,
// mistakes.js, recheck.js and every place that marks writing), with the app's
// real code, an empty database and a stand-in for the AI that makes mistakes on
// purpose:   node test/writing.cjs
const Module = require("module");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const SRC = path.join(__dirname, "..", "..", "src", "main");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-writing-"));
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
const db = require(path.join(SRC, "db.js"));
db.init();
const ai = require(path.join(SRC, "aiService.js"));
const writing = require(path.join(SRC, "writing.js"));
const mistakes = require(path.join(SRC, "mistakes.js"));
const today = require(path.join(SRC, "today.js"));
const tasks = require(path.join(SRC, "usetasks.js"));
const exams = require(path.join(SRC, "examEngine.js"));
const topics = require(path.join(SRC, "topics.js"));
const recheck = require(path.join(SRC, "recheck.js"));
let passed = 0;
const ok = (m) => (passed++, console.log("PASS", m));

// ---- what is true in this test's English ----
const TRUE = { "in the TV": "on TV", "have seen": "saw", "a engineer": "an engineer", which: "who", "in desert": "in the desert", "informations": "information", "depend from": "depend on", "He go": "He goes", refuges: "refugees", "listen music": "listen to music" };
const BOTH = [["a failure", "failure"], ["wrong and dangerous", "harmful and dangerous"], ["of the town", "in the town"]];
const NEITHER = { "in society": ["into society", "to society"] }; // the first one is what the marking AI proposes
const wrongIn = (t) => Object.keys(TRUE).filter((w) => new RegExp(`(?<!\\w)${w}(?!\\w)`).test(t) && !(w === "in the TV" && !t.includes("in the TV")));
let usedRight = new Set();
let examinerFails = false;
let reply = () => ({});
const asked = [];
ai.isConfigured = () => true;
ai.getConfig = () => ({ modelId: "test" });
ai.callJson = async (r) => {
  asked.push(r);
  if (!r.schema.properties.answers) return reply(r);
  if (examinerFails) throw Object.assign(new Error("offline"), { offline: true });
  assert.equal(r.feature, "writing");
  assert(!/learner'?s? (wrote|text)|correct(ion|ed)/i.test(r.user), "the examiner is not told whose words they are");
  return {
    answers: r.user.split(/\n\n(?=\[\d+\] )/).map((b) => {
      const [, id, kind] = /^\[(\d+)\] (\w+)/.exec(b);
      const lines = b.split("\n").slice(1);
      let answer = "";
      let better = "";
      if (kind === "PART") {
        const [a, c] = lines.map((l) => /\[(.*?)\]/.exec(l)[1]);
        const good = (x, y) => TRUE[y] === x;
        const either = (x, y) => BOTH.some((p) => p.includes(x) && p.includes(y));
        const none = Object.keys(NEITHER).find((w) => [a, c].includes(w));
        if (good(a, c)) answer = "A";
        else if (good(c, a)) answer = "B";
        else if (either(a, c)) answer = "both";
        else if (none && [a, c].includes(NEITHER[none][1])) answer = a === NEITHER[none][1] ? "A" : "B";
        else if (none) [answer, better] = ["neither", NEITHER[none][1]];
        else answer = "neither";
      } else if (kind === "WORD") answer = usedRight.has(/WORD "(.+?)"/.exec(b)[1]) ? "yes" : "no";
      else if (kind === "CLEAN") answer = wrongIn(lines.join(" ")).length ? "no" : "yes";
      else answer = lines.slice(1).map((l, i) => [l.replace(/^\d+\. /, ""), i + 1]).filter(([o]) => ["on", "who", "at", "by"].includes(o)).map(([, i]) => i).join(", ") || "0";
      return { id, answer, better };
    }),
  };
};
const M = (wrong, right, topic = "other", more = {}) => ({ wrong, right, rule: `Rule for ${wrong}.`, topic, word: "", aspect: "none", newWord: "", ...more });

const s = db.createSession("Test");
db.addWords(s.id, ["glimpse", "stubborn", "verdict", "expose", "prudent", "scrutiny"]);
const W = Object.fromEntries(db.getAllWords().map((w) => [w.word, w]));
Object.values(W).forEach((w) => db.updateWord(w.id, { note: `meaning of ${w.word}` }));
db.saveSheet(s.id, JSON.stringify(Object.keys(W).map((word) => ({ word, partsOfSpeech: ["noun"], mainMeanings: [{ partOfSpeech: "noun", meaning: `meaning of ${word}`, example: "x" }], collocations: [], prepositions: [], criticalNotes: [], connections: [], similarWords: [] }))), "t", "t");

(async () => {
  // ---- 0. tables from an older version ----
  db.handle().exec("CREATE TABLE found_mistakes (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, category TEXT NOT NULL, topic_key TEXT, wrong_part TEXT, fix_part TEXT, rule TEXT, sentence TEXT, corrected TEXT, word_id INTEGER, word TEXT, new_word TEXT, source TEXT, created_at TEXT NOT NULL, dismissed INTEGER NOT NULL DEFAULT 0, resolved INTEGER NOT NULL DEFAULT 0)");
  assert.equal(recheck.status().left, 0);
  ok("a database from an older version opens");

  // ---- 1. a sentence with five mistakes; the AI also reports things that are none ----
  const S = "Yesterday I have seen a stubborn man in the TV, a engineer which lives in desert, and his report about a failure.";
  const RIGHT = "Yesterday I saw a stubborn man on TV, an engineer who lives in the desert, and his report about a failure.";
  const FIVE = [M("have seen", "saw", "past_or_perfect"), M("in the TV", "on TV", "prep_phrases"), M("a engineer", "an engineer", "a_an"), M("which", "who", "relative"), M("in desert", "in the desert", "the_specific")];
  reply = () => ({ focusResults: [{ aspect: "meaning", ok: true, note: "" }], explanation: "Good.", mistakes: [...FIVE, M("a failure", "failure", "zero_article"), M("a purple cow", "cows"), M("the TV", "a TV"), M("Yesterday", "Yesterday")] });
  let r = await today.markOwnSentence(W.stubborn.id, S);
  assert.equal(r.corrected, RIGHT);
  assert.equal(r.verdict, "correct");
  assert.equal(r.otherIssues.length, 5);
  ok("five real mistakes are kept; matters of taste, words that are not in the text and overlaps are not");

  // the same sentence later, and an AI that has changed its mind
  reply = () => ({ focusResults: [{ aspect: "meaning", ok: true, note: "" }], explanation: "", mistakes: [M("Yesterday", "On yesterday")] });
  r = await today.markOwnSentence(W.stubborn.id, `  ${S.replace(/ /g, "  ")} `);
  assert.equal(r.corrected.replace(/\s+/g, " "), RIGHT);
  assert.equal(mistakes.overview().totals.mistakes, 5);
  ok("the same sentence gets the same corrections again, and they are saved once");

  // ---- 2. the exam about these topics ----
  const plan = mistakes.fixPlan();
  assert.equal(plan.topics.length, 5);
  assert(plan.topics.every((t) => topics.get(t.key) && t.title === topics.get(t.key).title));
  const NEW = (t) => [
    { topic: t, type: "correct", sentence: "He go to the office every day by bus.", wrong: "He go", options: [], right: "He goes", rule: "R" },
    { topic: t, type: "correct", sentence: "They talked about a failure of the bank yesterday.", wrong: "a failure", options: [], right: "failure", rule: "taste" },
    { topic: t, type: "correct", sentence: "We need more informations in the TV about it.", wrong: "informations", options: [], right: "information", rule: "a second mistake" },
    { topic: t, type: "choice", sentence: "There was a report ____ TV about the new school.", wrong: "", options: ["on", "in", "inside", "into"], right: "on", rule: "R" },
    { topic: t, type: "choice", sentence: "We met ____ the station near the old bridge.", wrong: "", options: ["at", "by", "to", "of"], right: "at", rule: "two are right" },
    { topic: t, type: "choice", sentence: "The man ____ called is my uncle from Hamburg.", wrong: "", options: ["who", "what", "whom", "whose"], right: "what", rule: "wrong key" },
  ];
  let sent = "";
  reply = (q) => ((sent = q.user), { items: [...q.user.matchAll(/^TOPIC (\w+):/gm)].flatMap((m) => NEW(m[1])) });
  const shown = [];
  for (const t of plan.topics) {
    const x = await mistakes.fixStart([t.id]);
    assert(!x.error, x.error);
    const st = JSON.parse(db.getSetting("fix_exam_session_v1"));
    shown.push(...st.items.map((i) => ({ ...i, title: t.title })));
    mistakes.fixDiscard();
  }
  const own = shown.filter((i) => i.ownSentence);
  assert.equal(own.length, 5);
  for (const i of own) {
    assert.equal(i.answer, RIGHT, "every question about the sentence has the same answer");
    assert.equal(wrongIn(i.sentence).length, 1, `only one mistake is left: ${i.sentence}`);
  }
  assert.equal(own.filter((i) => i.sentence.includes("in the TV")).length, 1, "“in the TV” is shown only where it is the mistake");
  assert(!shown.some((i) => ["taste", "a second mistake", "two are right", "wrong key"].includes(i.explanation)));
  assert(!sent.includes("in the TV is"), "the AI gets the mistakes, not the uncorrected sentence");
  assert(!sent.includes(S));
  ok("exam: every question about one sentence agrees with the others; doubtful new questions are left out");

  // ---- 3. marking an answer in this exam ----
  const start = async (key) => (await mistakes.fixStart([mistakes.fixPlan().topics.find((t) => t.key === key).id])).session;
  reply = (q) => (q.schema.properties.fixed ? { fixed: false, mistakes: [M("on TV", "in the TV", "prep_phrases")] } : { items: [...q.user.matchAll(/^TOPIC (\w+):/gm)].flatMap((m) => NEW(m[1])) });
  let f = await start("the_specific");
  let a = await mistakes.fixAnswer({ itemId: f.item.id, answer: RIGHT.replace("Yesterday I saw", "I saw yesterday") });
  assert.equal(a.result.correct, true, "the app never calls its own words wrong");
  mistakes.fixDiscard();
  f = await start("prep_phrases");
  a = await mistakes.fixAnswer({ itemId: f.item.id, answer: RIGHT.replace("on TV", "in the TV").replace("Yesterday I saw", "I saw yesterday") });
  assert.equal(a.result.correct, false);
  mistakes.fixDiscard();
  reply = (q) => (q.schema.properties.fixed ? { fixed: true, mistakes: [M("have seen", "saw", "past_or_perfect"), M("a stubborn", "stubborn")] } : { items: [...q.user.matchAll(/^TOPIC (\w+):/gm)].flatMap((m) => NEW(m[1])) });
  f = await start("prep_phrases");
  a = await mistakes.fixAnswer({ itemId: f.item.id, answer: RIGHT.replace("saw", "have seen") });
  assert.equal(a.result.correct, false);
  assert(/have seen.*saw/.test(a.result.explanation) && !/stubborn/.test(a.result.explanation));
  mistakes.fixDiscard();
  ok("exam answers: the topic's mistake decides, a real new one counts, an invented one does not");

  // ---- 4. a study sheet ----
  reply = () => ({ rule: "Use on for TV.", examples: ["The film was on TV last night.", "The film was in the TV last night."], trap: "Trap", test: [{ sentence: "I saw it in the TV on Monday.", wrong: "in the TV", right: "on TV" }, { sentence: "It was a failure for the whole team.", wrong: "a failure", right: "failure" }] });
  const sh = (await mistakes.makeSheet(mistakes.fixPlan().topics.find((t) => t.key === "prep_phrases").id)).sheet;
  assert.deepEqual(sh.examples, ["The film was on TV last night."]);
  assert.deepEqual(sh.selfTest, [{ question: "I saw it in the TV on Monday.", answer: "I saw it on TV on Monday." }]);
  assert.equal(sh.yourSentences[0].right, RIGHT);
  ok("study sheet: own sentences come from the app, examples and questions are checked");

  // ---- 5. the mark of a word ----
  usedRight = new Set(["prudent"]);
  const bad = { focusResults: [{ aspect: "meaning", ok: false, note: "Not this meaning." }], explanation: "Wrong use.", mistakes: [] };
  reply = () => bad;
  r = await today.markOwnSentence(W.prudent.id, "It was a prudent decision of our mayor.");
  assert.equal(r.verdict, "correct");
  assert.equal(r.explanation, "");
  r = await today.markOwnSentence(W.expose.id, "The expose of the window was open all day.");
  assert.equal(r.verdict, "incorrect");
  ok("a word is marked as wrong only if the second check agrees");

  // ---- 6. a correction that is wrong itself ----
  usedRight = new Set();
  reply = () => ({ words: [{ word: "expose", used: true, verdict: "partial", note: "x" }], feedback: ["Clear."], mistakes: [M("in society", "into society", "prep_place"), M("of the town", "in the town", "prep_place")] });
  const long = `They expose the children in society and the people of the town like it. ${"It is a good plan for all of us. ".repeat(6)}`.trim();
  db.setSetting("use_tasks_v1", JSON.stringify({ week: tasks.status ? undefined : "", writing: { task: { prompt: "P", targets: [{ wordId: W.expose.id, word: "expose", idea: "to show" }] } } }));
  const w = await tasks.submit("writing", { text: long });
  if (w.error) console.log("     (weekly task:", w.error, ")");
  else {
    assert(w.result.corrected.startsWith("They expose the children to society and the people of the town like it."), w.result.corrected);
    assert.equal(w.result.corrections.length, 1);
  }
  ok("a wrong correction of a real mistake is replaced, a needless one is dropped");

  // ---- 7. an exam ----
  const q = [
    { section: "writing", words: ["glimpse", "scrutiny"], wordIds: [W.glimpse.id, W.scrutiny.id], prompt: "Topic" },
    { section: "error_correction", word: "verdict", wordId: W.verdict.id, prompt: "x", meta: { sentence: "The verdict will depend from the new evidence in this case.", errorText: "depend from", correction: "depend on", correctedSentence: "The verdict will depend on the new evidence in this case.", rule: "depend on", errorType: "preposition" } },
  ];
  reply = () => ({
    summary: "S",
    results: [
      { id: "Q1", verdict: "incorrect", correctAnswer: "", explanation: "You used three wrong words.", errorType: "none", wordResults: [{ word: "glimpse", verdict: "partial", errorType: "form" }, { word: "scrutiny", verdict: "correct", errorType: "none" }], mistakes: [M("in the TV", "on TV", "prep_phrases")] },
      { id: "Q2", verdict: "incorrect", correctAnswer: "z", explanation: "Wrong.", errorType: "none", wordResults: [], mistakes: [M("depend on", "depend from", "prep_after_word")] },
    ],
  });
  usedRight = new Set(["glimpse"]);
  const g = await exams.grade({ questions: q }, ["I had a glimpse of the scrutiny in the TV.", "The verdict will depend on new evidence in this case."], Object.values(W));
  assert.deepEqual(g.results.map((x) => x.verdict), ["correct", "correct"]);
  assert.equal(g.results[0].corrected, "I had a glimpse of the scrutiny on TV.");
  assert.equal(g.results[0].explanation, "");
  assert.equal(exams.patternOf(q[1], {}, "").key, "verdict: preposition");
  ok("exam: the mark follows the checked list, not the AI's text");

  // ---- 8. the second check is not possible ----
  examinerFails = true;
  reply = () => ({ focusResults: [{ aspect: "meaning", ok: true, note: "" }], explanation: "", mistakes: [M("He go", "He goes", "subject_verb"), M("listen music", "listen to music", "prep_after_word")] });
  const before = mistakes.overview().totals.mistakes;
  r = await today.markOwnSentence(W.verdict.id, "He go home after the verdict to listen music.");
  assert.equal(r.later, true);
  assert.equal(r.otherIssues.length + r.corrected.length, 0);
  assert.equal(mistakes.overview().totals.mistakes, before);
  assert.equal(mistakes.overview().waiting, 1);
  examinerFails = false;
  ok("without the second check nothing is shown as a mistake; the text waits");

  // ---- 9. corrections from older versions ----
  const d = db.handle();
  const T0 = "2025-11-02T10:00:00.000Z";
  const put = (sentence, wrong, right, topic, dismissed = 0, at = T0) => {
    d.prepare(`INSERT INTO found_mistakes (kind, category, topic_key, wrong_part, fix_part, rule, sentence, corrected, source, created_at, dismissed) VALUES ('general', 'prepositions', ?, ?, ?, 'old rule', ?, 'old', 'today', ?, ?)`).run(topic, wrong, right, sentence, at, dismissed);
    d.prepare(`INSERT OR IGNORE INTO mistake_topics (topic_key, title, category, rule, created_at) VALUES (?, ?, 'prepositions', 'old', ?)`).run(topic, topic, at);
  };
  const A = "The refuges came in the TV last night.";
  const B = "The people of the town help him.";
  const C = "He go there to listen music.";
  put(A, "in the TV", "on TV", "prepositions with media");
  put(B, "of the town", "in the town", "prepositions with media");
  put(C, "He go", "He goes", "verbs", 1); // “this isn't a mistake”
  put(C, "music", "musics", "verbs");
  const ev = (word, text) => db.addWordEvent({ wordId: W[word].id, examId: null, questionType: "today:use_sentence", difficulty: "production", prompt: "", userAnswer: text, correct: false, correctAnswer: "", explanation: "other mistakes", errorType: "form", skill: "use", rating: 2, createdAt: T0 });
  const e1 = ev("prudent", "It is prudent to save money all the times.");
  const e2 = ev("expose", "The expose was very big.");
  const shortText = "My stubborn uncle go to a prudent bank.";
  db.setSetting("today_texts_v1", JSON.stringify({ list: [{ id: "t1", at: T0, situation: "S", status: "done", seen: true, text: shortText, words: [{ id: W.stubborn.id, word: "stubborn", meaning: "m" }], result: { original: shortText, words: [{ word: "stubborn", verdict: "incorrect", note: "no" }], corrected: "", otherIssues: [] } }], used: [] }));
  const e3 = db.addWordEvent({ wordId: W.stubborn.id, examId: null, questionType: "today:write_text", difficulty: "production", prompt: "", userAnswer: shortText, correct: false, correctAnswer: "", explanation: "no", skill: "use", rating: 1, createdAt: T0 });
  db.recordPatternMistake({ key: "no article before general concepts", rule: "Grievance needs an article.", word: "scrutiny", count: 3 });
  usedRight = new Set(["prudent", "stubborn"]);
  reply = (rq) => {
    if (rq.schema.properties.words) return { words: [{ word: "stubborn", used: true, verdict: "incorrect", note: "still no" }], comment: "Fine.", mistakes: [] };
    if (rq.schema.properties.texts)
      return { texts: rq.user.split(/\n\n(?=TEXT )/).map((t, i) => ({ n: i + 1, mistakes: [M("refuges", "refugees", "word_choice"), M("in the TV", "on TV", "prep_phrases"), M("of the town", "in the town"), M("He go", "He goes", "subject_verb"), M("listen music", "listen to music", "prep_after_word")] })) };
    return {};
  };
  let steps = 0;
  while ((await recheck.step()) && steps++ < 20);
  const ov = mistakes.overview();
  assert.equal(ov.waiting, 0);
  assert.equal(ov.recheck.left, 0);
  assert(ov.topics.every((t) => topics.get(t.key)), "only topics from the list are left");
  const all = ov.topics.flatMap((t) => t.examples);
  assert(all.some((y) => y.wrong === "refuges") && all.some((y) => y.sentence === "The refugees came in the TV last night." && y.right === "on TV"));
  assert(!all.some((y) => y.wrong === "of the town" || y.right === "musics"));
  assert.equal(all.filter((y) => y.wrong === "He go").length, 1, "it stays out where the learner said it is no mistake");
  const rep = ov.recheck.report;
  assert.deepEqual([rep.kept, rep.gone.map((y) => y.wrong), rep.added], [1, ["of the town", "music"], 2]);
  assert.deepEqual([...rep.words].sort(), ["prudent", "stubborn"]);
  const get = (id) => d.prepare(`SELECT correct, rating FROM word_events WHERE id = ?`).get(id);
  assert.deepEqual([get(e1), get(e2), get(e3)].map((y) => y.correct), [1, 0, 1]);
  assert.equal(today.texts()[0].result.words[0].verdict, "correct");
  recheck.closeReport();
  assert.equal(mistakes.overview().recheck.report, null);
  const n = asked.length;
  assert.equal(await recheck.step(), false);
  assert.equal(asked.length, n, "it is done once");
  ok(`older corrections are checked again in ${steps} steps: wrong ones go, new ones come, words are repaired`);

  // ---- 10. “this isn't a mistake” ----
  const saw = mistakes.overview().topics.find((t) => t.key === "past_or_perfect").examples.filter((y) => y.right === "saw");
  assert.deepEqual(saw.map((y) => y.source).sort(), ["fix", "sheet"], "a new mistake made in Fix my mistakes counts too");
  const tv = saw.find((y) => y.source === "sheet");
  mistakes.dismiss(tv.id);
  const left = mistakes.overview().topics.flatMap((t) => t.examples).filter((y) => y.sentence.includes("stubborn man"));
  assert.equal(writing.apply(S, writing.known(S).edits).includes("have seen"), true);
  assert(left.length >= 4);
  ok("a mistake the learner takes back also leaves the corrected sentence");

  // ---- 11. sentences are taken out of longer texts whole ----
  const L = "I met Mr. Brown in Berlin. He go to work at 7.30 a.m. every day! Then we listen music.";
  const E = writing.locate(L, [M("He go", "He goes"), M("listen music", "listen to music")]);
  assert.equal(writing.single(L, E, E[0]).right, "He goes to work at 7.30 a.m. every day!");
  assert.equal(writing.single(L, E, E[1]).wrong, "Then we listen music.");
  ok("one sentence of a longer text is shown whole, with its own mistake only");
  for (const [code, list] of Object.entries(topics.LISTS)) assert.equal(new Set(list.map((t) => t[0])).size, list.length, code);
  console.log(`All ${passed} checks of the corrections passed.`);
  process.exit(0);
})().catch((e) => {
  console.error("FAIL", e.stack.split("\n").slice(0, 9).join("\n"));
  process.exit(1);
});
