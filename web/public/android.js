// The Android app (folder android/) shows these same pages in its own window.
// This file connects them to the phone: its voices, the clipboard, files, the
// back button, and words sent from other apps. Everywhere else it does nothing.
//
// Both sides send each other short JSON messages. The Android side is kept
// small, so that almost everything can be changed here, without a new APK.
(function () {
  "use strict";
  const phone = window.VomemocabAndroid;
  if (!phone) return;
  document.documentElement.classList.add("is-android");

  let last = 0;
  const waiting = new Map(); // number of a question -> its answer's receiver
  const on = {};
  const tell = (what, more) => phone.postMessage(JSON.stringify({ do: what, ...more }));
  const ask = (what, more) =>
    new Promise((ok) => {
      waiting.set(++last, ok);
      tell(what, { n: last, ...more });
    });
  phone.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.n && waiting.has(m.n)) {
      waiting.get(m.n)(m);
      waiting.delete(m.n);
    } else if (on[m.on]) on[m.on](m);
  };

  // ---- the phone's voices, in the shape that browsers have (speechSynthesis) ----
  let voices = [];
  const heard = new Set(); // "voiceschanged"
  const active = new Map(); // number -> utterance that is spoken or waits
  class Utterance {
    constructor(text) {
      Object.assign(this, { text: String(text == null ? "" : text), lang: "", voice: null, rate: 1, pitch: 1, volume: 1 });
    }
  }
  const fire = (u, type, more) => {
    const fn = u[`on${type}`];
    if (fn) fn.call(u, { type, utterance: u, charIndex: 0, name: "", ...more });
  };
  window.SpeechSynthesisUtterance = Utterance;
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      free: true, // it may speak before the first touch
      paused: false,
      get speaking() {
        return active.size > 0;
      },
      get pending() {
        return active.size > 1;
      },
      getVoices: () => voices.slice(),
      speak(u) {
        const id = ++last;
        active.set(id, u);
        tell("speak", { id, text: u.text, lang: (u.voice && u.voice.lang) || u.lang || "en-GB", rate: u.rate, volume: u.volume });
      },
      cancel() {
        const cut = [...active.values()];
        active.clear();
        tell("quiet");
        setTimeout(() => cut.forEach((u) => fire(u, "error", { error: "canceled" })), 0);
      },
      pause() {},
      resume() {},
      addEventListener: (type, fn) => type === "voiceschanged" && heard.add(fn),
      removeEventListener: (type, fn) => heard.delete(fn),
    },
  });
  on.speech = (m) => {
    const u = active.get(m.id);
    if (!u) return;
    if (m.what === "end" || m.what === "error") active.delete(m.id);
    if (m.what === "word") fire(u, "boundary", { name: "word", charIndex: m.at });
    else fire(u, m.what, { error: m.error });
  };
  on.voices = (m) => {
    voices = m.langs.map((lang) => ({ name: lang, voiceURI: lang, lang, localService: true, default: false }));
    [...heard].forEach((fn) => fn());
  };

  // ---- the clipboard, and pages outside the app ----
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      readText: async () => (await ask("paste")).text || "",
      writeText: async (text) => void (await ask("copy", { text: String(text) })),
    },
  });
  window.open = (url) => {
    if (/^(https?|mailto):/i.test(url)) tell("open", { url: String(url) });
    return null;
  };

  // ---- used by the pages ----
  window.__vmAndroid = {
    /** Save a file where the person chooses. Resolves to { ok } or { canceled } or { error }. */
    save: (name, text) => ask("save", { name, text }),
    voiceSettings: () => tell("voiceSettings"),
    /** The button in the Quick Settings (from version 2 of the app on). */
    hasTile: Number((/VomemocabAndroid\/(\d+)/.exec(navigator.userAgent) || [])[1]) >= 2,
    addTile: async () => (await ask("addTile")).result, // "added", "no" or "by hand"
  };

  // ---- words and sentences sent from other apps ----
  // They wait on the Android side until they are safely in the Inbox.
  const t = (s) => (window.t ? window.t(s) : s);
  let adding = Promise.resolve();
  const done = new Set();
  on.texts = (m) => {
    adding = adding.then(async () => {
      let added = 0;
      let here = 0;
      let bad = 0;
      for (const x of m.list) {
        if (done.has(x.id)) continue;
        try {
          const r = await window.api.inboxAddText({ text: x.text, source: "shared" });
          if (r.result === "added") added++;
          else if (r.result === "duplicate") here++;
          else bad++;
          done.add(x.id);
        } catch (e) {
          /* it is still there the next time */
        }
      }
      if (window.__vmFlush) await window.__vmFlush();
      tell("textsDone", { ids: m.list.filter((x) => done.has(x.id)).map((x) => x.id) });
      const say = added
        ? added === 1
          ? "Added to your Inbox."
          : `${added} texts added to your Inbox.`
        : here
          ? "It is already in your Inbox."
          : bad
            ? "That is too long for the Inbox. Copy a word, a short phrase or one sentence."
            : "";
      if (!say || !window.Motion) return;
      const show = typeof App !== "undefined" && App.state.tab === "inbox";
      if (show) App.renderView();
      window.Motion.toast(t(say), { action: t(show ? "OK" : "Open the Inbox"), ms: 5000, onAction: () => !show && App.navigate("inbox") });
    });
  };

  // ---- the keyboard ----
  // Android 16 sometimes doesn't notice that a field has the cursor. The app
  // looks at that when a field is entered, and connects the keyboard again.
  const FIELD = "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='password'], input[type='number'], input[type='url'], input[type='tel'], textarea, [contenteditable='true']";
  let entered = [];
  const enter = () => {
    entered.forEach(clearTimeout);
    entered = [250, 900].map((ms) =>
      setTimeout(() => {
        const e = document.activeElement;
        if (e && e.matches(FIELD) && !e.readOnly && !e.disabled && document.hasFocus() && navigator.userActivation.hasBeenActive) tell("typing");
      }, ms)
    );
  };
  document.addEventListener("focusin", enter);
  document.addEventListener("click", (e) => e.target === document.activeElement && enter());

  // ---- the back button: one step back, as in every Android app ----
  // true: something happened here. false: the app goes to the background.
  const seen = (e) => !!e && e.getClientRects().length > 0;
  const press = (sel) => {
    const e = [...document.querySelectorAll(sel)].find(seen);
    if (e) e.click();
    return !!e;
  };
  const escape = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  window.__vmBack = () => {
    if (document.querySelector(".vm-start") || typeof App === "undefined" || !App.state) return false;
    if (window.FirstStart && window.FirstStart.isOpen()) return press('.fs [data-fs="back"]');
    if (document.querySelector(".app-dialog-wrap:not(.closing)") || (window.Tutorial && window.Tutorial.isOpen()) || document.querySelector(".m-more.open")) {
      escape();
      return true;
    }
    if (press("#btn-leave, .m-pages > .mp-top .mp-leave, #fx-quit, #use-back, #err-back, #btn-back, .sheets-layout.open #sheet-back, #btn-close-add")) return true;
    if (App.state.tab !== "today") {
      App.navigate("today");
      return true;
    }
    return false;
  };

  // The app is open and can take what waits (window.api exists from core.js on).
  addEventListener("DOMContentLoaded", async () => {
    await window.__vmStart;
    const lang = await window.api.langInfo();
    tell("ready");
    // The phone needs a moment to load a voice: it does so now, silently, and
    // the first word comes without delay.
    for (const v of (lang && lang.voices) || []) {
      const u = new Utterance("a");
      u.lang = v.replace("_", "-");
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
  });
  tell("hello");
})();
