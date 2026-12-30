// The owner's panel: log in (the same password as in the app), then four pages.
//   Users:    everyone with an account. Each one opens his own dashboard: Free or
//             Pro, what he may use, his daily limits, a key only for him, how much
//             he uses, and the activity log of his app.
//   Plans:    what Free and Pro may use per day, and which options they have.
//   AI keys:  a list of API keys. Key 1 answers every user; when it runs out, the
//             next one takes over. A strong model can be kept for marking. "Help"
//             explains how to choose them.
//   AI setup: the AI instructions of everyone but the owner, for each learning
//             language.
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

  // ---------------- sign-in (password, or a code by email) ----------------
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
    if (!r.ok) throw Object.assign(new Error(j.msg || j.error_description || j.message || `HTTP ${r.status}`), { status: r.status });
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
          await fetch(`${CFG.url}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${session.access}` } });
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
      <h1>Owner's panel</h1>
      <p class="muted">Users, plans, AI keys and AI setup of Vomemocab. Only the app's owner can open it.</p>
      <div class="card">
        <div class="card-title-row"><h2>Log in</h2></div>
        ${
          sent
            ? `<p class="muted" style="margin-bottom:12px;">We sent a code to <strong>${esc(email)}</strong>. Enter it here.</p>
               <div class="field"><label for="code">Code</label>
                 <input id="code" type="text" class="adm-code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" /></div>
               <div class="btn-row"><button class="primary" id="btn-verify">Log in</button>
                 <button class="secondary" id="btn-back">Use another email</button></div>`
            : `<form id="login">
                 <div class="field"><label for="email">Email</label>
                   <input id="email" type="text" inputmode="email" autocomplete="username" autocapitalize="off" spellcheck="false" value="${esc(email || "")}" /></div>
                 <div class="field"><label for="password">Password</label>
                   <input id="password" type="password" autocomplete="current-password" maxlength="72" /></div>
                 <div class="btn-row"><button type="submit" class="primary" id="btn-login">Log in</button></div>
               </form>
               <p class="muted" style="margin:18px 0 10px;">It is the same password as in the app. You choose or change it there: Settings → Account.</p>
               <div class="btn-row"><button class="secondary" id="btn-send">Send me a code</button></div>`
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
      document.getElementById("login").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const e = box.value.trim().toLowerCase();
        const pw = document.getElementById("password");
        if (!/^\S+@\S+\.\S+$/.test(e)) return say("error", "Enter your email address.");
        if (!pw.value) {
          say("error", "Enter your password.");
          return pw.focus();
        }
        const btn = document.getElementById("btn-login");
        if (btn.disabled) return;
        btn.disabled = true;
        say("info", "Checking…");
        try {
          keep(await auth("token?grant_type=password", { email: e, password: pw.value }));
          load();
        } catch (err) {
          btn.disabled = false;
          say("error", err.status === 400 ? "The email or the password is wrong. If you have no password yet, get a code by email." : err.status === 429 ? "Too many tries. Wait a few minutes and try again." : err.message);
        }
      });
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
  // The key list on the screen: everyone's, or the one of the open user.
  const whose = () => (ui.page === "person" ? ui.person.email : null);
  const keyList = () => (whose() ? ui.person.keys : ui.st.list);
  const keyCall = (action, args) => call(action, Object.assign({ user: whose() || undefined }, args));
  // An answer may arrive when another page is open already.
  function take(r) {
    if (r.state) ui.st = r.state;
    if (r.person && ui.person && r.person.email === ui.person.email) ui.person = r.person;
  }
  const company = (id) => ui.st.providers.find((p) => p.id === id) || { id, label: id, keyPlaceholder: "" };
  const shortName = (id) => company(id).label.replace(/ \(.*\)$/, "");
  const works = (k) => ["ok", "new", "small"].includes(k.status);
  // Strong or fast? The companies show it in the names: Lite, Luna, Haiku, mini … are
  // the small, fast ones. "" when the name says nothing.
  function sizeOf(id) {
    const m = String(id || "").toLowerCase().replace(/^.*\//, "").replace(/:free$/, "");
    const b = /(?:^|[-_.:])(\d{1,3})b(?=$|[-_.:])/.exec(m); // (open models: gpt-oss-120b)
    if (b) return Number(b[1]) >= 70 ? "strong" : "fast";
    if (/(?:^|[-_.:])(?:lite|mini|nano|luna|haiku|instant|small|tiny|fast)(?=$|[-_.:\d])/.test(m)) return "fast";
    if (/^deepseek/.test(m)) return /pro|reasoner|-r\d/.test(m) ? "strong" : "fast";
    return /^gemini-|^gpt-[4-9]|^gpt-\d\d|^claude-|^grok-\d|^o\d|-large/.test(m) ? "strong" : "";
  }
  // The keys for a job, in the order in which they are asked.
  const lineFor = (keys, marks) => [...keys.filter((x) => x.marks === marks), ...keys.filter((x) => x.marks !== marks)].filter((x) => x.model);
  const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const short = (n) => ((n = Number(n) || 0) >= 999500 ? `${(n / 1e6).toFixed(1)}M` : n >= 9950 ? `${Math.round(n / 1000)}k` : n.toLocaleString("en-US"));
  const banner = (n) => (n ? `<div class="banner ${n.kind}" role="status"><span>${esc(n.text)}</span></div>` : "");
  const HELP_ICON = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path class="acc" fill="currentColor" d="M4 2h4v1h1v3H8v1H7v1H5V6h1V5h1V4H5v1H3V3h1zM5 9h2v2H5z"/></svg>`;
  const ARROW = (d) =>
    `<svg width="14" height="14" viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true" ${d ? 'style="transform:scaleY(-1)"' : ""}><path d="M3 0h1v7H3zM2 1h1v1H2zM4 1h1v1H4zM1 2h1v1H1zM5 2h1v1H5zM0 3h1v1H0zM6 3h1v1H6z" fill="currentColor"/></svg>`;

  async function load() {
    renderWho();
    main.innerHTML = `<p class="muted"><span class="spinner"></span> Loading…</p>`;
    try {
      ui.st = await call("state");
      openPage(location.hash.slice(1));
    } catch (e) {
      if (session) main.innerHTML = `<div class="banner error">${esc(e.message)}</div>`;
    }
  }

  // ---- the pages ----
  const PAGES = [
    ["users", "Users", "Everyone with a Vomemocab account. Open one to see and change what this person may use.", ["c-totals", "c-users", "c-give"]],
    ["plans", "Plans", "What Free and Pro accounts get. You can change it for one person under Users.", ["c-plans"]],
    ["keys", "AI keys", "The AI every Vomemocab user gets. Users never see these keys.", ["c-help", "c-now", "c-list", "c-form"]],
    ["setup", "AI setup", "What the AI is told in the apps of all other users. Your own app keeps its own AI setup.", ["c-lang", "c-notes", "c-prompts"]],
    ["reports", "Reports", "Questions that users marked as wrong. Copy them for Claude, fix the cause, then mark them as solved.", ["c-reports"]],
  ];
  function openPage(where, focus) {
    const [id, ...rest] = String(where || "").split("/");
    const email = id === "users" && rest.length ? decodeURIComponent(rest.join("/")) : "";
    const page = PAGES.find((p) => p[0] === id) || PAGES[0];
    ui.page = email ? "person" : page[0];
    Object.assign(ui, { form: null, ask: null, note: null, busy: null });
    const address = "#" + page[0] + (email ? "/" + encodeURIComponent(email) : "");
    if (location.hash !== address) history[ui.opened ? "pushState" : "replaceState"](null, "", address);
    ui.opened = true;
    main.classList.toggle("wide", !!email);
    main.innerHTML = `
      <nav class="adm-tabs" aria-label="Pages">${PAGES.map(
        (p) => `<button data-page="${p[0]}" ${p === page ? 'class="on" aria-current="page"' : ""}>${p[1]}${p[0] === "reports" ? `<b class="adm-count" id="rep-count" ${ui.st.reports ? "" : "hidden"}>${ui.st.reports || 0}</b>` : ""}</button>`
      ).join("")}</nav>
      ${email ? `<div id="person"><p class="muted"><span class="spinner"></span> Loading…</p></div>` : `<div><h1>${page[1]}${page[0] === "keys" ? `<button type="button" class="adm-help" id="btn-help" aria-expanded="false" aria-controls="c-help">${HELP_ICON}<span>Help</span></button>` : ""}</h1><p class="muted">${page[2]}</p></div>${page[3].map((c) => `<div class="card" id="${c}"></div>`).join("")}`}`;
    main.querySelectorAll("[data-page]").forEach((b) => b.addEventListener("click", () => openPage(b.dataset.page, true)));
    if (focus) {
      scrollTo(0, 0);
      main.querySelector(`[data-page="${page[0]}"]`).focus();
    }
    if (email) openPerson(email.toLowerCase());
    else if (page[0] === "keys") {
      if (!ui.st.list.length) ui.form = newForm();
      renderHelp();
      renderAll();
    } else if (page[0] === "users") renderUsersPage();
    else if (page[0] === "plans") renderPlans();
    else if (page[0] === "reports") openReports();
    else openSetup();
  }
  addEventListener("popstate", () => session && ui.st && openPage(location.hash.slice(1)));

  function renderAll() {
    if (!whose()) renderNow();
    renderList();
    renderForm();
  }

  // ---- who is answering ----
  function jobsHtml(list) {
    const nr = (x) => list.indexOf(x) + 1;
    const able = (x) => works(x) && !x.restUntil;
    const who = (x) => `<b>${esc(x.model).replace(/\//g, "/<wbr>")}</b><small>${esc(shortName(x.provider))}, key ${nr(x)}</small>`;
    const row = (job, what, pill, note) => `<li><span class="adm-job">${job}</span><span class="adm-jobwho">${what}</span>${pill ? `<span class="adm-pill ${pill[0]}">${pill[1]}</span>` : ""}${note ? `<small class="adm-jobnote">${note}</small>` : ""}</li>`;
    const one = (job, marks) => {
      const line = lineFor(list, marks);
      const k = line.find(able);
      if (!k) return row(job, "Nobody right now", ["bad", "No AI"]);
      const size = sizeOf(k.model);
      const pill = !size ? null : size === "strong" ? [marks ? "good" : "plain", "Strong model"] : [marks ? "mid" : "good", "Fast model"];
      const note =
        k !== line[0]
          ? `Key ${nr(line[0])} can't answer right now, so key ${nr(k)} does this job.`
          : marks && size === "fast"
          ? "A strong model corrects better."
          : !marks && size === "strong" && !list.every((x) => sizeOf(x.model) === "strong")
          ? "A fast model is cheaper here."
          : "";
      return row(job, who(k), pill, note);
    };
    const names = [...new Set(list.filter((x) => x.model && able(x)).map((x) => shortName(x.provider)))];
    const backup = names.length > 1 ? row("Backup", `<b>${names.map(esc).join(", ")}</b>`, ["good", `${names.length} companies`]) : names.length ? row("Backup", `<b>${esc(names[0])}</b>`, ["mid", "One company"], `If ${esc(names[0])} has a problem, nobody gets AI.`) : "";
    return `<ul class="adm-jobs">${one("Marking what people write", true)}${one("Everything else", false)}${backup}</ul>`;
  }
  function renderNow() {
    const { list, totals } = ui.st;
    const k = list.find((x) => x.answering);
    const nr = (x) => list.indexOf(x) + 1;
    const first = list.find((x) => x.model && !x.marks) || list.find((x) => x.model);
    const ready = list.filter((x) => works(x) && x.model && !x.restUntil).length;
    let b;
    if (!list.some((x) => x.model)) b = `<div class="banner warn"><span>No AI yet. Add a key below.</span></div>`;
    else if (!k)
      b = `<div class="banner error"><span><strong>No key is working.</strong> Users can't get AI answers. Add credit or another key, then press <em>Check</em>.</span></div>`;
    else if (k === first && k.status === "small")
      b = `<div class="banner warn"><span>Key ${nr(k)} is answering: <strong>${esc(k.model)}</strong> (${esc(shortName(k.provider))}), but some requests were too long for it.${list.length > 1 ? " The next key answers those." : " Add a backup key, or choose a bigger model."}</span></div>`;
    else if (k === first) b = "";
    else
      b = `<div class="banner warn"><span>Key ${nr(first)} can't answer right now. <strong>Key ${nr(k)} has taken over</strong>: ${esc(k.model)} (${esc(shortName(k.provider))}).</span></div>`;
    $("c-now").innerHTML = `
      <div class="card-title-row"><h2>Now</h2></div>
      ${b}
      ${k ? jobsHtml(list) : ""}
      <div class="adm-stats">
        <div class="adm-stat"><b>${ready}</b><span>of ${list.length} keys ready</span></div>
        <div class="adm-stat"><b>${short(totals.requestsToday)}</b><span>AI requests today</span></div>
        <div class="adm-stat"><b>${short(totals.tokensToday)}</b><span>tokens today</span></div>
        <div class="adm-stat"><b>${short(totals.usersToday)}</b><span>people used AI today</span></div>
      </div>`;
  }

  // ---- help: how to choose the keys ----
  // Checked at the companies on December 26, 2026. Names change often; sizeOf() goes by
  // the parts of a name that stay (Lite, Haiku, mini …).
  const MODELS = [
    ["Google (Gemini)", "Flash-Lite", "Flash", "Free every day up to a limit"],
    ["OpenAI (GPT)", "Luna", "Sol", "Paid"],
    ["Anthropic (Claude)", "Haiku", "Sonnet", "Paid"],
    ["DeepSeek", "Flash", "Pro", "Paid"],
    ["xAI (Grok)", "none", "Grok 4.7", "Paid"],
    ["Groq", "gpt-oss-20b", "gpt-oss-120b", "Free, but only a few requests"],
    ["OpenRouter", "any fast one from this table", "any strong one from this table", "Paid, some free"],
  ];
  function renderHelp() {
    const lane = (job, a, b) => `<div class="adm-lane"><b>${job}</b><span class="adm-box ${a[0]}">${a[1]}</span><i aria-hidden="true">${ARROW(0)}</i><span class="adm-box ${b[0]}">${b[1]}</span></div>`;
    const S = ["is-strong", "Keys “Only marking”"];
    const F = ["is-fast", "Keys for everything"];
    $("c-help").hidden = true;
    $("c-help").innerHTML = `
      <div class="card-title-row"><h2>How to choose your AI keys</h2></div>
      <p><strong>You decide, not the app.</strong> Every key in your list has a company, a model and a job. This works the same with every company.</p>

      <h3>Two jobs, two kinds of models</h3>
      <div class="adm-kinds">
        <div class="is-strong"><b>Strong model</b><strong>Marks what people write</strong><p>It corrects sentences and texts, and checks every correction again. These are few requests, but a mistake here teaches people something wrong.</p></div>
        <div class="is-fast"><b>Fast model</b><strong>Does everything else</strong><p>Study sheets, exams, practice questions and word ratings. These are most of the requests, so speed and price count.</p></div>
      </div>

      <h3>Which key answers</h3>
      <div class="adm-lanes">${lane("Marking", S, F)}${lane("Everything else", F, S)}</div>
      <p class="muted">Inside a group, the order of your list counts. If a key fails or its limit is reached, the next one takes over. Without a key for marking, key 1 does both jobs.</p>

      <h3 id="help-models">Which model to choose</h3>
      <table class="adm-models">
        <thead><tr><th>Company</th><th>Fast</th><th>Strong</th><th>Cost</th></tr></thead>
        <tbody>${MODELS.map(([c, f, s, cost]) => `<tr><th scope="row">${c}</th><td data-name="Fast">${f}</td><td data-name="Strong">${s}</td><td data-name="Cost">${cost}</td></tr>`).join("")}</tbody>
      </table>
      <p class="muted">Take the newest version. If it is often busy, take the one before it. The biggest models (Opus, Astra, Argon) cost more, and you don't need them here. Names change: when you add a key, the model list is sorted into strong and fast for you.</p>

      <h3>Change to another company</h3>
      <ol class="adm-steps">
        <li>Press <b>Add a backup key</b>. Choose the company, paste the key and press <b>Load models</b>.</li>
        <li>Choose a <b>fast</b> model, use it for <b>Everything</b>, and press <b>Test and add</b>.</li>
        <li>Press <b>Add a backup key</b> again. Choose <b>Saved key</b>, a <b>strong</b> model, and <b>Only marking</b>.</li>
        <li>Move the new keys above the old ones with the arrows, or remove the old ones.</li>
        <li>Look at <b>Now</b>: it shows which model does which job.</li>
      </ol>

      <h3>Good to know</h3>
      <ul class="adm-tips">
        <li><b>Safest:</b> keys from two companies. Then one can fail and nobody notices.</li>
        <li><b>Free Google keys:</b> the limit counts per Google project, not per key. Two keys of the same project share it.</li>
        <li><b>Privacy:</b> outside the EU, the UK and Switzerland, Google may use texts sent with a free key to improve its products. With a paid key it doesn't.</li>
      </ul>`;
    $("btn-help").addEventListener("click", () => showHelp($("c-help").hidden));
  }
  function showHelp(on, at) {
    $("c-help").hidden = !on;
    $("btn-help").setAttribute("aria-expanded", String(on));
    $("btn-help").classList.toggle("on", on);
    if (at) $("c-help").querySelector(at).scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  // ---- the keys, in order ----
  function rowHtml(k, i, n) {
    const busy = ui.busy && ui.busy.id === k.id ? ui.busy.what : "";
    const off = ui.busy ? "disabled" : "";
    const [tone, text] = !k.model ? ["mid", "No model chosen"] : k.answering && k.status !== "small" ? ["now", "Answering now"] : k.marks && works(k) && !k.restUntil ? ["now", "Marks writing"] : STATUS[k.status] || STATUS.down;
    const failed = k.model && !works(k);
    const why = failed || (k.model && k.status === "small");
    return `<li class="adm-item ${k.answering ? "is-now" : ""} ${failed ? "is-off" : ""}" data-id="${esc(k.id)}">
      <span class="adm-n" aria-label="Key ${i + 1}">${i + 1}</span>
      <div class="adm-what">
        <strong>${esc(k.model || shortName(k.provider)).replace(/\//g, "/<wbr>")}</strong>
        <span class="muted">${esc(shortName(k.provider))} · …${esc(k.last4)}${k.model ? ` · ${k.usedToday} answer${k.usedToday === 1 ? "" : "s"} today` : ""}</span>
        ${k.marks ? `<div class="muted">For marking what people write. Other requests use it only when the other keys fail.</div>` : ""}
      </div>
      <span class="adm-pill ${tone}">${text}</span>
      <div class="adm-move" ${n === 1 ? "hidden" : ""}>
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
          ? `<div class="adm-ask"><span>Remove key ${i + 1}?${n > 1 ? "" : whose() ? " The shared keys answer then." : " Users will have no AI."}</span>
               <button class="danger" data-do="yes">Remove the key</button><button class="secondary" data-do="no">Keep it</button></div>`
          : `<div class="adm-acts">
               ${k.model ? `<button class="secondary" data-do="check" ${off}>${busy === "check" ? '<span class="spinner"></span> Checking…' : "Check"}</button>` : ""}
               <button class="secondary" data-do="change" ${off}>${k.model ? "Change" : "Choose a model"}</button>
               ${k.model && (n > 1 || k.marks) ? `<button class="secondary" data-do="role" ${off}>${k.marks ? "Use for everything" : "Use only for marking"}</button>` : ""}
               <button class="danger" data-do="remove" ${off}>Remove</button></div>`
      }
    </li>`;
  }

  function renderList(focus) {
    const list = keyList();
    const his = whose();
    const only = his && ui.person.access.own_only;
    $("c-list").innerHTML = `
      <div class="card-title-row"><h2>${his ? "Own AI key" : "Your keys"}</h2></div>
      ${
        his
          ? `<p class="muted">${list.length ? `Only ${ui.person.owner ? "you get" : "this person gets"} answers from ${list.length === 1 ? "this key" : "these keys"}.` : `No own key: the shared keys answer. A key you add here is used only for ${ui.person.owner ? "you" : "this person"}.`}</p>`
          : `<p class="muted">${list.length ? "Key 1 answers first. When a key runs out of credit or fails, the next one takes over." : "No keys yet."}</p>`
      }
      ${list.length ? `<ol class="adm-list">${list.map((k, i) => rowHtml(k, i, list.length)).join("")}</ol>` : ""}
      ${
        his && list.length
          ? `<div class="adm-row adm-fall"><span class="adm-plabel" id="l-fall">When ${list.length === 1 ? "this key fails" : "these keys fail"}</span>
               <div class="adm-seg" role="group" aria-labelledby="l-fall">${[[false, "Use shared keys"], [true, "No AI"]].map(([v, text]) => `<button data-only="${v}" class="${v === only ? "on" : ""}" aria-pressed="${v === only}" ${ui.busy ? "disabled" : ""}>${text}</button>`).join("")}</div></div>`
          : ""
      }
      <div class="adm-note">${banner(ui.note)}</div>
      ${!ui.form && (his || list.length) ? `<div class="btn-row"><button class="${his ? "secondary" : "primary"}" id="btn-add">${list.length ? "Add a backup key" : "Add a key"}</button></div>` : ""}`;
    $("c-list").querySelectorAll("[data-only]").forEach((b) => b.addEventListener("click", () => b.dataset.only !== String(only) && setAccess({ own_only: b.dataset.only === "true" }, `[data-only="${b.dataset.only}"]`)));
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
    const list = keyList();
    const page = location.hash;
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
    if (what === "role") args.marks = !k.marks;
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
      const r = await keyCall(action, args);
      take(r);
      if (location.hash !== page) return;
      if (what === "check")
        ui.note = r.works
          ? { kind: "success", text: `Key ${i + 1} works: ${k.model} answered in ${r.seconds} s.` }
          : { kind: "error", text: `Key ${i + 1} does not work${works(keyList().find((x) => x.id === id) || k) ? `: ${r.message}` : "."}` }; // the list shows the reason
      if (what === "yes") {
        ui.note = { kind: "success", text: `Key ${i + 1} removed.` };
        if (ui.form && ui.form.id === id) ui.form = null;
        if (!keyList().length && !whose()) ui.form = newForm();
      }
    } catch (e) {
      if (location.hash !== page) return;
      ui.note = { kind: "error", text: e.message };
      try {
        const r = whose() ? await call("person", { user: whose() }) : { state: await call("state") };
        if (location.hash !== page) return;
        take(r);
      } catch (e2) {
        /* the message above is enough */
      }
    }
    ui.busy = null;
    if (!$("c-list")) return;
    if (!whose()) renderNow();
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
      marks: k ? !!k.marks : false,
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
    const his = whose();
    const list = keyList();
    const p = company(f.provider);
    const old = f.id ? list.find((k) => k.id === f.id) : null;
    // Keys of this company that are saved already (for one user: the shared ones too).
    const known = his ? [...list, ...ui.st.list] : list;
    const same = f.id ? [] : known.filter((k, i) => k.provider === p.id && known.findIndex((x) => x.provider === p.id && x.last4 === k.last4) === i);
    const free = f.models.filter((m) => m.free).length;
    const shown = f.freeOnly ? f.models.filter((m) => m.free) : f.models;
    const off = f.busy ? "disabled" : "";
    const opt = (m) => `<option value="${esc(m.id)}" ${m.id === f.model ? "selected" : ""}>${esc(m.label || m.id)}${m.free ? " — FREE" : ""}</option>`;
    const groups = [["strong", "Strong: good for marking"], ["fast", "Fast: good for everything else"], ["", "Other models"]].map(([size, name]) => [name, shown.filter((m) => sizeOf(m.id) === size)]).filter((g) => g[1].length);
    // One key alone does everything; with others, it can be kept for marking.
    f.askJob = old ? list.length > 1 || !!old.marks : list.length > 0;
    const fit = () => (f.marks && sizeOf(f.model) === "fast" ? "This is a fast model. A strong one corrects better." : !f.marks && f.askJob && sizeOf(f.model) === "strong" ? "This is a strong model. For everything, a fast one is cheaper and quicker." : "");
    card.innerHTML = `
      <div class="card-title-row"><h2>${old ? `Change key ${list.indexOf(old) + 1}` : list.length ? "Add a backup key" : his ? (ui.person.owner ? "Add a key only for you" : "Add a key only for this person") : "Add your first key"}</h2></div>
      ${
        old
          ? `<p class="muted" style="margin-bottom:12px;">${esc(p.label)}</p>`
          : `<div class="field"><label for="f-provider">AI company</label>
               <select id="f-provider" ${off}>${ui.st.providers.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></div>`
      }
      ${list.some((k) => same.includes(k)) && !f.fromId ? `<div class="banner info" style="margin-bottom:14px;"><span>You already have a key from ${esc(shortName(p.id))}. Keys from the same account share one credit balance, so a key from another company is a safer backup.</span></div>` : ""}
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
               <select id="f-model" ${off}><option value="">Choose a model</option>${groups.length > 1 ? groups.map(([name, ms]) => `<optgroup label="${name}">${ms.map(opt).join("")}</optgroup>`).join("") : shown.map(opt).join("")}</select>
               ${his ? "" : `<button type="button" class="adm-link" id="f-help">Which one should I choose?</button>`}</div>`
          : f.manual
          ? `<div class="field"><label for="f-model">Model name</label>
               <input id="f-model" type="text" autocapitalize="off" spellcheck="false" value="${esc(f.model)}" ${off} /></div>`
          : ""
      }
      ${
        f.askJob && (f.models.length || f.manual)
          ? `<div class="field"><span class="adm-flabel" id="l-job">Use it for</span>
               <div class="adm-seg" role="group" aria-labelledby="l-job">${[[false, "Everything"], [true, "Only marking"]].map(([v, text]) => `<button type="button" data-job="${v}" class="${v === f.marks ? "on" : ""}" aria-pressed="${v === f.marks}" ${off}>${text}</button>`).join("")}</div>
               <p class="muted adm-hint" id="f-fit">${fit()}</p></div>`
          : ""
      }
      <div class="adm-note">${banner(f.note)}</div>
      <div class="btn-row">
        ${
          f.models.length || f.manual
            ? `<button class="primary" id="f-save" ${off}>${f.busy === "save" ? '<span class="spinner"></span> Testing…' : old ? "Test and save" : "Test and add"}</button>`
            : `<button class="primary" id="f-load" ${off}>${f.busy === "load" ? '<span class="spinner"></span> Loading models…' : "Load models"}</button>`
        }
        ${list.length || his ? `<button class="secondary" id="f-cancel" ${off}>Cancel</button>` : ""}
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
    on("f-model", "input", (e) => {
      f.model = e.target.value.trim();
      if ($("f-fit")) $("f-fit").textContent = fit();
    });
    on("f-help", "click", () => showHelp(true, "#help-models"));
    card.querySelectorAll("[data-job]").forEach((b) =>
      b.addEventListener("click", () => {
        f.marks = b.dataset.job === "true";
        renderForm();
        $("c-form").querySelector(`[data-job="${f.marks}"]`).focus();
      })
    );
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

  const formArgs = (f) => ({ id: f.id || undefined, provider: f.provider, fromId: f.fromId || undefined, key: f.key, baseUrl: f.baseUrl, model: f.model, marks: f.askJob ? f.marks : undefined });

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
      const r = await keyCall("models", formArgs(f));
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
    const page = location.hash;
    try {
      const r = await keyCall("save", formArgs(f));
      take(r);
      if (location.hash !== page) return;
      const list = keyList();
      const n = f.id ? list.findIndex((k) => k.id === f.id) + 1 : list.length;
      const first = whose() ? `Only ${ui.person.owner ? "you get" : "this person gets"} answers from it.` : "It is key 1 and answers everyone now.";
      ui.note = { kind: "success", text: `${f.model} answered in ${r.seconds} s. ${f.id ? `Key ${n} is saved.` : n === 1 ? first : `It is key ${n} now${f.marks ? " and marks what people write" : ""}.`}` };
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
  const list = { search: "", show: "all", rows: [], total: 0, busy: null, note: null, give: "", giveNote: null, run: 0 };
  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const plural = (n, one, many) => `${short(n)} ${Number(n) === 1 ? one : many || one + "s"}`;
  // "today at 14:20", "yesterday at 09:05", "on 3 Dec 2026"
  function when(iso) {
    const start = new Date().setHours(0, 0, 0, 0);
    const t = new Date(iso).getTime();
    // (only the day is known: from the count of AI requests)
    if (/T00:00:00(\.0+)?(Z|\+00:00)$/.test(iso)) return iso.slice(0, 10) === new Date().toISOString().slice(0, 10) ? "today" : `on ${day(iso)}`;
    return t >= start ? `today at ${clock(iso)}` : t >= start - 86400000 ? `yesterday at ${clock(iso)}` : `on ${day(iso)}`;
  }
  const mail = (m) => esc(m).replace("@", "<wbr>@");
  const SHOW = [["all", "All"], ["free", "Free"], ["pro", "Pro"], ["problems", "Problems today"], ["paused", "AI off"]];

  function renderUsersPage() {
    list.note = list.giveNote = null;
    renderTotals();
    call("state")
      .then((st) => {
        ui.st = st;
        if ($("c-totals")) renderTotals();
      })
      .catch(() => {}); // the numbers from before stay
    renderGive();
    $("c-users").innerHTML = `
      <div class="card-title-row"><h2>All users</h2></div>
      <div class="field"><label for="u-search">Find by email</label>
        <input id="u-search" type="text" inputmode="email" autocapitalize="off" autocomplete="off" spellcheck="false" value="${esc(list.search)}" /></div>
      <div class="adm-chips" role="group" aria-label="Show">${SHOW.map(([id, text]) => `<button data-show="${id}" class="${list.show === id ? "on" : ""}" aria-pressed="${list.show === id}">${text}</button>`).join("")}</div>
      <div id="u-list"><p class="muted"><span class="spinner"></span> Loading…</p></div>`;
    let timer;
    $("u-search").addEventListener("input", (e) => {
      list.search = e.target.value.trim();
      clearTimeout(timer);
      timer = setTimeout(() => loadUsers(), 250);
    });
    $("c-users").querySelectorAll("[data-show]").forEach((b) =>
      b.addEventListener("click", () => {
        list.show = b.dataset.show;
        $("c-users").querySelectorAll("[data-show]").forEach((x) => {
          x.classList.toggle("on", x === b);
          x.setAttribute("aria-pressed", x === b);
        });
        loadUsers();
      })
    );
    loadUsers();
  }

  function renderTotals() {
    const t = ui.st.totals;
    $("c-totals").innerHTML = `<div class="adm-stats" style="margin-top:0;">
        <div class="adm-stat"><b>${short(t.accounts)}</b><span>accounts, ${short(t.pro)} with Pro</span></div>
        <div class="adm-stat"><b>${short(t.usersToday)}</b><span>used AI today</span></div>
        <div class="adm-stat ${Number(t.problems) ? "is-bad" : ""}"><b>${short(t.problems)}</b><span>had problems today</span></div>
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
        ui.st = (await call("setPlan", { user: email, plan: "pro" })).state;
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
      const r = await call("users", { search: list.search, show: list.show, off: more ? list.rows.length : 0 });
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

  function userHtml(u) {
    const tags = [
      Number(u.problems) && ["bad", plural(u.problems, "problem") + " today"],
      u.paused && ["bad", "AI off"],
      Number(u.own_keys) && ["plain", "Own key"],
      !u.owner && (u.own_limits || Object.keys(u.features || {}).length) && ["plain", "Changed access"],
    ].filter(Boolean);
    return `<li class="adm-user" data-email="${esc(u.email)}">
      <div class="adm-what">
        <button class="adm-open" data-open>${mail(u.email)}</button>${u.owner ? ' <span class="adm-you">you</span>' : ""}
        <span class="muted">${!u.joined ? "Has not logged in yet" : u.seen ? `Last seen ${when(u.seen)}${u.platform ? `, ${esc(u.platform)}` : ""}` : `Joined ${day(u.joined)}`}</span>
        ${u.joined ? `<span class="muted">${Number(u.tokens_month) ? `AI: ${plural(u.requests_today, "request")} today, ${short(u.tokens_month)} tokens in 30 days` : "No AI used in 30 days"}</span>` : ""}
        ${tags.length ? `<span class="adm-tags">${tags.map(([k, t]) => `<span class="adm-pill ${k}">${t}</span>`).join("")}</span>` : ""}
      </div>
      <div class="adm-side">
        ${
          u.owner
            ? '<span class="adm-pill now">Owner</span>'
            : `<div class="adm-seg" role="group" aria-label="Account of ${esc(u.email)}">
          ${["free", "pro"].map((p) => `<button data-plan="${p}" class="${u.plan === p ? "on" : ""}" aria-pressed="${u.plan === p}" ${list.busy ? "disabled" : ""}>${p === "pro" ? "Pro" : "Free"}</button>`).join("")}</div>`
        }
        <button class="secondary adm-go" data-open aria-label="Open ${esc(u.email)}">Open</button>
      </div>
    </li>`;
  }

  function renderUsers(focus) {
    const box = $("u-list");
    if (!box) return;
    box.innerHTML = `
      ${
        list.rows.length
          ? `<ul class="adm-list">${list.rows.map(userHtml).join("")}</ul>`
          : `<p class="muted">${list.search ? "No user has this in the email." : list.show === "problems" ? "Nobody had a problem in the last 24 hours." : list.show === "all" ? "No users yet." : "Nobody."}</p>`
      }
      <div class="adm-note">${banner(list.note)}</div>
      ${list.rows.length < list.total ? `<div class="btn-row" style="margin-top:14px;"><button class="secondary" id="u-more">Show more (${list.total - list.rows.length})</button></div>` : ""}`;
    const of = (b) => b.closest("[data-email]").dataset.email;
    box.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => setPlan(of(b), b.dataset.plan)));
    box.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openPage(`users/${encodeURIComponent(of(b))}`, true)));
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
      ui.st = (await call("setPlan", { user: email, plan })).state;
      if ($("c-totals")) renderTotals();
    } catch (e) {
      u.plan = before;
      list.note = { kind: "error", text: e.message };
    }
    list.busy = null;
    renderUsers({ email, plan });
  }

  // ---------------- questions marked as wrong ----------------
  const REASONS = {
    other_meaning: "Another meaning of the word", two_correct: "More than one answer is right", no_correct: "The right answer is wrong",
    no_error: "The sentence had no error", extra_error: "More than one error", wrong_marking: "Marked wrongly", unnatural: "Wrong or unnatural sentence",
    ambiguous: "Unclear question", audio: "Wrong or unclear audio", too_easy: "Gives the answer away", other: "Something else",
  };
  const PLACES = { today: "Today", exam: "Exam", mistakes: "Fix my mistakes", week: "Weekly task", check: "Retention check" };
  const TYPES = {
    intro: "word card", choose_meaning: "choose the meaning", choose_word: "choose the word", dictation: "type what you hear", listen_meaning: "listen, choose the meaning",
    listen_gap: "listen, type the word", recall_cued: "type the word, with help", recall_free: "type the word", copy: "type it again", send: "which would you send?", spot: "find the wrong word",
    write_text: "short text", definitions: "word meanings", mcq: "multiple choice", error_correction: "error correction", writing: "free writing", fix_choice: "choose the right option",
    fix_sentence: "correct the sentence", reading_mcq: "reading, multiple choice", reading_tfng: "reading, true or false", task_writing: "writing task", task_speaking: "speaking task",
  };
  const rep = { show: "open", list: null, total: 0 };
  // What a report says, once for the page and once for Claude.
  const repLines = (x) => {
    const q = x.question || {};
    return [
      ["Word", x.word], ["Meaning studied", x.meaning], ["Task", q.situation], ["Sentence", q.sentence], ["Shown as", q.gap],
      ["Options", (q.options || []).join(" | ")], ["Right answer", q.right], ["Better word", q.better], ["Explanation", q.why],
      ["User's answer", x.answer], ["Result", x.result === "idk" ? "did not know it" : x.result], ["User's note", x.note],
    ].filter(([, v]) => v);
  };
  const repKind = (x) => `${PLACES[x.place] || x.place}${x.type ? `, ${TYPES[x.type] || x.type.replace(/_/g, " ")}` : ""}`;
  const forClaude = (list) =>
    `${list.length === 1 ? "A question" : `${list.length} questions`} of my app Vomemocab ${list.length === 1 ? "was" : "were"} reported as wrong. Find the cause, fix it and make sure it does not happen again.\n\n` +
    list.map((x) => [`REPORT ${x.id}: ${REASONS[x.reason] || x.reason}`, `Where: ${repKind(x)} (${x.lang === "de" ? "German" : "English"}, app version ${x.version || "?"}, ${x.at.slice(0, 16).replace("T", " ")} UTC${x.model ? `, ${x.model}` : ""})`, ...repLines(x).map(([k, v]) => `${k}: ${v}`)].join("\n")).join("\n\n");

  async function openReports() {
    rep.list = null;
    renderReports();
    await loadReports();
  }
  async function loadReports(more) {
    const page = location.hash;
    try {
      const r = await call("reports", { show: rep.show, off: more ? rep.list.length : 0 });
      if (location.hash !== page) return;
      rep.list = more ? [...rep.list, ...r.reports.filter((x) => !rep.list.some((y) => y.id === x.id))] : r.reports;
      rep.total = r.total;
      if (rep.show === "open") countReports(r.total);
      renderReports();
    } catch (e) {
      if (location.hash === page) renderReports(e.message);
    }
  }
  function countReports(n) {
    ui.st.reports = n;
    const b = $("rep-count");
    if (b) Object.assign(b, { hidden: !n, textContent: n });
  }
  function renderReports(error) {
    const box = $("c-reports");
    if (!box) return;
    const l = rep.list;
    const open = rep.show === "open";
    const item = (x) => `
      <li class="adm-rep" data-id="${x.id}">
        <div class="adm-rep-head"><strong>${esc(REASONS[x.reason] || x.reason)}</strong><small>${esc(repKind(x))}</small></div>
        <dl>${repLines(x).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        <p class="adm-rep-from">${mail(x.email || "")}, ${when(x.at)}, version ${esc(x.version || "?")}${x.platform ? ` on ${esc(x.platform)}` : ""}</p>
        <div class="btn-row"><button class="secondary" data-copy>Copy for Claude</button><button class="${open ? "primary" : "secondary"}" data-solve>${open ? "Mark as solved" : "Open again"}</button></div>
      </li>`;
    box.innerHTML = `
      <div class="adm-rep-top">
        <div class="adm-seg" role="group" aria-label="Which reports">
          <button data-show="open" class="${open ? "on" : ""}" aria-pressed="${open}">To check</button><button data-show="done" class="${open ? "" : "on"}" aria-pressed="${!open}">Solved</button>
        </div>
        ${l && l.length > 1 ? `<div class="btn-row"><button class="secondary" id="rep-copy">Copy all ${l.length} for Claude</button>${open ? `<button class="secondary" id="rep-all">Mark these as solved</button>` : ""}</div>` : ""}
      </div>
      ${error ? `<div class="banner error">${esc(error)}</div>` : ""}
      ${!l ? (error ? "" : `<p class="muted"><span class="spinner"></span> Loading…</p>`) : l.length ? `<ul class="adm-reps">${l.map(item).join("")}</ul>` : `<p class="muted">${open ? "Nothing to check. A report appears here when a user presses “Something is wrong with this question”." : "No solved reports yet."}</p>`}
      ${l && l.length < rep.total ? `<button class="secondary" id="rep-more">Show more (${rep.total - l.length})</button>` : ""}`;
    box.querySelectorAll("[data-show]").forEach((b) =>
      b.addEventListener("click", () => {
        rep.show = b.dataset.show;
        openReports();
      })
    );
    const copy = async (b, list) => {
      const label = b.textContent;
      try {
        await navigator.clipboard.writeText(forClaude(list));
        b.textContent = "Copied";
      } catch (e) {
        b.textContent = "Copying is not allowed here";
      }
      setTimeout(() => (b.textContent = label), 2000);
    };
    const solve = async (b, ids) => {
      b.disabled = true;
      try {
        const r = await call("solveReports", { ids, done: open });
        countReports(r.open);
        rep.list = rep.list.filter((x) => !ids.includes(x.id));
        rep.total -= ids.length;
        if (!rep.list.length && rep.total > 0) return loadReports();
        renderReports();
      } catch (e) {
        renderReports(e.message);
      }
    };
    box.querySelectorAll(".adm-rep").forEach((li) => {
      const x = l.find((y) => y.id === Number(li.dataset.id));
      li.querySelector("[data-copy]").addEventListener("click", (e) => copy(e.currentTarget, [x]));
      li.querySelector("[data-solve]").addEventListener("click", (e) => solve(e.currentTarget, [x.id]));
    });
    if ($("rep-copy")) $("rep-copy").addEventListener("click", (e) => copy(e.currentTarget, l));
    if ($("rep-all")) $("rep-all").addEventListener("click", (e) => solve(e.currentTarget, l.map((x) => x.id)));
    if ($("rep-more")) $("rep-more").addEventListener("click", () => loadReports(true));
  }

  // ---------------- one user ----------------
  const planOf = (id) => ui.st.plans.find((p) => p.id === id) || { features: {} };
  const planName = () => (ui.person.plan === "pro" ? "Pro" : "Free");
  const inPlan = (plan, f) => { const v = (planOf(plan).features || {})[f.id]; return v === undefined ? !f.page : v; };

  async function openPerson(email) {
    const page = location.hash;
    ui.person = null;
    log.lines = null;
    try {
      const r = await call("person", { user: email });
      if (location.hash !== page) return;
      ui.person = r.person;
    } catch (e) {
      if ($("person")) $("person").innerHTML = `<div class="banner error">${esc(e.message)}</div>`;
      return;
    }
    const p = ui.person;
    const d = p.devices[0];
    const seen = d ? `Last seen ${when(d.seen)}${d.platform ? `, ${esc(d.platform)}` : ""}` : p.lastLogin ? `Last login ${when(p.lastLogin)}` : "";
    $("person").innerHTML = `
      <button class="secondary adm-back" id="btn-back">${ARROW(0)}<span>All users</span></button>
      <h1 class="adm-email">${mail(p.email)}${p.owner ? ' <span class="adm-pill now">Owner</span>' : ""}</h1>
      <p class="muted">${p.joined ? `Joined on ${day(p.joined)}. ${seen}${seen ? "." : ""}` : "Has not logged in yet. What you set here counts from the first login."}</p>
      <div class="adm-grid">
        <div class="adm-col"><div class="card" id="c-access"></div></div>
        <div class="adm-col"><div class="card" id="c-use"></div><div class="card" id="c-list"></div><div class="card" id="c-form"></div></div>
      </div>
      <div class="card" id="c-log"></div>`;
    $("btn-back").addEventListener("click", () => openPage("users", true));
    renderAccess();
    renderUse();
    renderAll();
    renderLog();
    loadLog();
  }

  // ---- what this person may use
  function renderAccess(note, focus) {
    const p = ui.person;
    const card = $("c-access");
    if (p.owner) {
      card.innerHTML = `<div class="card-title-row"><h2>Access</h2></div><p>This is your own account. It always has every page and option, without a daily limit.</p>`;
      return;
    }
    const off = ui.saving ? "disabled" : "";
    const seg = (what, on, label, texts = ["Off", "On"]) =>
      `<div class="adm-seg small" role="group" aria-label="${esc(label)}">${[false, true].map((v) => `<button data-set="${what}" data-v="${v}" class="${v === on ? "on" : ""}" aria-pressed="${v === on}" ${off}>${texts[v ? 1 : 0]}</button>`).join("")}</div>`;
    const row = (f) => {
      const changed = p.can[f.id] !== inPlan(p.plan, f);
      return `<div class="adm-row ${changed ? "is-changed" : ""}"><span class="adm-plabel">${esc(f.label)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}${changed ? `<small>Changed: ${planName()} has it ${inPlan(p.plan, f) ? "on" : "off"}</small>` : ""}</span>${seg(f.id, p.can[f.id], f.label)}</div>`;
    };
    const fs = ui.st.features.filter((f) => !f.always);
    const P = planOf(p.plan);
    const x = p.access;
    const lim = (key, label, step) => `<div class="adm-row ${x[key] !== null ? "is-changed" : ""}"><label class="adm-plabel" for="lim-${key}">${label}<small>${planName()} has ${Number(P[key]).toLocaleString("en-US")}</small></label>
      <input type="number" min="0" step="${step}" id="lim-${key}" placeholder="${esc(P[key])}" value="${esc(x[key] === null ? "" : x[key])}" /></div>`;
    const any = x.paused || x.requests !== null || x.tokens !== null || fs.some((f) => p.can[f.id] !== inPlan(p.plan, f));
    card.innerHTML = `
      <div class="card-title-row"><h2>Access</h2></div>
      <p class="muted">The app of this person follows within a minute.</p>
      <div class="adm-row"><span class="adm-plabel" id="l-plan">Account</span>
        <div class="adm-seg small" role="group" aria-labelledby="l-plan">${["free", "pro"].map((v) => `<button data-plan="${v}" class="${p.plan === v ? "on" : ""}" aria-pressed="${p.plan === v}" ${off}>${v === "pro" ? "Pro" : "Free"}</button>`).join("")}</div></div>
      <div class="adm-row ${x.paused ? "is-changed" : ""}"><span class="adm-plabel">AI<small>Off: no AI at all. Words and progress still open.</small></span>${seg("ai", !x.paused, "AI")}</div>
      <h3>AI options</h3>
      ${fs.filter((f) => !f.page).map(row).join("")}
      <h3>Pages in the app</h3>
      ${fs.filter((f) => f.page).map(row).join("")}
      <h3>Daily limits</h3>
      ${lim("requests", "AI requests", 1)}
      ${lim("tokens", "Tokens", 1000)}
      <div class="adm-note">${banner(note)}</div>
      <div class="btn-row" style="margin-top:14px;"><button class="primary" id="btn-limits" disabled>Save limits</button>
        ${any ? `<button class="secondary" id="btn-asplan" ${off}>Set everything as in ${planName()}</button>` : ""}</div>`;
    const was = () => ["requests", "tokens"].some((k) => $(`lim-${k}`).value.trim() !== String(x[k] === null ? "" : x[k]));
    for (const k of ["requests", "tokens"]) {
      $(`lim-${k}`).addEventListener("input", () => ($("btn-limits").disabled = !was() || !!ui.saving));
      $(`lim-${k}`).addEventListener("keydown", (e) => e.key === "Enter" && !$("btn-limits").disabled && $("btn-limits").click());
    }
    $("btn-limits").addEventListener("click", () => setAccess({ requests: $("lim-requests").value.trim() || null, tokens: $("lim-tokens").value.trim() || null }, "#lim-requests"));
    if ($("btn-asplan"))
      $("btn-asplan").addEventListener("click", () => setAccess({ paused: false, requests: null, tokens: null, features: Object.fromEntries(fs.map((f) => [f.id, null])) }, `[data-plan="${p.plan}"]`));
    card.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => b.dataset.plan !== p.plan && setPersonPlan(b.dataset.plan)));
    card.querySelectorAll("[data-set]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.set;
        const on = b.dataset.v === "true";
        const at = `[data-set="${id}"][data-v="${on}"]`;
        if (id === "ai") return on === x.paused && setAccess({ paused: !on }, at);
        if (on === p.can[id]) return;
        const f = fs.find((y) => y.id === id);
        setAccess({ features: { [id]: on === inPlan(p.plan, f) ? null : on } }, at);
      })
    );
    if (focus && card.querySelector(focus)) card.querySelector(focus).focus({ preventScroll: true });
  }

  // The switch moves at once; if the server refuses, it moves back.
  async function change(now, ask, focus) {
    if (ui.saving) return;
    const before = JSON.parse(JSON.stringify(ui.person));
    const page = location.hash;
    now(ui.person);
    ui.saving = true;
    let note = null;
    const draw = () => {
      renderAccess(note, focus);
      renderUse();
      renderList();
      const el = document.querySelector(`#c-list ${focus}`);
      if (el && !el.disabled) el.focus({ preventScroll: true });
    };
    draw();
    try {
      take(await ask());
    } catch (e) {
      if (ui.person && ui.person.email === before.email) ui.person = before;
      note = { kind: "error", text: e.message };
    }
    ui.saving = false;
    if (location.hash === page && $("c-access")) draw();
  }
  function setAccess(c, focus) {
    const user = ui.person.email;
    return change(
      (p) => {
        if ("paused" in c) p.access.paused = c.paused;
        if ("own_only" in c) p.access.own_only = c.own_only;
        for (const k of ["requests", "tokens"]) if (k in c) p.access[k] = c[k];
        for (const [id, on] of Object.entries(c.features || {})) p.can[id] = on === null ? inPlan(p.plan, ui.st.features.find((f) => f.id === id)) : on;
      },
      () => call("setAccess", { user, change: c }),
      focus
    );
  }
  function setPersonPlan(plan) {
    const user = ui.person.email;
    return change((p) => (p.plan = plan), () => call("setPlan", { user, plan }), `[data-plan="${plan}"]`);
  }

  // ---- how much this person uses
  function renderUse() {
    const p = ui.person;
    const utc = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const by = Object.fromEntries(p.days.map((d) => [String(d.day).slice(0, 10), d]));
    const days = Array.from({ length: 30 }, (_, i) => Object.assign({ requests: 0, tokens: 0 }, by[utc(29 - i)], { day: utc(29 - i) }));
    const now = days[29];
    const top = Math.max(...days.map((d) => Number(d.tokens)));
    const sum = days.reduce((n, d) => n + Number(d.tokens), 0);
    const label = (d) => new Date(d.day + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    const meter = (name, used, limit) => {
      const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
      return `<div class="adm-meter"><span>${name}</span><b>${short(used)}${p.owner ? "" : ` <small>of ${short(limit)}</small>`}</b>${p.owner ? "" : `<i class="${pct >= 100 ? "full" : ""}"><u style="width:${pct}%"></u></i>`}</div>`;
    };
    const parts = Object.entries(p.byFeature || {}).map(([id, n]) => [(ui.st.features.find((f) => f.id === id) || { label: id }).label, Number(n)]).sort((a, b) => b[1] - a[1]);
    $("c-use").innerHTML = `
      <div class="card-title-row"><h2>Use</h2></div>
      <div class="adm-meters">${meter("Requests today", Number(now.requests), p.limits.requests)}${meter("Tokens today", Number(now.tokens), p.limits.tokens)}</div>
      ${
        sum
          ? `<h3>Tokens per day <small>30 days: ${short(sum)}</small></h3>
             <div class="adm-chart" role="img" aria-label="Tokens per day in the last 30 days. Highest: ${short(top)}. Together: ${short(sum)}.">
               <span class="adm-peak">${short(top)}</span>
               <div class="adm-cols">${days.map((d, i) => `<div class="adm-colm" data-i="${i}"><i style="height:${Number(d.tokens) ? Math.max(3, (Number(d.tokens) / top) * 100) : 0}%"></i></div>`).join("")}</div>
               <div class="adm-axis"><span>${label(days[0])}</span><span>${label(days[29])}</span></div>
               <div class="adm-tip" hidden></div>
             </div>
             <h3>What it was used for</h3>
             <ul class="adm-parts">${parts.map(([name, n]) => `<li><span>${esc(name)}</span><b>${short(n)}</b><i><u style="width:${Math.max(1, Math.round((n / parts[0][1]) * 100))}%"></u></i></li>`).join("")}</ul>`
          : `<p class="muted" style="margin-top:12px;">No AI used in 30 days.</p>`
      }
      ${p.devices.length ? `<h3>Devices</h3><ul class="adm-devices">${p.devices.map((d) => `<li><span>${esc(d.platform || "Device")}</span><span class="muted">version ${esc(d.version || "?")}, ${when(d.seen)}</span></li>`).join("")}</ul>` : ""}`;
    const chart = $("c-use").querySelector(".adm-chart");
    if (!chart) return;
    const tip = chart.querySelector(".adm-tip");
    const show = (e) => {
      const c = e.target.closest("[data-i]");
      chart.querySelectorAll(".on").forEach((x) => x.classList.remove("on"));
      tip.hidden = !c;
      if (!c) return;
      c.classList.add("on");
      const d = days[c.dataset.i];
      tip.textContent = `${label(d)}: ${plural(d.requests, "request")}, ${plural(d.tokens, "token")}`;
      const x = c.offsetLeft + c.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(x, tip.offsetWidth / 2), chart.clientWidth - tip.offsetWidth / 2)}px`;
    };
    chart.addEventListener("pointermove", show);
    chart.addEventListener("pointerdown", show);
    chart.addEventListener("pointerleave", () => show({ target: chart }));
  }

  // ---- the activity log of this person's app
  const log = { lines: null, bad: false, busy: false, note: null };
  const isBad = (l) => l.level === "error" || l.level === "warn";
  async function loadLog() {
    const user = ui.person.email;
    log.busy = true;
    log.note = null;
    renderLog();
    try {
      const r = await call("logs", { user });
      if (!ui.person || ui.person.email !== user) return;
      log.lines = r.lines;
    } catch (e) {
      log.note = { kind: "error", text: e.message };
    }
    log.busy = false;
    if ($("c-log")) renderLog();
  }
  function renderLog() {
    const all = log.lines || [];
    const bad = all.filter(isBad);
    const lines = log.bad ? bad : all;
    const names = Object.fromEntries(ui.person.devices.map((d) => [d.id, d.platform]));
    const several = new Set(all.map((l) => l.device)).size > 1;
    let last = "";
    const row = (l) => {
      const d = day(l.at);
      const head = d !== last ? `<div class="adm-day">${d === day(Date.now()) ? "Today" : d}</div>` : "";
      last = d;
      const line = `<span class="log-time">${new Date(l.at).toLocaleTimeString("en-GB")}</span><span class="log-badge log-badge-${l.level}">${l.level.toUpperCase()}</span><span class="log-source">${esc(l.source)}</span><span class="log-msg">${esc(l.message)}</span>${several ? `<span class="adm-dev">${esc(names[l.device] || "Other device")}</span>` : ""}`;
      return `${head}${l.detail ? `<details class="log-row log-${l.level}"><summary class="log-head">${line}<span class="log-expand">details</span></summary><pre class="log-detail">${esc(l.detail)}</pre></details>` : `<div class="log-row log-${l.level}"><div class="log-head">${line}</div></div>`}`;
    };
    $("c-log").innerHTML = `
      <div class="card-title-row"><h2>Activity log</h2></div>
      <p class="muted">What ${ui.person.owner ? "your app" : "the app of this person"} did in the last 30 days, newest first.</p>
      ${
        !log.lines
          ? log.note ? "" : `<p class="muted"><span class="spinner"></span> Loading…</p>`
          : `<div class="adm-logbar">
              <div class="adm-seg small" role="group" aria-label="Show">${[[false, `Everything (${all.length})`], [true, `Problems (${bad.length})`]].map(([v, t]) => `<button data-bad="${v}" class="${v === log.bad ? "on" : ""}" aria-pressed="${v === log.bad}">${t}</button>`).join("")}</div>
              <div class="btn-row"><button class="secondary" id="log-again" ${log.busy ? "disabled" : ""}>${log.busy ? '<span class="spinner"></span> Loading…' : "Refresh"}</button>
              ${lines.length ? `<button class="secondary" id="log-copy">Copy all</button>` : ""}</div></div>
             ${
               lines.length
                 ? `<div class="log-list adm-log" tabindex="0" aria-label="Activity log">${lines.map(row).join("")}</div>`
                 : `<p class="muted">${all.length ? "No problems." : "Nothing yet. The log arrives when this person uses version 36 or newer and is logged in."}</p>`
             }`
      }
      <div class="adm-note">${banner(log.note)}</div>`;
    $("c-log").querySelectorAll("[data-bad]").forEach((b) =>
      b.addEventListener("click", () => {
        log.bad = b.dataset.bad === "true";
        renderLog();
        $("c-log").querySelector(`[data-bad="${log.bad}"]`).focus({ preventScroll: true });
      })
    );
    if ($("log-again")) $("log-again").addEventListener("click", loadLog);
    if ($("log-copy"))
      $("log-copy").addEventListener("click", async () => {
        const p = ui.person;
        const text = [`Vomemocab activity log of ${p.email} (${planName()}), ${new Date().toISOString()}`, `Devices: ${p.devices.map((d) => `${d.platform} v${d.version}`).join(", ") || "none"}`, ""]
          .concat(lines.map((l) => `[${l.at}] ${l.level.toUpperCase()} (${l.source}${several ? `, ${names[l.device] || "other device"}` : ""}) ${l.message}${l.detail ? `\n    ${l.detail.replace(/\n/g, "\n    ")}` : ""}`))
          .join("\n");
        try {
          await navigator.clipboard.writeText(text);
          $("log-copy").textContent = "Copied";
        } catch (e) {
          log.note = { kind: "error", text: "The browser did not allow copying." };
          renderLog();
        }
      });
  }

  // ---- plans ----
  function renderPlans(note, draft) {
    const { plans, features, totals } = ui.st;
    const P = draft || Object.fromEntries(plans.map((p) => [p.id, p]));
    const cost = (id) => (totals.byFeature && Number(totals.byFeature[id])) || 0;
    const num = (key, label, step) => `<div class="adm-prow"><span class="adm-plabel" id="l-${key}">${label}</span>
        ${["free", "pro"].map((id) => `<input type="number" min="0" step="${step}" id="p-${id}-${key}" aria-labelledby="h-${id} l-${key}" value="${esc(P[id][key])}" />`).join("")}</div>`;
    const row = (f) => `<div class="adm-prow"><span class="adm-plabel" id="l-${f.id}">${esc(f.label)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}${cost(f.id) ? `<small>${short(cost(f.id))} tokens in 30 days</small>` : ""}</span>
        ${["free", "pro"]
          .map((id) =>
            f.always
              ? `<span class="adm-always">always</span>`
              : `<label class="adm-check"><input type="checkbox" id="p-${id}-f-${f.id}" aria-labelledby="h-${id} l-${f.id}" ${((P[id].features || {})[f.id] ?? !f.page) ? "checked" : ""} /></label>`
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
        ${shown.filter((f) => !f.always && !f.page).map(row).join("")}
        ${shown.filter((f) => f.always).map(row).join("")}
        <h2>Pages in the app</h2>
        ${shown.filter((f) => f.page).map(row).join("")}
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

  // ---------------- AI setup: the instructions of all other users ----------------
  const LEARN = [["en", "English"], ["de", "German"]];
  const OWN = window.VOMEMOCAB_PROMPTS || { en: [], de: [] }; // the app's own texts
  const GROUPS = [
    ["Study sheets", /^sheet$/],
    ["Exams", /^(exam_|grading)/],
    ["Today and Progress", /^(today_|practice_|problem_word)/],
    ["This week", /^use_/],
    ["Marking", /^writing_/],
    ["New mistakes", /^mistakes?_/],
    ["Words", /^(word_value|register_)/],
    ["Chat", /^chat$/],
  ];
  const setup = { lang: "en", rows: null, drafts: {}, open: new Set(), ask: null, busy: null, notes: {} };
  // A short mark of a text, to see whether the app's own text has changed since.
  const mark = (t) => {
    let h = 5381;
    for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0;
    return h.toString(36);
  };
  const at = (key) => `${setup.lang}/${key}`;
  const savedText = (key) => setup.rows.find((r) => r.lang === setup.lang && r.key === key);
  const ownText = (key) => (OWN[setup.lang].find((x) => x.key === key) || { text: "" }).text;
  const textOf = (key) => (savedText(key) || { text: ownText(key) }).text;

  async function openSetup() {
    $("c-notes").hidden = $("c-prompts").hidden = true;
    $("c-lang").innerHTML = `<p class="muted"><span class="spinner"></span> Loading…</p>`;
    try {
      setup.rows = (await call("prompts")).prompts;
    } catch (e) {
      if ($("c-lang")) $("c-lang").innerHTML = banner({ kind: "error", text: e.message });
      return;
    }
    if ($("c-prompts")) renderSetup();
  }

  function renderSetup(focus) {
    const changed = (l) => setup.rows.filter((r) => r.lang === l).length;
    $("c-lang").innerHTML = `
      <div class="adm-row adm-first"><span class="adm-plabel" id="l-lang">For people who learn<small>Each language has its own texts.</small></span>
        <div class="adm-seg" role="group" aria-labelledby="l-lang">${LEARN.map(([id, name]) => `<button data-lang="${id}" class="${setup.lang === id ? "on" : ""}" aria-pressed="${setup.lang === id}">${name}</button>`).join("")}</div></div>
      ${LEARN.some(([l]) => changed(l)) ? `<p class="muted adm-hint">Changed texts: ${LEARN.map(([l, n]) => `${n} ${changed(l)}`).join(", ")}</p>` : ""}`;
    $("c-lang").querySelectorAll("[data-lang]").forEach((b) =>
      b.addEventListener("click", () => {
        setup.lang = b.dataset.lang;
        setup.ask = null;
        renderSetup(`[data-lang="${setup.lang}"]`);
      })
    );
    $("c-notes").hidden = $("c-prompts").hidden = false;
    $("c-notes").innerHTML = `
      <div class="card-title-row"><h2>Standing notes to the AI</h2></div>
      <p class="muted">The AI reads them with every study sheet, exam, correction and chat of these users.</p>
      ${editorHtml("notes", "Standing notes", setup.lang === "de" ? "e.g. Many users live in Germany. Prefer everyday and office German." : "e.g. Prefer British spelling. Keep explanations short.")}`;
    $("c-prompts").innerHTML = `
      <div class="card-title-row"><h2>Request instructions</h2></div>
      <p class="muted">What the AI is told for each kind of request. Keep names like <em>corrected</em> or <em>otherIssues</em> as they are: the app finds the parts of the answer by them.</p>
      ${GROUPS.map(([name, re]) => {
        const items = OWN[setup.lang].filter((x) => re.test(x.key));
        return items.length ? `<h3>${name}</h3>${items.map(itemHtml).join("")}` : "";
      }).join("")}`;
    for (const card of [$("c-notes"), $("c-prompts")]) wireSetup(card);
    if (focus) {
      const el = document.querySelector(focus);
      if (el) el.focus({ preventScroll: true });
    }
  }

  const dirty = (key) => setup.drafts[at(key)] !== undefined && setup.drafts[at(key)].trim() !== textOf(key).trim();
  function pillHtml(key) {
    return dirty(key) ? '<span class="adm-pill mid">Not saved</span>' : savedText(key) ? '<span class="adm-pill now">Changed</span>' : '<span class="adm-pill plain">App\'s own text</span>';
  }
  function itemHtml(x) {
    return `<details class="adm-prompt" data-key="${x.key}" ${setup.open.has(x.key) ? "open" : ""}><summary><strong>${esc(x.label)}</strong><span data-pill>${pillHtml(x.key)}</span></summary>${editorHtml(x.key, x.label)}</details>`;
  }
  function editorHtml(key, label, example) {
    const row = savedText(key);
    const busy = setup.busy === at(key);
    const text = setup.drafts[at(key)] !== undefined ? setup.drafts[at(key)] : textOf(key);
    const newer = row && key !== "notes" && row.base && row.base !== mark(ownText(key));
    return `<div class="adm-edit" data-edit="${key}">
      ${newer ? `<div class="banner info"><span>The app's own text has changed since you saved yours. Reset to see the new one.</span></div>` : ""}
      <textarea rows="${key === "notes" ? 3 : 8}" aria-label="${esc(label)}" ${example ? `placeholder="${esc(example)}"` : ""} ${busy ? "disabled" : ""}>${esc(text)}</textarea>
      ${
        setup.ask === at(key)
          ? `<div class="adm-ask"><span>${key === "notes" ? "Delete these notes?" : "Bring back the app's own text? Yours is deleted."}</span>
               <button class="danger" data-act="yes">${key === "notes" ? "Delete" : "Reset"}</button><button class="secondary" data-act="no">Keep mine</button></div>`
          : `<div class="btn-row"><button class="primary" data-act="save" ${busy || !dirty(key) ? "disabled" : ""}>${busy ? '<span class="spinner"></span> Saving…' : "Save for all users"}</button>
               ${row ? `<button class="secondary" data-act="reset" ${busy ? "disabled" : ""}>${key === "notes" ? "Delete" : "Reset to the app's own text"}</button>` : ""}
               <button class="secondary" data-act="undo" ${dirty(key) && !busy ? "" : "hidden"}>Undo changes</button></div>`
      }
      <div class="adm-note">${banner(setup.notes[at(key)])}</div>
    </div>`;
  }
  const grow = (ta) => {
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight + 4, Math.round(innerHeight * 0.62))}px`;
  };
  function redraw(key, focus) {
    const box = document.querySelector(`[data-edit="${key}"]`);
    if (!box) return;
    const x = OWN[setup.lang].find((y) => y.key === key);
    const old = box.closest("details");
    const holder = document.createElement("div");
    holder.innerHTML = editorHtml(key, x ? x.label : "Standing notes", box.querySelector("textarea").placeholder);
    box.replaceWith(holder.firstElementChild);
    if (old) old.querySelector("[data-pill]").innerHTML = pillHtml(key);
    wireEditor(document.querySelector(`[data-edit="${key}"]`));
    const el = focus && document.querySelector(`[data-edit="${key}"] ${focus}`);
    if (el) el.focus({ preventScroll: true });
  }
  function wireSetup(card) {
    card.querySelectorAll("[data-edit]").forEach(wireEditor);
    card.querySelectorAll("details").forEach((d) =>
      d.addEventListener("toggle", () => {
        setup.open[d.open ? "add" : "delete"](d.dataset.key);
        if (d.open) grow(d.querySelector("textarea"));
      })
    );
  }
  function wireEditor(box) {
    const key = box.dataset.edit;
    const ta = box.querySelector("textarea");
    if (ta.offsetParent) grow(ta);
    ta.addEventListener("input", () => {
      setup.drafts[at(key)] = ta.value;
      delete setup.notes[at(key)];
      const d = dirty(key);
      if (box.querySelector('[data-act="save"]')) box.querySelector('[data-act="save"]').disabled = !d || !ta.value.trim();
      if (box.querySelector('[data-act="undo"]')) box.querySelector('[data-act="undo"]').hidden = !d;
      box.querySelector(".adm-note").innerHTML = "";
      const pill = box.closest("details");
      if (pill) pill.querySelector("[data-pill]").innerHTML = pillHtml(key);
    });
    box.querySelectorAll("[data-act]").forEach((b) =>
      b.addEventListener("click", () => {
        const what = b.dataset.act;
        if (what === "undo") {
          delete setup.drafts[at(key)];
          return redraw(key, "textarea");
        }
        if (what === "reset" || what === "no") {
          setup.ask = what === "reset" ? at(key) : null;
          return redraw(key, `[data-act="${what === "reset" ? "no" : "reset"}"]`);
        }
        savePrompt(key, what === "yes" ? "" : ta.value.trim());
      })
    );
  }
  async function savePrompt(key, text) {
    const lang = setup.lang;
    const id = at(key);
    setup.ask = null;
    setup.busy = id;
    if (text) setup.drafts[id] = text;
    redraw(key);
    try {
      setup.rows = (await call("savePrompt", { lang, key, text, base: key === "notes" ? "" : mark(ownText(key)) })).prompts;
      delete setup.drafts[id];
      setup.notes[id] = { kind: "success", text: text ? "Saved. The apps follow within a minute." : key === "notes" ? "Deleted." : "The app's own text is back." };
    } catch (e) {
      setup.notes[id] = { kind: "error", text: e.message };
    }
    setup.busy = null;
    if (!$("c-prompts") || setup.lang !== lang) return;
    renderSetup(`[data-edit="${key}"] textarea`);
  }

  // The list follows what happens with the keys while the page is open.
  setInterval(async () => {
    if (!session || !ui.st || ui.page !== "keys" || ui.busy || ui.ask || document.visibilityState !== "visible") return;
    const before = ui.st;
    try {
      const st = await call("state");
      if (ui.st !== before || ui.busy || ui.ask || ui.page !== "keys") return;
      ui.st = st;
      if (!$("c-list")) return;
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
