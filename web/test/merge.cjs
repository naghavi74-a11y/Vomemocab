// Two devices change the same learning data at the same time. After syncing,
// both have everything, whatever the order, and nothing is asked or lost.
//   node test/merge.cjs          (Node 22.13 or newer)
// With the app's real code. A database file as argument is used instead of the
// invented words (nothing of it is printed).
const Module = require("module");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { DatabaseSync } = require("node:sqlite");

const SRC = path.join(__dirname, "..", "..", "src", "main");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-test-"));
let dir = path.join(tmp, "A");
const noop = () => {};
const electron = { app: { getPath: () => dir, getVersion: () => "test", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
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
const memory = require(path.join(SRC, "memory.js"));
const mistakes = require(path.join(SRC, "mistakes.js"));
const writing = require(path.join(SRC, "writing.js"));
const { merge, _internal } = require(path.join(SRC, "merge.js"));

const pause = (ms = 3) => new Promise((r) => setTimeout(r, ms));
const file = (n) => path.join(tmp, n, "vocab.db");
let open = null;
function use(n) {
  if (open === n) return;
  db.close();
  dir = path.join(tmp, n);
  fs.mkdirSync(dir, { recursive: true });
  db.init();
  mistakes.handle();
  writing.waiting();
  open = n;
}
const snaps = {};
function snap(n, name) {
  use(n);
  const f = path.join(tmp, `${name}-${Object.keys(snaps).length}.db`);
  db.vacuumInto(f);
  snaps[name] = f;
  return f;
}
/** Device n takes in the copy `theirs`; `base`: what it had last. */
function sync(n, theirs, base, opt) {
  use(n);
  const [t, b] = [theirs && new DatabaseSync(theirs), base && new DatabaseSync(base)];
  const r = merge(db.handle(), t, b, opt);
  t.close();
  if (b) b.close();
  r.words.forEach((id) => memory.recomputeWord(id));
  assert.equal(db.handle().prepare("PRAGMA foreign_key_check").all().length, 0, "every row belongs to something");
  return r;
}
/** Everything of a device, without the numbers of its rows. */
function content(n) {
  use(n);
  const x = _internal.read(db.handle());
  const out = {};
  for (const X of _internal.TABLES) {
    out[X.t] = [...x.rows[X.t]].map(([k, r]) => {
      const o = { ...r, k };
      delete o.id;
      for (const [c, table] of Object.entries({ ...X.refs, ...X.weak })) if (o[c] != null) o[c] = x.keyOf[table].get(o[c]) || null;
      delete o.context_id;
      for (const c of X.json || []) delete o[c];
      for (const c of X.derived || []) delete o[c];
      return JSON.stringify(o, Object.keys(o).sort());
    }).sort();
  }
  out.gone = [...x.gone.keys()].sort();
  out.settings = [...x.settings].filter(([k]) => !["memory_model_v1", "today_reminder_last", "reports_waiting"].includes(k)).map((x) => String(x).replace(/"(id|wordId|eventId|topicId)":-?\d+/g, "$1").replace(/"(eventIds|wordIds)":\[[-\d,]*\]/g, "$1")).sort();
  return out;
}
const word = (w) => db.getAllWords().find((x) => x.word_lower === w);
const events = (w) => db.getWordEventsChrono(word(w).id).length;
const say = (m) => console.log("PASS", m);
const answer = (w, ok, text = "x") => {
  const x = word(w);
  db.addWordEvent({ wordId: x.id, examId: null, questionType: "today:recall_free", difficulty: "production", prompt: "p", userAnswer: text, correct: ok, correctAnswer: x.word, explanation: "", errorType: null, modelUsed: "", skill: "recall", rating: ok ? 3 : 1 });
  db.updateWord(x.id, { times_tested: x.times_tested + 1, times_correct: x.times_correct + (ok ? 1 : 0) });
  memory.recomputeWord(x.id);
};
const setting = (k, v) => (v === undefined ? JSON.parse(db.getSetting(k) || "null") : db.setSetting(k, JSON.stringify(v)));

(async () => {
  // ---- the copy both devices start with ----
  fs.mkdirSync(path.join(tmp, "A"), { recursive: true });
  if (process.argv[2]) fs.copyFileSync(process.argv[2], file("A"));
  use("A");
  const s1 = db.createSession("Test one");
  db.addWords(s1.id, ["qqalpha", "qqbeta", "qqgamma", "qqdelta", "qqshared"]);
  await pause();
  const s2 = db.createSession("Test two");
  db.addWords(s2.id, ["qqepsilon"]);
  db.saveSheet(s1.id, JSON.stringify([]), "test", "test");
  answer("qqalpha", true);
  db.addPendingWord("qqpending", "test");
  db.addPendingSentence("They qqpicked a word out of this sentence.", "test");
  await pause();
  const start = snap("A", "start");
  fs.mkdirSync(path.join(tmp, "B"), { recursive: true });
  fs.copyFileSync(start, file("B"));
  const words0 = db.getAllWords().length;

  // nothing new: nothing changes, nothing to send
  let r = sync("B", start, start);
  assert(!r.changed && !r.ahead, JSON.stringify(r));
  r = sync("B", start, null, { since: new Date().toISOString() });
  assert(!r.changed && !r.ahead, "without a base: " + JSON.stringify(r));
  say("two equal copies stay as they are");

  // ---- device A ----
  use("A");
  answer("qqalpha", true, "from A");
  answer("qqbeta", false, "from A");
  db.updateWord(word("qqgamma").id, { note: "a note from A" });
  const sa = db.createSession("Session of A");
  db.addWords(sa.id, ["qqonlya", "qqboth"]);
  answer("qqonlya", true, "from A");
  db.removeWordsToInbox([word("qqdelta").id]);
  db.addPendingWord("qqinboxa", "A");
  const ex = db.createExamDraft({ mode: "custom", wordIds: [word("qqonlya").id], config: {}, questions: [{ type: "x", wordId: word("qqonlya").id, prompt: "of A" }] });
  db.addChatMessage({ contextType: "exam", contextId: ex.id || ex, role: "user", content: "about A" });
  setting("today_history", [{ day: "2026-01-01", parts: 4, answered: 20, full: true, extra: 0 }, { day: "2026-01-02", parts: 2, answered: 9, full: false, extra: 0 }]);
  setting("today_session_v2", { v: 2, kind: "daily", day: "2026-01-02", items: [{ id: "a", type: "recall_free", wordId: word("qqonlya").id, answered: true }, { id: "b", type: "write_text", words: [{ id: word("qqboth").id, word: "qqboth" }], answered: true }], pos: 2, stats: {} });

  // ---- device B, at the same time ----
  use("B");
  for (let i = 0; i < 4; i++) {
    await pause();
    answer("qqalpha", i !== 1, `from B ${i}`);
  }
  const sb = db.createSession("Session of B");
  db.addWords(sb.id, ["qqonlyb", "qqboth"]);
  answer("qqonlyb", true, "from B");
  answer("qqboth", false, "from B");
  db.deleteSessions([db.getSessions().find((x) => x.name === "Test two").id]);
  const pick = db.getPendingWords().find((x) => /qqpicked/.test(x.context || ""));
  db.updatePending(pick.id, { word: "qqpicked" });
  db.updateWord(word("qqgamma").id, { register: "informal" });
  const evB = db.getWordEventsChrono(word("qqalpha").id);
  db.voidEventRows([evB[0].id]);
  setting("today_history", [{ day: "2026-01-02", parts: 4, answered: 20, full: true, extra: 1 }, { day: "2026-01-03", parts: 3, answered: 12, full: false, extra: 0 }]);
  setting("today_session_v2", { v: 2, kind: "daily", day: "2026-01-02", items: [{ id: "z", type: "recall_free", wordId: word("qqonlyb").id, answered: true }, { id: "y", wordId: word("qqonlyb").id }], pos: 1, stats: {} });

  // ---- A is saved first, B takes it in and saves, A takes that in ----
  const a1 = snap("A", "a1");
  r = sync("B", a1, start);
  assert(r.changed && r.ahead);
  const b1 = snap("B", "b1");
  r = sync("A", b1, a1);
  assert(r.changed, "A gets B's part");
  assert(!r.ahead, "A has nothing that is not in the account");
  const [ca, cb] = [content("A"), content("B")];
  for (const t of Object.keys(ca)) assert.deepEqual(ca[t], cb[t], `the same ${t} on both`);
  r = sync("B", snap("A", "a2"), b1);
  assert(!r.changed && !r.ahead, "in step, no further round: " + JSON.stringify(r));
  say("both devices end up with the same data, without going round in circles");

  for (const n of ["A", "B"]) {
    use(n);
    assert.equal(events("qqalpha"), 1 + 1 + 4);
    assert.equal(word("qqalpha").times_tested, 6, "the numbers of both are added up");
    assert.equal(db.getWordEventsChrono(word("qqalpha").id).filter((e) => e.voided).length + db.handle().prepare("SELECT COUNT(*) n FROM word_events WHERE word_id = ? AND voided = 1").get(word("qqalpha").id).n >= 1, true);
    assert.equal(events("qqonlya"), 1);
    assert.equal(events("qqonlyb"), 1);
    assert.equal(events("qqboth"), 1);
    assert.equal(word("qqgamma").note, "a note from A");
    assert.equal(word("qqgamma").register, "informal");
    assert(!word("qqdelta") && !word("qqepsilon"), "deleted words stay deleted");
    const inbox = db.getPendingWords().map((x) => x.word_lower).filter((x) => /qq/.test(x)).sort();
    assert.deepEqual(inbox, ["qqdelta", "qqepsilon", "qqinboxa", "qqpending", "qqpicked"], inbox.join());
    assert.deepEqual(db.getSessions().map((x) => x.name).filter((x) => /Test|Session of/.test(x)).sort(), ["Session of A", "Session of B", "Test one"]);
    assert.equal(db.getAllWords().length, words0 - 2 + 3);
  }
  say("answers, words, notes, the Inbox and deletions of both devices are kept");

  for (const n of ["A", "B"]) {
    use(n);
    const h = setting("today_history").filter((x) => /2026-01-0/.test(x.day));
    assert.deepEqual(h.map((x) => [x.day, x.parts, x.full, x.extra]), [["2026-01-01", 4, true, 0], ["2026-01-02", 4, true, 1], ["2026-01-03", 3, false, 0]]);
    const t = setting("today_session_v2");
    assert.equal(t.items[0].id, "a", "the practice that is further on");
    assert.equal(t.items[0].wordId, word("qqonlya").id, "with this device's numbers");
    assert.equal(t.items[1].words[0].id, word("qqboth").id);
    const e = db.getExams().map((x) => db.getExamById(x.id)).find((x) => x.questions[0] && x.questions[0].prompt === "of A");
    assert.equal(e.questions[0].wordId, word("qqonlya").id, "an exam points to its own words");
    assert.equal(db.getChatMessages("exam", e.id).length, 1);
  }
  say("the practice, exams and chats point to the right words on each device");

  // ---- a deleted word that is learned again; a deletion against new answers ----
  use("A");
  db.addWords(db.getSessions().find((x) => x.name === "Test one").id, ["qqdelta"]);
  answer("qqdelta", true);
  use("B");
  db.removeWordsToInbox([word("qqbeta").id]);
  use("A");
  answer("qqshared", true);
  const b3 = snap("B", "b3");
  sync("A", b3, snaps.a2);
  const a3 = snap("A", "a3");
  r = sync("B", a3, b3);
  assert(!r.ahead);
  for (const n of ["A", "B"]) {
    use(n);
    assert.equal(events("qqdelta"), 1, "learned again, with a new history");
    assert(!word("qqbeta"));
    assert(!db.getPendingWords().some((x) => x.word_lower === "qqdelta"), "and not in the Inbox any more");
  }
  assert.deepEqual(content("A"), content("B"));
  say("a word that was deleted can be learned again");

  // ---- the first sync after the update: no common copy is known, the other device has an older version ----
  const old = path.join(tmp, "old.db");
  fs.copyFileSync(snap("B", "b4"), old);
  const o = new DatabaseSync(old);
  for (const t of o.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) o.exec(`DROP TRIGGER ${t.name}`);
  o.exec("DROP TABLE deleted_rows");
  const before = db.getAllWords().length;
  const since = new Date().toISOString();
  o.prepare("DELETE FROM word_events WHERE word_id = (SELECT id FROM words WHERE word_lower = 'qqonlya')").run();
  o.prepare("DELETE FROM word_skills WHERE word_id = (SELECT id FROM words WHERE word_lower = 'qqonlya')").run();
  o.prepare("DELETE FROM words WHERE word_lower = 'qqonlya'").run();
  o.close();
  await pause();
  use("B");
  answer("qqgamma", true, "after the last sync");
  r = sync("B", old, null, { since });
  assert(!word("qqonlya"), "deleted by the older version");
  assert.equal(events("qqgamma"), 1, "kept");
  assert(r.ahead);
  assert.equal(db.getAllWords().length, before - 1);
  say("it also works with a device that still has an older version");

  // ---- a language that was not opened since an update: columns are missing, on one side or on both ----
  const strip = (f) => {
    const x = new DatabaseSync(f);
    for (const t of x.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) x.exec(`DROP TRIGGER ${t.name}`);
    x.exec("DROP TABLE IF EXISTS deleted_rows");
    x.exec("ALTER TABLE found_mistakes DROP COLUMN start");
    x.exec("ALTER TABLE words DROP COLUMN sense_json");
    return x;
  };
  const { merge, track } = require(path.join(SRC, "merge.js"));
  const [f1, f2, f3] = ["s1.db", "s2.db", "s3.db"].map((n) => path.join(tmp, n));
  const now = snap("B", "b5");
  for (const f of [f1, f2, f3]) fs.copyFileSync(now, f);
  const mistakesIn = (x) => x.prepare("SELECT COUNT(*) AS n FROM found_mistakes").get().n;
  for (const [a, b, name] of [[f1, f3, "here"], [f3, f2, "there"], [f1, f2, "here and there"]]) {
    fs.copyFileSync(now, a);
    fs.copyFileSync(now, b);
    const x = a === f1 ? strip(a) : new DatabaseSync(a);
    const y = b === f2 ? strip(b) : new DatabaseSync(b);
    y.prepare("INSERT INTO found_mistakes (kind, category, topic_key, wrong_part, fix_part, rule, sentence, corrected, source, created_at) VALUES ('grammar', 'x', 'k', 'qqa', 'qqb', '', '', '', 't', '2026-01-01T00:00:00.000Z')").run();
    const had = mistakesIn(x);
    // (an earlier try left notes that need the missing column)
    if (a === f1) x.exec("CREATE TRIGGER back_found_mistakes AFTER INSERT ON found_mistakes BEGIN DELETE FROM settings WHERE key = NEW.start; END");
    for (let i = 0; i < 2; i++) merge(x, y, null, {});
    assert.equal(mistakesIn(x), had + 1, `columns missing ${name}`);
    track(x);
    x.close();
    y.close();
  }
  say("files that lack the newest columns can be brought together too");

  // ---- a phone without any data ----
  use("C");
  r = sync("C", snap("A", "a4"), null);
  assert(!r.ahead);
  const [cc, cz] = [content("C"), content("A")];
  for (const t of Object.keys(cz)) assert.deepEqual([t, cc[t].length, cc[t].filter((x) => !cz[t].includes(x)).length], [t, cz[t].length, 0]);
  say("an empty device gets everything");
  if (process.argv[2]) {
    use("A");
    const t = Date.now();
    sync("C", snaps.a4, null);
    console.log(`     (${db.getAllWords().length} words in ${Date.now() - t} ms)`);
  }
  console.log("Two devices stay in step.");
})().catch((e) => {
  console.error("FAIL", e);
  process.exit(1);
});
