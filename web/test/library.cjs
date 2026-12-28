// The first start, the Inbox and the Words page, in a real browser window:
//   node test/library.cjs dist
// Only invented words and sentences.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { seeds } = require("./seeds.cjs");
const dist = path.resolve(process.argv[2] || "dist");
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => {
  const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": T[path.extname(f)] || "application/octet-stream" }), r.end(x))));
});
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : JSON.stringify(more).slice(0, 500));
};
const SIZES = { phone: { width: 390, height: 844 }, small: { width: 360, height: 600 }, pc: { width: 1240, height: 860 } };

(async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const br = await chromium.launch();
  const open = async (size, { locale = "en-GB", known = false } = {}) => {
    const mob = size !== "pc";
    const ctx = await br.newContext({ viewport: SIZES[size], locale, isMobile: mob, hasTouch: mob, serviceWorkers: "block" });
    await ctx.route("https://*.supabase.co/**", (rt) => rt.abort());
    if (known) await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1"));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => say(false, `${size}: no error in the page`, String(e)));
    p.press1 = (sel) => (mob ? p.locator(sel).first().tap() : p.locator(sel).first().click());
    p.ready = async () => {
      await p.waitForFunction(() => typeof App !== "undefined" && window.LANG && document.querySelector("#tabs .tab-btn") && document.querySelector("#view-root > *"), null, { timeout: 20000 });
      await p.waitForTimeout(400);
    };
    await p.goto(url);
    return p;
  };

  // ---------------------------------------------------------- the first start
  for (const size of ["phone", "small", "pc"]) {
    const p = await open(size, { locale: size === "small" ? "de-DE" : "en-GB" });
    await p.waitForSelector(".fs-card");
    const s = await p.evaluate(() => {
      const el = document.querySelector(".fs");
      const all = [...el.querySelectorAll("button, .fs-card, h1, .fs-why")].map((x) => x.getBoundingClientRect());
      const mid = document.elementFromPoint(innerWidth / 2, 6);
      return {
        covers: el.contains(mid),
        page: el.querySelector(".fs-page").scrollHeight - el.querySelector(".fs-page").clientHeight,
        inside: all.every((r) => r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
        pixel: [...el.querySelectorAll("*")].some((x) => /pixelify/i.test(getComputedStyle(x).fontFamily)),
        text: el.innerText,
        next: el.querySelector('[data-fs="next"]').disabled,
        tour: Tutorial.isOpen(),
      };
    });
    say(s.covers && !s.tour, `${size}: a new user first sees the two questions, no page and no tutorial`, s);
    say(s.inside && s.page <= 1, `${size}: they fit the screen without scrolling`, s);
    say(!s.pixel, `${size}: no pixel font in them`);
    say(/IELTS/.test(s.text) && /Goethe-Zertifikat/.test(s.text), `${size}: IELTS and Goethe are named`);
    say(/Welche Sprache/.test(s.text) === (size === "small"), `${size}: the question is in the language of the device`);
    say(s.next, `${size}: nothing is chosen for him`);
    if (size === "phone") {
      // German, with English menus: the app starts again with German words
      await p.press1('.fs-card:has(input[value="de"])');
      await p.press1('[data-fs="next"]');
      say((await p.locator('.fs-card.on input[value="en"]').count()) === 1, "the menus: the language of the device is proposed");
      await p.press1('[data-fs="back"]');
      say((await p.locator('.fs-card.on input[value="de"]').count()) === 1, "Back keeps the answer");
      await p.press1('[data-fs="next"]');
      await Promise.all([p.waitForEvent("load"), p.press1('[data-fs="next"]')]);
      await p.ready();
      say(await p.evaluate(() => LANG.code === "de" && LANG.ui === "en" && !FirstStart.isOpen()), "German is learned, the menus are English, nothing is asked again");
      say(await p.waitForFunction(() => Tutorial.isOpen(), null, { timeout: 8000 }).then(() => true, () => false), "then the tutorial starts");
    } else if (size === "pc") {
      // English and English: no restart
      await p.press1('.fs-card:has(input[value="en"])');
      await p.press1('[data-fs="next"]');
      await p.press1('[data-fs="next"]');
      say(await p.waitForFunction(() => !FirstStart.isOpen() && Tutorial.isOpen(), null, { timeout: 8000 }).then(() => true, () => false), "English with English menus: the tutorial follows at once");
      say(!(await p.locator("#app[inert]").count()) || (await p.evaluate(() => Tutorial.isOpen())), "the app can be used");
    } else {
      // somebody with an account
      await p.press1('[data-fs="account"]');
      await Promise.all([p.waitForEvent("load"), p.press1('[data-fs="next"]')]);
      await p.ready();
      await p.evaluate(() => Tutorial.isOpen() && Tutorial.close());
      say(await p.evaluate(() => LANG.code === "en" && LANG.ui === "de" && App.state.tab === "settings" && !!document.querySelector("#acc-email")), "“I already have an account” leads to the login, with German menus");
    }
    await p.context().close();
  }
  {
    const p = await open("pc", { known: true });
    await p.ready();
    say(!(await p.locator(".fs").count()), "somebody who knows the app is not asked");
    await p.context().close();
  }

  // ------------------------------------------------------- the Inbox and Words
  for (const size of ["phone", "small", "pc"]) {
    const p = await open(size, { known: true });
    await p.ready();
    await p.evaluate((x) => window.api.backupOpen({ text: x }), seeds.day);
    await Promise.all([p.waitForEvent("load"), p.evaluate(() => void window.api.backupRestore())]);
    await p.ready();
    const list = () => p.evaluate(async () => (await window.api.inboxList()).map((x) => x.word || `(${x.context})`));
    const go = async (t) => (await p.evaluate((x) => App.navigate(x), t), await p.waitForTimeout(500));
    for (const t of ["perseverance", "mitigate", "She managed to defuse the tension with a joke.", "plausible", "scarce", "endeavour", "envoy", "harsh", "refuge"]) await p.evaluate((x) => window.api.inboxAddText({ text: x, source: "pasted" }), t);
    await go("inbox");

    // typing a word, a sentence with its source, a short sentence
    await p.fill("#paste-sentence", "tedious");
    say(await p.locator("#paste-source").isHidden(), `${size}: a word needs no source`);
    await p.press1("#btn-paste");
    await p.waitForTimeout(300);
    await p.fill("#paste-sentence", "The minister was adamant that taxes would not rise.");
    await p.fill("#paste-source", "The evening news");
    await p.press1("#btn-paste");
    await p.waitForTimeout(300);
    say((await list()).includes("tedious") && (await p.evaluate(async () => (await window.api.inboxList()).some((x) => x.needs_pick && x.source_note === "The evening news"))), `${size}: words and sentences are added in one field`, await list());

    // the box
    const word = (w) => `.in-word:has(.inbox-word:text-is("${w}"))`;
    const chips = () => p.locator(".in-chip .inbox-word").allInnerTexts();
    for (const w of ["scarce", "envoy", "mitigate"]) await p.press1(`${word(w)} .row-check`);
    say((await chips()).join() === "scarce,envoy,mitigate", `${size}: ticked words are in the box`, await chips());
    const seen = await p.evaluate(() => {
      const r = document.querySelector("#btn-make-session").getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: r.top, bottom: r.bottom, h: innerHeight, hit: !!hit && !!hit.closest("#btn-make-session"), wide: document.documentElement.scrollWidth - innerWidth };
    });
    say(seen.hit && seen.wide <= 0, `${size}: the box and its button are in view without scrolling`, seen);
    await p.evaluate(() => document.querySelector(".inbox-row:last-child").scrollIntoView());
    await p.waitForTimeout(200);
    say(await p.evaluate(() => { const r = document.querySelector("#btn-make-session").getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight; }), `${size}: also at the end of the list`);
    await p.press1('.in-chip:has-text("envoy") button');
    say((await chips()).join() === "scarce,mitigate" && !(await p.locator(`${word("envoy")} .row-check`).isChecked()), `${size}: × takes a word out of the box again`);
    await go("today");
    await go("inbox");
    say((await chips()).join() === "scarce,mitigate", `${size}: the box is kept while other pages are open`);

    // the wrong word of a sentence
    const pick = ".inbox-pick:has-text('defuse')";
    await p.press1(`${pick} .tok:text-is("tension")`);
    await p.press1(`${pick} [data-act="save-pick"]`);
    await p.waitForTimeout(300);
    await p.press1(`${word("tension")} .row-check`);
    await p.press1(`${word("tension")} [data-act="edit"]`);
    say((await p.inputValue(".ed-word")) === "tension" && (await p.locator(".inbox-editor .tok.on").innerText()) === "tension", `${size}: the picked word can be changed; it is marked in its sentence`);
    await p.press1('.inbox-editor .tok:text-is("defuse")');
    say((await p.inputValue(".ed-word")) === "defuse", `${size}: a tap on another word takes that one`);
    await p.fill(".ed-word", "to defuse");
    await p.press1('.inbox-editor [data-act="save"]');
    await p.waitForTimeout(300);
    say((await list()).includes("to defuse") && !(await list()).includes("tension") && (await chips()).includes("to defuse"), `${size}: or it is typed; the box follows`, await chips());
    await p.press1(`${word("scarce")} [data-act="edit"]`);
    await p.fill(".ed-word", "plausible");
    await p.press1('.inbox-editor [data-act="save"]');
    await p.waitForTimeout(200);
    say(/already in your inbox/i.test(await p.locator(".inbox-editor .inbox-err").innerText()), `${size}: a word that is there already is not taken twice`);
    await p.press1('.inbox-editor [data-act="cancel"]');
    await p.waitForTimeout(200);

    // the session
    await p.fill("#inbox-session-name", "Evening news");
    await p.press1("#btn-make-session");
    await p.waitForTimeout(700);
    say(!(await chips()).length && !(await list()).some((w) => ["scarce", "mitigate", "to defuse"].includes(w)), `${size}: the words in the box became a session`, await list());
    await p.press1(".mo-toast-btn");
    await p.waitForTimeout(600);
    say((await p.evaluate(() => App.state.tab)) === "words" && /Evening news/.test(await p.locator(size === "pc" ? ".wd-ses.sel" : ".wd-fold.open").innerText()), `${size}: the message opens it on the Words page`);

    // Words: a session's words are where its name is
    const shown = () => p.locator(".wd-w").allInnerTexts();
    say((await shown()).sort().join() === "mitigate,scarce,to defuse", `${size}: its words are shown`, await shown());
    if (size === "pc") {
      await p.press1('.wd-ses-open:has-text("All words")');
      say((await shown()).length > 5, "pc: all words beside the sessions");
    } else {
      const gap = await p.evaluate(() => { const f = document.querySelector(".wd-fold.open"); return document.querySelector(".wd-fold.open .wd-w").getBoundingClientRect().top - f.getBoundingClientRect().top; });
      say(gap < 110, `${size}: right under its name`, gap);
      await p.press1(".wd-fold:not(.open) .wd-fold-head");
      await p.waitForTimeout(400);
      const at = await p.evaluate(() => { const r = document.querySelector(".wd-fold.open .wd-fold-head").getBoundingClientRect(); return { n: document.querySelectorAll(".wd-fold.open").length, top: r.top, h: innerHeight }; });
      say(at.n === 1 && at.top >= 0 && at.top < at.h, `${size}: another session opens, the first one closes`, at);
      await p.press1('[data-wtab="words"]');
      say((await shown()).length > 5, `${size}: the second tab shows all words`);
    }
    await p.fill("#wd-q", "defu");
    await p.waitForTimeout(350);
    say((await shown()).join() === "to defuse", `${size}: the search looks in all sessions`, await shown());
    await p.press1(".wd-row-main .wd-more");
    await p.waitForTimeout(400);
    say(/Evening news/.test(await p.locator(".wd-detail:not([hidden])").innerText()), `${size}: and names the session`);
    // a wrong word that is in a session already
    await p.press1(".wd-row [data-change]");
    await p.press1('.app-dialog button:has-text("Change it there")');
    await p.waitForTimeout(700);
    say((await p.evaluate(() => App.state.tab)) === "inbox" && (await p.inputValue(".ed-word")) === "to defuse", `${size}: a word of a session is changed in the Inbox`);
    await p.press1('.inbox-editor [data-act="cancel"]');

    // what moved or went
    await go("today");
    const today = await p.locator("#view-root").innerText();
    say(!/How it works|Daily reminder/.test(today), `${size}: Today has no “How it works” and no reminder`);
    if (/This week/.test(today)) say(/Speaking\s+Coming soon/.test(today) && !(await p.locator('[data-use="speaking"]').count()), `${size}: speaking is “Coming soon”`, today.slice(-300));
    say(await p.evaluate(async () => !!(await window.api.useGenerate("speaking")).error), `${size}: a speaking task cannot be made`);

    // ticks in the app's own font
    say(await p.evaluate(async () => { await document.fonts.load('16px "Vomemocab Marks"', "✓✔✗"); return document.fonts.check('16px "Vomemocab Marks"', "✓"); }), `${size}: ticks come from the app's font`);
    await p.context().close();
  }
  await br.close();
  srv.close();
  console.log(bad ? `\n${bad} problems.` : "\nThe first start, the Inbox and the Words page work.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", String(e.stack || e).slice(0, 1500));
  process.exit(1);
});
