// "Something is wrong with this question", and the mascot of the AI that works.
//   node test/reports.cjs dist [folder for pictures]
// With an invented account server; the strong AI that marks is another company's.
const Module = require("module");
const fs = require("fs");
const os = require("os");
const http = require("http");
const path = require("path");
const { chromium, devices } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
const pics = process.argv[3];
let bad = 0;
const ok = (c, m) => {
  if (!c) bad++;
  console.log(c ? "PASS" : "FAIL", m);
};

// ---- a learner's words, as a backup file ----
function seed() {
  const SRC = path.join(__dirname, "..", "..", "src", "main");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-test-"));
  const noop = () => {};
  const load = Module._load;
  Module._load = function (id, ...r) {
    if (id === "electron") return { app: { getPath: () => tmp, getVersion: () => "test", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
    try {
      return load.call(this, id, ...r);
    } catch (e) {
      if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {};
      throw e;
    }
  };
  const db = require(path.join(SRC, "db.js"));
  db.init();
  const words = ["alleviate", "prudent", "verdict", "stubborn", "deprive", "sufficient", "dwell", "reluctant"];
  const s = db.createSession("Test words");
  db.addWords(s.id, words);
  db.saveSheet(s.id, JSON.stringify(words.map((w, i) => ({ word: w, partsOfSpeech: ["verb"], mainMeanings: [{ partOfSpeech: "verb", meaning: `meaning number ${"one two three four five six seven eight".split(" ")[i]}`, example: `The paper wrote about ${w} again last week.` }], collocations: [{ phrase: `${w} now`, example: `They spoke of ${w} at length.` }], prepositions: [], criticalNotes: [], connections: [], similarWords: [] }))), "test", "test");
  for (const w of db.getAllWords()) db.updateWord(w.id, { register: "neutral", freq_band: 2 });
  const id = (w) => db.getAllWords().find((x) => x.word === w).id;
  const all = db.getAllWords().map((w) => w.word);
  const examWords = ["alleviate", "prudent", "verdict", "stubborn"];
  db.createExamDraft({ mode: "custom", wordIds: examWords.map(id), config: {}, questions: examWords.map((w) => ({ section: "definitions", type: "meaning_choice", focus: "meaning", difficulty: "recognition", word: w, wordId: id(w), prompt: `The meaning of ${w}?`, options: [w, ...all.filter((x) => x !== w).slice(0, 3)], answerKey: w, group: "", meta: { direction: "def_to_word", notes: {} } })) });
  const b = require(path.join(SRC, "backup.js")).make();
  Module._load = load;
  return typeof b === "string" ? b : b.text || JSON.stringify(b);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http
  .createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, b) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(b))));
  })
  .listen(0, "127.0.0.1");
const HEAD = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-type": "application/json" };

function answer(sys, user) {
  if (/strict and fair examiner/.test(sys)) return { answers: [...user.matchAll(/^\[(\d+)\] (\w+)/gm)].map((m) => ({ id: m[1], answer: m[2] === "PART" ? "neither" : "yes", better: "" })) };
  if (/You mark ONE sentence/.test(sys)) return { focusResults: [{ aspect: "meaning", ok: true, note: "" }], explanation: "It fits.", mistakes: [{ wrong: "a engineer", right: "an engineer", rule: "Use an.", topic: "a_an", word: "", aspect: "none", newWord: "" }] };
  return { items: [], answers: [], words: [] };
}

(async () => {
  const backup = seed();
  const br = await chromium.launch();
  const { defaultBrowserType, ...phone } = devices["iPhone 13"];
  for (const [size, opt, ui] of [["PC", { viewport: { width: 1180, height: 860 } }, "en"], ["phone", phone, "de"]]) {
    const say = (c, m) => ok(c, `${size}: ${m}`);
    const ctx = await br.newContext({ ...opt, serviceWorkers: "block" });
    const got = [];
    let down = false;
    let real = "grok-9"; // the one that really marks
    const reply = (rt, b, status = 200) => rt.fulfill({ status, headers: HEAD, body: JSON.stringify(b) });
    await ctx.route("https://*.supabase.co/**", async (rt) => {
      const q = rt.request();
      const u = new URL(q.url());
      if (q.method() === "OPTIONS") return reply(rt, {});
      if (u.pathname.startsWith("/auth/")) return reply(rt, { access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "u1", email: "friend@example.com" } });
      if (/\/ai\/report/.test(u.pathname)) {
        if (down) return rt.abort();
        got.push(...JSON.parse(q.postData()).reports);
        return reply(rt, { ok: true });
      }
      if (/\/ai\/config/.test(u.pathname)) return reply(rt, { ok: true, kind: "openai", model: "gemini-lite", marking: "grok-9", jsonMode: "object", me: { owner: false, paused: false, pages: { log: true }, setup: 0 }, plan: { id: "pro", name: "Pro", off: {}, limits: { requests: 200, tokens: 1e6 }, used: { requests: 0, tokens: 0 } } });
      if (/chat\/completions/.test(u.pathname)) {
        const b = JSON.parse(q.postData());
        const marking = q.headers()["x-vm-feature"] === "writing";
        await new Promise((r) => setTimeout(r, marking ? 900 : 200));
        return reply(rt, { id: "x", object: "chat.completion", model: marking ? real : "gemini-lite", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(answer(b.messages[0].content, b.messages.at(-1).content)) } }] });
      }
      return reply(rt, {}, u.pathname.startsWith("/storage/") && q.method() === "GET" ? 404 : 200);
    });
    await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1")); // (somebody who knows the app)
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    const url = `http://127.0.0.1:${srv.address().port}/index.html`;
    const ready = async () => {
      await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#tabs .tab-btn"));
      await p.waitForTimeout(700);
    };
    const shot = (n) => (pics ? p.screenshot({ path: path.join(pics, `v42-${size}-${n}.png`) }) : null);
    const fits = async (n) => say(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} fits the screen`);
    await p.goto(url);
    await ready();
    if (ui === "de") {
      await p.evaluate(() => window.api.langSetUi("de")).catch(() => {});
      await p.waitForTimeout(900);
      await p.goto(url);
      await ready();
    }
    await p.evaluate(() => App.navigate("settings"));
    await p.fill("#acc-email", "friend@example.com");
    await p.click("#btn-acc-send");
    await p.fill("#acc-code", "123456");
    await p.click("#btn-acc-verify");
    await p.click("#btn-acc-pw-later");
    await p.waitForSelector("#btn-acc-out");
    await p.waitForTimeout(700);
    await p.evaluate((x) => window.api.backupOpen({ text: x }), backup);
    await Promise.all([p.waitForEvent("load").catch(() => {}), p.evaluate(() => window.api.backupRestore().catch(() => {}))]);
    await p.goto(url);
    await ready();
    await p.evaluate(() => window.api.checkConnection());
    await p.waitForTimeout(2500);

    // ---- the mascot: marking takes two requests of the strong AI, one after the other ----
    await p.evaluate(() => {
      window.heard = [];
      const play = Sfx.play;
      Sfx.play = (n, ...r) => (window.heard.push(n), play(n, ...r));
      window.drawn = [];
      const el = document.getElementById("mascot-mini");
      const note = () => window.drawn.push(`${el.dataset.mprov}/${el.dataset.mstate}${/mascot--t-done/.test(el.innerHTML) ? "/done" : ""}`);
      new MutationObserver(note).observe(el, { childList: true });
    });
    const mark = (sentence) => p.evaluate(async (t) => window.api.sheetCheckSentence({ wordId: (await window.api.allWords())[0].id, sentence: t }), sentence);
    const settled = () => p.waitForTimeout(4600);
    await mark("A engineer can alleviate the noise, and a engineer did.");
    await settled();
    let drawn = await p.evaluate(() => window.drawn);
    let heard = await p.evaluate(() => window.heard);
    say(drawn.some((x) => x === "xai/thinking") && !drawn.some((x) => x === "google/thinking"), `the marking AI's own mascot works (${drawn.join(", ")})`);
    say(drawn.filter((x) => /done/.test(x)).length === 1 && heard.filter((x) => x === "think").length === 1, `it starts once and is finished once (${heard.join(", ")})`);
    say((await p.evaluate(() => document.getElementById("mascot-mini").dataset.mprov)) === "google" || (await p.evaluate(() => (App.refreshMascot(), document.getElementById("mascot-mini").dataset.mprov))) === "google", "afterwards the usual mascot is back");
    const log = await p.evaluate(async () => (await window.api.logAll()).map((x) => x.message));
    say(log.filter((x) => /Sending request to grok-9/.test(x)).length >= 2, "the log names the AI that marks");
    real = "claude-x"; // another key answers than expected
    await p.evaluate(() => (window.drawn.length = 0));
    await mark("The rain will alleviate the heat, said a engineer today.");
    await settled();
    drawn = await p.evaluate(() => window.drawn);
    say(drawn.some((x) => x === "anthropic/thinking") && drawn.some((x) => x === "anthropic/idle/done"), `it changes to the AI that really answers (${drawn.join(", ")})`);
    // a job with several parts, and quiet work after it
    await p.evaluate(() => {
      window.heard.length = window.drawn.length = 0;
      const job = (j) => ((App.state.job = j), App.syncWork());
      job({ label: "a" });
      setTimeout(() => job(null), 300);
      setTimeout(() => job({ label: "b" }), 700);
      setTimeout(() => job(null), 1000);
      setTimeout(() => ((App.state.aiBusy = { busy: true, quiet: true, model: "gemini-lite" }), App.syncWork()), 1100);
      setTimeout(() => ((App.state.aiBusy = null), App.syncWork()), 3200);
    });
    await p.waitForTimeout(5000);
    heard = await p.evaluate(() => window.heard);
    say(heard.filter((x) => x === "done").length === 1 && heard.filter((x) => x === "think").length === 1, `several jobs in a row: one finish; background work makes no sound (${heard.join(", ")})`);

    // ---- reporting ----
    await p.evaluate(() => window.api.todayStart());
    await p.evaluate(() => App.navigate("today"));
    await p.waitForTimeout(500);
    const go = p.locator("#btn-start, #btn-continue, [data-start]").first();
    if (!(await p.locator("#today-card").count())) await go.click();
    await p.waitForSelector("#today-card [data-report]");
    await p.waitForTimeout(500);
    await shot("1question");
    await fits("the question");
    const item = () => p.evaluate(async () => (await window.api.todaySummary()).session.item.id);
    const first = await item();
    await p.click("#today-card [data-report]");
    await p.waitForSelector(".rq-reasons");
    await p.waitForTimeout(250);
    say(await p.locator(".app-dialog-btns button").nth(1).isDisabled(), "a reason is needed");
    await fits("the report window");
    if (ui === "de") say(!/What|meaning|Send|Note|maker/.test(await p.textContent(".app-dialog")), "the window is in German");
    await p.locator(".rq-reasons .option-label").first().click();
    await p.fill(".rq-note textarea", "Not my meaning.");
    await shot("2window");
    await p.keyboard.press("Enter");
    say(await p.locator(".rq-reasons").count(), "typing a note doesn't answer the question behind it");
    await p.locator(".app-dialog-btns button").nth(1).click();
    await p.waitForTimeout(900);
    await shot("3after");
    say(got.length === 1 && got[0].reason === "other_meaning" && /Not my meaning/.test(got[0].note) && got[0].word && got[0].place === "today", "it is sent: " + JSON.stringify(got[0] || null).slice(0, 220));
    say((await item()) !== first, "the next question is shown");
    // without a connection: kept, and sent later
    down = true;
    await p.click("#today-card [data-report]");
    await p.waitForSelector(".rq-reasons");
    await p.locator(".rq-reasons .option-label").last().click();
    await p.locator(".app-dialog-btns button").nth(1).click();
    await p.waitForTimeout(900);
    say(got.length === 1, "without a connection it waits");
    down = false;
    await p.waitForTimeout(2000); // (saved)
    await p.goto(url);
    await ready();
    await p.waitForTimeout(9000);
    say(got.length === 2 && new Set(got.map((x) => x.cid)).size === 2, "and is sent later, once");
    // ---- in an exam: while it is taken, and after marking ----
    got.length = 0;
    await p.evaluate(() => App.navigate("exams"));
    await p.waitForSelector(".question-card [data-report]");
    // On the phone each question has its own page.
    const paged = await p.locator(".mp-next").isVisible();
    const toPage = async (n) => {
      if (!paged) return;
      while (await p.locator(".mp-back").isEnabled()) await p.locator(".mp-back").click();
      for (let i = 0; i < n; i++) await p.locator(".mp-next").click();
    };
    for (let i = 0; i < 4; i++) {
      await toPage(i);
      await p.locator(`input[name="q${i}"]`).nth(i < 2 ? 0 : 3).check(); // two right, two wrong
    }
    await toPage(2);
    const report = async (at) => {
      await p.locator(at).click();
      await p.waitForSelector(".rq-reasons");
      await p.locator(".rq-reasons .option-label").first().click();
      await p.locator(".app-dialog-btns button").nth(1).click();
      await p.waitForTimeout(800);
    };
    await report('.question-card [data-report][data-q="2"]');
    say((await p.locator(".rq-done").count()) === 1 && (await p.locator('input[name="q3"]:checked').count()) === 1, "a question of an open exam is marked as reported, the answers stay");
    await shot("4exam");
    await fits("the exam");
    await toPage(4);
    await p.click("#btn-finish");
    await p.waitForSelector(".correction-card");
    await p.waitForTimeout(900);
    const score = () => p.evaluate(async () => (await window.api.getExam((await window.api.listExams())[0].id)).score);
    say((await score()) === 67, "it doesn't count when the exam is marked: " + (await score()));
    await report('.correction-card [data-report][data-q="3"]');
    say((await score()) === 100 && (await p.locator(".voided-tag").count()) === 2, "one reported on the results leaves the score too: " + (await score()));
    await shot("5results");
    say(got.length === 2 && got.every((x) => x.place === "exam" && x.meaning && x.question.options.length === 4) && got[1].result !== "not marked yet", "both arrive with word, meaning and options");
    say(!errs.length, "no page errors " + errs.join(" | ").slice(0, 300));
    await ctx.close();
  }
  await br.close();
  srv.close();
  console.log(bad ? `${bad} FAILED` : "Reports arrive, and the mascot follows the AI.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 900));
  process.exit(1);
});
