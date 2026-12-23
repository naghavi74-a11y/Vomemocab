// The owner's AI-key page: sign in with an email code, then save the API keys
// of the AI companies, choose the model every user gets, and set the daily
// limit. It talks only to the app's server (Supabase "admin" function); keys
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
  const ui = { st: null, pick: null, models: [], freeOnly: false, busy: "", msg: null };

  async function load() {
    renderWho();
    main.innerHTML = `<p class="muted"><span class="spinner"></span> Loading…</p>`;
    try {
      ui.st = await call("state");
      ui.pick = ui.pick || ui.st.settings.provider || ui.st.providers[0].id;
      render();
    } catch (e) {
      if (session) main.innerHTML = `<div class="banner error">${esc(e.message)}</div>`;
    }
  }

  function render() {
    const st = ui.st;
    const s = st.settings;
    const p = st.providers.find((x) => x.id === ui.pick) || st.providers[0];
    const saved = st.keys[p.id];
    const inUse = st.providers.find((x) => x.id === s.provider);
    const list = ui.freeOnly ? ui.models.filter((m) => m.free) : ui.models;
    const freeCount = ui.models.filter((m) => m.free).length;
    main.innerHTML = `
      <h1>AI keys</h1>
      <p class="muted">The AI every Vomemocab user gets. Users never see these keys: the app's server uses them for them.</p>

      <div class="card">
        <div class="card-title-row"><h2>In use</h2></div>
        ${
          s.provider && s.model
            ? `<div class="banner success" style="margin-bottom:14px;"><span>Everyone uses <strong>${esc(s.model)}</strong> via ${esc(inUse ? inUse.label : s.provider)}.</span></div>`
            : `<div class="banner warn" style="margin-bottom:14px;"><span>No AI chosen yet. Save a key below, pick a model and press <em>Use this model for everyone</em>.</span></div>`
        }
        <div class="adm-stats">
          <div class="adm-stat"><b>${st.usage.requestsToday}</b><span>AI requests today</span></div>
          <div class="adm-stat"><b>${st.usage.usersToday}</b><span>people used AI today</span></div>
          <div class="adm-stat"><b>${st.usage.accounts == null ? "–" : st.usage.accounts}</b><span>accounts</span></div>
        </div>
        <div class="adm-inline" style="margin-top:16px;">
          <div class="field"><label for="limit">AI requests per person per day</label>
            <input id="limit" type="number" min="1" max="10000" value="${esc(s.daily_limit)}" /></div>
          <button class="secondary" id="btn-limit">Save limit</button>
        </div>
        <p class="muted" style="margin-top:6px;font-size:12px;">A study sheet or a chat reply is one request. An exam or a day's practice takes several.</p>
      </div>

      <div class="card">
        <div class="card-title-row"><h2>API keys</h2></div>
        ${
          Object.keys(st.keys).length
            ? `<div class="adm-keys">${st.providers
                .filter((x) => st.keys[x.id])
                .map(
                  (x) => `<div class="adm-key ${x.id === s.provider ? "in-use" : ""}">
                    <span class="k-name">${esc(x.label)}</span>
                    ${x.id === s.provider ? `<span class="pill">in use</span>` : ""}
                    <span class="k-tail">…${esc(st.keys[x.id].last4)}</span>
                  </div>`
                )
                .join("")}</div>`
            : `<p class="muted">No keys saved yet.</p>`
        }
      </div>

      <div class="card">
        <div class="card-title-row"><h2>Add or change a key</h2></div>
        <div class="field">
          <label for="provider-select">AI company</label>
          <select id="provider-select">
            ${st.providers
              .map((x) => `<option value="${x.id}" ${x.id === p.id ? "selected" : ""}>${esc(x.label)}${st.keys[x.id] ? " — key saved" : ""}</option>`)
              .join("")}
          </select>
        </div>
        ${
          p.needsBaseUrl
            ? `<div class="field"><label for="baseurl-input">Server address</label>
                 <input id="baseurl-input" type="text" placeholder="https://your-ai-service.com/v1" value="${esc(saved ? saved.baseUrl : "")}" /></div>`
            : ""
        }
        <div class="field">
          <label for="key-input">API key for ${esc(p.label)}</label>
          <input id="key-input" type="password" autocomplete="off"
            placeholder="${esc(saved ? `•••• ${saved.last4} (saved — type to replace)` : p.keyPlaceholder)}" />
          <p class="muted" style="margin-top:6px;font-size:12px;">${esc(p.keyHint || "")}
            ${p.consoleUrl ? `<a href="${esc(p.consoleUrl)}" target="_blank" rel="noopener" style="color:var(--accent);">Get a key</a>` : ""}</p>
        </div>
        <div class="btn-row">
          <button class="secondary" id="btn-save">${ui.busy === "save" ? '<span class="spinner"></span> Loading models…' : "Save key &amp; load models"}</button>
          ${saved && p.id !== s.provider && !ui.forget ? `<button class="danger" id="btn-forget">Forget this key</button>` : ""}
        </div>
        ${
          ui.forget && saved
            ? `<div class="card" id="forget-ask" style="margin-top:14px;"><p style="margin:0 0 12px;">Forget the key for ${esc(p.label)}?</p>
                 <div class="btn-row"><button class="danger" id="btn-forget-yes">Forget the key</button>
                   <button class="secondary" id="btn-forget-no">Keep it</button></div></div>`
            : ""
        }
        ${
          ui.models.length
            ? `<div class="field" style="margin-top:18px;">
                 <label for="model-select">Model (${ui.models.length} available${freeCount ? `, ${freeCount} free` : ""})</label>
                 ${
                   freeCount
                     ? `<label class="option-label" style="margin-bottom:8px;"><input type="checkbox" id="free-only" ${ui.freeOnly ? "checked" : ""} />
                        <span>Show only free models</span></label>`
                     : ""
                 }
                 <select id="model-select">
                   ${list
                     .map(
                       (m) =>
                         `<option value="${esc(m.id)}" ${m.id === (s.provider === p.id ? s.model : null) ? "selected" : ""}>${esc(m.label || m.id)}${m.free ? " — FREE" : ""}</option>`
                     )
                     .join("")}
                 </select>
               </div>
               <div class="btn-row">
                 <button class="primary" id="btn-use">${ui.busy === "use" ? '<span class="spinner"></span> Testing…' : "Use this model for everyone"}</button>
               </div>
               <p class="muted" style="margin-top:6px;font-size:12px;">The model answers a short test first; it is used only if it works.</p>`
            : ui.manual && saved
            ? `<div class="field" style="margin-top:18px;"><label for="model-select">Model name</label>
                 <input id="model-select" type="text" autocapitalize="off" spellcheck="false" value="${esc(s.provider === p.id ? s.model : "")}" /></div>
               <div class="btn-row"><button class="primary" id="btn-use">${ui.busy === "use" ? '<span class="spinner"></span> Testing…' : "Use this model for everyone"}</button></div>`
            : ""
        }
        <div id="msg" style="margin-top:12px;">${ui.msg ? `<div class="banner ${ui.msg.kind}">${esc(ui.msg.text)}</div>` : ""}</div>
      </div>`;

    const $ = (id) => document.getElementById(id);
    const say = (kind, text) => {
      ui.msg = { kind, text };
      $("msg").innerHTML = `<div class="banner ${kind}">${esc(text)}</div>`;
    };
    $("provider-select").addEventListener("change", (e) => {
      ui.pick = e.target.value;
      ui.forget = false;
      ui.models = [];
      ui.manual = false;
      ui.msg = null;
      render();
      if (ui.st.keys[ui.pick]) loadModels();
    });
    $("btn-save").addEventListener("click", async () => {
      const key = $("key-input").value.trim();
      const baseUrl = $("baseurl-input") ? $("baseurl-input").value.trim() : "";
      if (!key && !saved) return say("error", "Paste the API key first.");
      ui.busy = "save";
      ui.msg = null;
      render();
      try {
        const r = await call("saveKey", { provider: p.id, key, baseUrl });
        ui.st = r.state;
        ui.models = r.models || [];
        ui.manual = !ui.models.length;
        ui.msg = { kind: "success", text: ui.manual ? `Key saved. ${r.warning || "Type the model's name."}` : `Key saved. ${ui.models.length} models found — pick one below.` };
      } catch (e) {
        ui.msg = { kind: "error", text: e.message };
      }
      ui.busy = "";
      render();
    });
    if ($("btn-forget"))
      $("btn-forget").addEventListener("click", () => {
        ui.forget = true;
        ui.msg = null;
        render();
        $("btn-forget-no").focus();
      });
    if ($("btn-forget-no"))
      $("btn-forget-no").addEventListener("click", () => {
        ui.forget = false;
        render();
        $("btn-forget").focus();
      });
    if ($("btn-forget-yes"))
      $("btn-forget-yes").addEventListener("click", async () => {
        ui.forget = false;
        try {
          const r = await call("deleteKey", { provider: p.id });
          ui.st = r.state;
          ui.models = [];
          ui.msg = { kind: "success", text: "Key removed." };
        } catch (e) {
          ui.msg = { kind: "error", text: e.message };
        }
        render();
      });
    if ($("free-only"))
      $("free-only").addEventListener("change", (e) => {
        ui.freeOnly = e.target.checked;
        render();
      });
    if ($("btn-use"))
      $("btn-use").addEventListener("click", async () => {
        const model = $("model-select").value.trim();
        ui.busy = "use";
        ui.msg = null;
        render();
        try {
          const r = await call("use", { provider: p.id, model });
          ui.st = r.state;
          ui.msg = { kind: "success", text: `${model} answered in ${r.seconds} s. Everyone now uses it.` };
        } catch (e) {
          ui.msg = { kind: "error", text: `${model} did not work: ${e.message}` };
        }
        ui.busy = "";
        render();
      });
    $("btn-limit").addEventListener("click", async () => {
      try {
        const r = await call("limit", { dailyLimit: $("limit").value });
        ui.st = r.state;
        ui.msg = { kind: "success", text: "Daily limit saved." };
      } catch (e) {
        ui.msg = { kind: "error", text: e.message };
      }
      render();
    });
  }

  async function loadModels() {
    ui.busy = "save";
    render();
    try {
      const r = await call("models", { provider: ui.pick });
      ui.models = r.models || [];
    } catch (e) {
      ui.msg = { kind: "error", text: e.message };
    }
    ui.busy = "";
    render();
  }

  if (!CFG.url) main.innerHTML = `<div class="banner error">The app's server address is missing.</div>`;
  else if (session) load().then(() => ui.st && ui.st.settings.provider && ui.st.keys[ui.pick] && loadModels());
  else renderSignIn();
})();
