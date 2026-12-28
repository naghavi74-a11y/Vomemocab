window.Views = window.Views || {};

// Inbox: words (or whole sentences) captured from other apps, waiting to be
// learned. The sentence where a word was met travels with it — it becomes the
// word's first example and decides which sense the study sheet teaches.
// v47: ticked words gather in a box ("New session") that is always in view:
// beside the list in a wide window, above the tabs on a phone. The word taken
// from a sentence can be changed at any time.
const inboxPlace = { box: new Set(), edit: null }; // kept while the reader looks at other pages

const INBOX_ICON = (d) => `<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><path d="${d}"/></svg>`;
const EDIT_ICON = INBOX_ICON("M11 1h2v1h-2zM10 2h1v1h-1zM13 2h1v1h-1zM9 3h1v1H9zM14 3h1v2h-1zM8 4h1v1H8zM7 5h1v1H7zM13 5h1v1h-1zM6 6h1v1H6zM12 6h1v1h-1zM5 7h1v1H5zM11 7h1v1h-1zM4 8h1v1H4zM10 8h1v1h-1zM3 9h1v1H3zM9 9h1v1H9zM2 10h1v2H2zM8 10h1v1H8zM7 11h1v1H7zM1 12h1v3H1zM5 12h2v1H5zM2 14h3v1H2zM4 13h1v1H4zM11 4h1v1h-1zM12 5h1v1h-1zM10 3h1v1h-1z");
const BIN_ICON = INBOX_ICON("M6 1h4v1H6zM5 2h1v1H5zM10 2h1v1h-1zM2 3h12v2H2zM3 5h1v9H3zM12 5h1v9h-1zM4 14h8v1H4zM6 6h1v6H6zM9 6h1v6H9z");
const CLOSE_ICON = `<svg width="10" height="10" viewBox="0 0 7 7" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor"><path d="M0 0h2v1h1v1h1V1h1V0h2v2H6v1H5v1h1v1h1v2H5V6H4V5H3v1H2v1H0V5h1V4h1V3H1V2H0z"/></svg>`;

const inboxTokens = (sentence) => String(sentence).split(/(\s+)/);
const bareToken = (t) => String(t).replace(/^[^A-Za-zÀ-ɏ'-]+|[^A-Za-zÀ-ɏ'-]+$/g, "");

/** The places of the picked word in its sentence (up to 5 words next to each other). */
function findPicked(sentence, word) {
  const parts = inboxTokens(sentence);
  const want = String(word || "").toLowerCase().trim();
  if (!want) return [];
  for (let n = 5; n >= 1; n--)
    for (let i = 0; i < parts.length; i += 1) {
      const at = [];
      for (let j = i; j < parts.length && at.length < n; j += 1) if (!/^\s*$/.test(parts[j])) at.push(j);
      if (at.length === n && !/^\s*$/.test(parts[i]) && at.map((k) => bareToken(parts[k])).join(" ").toLowerCase() === want) return at;
    }
  return [];
}

window.Views.inbox = {
  async mount(root, ctx) {
    const { esc } = ctx;
    const container = document.createElement("div");
    container.className = "view in-view";
    root.appendChild(container);
    const $ = (sel) => container.querySelector(sel);

    const cap = await window.api.captureGet();
    const hotkey = cap.hotkey.replace("CommandOrControl", "Ctrl");
    const WEB = !!window.api.isWeb; // v31: the phone app adds words with Paste
    const box = inboxPlace.box;
    let words = [];
    let editing = null; // the row whose editor is open
    const picks = new Map(); // words tapped in a sentence, not saved yet
    let valueStatus = null; // last status of the value-tag rating
    let untagged = 0;

    container.innerHTML = `
      <h1>Inbox <span class="text-muted in-count" id="in-count"></span></h1>
      <section class="card in-add">
        ${
          WEB
            ? ""
            : `<p class="in-how">Select a word or a whole sentence in any app and press <strong>${esc(hotkey)}</strong>. ${cap.enabled ? "" : "<strong>Capture is currently OFF</strong> — turn it on in Settings."}</p>`
        }
        <div class="in-add-line">
          <textarea id="paste-sentence" rows="1" aria-label="A word or a sentence" placeholder="Word or sentence" autocapitalize="off" spellcheck="false"></textarea>
          ${WEB ? `<button class="primary" id="btn-clip">Paste</button>` : ""}
          <button class="primary" id="btn-paste"${WEB ? " hidden" : ""}>Add</button>
        </div>
        <input type="text" id="paste-source" aria-label="Where was it? (optional)" placeholder="Where was it? (optional)" hidden />
        <div id="clip-msg" aria-live="polite"></div>
      </section>
      <div class="in-layout">
        <section class="card in-list-card">
          <div class="in-list-head">
            <h2>Captured words</h2>
            <div class="in-list-tools">
              <button class="link-btn inline" id="btn-select-all">Select all</button>
              <button class="link-btn inline wd-del" id="btn-del" hidden></button>
            </div>
          </div>
          <p id="value-note" class="value-note" hidden></p>
          <div id="inbox-list" class="inbox-list"></div>
        </section>
        <aside class="card in-box" id="in-box" aria-labelledby="in-box-title"></aside>
      </div>`;

    const listEl = $("#inbox-list");
    const boxEl = $("#in-box");
    const byId = (id) => words.find((w) => w.id === id);
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

    // ------------------------------------------------------------ value tags
    function showValueNote() {
      const st = valueStatus;
      let html = "";
      if (untagged && st) {
        if (st.running) html = `<span class="value-dot"></span>Rating ${untagged === 1 ? "1 word" : `${untagged} words`} for value tags…`;
        else if (st.error) {
          const when = st.retryAt
            ? ` <span>The app tries again by itself at ${new Date(st.retryAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (or when you reopen the Inbox).</span>`
            : "";
          html = `<span>Value tags are waiting for the AI.</span> <span>${esc(String(st.error).replace(/\s*—\s*try again in a minute\.?/i, "."))}</span>${when}`;
        }
      }
      const el = $("#value-note");
      el.innerHTML = html;
      el.hidden = !html;
    }

    // -------------------------------------------------------------- the list
    const tokensHtml = (sentence, on) =>
      inboxTokens(sentence)
        .map((t, i) => (/^\s*$/.test(t) ? t : `<button type="button" class="tok${on.includes(i) ? " on" : ""}" data-i="${i}" aria-pressed="${on.includes(i)}">${esc(t)}</button>`))
        .join("");
    const sentenceHtml = (w) => {
      const at = findPicked(w.context, w.word);
      return inboxTokens(w.context)
        .map((t, i) => (at.includes(i) ? `<b>${esc(t)}</b>` : esc(t)))
        .join("")
        .replace(/<\/b>(\s+)<b>/g, "$1");
    };
    const toolsHtml = (w, edit) =>
      `<div class="in-tools">${edit ? `<button type="button" class="in-icon" data-act="edit" aria-label="Change" title="Change">${EDIT_ICON}</button>` : ""}<button type="button" class="in-icon" data-act="delete" aria-label="Delete" title="Delete">${BIN_ICON}</button></div>`;

    function rowHtml(w) {
      if (editing === w.id) return editorHtml(w);
      if (w.needs_pick) {
        const on = picks.get(w.id) || [];
        return `
          <div class="inbox-row inbox-pick" data-id="${w.id}">
            <div class="inbox-main">
              <div class="inbox-hint">${WEB ? "Tap" : "Click"} the word to learn</div>
              <p class="inbox-sentence">${tokensHtml(w.context, on)}</p>
              ${w.source_note ? `<p class="in-from">${esc(w.source_note)}</p>` : ""}
              <div class="inbox-pick-actions"${on.length ? "" : " hidden"}>
                <strong class="pick-preview">${esc(joinTokens(w.context, on))}</strong>
                <button type="button" class="primary small" data-act="save-pick">Use this word</button>
              </div>
              <div class="inbox-err"></div>
            </div>
            ${toolsHtml(w, false)}
          </div>`;
      }
      const inBox = box.has(w.id);
      return `
        <div class="inbox-row in-word${inBox ? " on" : ""}" data-id="${w.id}">
          <input type="checkbox" class="row-check" value="${w.id}" aria-label="${esc(w.word)}"${inBox ? " checked" : ""} />
          <div class="inbox-main">
            <div class="inbox-word-line">
              <span class="inbox-word">${esc(w.word)}</span>
              ${w.value ? `<span class="value-tag v-${w.value}" title="How valuable to learn: frequency, academic use, ${window.LANG.exam} topics">${w.value} value</span>` : ""}
              ${window.Pron.button(w.word, { small: true })}
              ${/^Back from/.test(w.source || "") ? `<span class="inbox-back">${esc(w.source)}</span>` : ""}
            </div>
            ${w.context ? `<p class="inbox-sentence">${sentenceHtml(w)}</p>` : ""}
            ${w.context && w.source_note ? `<p class="in-from">${esc(w.source_note)}</p>` : ""}
          </div>
          ${toolsHtml(w, true)}
        </div>`;
    }

    // Change a word: tap another word in its sentence, or type it.
    function editorHtml(w) {
      return `
        <div class="inbox-row inbox-editor" data-id="${w.id}">
          <div class="inbox-main">
            <label class="in-field"><span>Word to learn</span><input type="text" class="ed-word" value="${esc(w.word)}" autocapitalize="off" autocomplete="off" spellcheck="false" /></label>
            ${
              w.context
                ? `<div class="in-field ed-pick"><span>${WEB ? "Tap" : "Click"} another word in the sentence to learn it instead</span><p class="inbox-sentence">${tokensHtml(w.context, findPicked(w.context, w.word))}</p><button type="button" class="link-btn inline" data-act="ed-text">Change the sentence</button></div>`
                : ""
            }
            <label class="in-field ed-textbox"${w.context ? " hidden" : ""}><span>Sentence where you met it (optional)</span><textarea class="ed-context" rows="2">${esc(w.context || "")}</textarea></label>
            <label class="in-field"><span>Where was it? (optional)</span><input type="text" class="ed-source" value="${esc(w.source_note || "")}" /></label>
            <div class="btn-row"><button type="button" class="primary small" data-act="save">Save</button><button type="button" class="secondary small" data-act="cancel">Cancel</button></div>
            <div class="inbox-err"></div>
          </div>
        </div>`;
    }

    const joinTokens = (sentence, at) => {
      const parts = inboxTokens(sentence);
      return at
        .slice()
        .sort((a, b) => a - b)
        .map((i) => bareToken(parts[i]))
        .join(" ")
        .trim();
    };

    /** One tap in a sentence: a neighbour makes a phrase (up to 5 words), another word starts again. */
    function nextPick(at, i) {
      if (at.includes(i)) return at.filter((x) => x !== i).every((x, k, a) => !k || x - a[k - 1] === 2) ? at.filter((x) => x !== i) : [i];
      if (at.length && at.length < 5 && at.some((j) => Math.abs(j - i) === 2)) return at.concat(i).sort((a, b) => a - b);
      return [i];
    }

    const errorIn = (row, text) => (row.querySelector(".inbox-err").innerHTML = text ? `<div class="banner error">${esc(text)}</div>` : "");

    function bindTokens(row, sentence, get, set) {
      row.querySelectorAll(".tok").forEach((b) =>
        b.addEventListener("click", () => {
          const at = nextPick(get(), Number(b.dataset.i));
          row.querySelectorAll(".tok").forEach((t) => {
            const on = at.includes(Number(t.dataset.i));
            t.classList.toggle("on", on);
            t.setAttribute("aria-pressed", String(on));
          });
          set(at, joinTokens(sentence, at));
        })
      );
    }

    async function change(row, payload) {
      const r = await window.api.inboxUpdate(payload);
      if (r.error) return errorIn(row, r.error);
      picks.delete(payload.id);
      if (editing === payload.id) editing = null;
      await load();
    }

    function bindRow(row) {
      const id = Number(row.dataset.id);
      const w = byId(id);
      if (!w) return;
      window.Pron.bind(row);
      const act = (name, fn) => row.querySelectorAll(`[data-act="${name}"]`).forEach((b) => b.addEventListener("click", fn));
      act("delete", () => remove([id]));
      act("edit", () => openEditor(id));

      if (row.classList.contains("inbox-pick")) {
        bindTokens(row, w.context, () => picks.get(id) || [], (at, text) => {
          if (at.length) picks.set(id, at);
          else picks.delete(id);
          row.querySelector(".inbox-pick-actions").hidden = !text;
          row.querySelector(".pick-preview").textContent = text;
        });
        act("save-pick", () => {
          const word = joinTokens(w.context, picks.get(id) || []);
          if (word) change(row, { id, word });
        });
        return;
      }

      if (row.classList.contains("inbox-editor")) {
        const word = row.querySelector(".ed-word");
        let at = findPicked(w.context || "", w.word);
        bindTokens(row, w.context || "", () => at, (next, text) => {
          at = next;
          word.value = text;
        });
        act("ed-text", () => {
          row.querySelector(".ed-pick").hidden = true;
          const field = row.querySelector(".ed-textbox");
          field.hidden = false;
          field.querySelector("textarea").focus();
        });
        act("cancel", () => {
          editing = null;
          load();
        });
        const save = () => {
          if (!word.value.trim()) {
            errorIn(row, "Type the word you want to learn.");
            word.focus();
            return;
          }
          change(row, { id, word: word.value, context: row.querySelector(".ed-context").value, sourceNote: row.querySelector(".ed-source").value });
        };
        act("save", save);
        row.querySelectorAll("input").forEach((x) => x.addEventListener("keydown", (e) => e.key === "Enter" && save()));
        return;
      }

      const check = row.querySelector(".row-check");
      check.addEventListener("change", () => put(id, check.checked));
      row.addEventListener("click", (e) => {
        if (e.target.closest("button, input, a, .pron-btn") || String(window.getSelection())) return;
        check.checked = !check.checked;
        put(id, check.checked);
        if (window.Sfx) window.Sfx.play(check.checked ? "toggleOn" : "toggleOff");
      });
    }

    function openEditor(id) {
      editing = id;
      renderList();
      const row = listEl.querySelector(`.inbox-editor[data-id="${id}"]`);
      if (row) row.scrollIntoView({ block: "nearest" });
    }

    function renderList() {
      container.classList.toggle("in-editing", !!editing);
      listEl.innerHTML = words.length
        ? words.map(rowHtml).join("")
        : `<div class="empty-state">${WEB ? "No words yet. Copy a word or a sentence in any app and tap <strong>Paste</strong>." : `No words yet. Select a word or a sentence in any app and press <strong>${esc(hotkey)}</strong>.`}</div>`;
      listEl.querySelectorAll(".inbox-row").forEach(bindRow);
    }

    async function remove(ids) {
      const names = ids.map(byId).filter(Boolean);
      const one = names.length === 1 ? names[0].word || `${names[0].context.slice(0, 60)}${names[0].context.length > 60 ? "…" : ""}` : "";
      const ask = one ? `Delete "${one}" from the Inbox?` : `Delete ${names.length} words from the Inbox?`;
      if (!(await window.AppDialog.confirm(ask, { ok: "Delete", danger: true }))) return;
      await window.api.inboxDelete(ids);
      if (window.Sfx) window.Sfx.play("delete");
      ids.forEach((id) => {
        box.delete(id);
        picks.delete(id);
        if (editing === id) editing = null;
      });
      await load();
    }

    // --------------------------------------------------------------- the box
    boxEl.innerHTML = `
      <div class="in-box-head"><h2 id="in-box-title">New session</h2><span class="in-box-n" id="in-box-n"></span><button class="link-btn inline" id="in-box-clear">Empty the box</button></div>
      <p class="in-box-none">Tick the words you want to learn together. They gather here.</p>
      <div class="in-chips" id="in-chips"></div>
      <div class="in-box-make">
        <input type="text" id="inbox-session-name" aria-label="Session name (optional)" placeholder="Name (optional)" />
        <button class="primary" id="btn-make-session">Create session</button>
      </div>
      <div id="inbox-msg" aria-live="polite"></div>`;

    function put(id, on) {
      if (on) box.add(id);
      else box.delete(id);
      const row = listEl.querySelector(`.inbox-row[data-id="${id}"]`);
      if (row && row.querySelector(".row-check")) {
        row.classList.toggle("on", on);
        row.querySelector(".row-check").checked = on;
      }
      renderBox(on ? id : null);
    }

    function renderBox(fresh) {
      const inside = Array.from(box).map(byId).filter((w) => w && !w.needs_pick);
      const all = words.filter((w) => !w.needs_pick);
      container.classList.toggle("in-has-box", !!inside.length);
      boxEl.classList.toggle("empty", !inside.length);
      $("#in-box-n").textContent = inside.length ? plural(inside.length, "word") : "";
      const chips = $("#in-chips");
      chips.innerHTML = inside
        .map((w) => `<span class="in-chip" data-chip="${w.id}"><span class="inbox-word">${esc(w.word)}</span><button type="button" aria-label="Take out of the box: ${esc(w.word)}">${CLOSE_ICON}</button></span>`)
        .join("");
      chips.querySelectorAll(".in-chip button").forEach((b) => b.addEventListener("click", () => put(Number(b.parentElement.dataset.chip), false)));
      const last = fresh && chips.querySelector(`[data-chip="${fresh}"]`);
      if (last) {
        chips.scrollTop = chips.scrollHeight;
        if (window.Motion && !window.Motion.reduced()) last.animate([{ transform: "scale(0.7)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 180, easing: "ease-out" });
      }
      $("#btn-make-session").disabled = !inside.length;
      $("#inbox-msg").innerHTML = "";
      const allBtn = $("#btn-select-all");
      allBtn.hidden = !all.length || inside.length === all.length;
      const del = $("#btn-del");
      del.hidden = !inside.length;
      del.textContent = `Delete (${inside.length})`;
    }

    $("#in-box-clear").addEventListener("click", () => {
      box.clear();
      renderList();
      renderBox();
    });
    $("#btn-select-all").addEventListener("click", () => {
      words.filter((w) => !w.needs_pick).forEach((w) => box.add(w.id));
      renderList();
      renderBox();
    });
    $("#btn-del").addEventListener("click", () => remove(Array.from(box)));

    $("#btn-make-session").addEventListener("click", async () => {
      const ids = Array.from(box);
      if (!ids.length) return;
      const btn = $("#btn-make-session");
      const say = (text) => ($("#inbox-msg").innerHTML = `<div class="banner error">${esc(text)}</div>`);
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> Creating…`;
      const res = await window.api.inboxToSession({ ids, sessionName: $("#inbox-session-name").value });
      btn.disabled = false;
      btn.textContent = "Create session";
      if (res.busy) return say(`Another process is still running (${res.job ? res.job.label : ""}). Try again shortly.`);
      if (res.error) {
        if (window.Sfx) window.Sfx.play("error");
        return say(res.error);
      }
      if (window.Sfx) window.Sfx.play("item");
      box.clear();
      $("#inbox-session-name").value = "";
      await load();
      const known = res.skipped.length;
      const say2 = known ? ` ${window.t(known === 1 ? "1 word was already in your library." : `${known} words were already in your library.`)}` : "";
      window.Motion.toast(window.t(`Session "${res.session.name}" created with ${plural(res.added.length, "word")}.`) + say2, {
        action: window.t("Open"),
        ms: 7000,
        onAction: () => {
          Object.assign(wordsPlace, { sel: res.session.id, tab: "sessions" });
          ctx.app.navigate("words");
        },
      });
    });

    // -------------------------------------------------------------- add words
    const field = $("#paste-sentence");
    const source = $("#paste-source");
    const clip = $("#btn-clip");
    const say = (kind, text) => ($("#clip-msg").innerHTML = text ? `<div class="banner ${kind}">${esc(text)}</div>` : "");
    let sayTimer = null;

    function sizeField() {
      const text = field.value.trim();
      field.style.height = "auto";
      field.style.height = `${Math.min(field.scrollHeight + 4, 170)}px`;
      if (clip) {
        clip.hidden = !!text;
        $("#btn-paste").hidden = !text;
      }
      source.hidden = text.split(/\s+/).length < 5;
    }
    field.addEventListener("input", sizeField);

    async function add(text, note) {
      clearTimeout(sayTimer);
      const r = await window.api.inboxAddText({ text, source: "pasted", note });
      if (r.result === "invalid") return say("error", "That is too long for the Inbox. Add a word, a short phrase or one sentence."), false;
      if (r.result === "duplicate") return say("info", r.kind === "word" ? `"${r.text}" is already in your Inbox.` : "That sentence is already in your Inbox."), true;
      say("success", r.kind === "word" ? `"${r.text}" added.` : WEB ? "Sentence added. Tap the word you want to learn in it." : "Sentence added. Click the word you want to learn in it.");
      sayTimer = setTimeout(() => say(), 6000);
      await load();
      return true;
    }
    async function addTyped() {
      if (!field.value.trim()) return field.focus();
      if (!(await add(field.value, source.hidden ? "" : source.value.trim()))) return;
      field.value = "";
      source.value = "";
      sizeField();
    }
    $("#btn-paste").addEventListener("click", addTyped);
    [field, source].forEach((x) =>
      x.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        addTyped();
      })
    );
    if (clip)
      clip.addEventListener("click", async () => {
        let text = null;
        try {
          text = await navigator.clipboard.readText();
        } catch (e) {
          text = null;
        }
        if (text == null) {
          say("error", "The app could not read what you copied. Paste it into the field instead.");
          field.focus();
        } else if (!text.trim()) say("info", "Nothing is copied yet. Copy a word or a sentence first.");
        else add(text);
      });

    // ------------------------------------------------------------------ data
    async function load() {
      words = await window.api.inboxList();
      Array.from(box).forEach((id) => {
        const w = byId(id);
        if (!w || w.needs_pick) box.delete(id);
      });
      $("#in-count").textContent = `(${words.length})`;
      $(".in-list-head").hidden = !words.length;
      renderList();
      renderBox();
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
    }

    // Something was captured while this page is open. An open editor is never
    // drawn again: the list follows when it closes.
    const off = window.api.onInboxChanged(() => {
      if (!editing) load();
    });
    const offStatus = window.api.onInboxValueStatus((st) => {
      valueStatus = st;
      showValueNote();
    });
    await load();
    if (inboxPlace.edit) {
      const w = words.find((x) => x.word_lower === inboxPlace.edit);
      inboxPlace.edit = null;
      if (w) openEditor(w.id);
    }
    return () => {
      clearTimeout(sayTimer);
      off();
      offStatus();
    };
  },
};
