const { app, BrowserWindow, ipcMain, dialog, shell, Notification } = require("electron");
const i18n = require("./i18n"); // v27: app language
i18n.patchDialogs(dialog);

// v27b: message boxes are drawn inside the app window, in the app's own style
// (renderer/dialog.js). The plain Windows box is only used when no app window
// is ready to show it. Resolves like dialog.showMessageBox: { response }.
let dialogSeq = 0;
function appDialog(win, opts) {
  const w = win && !win.isDestroyed() ? win : null;
  if (!w || w.webContents.isLoading() || w.webContents.isCrashed()) {
    return w ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts);
  }
  const id = ++dialogSeq;
  const req = {
    id,
    type: opts.type || "info",
    title: i18n.t(opts.title || ""),
    message: i18n.t(opts.message || ""),
    detail: i18n.t(opts.detail || ""),
    buttons: (opts.buttons || ["OK"]).map((b) => i18n.t(b)),
    defaultId: opts.defaultId,
    cancelId: opts.cancelId,
  };
  return new Promise((resolve) => {
    const finish = (response) => {
      ipcMain.removeListener("ui:dialog-reply", onReply);
      w.removeListener("closed", onClosed);
      resolve({ response });
    };
    const onReply = (_e, rid, response) => {
      if (rid === id) finish(Number.isInteger(response) ? response : opts.cancelId || 0);
    };
    const onClosed = () => finish(opts.cancelId || 0);
    ipcMain.on("ui:dialog-reply", onReply);
    w.once("closed", onClosed);
    if (w.isMinimized()) w.restore();
    if (!w.isVisible()) w.show();
    w.webContents.send("ui:dialog", req);
  });
}
const path = require("path");

// v21: the app is now called "Vomemocab". Electron names its data folder after the
// app, so keep using the folder from when it was "Vocab Trainer" — the words,
// history, settings and saved API keys all live there.
app.setPath("userData", path.join(app.getPath("appData"), "Vocab Trainer"));

const db = require("./db");
const keyStorage = require("./keyStorage");
const registry = require("./providers/registry");
const ai = require("./aiService");
const learnerContext = require("./learnerContext");
const learner = require("./learner");
const coach = require("./coach");
const memory = require("./memory");
const today = require("./today");
const usetasks = require("./usetasks");
const progress = require("./progress");
const logger = require("./logger");
const jobs = require("./jobs");
const prompts = require("./prompts");
const capture = require("./capture");
const tray = require("./tray");
const mistakes = require("./mistakes");
const recheck = require("./recheck");
const reports = require("./reports");
const examConfig = require("./examConfig");
const examEngine = require("./examEngine");
const examPlanner = require("./examPlanner");
const historyImport = require("./historyImport");
const pronunciation = require("./pronunciation");

let mainWindow;
let connectionPollTimer = null;
let isQuitting = false;

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function quitApp() {
  isQuitting = true;
  capture.teardown();
  tray.destroy();
  // v32: changes not yet in the account go up first (a few seconds at most).
  Promise.allSettled([require("./cloudSync").flush(), require("./logShare").flush()]).then(() => app.quit());
}

// Study sheets can be opened in their own wide windows (one per session).
const sheetWindows = new Map();

function openSheetWindow(sessionId) {
  const id = Number(sessionId);
  const existing = sheetWindows.get(id);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: "#12141a",
    title: "Study sheet — Vomemocab",
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "..", "renderer", "sheet-window.html"), { query: { session: String(id) } });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => sheetWindows.delete(id));
  sheetWindows.set(id, win);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 900,
    minHeight: 650,
    backgroundColor: "#12141a",
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  // Open external links in the real browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // Closing the window hides to the tray (so capture keeps working) unless the
  // user chose Quit.
  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  // Open study-sheet windows refresh themselves when their sheet is regenerated.
  if (channel.startsWith("sheet:")) {
    sheetWindows.forEach((w) => {
      if (!w.isDestroyed()) w.webContents.send(channel, payload);
    });
  }
}

// v23: tell the window while any AI call is waiting, so the mascot thinks.
ai.setBusyListener((state) => {
  broadcast("ai:busy", state);
  sheetWindows.forEach((w) => !w.isDestroyed() && w.webContents.send("ai:busy", state));
});

async function pollConnection(deep = false) {
  const status = await ai.checkConnection(deep);
  broadcast("connection:status", status);
  if (status.connected)
    markTexts()
      .catch((e) => logger.warn("today", `A saved text could not be marked: ${e.message}`))
      .then(() => recheck.step())
      .then((changed) => changed && broadcast("mistakes:changed"));
  return status;
}

function startConnectionPolling() {
  if (connectionPollTimer) clearInterval(connectionPollTimer);
  connectionPollTimer = setInterval(() => pollConnection(false), 30000);
}

function stopConnectionPolling() {
  if (connectionPollTimer) {
    clearInterval(connectionPollTimer);
    connectionPollTimer = null;
  }
}

// One AI operation at a time. If something is already running, warn the user
// (naming the running process) and refuse to start the new one.
function rejectIfBusy(whatUserWants) {
  if (!jobs.isBusy()) return null;
  const job = jobs.getCurrent();
  logger.warn(
    "jobs",
    `Blocked "${whatUserWants}" — still running: ${job.label}`,
    `The running process started at ${job.startedAt}. Wait for it to finish, then retry.`
  );
  appDialog(mainWindow, {
    type: "warning",
    buttons: ["OK"],
    title: "A process is still running",
    message: "A process is still running",
    detail:
      `The app is still working on:\n\n    ${job.label}\n\n` +
      `"${whatUserWants}" was NOT started. Wait for the current process to finish ` +
      `(watch the indicator in the top bar), then try again.`,
    noLink: true,
  });
  return { busy: true, job };
}

// Two-stage sheets (Phase 3): a word shows only its core card until it has
// been remembered on a later day (any skill succeeded after a gap of 1+ day).
// Words from the earlier chat history count as already met.
function sheetStages(sessionId) {
  const skills = memory.skillsByWord();
  const out = {};
  for (const w of db.getWordsBySession(sessionId)) {
    const rows = skills[w.id] || [];
    const unlocked = !!w.prior_json || rows.some((r) => (r.max_gap_success || 0) >= 1);
    const due = rows.map((r) => r.due).filter(Boolean).sort()[0] || null;
    out[w.word_lower] = { wordId: w.id, unlocked, nextReview: due, context: w.context || "", source: w.source_note || "" };
  }
  return out;
}

function formatSheet(sheetRow) {
  if (!sheetRow) return null;
  return { ...sheetRow, entries: JSON.parse(sheetRow.content) };
}

// ---------------------------------------------------------------- daily practice

/** Short texts written while the AI could not be reached: mark them and say so.
 *  Runs whenever the connection light finds the AI (every 30 seconds). */
async function markTexts(opts) {
  const r = await today.markWaitingTexts(opts);
  if (r.marked) {
    logger.ok("today", `Marked ${r.marked} text(s) written while the AI could not be reached.`);
    broadcast("today:textMarked", r.marked);
  }
  if (r.error && !r.offline) logger.warn("today", `A saved text could not be marked: ${r.error}`);
  return r;
}

async function prepareToday() {
  let marked = 0;
  let made = 0;
  try {
    marked = (await markTexts()).marked;
    made = (await today.prepare()).made;
    if (made) logger.ok("today", `New practice sentences and questions for ${made} word(s) are ready.`);
  } catch (e) {
    logger.warn("today", `Practice questions could not be made now: ${e.message}`);
  }
  return { marked, made };
}

// ---------------------------------------------------------------- sheet flow

function startSheetGeneration(sessionId, sessionName) {
  const label = `Generating study sheet for "${sessionName}"`;
  jobs.begin("sheet", label);
  logger.info("sheet", `${label} — started.`);

  return (async () => {
    try {
      const words = db.getWordsBySession(sessionId);
      if (!words.length) {
        logger.warn("sheet", `Session "${sessionName}" has no words — nothing to generate.`);
        return;
      }
      logger.info(
        "sheet",
        `Building learner profile and sending ${words.length} word(s) to ${ai.getConfig().modelId}…`
      );
      const ctx = learnerContext.build(words, { job: "sheet" });
      // Remember which model writes this sheet (the selection could change while it runs).
      const cfgNow = ai.getConfig();
      const meta = { modelId: cfgNow.modelId, providerLabel: String(registry.getProviderLabel(cfgNow.providerId) || "").split(" (")[0] };
      const contexts = Object.fromEntries(words.filter((w) => w.context).map((w) => [w.word, w.context]));
      const entries = await ai.generateStudySheet(words.map((w) => w.word), ctx, contexts);
      const sheet = db.saveSheet(sessionId, JSON.stringify(entries), meta);
      // Register (academic / neutral / informal) is kept on each word too.
      for (const e of entries) {
        const w = words.find((x) => x.word_lower === String((e && e.word) || "").toLowerCase().trim());
        if (w && e.register) db.updateWord(w.id, { register: e.register, register_note: e.registerNote || "" });
        if (w && e.frequencyBand)
          db.updateWord(w.id, { freq_band: Number(e.frequencyBand) || null, academic: e.academicWord ? 1 : 0, ielts_topic: e.ieltsTopic ? 1 : 0 });
      }
      logger.ok("sheet", `Study sheet for "${sessionName}" is ready (${entries.length} entries).`);
      broadcast("sheet:ready", { sessionId, sheet: { ...sheet, entries } });
    } catch (err) {
      logger.error("sheet", `Study sheet for "${sessionName}" FAILED: ${err.message}`);
      broadcast("sheet:error", { sessionId, error: err.message });
    } finally {
      jobs.end();
    }
    prepareToday(); // more sentences for the new words, in the background
  })();
}

// ----------------------------------------------------------------- exam flow

// Exams use the sectioned engine (examEngine.js): the app plans the exam,
// the AI writes each part, code checks every item, and code marks the
// multiple-choice answers. Old flat-format exams can still be opened and marked.

// Generate the exam for a plan the user has previewed (examPlanner.makePlan).
function startExamGeneration(planId, timeLimitEnabled) {
  const plan = examPlanner.getPlan(planId);
  if (!plan) return { error: "This exam preview has expired — please preview the exam again." };

  const label = `Writing exam (${plan.words.length} words)`;
  jobs.begin("exam-generate", label);
  logger.info("exam", `${label} — started, using ${ai.getConfig().modelId}.`);

  (async () => {
    try {
      const { questions, warnings } = await examEngine.generate(plan);
      const exam = db.createExamDraft({
        mode: plan.source,
        wordIds: plan.words.map((w) => w.id),
        questions,
        config: {
          size: plan.size,
          request: plan.request,
          difficulty: plan.difficulty,
          timeLimitEnabled: !!timeLimitEnabled,
          timeLimitMinutes: plan.suggestedLimit,
          warnings,
        },
      });
      examPlanner.dropPlan(planId);
      logger.ok("exam", `Exam #${exam.id} ready (${questions.length} questions).`);
      warnings.forEach((w) => logger.warn("exam", w));
      broadcast("exam:ready", { exam });
    } catch (err) {
      logger.error("exam", `Exam generation FAILED: ${err.message}`);
      broadcast("exam:error", { error: err.message });
    } finally {
      jobs.end();
    }
  })();

  return { started: true };
}

// The student reports a problem with one question, before or after marking. The
// report is stored, shown to the AI in future exams and sent to the app's maker. If the question itself was flawed (or the
// marking wrong) the item is voided: removed from the score, and the penalty
// it caused to the word and to the mistake pattern is taken back.

async function flagQuestion({ examId, questionIndex, reason, note, answer }) {
  const exam = db.getExamById(examId);
  if (!exam) return { ok: false, error: "Exam not found." };
  const q = exam.questions[questionIndex];
  if (!q) return { ok: false, error: "Question not found." };

  db.addFeedback({
    examId,
    questionIndex,
    section: q.section || q.type,
    reason,
    note,
    question: { prompt: q.prompt, options: q.options, word: q.word, answerKey: q.answerKey },
  });
  logger.info("exam", `Problem reported on exam #${examId}, question ${questionIndex + 1}: ${reason}. Future exams will avoid it.`);
  const marked = (exam.corrections || []).find((c) => c.questionIndex === questionIndex);
  const words = db.getWordsByIds(q.wordIds || (q.wordId != null ? [q.wordId] : []));
  const given = answer != null ? answer : (exam.answers || [])[questionIndex];
  const m = q.meta || {};
  const { sent } = await reports.add({
    place: "exam",
    reason,
    note,
    model: exam.model_used,
    about: {
      type: q.section || q.type,
      word: words.map((w) => w.word).join(", ") || q.word,
      meaning: words.map((w) => `${w.word}: ${examEngine.meaningOf(w)}`).join("; "),
      question: { situation: m.instruction, sentence: q.prompt, options: q.options, right: (marked && marked.correctAnswer) || q.answerKey, why: m.rule || m.whyCorrect },
      answer: given === examEngine.IDK ? "(I don't know)" : given,
      result: marked ? [marked.verdict, marked.explanation].filter(Boolean).join(" | ") : "not marked yet",
    },
  });
  return { ok: true, sent, voided: voidQuestion(examId, questionIndex, reason), exam: db.getExamById(examId) };
}

/** v48: something was finished, so the coach may have new answers to look at (coach.js). */
function lookAgain() {
  setTimeout(() => coach.maybe().then((c) => c && broadcast("coach:ready", { at: c.at })), 1500);
}

/** The learner wants to know more about a question: part of the learner's profile. */
function noteHelp(item, examId, questionIndex) {
  const exam = db.getExamById(examId);
  const q = exam && exam.questions[questionIndex];
  if (q) db.addLog({ kind: "help", source: "exam", item, wordId: q.wordId, n: questionIndex });
}

/** Take a marked question out of the score, with everything its answer caused. */
function voidQuestion(examId, questionIndex, reason) {
  const exam = db.getExamById(examId);
  let voided = false;
  const corrections = (exam.corrections || []).slice();
  const ci = corrections.findIndex((c) => c.questionIndex === questionIndex);
  if (ci >= 0 && !corrections[ci].voided) {
    const c = { ...corrections[ci], voided: true, voidReason: reason };
    corrections[ci] = c;
    voided = true;

    // Take back the penalty this item caused: the answer no longer counts,
    // and the word's memory is rebuilt without it.
    const verdict = c.verdict || (c.correct ? "correct" : "incorrect");
    try {
      const gone = db.voidEvents(examId, questionIndex);
      for (const e of gone) {
        const w = db.getWordById(e.word_id);
        if (!w) continue;
        const f = { times_tested: Math.max(0, w.times_tested - 1), times_correct: Math.max(0, w.times_correct - (e.correct ? 1 : 0)) };
        const n = e.error_type && `err_${e.error_type}`;
        if (n && w[n] > 0) f[n] = w[n] - 1;
        db.updateWord(w.id, f);
      }
      for (const id of new Set(gone.map((e) => e.word_id))) memory.recomputeWord(id);
    } catch (e) {
      logger.warn("memory", `Could not rebuild memory after voiding: ${e.message}`);
    }
    if (verdict !== "correct") {
      const key = c.patternKey;
      if (key) {
        try {
          db
            .handle()
            .prepare(`UPDATE mistake_patterns SET wrong_count = MAX(0, wrong_count - 1) WHERE key_lower = ?`)
            .run(String(key).replace(/\s+/g, " ").trim().toLowerCase());
        } catch (e) {
          /* best effort */
        }
      }
    }

    const byIndex = exam.questions.map((_, i) => corrections.find((x) => x.questionIndex === i) || null);
    if (exam.questions.some((x) => x.section)) {
      const { scorePercent } = examEngine.computeScore(exam.questions, byIndex);
      db.updateExamCorrections(examId, corrections, scorePercent);
    } else {
      const counted = corrections.filter((x) => !x.voided);
      const val = { correct: 1, partial: 0.5, incorrect: 0 };
      const pts = counted.reduce((s, x) => s + (val[x.verdict || (x.correct ? "correct" : "incorrect")] || 0), 0);
      db.updateExamCorrections(examId, corrections, counted.length ? Math.round((pts / counted.length) * 100) : 0);
    }
  }
  return voided;
}

// Numbers for the top of the Exam center.
function examOverview() {
  const words = db.getAllWords();
  const now = Date.now();
  const due = words.filter((w) => w.next_review_date && new Date(w.next_review_date).getTime() <= now).length;
  const fresh = words.filter((w) => !w.times_tested).length;
  const activePatterns = learner.patterns(500).length;
  const reports = db.getRecentFeedback(1000).length;
  return {
    totalWords: words.length,
    due,
    fresh,
    activePatterns,
    reports,
    difficulty: examPlanner.adaptiveDifficulty(),
  };
}

// Map the marker's error categories onto the word's four error counters.
function counterType(errorType) {
  if (!errorType || errorType === "none" || errorType === "spelling") return null;
  if (errorType === "grammar") return "form";
  if (errorType === "register") return "collocation";
  return errorType;
}

// A sentence whose mistake was corrected proves the word, also when something else
// went wrong in it: that is a mistake of its own (New mistakes).
function wordVerdict(q, r) {
  const about = ((r.check && r.check.edits) || []).some((e) => !e.given && String(e.word || "").toLowerCase() === String(q.word || "").toLowerCase());
  return q.section === "error_correction" && r.verdict === "partial" && r.fixed && !about ? "correct" : r.verdict;
}

// One graded item → the word's counters and the answer log. The memory model
// (skills, schedule, score) is NOT changed here: after the whole exam is
// marked, memory.recomputeWord() replays the log, so all items of one word and
// skill on the same day count as one review and the worst result counts.
function applyToWord({ wordId, verdict, difficulty, errorType, examId, q, questionIndex, answer, result, modelUsed, touched }) {
  const wordRow = db.getWordById(wordId);
  if (!wordRow) return;
  const idk = !!(result && result.idk);
  const counter = idk ? null : counterType(errorType);
  const fields = {
    times_tested: wordRow.times_tested + 1,
    times_correct: wordRow.times_correct + (verdict === "correct" ? 1 : 0),
  };
  const errField = counter ? `err_${counter}` : null;
  if (errField && verdict !== "correct" && errField in wordRow) fields[errField] = (wordRow[errField] || 0) + 1;
  db.updateWord(wordRow.id, fields);
  db.addWordEvent({
    wordId: wordRow.id,
    examId,
    questionType: q.section ? `${q.section}${q.focus ? ":" + q.focus : ""}` : q.type,
    source: "exam",
    aspect: learner.aspectOfQuestion(q),
    mixed: verdict === "incorrect" && !idk ? learner.mixedInExam(q, answer) : null,
    difficulty,
    prompt: q.prompt,
    userAnswer: idk ? "(I don't know)" : answer,
    correct: verdict === "correct",
    correctAnswer: result.correctAnswer,
    explanation: result.explanation,
    errorType: counter && errorType === "register" ? "register" : counter || (errorType === "spelling" ? "spelling" : null),
    modelUsed,
    skill: memory.skillForQuestion(q),
    rating: memory.ratingForVerdict(verdict),
    questionIndex,
    idk,
  });
  if (touched) touched.add(wordRow.id);
}

function startExamGrading(examId, answers) {
  const exam = db.getExamById(examId);
  if (!exam) return { error: "Exam not found." };

  // Save the answers immediately. If grading then fails for any reason, the
  // student's work is still on disk and is restored in the exam form.
  try {
    db.saveExamDraftAnswers(examId, answers);
  } catch (e) {
    logger.warn("exam", `Could not save draft answers: ${e.message}`);
  }

  const sectioned = exam.questions.some((q) => q.section);
  const label = `Marking exam #${examId} (${exam.questions.length} questions)`;
  jobs.begin("exam-grade", label);
  logger.info("exam", `${label} — started.`);

  (async () => {
    try {
      const examWords = db.getWordsByIds(exam.word_ids);
      const modelUsed = ai.getConfig().modelId;
      const wordUpdates = [];
      const touched = new Set();
      let results;
      let score;
      let summary;

      if (sectioned) {
        const graded = await examEngine.grade(exam, answers, examWords);
        results = graded.results;
        score = graded.scorePercent;
        summary = graded.summary;

        results.forEach((r) => {
          const q = exam.questions[r.questionIndex];
          const answer = answers[r.questionIndex];
          if (q.section === "writing" && Array.isArray(q.wordIds)) {
            q.wordIds.forEach((wid, k) => {
              const wr =
                (r.wordResults || []).find((x) => (x.word || "").toLowerCase() === (q.words[k] || "").toLowerCase()) ||
                { verdict: r.verdict, errorType: r.errorType };
              applyToWord({ wordId: wid, verdict: wr.verdict, difficulty: "production", errorType: wr.errorType, examId, q, questionIndex: r.questionIndex, answer, result: wr.note ? { ...r, explanation: wr.note } : r, modelUsed, touched });
            });
            // v22: mistakes not about the target words -> "New mistakes".
            try {
              if (r.check) r.otherIssues = mistakes.record({
                source: "exam",
                text: String(answer || "").trim(),
                check: r.check,
                focusErrors: (r.wordResults || []).filter((x) => x.verdict !== "correct").length,
              }).issues;
            } catch (e) {
              logger.warn("mistakes", `Could not save writing mistakes: ${e.message}`);
            }
          } else if (q.wordId != null) {
            applyToWord({ wordId: q.wordId, verdict: wordVerdict(q, r), difficulty: q.difficulty, errorType: r.errorType, examId, q, questionIndex: r.questionIndex, answer, result: r, modelUsed, touched });
            // v48: new mistakes in a sentence that was written again.
            if (q.section === "error_correction" && r.check) {
              try {
                const m = q.meta || {};
                r.otherIssues = mistakes.recordRewritten({ source: "exam", check: r.check, given: { wrong: m.errorText, right: m.correction }, wordId: q.wordId, word: q.word, aspect: learner.aspectOfQuestion(q) }).issues;
              } catch (e) {
                logger.warn("mistakes", `Could not save the mistakes of a sentence: ${e.message}`);
              }
            }
          }
          delete r.check;

          // Mistake-pattern memory.
          const pattern = examEngine.patternOf(q, r, answer);
          r.patternKey = pattern && wordVerdict(q, r) !== "correct" ? pattern.key : "";
          if (r.patternKey) db.recordPatternMistake(pattern);
          else if (pattern && q.section === "error_correction") db.recordPatternSuccess(pattern.key);
        });
      } else {
        // Legacy flat-format exam.
        const ctx = learnerContext.build([], { job: "exam_writing" });
        const plain = answers.map((a) => (a === examEngine.IDK ? "I don't know" : a));
        const grading = await ai.gradeExam(exam.questions, plain, ctx);
        results = grading.results;
        score = grading.overallScorePercent;
        summary = grading.summary;
        for (const r of results) {
          const q = exam.questions[r.questionIndex];
          if (!q || q.wordId == null) continue;
          const verdict = r.verdict || (r.correct ? "correct" : "incorrect");
          applyToWord({ wordId: q.wordId, verdict, difficulty: q.difficulty, errorType: r.errorType, examId, q, questionIndex: r.questionIndex, answer: answers[r.questionIndex], result: r, modelUsed, touched });
        }
      }

      // Memory model: one review per word and skill, worst result counts.
      for (const id of touched) {
        const w = memory.recomputeWord(id);
        if (w) wordUpdates.push(w);
      }

      let saved = db.saveExamGrading(examId, { answers, corrections: results, score, summary });
      // Questions that were reported while the exam was taken don't count.
      for (const f of db.getFeedbackForExam(examId)) voidQuestion(examId, f.question_index, f.reason);
      saved = db.getExamById(examId) || saved;
      score = saved.score;
      logger.ok("exam", `Exam #${examId} marked: ${score}%. Memory updated for ${wordUpdates.length} word(s), one review per skill per day.`);
      broadcast("exam:graded", { exam: saved, summary, wordUpdates });
      lookAgain();
    } catch (err) {
      logger.error("exam", `Marking exam #${examId} FAILED: ${err.message}`);
      // Hand the answers back so the form can be restored exactly as it was.
      broadcast("exam:gradeError", { examId, error: err.message, answers });
    } finally {
      jobs.end();
    }
  })();

  return { started: true };
}

// Renders the material the user is chatting about into plain text the model
// can read, and returns the relevant word rows for the learner profile.
function buildChatContext(contextType, contextId) {
  if (contextType === "sheet") {
    const session = db.getSessionById(contextId);
    const words = db.getWordsBySession(contextId);
    const sheetRow = db.getSheetBySession(contextId);
    let contextText = `Study sheet for session "${session ? session.name : contextId}". Words: ${words
      .map((w) => w.word)
      .join(", ")}.`;
    if (sheetRow) {
      contextText += "\nSheet contents (JSON):\n" + sheetRow.content;
    }
    return { contextText, words };
  }
  if (contextType === "exam") {
    const exam = db.getExamById(contextId);
    if (!exam) return { contextText: "", words: [] };
    const words = db.getWordsByIds(exam.word_ids);
    const lines = exam.questions.map((q, i) => {
      const ans = exam.answers ? exam.answers[i] : undefined;
      const corr = exam.corrections ? exam.corrections.find((c) => c.questionIndex === i) : null;
      const verdict = corr ? corr.verdict || (corr.correct ? "correct" : "incorrect") : null;
      const extra =
        (q.section === "mcq" || (q.section === "definitions" && q.options && q.options.length))
          ? `\n  options: ${q.options.join(" | ")}`
          : q.section === "error_correction"
          ? `\n  (this sentence contained one deliberate error: "${q.meta.errorText}" → "${q.meta.correction}")`
          : "";
      return (
        `Q${i + 1} [${q.section || q.type} / ${q.word}]: ${q.prompt}${extra}\n` +
        `  student answered: ${ans === examEngine.IDK ? "(chose \"I don't know\")" : ans ?? "(not answered)"}` +
        (corr ? `\n  verdict: ${verdict}; correct answer: ${corr.correctAnswer}; note: ${corr.explanation}` : "")
      );
    });
    const contextText =
      `A ${exam.mode} exam${exam.score != null ? `, scored ${exam.score}%` : ""}:\n` +
      lines.join("\n");
    return { contextText, words };
  }
  return { contextText: "", words: [] };
}

// ------------------------------------------------------------- IPC handlers

function registerIpcHandlers() {
  // ---- Providers / models / connection ----
  ipcMain.handle("providers:list", () => registry.listProviders());

  ipcMain.handle("providers:withKeys", () => keyStorage.providersWithKeys());

  ipcMain.handle("ai:config", () => ai.getConfig());

  const mayUse = (providerId) => providerId === "vomemocab" || require("./account").ownKey();
  const noOwnKey = () => ({ ok: false, error: require("./account").NO_OWN_KEY });
  ipcMain.handle("ai:saveKey", async (_evt, { providerId, apiKey }) => {
    if (!mayUse(providerId)) return noOwnKey();
    try {
      keyStorage.setKey(providerId, String(apiKey).trim());
      logger.info("settings", `API key saved for ${registry.getProviderLabel(providerId)}.`);
      return { ok: true };
    } catch (err) {
      logger.error("settings", `Saving API key failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle("ai:listModels", async (_evt, { providerId, baseUrl }) => {
    if (!mayUse(providerId)) return noOwnKey();
    logger.info("settings", `Fetching model list from ${registry.getProviderLabel(providerId)}…`);
    try {
      const models = await ai.listModels(providerId, baseUrl);
      logger.ok(
        "settings",
        `${registry.getProviderLabel(providerId)} offers ${models.length} usable models with this key.`
      );
      return { ok: true, models };
    } catch (err) {
      logger.error("settings", `Model list failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // Select provider+model, then PROVE it works with a real test request
  // before the light goes green.
  ipcMain.handle("ai:selectModel", async (_evt, { providerId, modelId, baseUrl }) => {
    if (!mayUse(providerId)) return noOwnKey();
    try {
      ai.setConfig({ providerId, modelId, baseUrl });
      logger.info(
        "settings",
        `Model selected: ${modelId} via ${registry.getProviderLabel(providerId)}. Verifying…`
      );
      const status = await pollConnection(true); // deep check — real generation
      if (status.connected) startConnectionPolling();
      else stopConnectionPolling();
      return { ok: status.connected, error: status.error, status };
    } catch (err) {
      logger.error("settings", `Selecting model failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle("ai:clearProviderKey", async (_evt, providerId) => {
    keyStorage.clearKey(providerId);
    logger.info("settings", `API key removed for ${registry.getProviderLabel(providerId)}.`);
    const cfg = ai.getConfig();
    if (cfg.providerId === providerId) {
      ai.clearConfig();
      stopConnectionPolling();
      broadcast("connection:status", {
        connected: false,
        error: "No AI model selected yet — open Settings.",
      });
    }
    return { ok: true };
  });

  // ---- v32: Vomemocab account (learning data kept in the account) ----
  const account = require("./account");
  const cloudSync = require("./cloudSync");
  const logShare = require("./logShare");
  ipcMain.handle("account:status", () => account.status());
  // v34: Free or Pro, and what was used today (asked again each time Settings opens).
  account.setHooks({
    onEnded: () => broadcast("account:status", account.status()),
    onPlanChange: () => {
      if (ai.followAccount()) pollConnection(true).then((st) => st.connected && startConnectionPolling());
      broadcast("account:status", account.status());
    },
  });
  ipcMain.handle("account:plan", async () => {
    if (account.isSignedIn()) await account.aiConfig(true).catch(() => {});
    return account.status();
  });
  ipcMain.handle("account:sendCode", async (_evt, email) => {
    try {
      return await account.sendCode(email);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  const logIn = async (how) => {
    try {
      const r = await how();
      // The AI that comes with the account, unless the user already chose one.
      if (!ai.isConfigured() || ai.getConfig().providerId === "vomemocab") {
        ai.setConfig({ providerId: "vomemocab", modelId: "server" });
        pollConnection(true).then((st) => st.connected && startConnectionPolling());
      } else account.aiConfig(true).catch(() => {});
      broadcast("account:status", account.status());
      logShare.send();
      cloudSync.check().catch(() => {});
      return r;
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };
  ipcMain.handle("account:verify", (_evt, { email, code }) => logIn(() => account.verifyCode(email, code)));
  ipcMain.handle("account:logIn", (_evt, { email, password }) => logIn(() => account.logIn(email, password)));
  ipcMain.handle("account:setPassword", async (_evt, password) => {
    try {
      const r = await account.setPassword(password);
      broadcast("account:status", account.status());
      return r;
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle("account:passwordLater", () => account.passwordLater());
  ipcMain.handle("account:signOut", async () => {
    await cloudSync.flush();
    await logShare.flush();
    const r = await account.signOut();
    logShare.forget();
    if (ai.getConfig().providerId === "vomemocab") pollConnection(false);
    broadcast("account:status", account.status());
    return r;
  });
  ipcMain.handle("account:syncNow", async () => {
    return cloudSync.check({ manual: true });
  });

  ipcMain.handle("connection:check", (_evt, opts) => pollConnection(!!(opts && opts.deep)));

  // ---- Jobs & log ----
  ipcMain.handle("job:current", () => jobs.getCurrent());
  ipcMain.handle("log:all", () => logger.all());
  // v36: something went wrong in a page itself (not in an AI call).
  ipcMain.handle("log:screen", (_evt, e) => {
    logger.error("screen", String((e && e.message) || "Unknown problem"), e && e.detail);
  });
  ipcMain.handle("log:clear", () => {
    logger.clear();
    return { ok: true };
  });

  // ---- Sessions & words ----
  ipcMain.handle("sessions:list", () => db.getSessions());

  ipcMain.handle("words:add", async (_evt, { sessionName, text }) => {
    const busy = rejectIfBusy("Add words / generate study sheet");
    if (busy) return busy;

    // One word per line (or comma-separated). A line may carry the sentence
    // where the word was met after a "|": "deprive | They were deprived of sleep."
    const raw = [];
    for (const line of String(text).split(/\n/)) {
      if (line.includes("|")) {
        const [w, ...rest] = line.split("|");
        const word = w.trim();
        const context = rest.join("|").trim();
        if (word) raw.push(context ? { word, context } : word);
      } else {
        line.split(",").map((w) => w.trim()).filter(Boolean).forEach((w) => raw.push(w));
      }
    }
    if (!raw.length) return { error: "No words found in the input." };

    const name =
      sessionName && sessionName.trim()
        ? sessionName.trim()
        : `Session — ${new Date().toLocaleString()}`;
    const session = db.createSession(name);
    const { added, skipped } = db.addWords(session.id, raw);
    logger.info(
      "words",
      `Added ${added.length} word(s) to "${name}"${skipped.length ? `, skipped ${skipped.length} duplicate(s)` : ""}.`
    );

    if (added.length) {
      startSheetGeneration(session.id, name);
      // Pre-generate pronunciation locally in the background (no network, not
      // job-gated) so the speaker buttons respond instantly.
      pronunciation.warm(added.map((w) => w.word)).catch(() => {});
    }
    return { session, added, skipped };
  });

  // Words come with their per-skill memory (strength, due date) for the screens.
  const withSkills = (rows) => {
    memory.refreshStatuses();
    const fresh = new Map(db.getAllWords().map((w) => [w.id, w]));
    const skills = memory.skillsByWord();
    return rows.map((w) => {
      const row = fresh.get(w.id) || w;
      const sk = skills[w.id] || [];
      return {
        ...row,
        skills: memory.describeSkills(sk),
        lapses: sk.reduce((n, r) => n + (r.lapses || 0), 0),
        problem: sk.reduce((n, r) => n + (r.lapses || 0), 0) >= progress.PROBLEM_LAPSES,
        value: progress.valueLabel(row),
        strength: memory.depthOf(sk),
      };
    });
  };
  ipcMain.handle("words:bySession", (_evt, sessionId) => withSkills(db.getWordsBySession(sessionId)));
  ipcMain.handle("words:all", () => withSkills(db.getAllWords()));
  ipcMain.handle("words:due", (_evt, limit) => db.getDueWords(limit || 20));
  ipcMain.handle("words:weak", (_evt, limit) => db.getWeakWords(limit || 20));
  // ---- Today (daily practice) ----
  ipcMain.handle("today:summary", () => ({
    ...today.summary(),
    job: jobs.getCurrent(),
    use: usetasks.status(),
    missingRegister: db.getAllWords().filter((w) => !w.register).length,
    missingValue: db.getAllWords().filter((w) => !w.freq_band).length,
    check: progress.checkStatus(),
  }));
  ipcMain.handle("today:audio", (_evt, itemId, opts) => today.itemAudio(itemId, opts || {}));
  // v37: new sentences and "Which would you send?" questions, and texts written
  // while the AI could not be reached. Quiet: it is tried again another time.
  ipcMain.handle("today:prepare", () => prepareToday());
  ipcMain.handle("today:texts", () => today.texts());
  ipcMain.handle("today:markTexts", () => markTexts({ now: true }));
  ipcMain.handle("today:skipListening", () => today.skipListening());
  ipcMain.handle("today:otherSituation", () => today.otherSituation());

  // ---- Weekly use tasks (reading, writing, speaking) ----
  ipcMain.handle("use:status", () => usetasks.status());
  ipcMain.handle("use:generate", async (_evt, kind) => {
    const busy = rejectIfBusy("Make this week's task");
    if (busy) return busy;
    const label = `Writing this week's ${usetasks.KINDS[kind] ? usetasks.KINDS[kind].label : "task"}`;
    jobs.begin("use", label);
    logger.info("use", `${label}…`);
    try {
      const r = await usetasks.generate(kind);
      if (r.ok) logger.ok("use", `${label}: ready.`);
      else if (r.error) logger.warn("use", r.error);
      return r;
    } catch (e) {
      logger.error("use", `${label} FAILED: ${e.message}`);
      return { error: e.message };
    } finally {
      jobs.end();
    }
  });
  ipcMain.handle("use:submit", async (_evt, { kind, answers, text }) => {
    if (kind !== "reading") {
      const busy = rejectIfBusy("Mark your answer");
      if (busy) return busy;
      jobs.begin("use", "Marking your answer");
    }
    try {
      const r = await usetasks.submit(kind, { answers, text });
      if (!r.error) lookAgain();
      return r;
    } catch (e) {
      logger.error("use", `Marking FAILED: ${e.message}`);
      return { error: `Could not mark your answer: ${e.message}. Try again.` };
    } finally {
      if (kind !== "reading") jobs.end();
    }
  });
  ipcMain.handle("use:discard", (_evt, kind) => usetasks.discard(kind));

  // ---- v22: New mistakes (writing mistakes beyond the tested word) ----
  const aiJob = async (type, label, fn) => {
    const busy = rejectIfBusy(label);
    if (busy) return busy;
    jobs.begin(type, label);
    logger.info("mistakes", `${label}…`);
    try {
      const r = await fn();
      if (r && r.error) logger.warn("mistakes", r.error);
      else logger.ok("mistakes", `${label}: done.`);
      return r;
    } catch (e) {
      logger.error("mistakes", `${label} FAILED: ${e.message}`);
      return { error: e.message };
    } finally {
      jobs.end();
    }
  };
  ipcMain.handle("mistakes:overview", () => mistakes.overview());
  ipcMain.handle("mistakes:dismiss", (_evt, id) => mistakes.dismiss(id));
  ipcMain.handle("mistakes:closeReport", () => recheck.closeReport());
  ipcMain.handle("mistakes:analyse", () => aiJob("mistakes", "Analysing your mistakes", () => mistakes.analyse()));
  ipcMain.handle("mistakes:makeSheet", (_evt, topicId) => aiJob("mistakes", "Writing a study sheet for a mistake topic", () => mistakes.makeSheet(topicId)));
  ipcMain.handle("mistakes:getSheet", (_evt, topicId) => mistakes.getSheet(topicId));
  ipcMain.handle("mistakes:addWord", (_evt, word) => {
    const r = mistakes.addWordToInbox(word);
    if (r.result === "added") broadcast("inbox:changed", { count: db.getPendingCount() });
    return r;
  });
  ipcMain.handle("fix:plan", () => mistakes.fixPlan());
  ipcMain.handle("fix:get", () => mistakes.fixGet());
  ipcMain.handle("fix:start", (_evt, topicIds) => aiJob("fix-generate", "Writing your Fix my mistakes exam", () => mistakes.fixStart(topicIds)));
  ipcMain.handle("fix:answer", async (_evt, p) => {
    try {
      return await mistakes.fixAnswer(p || {});
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle("fix:next", () => {
    const r = mistakes.fixNext();
    if (r.session && r.session.finished) lookAgain();
    return r;
  });
  ipcMain.handle("fix:discard", () => mistakes.fixDiscard());

  // ---- Progress: what you really keep (Phase 5) ----
  ipcMain.handle("progress:metrics", () => progress.metrics());
  ipcMain.handle("progress:checkStatus", () => progress.checkStatus());
  ipcMain.handle("progress:startCheck", () => progress.startCheck());
  ipcMain.handle("progress:submitCheck", (_evt, answers) => {
    const r = progress.submitCheck(answers);
    if (r.result) logger.ok("progress", `Retention check: ${r.result.correct} of ${r.result.total} recalled (${r.result.rate}%).`);
    return r;
  });
  ipcMain.handle("progress:problems", () => progress.problemWords());
  ipcMain.handle("progress:help", async (_evt, wordId) => {
    try {
      return await progress.freshHelp(Number(wordId));
    } catch (e) {
      logger.error("progress", `Fresh explanation failed: ${e.message}`);
      return { error: `Could not get a fresh explanation: ${e.message}` };
    }
  });
  ipcMain.handle("progress:fillValue", async () => {
    try {
      const r = await progress.fillValue();
      if (r.filled) logger.ok("progress", `Word value (frequency, academic, IELTS topic) added for ${r.filled} word(s).`);
      return r;
    } catch (e) {
      return { filled: 0, error: e.message };
    }
  });
  ipcMain.handle("use:fillRegister", async () => {
    try {
      const r = await usetasks.fillRegister();
      if (r.filled) logger.ok("use", `Register (academic / neutral / informal) added for ${r.filled} word(s).`);
      return r;
    } catch (e) {
      logger.warn("use", `Could not add register: ${e.message}`);
      return { filled: 0, error: e.message };
    }
  });
  // ---- "Something is wrong with this question" (exams: exam:flag) ----
  ipcMain.handle("report:question", async (_evt, { place, reason, note, itemId, kind, n } = {}) => {
    const r =
      place === "today" ? today.report({ itemId, reason })
      : place === "mistakes" ? mistakes.fixReport({ itemId })
      : place === "check" ? progress.reportCheck(itemId)
      : place === "week" ? { about: usetasks.about(kind, n) }
      : {};
    if (!r.about) return { error: r.error || "This question is out of date.", session: r.session };
    const { about, ...rest } = r;
    const { sent } = await reports.add({ place, reason, note, about, model: ai.getConfig().modelId });
    return { ok: true, sent, ...rest };
  });

  ipcMain.handle("today:start", () => {
    const r = today.start();
    prepareToday(); // the questions of Part 4, while the first parts are done
    return r;
  });
  ipcMain.handle("today:answer", (_evt, payload) => today.answer(payload || {}));
  // v26: the language being learned (one database each) and its voice.
  ipcMain.handle("app:version", () => require("./version"));
  ipcMain.handle("lang:info", () => ({ ...require("./lang").info(), languages: require("./lang").list() }));
  // v27: the app language (menus, buttons, AI explanations), shared by every learning language.
  ipcMain.handle("lang:dict", () => i18n.dict());
  const restart = () =>
    setTimeout(() => {
      try {
        pronunciation.shutdown(); // stop the voice engine before the restart
      } catch (e) {
        /* ignore */
      }
      app.relaunch();
      app.exit(0);
    }, 400);
  ipcMain.handle("lang:setUi", (_evt, code) => {
    const L = require("./lang");
    if (code === L.uiLanguage()) return { ok: true, same: true };
    try {
      L.setUiLanguage(code);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    logger.info("app", `Switching the app language to ${L.UI_LANGS[code].name}; restarting.`);
    restart();
    return { ok: true };
  });
  ipcMain.handle("lang:set", (_evt, code) => {
    const L = require("./lang");
    if (code === L.active()) return { ok: true, same: true };
    try {
      L.setActive(code);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    logger.info("app", `Switching the learning language to ${L.profile(code).name}; restarting.`);
    restart();
    return { ok: true };
  });
  // v47: the two questions for a new user (firststart.js): the language to
  // practise and the language of the menus. Asked once, and never of somebody
  // who has words, an account on this device, or knows the app already.
  ipcMain.handle("start:ask", (_evt, known) => {
    const L = require("./lang");
    if (L.getGlobal("start_asked")) return false;
    const isNew = !known && !db.getAllWords().length && !db.getPendingCount() && !require("./account").isSignedIn() && L.learning().length < 2;
    if (!isNew) L.setGlobal("start_asked", true);
    return isNew;
  });
  ipcMain.handle("start:choose", (_evt, { learn, ui } = {}) => {
    const L = require("./lang");
    const change = (learn && learn !== L.active()) || (ui && ui !== L.uiLanguage());
    if (learn && learn !== L.active()) {
      L.setActive(learn);
      L.setLearning([learn]); // (the other language was never begun)
    }
    if (ui && ui !== L.uiLanguage()) L.setUiLanguage(ui);
    L.setGlobal("start_asked", true);
    logger.info("app", `First start: learning ${L.profile(learn || L.active()).name}, menus in ${L.UI_LANGS[L.uiLanguage()].name}.`);
    if (change) restart();
    return { restart: !!change };
  });
  // ---- v31: backup file (moves the learning data between the PC and the phone) ----
  let pendingBackup = null;
  ipcMain.handle("backup:export", async () => {
    const backup = require("./backup");
    try {
      const data = backup.make();
      if (process.platform === "web") return { ok: true, name: backup.fileName(), data };
      const r = await dialog.showSaveDialog(mainWindow, {
        title: i18n.t("Save a backup"),
        defaultPath: path.join(app.getPath("documents"), backup.fileName()),
        filters: [{ name: i18n.t("Vomemocab backup"), extensions: ["json"] }],
      });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      require("fs").writeFileSync(r.filePath, data);
      logger.ok("app", `Backup saved: ${r.filePath}`);
      return { ok: true, path: r.filePath };
    } catch (e) {
      logger.error("app", `Saving a backup failed: ${e.message}`, logger.errDetail(e));
      return { ok: false, error: e.message };
    }
  });
  // Step 1: read and check the file (nothing is changed yet).
  ipcMain.handle("backup:open", async (_evt, payload) => {
    const backup = require("./backup");
    let text = payload && payload.text;
    try {
      if (text == null) {
        const r = await dialog.showOpenDialog(mainWindow, {
          title: i18n.t("Open a backup"),
          properties: ["openFile"],
          filters: [{ name: i18n.t("Vomemocab backup"), extensions: ["json"] }],
        });
        if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
        text = require("fs").readFileSync(r.filePaths[0], "utf8");
      }
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const check = backup.inspect(text);
    if (!check.ok) return check;
    pendingBackup = text;
    const L = require("./lang");
    const languages = Object.keys(L.PROFILES).filter((c) => check.names.includes(path.basename(L.dbFile(c)))).map((c) => L.PROFILES[c].name);
    return { ok: true, created: check.created, languages };
  });
  // Step 2: replace this device's learning data with it, then restart.
  ipcMain.handle("backup:restore", () => {
    if (!pendingBackup) return { ok: false, error: "Open a backup file first." };
    const busy = rejectIfBusy("Restore a backup");
    if (busy) return busy;
    const r = require("./backup").restore(pendingBackup);
    pendingBackup = null;
    if (!r.ok) return r;
    logger.info("app", "Backup restored; restarting.");
    setTimeout(() => {
      try {
        pronunciation.shutdown();
      } catch (e) {
        /* ignore */
      }
      app.relaunch();
      app.exit(0);
    }, 400);
    return { ok: true };
  });
  ipcMain.handle("voice:status", () => pronunciation.voiceStatus());
  ipcMain.handle("voice:download", async (_evt, id) => {
    try {
      let last = -1;
      await pronunciation.downloadVoice(id, (p) => {
        const pct = Math.floor(p * 100);
        if (pct !== last) {
          last = pct;
          broadcast("voice:progress", { id, pct });
        }
      });
      return { ok: true, status: pronunciation.voiceStatus() };
    } catch (e) {
      logger.error("audio", `The voice download failed: ${e.message}`);
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle("today:draft", (_evt, payload) => today.saveDraft(payload || {}));
  ipcMain.handle("ai:busy", () => ai.busyState());
  ipcMain.handle("today:next", () => {
    const r = today.next();
    if (r.session && (r.session.paused || r.session.finished)) lookAgain();
    return r;
  });
  // v48: what the learner's profile says, and a round that trains one need of it.
  ipcMain.handle("learner:overview", () => learner.overview());
  ipcMain.handle("learner:train", (_evt, need) => today.startFocus(need));
  ipcMain.handle("today:getSettings", () => today.getSettings());
  // Words without a study sheet can't be practised on the Today screen.
  // Write the missing sheets one session after another, in the background.
  ipcMain.handle("today:writeMissingSheets", (_evt, sessionIds) => {
    const busy = rejectIfBusy("Write the missing study sheets");
    if (busy) return busy;
    const ids = Array.from(new Set((sessionIds || []).map(Number))).filter((id) => db.getSessionById(id));
    if (!ids.length) return { started: false };
    logger.info("today", `Writing study sheets for ${ids.length} session(s) so their words can be practised.`);
    (async () => {
      for (const id of ids) {
        const sess = db.getSessionById(id);
        if (!sess) continue;
        if (jobs.isBusy()) {
          logger.warn("today", "Stopped writing the missing sheets: another process started.");
          break;
        }
        await startSheetGeneration(id, sess.name);
      }
      broadcast("today:sheetsDone", { sessions: ids.length });
    })();
    return { started: true, sessions: ids.length };
  });
  ipcMain.handle("today:setSettings", (_evt, s) => today.setSettings(s || {}));

  ipcMain.handle("stats:overall", () => {
    memory.refreshStatuses();
    return db.getOverallStats();
  });

  // ---- Sheets ----
  ipcMain.handle("sheet:bySession", (_evt, sessionId) => {
    const sheet = formatSheet(db.getSheetBySession(sessionId));
    if (sheet) sheet.stages = sheetStages(sessionId);
    return sheet;
  });
  // The learner's own sentence on an unlocked study sheet, marked by the AI.
  ipcMain.handle("sheet:checkSentence", (_evt, { wordId, sentence }) => today.markOwnSentence(Number(wordId), sentence));
  ipcMain.handle("sheet:openWindow", (_evt, sessionId) => {
    openSheetWindow(sessionId);
    return { ok: true };
  });
  ipcMain.handle("sheet:getNotes", (_evt, sessionId) => db.getSessionNotes(sessionId));
  ipcMain.handle("sheet:setNotes", (_evt, { sessionId, notes }) => {
    db.setSessionNotes(sessionId, notes);
    return { ok: true };
  });
  ipcMain.handle("sheet:regenerate", (_evt, sessionId) => {
    const busy = rejectIfBusy("Regenerate study sheet");
    if (busy) return busy;
    const session = db.getSessionById(sessionId);
    if (!session) return { error: "Session not found." };
    startSheetGeneration(sessionId, session.name);
    return { started: true };
  });

  // ---- Exams (fire-and-forget: work continues even if the user changes tabs;
  //      results arrive via exam:ready / exam:graded broadcasts) ----
  ipcMain.handle("exam:plan", (_evt, req) => {
    try {
      memory.refreshStatuses();
      return examPlanner.makePlan(req);
    } catch (err) {
      logger.error("exam", `Planning the exam failed: ${err.message}`);
      return { error: err.message };
    }
  });
  ipcMain.handle("exam:overview", () => {
    memory.refreshStatuses();
    return examOverview();
  });
  ipcMain.handle("exam:generate", async (_evt, { planId, timeLimitEnabled }) => {
    const busy = rejectIfBusy("Generate exam");
    if (busy) return busy;
    // v34: an exam that today's AI cannot finish is not started.
    const plan = examPlanner.getPlan(planId);
    const why = plan ? await account.whyNot("exam", examEngine.estimate(plan)) : "";
    if (why) return { error: why };
    return rejectIfBusy("Generate exam") || startExamGeneration(planId, timeLimitEnabled);
  });
  ipcMain.handle("exam:flag", (_evt, payload) => flagQuestion(payload));
  // v28: "Explain more" on the answer sheet (AI, made once per question, then kept)
  ipcMain.handle("exam:explainMore", async (_evt, { examId, questionIndex, refresh }) => {
    noteHelp("explain", examId, questionIndex);
    const r = await examEngine.explainMore(examId, questionIndex, { refresh: !!refresh });
    if (!r.ok) logger.warn("exam", `"Explain more" failed for exam #${examId}, question ${questionIndex + 1}: ${r.error}`);
    else if (!r.cached) logger.ok("exam", `Explained question ${questionIndex + 1} of exam #${examId} in full.`);
    return r;
  });
  ipcMain.handle("exam:feedback", (_evt, examId) => db.getFeedbackForExam(examId));

  ipcMain.handle("exam:getConfig", () => examConfig.getConfig());
  ipcMain.handle("exam:configMeta", () => ({
    presets: examConfig.PRESETS,
    sections: examConfig.SECTIONS,
    default: examConfig.DEFAULT_CONFIG,
  }));
  ipcMain.handle("exam:setConfig", (_evt, config) => examConfig.setConfig(config));

  ipcMain.handle("exam:submit", (_evt, { examId, answers }) => {
    const busy = rejectIfBusy("Grade exam");
    if (busy) return busy;
    return startExamGrading(examId, answers);
  });

  ipcMain.handle("exam:list", () => db.getExams());
  ipcMain.handle("exam:get", (_evt, id) => db.getExamById(id));
  // Answers are saved continuously while the student types, so switching tabs
  // (or closing the app) in the middle of an exam never loses them.
  ipcMain.handle("exam:saveDraft", (_evt, { examId, answers }) => {
    try {
      const exam = db.getExamById(examId);
      if (!exam || exam.status !== "draft") return { ok: false };
      db.saveExamDraftAnswers(examId, answers);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  // When a timed exam was first opened, so the clock keeps running correctly
  // across tab switches instead of restarting from the full time.
  ipcMain.handle("exam:timerStart", (_evt, examId) => {
    const key = `exam_started_${Number(examId)}`;
    let started = db.getSetting(key);
    if (!started) {
      started = new Date().toISOString();
      db.setSetting(key, started);
    }
    return started;
  });
  ipcMain.handle("exam:latestDraft", () => {
    const exams = db.getExams();
    const draft = exams.find((e) => e.status === "draft");
    return draft ? db.getExamById(draft.id) : null;
  });
  ipcMain.handle("exam:delete", (_evt, ids) => {
    const list = Array.isArray(ids) ? ids : [ids];
    db.deleteExams(list);
    logger.info("data", `Deleted ${list.length} exam record(s).`);
    return { ok: true };
  });
  ipcMain.handle("session:delete", (_evt, ids) => {
    const list = Array.isArray(ids) ? ids : [ids];
    const r = db.deleteSessions(list);
    try {
      today.dropWords(r.wordIds);
    } catch (e) {
      /* today's practice is rebuilt tomorrow anyway */
    }
    logger.info("data", `Deleted ${list.length} session(s); ${r.returned} word(s) went back to the Inbox.`);
    broadcast("inbox:changed", { count: db.getPendingCount() });
    return { ok: true, returned: r.returned };
  });
  // v30: take single words out of their session — back to the Inbox
  ipcMain.handle("word:toInbox", (_evt, ids) => {
    const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
    try {
      const r = db.removeWordsToInbox(list);
      try {
        today.dropWords(r.wordIds || []);
      } catch (e) {
        /* ignore */
      }
      logger.info("data", `Moved ${r.removed} word(s) back to the Inbox${r.emptiedSessions.length ? `; ${r.emptiedSessions.length} empty session(s) removed` : ""}.`);
      broadcast("inbox:changed", { count: db.getPendingCount() });
      return { ok: true, ...r };
    } catch (e) {
      logger.error("data", `Could not move the word(s) back to the Inbox: ${e.message}`);
      return { ok: false, error: e.message };
    }
  });

  // ---- Chat (ask-a-question about a sheet or exam) ----
  ipcMain.handle("chat:history", (_evt, { contextType, contextId }) =>
    db.getChatMessages(contextType, contextId)
  );
  ipcMain.handle("chat:clear", (_evt, { contextType, contextId }) => {
    db.clearChat(contextType, contextId);
    return { ok: true };
  });
  ipcMain.handle("chat:send", async (_evt, { contextType, contextId, message }) => {
    try {
      const { contextText, words } = buildChatContext(contextType, contextId);
      const ctx = learnerContext.build(words, { job: "chat" });
      const history = db.getChatMessages(contextType, contextId);

      db.addChatMessage({ contextType, contextId, role: "user", content: message });
      logger.info("chat", `Question about ${contextType} #${contextId} sent to ${ai.getConfig().modelId}.`);

      const reply = await ai.chat({ contextText, learnerContext: ctx, history, userMessage: message });
      const modelUsed = ai.getConfig().modelId;
      const saved = db.addChatMessage({ contextType, contextId, role: "assistant", content: reply, modelUsed });
      return { ok: true, reply: saved };
    } catch (err) {
      logger.error("chat", `Chat failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // ---- Editable prompts & standing notes ----
  ipcMain.handle("prompts:describe", () => prompts.describe());
  ipcMain.handle("prompts:set", (_evt, { key, text }) => {
    prompts.setPrompt(key, text);
    logger.info("settings", `Custom prompt saved for "${key}".`);
    return { ok: true };
  });
  ipcMain.handle("prompts:reset", (_evt, key) => {
    prompts.resetPrompt(key);
    logger.info("settings", `Prompt "${key}" reset to default.`);
    return { ok: true, value: require("./lang").adaptSystem(prompts.getPrompt(key)) };
  });
  ipcMain.handle("notes:get", () => prompts.getStandingNotes());
  ipcMain.handle("notes:set", (_evt, text) => {
    prompts.setStandingNotes(text);
    logger.info("settings", "Standing notes updated.");
    return { ok: true };
  });
  ipcMain.handle("profile:preview", (_evt, scope) => learnerContext.preview(scope));

  // ---- Pronunciation (offline: bundled Piper voices + IPA dictionaries) ----
  ipcMain.handle("pron:audio", (_evt, { word, accent, refresh }) =>
    pronunciation.getAudio(word, accent, { refresh: !!refresh })
  );
  ipcMain.handle("pron:ipa", (_evt, { word, accent }) => pronunciation.getIpa(word, accent));
  ipcMain.handle("pron:settings", () => ({
    accent: pronunciation.getAccent(),
    accents: pronunciation.listAccents(),
    available: pronunciation.isAvailable(),
  }));

  // ---- Inbox (captured words) ----
  ipcMain.handle("inbox:list", () =>
    db.getPendingWords().map((p) => ({ ...p, value: p.needs_pick ? null : progress.valueLabel(p) }))
  );
  // Rate inbox words that have no value tag yet (in the background).
  ipcMain.handle("inbox:fillValue", () => rateInbox());
  ipcMain.handle("inbox:count", () => db.getPendingCount());
  ipcMain.handle("inbox:delete", (_evt, ids) => {
    const list = Array.isArray(ids) ? ids : [ids];
    db.deletePendingWords(list);
    return { ok: true };
  });
  // Turn selected inbox words into a real learning session (same flow as
  // manually added words), then remove them from the inbox.
  ipcMain.handle("inbox:update", (_evt, payload) => {
    const r = db.updatePending(Number(payload && payload.id), payload || {});
    if (r.ok) broadcast("inbox:changed");
    if (r.ok && payload.word) pronunciation.warm([r.row.word]).catch(() => {}); // a word picked from a sentence
    return r;
  });
  // v31: text from the phone's Paste button or a Shortcut link (?add=...).
  // A word or short phrase becomes an Inbox word; a sentence waits for a pick.
  ipcMain.handle("inbox:addText", (_evt, { text, source, note }) => {
    const captureText = require("./captureText");
    const word = captureText.cleanCandidate(String(text || ""));
    const sentence = word ? null : captureText.sentenceCandidate(String(text || ""));
    if (!word && !sentence) return { result: "invalid" };
    const r = word ? db.addPendingWord(word, source || "pasted") : db.addPendingSentence(sentence, source || "pasted");
    if (r === "added") {
      if (note && sentence) {
        const row = db.getPendingWords().find((p) => p.needs_pick && p.context === sentence);
        if (row) db.updatePending(row.id, { sourceNote: note });
      }
      logger.ok("capture", word ? `Added "${word}" to the inbox.` : `Added a sentence to the inbox: "${sentence.slice(0, 60)}…"`);
      if (word) {
        pronunciation.warm([word]).catch(() => {});
        rateInbox().catch(() => {});
      }
    }
    broadcast("inbox:changed");
    return { result: r, kind: word ? "word" : "sentence", text: word || sentence };
  });

  ipcMain.handle("inbox:toSession", (_evt, { ids, sessionName }) => {
    const busy = rejectIfBusy("Create session from inbox");
    if (busy) return busy;

    const rows = db.getPendingByIds(ids);
    if (!rows.length) return { error: "No inbox words selected." };
    if (rows.some((r) => r.needs_pick)) return { error: "Pick the word to learn in each selected sentence first (click it)." };
    const words = rows.map((r) => ({ word: r.word, context: r.context, source: r.source_note }));

    const name =
      sessionName && sessionName.trim()
        ? sessionName.trim()
        : `Collected — ${new Date().toLocaleDateString()}`;
    const session = db.createSession(name);
    const { added, skipped } = db.addWords(session.id, words);
    if (!added.length) {
      db.deleteSessions([session.id]); // nothing new in it: no empty session
      return { error: skipped.length === 1 ? `"${skipped[0]}" is already in your library.` : "These words are already in your library." };
    }
    // Keep the value tag the word already had in the inbox.
    for (const w of added) {
      const r = rows.find((x) => x.word_lower === w.word_lower);
      if (r && r.freq_band) db.updateWord(w.id, { freq_band: r.freq_band, academic: r.academic ? 1 : 0, ielts_topic: r.ielts_topic ? 1 : 0 });
    }
    db.deletePendingWords(rows.map((r) => r.id)); // chosen words leave the inbox
    logger.info("inbox", `Created session "${name}" from ${added.length} captured word(s).`);

    if (added.length) {
      startSheetGeneration(session.id, name);
      pronunciation.warm(added.map((w) => w.word)).catch(() => {});
    }
    broadcast("inbox:changed");
    return { session, added, skipped };
  });

  // ---- Capture settings ----
  ipcMain.handle("capture:get", () => ({
    enabled: capture.isEnabled(),
    hotkey: capture.getHotkey(),
    default: capture.DEFAULT_HOTKEY,
  }));
  ipcMain.handle("capture:setEnabled", (_evt, enabled) => {
    capture.setEnabled(enabled);
    tray.refresh({ onOpen: showWindow, onQuit: quitApp });
    return { ok: true, enabled: capture.isEnabled() };
  });
  ipcMain.handle("capture:setHotkey", (_evt, accelerator) => {
    const res = capture.setHotkey(accelerator);
    tray.refresh({ onOpen: showWindow, onQuit: quitApp });
    return res;
  });

  // ---- Import the vocabulary history from the Claude chat ----
  ipcMain.handle("history:importStatus", () => historyImport.status());
  ipcMain.handle("history:import", () => {
    const busy = rejectIfBusy("Import chat history");
    if (busy) return busy;
    try {
      const res = historyImport.run();
      logger.ok(
        "data",
        `Imported chat history: ${res.sessions} sessions, ${res.wordsAdded} new words, ` +
          `${res.wordsExisting} already in the app, ${res.patterns} mistake patterns.`
      );
      if (res.newWords && res.newWords.length) pronunciation.warm(res.newWords).catch(() => {});
      // Imported words get an estimated starting memory and are rebuilt.
      try {
        memory.migrate({ force: true, logger });
      } catch (e) {
        logger.error("memory", `Rebuilding the memory model after the import failed: ${e.message}`);
      }
      return { ok: true, ...res };
    } catch (err) {
      logger.error("data", `Import failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  // ---- Danger zone ----
  ipcMain.handle("data:deleteAll", async (_evt, { alsoKeys }) => {
    const stats = db.getOverallStats();
    const detail =
      `This permanently deletes ALL of your learning data:\n\n` +
      `• ${stats.totalWords} words and their mastery scores\n` +
      `• every study sheet\n` +
      `• all ${stats.gradedExams} completed exams and their corrections\n` +
      `• your entire answer history and weakness profile\n` +
      (alsoKeys ? `• your saved API keys and selected model\n` : "") +
      `\nThis cannot be undone. There is no backup.`;

    const { response } = await appDialog(mainWindow, {
      type: "warning",
      buttons: ["Cancel", "Delete everything"],
      defaultId: 0,
      cancelId: 0,
      title: "Delete all app memory?",
      message: "Delete all app memory?",
      detail,
      noLink: true,
    });

    if (response !== 1) return { ok: false, cancelled: true };

    db.deleteAllData();
    try {
      mistakes.clearAll();
    } catch (e) {
      /* tables may not exist yet */
    }
    memory.syncPace(true);
    logger.warn("data", "All learning data deleted by user.");
    if (alsoKeys) {
      keyStorage.clearAllKeys();
      ai.clearConfig();
      stopConnectionPolling();
      logger.warn("data", "All API keys and the model selection were also deleted.");
      broadcast("connection:status", {
        connected: false,
        error: "No AI model selected yet — open Settings.",
      });
    }
    return { ok: true };
  });
}

// ---- Value tags for inbox words ----
// If the AI fails (often "overloaded"), try again by itself after 2, 4, 8,
// then every 15 minutes while untagged words wait. The Inbox shows the status.
const inboxRating = { timer: null, delayMin: 0, error: null, retryAt: null, running: false };
function inboxRatingStatus(extra = {}) {
  return {
    running: inboxRating.running,
    error: inboxRating.error,
    retryAt: inboxRating.retryAt,
    ...extra,
  };
}
async function rateInbox() {
  if (inboxRating.running) return inboxRatingStatus({ filled: 0 });
  inboxRating.running = true;
  broadcast("inbox:valueStatus", inboxRatingStatus());
  let r;
  try {
    r = await progress.fillInboxValue();
  } catch (e) {
    r = { filled: 0, waiting: 1, error: e.message };
  }
  inboxRating.running = false;
  clearTimeout(inboxRating.timer);
  inboxRating.timer = null;
  if (r.error && r.waiting && !r.noAi) {
    inboxRating.delayMin = Math.min(15, inboxRating.delayMin ? inboxRating.delayMin * 2 : 2);
    inboxRating.error = r.error;
    inboxRating.retryAt = Date.now() + inboxRating.delayMin * 60 * 1000;
    inboxRating.timer = setTimeout(rateInbox, inboxRating.delayMin * 60 * 1000);
    logger.warn("inbox", `Value tags for ${r.waiting} inbox word(s) failed: ${r.error} Trying again in ${inboxRating.delayMin} min.`);
  } else {
    inboxRating.delayMin = 0;
    inboxRating.error = r.error || null; // "no AI connected" is shown, not retried
    inboxRating.retryAt = null;
  }
  if (r.filled) broadcast("inbox:changed");
  const status = inboxRatingStatus({ filled: r.filled, waiting: r.waiting || 0 });
  broadcast("inbox:valueStatus", status);
  return status;
}

// Single instance — a second launch just reveals the running window.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());

  app.whenReady().then(async () => {
    db.init();
    logger.setBroadcast(broadcast);
    try {
      memory.migrate({ logger });
      memory.catchUp();
      memory.refreshStatuses(true);
    } catch (e) {
      logger.error("memory", `Building the memory model failed: ${e.message}`);
    }
    jobs.setBroadcast(broadcast);
    registerIpcHandlers();
    createWindow();
    logger.info("app", `App started (version ${require("./version")}).`);
    require("./account").watch();
    require("./logShare").start();
    reports.start();
    if (process.platform !== "web")
      process.on("unhandledRejection", (e) => logger.error("app", `Unexpected problem: ${(e && e.message) || e}`, e && e.stack));

    // v32: keep the learning data in the user's account (once the window can show questions).
    const startSync = () =>
      require("./cloudSync").start({
        visible: () => process.platform === "web" ? document.visibilityState !== "hidden" : !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized(),
        // Data of another device came in: what is on the screen follows.
        onData: ({ replaced }) => {
          today.reload();
          memory.refreshStatuses(true, { again: true });
          broadcast("data:changed", { practice: replaced.some((k) => k === "today_session_v2" || k === "today_extra_v1"), fix: replaced.includes("fix_exam_session_v1") });
        },
        restart: () => {
          app.relaunch();
          app.exit(0);
        },
        onStatus: (st) => broadcast("account:status", st),
      });
    if (process.platform === "web") startSync();
    else mainWindow.webContents.once("did-finish-load", () => setTimeout(startSync, 1200));

    // Daily reminder: checked every 10 minutes (and shortly after start).
    const openToday = () => {
      showWindow();
      broadcast("app:navigate", "today");
    };
    const checkReminder = () => {
      try {
        const msg = today.reminderDue();
        if (msg && Notification.isSupported()) {
          const n = new Notification({ title: i18n.t("Vomemocab — today's practice"), body: i18n.t(msg) });
          n.on("click", openToday);
          n.show();
          logger.info("today", `Reminder shown: ${msg}`);
        }
      } catch (e) {
        logger.warn("today", `Reminder check failed: ${e.message}`);
      }
    };
    setTimeout(checkReminder, 60 * 1000);
    setInterval(checkReminder, 10 * 60 * 1000);

    // Make every word's British and American audio in the background (behind
    // any click), so speaker buttons play at once. Only missing files are made.
    setTimeout(() => {
      try {
        const list = db.getAllWords().map((w) => w.word)
          .concat(db.getPendingWords().filter((p) => !p.needs_pick).map((p) => p.word));
        pronunciation.warm(list).catch(() => {});
      } catch (e) {
        logger.warn("audio", `Background audio preparation failed: ${e.message}`);
      }
    }, 20 * 1000);

    // Tray + global word-capture hotkey.
    tray.build({ onOpen: showWindow, onQuit: quitApp, onToday: openToday });
    capture.init((word, result) => {
      broadcast("inbox:changed");
      // A single word or short phrase: make its audio and value tag now, so
      // both are ready when the Inbox is opened.
      const w = String(word || "").trim();
      if (result === "added" && w && w.split(/\s+/).length <= 5) {
        pronunciation.warm([w]).catch(() => {});
        rateInbox().catch(() => {});
      }
    });

    if (ai.loadFromStorage()) {
      ai.followAccount();
      const cfg = ai.getConfig();
      logger.info(
        "app",
        `Restored saved model: ${cfg.modelId} via ${cfg.providerLabel}. Verifying it still works…`
      );
      pollConnection(true); // deep check at startup so the light is honest
      startConnectionPolling();
    } else {
      logger.info("app", "No AI model configured yet — open Settings to choose one.");
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });
}

// Do NOT quit when the window is closed — the app lives in the tray so word
// capture keeps working. Quit only via the tray menu (which sets isQuitting).
app.on("window-all-closed", () => {
  /* intentionally empty */
});

app.on("will-quit", () => {
  capture.teardown();
  pronunciation.shutdown();
});
