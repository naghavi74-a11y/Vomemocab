window.Views = window.Views || {};

// v50: on a phone the list and the sheet take turns. A sheet opens in the place
// of the list and shows one word at a time; the words are in a row above it.
// The last page has the notes, the questions to the AI and the sheet's own data.
const SHEETS_NARROW = window.matchMedia("(max-width: 980px)");

window.Views.sheets = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view";
    root.appendChild(container);

    container.innerHTML = `
      <h1>Study sheets</h1>
      <div class="sheets-layout">
        <div class="card st-list">
          <div class="card-title-row"><h2>Sessions</h2></div>
          <div id="session-list"></div>
        </div>
        <div class="st-open">
          <div class="st-top">
            <div class="st-bar">
              <button type="button" class="st-back" id="sheet-back" aria-label="Back to the sessions"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5 L8 12 L15 19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
              <strong class="st-name"></strong>
              <button type="button" class="secondary small st-all" aria-pressed="false">Show all</button>
            </div>
            <div class="st-words"></div>
          </div>
          <div class="card" id="sheet-detail">
            <div class="empty-state">Select a session to view its study sheet.</div>
          </div>
          <div class="st-nav">
            <button type="button" class="secondary st-prev">Previous</button>
            <span class="st-count"></span>
            <button type="button" class="primary st-next">Next</button>
          </div>
        </div>
      </div>
    `;

    const sessionListEl = container.querySelector("#session-list");
    const detail = container.querySelector("#sheet-detail");
    let selectedSessionId = null;
    const layout = container.querySelector(".sheets-layout");
    const $ = (sel) => layout.querySelector(sel);
    const scroller = document.getElementById("view-root");

    // ---- the open sheet on a phone: which word is shown ----
    let at = 0;
    let listAt = 0; // where the list was
    const pages = () => [...detail.querySelectorAll(".sheet-entry"), ...detail.querySelectorAll(".st-notes")];
    function open(session) {
      if (SHEETS_NARROW.matches && !layout.classList.contains("open")) listAt = scroller.scrollTop;
      container.classList.add("st-reading");
      layout.classList.add("open");
      $(".st-name").textContent = session.name || "";
      sessionListEl.querySelectorAll(".list-item").forEach((x) => x.classList.toggle("sel", Number(x.dataset.id) === session.id));
      if (SHEETS_NARROW.matches) scroller.scrollTop = 0;
    }
    function close() {
      container.classList.remove("st-reading");
      layout.classList.remove("open");
      selectedSessionId = null;
      ctx.app.state.sheetAt = null;
      window.Pron.stop();
      sessionListEl.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel"));
      detail.innerHTML = `<div class="empty-state">Select a session to view its study sheet.</div>`;
      scroller.scrollTop = listAt;
    }
    function page(i) {
      const all = pages();
      layout.classList.toggle("has-pages", all.length > 0);
      at = Math.max(0, Math.min(all.length - 1, i));
      if (!all.length) return;
      const last = at === all.length - 1;
      all.forEach((x, k) => x.classList.toggle("cur", k === at));
      layout.classList.toggle("st-last", last);
      const row = $(".st-words");
      row.querySelectorAll("button").forEach((b, k) => {
        b.classList.toggle("on", k === at);
        if (k === at) b.setAttribute("aria-current", "true");
        else b.removeAttribute("aria-current");
      });
      const chip = row.children[at];
      if (chip) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
      $(".st-prev").disabled = at === 0;
      $(".st-next").disabled = last;
      $(".st-count").textContent = last ? "" : `${at + 1} / ${all.length - 1}`;
      allButton();
      ctx.app.state.sheetAt = { id: selectedSessionId, at };
      if (SHEETS_NARROW.matches) scroller.scrollTop = 0;
    }
    function allButton() {
      const b = $(".st-all");
      const now = pages()[at];
      const on = detail.classList.contains("reveal-all");
      b.hidden = !now || !now.matches(".is-full") || !now.querySelector(".qa");
      b.textContent = on ? "Hide" : "Show all";
      b.setAttribute("aria-pressed", String(on));
    }
    function revealAll(on) {
      detail.classList.toggle("reveal-all", on);
      const box = detail.querySelector("#reveal-all");
      if (box) box.checked = on;
      allButton();
    }
    $("#sheet-back").addEventListener("click", close);
    $(".st-prev").addEventListener("click", () => page(at - 1));
    $(".st-next").addEventListener("click", () => page(at + 1));
    $(".st-words").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b) page([...b.parentElement.children].indexOf(b));
    });
    $(".st-all").addEventListener("click", () => revealAll(!detail.classList.contains("reveal-all")));
    detail.addEventListener("click", () => setTimeout(allButton, 0)); // (a core card can become a full one)

    async function loadSessions() {
      const sessions = await window.api.listSessions();
      sessionListEl.innerHTML = "";
      if (!sessions.length) {
        sessionListEl.innerHTML = `<div class="empty-state">No sessions yet.</div>`;
        return;
      }
      for (const s of sessions) {
        const item = document.createElement("div");
        item.className = `list-item${s.id === selectedSessionId ? " sel" : ""}`;
        item.dataset.id = s.id;
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        item.innerHTML = `
          <div>
            <div style="font-weight:500;">${ctx.esc(s.name)}</div>
            <div class="text-muted">${s.word_count} word${s.word_count === 1 ? "" : "s"}</div>
          </div>
          <div class="text-muted st-state">${s.has_sheet ? `<span class="st-ready">Ready</span>` : `<span>Pending</span>`}<svg class="st-chev" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5 L16 12 L9 19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
        `;
        item.addEventListener("click", () => showSheet(s));
        item.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          showSheet(s);
        });
        sessionListEl.appendChild(item);
      }
    }

    async function showSheet(session, first = 0) {
      selectedSessionId = session.id;
      detail.classList.remove("reveal-all");
      detail.innerHTML = `<div class="empty-state"><span class="spinner"></span> Loading…</div>`;
      page(0);
      open(session);
      const sheet = await window.api.sheetBySession(session.id);
      if (selectedSessionId !== session.id) return; // another one was opened meanwhile, or the list
      renderDetail(session, sheet);
      page(first);
    }

    function renderDetail(session, sheet) {
      $(".st-words").innerHTML = sheet
        ? sheet.entries.map((x) => `<button type="button" data-i18n-skip>${ctx.esc(x.word)}</button>`).join("") + `<button type="button">Notes</button>`
        : "";
      if (!sheet) {
        detail.innerHTML = `
          <div class="card-title-row st-title"><h2>${ctx.esc(session.name)}</h2></div>
          <div class="empty-state">
            No sheet yet. The AI may still be writing it, or it failed.
          </div>
          <div class="btn-row" style="margin-top:10px; justify-content:center;">
            <button class="secondary" id="btn-regen">Generate now</button>
          </div>
        `;
        detail.querySelector("#btn-regen").addEventListener("click", () => regenerate(session));
        page(0);
        return;
      }

      const stages = sheet.stages || {};
      const entriesHtml = sheet.entries
        .map((entry) => renderEntry(entry, ctx, { stage: stages[String(entry.word || "").toLowerCase().trim()], allowSentence: true }))
        .join("");
      detail.innerHTML = `
        <div class="card-title-row st-title">
          <h2>${ctx.esc(session.name)}</h2>
          <span style="display:flex;gap:8px;">
            <button class="secondary" id="btn-popout" title="Open this sheet in its own wide window" ${window.api.isWeb ? "hidden" : ""}>Open in separate window</button>
            <button class="secondary" id="btn-regen">Regenerate</button>
          </span>
        </div>
        <div class="sheet-tools">
          <span>${modelTagHtml(sheet, ctx)}</span>
          <label class="checkbox-row reveal-toggle"><input type="checkbox" id="reveal-all" style="width:auto;margin:0;" /> <span>Show all answers</span></label>
        </div>
        <p class="text-muted sheet-howto">Think of the answer to each question first, then press Show. Trying to remember before you look makes the word stick better than reading.</p>
        ${entriesHtml}
        <div class="st-notes">
        <div class="card-title-row" style="margin-top:20px;">
          <h2 style="font-size:15px;">My notes</h2>
          <span id="notes-status" class="text-muted" style="font-size:12px;"></span>
        </div>
        <textarea id="sheet-notes" rows="4" placeholder="Your own notes on these words."></textarea>
        <div class="btn-row" style="margin-top:8px;">
          <button class="secondary" id="btn-save-notes">Save my notes</button>
        </div>
        <div id="sheet-chat" style="margin-top:18px;"></div>
        </div>
      `;
      window.SheetActive.bind(detail, ctx);
      detail.querySelector("#reveal-all").addEventListener("change", (ev) => revealAll(ev.target.checked));
      detail.querySelector("#btn-regen").addEventListener("click", () => regenerate(session));
      detail.querySelector("#btn-popout").addEventListener("click", () => window.api.openSheetWindow(session.id));
      mountNotes(detail, session.id);
      window.Pron.bind(detail);
      window.Chat.mount(detail.querySelector("#sheet-chat"), ctx, {
        contextType: "sheet",
        contextId: session.id,
        heading: "Ask the AI about these words",
      });
      page(0);
    }

    async function regenerate(session) {
      // Generation runs in the main process and continues across tab switches;
      // the result arrives via the app:sheet-ready / app:sheet-error events.
      const res = await window.api.regenerateSheet(session.id);
      $(".st-words").innerHTML = "";
      setTimeout(() => page(0), 0);
      if (res && res.busy) {
        detail.innerHTML = `<div class="banner error">Another process is still running (${ctx.esc(res.job.label)}). Wait for it to finish, then try again.</div>`;
        return;
      }
      if (res && res.error) {
        detail.innerHTML = `<div class="banner error">${ctx.esc(res.error)}</div>`;
        return;
      }
      detail.innerHTML = `<div class="ai-wait">${window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", 60) : '<span class="spinner"></span>'}<p>Writing the study sheet…</p></div>`;
    }

    const onSheetReady = (e) => {
      loadSessions();
      if (selectedSessionId === e.detail.sessionId) {
        window.api.listSessions().then((sessions) => {
          const s = sessions.find((x) => x.id === selectedSessionId);
          if (s) renderDetail(s, e.detail.sheet);
        });
      }
    };
    const onSheetError = (e) => {
      if (selectedSessionId === e.detail.sessionId) {
        detail.innerHTML = `<div class="banner error">Sheet generation failed: ${ctx.esc(e.detail.error)}${typeof hasPage === "function" && hasPage("log") ? `<div class="text-muted" style="margin-top:6px;">Full details are in the Activity log.</div>` : ""}</div>
          <div class="btn-row" style="margin-top:12px;"><button class="primary" id="btn-regen">Try again</button></div>`;
        detail.querySelector("#btn-regen").addEventListener("click", () => regenerate({ id: e.detail.sessionId }));
        $(".st-words").innerHTML = "";
        page(0);
      }
      loadSessions();
    };
    window.addEventListener("app:sheet-ready", onSheetReady);
    window.addEventListener("app:sheet-error", onSheetError);

    await loadSessions();

    // Opened from a session on the Words page, or the one that was open before.
    const wanted = ctx.app.state.openSheet;
    const before = ctx.app.state.sheetAt;
    ctx.app.state.openSheet = null;
    if (wanted || before) {
      const s = (await window.api.listSessions()).find((x) => x.id === (wanted || before.id));
      if (s) await showSheet(s, wanted ? 0 : before.at);
      else ctx.app.state.sheetAt = null;
    }

    return () => {
      window.removeEventListener("app:sheet-ready", onSheetReady);
      window.removeEventListener("app:sheet-error", onSheetError);
    };
  },
};

// The student's own notes for a study sheet: loaded on open, autosaved shortly
// after typing stops, and saved again on blur so nothing is lost.
async function mountNotes(detail, sessionId) {
  const box = detail.querySelector("#sheet-notes");
  const status = detail.querySelector("#notes-status");
  const btn = detail.querySelector("#btn-save-notes");
  if (!box) return;

  box.value = (await window.api.getSheetNotes(sessionId)) || "";

  let timer = null;
  const save = async (label) => {
    await window.api.setSheetNotes({ sessionId, notes: box.value });
    if (status) {
      status.textContent = label || "Saved";
      setTimeout(() => {
        if (status) status.textContent = "";
      }, 1800);
    }
  };

  box.addEventListener("input", () => {
    if (status) status.textContent = "Unsaved…";
    clearTimeout(timer);
    timer = setTimeout(() => save("Saved"), 1200);
  });
  box.addEventListener("blur", () => {
    clearTimeout(timer);
    save("Saved");
  });
  if (btn) btn.addEventListener("click", () => {
    clearTimeout(timer);
    save("Saved");
  });
}

// "Written by <model> · <provider> · date" tag for a study sheet.
function modelTagHtml(sheet, ctx) {
  const when = sheet.created_at ? new Date(sheet.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
  if (!sheet.model_id) {
    return `<span class="model-tag unknown" title="This sheet was made before the app recorded the model.">Model not recorded${when ? ` · ${ctx.esc(when)}` : ""}</span>`;
  }
  return `<span class="model-tag" title="The AI model that wrote this study sheet">🤖 ${ctx.esc(sheet.model_id)}${
    sheet.provider_label ? ` <span class="model-tag-sub">· ${ctx.esc(sheet.provider_label)}</span>` : ""
  }${when ? ` <span class="model-tag-sub">· ${ctx.esc(when)}</span>` : ""}</span>`;
}

// ---- Two-stage, active study sheet (Phase 3 of the learning-science audit) ----
// Stage 1, the CORE CARD (until the word has been remembered on a later day):
//   the sense you met, your sentence plus one example, pronunciation, and ONE
//   key phrase (the fixed preposition, else the most useful collocation).
// Stage 2, the FULL SHEET: meanings stay visible; every other block is hidden
//   behind a question — think first, then show — and you can write your own
//   sentence, which the AI checks.

function sheetLine(main, sub, warn) {
  return `<div class="sheet-line"><div class="sheet-line-main">${main}</div>${sub ? `<div class="sheet-line-sub">${sub}</div>` : ""}${warn ? `<div class="mistake-warn">${warn}</div>` : ""}</div>`;
}

// A sentence of the app with the learning word in the place of X. The sentence is
// translated here, so that the word itself never is.
function withWord(text, word) {
  const T = window.I18N;
  const quoted = T && T.code === "de" ? `„${word}“` : `“${word}”`;
  return (T ? T.t(text) : text).replace("X", () => quoted);
}

function qaBlock(cls, title, question, answerHtml) {
  return `
    <div class="sheet-section ${cls} qa">
      <div class="sheet-section-title">${title}</div>
      <p class="qa-q" data-i18n-skip>${question}</p>
      <button class="secondary small qa-show" data-act="reveal">Show</button>
      <div class="qa-a">${answerHtml}</div>
    </div>`;
}

function renderEntry(entry, ctx, opts = {}) {
  // Older sheets may lack the newer fields — guard everything.
  const e = ctx.esc;
  const mainMeanings = entry.mainMeanings || [];
  const otherForms = entry.otherForms || [];
  const criticalNotes = entry.criticalNotes || [];
  const collocationRows = entry.collocations || [];
  const prepositionRows = entry.prepositions || [];
  const connections = entry.connections || [];
  const stage = opts.stage || null; // null = unknown word: show the full sheet
  const word = entry.word;
  const context = stage && stage.context ? stage.context : "";
  const source = stage && stage.source ? stage.source : "";

  // v26: German sheets carry grammar: article, plural, verb forms, case, IPA.
  const g = entry.grammar || null;
  const gLines = [];
  if (g) {
    const noun = [g.article && `${g.article} ${String(word).replace(/^(der|die|das)\s+/i, "")}`, g.plural, g.genitive].filter((x) => x && String(x).trim());
    if (g.article) gLines.push(sheetLine(`<span class="gr-lab">Noun</span>${noun.map(e).join(" · ")}`, "", ""));
    if (g.verbForms) gLines.push(sheetLine(`<span class="gr-lab">Verb</span>${e(g.verbForms)}`, g.separable ? e(g.separable) : "", ""));
    else if (g.separable) gLines.push(sheetLine(`<span class="gr-lab">Verb</span>${e(g.separable)}`, "", ""));
    if (g.cases) gLines.push(sheetLine(`<span class="gr-lab">Case</span>${e(g.cases)}`, "", ""));
  }
  const grammar = gLines.length ? gLines.join("") : "";
  const head = `
    <div class="sheet-word-row">
      <span class="sheet-word">${e(word)}</span>
      ${g && g.article && !/^(der|die|das)\s/i.test(word) ? `<span class="gr-article gr-${e(String(g.article).split("/")[0].toLowerCase())}">${e(g.article)}</span>` : ""}
      ${(entry.partsOfSpeech || []).map((p) => `<span class="pos-tag">${e(p)}</span>`).join("")}
      ${entry.register ? `<span class="register-tag reg-${e(entry.register)}" title="${e(entry.registerNote || "")}">${{ academic: "Academic", neutral: "Neutral", informal: "Informal" }[entry.register] || e(entry.register)}</span>` : ""}
      ${window.Pron.button(word, { ipa: g && g.ipa })}
    </div>
    ${entry.register && entry.registerNote ? `<p class="register-note">${e(entry.registerNote)}</p>` : ""}`;
  const yours = context
    ? `<div class="sheet-section sec-yours"><div class="sheet-section-title">Your sentence</div>${sheetLine(`“${e(context)}”`, source ? e(source) : "")}</div>`
    : "";

  // ---- core card
  const m0 = mainMeanings[0];
  // Your sentence plus ONE more example (a different one from the sheet).
  const oneExample = [...mainMeanings.map((m) => m.example), ...collocationRows.map((c) => c.example)].find(
    (x) => x && String(x).trim() && String(x).trim() !== context.trim()
  );
  const coreMeaning = m0
    ? `<div class="sheet-section sec-meaning"><div class="sheet-section-title">${context ? "The sense you met" : "Meaning"}</div>${sheetLine(
        `${m0.partOfSpeech ? `<span class="pos-tag">${e(m0.partOfSpeech)}</span>` : ""}${e(m0.meaning)}`,
        oneExample ? `“${e(oneExample)}”` : ""
      )}</div>`
    : "";
  const p0 = prepositionRows[0];
  const c0 = collocationRows[0];
  const keyPhrase = p0
    ? `<div class="sheet-section sec-prep"><div class="sheet-section-title">Key preposition</div>${sheetLine(e(p0.correctForm), p0.example ? `“${e(p0.example)}”` : "", e(p0.commonMistake))}</div>`
    : c0
    ? `<div class="sheet-section sec-colloc"><div class="sheet-section-title">Key phrase</div>${sheetLine(e(c0.phrase), c0.meaning && c0.meaning.trim() ? `= ${e(c0.meaning)}` : c0.example ? `“${e(c0.example)}”` : "")}</div>`
    : "";
  const due = stage && stage.nextReview ? new Date(stage.nextReview) : null;
  const dueText = due ? (due.getTime() <= Date.now() ? "Your next review is due now." : `Next review: ${due.toLocaleDateString(undefined, { month: "short", day: "numeric" })}.`) : "";
  const core = `
    <div class="entry-core">
      ${head}
      <p class="core-note">Core card. The full sheet opens after you remember this word on a later day. ${e(dueText)}</p>
      <div class="sheet-sections">${coreMeaning}${yours}${grammar ? `<div class="sheet-section sec-grammar"><div class="sheet-section-title">Grammar</div>${grammar}</div>` : ""}${keyPhrase}</div>
      <button class="link-btn inline" data-act="unlock">Show the full sheet anyway</button>
    </div>`;

  // ---- full sheet
  const meanings = mainMeanings
    .map((m) => sheetLine(`${m.partOfSpeech ? `<span class="pos-tag">${e(m.partOfSpeech)}</span>` : ""}${e(m.meaning)}`, `“${e(m.example)}”`))
    .join("");
  const forms = otherForms.map((f) => sheetLine(e(f.form), e(f.note))).join("");
  const notes = criticalNotes.map((n) => `<div class="critical-note">${e(n)}</div>`).join("");
  const collocations = collocationRows
    .map((c) =>
      sheetLine(
        e(c.phrase) + (c.meaning && c.meaning.trim() ? `<div class="colloc-meaning">= ${e(c.meaning)}</div>` : ""),
        `“${e(c.example)}”`,
        c.avoid && c.avoid.trim() ? e(c.avoid) : ""
      )
    )
    .join("");
  const prepositions = prepositionRows.map((p) => sheetLine(e(p.correctForm), `“${e(p.example)}”`, e(p.commonMistake))).join("");
  const links = connections.map((c) => `<div class="sheet-line"><div class="sheet-line-sub">${e(c)}</div></div>`).join("");
  const q = (t) => withWord(t, e(word));
  const full = `
    <div class="entry-full">
      ${head}
      ${entry.memoryHook ? `<div class="memory-hook">${e(entry.memoryHook)}</div>` : ""}
      <div class="sheet-sections">
        <div class="sheet-section sec-meaning"><div class="sheet-section-title">Main meaning${mainMeanings.length > 1 ? "s" : ""}</div>${meanings}</div>
        ${yours}
        ${grammar ? qaBlock("sec-grammar", "Grammar", q(g && g.article ? "What is the article and plural of X?" : g && (g.verbForms || g.separable) ? "What are the past forms of X, and which case does it take?" : "Which grammar goes with X?"), grammar) : ""}
        ${prepositions ? qaBlock("sec-prep", "Prepositions to watch for", q("Which preposition follows X? Say it with an example."), prepositions) : ""}
        ${collocations ? qaBlock("sec-colloc", "Collocations", q("Which words often go with X?"), collocations) : ""}
        ${forms ? qaBlock("sec-family", "Word family", q("What other forms of X can you name (noun, verb, adjective…)?"), forms) : ""}
        ${notes ? qaBlock("sec-notes", "Critical notes", q("What is tricky about X?"), notes) : ""}
        ${links ? qaBlock("sec-links", "Connections to words you know", q("Which words you know is X close to, and how is it different?"), links) : ""}
      </div>
      ${
        opts.allowSentence && stage && stage.wordId
          ? `<div class="own-sentence" data-word-id="${stage.wordId}" data-word="${e(word)}">
               <label data-i18n-skip>${withWord("Your own sentence with X", e(word))}</label>
               <textarea rows="2" class="own-text" placeholder="Write one natural sentence about anything you like"></textarea>
               <div class="btn-row"><button class="secondary small" data-act="check-sentence">Check my sentence</button></div>
               <div class="own-result"></div>
             </div>`
          : ""
      }
    </div>`;

  const locked = stage && !stage.unlocked;
  return `<div class="sheet-entry ${locked ? "is-core" : "is-full"}" data-word="${e(String(word).toLowerCase())}">${locked ? core + full : full}</div>`;
}

// Click handling for revealed blocks, "show the full sheet anyway" and the
// own-sentence check. Used by the Study sheets tab and the pop-out window.
window.SheetActive = {
  bind(container, ctx) {
    if (container.dataset.sheetBound) return;
    container.dataset.sheetBound = "1";
    container.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-act]");
      if (!b || !container.contains(b)) return;
      const act = b.dataset.act;
      if (act === "reveal") {
        const qa = b.closest(".qa");
        qa.classList.add("open");
      } else if (act === "unlock") {
        const entry = b.closest(".sheet-entry");
        entry.classList.remove("is-core");
        entry.classList.add("is-full", "unlocked-early");
      } else if (act === "check-sentence") {
        const box = b.closest(".own-sentence");
        const text = box.querySelector(".own-text").value.trim();
        const out = box.querySelector(".own-result");
        if (!text) {
          out.innerHTML = `<p class="text-muted">Write a sentence first.</p>`;
          return;
        }
        b.disabled = true;
        out.innerHTML = (window.Mascot && window.Mascot.wait ? window.Mascot.wait("Checking your sentence… this can take up to a minute.", 44) : `<p class="text-muted"><span class="spinner"></span> ${"Checking your sentence…"}</p>`);
        const r = await window.api.sheetCheckSentence({ wordId: Number(box.dataset.wordId), sentence: text });
        b.disabled = false;
        if (r.error) {
          out.innerHTML = `<div class="banner error">${ctx.esc(r.error)}</div>`;
          return;
        }
        const label = r.verdict === "correct" ? "Natural and correct" : r.verdict === "partial" ? "Nearly — see the fixes" : "Not quite";
        out.innerHTML = `
          <div class="today-feedback fb-${r.verdict === "correct" ? "good" : r.verdict === "partial" ? "warn" : "bad"}" style="margin-top:10px;">
            <div class="fb-verdict">${label}</div>
            ${r.focusLine ? `<p class="sfb-focusline">${ctx.esc(r.focusLine)}</p>` : ""}
            ${
              window.SentenceFeedback
                ? window.SentenceFeedback.html({ ...r, original: text, corrected: r.corrected && r.corrected !== text ? r.corrected : "" }, box.dataset.word || "this word")
                : `${r.explanation ? `<p class="fb-expl">${ctx.esc(r.explanation).replace(/\n/g, "<br>")}</p>` : ""}${r.corrected && r.corrected !== text ? `<p class="fb-expl"><strong>Corrected:</strong> ${ctx.esc(r.corrected)}</p>` : ""}`
            }
          </div>`;
      }
    });
  },
};
