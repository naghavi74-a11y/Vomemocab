// Today — the short daily practice (Phase 2 of the learning-science audit).
// Home: what is due, a Start button, daily settings. Session: one item at a
// time, answer with "I'm sure" or "I'm guessing", feedback, then Next.

window.Views = window.Views || {};

const TODAY_IDK = "__idk__";

window.Views.today = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view today-view";
    root.appendChild(container);
    const view = { container, ctx, alive: true, onKey: null };

    const s = await window.api.todaySummary();
    if (s.session && !s.session.finished) renderSession(view, s.session);
    else renderHome(view, s);

    return () => {
      if (view.flushDraft) view.flushDraft(); // v23: keep a half-written answer
      if (view.pollT) clearTimeout(view.pollT);
      view.alive = false;
      if (view.sheetListener) window.removeEventListener("app:sheet-ready", view.sheetListener);
      if (view.offDone) view.offDone();
      if (view.onKey) document.removeEventListener("keydown", view.onKey);
    };
  },
};

function setKeys(view, handler) {
  if (view.onKey) document.removeEventListener("keydown", view.onKey);
  view.onKey = handler;
  if (handler) document.addEventListener("keydown", handler);
}

// ------------------------------------------------------------ home

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many || one + "s"}`;
}

function renderHome(view, s) {
  const { container, ctx } = view;
  const sess = s.session;
  const doneToday = sess && sess.finished;
  const st = s.settings;
  const p = s.practice || { week: [], streak: 0, daysThisWeek: 0 };
  const stages = s.stages || { listen: 0, use: 0, newPreview: [] };
  const voice =
    window.LANG.code !== "en"
      ? `a ${window.LANG.name}` // v26: one voice per language other than English
      : { en_US: "an American", en_GB: "a British", mix: "a British or American" }[st.listenAccent] || "an American";

  // ---- the practice card ----
  let practice;
  if (s.queueLength) {
    const stage = (n, spot, title, text, extra) => `
      <li class="tp-stage">
        <div class="tp-stage-top">${window.Art.spot(spot, 60)}<span class="tp-stage-num">${n}</span></div>
        <h3>${title}</h3>
        <p>${text}</p>
        ${extra || ""}
      </li>`;
    const reviewTxt = s.reviews
      ? `${plural(s.reviews, "word")} due. Each one comes back just before you'd forget it.`
      : "Nothing due for review right now.";
    const newTxt = s.newWords
      ? `${plural(s.newWords, "word")} to meet, most useful first. Each gets a short card and two quick checks.`
      : s.newWaiting
      ? "No new words today: you've met today's quota."
      : "No new words waiting. Add some on the Words tab or from your Inbox.";
    const preview = stages.newPreview && stages.newPreview.length
      ? `<div class="tp-words">${stages.newPreview.map((w) => `<span>${ctx.esc(w)}</span>`).join("")}${s.newWords > stages.newPreview.length ? `<span>+${s.newWords - stages.newPreview.length}</span>` : ""}</div>`
      : "";
    const lu = [];
    if (stages.listen) lu.push(`${plural(stages.listen, "listening item")} in ${voice} voice`);
    if (stages.use) lu.push(`${plural(stages.use, "question")} on using your words`);
    const luTxt = lu.length ? `${lu.join(", then ")}.` : "Listening starts once a word's recall lasts a few days.";
    practice = `
      <ol class="tp-stages">
        ${stage(1, "recall", "Review", reviewTxt, s.reviews ? `<div class="tp-chips">${window.Art.chip("recall")}${window.Art.chip("meaning")}</div>` : "")}
        ${stage(2, "meaning", "New words", newTxt, preview)}
        ${stage(3, "listening", "Listen and use", luTxt, stages.listen || stages.use ? `<div class="tp-chips">${stages.listen ? window.Art.chip("listening") : ""}${stages.use ? window.Art.chip("use") : ""}</div>` : "")}
      </ol>
      <div class="tp-bar">
        <span>${doneToday ? "You've practised today already. This round is extra." : s.reviews ? "The words closest to slipping come first." : "Ready when you are."}</span>
        <button class="primary tp-start" id="btn-start">${doneToday ? "Practise more" : "Start practice"} <kbd>Enter</kbd></button>
      </div>`;
  } else {
    const msg = doneToday
      ? "You're done for today. New reviews appear as your words fall due."
      : s.missing.length
      ? "Nothing to practise yet: the words that are due need a study sheet first."
      : "Nothing is due right now. New reviews appear as your words fall due.";
    practice = `
      <div class="tp-empty">
        ${doneToday ? window.Art.spot("sun", 84) : window.Brain.big(2, 96)}
        <div>
          <p class="tp-empty-msg">${ctx.esc(msg)}</p>
          ${doneToday ? `<p class="text-muted">Today: ${plural(sess.stats.answered, "answer")}, ${sess.stats.firstTryRight} right the first time.</p>` : ""}
          ${doneToday && sess.deeper ? `<button class="secondary small" id="btn-result" style="margin-top:12px;">See today's result</button>` : ""}
        </div>
      </div>`;
  }

  const notes = [];
  if (s.remainingDue) notes.push(`${plural(s.remainingDue, "more word")} ${s.remainingDue === 1 ? "is" : "are"} due after this round. Run another when you have time.`);
  if (s.deferred && s.deferred.length)
    notes.push(
      `Waiting a few days so similar words don't get mixed up: ${s.deferred
        .slice(0, 4)
        .map((d) => `${ctx.esc(d.word)}${d.because ? ` (close to ${ctx.esc(d.because)})` : ""}`)
        .join(", ")}${s.deferred.length > 4 ? "…" : ""}.`
    );
  if (!s.aiOn) notes.push("No AI model is connected, so practice skips sentence writing. Everything else works offline.");

  // ---- missing study sheets ----
  const missingSessions = Array.from(new Set(s.missing.map((m) => m.sessionId)));
  const missing = s.missing.length
    ? `<div class="card today-missing">
        <p>${plural(s.missing.length, "word")} can't be practised yet because ${s.missing.length === 1 ? "it has" : "they have"} no study sheet: ${s.missing
          .slice(0, 8)
          .map((m) => ctx.esc(m.word))
          .join(", ")}${s.missing.length > 8 ? "…" : ""}.</p>
        <div class="btn-row" style="margin-top:12px;">
          ${s.aiOn ? `<button class="primary" id="btn-write-sheets">Write the missing study sheets (${plural(missingSessions.length, "session")})</button>` : ""}
          <button class="secondary" id="btn-sheets">Open Study sheets</button>
        </div>
        <p class="text-muted" id="write-status" style="margin-top:10px;">${s.aiOn ? "Your AI model writes them one session at a time. You can practise the ready words meanwhile, but exams wait until it finishes." : "Connect an AI model in Settings to write the missing sheets."}</p>
      </div>`
    : "";
  const exam =
    s.lastExamDays == null || s.lastExamDays >= 7
      ? `<div class="today-exam"><span>${s.lastExamDays == null ? "You haven't taken an exam yet." : `Your last exam was ${s.lastExamDays} days ago.`} A weekly exam checks all levels together.</span> <button class="secondary small" id="btn-exam">Open Exam center</button></div>`
      : "";
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === st.reminderHour ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("");
  const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const streakSub =
    p.daysThisWeek >= 7
      ? "Every day this week"
      : p.daysThisWeek >= 3
      ? `${p.daysThisWeek} of the last 7 days`
      : `${3 - p.daysThisWeek} more ${3 - p.daysThisWeek === 1 ? "day" : "days"} for "3 this week"`;

  container.innerHTML = `
    <header class="today-head">
      <div>
        <span class="today-date">${ctx.esc(date)}</span>
        <h1>${greeting()}</h1>
      </div>
      <div class="today-streak">
        ${weekStripHtml(p.week)}
        <div class="today-streak-text"><strong>${p.streak ? `${plural(p.streak, "day")} in a row` : "Start a streak today"}</strong><span>${streakSub}</span></div>
      </div>
    </header>
    <section class="card tp-card" aria-labelledby="tp-title">
      <div class="tp-sea">
        ${overallBrainHtml(s)}
        <div class="tp-head"><h2 id="tp-title">Today's practice</h2><span>${s.queueLength ? `About ${plural(s.minutes, "minute")} · ${plural(s.queueLength, "item")} in three stages` : doneToday ? "Done for today" : "Nothing due"}</span></div>
      </div>
      ${practice}
      ${notes.length ? `<div class="tp-notes">${notes.map((n) => `<p>${n}</p>`).join("")}</div>` : ""}
    </section>
    ${missing}
    <div class="today-grid">
      ${weekCardHtml(s, ctx)}
      ${depthCardHtml(s, ctx)}
    </div>
    ${exam}
    <details class="card today-how">
      <summary><h2>How it works</h2></summary>
      <p>Each word comes back just before you are likely to forget it. You type the word from memory, and the hints fade as your memory grows: first a choice, then the first letter, then nothing, then a sentence of your own. Tap <strong>I'm guessing</strong> whenever you aren't sure. It keeps your schedule honest, and a missed word comes back a few items later until you get it right. Each time you remember a word after a longer gap, its brain grows and more of its connections light up, until it shines gold: mastered.</p>
    </details>
    <div class="card">
      <div class="card-title-row"><h2>Daily settings</h2><span class="text-muted" id="set-status"></span></div>
      <div class="today-settings">
        <label class="ts-field">New words per day
          <input type="number" id="set-new" min="0" max="20" value="${st.newPerDay}" />
        </label>
        <label class="checkbox-row ts-check" ${window.api.isWeb ? "hidden" : ""}>
          <input type="checkbox" id="set-rem" ${st.reminderEnabled ? "checked" : ""} style="width:auto;margin:0;" />
          <span>Daily reminder at</span>
          <select id="set-hour">${hours}</select>
        </label>
      </div>
      <p class="text-muted" style="margin-top:8px;">${s.newWaiting ? `${plural(s.newWaiting, "new word")} waiting to be introduced.` : "No new words waiting — add some on the Words tab."}</p>
    </div>
  `;

  const go = container.querySelector("#btn-start");
  const startNow = async () => {
    if (!go || go.disabled) return;
    go.disabled = true;
    // v25: the "ready, go" tune (a click on the button has already started it).
    if (window.Sfx && !window.Sfx.musicPlaying()) window.Sfx.music("start");
    const r = await window.api.todayStart({ fresh: !!doneToday });
    if (r.empty) {
      go.outerHTML = `<p class="text-muted">${ctx.esc(r.message)}</p>`;
      return;
    }
    renderSession(view, r.session);
  };
  if (go) go.addEventListener("click", startNow);
  // Enter starts practice (unless you are typing in a field).
  setKeys(view, (e) => {
    if (e.key !== "Enter" || !go) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (["INPUT", "TEXTAREA", "SELECT", "BUTTON", "SUMMARY"].includes(tag)) return;
    e.preventDefault();
    startNow();
  });
  const res = container.querySelector("#btn-result");
  if (res) res.addEventListener("click", () => renderDone(view, sess));
  const ws = container.querySelector("#btn-write-sheets");
  if (ws)
    ws.addEventListener("click", async () => {
      ws.disabled = true;
      const r = await window.api.todayWriteMissingSheets(missingSessions);
      const wst = container.querySelector("#write-status");
      if (r && r.started) view.writing = true;
      if (r && r.started) wst.textContent = `Writing ${plural(r.sessions, "study sheet")}… each one is added here as soon as it is ready.`;
      else if (r && r.busy) { wst.textContent = "Another process is running. Try again when it has finished."; ws.disabled = false; }
    });
  if (s.job && s.job.type === "sheet") view.writing = true;
  if (ws && view.writing) {
    ws.disabled = true;
    container.querySelector("#write-status").textContent = "Writing the missing study sheets… each one is added here as soon as it is ready.";
  }
  if (!view.sheetListener) {
    view.offDone = window.api.onTodaySheetsDone
      ? window.api.onTodaySheetsDone(async () => {
          view.writing = false;
          if (view.alive && container.querySelector(".tp-card")) renderHome(view, await window.api.todaySummary());
        })
      : null;
    view.sheetListener = async () => {
      if (!view.alive || !container.querySelector(".tp-card")) return;
      renderHome(view, await window.api.todaySummary());
    };
    window.addEventListener("app:sheet-ready", view.sheetListener);
  }
  container.querySelectorAll("[data-use]").forEach((b) =>
    b.addEventListener("click", () => openUseTask(view, b.dataset.use, b.dataset.mode))
  );
  // Words from older sheets get their register (academic / neutral /
  // informal) and value quietly in the background.
  if (s.aiOn && s.missingRegister > 0 && !view.registerAsked) {
    view.registerAsked = true;
    window.api.useFillRegister().catch(() => {});
  }
  if (s.aiOn && s.missingValue > 0 && !view.valueAsked) {
    view.valueAsked = true;
    window.api.fillValue().catch(() => {});
  }
  const bc = container.querySelector("#btn-check");
  if (bc) bc.addEventListener("click", () => ctx.app.navigate("progress"));
  const bp = container.querySelector("#btn-progress");
  if (bp) bp.addEventListener("click", () => ctx.app.navigate("progress"));
  const sh = container.querySelector("#btn-sheets");
  if (sh) sh.addEventListener("click", () => ctx.app.navigate("sheets"));
  const ex = container.querySelector("#btn-exam");
  if (ex) ex.addEventListener("click", () => ctx.app.navigate("exams"));
  const status = container.querySelector("#set-status");
  const save = async () => {
    await window.api.todaySetSettings({
      newPerDay: Number(container.querySelector("#set-new").value),
      reminderEnabled: container.querySelector("#set-rem").checked,
      reminderHour: Number(container.querySelector("#set-hour").value),
    });
    status.textContent = "Saved";
    setTimeout(() => (status.textContent = ""), 1500);
  };
  ["#set-new", "#set-rem", "#set-hour"].forEach((id) => container.querySelector(id).addEventListener("change", save));
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// The last 7 days as dots, today last (ringed until practised).
function weekStripHtml(week, big) {
  if (!week || !week.length) return "";
  const label = (d) => new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" });
  const done = week.filter((d) => d.practised).length;
  return `<div class="week-strip${big ? " big" : ""}" role="img" aria-label="Practised on ${done} of the last 7 days">${week
    .map((d) => `<span class="wd${d.practised ? " on" : ""}${d.today ? " today" : ""}">${label(d)}</span>`)
    .join("")}</div>`;
}

// The brain at the top of Today: the average strength of all your words.
function overallBrainHtml(s) {
  const counts = s.depth || [0, 0, 0, 0, 0];
  const total = counts.reduce((x, y) => x + y, 0);
  const level = total ? Math.round(counts.reduce((x, c, i) => x + c * i, 0) / total) : 0;
  const L = window.Brain.LEVELS[level];
  return `<div class="tp-brain" title="All your words together: ${L.label}">${window.Brain.big(level, 156, { anim: true, label: `All your words together: ${L.label}` })}</div>`;
}

// Memory strength: how many words are at each level, plus the monthly check.
function depthCardHtml(s, ctx) {
  const counts = s.depth || [0, 0, 0, 0, 0];
  const total = counts.reduce((a, b) => a + b, 0);
  const L = window.Brain.LEVELS;
  const bar = total
    ? `<div class="ms-row">${L.map((l, i) => `<div class="ms-cell${counts[i] ? "" : " zero"}">${window.Brain.big(i, 78, { label: `${counts[i]} ${l.label.toLowerCase()}` })}<strong>${counts[i]}</strong><span>${l.label}</span></div>`).join("")}</div>`
    : `<p class="text-muted">Add words to see their memory grow.</p>`;
  const strong = counts[3] + counts[4];
  const line = !total
    ? ""
    : counts[4]
    ? `${plural(counts[4], "word")} ${counts[4] === 1 ? "is" : "are"} mastered: you recalled and used ${counts[4] === 1 ? "it" : "them"} after gaps of a month or more.`
    : strong
    ? `${plural(strong, "word")} ${strong === 1 ? "is" : "are"} strong: remembered for a month or more.`
    : "Each time you remember a word after a longer gap, more of its brain lights up.";
  const ch = s.check;
  let check = "";
  if (ch) {
    if (ch.due && ch.canRun) check = `<div class="depth-check">${window.Art.spot("sun", 40, 4)}<span>Monthly recall check is ready: words you know well, typed from memory with no hints.</span><button class="secondary small" id="btn-check">Start check</button></div>`;
    else if (ch.last) check = `<div class="depth-check quiet"><span>Last monthly check: you recalled ${ch.last.rate}% without hints.</span><button class="link-btn inline" id="btn-check">See it</button></div>`;
  }
  return `
    <section class="card depth-card" aria-labelledby="dp-title">
      <div class="card-title-row"><h2 id="dp-title">Memory strength</h2><button class="link-btn inline" id="btn-progress">All progress</button></div>
      ${bar}
      ${line ? `<p class="depth-line">${line}</p>` : ""}
      ${check}
    </section>`;
}

// ------------------------------------------------------------ practice done

// v25: the sound of an answer, and a little run of notes for a streak of right answers.
function answerSound(view, it, fb) {
  const S = window.Sfx;
  if (!S) return;
  const st = fb.status;
  if (st === "correct" || st === "right") {
    view.combo = (view.combo || 0) + 1;
    S.play("correct");
    const c = view.combo;
    if (c === 3 || c === 5 || (c >= 10 && c % 5 === 0)) setTimeout(() => S.play("combo"), 380);
  } else if (st === "partial" || st === "spelling" || st === "idk") {
    view.combo = 0;
    S.play("partial");
  } else {
    view.combo = 0;
    S.play("wrong");
  }
}

function renderDone(view, sess) {
  const { container, ctx } = view;
  // v25: a victory tune (a bigger fanfare when every answer was right the
  // first time); then each brain that grows gets a level-up sound, and a
  // mastered word its own little fanfare.
  if (window.Sfx && !view.doneSounded) {
    view.doneSounded = true;
    const S = window.Sfx;
    const st0 = sess.stats || {};
    const perfect = st0.answered > 0 && st0.firstTryRight === st0.answered;
    const len = S.music(perfect ? "fanfare" : "victory") || (S.play("done"), 0.5);
    const ups = (sess.deeper || []).slice(0, 6);
    const startAt = Math.max(2600, len * 1000 + 200);
    ups.forEach((w, i) => setTimeout(() => view.alive && S.play(w.to === 4 ? "mastered" : "levelup"), startAt + i * 420));
  }
  setKeys(view, null);
  const L = window.Brain.LEVELS;
  const deeper = sess.deeper || [];
  const shown = deeper.slice(0, 12);
  const brains = shown
    .map(
      (w, i) => `<div class="done-brain" style="--d:${(0.2 + i * 0.18).toFixed(2)}s">${window.Brain.big(w.to, 140, { from: w.from, anim: true, label: `${w.word}: ${L[w.from].label} to ${L[w.to].label}` })}<strong>${ctx.esc(w.word)}</strong><span>${L[w.from].label} → <b class="lv-${L[w.to].id}">${L[w.to].label}</b></span></div>`
    )
    .join("");
  const more = deeper.length > shown.length ? `<p class="text-muted done-more">and ${plural(deeper.length - shown.length, "more word")}.</p>` : "";
  const st = sess.stats || {};
  const mins = sess.startedAt && sess.finishedAt ? Math.max(1, Math.round((new Date(sess.finishedAt) - new Date(sess.startedAt)) / 60000)) : null;
  const mastered = deeper.filter((w) => w.to === 4);
  const p = sess.practice || { week: [], streak: 0, daysThisWeek: 0 };
  const earned =
    p.daysThisWeek >= 7
      ? ["Earned: every day this week", "Seven days out of seven."]
      : p.daysThisWeek >= 3
      ? [`Earned: ${p.daysThisWeek} days this week`, p.daysThisWeek < 7 ? `Next: every day this week (${7 - p.daysThisWeek} to go)` : ""]
      : ["Next: 3 days this week", `${3 - p.daysThisWeek} more ${3 - p.daysThisWeek === 1 ? "day" : "days"} to go`];
  const why = (m) =>
    m.status === "spelling"
      ? "Right word, check the spelling."
      : m.status === "idk"
      ? "You didn't know it yet. It comes back with a hint."
      : m.status === "partial"
      ? "Nearly. See the fixes next time."
      : m.typed
      ? `You wrote "${ctx.esc(m.typed)}". It comes back soon.`
      : "It comes back soon.";
  const misses = (sess.misses || [])
    .map((m) => `<div class="miss-row"><span class="miss-word">${ctx.esc(m.answer || m.word)}</span><span>${why(m)}</span></div>`)
    .join("");

  container.innerHTML = `
    <section class="done-brains" aria-label="Words that got stronger today">
      <div class="done-brains-head"><span>Memory strength after today</span><strong>${deeper.length ? `${plural(deeper.length, "word")} got stronger` : "Your words held their strength"}</strong></div>
      ${deeper.length ? `<div class="done-brain-grid">${brains}</div>${more}` : `<p class="text-muted">No word moved up a level this time. Words move up when you remember them after a longer gap, so keep coming back on the days they are due.</p>`}
    </section>
    <header class="done-head">
      <h1>Practice done</h1>
      <ul class="done-facts">
        <li>${checkIcon()}${st.firstTryRight || 0} of ${plural(st.answered || 0, "answer")} right the first time</li>
        ${mastered.length ? `<li>${upIcon()}${mastered.map((w) => ctx.esc(w.word)).join(", ")} ${mastered.length === 1 ? "is" : "are"} now mastered</li>` : deeper.length ? `<li>${upIcon()}${plural(deeper.length, "word")} got stronger</li>` : ""}
        ${mins ? `<li>${clockIcon()}${plural(mins, "minute")}</li>` : ""}
      </ul>
    </header>
    <div class="today-grid">
      <section class="card">
        <h2>${p.streak ? `${plural(p.streak, "day")} in a row` : "Practice streak"}</h2>
        ${weekStripHtml(p.week, true)}
        <div class="earned">${window.Art.spot("sun", 46, 4)}<div><strong>${earned[0]}</strong><span>${earned[1]}</span></div></div>
      </section>
      <section class="card">
        <h2>${misses ? "Look again at" : "Nothing missed"}</h2>
        ${misses || `<p>Every answer was right the first time. Well done.</p>`}
      </section>
    </div>
    <div class="btn-row"><button class="primary tp-start" id="btn-home">Back to Today <kbd>Enter</kbd></button></div>`;
  const home = async () => renderHome(view, await window.api.todaySummary());
  container.querySelector("#btn-home").addEventListener("click", home);
  setTimeout(() => { container.querySelector("#btn-home").focus({ preventScroll: true }); const sc = container.closest("#view-root") || document.scrollingElement; if (sc) sc.scrollTop = 0; container.scrollIntoView({ block: "start" }); }, 30);
}

function checkIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12 L10 17 L19 7" stroke="#13865C" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function upIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20 V6 M6 12 L12 6 L18 12" stroke="#2F8CE0" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function clockIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke="#17213A" stroke-width="2"/><path d="M12 8 V12 L15 14" stroke="#17213A" stroke-width="2" stroke-linecap="round"/></svg>`;
}

// ------------------------------------------------------------ session

const TYPE_LABEL = {
  intro: "New word",
  choose_meaning: "Choose the meaning",
  recall_cued: "Type the word",
  recall_free: "Type the word",
  use_sentence: "Use it in a sentence",
  dictation: "Listen and type the word",
  listen_meaning: "Listen to the sentence",
  register_choice: "Where does it fit?",
};
const CHOICE_TYPES = ["choose_meaning", "listen_meaning", "register_choice"];

const SLOW_ICON =
  '<svg class="slow-ico" viewBox="0 0 12 9" width="18" height="14" aria-hidden="true" shape-rendering="crispEdges">' +
  '<rect x="3" y="1" width="5" height="1"/><rect x="2" y="2" width="7" height="1"/><rect x="1" y="3" width="9" height="2"/>' +
  '<rect x="9" y="2" width="2" height="2"/><rect x="11" y="3" width="1" height="1"/><rect x="0" y="5" width="11" height="1"/>' +
  '<rect x="1" y="6" width="2" height="2"/><rect x="7" y="6" width="2" height="2"/></svg>';
// v27d: a slow button next to every Play in the listening questions.
const slowBtn = (label = "Slow") =>
  `<button class="secondary listen-slow" data-play="slow" title="Play it slowly">${SLOW_ICON}<span>${label}</span></button>`;

// Play the current item's audio (the text itself never reaches the screen).
// slow = the same voice speaking slowly (made the first time it is asked for).
async function playItemAudio(view, it, btn, slow = false) {
  // Shared player (audio.js): a new click stops the sound already playing.
  const token = (view.audioToken = (view.audioToken || 0) + 1);
  window.Pron.stop();
  try {
    view.audioCache = view.audioCache || {};
    const key = slow ? `${it.id}:slow` : it.id;
    if (!view.audioCache[key]) {
      if (btn) btn.classList.add("loading");
      const r = await window.api.todayAudio(it.id, { slow });
      if (btn) btn.classList.remove("loading");
      if (!r || !r.ok) throw new Error((r && r.error) || "No audio");
      view.audioCache[key] = r.audio;
    }
    if (token !== view.audioToken) return; // clicked again meanwhile
    // v25e: once the answer is shown, playing again follows the words.
    const follow = view.container.querySelector("#today-fb .lf");
    if (follow && window.Pron.playFollow) await window.Pron.playFollow(view.audioCache[key], follow, btn);
    else await window.Pron.playSrc(view.audioCache[key], btn);
  } catch (e) {
    if (btn) btn.classList.remove("playing", "loading");
    const err = view.container.querySelector("#today-err");
    if (err) err.innerHTML = `<div class="banner error" style="margin-top:12px;">The audio could not be played: ${view.ctx.esc(e.message)}</div>`;
  }
}

function regChip(it, ctx) {
  if (!it.register) return "";
  const label = { academic: "Academic", neutral: "Neutral", informal: "Informal" }[it.register] || it.register;
  return `<span class="register-tag reg-${ctx.esc(it.register)}" title="${ctx.esc(it.registerNote || "")}">${label}</span>`;
}

function choiceOptionsHtml(it, ctx) {
  return `<div class="option-row">
        ${it.options
          .map(
            (o, k) => `
          <label class="option-label"><input type="radio" name="tq" value="${ctx.esc(o)}" />
            <span><strong>${"ABCD"[k]})</strong> ${ctx.esc(o)}</span></label>`
          )
          .join("")}
      </div>`;
}

function progressHtml(sess) {
  const total = sess.total || 0;
  const cur = Math.min(sess.pos + 1, total);
  // One segment per item while they fit; a smooth bar for long sessions.
  const bar =
    total && total <= 40
      ? `<div class="seg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${sess.pos}" aria-label="Item ${cur} of ${total}">${Array.from(
          { length: total },
          (_, i) => `<span class="${i < sess.pos ? "done" : i === sess.pos ? "now" : ""}"></span>`
        ).join("")}</div>`
      : `<div class="seg-bar smooth" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${sess.pos}" aria-label="Item ${cur} of ${total}"><span style="width:${total ? Math.round((sess.pos / total) * 100) : 0}%"></span></div>`;
  return `
    <div class="today-bar">
      <button class="link-btn today-leave" id="btn-leave" data-sfx="pause"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5 L8 12 L15 19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>End for now</button>
      ${bar}
      <span class="today-count">${cur} of ${total}</span>
    </div>`;
}

// Which skill an item trains: its colour band and small illustration.
const SKILL_OF_TYPE = {
  intro: "meaning",
  choose_meaning: "meaning",
  recall_cued: "recall",
  recall_free: "recall",
  use_sentence: "use",
  register_choice: "use",
  dictation: "listening",
  listen_meaning: "listening",
};
const BAND_NOTE = {
  intro: "New word",
  recall_cued: "With the first letter",
  recall_free: "From memory",
  dictation: "Listening + spelling",
};

function answerButtons(disabled) {
  return `
    <div class="today-actions">
      <button class="primary" data-conf="sure" ${disabled ? "disabled" : ""}>I'm sure <kbd>Enter</kbd></button>
      <button class="secondary" data-conf="guess" ${disabled ? "disabled" : ""}>I'm guessing</button>
      <button class="link-btn today-idk" data-idk="1">I don't know</button>
    </div>`;
}

function itemHtml(it, ctx) {
  const pos = it.pos ? `<span class="pos-tag">${ctx.esc(it.pos)}</span>` : "";
  const retry = it.retry ? `<span class="today-retry">Again: try once more</span>` : "";
  const skill = SKILL_OF_TYPE[it.type] || "meaning";
  const sk = window.Art.SK[skill];
  const head = `<div class="tq-band" style="background:${sk.soft}">
      <span class="tq-band-label"><span class="skill-dot" style="background:${sk.solid}"></span>${sk.label} · ${(TYPE_LABEL[it.type] || "").replace(/^./, (c) => c.toLowerCase())}</span>
      <span class="tq-band-note">${retry || BAND_NOTE[it.type] || ""}</span>
    </div>`;
  if (it.type === "intro") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}${regChip(it, ctx)}${window.Pron.button(it.word)}</div>
      <p class="today-meaning">${ctx.esc(it.meaning)}</p>
      ${it.register && it.registerNote ? `<p class="today-note">${ctx.esc(it.registerNote)}</p>` : ""}
      ${it.context ? `<p class="today-yours"><span class="today-yours-label">Your sentence${it.source ? ` — ${ctx.esc(it.source)}` : ""}</span>“${ctx.esc(it.context)}”</p>` : ""}
      ${it.example ? `<p class="today-example">“${ctx.esc(it.example)}”</p>` : ""}
      ${it.keyPhrase ? `<p class="today-note"><strong>${ctx.esc(it.keyPhrase.label)}:</strong> ${ctx.esc(it.keyPhrase.text)}</p>` : ""}
      <p class="text-muted">Say it aloud once. You'll be asked to recall it twice in this session.</p>
      <div class="today-actions"><button class="primary" id="btn-got">Got it <kbd>Enter</kbd></button></div>`;
  }
  if (it.type === "choose_meaning") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}</div>
      <div class="option-row">
        ${it.options
          .map(
            (o, k) => `
          <label class="option-label"><input type="radio" name="tq" value="${ctx.esc(o)}" />
            <span><strong>${"ABCD"[k]})</strong> ${ctx.esc(o)}</span></label>`
          )
          .join("")}
      </div>
      ${answerButtons(true)}`;
  }
  if (it.type === "dictation") {
    return `
      ${head}
      <div class="today-listen"><button class="secondary listen-btn" data-play="1">▶ Play</button>${slowBtn()}<span class="text-muted">Listen, then type the word you hear. Play it as often as you like, or slowly if you can't catch it.</span></div>
      <input type="text" id="tq-input" class="today-input" autocomplete="off" spellcheck="false" placeholder="Type what you hear" />
      ${answerButtons(false)}`;
  }
  if (it.type === "listen_meaning") {
    return `
      ${head}
      <div class="today-listen"><button class="secondary listen-btn" data-play="1">▶ Play the sentence</button>${slowBtn()}<span class="text-muted">One word in it is a word you studied. Which meaning do you hear? Too fast? Play it slowly.</span></div>
      ${choiceOptionsHtml(it, ctx)}
      ${answerButtons(true)}`;
  }
  if (it.type === "register_choice") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}</div>
      <p class="today-meaning" style="font-size:18px;">Where would you naturally use this word?</p>
      ${choiceOptionsHtml(it, ctx)}
      ${answerButtons(true)}`;
  }
  if (it.type === "use_sentence") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}</div>
      <p class="today-meaning">${ctx.esc(it.meaning)}</p>
      <p class="text-muted">Write one sentence of your own that uses this word naturally, about anything you like.</p>
      ${it.focusLine ? `<p class="sfb-focusline">${ctx.esc(it.focusLine)}</p>` : ""}
      <textarea id="tq-text" rows="3" placeholder="Your sentence…"></textarea>
      <div class="today-actions">
        <button class="primary" data-conf="sure">Check <kbd>Ctrl+Enter</kbd></button>
        <button class="link-btn today-idk" data-idk="1">I don't know</button>
      </div>`;
  }
  // recall
  const second = it.secondChance
    ? `<div class="banner info today-second">Right meaning — which word did you study? ${it.secondNote ? ctx.esc(it.secondNote) : ""}</div>`
    : "";
  return `
    ${head}
    ${second}
    <p class="today-meaning">${ctx.esc(it.meaning)} ${pos}</p>
    ${
      it.cue
        ? // Cued recall: type straight into the blank, one letter per line.
          it.cloze && it.cloze.includes("_____")
          ? `<p class="today-cloze">${ctx.esc(it.cloze).replace("_____", letterBoxesHtml(it.cue))}</p>`
          : `<div class="today-cue">${letterBoxesHtml(it.cue)}</div>`
        : `${it.cloze ? `<p class="today-cloze">${ctx.esc(it.cloze).replace("_____", '<span class="gap">_____</span>')}</p>` : ""}
           <input type="text" id="tq-input" class="today-input" autocomplete="off" spellcheck="false" placeholder="Type the word" />`
    }
    ${answerButtons(false)}`;
}

// ---- letter boxes (cued recall) ----
// The blank shows one line per missing letter and you type straight into it:
// the first letter is given, each typed letter moves to the next line,
// Backspace goes back, a pasted word fills the lines.
function cueShape(cue) {
  if (Array.isArray(cue.shape) && cue.shape.length) return cue.shape;
  // sessions saved before v12d: rebuild from "a _ _ _   b _ _"
  return String(cue.pattern)
    .split(/\s{3,}/)
    .map((w) => w.split(" ").join(""));
}

function letterBoxesHtml(cue) {
  const esc = (c) => (c === "<" ? "&lt;" : c === "&" ? "&amp;" : c);
  const words = cueShape(cue);
  const total = words.reduce((n, w) => n + w.length, 0);
  const html = words
    .map((w) => {
      const cells = [...w]
        .map((c, i) => {
          if (c === "_") return `<input class="lb-cell" maxlength="2" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="letter ${i + 1}" />`;
          return `<span class="lb-fixed" data-ch="${esc(c)}">${esc(c)}</span>`;
        })
        .join("");
      return `<span class="lb-word">${cells}</span>`;
    })
    .join('<span class="lb-space"></span>');
  return `<span class="letter-boxes" id="tq-boxes" role="group" aria-label="Type the missing word, ${total} letters, one per line">${html}</span>`;
}

// Wire the boxes; returns an input-like object ({ value, focus }).
function bindLetterBoxes(root) {
  const box = root.querySelector("#tq-boxes");
  if (!box) return null;
  const cells = Array.from(box.querySelectorAll(".lb-cell"));
  const parts = Array.from(box.querySelectorAll(".lb-word")).map((w) => Array.from(w.children));
  const idx = (el) => cells.indexOf(el);
  // Each word's given first letter, and that word's first line. If you type
  // the given letter anyway (habit), it is skipped once instead of shifting
  // every letter by one.
  const given = new Map(); // first line of a word -> its given letter
  parts.forEach((p) => {
    if (p[0] && p[0].classList.contains("lb-fixed") && p[1] && p[1].classList.contains("lb-cell")) given.set(p[1], p[0].dataset.ch);
  });
  const skipped = new Set();
  const wordEmpty = (cell) => {
    const p = parts.find((x) => x.includes(cell));
    return !p.some((n) => n !== cell && n.classList.contains("lb-cell") && n.value);
  };
  const go = (i) => {
    const c = cells[Math.max(0, Math.min(cells.length - 1, i))];
    if (c) {
      c.focus();
      c.select();
    }
  };
  const fill = (from, text) => {
    let i = from;
    for (const ch of text) {
      if (i >= cells.length) break;
      cells[i].value = ch;
      cells[i].classList.add("filled");
      i++;
    }
    go(i);
  };
  cells.forEach((cell) => {
    cell.addEventListener("input", () => {
      const v = cell.value.replace(/\s/g, "");
      if (!v) {
        cell.value = "";
        cell.classList.remove("filled");
        return;
      }
      const ch = v.slice(-1);
      const g = given.get(cell);
      if (g && !skipped.has(cell) && ch.toLowerCase() === g.toLowerCase() && v.length === 1 && wordEmpty(cell)) {
        skipped.add(cell); // the given letter typed again: ignore it once
        cell.value = "";
        cell.classList.remove("filled");
        return;
      }
      skipped.add(cell);
      cell.value = ch; // typing over a letter replaces it
      cell.classList.add("filled");
      go(idx(cell) + 1);
    });
    cell.addEventListener("keydown", (e) => {
      const i = idx(cell);
      if (e.key === "Backspace") {
        e.preventDefault();
        if (cell.value) {
          cell.value = "";
          cell.classList.remove("filled");
        } else if (i > 0) {
          cells[i - 1].value = "";
          cells[i - 1].classList.remove("filled");
          go(i - 1);
        }
      } else if (e.key === "Delete") {
        e.preventDefault();
        cell.value = "";
        cell.classList.remove("filled");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(i - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        go(i + 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        go(0);
      } else if (e.key === "End") {
        e.preventDefault();
        go(cells.length - 1);
      } else if (e.key === " ") {
        e.preventDefault(); // spaces between words are already there
      }
    });
    cell.addEventListener("paste", (e) => {
      e.preventDefault();
      let text = (e.clipboardData.getData("text") || "").replace(/\s+/g, "");
      // A whole word pasted (with its given first letter): drop the given letters.
      const full = parts.map((p) => p.map((n) => (n.classList.contains("lb-fixed") ? n.dataset.ch : "_")).join("")).join("");
      if (idx(cell) === 0 && text.length === full.length) text = [...text].filter((c, k) => full[k] === "_").join("");
      fill(idx(cell), text);
    });
    cell.addEventListener("focus", () => cell.select());
  });
  box.addEventListener("mousedown", (e) => {
    // Clicking the given letter or a gap: go to the first empty line.
    if (!e.target.classList.contains("lb-cell")) {
      e.preventDefault();
      const empty = cells.find((c) => !c.value);
      go(empty ? idx(empty) : cells.length - 1);
    }
  });
  return {
    // v23: one character per line (a space for an empty line), for drafts.
    get cellsString() {
      return cells.map((c) => (c.value || " ").slice(0, 1)).join("");
    },
    restore(str) {
      if (typeof str !== "string" || str.length !== cells.length) return;
      cells.forEach((c, k) => {
        const ch = str[k] && str[k] !== " " ? str[k] : "";
        c.value = ch;
        c.classList.toggle("filled", !!ch);
        if (ch) skipped.add(c);
      });
    },
    get value() {
      return parts
        .map((p) => p.map((n) => (n.classList.contains("lb-fixed") ? n.dataset.ch : n.value || "")).join(""))
        .join(" ");
    },
    get filled() {
      return cells.some((c) => c.value);
    },
    focus() {
      const empty = cells.find((c) => !c.value);
      go(empty ? idx(empty) : 0);
    },
  };
}

const VERDICT = {
  correct: ["good", "Correct"],
  spelling: ["warn", "Right word — check the spelling"],
  partial: ["warn", "Nearly — see the fixes"],
  wrong: ["bad", "Not quite"],
  idk: ["neutral", "Not known yet"],
  ok: ["good", ""],
};

function feedbackHtml(fb, it, ctx) {
  const [cls, label] = VERDICT[fb.status] || VERDICT.wrong;
  const showWord = fb.word && it.type !== "intro";
  const answerLine =
    CHOICE_TYPES.includes(it.type)
      ? fb.status !== "correct"
        ? `<div class="fb-answer">${it.type === "register_choice" ? "" : `${ctx.esc(fb.word)} = `}${ctx.esc(fb.correctAnswer)}</div>`
        : ""
      : it.type === "use_sentence"
      ? ""
      : `<div class="fb-answer"><span class="today-word small">${ctx.esc(fb.correctAnswer || fb.word)}</span></div>`;
  const notes = [];
  if (fb.guessedRight) notes.push("You were guessing, so this counts as weaker evidence and the word comes back a little sooner.");
  if (fb.sureWrong && it.type !== "use_sentence") notes.push("You were sure — worth a closer look. It comes back in two items.");
  else if (fb.retry) notes.push("It comes back in a few items, so you can get it right once.");
  // v25e: what the voice said, with Replay and follow-along.
  const heard = fb.heard
    ? `<div class="lf">
        <div class="lf-head"><span class="lf-label">${it.type === "dictation" ? "The word you heard" : "The sentence you heard"}</span>
          <span class="lf-btns"><button class="secondary small lf-replay" data-replay="1">▶ Replay and follow</button>
          <button class="secondary small lf-replay listen-slow" data-replay="slow" title="Replay slowly and follow">${SLOW_ICON}<span>Slowly</span></button></span></div>
        <p class="lf-text">${String(fb.heard)
          .split(/(\s+)/)
          .map((t) => {
            if (!t.trim()) return t;
            const bare = t.toLowerCase().replace(/[^a-z'-]/g, "");
            const w = String(fb.word || "").toLowerCase();
            const target = w && bare && (bare === w || (w.length > 3 && bare.startsWith(w.slice(0, Math.max(3, w.length - 2)))));
            return `<span class="lf-w${target ? " lf-target" : ""}">${ctx.esc(t)}</span>`;
          })
          .join("")}</p>
      </div>`
    : "";
  return `
    <div class="today-feedback fb-${cls}">
      ${label ? `<div class="fb-verdict">${label}</div>` : ""}
      ${heard}
      ${fb.heard && it.type === "dictation" ? "" : answerLine}
      ${showWord ? `<div class="fb-pron">${window.Pron.button(fb.word)}</div>` : ""}
      ${
        it.type === "use_sentence" && fb.sentence && window.SentenceFeedback
          ? window.SentenceFeedback.html(fb.sentence, fb.word, { explanation: fb.explanation })
          : fb.explanation
          ? `<p class="fb-expl">${ctx.esc(fb.explanation).replace(/\n/g, "<br>")}</p>`
          : ""
      }
      ${fb.extra && fb.extra.length ? `<ul class="fb-extra">${fb.extra.map((x) => `<li>${ctx.esc(x)}</li>`).join("")}</ul>` : ""}
      ${notes.map((n) => `<p class="fb-note">${n}</p>`).join("")}
      <div class="today-actions">
        <button class="primary" id="btn-next">Next <kbd>Enter</kbd></button>
        ${fb.canClaim ? `<button class="secondary" id="btn-claim">My word also fits this meaning</button>` : ""}
      </div>
    </div>`;
}

function renderSession(view, sess) {
  const { container, ctx } = view;
  if (!view.alive) return;
  if (sess && sess.finished && sess.deeper) {
    renderDone(view, sess);
    return;
  }
  if (!sess || sess.finished || !sess.item) {
    window.api.todaySummary().then((s) => view.alive && renderHome(view, s));
    return;
  }
  const it = sess.item;
  if (view.pollT) clearTimeout(view.pollT);
  if (view.flushDraft) view.flushDraft();
  view.flushDraft = null;
  container.innerHTML = `
    <div class="today-session">
      ${progressHtml(sess)}
      <div class="card today-card tq-${SKILL_OF_TYPE[it.type] || "meaning"}" id="today-card">
        <div id="today-item">${itemHtml(it, ctx)}</div>
        <div id="today-fb"></div>
        <div id="today-err"></div>
      </div>
    </div>`;
  window.Pron.bind(container);
  container.querySelector("#btn-leave").addEventListener("click", async () => renderHome(view, await window.api.todaySummary()));

  const itemEl = container.querySelector("#today-item");
  const fbEl = container.querySelector("#today-fb");
  // v24: a new question slides in from the right.
  if (view.lastItemId && view.lastItemId !== it.id) {
    if (window.Motion) window.Motion.enter(container.querySelector("#today-card"), 1);
    if (window.Sfx) window.Sfx.play("next");
  }
  view.lastItemId = it.id;
  const errEl = container.querySelector("#today-err");
  const input = bindLetterBoxes(container) || container.querySelector("#tq-input") || container.querySelector("#tq-text");

  let busy = false;
  let showingFeedback = false;

  // v23: what has been typed (or chosen) so far is kept in the session, so it
  // is still there after switching tabs or restarting the app.
  const draftValue = () => {
    if (CHOICE_TYPES.includes(it.type)) {
      const c = itemEl.querySelector('input[name="tq"]:checked');
      return c ? c.value : "";
    }
    if (!input) return "";
    if (typeof input.cellsString === "string") return input.cellsString.trim() ? input.cellsString : "";
    return input.value || "";
  };
  if (it.draft && !it.answered) {
    if (CHOICE_TYPES.includes(it.type)) {
      const r = Array.from(itemEl.querySelectorAll('input[name="tq"]')).find((x) => x.value === it.draft);
      if (r) {
        r.checked = true;
        itemEl.querySelectorAll("[data-conf]").forEach((b) => (b.disabled = false));
      }
    } else if (input && input.restore) input.restore(it.draft);
    else if (input) input.value = it.draft;
  }
  let lastDraft = it.draft || "";
  let draftTimer = null;
  const saveDraftNow = () => {
    clearTimeout(draftTimer);
    if (showingFeedback || it.answered) return;
    const d = draftValue();
    if (d === lastDraft) return;
    lastDraft = d;
    window.api.todayDraft({ itemId: it.id, text: d }).catch(() => {});
  };
  const queueDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, 400);
  };
  if (window.api.todayDraft && it.type !== "intro") {
    itemEl.addEventListener("input", queueDraft);
    itemEl.addEventListener("change", queueDraft);
    view.flushDraft = saveDraftNow;
  }
  if (input && !it.pending) setTimeout(() => input.focus(), 30);

  // v23: while the AI checks an answer, the thinking mascot shows it is working.
  const waitMsg =
    it.type === "use_sentence" ? "Checking your sentence… this can take up to half a minute." : "Checking your answer…";
  const lockItem = () =>
    itemEl.querySelectorAll("input, textarea, button").forEach((el) => {
      if (!el.hasAttribute("data-play")) el.disabled = true;
    });
  const showWait = () => {
    fbEl.innerHTML = window.Mascot && window.Mascot.wait ? window.Mascot.wait(waitMsg, 48) : `<p class="text-muted"><span class="spinner"></span> ${waitMsg}</p>`;
  };
  // Came back while the AI is still marking this answer: wait for it.
  const waitForPending = () => {
    lockItem();
    itemEl.classList.add("is-busy");
    showWait();
    const poll = async () => {
      if (!view.alive) return;
      const sm = await window.api.todaySummary();
      if (!view.alive) return;
      const cur = sm && sm.session && sm.session.item;
      if (cur && cur.id === it.id && cur.pending && !cur.answered) {
        view.pollT = setTimeout(poll, 2000);
        return;
      }
      renderSession(view, sm && sm.session);
    };
    view.pollT = setTimeout(poll, 2000);
  };

  let advancing = false;
  const goNext = async () => {
    if (advancing) return;
    advancing = true;
    const r = await window.api.todayNext();
    renderSession(view, r.session);
  };

  const showFeedback = (fb) => {
    showingFeedback = true;
    // Lock the answer, but keep the Play button: you can listen again after
    // seeing the answer.
    itemEl.querySelectorAll("input, textarea, button").forEach((el) => {
      if (!el.hasAttribute("data-play")) el.disabled = true;
    });
    const pb = itemEl.querySelector("[data-play='1']");
    if (pb) pb.textContent = it.type === "listen_meaning" ? "▶ Play the sentence again" : "▶ Play again";
    fbEl.innerHTML = feedbackHtml(fb, it, ctx);
    window.Pron.bind(fbEl);
    fbEl.querySelectorAll("[data-replay]").forEach((rp) =>
      rp.addEventListener("click", () => playItemAudio(view, it, rp, rp.dataset.replay === "slow"))
    );
    fbEl.querySelector("#btn-next").addEventListener("click", goNext);
    setTimeout(() => fbEl.querySelector("#btn-next").focus(), 30);
    const claim = fbEl.querySelector("#btn-claim");
    if (claim)
      claim.addEventListener("click", async () => {
        const r = await window.api.todayAnswer({ itemId: it.id, claimSynonym: true });
        if (r.session && r.session.item) r.session.item.secondNote = "";
        renderSession(view, r.session);
      });
  };

  const send = async (payload) => {
    if (busy || showingFeedback) return;
    busy = true;
    errEl.innerHTML = "";
    itemEl.classList.add("is-busy");
    clearTimeout(draftTimer);
    const waitT = setTimeout(showWait, 150); // quick local checks show nothing
    const r = await window.api.todayAnswer({ itemId: it.id, ...payload });
    clearTimeout(waitT);
    busy = false;
    if (!view.alive) return;
    if (r.pending) {
      waitForPending();
      return;
    }
    itemEl.classList.remove("is-busy");
    if (!showingFeedback) fbEl.innerHTML = "";
    if (r.error) {
      if (window.Sfx) window.Sfx.play("error");
      errEl.innerHTML = `<div class="banner error" style="margin-top:12px;">${ctx.esc(r.error)}</div>`;
      return;
    }
    if (r.result && r.result.status === "synonym") {
      if (r.session && r.session.item) r.session.item.secondNote = r.result.note;
      renderSession(view, r.session);
      return;
    }
    if (it.type === "intro") return goNext();
    const fb = (r.result) || (r.session && r.session.item && r.session.item.feedback);
    if (fb) {
      showFeedback(fb);
      if (window.Motion) window.Motion.expand(fbEl, true); // the answer opens below the question
      answerSound(view, it, fb);
    }
  };

  const current = () => {
    if (CHOICE_TYPES.includes(it.type)) {
      const c = itemEl.querySelector('input[name="tq"]:checked');
      return c ? c.value : "";
    }
    if (!input) return "";
    // Letter boxes with only the given first letter count as empty.
    if (input.filled === false) return "";
    return input.value;
  };

  // Already answered (e.g. came back to the tab): show its feedback again.
  if (it.answered && it.feedback) {
    showFeedback(it.feedback);
  } else if (it.pending) {
    waitForPending();
  }

  if (it.type === "intro") {
    container.querySelector("#btn-got").addEventListener("click", () => send({ answer: "" }));
  }
  const playBtn = itemEl.querySelector("[data-play='1']");
  if (playBtn) {
    playBtn.addEventListener("click", () => playItemAudio(view, it, playBtn));
    if (!it.answered) setTimeout(() => playItemAudio(view, it, playBtn), 250);
  }
  const slowPlay = itemEl.querySelector("[data-play='slow']");
  if (slowPlay) slowPlay.addEventListener("click", () => playItemAudio(view, it, slowPlay, true));
  if (CHOICE_TYPES.includes(it.type)) {
    itemEl.querySelectorAll('input[name="tq"]').forEach((r) =>
      r.addEventListener("change", () => itemEl.querySelectorAll("[data-conf]").forEach((b) => (b.disabled = false)))
    );
  }
  itemEl.querySelectorAll("[data-conf]").forEach((b) =>
    b.addEventListener("click", () => {
      const a = current();
      if (!a.trim()) {
        errEl.innerHTML = `<div class="banner info" style="margin-top:12px;">${CHOICE_TYPES.includes(it.type) ? "Choose an option first" : "Type your answer first"}, or press "I don't know".</div>`;
        return;
      }
      send({ answer: a, confidence: b.dataset.conf });
    })
  );
  const idkBtn = itemEl.querySelector("[data-idk]");
  if (idkBtn) idkBtn.addEventListener("click", () => send({ answer: TODAY_IDK, confidence: "sure" }));

  setKeys(view, (e) => {
    if (e.key !== "Enter") return;
    if (showingFeedback) {
      e.preventDefault();
      goNext();
      return;
    }
    if (it.type === "intro") {
      e.preventDefault();
      send({ answer: "" });
      return;
    }
    if (it.type === "use_sentence" && !(e.ctrlKey || e.metaKey)) return; // Enter = new line
    const a = current();
    if (!a.trim()) return;
    e.preventDefault();
    send({ answer: a, confidence: "sure" });
  });
}


// ------------------------------------------------------------ weekly use tasks (Phase 4)

// v26: named after the exam of the language being learned.
const USE_ABOUT = {
  get reading() {
    return `A short ${window.LANG.examTasks.reading}-style passage built around your words, with 6 questions.`;
  },
  get writing() {
    return `A ${window.LANG.examTasks.writing} task. You get the ideas to express, not the words — recall them.`;
  },
  get speaking() {
    return `A ${window.LANG.examTasks.speaking} task. Type what you would say, using the words you studied.`;
  },
};

function weekCardHtml(s, ctx) {
  const list = s.use || [];
  if (!list.length) return "";
  const rows = list
    .map((t) => {
      const done = t.doneAt ? new Date(t.doneAt) : null;
      const doneTxt = done ? `Done ${done.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "";
      let state;
      let btn;
      if (t.inProgress) {
        state = `<span class="week-state now">In progress</span>`;
        btn = `<button class="primary small" data-use="${t.kind}" data-mode="open">Continue</button>`;
      } else if (t.due) {
        state = `<span class="week-state due">Due this week</span>`;
        btn = s.aiOn ? `<button class="primary small" data-use="${t.kind}" data-mode="new">Start</button>` : `<span class="text-muted">Needs an AI model</span>`;
      } else {
        state = `<span class="week-state done">${ctx.esc(doneTxt)}</span>`;
        btn = `${t.result ? `<button class="secondary small" data-use="${t.kind}" data-mode="result">See result</button>` : ""}${
          s.aiOn ? ` <button class="link-btn inline" data-use="${t.kind}" data-mode="new">Do another</button>` : ""
        }`;
      }
      return `
        <div class="week-row">
          <div class="week-main"><div class="week-title">${ctx.esc(t.label)} <span class="text-muted">· about ${t.minutes} min</span></div>
            <div class="text-muted week-about">${ctx.esc(USE_ABOUT[t.kind] || "")}</div></div>
          <div class="week-side">${state}${btn}</div>
        </div>`;
    })
    .join("");
  const ch = s.check;
  const checkRow = ch
    ? `
        <div class="week-row">
          <div class="week-main"><div class="week-title">Monthly retention check <span class="text-muted">· about 5 min</span></div>
            <div class="text-muted week-about">Up to 10 words you know well, typed from memory with no hints. It measures what you really keep.</div></div>
          <div class="week-side">${
            ch.due && ch.canRun
              ? `<span class="week-state due">Due this month</span><button class="primary small" id="btn-check">Open</button>`
              : ch.last
              ? `<span class="week-state done">Last: ${ch.last.rate}%</span><button class="secondary small" id="btn-check">Open</button>`
              : `<span class="text-muted">Not ready yet</span>`
          }</div>
        </div>`
    : "";
  return `
    <div class="card week-card">
      <div class="card-title-row"><h2>This week</h2><span class="text-muted">Your words in ${window.LANG.exam} tasks</span></div>
      ${rows}
    </div>`;
}

async function openUseTask(view, kind, mode) {
  const { container, ctx } = view;
  setKeys(view, null);
  const back = `<button class="link-btn inline" id="use-back">← Back to Today</button>`;
  const shell = (inner) => {
    container.innerHTML = `<h1>Today</h1>${back}<div class="card use-card">${inner}</div><div id="use-err"></div>`;
    container.querySelector("#use-back").addEventListener("click", async () => renderHome(view, await window.api.todaySummary()));
  };
  let status = await window.api.useStatus();
  let t = status.find((x) => x.kind === kind);
  if (mode === "new" || (!t.task && !t.result)) {
    shell(`<div class="ai-wait">${window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", 60) : '<span class="spinner"></span>'}<p>Writing your ${ctx.esc(t.label.toLowerCase())}… this takes 20–60 seconds.</p></div>`);
    if (mode === "new" && t.task) await window.api.useDiscard(kind);
    const r = await window.api.useGenerate(kind);
    if (!view.alive) return;
    if (!r || r.error || r.busy) {
      shell(`<div class="banner error">${ctx.esc((r && r.error) || "Another process is running. Try again when it has finished.")}</div>`);
      return;
    }
    status = r.status;
    t = status.find((x) => x.kind === kind);
  }
  if (t.task && mode !== "result") return kind === "reading" ? renderReading(view, t, shell) : renderWritingTask(view, t, shell);
  if (t.result && t.resultTask) return kind === "reading" ? renderReadingResult(view, t, shell) : renderWritingResult(view, t, shell);
  renderHome(view, await window.api.todaySummary());
}

function paragraphs(text, ctx, mark) {
  return String(text)
    .split(/\n{2,}|\n/)
    .filter((p) => p.trim())
    .map((p) => `<p>${mark ? mark(ctx.esc(p)) : ctx.esc(p)}</p>`)
    .join("");
}

function renderReading(view, t, shell) {
  const { ctx } = view;
  const task = t.task;
  shell(`
    <div class="use-kind">Reading passage · about ${t.minutes} minutes</div>
    <h2 class="use-title">${ctx.esc(task.title)}</h2>
    <div class="reading-text">${paragraphs(task.passage, ctx)}</div>
    <h3 class="use-sub">Questions</h3>
    ${task.questions
      .map(
        (q, i) => `
      <div class="use-q">
        <div class="use-q-text"><span class="use-q-n">${i + 1}</span><span>${q.type === "tfng" ? `<em>${ctx.esc(q.question)}</em><span class="text-muted tfng-hint">TRUE, FALSE or NOT GIVEN?</span>` : ctx.esc(q.question)}</span></div>
        <div class="option-row">${q.options
          .map((o, k) => `<label class="option-label"><input type="radio" name="rq${i}" value="${ctx.esc(o)}" /><span>${q.type === "mcq" ? `<strong>${"ABCD"[k]})</strong> ` : ""}${ctx.esc(o)}</span></label>`)
          .join("")}</div>
      </div>`
      )
      .join("")}
    <div class="today-actions"><button class="primary" id="use-submit">Check my answers</button></div>`);
  view.container.querySelector("#use-submit").addEventListener("click", async () => {
    const answers = task.questions.map((_, i) => {
      const c = view.container.querySelector(`input[name="rq${i}"]:checked`);
      return c ? c.value : "";
    });
    const errSlot = view.container.querySelector("#use-err");
    if (window.Mascot && window.Mascot.wait) errSlot.innerHTML = window.Mascot.wait("Checking your answers…", 48);
    const r = await window.api.useSubmit({ kind: "reading", answers });
    errSlot.innerHTML = "";
    if (r.error) {
      view.container.querySelector("#use-err").innerHTML = `<div class="banner error">${ctx.esc(r.error)}</div>`;
      return;
    }
    const st = r.status.find((x) => x.kind === "reading");
    renderReadingResult(view, st, shell);
  });
}

function renderReadingResult(view, t, shell) {
  const { ctx } = view;
  const task = t.resultTask;
  const res = t.result;
  const targets = task.targets || [];
  // Now show where your words were.
  const mark = (html) =>
    targets.reduce((h, w) => {
      const stem = w.word.length > 5 ? w.word.slice(0, w.word.length - 2) : w.word;
      return h.replace(new RegExp(`\\b(${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[a-z]*)\\b`, "i"), '<mark class="use-mark">$1</mark>');
    }, html);
  shell(`
    <div class="use-kind">Reading passage · result</div>
    <h2 class="use-title">${ctx.esc(task.title)}</h2>
    <p class="today-lead" style="font-size:20px;">${res.score} of ${res.total} correct.</p>
    ${task.questions
      .map((q, i) => {
        const m = res.marks[i];
        return `<div class="use-q ${m.correct ? "ok" : "bad"}">
          <div class="use-q-text"><span class="use-q-n">${i + 1}</span><span>${ctx.esc(q.question)}</span></div>
          <p class="fb-expl">${m.correct ? "Correct" : `Your answer: ${ctx.esc(m.given || "(none)")} — correct: <strong>${ctx.esc(m.answer)}</strong>`}</p>
          ${m.explanation ? `<p class="text-muted">${ctx.esc(m.explanation)}</p>` : ""}
        </div>`;
      })
      .join("")}
    <h3 class="use-sub">Your words in this passage</h3>
    <div class="use-gloss">${targets.map((w) => `<div><strong>${ctx.esc(w.word)}</strong> — ${ctx.esc(w.meaning)}</div>`).join("")}</div>
    <div class="reading-text marked">${paragraphs(task.passage, ctx, mark)}</div>`);
}

function draftKey(kind) {
  return `use_draft_${kind}`;
}

function renderWritingTask(view, t, shell) {
  const { ctx } = view;
  const task = t.task;
  let draft = "";
  try {
    draft = localStorage.getItem(draftKey(t.kind)) || "";
  } catch (e) {
    draft = "";
  }
  shell(`
    <div class="use-kind">${ctx.esc(t.label)} · about ${t.minutes} minutes</div>
    <div class="use-prompt">${paragraphs(task.prompt, ctx)}</div>
    <h3 class="use-sub">Ideas to express — use the words you studied</h3>
    <ol class="use-ideas">${task.ideas.map((i) => `<li>${ctx.esc(i)}</li>`).join("")}</ol>
    <textarea id="use-text" rows="${t.kind === "writing" ? 14 : 8}" placeholder="${t.kind === "writing" ? "Write your essay here…" : "Type what you would say, as if you were speaking for 1–2 minutes…"}">${ctx.esc(draft)}</textarea>
    <div class="use-count text-muted" id="use-count"></div>
    <div class="today-actions"><button class="primary" id="use-submit">Mark my answer</button></div>`);
  const box = view.container.querySelector("#use-text");
  const count = view.container.querySelector("#use-count");
  const upd = () => {
    const n = box.value.split(/\s+/).filter(Boolean).length;
    count.textContent = `${n} words${t.kind === "writing" ? " (Task 2 asks for at least 250)" : " (aim for about 150–250)"}`;
    try {
      localStorage.setItem(draftKey(t.kind), box.value);
    } catch (e) {
      /* drafts are a convenience only */
    }
  };
  box.addEventListener("input", upd);
  upd();
  view.container.querySelector("#use-submit").addEventListener("click", async (ev) => {
    const btn = ev.target;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Marking…`;
    const errSlot = view.container.querySelector("#use-err");
    if (window.Mascot && window.Mascot.wait) errSlot.innerHTML = window.Mascot.wait("Marking your answer… this takes up to a minute.", 56);
    const r = await window.api.useSubmit({ kind: t.kind, text: box.value });
    errSlot.innerHTML = "";
    btn.disabled = false;
    btn.textContent = "Mark my answer";
    if (!r || r.error || r.busy) {
      view.container.querySelector("#use-err").innerHTML = `<div class="banner error">${ctx.esc((r && r.error) || "Another process is running. Try again shortly.")}</div>`;
      return;
    }
    try {
      localStorage.removeItem(draftKey(t.kind));
    } catch (e) {
      /* ignore */
    }
    renderWritingResult(view, r.status.find((x) => x.kind === t.kind), shell);
  });
}

function renderWritingResult(view, t, shell) {
  const { ctx } = view;
  const res = t.result;
  const task = t.resultTask;
  const V = { correct: ["good", "Used correctly"], partial: ["warn", "Used, with an error"], incorrect: ["bad", "Used wrongly"], missing: ["neutral", "Not used"] };
  shell(`
    <div class="use-kind">${ctx.esc(t.label)} · result</div>
    <p class="today-lead" style="font-size:20px;">You used ${res.used} of your ${res.total} words.</p>
    <div class="use-words">
      ${res.words
        .map((w) => {
          const [cls, label] = V[w.verdict] || V.missing;
          return `<div class="use-word fb-${cls}">
            <div><span class="use-idea">${ctx.esc(w.idea)}</span> → <strong>${ctx.esc(w.word)}</strong> <span class="use-verdict">${label}</span></div>
            ${w.note ? `<div class="text-muted">${ctx.esc(w.note)}</div>` : ""}
          </div>`;
        })
        .join("")}
    </div>
    ${res.feedback.length ? `<h3 class="use-sub">Feedback</h3><ul class="fb-extra">${res.feedback.map((f) => `<li>${ctx.esc(f)}</li>`).join("")}</ul>` : ""}
    ${res.corrections.length ? `<h3 class="use-sub">Corrections</h3><ul class="fb-extra">${res.corrections.map((f) => `<li>${ctx.esc(f)}</li>`).join("")}</ul>` : ""}
    ${
      res.otherIssues && res.otherIssues.length
        ? `<p class="sfb-saved">${res.otherIssues.length} other mistake${res.otherIssues.length === 1 ? "" : "s"} (not about your target words) ${res.otherIssues.length === 1 ? "was" : "were"} saved to New mistakes.</p>`
        : ""
    }
    <h3 class="use-sub">The task</h3>
    <div class="use-prompt">${paragraphs(task.prompt, ctx)}</div>
    ${
      res.corrected && window.SentenceFeedback
        ? `<h3 class="use-sub">Your answer and the corrected version</h3>${window.SentenceFeedback.compare(res.answer, res.corrected, { yours: "Your answer", fixed: "Corrected" })}`
        : `<h3 class="use-sub">Your answer</h3><div class="reading-text">${paragraphs(res.answer, ctx)}</div>`
    }`);
}
