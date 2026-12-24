// Shared helpers, app shell, navigation, and connection light.
// Views are plain objects with a mount(container, ctx) function that
// returns an optional unmount() cleanup callback.

function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function statePillLabel(state) {
  const labels = {
    new: "New",
    learning: "Learning",
    partially_learned: "Partially learned",
    learned: "Learned",
    mastered: "Mastered",
    misunderstood: "Misunderstood",
  };
  return labels[state] || state;
}

// Side menu (v13): three groups, each item with a small line icon.
const ALL_TABS = [
  { id: "today", label: "Today", group: "Practice" },
  { id: "progress", label: "Progress", group: "Practice" },
  { id: "mistakes", label: "New mistakes", group: "Practice" },
  { id: "words", label: "Words", group: "Library" },
  { id: "inbox", label: "Inbox", group: "Library" },
  { id: "sheets", label: "Study sheets", group: "Library" },
  { id: "exams", label: "Exam center", group: "Library" },
  { id: "aisetup", label: "AI setup", group: "Setup" },
  { id: "log", label: "Activity log", group: "Setup" },
  { id: "settings", label: "Settings", group: "Setup" },
];

// v36: the pages of this account. "AI setup" and "Activity log" belong to the
// app's owner; other accounts have them only if he switches them on for them.
// TABS is the menu everywhere (side menu, phone, tutorial).
const TABS = [];
let pagesOff = { aisetup: true, log: true };
function setPages(status) {
  const pages = (status && status.pages) || {};
  const off = { aisetup: !pages.aisetup, log: !pages.log };
  const same = TABS.length && off.aisetup === pagesOff.aisetup && off.log === pagesOff.log;
  pagesOff = off;
  if (!same) TABS.splice(0, TABS.length, ...ALL_TABS.filter((t) => !off[t.id]));
  return !same;
}
setPages(null);
const hasPage = (id) => TABS.some((t) => t.id === id);

// v19: pixel icons on a 12x12 grid ("acc" pixels turn sun-yellow on the active tab).
const TAB_ICONS = {
  mistakes: '<rect x="2" y="1" width="8" height="1" fill="currentColor"/><rect x="2" y="2" width="1" height="1" fill="currentColor"/><rect x="9" y="2" width="1" height="1" fill="currentColor"/><rect x="2" y="3" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="3" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="3" width="1" height="1" fill="currentColor"/><rect x="9" y="3" width="1" height="1" fill="currentColor"/><rect x="2" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="5" y="4" width="2" height="1" fill="currentColor"/><rect x="9" y="4" width="1" height="1" fill="currentColor"/><rect x="2" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="5" y="5" width="2" height="1" fill="currentColor"/><rect x="9" y="5" width="1" height="1" fill="currentColor"/><rect x="2" y="6" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="6" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="6" width="1" height="1" fill="currentColor"/><rect x="9" y="6" width="1" height="1" fill="currentColor"/><rect x="2" y="7" width="1" height="1" fill="currentColor"/><rect x="9" y="7" width="1" height="1" fill="currentColor"/><rect x="2" y="8" width="1" height="1" fill="currentColor"/><rect x="4" y="8" width="4" height="1" fill="currentColor"/><rect x="9" y="8" width="1" height="1" fill="currentColor"/><rect x="2" y="9" width="1" height="1" fill="currentColor"/><rect x="9" y="9" width="1" height="1" fill="currentColor"/><rect x="2" y="10" width="8" height="1" fill="currentColor"/>',
  today: '<rect x="4" y="2" width="4" height="1" fill="currentColor"/><rect x="2" y="3" width="2" height="1" fill="currentColor"/><rect class="acc" x="4" y="3" width="4" height="1" fill="currentColor"/><rect x="8" y="3" width="2" height="1" fill="currentColor"/><rect x="1" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="2" y="4" width="8" height="1" fill="currentColor"/><rect x="10" y="4" width="1" height="1" fill="currentColor"/><rect x="1" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="2" y="5" width="8" height="1" fill="currentColor"/><rect x="10" y="5" width="1" height="1" fill="currentColor"/><rect x="0" y="7" width="12" height="1" fill="currentColor"/><rect x="2" y="9" width="8" height="1" fill="currentColor"/>',
  progress: '<rect x="9" y="1" width="2" height="1" fill="currentColor"/><rect x="9" y="2" width="2" height="1" fill="currentColor"/><rect x="5" y="3" width="2" height="1" fill="currentColor"/><rect x="9" y="3" width="2" height="1" fill="currentColor"/><rect x="5" y="4" width="2" height="1" fill="currentColor"/><rect x="9" y="4" width="2" height="1" fill="currentColor"/><rect class="acc" x="1" y="5" width="2" height="1" fill="currentColor"/><rect x="5" y="5" width="2" height="1" fill="currentColor"/><rect x="9" y="5" width="2" height="1" fill="currentColor"/><rect class="acc" x="1" y="6" width="2" height="1" fill="currentColor"/><rect x="5" y="6" width="2" height="1" fill="currentColor"/><rect x="9" y="6" width="2" height="1" fill="currentColor"/><rect class="acc" x="1" y="7" width="2" height="1" fill="currentColor"/><rect x="5" y="7" width="2" height="1" fill="currentColor"/><rect x="9" y="7" width="2" height="1" fill="currentColor"/><rect class="acc" x="1" y="8" width="2" height="1" fill="currentColor"/><rect x="5" y="8" width="2" height="1" fill="currentColor"/><rect x="9" y="8" width="2" height="1" fill="currentColor"/><rect x="0" y="10" width="12" height="1" fill="currentColor"/>',
  words: '<rect x="0" y="0" width="12" height="1" fill="currentColor"/><rect x="0" y="1" width="1" height="1" fill="currentColor"/><rect x="11" y="1" width="1" height="1" fill="currentColor"/><rect x="0" y="2" width="1" height="1" fill="currentColor"/><rect class="acc" x="2" y="2" width="8" height="1" fill="currentColor"/><rect x="11" y="2" width="1" height="1" fill="currentColor"/><rect x="0" y="3" width="1" height="1" fill="currentColor"/><rect x="11" y="3" width="1" height="1" fill="currentColor"/><rect x="0" y="4" width="1" height="1" fill="currentColor"/><rect x="2" y="4" width="6" height="1" fill="currentColor"/><rect x="11" y="4" width="1" height="1" fill="currentColor"/><rect x="0" y="5" width="1" height="1" fill="currentColor"/><rect x="11" y="5" width="1" height="1" fill="currentColor"/><rect x="0" y="6" width="1" height="1" fill="currentColor"/><rect x="2" y="6" width="8" height="1" fill="currentColor"/><rect x="11" y="6" width="1" height="1" fill="currentColor"/><rect x="0" y="7" width="1" height="1" fill="currentColor"/><rect x="11" y="7" width="1" height="1" fill="currentColor"/><rect x="0" y="8" width="1" height="1" fill="currentColor"/><rect x="2" y="8" width="5" height="1" fill="currentColor"/><rect x="11" y="8" width="1" height="1" fill="currentColor"/><rect x="0" y="9" width="1" height="1" fill="currentColor"/><rect x="11" y="9" width="1" height="1" fill="currentColor"/><rect x="0" y="10" width="12" height="1" fill="currentColor"/>',
  inbox: '<rect x="2" y="1" width="8" height="1" fill="currentColor"/><rect x="2" y="2" width="1" height="1" fill="currentColor"/><rect x="9" y="2" width="1" height="1" fill="currentColor"/><rect x="1" y="3" width="1" height="1" fill="currentColor"/><rect x="10" y="3" width="1" height="1" fill="currentColor"/><rect x="1" y="4" width="1" height="1" fill="currentColor"/><rect x="10" y="4" width="1" height="1" fill="currentColor"/><rect x="0" y="5" width="1" height="1" fill="currentColor"/><rect x="11" y="5" width="1" height="1" fill="currentColor"/><rect x="0" y="6" width="4" height="1" fill="currentColor"/><rect x="8" y="6" width="4" height="1" fill="currentColor"/><rect x="0" y="7" width="1" height="1" fill="currentColor"/><rect x="3" y="7" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="7" width="4" height="1" fill="currentColor"/><rect x="8" y="7" width="1" height="1" fill="currentColor"/><rect x="11" y="7" width="1" height="1" fill="currentColor"/><rect x="0" y="8" width="1" height="1" fill="currentColor"/><rect x="4" y="8" width="4" height="1" fill="currentColor"/><rect x="11" y="8" width="1" height="1" fill="currentColor"/><rect x="0" y="9" width="1" height="1" fill="currentColor"/><rect x="11" y="9" width="1" height="1" fill="currentColor"/><rect x="0" y="10" width="12" height="1" fill="currentColor"/>',
  sheets: '<rect x="1" y="0" width="7" height="1" fill="currentColor"/><rect x="1" y="1" width="1" height="1" fill="currentColor"/><rect x="7" y="1" width="2" height="1" fill="currentColor"/><rect x="1" y="2" width="1" height="1" fill="currentColor"/><rect x="7" y="2" width="1" height="1" fill="currentColor"/><rect x="9" y="2" width="1" height="1" fill="currentColor"/><rect x="1" y="3" width="1" height="1" fill="currentColor"/><rect x="7" y="3" width="4" height="1" fill="currentColor"/><rect x="1" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="3" y="4" width="6" height="1" fill="currentColor"/><rect x="10" y="4" width="1" height="1" fill="currentColor"/><rect x="1" y="5" width="1" height="1" fill="currentColor"/><rect x="10" y="5" width="1" height="1" fill="currentColor"/><rect x="1" y="6" width="1" height="1" fill="currentColor"/><rect x="3" y="6" width="6" height="1" fill="currentColor"/><rect x="10" y="6" width="1" height="1" fill="currentColor"/><rect x="1" y="7" width="1" height="1" fill="currentColor"/><rect x="10" y="7" width="1" height="1" fill="currentColor"/><rect x="1" y="8" width="1" height="1" fill="currentColor"/><rect x="3" y="8" width="4" height="1" fill="currentColor"/><rect x="10" y="8" width="1" height="1" fill="currentColor"/><rect x="1" y="9" width="1" height="1" fill="currentColor"/><rect x="10" y="9" width="1" height="1" fill="currentColor"/><rect x="1" y="10" width="10" height="1" fill="currentColor"/>',
  exams: '<rect x="4" y="0" width="4" height="1" fill="currentColor"/><rect x="1" y="1" width="3" height="1" fill="currentColor"/><rect x="5" y="1" width="2" height="1" fill="currentColor"/><rect x="8" y="1" width="3" height="1" fill="currentColor"/><rect x="1" y="2" width="1" height="1" fill="currentColor"/><rect x="10" y="2" width="1" height="1" fill="currentColor"/><rect x="1" y="3" width="1" height="1" fill="currentColor"/><rect class="acc" x="8" y="3" width="1" height="1" fill="currentColor"/><rect x="10" y="3" width="1" height="1" fill="currentColor"/><rect x="1" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="3" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="4" width="1" height="1" fill="currentColor"/><rect x="10" y="4" width="1" height="1" fill="currentColor"/><rect x="1" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="6" y="5" width="1" height="1" fill="currentColor"/><rect x="10" y="5" width="1" height="1" fill="currentColor"/><rect x="1" y="6" width="1" height="1" fill="currentColor"/><rect class="acc" x="5" y="6" width="1" height="1" fill="currentColor"/><rect x="10" y="6" width="1" height="1" fill="currentColor"/><rect x="1" y="7" width="1" height="1" fill="currentColor"/><rect x="10" y="7" width="1" height="1" fill="currentColor"/><rect x="1" y="8" width="1" height="1" fill="currentColor"/><rect x="3" y="8" width="6" height="1" fill="currentColor"/><rect x="10" y="8" width="1" height="1" fill="currentColor"/><rect x="1" y="9" width="1" height="1" fill="currentColor"/><rect x="10" y="9" width="1" height="1" fill="currentColor"/><rect x="1" y="10" width="10" height="1" fill="currentColor"/>',
  aisetup: '<rect x="4" y="0" width="1" height="1" fill="currentColor"/><rect x="7" y="0" width="1" height="1" fill="currentColor"/><rect x="2" y="1" width="8" height="1" fill="currentColor"/><rect x="1" y="2" width="2" height="1" fill="currentColor"/><rect x="9" y="2" width="2" height="1" fill="currentColor"/><rect x="2" y="3" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="3" width="4" height="1" fill="currentColor"/><rect x="9" y="3" width="1" height="1" fill="currentColor"/><rect x="0" y="4" width="3" height="1" fill="currentColor"/><rect class="acc" x="4" y="4" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="4" width="1" height="1" fill="currentColor"/><rect x="9" y="4" width="3" height="1" fill="currentColor"/><rect x="2" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="5" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="5" width="1" height="1" fill="currentColor"/><rect x="9" y="5" width="1" height="1" fill="currentColor"/><rect x="0" y="6" width="3" height="1" fill="currentColor"/><rect class="acc" x="4" y="6" width="1" height="1" fill="currentColor"/><rect class="acc" x="7" y="6" width="1" height="1" fill="currentColor"/><rect x="9" y="6" width="3" height="1" fill="currentColor"/><rect x="2" y="7" width="1" height="1" fill="currentColor"/><rect class="acc" x="4" y="7" width="4" height="1" fill="currentColor"/><rect x="9" y="7" width="1" height="1" fill="currentColor"/><rect x="1" y="8" width="2" height="1" fill="currentColor"/><rect x="9" y="8" width="2" height="1" fill="currentColor"/><rect x="2" y="9" width="8" height="1" fill="currentColor"/><rect x="4" y="10" width="1" height="1" fill="currentColor"/><rect x="7" y="10" width="1" height="1" fill="currentColor"/>',
  log: '<rect class="acc" x="0" y="1" width="2" height="1" fill="currentColor"/><rect x="3" y="1" width="9" height="1" fill="currentColor"/><rect class="acc" x="0" y="3" width="2" height="1" fill="currentColor"/><rect x="3" y="3" width="9" height="1" fill="currentColor"/><rect class="acc" x="0" y="5" width="2" height="1" fill="currentColor"/><rect x="3" y="5" width="7" height="1" fill="currentColor"/><rect class="acc" x="0" y="7" width="2" height="1" fill="currentColor"/><rect x="3" y="7" width="9" height="1" fill="currentColor"/><rect class="acc" x="0" y="9" width="2" height="1" fill="currentColor"/><rect x="3" y="9" width="5" height="1" fill="currentColor"/>',
  settings: '<rect class="acc" x="2" y="1" width="2" height="1" fill="currentColor"/><rect x="0" y="2" width="1" height="1" fill="currentColor"/><rect class="acc" x="2" y="2" width="2" height="1" fill="currentColor"/><rect x="5" y="2" width="7" height="1" fill="currentColor"/><rect class="acc" x="2" y="3" width="2" height="1" fill="currentColor"/><rect class="acc" x="7" y="5" width="2" height="1" fill="currentColor"/><rect x="0" y="6" width="6" height="1" fill="currentColor"/><rect class="acc" x="7" y="6" width="2" height="1" fill="currentColor"/><rect x="10" y="6" width="2" height="1" fill="currentColor"/><rect class="acc" x="7" y="7" width="2" height="1" fill="currentColor"/><rect class="acc" x="3" y="9" width="2" height="1" fill="currentColor"/><rect x="0" y="10" width="2" height="1" fill="currentColor"/><rect class="acc" x="3" y="10" width="2" height="1" fill="currentColor"/><rect x="6" y="10" width="6" height="1" fill="currentColor"/><rect class="acc" x="3" y="11" width="2" height="1" fill="currentColor"/>',
};

const App = {
  state: { tab: "today", configured: false, job: null, inboxCount: 0, connection: null },
  _currentUnmount: null,

  async init() {
    // v26: the language being learned (its own database) — before any page draws.
    if (window.loadLang) {
      await window.loadLang();
      const chip = document.getElementById("rail-lang");
      if (chip) {
        chip.textContent = window.LANG.code.toUpperCase();
        chip.setAttribute("aria-label", `Learning ${window.LANG.name}. Change it in Settings.`);
        chip.hidden = false;
        chip.addEventListener("click", () => this.navigate("settings"));
      }
    }
    // v25: a short title tune when the app opens.
    if (window.Sfx) window.Sfx.music("intro") || window.Sfx.play("done");
    // v24: stat numbers count to their value when they appear.
    if (window.Motion) window.Motion.watchCounts(document.getElementById("view-root"), () => this.state.tab);
    if (window.api.accountStatus) setPages(await window.api.accountStatus());
    this.renderTabs();
    this._wireGlobalIpc();

    const cfg = await window.api.aiConfig();
    this.state.configured = cfg.configured;
    if (!cfg.configured) this.state.tab = "settings";

    this.state.job = await window.api.currentJob();
    this.updateJobUI(this.state.job);

    this.state.inboxCount = await window.api.inboxCount();

    const status = await window.api.checkConnection();
    this.updateConnectionUI(status);

    this.renderTabs();
    await this.renderView();
    // v35: someone new gets the tutorial once.
    if (window.Tutorial) window.Tutorial.firstRun();
  },

  navigate(tabId) {
    if (!hasPage(tabId)) return;
    const order = TABS.map((t) => t.id);
    const from = order.indexOf(this.state.tab);
    this.state.tab = tabId;
    this.renderTabs();
    // v24: the new page comes in from the direction of its place in the menu.
    this._enterDir = from < 0 || from === order.indexOf(tabId) ? null : order.indexOf(tabId) > from ? "up" : "down";
    this.renderView();
  },

  renderTabs() {
    const nav = document.getElementById("tabs");
    nav.innerHTML = "";
    const groups = [];
    for (const tab of TABS) {
      let g = groups.find((x) => x.name === tab.group);
      if (!g) groups.push((g = { name: tab.group, tabs: [] }));
      g.tabs.push(tab);
    }
    for (const g of groups) {
      const wrap = document.createElement("div");
      wrap.className = "rail-group";
      const head = document.createElement("span");
      head.className = "rail-group-label";
      head.textContent = g.name;
      wrap.appendChild(head);
      for (const tab of g.tabs) {
        const btn = document.createElement("button");
        const active = this.state.tab === tab.id;
        btn.className = "tab-btn" + (active ? " active" : "");
        btn.title = tab.label;
        if (active) btn.setAttribute("aria-current", "page");
        btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${TAB_ICONS[tab.id] || ""}</svg><span class="tab-label">${esc(tab.label)}</span>`;
        if (tab.id === "inbox" && this.state.inboxCount > 0) {
          const badge = document.createElement("span");
          badge.className = "tab-badge";
          badge.textContent = this.state.inboxCount;
          badge.setAttribute("aria-label", `${this.state.inboxCount} waiting`);
          btn.appendChild(badge);
        }
        btn.addEventListener("click", () => this.navigate(tab.id));
        wrap.appendChild(btn);
      }
      nav.appendChild(wrap);
    }
    // v24: one highlight slides from the old menu item to the new one.
    if (window.Motion) window.Motion.indicator(nav, nav.querySelector(".tab-btn.active"), "rail");
  },

  async renderView() {
    if (this._currentUnmount) {
      try { this._currentUnmount(); } catch (e) { /* ignore */ }
      this._currentUnmount = null;
    }
    const root = document.getElementById("view-root");
    root.innerHTML = "";

    const viewMap = {
      today: window.Views.today,
      words: window.Views.words,
      progress: window.Views.progress,
      mistakes: window.Views.mistakes,
      inbox: window.Views.inbox,
      sheets: window.Views.sheets,
      exams: window.Views.exams,
      aisetup: window.Views.aisetup,
      log: window.Views.log,
      settings: window.Views.setup,
    };
    const view = viewMap[this.state.tab];
    if (!view) return;

    const ctx = { app: this, esc, formatDate, statePillLabel };
    const dir = this._enterDir;
    this._enterDir = null;
    const result = await view.mount(root, ctx);
    if (typeof result === "function") this._currentUnmount = result;
    if (dir && window.Motion && root.firstElementChild) window.Motion.enter(root.firstElementChild, dir);
  },

  updateConnectionUI(status) {
    this.state.connection = status;
    const dot = document.getElementById("connection-dot");
    const label = document.getElementById("connection-label");
    dot.classList.remove("connected", "disconnected");
    if (status.connected) {
      dot.classList.add("connected");
      // Green light always names the model actually in use.
      label.textContent = status.modelId
        ? status.modelId
        : "Connected";
      label.title = status.providerLabel ? `${label.textContent} (via ${status.providerLabel})` : label.textContent;
    } else {
      dot.classList.add("disconnected");
      label.textContent = status.error || "Not connected";
      label.title = label.textContent;
    }
    this.refreshMascot();
  },

  // The character reflects who is answering and what they are doing.
  refreshMascot() {
    if (!window.Mascot) return;
    const c = this.state.connection || {};
    const job = this.state.job;
    const thinking = !job && !!this.state.aiBusy; // v23: any AI call waiting for an answer
    // v25: a sound when the AI connects or drops out (not at start-up).
    const on = !!c.connected;
    if (window.Sfx && this._wasConnected !== undefined && on !== this._wasConnected) {
      window.Sfx.play(on ? "connect" : "disconnect");
    }
    if (c.providerId !== undefined || c.connected !== undefined) this._wasConnected = on;
    // v25: a soft loop plays for as long as the AI is working.
    if (window.Sfx && window.Sfx.waiting) window.Sfx.waiting(!!job || thinking);
    window.Mascot.update({
      providerId: c.providerId,
      modelId: c.modelId,
      connected: !!c.connected,
      working: !!job || thinking,
      detail: job ? job.label : thinking ? "Thinking…" : c.connected ? "" : c.error || "",
    });
  },

  updateJobUI(job) {
    this.state.job = job;
    const el = document.getElementById("job-indicator");
    if (el) {
      if (job) {
        el.style.display = "flex";
        el.querySelector(".job-label").textContent = job.label;
        el.title = job.label; // the whole text, if it is cut short
      } else {
        el.style.display = "none";
      }
    }
    this.refreshMascot();
  },

  _wireGlobalIpc() {
    window.api.onConnectionStatus((status) => {
      this.updateConnectionUI(status);
      window.dispatchEvent(new CustomEvent("app:connection", { detail: status }));
    });
    if (window.api.onAiBusy) {
      window.api.onAiBusy((b) => {
        const busy = !!(b && b.busy);
        if (busy === !!this.state.aiBusy) return;
        // v25: any AI call starting gives the "computing" bleeps (jobs have their own).
        if (busy && !this.state.job && window.Sfx) window.Sfx.play("think");
        this.state.aiBusy = busy;
        this.refreshMascot();
      });
    }
    // v36: the account was logged in or out, or the owner changed its pages.
    if (window.api.onAccountStatus)
      window.api.onAccountStatus((st) => {
        if (!setPages(st)) return;
        if (hasPage(this.state.tab)) this.renderTabs();
        else this.navigate("today");
      });
    window.api.onJobUpdate((job) => {
      // v25: longer AI work starts with "computing" bleeps and ends with a jingle.
      if (window.Sfx) {
        if (job && !this._sfxJob) window.Sfx.play("think");
        if (!job && this._sfxJob) window.Sfx.play("done");
        this._sfxJob = job ? job.id || job.type || true : null;
      }
      this.updateJobUI(job);
      window.dispatchEvent(new CustomEvent("app:job", { detail: job }));
    });
    // Sheet + exam lifecycle events are re-broadcast as DOM events so any view
    // (mounted or not) can react, and work continues regardless of active tab.
    const rebroadcast = (name, payload) =>
      window.dispatchEvent(new CustomEvent(name, { detail: payload }));
    // v25: results that arrive in the background are announced.
    if (window.Sfx) {
      const S = window.Sfx;
      window.addEventListener("app:exam-ready", () => setTimeout(() => S.music("ready") || S.play("notify"), 450));
      window.addEventListener("app:exam-graded", (e) => {
        const score = Number(e.detail && e.detail.exam && e.detail.exam.score) || 0;
        // 90% or more gets the big fanfare.
        setTimeout(() => S.music(score >= 90 ? "fanfare" : "results") || S.play("done"), 450);
      });
      window.addEventListener("app:sheet-ready", () => setTimeout(() => S.play("item"), 450));
      ["app:exam-error", "app:exam-grade-error", "app:sheet-error"].forEach((n) => window.addEventListener(n, () => S.play("error")));
    }
    window.api.onSheetReady((p) => rebroadcast("app:sheet-ready", p));
    window.api.onSheetError((p) => rebroadcast("app:sheet-error", p));
    window.api.onExamReady((p) => rebroadcast("app:exam-ready", p));
    window.api.onExamError((p) => rebroadcast("app:exam-error", p));
    window.api.onExamGraded((p) => rebroadcast("app:exam-graded", p));
    window.api.onExamGradeError((p) => rebroadcast("app:exam-grade-error", p));
    // The daily reminder (or the tray) asks to open a tab.
    if (window.api.onNavigate)
      window.api.onNavigate((tab) => {
        if (window.Sfx) window.Sfx.play("notify"); // the daily reminder or the tray opened a page
        this.navigate(tab);
      });
    // A short text kept without a connection is marked now (the Today page tells it itself).
    if (window.api.onTextMarked)
      window.api.onTextMarked(() => {
        if (this.state.tab !== "today")
          window.textMarkedToast(() => {
            this.state.openTexts = true;
            this.navigate("today");
          });
      });
    window.api.onInboxChanged(async () => {
      const before = this.state.inboxCount;
      this.state.inboxCount = await window.api.inboxCount();
      // v25: a word captured from another app gets an "item get" sound.
      if (window.Sfx && before != null && this.state.inboxCount > before) {
        window.Sfx.play("item");
      }
      this.renderTabs();
    });
  },
};

// v36: a problem in a page itself also goes into the activity log (each one once).
{
  const told = new Set();
  const tell = (message, detail) => {
    message = String(message || "");
    if (!message || /ResizeObserver loop/.test(message) || told.has(message) || told.size > 20) return;
    told.add(message);
    if (window.api && window.api.logScreen) window.api.logScreen({ message: `${message} (page: ${App.state.tab})`, detail: detail ? String(detail) : null }).catch(() => {});
  };
  window.addEventListener("error", (e) => tell(e.message, e.error && e.error.stack));
  window.addEventListener("unhandledrejection", (e) => tell((e.reason && e.reason.message) || e.reason, e.reason && e.reason.stack));
}

window.addEventListener("DOMContentLoaded", () => App.init());
