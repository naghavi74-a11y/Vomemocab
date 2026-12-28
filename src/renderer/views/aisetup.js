window.Views = window.Views || {};

// "AI setup" tab: shows and lets the user edit the exact system prompts used
// for each kind of AI request, shows the learner's profile as the AI receives it
// (read-only, always current), and lets the user add standing notes
// that are always sent to the model.
window.Views.aisetup = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view";
    root.appendChild(container);

    container.innerHTML = `
      <h1>AI setup</h1>
      <p class="text-muted" style="margin-bottom:18px;">
        This is exactly what the app asks the AI, and exactly what it tells the AI about you.
        Edit the instructions to change how sheets, exams, grading, and chat behave.
      </p>

      <div class="card">
        <div class="card-title-row"><h2>Request instructions (prompts)</h2></div>
        <p class="text-muted" style="margin-bottom:14px;">
          Each of these is the "system" instruction sent with that kind of request. Editing here
          changes future requests only. Use “Reset” to return to the built-in default.
        </p>
        <div id="prompts-list"></div>
      </div>

      <div class="card">
        <div class="card-title-row"><h2>Standing notes to the AI</h2></div>
        <p class="text-muted" style="margin-bottom:10px;">
          Free text that is sent with <em>every</em> request, on top of your history — e.g.
          ${window.LANG.code === "en" ? "“I'm aiming for IELTS band 7”, or “prefer British spelling”" : "“I'm aiming for Goethe-Zertifikat B2”, or “I live in Bavaria”"}, or “explain grammar simply”.
        </p>
        <textarea id="notes-input" rows="3" placeholder="${window.LANG.code === "en" ? "e.g. I'm preparing for IELTS Academic, target band 7. Focus on academic collocations." : "e.g. I'm preparing for the Goethe-Zertifikat B2 and work in Germany. Focus on everyday office German."}"></textarea>
        <div class="btn-row" style="margin-top:10px;">
          <button class="primary" id="btn-save-notes">Save notes</button>
          <span id="notes-msg" class="text-muted"></span>
        </div>
      </div>

      <div class="card">
        <div class="card-title-row">
          <h2>Your learning profile (what the AI sees)</h2>
          <select id="preview-scope" style="width:auto;"></select>
        </div>
        <p class="text-muted" style="margin-bottom:10px;">
          Worked out from every answer you give. Each request gets the part it needs: study sheets,
          exams, practice sentences, weekly tasks and explanations. Marking never gets it.
        </p>
        <pre id="preview-box" class="preview-box">Loading…</pre>
      </div>
    `;

    // ---- prompts
    const promptsList = container.querySelector("#prompts-list");
    async function loadPrompts() {
      const items = await window.api.describePrompts();
      promptsList.innerHTML = items
        .map(
          (p) => `
        <div class="prompt-item" data-key="${p.key}">
          <div class="prompt-head">
            <strong>${ctx.esc(p.label)}</strong>
            <span class="pill ${p.isCustom ? "learning" : "mastered"}">${p.isCustom ? "customised" : "default"}</span>
          </div>
          <textarea class="prompt-text" rows="5">${ctx.esc(p.value)}</textarea>
          <div class="btn-row" style="margin-top:8px;">
            <button class="primary btn-save-prompt">Save</button>
            <button class="secondary btn-reset-prompt">Reset to default</button>
            <span class="prompt-msg text-muted"></span>
          </div>
        </div>`
        )
        .join("");

      promptsList.querySelectorAll(".prompt-item").forEach((item) => {
        const key = item.dataset.key;
        const ta = item.querySelector(".prompt-text");
        const msg = item.querySelector(".prompt-msg");
        item.querySelector(".btn-save-prompt").addEventListener("click", async () => {
          await window.api.setPrompt({ key, text: ta.value });
          msg.textContent = "Saved.";
          setTimeout(() => (msg.textContent = ""), 1500);
          loadPrompts();
        });
        item.querySelector(".btn-reset-prompt").addEventListener("click", async () => {
          const res = await window.api.resetPrompt(key);
          if (res.ok) ta.value = res.value;
          msg.textContent = "Reset to default.";
          setTimeout(() => (msg.textContent = ""), 1500);
          loadPrompts();
        });
      });
    }

    // ---- standing notes
    const notesInput = container.querySelector("#notes-input");
    notesInput.value = await window.api.getNotes();
    container.querySelector("#btn-save-notes").addEventListener("click", async () => {
      await window.api.setNotes(notesInput.value);
      const msg = container.querySelector("#notes-msg");
      msg.textContent = "Saved — this will be sent with every request.";
      setTimeout(() => (msg.textContent = ""), 2000);
      loadPreview();
    });

    // ---- history preview
    const scopeSel = container.querySelector("#preview-scope");
    const previewBox = container.querySelector("#preview-box");
    const sessions = await window.api.listSessions();
    scopeSel.innerHTML =
      `<option value="all">All words</option>` +
      sessions.map((s) => `<option value="${s.id}">${ctx.esc(s.name)}</option>`).join("");
    async function loadPreview() {
      previewBox.textContent = "Loading…";
      const text = await window.api.profilePreview(scopeSel.value);
      previewBox.textContent = text;
    }
    scopeSel.addEventListener("change", loadPreview);

    await loadPrompts();
    await loadPreview();
  },
};
