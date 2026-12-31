// Vomemocab phone app (PWA): the bottom tab bar, the "More" sheet, words sent
// in a link (?add=...), and the offline cache.
(function () {
  "use strict";
  const MAIN = ["inbox", "words", "today", "exams"]; // in this order, "More" is the last: Today is in the center
  const SHORT = { exams: "Exams" }; // labels that must fit the tab bar
  const t = (s) => (window.t ? window.t(s) : s);

  // v49: was the app on the screen a moment ago? Then a page that loads now is not
  // the user opening the app: an update, another language, or a phone that had
  // taken the memory back. No title tune then (app.js).
  const SEEN = "vmSeen";
  let left = 0;
  try {
    left = Number(localStorage.getItem(SEEN)) || 0;
  } catch (e) {
    /* not kept on this device */
  }
  window.__vmJustHere = () => Date.now() - left < 30 * 60000;
  const leaves = () => {
    try {
      if (shown) localStorage.setItem(SEEN, String(Date.now()));
    } catch (e) {
      /* not kept on this device */
    }
    shown = document.visibilityState === "visible";
  };
  let shown = document.visibilityState === "visible"; // (a page that was never on the screen doesn't count)
  document.addEventListener("visibilitychange", leaves);
  addEventListener("pagehide", leaves);

  function icon(id) {
    return `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${(typeof TAB_ICONS !== "undefined" && TAB_ICONS[id]) || ""}</svg>`;
  }
  const MORE_ICON =
    '<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><rect x="1" y="5" width="2" height="2" fill="currentColor"/><rect class="acc" x="5" y="5" width="2" height="2" fill="currentColor"/><rect x="9" y="5" width="2" height="2" fill="currentColor"/></svg>';

  let bar = null;
  let more = null;

  function build() {
    bar = document.createElement("nav");
    bar.className = "m-tabs";
    bar.setAttribute("aria-label", "Main");
    document.body.appendChild(bar);
    more = document.createElement("div");
    more.className = "m-more";
    more.innerHTML = '<div class="m-more-veil"></div><div class="m-more-sheet" role="menu"></div>';
    more.querySelector(".m-more-veil").addEventListener("click", () => toggleMore(false));
    document.body.appendChild(more);
  }

  function toggleMore(open) {
    if (!more) return;
    more.classList.toggle("open", open);
    const btn = bar && bar.querySelector('[data-more]');
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function render() {
    if (typeof App === "undefined" || typeof TABS === "undefined") return;
    if (!bar) build();
    const cur = App.state.tab;
    const tabs = MAIN.map((id) => TABS.find((x) => x.id === id)).filter(Boolean);
    const others = TABS.filter((x) => !MAIN.includes(x.id));
    const inMore = others.some((x) => x.id === cur);
    const badge = (id) =>
      id === "inbox" && App.state.inboxCount > 0 ? `<span class="m-tab-badge">${App.state.inboxCount}</span>` : "";
    bar.innerHTML =
      tabs
        .map(
          (x) =>
            `<button class="m-tab${x.id === cur ? " active" : ""}" data-tab="${x.id}" ${x.id === cur ? 'aria-current="page"' : ""}>${icon(x.id)}<span>${t(SHORT[x.id] || x.label)}</span>${badge(x.id)}</button>`
        )
        .join("") +
      `<button class="m-tab${inMore ? " active" : ""}" data-more aria-haspopup="menu" aria-expanded="false">${MORE_ICON}<span>${t("More")}</span></button>`;
    bar.querySelectorAll("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        toggleMore(false);
        if (App.state.tab !== b.dataset.tab) App.navigate(b.dataset.tab);
      })
    );
    bar.querySelector("[data-more]").addEventListener("click", () => toggleMore(!more.classList.contains("open")));
    let group = "";
    more.querySelector(".m-more-sheet").innerHTML = others
      .map((x) => {
        const head = x.group !== group ? `<div class="m-more-group">${t(x.group)}</div>` : "";
        group = x.group;
        return `${head}<button class="m-more-item${x.id === cur ? " active" : ""}" role="menuitem" data-tab="${x.id}">${icon(x.id)}<span>${t(x.label)}</span></button>`;
      })
      .join("");
    more.querySelectorAll("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        toggleMore(false);
        if (App.state.tab !== b.dataset.tab) App.navigate(b.dataset.tab);
      })
    );
  }

  function hook() {
    if (typeof App === "undefined") return setTimeout(hook, 30);
    const orig = App.renderTabs.bind(App);
    App.renderTabs = function () {
      orig();
      render();
    };
    // A new page starts at the top.
    const origView = App.renderView.bind(App);
    App.renderView = async function () {
      const root = document.getElementById("view-root");
      if (root) root.scrollTop = 0;
      return origView();
    };
    render();
  }
  hook();

  // While typing, the keyboard needs the space of the tab bar.
  const typing = (el) => el && (el.matches("textarea, select, [contenteditable='true']") || (el.matches("input") && !/^(checkbox|radio|range|button|submit|file)$/.test(el.type)));
  // It comes back a moment after typing ends: at once, it would slide under the
  // finger that is tapping a button there, and the tap would be lost.
  const typingEnds = () => setTimeout(() => document.documentElement.classList.toggle("kb-open", typing(document.activeElement)), 300);
  document.addEventListener("focusin", (e) => (typing(e.target) ? document.documentElement.classList.add("kb-open") : typingEnds()));
  document.addEventListener("focusout", typingEnds);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") toggleMore(false);
  });

  // ---- a question fills the phone without scrolling (web.css, v43) ----
  // The part of the screen above the keyboard.
  const root = document.documentElement;
  const vv = window.visualViewport;
  let tallest = 0;
  const seen = () => {
    if (vv.width > vv.height * 1.2) tallest = 0; // turned
    tallest = Math.max(tallest, vv.height);
    root.classList.toggle("kb-up", tallest - vv.height > 120); // the keyboard is really there
    root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    root.style.setProperty("--vvt", `${Math.max(0, Math.round(vv.offsetTop))}px`);
    fitSoon();
  };
  // Text size and spacing, from roomy to tight. The first that fits is used.
  const SIZES = [[1.22, 1.9], [1.16, 1.5], [1.1, 1.3], [1.05, 1.15], [1, 1], [1, 0.75], [0.95, 0.65], [0.91, 0.55], [0.87, 0.45], [0.83, 0.35], [0.79, 0.25], [0.75, 0.2]];
  const phone = matchMedia("(max-width: 760px)");
  function fit() {
    const page = document.querySelector("#today-card, [data-fit]");
    if (!page || !phone.matches) return;
    const parts = page.id === "today-card" ? [page.querySelector("#today-item"), page.querySelector("#today-fb")] : [page.querySelector("[data-fit-body]") || page];
    for (const [f, s] of SIZES) {
      page.style.setProperty("--f", f);
      page.style.setProperty("--s", s);
      if (parts.every((x) => !x || x.scrollHeight <= x.clientHeight + 1)) break;
    }
  }
  let fitting = 0;
  function fitSoon() {
    cancelAnimationFrame(fitting);
    fitting = requestAnimationFrame(fit);
  }
  if (vv) {
    vv.addEventListener("resize", seen);
    vv.addEventListener("scroll", seen);
    seen();
  }
  addEventListener("resize", fitSoon);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitSoon);
  // ---- a long form, one question per page (exams, the monthly check) ----
  // host: the form. pages: its questions. last: the part with the finish button.
  window.PhonePages = (host, { pages, last, name, done, start, onShow, leave }) => {
    const make = (cls, html) => Object.assign(document.createElement("div"), { className: cls, innerHTML: html });
    const top = make(
      "mp-top",
      `<button type="button" class="mp-leave" aria-label="${t("Leave")}"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5 L8 12 L15 19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
       <div class="mp-mid"><div class="mp-line"><span class="mp-name"></span><span class="mp-count"></span></div><div class="mp-bar"><i></i></div></div>`
    );
    const nav = make("mp-nav", `<button type="button" class="secondary mp-back">Back</button><button type="button" class="primary mp-next">Next</button>`);
    const grid = make("mp-grid", "");
    host.classList.add("m-pages");
    host.setAttribute("data-fit", "");
    host.prepend(top);
    host.append(nav);
    const sum = Object.assign(document.createElement("p"), { className: "mp-sum" });
    last.prepend(sum, grid);
    last.classList.add("mp-last");
    const all = [...pages, last];
    let at = 0;
    const show = (i, typing) => {
      at = Math.max(0, Math.min(all.length - 1, i));
      host.querySelectorAll(".mp-cur, .mp-on").forEach((x) => x.classList.remove("mp-cur", "mp-on"));
      host.querySelectorAll("[data-fit-body]").forEach((x) => x.removeAttribute("data-fit-body"));
      const page = all[at];
      page.classList.add("mp-cur");
      page.setAttribute("data-fit-body", "");
      page.scrollTop = 0;
      for (let p = page.parentElement; p && p !== host; p = p.parentElement) p.classList.add("mp-on");
      const end = page === last;
      host.classList.toggle("mp-end", end);
      top.querySelector(".mp-name").textContent = end ? t("Finish") : t(name(at));
      top.querySelector(".mp-count").textContent = end ? "" : `${at + 1} / ${pages.length}`;
      top.querySelector(".mp-bar i").style.width = `${Math.round((Math.min(at + 1, pages.length) / pages.length) * 100)}%`;
      nav.querySelector(".mp-back").disabled = at === 0;
      if (end) {
        const n = pages.filter((_, k) => done(k)).length;
        sum.textContent = n === pages.length ? `All ${n} answered` : `${n} of ${pages.length} answered`;
        grid.innerHTML = pages.map((_, k) => `<button type="button" class="${done(k) ? "done" : ""}" data-go="${k}">${k + 1}</button>`).join("");
        grid.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => show(Number(b.dataset.go))));
      }
      // The keyboard stays open from one field to the next.
      const field = !end && page.querySelector("input[type='text'], textarea");
      if (typing && field) field.focus({ preventScroll: true });
      else if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur();
      if (onShow) onShow(at);
      fitSoon();
    };
    nav.querySelector(".mp-back").addEventListener("click", () => show(at - 1));
    nav.querySelector(".mp-next").addEventListener("click", () => show(at + 1, root.classList.contains("kb-up")));
    top.querySelector(".mp-leave").addEventListener("click", leave);
    host.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !e.target.matches("input[type='text']") || !phone.matches) return;
      e.preventDefault();
      show(at + 1, true);
    });
    // It opens at the first question without an answer.
    const open = pages.findIndex((_, i) => !done(i));
    show(start != null ? start : open < 0 ? pages.length : open);
    return { show };
  };

  const watch = () => {
    const page = document.getElementById("view-root");
    if (!page) return setTimeout(watch, 50);
    new MutationObserver(fitSoon).observe(page, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  };
  watch();

  // ---- text sent in a link: .../?add=<text> (Safari, or a Shortcut) ----
  async function addFromLink() {
    const q = new URLSearchParams(location.search);
    const text = q.get("add");
    if (!text) return;
    history.replaceState(null, "", location.pathname);
    try {
      await window.api.inboxAddText({ text, source: "shared" });
    } catch (e) {
      /* it is in the activity log */
    }
    const go = () => (typeof App !== "undefined" && App.state ? App.navigate("inbox") : setTimeout(go, 100));
    setTimeout(go, 300);
  }
  let adding = null;
  addEventListener("DOMContentLoaded", () => (adding = addFromLink()));

  // ---- a new version while the app is open (start.js looks when it is opened) ----
  // The app looks again whenever it comes back to the front, and every few
  // minutes. Coming back, it changes to the new version at once. In the middle
  // of use it asks, and changes by itself at the next page or the next return.
  // Text that is not saved yet, an open window or a working AI is never cut off.
  // v50: without an answer from the server it keeps asking, and in the middle of
  // use the files are fetched first: "ready" means that it takes a second.
  function updates(U) {
    let found = false; // a new version whose files are here, but which is not in use yet
    let working = false;
    let looking = false;
    let looked = Date.now();
    let later = false; // "Later": not asked again before the app comes back to the front
    let used = U.failed; // something was touched since the app was opened or came back
    let silent = 0; // questions without an answer
    let again = null;
    let returned = false; // came back while a question was still open
    const touch = () => (used = true);
    for (const e of ["pointerdown", "touchstart", "keydown"]) addEventListener(e, touch, { capture: true, passive: true });

    const seen = (e) => e.getClientRects().length > 0;
    const busy = () =>
      [...document.querySelectorAll("textarea, input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='password'], #tq-boxes .lb-cell")].some((e) => seen(e) && !e.disabled && !e.readOnly && e.value.trim() && e.value !== e.defaultValue) ||
      !!document.querySelector(".app-dialog-wrap, .ai-wait") ||
      !!(window.Tutorial && window.Tutorial.isOpen()) ||
      !!(window.FirstStart && window.FirstStart.isOpen()) ||
      !!(typeof App !== "undefined" && App.state && (App.state.job || App.state.aiBusy));

    async function change() {
      if (working) return;
      working = true;
      const box = document.querySelector(".m-update");
      if (box) box.remove();
      U.cover();
      const ok = await U.fetchNew(U.step).catch(() => false);
      if (!ok) {
        // (the internet is gone; what has come so far is kept for the next time)
        U.uncover();
        working = false;
        found = false;
        used = true;
        return soon(60000);
      }
      try {
        await adding;
        if (window.__vmFlush) await window.__vmFlush();
        sessionStorage.setItem("vmPage", App.state.tab);
      } catch (e) {
        /* the new version starts anyway */
      }
      U.changed();
      location.reload();
    }
    function ask() {
      if (working || document.querySelector(".m-update")) return;
      const box = document.createElement("div");
      box.className = "m-update";
      box.setAttribute("role", "status");
      box.innerHTML = `<span>${t("A new version is ready.")}</span><button class="primary" data-now>${t("Update")}</button><button class="secondary" data-later>${t("Later")}</button>`;
      box.querySelector("[data-now]").addEventListener("click", change);
      box.querySelector("[data-later]").addEventListener("click", () => {
        later = true;
        box.remove();
      });
      document.body.appendChild(box);
    }
    /** "ready": its files are here. "newer": the server has one. "": none. null: no answer. */
    async function state(first) {
      if ((await U.isHere()) || (await U.isReady())) return "ready";
      const n = await (first || U.newest());
      return n ? "newer" : n;
    }
    const soon = (ms) => {
      clearTimeout(again);
      again = setTimeout(() => look(false), ms);
    };
    async function look(back, first) {
      if (back) {
        later = false;
        used = false;
        silent = 0;
      }
      if (back && looking && !working) {
        // A question from before the break may never get its answer.
        returned = true;
        U.stop();
      }
      if (working || looking || document.visibilityState !== "visible") return "";
      looking = true;
      const begun = Date.now();
      let s = null;
      try {
        s = await state(first);
        looked = Date.now();
        if (s === null) {
          if (returned) return void setTimeout(() => look(true));
          if (navigator.onLine !== false) soon([2, 5, 10, 20, 40, 60][Math.min(silent++, 5)] * 1000);
          return s;
        }
        silent = 0;
        if (!s) return s;
        const free = () => !used && !busy();
        if (free() && (s === "ready" || (back && Date.now() - begun < 4000))) {
          change();
          return s;
        }
        // Already in use, or a late answer: the files come quietly first.
        if (s === "newer" && !(await U.fetchNew(() => {}, "files").catch(() => false))) {
          soon(60000);
          return null;
        }
        found = true;
        if (free()) {
          change();
          return s;
        }
      } catch (e) {
        soon(60000);
        return null;
      } finally {
        looking = returned = false;
      }
      if (!later) ask();
      return s;
    }
    // The button in Settings.
    U.look = async () => {
      while (looking) await new Promise((r) => setTimeout(r, 200));
      later = false;
      return working ? "newer" : look(false);
    };
    document.addEventListener("visibilitychange", () => look(true));
    addEventListener("pageshow", (e) => e.persisted && look(true));
    addEventListener("online", () => look(false));
    setInterval(() => Date.now() - looked > 5 * 60000 && look(false), 30000);
    // Another window of the app has brought the new version.
    U.sw.addEventListener("controllerchange", () => look(false));
    // The question from the start of the app may still get its answer.
    if (U.asked || U.failed) look(false, U.asked);

    // At the next page it is a good moment.
    const go = App.navigate;
    App.navigate = function (id) {
      if (found && !working && !busy()) {
        App.state.tab = id;
        return change();
      }
      return go.call(this, id);
    };
  }
  const U = window.__vmUpdate;
  if (U && U.sw && typeof App !== "undefined") {
    // After a change the app opens at the page where it was.
    try {
      const page = sessionStorage.getItem("vmPage");
      sessionStorage.removeItem("vmPage");
      if (["progress", "mistakes", "words", "inbox", "sheets", "exams", "settings"].includes(page)) App._openAt = page;
    } catch (e) {
      /* Today */
    }
    window.__vmStart.then(() => updates(U));
  }
  // start.js speaks the language of the app before the app is loaded.
  window.__vmStart &&
    window.__vmStart
      .then(() => window.api.langInfo())
      .then((l) => localStorage.setItem("vmUi", (l && l.ui) || "en"))
      .catch(() => {});
})();
