// v47: the first thing a new user sees: which language to practise (and the exam
// the app works towards), then the language of the menus. It covers the whole
// window; no page is seen before it. No pixel font in here (it is for reading).
//   FirstStart.run()    asks a new user, nobody else
//   FirstStart.isOpen()
window.FirstStart = (() => {
  // It speaks the language of the device until one is chosen.
  const TEXT = {
    en: {
      hello: "Welcome to Vomemocab",
      learn: "Which language do you want to practise?",
      why: "The app gets you ready for the standards of a well-known exam. Your words, exercises and marks follow it.",
      names: { en: "English", de: "German" },
      exam: (x) => `Reference: ${x}`,
      menus: "Which language should the app use?",
      menusWhy: "Menus, help and explanations are in this language.",
      next: "Next",
      back: "Back",
      start: "Start",
      later: "You can change both in Settings.",
      account: "I already have an account",
      starting: "Starting…",
    },
    de: {
      hello: "Willkommen bei Vomemocab",
      learn: "Welche Sprache möchtest du üben?",
      why: "Die App bereitet dich auf den Standard einer bekannten Prüfung vor. Wörter, Übungen und Bewertung richten sich danach.",
      names: { en: "Englisch", de: "Deutsch" },
      exam: (x) => `Maßstab: ${x}`,
      menus: "In welcher Sprache soll die App sein?",
      menusWhy: "Menüs, Hilfe und Erklärungen erscheinen in dieser Sprache.",
      next: "Weiter",
      back: "Zurück",
      start: "Los geht's",
      later: "Beides kannst du in den Einstellungen ändern.",
      account: "Ich habe schon ein Konto",
      starting: "Einen Moment …",
    },
  };
  const EXAM = { en: "IELTS", de: "Goethe-Zertifikat" };
  const NATIVE = { en: "English", de: "Deutsch" };

  let box = null;
  let done = null;
  const st = { step: 1, learn: null, ui: "en", account: false };

  const card = (name, value, on, title, sub) => `
    <label class="fs-card${on ? " on" : ""}">
      <input type="radio" name="${name}" value="${value}"${on ? " checked" : ""} />
      <b class="fs-code" aria-hidden="true">${value.toUpperCase()}</b>
      <span class="fs-name">${title}${sub ? `<small>${sub}</small>` : ""}</span>
      <span class="fs-tick" aria-hidden="true">${window.Art.tick(18)}</span>
    </label>`;

  function draw() {
    const t = TEXT[st.ui];
    const first = st.step === 1;
    const logo = document.querySelector(".rail-brand svg");
    box.lang = st.ui;
    box.querySelector(".fs-page").innerHTML = `
      <div class="fs-top">
        <span class="fs-logo" aria-hidden="true">${logo ? logo.outerHTML : ""}</span>
        ${first ? `<p class="fs-hello">${t.hello}</p>` : ""}
        <h1 id="fs-q">${first ? t.learn : t.menus}</h1>
        <p class="fs-why">${first ? t.why : t.menusWhy}</p>
      </div>
      <div class="fs-cards" role="radiogroup" aria-labelledby="fs-q">
        ${["en", "de"]
          .map((c) => (first ? card("fs-learn", c, st.learn === c, t.names[c], t.exam(EXAM[c])) : card("fs-ui", c, st.ui === c, NATIVE[c], "")))
          .join("")}
      </div>
      <div class="fs-foot">
        ${first ? `<button type="button" class="fs-link" data-fs="account">${t.account}</button>` : `<button type="button" class="secondary" data-fs="back">${t.back}</button>`}
        <button type="button" class="primary" data-fs="next"${first && !st.learn ? " disabled" : ""}>${first ? t.next : t.start}</button>
      </div>
      <p class="fs-later">${first ? "" : t.later}</p>`;
    box.querySelectorAll("input").forEach((x) =>
      x.addEventListener("change", () => {
        st[first ? "learn" : "ui"] = x.value;
        draw();
        const again = box.querySelector("input:checked");
        if (again) again.focus({ preventScroll: true });
      })
    );
    box.querySelectorAll("[data-fs]").forEach((b) => b.addEventListener("click", () => go(b.dataset.fs)));
  }

  function go(what) {
    if (what === "back") Object.assign(st, { step: 1, account: false });
    else if (what === "account") Object.assign(st, { step: 2, account: true, learn: null });
    else if (st.step === 1) {
      if (!st.learn) return;
      st.step = 2;
    } else return finish();
    draw();
    const page = box.querySelector(".fs-page");
    if (window.Motion) window.Motion.enter(page, what === "back" ? -1 : 1);
    const at = box.querySelector("input:checked") || box.querySelector("input");
    if (at) at.focus({ preventScroll: true });
  }

  async function finish() {
    const b = box.querySelector('[data-fs="next"]');
    b.disabled = true;
    b.textContent = TEXT[st.ui].starting;
    const r = await window.api.startChoose({ learn: st.learn, ui: st.ui });
    if (r && r.restart) return; // the app starts again in the chosen languages
    close();
  }

  function close() {
    if (!box) return;
    const old = box;
    box = null;
    document.getElementById("app").inert = false;
    old.classList.add("closing");
    setTimeout(() => old.remove(), 160);
    if (done) done();
  }

  async function run() {
    let known = false;
    try {
      known = localStorage.getItem("vmTutorial") === "1";
    } catch (e) {
      /* not kept on this device */
    }
    if (!window.api.startAsk || !(await window.api.startAsk(known))) return;
    st.ui = /^de\b/i.test(navigator.language || "") ? "de" : "en";
    box = document.createElement("div");
    box.className = "fs";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "fs-q");
    box.setAttribute("data-i18n-skip", "");
    box.innerHTML = `<div class="fs-sea" aria-hidden="true"></div><div class="fs-page"></div>`;
    document.body.appendChild(box);
    document.getElementById("app").inert = true;
    draw();
    const ended = new Promise((r) => (done = r));
    run.ended = ended;
  }

  return { run, close, isOpen: () => !!box, ended: () => run.ended || Promise.resolve() };
})();
