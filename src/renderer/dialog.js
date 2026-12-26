// v27b: the app's own pop-up messages. They replace the plain Windows boxes
// (confirm / alert, and the main process's message boxes) so every question
// the app asks looks like the rest of Vomemocab. Usage:
//   if (!(await AppDialog.confirm("Delete it?", { ok: "Delete", danger: true }))) return;
(function () {
  let open = null; // one dialog at a time; later ones wait their turn
  const queue = [];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }

  // Show a dialog. buttons: [{ label, value, kind: "primary" | "secondary" | "danger" }]
  // Resolves with the value of the button pressed (Escape = cancelValue).
  function show(opts) {
    return new Promise((resolve) => {
      queue.push({ opts, resolve });
      if (!open) next();
    });
  }

  function next() {
    const item = queue.shift();
    if (!item) {
      open = null;
      return;
    }
    const { opts, resolve } = item;
    const prevFocus = document.activeElement;
    const wrap = document.createElement("div");
    wrap.className = "app-dialog-wrap";
    const icon = opts.kind === "danger" ? "!" : opts.kind === "info" ? "i" : "?";
    wrap.innerHTML = `
      <div class="app-dialog card" role="alertdialog" aria-modal="true" aria-labelledby="app-dlg-title" aria-describedby="app-dlg-msg">
        <div class="app-dialog-head">
          <span class="app-dialog-icon is-${esc(opts.kind || "ask")}" aria-hidden="true">${icon}</span>
          <h2 id="app-dlg-title">${esc(opts.title || "")}</h2>
        </div>
        <p class="app-dialog-msg" id="app-dlg-msg">${esc(opts.message || "")}</p>
        ${opts.body || ""}
        ${opts.detail ? `<p class="app-dialog-detail">${esc(opts.detail)}</p>` : ""}
        <div class="app-dialog-btns">
          ${opts.buttons
            .map((b, i) => `<button type="button" class="${b.kind === "danger" ? "danger" : b.kind === "secondary" ? "secondary" : "primary"}" data-i="${i}">${esc(b.label)}</button>`)
            .join("")}
        </div>
      </div>`;
    document.body.appendChild(wrap);
    open = wrap;
    if (window.Sfx) window.Sfx.play("ask");

    const btns = [...wrap.querySelectorAll(".app-dialog-btns button")];
    const done = (value) => {
      if (value && opts.read) value = opts.read();
      document.removeEventListener("keydown", onKey, true);
      wrap.classList.add("closing");
      setTimeout(() => {
        wrap.remove();
        if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
        resolve(value);
        next();
      }, 90);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(opts.cancelValue);
      } else if (e.key === "Tab") {
        // keep focus inside the dialog
        const all = opts.body ? [...wrap.querySelectorAll("input, textarea, button")].filter((x) => !x.disabled && (x.type !== "radio" || x.checked || !wrap.querySelector(`input[name="${x.name}"]:checked`))) : btns;
        const i = all.indexOf(document.activeElement);
        e.preventDefault();
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
      }
      // (what is typed here is not meant for the page behind it)
      if (opts.body) e.stopImmediatePropagation();
    };
    document.addEventListener("keydown", onKey, true);
    btns.forEach((b) => b.addEventListener("click", () => done(opts.buttons[Number(b.dataset.i)].value)));
    wrap.addEventListener("mousedown", (e) => {
      if (e.target === wrap) {
        // a click outside the box does nothing, so nothing is chosen by accident
        wrap.querySelector(".app-dialog").classList.add("nudge");
        setTimeout(() => wrap.querySelector(".app-dialog") && wrap.querySelector(".app-dialog").classList.remove("nudge"), 260);
      }
    });
    const def = btns[opts.defaultIndex != null ? opts.defaultIndex : btns.length - 1];
    const start = opts.ready && opts.ready(wrap);
    setTimeout(() => (start || def) && (start || def).focus(), 0);
  }

  // Split "Question?\n\nMore detail" into a title-like first line and the rest.
  function split(message, title) {
    const m = String(message || "");
    if (title) return { title, message: m };
    const i = m.indexOf("\n\n");
    if (i > 0 && i < 140) return { title: m.slice(0, i), message: m.slice(i + 2) };
    if (m.length < 90) return { title: m, message: "" };
    return { title: "", message: m };
  }

  const AppDialog = {
    show,
    confirm(message, o = {}) {
      const s = split(message, o.title);
      return show({
        kind: o.danger ? "danger" : "ask",
        title: s.title,
        message: s.message,
        detail: o.detail,
        cancelValue: false,
        defaultIndex: o.danger ? 0 : 1,
        buttons: [
          { label: o.cancel || "Cancel", value: false, kind: "secondary" },
          { label: o.ok || "OK", value: true, kind: o.danger ? "danger" : "primary" },
        ],
      });
    },
    alert(message, o = {}) {
      const s = split(message, o.title);
      return show({ kind: "info", title: s.title, message: s.message, cancelValue: undefined, buttons: [{ label: o.ok || "OK", value: undefined }] });
    },
  };
  window.AppDialog = AppDialog;
  // Anything that still calls alert() gets the app's style too (it does not
  // need an answer, so it can be shown without waiting).
  window.alert = (msg) => {
    AppDialog.alert(msg);
  };

  // Message boxes asked for by the main process (busy warnings, delete all…).
  if (window.api && window.api.onDialog) {
    window.api.onDialog(async (req) => {
      const buttons = (req.buttons || ["OK"]).map((label, i) => ({
        label,
        value: i,
        kind: i === req.cancelId && req.buttons.length > 1 ? "secondary" : req.type === "warning" && req.buttons.length > 1 ? "danger" : "primary",
      }));
      const response = await show({
        kind: req.type === "warning" ? (req.buttons && req.buttons.length > 1 ? "danger" : "info") : "info",
        title: req.title || req.message,
        message: req.title && req.message && req.message !== req.title ? req.message : "",
        detail: req.detail,
        buttons,
        cancelValue: req.cancelId != null ? req.cancelId : 0,
        defaultIndex: req.defaultId != null ? req.defaultId : buttons.length - 1,
      });
      window.api.dialogReply(req.id, response);
    });
  }
})();
