// Vomemocab phone app (PWA): the bottom tab bar, the "More" sheet, words sent
// in a link (?add=...), and the offline cache.
(function () {
  "use strict";
  const MAIN = ["today", "words", "inbox", "exams"];
  const SHORT = { exams: "Exams" }; // labels that must fit the tab bar
  const t = (s) => (window.t ? window.t(s) : s);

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
    const tabs = TABS.filter((x) => MAIN.includes(x.id));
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
  document.addEventListener("focusin", (e) => document.documentElement.classList.toggle("kb-open", typing(e.target)));
  document.addEventListener("focusout", () =>
    setTimeout(() => document.documentElement.classList.toggle("kb-open", typing(document.activeElement)), 50)
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") toggleMore(false);
  });

  // ---- text sent in a link: .../?add=<text> (Safari, or a Shortcut) ----
  async function addFromLink() {
    const q = new URLSearchParams(location.search);
    const text = q.get("add");
    if (!text) return;
    history.replaceState(null, "", location.pathname);
    try {
      await window.api.inboxAddText({ text, source: "shared" });
    } catch (e) {
      /* shown in the Activity log */
    }
    const go = () => (typeof App !== "undefined" && App.state ? App.navigate("inbox") : setTimeout(go, 100));
    setTimeout(go, 300);
  }
  addEventListener("DOMContentLoaded", addFromLink);

  // ---- offline: the app's files are kept by a service worker ----
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
