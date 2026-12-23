window.Views = window.Views || {};

// Activity log: a live, human-readable record of everything the app does and,
// crucially, every failure with its full technical detail — so the user can
// always see what ran, what's running, and exactly where/why something stopped.
window.Views.log = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view";
    root.appendChild(container);

    container.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 14px;">
        <h1>Activity log</h1>
        <div class="btn-row">
          <label class="checkbox-row" style="border:none;padding:0;">
            <input type="checkbox" id="log-autoscroll" checked style="width:auto;margin:0;" />
            <span class="text-muted">Auto-scroll</span>
          </label>
          <button class="secondary" id="btn-log-copy">Copy all</button>
          <button class="secondary" id="btn-log-clear">Clear</button>
        </div>
      </div>
      <p class="text-muted" style="margin-bottom:12px;">
        Everything the app does is recorded here. If a study sheet or exam fails, the reason —
        including the raw response from the AI model — appears here. Click any row to expand its details.
      </p>
      <div class="card" style="padding:0;">
        <div id="log-list" class="log-list"></div>
      </div>
    `;

    const listEl = container.querySelector("#log-list");
    const autoscrollEl = container.querySelector("#log-autoscroll");

    function rowHtml(e) {
      const time = new Date(e.ts).toLocaleTimeString();
      const detail = e.detail
        ? `<pre class="log-detail">${ctx.esc(e.detail)}</pre>`
        : "";
      return `
        <div class="log-row log-${e.level}" data-id="${e.id}">
          <div class="log-head">
            <span class="log-time">${ctx.esc(time)}</span>
            <span class="log-badge log-badge-${e.level}">${e.level.toUpperCase()}</span>
            <span class="log-source">${ctx.esc(e.source)}</span>
            <span class="log-msg">${ctx.esc(e.message)}</span>
            ${e.detail ? `<span class="log-expand">details ▾</span>` : ""}
          </div>
          ${detail}
        </div>`;
    }

    function append(e) {
      const wasAtBottom =
        listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40;
      listEl.insertAdjacentHTML("beforeend", rowHtml(e));
      if (autoscrollEl.checked && wasAtBottom) listEl.scrollTop = listEl.scrollHeight;
    }

    async function loadAll() {
      const all = await window.api.logAll();
      listEl.innerHTML = all.length
        ? all.map(rowHtml).join("")
        : `<div class="empty-state" style="padding:24px;">No activity yet.</div>`;
      listEl.scrollTop = listEl.scrollHeight;
    }

    // expand/collapse details
    listEl.addEventListener("click", (ev) => {
      const row = ev.target.closest(".log-row");
      if (row) row.classList.toggle("expanded");
    });

    container.querySelector("#btn-log-clear").addEventListener("click", async () => {
      await window.api.logClear();
      await loadAll();
    });

    container.querySelector("#btn-log-copy").addEventListener("click", async () => {
      const all = await window.api.logAll();
      const text = all
        .map(
          (e) =>
            `[${e.ts}] ${e.level.toUpperCase()} (${e.source}) ${e.message}` +
            (e.detail ? `\n    ${e.detail.replace(/\n/g, "\n    ")}` : "")
        )
        .join("\n");
      try {
        await navigator.clipboard.writeText(text);
        const btn = container.querySelector("#btn-log-copy");
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = "Copy all"), 1500);
      } catch (e) {
        /* clipboard may be blocked; ignore */
      }
    });

    const off = window.api.onLogEntry((e) => append(e));
    await loadAll();

    return () => off();
  },
};
