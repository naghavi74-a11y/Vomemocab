// The first thing that runs in the phone app: is this the newest version? Only
// then does the app open its data (core-entry.js waits for window.__vmStart).
//
// The app's files are kept on the phone by the service worker (sw.js), so the
// app opens without internet. version.json on the server names the newest
// version. If it is newer than this page, the new files are fetched first, and
// the page starts again in the new version. Without internet, or when nothing
// comes for a while, the version on the phone starts.
(function () {
  "use strict";
  const BUILD = "__VERSION__"; // the time of the build; a later one is newer
  const ANSWER_MS = 3500; // no answer by then: no internet, or hardly any
  const STILL_MS = 20000; // no new file for so long: go on with the version that is here
  const SWAP_MS = 40000; // all files are here: Chrome changes at the latest when the old worker had nothing to do for 30 s
  const sw = "serviceWorker" in navigator && window.isSecureContext ? navigator.serviceWorker : null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const kept = (key, value) => {
    try {
      if (value === undefined) return JSON.parse(sessionStorage.getItem(key) || "null");
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* not kept */
    }
    return null;
  };

  /** The newest version on the server if it is newer than this one, or null. */
  async function newest() {
    if (!sw || navigator.onLine === false) return null;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ANSWER_MS);
    try {
      const r = await fetch(`version.json?${Date.now()}`, { cache: "no-store", signal: stop.signal });
      const v = r.ok ? await r.json() : null;
      return v && typeof v.build === "string" && v.build > BUILD ? v.build : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The new version is on the phone and in charge: its files are the only ones left. */
  async function isHere() {
    const all = (await caches.keys()).filter((k) => /^vomemocab-\d/.test(k)).map((k) => k.slice(10));
    return all.length === 1 && all[0] > BUILD;
  }

  /** Fetch the new version. step(0…1) after every file. Resolves to true when it is here. */
  async function fetchNew(step) {
    // First this page gets all its own files. One more request to the old worker in the
    // moment of the change would keep that worker in charge.
    if (document.readyState !== "complete") await Promise.race([new Promise((r) => addEventListener("load", r, { once: true })), sleep(5000)]);
    const reg = (await sw.getRegistration()) || (await sw.register("sw.js", { updateViaCache: "none" }));
    let last = Date.now();
    const heard = (e) => {
      if (!e.data || e.data.vm !== "files") return;
      last = Date.now();
      step(e.data.done / e.data.all);
    };
    sw.addEventListener("message", heard);
    if (sw.startMessages) sw.startMessages();
    try {
      for (let tries = 0; Date.now() - last < (reg.waiting ? SWAP_MS : STILL_MS); ) {
        if (await isHere()) return true;
        if (reg.waiting) reg.waiting.postMessage({ vm: "go", loaded: true });
        if (reg.installing || reg.waiting) {
          await sleep(200);
          continue;
        }
        // Nothing under way: ask for it (again: what was fetched before is kept).
        if (tries++ >= 5) return false;
        await reg.update().catch(() => {});
        if (!reg.installing && !reg.waiting) await sleep(500 * tries);
      }
      return isHere();
    } finally {
      sw.removeEventListener("message", heard);
    }
  }

  // ---- the page that is shown meanwhile ----
  const german = () => {
    try {
      return (localStorage.getItem("vmUi") || navigator.language || "").toLowerCase().startsWith("de");
    } catch (e) {
      return false;
    }
  };
  let box = null;
  function cover() {
    if (box) return;
    box = document.createElement("div");
    box.className = "vm-start";
    box.setAttribute("role", "status");
    box.innerHTML = `<img src="icons/icon-192.png" alt="" width="84" height="84" /><p>${german() ? "Die neue Version wird geladen" : "Getting the newest version"}</p><div class="vm-start-bar"><i></i></div>`;
    (document.body || document.documentElement).appendChild(box);
  }
  function step(x) {
    if (box) box.querySelector("i").style.width = `${Math.round(Math.min(1, x) * 100)}%`;
  }
  function uncover() {
    if (box) box.remove();
    box = null;
  }

  // A version that did not come although it was tried twice does not stop the app from opening.
  function mayTry(build) {
    const t = kept("vmTried");
    const n = t && t.build === build && Date.now() - t.at < 120000 ? t.n : 0;
    kept("vmTried", { build, n: n + 1, at: Date.now() });
    return n < 2;
  }

  window.__vmUpdate = { build: BUILD, sw, newest, isHere, fetchNew, cover, step, uncover };
  window.__vmStart = (async () => {
    if (!sw || !sw.controller) return; // opened for the first time: everything has just come from the server
    const build = await newest();
    if (!build || !mayTry(build)) return;
    cover();
    if (await fetchNew(step)) {
      location.reload();
      await new Promise(() => {}); // the new version takes over
    }
    uncover();
  })().catch(uncover);

  if (sw) addEventListener("load", () => sw.register("sw.js", { updateViaCache: "none" }).catch(() => {}));
})();
