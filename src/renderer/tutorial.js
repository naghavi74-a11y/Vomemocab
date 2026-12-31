// v35: the tutorial. The character of the AI in use stands on a signboard in the
// sea and explains the app:
//   Tutorial.start()     the tour: every section, in the order a word travels
//                        (collect it, learn it, check it), then the setup pages
//   Tutorial.help(id)    one section only (the Help button next to a page title)
//   Tutorial.firstRun()  the tour, once, for someone who has no words yet
// Every text is written here in English; i18n.js translates it like the rest of
// the app. No pixel font in here (tutorial.css): it is for reading.
window.Tutorial = (() => {
  const SEEN = "vmTutorial";
  const ALL = [
    { name: "Collect", ids: ["inbox", "words"] },
    { name: "Learn", ids: ["sheets", "today"] },
    { name: "Check", ids: ["exams", "mistakes", "progress"] },
    { name: "Setup", ids: ["settings", "aisetup", "log"] },
  ];
  // Only the pages this account has (v36).
  const chapters = () => ALL.map((c) => ({ name: c.name, ids: c.ids.filter((id) => TABS.some((t) => t.id === id)) }));
  const tour = () => ["welcome", ...chapters().flatMap((c) => c.ids), "finish"];

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const icon = (id) => `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${TAB_ICONS[id] || ""}</svg>`;
  const logo = () => {
    const s = document.querySelector(".rail-brand svg");
    return s ? s.outerHTML : "";
  };
  const labelOf = (id) => (TABS.find((t) => t.id === id) || {}).label || "";

  // ------------------------------------------------------------------ texts
  // lead: what the page is for. points: [name on the screen, one short sentence].
  // e: what this app and account can do (see look()).
  const TEXT = {
    welcome: (e) => ({
      title: "Welcome to Vomemocab",
      lead: e.egg
        ? "Hi, I'm your guide. I'm still an egg, because no AI is connected yet. I hatch when you log in."
        : "Hi, I'm your guide. Every AI in this app has its own character, and I belong to yours.",
      chapters: [
        ["Collect", "Save the words you meet."],
        ["Learn", "Practise them a little every day."],
        ["Check", "Test yourself and fix mistakes."],
        ["Setup", "Your account, language and AI."],
      ],
    }),

    inbox: (e) => ({
      lead: "New words land here first. When you read something and meet a new word, send it to the Inbox.",
      points: [
        e.web
          ? window.__vmAndroid
            ? ["From any app", "Hold a word and choose Vomemocab in the menu that opens (it may be behind ⋮). The app stays closed. More ways are in Settings."]
            : ["Paste", "Copy a word or a sentence in any app, then tap Paste here."]
          : [{ keys: e.keys }, e.capture ? "Select a word in any app, like a web page or a PDF, and press these keys." : "Select a word in any app and press these keys. First turn word capture on in Settings."],
        ["A whole sentence", e.web ? "Paste a sentence and tap the word in it. You then learn the meaning you met." : "Send a sentence and click the word in it. You then learn the meaning you met."],
        ["High value", "This tag marks the most useful words, so you can learn them first."],
        ["New session", "Tick some words. They gather in this box, where you can take them out again. Press Create session, and they move to Words and get a study sheet."],
        ["The pencil", e.web ? "The wrong word? Tap another word in its sentence, or type it." : "The wrong word? Click another word in its sentence, or type it."],
      ],
    }),

    words: (e) => ({
      lead: "This is your word library. Words are kept in sessions: small groups that you learn together.",
      points: [
        ["Add new words", "Write one word per line. After | add the sentence where you met it, and you learn that meaning."],
        ["Sessions", e.web ? "Tap a session: its words open under it. If you delete it, its words go back to the Inbox." : "Click a session to see its words. If you delete it, its words go back to the Inbox."],
        ["Search", "Finds a word in all sessions."],
        ["The brain", "It shows how long you will remember a word: grey is new, gold is mastered."],
        [e.web ? "Tap a word" : "Click a word", "See its five skills, listen to it, change it, or move it back to the Inbox."],
      ],
    }),

    sheets: (e) => ({
      lead: "The AI writes a study sheet for every session: meanings, typical phrases, prepositions, word family and common mistakes.",
      points: [
        ["Words above the card", "On a phone, one word is shown at a time. Tap another word, or press Next. Your notes come last."],
        ["Core card", "A new word shows only the most important facts. Its full sheet opens when you remember it on a later day."],
        ["Show", "Answer in your head first, then press Show. That helps more than reading."],
        ["Check my sentence", "Write a sentence with the word, and the AI corrects it."],
        ["Regenerate", "Writes the sheet again if you don't like it."],
        e.chat && ["Ask the AI", "Ask anything about these words."],
      ],
    }),

    today: (e) => ({
      lead: "The most important page. Practise here every day: each word comes back just before you forget it.",
      points: [
        ["Four short parts", "Choose, type, listen, use. Any two keep your streak, all four make a full day."],
        ["A mistake", "The word comes back at the end of the part, and the new question asks for exactly what went wrong, until you get it right."],
        ["I'm guessing", "Press this when you are not sure. The word then comes back sooner."],
        ["Something is wrong", "Press this under a question that is wrong. It no longer counts, and it is sent to be fixed."],
        ["Keep going", "After a full day: more words, new ones first, and harder questions."],
        e.tasks && ["This week", "A reading and a writing task made with your words."],
      ],
    }),

    exams: (e) => ({
      lead: "Test yourself once a week. The questions go from easy to hard: meanings, multiple choice, error correction and free writing.",
      points: [
        ["New exam", "Choose the words and the size. Smart review picks the best words for you."],
        ["Your answers", e.explain ? "Every answer is corrected. Explain more gives the full reason." : "Every answer is corrected, with the reason."],
        ["Something is wrong", "Press this under a question that is wrong. It no longer counts, and it is sent to be fixed."],
        ["Practise my mistakes", "Makes a new exam from the words you got wrong."],
        e.mistakes && ["Fix my mistakes", "A short exam about the topics in New mistakes."],
      ],
    }),

    mistakes: (e) => ({
      lead: "When you write a sentence, the AI also finds other mistakes in it, like grammar or spelling. They are collected here by topic.",
      points: [
        [e.web ? "Tap a topic" : "Click a topic", "See the rule and your own sentences, corrected."],
        ["Make study sheet", "The AI explains the topic with examples and a small test."],
        e.mistakes && ["Practise this", "Starts a short exam. A topic is fixed after good results on 3 different days."],
        ["This isn't a mistake", "Press it when the AI was wrong."],
        ["On Today", "One question a day is a sentence of yours: which version is right?"],
        e.mistakes && ["Analysis", "Describes your patterns and what to work on first."],
      ],
    }),

    progress: () => ({
      lead: "This page shows what you really remember.",
      points: [
        ["Focus now", "What helps you most at the moment, worked out from all your answers. Train it starts a round about exactly that."],
        ["Memory strength", "Five steps from New to Mastered. A word moves up when you remember it after a longer break."],
        ["Skills", "How many answers are right in each part of knowing a word. An arrow shows what got better or worse."],
        ["Your learning profile", "What the app has learned about you. The AI uses it to write sentences, questions and explanations that fit you."],
        ["Monthly retention check", "Up to 10 words you know well, without hints. It takes about 5 minutes."],
        ["How it's going", "Compares your results with the targets."],
        ["Words that keep slipping", "Words you forgot 3 times or more. Get a fresh explanation for them."],
      ],
    }),

    settings: (e) => ({
      lead: "Set up the app here, and start with your account.",
      points: [
        ["Account", "Log in with your email. The first time you get a code, then you choose a password. Every device then shows the same words and progress by itself, and AI is included."],
        ["Language", "Choose the language you learn, and the language of the menus."],
        ["AI model", e.ownKey ? "Use the AI of your account, or your own API key. The green light shows that it works." : "The AI comes with your account. The green light shows that it works."],
        e.web ? ["Sounds", "Choose the sound effects, the music and the volume."] : ["Word capture", "Choose the keys that send a word to the Inbox. The daily reminder, voices and sounds are here too."],
        ["Backup", "Save all your learning in one file, or bring it back."],
      ],
    }),

    aisetup: (e) => ({
      lead: "Here you can tell the AI what you want. The app also works well if you change nothing.",
      points: [
        ["Standing notes to the AI", e.learning === "de" ? "Write down your goal, like Goethe-Zertifikat B2. The AI reads it every time." : "Write down your goal, like IELTS band 7. The AI reads it every time."],
        ["Request instructions", "Change how sheets, exams and corrections are written. Reset to default brings the original back."],
        ["Learner history", "See what the AI knows about your words and mistakes."],
      ],
    }),

    log: (e) => ({
      lead: "A diary of everything the app does. You need it only when something goes wrong.",
      points: [
        ["Red lines", e.web ? "Something failed. Tap the line to see why." : "Something failed. Click the line to see why."],
        ["Copy all", "Copies the whole list, so you can send it to someone who helps you."],
        ["Clear", "Empties the list."],
      ],
    }),

    finish: (e) => ({
      title: "Now it's your turn",
      lead: "That is the whole app. Start with these three steps.",
      steps: [
        ["Log in", "In Settings, with your email.", e.signedIn],
        ["Add your first words", "Five are enough. Use Words or the Inbox.", e.hasWords],
        ["Practise on Today", "A few minutes every day.", false],
      ],
      note: "I'm always here: in Settings, and behind the Help button in every section.",
    }),
  };

  // --------------------------------------------------------------- pictures
  // One small picture per section on the board, made from the app's own art.
  // Each moves once when it appears and then stands still.
  const EX = {
    en: { word: "meticulous", before: "She keeps ", after: " notes.", meaning: "very careful, with every detail", phrase: "meticulous planning", list: ["meticulous", "reluctant", "thorough"], wrong: "go", right: "goes", s1: "She ", s2: " home.", goal: "IELTS band 7" },
    de: { word: "sorgfältig", before: "Sie arbeitet ", after: ".", meaning: "sehr genau, mit viel Mühe", phrase: "sorgfältig planen", list: ["sorgfältig", "zögerlich", "gründlich"], wrong: "habe", right: "bin", s1: "Ich ", s2: " gegangen.", goal: "Goethe B2" },
  };
  const bars = (...w) => w.map((x) => `<i class="tu-bar" style="width:${x}px"></i>`).join("");
  const PIC = {
    welcome: () => `
      <i class="tuw-road"></i><i class="tuw-word"></i>
      ${["inbox", "sheets", "exams"].map((id, i) => `<span class="tuw-stop s${i + 1}">${icon(id)}</span>`).join("")}
      ${["Collect", "Learn", "Check"].map((t, i) => `<b class="tuw-name s${i + 1}">${t}</b>`).join("")}`,

    inbox: (e, x) => `
      <div class="tui-page">${bars(150)}<p data-i18n-skip>${x.before}<mark>${x.word}</mark>${x.after}</p>${bars(170, 120)}</div>
      <div class="tui-keys">${e.web ? `<b>Copy</b><b>Paste</b>` : e.keys.map((k) => `<b>${esc(k)}</b>`).join("")}</div>
      <span class="tui-fly" data-i18n-skip>${x.word}</span>
      <span class="tui-tray">${icon("inbox")}<em>1</em></span>`,

    words: (e, x) => [0, 2, 4]
      .map((lv, i) => `<div class="tuo-row r${i + 1}">${window.Brain.small(lv, 40, { label: "" })}<span data-i18n-skip>${x.list[i]}</span><i class="tuo-bar"><i style="width:${[8, 55, 100][i]}%;background:${["#9AA6B8", "#2FA4EE", "#F2B705"][i]}"></i></i></div>`)
      .join(""),

    sheets: (e, x) => `
      <div class="tus-word" data-i18n-skip>${x.word}</div>
      <p class="tus-mean" data-i18n-skip>${x.meaning}</p>
      <div class="tus-q">${bars(128, 84)}<b>Show</b><span data-i18n-skip>${x.phrase}</span></div>`,

    today: () => `
      <div class="tut-row">${["meaning", "recall", "listening", "send"].map((k) => window.Art.spot(k, 48)).join(`<i></i>`)}</div>
      <div class="tut-go"><i class="tu-bar"></i><b>Start part 1</b></div>`,

    exams: () => ["1", "2", "3A", "3B"].map((n, i) => `<span class="tue-step s${i + 1}"><b>${n}</b></span>`).join("") + `<svg class="tue-flag" viewBox="0 0 12 14" shape-rendering="crispEdges"><rect x="1" y="0" width="1" height="14" fill="#17213A"/><rect x="2" y="1" width="8" height="1" fill="#FFC23D"/><rect x="2" y="2" width="7" height="2" fill="#FFC23D"/><rect x="2" y="4" width="8" height="1" fill="#FFC23D"/><rect x="2" y="5" width="8" height="1" fill="#D99A00"/></svg>`,

    mistakes: (e, x) => `
      <p class="tum-line" data-i18n-skip>${x.s1}<s>${x.wrong}</s> <b>${x.right}</b>${x.s2}</p>
      <div class="tum-foot"><span class="tum-pips"><i></i><i></i><i></i></span><span class="tum-tag">Fixed</span></div>`,

    progress: () => `
      <div class="tup-row">${[0, 1, 2, 3, 4].map((i) => `<span class="s${i + 1}">${window.Brain.small(i, 43, { label: "" })}</span>`).join("")}</div>
      <div class="tup-names"><span>New</span><i></i><span>Mastered</span></div>`,

    settings: () => `
      <svg class="tug-pc" viewBox="0 0 26 21" shape-rendering="crispEdges"><path fill="#17213A" d="M1 0h24v1h1v15h-1v1H1v-1H0V1h1z"/><path fill="#E3F1FA" d="M2 2h22v13H2z"/><path fill="#17213A" d="M10 17h6v2h3v2H7v-2h3z"/></svg>
      <svg class="tug-ph" viewBox="0 0 13 21" shape-rendering="crispEdges"><path fill="#17213A" d="M1 0h11v1h1v19h-1v1H1v-1H0V1h1z"/><path fill="#E3F1FA" d="M2 3h9v13H2z"/><path fill="#fff" d="M5 18h3v1H5z"/></svg>
      <svg class="tug-sync" viewBox="0 0 11 12" shape-rendering="crispEdges" fill="#24639B"><path d="M0 2h7V0h1v1h1v1h1v1H9v1H8v1H7V3H0z"/><path d="M11 9H4v2H3v-1H2V9H1V8h1V7h1V6h1v2h7z"/></svg>
      <i class="tug-w a1"></i><i class="tug-w a2"></i><i class="tug-w a3"></i><i class="tug-w b1"></i><i class="tug-w b2"></i><i class="tug-w b3"></i>`,

    aisetup: (e, x) => `
      <div class="tua-note" data-i18n-skip><i></i>${x.goal}</div>
      <i class="tua-wire"></i><i class="tua-dot"></i>
      <span class="tua-chip">${icon("aisetup")}</span>`,

    log: () => [0, 1, 2, 3].map((i) => `<div class="tul-row${i === 2 ? " bad" : ""}"><i></i>${bars([120, 150, 134, 104][i])}</div>`).join("") + `<div class="tul-why">${bars(150, 96)}</div>`,

    finish: () => window.Brain.big(4, 196, { anim: true, label: "" }),
  };

  // --------------------------------------------------------------- the panel
  let box = null; // the open tutorial: { el, mode, i, env, back }

  // What this app and account can do, so that the texts promise nothing else.
  async function look() {
    const get = async (fn) => {
      try {
        return (await window.api[fn]()) || {};
      } catch (e) {
        return {};
      }
    };
    const [cap, acc, cfg, stats] = await Promise.all([get("captureGet"), get("accountStatus"), get("aiConfig"), get("overallStats")]);
    const off = (acc.usesAccountAi && acc.plan && acc.plan.off) || {};
    const web = !!window.api.isWeb;
    return {
      web,
      keys: String(cap.hotkey || "CommandOrControl+Q").replace("CommandOrControl", "Ctrl").split("+"),
      capture: cap.enabled !== false,
      egg: !cfg.configured && window.Mascot.active() === "none",
      configured: !!cfg.configured,
      signedIn: !!acc.signedIn,
      hasWords: (stats.totalWords || 0) > 0,
      chat: !!cfg.configured && !off.chat,
      explain: !off.explain,
      tasks: !off.tasks,
      mistakes: !off.mistakes,
      ownKey: acc.ownKey !== false,
      learning: (window.LANG && window.LANG.code) || "en",
    };
  }

  // "1": seen. "again": show it once more after the restart in another language.
  function remember(v) {
    try {
      localStorage.setItem(SEEN, v);
    } catch (e) {
      /* it may show once more */
    }
  }

  const reduced = () => !!(window.Motion && window.Motion.reduced());
  const stepId = () => (box.mode === "tour" ? box.steps[box.i] : box.id);

  function build(mode) {
    const el = document.createElement("div");
    el.className = `tu tu-${mode}`;
    el.innerHTML = `
      <div class="tu-light"></div>
      <div class="tu-place">
        <section class="tu-box" role="dialog" aria-modal="true" aria-labelledby="tu-title" aria-describedby="tu-lead" tabindex="-1">
          <div class="tu-stage" aria-hidden="true">
            <i class="tu-cloud"></i><i class="tu-cloud two"></i>
            <div class="tu-mascot"></div>
            <div class="tu-board"><div class="tu-pic"></div></div>
            <div class="tu-sea"></div>
          </div>
          <div class="tu-talk">
            <i class="tu-tail" aria-hidden="true"></i>
            <div class="tu-text" aria-live="polite"></div>
          </div>
          <footer class="tu-foot"></footer>
          <button type="button" class="tu-x" data-sfx="close" aria-label="Close the tutorial"><svg viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M0 0h2v1h1v1h1v1h1V2h1V1h1V0h2v2H8v1H7v1H6v1h1v1h1v1h1v2H7V8H6V7H5V6H4v1H3v1H2v1H0V7h1V6h1V5h1V4H2V3H1V2H0z"/></svg></button>
        </section>
      </div>`;
    return el;
  }

  function textHtml(id, e) {
    const d = TEXT[id](e);
    const points = (d.points || []).filter(Boolean);
    const where = box.mode === "tour" && underMore(id) ? `<span class="tu-where">Under “More”</span>` : "";
    return `
      <header class="tu-head">
        ${id === "welcome" ? `<span class="tu-logo">${logo()}</span>` : d.title ? "" : `<span class="tu-icon">${icon(id)}</span>`}
        <h2 id="tu-title">${d.title || labelOf(id)}</h2>${where}
      </header>
      <p class="tu-lead" id="tu-lead">${d.lead}</p>
      ${
        points.length
          ? `<dl class="tu-points">${points
              .map(([name, say]) => `<div><dt>${name.keys ? name.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join("") : name}</dt><dd>${say}</dd></div>`)
              .join("")}</dl>`
          : ""
      }
      ${
        d.chapters
          ? `<dl class="tu-points tu-chapters">${d.chapters
              .map(([name, say], i) => `<div><dt>${name}</dt><dd>${say}<span class="tu-pages">${chapters()[i].ids.map((x) => `<span>${icon(x)}<em>${labelOf(x)}</em></span>`).join("")}</span></dd></div>`)
              .join("")}</dl>`
          : ""
      }
      ${
        d.steps
          ? `<ol class="tu-steps">${d.steps
              .map(([name, say, done], i) => `<li class="${done ? "done" : ""}"><span class="tu-num">${done ? `<svg viewBox="0 0 9 7" shape-rendering="crispEdges" role="img" aria-label="Done"><path fill="currentColor" d="M7 0h2v2H8v1H7v1H6v1H5v1H4v1H3V6H2V5H1V4H0V2h2v1h1v1h1V3h1V2h1V1h1z"/></svg>` : i + 1}</span><span><b>${name}</b><em>${say}</em></span></li>`)
              .join("")}</ol>`
          : ""
      }
      ${d.note ? `<p class="tu-note">${d.note}</p>` : ""}`;
  }

  // The word's path: ten small steps in four chapters.
  function pathHtml(id) {
    const at = box.steps.indexOf(id);
    return `<div class="tu-path" role="img" aria-label="Step ${at + 1} of ${box.steps.length}">${chapters().map((c) => {
      const now = c.ids.includes(id);
      return `<span class="tu-chap${now ? " now" : ""}"><span class="tu-dots">${c.ids.map((x) => `<i class="${x === id ? "now" : box.steps.indexOf(x) < at ? "past" : ""}"></i>`).join("")}</span><em>${c.name}</em></span>`;
    }).join("")}</div>`;
  }

  function footHtml(id) {
    if (box.mode === "help")
      return `<button type="button" class="tu-link" data-tu="all" data-sfx="open">See the whole tutorial</button><div class="tu-btns"><button type="button" class="primary" data-tu="close" data-sfx="close">Got it</button></div>`;
    const back = box.i > 0;
    const last = id === "finish";
    return `${back ? pathHtml(id) : langHtml()}<div class="tu-btns">
      <button type="button" class="secondary" data-tu="${back ? "back" : "close"}" data-sfx="${back ? "back" : "close"}">${back ? "Back" : "Skip"}</button>
      <button type="button" class="primary" data-tu="${last ? "go" : "next"}" data-sfx="${last ? "done" : "next"}">${last ? goal().label : back ? "Next" : "Start"}</button></div>`;
  }

  // The welcome can be read in the app's other languages.
  function langHtml() {
    const L = window.LANG || {};
    return `<div class="tu-langs" data-i18n-skip>${(L.uiLanguages || [])
      .filter((u) => u.code !== (L.ui || "en"))
      .map((u) => `<button type="button" class="tu-link" data-tu="lang" data-lang="${esc(u.code)}" lang="${esc(u.code)}">${esc(u.native)}</button>`)
      .join("")}</div>`;
  }
  async function setLang(code) {
    const was = box;
    was.el.querySelectorAll(".tu-foot button").forEach((x) => (x.disabled = true));
    was.el.querySelector(".tu-lead").textContent = "Restarting…";
    was.el.querySelector(".tu-mascot").innerHTML = window.Mascot.svg(window.Mascot.active(), "thinking");
    remember("again");
    const r = await window.api.langSetUi(code).catch(() => null);
    if ((!r || !r.ok || r.same) && box === was) draw(0);
  }

  // The last button leads to the first thing that is still to do.
  function goal() {
    const e = box.env;
    return !e.configured ? { label: "Go to Settings", tab: "settings" } : !e.hasWords ? { label: "Add my first words", tab: "words" } : { label: "Go to Today", tab: "today" };
  }

  function talk(trans) {
    const m = box.el.querySelector(".tu-mascot");
    m.innerHTML = window.Mascot.svg(window.Mascot.active(), "idle", trans);
    m.classList.remove("talking");
    void m.offsetWidth; // start the movement again
    m.classList.add("talking");
    clearTimeout(box.sound);
    box.sound = setTimeout(() => window.Sfx && window.Sfx.play("talk"), 170);
  }

  // dir: 1 = the next step, -1 = the one before, 0 = just opened
  function draw(dir) {
    const id = stepId();
    const { el, env } = box;
    const x = EX[env.learning] || EX.en;
    el.dataset.step = id;
    const at = document.activeElement;
    const tabbed = at && at.dataset && el.contains(at) && at.matches(":focus-visible") ? at.dataset.tu : null;
    const text = el.querySelector(".tu-text");
    text.innerHTML = textHtml(id, env);
    text.scrollTop = 0;
    el.querySelector(".tu-foot").innerHTML = footHtml(id);
    const pic = el.querySelector(".tu-pic");
    pic.className = `tu-pic pic-${id}`;
    pic.innerHTML = PIC[id](env, x);
    requestAnimationFrame(more); // (once the text is translated)
    if (dir && window.Motion) window.Motion.enter(text, dir);
    talk(id === "finish" ? "done" : id === "welcome" ? "wake" : "");
    light(id);
    const again = tabbed && (el.querySelector(`[data-tu="${tabbed}"]`) || el.querySelector(".tu-btns .primary"));
    (again || el.querySelector(".tu-box")).focus({ preventScroll: true });
  }

  // Text that goes on below the edge fades out there.
  function more() {
    if (!box || !box.el) return;
    const text = box.el.querySelector(".tu-text");
    text.parentElement.classList.toggle("more", text.scrollHeight - text.scrollTop - text.clientHeight > 6);
  }

  // ---- the light on the menu: it shows where the section is
  function menuItem(id) {
    const seen = (n) => n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
    const phone = document.querySelector(`.m-tabs [data-tab="${id}"]`) || document.querySelector(".m-tabs [data-more]");
    if (seen(phone)) return phone;
    const i = TABS.findIndex((t) => t.id === id);
    const pc = document.querySelectorAll("#tabs .tab-btn")[i];
    return i >= 0 && seen(pc) ? pc : null;
  }
  function underMore(id) {
    const it = TABS.some((t) => t.id === id) && menuItem(id);
    return !!(it && it.hasAttribute("data-more"));
  }
  function light(id) {
    const el = box.el.querySelector(".tu-light");
    const item = box.mode === "tour" && TABS.some((t) => t.id === id) ? menuItem(id) : null;
    if (item && item.scrollIntoView) item.scrollIntoView({ block: "nearest" });
    const r = item && item.getBoundingClientRect();
    const was = el.classList.contains("on");
    if (r) {
      if (!was) el.style.transition = "none"; // the first light is there at once
      Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      if (!was) {
        void el.offsetWidth;
        el.style.transition = "";
      }
    }
    el.classList.toggle("on", !!r);
  }
  // The panel keeps clear of the side menu (PC) or the tab bar (phone).
  function place() {
    if (!box) return;
    const rail = document.querySelector(".rail");
    const bar = document.querySelector(".m-tabs");
    const phone = !!window.api.isWeb && window.matchMedia("(max-width: 760px)").matches;
    const barTop = phone && bar && bar.getClientRects().length ? bar.getBoundingClientRect().top : innerHeight;
    const r = rail && rail.getBoundingClientRect();
    const s = box.el.style;
    box.el.classList.toggle("phone", phone && innerHeight > 480); // (on its side: the wide layout)
    s.setProperty("--tu-left", !phone && r && r.height > r.width ? `${Math.round(r.right)}px` : "0px");
    s.setProperty("--tu-bottom", `${Math.max(0, Math.round(innerHeight - barTop))}px`);
    light(stepId());
    more();
  }

  // ---- open, move, close
  async function open(mode, id) {
    if (box) close(true);
    const mine = (box = { mode, id, i: 0, steps: tour(), env: null, el: null, back: document.activeElement });
    mine.env = await look();
    if (box !== mine) return; // closed again meanwhile
    mine.el = build(mode);
    // everything behind the panel rests: no focus, no clicks, no keys
    // (a question of the app itself stays usable)
    mine.rest = Array.from(document.body.children).filter((n) => n.tagName !== "SCRIPT" && !n.inert && !n.matches(".app-dialog-wrap, .mo-toast"));
    mine.rest.forEach((n) => (n.inert = true));
    if (mine.back && mine.back.blur) mine.back.blur();
    document.documentElement.classList.remove("kb-open"); // the keyboard goes, the tab bar is back
    document.body.appendChild(mine.el);
    mine.el.addEventListener("click", onClick);
    mine.el.querySelector(".tu-text").addEventListener("scroll", more, { passive: true });
    document.addEventListener("keydown", onKey, true);
    addEventListener("resize", place);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", place);
    place();
    draw(0);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(more);
  }

  function close(quiet) {
    const b = box;
    if (!b) return;
    if (b.mode === "tour" && !quiet) remember("1");
    box = null;
    clearTimeout(b.sound);
    document.removeEventListener("keydown", onKey, true);
    removeEventListener("resize", place);
    if (window.visualViewport) window.visualViewport.removeEventListener("resize", place);
    (b.rest || []).forEach((n) => (n.inert = false));
    if (!b.el) return;
    const gone = () => b.el.remove();
    if (quiet || reduced()) gone();
    else {
      b.el.classList.add("closing");
      setTimeout(gone, 130);
    }
    if (!quiet && b.back && b.back.focus && document.contains(b.back)) b.back.focus({ preventScroll: true });
  }

  function go(by) {
    if (!box || box.mode !== "tour") return;
    const i = Math.max(0, Math.min(box.steps.length - 1, box.i + by));
    if (i === box.i) return;
    box.i = i;
    remember("1");
    draw(by);
  }

  function onClick(ev) {
    if (ev.target.closest(".tu-x")) return close();
    const b = ev.target.closest("[data-tu]");
    if (!b) return;
    const act = b.dataset.tu;
    if (act === "next") go(1);
    else if (act === "back") go(-1);
    else if (act === "all") open("tour");
    else if (act === "lang") setLang(b.dataset.lang);
    else if (act === "go") {
      const { tab } = goal();
      close();
      if (App.state.tab !== tab) App.navigate(tab);
    } else close();
  }

  function onKey(ev) {
    if (!box || !box.el || document.querySelector(".app-dialog-wrap")) return; // a question of the app comes first
    ev.stopPropagation(); // the page behind (Enter = start practice) must not hear it
    if (ev.key === "Escape") {
      ev.preventDefault();
      close();
    } else if (ev.key === "Enter" && !ev.target.closest(".tu button")) {
      ev.preventDefault();
      box.el.querySelector(".tu-btns .primary").click();
    } else if (ev.key === "ArrowRight" && box.mode === "tour") {
      ev.preventDefault();
      if (window.Sfx && box.i < box.steps.length - 1) window.Sfx.play("next");
      go(1);
    } else if (ev.key === "ArrowLeft" && box.mode === "tour") {
      ev.preventDefault();
      if (window.Sfx && box.i > 0) window.Sfx.play("back");
      go(-1);
    }
  }

  // ------------------------------------------------- a Help button per section
  // It stands next to the page title. Pages draw themselves again and again, so
  // it is put back whenever it is gone. A practice has no title: there it stands
  // at the end of the progress bar.
  const HELP_ICON = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path class="acc" fill="currentColor" d="M4 2h4v1h1v3H8v1H7v1H5V6h1V5h1V4H5v1H3V3h1zM5 9h2v2H5z"/></svg>`;
  function putHelp() {
    const root = document.getElementById("view-root");
    if (!root || typeof App === "undefined" || !TEXT[App.state.tab]) return;
    const title = root.querySelector("h1");
    const host = title || root.querySelector(".today-bar");
    if (!host || host.querySelector(":scope > .help-btn")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "help-btn";
    b.dataset.sfx = "open";
    b.title = "Explain this section";
    b.setAttribute("aria-label", "Explain this section");
    b.innerHTML = `${HELP_ICON}<span>Help</span>`;
    b.addEventListener("mousedown", (ev) => ev.preventDefault()); // typing goes on where it was
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      open("help", App.state.tab);
    });
    host.appendChild(b);
  }
  function watch() {
    const root = document.getElementById("view-root");
    if (!root) return;
    new MutationObserver(putHelp).observe(root, { childList: true, subtree: true });
    putHelp();
  }

  // ------------------------------------------------------------- first start
  async function firstRun() {
    try {
      const was = localStorage.getItem(SEEN);
      if (was === "1") return;
      if (was !== "again") {
        const stats = (await window.api.overallStats()) || {};
        if (stats.totalWords || (await window.api.inboxCount())) return remember("1"); // knows the app already
      }
    } catch (e) {
      return;
    }
    // questions of the app come first
    if (window.FirstStart) await window.FirstStart.ended();
    while (document.querySelector(".app-dialog-wrap")) await new Promise((r) => setTimeout(r, 300));
    if (!box) open("tour");
  }

  // The card in Settings.
  function cardHtml() {
    return `<div class="card tu-card">
      <span class="tu-card-art" aria-hidden="true">${window.Mascot.svg(window.Mascot.active(), "idle")}</span>
      <div class="tu-card-text"><h2>Tutorial</h2><p class="muted">A short tour of every section.</p></div>
      <button class="secondary" id="btn-tutorial">Start the tutorial</button>
    </div>`;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();

  return { start: () => open("tour"), help: (id) => open("help", id), firstRun, close, cardHtml, isOpen: () => !!box, tour };
})();
