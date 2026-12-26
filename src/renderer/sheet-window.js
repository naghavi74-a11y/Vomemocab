// A study sheet in its own wide window: word index on the left, entries laid
// out in as many columns as the window width allows, text-size buttons, and the
// AI-model tag. It refreshes itself if the sheet is regenerated.

(function () {
  const esc = (s) =>
    s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const ctx = { esc };
  const root = document.getElementById("sw-root");
  const sessionId = Number(new URLSearchParams(location.search).get("session"));
  // v23: the thinking character shown while a sentence is checked is the
  // current AI's own mascot.
  if (window.loadLang) window.loadLang(); // v26: the learning language's voice(s)
  if (window.Mascot && window.api.aiConfig) {
    window.api
      .aiConfig()
      .then((c) => c && window.Mascot.setProvider(c.providerId, c.modelId))
      .catch(() => {});
    if (window.api.onAiBusy) window.api.onAiBusy((b) => b && b.busy && b.model && window.Mascot.show(b.model));
  }

  let zoom = 1;
  try {
    zoom = Number(localStorage.getItem("sheet_window_zoom")) || 1;
  } catch (e) {
    /* storage unavailable */
  }
  const applyZoom = () => {
    document.body.style.zoom = String(zoom);
    try {
      localStorage.setItem("sheet_window_zoom", String(zoom));
    } catch (e) {
      /* ignore */
    }
  };

  async function load() {
    const [sessions, sheet] = await Promise.all([window.api.listSessions(), window.api.sheetBySession(sessionId)]);
    const session = sessions.find((s) => s.id === sessionId) || { name: "Study sheet" };
    document.title = `${session.name} — Study sheet`;
    if (!sheet) {
      root.innerHTML = `<div class="empty-state" style="padding:60px;">No study sheet for this session yet.</div>`;
      return;
    }
    render(session, sheet);
  }

  function render(session, sheet) {
    const entries = sheet.entries || [];
    root.innerHTML = `
      <div class="sw-top">
        <div>
          <h1 class="sw-title">${esc(session.name)}</h1>
          <div>${modelTagHtml(sheet, ctx)} <span class="text-muted" style="margin-left:8px;">${entries.length} word${entries.length === 1 ? "" : "s"}</span></div>
        </div>
        <div class="sw-tools">
          <button class="secondary" id="sw-smaller" title="Smaller text">A−</button>
          <button class="secondary" id="sw-larger" title="Larger text">A+</button>
          <label class="checkbox-row reveal-toggle"><input type="checkbox" id="sw-reveal" style="width:auto;margin:0;" /> <span>Show all answers</span></label>
          <button class="secondary" id="sw-print" title="Print this sheet">Print</button>
        </div>
      </div>
      <div class="sw-body">
        <nav class="sw-index" aria-label="Words">
          ${entries.map((e, i) => `<a href="#" data-i="${i}">${esc(e.word)}</a>`).join("")}
        </nav>
        <div class="sw-entries">
          ${entries.map((e, i) => `<div class="sw-card" id="sw-entry-${i}">${renderEntry(e, ctx, { stage: (sheet.stages || {})[String(e.word || "").toLowerCase().trim()], allowSentence: true })}</div>`).join("")}
        </div>
      </div>`;

    root.querySelectorAll(".sw-index a").forEach((a) =>
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        const el = document.getElementById(`sw-entry-${a.dataset.i}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      })
    );
    root.querySelector("#sw-smaller").addEventListener("click", () => {
      zoom = Math.max(0.8, +(zoom - 0.1).toFixed(2));
      applyZoom();
    });
    root.querySelector("#sw-larger").addEventListener("click", () => {
      zoom = Math.min(1.8, +(zoom + 0.1).toFixed(2));
      applyZoom();
    });
    root.querySelector("#sw-print").addEventListener("click", () => window.print());
    root.querySelector("#sw-reveal").addEventListener("change", (ev) => root.classList.toggle("reveal-all", ev.target.checked));
    window.SheetActive.bind(root, ctx);
    window.Pron.bind(root);
  }

  applyZoom();
  window.api.onSheetReady((e) => {
    if (e && e.sessionId === sessionId) load();
  });
  load();
})();
