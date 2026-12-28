// What the app knows about its learner (v48): every answer, wherever it is given,
// must reach the log, the review dates, the profile, the next questions and the
// requests to the AI, and the profile must follow by itself.
//   node test/learner.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const W = require("./world.cjs");

const ok = (m) => console.log("PASS", m);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const app = await require("./app.cjs")({ ai: W.brain, start: new Date(2026, 0, 5, 9) });
  const [db, learner, today, mistakes, memory, context, coach, merge] = ["db", "learner", "today", "mistakes", "memory", "learnerContext", "coach", "merge"].map(app.m);
  const T = today._internal;
  const IDK = today.IDK;
  const id = (word) => db.getAllWords().find((w) => w.word === word).id;
  const row = (word) => db.getWordById(id(word));
  const events = (where = "1=1") => db.handle().prepare(`SELECT * FROM word_events WHERE ${where} ORDER BY id`).all();
  const log = (where = "1=1") => db.handle().prepare(`SELECT * FROM learner_log WHERE ${where} ORDER BY id`).all();
  const lastEvent = () => events().pop();
  const trouble = (word) => learner.ofWord(id(word)).list.map((t) => t.area);
  const DAY = 86400000;
  const daysAhead = (word) => Math.round((Date.parse(row(word).next_review_date) - Date.now()) / DAY);

  // ---- thirty words that were each known once, three days ago
  const s = db.createSession("All words");
  db.addWords(s.id, W.NAMES);
  db.saveSheet(s.id, JSON.stringify(W.NAMES.map(W.entry)), {});
  for (const w of db.getAllWords()) {
    db.updateWord(w.id, { register: "neutral", freq_band: 3, times_tested: 1, times_correct: 1 });
    db.addWordEvent({ wordId: w.id, questionType: "today:recall_cued", source: "daily", aspect: "recall", difficulty: "production", userAnswer: w.word, correct: true, correctAnswer: w.word, skill: "recall", rating: 3, confidence: "sure", createdAt: new Date(Date.now() - 3 * DAY).toISOString() });
    memory.recomputeWord(w.id);
  }

  /** A practice with exactly these questions: [type, word]. */
  function practise(list, kind = "daily") {
    const ctx = T.gather();
    const items = list.map(([type, word, more = {}]) => {
      const c = ctx.known.find((x) => x.w.word === word);
      return { ...T.makeItem(type, c.w, c.info, ctx.pool, { similar: ctx.similar, stable: false, ...more }), part: 0 };
    });
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const S = { v: 2, id: Date.now(), kind, day, startedAt: now.toISOString(), pos: 0, items, parts: [{ key: "type", cards: 0, planned: items.length, text: false, minutes: 3, done: false }], paused: false, lastPart: null, tick: Date.now(), secs: 0, stats: { answered: 0, firstTryRight: 0, retries: 0, fixed: 0, newWords: 0 }, finished: false, depthStart: {} };
    db.setSetting("today_session_v2", kind === "daily" ? JSON.stringify(S) : "null");
    db.setSetting("today_extra_v1", kind === "extra" ? JSON.stringify(S) : "null");
    today.reload();
  }
  const open = () => {
    const [e, d] = ["today_extra_v1", "today_session_v2"].map((k) => JSON.parse(db.getSetting(k) || "null"));
    return e && !e.finished ? e : d;
  };
  const item = () => open().items[open().pos];
  const right = (it = item()) => (it.type === "write_text" ? `We ${it.words.map((w) => w.word).join(" and ")} it. It was a long day for everyone in town.` : it.correctOption || it.answer || "");
  async function answer(text = right(), confidence = "sure", ms = 6000) {
    app.wait(ms);
    const r = await app.call("today:answer", { itemId: item().id, answer: text, confidence });
    assert(!r.error, r.error);
    return r.result;
  }
  const next = () => (app.wait(3000), app.call("today:next"));
  /** Everything that is left is answered right. */
  async function finish() {
    for (let g = 0; g < 200; g++) {
      if (!open() || open().finished) return;
      if (open().paused) await app.call("today:start");
      if (!item().answered) await answer();
      await next();
    }
    assert.fail("this practice never ends");
  }

  // ------------------------------------------------------------ 1. the daily practice
  practise([["recall_free", "deprive"], ["recall_free", "accommodate"], ["choose_word", "adopt", { mixedUp: { id: id("adapt"), word: "adapt", meaning: W.WORDS.adapt[0] } }], ["listen_gap", "insist"], ["dictation", "convict"], ["recall_free", "vivid"], ["choose_meaning", "hostile"]]);
  let fb = await answer("deprave", "sure", 7000);
  assert.equal(fb.status, "wrong", "another word of the learner's is no spelling mistake");
  assert.deepEqual(fb.mixed, { word: "deprave", meaning: W.WORDS.deprave[0] });
  let e = lastEvent();
  assert.deepEqual([e.source, e.aspect, e.mixed, e.ms, e.correct, e.confidence], ["daily", "recall", "deprave", 7000, 0, "sure"]);
  await next();
  fb = await answer("acommodate");
  assert.equal(fb.status, "spelling");
  assert.deepEqual(events(`word_id = ${id("accommodate")}`).slice(-2).map((x) => [x.skill, x.aspect, x.correct]), [["recall", "recall", 1], ["spelling", "spelling", 0]]);
  await next();
  assert(item().options.includes("adapt"), "the word it is mixed up with is one of the options");
  await answer("adapt", "guess");
  assert.deepEqual([lastEvent().mixed, lastEvent().aspect, lastEvent().confidence], ["adapt", "meaning", "guess"]);
  await next();
  await app.call("today:audio", item().id, { slow: true }).catch(() => {});
  await answer(IDK);
  assert.deepEqual([lastEvent().aspect, lastEvent().idk], ["listening", 1]);
  await next();
  await finish();
  assert.equal(open().items.filter((it) => it.retry).length, 4, "four questions came back");
  assert.deepEqual(log(`kind = 'repeat'`).map((r) => [r.source, r.correct, db.getWordById(r.word_id).word]).sort(), [["daily", 1, "accommodate"], ["daily", 1, "adopt"], ["daily", 1, "deprive"], ["daily", 1, "insist"]]);
  assert(daysAhead("deprive") <= 1 && daysAhead("insist") <= 1 && daysAhead("vivid") > 3, "a miss comes back tomorrow, a right answer moves the word on");
  let p = learner.profile();
  assert.deepEqual(p.mixUps.map((m) => [m.a, m.b, m.n]), [["deprive", "deprave", 1], ["adopt", "adapt", 1]]);
  assert.deepEqual(p.spelling.map((k) => [k.id, k.examples[0]]), [["double", ["acommodate", "accommodate"]]]);
  assert.equal(learner.rivalOf(id("deprave")).word, "deprive", "both words of the pair know it");
  assert.match(context.troubleText(row("deprive")), /taken for "deprave" once/);
  ok("the daily practice: what was asked, typed, mixed up, misspelled, not known, how sure and how fast");

  // ------------------------------------------------------------ 2. it goes on from there
  app.nextDay();
  const ctx = T.gather();
  const c = ctx.known.find((x) => x.w.word === "deprive");
  assert(c.trouble > 0.5 && c.needs.type > 0.5, "the word needs to be typed again");
  assert.equal(T.focusItems(ctx, { kind: "area", key: "meaning" }).find((it) => it.word === "adopt" && it.options.some((o) => ["adapt", W.WORDS.adapt[0]].includes(o))) != null, true, "adapt is offered with adopt until both are told apart");
  practise([["recall_free", "deprive"], ["recall_free", "accommodate"]]);
  fb = await answer("deprive");
  assert.deepEqual([fb.before.mixed, fb.before.typed], ["deprave", "deprave"], "the learner sees what went wrong the last time");
  await next();
  fb = await answer("accommodate");
  assert.equal(fb.before.typed, "acommodate");
  await next();
  assert(learner.ofWord(id("deprive")).list[0].healing && learner.rivalOf(id("deprive")), "right once: better, but not over");
  app.nextDay(19, 3);
  practise([["recall_free", "deprive"], ["recall_free", "accommodate"]]);
  await finish();
  assert.equal(learner.rivalOf(id("deprive")), null, "right on two later days: told apart");
  assert.deepEqual(trouble("deprive"), []);
  assert(learner.profile().healed.includes("deprive"));
  assert.equal(context.troubleText(row("deprive")), "");
  ok("the next questions aim at it, and it heals after two later days");

  // ------------------------------------------------------------ 3. an exam
  const makeExam = async (req) => {
    const plan = await app.call("exam:plan", req);
    assert(!plan.empty, "there are words for an exam");
    const ready = app.event("exam:ready");
    await app.call("exam:generate", { planId: plan.id });
    return { plan, exam: (await ready).exam };
  };
  const submit = async (exam, answerTo) => {
    app.wait(8 * 60000);
    const done = app.event("exam:graded");
    await app.call("exam:submit", { examId: exam.id, answers: exam.questions.map(answerTo) });
    return done;
  };
  app.nextDay();
  const before = Object.fromEntries(db.getAllWords().map((w) => [w.word, w.next_review_date]));
  const answersBefore = events().length;
  const textsBefore = db.handle().prepare(`SELECT COUNT(*) AS n FROM writing_log`).get().n;
  const { exam } = await makeExam({ source: "smart", size: "standard" });
  const by = (section) => exam.questions.filter((q) => q.section === section);
  const [wrongChoice, unknown, fine] = by("definitions");
  const mcq = by("mcq")[0];
  const [still, other] = by("error_correction");
  const graded = await submit(exam, (q) => {
    if (q === wrongChoice) return q.options.find((o) => o !== q.answerKey);
    if (q === unknown) return IDK;
    if (q === mcq) return q.options.find((o) => o !== q.answerKey);
    if (q === still) return q.prompt.replace("After a", "After the");
    if (q === other) return q.meta.correctedSentence.replace("in town.", "in town, I saw it in the TV.");
    if (q.section === "writing") return `We ${q.words.join(" and ")} it. The bridge needs maintenance of motor.`;
    return q.answerKey;
  });
  const fromExam = events(`source = 'exam'`);
  assert.equal(fromExam.length, exam.questions.reduce((n, q) => n + (q.words || [1]).length, 0), "one entry for every question and word");
  const of = (q) => fromExam.find((x) => x.question_index === exam.questions.indexOf(q));
  assert.deepEqual([of(wrongChoice).correct, of(wrongChoice).aspect, !!of(wrongChoice).mixed], [0, wrongChoice.options.length ? "meaning" : "recall", true], "which word it was taken for");
  assert.deepEqual([of(unknown).idk, of(unknown).mixed], [1, null]);
  assert.equal(of(mcq).aspect, { grammar: "form" }[mcq.focus] || mcq.focus);
  assert.deepEqual([of(still).correct, of(still).aspect, of(still).error_type], [0, "preposition", "preposition"]);
  assert.equal(of(other).correct, 1, "the mistake of the task was found, so the word is right");
  for (const [q, dir] of [[wrongChoice, "wrong"], [unknown, "wrong"], [fine, "right"], [still, "wrong"], [other, "right"]]) {
    const to = row(q.word).next_review_date;
    assert.notEqual(to, before[q.word], `the review date of ${q.word} follows the exam`);
    if (dir === "wrong") assert(daysAhead(q.word) <= 1, `${q.word} comes back at once`);
    else assert(daysAhead(q.word) >= 2, `${q.word} can wait`);
  }
  assert(events().length > answersBefore);
  // new mistakes: from the free text, and from a sentence that was written again
  const found = db.handle().prepare(`SELECT topic_key, wrong_part, fix_part, source FROM found_mistakes WHERE kind = 'general' ORDER BY id`).all();
  assert.deepEqual(found.map((x) => `${x.topic_key}: ${x.wrong_part}`).sort(), [...by("writing").map(() => "the_specific: maintenance of motor"), "prep_phrases: in the TV"].sort());
  assert.equal(graded.exam.corrections[exam.questions.indexOf(other)].otherIssues[0].right, "on TV", "it is shown under the answer too");
  assert.equal(db.handle().prepare(`SELECT COUNT(*) AS n FROM writing_log`).get().n, textsBefore + by("writing").length, "a given sentence is no text of the learner's");
  p = learner.profile();
  assert(p.grammar.some((t) => t.key === "prep_phrases" && t.n === 1) && p.grammar.some((t) => t.key === "the_specific"));
  assert(trouble(still.word).includes("preposition"));
  assert(learner.patterns().some((x) => x.word === still.word && x.area === "preposition"));
  assert(learner.rivalOf(wrongChoice.wordId), "the daily practice knows the pair from the exam");
  ok("an exam moves the review dates, adds new mistakes and tells the practice what to ask");

  // "Explain more" is noted, a reported question is forgotten
  await app.call("exam:explainMore", { examId: exam.id, questionIndex: exam.questions.indexOf(still) });
  assert.match(app.asked[app.asked.length - 1].user, new RegExp(`LEARNER PROFILE[^]*"${still.word}".*Went wrong: .*prepositions`), "the explanation knows what went wrong with this word");
  assert.deepEqual(log(`kind = 'help' AND item = 'explain'`).map((r) => r.word_id), [still.wordId]);
  const n0 = row(still.word).times_tested;
  await app.call("exam:flag", { examId: exam.id, questionIndex: exam.questions.indexOf(still), reason: "two_correct" });
  assert(!trouble(still.word).includes("preposition"), "a reported question says nothing about the learner");
  assert.equal(row(still.word).times_tested, n0 - 1);
  assert(!context.build([row(still.word)], { job: "sheet" }).includes("Went wrong: prepositions"));
  ok("a reported question leaves no trace in the profile");

  // ------------------------------------------------------------ 4. New mistakes and Fix my mistakes
  const topicOf = (key) => mistakes.overview().topics.find((t) => t.key === key);
  const weight = (key) => learner.profile().grammar.find((t) => t.key === key).weight;
  const w0 = weight("prep_phrases");
  let fix = await app.call("fix:start", [topicOf("prep_phrases").id]);
  assert(!fix.error, fix.error);
  let wrongOnce = false;
  for (let g = 0; g < 30 && fix.session && !fix.session.finished; g++) {
    const it = JSON.parse(db.getSetting("fix_exam_session_v1")).items.find((x) => x.id === fix.session.item.id);
    app.wait(9000);
    const say = !wrongOnce ? (it.type === "choice" ? it.options.find((o) => o !== it.answer) : it.sentence) : it.answer;
    wrongOnce = true;
    const r = await app.call("fix:answer", { itemId: it.id, answer: say });
    assert(!r.error, r.error);
    fix = await app.call("fix:next");
  }
  const topicLog = log(`kind = 'topic' AND source = 'fix'`);
  assert(topicLog.length >= 2 && topicLog[0].correct === 0 && topicLog.every((r) => r.topic === "prep_phrases" && r.ms >= 9000));
  const first = topicLog.filter((r) => r.n === 1);
  assert.equal(Math.sign(weight("prep_phrases") - w0), Math.sign(first.filter((r) => !r.correct).length - first.filter((r) => r.correct).length) || 0, "right and wrong answers change how much the topic counts");
  ok("Fix my mistakes counts too");

  // ------------------------------------------------------------ 5. everything else
  app.nextDay();
  await app.call("today:start");
  const own = open().items.find((it) => it.type === "own");
  assert(own && own.part === 3 && own.options.length === 2, "one question about the learner's own sentence");
  assert.equal(own.options.filter((o) => Object.keys(W.FIX).some((x) => o.includes(x))).length, 1);
  for (let g = 0; g < 200 && item().id !== own.id; g++) {
    if (open().paused) await app.call("today:start");
    if (item().id === own.id) break;
    if (!item().answered) await answer();
    await next();
    if (open().paused) await app.call("today:start");
  }
  const wBefore = weight(own.topic);
  fb = await answer(own.options.find((o) => o !== own.correctOption));
  assert.deepEqual([fb.status, fb.retry, fb.correctAnswer], ["wrong", true, own.correctOption]);
  assert(weight(own.topic) > wBefore);
  const textItem = open().items.find((it) => it.type === "write_text");
  await next();
  while (item().type !== "write_text") (await answer(), await next());
  fb = await answer(`We ${textItem.words.map((w) => w.word).join(" and ")} it. I need informations about the long day.`);
  assert.equal(fb.text.otherIssues[0].right, "information");
  assert.equal(events(`question_type = 'today:write_text'`).length, textItem.words.length);
  await next();
  assert.deepEqual([item().type, item().retry, item().topic], ["own", true, own.topic], "it comes back at the end of the part");
  await answer();
  await next();
  assert(open().finished);
  assert.deepEqual(log(`item = 'own'`).map((r) => [r.topic, r.correct, r.n]), [[own.topic, 0, 1], [own.topic, 1, 2]]);
  assert(learner.profile().grammar.some((t) => t.key === "uncountable"));
  // a sentence that the learner reports is never asked again
  const q1 = mistakes.ownQuestion({ only: own.topic });
  db.voidLog([db.addLog({ kind: "topic", item: "own", topic: own.topic, right: q1.right })]);
  assert.notEqual((mistakes.ownQuestion({ only: own.topic }) || {}).right, q1.right);
  ok("a question a day from the learner's own sentences, and the short text");

  let r = await app.call("sheet:checkSentence", { wordId: id("vivid"), sentence: "It was a vivid dream, and I saw it in the TV." });
  assert(!r.error, r.error);
  assert.deepEqual([lastEvent().source, lastEvent().aspect], ["sheet", "use"]);
  assert.equal(r.otherIssues[0].times, 2, "the second time in 30 days");
  r = await app.call("use:generate", "reading");
  assert(!r.error, r.error);
  const reading = JSON.parse(db.getSetting("use_tasks_v1")).reading.task;
  r = await app.call("use:submit", { kind: "reading", answers: reading.questions.map((_, i) => (i ? "TRUE" : "FALSE")) });
  assert(!r.error, r.error);
  assert.deepEqual(log(`kind = 'reading'`).map((x) => x.correct), [0, 1, 1, 1, 1, 1]);
  assert(events(`source = 'weekly'`).length >= 5);
  // the monthly check
  for (const w of ["candid", "tedious", "lenient", "fragile"]) {
    db.handle().prepare(`UPDATE word_events SET created_at = ? WHERE word_id = ?`).run(new Date(Date.now() - 20 * DAY).toISOString(), id(w));
    for (const d of [19, 15, 9]) db.addWordEvent({ wordId: id(w), questionType: "today:recall_free", source: "daily", aspect: "recall", difficulty: "production", userAnswer: w, correct: true, correctAnswer: w, skill: "recall", rating: 3, createdAt: new Date(Date.now() - d * DAY).toISOString() });
    memory.recomputeWord(id(w));
  }
  r = await app.call("progress:startCheck");
  assert(!r.error, r.error);
  const check = JSON.parse(db.getSetting("retention_current")).items;
  r = await app.call("progress:submitCheck", check.map((it, i) => (i ? it.answer : "")));
  assert.deepEqual(events(`source = 'check'`).map((x) => [x.aspect, x.correct, x.idk]), check.map((_, i) => ["recall", i ? 1 : 0, i ? 0 : 1]));
  // can't listen now
  app.nextDay();
  practise([["recall_free", "vivid"], ["listen_gap", "candid"]], "extra");
  await app.call("today:skipListening");
  await finish();
  assert.deepEqual(log(`kind = 'skip'`).map((x) => [x.source, x.item]), [["extra", "listening"]]);
  assert.equal(lastEvent().source, "extra");
  assert.deepEqual(events(`source IS NULL OR aspect IS NULL`), [], "every answer says where it is from and what it is about");
  ok("study sheets, weekly tasks, the monthly check and extra rounds are part of it");

  // ------------------------------------------------------------ 6. a round about one weakness
  for (const [word, wrong] of [["deprive", "deprave"], ["deprave", "deprive"], ["adopt", "adapt"], ["adapt", "adopt"], ["insist", IDK], ["persist", IDK], ["convict", IDK], ["hostile", IDK]]) {
    practise([[wrong === IDK ? "listen_gap" : "recall_free", word]]);
    await answer(wrong);
    await next();
    await finish();
  }
  let o = await app.call("learner:overview");
  assert(o.focus.length === 3 && o.focus.every((f) => f.train), "three needs, and each can be trained");
  assert(o.focus.some((f) => f.kind === "mixed") && o.mixUps.length === 2);
  assert.equal(o.areas.length, learner.AREAS.length);
  db.setSetting("today_session_v2", "null");
  today.reload();
  app.nextDay();
  r = await app.call("learner:train", { kind: "mixed", key: "mixed" });
  const words = new Set(r.session && open().items.map((it) => it.word));
  assert.deepEqual([...words].sort(), ["adapt", "adopt", "deprave", "deprive"]);
  assert(open().items.filter((it) => it.options).every((it) => it.options.includes(it.type === "choose_word" ? W.RIVAL[it.word] : W.WORDS[W.RIVAL[it.word]][0])), "each choice is between the two");
  await finish();
  let sum = await app.call("today:summary");
  assert.equal(sum.state, "new", "the practice of the day is still there");
  assert(sum.focus.length);
  r = await app.call("learner:train", { kind: "area", key: "listening" });
  assert(open().items.every((it) => ["listen_gap", "listen_meaning", "dictation"].includes(it.type)));
  assert(["insist", "persist", "convict", "hostile"].filter((w) => open().items.some((it) => it.word === w)).length >= 3, "the words that went wrong come first");
  await finish();
  assert.equal(lastEvent().source, "extra");
  today._internal.setAudioAvailable(false);
  r = await app.call("learner:train", { kind: "area", key: "listening" });
  assert.match(r.error, /no voice/);
  today._internal.setAudioAvailable(true);
  r = await app.call("learner:train", { kind: "area", key: "register" });
  assert(!r.error && open().items.every((it) => ["send", "spot"].includes(it.type)), "style is trained with messages");
  await finish();
  assert((await app.call("learner:train", { kind: "area", key: "?" })).error && (await app.call("learner:train", null)).error);
  ok("a weakness can be trained at once");

  // ------------------------------------------------------------ 7. what the AIs are told
  const about = (w, job) => context.build([row(w)], { job });
  app.nextDay();
  assert(!/meticulous.*Went wrong/.test(about("meticulous", "explain")));
  practise([["recall_free", "meticulous"]]);
  await answer("meticolous");
  assert.match(about("meticulous", "explain"), /"meticulous".*Went wrong: spelling once: "meticolous" for "meticulous"/, "the next request knows the newest answer");
  await finish();
  const JOBS = ["exam_definitions", "exam_mcq", "exam_error_correction", "exam_writing", "sheet", "practice_write", "use_reading", "use_writing", "mistakes", "explain", "problem_word", "chat"];
  const ten = db.getAllWords().slice(0, 10);
  for (const job of JOBS) {
    const text = context.build(ten, { job });
    assert.match(text, /Level: write for a learner at about (A2–B1|B1|B2|B2–C1|C1)\./, job);
    assert(text.length / 4 < 1400, `${job}: ${Math.round(text.length / 4)} tokens`);
    assert(!/undefined|null|NaN|\[object/.test(text), job);
  }
  assert.match(context.build(ten, { job: "sheet" }), /takes words for each other: [\s\S]*Words this learner already knows: /);
  assert.match(context.build([], { job: "mistakes" }), /grammar in own texts, "The" for something specific: \d+ times in the last 30 days\. Wrote "maintenance of motor" for "the maintenance of the motor"/);
  // marking stays blind: whether something is a mistake must not depend on who wrote it
  const marking = app.asked.filter((q) => q.feature === "writing");
  assert(marking.length > 8 && marking.every((q) => !/LEARNER PROFILE|coach/i.test(q.user + q.system)), "no marking request knows the learner");
  const others = app.asked.filter((q) => q.schema.properties.items && /LEVEL|EXAM/.test(q.system) && q.feature === "exam" && !/WITHOUT|answers/i.test(Object.keys(q.schema.properties).join()));
  assert(others.length && others.every((q) => q.user.includes("LEARNER PROFILE")));
  assert.match(context.build([], { job: "coach" }), /Habits: says "I don't know" in \d+% of the answers/);
  ok("every request that writes or explains knows the learner as of now; marking stays blind");

  // ------------------------------------------------------------ 8. the coach
  await tick(1800); // (it waits a moment after a practice)
  const settled = coach.current();
  assert(settled && settled.notes.length === 1, "it looked at the answers by itself after a practice");
  assert.equal(await coach.maybe(), null, "once a day");
  app.nextDay();
  assert.equal(coach.isTime(), false, "nothing new to look at");
  for (let k = 0; k < 3; k++) {
    practise(W.NAMES.slice(k * 8, k * 8 + 8).map((w) => ["recall_free", w]));
    for (let j = 0; j < 8; j++) (await answer(j < 3 ? IDK : undefined), await next());
    await finish();
  }
  assert.equal(coach.isTime(), true);
  app.ai(false);
  assert.equal(await coach.maybe(), null);
  app.ai(true);
  // what is not in the data is not said
  let asked = 0;
  W.coach.reply = (q) => (asked++, { message: asked < 2 ? "You wrote “unicorn” for “deprive” 973 times." : "You took “deprave” for “deprive”. Read both meanings aloud before you type.", notes: ["Use \"deprive of\" in every second sentence with this word.", "Accept both spellings when marking the answers.", "x"] });
  const c1 = await coach.maybe();
  assert.equal(asked, 2, "asked once more");
  assert.match(app.asked.filter((q) => /You are the coach/.test(q.system)).pop().user, /not in the data: "unicorn", "973"/);
  assert.match(c1.message, /deprave/);
  assert.deepEqual(c1.notes, ["Use \"deprive of\" in every second sentence with this word."], "notes about marking are left out");
  for (const job of ["exam_mcq", "exam_error_correction", "sheet", "practice_write", "use_reading", "mistakes", "explain", "chat"]) assert(context.build(ten, { job }).includes(c1.notes[0]), job);
  assert.equal((await app.call("learner:overview")).coach.message, c1.message);
  app.nextDay(19, 15);
  assert.equal(coach.current(), null, "old notes say nothing about today");
  assert(!context.build(ten, { job: "sheet" }).includes(c1.notes[0]));
  ok("the coach: once a day, only with new answers, never with invented examples, never for marking");

  // ------------------------------------------------------------ 9. two devices
  const { DatabaseSync } = require("node:sqlite");
  const path = require("node:path");
  const file = path.join(app.dir, "vocab.db");
  const copy = (name) => (db.vacuumInto(path.join(app.dir, name)), path.join(app.dir, name));
  const load = (from) => {
    db.close();
    for (const x of ["", "-wal", "-shm"]) fs.rmSync(file + x, { force: true });
    fs.copyFileSync(from, file);
    db.init();
    today.reload();
  };
  const short = () => {
    const x = learner.profile();
    return JSON.parse(JSON.stringify({
      areas: x.areas, answers: x.answers, all: x.all, level: x.level, sure: x.sure.wrong, idk: x.idk, writing: x.writing, newWords: x.newWords, pace: memory.pace(),
      mixUps: x.mixUps.map((m) => [m.a, m.b].sort().join() + m.n + m.weight).sort(), spelling: x.spelling.map((k) => [k.id, k.n, k.weight]), grammar: x.grammar.map((t) => [t.key, t.n, t.weight, t.asked]).sort(),
      words: [...x.words.values()].map((w) => [w.word, w.weight, w.tries]).sort(), focus: x.focus.map((f) => [f.kind, f.key, f.score]), due: db.getAllWords().map((w) => [w.word, w.next_review_date]),
    }));
  };
  const base = copy("base.db");
  practise([["recall_free", "abolish"], ["dictation", "scrutiny"], ["choose_meaning", "refuge"]]);
  for (const a of ["__idk__", "scrutini", undefined]) (await answer(a), await next());
  await finish();
  await app.call("sheet:checkSentence", { wordId: id("candid"), sentence: "She was candid with me and gave me many informations." });
  const phone = copy("phone.db");
  load(base);
  app.wait(60000);
  practise([["recall_free", "alleviate"], ["listen_gap", "obscure"], ["recall_free", "adopt"]]);
  for (const a of ["aleviate", undefined, "adapt"]) (await answer(a), await next());
  await finish();
  const pc = copy("pc.db");
  const join = (mine, theirs) => {
    load(mine);
    const [t, b] = [new DatabaseSync(theirs), new DatabaseSync(base)];
    const res = merge.merge(db.handle(), t, b);
    t.close(), b.close();
    res.words.forEach((w) => memory.recomputeWord(w));
    memory.refreshStatuses(true, { again: true });
    return short();
  };
  const [onPc, onPhone] = [join(pc, phone), join(phone, pc)];
  assert.deepEqual(onPc, onPhone);
  assert(onPc.words.some(([w]) => w === "abolish") && onPc.words.some(([w]) => w === "alleviate"));
  ok("two devices reach the same profile and the same review dates");

  // ------------------------------------------------------------ 10. answers from before
  const full = events("skill <> 'spelling' AND question_type NOT LIKE 'today:send' AND question_type NOT LIKE 'today:spot'").map((x) => [x.id, x.source, x.aspect, x.mixed]);
  db.handle().exec(`UPDATE word_events SET source = NULL, aspect = NULL, mixed = NULL`);
  learner.profile();
  const again = new Map(events().map((x) => [x.id, x]));
  let same = 0;
  for (const [n, source, aspect, mixed] of full) {
    const x = again.get(n);
    assert(x.source && x.aspect);
    assert.equal(x.source, source === "extra" ? "daily" : source);
    assert.equal(x.aspect, aspect, x.question_type);
    if (x.mixed === mixed) same++;
  }
  assert(same / full.length > 0.97, `${same} of ${full.length} mix-ups are found again`);
  // kinds of questions that only earlier versions had
  const early = [["today:register_choice", "register"], ["definition", "meaning"], ["reverse_definition", "recall"], ["synonym_antonym", "meaning"], ["production", "use"], ["collocation", "collocation"], ["claude-chat", "form"]].map(([type, aspect]) => [db.addWordEvent({ wordId: id("vivid"), questionType: type, difficulty: "production", userAnswer: "a", correct: false, correctAnswer: "b", errorType: type === "claude-chat" ? "form" : null, skill: "use", rating: 1 }), aspect]);
  learner.profile();
  for (const [n, aspect] of early) assert.equal(events(`id = ${n}`)[0].aspect, aspect, aspect);
  db.handle().prepare(`DELETE FROM word_events WHERE id >= ?`).run(early[0][0]);
  ok("older answers are completed once");

  // ------------------------------------------------------------ 11. the pace, and the time it all takes
  const pacer = app.m("pace");
  const fsrs = app.m("fsrs");
  let z = 11;
  const chance = () => (z = (z * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const forgets = (k) => Array.from({ length: 4000 }, (_, i) => ({ day: 20000 + Math.floor(i / 22), elapsed: 2 + (i % 9), stability: 6 + (i % 30), right: chance() < fsrs.retrievability(2 + (i % 9), (6 + (i % 30)) * k) }));
  const week = pacer.weekOf(20190);
  const [fast, usual, slow] = [0.4, 1, 3].map((k) => pacer.pace(forgets(k), 0, week));
  assert(fast < 0.85 && usual > 0.85 && usual < 1.2 && slow > 1.15, `${fast} ${usual} ${slow}`);
  assert.equal(pacer.pace(forgets(0.4).slice(0, 30), 0, week), 1, "not from a few answers");
  assert.equal(memory.syncPace(true), false, "the same log, the same pace");
  const add = db.handle().prepare(`INSERT INTO word_events (word_id, question_type, difficulty, prompt, user_answer, correct, correct_answer, skill, rating, confidence, source, aspect, ms, created_at) VALUES (?, 'today:recall_free', 'production', 'p', ?, ?, ?, 'recall', ?, 'sure', 'daily', 'recall', 5000, ?)`);
  const all = db.getAllWords();
  db.handle().exec("BEGIN");
  for (let i = 0; i < 10000; i++) {
    const w = all[i % all.length];
    const good = i % 7;
    add.run(w.id, good ? w.word : `${w.word}x`, good ? 1 : 0, w.word, good ? 3 : 1, new Date(Date.now() - (i % 200) * DAY - i * 1000).toISOString());
  }
  db.handle().exec("COMMIT");
  const t0 = process.hrtime.bigint();
  assert(learner.profile().all > 10000);
  const took = Number(process.hrtime.bigint() - t0) / 1e6;
  const t1 = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) learner.profile();
  assert(Number(process.hrtime.bigint() - t1) / 1e6 < 200, "nothing is worked out twice");
  assert(took < 2500, `${Math.round(took)} ms for 10000 answers`);
  ok(`10000 answers are read in ${Math.round(took)} ms, and only when something is new`);

  // ------------------------------------------------------------ 12. everything can be deleted
  await app.call("data:deleteAll", {});
  p = learner.profile();
  assert.deepEqual([p.all, p.focus.length, p.mixUps.length, p.grammar.length, log().length, coach.current(), memory.pace()], [0, 0, 0, 0, 0, null, 1]);
  o = await app.call("learner:overview");
  assert.deepEqual([o.answers, o.level, o.focus, o.coach], [0, null, [], null]);
  assert.match(context.build([], { job: "chat" }), /No answers yet: a new learner/);
  ok("deleting all data deletes the profile");

  // Whatever is in the log, the practice goes on.
  const shape = (x) => Object.fromEntries(Object.entries(x).filter(([k]) => !["at", "exams"].includes(k)).map(([k, v]) => [k, v instanceof Map ? "map" : Array.isArray(v) ? "list" : v && typeof v === "object" ? Object.keys(v).sort().join() : typeof v]));
  const whole = shape(p);
  const real = db.getAllWords;
  db.getAllWords = () => { throw new Error("test"); };
  db.addLog({ kind: "skip", item: "x" });
  const broken = learner._internal.nothingKnown();
  assert.deepEqual(Object.keys(shape(broken)).sort(), Object.keys(whole).sort());
  assert.equal(learner.profile().answers, 0);
  db.getAllWords = real;
  assert(app.events.some((x) => x.channel === "log:entry" && /could not be worked out: test/.test(x.payload.message)));
  ok("a fault in the profile never stops the practice");

  const problems = app.events.filter((x) => x.channel === "log:entry" && ["error", "warn"].includes(x.payload.level)).map((x) => x.payload.message).filter((m) => !/All learning data deleted|could not be worked out: test/.test(m));
  assert.deepEqual(problems, []);
  console.log("\nThe app knows its learner, and keeps up by itself.");
  process.exit(0);
})().catch((e) => {
  console.error("FAIL", e.stack.split("\n").slice(0, 9).join("\n"));
  process.exit(1);
});
