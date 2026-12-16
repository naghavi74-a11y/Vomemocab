window.Views = window.Views || {};

// Inbox: words (or whole sentences) captured from other apps via the global
// hotkey, waiting to be turned into a learning session or deleted.
// Phase 3: the sentence where a word was met travels with it — it becomes the
// word's first example and decides which sense the study sheet teaches.
window.Views.inbox = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view";
    root.appendChild(container);

    const cap = await window.api.captureGet();
    const hotkey = cap.hotkey.replace("CommandOrControl", "Ctrl");
    const WEB = !!window.api.isWeb; // v31: the phone app adds words with Paste
    let flash = null; // { kind, text } shown after the list is drawn again
    const openEditors = new Set(); // rows whose sentence editor is open
    let valueStatus = null; // last status of the value-tag rating
    let untagged = 0;

    function valueNoteHtml() {
      const st = valueStatus;
      if (!untagged || !st) return "";
      if (st.running) return `<span class="value-dot"></span>Rating ${untagged === 1 ? "1 word" : `${untagged} words`} for value tags…`;
      if (!st.error) return "";
      const when = st.retryAt
        ? ` The app tries again by itself at ${new Date(st.retryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (or when you reopen the Inbox).`
        : "";
      const why = String(st.error).replace(/\s*—\s*try again in a minute\.?/i, ".");
      return `Value tags are waiting for the AI. ${ctx.esc(why)}${when}`;
    }
    function showValueNote() {
      const el = container.querySelector("#value-note");
      if (!el) return;
      const html = valueNoteHtml();
      el.innerHTML = html;
      el.style.display = html ? "" : "none";
    }

    function tokens(sentence) {
      return String(sentence).split(/(\s+)/);
    }

    function rowHtml(w) {
      if (w.needs_pick) {
        const parts = tokens(w.context)
          .map((t, i) => (/^\s+$/.test(t) ? t : `<button class="tok" data-i="${i}">${ctx.esc(t)}</button>`))
          .join("");
        return `
          <div class="inbox-row inbox-pick" data-id="${w.id}">
            <input type="checkbox" class="row-check" value="${w.id}" />
            <div class="inbox-main">
              <div class="inbox-hint">Click the word to learn (click neighbours to make a phrase of up to 5 words)</div>
              <p class="inbox-sentence">${parts}</p>
              <div class="btn-row inbox-pick-actions" style="display:none;">
                <span class="text-muted">Learn: <strong class="pick-preview"></strong></span>
                <button class="primary small" data-act="save-pick">Use this word</button>
                <button class="secondary small" data-act="clear-pick">Clear</button>
              </div>
              <div class="inbox-err"></div>
            </div>
            <span class="text-muted inbox-date">${ctx.formatDate(w.created_at)}</span>
          </div>`;
      }
      const editing = openEditors.has(w.id);
      return `
        <div class="inbox-row" data-id="${w.id}">
          <input type="checkbox" class="row-check" value="${w.id}" />
          <div class="inbox-main">
            <div class="inbox-word-line">
              <span class="inbox-word">${ctx.esc(w.word)}</span>
              ${
                w.value
                  ? `<span class="value-tag v-${w.value}" title="How valuable to learn: frequency, academic use, ${window.LANG.exam} topics">${w.value} value</span>`
                  : ""
              }
              ${window.Pron.button(w.word, { small: true })}
              ${/^Back from/.test(w.source || "") ? `<span class="inbox-back">${ctx.esc(w.source)}</span>` : ""}
            </div>
            ${
              w.context && !editing
                ? `<p class="inbox-sentence">“${ctx.esc(w.context)}”${w.source_note ? ` <span class="text-muted">— ${ctx.esc(w.source_note)}</span>` : ""}
                     <button class="link-btn inline" data-act="edit">Edit</button></p>`
                : ""
            }
            ${
              editing
                ? `<div class="inbox-editor">
                     <textarea class="ed-context" rows="2" placeholder="Paste the sentence where you met “${ctx.esc(w.word)}”">${ctx.esc(w.context || "")}</textarea>
                     <input type="text" class="ed-source" placeholder="Where was it? (optional, e.g. ${window.LANG.code === "en" ? "Cambridge IELTS 17" : "Goethe Übungstest B2"}, Reading test 2)" value="${ctx.esc(w.source_note || "")}" />
                     <div class="btn-row"><button class="primary small" data-act="save">Save</button><button class="secondary small" data-act="cancel">Cancel</button></div>
                     <div class="inbox-err"></div>
                   </div>`
                : !w.context
                ? `<button class="link-btn inline" data-act="edit">+ Add the sentence where you met it</button>`
                : ""
            }
          </div>
          <span class="text-muted inbox-date">${ctx.formatDate(w.created_at)}</span>
        </div>`;
    }

    async function render() {
      const words = await window.api.inboxList();
      container.innerHTML = `
        <h1>Inbox <span class="text-muted" style="font-size:16px;">(${words.length})</span></h1>
        ${
          WEB
            ? `<div class="card paste-card">
                <p>Copy a word or a sentence in any app, then tap <strong>Paste</strong>. A sentence keeps the context: tap the word to learn in it.</p>
                <button class="primary" id="btn-clip">Paste</button>
              </div>
              <div id="clip-msg">${flash && Date.now() < flash.until ? `<div class="banner ${flash.kind}">${ctx.esc(flash.text)}</div>` : ""}</div>`
            : `<div class="banner info" style="margin-bottom:16px;">
          <span>Select a word in any app (browser, PDF, Word…) and press <strong>${ctx.esc(hotkey)}</strong> to send it here.
          Select a <strong>whole sentence</strong> instead to keep the context, then click the word to learn.
          ${cap.enabled ? "" : "<strong>Capture is currently OFF</strong> — turn it on in Settings."}</span>
        </div>`
        }

        <div class="card">
          <div class="card-title-row"><h2>Paste a sentence</h2></div>
          <textarea id="paste-sentence" rows="2" placeholder="Paste a sentence with a word you want to learn"></textarea>
          <input type="text" id="paste-source" style="margin-top:8px;" placeholder="Where was it? (optional)" />
          <div class="btn-row" style="margin-top:8px;"><button class="secondary" id="btn-paste">Add to inbox</button></div>
        </div>

        <div class="card">
          <div class="card-title-row">
            <h2>Captured words</h2>
            <div class="btn-row">
              <button class="secondary" id="btn-select-all">Select all</button>
              <button class="danger" id="btn-del" disabled>Delete selected</button>
            </div>
          </div>
          <p id="value-note" class="value-note" style="display:none;"></p>

          ${
            words.length
              ? `<div id="inbox-list" class="inbox-list">${words.map(rowHtml).join("")}</div>
                <div class="field" style="margin-top:18px;">
                  <label for="inbox-session-name">Session name (optional)</label>
                  <input type="text" id="inbox-session-name" placeholder="e.g. Words from the news article" />
                </div>
                <div class="btn-row">
                  <button class="primary" id="btn-make-session" disabled>Create learning session from selected</button>
                </div>
                <div id="inbox-msg" style="margin-top:10px;"></div>`
              : WEB
              ? `<div class="empty-state">No words yet. Copy a word or a sentence in any app and tap <strong>Paste</strong>.</div>`
              : `<div class="empty-state">
                  No captured words yet. While reading anything, select a word (or a whole sentence) and press
                  <strong>${ctx.esc(hotkey)}</strong> — it will appear here.
                </div>`
          }
        </div>
      `;

      window.Pron.bind(container);
      // Words without a value tag yet are rated in the background; the list
      // refreshes by itself when they are done.
      untagged = words.filter((w) => !w.needs_pick && !w.value).length;
      showValueNote();
      if (untagged)
        window.api
          .inboxFillValue()
          .then((st) => {
            valueStatus = st;
            showValueNote();
          })
          .catch(() => {});

      const clip = container.querySelector("#btn-clip");
      if (clip) {
        clip.addEventListener("click", async () => {
          const box = container.querySelector("#clip-msg");
          const say = (kind, text) => (box.innerHTML = `<div class="banner ${kind}">${ctx.esc(text)}</div>`);
          let text = null;
          try {
            text = await navigator.clipboard.readText();
          } catch (e) {
            text = null;
          }
          if (text == null) {
            say("error", "The app could not read what you copied. Paste it into the box below instead.");
            const ta = container.querySelector("#paste-sentence");
            if (ta) ta.focus();
            return;
          }
          if (!text.trim()) return say("info", "Nothing is copied yet. Copy a word or a sentence first.");
          const r = await window.api.inboxAddText({ text, source: "pasted" });
          if (r.result === "invalid") return say("error", "That is too long for the Inbox. Copy a word, a short phrase or one sentence.");
          if (r.result === "duplicate") return say("info", r.kind === "word" ? `"${r.text}" is already in your Inbox.` : "That sentence is already in your Inbox.");
          flash =
            r.kind === "word"
              ? { kind: "success", text: `"${r.text}" added.`, until: Date.now() + 6000 }
              : { kind: "success", text: "Sentence added. Tap the word you want to learn in it.", until: Date.now() + 6000 };
          render();
        });
      }

      container.querySelector("#btn-paste").addEventListener("click", async () => {
        const sentence = container.querySelector("#paste-sentence").value.trim();
        if (!sentence) return;
        await window.api.inboxAddSentence({ sentence, source: container.querySelector("#paste-source").value.trim() });
        render();
      });

      if (!words.length) return;

      const list = container.querySelector("#inbox-list");
      const delBtn = container.querySelector("#btn-del");
      const makeBtn = container.querySelector("#btn-make-session");
      const msg = container.querySelector("#inbox-msg");

      function refreshButtons() {
        const n = list.querySelectorAll(".row-check:checked").length;
        delBtn.disabled = n === 0;
        makeBtn.disabled = n === 0;
        delBtn.textContent = n ? `Delete selected (${n})` : "Delete selected";
        makeBtn.textContent = n ? `Create learning session from selected (${n})` : "Create learning session from selected";
      }
      list.querySelectorAll(".row-check").forEach((c) => c.addEventListener("change", refreshButtons));

      // Sentence rows: pick the word (or a short phrase) to learn.
      list.querySelectorAll(".inbox-pick").forEach((row) => {
        const picked = new Set();
        const toks = Array.from(row.querySelectorAll(".tok"));
        const actions = row.querySelector(".inbox-pick-actions");
        const preview = row.querySelector(".pick-preview");
        const word = () =>
          toks
            .filter((t) => picked.has(Number(t.dataset.i)))
            .map((t) => t.textContent.replace(/^[^A-Za-zÀ-ɏ'-]+|[^A-Za-zÀ-ɏ'-]+$/g, ""))
            .join(" ")
            .trim();
        const paint = () => {
          toks.forEach((t) => t.classList.toggle("on", picked.has(Number(t.dataset.i))));
          actions.style.display = picked.size ? "flex" : "none";
          preview.textContent = word();
        };
        toks.forEach((t) =>
          t.addEventListener("click", () => {
            const i = Number(t.dataset.i);
            if (picked.has(i)) picked.delete(i);
            else {
              // Keep the phrase contiguous (tokens are 2 apart: word, space, word).
              const idx = Array.from(picked);
              const ok = !idx.length || idx.some((j) => Math.abs(j - i) === 2);
              if (!ok) picked.clear();
              if (picked.size >= 5) return;
              picked.add(i);
            }
            paint();
          })
        );
        row.querySelector('[data-act="clear-pick"]').addEventListener("click", () => {
          picked.clear();
          paint();
        });
        row.querySelector('[data-act="save-pick"]').addEventListener("click", async () => {
          const w = word();
          if (!w) return;
          const r = await window.api.inboxUpdate({ id: Number(row.dataset.id), word: w });
          if (r.error) row.querySelector(".inbox-err").innerHTML = `<div class="banner error" style="margin-top:6px;">${ctx.esc(r.error)}</div>`;
          else render();
        });
      });

      // Word rows: add or edit the sentence and its source.
      list.querySelectorAll(".inbox-row:not(.inbox-pick)").forEach((row) => {
        const id = Number(row.dataset.id);
        row.querySelectorAll('[data-act="edit"]').forEach((b) =>
          b.addEventListener("click", () => {
            openEditors.add(id);
            render();
          })
        );
        const cancel = row.querySelector('[data-act="cancel"]');
        if (cancel)
          cancel.addEventListener("click", () => {
            openEditors.delete(id);
            render();
          });
        const save = row.querySelector('[data-act="save"]');
        if (save)
          save.addEventListener("click", async () => {
            const context = row.querySelector(".ed-context").value;
            const sourceNote = row.querySelector(".ed-source").value;
            const r = await window.api.inboxUpdate({ id, context, sourceNote });
            if (r.error) row.querySelector(".inbox-err").innerHTML = `<div class="banner error" style="margin-top:6px;">${ctx.esc(r.error)}</div>`;
            else {
              openEditors.delete(id);
              render();
            }
          });
      });

      container.querySelector("#btn-select-all").addEventListener("click", () => {
        const boxes = list.querySelectorAll(".row-check");
        const allChecked = Array.from(boxes).every((b) => b.checked);
        boxes.forEach((b) => (b.checked = !allChecked));
        refreshButtons();
      });

      delBtn.addEventListener("click", async () => {
        const ids = selectedIds(list);
        if (!ids.length) return;
        if (!(await window.AppDialog.confirm(`Delete ${ids.length} captured item(s) from the inbox?`, { ok: "Delete", danger: true }))) return;
        await window.api.inboxDelete(ids);
        if (window.Sfx) window.Sfx.play("delete");
        render();
      });

      makeBtn.addEventListener("click", async () => {
        const ids = selectedIds(list);
        if (!ids.length) return;
        const sessionName = container.querySelector("#inbox-session-name").value;
        makeBtn.disabled = true;
        makeBtn.innerHTML = `<span class="spinner"></span> Creating…`;
        const res = await window.api.inboxToSession({ ids, sessionName });
        if (res.busy) {
          msg.innerHTML = `<div class="banner error">Another process is still running (${ctx.esc(res.busy && res.job ? res.job.label : "")}). Try again shortly.</div>`;
          refreshButtons();
          return;
        }
        if (res.error) {
          if (window.Sfx) window.Sfx.play("error");
          msg.innerHTML = `<div class="banner error">${ctx.esc(res.error)}</div>`;
          refreshButtons();
          return;
        }
        if (window.Sfx) window.Sfx.play("item");
        render();
      });

      refreshButtons();
    }

    function selectedIds(list) {
      return Array.from(list.querySelectorAll(".row-check:checked")).map((c) => Number(c.value));
    }

    // Live-refresh when something is captured while this tab is open (but not
    // while a sentence editor is open, so typing is never lost).
    const off = window.api.onInboxChanged(() => {
      if (!openEditors.size) render();
    });
    const offStatus = window.api.onInboxValueStatus((st) => {
      valueStatus = st;
      showValueNote();
    });
    await render();
    return () => {
      off();
      offStatus();
    };
  },
};
