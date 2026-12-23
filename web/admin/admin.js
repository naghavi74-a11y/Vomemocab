// The owner's panel: sign in with an email code, then three pages.
//   AI keys: a list of API keys. Key 1 answers every user; when it runs out, the
//            next one takes over.
//   Users:   everyone with an account, and whether it is Free or Pro.
//   Plans:   what Free and Pro may use per day, and which options they have.
// The page talks only to the app's server (Supabase "admin" function); keys
// never come back to the page, only their last 4 characters.
(function () {
  "use strict";
  const CFG = window.VOMEMOCAB_CLOUD || {};
  const main = document.getElementById("main");
  const who = document.getElementById("who");
  const SESSION = "vm-admin-session";

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // ---------------- sign-in (email code) ----------------
  let session = null;
  try {
    session = JSON.parse(localStorage.getItem(SESSION) || "null");
  } catch (e) {
    session = null;
  }
  const saveSession = (s) => {
    session = s;
    try {
      if (s) localStorage.setItem(SESSION, JSON.stringify(s));
      else localStorage.removeItem(SESSION);
    } catch (e) {
      /* the page still works for this visit */
    }
  };

  async function auth(path, body) {
    const r = await fetch(`${CFG.url}/auth/v1/${path}`, {
      method: "POST",
      headers: { apikey: CFG.anonKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.msg || j.error_description || j.message || `HTTP ${r.status}`);
    return j;
  }
  const keep = (j) => saveSession({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000, email: j.user && j.user.email });

  async function token() {
    if (!session) return null;
    if (Date.now() < session.expires - 60000) return session.access;
    try {
      keep(await auth("token?grant_type=refresh_token", { refresh_token: session.refresh }));
      return session.access;
    } catch (e) {
      saveSession(null);
      return null;
    }
  }

  async function call(action, args) {
    const t = await token();
    if (!t) {
      renderSignIn();
      throw new Error("Please log in again.");
    }
    const r = await fetch(`${CFG.url}/functions/v1/admin`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, apikey: CFG.anonKey, "content-type": "application/json" },
      body: JSON.stringify(Object.assign({ action }, args || {})),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) {
      saveSession(null);
      renderSignIn();
    }
    if (!r.ok || (j && j.error)) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
    return j;
  }

  function renderWho() {
    who.innerHTML = session
      ? `<span>${esc(session.email || "")}</span><button class="secondary" id="btn-out">Log out</button>`
      : "";
    const out = document.getElementById("btn-out");
    if (out)
      out.addEventListener("click", async () => {
        try {
          await fetch(`${CFG.url}/auth/v1/logout`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${session.access}` } });
        } catch (e) {
          /* signed out here anyway */
        }
        saveSession(null);
        renderSignIn();
      });
  }

  function renderSignIn(email, sent, msg) {
    renderWho();
    main.innerHTML = `
      <h1>AI keys</h1>
      <p class="muted">The AI every Vomemocab user gets. Only the app's owner can open this page.</p>
      <div class="card">
        <div class="card-title-row"><h2>Log in</h2></div>
        ${
          sent
            ? `<p class="muted" style="margin-bottom:12px;">We sent a code to <strong>${esc(email)}</strong>. Enter it here.</p>
               <div class="field"><label for="code">Code</label>
                 <input id="code" type="text" class="adm-code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" /></div>
               <div class="btn-row"><button class="primary" id="btn-verify">Log in</button>
                 <button class="secondary" id="btn-back">Use another email</button></div>`
            : `<div class="field"><label for="email">Email</label>
                 <input id="email" type="text" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" value="${esc(email || "")}" /></div>
               <div class="btn-row"><button class="primary" id="btn-send">Send me a code</button></div>`
        }
        <div id="msg" style="margin-top:12px;">${msg ? `<div class="banner error">${esc(msg)}</div>` : ""}</div>
      </div>`;
    const say = (kind, text) => (document.getElementById("msg").innerHTML = `<div class="banner ${kind}">${esc(text)}</div>`);
    if (!sent) {
      const box = document.getElementById("email");
      box.focus();
      const send = async () => {
        const e = box.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(e)) return say("error", "Enter your email address.");
        say("info", "Sending…");
        try {
          await auth("otp", { email: e, create_user: true });
          renderSignIn(e, true);
        } catch (err) {
          say("error", /rate limit|security purposes/i.test(err.message) ? "Too many codes were sent. Wait a few minutes and try again." : err.message);
        }
      };
      document.getElementById("btn-send").addEventListener("click", send);
      box.addEventListener("keydown", (ev) => ev.key === "Enter" && send());
    } else {
      const box = document.getElementById("code");
      box.focus();
      const verify = async () => {
        const code = box.value.replace(/\s+/g, "");
        if (!code) return say("error", "Enter the code from the email.");
        say("info", "Checking…");
        try {
          keep(await auth("verify", { type: "email", email, token: code }));
          load();
        } catch (err) {
          say("error", /expired|invalid/i.test(err.message) ? "That code is wrong or has expired. Ask for a new one." : err.message);
        }
      };
      document.getElementById("btn-verify").addEventListener("click", verify);
      box.addEventListener("keydown", (ev) => ev.key === "Enter" && verify());
      document.getElementById("btn-back").addEventListener("click", () => renderSignIn(email));
    }
  }

  // ---------------- the dashboard ----------------
  const $ = (id) => document.getElementById(id);
  const ui = { st: null, form: null, busy: null, ask: null, note: null };
  // busy: { id, what } while a key is checked or moved; ask: the key about to be
  // removed; note: a message under the list; form: the open "add / change" form.

  const STATUS = {
    ok: ["good", "Ready"],
    new: ["good", "Ready"],
    empty: ["bad", "Out of credit"],
    daily: ["mid", "Today's limit reached"],
    busy: ["mid", "Too many requests"],
    refused: ["bad", "Key refused"],
    model: ["bad", "Model not available"],
    down: ["mid", "Not answering"],
    small: ["mid", "Long requests fail"],
  };
  const company = (id) => ui.st.providers.find((p) => p.id === id) || { id, label: id, keyPlaceholder: "" };
  const shortName = (id) => company(id).label.replace(/ \(.*\)$/, "");
  const works = (k) => ["ok", "new", "small"].includes(k.status);
  const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const short = (n) => ((n = Number(n) || 0) >= 999500 ? `${(n / 1e6).toFixed(1)}M` : n >= 9950 ? `${Math.round(n / 1000)}k` : n.toLocaleString("en-US"));
  const banner = (n) => (n ? `<div class="banner ${n.kind}" role="status"><span>${esc(n.text)}</span></div>` : "");
  const ARROW = (d) =>
    `<svg width="14" height="14" viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true" ${d ? 'style="transform:scaleY(-1)"' : ""}><path d="M3 0h1v7H3zM2 1h1v1H2zM4 1h1v1H4zM1 2h1v1H1zM5 2h1v1H5zM0 3h1v1H0zM6 3h1v1H6z" fill="currentColor"/></svg>`;

  async function load() {
    renderWho();
    main.innerHTML = `<p class="muted"><span class="spinner"></span> Loading…</p>`;
    try {
      ui.st = await call("state");
      ui.form = ui.st.list.length ? null : newForm();
      openPage(location.hash.slice(1));
    } catch (e) {
      if (session) main.innerHTML = `<div class="banner error">${esc(e.message)}</div>`;
    }
  }

  // ---- the three pages ----
  const PAGES = [
    ["keys", "AI keys", "The AI every Vomemocab user gets. Users never see these keys."],
    ["users", "Users", "Everyone with a Vomemocab account."],
    ["plans", "Plans", "What Free and Pro accounts get."],
  ];
  function openPage(id, focus) {
    const page = PAGES.find((p) => p[0] === id) || PAGES[0];
    ui.page = page[0];
    history.replaceState(null, "", "#" + page[0]);
    main.innerHTML = `
      <nav class="adm-tabs" aria-label="Pages">${PAGES.map(
        (p) => `<button data-page="${p[0]}" ${p === page ? 'class="on" aria-current="page"' : ""}>${p[1]}</button>`
      ).join("")}</nav>
      <div><h1>${page[1]}</h1><p class="muted">${page[2]}</p></div>
      ${{ keys: ["c-now", "c-list", "c-form"], users: ["c-totals", "c-give", "c-users"], plans: ["c-plans"] }[page[0]].map((c) => `<div class="card" id="${c}"></div>`).join("")}`;
    main.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => b.dataset.page !== ui.page && openPage(b.dataset.page, true)));
    if (focus) main.querySelector(`[data-page="${page[0]}"]`).focus();
    if (page[0] === "keys") renderAll();
    else if (page[0] === "users") renderUsersPage();
    else renderPlans();
  }

  function renderAll() {
    renderNow();
    renderList();
    renderForm();
  }

  // ---- who is answering ----
  function renderNow() {
    const { list, totals } = ui.st;
    const at = list.findIndex((k) => k.answering);
    const k = list[at];
    const ready = list.filter((x) => works(x) && x.model && !x.restUntil).length;
    let b;
    if (!list.some((x) => x.model)) b = `<div class="banner warn"><span>No AI yet. Add a key below.</span></div>`;
    else if (at < 0)
      b = `<div class="banner error"><span><strong>No key is working.</strong> Users can't get AI answers. Add credit or another key, then press <em>Check</em>.</span></div>`;
    else if (at === 0 && k.status === "small")
      b = `<div class="banner warn"><span>Key 1 is answering: <strong>${esc(k.model)}</strong> (${esc(shortName(k.provider))}), but some requests were too long for it.${list.length > 1 ? " The next key answers those." : " Add a backup key, or choose a bigger model."}</span></div>`;
    else if (at === 0) b = `<div class="banner success"><span>Key 1 is answering: <strong>${esc(k.model)}</strong> (${esc(shortName(k.provider))}).</span></div>`;
    else
      b = `<div class="banner warn"><span>Key ${at === 1 ? "1 can't answer" : `1 to ${at} can't answer`} right now. <strong>Key ${at + 1} has taken over</strong>: ${esc(k.model)} (${esc(shortName(k.provider))}).</span></div>`;
    $("c-now").innerHTML = `
      <div class="card-title-row"><h2>Now</h2></div>
      ${b}
      <div class="adm-stats">
        <div class="adm-stat"><b>${ready}</b><span>of ${list.length} keys ready</span></div>
        <div class="adm-stat"><b>${short(totals.requestsToday)}</b><span>AI requests today</span></div>
        <div class="adm-stat"><b>${short(totals.tokensToday)}</b><span>tokens today</span></div>
        <div class="adm-stat"><b>${short(totals.usersToday)}</b><span>people used AI today</span></div>
      </div>`;
  }

  // ---- the keys, in order ----
  function rowHtml(k, i, n) {
    const busy = ui.busy && ui.busy.id === k.id ? ui.busy.what : "";
    const off = ui.busy ? "disabled" : "";
    const [tone, text] = !k.model ? ["mid", "No model chosen"] : k.answering && k.status !== "small" ? ["now", "Answering now"] : STATUS[k.status] || STATUS.down;
    const failed = k.model && !works(k);
    const why = failed || (k.model && k.status === "small");
    return `<li class="adm-item ${k.answering ? "is-now" : ""} ${failed ? "is-off" : ""}" data-id="${esc(k.id)}">
      <span class="adm-n" aria-label="Key ${i + 1}">${i + 1}</span>
      <div class="adm-what">
        <strong>${esc(k.model || shortName(k.provider)).replace(/\//g, "/<wbr>")}</strong>
        <span class="muted">${esc(shortName(k.provider))} · …${esc(k.last4)}${k.model ? ` · ${k.usedToday} answer${k.usedToday === 1 ? "" : "s"} today` : ""}</span>
      </div>
      <span class="adm-pill ${tone}">${text}</span>
      <div class="adm-move">
        <button class="secondary" data-do="up" aria-label="Move key ${i + 1} up" title="Move up" ${off || (i === 0 ? "disabled" : "")}>${ARROW(0)}</button>
        <button class="secondary" data-do="down" aria-label="Move key ${i + 1} down" title="Move down" ${off || (i === n - 1 ? "disabled" : "")}>${ARROW(1)}</button>
      </div>
      ${
        why
          ? `<p class="adm-why">${esc(shortName(k.provider))} answered: “${esc((k.error || "").slice(0, 200))}” ${k.status === "small" ? "It still answers shorter requests." : k.restUntil ? `Next try at ${clock(k.restUntil)}.` : "It is tried again with the next request."}</p>`
          : ""
      }
      ${
        ui.ask === k.id
          ? `<div class="adm-ask"><span>Remove key ${i + 1}?${n === 1 ? " Users will have no AI." : ""}</span>
               <button class="danger" data-do="yes">Remove the key</button><button class="secondary" data-do="no">Keep it</button></div>`
          : `<div class="adm-acts">
               ${k.model ? `<button class="secondary" data-do="check" ${off}>${busy === "check" ? '<span class="spinner"></span> Checking…' : "Check"}</button>` : ""}
               <button class="secondary" data-do="change" ${off}>${k.model ? "Change" : "Choose a model"}</button>
               <button class="danger" data-do="remove" ${off}>Remove</button></div>`
      }
    </li>`;
  }

  function renderList(focus) {
    const { list } = ui.st;
    $("c-list").innerHTML = `
      <div class="card-title-row"><h2>Your keys</h2></div>
      ${
        list.length
          ? `<p class="muted">Key 1 answers first. When a key runs out of credit or fails, the next one takes over.</p>
             <ol class="adm-list">${list.map((k, i) => rowHtml(k, i, list.length)).join("")}</ol>`
          : `<p class="muted">No keys yet.</p>`
      }
      <div class="adm-note">${banner(ui.note)}</div>
      ${list.length && !ui.form ? `<div class="btn-row"><button class="primary" id="btn-add">Add a backup key</button></div>` : ""}`;
    $("c-list").querySelectorAll("[data-do]").forEach((b) =>
      b.addEventListener("click", () => act(b.dataset.do, b.closest("[data-id]").dataset.id))
    );
    if ($("btn-add"))
      $("btn-add").addEventListener("click", () => {
        ui.form = newForm();
        ui.note = null;
        renderList();
        renderForm(true);
      });
    if (focus) {
      const row = [...$("c-list").querySelectorAll("[data-id]")].find((x) => x.dataset.id === focus.id);
      const el = row && focus.do.map((d) => row.querySelector(`[data-do="${d}"]:not(:disabled)`)).find(Boolean);
      if (el) el.focus();
    }
  }

  async function act(what, id) {
    const { list } = ui.st;
    const i = list.findIndex((k) => k.id === id);
    const k = list[i];
    if (!k) return;
    ui.note = null;
    if (what === "remove" || what === "no") {
      ui.ask = what === "remove" ? id : null;
      return renderList({ id, do: [what === "remove" ? "no" : "remove"] });
    }
    if (what === "change") {
      ui.ask = null;
      ui.form = newForm(k);
      renderList();
      renderForm(true);
      return loadModels();
    }
    ui.busy = { id, what };
    let args = { id };
    let action = what;
    if (what === "yes") action = "remove";
    if (what === "up" || what === "down") {
      action = "order";
      const ids = list.map((x) => x.id);
      const to = i + (what === "up" ? -1 : 1);
      ids.splice(to, 0, ids.splice(i, 1)[0]);
      args = { ids };
      list.splice(to, 0, list.splice(i, 1)[0]);
    }
    if (what === "yes") ui.ask = null;
    renderList({ id, do: [what] });
    try {
      const r = await call(action, args);
      ui.st = r.state;
      if (what === "check")
        ui.note = r.works
          ? { kind: "success", text: `Key ${i + 1} works: ${k.model} answered in ${r.seconds} s.` }
          : { kind: "error", text: `Key ${i + 1} does not work${works(ui.st.list.find((x) => x.id === id) || k) ? `: ${r.message}` : "."}` }; // the list shows the reason
      if (what === "yes") {
        ui.note = { kind: "success", text: `Key ${i + 1} removed.` };
        if (ui.form && ui.form.id === id) ui.form = null;
        if (!ui.st.list.length) ui.form = newForm();
      }
    } catch (e) {
      ui.note = { kind: "error", text: e.message };
      try {
        ui.st = await call("state");
      } catch (e2) {
        /* the message above is enough */
      }
    }
    ui.busy = null;
    if (!$("c-list")) return;
    renderNow();
    renderList({ id, do: what === "up" ? ["up", "down"] : what === "down" ? ["down", "up"] : [what] });
    if (what === "yes") renderForm();
  }

  // ---- add or change a key ----
  function newForm(k) {
    return {
      id: k ? k.id : null,
      provider: k ? k.provider : ui.st.providers[0].id,
      fromId: "",
      key: "",
      baseUrl: k ? k.baseUrl : "",
      model: k ? k.model || "" : "",
      models: [],
      manual: false,
      freeOnly: false,
      busy: "",
      note: null,
    };
  }

  function renderForm(show) {
    const f = ui.form;
    const card = $("c-form");
    card.hidden = !f;
    if (!f) return void (card.innerHTML = "");
    const { list } = ui.st;
    const p = company(f.provider);
    const old = f.id ? list.find((k) => k.id === f.id) : null;
    const same = f.id ? [] : list.filter((k, i) => k.provider === p.id && list.findIndex((x) => x.provider === p.id && x.last4 === k.last4) === i);
    const free = f.models.filter((m) => m.free).length;
    const shown = f.freeOnly ? f.models.filter((m) => m.free) : f.models;
    const off = f.busy ? "disabled" : "";
    card.innerHTML = `
      <div class="card-title-row"><h2>${old ? `Change key ${list.indexOf(old) + 1}` : list.length ? "Add a backup key" : "Add your first key"}</h2></div>
      ${
        old
          ? `<p class="muted" style="margin-bottom:12px;">${esc(p.label)}</p>`
          : `<div class="field"><label for="f-provider">AI company</label>
               <select id="f-provider" ${off}>${ui.st.providers.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></div>`
      }
      ${same.length && !f.fromId ? `<div class="banner info" style="margin-bottom:14px;"><span>You already have a key from ${esc(shortName(p.id))}. Keys from the same account share one credit balance, so a key from another company is a safer backup.</span></div>` : ""}
      ${
        same.length
          ? `<div class="field"><label for="f-from">Key</label>
               <select id="f-from" ${off}><option value="">A new key</option>${same.map((k) => `<option value="${esc(k.id)}" ${f.fromId === k.id ? "selected" : ""}>Saved key …${esc(k.last4)}, with another model</option>`).join("")}</select></div>`
          : ""
      }
      ${
        p.needsBaseUrl && !f.fromId
          ? `<div class="field"><label for="f-base">Server address</label>
               <input id="f-base" type="text" autocapitalize="off" spellcheck="false" placeholder="https://your-ai-service.com/v1" value="${esc(f.baseUrl)}" ${off} /></div>`
          : ""
      }
      ${
        f.fromId
          ? ""
          : `<div class="field"><label for="f-key">API key</label>
               <input id="f-key" type="password" autocomplete="off" placeholder="${esc(old ? `…${old.last4} (saved, type to replace)` : p.keyPlaceholder || "")}" value="${esc(f.key)}" ${off} />
               <p class="muted adm-hint">${esc(p.keyHint || "")} ${p.consoleUrl ? `<a href="${esc(p.consoleUrl)}" target="_blank" rel="noopener">Get a key</a>` : ""}</p></div>`
      }
      ${
        f.models.length
          ? `<div class="field"><label for="f-model">Model (${f.models.length} available${free ? `, ${free} free` : ""})</label>
               ${free ? `<label class="option-label" style="margin-bottom:8px;"><input type="checkbox" id="f-free" ${f.freeOnly ? "checked" : ""} ${off} /><span>Show only free models</span></label>` : ""}
               <select id="f-model" ${off}><option value="">Choose a model</option>${shown.map((m) => `<option value="${esc(m.id)}" ${m.id === f.model ? "selected" : ""}>${esc(m.label || m.id)}${m.free ? " — FREE" : ""}</option>`).join("")}</select></div>`
          : f.manual
          ? `<div class="field"><label for="f-model">Model name</label>
               <input id="f-model" type="text" autocapitalize="off" spellcheck="false" value="${esc(f.model)}" ${off} /></div>`
          : ""
      }
      <div class="adm-note">${banner(f.note)}</div>
      <div class="btn-row">
        ${
          f.models.length || f.manual
            ? `<button class="primary" id="f-save" ${off}>${f.busy === "save" ? '<span class="spinner"></span> Testing…' : old ? "Test and save" : "Test and add"}</button>`
            : `<button class="primary" id="f-load" ${off}>${f.busy === "load" ? '<span class="spinner"></span> Loading models…' : "Load models"}</button>`
        }
        ${list.length ? `<button class="secondary" id="f-cancel" ${off}>Cancel</button>` : ""}
      </div>`;

    const reset = () => Object.assign(f, { models: [], manual: false, note: null, model: old ? f.model : "" });
    const on = (id, ev, fn) => $(id) && $(id).addEventListener(ev, fn);
    on("f-provider", "change", (e) => {
      Object.assign(f, { provider: e.target.value, fromId: "", key: "", baseUrl: "" });
      reset();
      renderForm();
      $("f-provider").focus();
    });
    on("f-from", "change", (e) => {
      f.fromId = e.target.value;
      f.key = "";
      reset();
      renderForm();
      if (f.fromId) loadModels();
    });
    // A different key or address needs its own list of models.
    const typed = (field) => (e) => {
      f[field] = e.target.value.trim();
      if (!f.models.length && !f.manual) return;
      const at = e.target.selectionStart;
      reset();
      renderForm();
      const box = $(field === "key" ? "f-key" : "f-base");
      box.focus();
      box.setSelectionRange(at, at);
    };
    on("f-key", "input", typed("key"));
    on("f-base", "input", typed("baseUrl"));
    for (const id of ["f-key", "f-base"]) on(id, "keydown", (e) => e.key === "Enter" && $("f-load") && loadModels());
    on("f-free", "change", (e) => {
      f.freeOnly = e.target.checked;
      renderForm();
      $("f-free").focus();
    });
    on("f-model", "input", (e) => (f.model = e.target.value.trim()));
    on("f-load", "click", loadModels);
    on("f-save", "click", save);
    on("f-cancel", "click", () => {
      ui.form = null;
      renderForm();
      renderList();
    });
    if (show) {
      card.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      const first = $("f-provider") || $("f-key");
      if (first) first.focus({ preventScroll: true });
    }
  }

  const formArgs = (f) => ({ id: f.id || undefined, provider: f.provider, fromId: f.fromId || undefined, key: f.key, baseUrl: f.baseUrl, model: f.model });

  async function loadModels() {
    const f = ui.form;
    if (!f.id && !f.fromId && !f.key) {
      f.note = { kind: "error", text: "Paste the API key first." };
      return renderForm();
    }
    f.busy = "load";
    f.note = null;
    renderForm();
    try {
      const r = await call("models", formArgs(f));
      f.models = r.models || [];
      f.manual = !f.models.length;
      if (f.manual) f.note = { kind: "info", text: r.warning || "Type the model's name." };
      else if (f.model && !f.models.some((m) => m.id === f.model)) f.models.unshift({ id: f.model, label: f.model });
    } catch (e) {
      f.note = { kind: "error", text: e.message };
    }
    f.busy = "";
    if (ui.form === f && $("c-form")) renderForm();
  }

  async function save() {
    const f = ui.form;
    if (!f.model) {
      f.note = { kind: "error", text: f.manual ? "Type the model's name." : "Choose a model first." };
      return renderForm();
    }
    f.busy = "save";
    f.note = null;
    renderForm();
    try {
      const r = await call("save", formArgs(f));
      ui.st = r.state;
      const n = f.id ? ui.st.list.findIndex((k) => k.id === f.id) + 1 : ui.st.list.length;
      ui.note = { kind: "success", text: `${f.model} answered in ${r.seconds} s. ${f.id ? `Key ${n} is saved.` : n === 1 ? "It is key 1 and answers everyone now." : `It is key ${n} now.`}` };
      ui.form = null;
      if ($("c-list")) renderAll();
      return;
    } catch (e) {
      f.note = { kind: "error", text: e.message };
    }
    f.busy = "";
    if ($("c-form")) renderForm();
  }

  // ---- users ----
  const list = { search: "", rows: [], total: 0, busy: null, note: null, give: "", giveNote: null, run: 0 };
  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  function renderUsersPage() {
    list.note = list.giveNote = null;
    renderTotals();
    renderGive();
    $("c-users").innerHTML = `
      <div class="card-title-row"><h2>All users</h2></div>
      <div class="field"><label for="u-search">Find by email</label>
        <input id="u-search" type="text" inputmode="email" autocapitalize="off" autocomplete="off" spellcheck="false" value="${esc(list.search)}" /></div>
      <div id="u-list"><p class="muted"><span class="spinner"></span> Loading…</p></div>`;
    let timer;
    $("u-search").addEventListener("input", (e) => {
      list.search = e.target.value.trim();
      clearTimeout(timer);
      timer = setTimeout(() => loadUsers(), 250);
    });
    loadUsers();
  }

  function renderTotals() {
    const t = ui.st.totals;
    $("c-totals").innerHTML = `<div class="adm-stats" style="margin-top:0;">
        <div class="adm-stat"><b>${short(t.accounts)}</b><span>accounts</span></div>
        <div class="adm-stat"><b>${short(t.pro)}</b><span>with Pro</span></div>
        <div class="adm-stat"><b>${short(t.usersToday)}</b><span>people used AI today</span></div>
        <div class="adm-stat"><b>${short(t.tokensMonth)}</b><span>tokens in 30 days</span></div>
      </div>`;
  }

  function renderGive() {
    $("c-give").innerHTML = `
      <div class="card-title-row"><h2>Give Pro to a friend</h2></div>
      <div class="adm-inline">
        <div class="field adm-grow"><label for="give-email">Email</label>
          <input id="give-email" type="text" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(list.give)}" /></div>
        <button class="primary" id="btn-give" ${list.busy === "give" ? "disabled" : ""}>${list.busy === "give" ? '<span class="spinner"></span> Saving…' : "Give Pro"}</button>
      </div>
      <p class="muted adm-hint">It must be the email they log in with. A friend without an account gets Pro at the first login.</p>
      <div class="adm-note">${banner(list.giveNote)}</div>`;
    const go = async () => {
      const email = (list.give = $("give-email").value.trim().toLowerCase());
      if (!/^\S+@\S+\.\S+$/.test(email)) {
        list.giveNote = { kind: "error", text: "Enter an email address." };
        renderGive();
        return $("give-email").focus();
      }
      list.busy = "give";
      renderGive();
      try {
        ui.st = (await call("setPlan", { email, plan: "pro" })).state;
        list.giveNote = { kind: "success", text: `${email} has Pro now.` };
        list.give = "";
      } catch (e) {
        list.giveNote = { kind: "error", text: e.message };
      }
      list.busy = null;
      if (!$("c-give")) return;
      renderGive();
      renderTotals();
      loadUsers();
    };
    $("btn-give").addEventListener("click", go);
    $("give-email").addEventListener("keydown", (e) => e.key === "Enter" && go());
  }

  async function loadUsers(more) {
    const run = ++list.run;
    try {
      const r = await call("users", { search: list.search, off: more ? list.rows.length : 0 });
      if (run !== list.run) return; // a newer search is on its way
      list.rows = more ? list.rows.concat(r.users.filter((u) => !list.rows.some((x) => x.email === u.email))) : r.users;
      list.total = Math.max(r.total, list.rows.length);
      list.note = null;
    } catch (e) {
      if (run !== list.run) return;
      list.note = { kind: "error", text: e.message };
    }
    renderUsers();
  }

  function renderUsers(focus) {
    const box = $("u-list");
    if (!box) return;
    const mine = ((session && session.email) || "").toLowerCase();
    box.innerHTML = `
      ${
        list.rows.length
          ? `<ul class="adm-list">${list.rows
              .map(
                (u) => `<li class="adm-user" data-email="${esc(u.email)}">
                  <div class="adm-what"><strong>${esc(u.email).replace("@", "<wbr>@")}${u.email === mine ? ' <span class="adm-you">you</span>' : ""}</strong>
                    <span class="muted">${u.joined ? `Joined ${day(u.joined)}` : "Has not logged in yet"}</span>
                    ${
                      !u.joined
                        ? ""
                        : Number(u.tokens_month) || Number(u.requests_today)
                        ? `<span class="muted">Today: ${short(u.requests_today)} request${Number(u.requests_today) === 1 ? "" : "s"}, ${short(u.tokens_today)} tokens</span><span class="muted">30 days: ${short(u.tokens_month)} tokens</span>`
                        : `<span class="muted">No AI used in 30 days</span>`
                    }</div>
                  <div class="adm-seg" role="group" aria-label="Account of ${esc(u.email)}">
                    ${["free", "pro"].map((p) => `<button data-plan="${p}" class="${u.plan === p ? "on" : ""}" aria-pressed="${u.plan === p}" ${list.busy ? "disabled" : ""}>${p === "pro" ? "Pro" : "Free"}</button>`).join("")}
                  </div>
                </li>`
              )
              .join("")}</ul>`
          : `<p class="muted">${list.search ? "No user has this in the email." : "No users yet."}</p>`
      }
      <div class="adm-note">${banner(list.note)}</div>
      ${list.rows.length < list.total ? `<div class="btn-row" style="margin-top:14px;"><button class="secondary" id="u-more">Show more (${list.total - list.rows.length})</button></div>` : ""}`;
    box.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => setPlan(b.closest("[data-email]").dataset.email, b.dataset.plan)));
    if ($("u-more")) $("u-more").addEventListener("click", () => loadUsers(true));
    if (focus) {
      const row = [...box.querySelectorAll("[data-email]")].find((x) => x.dataset.email === focus.email);
      if (row) row.querySelector(`[data-plan="${focus.plan}"]`).focus();
    }
  }

  async function setPlan(email, plan) {
    const u = list.rows.find((x) => x.email === email);
    if (!u || u.plan === plan || list.busy) return;
    const before = u.plan;
    u.plan = plan;
    list.busy = email;
    list.note = null;
    renderUsers();
    try {
      ui.st = (await call("setPlan", { email, plan })).state;
      list.note = { kind: "success", text: `${email} has ${plan === "pro" ? "Pro" : "Free"} now.` };
      if ($("c-totals")) renderTotals();
    } catch (e) {
      u.plan = before;
      list.note = { kind: "error", text: e.message };
    }
    list.busy = null;
    renderUsers({ email, plan });
  }

  // ---- plans ----
  function renderPlans(note, draft) {
    const { plans, features, totals } = ui.st;
    const P = draft || Object.fromEntries(plans.map((p) => [p.id, p]));
    const cost = (id) => (totals.byFeature && Number(totals.byFeature[id])) || 0;
    const num = (key, label, step) => `<div class="adm-prow"><span class="adm-plabel" id="l-${key}">${label}</span>
        ${["free", "pro"].map((id) => `<input type="number" min="0" step="${step}" id="p-${id}-${key}" aria-labelledby="h-${id} l-${key}" value="${esc(P[id][key])}" />`).join("")}</div>`;
    const row = (f) => `<div class="adm-prow"><span class="adm-plabel" id="l-${f.id}">${esc(f.label)}${cost(f.id) ? `<small>${short(cost(f.id))} tokens in 30 days</small>` : ""}</span>
        ${["free", "pro"]
          .map((id) =>
            f.always
              ? `<span class="adm-always">always</span>`
              : `<label class="adm-check"><input type="checkbox" id="p-${id}-f-${f.id}" aria-labelledby="h-${id} l-${f.id}" ${(P[id].features || {})[f.id] === false ? "" : "checked"} /></label>`
          )
          .join("")}</div>`;
    const shown = features.filter((f) => f.id !== "other" || cost("other"));
    $("c-plans").innerHTML = `
      <div class="adm-ptable">
        <div class="adm-prow adm-phead"><span></span><b id="h-free">Free</b><b id="h-pro">Pro</b></div>
        <h2>Limits for one person</h2>
        ${num("requests", "AI requests per day", 1)}
        ${num("tokens", "Tokens per day", 1000)}
        <p class="muted adm-hint">Roughly: a study sheet takes 10,000 tokens, an exam with its marking 40,000 (about 8 requests), a chat message 9,000 or more.</p>
        <h2>Options</h2>
        ${shown.filter((f) => !f.always).map(row).join("")}
        ${shown.filter((f) => f.always).map(row).join("")}
      </div>
      <div class="adm-note">${banner(note)}</div>
      <div class="btn-row" style="margin-top:18px;"><button class="primary" id="btn-plans">Save plans</button></div>`;
    const read = () =>
      Object.fromEntries(
        ["free", "pro"].map((id) => [
          id,
          {
            requests: $(`p-${id}-requests`).value,
            tokens: $(`p-${id}-tokens`).value,
            features: Object.fromEntries(features.filter((f) => !f.always).map((f) => [f.id, $(`p-${id}-f-${f.id}`).checked])),
          },
        ])
      );
    $("btn-plans").addEventListener("click", async () => {
      const d = read();
      const b = $("btn-plans");
      b.disabled = true;
      b.innerHTML = '<span class="spinner"></span> Saving…';
      try {
        ui.st = (await call("savePlans", { plans: d })).state;
        if ($("c-plans")) renderPlans({ kind: "success", text: "Saved. The apps follow within a minute." });
      } catch (e) {
        if ($("c-plans")) renderPlans({ kind: "error", text: e.message }, d);
      }
      if ($("btn-plans")) $("btn-plans").focus({ preventScroll: true });
    });
  }

  // The list follows what happens with the keys while the page is open.
  setInterval(async () => {
    if (!session || !ui.st || !$("c-list") || ui.busy || ui.ask || document.visibilityState !== "visible") return;
    const before = ui.st;
    try {
      const st = await call("state");
      if (ui.st !== before || ui.busy || ui.ask || !$("c-list")) return;
      ui.st = st;
      const on = document.activeElement && document.activeElement.closest("#c-list [data-id]");
      const doing = on && document.activeElement.dataset.do;
      renderNow();
      renderList(on ? { id: on.dataset.id, do: [doing] } : null);
    } catch (e) {
      /* the next round tries again */
    }
  }, 30000);

  if (!CFG.url) main.innerHTML = `<div class="banner error">The app's server address is missing.</div>`;
  else if (session) load();
  else renderSignIn();
})();
