window.Views = window.Views || {};

// v16 Words: a library. Sessions on the left, the word list on the right with
// search, memory-strength filters and sorting. A row opens to show each skill.
window.Views.words = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view wd-view";
    root.appendChild(container);

    container.innerHTML = `
      <header class="wd-head">
        <div>
          <h1>Words</h1>
          <p class="wd-sub" id="wd-sub"></p>
        </div>
        <button class="primary" id="btn-toggle-add" aria-expanded="false" aria-controls="wd-add">Add new words</button>
      </header>
      <div id="add-error"></div>
      <section class="card wd-add" id="wd-add" aria-labelledby="wd-add-title" hidden>
        <div class="card-title-row"><h2 id="wd-add-title">Add new words</h2><button class="link-btn inline" id="btn-close-add">Close</button></div>
        <div class="wd-add-grid">
          <div class="field">
            <label for="words-input">Words</label>
            <textarea id="words-input" placeholder="One per line, or comma-separated:&#10;${window.LANG.code === "de" ? "die Wohnung&#10;verzichten | Er verzichtet auf Zucker." : "convict&#10;alleviate | The new drug alleviates the pain."}"></textarea>
            <p class="field-hint">Add the sentence where you met a word after a <strong>|</strong>. The study sheet then teaches that sense and uses your sentence.</p>
          </div>
          <div class="wd-add-side">
            <div class="field">
              <label for="session-name">Session name (optional)</label>
              <input type="text" id="session-name" placeholder="e.g. ${window.LANG.exam}, week 3" />
              <p class="field-hint">A session is one batch of words with its own study sheet.</p>
            </div>
            <button class="primary" id="btn-add-words">Add words</button>
          </div>
        </div>
      </section>
      <div class="wd-layout">
        <aside class="card wd-sessions" aria-labelledby="wd-ses-title">
          <h2 id="wd-ses-title">Sessions</h2>
          <div id="session-list" class="wd-ses-list"></div>
        </aside>
        <section class="card wd-main" aria-labelledby="wd-title">
          <div class="wd-main-head">
            <div><h2 id="wd-title">All words</h2><p class="wd-meta" id="wd-meta"></p></div>
            <div id="wd-actions"></div>
          </div>
          <div class="wd-tools">
            <label class="wd-tool wd-search" for="wd-q"><span>Search</span><input type="text" id="wd-q" placeholder="e.g. alleviate" autocomplete="off" spellcheck="false" /></label>
            <label class="wd-tool" for="wd-sort"><span>Sort by</span>
              <select id="wd-sort">
                <option value="recent">Recently added</option>
                <option value="az">A to Z</option>
                <option value="weak">Weakest first</option>
                <option value="strong">Strongest first</option>
                <option value="next">Next review first</option>
              </select>
            </label>
          </div>
          <div class="wd-filters" id="wd-filters" role="group" aria-label="Filter by memory strength"></div>
          <div id="wd-list"></div>
          <details class="wd-help">
            <summary>How to read this list</summary>
            <div id="wd-help-body"></div>
          </details>
        </section>
      </div>
    `;

    const $ = (sel) => container.querySelector(sel);
    const sessionListEl = $("#session-list");
    const addError = $("#add-error");
    const addPanel = $("#wd-add");
    const toggleAdd = $("#btn-toggle-add");
    const listEl = $("#wd-list");
    const L = window.Brain.LEVELS;

    const state = { sessions: [], words: [], sel: "all", q: "", level: "all", sort: "recent", open: new Set(), retention: null };

    try {
      state.retention = await window.api.checkStatus();
    } catch (e) {
      state.retention = null;
    }

    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const isDue = (w) => (w.skills || []).some((s) => s.measured && s.isDue);
    const lvOf = (w) => Math.max(0, Math.min(4, Number(w.strength) || 0));
    const mem = (w) => Math.max(0, Math.min(100, Number(w.mastery_score) || 0));

    function setAddOpen(open, focus) {
      addPanel.hidden = !open;
      toggleAdd.setAttribute("aria-expanded", String(open));
      if (open && focus) setTimeout(() => $("#words-input").focus(), 30);
    }
    toggleAdd.addEventListener("click", () => setAddOpen(addPanel.hidden, true));
    $("#btn-close-add").addEventListener("click", () => {
      setAddOpen(false);
      toggleAdd.focus();
    });

    // ---------------------------------------------------------------- data
    async function loadAll() {
      const [sessions, words] = await Promise.all([window.api.listSessions(), window.api.allWords()]);
      state.sessions = sessions || [];
      state.words = words || [];
      if (state.sel !== "all" && !state.sessions.some((s) => s.id === state.sel)) state.sel = "all";
      renderSummary();
      renderSessions();
      renderMain();
    }

    function renderSummary() {
      const total = state.words.length;
      const due = state.words.filter(isDue).length;
      const mastered = state.words.filter((w) => lvOf(w) === 4).length;
      $("#wd-sub").textContent = total
        ? `${plural(total, "word")} in ${plural(state.sessions.length, "session")} · ${due} due now · ${mastered} mastered`
        : "Your word library is empty.";
    }

    // ------------------------------------------------------------ sessions
    const trash = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7 H19 M10 7 V5 H14 V7 M7 7 L8 19 H16 L17 7 M10.5 11 V16 M13.5 11 V16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    function renderSessions() {
      const item = (id, name, meta, del) => `
        <div class="wd-ses${state.sel === id ? " sel" : ""}">
          <button class="wd-ses-open" data-ses="${id}" aria-pressed="${state.sel === id}">
            <span class="wd-ses-name">${name}</span>
            <span class="wd-ses-meta">${meta}</span>
          </button>
          ${del ? `<button class="wd-ses-del" data-del="${id}" title="Delete this session" aria-label="Delete session ${name}">${trash}</button>` : ""}
        </div>`;
      let html = item("all", "All words", `${plural(state.words.length, "word")}`, false);
      if (!state.sessions.length) {
        html += `<p class="wd-ses-empty">No sessions yet. Add your first words to create one.</p>`;
      }
      for (const s of state.sessions) {
        const sheet = s.has_sheet ? `<i class="wd-dot ready"></i>Sheet ready` : `<i class="wd-dot pending"></i>No sheet yet`;
        html += item(s.id, ctx.esc(s.name), `${plural(s.word_count, "word")} · ${shortDate(s.created_at)} · ${sheet}`, true);
      }
      sessionListEl.innerHTML = html;
      sessionListEl.querySelectorAll("[data-ses]").forEach((b) =>
        b.addEventListener("click", () => {
          state.sel = b.dataset.ses === "all" ? "all" : Number(b.dataset.ses);
          state.level = "all";
          state.open.clear();
          renderSessions();
          renderMain();
        })
      );
      sessionListEl.querySelectorAll("[data-del]").forEach((b) =>
        b.addEventListener("click", async () => {
          const s = state.sessions.find((x) => x.id === Number(b.dataset.del));
          if (!s) return;
          // v30: the session's words go back to the Inbox.
          if (!(await window.AppDialog.confirm(`Delete the session "${s.name}"? ${s.word_count === 1 ? "Its word goes" : `Its ${s.word_count} words go`} back to the Inbox. The study sheet, answer history and chats are removed. Past exam records are kept.`, { title: "Delete this session?", ok: "Delete", danger: true }))) return;
          const r = await window.api.deleteSessions([s.id]);
          if (state.sel === s.id) state.sel = "all";
          const back = r && r.returned ? (r.returned === 1 ? " 1 word is back in the Inbox." : ` ${r.returned} words are back in the Inbox.`) : "";
          addError.innerHTML = `<div class="banner success">Deleted the session "${ctx.esc(s.name)}".${back}</div>`;
          await loadAll();
        })
      );
    }

    // ---------------------------------------------------------------- list
    function scopeWords() {
      return state.sel === "all" ? state.words : state.words.filter((w) => w.session_id === state.sel);
    }

    function visibleWords() {
      const q = state.q.trim().toLowerCase();
      let ws = scopeWords();
      if (q) ws = ws.filter((w) => String(w.word).toLowerCase().includes(q));
      if (state.level === "due") ws = ws.filter(isDue);
      else if (state.level !== "all") ws = ws.filter((w) => lvOf(w) === state.level);
      const nextTime = (w) => (isDue(w) ? 0 : w.next_review_date ? new Date(w.next_review_date).getTime() : Infinity);
      const by = {
        recent: (a, b) => b.id - a.id,
        az: (a, b) => String(a.word).localeCompare(String(b.word)),
        weak: (a, b) => mem(a) - mem(b) || String(a.word).localeCompare(String(b.word)),
        strong: (a, b) => mem(b) - mem(a) || String(a.word).localeCompare(String(b.word)),
        next: (a, b) => nextTime(a) - nextTime(b) || String(a.word).localeCompare(String(b.word)),
      };
      return ws.slice().sort(by[state.sort] || by.recent);
    }

    function renderMain() {
      const scope = scopeWords();
      const ses = state.sel === "all" ? null : state.sessions.find((s) => s.id === state.sel);
      $("#wd-title").textContent = ses ? ses.name : "All words";
      $("#wd-meta").textContent = ses
        ? `${plural(scope.length, "word")} · added ${ctx.formatDate(ses.created_at)} · ${ses.has_sheet ? "study sheet ready" : "study sheet is being written"}`
        : `${plural(scope.length, "word")} from ${plural(state.sessions.length, "session")}`;
      const actions = $("#wd-actions");
      actions.innerHTML = ses && ses.has_sheet ? `<button class="secondary small" id="btn-open-sheets">Open study sheets</button>` : "";
      const openSheets = actions.querySelector("#btn-open-sheets");
      if (openSheets) openSheets.addEventListener("click", () => ctx.app.navigate("sheets"));

      // filter chips, counted inside the chosen session
      const counts = [0, 0, 0, 0, 0];
      scope.forEach((w) => counts[lvOf(w)]++);
      const dueN = scope.filter(isDue).length;
      const chip = (id, label, n, icon) =>
        `<button class="wd-chip${state.level === id ? " on" : ""}" data-level="${id}" aria-pressed="${state.level === id}"${n ? "" : " data-zero"}>${icon || ""}<span>${label}</span><b>${n}</b></button>`;
      $("#wd-filters").innerHTML =
        chip("all", "All", scope.length) +
        chip("due", "Due now", dueN) +
        L.map((l, i) => chip(i, l.label, counts[i], window.Brain.small(i, 26, { label: "" }))).join("");
      $("#wd-filters").querySelectorAll("[data-level]").forEach((b) =>
        b.addEventListener("click", () => {
          const v = b.dataset.level;
          state.level = v === "all" || v === "due" ? v : Number(v);
          renderMain();
        })
      );
      // v24: the dark highlight slides to the chosen filter.
      if (window.Motion) window.Motion.indicator($("#wd-filters"), $("#wd-filters .wd-chip.on"), "wd-filters");
      renderList();
      renderHelp();
    }

    function renderList() {
      const scope = scopeWords();
      const ws = visibleWords();
      if (!state.words.length) {
        listEl.innerHTML = `<div class="wd-empty"><p><strong>No words yet.</strong> Add the words you want to learn and the app will write a study sheet and schedule your practice.</p><button class="primary" id="wd-empty-add">Add new words</button></div>`;
        listEl.querySelector("#wd-empty-add").addEventListener("click", () => setAddOpen(true, true));
        return;
      }
      if (!ws.length) {
        const filtered = state.q.trim() || state.level !== "all";
        listEl.innerHTML = `<div class="wd-empty"><p>${filtered ? "No words match your search and filter." : "This session has no words."}</p>${filtered ? `<button class="secondary small" id="wd-clear">Clear search and filter</button>` : ""}</div>`;
        const clear = listEl.querySelector("#wd-clear");
        if (clear) clear.addEventListener("click", clearFilters);
        return;
      }
      const showing = ws.length !== scope.length ? `<p class="wd-count">Showing ${ws.length} of ${plural(scope.length, "word")}. <button class="link-btn inline" id="wd-clear">Clear search and filter</button></p>` : "";
      listEl.innerHTML = `
        ${showing}
        <div class="wd-cols" aria-hidden="true"><span></span><span>Word</span><span>Memory</span><span>Skills</span><span>Next review</span><span></span></div>
        <div class="wd-rows">${ws.map(rowHtml).join("")}</div>`;
      const clear = listEl.querySelector("#wd-clear");
      if (clear) clear.addEventListener("click", clearFilters);
      listEl.querySelectorAll(".wd-row").forEach((row) => {
        const id = Number(row.dataset.id);
        const toggle = () => {
          const open = !state.open.has(id);
          if (open) state.open.add(id);
          else state.open.delete(id);
          const detail = row.querySelector(".wd-detail");
          const btn = row.querySelector(".wd-more");
          btn.setAttribute("aria-expanded", String(open));
          // v24: details open and close from the row itself.
          if (open) {
            row.classList.add("open");
            detail.hidden = false;
            window.Pron.bind(detail);
            if (window.Motion) window.Motion.expand(detail);
          } else if (window.Motion) {
            window.Motion.collapse(detail).then(() => {
              if (state.open.has(id)) return; // opened again meanwhile
              detail.hidden = true;
              if (detail._anim) detail._anim.cancel();
              row.classList.remove("open");
            });
          } else {
            detail.hidden = true;
            row.classList.remove("open");
          }
        };
        row.querySelector(".wd-row-main").addEventListener("click", (e) => {
          if (e.target.closest(".pron-btn")) return;
          toggle();
        });
        const back = row.querySelector("[data-to-inbox]");
        if (back) {
          back.addEventListener("click", (e) => {
            e.stopPropagation();
            const w = state.words.find((x) => x.id === id);
            if (w) moveToInbox(w);
          });
        }
      });
      window.Pron.bind(listEl);
    }

    function clearFilters() {
      state.q = "";
      state.level = "all";
      $("#wd-q").value = "";
      renderMain();
    }

    function rowHtml(w) {
      const k = lvOf(w);
      const m = mem(w);
      const due = isDue(w);
      const open = state.open.has(w.id);
      const tags =
        (w.value ? `<span class="value-tag v-${w.value}" title="How valuable to learn: frequency, academic use, ${window.LANG.exam} topics">${w.value} value</span>` : "") +
        (w.problem ? `<span class="problem-flag" title="Forgotten ${w.lapses} times. See Progress for a fresh explanation.">Problem word</span>` : "");
      const next = due ? `<span class="wd-due">Due now</span>` : w.next_review_date ? shortDate(w.next_review_date) : "—";
      return `
        <div class="wd-row${open ? " open" : ""}" data-id="${w.id}">
          <div class="wd-row-main">
            <span class="wd-brain">${window.Brain.small(k, 40, { label: `Memory strength: ${L[k].label}` })}</span>
            <div class="wd-word">
              <div class="wd-word-line"><span class="wd-w">${ctx.esc(w.word)}</span>${tags}</div>
              <div class="wd-word-sub">${window.Pron.button(w.word, { small: true })}</div>
            </div>
            <div class="wd-strength" title="Memory ${m} out of 100: how likely you are to remember this word now, and how long that memory lasts. It falls if you don't review.">
              <span class="wd-lv">${L[k].label}</span>
              <span class="wd-barline"><span class="wd-bar"><i class="lv${k}" style="width:${m}%"></i></span><span class="wd-num">${m}</span></span>
            </div>
            <div class="wd-skills">${skillChips(w, ctx)}</div>
            <div class="wd-next">${next}</div>
            <button class="wd-more" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} details for ${ctx.esc(w.word)}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 10 L12 15 L17 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
          </div>
          <div class="wd-detail"${open ? "" : " hidden"}>${detailHtml(w)}</div>
        </div>`;
    }

    function detailHtml(w) {
      const SK = window.Art.SK;
      const tiles = (w.skills || [])
        .map((s) => {
          const c = (SK[s.skill] || {}).solid || "#5B6780";
          if (!s.measured) {
            return `<div class="wd-sk"><span class="wd-sk-name"><i style="background:${c}"></i>${ctx.esc(s.label)}</span><span class="wd-sk-note">Not tested yet</span></div>`;
          }
          const when = s.isDue ? "Due now" : `Next review ${shortDate(s.due)}`;
          const lasts = `lasts about ${plural(Math.max(1, Math.round(s.stabilityDays)), "day")}`;
          return `<div class="wd-sk"><span class="wd-sk-name"><i style="background:${c}"></i>${ctx.esc(s.label)}</span><span class="wd-sk-val">${s.strength}</span><span class="wd-sk-track"><i style="width:${s.strength}%;background:${c}"></i></span><span class="wd-sk-note">${when}<br />Memory ${lasts}${s.lapses ? `<br />Forgotten ${s.lapses}×` : ""}</span></div>`;
        })
        .join("");
      const ses = state.sessions.find((s) => s.id === w.session_id);
      const facts = [
        `Tested ${plural(Number(w.times_tested) || 0, "time")}`,
        `Exam status: ${ctx.statePillLabel(w.state)}`,
        w.lapses ? `Forgotten ${plural(w.lapses, "time")}` : "",
        ses && state.sel === "all" ? `Session: ${ctx.esc(ses.name)}` : "",
      ].filter(Boolean);
      return `
        <div class="wd-detail-pron">${window.Pron.button(w.word)}</div>
        <div class="wd-sk-grid">${tiles}</div>
        <div class="wd-detail-foot">
          <p class="wd-facts">${facts.join(" · ")}</p>
          <button type="button" class="secondary small wd-to-inbox" data-to-inbox="${w.id}"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><rect x="7" y="1" width="2" height="7"/><rect x="5" y="5" width="6" height="2"/><rect x="6" y="7" width="4" height="1"/><rect x="1" y="9" width="2" height="6"/><rect x="13" y="9" width="2" height="6"/><rect x="1" y="13" width="14" height="2"/><rect x="3" y="9" width="3" height="2"/><rect x="10" y="9" width="3" height="2"/></svg><span>Move back to Inbox</span></button>
        </div>`;
    }

    // v30: take one word out of its session and the learning plan; it waits in
    // the Inbox (with its sentence and source) until it is added again.
    async function moveToInbox(w) {
      const ses = state.sessions.find((s) => s.id === w.session_id);
      const last = ses && ses.word_count <= 1;
      const ok = await window.AppDialog.confirm(
        `It leaves your learning plan${ses ? ` and the session "${ses.name}"` : ""}. Its answer history and memory are cleared; it waits in the Inbox until you add it again.` +
          (last ? " This is the last word of that session, so the session is removed too." : ""),
        { title: `Move "${w.word}" back to the Inbox?`, ok: "Move to Inbox" }
      );
      if (!ok) return;
      const r = await window.api.wordsToInbox([w.id]);
      if (!r || !r.ok) {
        addError.innerHTML = `<div class="error-banner">"${ctx.esc(w.word)}" could not be moved: ${ctx.esc((r && r.error) || "unknown error")}</div>`;
        return;
      }
      state.open.delete(w.id);
      if (r.emptiedSessions && r.emptiedSessions.includes(state.sel)) state.sel = "all";
      addError.innerHTML = `<div class="banner success">"${ctx.esc(w.word)}" is back in the Inbox.</div>`;
      await loadAll();
    }

    function renderHelp() {
      const ret = state.retention;
      const retLine =
        ret && ret.last
          ? `<p><strong>True retention: ${ret.last.rate}%.</strong> In the monthly check (${shortDate(ret.last.date)}) you recalled ${ret.last.correct} of ${ret.last.total} well-known words with no hints.</p>`
          : `<p>True retention is not measured yet. Run the monthly retention check on the Progress tab.</p>`;
      $("#wd-help-body").innerHTML = `
        <p><strong>Brain and Memory.</strong> The brain shows how long your memory of the word lasts: New, Forming (days), Connecting (weeks), Strong (a month or more), Mastered. The number is how likely you are to remember it today, out of 100.</p>
        <p><strong>Skills.</strong> <b>M</b> meaning, <b>R</b> recall (say the word from its meaning), <b>U</b> use (collocations, prepositions, grammar), <b>S</b> spelling, <b>L</b> listening. Green is strong, amber is fading, red is weak, dashed is not tested yet, and a dot means due now. Click a word to see each skill in detail.</p>
        <p>A word is <strong>mastered</strong> only when recall and use are both strong and have lasted through a gap of 30 days or more.</p>
        ${retLine}`;
    }

    // -------------------------------------------------------------- events
    let qTimer = null;
    $("#wd-q").addEventListener("input", (e) => {
      clearTimeout(qTimer);
      qTimer = setTimeout(() => {
        state.q = e.target.value;
        renderList();
      }, 120);
    });
    $("#wd-sort").addEventListener("change", (e) => {
      state.sort = e.target.value;
      // v24: rows move to their new place instead of jumping.
      if (window.Motion) window.Motion.flip(listEl, ".wd-row", "data-id", renderList);
      else renderList();
    });

    $("#btn-add-words").addEventListener("click", async () => {
      const btn = $("#btn-add-words");
      const sessionName = $("#session-name").value;
      const text = $("#words-input").value;
      addError.innerHTML = "";

      if (!text.trim()) {
        addError.innerHTML = `<div class="banner error">Type at least one word in the Words box, then choose Add words.</div>`;
        $("#words-input").focus();
        return;
      }

      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Adding…`;
      const result = await window.api.addWords({ sessionName, text });
      btn.disabled = false;
      btn.textContent = "Add words";

      if (result.busy) {
        // A warning dialog was already shown naming the running process.
        addError.innerHTML = `<div class="banner error">Another process is still running (${ctx.esc(result.job.label)}). Wait for it to finish, then add your words again.</div>`;
        return;
      }
      if (result.error) {
        addError.innerHTML = `<div class="banner error">${ctx.esc(result.error)}</div>`;
        return;
      }

      $("#session-name").value = "";
      $("#words-input").value = "";

      const skippedNote = result.skipped.length ? ` (${result.skipped.length} already existed and were skipped: ${result.skipped.map(ctx.esc).join(", ")})` : "";
      addError.innerHTML = `<div class="banner success">Added ${plural(result.added.length, "word")} to "${ctx.esc(result.session.name)}". Writing the study sheet now…${skippedNote}</div>`;

      if (result.added.length) {
        state.sel = result.session.id;
        state.level = "all";
        state.q = "";
        $("#wd-q").value = "";
        setAddOpen(false);
      }
      await loadAll();
    });

    const onSheetReady = () => {
      addError.innerHTML = `<div class="banner success">The study sheet is ready. Open it on the Study sheets tab.</div>`;
      loadAll();
    };
    const onSheetError = (e) => {
      addError.innerHTML = `<div class="banner error">The study sheet could not be written: ${ctx.esc(e.detail.error)}. Try again from the Study sheets tab.</div>`;
    };
    window.addEventListener("app:sheet-ready", onSheetReady);
    window.addEventListener("app:sheet-error", onSheetError);

    await loadAll();
    if (!state.words.length) setAddOpen(true);

    return () => {
      clearTimeout(qTimer);
      window.removeEventListener("app:sheet-ready", onSheetReady);
      window.removeEventListener("app:sheet-error", onSheetError);
    };
  },
};

// One small chip per skill: letter + strength colour; dashed = not tested yet.
const SKILL_LETTER = { meaning: "M", recall: "R", use: "U", spelling: "S", listening: "L" };
function skillChips(w, ctx) {
  const skills = w.skills || [];
  return `<span class="skill-chips">${skills
    .map((s) => {
      if (!s.measured) {
        return `<span class="skill-chip untested" title="${ctx.esc(s.label)}: not tested yet">${SKILL_LETTER[s.skill]}</span>`;
      }
      const level = s.strength >= 75 ? "strong" : s.strength >= 40 ? "mid" : "weak";
      const due = s.isDue ? "due now" : `next review ${ctx.formatDate(s.due)}`;
      const tip = `${s.label}: ${s.strength}/100 · ${due} · memory lasts about ${s.stabilityDays} days${s.lapses ? ` · forgotten ${s.lapses}×` : ""}`;
      return `<span class="skill-chip ${level}${s.isDue ? " due" : ""}" title="${ctx.esc(tip)}">${SKILL_LETTER[s.skill]}</span>`;
    })
    .join("")}</span>`;
}

// "Nov 6" (the year only when it is not this year) — keeps the list narrow.
function shortDate(iso) {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
