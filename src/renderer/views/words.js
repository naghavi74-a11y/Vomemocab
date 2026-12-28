window.Views = window.Views || {};

// v47 Words: a library. In a wide window the sessions stand beside the words. On
// a phone or in a narrow window a session opens in its place, with its words right
// under its name, and a second tab shows all words. Searching looks in all sessions.
const WORDS_WIDE = window.matchMedia("(min-width: 861px)");
const SEARCH_ICON = `<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><path d="M5 1h5v1H5zM3 2h2v1H3zM10 2h2v1h-2zM2 3h1v2H2zM12 3h1v2h-1zM1 5h1v5H1zM13 5h1v5h-1zM2 10h1v2H2zM12 10h1v2h-1zM3 12h2v1H3zM10 12h2v1h-2zM5 13h5v1H5zM12 12h2v2h-2zM14 14h2v2h-2z"/></svg>`;
const DOWN_ICON = `<svg class="wd-down" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 10 L12 15 L17 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const wordsPlace = { sel: "all", tab: "sessions" }; // where the reader was, for the next visit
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
            <div id="wd-actions" class="wd-actions"></div>
          </div>
          <div class="wd-tools">
            <label class="wd-search" for="wd-q">${SEARCH_ICON}<input type="search" id="wd-q" placeholder="Search your words" aria-label="Search your words" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" /></label>
            <select id="wd-sort" aria-label="Sort by">
              <option value="recent">Recently added</option>
              <option value="az">A to Z</option>
              <option value="weak">Weakest first</option>
              <option value="strong">Strongest first</option>
              <option value="next">Next review first</option>
            </select>
          </div>
          <div class="wd-tabs ex-seg" id="wd-tabs" role="tablist"></div>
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

    const wide = () => WORDS_WIDE.matches;
    const state = { sessions: [], words: [], sel: wordsPlace.sel, tab: wordsPlace.tab, q: "", level: "all", sort: "recent", open: new Set(), retention: null };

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
    const keepPlace = () => Object.assign(wordsPlace, { sel: state.sel, tab: state.tab });
    const wordsOf = (id) => state.words.filter((w) => w.session_id === id);

    async function loadAll() {
      const [sessions, words] = await Promise.all([window.api.listSessions(), window.api.allWords()]);
      state.sessions = sessions || [];
      state.words = words || [];
      if (state.sel !== "all" && !state.sessions.some((s) => s.id === state.sel)) state.sel = "all";
      if (state.sel === "all" && state.sessions.length === 1 && !wide()) state.sel = state.sessions[0].id;
      renderSummary();
      render();
    }

    function render() {
      keepPlace();
      container.classList.toggle("wd-narrow", !wide());
      if (wide()) renderSessions();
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
    const dueIn = (id) => (id === "all" ? state.words : wordsOf(id)).filter(isDue).length;
    const dueBadge = (n) => (n ? `<span class="wd-due">${n} due</span>` : "");
    const sheetDot = (x) => (x.has_sheet ? `<i class="wd-dot ready"></i>Sheet ready` : `<i class="wd-dot pending"></i>No sheet yet`);

    function choose(id) {
      state.sel = id;
      state.level = "all";
      state.open.clear();
      render();
    }

    async function deleteSession(id) {
      const s = state.sessions.find((x) => x.id === id);
      if (!s) return;
      // v30: the session's words go back to the Inbox.
      if (!(await window.AppDialog.confirm(`Delete the session "${s.name}"? ${s.word_count === 1 ? "Its word goes" : `Its ${s.word_count} words go`} back to the Inbox. The study sheet, answer history and chats are removed. Past exam records are kept.`, { title: "Delete this session?", ok: "Delete", danger: true }))) return;
      const r = await window.api.deleteSessions([s.id]);
      if (state.sel === s.id) state.sel = "all";
      const back = r && r.returned ? (r.returned === 1 ? " 1 word is back in the Inbox." : ` ${r.returned} words are back in the Inbox.`) : "";
      addError.innerHTML = `<div class="banner success">Deleted the session "${ctx.esc(s.name)}".${back}</div>`;
      await loadAll();
    }

    function openSheet(id) {
      ctx.app.state.openSheet = id;
      ctx.app.navigate("sheets");
    }

    function renderSessions() {
      const item = (id, name, meta) => `
        <div class="wd-ses${state.sel === id ? " sel" : ""}">
          <button class="wd-ses-open" data-ses="${id}" aria-pressed="${state.sel === id}">
            <span class="wd-ses-line"><span class="wd-ses-name">${name}</span>${dueBadge(dueIn(id))}</span>
            <span class="wd-ses-meta">${meta}</span>
          </button>
        </div>`;
      let html = item("all", "All words", plural(state.words.length, "word"));
      if (!state.sessions.length) html += `<p class="wd-ses-empty">No sessions yet. Add your first words to create one.</p>`;
      for (const s of state.sessions) html += item(s.id, ctx.esc(s.name), `${plural(s.word_count, "word")} · ${shortDate(s.created_at)} · ${sheetDot(s)}`);
      const top = sessionListEl.scrollTop;
      sessionListEl.innerHTML = html;
      sessionListEl.scrollTop = top;
      sessionListEl.querySelectorAll("[data-ses]").forEach((b) =>
        b.addEventListener("click", () => {
          choose(b.dataset.ses === "all" ? "all" : Number(b.dataset.ses));
          // the words of the session start at the top of the window
          const main = container.querySelector(".wd-main");
          if (main.getBoundingClientRect().top < 0) main.scrollIntoView({ block: "start" });
        })
      );
    }

    // ---- narrow: a session opens in its place ----
    function renderFolds() {
      if (!state.sessions.length) {
        listEl.innerHTML = emptyHtml();
        bindEmpty();
        return;
      }
      listEl.innerHTML = `<div class="wd-folds">${state.sessions
        .map((s) => {
          const open = state.sel === s.id;
          return `
          <section class="wd-fold${open ? " open" : ""}" data-fold="${s.id}">
            <button class="wd-fold-head" aria-expanded="${open}">
              ${DOWN_ICON}
              <span class="wd-fold-text"><span class="wd-ses-name">${ctx.esc(s.name)}</span><span class="wd-ses-meta">${plural(s.word_count, "word")} · ${shortDate(s.created_at)} · ${sheetDot(s)}</span></span>
              ${dueBadge(dueIn(s.id))}
            </button>
            <div class="wd-fold-body"${open ? "" : " hidden"}>${open ? foldBody(s) : ""}</div>
          </section>`;
        })
        .join("")}</div>`;
      listEl.querySelectorAll("[data-fold]").forEach((fold) => {
        const id = Number(fold.dataset.fold);
        fold.querySelector(".wd-fold-head").addEventListener("click", () => {
          const head = fold.querySelector(".wd-fold-head");
          const before = head.getBoundingClientRect().top;
          choose(state.sel === id ? "all" : id);
          // The name that was tapped stays under the finger when another session closes above it.
          const now = listEl.querySelector(`[data-fold="${id}"] .wd-fold-head`);
          const scroller = document.getElementById("view-root");
          scroller.scrollTop += now.getBoundingClientRect().top - before;
          const body = now.nextElementSibling;
          if (state.sel === id && window.Motion) window.Motion.expand(body);
          now.focus({ preventScroll: true });
        });
        if (state.sel === id) bindFold(fold, id);
      });
    }

    function foldBody(s) {
      const ws = wordsOf(s.id).sort((a, b) => b.id - a.id);
      return `
        ${ws.length ? `<div class="wd-rows">${ws.map(rowHtml).join("")}</div>` : `<p class="wd-fold-none">This session has no words.</p>`}
        <div class="wd-fold-foot">
          ${s.has_sheet ? `<button class="secondary small" data-sheet>Open study sheet</button>` : ""}
          <button class="link-btn inline wd-del" data-del>Delete session</button>
        </div>`;
    }

    function bindFold(fold, id) {
      const sheet = fold.querySelector("[data-sheet]");
      if (sheet) sheet.addEventListener("click", () => openSheet(id));
      fold.querySelector("[data-del]").addEventListener("click", () => deleteSession(id));
      bindRows(fold);
    }

    // ---------------------------------------------------------------- list
    function scopeWords() {
      return state.q.trim() || !wide() || state.sel === "all" ? state.words : wordsOf(state.sel);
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
      const searching = !!state.q.trim();
      const folds = !wide() && state.tab === "sessions" && !searching;
      const scope = scopeWords();
      const ses = wide() && !searching && state.sel !== "all" ? state.sessions.find((s) => s.id === state.sel) : null;
      $("#wd-title").textContent = ses ? ses.name : searching ? "Search" : "All words";
      $("#wd-meta").innerHTML = ses
        ? `${plural(scope.length, "word")} · added ${ctx.formatDate(ses.created_at)} · ${sheetDot(ses)}`
        : `${plural(scope.length, "word")} from ${plural(state.sessions.length, "session")}`;
      const actions = $("#wd-actions");
      actions.innerHTML = ses ? `${ses.has_sheet ? `<button class="secondary small" data-sheet>Open study sheet</button>` : ""}<button class="link-btn inline wd-del" data-del>Delete session</button>` : "";
      const sheetBtn = actions.querySelector("[data-sheet]");
      if (sheetBtn) sheetBtn.addEventListener("click", () => openSheet(ses.id));
      const delBtn = actions.querySelector("[data-del]");
      if (delBtn) delBtn.addEventListener("click", () => deleteSession(ses.id));

      // narrow: sessions or all words
      const tabs = $("#wd-tabs");
      tabs.hidden = wide() || searching || !state.words.length;
      tabs.innerHTML = [["sessions", "Sessions", state.sessions.length], ["words", "All words", state.words.length]]
        .map(([id, label, n]) => `<button role="tab" data-wtab="${id}" class="${state.tab === id ? "on" : ""}" aria-selected="${state.tab === id}"><span>${label}</span> <b>${n}</b></button>`)
        .join("");
      tabs.querySelectorAll("[data-wtab]").forEach((b) =>
        b.addEventListener("click", () => {
          if (state.tab === b.dataset.wtab) return;
          state.tab = b.dataset.wtab;
          state.level = "all";
          state.open.clear();
          render();
        })
      );
      $("#wd-sort").hidden = folds;
      $("#wd-filters").hidden = folds || !state.words.length;
      $(".wd-help").hidden = folds;
      if (folds) {
        renderFolds();
        return;
      }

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

    const emptyHtml = () =>
      `<div class="wd-empty"><p><strong>No words yet.</strong> Add the words you want to learn and the app will write a study sheet and schedule your practice.</p><button class="primary" id="wd-empty-add">Add new words</button></div>`;
    const bindEmpty = () => listEl.querySelector("#wd-empty-add").addEventListener("click", () => setAddOpen(true, true));

    function renderList() {
      const scope = scopeWords();
      const ws = visibleWords();
      if (!state.words.length) {
        listEl.innerHTML = emptyHtml();
        bindEmpty();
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
      bindRows(listEl);
    }

    function bindRows(host) {
      host.querySelectorAll(".wd-row").forEach((row) => {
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
        const changeBtn = row.querySelector("[data-change]");
        if (changeBtn) changeBtn.addEventListener("click", () => moveToInbox(state.words.find((x) => x.id === id), true));
      });
      window.Pron.bind(host);
    }

    function clearFilters() {
      state.q = "";
      state.level = "all";
      $("#wd-q").value = "";
      renderMain();
    }

    /** Words of several sessions in one list: then a row's details name its session. */
    const inMixed = () => !!state.q.trim() || (wide() ? state.sel === "all" : state.tab === "words");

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
            <div class="wd-next${next === "—" ? " none" : ""}">${next}</div>
            <button class="wd-more" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} details for ${ctx.esc(w.word)}">${DOWN_ICON}</button>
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
        ses && inMixed() ? `Session: <i data-i18n-skip>${ctx.esc(ses.name)}</i>` : "",
      ].filter(Boolean);
      return `
        <div class="wd-detail-pron">${window.Pron.button(w.word)}</div>
        <div class="wd-sk-grid">${tiles}</div>
        <div class="wd-detail-foot">
          <p class="wd-facts">${facts.map((x) => `<span>${x}</span>`).join(" · ")}</p>
          <div class="btn-row"><button type="button" class="secondary small" data-change="${w.id}">Change the word</button>
          <button type="button" class="secondary small wd-to-inbox" data-to-inbox="${w.id}"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><rect x="7" y="1" width="2" height="7"/><rect x="5" y="5" width="6" height="2"/><rect x="6" y="7" width="4" height="1"/><rect x="1" y="9" width="2" height="6"/><rect x="13" y="9" width="2" height="6"/><rect x="1" y="13" width="14" height="2"/><rect x="3" y="9" width="3" height="2"/><rect x="10" y="9" width="3" height="2"/></svg><span>Move back to Inbox</span></button></div>
        </div>`;
    }

    // v30: take one word out of its session and the learning plan; it waits in
    // the Inbox (with its sentence and source) until it is added again.
    // v47: "change" does the same and opens the word there, ready to be changed.
    async function moveToInbox(w, change) {
      const ses = state.sessions.find((s) => s.id === w.session_id);
      const last = ses && ses.word_count <= 1;
      const ok = await window.AppDialog.confirm(
        `It leaves your learning plan${ses ? ` and the session "${ses.name}"` : ""}. Its answer history and memory are cleared; it waits in the Inbox until you add it again.` +
          (last ? " This is the last word of that session, so the session is removed too." : ""),
        { title: change ? `Change "${w.word}" in the Inbox?` : `Move "${w.word}" back to the Inbox?`, ok: change ? "Change it there" : "Move to Inbox" }
      );
      if (!ok) return;
      const r = await window.api.wordsToInbox([w.id]);
      if (!r || !r.ok) {
        addError.innerHTML = `<div class="error-banner">"${ctx.esc(w.word)}" could not be moved: ${ctx.esc((r && r.error) || "unknown error")}</div>`;
        return;
      }
      if (change) {
        inboxPlace.edit = String(w.word).toLowerCase();
        ctx.app.navigate("inbox");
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
        const was = !!state.q.trim();
        state.q = e.target.value;
        if (was !== !!state.q.trim()) {
          state.level = "all";
          state.open.clear();
          renderMain();
        } else renderList();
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
        state.tab = "sessions";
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
    WORDS_WIDE.addEventListener("change", render);
    window.addEventListener("app:sheet-error", onSheetError);

    await loadAll();
    if (!state.words.length) setAddOpen(true);

    return () => {
      clearTimeout(qTimer);
      window.removeEventListener("app:sheet-ready", onSheetReady);
      WORDS_WIDE.removeEventListener("change", render);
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
