window.Views = window.Views || {};

// Settings: pick an AI company, paste its key, load that company's real model
// list, pick a model, and verify the connection before the light goes green.
window.Views.setup = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view";
    root.appendChild(container);

    const providers = await window.api.listProviders();
    const withKeys = await window.api.providersWithKeys();
    const cfg = await window.api.aiConfig();
    const capture = await window.api.captureGet();
    const pron = await window.api.pronSettings();
    const todaySet = await window.api.todayGetSettings();
    const voices = window.api.voiceStatus ? await window.api.voiceStatus() : [];
    const account = window.api.accountStatus ? await window.api.accountStatus() : { available: false };

    const state = {
      providers,
      withKeys,
      cfg,
      capture,
      pron,
      voices,
      account,
      login: { email: account.email || "", sent: false, msg: account.ended ? { kind: "info", text: ENDED } : null },
      today: todaySet || {},
      listenAccent: (todaySet && todaySet.listenAccent) || "en_US",
      selectedProviderId: cfg.providerId || (account.signedIn ? "vomemocab" : providers.find((x) => !x.noKey).id),
      models: [],
      loadingModels: false,
      freeOnly: false,
      pickModel: null,
      error: null,
      notice: null,
    };

    render(container, ctx, state);
    // v32: the account card's "saved" line follows the sync.
    if (window.api.onAccountStatus) {
      window.api.onAccountStatus(async (st) => {
        const before = state.account;
        state.account = st;
        // The owner switched own API keys on or off: the AI card looks different then.
        if (before.ownKey !== st.ownKey) {
          state.cfg = await window.api.aiConfig();
          Object.assign(state, { models: [], error: null, notice: null, selectedProviderId: state.cfg.providerId || "vomemocab" });
          if (container.isConnected) return render(container, ctx, state);
        }
        const line = container.querySelector("#acc-sync");
        if (line) line.innerHTML = syncLine(ctx, st);
        const plan = container.querySelector("#acc-plan");
        if (plan) plan.innerHTML = planHtml(ctx, st);
      });
    }
    if (account.signedIn && window.api.accountPlan) window.api.accountPlan().catch(() => {});
  },
};

// v32: when this device was last in step with the account.
function syncLine(ctx, a) {
  if (a.syncing) return `<span class="spinner"></span> Syncing…`;
  if (a.syncError) return ctx.esc(a.syncError);
  if (!a.lastSync) return "Not synced yet.";
  const mins = Math.round((Date.now() - new Date(a.lastSync).getTime()) / 60000);
  return mins < 1 ? "Synced just now." : mins < 60 ? `Synced ${mins} min ago.` : `Synced ${ctx.formatDate(a.lastSync)}.`;
}

// v34: Free or Pro, and how much of today's AI is used.
function planHtml(ctx, a) {
  const p = a.plan;
  if (a.owner) return `<span class="acc-tag pro">Owner account</span><div class="acc-use"><span class="muted">Every page and option, without a daily limit.</span></div>`;
  if (a.signedIn && a.paused) return `<div class="banner error" style="margin-top:12px;">The AI is switched off for your account.</div>`;
  if (!p) return "";
  const today = p.day === new Date().toISOString().slice(0, 10);
  const part = (used, limit) => (limit > 0 ? used / limit : 1);
  const share = today ? Math.min(1, Math.max(part(p.used.requests, p.limits.requests), part(p.used.tokens, p.limits.tokens))) : 0;
  const pct = Math.round(share * 100);
  const d = new Date();
  const again = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return `<span class="acc-tag ${p.id === "pro" ? "pro" : ""}">${p.id === "pro" ? "Pro account" : "Free account"}</span>
    <div class="acc-use">
      <div class="acc-bar" role="img" aria-label="${pct}%"><i style="width:${pct}%"></i></div>
      <span class="muted">${pct >= 100 ? `All of today's AI is used. It starts again at ${again}.` : `AI used today: ${pct}%`}</span>
    </div>`;
}

// v49: after a login with a code the user chooses a password; from then on he
// logs in with it.
const ENDED = "You were logged out on this device. Log in again.";
const passwordField = (id, label, kind) => `<div class="field acc-field"><label for="${id}">${label}</label>
    <div class="acc-pw"><input id="${id}" type="password" autocomplete="${kind}" autocapitalize="off" spellcheck="false" maxlength="72" />
      <button type="button" class="secondary acc-show" data-show="${id}" aria-pressed="false">Show</button></div></div>`;

function accountCardHtml(ctx, state) {
  const a = state.account || {};
  if (!a.available) return "";
  const L = state.login;
  const msg = `<div id="acc-msg" style="margin-top:10px;">${L.msg ? `<div class="banner ${L.msg.kind}">${ctx.esc(L.msg.text)}</div>` : ""}</div>`;
  if (a.signedIn) {
    const first = !a.hasPassword;
    if (a.askPassword || L.newPassword)
      return `<div class="card acc-card">
      <div class="card-title-row"><h2>${first ? "Choose a password" : "New password"}</h2></div>
      <p class="muted" style="margin-bottom:12px;">From now on you log in with your email and this password. Your other devices may ask for it once.</p>
      <form id="acc-pw-form">
        <input type="text" autocomplete="username" value="${ctx.esc(a.email || "")}" hidden />
        ${passwordField("acc-new", "Password (at least 8 characters)", "new-password")}
        <div class="btn-row"><button type="submit" class="primary" id="btn-acc-pw-save">Save password</button>
          <button type="button" class="secondary" id="btn-acc-pw-later">${first ? "Later" : "Cancel"}</button></div>
      </form>
      ${msg}
    </div>`;
    return `<div class="card acc-card">
      <div class="card-title-row"><h2>Account</h2></div>
      <p>Logged in as <strong data-i18n-skip>${ctx.esc(a.email || "")}</strong></p>
      <p class="muted" id="acc-sync" style="margin-top:4px;">${syncLine(ctx, a)}</p>
      <div id="acc-plan">${planHtml(ctx, a)}</div>
      <div class="btn-row" style="margin-top:12px;">
        <button class="secondary" id="btn-acc-sync">Sync now</button>
        <button class="secondary" id="btn-acc-pw">${first ? "Choose a password" : "Change password"}</button>
        <button class="secondary" id="btn-acc-out">Log out</button>
      </div>
      ${msg}
    </div>`;
  }
  return `<div class="card acc-card">
    <div class="card-title-row"><h2>Account</h2></div>
    <p class="muted" style="margin-bottom:12px;">Log in to keep your words, exams and progress in your account and use them on every device.</p>
    ${
      L.sent
        ? `<p style="margin-bottom:10px;">We sent a code to <strong data-i18n-skip>${ctx.esc(L.email)}</strong>.</p>
           <div class="field" style="max-width:280px;"><label for="acc-code">Code</label>
             <input id="acc-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" /></div>
           <div class="btn-row"><button class="primary" id="btn-acc-verify">Log in</button>
             <button class="secondary" id="btn-acc-back">Use another email</button></div>
           <p class="field-hint">While you are logged in, the app's activity log is sent to us, so we can find out why something failed.</p>`
        : `<form id="acc-form">
             <div class="field acc-field"><label for="acc-email">Email</label>
               <input id="acc-email" type="text" inputmode="email" autocomplete="username" autocapitalize="off" spellcheck="false" value="${ctx.esc(L.email || "")}" /></div>
             ${passwordField("acc-password", "Password", "current-password")}
             <div class="btn-row"><button type="submit" class="primary" id="btn-acc-login">Log in</button></div>
           </form>
           <div class="acc-code-way"><p>First time here, or password forgotten?</p>
             <button class="secondary" id="btn-acc-send">Send me a code</button></div>`
    }
    ${msg}
  </div>`;
}

function providerById(state, id) {
  return state.providers.find((p) => p.id === id);
}

// A small set of combinations that are rarely claimed by other software.
const HOTKEY_PRESETS = [
  { value: "CommandOrControl+Q", label: "Ctrl + Q" },
  { value: "CommandOrControl+Shift+A", label: "Ctrl + Shift + A" },
  { value: "CommandOrControl+Shift+D", label: "Ctrl + Shift + D" },
  { value: "CommandOrControl+Shift+V", label: "Ctrl + Shift + V" },
  { value: "CommandOrControl+Alt+W", label: "Ctrl + Alt + W" },
  { value: "Alt+Shift+A", label: "Alt + Shift + A" },
];

function captureHotkeyOptions(current) {
  const presets = HOTKEY_PRESETS.slice();
  if (!presets.some((p) => p.value === current)) {
    presets.unshift({ value: current, label: current.replace("CommandOrControl", "Ctrl") });
  }
  return presets
    .map((p) => `<option value="${p.value}" ${p.value === current ? "selected" : ""}>${p.label}</option>`)
    .join("");
}

// Options for the model drop-down. When the provider says which models are free
// (OpenRouter), free ones are listed first in their own group.
function modelOptionsHtml(ctx, state, freeCount) {
  const current = state.pickModel || state.cfg.modelId;
  const opt = (m) => {
    const size = m.contextLength ? ` · ${Math.round(m.contextLength / 1000)}k` : "";
    const tag = m.free ? (m.freeNote ? "FREE TIER · " : "FREE · ") : "";
    return `<option value="${ctx.esc(m.id)}" ${m.id === current ? "selected" : ""}>${ctx.esc(tag + m.label + size)}</option>`;
  };
  const free = state.models.filter((m) => m.free);
  const paid = state.models.filter((m) => !m.free);
  if (!freeCount) return state.models.map(opt).join("");
  if (state.freeOnly) return free.map(opt).join("");
  return (
    `<optgroup label="${free.every((m) => m.freeNote) ? "Free tier — daily limits apply" : "Free — no credit needed"} (${free.length})">${free.map(opt).join("")}</optgroup>` +
    `<optgroup label="Paid (${paid.length})">${paid.map(opt).join("")}</optgroup>`
  );
}

function render(container, ctx, state) {
  const own = state.account.ownKey !== false; // v41: own API keys can be switched off for an account
  if (!own) state.selectedProviderId = "vomemocab";
  const p = providerById(state, state.selectedProviderId);
  const hasKey = state.withKeys.includes(p.id);
  const isActive = state.cfg.providerId === p.id && state.cfg.modelId;
  const freeCount = state.models.filter((m) => m.free).length;

  const L = window.LANG;
  const WEB = !!window.api.isWeb; // v31: the phone app
  const voice = (state.voices || [])[0];
  const needVoice = !WEB && L.code !== "en" && voice && !voice.installed;
  const voiceBlock = needVoice
    ? `<div class="lang-voice" id="voice-box">
         ${
           voice.needsUpdate
             ? `<p><strong>The ${ctx.esc(voice.label)} voice needs a quick update.</strong> The copy on this PC is a newer format that the app's voice engine cannot read, so it stopped with an error. Download the compatible copy once (about ${voice.sizeMB} MB).</p>`
             : `<p><strong>The ${ctx.esc(voice.label)} voice is not on this PC yet.</strong> It reads words and sentences aloud
         for pronunciation and listening practice. It is downloaded once (about ${voice.sizeMB} MB) and then works offline.</p>`
         }
         <div class="btn-row"><button class="primary" id="btn-voice" data-voice="${ctx.esc(voice.id)}">${voice.needsUpdate ? "Update" : "Download"} the ${ctx.esc(voice.label)} voice</button>
         <span class="text-muted" id="voice-msg"></span></div>
         <div class="lang-voice-bar" hidden><i style="width:0%"></i></div>
       </div>`
    : "";
  container.innerHTML = `
    <h1>Settings</h1>

    ${accountCardHtml(ctx, state)}

    ${window.Tutorial ? window.Tutorial.cardHtml() : ""}

    <div class="card lang-card">
      <div class="card-title-row"><h2>Language</h2></div>
      <div class="lang-grid">
        <div class="field">
          <label>Language you are learning</label>
          <div class="lang-options">
            ${(L.languages || [])
              .map(
                (l) => `<button class="lang-opt ${l.active ? "on" : ""}" data-lang="${l.code}" ${l.active ? 'aria-pressed="true"' : ""}>
                  <b class="lang-code">${l.code.toUpperCase()}</b>
                  <span class="lang-name">${ctx.esc(l.name)} ${l.native && l.native !== window.t(l.name) ? `<small data-i18n-skip>${ctx.esc(l.native)}</small>` : ""}</span>
                  <span class="lang-state">${l.active ? "Learning now" : l.started ? "Has your words" : "Start fresh"}</span>
                  <span class="lang-exam">Exam reference: ${ctx.esc(l.exam)}</span>
                </button>`
              )
              .join("")}
          </div>
          <p class="field-hint">Each language keeps its own words, study sheets, exams, mistakes, progress and practice
          settings — they never mix. Switching restarts the app in that language. Your AI model and keys are shared.</p>
          <p class="text-muted" id="lang-msg"></p>
        </div>
        <div class="field">
          <label for="ui-lang">App language (menus and explanations)</label>
          <select id="ui-lang">${(L.uiLanguages || [{ code: "en", native: "English" }])
            .map((u) => `<option value="${u.code}" ${u.code === (L.ui || "en") ? "selected" : ""} data-i18n-skip>${ctx.esc(u.native)}</option>`)
            .join("")}</select>
          <p class="field-hint">Menus, buttons and the AI's explanations use this language. It is shared by every language you learn. Changing it restarts the app.</p>
          <p class="text-muted" id="ui-lang-msg"></p>
        </div>
      </div>
      ${voiceBlock}
    </div>

    <div class="card">
      <div class="card-title-row"><h2>AI model</h2></div>
      ${
        own
          ? `<p class="muted" style="margin-bottom:14px;">
        Choose which AI company and model powers your study sheets, exams, and grading.
        Your words, scores, and mistake history always stay in this app — switching
        model never loses them.
      </p>`
          : ""
      }

      ${
        state.cfg.configured
          ? state.cfg.providerId === "vomemocab"
            ? `<div class="banner success" style="margin-bottom:14px;">
               <span>Currently using <strong>Vomemocab AI</strong>, included with your account.</span>
             </div>`
            : `<div class="banner success" style="margin-bottom:14px;">
               Currently using <strong>${ctx.esc(state.cfg.modelId)}</strong>
               via ${ctx.esc(state.cfg.providerLabel || "")}.
             </div>`
          : `<div class="banner info" style="margin-bottom:14px;">
               No model selected yet — pick one below to start using the app.
             </div>`
      }

      ${
        own
          ? `<div class="field">
        <label for="provider-select">AI company</label>
        <select id="provider-select">
          ${state.providers
            .map(
              (pr) =>
                `<option value="${pr.id}" ${pr.id === state.selectedProviderId ? "selected" : ""}>
                   ${ctx.esc(pr.label)}${state.withKeys.includes(pr.id) ? " — key saved" : ""}
                 </option>`
            )
            .join("")}
        </select>
      </div>`
          : state.withKeys.length
          ? `<div class="banner info" style="margin-bottom:14px;"><span>Own API keys are switched off for your account.</span></div>`
          : ""
      }

${
        p.noKey
          ? `      <div class="acc-ai">
        ${
          !state.account.signedIn
            ? `<p class="muted">Comes with a Vomemocab account — no API key needed. Log in in the <strong>Account</strong> card above to use it.</p>`
            : `<p class="muted" style="margin-bottom:12px;">Comes with your account — no API key needed. Vomemocab chooses a strong model for study sheets, exams and grading.</p>
               ${
                 isActive
                   ? ""
                   : `<div class="btn-row"><button class="primary" id="btn-use-account">Use Vomemocab AI</button></div>`
               }`
        }
      </div>
`
          : `      ${
        p.needsBaseUrl
          ? `<div class="field">
               <label for="baseurl-input">Server address</label>
               <input type="text" id="baseurl-input" placeholder="https://your-ai-service.com/v1"
                 value="${ctx.esc(state.customUrl != null ? state.customUrl : state.cfg.providerId === p.id ? state.cfg.baseUrl || "" : "")}" />
             </div>`
          : ""
      }

      <div class="field">
        <label for="key-input">API key for ${ctx.esc(p.label)}</label>
        <input type="password" id="key-input"
               placeholder="${ctx.esc(hasKey ? "•••••••• (saved — type to replace)" : p.keyPlaceholder)}"
               autocomplete="off" />
        <p class="muted" style="margin-top:6px;font-size:12px;">
          ${ctx.esc(p.keyHint || "")}
          ${p.consoleUrl ? `<a href="#" class="link-console" data-url="${ctx.esc(p.consoleUrl)}" style="color:var(--accent);">Get a key</a>` : ""}
        </p>
      </div>

      <div class="btn-row" style="margin-top:4px;">
        <button class="secondary" id="btn-load-models">
          ${state.loadingModels ? '<span class="spinner"></span> Loading models…' : "Save key &amp; load models"}
        </button>
        ${hasKey ? `<button class="danger" id="btn-forget">Forget this key</button>` : ""}
      </div>

      ${
        state.models.length
          ? `<div class="field" style="margin-top:18px;">
               <label for="model-select">Model (${state.models.length} available${freeCount ? `, ${freeCount} free` : ""})</label>
               ${
                 freeCount
                   ? `<label class="option-label" style="margin-bottom:8px;">
                        <input type="checkbox" id="free-only" ${state.freeOnly ? "checked" : ""} />
                        <span>Show only free models (no credit needed)</span>
                      </label>`
                   : ""
               }
               <select id="model-select">
                 ${modelOptionsHtml(ctx, state, freeCount)}
               </select>
               ${
                 freeCount
                   ? `<p class="muted" style="margin-top:6px;font-size:12px;">
                        Models marked <strong>FREE</strong> cost nothing, but they are rate-limited and sometimes busy,
                        and a free model may still refuse a request. Pick one and press
                        <em>Use this model</em> — the green light tells you whether it really works.
                        Larger free models write better exams.
                        ${
                          state.models.some((m) => m.freeNote)
                            ? "Google's free tier has daily and per-minute limits, and Google can change which models it covers."
                            : ""
                        }
                      </p>`
                   : ""
               }
             </div>
             <div class="btn-row">
               <button class="primary" id="btn-use-model">Use this model</button>
             </div>`
          : ""
      }

`
      }
      <div id="settings-msg" style="margin-top:12px;"></div>
    </div>

    <div class="card">
      <div class="card-title-row"><h2>Pronunciation</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        ${
          WEB
            ? "Words and sentences are read aloud by this phone's own voices."
            : "Pronunciation audio is generated on this PC by voices bundled inside the app — it needs no internet and no API."
        }
      </p>
      ${
        needVoice
          ? `<p class="muted">Download the ${ctx.esc(voice.label)} voice in the <strong>Language</strong> card above.</p>`
          : state.pron.available
          ? `${
              L.code === "en"
                ? `<p class="muted" style="margin-bottom:10px;">
               Every word has <strong>both</strong> a British and an American pronunciation, shown side by side
               with a flag and its phonetic spelling.
             </p>
             <div class="field" style="max-width:420px;">
               <label for="listen-accent">Voice for listening practice on Today</label>
               <select id="listen-accent">
                 ${[
                   ["en_US", "American"],
                   ["en_GB", "British"],
                   ["mix", "Both — mixed at random"],
                 ]
                   .map(([v, l]) => `<option value="${v}" ${state.listenAccent === v ? "selected" : ""}>${l}</option>`)
                   .join("")}
               </select>
               <p class="text-muted" style="margin-top:6px;font-size:13px;">Used for "Listen to the sentence" and "Listen and type the word". <span id="listen-msg"></span></p>
             </div>`
                : `<p class="muted" style="margin-bottom:10px;">Every word is read by a ${ctx.esc(L.name)} voice; its phonetic spelling comes from an offline dictionary, or from the study sheet when the dictionary does not have the word.</p>`
            }
             <div class="btn-row">
               ${window.Pron.ACCENTS.map(
                 (a) => `<button class="secondary pron-test" data-accent="${a.id}">${window.Pron.flag(a.id)} Test ${a.label}</button>`
               ).join("")}
               ${window.__vmAndroid ? `<button class="secondary" id="btn-voices">The phone's voice settings</button>` : ""}
               <span id="pron-msg" class="text-muted"></span>
             </div>`
          : `<div class="banner error">The bundled voice files are missing from the app folder, so audio is unavailable.</div>`
      }
    </div>

    ${
      WEB
        ? `<div class="card">
      <div class="card-title-row"><h2>Add words from other apps</h2></div>
      ${
        window.__vmAndroid
          ? `<ul class="set-ways">
        <li><b>From the text</b><span>Hold a word until the menu with <em>Copy</em> opens, and choose <strong>Vomemocab</strong> (it may be behind <strong>⋮</strong>). The word goes to your Inbox, and you go on reading.</span></li>
        ${
          window.__vmAndroid.hasTile
            ? `<li><b>Quick button</b><span>Copy a word or a sentence, swipe down from the top of the screen and tap <strong>Vomemocab</strong>.</span><button class="secondary" id="btn-tile">Set up the quick button</button><span class="text-muted" id="tile-msg" role="status"></span></li>
        <li><b>App icon</b><span>Hold the icon of Vomemocab and tap <strong>Add copied text</strong>.</span></li>`
            : `<li><b>Share</b><span>Tap <strong>Share</strong> in any app and choose <strong>Vomemocab</strong>.</span></li>`
        }
      </ul>`
          : /Android/.test(navigator.userAgent)
            ? `<p class="muted" style="margin-bottom:12px;">Copy a word or a sentence in any app, then tap <strong>Paste</strong> in the Inbox.</p>`
            : `<p class="muted" style="margin-bottom:12px;">
        Copy a word or a sentence in any app, then tap <strong>Paste</strong> in the Inbox.
        Or select text, tap <strong>Share</strong> and choose <strong>Add to Vomemocab</strong> (a Shortcut):
        it copies the text, ready to paste.
      </p>`
      }
    </div>`
        : `<div class="card">
      <div class="card-title-row"><h2>Word capture from other apps</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        Select a word anywhere — a web page, PDF, or Word — and press the hotkey to send it
        straight to your <strong>Inbox</strong>, without leaving what you're reading. The app keeps
        running in the system tray (icon near the clock) so this works even when its window is closed.
      </p>
      <div class="field" style="margin-bottom:10px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="cap-enabled" ${state.capture.enabled ? "checked" : ""} style="width:auto;margin:0;" />
          Enable word capture
        </label>
      </div>
      <div class="field">
        <label for="cap-hotkey">Capture hotkey</label>
        <select id="cap-hotkey">
          ${captureHotkeyOptions(state.capture.hotkey)}
        </select>
        <p class="muted" style="margin-top:6px;font-size:12px;">
          While the app runs, this key combination is reserved app-wide for capturing words.
          If it clashes with something you use, pick another. (Works in normal apps; apps run
          as Administrator block simulated copy.)
        </p>
      </div>
      <div id="cap-msg"></div>
    </div>`
    }

    ${
      WEB
        ? ""
        : `<div class="card">
      <div class="card-title-row"><h2>Daily reminder</h2><span class="text-muted" id="rem-msg"></span></div>
      <label class="checkbox-row ts-check">
        <input type="checkbox" id="rem-on" ${state.today.reminderEnabled ? "checked" : ""} style="width:auto;margin:0;" />
        <span>Remind me at</span>
        <select id="rem-hour" aria-label="Remind me at">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === state.today.reminderHour ? "selected" : ""}>${String(h).padStart(2, "0")}:00</option>`).join("")}</select>
      </label>
    </div>`
    }

    <div class="card" ${WEB ? "hidden" : ""}>
      <div class="card-title-row"><h2>Appearance</h2></div>
      <div class="field" style="margin-bottom:0;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="mascot-floating" style="width:auto;margin:0;" />
          Show the large AI character in the corner (it can cover part of the screen)
        </label>
        <p class="muted" style="margin-top:6px;font-size:12px;">
          The small character next to the connection light always stays — it shows which AI
          company and model is answering, and reacts while the app is working.
        </p>
      </div>
    </div>

    <div class="card" id="sound-card">
      <div class="card-title-row"><h2>Sounds</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        8-bit game sounds for every action (clicks, keys, typing, ticking, saving, errors…), and short chiptune music for big moments: opening
        the app, starting and finishing a practice, an exam ready or marked, a mistake fixed.
        Sounds get much quieter while a word's pronunciation is playing, and music waits for it.
      </p>
      <div class="field" style="margin-bottom:8px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="snd-fx" style="width:auto;margin:0;" /> Sound effects
        </label>
      </div>
      <div class="field" style="margin-bottom:8px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="snd-music" style="width:auto;margin:0;" /> Music for big moments
        </label>
      </div>
      <div class="field" style="margin-bottom:12px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="snd-typing" style="width:auto;margin:0;" /> Soft key clicks while typing
        </label>
      </div>
      <div class="field" style="margin-bottom:12px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="snd-waiting" style="width:auto;margin:0;" /> Soft "computer at work" sound while the AI is thinking
        </label>
      </div>
      <div class="field" style="max-width:360px;">
        <label for="snd-vol">Volume <span id="snd-vol-n" class="text-muted"></span></label>
        <input type="range" id="snd-vol" min="0" max="100" step="5" style="width:100%;" />
      </div>
      <div class="btn-row">
        <button class="secondary" id="snd-test" data-sfx="none">Play a sound</button>
        <button class="secondary" id="snd-music-test" data-sfx="none">Play a tune</button>
      </div>
    </div>

    <div class="card" ${L.historyImport ? "" : "hidden"}>
      <div class="card-title-row"><h2>Import history from the Claude chat</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        Adds the vocabulary you studied in your Claude chat — every session, word, recorded
        mistake and mistake pattern — so exams start from your real record. Words already in
        the app are not duplicated. This can only be done once.
      </p>
      <div id="import-box" class="muted" style="margin-bottom:12px;">Checking…</div>
      <div class="btn-row"><button class="primary" id="btn-import" disabled>Import chat history</button></div>
    </div>

    <div class="card">
      <div class="card-title-row"><h2>Backup</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        One file with every language's words, sessions, study sheets, exams, mistakes and progress.
        Use it to move your learning between the PC app and the phone app. API keys are not in it.
      </p>
      <div class="btn-row">
        <button class="secondary" id="btn-backup-save">Save a backup</button>
        <button class="secondary" id="btn-backup-open">Restore from a backup…</button>
        <input type="file" id="backup-file" accept=".json,application/json" hidden />
      </div>
      <div id="backup-msg" style="margin-top:10px;"></div>
    </div>

    <div class="card">
      <div class="card-title-row"><h2>App memory</h2></div>
      <p class="muted" style="margin-bottom:12px;">
        Everything the app has learned about you — your words, sessions, study sheets,
        exams, scores, and weakness history — is stored on this ${WEB ? "phone" : "PC"} and sent to whichever
        model you choose, so any model can pick up exactly where the last one left off.
      </p>
      <div id="stats-box" class="muted" style="margin-bottom:14px;"></div>
      <div class="field" style="margin-bottom:10px;">
        <label style="display:flex;align-items:center;gap:8px;font-weight:normal;">
          <input type="checkbox" id="also-keys" style="width:auto;margin:0;" />
          Also delete my saved API keys and model choice
        </label>
      </div>
      <div class="btn-row">
        <button class="danger" id="btn-delete-all">Delete all app memory…</button>
      </div>
    </div>
    <p class="app-version muted" id="app-version"></p>
  `;
  if (window.api.appVersion)
    window.api.appVersion().then((v) => {
      const p = container.querySelector("#app-version");
      if (!p) return;
      p.innerHTML = `<span>Version ${ctx.esc(v)}</span>`;
      // v50: the phone app can be told to look for a new version.
      const U = window.__vmUpdate;
      if (!U || !U.look) return;
      p.insertAdjacentHTML("beforeend", ` <button type="button" class="link-btn inline" id="btn-look">Check for updates</button><span id="look-msg" role="status"></span>`);
      const btn = p.querySelector("#btn-look");
      const msg = p.querySelector("#look-msg");
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        msg.textContent = "Looking for a new version…";
        const r = await U.look();
        btn.disabled = false;
        msg.textContent = r === "" ? "You have the newest version." : r === null ? "No answer from the server. The app keeps trying." : "";
      });
    });

  // ---- stats
  window.api.overallStats().then((s) => {
    const box = container.querySelector("#stats-box");
    if (!box) return;
    box.textContent =
      `Stored right now: ${s.totalWords} words (${s.testedWords} tested), ` +
      `average mastery ${s.avgMastery}/100, ${s.gradedExams} completed exams.`;
  });

  // ---- chat-history import
  const importBox = container.querySelector("#import-box");
  const importBtn = container.querySelector("#btn-import");
  const showImportStatus = (st) => {
    if (!importBox) return;
    if (st.done) {
      const i = st.info || {};
      importBox.innerHTML = `<div class="banner success">Imported${i.at ? " on " + ctx.esc(ctx.formatDate(i.at)) : ""}: ${
        i.sessions ?? "?"} sessions, ${i.wordsAdded ?? "?"} new words${i.wordsExisting ? `, ${i.wordsExisting} already in the app` : ""}, ${
        i.patterns ?? "?"} mistake patterns.</div>`;
      importBtn.disabled = true;
      importBtn.textContent = "Already imported";
    } else {
      importBox.textContent = `Ready to import: ${st.available.sessions} sessions, ${st.available.words} words, ${st.available.mistakes} recorded mistakes.`;
      importBtn.disabled = false;
    }
  };
  if (importBox) window.api.importStatus().then(showImportStatus);
  if (importBtn) {
    importBtn.addEventListener("click", async () => {
      importBtn.disabled = true;
      importBtn.textContent = "Importing…";
      const res = await window.api.importHistory();
      if (res && res.ok) {
        showImportStatus(await window.api.importStatus());
      } else {
        importBtn.disabled = false;
        importBtn.textContent = "Import chat history";
        importBox.innerHTML = `<div class="banner error">${ctx.esc((res && res.error) || "Import failed.")}</div>`;
      }
    });
  }

  const msg = container.querySelector("#settings-msg");
  const showMsg = (kind, text) => {
    msg.innerHTML = `<div class="banner ${kind}">${ctx.esc(text)}</div>`;
  };
  if (state.error) showMsg("error", state.error);
  else if (state.notice) showMsg("success", state.notice);

  // ---- external links
  container.querySelectorAll(".link-console").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      window.open(a.dataset.url, "_blank");
    });
  });

  // ---- provider change
  const companies = container.querySelector("#provider-select");
  if (companies) companies.addEventListener("change", (e) => {
    state.selectedProviderId = e.target.value;
    state.customUrl = null;
    state.models = [];
    state.error = null;
    state.notice = null;
    render(container, ctx, state);
  });

  // ---- v35: the tutorial
  const tour = container.querySelector("#btn-tutorial");
  if (tour) tour.addEventListener("click", () => window.Tutorial.start());

  // ---- v32: account
  const accMsg = (kind, text) => {
    state.login.msg = text ? { kind, text } : null;
    const box = container.querySelector("#acc-msg");
    if (box) box.innerHTML = text ? `<div class="banner ${kind}">${ctx.esc(text)}</div>` : "";
  };
  const accIn = async () => {
    state.account = await window.api.accountStatus();
    state.cfg = await window.api.aiConfig();
    state.login = { email: state.account.email, sent: false, msg: null };
    if (state.cfg.providerId === "vomemocab") state.selectedProviderId = "vomemocab";
    ctx.app.state.configured = state.cfg.configured;
  };
  container.querySelectorAll("[data-show]").forEach((b) =>
    b.addEventListener("click", () => {
      const box = container.querySelector(`#${b.dataset.show}`);
      const on = box.type === "password";
      box.type = on ? "text" : "password";
      b.textContent = on ? "Hide" : "Show";
      b.setAttribute("aria-pressed", String(on));
    })
  );
  const accForm = container.querySelector("#acc-form");
  if (accForm)
    accForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = container.querySelector("#btn-acc-login");
      if (btn.disabled) return;
      btn.disabled = true;
      accMsg("info", "Checking…");
      const r = await window.api.accountLogIn({ email: container.querySelector("#acc-email").value, password: container.querySelector("#acc-password").value });
      btn.disabled = false;
      if (r && r.ok) {
        await accIn();
        render(container, ctx, state);
      } else {
        accMsg("error", (r && r.error) || "Could not log in.");
        const pw = container.querySelector("#acc-password");
        if (!pw.value) pw.focus();
      }
    });
  const pwForm = container.querySelector("#acc-pw-form");
  if (pwForm) {
    const back = (msg) => {
      state.login = { email: state.account.email, sent: false, msg: msg || null };
      render(container, ctx, state);
    };
    pwForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = container.querySelector("#btn-acc-pw-save");
      if (btn.disabled) return;
      btn.disabled = true;
      accMsg("info", "Saving…");
      const r = await window.api.accountSetPassword(container.querySelector("#acc-new").value);
      btn.disabled = false;
      if (r && r.ok) {
        state.account = await window.api.accountStatus();
        back({ kind: "success", text: "Your password is saved." });
      } else accMsg("error", (r && r.error) || "The password could not be saved.");
    });
    container.querySelector("#btn-acc-pw-later").addEventListener("click", async () => {
      if (state.account.askPassword) {
        await window.api.accountPasswordLater();
        state.account = await window.api.accountStatus();
      }
      back();
    });
  }
  const accPw = container.querySelector("#btn-acc-pw");
  if (accPw)
    accPw.addEventListener("click", () => {
      state.login = { email: state.account.email, sent: false, msg: null, newPassword: true };
      render(container, ctx, state);
      container.querySelector("#acc-new").focus();
    });
  const accSend = container.querySelector("#btn-acc-send");
  if (accSend) {
    const box = container.querySelector("#acc-email");
    const send = async () => {
      const email = box.value.trim();
      accSend.disabled = true;
      accMsg("info", "Sending…");
      const r = await window.api.accountSendCode(email);
      accSend.disabled = false;
      if (r && r.ok) {
        state.login = { email, sent: true, msg: null };
        render(container, ctx, state);
        const c = container.querySelector("#acc-code");
        if (c) c.focus();
      } else accMsg("error", (r && r.error) || "The code could not be sent.");
    };
    accSend.addEventListener("click", send);
  }
  const accVerify = container.querySelector("#btn-acc-verify");
  if (accVerify) {
    const box = container.querySelector("#acc-code");
    const verify = async () => {
      accVerify.disabled = true;
      accMsg("info", "Checking…");
      const r = await window.api.accountVerify({ email: state.login.email, code: box.value });
      accVerify.disabled = false;
      if (r && r.ok) {
        await accIn();
        state.login.newPassword = true; // the first one, or a new one for the one that was forgotten
        render(container, ctx, state);
        const n = container.querySelector("#acc-new");
        if (n) n.focus();
      } else accMsg("error", (r && r.error) || "That code did not work.");
    };
    accVerify.addEventListener("click", verify);
    box.addEventListener("keydown", (e) => e.key === "Enter" && verify());
    container.querySelector("#btn-acc-back").addEventListener("click", () => {
      state.login = { email: state.login.email, sent: false, msg: null };
      render(container, ctx, state);
    });
  }
  const accSync = container.querySelector("#btn-acc-sync");
  if (accSync) {
    accSync.addEventListener("click", async () => {
      accSync.disabled = true;
      const st = await window.api.accountSyncNow();
      accSync.disabled = false;
      if (st) {
        state.account = st;
        const line = container.querySelector("#acc-sync");
        if (line) line.innerHTML = syncLine(ctx, st);
      }
    });
  }
  const accOut = container.querySelector("#btn-acc-out");
  if (accOut) {
    accOut.addEventListener("click", async () => {
      if (!(await window.AppDialog.confirm("Log out of your account on this device?", { detail: "Your learning data stays on this device and in your account.", ok: "Log out" }))) return;
      await window.api.accountSignOut();
      state.account = await window.api.accountStatus();
      state.cfg = await window.api.aiConfig();
      render(container, ctx, state);
    });
  }
  const useAccount = container.querySelector("#btn-use-account");
  if (useAccount) {
    useAccount.addEventListener("click", async () => {
      useAccount.disabled = true;
      useAccount.innerHTML = `<span class="spinner"></span> Checking connection…`;
      const res = await window.api.selectModel({ providerId: "vomemocab", modelId: "server" });
      state.cfg = await window.api.aiConfig();
      if (res.ok) {
        ctx.app.state.configured = true;
        state.notice = "Connected — now using Vomemocab AI.";
        state.error = null;
      } else {
        state.error = res.error || "Could not connect.";
        state.notice = null;
      }
      render(container, ctx, state);
    });
  }

  // ---- save key + load models
  const loadBtn = container.querySelector("#btn-load-models");
  if (loadBtn) loadBtn.addEventListener("click", async () => {
    const keyInput = container.querySelector("#key-input");
    const baseUrlInput = container.querySelector("#baseurl-input");
    const typedKey = keyInput.value.trim();
    const baseUrl = baseUrlInput ? baseUrlInput.value.trim() : null;
    // Remember the typed server address — the screen is redrawn after loading
    // models and would otherwise forget it (then requests went to OpenAI).
    if (baseUrlInput) state.customUrl = baseUrl;

    if (!typedKey && !state.withKeys.includes(p.id)) {
      state.error = "Paste an API key for this provider first.";
      state.notice = null;
      return render(container, ctx, state);
    }
    if (p.needsBaseUrl && !baseUrl) {
      state.error = "Enter the server address for this provider.";
      state.notice = null;
      return render(container, ctx, state);
    }

    if (typedKey) {
      const saved = await window.api.saveProviderKey({ providerId: p.id, apiKey: typedKey });
      if (!saved.ok) {
        state.error = saved.error;
        return render(container, ctx, state);
      }
      if (!state.withKeys.includes(p.id)) state.withKeys.push(p.id);
    }

    state.loadingModels = true;
    state.error = null;
    state.notice = null;
    render(container, ctx, state);

    const res = await window.api.listModels({ providerId: p.id, baseUrl });
    state.loadingModels = false;
    if (res.ok) {
      state.models = res.models;
      state.notice = `Key accepted — ${res.models.length} models available. Pick one below.`;
    } else {
      state.models = [];
      state.error = res.error;
    }
    render(container, ctx, state);
  });

  // ---- forget key
  const forgetBtn = container.querySelector("#btn-forget");
  if (forgetBtn) {
    forgetBtn.addEventListener("click", async () => {
      if (!(await window.AppDialog.confirm(`Forget the saved ${p.label} key?`, { ok: "Forget", danger: true }))) return;
      await window.api.clearProviderKey(p.id);
      state.withKeys = state.withKeys.filter((id) => id !== p.id);
      state.models = [];
      state.cfg = await window.api.aiConfig();
      state.notice = "Key removed.";
      state.error = null;
      render(container, ctx, state);
    });
  }

  // ---- free-only filter
  const freeBox = container.querySelector("#free-only");
  if (freeBox) {
    freeBox.addEventListener("change", () => {
      const sel = container.querySelector("#model-select");
      state.pickModel = sel ? sel.value : null;
      state.freeOnly = freeBox.checked;
      render(container, ctx, state);
    });
  }

  // ---- use selected model
  const useBtn = container.querySelector("#btn-use-model");
  if (useBtn) {
    useBtn.addEventListener("click", async () => {
      const modelId = container.querySelector("#model-select").value;
      const baseUrlInput = container.querySelector("#baseurl-input");
      useBtn.disabled = true;
      useBtn.innerHTML = `<span class="spinner"></span> Checking connection…`;

      const res = await window.api.selectModel({
        providerId: p.id,
        modelId,
        baseUrl: baseUrlInput ? baseUrlInput.value.trim() || state.customUrl || null : null,
      });

      useBtn.disabled = false;
      useBtn.textContent = "Use this model";
      state.cfg = await window.api.aiConfig();

      if (res.ok) {
        ctx.app.state.configured = true;
        state.notice = `Connected — now using ${modelId}.`;
        state.error = null;
        render(container, ctx, state);
      } else {
        state.error = res.error || "Could not connect with that model.";
        state.notice = null;
        render(container, ctx, state);
      }
    });
  }

  // ---- floating mascot toggle
  // v25: sound settings (kept on this PC).
  if (window.Sfx) {
    const S = window.Sfx;
    const fx = container.querySelector("#snd-fx");
    const mu = container.querySelector("#snd-music");
    const vol = container.querySelector("#snd-vol");
    const n = container.querySelector("#snd-vol-n");
    const p = S.prefs;
    fx.checked = p.fx;
    mu.checked = p.music;
    const ty = container.querySelector("#snd-typing");
    ty.checked = p.typing;
    ty.addEventListener("change", () => S.set({ typing: ty.checked }));
    const wt = container.querySelector("#snd-waiting");
    wt.checked = p.waiting;
    wt.addEventListener("change", () => {
      S.set({ waiting: wt.checked });
      if (wt.checked) {
        S.waiting(true); // a 3-second taste
        setTimeout(() => S.waiting(false), 3000);
      }
    });
    vol.value = Math.round(p.volume * 100);
    n.textContent = `${vol.value}%`;
    fx.addEventListener("change", () => {
      S.set({ fx: fx.checked });
      if (fx.checked) S.play("open");
    });
    mu.addEventListener("change", () => {
      S.set({ music: mu.checked });
      if (mu.checked) S.music("start");
    });
    vol.addEventListener("input", () => {
      n.textContent = `${vol.value}%`;
      S.set({ volume: Number(vol.value) / 100 });
    });
    vol.addEventListener("change", () => S.play("correct"));
    const samples = ["correct", "wrong", "levelup", "mastered", "item", "save", "connect", "done"];
    let k = 0;
    container.querySelector("#snd-test").addEventListener("click", () => S.play(samples[k++ % samples.length], true));
    const tunes = ["intro", "victory", "fanfare", "results", "ready", "fixed", "start"];
    let j = 0;
    container.querySelector("#snd-music-test").addEventListener("click", () => S.music(tunes[j++ % tunes.length], { force: true }));
  } else {
    const card = container.querySelector("#sound-card");
    if (card) card.hidden = true;
  }

  const mascotBox = container.querySelector("#mascot-floating");
  if (mascotBox) {
    mascotBox.checked = localStorage.getItem("mascotFloating") === "on";
    mascotBox.addEventListener("change", () => {
      localStorage.setItem("mascotFloating", mascotBox.checked ? "on" : "off");
      ctx.app.refreshMascot();
    });
  }

  // ---- v26: the language being learned, and its voice
  container.querySelectorAll(".lang-opt").forEach((b) =>
    b.addEventListener("click", async () => {
      const code = b.dataset.lang;
      const l = (L.languages || []).find((x) => x.code === code);
      if (!l || l.active) return;
      const ok = await window.AppDialog.confirm(
        `Switch to learning ${l.name}?\n\nThe app restarts with your ${l.name} words, sheets, exams and settings` +
          `${l.started ? "" : " (none yet — you start fresh)"}.`,
        { ok: "Switch and restart" }
      );
      if (!ok) return;
      container.querySelectorAll(".lang-opt").forEach((x) => (x.disabled = true));
      const msg = container.querySelector("#lang-msg");
      msg.textContent = `Restarting in ${l.name}…`;
      const r = await window.api.langSet(code);
      if (!r.ok) {
        msg.textContent = r.error || "The language could not be changed.";
        container.querySelectorAll(".lang-opt").forEach((x) => (x.disabled = false));
      }
    })
  );
  // v27: the app language
  const uiSel = container.querySelector("#ui-lang");
  if (uiSel) {
    uiSel.addEventListener("change", async () => {
      const code = uiSel.value;
      const u = (L.uiLanguages || []).find((x) => x.code === code);
      if (!u || code === (L.ui || "en")) return;
      if (!(await window.AppDialog.confirm(`Change the app language to ${u.native}?\n\nThe app restarts.`, { ok: "Change and restart" }))) {
        uiSel.value = L.ui || "en";
        return;
      }
      uiSel.disabled = true;
      const msg = container.querySelector("#ui-lang-msg");
      msg.textContent = "Restarting…";
      const r = await window.api.langSetUi(code);
      if (!r.ok) {
        msg.textContent = r.error || "The app language could not be changed.";
        uiSel.disabled = false;
      }
    });
  }
  const vBtn = container.querySelector("#btn-voice");
  if (vBtn) {
    vBtn.addEventListener("click", async () => {
      const bar = container.querySelector(".lang-voice-bar");
      const fill = bar.querySelector("i");
      const msg = container.querySelector("#voice-msg");
      vBtn.disabled = true;
      bar.hidden = false;
      msg.textContent = "Downloading…";
      const off = window.api.onVoiceProgress
        ? window.api.onVoiceProgress((p) => {
            fill.style.width = `${p.pct}%`;
            msg.textContent = `Downloading… ${p.pct}%`;
          })
        : null;
      const r = await window.api.voiceDownload(vBtn.dataset.voice);
      if (typeof off === "function") off();
      if (r.ok) {
        state.voices = r.status;
        state.pron = await window.api.pronSettings();
        if (window.Sfx) window.Sfx.play("item");
        render(container, ctx, state);
      } else {
        vBtn.disabled = false;
        msg.textContent = `${r.error || "The download failed."} Check the internet connection and try again.`;
      }
    });
  }

  // ---- pronunciation
  const accentSel = container.querySelector("#listen-accent");
  if (accentSel)
    accentSel.addEventListener("change", async () => {
      const r = await window.api.todaySetSettings({ listenAccent: accentSel.value });
      state.listenAccent = r.listenAccent;
      const m = container.querySelector("#listen-msg");
      m.textContent = "Saved.";
      setTimeout(() => (m.textContent = ""), 1500);
    });
  container.querySelectorAll(".pron-test").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msg = container.querySelector("#pron-msg");
      btn.disabled = true;
      msg.textContent = "Generating…";
      const res = await window.api.pronAudio({ word: L.code === "de" ? "Aussprache" : "pronunciation", accent: btn.dataset.accent });
      btn.disabled = false;
      if (res.ok) {
        msg.textContent = res.cached ? "Played (from cache)." : "Played (newly generated).";
        try { await window.Pron.playSrc(res.audio); } catch (err) { /* ignore */ }
      } else {
        msg.textContent = res.error || "Failed.";
      }
      setTimeout(() => (msg.textContent = ""), 4000);
    });
  });

  // ---- word capture
  const tile = container.querySelector("#btn-tile");
  if (tile)
    tile.addEventListener("click", async () => {
      const msg = container.querySelector("#tile-msg");
      const r = await window.__vmAndroid.addTile();
      msg.textContent =
        r === "added"
          ? "The quick button is ready. Swipe down twice from the top of the screen to see it."
          : r === "by hand"
          ? "Swipe down twice from the top of the screen, tap the pencil, and drag Vomemocab up to the other buttons."
          : "";
    });

  const remOn = container.querySelector("#rem-on");
  if (remOn) {
    const remHour = container.querySelector("#rem-hour");
    const save = async () => {
      Object.assign(state.today, { reminderEnabled: remOn.checked, reminderHour: Number(remHour.value) });
      await window.api.todaySetSettings({ reminderEnabled: remOn.checked, reminderHour: Number(remHour.value) });
      const msg = container.querySelector("#rem-msg");
      msg.textContent = "Saved";
      setTimeout(() => (msg.textContent = ""), 1500);
    };
    [remOn, remHour].forEach((x) => x.addEventListener("change", save));
  }

  const capEnabled = container.querySelector("#cap-enabled");
  const capHotkey = container.querySelector("#cap-hotkey");
  const capMsg = container.querySelector("#cap-msg");
  if (capEnabled) capEnabled.addEventListener("change", async () => {
    const res = await window.api.captureSetEnabled(capEnabled.checked);
    state.capture.enabled = res.enabled;
    capMsg.innerHTML = `<div class="banner success">Word capture ${res.enabled ? "enabled" : "disabled"}.</div>`;
    setTimeout(() => (capMsg.innerHTML = ""), 2000);
  });
  if (capHotkey) capHotkey.addEventListener("change", async () => {
    const res = await window.api.captureSetHotkey(capHotkey.value);
    if (res.ok) {
      state.capture.hotkey = capHotkey.value;
      capMsg.innerHTML = `<div class="banner success">Hotkey set to ${ctx.esc(capHotkey.value.replace("CommandOrControl", "Ctrl"))}.</div>`;
    } else {
      capHotkey.value = state.capture.hotkey; // revert selection
      capMsg.innerHTML = `<div class="banner error">${ctx.esc(res.error)}</div>`;
    }
    setTimeout(() => (capMsg.innerHTML = ""), 3000);
  });

  const voices = container.querySelector("#btn-voices");
  if (voices) voices.addEventListener("click", () => window.__vmAndroid.voiceSettings());

  // ---- v31: backup file
  const backupMsg = container.querySelector("#backup-msg");
  const showBackup = (kind, text) => {
    backupMsg.innerHTML = text ? `<div class="banner ${kind}">${ctx.esc(text)}</div>` : "";
  };
  container.querySelector("#btn-backup-save").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    showBackup("info", "Making the backup…");
    try {
      const r = await window.api.backupExport();
      if (r.canceled) return showBackup("", "");
      if (!r.ok) return showBackup("error", `The backup could not be made: ${r.error}`);
      if (r.data != null) {
        if (window.__vmAndroid) {
          const s = await window.__vmAndroid.save(r.name, r.data);
          if (s.canceled) return showBackup("", "");
          return s.ok ? showBackup("success", "Backup saved.") : showBackup("error", `The backup could not be made: ${s.error}`);
        }
        // The phone: hand the file to the share sheet (Save to Files, AirDrop…).
        const file = new File([r.data], r.name, { type: "application/json" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: r.name });
            return showBackup("success", "Backup ready.");
          } catch (err) {
            if (err && err.name === "AbortError") return showBackup("", "");
          }
        }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = r.name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          URL.revokeObjectURL(a.href);
          a.remove();
        }, 2000);
        return showBackup("success", `Backup saved as "${r.name}".`);
      }
      showBackup("success", `Backup saved: ${r.path}`);
    } finally {
      btn.disabled = false;
    }
  });
  const backupFile = container.querySelector("#backup-file");
  const restoreFrom = async (payload) => {
    const r = await window.api.backupOpen(payload);
    if (r.canceled) return;
    if (!r.ok) return showBackup("error", r.error);
    const when = r.created ? ctx.formatDate(r.created) : "";
    const ok = await window.AppDialog.confirm(
      `Replace everything on this ${window.api.isWeb ? "phone" : "PC"} with this backup?`,
      {
        detail: `${when ? `Backup from ${when}. ` : ""}It has: ${r.languages.join(", ")}. The words, sessions, study sheets, exams and progress here now are replaced. Your AI model and API keys stay as they are.`,
        ok: "Replace and restart",
        danger: true,
      }
    );
    if (!ok) return;
    showBackup("info", "Restoring…");
    const res = await window.api.backupRestore();
    if (res && res.busy) return showBackup("", "");
    if (!res || !res.ok) showBackup("error", (res && res.error) || "The backup could not be restored.");
  };
  container.querySelector("#btn-backup-open").addEventListener("click", () => {
    if (window.api.isWeb) backupFile.click();
    else restoreFrom({});
  });
  backupFile.addEventListener("change", async () => {
    const f = backupFile.files && backupFile.files[0];
    backupFile.value = "";
    if (!f) return;
    restoreFrom({ text: await f.text() });
  });

  // ---- delete all memory
  container.querySelector("#btn-delete-all").addEventListener("click", async () => {
    const alsoKeys = container.querySelector("#also-keys").checked;
    const res = await window.api.deleteAllData({ alsoKeys });
    if (res.cancelled) return;
    if (res.ok) {
      state.cfg = await window.api.aiConfig();
      state.withKeys = await window.api.providersWithKeys();
      if (alsoKeys) state.models = [];
      state.notice = "All app memory deleted.";
      state.error = null;
      render(container, ctx, state);
    }
  });
}
