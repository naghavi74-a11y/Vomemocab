// Today — the daily practice in four short parts (v37).
// Home: the four parts, a Start button, the reminder. Session: one question at
// a time, answer with "I'm sure" or "I'm guessing", feedback, then Next. Each
// part ends with its own result; after the last one, extra rounds.

window.Views = window.Views || {};

const TODAY_IDK = "__idk__";

window.Views.today = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view today-view";
    root.appendChild(container);
    const view = { container, ctx, alive: true, onKey: null };

    if (window.api.onTextMarked)
      view.offText = window.api.onTextMarked(async () => {
        if (!view.alive) return;
        if (container.querySelector(".tp-card")) renderHome(view, await window.api.todaySummary());
        else if (container.querySelector(".st-list")) renderTexts(view);
        else textMarkedToast(() => renderTexts(view));
      });
    const s = await window.api.todaySummary();
    // The message "Your short text is marked" on another page opens the texts.
    const toTexts = ctx.app.state.openTexts;
    ctx.app.state.openTexts = false;
    if (toTexts) await renderTexts(view);
    else if (s.session && !s.session.finished) renderSession(view, s.session);
    else renderHome(view, s);

    return () => {
      if (view.flushDraft) view.flushDraft(); // v23: keep a half-written answer
      if (view.pollT) clearTimeout(view.pollT);
      view.alive = false;
      if (view.sheetListener) window.removeEventListener("app:sheet-ready", view.sheetListener);
      if (view.offDone) view.offDone();
      if (view.offText) view.offText();
      if (view.onKey) document.removeEventListener("keydown", view.onKey);
    };
  },
};

/** Says on any page that a text kept earlier is marked now. */
function textMarkedToast(open) {
  if (window.Sfx) window.Sfx.play("notify");
  if (window.Motion) window.Motion.toast("Your short text is marked.", { action: "See the answer", ms: 12000, onAction: open });
}
window.textMarkedToast = textMarkedToast;

function setKeys(view, handler) {
  if (view.onKey) document.removeEventListener("keydown", view.onKey);
  view.onKey = handler;
  if (handler) document.addEventListener("keydown", handler);
}

// ------------------------------------------------------------ home

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many || one + "s"}`;
}

// v37: the four parts of the day.
const PART = {
  choose: { title: "Choose", spot: "meaning", text: "Pick the right meaning, or the right word." },
  type: { title: "Type", spot: "recall", text: "Write the word into a sentence, from memory." },
  listen: { title: "Listen", spot: "listening", text: "Hear a sentence, then answer." },
  use: { title: "Use", spot: "send", text: "Which message would you send? Then a short text of your own." },
};
const partText = (p) => (p.key === "listen" && p.typed ? "This device has no voice, so you type these words." : p.key === "use" && !p.text ? "Which message would you send?" : PART[p.key].text);
/** "8 questions", "3 questions and a short text" */
function partSize(p) {
  if (!p.text) return plural(p.questions, "question");
  return p.questions ? `${plural(p.questions, "question")} and a short text` : "A short text";
}

// The day as a pixel sun in four quarters: one lights up with each finished part.
function daySun(done, size, lightNow = -1) {
  const N = 20;
  const c = (N - 1) / 2;
  const quarters = ["", "", "", ""];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if ((x === 9 || x === 10) || (y === 9 || y === 10)) continue; // the gap between the quarters
      const r = Math.hypot(x - c, y - c);
      if (r > 9.6) continue;
      const q = y < c ? (x < c ? 0 : 1) : x < c ? 3 : 2; // clockwise from the top left
      const edge = r > 8.4;
      quarters[q] += `<rect x="${x}" y="${y}" width="1" height="1" class="${edge ? "e" : "f"}"/>`;
    }
  const n = done.filter(Boolean).length;
  return `<svg class="day-sun" width="${size}" height="${size}" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges" role="img" aria-label="${n} of 4 parts done">${quarters
    .map((r, i) => `<g class="${done[i] ? "on" : ""}${i === lightNow ? " now" : ""}">${r}</g>`)
    .join("")}</svg>`;
}
// A part with nothing in it lights up together with the last one.
const litParts = (parts) => {
  const all = parts.every((p) => p.done || p.empty);
  return parts.map((p) => p.done || (p.empty && all));
};

function renderHome(view, s) {
  const { container, ctx } = view;
  const st = s.settings;
  const p = s.practice || { week: [], streak: 0, daysThisWeek: 0 };
  const parts = s.parts || [];
  const full = parts.filter((x) => !x.empty);
  const doneN = full.filter((x) => x.done).length;
  const nextI = parts.findIndex((x) => !x.done && !x.empty);
  const extraOpen = !!(s.session && s.session.kind === "extra" && !s.session.finished);
  const more = s.more && s.more.size ? s.more : null;

  // ---- the practice card ----
  let practice;
  if (s.state !== "empty") {
    const rows = parts
      .map((x, i) => {
        const now = i === nextI;
        const cards = x.cards && !x.done ? `<span class="tp-part-new">${plural(x.cards, "new word")} first</span>` : "";
        const body = x.empty
          ? `<p>Nothing for this part today.</p>`
          : x.done
          ? `<p>${x.result.right} of ${x.result.asked} right the first time${x.result.fixed ? `, ${x.result.fixed} fixed` : ""}</p>`
          : `<p class="tp-part-size">${partSize(x)} · ${x.minutes} min</p><p>${partText(x)}</p>${cards}`;
        return `
        <li class="tp-part${x.done ? " done" : ""}${now ? " now" : ""}${x.empty ? " none" : ""}">
          <div class="tp-part-top">${window.Art.spot(PART[x.key].spot, 48)}${x.done ? `<span class="tp-part-ok">${checkIcon()}Done</span>` : `<span class="tp-stage-num">${i + 1}</span>`}</div>
          <div class="tp-part-body"><h3>${PART[x.key].title}</h3>${body}</div>
        </li>`;
      })
      .join("");
    const need = Math.max(0, s.need - doneN);
    const msg =
      s.state === "done"
        ? more
          ? `Full day. ${moreText(more)}`
          : "Full day. Nothing useful is left for today: your words need some time now."
        : doneN && !need
        ? `${doneN} of ${full.length} parts done. Your streak is safe.`
        : doneN
        ? `${doneN} of ${full.length} parts done. ${need === 1 ? "One more keeps your streak." : `${need} more keep your streak.`}`
        : full.length > 2
        ? "Any two parts keep your streak. All four make a full day."
        : "Short today: finish it for a full day.";
    const label = extraOpen ? "Go on with your round" : s.state === "done" ? (more ? "Keep going" : "") : s.state === "open" && parts[nextI].begun ? `Go on with part ${nextI + 1}` : `Start part ${nextI + 1}`;
    practice = `
      <ol class="tp-parts">${rows}</ol>
      <div class="tp-bar">
        <span class="tp-bar-msg">${daySun(litParts(parts), 40)}<span>${msg}</span></span>
        ${label ? `<button class="primary tp-start" id="btn-start" data-sfx="${s.state === "new" ? "@start" : "submit"}">${label} <kbd>Enter</kbd></button>` : ""}
      </div>`;
  } else {
    const msg = s.missing.length ? "Nothing to practise yet: your words need a study sheet first." : "Nothing is due right now, and there are no new words. Add some on the Words tab.";
    practice = `
      <div class="tp-empty">
        ${window.Brain.big(2, 96)}
        <div><p class="tp-empty-msg">${ctx.esc(msg)}</p></div>
      </div>`;
  }

  const notes = [];
  if (s.newPreview && s.newPreview.length && s.state !== "done")
    notes.push(
      `New today: <span class="tp-words">${s.newPreview.map((w) => `<span data-i18n-skip>${ctx.esc(w)}</span>`).join("")}${s.newWords > s.newPreview.length ? `<span>+${s.newWords - s.newPreview.length}</span>` : ""}</span>`
    );
  else if (s.state === "new" && !s.newWaiting)
    notes.push(
      s.olderWords
        ? "No new words are waiting, so older words fill the free places. Add words on the Words tab to meet new ones."
        : s.questions < 20
        ? "No new words are waiting, so today is shorter. Add words on the Words tab to meet new ones."
        : "No new words are waiting. Add some on the Words tab or from your Inbox."
    );
  if (s.remainingDue) notes.push(`${plural(s.remainingDue, "more word")} ${s.remainingDue === 1 ? "is" : "are"} due and will come next, in an extra round or tomorrow. New words wait until then.`);
  if (s.deferred && s.deferred.length)
    notes.push(
      `Waiting a few days so similar words don't get mixed up: ${s.deferred
        .slice(0, 4)
        .map((d) => `${ctx.esc(d.word)}${d.because ? ` (close to ${ctx.esc(d.because)})` : ""}`)
        .join(", ")}${s.deferred.length > 4 ? "…" : ""}.`
    );
  const tx0 = s.texts || {};
  if (tx0.waiting) notes.push("Your last text is saved. It is marked as soon as the AI can be reached.");
  if (tx0.all && !tx0.ready) notes.push(`<button class="link-btn inline" id="btn-texts">Your short texts</button>`);
  const news = tx0.ready ? `<div class="tp-news" role="status">${window.Art.spot("send", 40)}<span>Your short text is marked.</span><button class="primary" id="btn-texts">See the answer</button></div>` : "";
  if (!s.aiOn) notes.push("No AI model is connected, so practice skips the short text. Everything else works offline.");
  if (s.state === "done" && s.result) notes.push(`<button class="link-btn inline" id="btn-result">See today's result</button>`);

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
  const sub =
    s.state === "empty" ? "Nothing due" : s.state === "done" ? "All parts done" : `${plural(full.length - doneN, "short part")} · about ${plural(Math.max(1, s.minutes), "minute")}`;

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
        <div class="tp-head"><h2 id="tp-title">Today's practice</h2><span>${sub}</span></div>
      </div>
      ${news}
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
      <p>The day has four short parts with a fixed number of questions. Each word that is due is asked once, in the part that helps it most, and the app adds as many new words as fit. When no new words are left, older ones fill the free places.</p>
      <p>A missed question comes back at the end of its part until you get it right, each time with another sentence and more help. These extra questions are not part of the fixed number, and only your first answer counts for the schedule. Tap <strong>I'm guessing</strong> whenever you aren't sure: it keeps your schedule honest.</p>
      <p>Any two parts keep your streak, and all four make a full day. After that you can keep going: the words still due, new words, then harder questions. Each time you remember a word after a longer gap, its brain grows and more of its connections light up, until it shines gold: mastered.</p>
    </details>
    ${
      window.api.isWeb
        ? ""
        : `<div class="card">
      <div class="card-title-row"><h2>Daily reminder</h2><span class="text-muted" id="set-status"></span></div>
      <div class="today-settings">
        <label class="checkbox-row ts-check">
          <input type="checkbox" id="set-rem" ${st.reminderEnabled ? "checked" : ""} style="width:auto;margin:0;" />
          <span>Remind me at</span>
          <select id="set-hour">${hours}</select>
        </label>
      </div>
    </div>`
    }
  `;

  const go = container.querySelector("#btn-start");
  const startNow = async () => {
    if (!go || go.disabled) return;
    go.disabled = true;
    // v25: the "ready, go" tune (a click on the button has already started it).
    if (s.state === "new" && window.Sfx && !window.Sfx.musicPlaying()) window.Sfx.music("start");
    const r = await window.api.todayStart();
    if (r.empty) {
      go.outerHTML = `<p class="tp-bar-none">${ctx.esc(r.message)}</p>`;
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
  if (res) res.addEventListener("click", () => renderDone(view, s.result));
  const tx = container.querySelector("#btn-texts");
  if (tx) tx.addEventListener("click", () => renderTexts(view));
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
  // Quietly in the background: words from older sheets get their register
  // (academic / neutral / informal) and value; then new sentences and
  // questions are made, and texts written without the AI are marked.
  if (s.aiOn && !view.backgroundAsked) {
    view.backgroundAsked = true;
    (async () => {
      if (s.missingRegister > 0) await window.api.useFillRegister().catch(() => {});
      if (s.missingValue > 0) await window.api.fillValue().catch(() => {});
      if ((s.bank && s.bank.canFill) || (s.texts && s.texts.waiting)) {
        await window.api.todayPrepare().catch(() => null);
      }
    })();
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
  if (status) {
    const save = async () => {
      await window.api.todaySetSettings({
        reminderEnabled: container.querySelector("#set-rem").checked,
        reminderHour: Number(container.querySelector("#set-hour").value),
      });
      status.textContent = "Saved";
      setTimeout(() => (status.textContent = ""), 1500);
    };
    ["#set-rem", "#set-hour"].forEach((id) => container.querySelector(id).addEventListener("change", save));
  }
}

/** What the next extra round brings. */
function moreText(m) {
  const list = [m.due ? `${plural(m.due, "word")} still due` : "", m.newWords ? plural(m.newWords, "new word") : "", m.older ? plural(m.older, "harder question") : ""].filter(Boolean);
  return `Next round: ${list.join(", ")}.`;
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
    .map((d) => `<span class="wd${d.practised ? " on" : ""}${d.today ? " today" : ""}"${d.full ? ' title="Full day"' : ""}>${label(d)}</span>`)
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

// ------------------------------------------------------------ a part is done

// Words answered right, with the day they come back.
function comebackHtml(words, ctx) {
  if (!words || !words.length) return "";
  const shown = words.slice(0, 8);
  const when = (n) => (n == null ? "" : n <= 1 ? "tomorrow" : `in ${n} days`);
  return `<div class="pt-words"><h2>Remembered</h2><ul>${shown
    .map((w) => `<li><strong data-i18n-skip>${ctx.esc(w.word)}</strong><span>${when(w.back)}</span></li>`)
    .join("")}</ul>${words.length > shown.length ? `<p class="text-muted">and ${plural(words.length - shown.length, "more word")}.</p>` : ""}</div>`;
}

function grewHtml(list, ctx, size = 110) {
  const L = window.Brain.LEVELS;
  return list
    .map(
      (w, i) => `<div class="done-brain" style="--d:${(0.5 + i * 0.18).toFixed(2)}s">${window.Brain.big(w.to, size, { from: w.from, anim: true, label: `${w.word}: ${L[w.from].label} to ${L[w.to].label}` })}<strong data-i18n-skip>${ctx.esc(w.word)}</strong><span>${L[w.from].label} → <b class="lv-${L[w.to].id}">${L[w.to].label}</b></span></div>`
    )
    .join("");
}

function renderPartDone(view, sess) {
  const { container, ctx } = view;
  const k = sess.lastPart;
  const r = sess.parts[k].result;
  const next = sess.parts[sess.nextPart];
  const full = sess.parts.filter((p) => !p.empty);
  const doneN = full.filter((p) => p.done).length;
  const p = sess.practice || { streak: 0 };
  const streak =
    doneN < sess.need
      ? `${sess.need - doneN === 1 ? "One more part keeps your streak." : `${sess.need - doneN} more parts keep your streak.`}`
      : doneN === sess.need
      ? `Your streak is safe: ${plural(p.streak, "day")} in a row.`
      : full.length - doneN === 1
      ? "One more part makes a full day."
      : `${full.length - doneN} more parts make a full day.`;
  if (window.Sfx && view.partSounded !== `${sess.id}:${k}`) {
    view.partSounded = `${sess.id}:${k}`;
    window.Sfx.play("done");
    (r.grew || []).slice(0, 5).forEach((w, i) => setTimeout(() => view.alive && window.Sfx.play(w.to === 4 ? "mastered" : "levelup"), 900 + i * 420));
  }
  container.innerHTML = `
    <section class="card pt-card" aria-labelledby="pt-title">
      <div class="pt-top">
        ${daySun(litParts(sess.parts), 120, k)}
        <div>
          <h1 id="pt-title">Part ${k + 1} done</h1>
          <p class="pt-score">${r.right} of ${r.asked} right the first time${r.fixed ? `, ${r.fixed} fixed` : ""}</p>
          <p class="pt-streak">${streak}</p>
        </div>
      </div>
      ${r.grew && r.grew.length ? `<div class="pt-grew"><h2>${plural(r.grew.length, "word")} got stronger</h2><div class="done-brain-grid">${grewHtml(r.grew.slice(0, 6), ctx)}</div></div>` : ""}
      ${comebackHtml(r.words, ctx)}
      <div class="pt-next">
        <div><strong>Part ${sess.nextPart + 1}: ${PART[next.key].title}</strong><span>${partSize(next)} · ${next.minutes} min</span></div>
        <div class="btn-row"><button class="primary tp-start" id="btn-go">Start part ${sess.nextPart + 1} <kbd>Enter</kbd></button><button class="secondary" id="btn-stop" data-sfx="pause">Stop for now</button></div>
      </div>
    </section>`;
  const go = async () => {
    const b = container.querySelector("#btn-go");
    if (b.disabled) return;
    b.disabled = true;
    const x = await window.api.todayStart();
    renderSession(view, x.session);
  };
  container.querySelector("#btn-go").addEventListener("click", go);
  container.querySelector("#btn-stop").addEventListener("click", async () => renderHome(view, await window.api.todaySummary()));
  setKeys(view, (e) => {
    if (e.key !== "Enter" || (document.activeElement && document.activeElement.tagName === "BUTTON")) return;
    e.preventDefault();
    go();
  });
  toTop(view, "#btn-go");
}

function toTop(view, focusSel) {
  const up = () => {
    const sc = view.container.closest("#view-root");
    if (sc) sc.scrollTop = 0;
    window.scrollTo(0, 0);
  };
  up();
  if (!focusSel) return;
  setTimeout(() => {
    const b = view.container.querySelector(focusSel);
    if (b) b.focus({ preventScroll: true });
    up();
  }, 30);
}

// ------------------------------------------------------------ practice done

// v25: the sound of an answer, and a little run of notes for a streak of right answers.
function answerSound(view, it, fb) {
  const S = window.Sfx;
  if (!S) return;
  const st = fb.status;
  if (st === "correct" || st === "right" || st === "saved") {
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
  const extra = sess.kind === "extra";
  // v25: a victory tune (a bigger fanfare when every answer was right the
  // first time); then each brain that grows gets a level-up sound, and a
  // mastered word its own little fanfare.
  if (window.Sfx && view.doneSounded !== sess.id) {
    view.doneSounded = sess.id;
    const S = window.Sfx;
    const st0 = sess.stats || {};
    const perfect = st0.answered > 0 && st0.firstTryRight === st0.answered;
    const len = extra ? (S.play("done"), 0.5) : S.music(perfect ? "fanfare" : "victory") || (S.play("done"), 0.5);
    const ups = (sess.deeper || []).slice(0, 6);
    const startAt = Math.max(extra ? 900 : 2600, len * 1000 + 200);
    ups.forEach((w, i) => setTimeout(() => view.alive && S.play(w.to === 4 ? "mastered" : "levelup"), startAt + i * 420));
  }
  const L = window.Brain.LEVELS;
  const deeper = sess.deeper || [];
  const shown = deeper.slice(0, 12);
  const brains = grewHtml(shown, ctx, 140);
  const rest = deeper.length > shown.length ? `<p class="text-muted done-more">and ${plural(deeper.length - shown.length, "more word")}.</p>` : "";
  const st = sess.stats || {};
  const mastered = deeper.filter((w) => w.to === L.length - 1);
  const p = sess.practice || { week: [], streak: 0, daysThisWeek: 0 };
  const earned =
    p.daysThisWeek >= 7
      ? ["Earned: every day this week", "Seven days out of seven."]
      : p.daysThisWeek >= 3
      ? [`Earned: ${p.daysThisWeek} days this week`, `Next: every day this week (${7 - p.daysThisWeek} to go)`]
      : ["Next: 3 days this week", `${3 - p.daysThisWeek} more ${3 - p.daysThisWeek === 1 ? "day" : "days"} to go`];
  const why = (m) =>
    m.status === "spelling"
      ? "Right word, check the spelling."
      : m.status === "idk"
      ? "You didn't know it yet. It comes back tomorrow."
      : m.status === "partial"
      ? "Nearly. The meaning was right."
      : m.typed
      ? `You wrote "${ctx.esc(m.typed)}". It comes back soon.`
      : "It comes back soon.";
  const misses = (sess.misses || [])
    .map((m) => `<div class="miss-row"><span class="miss-word" data-i18n-skip>${ctx.esc(m.answer || m.word)}</span><span>${why(m)}</span></div>`)
    .join("");
  const words = extra && sess.parts[0].result ? sess.parts[0].result.words : [];
  const more = sess.more && sess.more.size ? sess.more : null;
  const title = extra ? "Round done" : sess.full ? "Full day" : "Practice done";

  container.innerHTML = `
    <header class="done-head">
      <div class="done-title">${extra ? "" : daySun(litParts(sess.parts), 72, sess.lastPart)}<h1>${title}</h1></div>
      <ul class="done-facts">
        <li>${checkIcon()}${st.firstTryRight || 0} of ${plural(st.answered || 0, "answer")} right the first time</li>
        ${st.fixed ? `<li>${checkIcon()}${st.fixed} fixed</li>` : ""}
        ${mastered.length ? `<li>${upIcon()}${mastered.map((w) => ctx.esc(w.word)).join(", ")} ${mastered.length === 1 ? "is" : "are"} now mastered</li>` : deeper.length ? `<li>${upIcon()}${plural(deeper.length, "word")} got stronger</li>` : ""}
        <li>${clockIcon()}${plural(sess.minutes, "minute")}</li>
      </ul>
    </header>
    <div class="btn-row done-go">
      ${more ? `<button class="primary tp-start" id="btn-more">${extra ? "Another round" : "Keep going"}</button>` : ""}
      <button class="${more ? "secondary" : "primary tp-start"}" id="btn-home">Back to Today${more ? "" : " <kbd>Enter</kbd>"}</button>
      <span class="text-muted">${more ? moreText(more) : "Nothing useful is left for today: your words need some time now."}</span>
    </div>
    ${
      extra && !deeper.length
        ? ""
        : `<section class="done-brains" aria-label="Words that got stronger today">
      <div class="done-brains-head"><span>Memory strength after ${extra ? "this round" : "today"}</span><strong>${deeper.length ? `${plural(deeper.length, "word")} got stronger` : "Your words held their strength"}</strong></div>
      ${deeper.length ? `<div class="done-brain-grid">${brains}</div>${rest}` : `<p class="text-muted">No word moved up a level this time. Words move up when you remember them after a longer gap, so keep coming back on the days they are due.</p>`}
    </section>`
    }
    <div class="today-grid">
      ${
        extra
          ? `<section class="card">${comebackHtml(words, ctx) || "<h2>Remembered</h2><p>No word this time. They come back tomorrow.</p>"}</section>`
          : `<section class="card">
        <h2>${p.streak ? `${plural(p.streak, "day")} in a row` : "Practice streak"}</h2>
        ${weekStripHtml(p.week, true)}
        <div class="earned">${window.Art.spot("sun", 46, 4)}<div><strong>${earned[0]}</strong><span>${earned[1]}</span></div></div>
      </section>`
      }
      <section class="card">
        <h2>${misses ? "Look again at" : "Nothing missed"}</h2>
        ${misses || `<p>Every answer was right the first time. Well done.</p>`}
      </section>
    </div>`;
  const home = async () => renderHome(view, await window.api.todaySummary());
  container.querySelector("#btn-home").addEventListener("click", home);
  const mb = container.querySelector("#btn-more");
  if (mb)
    mb.addEventListener("click", async () => {
      mb.disabled = true;
      const r = await window.api.todayStart();
      if (r.empty) return home();
      renderSession(view, r.session);
    });
  setKeys(view, null);
  toTop(view, more ? "#btn-more" : "#btn-home");
}

// The last short texts: what the learner wrote and the AI's answer to it.
async function renderTexts(view) {
  const { container, ctx } = view;
  if (view.flushDraft) view.flushDraft(); // opened in the middle of a question
  const list = await window.api.todayTexts();
  if (!view.alive) return;
  const back = async () => {
    const s = await window.api.todaySummary();
    if (s.session && !s.session.finished) renderSession(view, s.session);
    else renderHome(view, s);
  };
  container.innerHTML = `
    <h1>Your short texts</h1>
    <div class="st-list">${list
      .map(
        (t) => `<section class="card st-text">
        <p class="text-muted">${ctx.esc(new Date(t.at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }))}</p>
        <p class="tq-situation">${ctx.esc(t.situation)}</p>
        ${t.result ? textResultHtml(t.result, ctx) : `<blockquote class="st-own" data-i18n-skip>${ctx.esc(t.text)}</blockquote>`}
        ${t.waiting ? `<div class="st-wait"><span>Not marked yet.</span><button class="secondary small" data-mark>Mark it now</button><span class="text-muted" role="status"></span></div>` : ""}
      </section>`
      )
      .join("")}</div>
    <div class="btn-row"><button class="primary tp-start" id="btn-home">Back to Today</button></div>`;
  container.querySelectorAll("[data-mark]").forEach((b) =>
    b.addEventListener("click", async () => {
      const say = b.nextElementSibling;
      b.disabled = true;
      say.textContent = "Marking…";
      const r = await window.api.todayMarkTexts().catch((e) => ({ error: e.message }));
      if (!view.alive || r.marked) return; // marked: the page is drawn again
      b.disabled = false;
      say.textContent = r.offline ? "The AI can't be reached right now." : r.error || "";
    })
  );
  container.querySelector("#btn-home").addEventListener("click", back);
  setKeys(view, null);
  toTop(view, "#btn-home");
}

const LATER_NOTE = `<p class="sfb-saved">The corrections of your text are being checked. You'll find them in New mistakes.</p>`;
const TEXT_VERDICT = { correct: ["good", "Used correctly"], partial: ["warn", "Right meaning, with a mistake"], incorrect: ["bad", "Used wrongly"], missing: ["neutral", "Not used"] };
function textResultHtml(r, ctx) {
  const n = (r.otherIssues || []).length;
  return `
    <div class="use-words">${r.words
      .map((w) => {
        const [cls, label] = TEXT_VERDICT[w.verdict] || TEXT_VERDICT.missing;
        return `<div class="use-word fb-${cls}"><div><strong data-i18n-skip>${ctx.esc(w.word)}</strong> <span class="use-verdict">${label}</span></div>${w.note ? `<div class="text-muted">${ctx.esc(w.note)}</div>` : ""}</div>`;
      })
      .join("")}</div>
    ${r.comment ? `<p class="fb-expl">${ctx.esc(r.comment)}</p>` : ""}
    ${window.SentenceFeedback.compare(r.original, r.corrected, { yours: "Your text" })}
    ${r.later ? LATER_NOTE : ""}
    ${n ? `<p class="sfb-saved">${plural(n, "other mistake")} ${n === 1 ? "was" : "were"} saved to New mistakes. ${n === 1 ? "It does" : "They do"} not count here.</p>` : ""}`;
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
  choose_word: "Choose the word",
  recall_cued: "Type the word",
  recall_free: "Type the word",
  dictation: "Listen and type the word",
  listen_meaning: "Listen to the sentence",
  listen_gap: "Listen and type the missing word",
  send: "Which would you send?",
  spot: "One word doesn't belong",
  copy: "Look, then type it",
  write_text: "A short text",
};
const CHOICE_TYPES = ["choose_meaning", "choose_word", "listen_meaning", "send", "spot"];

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

// The bar shows the planned questions only. What comes back after a mistake is
// counted apart, as "to fix".
function progressHtml(sess) {
  const pl = sess.place;
  const extra = sess.kind === "extra";
  const part = sess.parts[sess.part];
  const total = pl.planned;
  const now = pl.phase === "question" ? pl.n - 1 : -1;
  const count =
    pl.phase === "card" ? `New word ${pl.n} of ${pl.of}` : pl.phase === "fix" ? `To fix: ${pl.n} of ${pl.of}` : `${pl.n} of ${total}`;
  const fixes = pl.phase === "question" && pl.toFix ? `<span class="today-tofix">+${pl.toFix} to fix</span>` : "";
  const label = extra ? "Extra round" : `Part ${sess.part + 1} of ${sess.parts.length}: ${PART[part.key].title}`;
  return `
    <div class="today-bar">
      <button class="link-btn today-leave" id="btn-leave" data-sfx="pause"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5 L8 12 L15 19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>End for now</span></button>
      <div class="today-mid">
        <span class="today-part">${label}</span>
        <div class="seg-bar${pl.phase === "fix" ? " fixing" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${pl.done}" aria-label="${count}">${Array.from(
          { length: total },
          (_, i) => `<span class="${i < pl.done ? "done" : i === now ? "now" : ""}"></span>`
        ).join("")}</div>
      </div>
      <span class="today-count">${count}${fixes}</span>
    </div>`;
}

// Which skill an item trains: its colour band and small illustration.
const SKILL_OF_TYPE = {
  intro: "meaning",
  choose_meaning: "meaning",
  choose_word: "meaning",
  recall_cued: "recall",
  recall_free: "recall",
  copy: "recall",
  send: "use",
  spot: "use",
  write_text: "use",
  dictation: "listening",
  listen_meaning: "listening",
  listen_gap: "listening",
};
const BAND_NOTE = {
  recall_cued: "With the first letter",
  recall_free: "From memory",
  dictation: "Listening + spelling",
};
// "send" a text or email, "say" it aloud, "write" a notice or report.
const SEND_Q = { send: "Which would you send?", say: "Which would you say?", write: "Which would you write?" };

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
  const retry = it.retry ? `<span class="today-retry">Again</span>` : "";
  const skill = SKILL_OF_TYPE[it.type] || "meaning";
  const sk = window.Art.SK[skill];
  const head = `<div class="tq-band" style="background:${sk.soft}">
      <span class="tq-band-label"><span class="skill-dot" style="background:${sk.solid}"></span>${sk.label} · ${(it.type === "send" ? SEND_Q[it.verb] || SEND_Q.send : TYPE_LABEL[it.type] || "").replace(/^./, (c) => c.toLowerCase())}</span>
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
      <p class="text-muted">Say it aloud once. You'll type it and hear it later today, in other sentences.</p>
      <div class="today-actions"><button class="primary" id="btn-got">Got it <kbd>Enter</kbd></button></div>`;
  }
  if (it.type === "choose_meaning") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}</div>
      ${choiceOptionsHtml(it, ctx)}
      ${answerButtons(true)}`;
  }
  if (it.type === "choose_word") {
    return `
      ${head}
      <p class="today-meaning">${ctx.esc(it.meaning)} ${pos}</p>
      <div class="tq-words">${choiceOptionsHtml(it, ctx)}</div>
      ${answerButtons(true)}`;
  }
  if (it.type === "send") {
    return `
      ${head}
      <p class="tq-situation">${ctx.esc(it.situation)}</p>
      <p class="tq-about">Your word: <strong data-i18n-skip>${ctx.esc(it.word)}</strong></p>
      <div class="tq-msgs" role="radiogroup" aria-label="${SEND_Q[it.verb] || SEND_Q.send}">${it.options
        .map((o) => `<label class="option-label tq-msg"><input type="radio" name="tq" value="${ctx.esc(o)}" /><span data-i18n-skip>${ctx.esc(o)}</span></label>`)
        .join("")}</div>
      ${answerButtons(true)}`;
  }
  if (it.type === "spot") {
    const tap = window.api.isWeb ? "Tap" : "Click";
    return `
      ${head}
      <p class="tq-situation">${ctx.esc(it.situation)}</p>
      <p class="tq-about">${tap} the one word that sounds wrong here.</p>
      <div class="tq-spot" role="radiogroup" aria-label="One word doesn't belong" data-i18n-skip>${it.text
        .split(/\s+/)
        .map((t) => `<label><input type="radio" name="tq" value="${ctx.esc(bareWord(t))}" /><span>${ctx.esc(t)}</span></label>`)
        .join(" ")}</div>
      ${answerButtons(true)}`;
  }
  if (it.type === "copy") {
    return `
      ${head}
      <div class="today-word-row"><span class="today-word">${ctx.esc(it.word)}</span>${pos}${window.Pron.button(it.word)}</div>
      <p class="today-meaning">${ctx.esc(it.meaning)}</p>
      ${it.example ? `<p class="today-example">“${ctx.esc(it.example)}”</p>` : ""}
      <input type="text" id="tq-input" class="today-input" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type the word" placeholder="Type the word" />
      <div class="today-actions"><button class="primary" data-conf="sure">Check <kbd>Enter</kbd></button></div>`;
  }
  if (it.type === "dictation") {
    return `
      ${head}
      <div class="today-listen"><button class="secondary listen-btn" data-play="1">▶ Play</button>${slowBtn()}<span class="text-muted">Listen, then type the word you hear. Play it as often as you like, or slowly if you can't catch it.</span></div>
      <input type="text" id="tq-input" class="today-input" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type what you hear" placeholder="Type what you hear" />
      ${answerButtons(false)}${NO_LISTEN}`;
  }
  if (it.type === "listen_gap") {
    return `
      ${head}
      <div class="today-listen"><button class="secondary listen-btn" data-play="1">▶ Play the sentence</button>${slowBtn()}<span class="text-muted">Type the word that is missing below.</span></div>
      ${gapHtml(it, ctx)}
      ${answerButtons(false)}${NO_LISTEN}`;
  }
  if (it.type === "listen_meaning") {
    return `
      ${head}
      <div class="today-listen"><button class="secondary listen-btn" data-play="1">▶ Play the sentence</button>${slowBtn()}<span class="text-muted">One word in it is a word you studied. Which meaning do you hear? Too fast? Play it slowly.</span></div>
      ${choiceOptionsHtml(it, ctx)}
      ${answerButtons(true)}${NO_LISTEN}`;
  }
  if (it.type === "write_text") {
    return `
      ${head}
      <p class="tq-situation">${ctx.esc(it.situation)} <button class="link-btn inline tq-other" id="btn-other">Another situation</button></p>
      <ul class="tq-textwords">${it.words
        .map((w) => `<li data-word="${ctx.esc(w.word)}"><strong data-i18n-skip>${ctx.esc(w.word)}</strong><span>${ctx.esc(w.meaning)}</span></li>`)
        .join("")}</ul>
      <p class="tq-about">${it.need < it.words.length ? `Write 2 or 3 sentences with at least ${it.need} of these words.` : `Write 2 or 3 sentences with ${it.words.length === 1 ? "this word" : "these words"}.`} Only ${it.words.length === 1 ? "this word counts" : "these words count"} for the mark.</p>
      <textarea id="tq-text" rows="4" aria-label="Your text" placeholder="Your text…"></textarea>
      <div class="today-actions">
        <button class="primary" data-conf="sure">Check my text <kbd>Ctrl+Enter</kbd></button>
        <button class="link-btn today-idk" data-idk="1">Skip the text</button>
      </div>`;
  }
  // recall_cued / recall_free
  const second = it.secondChance
    ? `<div class="banner info today-second">Right meaning — which word did you study? ${it.secondNote ? ctx.esc(it.secondNote) : ""}</div>`
    : "";
  return `
    ${head}
    ${second}
    <p class="today-meaning">${ctx.esc(it.meaning)} ${pos}</p>
    ${gapHtml(it, ctx)}
    ${answerButtons(false)}`;
}

// The sentence with the gap: letters to fill in where some are given, else a field below.
function gapHtml(it, ctx) {
  const cloze = it.cloze && it.cloze.includes("_____") ? it.cloze : "";
  if (it.cue)
    // Type straight into the blank, one letter per line.
    return cloze ? `<p class="today-cloze">${ctx.esc(cloze).replace("_____", letterBoxesHtml(it.cue))}</p>` : `<div class="today-cue">${letterBoxesHtml(it.cue)}</div>`;
  return `${cloze ? `<p class="today-cloze">${ctx.esc(cloze).replace("_____", '<span class="gap">_____</span>')}</p>` : ""}
    <input type="text" id="tq-input" class="today-input" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type the word" placeholder="Type the word" />`;
}
// A word of a message without the punctuation around it.
const bareWord = (t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const NO_LISTEN = `<p class="tq-nolisten"><button class="link-btn inline" id="btn-nolisten">Can't listen now? Type instead</button></p>`;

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
  // An Android keyboard starts again at every change of field and can lose fast letters.
  if (/Android/i.test(navigator.userAgent)) return oneLetterField(box, cells, parts, given);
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

// The same letter boxes for Android keyboards: one real field holds all the
// letters, the boxes only show them. "_" is a box left empty between letters.
function oneLetterField(box, cells, parts, given) {
  const max = cells.length;
  const field = document.createElement("input");
  field.className = "lb-field";
  for (const a of ["autocomplete", "autocorrect", "autocapitalize"]) field.setAttribute(a, "off");
  field.setAttribute("spellcheck", "false");
  field.setAttribute("aria-label", box.getAttribute("aria-label"));
  box.appendChild(field);
  cells.forEach((c) => {
    c.readOnly = true;
    c.tabIndex = -1;
    c.setAttribute("aria-hidden", "true");
  });
  const full = parts.map((p) => p.map((n) => (n.classList.contains("lb-fixed") ? n.dataset.ch : "_")).join("")).join("");
  const wordOf = new Map();
  parts.forEach((p) => p.forEach((n) => wordOf.set(n, p.filter((x) => x.classList.contains("lb-cell")).map((x) => cells.indexOf(x)))));
  const skipped = new Set();
  let text = "";
  let again = false; // the given letter was typed and skipped just now

  const show = () => {
    cells.forEach((c, i) => {
      const ch = text[i] && text[i] !== "_" ? text[i] : "";
      if (c.value !== ch) c.value = ch;
      c.classList.toggle("filled", !!ch);
    });
    const at = document.activeElement === field ? Math.min(field.selectionStart, max - 1) : -1;
    cells.forEach((c, i) => c.classList.toggle("now", i === at));
  };
  // The field is only written to when it differs: that ends what the keyboard is composing.
  const put = (value, at) => {
    while (value.endsWith("_") && value.length > at) value = value.slice(0, -1);
    text = value;
    if (field.value !== value) field.value = value;
    if (at < value.length) field.setSelectionRange(at, at + 1);
    else if (field.selectionStart !== at || field.selectionEnd !== at) field.setSelectionRange(at, at);
    show();
  };
  const go = (i) => {
    const at = Math.max(0, Math.min(max - 1, i));
    put(text.padEnd(at, "_"), at);
  };

  field.addEventListener("input", () => {
    // What was typed, and what it took the place of.
    const now = field.value;
    const end = field.selectionStart;
    let rest = now.slice(end);
    if (!text.endsWith(rest)) rest = "";
    const before = text.slice(0, text.length - rest.length);
    const typedTo = now.slice(0, now.length - rest.length);
    let from = 0;
    while (from < before.length && from < typedTo.length && before[from] === typedTo[from]) from++;
    let gone = before.slice(from);
    let typed = typedTo.slice(from).replace(/[\s_]/g, "");
    const g = given.get(cells[from]);
    const word = wordOf.get(cells[from]) || [];
    const first = g && typed[0] && typed[0].toLowerCase() === g.toLowerCase();
    if (from === 0 && typed.length === full.length) typed = [...typed].filter((c, k) => full[k] === "_").join("");
    else if (first && typed.length > 1 && (again || typed.length === word.length + 1)) typed = typed.slice(1);
    else if (first && typed.length === 1 && !skipped.has(from) && !word.some((i) => i !== from && text[i] && text[i] !== "_")) {
      skipped.add(from); // the given letter typed again: ignore it once
      again = true;
      put(text, from);
      return;
    }
    again = false;
    if (typed) skipped.add(from);
    if (!typed && gone && rest && /^_+$/.test(gone) && from > 0) {
      from--; // nothing here to delete: the letter before it goes
      gone = "_" + gone;
    }
    // Letters keep their boxes: what is deleted leaves an empty one, what is typed covers the next.
    const tail = rest ? "_".repeat(Math.max(0, gone.length - typed.length)) + rest.slice(Math.max(0, typed.length - gone.length)) : "";
    let value = text.slice(0, from) + typed + tail;
    if (value.length > max) value = value.slice(0, max - 1) + value.slice(-1); // typing on replaces the last letter
    put(value, Math.min(from + typed.length, max));
  });
  field.addEventListener("keydown", (e) => {
    const at = Math.min(field.selectionStart, max - 1);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: max - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  });
  for (const ev of ["focus", "blur"]) field.addEventListener(ev, show);
  document.addEventListener("selectionchange", function follow() {
    if (!field.isConnected) return document.removeEventListener("selectionchange", follow);
    show();
  });
  const empty = () => (text.includes("_") ? text.indexOf("_") : text.length < max ? text.length : -1);
  const focus = () => {
    // (a field that has the cursor already doesn't bring the keyboard back)
    if (document.activeElement === field && !document.documentElement.classList.contains("kb-up")) field.blur();
    field.focus({ preventScroll: true });
  };
  box.addEventListener("mousedown", (e) => e.preventDefault());
  box.addEventListener("click", (e) => {
    if (field.disabled) return;
    const i = cells.indexOf(e.target);
    focus();
    go(i >= 0 ? i : empty() >= 0 ? empty() : max - 1);
  });

  return {
    get cellsString() {
      return cells.map((c) => (c.value || " ").slice(0, 1)).join("");
    },
    restore(str) {
      if (typeof str !== "string" || str.length !== max) return;
      [...str].forEach((ch, i) => ch !== " " && skipped.add(i));
      const value = str.replace(/ /g, "_").replace(/_+$/, "");
      put(value, value.length);
    },
    get value() {
      return parts
        .map((p) => p.map((n) => (n.classList.contains("lb-fixed") ? n.dataset.ch : n.value || "")).join(""))
        .join(" ");
    },
    get filled() {
      return /[^_]/.test(text);
    },
    focus() {
      focus();
      go(Math.max(0, empty()));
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
  saved: ["good", "Saved"],
};

function feedbackHtml(fb, it, ctx) {
  const nextBtn = `<button class="primary" id="btn-next">Next <kbd>Enter</kbd></button>`;
  if (it.type === "write_text") {
    const label = fb.skipped ? "Skipped" : fb.status === "saved" ? "Saved" : fb.status === "correct" ? "Your words are used well" : "Your text is marked";
    const cls = fb.skipped ? "neutral" : fb.status === "saved" || fb.status === "correct" ? "good" : "warn";
    const body = fb.text
      ? textResultHtml(fb.text, ctx)
      : `<p class="fb-expl">${fb.status === "saved" ? "The AI can't be reached right now. Your text is kept and marked as soon as the AI is back. You'll find the answer on Today. This part counts as done." : "Your words come back now as short questions instead."}</p>`;
    return `<div class="today-feedback fb-${cls}"><div class="fb-verdict">${label}</div>${body}${fb.text && fb.retry ? `<p class="fb-note">A word that went wrong comes back now in a sentence with a gap.</p>` : ""}<div class="today-actions">${nextBtn}</div></div>`;
  }
  const [cls, label0] = VERDICT[fb.status] || VERDICT.wrong;
  const label = it.retry && fb.status === "correct" ? "Fixed" : label0;
  const showWord = fb.word && it.type !== "intro" && it.type !== "copy";
  const right = ctx.esc(fb.correctAnswer);
  const answerLine =
    it.type === "send"
      ? fb.status !== "correct"
        ? `<div class="fb-answer fb-msg" data-i18n-skip>${right}</div>`
        : ""
      : it.type === "spot"
      ? `<div class="fb-answer" data-i18n-skip><s>${right}</s> → ${ctx.esc(fb.better || "")}</div>`
      : CHOICE_TYPES.includes(it.type)
      ? fb.status !== "correct"
        ? `<div class="fb-answer">${it.type === "choose_word" ? right : `${ctx.esc(fb.word)} = ${right}`}</div>`
        : ""
      : `<div class="fb-answer"><span class="today-word small">${ctx.esc(fb.correctAnswer || fb.word)}</span></div>`;
  const notes = [];
  if (it.reported) notes.push("You reported this question. It doesn't count.");
  else if (fb.guessedRight) notes.push("You were guessing, so this counts as weaker evidence and the word comes back a little sooner.");
  if (fb.sureWrong && !it.retry) notes.push("You were sure, so this one is worth a closer look.");
  if (fb.retry) notes.push(it.type === "copy" ? "Type it once more at the end of this part." : "It comes back at the end of this part, in another way and with more help.");
  else if (fb.back != null && !it.retry) notes.push(fb.back <= 1 ? "Next time: tomorrow." : `Next time: in ${fb.back} days.`);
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
      ${fb.explanation ? `<p class="fb-expl">${ctx.esc(fb.explanation).replace(/\n/g, "<br>")}</p>` : ""}
      ${fb.extra && fb.extra.length ? `<ul class="fb-extra">${fb.extra.map((x) => `<li>${ctx.esc(x)}</li>`).join("")}</ul>` : ""}
      ${notes.map((n) => `<p class="fb-note">${n}</p>`).join("")}
      <div class="today-actions">
        ${nextBtn}
        ${fb.canClaim ? `<button class="secondary" id="btn-claim">My word also fits this meaning</button>` : ""}
      </div>
    </div>`;
}

// After the answer: the right option in green, a wrong choice in red.
function markOptions(itemEl, it, fb) {
  if (!CHOICE_TYPES.includes(it.type)) return;
  const right = String(fb.correctAnswer || "").toLowerCase();
  itemEl.querySelectorAll('input[name="tq"]').forEach((r) => {
    const box = r.closest("label");
    if (r.value.toLowerCase() === right) box.classList.add("is-right");
    else if (r.checked) box.classList.add("is-wrong");
  });
}
// Does the text use the word, in any regular form? (the same rule as the marking)
function usesWord(text, word) {
  const t = String(word).toLowerCase();
  const stem = t.length > 5 && !t.includes(" ") ? t.slice(0, t.length - 2) : t;
  return new RegExp(`(^|[^\\p{L}])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu").test(text);
}

function renderSession(view, sess) {
  const { container, ctx } = view;
  if (!view.alive) return;
  if (sess && sess.finished) return renderDone(view, sess);
  if (sess && sess.paused) return renderPartDone(view, sess);
  if (!sess || !sess.item) {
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
      <div class="card today-card tq-${SKILL_OF_TYPE[it.type] || "meaning"} t-${it.type}" id="today-card">
        <div id="today-item">${itemHtml(it, ctx)}</div>
        <div id="today-fb"></div>
        <div id="today-err"></div>
        ${it.reported ? "" : window.Report.link("", it.type === "intro" ? "Something is wrong with this card" : it.type === "write_text" ? "Something is wrong here" : undefined)}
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
  if (view.lastItemId !== it.id) toTop(view);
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
  if (input && !it.pending) setTimeout(() => input.focus({ preventScroll: true }), 30);

  // v23: while the AI checks an answer, the thinking mascot shows it is working.
  const waitMsg =
    it.type === "write_text" ? "Checking your text… this can take up to a minute." : "Checking your answer…";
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

  const rq = container.querySelector("[data-report]");
  if (rq)
    rq.addEventListener("click", async () => {
      if (busy || it.pending) return;
      const heard = ["listen_meaning", "listen_gap", "dictation"].includes(it.type);
      const answered = showingFeedback;
      const text = it.type === "write_text";
      const card = it.type === "intro";
      const reasons = text
        ? [answered && "wrong_marking", "ambiguous"]
        : card
        ? ["other_meaning", "unnatural"]
        : ["other_meaning", "two_correct", answered && "no_correct", answered && "wrong_marking", heard && "audio", !["choose_meaning", "choose_word", "dictation"].includes(it.type) && "unnatural"];
      const r = await window.Report.send({ place: "today", itemId: it.id }, { reasons: reasons.filter(Boolean), counts: !card });
      if (!r || !r.ok || !view.alive) return;
      if (answered) renderSession(view, r.session);
      else goNext();
    });

  const showFeedback = (fb) => {
    showingFeedback = true;
    container.querySelector("#today-card").classList.add("is-answered");
    // Lock the answer, but keep the Play button: you can listen again after
    // seeing the answer.
    itemEl.querySelectorAll("input, textarea, button").forEach((el) => {
      if (!el.hasAttribute("data-play")) el.disabled = true;
    });
    const pb = itemEl.querySelector("[data-play='1']");
    if (pb) pb.textContent = it.type === "dictation" ? "▶ Play again" : "▶ Play the sentence again";
    itemEl.querySelectorAll(".tq-nolisten, .tq-other").forEach((x) => x.remove());
    markOptions(itemEl, it, fb);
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
      // The answer opens below the question (on the phone it has its own place, web.css).
      if (window.Motion && !(window.api.isWeb && matchMedia("(max-width: 760px)").matches)) window.Motion.expand(fbEl, true);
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
  if (it.answered && it.feedback && it.feedback.status === "reported") {
    goNext();
    return;
  } else if (it.answered && it.feedback) {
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
  // The words of the text light up as they are used.
  if (it.type === "write_text" && input) {
    const chips = Array.from(itemEl.querySelectorAll("[data-word]"));
    const paint = () => chips.forEach((c) => c.classList.toggle("used", usesWord(input.value, c.dataset.word)));
    input.addEventListener("input", paint);
    paint();
  }
  const other = itemEl.querySelector("#btn-other");
  if (other)
    other.addEventListener("click", async () => {
      if (busy || showingFeedback) return;
      saveDraftNow();
      const r = await window.api.todayOtherSituation();
      renderSession(view, r.session);
    });
  const nl = itemEl.querySelector("#btn-nolisten");
  if (nl)
    nl.addEventListener("click", async () => {
      if (busy || showingFeedback) return;
      window.Pron.stop();
      const r = await window.api.todaySkipListening();
      renderSession(view, r.session);
    });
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
    if (it.type === "write_text" && !(e.ctrlKey || e.metaKey)) return; // Enter = new line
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
        ${window.Report.link(`data-n="${i}"`)}
      </div>`
      )
      .join("")}
    <div class="today-actions"><button class="primary" id="use-submit">Check my answers</button></div>`);
  wireWeekReports(view, "reading");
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
          ${window.Report.link(`data-n="${i}"`)}
        </div>`;
      })
      .join("")}
    <h3 class="use-sub">Your words in this passage</h3>
    <div class="use-gloss">${targets.map((w) => `<div><strong>${ctx.esc(w.word)}</strong> — ${ctx.esc(w.meaning)}</div>`).join("")}</div>
    <div class="reading-text marked">${paragraphs(task.passage, ctx, mark)}</div>`);
  wireWeekReports(view, "reading", true);
}

/** The report links of a weekly task. They only tell the app's maker; the result stays as it is. */
function wireWeekReports(view, kind, marked) {
  view.container.querySelectorAll("[data-report]").forEach((b) =>
    b.addEventListener("click", async () => {
      const reasons = kind === "reading" ? ["two_correct", marked && "no_correct", "ambiguous", "unnatural"] : [marked && "wrong_marking", "ambiguous"];
      const r = await window.Report.send({ place: "week", kind, n: Number(b.dataset.n || 0) }, { reasons: reasons.filter(Boolean), counts: false });
      if (r && r.ok) b.closest(".rq-row").remove();
    })
  );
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
    <div class="today-actions"><button class="primary" id="use-submit">Mark my answer</button></div>
    ${window.Report.link()}`);
  wireWeekReports(view, t.kind);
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
    ${res.later ? LATER_NOTE : ""}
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
    }
    ${window.Report.link()}`);
  wireWeekReports(view, t.kind, true);
}
