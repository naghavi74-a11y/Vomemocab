window.Views = window.Views || {};

// Exam center. Generation and grading run in the main process and survive tab
// switches (results arrive via events). Before each exam a configuration screen
// lets the user shape it (count, types, difficulty, time limit).

window.Views.exams = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view ex-view";
    root.appendChild(container);

    container.innerHTML = `
      <header class="ex-head">
        <div>
          <h1>Exam center</h1>
          <p class="ex-sub" id="ex-sub"></p>
        </div>
        <div class="ex-tabs" role="group" aria-label="Exam center sections">
          <button class="ex-tab" id="btn-new" aria-pressed="false">New exam</button>
          <button class="ex-tab" id="btn-history" aria-pressed="false">Past exams</button>
          <button class="ex-tab" id="btn-fix" aria-pressed="false">Fix my mistakes</button>
        </div>
      </header>
      <div id="exam-body"></div>
    `;

    const body = container.querySelector("#exam-body");
    const view = { body, ctx, currentExam: null, timer: null };
    // Which top tab is lit ("new", "history" or none) and the line under the title.
    const TAB_ORDER = ["new", "history", "fix"];
    view.setChrome = (tab, sub) => {
      [["new", "#btn-new"], ["history", "#btn-history"], ["fix", "#btn-fix"]].forEach(([id, sel]) => {
        const b = container.querySelector(sel);
        b.classList.toggle("on", tab === id);
        b.setAttribute("aria-pressed", String(tab === id));
      });
      container.querySelector("#ex-sub").textContent = sub || "";
      // v24: the dark highlight slides to the chosen tab, and the section
      // comes in from the side of that tab.
      if (window.Motion) {
        window.Motion.indicator(container.querySelector(".ex-tabs"), container.querySelector(".ex-tab.on"), "ex-tabs");
        const a = TAB_ORDER.indexOf(view.lastTab);
        const b = TAB_ORDER.indexOf(tab);
        if (a >= 0 && b >= 0 && a !== b) window.Motion.enter(body, b > a ? 1 : -1);
      }
      view.lastTab = tab;
    };

    function stopTimer() {
      if (view.timer) {
        clearInterval(view.timer);
        view.timer = null;
      }
    }
    view.stopTimer = stopTimer;

    container.querySelector("#btn-new").addEventListener("click", () => {
      stopTimer();
      renderModeSelection(view);
    });
    container.querySelector("#btn-history").addEventListener("click", () => {
      stopTimer();
      renderHistory(view);
    });
    // v22: "Fix my mistakes" — practice on the grammar and writing topics
    // collected in the New mistakes tab (views/fixexam.js).
    container.querySelector("#btn-fix").addEventListener("click", () => {
      stopTimer();
      window.FixExam.render(view);
    });

    const onReady = (e) => {
      view.currentExam = e.detail.exam;
      renderExamForm(view, e.detail.exam);
    };
    const onGenError = (e) => {
      stopTimer();
      view.setChrome(null, "");
      body.innerHTML = `<div class="card"><div class="banner error">
        <strong>The exam could not be written.</strong> ${ctx.esc(e.detail.error)}
        <div class="btn-row" style="margin-top:10px;"><button class="secondary" id="err-back">Back to exam setup</button>
        ${hasPage("log") ? `<span class="text-muted">Full details are in the Activity log.</span>` : ""}</div>
      </div></div>`;
      const b = body.querySelector("#err-back");
      if (b) b.addEventListener("click", () => renderModeSelection(view));
    };
    const onGraded = (e) => {
      stopTimer();
      renderResults(view, e.detail.exam, e.detail.summary);
    };
    const onGradeError = async (e) => {
      const { error: err, answers, examId } = e.detail;
      // The exam may not be in memory (e.g. the user was on another tab), so
      // reload it — its answers are saved in the database either way.
      const exam = view.currentExam || (examId ? await window.api.getExam(examId) : null);
      if (exam) renderExamForm(view, exam, err, answers);
      else body.innerHTML = `<div class="card"><div class="banner error">Grading failed: ${ctx.esc(err)}</div></div>`;
    };

    window.addEventListener("app:exam-ready", onReady);
    window.addEventListener("app:exam-error", onGenError);
    window.addEventListener("app:exam-graded", onGraded);
    window.addEventListener("app:exam-grade-error", onGradeError);

    const job = await window.api.currentJob();
    const openFix = window.__openFix;
    window.__openFix = null;
    if (openFix || (job && job.type === "fix-generate")) {
      window.FixExam.render(view, openFix && openFix.topicIds);
    } else if (job && job.type === "exam-generate") {
      renderBusy(view, "Writing the exam…");
    } else if (job && job.type === "exam-grade") {
      renderBusy(view, "Grading your answers…");
    } else {
      const draft = await window.api.latestDraftExam();
      if (draft) {
        view.currentExam = draft;
        renderExamForm(view, draft);
      } else {
        renderModeSelection(view);
      }
    }

    return () => {
      // Leaving the tab in the middle of an exam: save what has been typed.
      if (view.flushDraft) view.flushDraft();
      stopTimer();
      window.removeEventListener("app:exam-ready", onReady);
      window.removeEventListener("app:exam-error", onGenError);
      window.removeEventListener("app:exam-graded", onGraded);
      window.removeEventListener("app:exam-grade-error", onGradeError);
    };
  },
};

// ---- Create an exam -------------------------------------------------------
// One screen, two real choices (what to practise, how big), and a live preview
// of the exact plan the AI will be given. Items per level, which word goes
// where and the sentence difficulty are worked out by the app from the
// learning record, so no two options can contradict each other.

const SOURCES = [
  { id: "smart", title: "Smart review", badge: "Recommended",
    desc: "New words, words due for review, words with recent mistakes, and a few well-known words to keep them fresh." },
  { id: "mistakes", title: "My mistakes", desc: "Only words and mistake patterns that are still active." },
  { id: "sessions", title: "Sessions", desc: "Every word from the sessions you choose." },
  { id: "words", title: "Choose words", desc: "Exactly the words you pick." },
];

const FOCUS_LABEL = { collocation: "collocation", preposition: "preposition", form: "word form", meaning: "meaning", grammar: "grammar" };

function renderBusy(view, msg) {
  if (view.setChrome) view.setChrome(null, "");
  view.body.innerHTML = `<div class="card ex-busy">${window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", 60) : '<span class="spinner"></span>'}<p>${view.ctx.esc(msg)}</p></div>`;
}

const MODE_LABEL = { smart: "Smart review", mistakes: "My mistakes", sessions: "Sessions", words: "Chosen words", exam: "Mistakes from an exam" };
const modeLabel = (m) => MODE_LABEL[m] || (m ? String(m).charAt(0).toUpperCase() + String(m).slice(1) : "Exam");
const CHECK_SVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12 L10 17 L19 7" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const TRASH_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7 H19 M10 7 V5 H14 V7 M7 7 L8 19 H16 L17 7 M10.5 11 V16 M13.5 11 V16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Entry point (also used by "New exam").
async function renderModeSelection(view, preset) {
  const { body, ctx } = view;
  const cfg = await window.api.getExamConfig();
  const meta = await window.api.examConfigMeta();
  const ov = await window.api.examOverview();

  const st = (view.create = Object.assign(
    { source: "smart", size: cfg.size, timer: cfg.timeLimitEnabled, sessionIds: [], wordIds: [], excludeIds: [], examId: null, plan: null },
    view.create && !preset ? { ...view.create, plan: null } : {},
    preset || {}
  ));

  const sources = st.source === "exam" ? [...SOURCES, { id: "exam", title: "Mistakes from that exam", desc: "Only the words you got wrong in the exam you just finished." }] : SOURCES;

  view.setChrome("new", `${ov.totalWords} words · ${ov.due} due for review · ${ov.fresh} never tested · ${ov.activePatterns} active mistake pattern${ov.activePatterns === 1 ? "" : "s"}`);
  body.innerHTML = `
    <div class="ex-create">
      <div class="ex-choices">
        <section class="card" aria-labelledby="ex-s1">
          <h2 id="ex-s1"><span class="ex-step">1</span>What do you want to practise?</h2>
          <div class="source-grid">
            ${sources
              .map(
                (s) => `
              <button class="source-card ${st.source === s.id ? "selected" : ""}" data-source="${s.id}" aria-pressed="${st.source === s.id}">
                <span class="source-check">${CHECK_SVG}</span>
                <span class="source-title">${ctx.esc(s.title)} ${s.badge ? `<span class="source-badge">${ctx.esc(s.badge)}</span>` : ""}</span>
                <span class="source-desc">${ctx.esc(s.desc)}</span>
              </button>`
              )
              .join("")}
          </div>
          <div id="source-picker"></div>
        </section>
        <section class="card" aria-labelledby="ex-s2">
          <h2 id="ex-s2"><span class="ex-step">2</span>How big?</h2>
          <div class="size-row">
            ${Object.entries(meta.presets)
              .map(
                ([id, p]) => `
              <button class="size-btn ${st.size === id ? "selected" : ""}" data-size="${id}" aria-pressed="${st.size === id}">
                <strong>${ctx.esc(p.label)}</strong><span>up to ${p.words} words</span>
              </button>`
              )
              .join("")}
          </div>
          <label class="ex-toggle">
            <input type="checkbox" id="opt-timer" ${st.timer ? "checked" : ""} />
            <span><strong>Use a time limit</strong> <span class="text-muted" id="timer-hint"></span></span>
          </label>
        </section>
      </div>
      <aside class="card ex-plan" id="plan-card" aria-labelledby="ex-s3">
        <h2 id="ex-s3"><span class="ex-step">3</span>Your exam</h2>
        <div id="plan-body"><div class="ex-planning"><span class="spinner"></span> Planning…</div></div>
      </aside>
    </div>
  `;

  body.querySelectorAll(".source-card").forEach((b) =>
    b.addEventListener("click", () => {
      if (st.source === b.dataset.source) return;
      st.source = b.dataset.source;
      st.excludeIds = [];
      renderModeSelection(view);
    })
  );
  body.querySelectorAll(".size-btn").forEach((b) =>
    b.addEventListener("click", () => {
      st.size = b.dataset.size;
      body.querySelectorAll(".size-btn").forEach((x) => {
        x.classList.toggle("selected", x === b);
        x.setAttribute("aria-pressed", String(x === b));
      });
      refreshPlan(view);
    })
  );
  body.querySelector("#opt-timer").addEventListener("change", (e) => {
    st.timer = e.target.checked;
  });

  if (st.source === "sessions") await renderSessionPicker(view);
  else if (st.source === "words") await renderWordPicker(view);
  refreshPlan(view);
}

async function renderSessionPicker(view) {
  const { body, ctx } = view;
  const st = view.create;
  const picker = body.querySelector("#source-picker");
  const sessions = await window.api.listSessions(); // newest first
  if (!sessions.length) {
    picker.innerHTML = `<div class="picker-box"><p class="text-muted" style="margin:0;">No sessions yet. Add words on the Words tab first.</p></div>`;
    return;
  }
  picker.innerHTML = `
    <div class="picker-box">
      <div class="picker-head">
        <span class="picker-title">Choose sessions</span>
        <div class="btn-row">
          <button class="secondary small" data-last="1">Latest session</button>
          <button class="secondary small" data-last="3">Last 3 sessions</button>
          <button class="link-btn inline" data-last="0">Clear</button>
        </div>
      </div>
      <div class="picker-list">
        ${sessions
          .map(
            (s) => `
          <label class="checkbox-row">
            <input type="checkbox" value="${s.id}" class="session-check" ${st.sessionIds.includes(s.id) ? "checked" : ""} />
            <span class="picker-name">${ctx.esc(s.name)}</span><span class="text-muted picker-meta">${s.word_count} word${s.word_count === 1 ? "" : "s"}</span>
          </label>`
          )
          .join("")}
      </div>
    </div>`;
  const sync = () => {
    st.sessionIds = Array.from(picker.querySelectorAll(".session-check:checked")).map((c) => Number(c.value));
    st.excludeIds = [];
    refreshPlan(view);
  };
  picker.querySelectorAll(".session-check").forEach((c) => c.addEventListener("change", sync));
  picker.querySelectorAll("[data-last]").forEach((b) =>
    b.addEventListener("click", () => {
      const n = Number(b.dataset.last);
      picker.querySelectorAll(".session-check").forEach((c, i) => (c.checked = i < n));
      sync();
    })
  );
}

async function renderWordPicker(view) {
  const { body, ctx } = view;
  const st = view.create;
  const picker = body.querySelector("#source-picker");
  const words = await window.api.allWords();
  if (!words.length) {
    picker.innerHTML = `<div class="picker-box"><p class="text-muted" style="margin:0;">No words yet. Add words on the Words tab first.</p></div>`;
    return;
  }
  picker.innerHTML = `
    <div class="picker-box">
      <label class="picker-search" for="word-search"><span class="picker-title">Choose words</span><input type="text" id="word-search" placeholder="Search, e.g. alleviate" autocomplete="off" spellcheck="false" /></label>
      <div class="picker-list" id="word-check-list">
        ${words
          .map(
            (w) => `
          <label class="checkbox-row" data-word="${ctx.esc(w.word.toLowerCase())}">
            <input type="checkbox" value="${w.id}" class="word-check" ${st.wordIds.includes(w.id) ? "checked" : ""} />
            <span class="picker-name">${ctx.esc(w.word)}</span>
            <span class="picker-meta">${window.Brain.small(w.strength || 0, 30, { label: "" })}<span class="text-muted">${window.Brain.LEVELS[Math.max(0, Math.min(4, w.strength || 0))].label}</span></span>
          </label>`
          )
          .join("")}
      </div>
    </div>`;
  picker.querySelector("#word-search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    picker.querySelectorAll("#word-check-list label").forEach((l) => (l.style.display = l.dataset.word.includes(q) ? "flex" : "none"));
  });
  picker.querySelectorAll(".word-check").forEach((c) =>
    c.addEventListener("change", () => {
      st.wordIds = Array.from(picker.querySelectorAll(".word-check:checked")).map((x) => Number(x.value));
      st.excludeIds = [];
      refreshPlan(view);
    })
  );
}

// Ask the main process for the plan and draw the preview. Rapid changes are
// coalesced so only the latest request is drawn.
async function refreshPlan(view) {
  const { body, ctx } = view;
  const st = view.create;
  const box = body.querySelector("#plan-body");
  if (!box) return;
  const ticket = (view.planTicket = (view.planTicket || 0) + 1);
  const plan = await window.api.planExam({
    source: st.source,
    size: st.size,
    sessionIds: st.sessionIds,
    wordIds: st.wordIds,
    examId: st.examId,
    excludeIds: st.excludeIds,
  });
  if (ticket !== view.planTicket || !body.contains(box)) return;
  st.plan = plan;

  const hint = body.querySelector("#timer-hint");
  if (hint) hint.textContent = plan && plan.suggestedLimit ? `(${plan.suggestedLimit} min for this exam)` : "";

  if (!plan || plan.error || plan.empty) {
    box.innerHTML = `<p class="ex-plan-empty">${ctx.esc((plan && (plan.error || plan.message)) || "Nothing to plan yet. Choose what to practise.")}</p>`;
    return;
  }

  const chip = (w) => `
    <span class="word-chip" title="${ctx.esc(w.reasons.join(" · ") || "selected")}">
      <span class="chip-w">${ctx.esc(w.word)}</span>${w.reasons.length ? `<em>${ctx.esc(w.reasons[0])}</em>` : ""}
      <button class="chip-x" data-remove="${w.id}" title="Leave this word out" aria-label="Leave ${ctx.esc(w.word)} out of this exam">×</button>
    </span>`;

  const L = plan.levels;
  const line = (tag, title, n, content) =>
    n
      ? `<div class="ex-lv"><span class="level-tag ${tag}">${tag}</span><div><div class="ex-lv-head"><strong>${title}</strong><span>${n} question${n === 1 ? "" : "s"}</span></div><div class="ex-lv-body">${content}</div></div></div>`
      : "";

  box.innerHTML = `
    <div class="ex-stats">
      <div><strong>${plan.total}</strong><span>questions</span></div>
      <div><strong>${plan.minutes}</strong><span>minutes</span></div>
      <div><strong>${plan.words.length}</strong><span>words</span></div>
    </div>
    <p class="ex-diff">${ctx.esc(plan.difficulty.reason)}</p>
    ${plan.notes.map((n) => `<div class="banner info" style="margin:0;">${ctx.esc(n)}</div>`).join("")}
    <div class="ex-levels">
      ${line("easy", "Word meanings", L.definitions.length, ctx.esc(L.definitions.join(", ")))}
      ${line("medium", "Multiple choice", L.mcq.length, L.mcq.map((t) => `${ctx.esc(t.word)} <span class="text-muted">(${FOCUS_LABEL[t.focus] || t.focus})</span>`).join(", "))}
      ${line("hard", "Error correction", L.error_correction.length, L.error_correction.map((t) => `${ctx.esc(t.word)}${t.pattern ? ` <span class="text-muted">(re-tests: ${ctx.esc(t.pattern)})</span>` : ""}`).join(", "))}
      ${line("hard", "Free writing", L.writing.length, L.writing.map((g) => ctx.esc(g.join(" + "))).join(" &nbsp;|&nbsp; "))}
    </div>
    <details class="ex-words"${st.wordsOpen ? " open" : ""}>
      <summary>Words in this exam (${plan.words.length})</summary>
      <p class="field-hint">Leave a word out with its × button.</p>
      <div class="chip-wrap">${plan.words.map(chip).join("")}</div>
    </details>
    ${st.excludeIds.length ? `<p class="ex-excluded">${st.excludeIds.length} word${st.excludeIds.length === 1 ? "" : "s"} left out. <a href="#" id="restore-words">Put them back</a></p>` : ""}
    <button class="primary ex-go" id="btn-generate">Generate this exam</button>
  `;
  box.querySelector(".ex-words").addEventListener("toggle", (e) => {
    st.wordsOpen = e.target.open;
  });

  box.querySelectorAll("[data-remove]").forEach((b) =>
    b.addEventListener("click", () => {
      st.excludeIds.push(Number(b.dataset.remove));
      refreshPlan(view);
    })
  );
  const restore = box.querySelector("#restore-words");
  if (restore)
    restore.addEventListener("click", (e) => {
      e.preventDefault();
      st.excludeIds = [];
      refreshPlan(view);
    });
  box.querySelector("#btn-generate").addEventListener("click", async () => {
    await window.api.setExamConfig({ size: st.size, timeLimitEnabled: st.timer }); // remember last choices
    startExam(view, plan.id, st.timer);
  });
}

async function startExam(view, planId, timer) {
  renderBusy(view, "Writing the exam…");
  const res = await window.api.generateExam({ planId, timeLimitEnabled: timer });
  if (res && res.busy) {
    renderModeSelection(view);
    return;
  }
  if (res && res.error) {
    view.body.innerHTML = `<div class="card"><div class="banner error">${view.ctx.esc(res.error)}</div>
      <div class="btn-row" style="margin-top:10px;"><button class="secondary" id="err-back">Back to exam setup</button></div></div>`;
    view.body.querySelector("#err-back").addEventListener("click", () => renderModeSelection(view));
  }
}

// ---- rendering a live exam form ----
function renderExamForm(view, exam, gradeError, prefill) {
  const { body, ctx } = view;
  view.stopTimer();
  view.currentExam = exam;

  if (view.setChrome) view.setChrome(null, `Exam in progress · ${exam.questions.length} question${exam.questions.length === 1 ? "" : "s"}`);
  const questionsHtml = buildQuestionsHtml(exam.questions, ctx);
  const timed = exam.config && exam.config.timeLimitEnabled;

  body.innerHTML = `
    <div class="card exam-card">
      <div class="exam-bar">
        <div class="exam-bar-main">
          <button type="button" class="exam-answered" id="exam-answered" title="Jump to the next unanswered question">0 of ${exam.questions.length} answered</button>
          <div class="exam-progress"><div class="exam-progress-fill" id="exam-progress-fill"></div></div>
        </div>
        ${timed ? `<div class="exam-timer" id="exam-timer" title="Time left">--:--</div>` : ""}
      </div>
      ${
        exam.config && Array.isArray(exam.config.warnings) && exam.config.warnings.length
          ? `<div class="banner info" style="margin-bottom:12px;">Note: ${exam.config.warnings.map((w) => ctx.esc(w)).join(" ")}</div>`
          : ""
      }
      ${
        gradeError
          ? `<div class="banner error" style="margin-bottom:12px;">
               <strong>Could not grade your exam.</strong><br />
               ${ctx.esc(gradeError)}
               <div style="margin-top:6px;">Your answers below have been saved — nothing was lost. Fix the connection if needed, then try again.</div>
               <div class="btn-row" style="margin-top:10px;">
                 <button class="primary" id="btn-retry">Try again</button>
                 <button class="secondary" id="btn-cancel-grade">Cancel</button>
               </div>
             </div>`
          : ""
      }
      ${questionsHtml}
      <div class="ex-form-foot">
        <p class="text-muted">Unanswered questions count as wrong.</p>
        <button class="primary" id="btn-finish">Finish exam</button>
      </div>
      <div id="submit-error"></div>
    </div>
  `;

  // Restore previously typed answers (after a failed grading, a tab change, or
  // an app restart) so the student never loses work.
  const saved = prefill || exam.draft_answers;
  if (saved && saved.length) restoreAnswers(body, exam.questions, saved);

  // v28: error-correction boxes grow with their text, count your changes and
  // can start again from the original sentence.
  body.querySelectorAll(".ec-edit").forEach((box) => {
    const ta = box.querySelector("textarea");
    const count = box.querySelector(".fx-edit-count");
    const reset = box.querySelector(".fx-reset");
    const original = ta.dataset.original || "";
    const grow = () => {
      ta.style.height = "auto";
      ta.style.height = `${ta.scrollHeight + 4}px`;
    };
    const update = () => {
      grow();
      const n = window.SentenceFeedback ? window.SentenceFeedback.changes(original, ta.value) : ta.value === original ? 0 : 1;
      count.textContent = n ? `${n} word${n === 1 ? "" : "s"} changed` : "Nothing changed yet";
      count.classList.toggle("on", n > 0);
      reset.hidden = !n;
    };
    ta.addEventListener("input", update);
    reset.addEventListener("click", () => {
      ta.value = original;
      update();
      ta.dispatchEvent(new Event("input", { bubbles: true })); // save the draft and progress
      ta.focus();
    });
    requestAnimationFrame(update);
  });

  // Autosave: every change is written to the database a moment later, and once
  // more when the student leaves this tab, so answers survive until "Finish exam".
  const card = body.querySelector(".card");
  const flushDraft = () => {
    clearTimeout(view.draftTimer);
    if (!body.querySelector("#btn-finish") || view.currentExam !== exam) return;
    window.api.saveExamDraft({ examId: exam.id, answers: collectAnswers(body, exam.questions) });
  };
  const scheduleDraft = () => {
    clearTimeout(view.draftTimer);
    view.draftTimer = setTimeout(flushDraft, 500);
  };
  // Progress: how many questions have an answer, shown in the sticky bar and
  // on the question numbers. An error-correction box only counts once edited.
  const questionIsAnswered = (q, i, answers) => {
    const a = answers[i];
    if (!a) return false;
    if (q.section === "error_correction") {
      const el = body.querySelector(`[data-qi="${i}"]`);
      if (el && String(a).trim() === String(el.dataset.original || "").trim()) return false;
    }
    return true;
  };
  const updateProgress = () => {
    const answers = collectAnswers(body, exam.questions);
    let done = 0;
    exam.questions.forEach((q, i) => {
      const ok = questionIsAnswered(q, i, answers);
      if (ok) done++;
      const el = body.querySelector(`[data-qi="${i}"]`);
      const qc = el && el.closest(".question-card");
      if (qc && !qc.querySelector("[data-qi]:not([data-qi=\"" + i + "\"])")) qc.classList.toggle("answered", ok);
    });
    const total = exam.questions.length;
    const lab = body.querySelector("#exam-answered");
    const fill = body.querySelector("#exam-progress-fill");
    if (lab) lab.textContent = done === total ? `All ${total} answered` : `${done} of ${total} answered`;
    if (fill) fill.style.width = total ? `${Math.round((done / total) * 100)}%` : "0%";
  };
  const jumpToUnanswered = () => {
    const answers = collectAnswers(body, exam.questions);
    const i = exam.questions.findIndex((q, k) => !questionIsAnswered(q, k, answers));
    if (i < 0) return;
    const el = body.querySelector(`[data-qi="${i}"]`);
    const qc = el && el.closest(".question-card");
    if (qc) qc.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  card.addEventListener("input", () => { scheduleDraft(); updateProgress(); });
  card.addEventListener("change", () => { scheduleDraft(); updateProgress(); });
  body.querySelector("#exam-answered").addEventListener("click", jumpToUnanswered);
  updateProgress();
  view.flushDraft = flushDraft;

  const doSubmit = async (auto) => {
    view.stopTimer();
    clearTimeout(view.draftTimer);
    const answers = collectAnswers(body, exam.questions);
    renderBusy(view, auto ? "Time's up — grading your answers…" : "Grading your answers…");
    const res = await window.api.submitExam({ examId: exam.id, answers });
    if (res && res.busy) {
      renderExamForm(view, exam, null, answers);
      return;
    }
    if (res && res.error) {
      renderExamForm(view, exam, res.error, answers);
    }
  };
  view.lastSubmit = doSubmit;

  body.querySelector("#btn-finish").addEventListener("click", () => doSubmit(false));

  const retryBtn = body.querySelector("#btn-retry");
  if (retryBtn) retryBtn.addEventListener("click", () => doSubmit(false));
  const cancelBtn = body.querySelector("#btn-cancel-grade");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      // Keep the exam and the answers; just dismiss the failure message.
      renderExamForm(view, exam, null, collectAnswers(body, exam.questions));
    });
  }

  if (timed) {
    const limitSec = (exam.config.timeLimitMinutes || 10) * 60;
    const el = body.querySelector("#exam-timer");
    // The clock runs from when the exam was first opened, not from each visit,
    // so switching tabs neither pauses nor restarts it.
    window.api.examTimerStart(exam.id).then((startedAt) => {
      if (view.currentExam !== exam || !body.querySelector("#exam-timer")) return;
      const t0 = Date.parse(startedAt) || Date.now();
      const run = () => {
        const remaining = Math.max(0, limitSec - Math.floor((Date.now() - t0) / 1000));
        el.textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
        el.classList.toggle("urgent", remaining <= 30);
        if (remaining <= 0) {
          view.stopTimer();
          doSubmit(true);
        }
      };
      view.stopTimer();
      run();
      if (!view.timer && body.querySelector("#exam-timer")) view.timer = setInterval(run, 1000);
    });
  }
}

// Section headings, in exam order.
const SECTION_INFO = {
  definitions: { title: "Level 1 — Word meanings", tag: "easy", hint: "Choose the one correct option: a meaning to a word, or a word to its meaning." },
  mcq: { title: "Level 2 — Multiple choice", tag: "medium", hint: "Choose the one correct option." },
  error_correction: {
    title: "Level 3A — Error correction",
    tag: "hard",
    hint: "Every sentence contains exactly one mistake. Edit the sentence in the box so that it is correct.",
  },
  writing: { title: "Level 3B — Free writing", tag: "hard", hint: "Use all the given words naturally, about the given subject." },
};
const SECTION_ORDER = ["definitions", "mcq", "error_correction", "writing"];

function isSectioned(questions) {
  return (questions || []).some((q) => q.section);
}

// Every choice item ends with an honest "I don't know". It is marked as a miss
// but records no mistake pattern, so guessing is never the better choice.
const IDK = "__idk__";
function idkOptionHtml(i) {
  return `
        <label class="option-label option-idk">
          <input type="radio" name="q${i}" class="answer-input" data-qi="${i}" value="${IDK}" />
          <span>I don't know</span>
        </label>`;
}
function answerText(a) {
  return a === IDK ? "I don't know" : a;
}

// One answer control for a sectioned question. Every control carries
// data-qi=<question index>.
function sectionedAnswerHtml(q, i, ctx) {
  if (q.section === "mcq" || (q.section === "definitions" && q.options && q.options.length)) {
    return `<div class="option-row">
      ${q.options
        .map(
          (opt, k) => `
        <label class="option-label">
          <input type="radio" name="q${i}" class="answer-input" data-qi="${i}" value="${ctx.esc(opt)}" />
          <span><strong>${"ABCDE"[k]})</strong> ${ctx.esc(opt)}</span>
        </label>`
        )
        .join("")}
      ${idkOptionHtml(i)}
    </div>`;
  }
  if (q.section === "error_correction") {
    // v28: the sentence is shown once, as the box you edit (like Fix my mistakes).
    return `<div class="fx-edit ec-edit">
        <div class="fx-edit-head">
          <span class="fx-edit-lab">✎ Fix it right here</span>
          <span class="fx-edit-count">Nothing changed yet</span>
          <button type="button" class="link-btn fx-reset" hidden>Start again</button>
        </div>
        <textarea class="answer-input answer-text fx-edit-area" data-qi="${i}" rows="1" spellcheck="false"
          aria-label="The sentence — edit it to fix the mistake" data-original="${ctx.esc(q.prompt)}">${ctx.esc(q.prompt)}</textarea>
      </div>`;
  }
  if (q.section === "writing") {
    return `<textarea class="answer-input answer-text" data-qi="${i}" rows="4" placeholder="Write here…"></textarea>`;
  }
  return `<input type="text" class="answer-input answer-text" data-qi="${i}" placeholder="The word" />`;
}

function sectionedPromptHtml(q, ctx) {
  if (q.section === "writing") {
    // v28: a short topic idea is only a hint; older exams kept a full scenario.
    const words = q.words || [];
    const hint = String(q.prompt || "").trim();
    const short = hint && hint.length <= 70 && hint.split(/\s+/).length <= 8;
    const howMuch = words.length >= 4 ? "Write a short paragraph (3–4 sentences)." : "Write two sentences.";
    return `<div class="question-prompt wr-prompt">
        <div class="wr-use">Use: ${words.map((w) => `<span class="wr-w" data-i18n-skip>${ctx.esc(w)}</span>`).join(" ")}</div>
        ${
          short
            ? `<div class="wr-hint"><span class="wr-hint-lab">Topic idea</span><span class="wr-hint-text" data-i18n-skip>${ctx.esc(hint)}</span></div>
               <p class="wr-note">${howMuch} Use the topic idea or write about anything you like.</p>`
            : `<p class="wr-note">${ctx.esc(hint)}</p>`
        }
      </div>`;
  }
  if (q.section === "error_correction") {
    return ""; // v28: the sentence is in the edit box below, not repeated here
  }
  if (q.section === "definitions" && q.options && q.options.length) {
    // A short prompt is the word being tested (word → meaning): show it large.
    const dir = q.meta && q.meta.direction;
    const isWord = dir ? dir === "word_to_def" : String(q.prompt).trim().split(/\s+/).length <= 3;
    return `<div class="question-prompt ${isWord ? "question-word" : ""}">${ctx.esc(q.prompt)}</div>`;
  }
  return `<div class="question-prompt">${ctx.esc(q.prompt)}</div>`;
}

function buildSectionedHtml(questions, ctx) {
  return SECTION_ORDER.map((sid) => {
    const idx = questions.map((q, i) => (q.section === sid ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return "";
    const info = SECTION_INFO[sid];
    const cards = idx
      .map(
        (i, n) => `
        <div class="question-card">
          <div class="question-number">${n + 1}</div>
          ${sectionedPromptHtml(questions[i], ctx)}
          ${sectionedAnswerHtml(questions[i], i, ctx)}
        </div>`
      )
      .join("");
    return `
      <div class="exam-section">
        <div class="exam-section-head">
          <h3>${ctx.esc(info.title)}</h3>
          <span class="level-tag ${info.tag}">${info.tag}</span>
        </div>
        <p class="text-muted exam-section-hint">${ctx.esc(info.hint)}</p>
        ${cards}
      </div>`;
  }).join("");
}

// Group matching questions (shared 'group') into one widget; render others
// singly. Every answerable control carries data-qi=<question index>.
function buildQuestionsHtml(questions, ctx) {
  if (isSectioned(questions)) return buildSectionedHtml(questions, ctx);
  const rendered = new Set();
  const blocks = [];

  questions.forEach((q, i) => {
    if (rendered.has(i)) return;

    if (q.type === "matching" && q.group) {
      const idxs = questions
        .map((qq, j) => ({ qq, j }))
        .filter((x) => x.qq.type === "matching" && x.qq.group === q.group);
      idxs.forEach((x) => rendered.add(x.j));
      const opts = q.options || [];
      const rows = idxs
        .map(
          (x) => `
        <div class="match-row">
          <span class="match-word">${ctx.esc(x.qq.word)}</span>
          <select class="answer-input" data-qi="${x.j}">
            <option value="">— choose meaning —</option>
            ${opts.map((o) => `<option value="${ctx.esc(o)}">${ctx.esc(o)}</option>`).join("")}
          </select>
        </div>`
        )
        .join("");
      blocks.push(`
        <div class="question-card">
          <div class="question-number">${blocks.length + 1}</div>
          <div class="question-prompt">Match each word to its meaning:</div>
          <div class="match-grid">${rows}</div>
        </div>`);
      return;
    }

    rendered.add(i);
    const hasOptions = q.options && q.options.length;
    const answer = hasOptions
      ? `<div class="option-row">
          ${q.options
            .map(
              (opt) => `
            <label class="option-label">
              <input type="radio" name="q${i}" class="answer-input" data-qi="${i}" value="${ctx.esc(opt)}" />
              <span>${ctx.esc(opt)}</span>
            </label>`
            )
            .join("")}
          ${idkOptionHtml(i)}
        </div>`
      : `<input type="text" class="answer-input answer-text" data-qi="${i}" placeholder="Your answer" />`;

    blocks.push(`
      <div class="question-card">
        <div class="question-number">${blocks.length + 1}</div>
        <div class="question-prompt">${ctx.esc(q.prompt)}</div>
        ${answer}
      </div>`);
  });

  return blocks.join("");
}

// Put saved answers back into the form controls.
function restoreAnswers(body, questions, answers) {
  questions.forEach((q, i) => {
    const val = answers[i];
    if (val === undefined || val === null || val === "") return;

    const radios = body.querySelectorAll(`input[type="radio"][name="q${i}"]`);
    if (radios.length) {
      radios.forEach((r) => {
        if (r.value === val) r.checked = true;
      });
      return;
    }
    const el = body.querySelector(`[data-qi="${i}"]`);
    if (el) el.value = val;
  });
}

function collectAnswers(body, questions) {
  return questions.map((q, i) => {
    const radio = body.querySelector(`input[type="radio"][name="q${i}"]:checked`);
    if (radio) return radio.value;
    const el = body.querySelector(`[data-qi="${i}"]`);
    if (el && el.tagName === "SELECT") return el.value;
    if (el && el.classList.contains("answer-text")) return el.value.trim();
    // radio group with none checked
    return "";
  });
}

function verdictOf(c) {
  return c.verdict || (c.correct ? "correct" : "incorrect");
}

function correctionCard(q, i, c, userAnswer, ctx, numberLabel) {
  const verdict = verdictOf(c);
  const cls = verdict === "correct" ? "correct" : verdict === "partial" ? "partial" : "wrong";
  const label = c.idk ? "Not known yet" : verdict === "correct" ? "Correct" : verdict === "partial" ? "Partially correct" : "Incorrect";
  userAnswer = answerText(userAnswer);
  const pre = (t) => `<span style="white-space:pre-wrap;">${ctx.esc(t)}</span>`;

  let body = "";
  // v25: your own answer first, then the corrected one, with the changes marked.
  const SF = window.SentenceFeedback;
  let explanation = c.explanation || "";
  if (q.section === "error_correction") {
    const fixed = verdict === "correct" ? "" : c.corrected || c.correctAnswer || "";
    // v28: the sentence appears once — your version shows it (with your changes).
    body = `
      ${userAnswer ? "" : `<div class="text-muted" style="margin-bottom:6px;">Sentence: <span class="cc-sent">${ctx.esc(q.prompt)}</span></div>`}
      ${
        userAnswer && SF
          ? SF.compare(userAnswer, fixed, { yours: "Your version", fixed: "Correct version", okText: "Correct" })
          : `<div class="text-muted" style="margin-bottom:4px;">Your version: <strong style="color:var(--text);">${ctx.esc(userAnswer) || "(no answer)"}</strong></div>
             ${verdict !== "correct" ? `<div class="text-muted" style="margin-bottom:4px;">Correct version: <strong style="color:var(--text);">${ctx.esc(c.correctAnswer)}</strong></div>` : ""}`
      }`;
  } else if (q.section === "writing") {
    // Older exams kept the corrected text at the end of the explanation.
    let fixed = c.corrected || "";
    const m = /(?:^|\n)\s*Corrected(?: text| version)?:\s*([\s\S]+)$/i.exec(explanation);
    if (m) {
      if (!fixed) fixed = m[1].trim();
      explanation = explanation.slice(0, m.index).trim();
    }
    body = `
      <div class="text-muted" style="margin-bottom:6px;">Use ${(q.words || []).map((w) => ctx.esc(w)).join(" + ")} — ${ctx.esc(q.prompt)}</div>
      ${
        userAnswer && SF
          ? SF.compare(userAnswer, fixed, { yours: "Your text", fixed: "Corrected", noFix: !!fixed || verdict === "correct" ? undefined : false })
          : `<div class="text-muted" style="margin-bottom:4px;">Your text: <strong style="color:var(--text);">${pre(userAnswer || "(no answer)")}</strong></div>`
      }
      ${
        (c.otherIssues || []).length && window.SentenceFeedback
          ? `<div class="sfb"><div class="sfb-block sfb-other"><div class="sfb-h">Other things to fix in your text <span>· not counted for your words</span></div><ul>${c.otherIssues
              .map((x) => `<li><span class="sfb-fix"><s>${ctx.esc(x.wrong)}</s> → <b>${ctx.esc(x.right)}</b></span> <span class="sfb-cat">${ctx.esc(x.categoryLabel || "")}</span>${x.rule ? `<div class="sfb-rule">${ctx.esc(x.rule)}</div>` : ""}</li>`)
              .join("")}</ul><p class="sfb-saved">Saved to New mistakes.</p></div></div>`
          : c.later
          ? `<p class="sfb-saved">The corrections of your text are being checked. You'll find them in New mistakes.</p>`
          : ""
      }`;
  } else {
    body = `
      ${String(q.prompt || "").trim().toLowerCase() === String(q.word || "").trim().toLowerCase() ? "" : `<div style="font-size:13.5px; margin-bottom:4px;">${ctx.esc(q.prompt)}</div>`}
      <div class="text-muted" style="margin-bottom:4px;">Your answer: <strong style="color:var(--text);">${ctx.esc(userAnswer) || "(no answer)"}</strong></div>
      ${verdict !== "correct" && c.correctAnswer ? `<div class="text-muted" style="margin-bottom:4px;">Correct answer: <strong style="color:var(--text);">${ctx.esc(c.correctAnswer)}</strong></div>` : ""}`;
  }
  const marker = c.gradedBy === "app" ? `<span class="graded-by" title="Marked by the app itself">app</span>` : "";
  const voided = c.voided ? `<span class="voided-tag">reported — not counted</span>` : "";
  return `
    <div class="correction-card ${c.voided ? "voided" : cls}" data-qi="${i}">
      <div class="correction-verdict"><span class="q-num">${numberLabel}</span><span class="cc-word">${ctx.esc(q.word || "")}</span><span class="cc-verdict">${label}</span>${marker}${voided}
        ${q.section ? `<button class="link-btn report-btn" data-qi="${i}">Report a problem</button>` : ""}</div>
      ${body}
      ${explanation ? `<div style="font-size:13.5px;">${pre(explanation)}</div>` : ""}
      ${
        q.section && !c.voided
          ? `<div class="more-row"><button type="button" class="secondary small more-btn" data-qi="${i}" aria-expanded="false">
               <span class="more-ico" aria-hidden="true">?</span><span class="more-lab">${c.more ? "Show the full explanation" : "Explain more"}</span></button></div>
             <div class="more-slot" hidden></div>`
          : ""
      }
      <div class="report-slot"></div>
    </div>`;
}

// v28: "Explain more" — a full explanation of one question, written by the AI
// when asked (then kept with the exam, so it opens instantly next time).
function moreHtml(m, ctx) {
  const e = ctx.esc;
  const sec = (title, inner) => (inner ? `<div class="more-sec"><div class="more-h">${title}</div>${inner}</div>` : "");
  return `
    <div class="more-box">
      ${m.summary ? `<p class="more-summary">${e(m.summary)}</p>` : ""}
      ${sec(
        "Each choice",
        (m.choices || []).length
          ? `<ul class="more-choices">${m.choices
              .map(
                (x) => `<li class="${x.isCorrect ? "is-right" : "is-wrong"}"><span class="more-mark" aria-hidden="true">${x.isCorrect ? "✓" : "✗"}</span>
                  <div><div class="more-opt" data-i18n-skip>${e(x.text)}</div><div class="more-why">${e(x.why)}</div></div></li>`
              )
              .join("")}</ul>`
          : ""
      )}
      ${sec("Your answer", m.yourAnswer ? `<p>${e(m.yourAnswer)}</p>` : "")}
      ${sec("The rule", m.rule ? `<p>${e(m.rule)}</p>` : "")}
      ${sec("More examples", (m.examples || []).length ? `<ul class="more-ex">${m.examples.map((x) => `<li data-i18n-skip>${e(x)}</li>`).join("")}</ul>` : "")}
      ${sec(
        "Common mistakes",
        (m.commonMistakes || []).length
          ? `<ul class="more-mist">${m.commonMistakes.map((x) => `<li data-i18n-skip><s>${e(x.wrong)}</s> → <b>${e(x.right)}</b></li>`).join("")}</ul>`
          : ""
      )}
      ${m.memoryTip ? `<div class="more-tip"><span class="more-tip-lab">Memory tip</span> ${e(m.memoryTip)}</div>` : ""}
      <div class="more-foot"><button type="button" class="link-btn more-redo">Explain it differently</button></div>
    </div>`;
}

async function wireExplainMore(view, exam) {
  const { body, ctx } = view;
  // v34: an account without "Explain more" keeps the explanations it already has.
  const acc = window.api.accountStatus ? await window.api.accountStatus() : null;
  const off = !!(acc && acc.usesAccountAi && acc.plan && acc.plan.off && acc.plan.off.explain);
  body.querySelectorAll(".more-btn").forEach((btn) => {
    const i = Number(btn.dataset.qi);
    const card = btn.closest(".correction-card");
    const slot = card.querySelector(".more-slot");
    const lab = btn.querySelector(".more-lab");
    const c = (exam.corrections || []).find((x) => x.questionIndex === i) || {};
    if (off && !c.more) return btn.remove();
    const show = (more) => {
      slot.innerHTML = moreHtml(more, ctx);
      slot.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      lab.textContent = "Hide the full explanation";
      if (window.Motion && window.Motion.expand) window.Motion.expand(slot);
      const redo = slot.querySelector(".more-redo");
      if (redo && off) redo.remove();
      else if (redo) redo.addEventListener("click", () => load(true));
    };
    const load = async (refresh) => {
      btn.disabled = true;
      btn.classList.add("loading");
      slot.hidden = false;
      slot.innerHTML = `<div class="more-wait"><span class="spinner"></span> Your AI model is writing a full explanation… this takes up to half a minute.</div>`;
      if (window.Sfx) window.Sfx.play("think");
      const r = await window.api.explainExamQuestion({ examId: exam.id, questionIndex: i, refresh: !!refresh });
      btn.disabled = false;
      btn.classList.remove("loading");
      if (r && r.ok) {
        c.more = r.more;
        show(r.more);
        if (window.Sfx) window.Sfx.play("open");
      } else {
        slot.innerHTML = `<div class="error-banner more-err">The explanation could not be written: ${ctx.esc((r && r.error) || "no answer from the AI")}. Try again in a moment.</div>`;
        lab.textContent = "Explain more";
      }
    };
    btn.addEventListener("click", () => {
      if (!slot.hidden && slot.querySelector(".more-box")) {
        slot.hidden = true;
        btn.setAttribute("aria-expanded", "false");
        lab.textContent = "Show the full explanation";
        return;
      }
      if (c.more) show(c.more);
      else load(false);
    });
  });
}

// Problems the student can report, per level. Reasons marked void remove the
// item from the score; every report is remembered and shown to the AI in
// future exams so the same kind of flaw is avoided.
const REPORT_REASONS = {
  mcq: [["two_correct", "More than one option is correct"], ["no_correct", "No option is correct"], ["ambiguous", "The question is ambiguous"], ["wrong_marking", "My answer was marked wrongly"], ["unnatural", "The English is unnatural"], ["too_easy", "Too easy / gives the answer away"], ["other", "Other"]],
  error_correction: [["no_error", "The sentence had no error"], ["extra_error", "It had more than one error"], ["wrong_marking", "My correction was marked wrongly"], ["ambiguous", "Ambiguous"], ["unnatural", "The English is unnatural"], ["other", "Other"]],
  definitions: [["two_correct", "More than one option is correct"], ["no_correct", "No option is correct"], ["ambiguous", "The definition fits another word too"], ["wrong_marking", "My answer was marked wrongly"], ["too_easy", "Too easy / gives the answer away"], ["other", "Other"]],
  writing: [["wrong_marking", "The marking was wrong"], ["unnatural", "The task was unnatural or unclear"], ["other", "Other"]],
};
const VOIDING = ["two_correct", "no_correct", "no_error", "extra_error", "ambiguous", "wrong_marking"];

function wireReports(view, exam) {
  const { body, ctx } = view;
  body.querySelectorAll(".report-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.qi);
      const q = exam.questions[i];
      const card = body.querySelector(`.correction-card[data-qi="${i}"]`);
      const slot = card.querySelector(".report-slot");
      if (slot.innerHTML) {
        slot.innerHTML = "";
        return;
      }
      const reasons = REPORT_REASONS[q.section] || REPORT_REASONS.writing;
      slot.innerHTML = `
        <div class="report-form">
          <select class="report-reason">${reasons.map(([v, l]) => `<option value="${v}">${ctx.esc(l)}</option>`).join("")}</select>
          <input type="text" class="report-note" placeholder="Optional: explain (helps the AI avoid it next time)" />
          <div class="btn-row">
            <button class="primary small report-send">Send report</button>
            <span class="text-muted report-hint"></span>
          </div>
        </div>`;
      const sel = slot.querySelector(".report-reason");
      const hint = slot.querySelector(".report-hint");
      const showHint = () =>
        (hint.textContent = VOIDING.includes(sel.value)
          ? "This question will be removed from your score, and its penalty taken back."
          : "Recorded so future exams avoid it; the score is not changed.");
      sel.addEventListener("change", showHint);
      showHint();
      slot.querySelector(".report-send").addEventListener("click", async () => {
        const res = await window.api.flagQuestion({
          examId: exam.id,
          questionIndex: i,
          reason: sel.value,
          note: slot.querySelector(".report-note").value.trim(),
        });
        if (res && res.ok) {
          renderResults(view, res.exam, null, `Thanks — reported.${res.voided ? " The question no longer counts and your score was updated." : ""} Future exams will avoid this.`);
        } else {
          hint.textContent = (res && res.error) || "Could not save the report.";
        }
      });
    })
  );
}

function renderResults(view, exam, summary, notice) {
  const { body, ctx } = view;
  view.currentExam = null;
  const correctionByIndex = {};
  (exam.corrections || []).forEach((c) => (correctionByIndex[c.questionIndex] = c));
  const answers = exam.answers || [];
  const finalSummary = summary || exam.summary || "";
  const hasMistakes = (exam.corrections || []).some((c) => !c.voided && verdictOf(c) !== "correct");

  let rows = "";
  let reminders = "";
  let sectionChips = "";

  if (isSectioned(exam.questions)) {
    const value = { correct: 1, partial: 0.5, incorrect: 0 };
    rows = SECTION_ORDER.map((sid) => {
      const idx = exam.questions.map((q, i) => (q.section === sid ? i : -1)).filter((i) => i >= 0 && correctionByIndex[i]);
      if (!idx.length) return "";
      const counted = idx.filter((i) => !correctionByIndex[i].voided);
      const pts = counted.reduce((s, i) => s + value[verdictOf(correctionByIndex[i])], 0);
      sectionChips += `<div class="ex-tile"><span class="ex-tile-name">${ctx.esc(SECTION_INFO[sid].title.split(" — ")[1])}</span><strong>${pts}/${counted.length}</strong><span class="ex-tile-bar"><i style="width:${counted.length ? Math.round((pts / counted.length) * 100) : 0}%"></i></span></div>`;
      return `
        <div class="exam-section">
          <div class="exam-section-head">
            <h3>${ctx.esc(SECTION_INFO[sid].title)}</h3>
            <span class="text-muted">${pts}/${counted.length}</span>
          </div>
          ${idx.map((i, n) => correctionCard(exam.questions[i], i, correctionByIndex[i], answers[i], ctx, `${n + 1}.`)).join("")}
        </div>`;
    }).join("");

    // Key reminders: the rules behind every mistake, one line each.
    const seen = new Set();
    const lines = [];
    exam.questions.forEach((q, i) => {
      const c = correctionByIndex[i];
      if (!c || c.voided || verdictOf(c) === "correct") return;
      const key = c.patternKey || (q.meta && q.meta.patternKey) || "";
      const rule = c.patternRule || (q.meta && q.meta.rule) || "";
      if (!key && !rule) return;
      const k = (key || rule).toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      lines.push(`<tr><td><strong>${ctx.esc(key || q.word)}</strong></td><td>${ctx.esc(rule)}</td></tr>`);
    });
    if (lines.length) {
      reminders = `
        <h2>Key reminders from this exam</h2>
        <table class="reminder-table">${lines.join("")}</table>`;
    }
  } else {
    rows = exam.questions
      .map((q, i) => (correctionByIndex[i] ? correctionCard(q, i, correctionByIndex[i], answers[i], ctx, `${i + 1}.`) : ""))
      .join("");
  }

  const score = Math.max(0, Math.min(100, Number(exam.score) || 0));
  const tone = score >= 80 ? "good" : score >= 60 ? "mid" : "low";
  const ringLen = 2 * Math.PI * 40;
  if (view.setChrome) view.setChrome(null, `Results${exam.created_at ? ` · ${modeLabel(exam.mode)} exam, ${ctx.formatDate(exam.created_at)}` : ""}`);
  body.innerHTML = `
    <div class="card ex-result">
      <div class="ex-result-head">
        <div class="ex-score ${tone}" role="img" aria-label="Score: ${score} percent">
          <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" stroke="#E6EDF3" stroke-width="8" fill="none"/><circle class="v" cx="48" cy="48" r="40" stroke-width="8" fill="none" stroke-linecap="round" stroke-dasharray="${((score / 100) * ringLen).toFixed(1)} ${ringLen.toFixed(1)}" transform="rotate(-90 48 48)"/></svg>
          <strong>${score}</strong><span>%</span>
        </div>
        <div class="ex-result-text">
          <h2>Exam results</h2>
          ${finalSummary ? `<p>${ctx.esc(finalSummary)}</p>` : ""}
        </div>
        <div class="ex-result-actions">
          ${hasMistakes ? `<button class="primary" id="btn-practice">Practise my mistakes</button>` : ""}
          <button class="secondary" id="btn-back">Back to exam setup</button>
        </div>
      </div>
      ${notice ? `<div class="banner success" style="margin:16px 0 0;">${ctx.esc(notice)}</div>` : ""}
      ${sectionChips ? `<div class="ex-tiles">${sectionChips}</div>` : ""}
    </div>
    ${reminders ? `<div class="card ex-reminders">${reminders}</div>` : ""}
    <div class="card ex-answers">
      <div class="card-title-row">
        <h2>Your answers</h2>
        ${
          hasMistakes
            ? `<div class="ex-seg" role="group" aria-label="Which answers to show"><button class="on" data-show="all" aria-pressed="true">All answers</button><button data-show="mistakes" aria-pressed="false">Only mistakes</button></div>`
            : ""
        }
      </div>
      ${rows}
    </div>
    <div class="card"><div id="exam-chat"></div></div>
  `;
  body.querySelectorAll(".ex-seg button").forEach((b) =>
    b.addEventListener("click", () => {
      const only = b.dataset.show === "mistakes";
      body.querySelector(".ex-answers").classList.toggle("only-mistakes", only);
      body.querySelectorAll(".ex-seg button").forEach((x) => {
        x.classList.toggle("on", x === b);
        x.setAttribute("aria-pressed", String(x === b));
      });
    })
  );
  body.querySelector("#btn-back").addEventListener("click", () => renderModeSelection(view, { source: "smart", excludeIds: [] }));
  const practice = body.querySelector("#btn-practice");
  if (practice)
    practice.addEventListener("click", () => renderModeSelection(view, { source: "exam", examId: exam.id, excludeIds: [] }));
  wireReports(view, exam);
  wireExplainMore(view, exam); // v28
  if (exam.id) {
    window.Chat.mount(body.querySelector("#exam-chat"), ctx, {
      contextType: "exam",
      contextId: exam.id,
      heading: "Ask the AI about this exam (e.g. challenge a mark)",
    });
  }
}

async function renderHistory(view) {
  const { body, ctx } = view;
  const exams = await window.api.listExams();
  view.setChrome("history", exams.length ? `${exams.length} exam${exams.length === 1 ? "" : "s"} taken` : "");
  if (!exams.length) {
    body.innerHTML = `<div class="card ex-busy"><p><strong>No exams yet.</strong> An exam checks your words in four levels, from meanings to free writing.</p><button class="primary" id="hist-new">Create your first exam</button></div>`;
    body.querySelector("#hist-new").addEventListener("click", () => renderModeSelection(view));
    return;
  }
  const graded = exams.filter((e) => e.status === "graded" && e.score != null);
  const recent = graded.slice(0, 5);
  const avg = recent.length ? Math.round(recent.reduce((a, e) => a + Number(e.score), 0) / recent.length) : null;
  const best = graded.length ? Math.max(...graded.map((e) => Number(e.score))) : null;
  const stats =
    avg == null
      ? ""
      : `<p class="ex-hist-stats">Average of your last ${recent.length === 1 ? "exam" : `${recent.length} exams`}: <strong>${avg}%</strong> · Best: <strong>${best}%</strong></p>`;
  const tone = (n) => (n >= 80 ? "good" : n >= 60 ? "mid" : "low");
  const row = (e) => {
    const done = e.status === "graded";
    const name = `${modeLabel(e.mode)} exam`;
    return `
      <div class="ex-hist-row">
        <button class="ex-hist-open" data-open-exam="${e.id}" title="${done ? "See the results" : "Continue this exam"}">
          <span class="ex-hist-name">${ctx.esc(name)}</span>
          <span>${ctx.formatDate(e.created_at)}</span>
          <span>${e.question_count} question${e.question_count === 1 ? "" : "s"}</span>
          ${done ? `<span class="ex-pill ${tone(Number(e.score))}">${e.score}%</span>` : `<span class="ex-pill draft">Not finished</span>`}
        </button>
        <button class="ex-del" data-del-exam="${e.id}" title="Delete this exam" aria-label="Delete the ${ctx.esc(name)} from ${ctx.formatDate(e.created_at)}">${TRASH_SVG}</button>
      </div>`;
  };
  body.innerHTML = `
    <div class="card">
      <div class="card-title-row"><h2>Past exams</h2>${stats}</div>
      <div class="ex-hist-cols" aria-hidden="true"><span>Exam</span><span>Date</span><span>Size</span><span>Score</span></div>
      <div id="history-list">${exams.map(row).join("")}</div>
    </div>
  `;
  body.querySelectorAll("[data-open-exam]").forEach((b) =>
    b.addEventListener("click", async () => {
      const full = await window.api.getExam(Number(b.dataset.openExam));
      if (full.status === "graded") renderResults(view, full, null);
      else renderExamForm(view, full);
    })
  );
  body.querySelectorAll("[data-del-exam]").forEach((b) =>
    b.addEventListener("click", async () => {
      const e = exams.find((x) => x.id === Number(b.dataset.delExam));
      if (!e) return;
      if (!(await window.AppDialog.confirm(`Delete the ${modeLabel(e.mode)} exam from ${ctx.formatDate(e.created_at)}? Its answer sheet and any chat about it are removed. This cannot be undone.`, { title: "Delete this exam?", ok: "Delete", danger: true }))) return;
      await window.api.deleteExams([e.id]);
      renderHistory(view);
    })
  );
}
