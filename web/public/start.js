// The first thing that runs in the phone app: is this the newest version? Only
// then does the app open its data (core-entry.js waits for window.__vmStart).
//
// The app's files are kept on the phone by the service worker (sw.js), so the
// app opens without internet. version.json on the server names the newest
// version. If it is newer than this page, the new files are fetched first, and
// the page starts again in the new version. Without internet, or when nothing
// comes for a while, the version on the phone starts.
//
// v50: a phone's internet often needs longer to wake up than the app may wait
// (seen: 13 seconds). So "no answer" is not "no new version": the question goes
// on while the app is open (web.js), and the new files are fetched meanwhile. A
// version that is complete on the phone is used at the next start, without any
// internet.
(function () {
  "use strict";
  const BUILD = "__VERSION__"; // the time of the build; a later one is newer
  const ANSWER_MS = 3500; // so long the app waits for an answer before it opens
  const PATIENT_MS = 30000; // so long the question itself may take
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

  /** The newest version on the server if it is newer than this one, "" if not, null without an answer. */
  async function newest() {
    if (!sw || navigator.onLine === false) return null;
    const stop = new AbortController();
    U.stop = () => stop.abort();
    const timer = setTimeout(() => stop.abort(), PATIENT_MS);
    try {
      const r = await fetch(`version.json?${Date.now()}`, { cache: "no-store", signal: stop.signal });
      const v = r.ok ? await r.json() : null;
      if (!v || typeof v.build !== "string") return null;
      return v.build > BUILD ? v.build : "";
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The files of a newer version are all on the phone; it only has to take over. */
  async function isReady() {
    const reg = await sw.getRegistration();
    return !!(reg && reg.waiting) && (await caches.keys()).some((k) => /^vomemocab-\d/.test(k) && k.slice(10) > BUILD);
  }

  /** The new version is on the phone and in charge: its files are the only ones left. */
  async function isHere() {
    const all = (await caches.keys()).filter((k) => /^vomemocab-\d/.test(k)).map((k) => k.slice(10));
    return all.length === 1 && all[0] > BUILD;
  }

  /**
   * Fetch the new version. step(0…1) after every file. Resolves to true when it is here.
   * With only: "files" it is fetched but does not take over yet.
   */
  async function fetchNew(step, only) {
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
        if (only && !reg.installing && reg.waiting) return true;
        if (reg.waiting) reg.waiting.postMessage({ vm: "go", loaded: true });
        if (reg.installing || reg.waiting || (reg.active && reg.active.state === "activating")) {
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

  const U = (window.__vmUpdate = { build: BUILD, sw, newest, isReady, isHere, fetchNew, cover, step, uncover, asked: null, stop: () => {}, failed: false, changed: () => kept("vmChanged", Date.now()) });
  window.__vmStart = (async () => {
    if (!sw || !sw.controller) return; // opened for the first time: everything has just come from the server
    let build = (await isReady()) ? "ready" : null;
    if (!build) {
      U.asked = newest();
      // Just changed to this version: it opens at once.
      const fresh = Date.now() - (kept("vmChanged") || 0) < 20000;
      build = fresh ? null : await Promise.race([U.asked, sleep(ANSWER_MS)]);
    }
    if (!build) return;
    U.failed = true; // (unless it works) web.js then fetches it quietly and asks
    if (!mayTry(build)) return;
    cover();
    if (await fetchNew(step)) {
      kept("vmChanged", Date.now());
      location.reload();
      await new Promise(() => {}); // the new version takes over
    }
    uncover();
  })().catch(uncover);

  if (sw) addEventListener("load", () => sw.register("sw.js", { updateViaCache: "none" }).catch(() => {}));
})();
