// Phone layout check (run before every publish):
//   node test/phone.cjs dist [folder for pictures] [en|de]
// On a small iPhone (375 x 667) and a usual one (390 x 844), with notch and home
// bar, in English and German, every kind of question page
//   - fits the screen: nothing scrolls, nothing is wider than the screen;
//   - has its buttons at the lower edge, under the thumb;
//   - keeps its field and its button in view above the keyboard.
// Pages: the 12 kinds of questions on Today (new, answered, and again after a
// miss), an exam (one question per page), Fix my mistakes, the monthly check.
// Exit code 1 if anything fails. All words and sentences here are invented.

const Module = require("module");
const fs = require("fs");
const os = require("os");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
const out = process.argv[3] || "";
const langs = process.argv[4] ? [process.argv[4]] : ["en", "de"];
if (out) fs.mkdirSync(out, { recursive: true });

// The app's own code makes the data, without Electron.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phone-"));
const noop = () => {};
const load = Module._load;
Module._load = function (id, ...r) {
  if (id === "electron") return { app: { getPath: () => tmp, getVersion: () => "t", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => false }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
  try {
    return load.call(this, id, ...r);
  } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {};
    throw e;
  }
};
const SRC = path.resolve(__dirname, "../../src/main");
const db = require(SRC + "/db.js");
db.init();
const today = require(SRC + "/today.js");
const T = today._internal;
const backup = require(SRC + "/backup.js");
const W = [
  ["alleviate", "verb", "to make pain or a problem less severe, without removing its cause completely", "The new bridge should alleviate the heavy traffic in the city centre during the morning rush hour.", "alleviate the pressure on sb/sth"],
  ["prudent", "adjective", "careful and sensible, especially when you make decisions about money or the future", "It would be prudent to save some money before you give up your job.", "a prudent decision"],
  ["verdict", "noun", "an official decision made in a court of law after all the facts have been heard", "The jury took nine hours to reach a verdict.", "reach a verdict"],
  ["stubborn", "adjective", "determined not to change your opinion or behaviour even when others think you should", "He was too stubborn to admit that he had made a mistake.", "a stubborn refusal"],
  ["deprive", "verb", "to prevent somebody from having something that they need or want", "Nobody should be deprived of clean water.", "deprive sb of sth"],
  ["sufficient", "adjective", "enough for a particular purpose", "We have sufficient food for the weekend.", "sufficient evidence"],
  ["reluctant", "adjective", "hesitating before you do something because you do not want to do it", "She was reluctant to talk about her work.", "reluctant to do sth"],
];
const s = db.createSession("Test words"); db.addWords(s.id, W.map((w) => w[0]));
db.saveSheet(s.id, JSON.stringify(W.map((w) => ({ word: w[0], partsOfSpeech: [w[1]], mainMeanings: [{ partOfSpeech: w[1], meaning: w[2], example: w[3] }], collocations: [], prepositions: [{ correctForm: w[4], example: "" }], criticalNotes: [] }))), "t", "t");
for (const w of db.getAllWords()) db.updateWord(w.id, { register: "academic", freq_band: 2, context: w.word === "alleviate" ? "Drinking enough water can alleviate the symptoms of tiredness on a long shift offshore." : null, source_note: w.word === "alleviate" ? "BBC News" : null });
const all = db.getAllWords(); const word = (n) => all.find((w) => w.word === n); const info = (n) => T.infoFor(word(n), {});
const pool = all.map((w) => { const i = T.infoFor(w, {}); return { id: w.id, w, word: w.word, meaning: i.meaning, pos: i.pos, info: i }; });
const mk = (type, n, o = {}) => T.makeItem(type, word(n), info(n), pool, o);
const send = (n) => ({ ...mk("recall_free", n), type: "send", kind: "x", verb: "send", situation: "Your neighbour asks you to look after her cat for two weeks while she is on holiday. You don't really want to do it.", options: ["I'm a bit reluctant to say yes, because I'm often away at weekends.", "I'm a bit reluctant of saying yes, because I'm often away at weekends.", "I have a reluctant feeling of your cat, because I'm often away at weekends."], correctOption: "I'm a bit reluctant to say yes, because I'm often away at weekends.", why: "\"Reluctant\" is followed by \"to\" and a verb: reluctant to say, reluctant to go." });
const items = {
  intro: mk("intro", "alleviate"),
  choose_meaning: mk("choose_meaning", "prudent"),
  choose_word: mk("choose_word", "stubborn"),
  recall_cued: mk("recall_cued", "alleviate", { level: 1 }),
  recall_free: mk("recall_free", "verdict"),
  dictation: mk("dictation", "sufficient"),
  listen_meaning: mk("listen_meaning", "deprive"),
  listen_gap: mk("listen_gap", "reluctant"),
  send: send("reluctant"),
  spot: { ...mk("recall_free", "sufficient"), type: "spot", situation: "You write to your landlord about the heating in your flat.", text: "Dear Mr Hill, the heating in the living room does not work since Monday. A small heater is not sufficient for such a large room, and I would be happy if you could do a repairman this week.", correctOption: "do", better: "send", why: "You send a repairman to somebody. \"Do\" is not used with people." },
  copy: mk("copy", "stubborn"),
  write_text: { ...mk("recall_free", "prudent"), wordId: null, type: "write_text", words: ["prudent", "sufficient", "alleviate"].map((n) => ({ id: word(n).id, word: n, meaning: info(n).meaning, pos: info(n).pos })), need: 2, situation: "Write a message to a friend who wants to buy an expensive car." },
};
const exam = [
  { section: "definitions", type: "mcq", prompt: "What does \"prudent\" mean?", options: ["careful and sensible, especially when you make decisions about money or the future", "determined not to change your opinion even when others think you should", "enough for a particular purpose", "hesitating before you do something because you do not want to do it"], answer: "x", word: "prudent" },
  { section: "definitions", type: "mcq", prompt: "Which word means: to make pain or a problem less severe, without removing its cause completely?", options: ["alleviate", "deprive", "verdict", "stubborn"], answer: "alleviate", word: "alleviate" },
  { section: "mcq", type: "mcq", prompt: "Many children in the region are ______ clean water, so the government has promised to build new wells before the summer.", options: ["deprived of", "deprived from", "depriving of", "deprived with"], answer: "deprived of", word: "deprive" },
  { section: "error_correction", type: "error", prompt: "The jury took nine hours to do a verdict, although most of the evidence was clear from the first day.", answer: "x", word: "verdict" },
  { section: "writing", type: "writing", prompt: "a difficult neighbour", words: ["stubborn", "reluctant", "sufficient"], answer: "" },
];
const fixS = (type, fb, own) => ({ id: "a1", v: 2, startedAt: new Date().toISOString(), topics: [{ id: 1, title: "Articles (a, an, the)" }], items: [{ id: "f1", topicId: 1, type, instruction: type === "choice" ? "Choose the right option." : "This sentence has one mistake. Write it correctly.", sentence: type === "choice" ? "She has worked as ______ engineer for more than ten years, mostly on large bridges." : "He bought new car last week because the old one was always at the garage.", options: ["an", "a", "the", "no article"], answer: type === "choice" ? "an" : "He bought a new car last week because the old one was always at the garage.", wrong: "new car", right: "a new car", head: "", tail: "", explanation: "Use \"a\" or \"an\" before a job, and before a thing that you mention for the first time.", ownSentence: own, attempts: [] }, ...[2, 3, 4].map((n) => ({ id: "f" + n, topicId: 1, type: "choice", instruction: "Choose the right option.", sentence: "x ______ y", options: ["a", "b"], answer: "a", explanation: "z", attempts: [] }))], queue: ["f1", "f2", "f3", "f4"], pos: 0, answeredPos: -1, lastFeedback: null, finished: false, model: "" });

const stamp = () => new Date().toISOString();
function clean() {
  db.setSetting("today_session_v2", "");
  db.setSetting("fix_exam_session_v1", "null");
  db.setSetting("retention_current", "");
  for (const e of db.getExams()) db.deleteExams([e.id]);
}
function daySeed(kinds) {
  clean();
  const list = kinds.map((t, i) => ({ ...items[t], id: "q" + i, part: 1 }));
  db.setSetting("today_session_v2", JSON.stringify({ v: 2, id: 1, kind: "daily", day: new Date().toLocaleDateString("sv"), startedAt: stamp(), touchedAt: Date.now(), pos: 0, items: list, parts: [{ key: "choose", cards: 0, planned: 0, done: true }, { key: "type", cards: 0, planned: list.length }, { key: "listen", cards: 0, planned: 0 }, { key: "use", cards: 0, planned: 0 }], paused: false, lastPart: null, tick: Date.now(), secs: 0, stats: { answered: 0, firstTryRight: 0, retries: 0, fixed: 0, newWords: 0 }, finished: false, depthStart: {} }));
  T.resetSession();
  return backup.make();
}
function seed(what) {
  clean();
  if (what === "exam") db.createExamDraft({ mode: "smart", wordIds: all.map((w) => w.id), questions: exam, config: { timeLimitEnabled: true, timeLimitMinutes: 15 } });
  if (what === "fixchoice") db.setSetting("fix_exam_session_v1", JSON.stringify(fixS("choice")));
  if (what === "fixcorrect") db.setSetting("fix_exam_session_v1", JSON.stringify(fixS("correct", 0, true)));
  if (what === "check") db.setSetting("retention_current", JSON.stringify({ startedAt: stamp(), fromMastered: 0, items: ["alleviate", "prudent", "verdict"].map((n) => mk("recall_free", n)) }));
  return backup.make();
}
const KINDS = ["intro", "choose_meaning", "choose_word", "listen_meaning", "send", "spot", "recall_cued", "recall_free", "dictation", "listen_gap", "copy", "write_text"];
const seeds = { day: daySeed(KINDS), exam: seed("exam"), fixchoice: seed("fixchoice"), fixcorrect: seed("fixcorrect"), check: seed("check") };

let failed = 0;
const bad = (m) => {
  failed++;
  console.log("FAIL", m);
};
const counts = {};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => {
  const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(x))));
});

const PHONES = {
  small: { size: { width: 375, height: 667 }, top: 20, bottom: 0, keyboard: 304 },
  usual: { size: { width: 390, height: 844 }, top: 47, bottom: 34, keyboard: 335 },
};

// What the page looks like now.
const LOOK = () => {
  const host = document.querySelector("#today-card, .m-pages, .fx-q");
  if (!host) return { none: true };
  const h = window.visualViewport.height;
  const r = host.getBoundingClientRect();
  const inside = [host, ...host.querySelectorAll("*")]
    .filter((x) => x.tagName !== "TEXTAREA" && x.offsetParent !== undefined && x.scrollHeight > x.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(x).overflowY))
    .map((x) => `${x.id || x.className}: ${x.scrollHeight - x.clientHeight}px`);
  const buttons = [...host.querySelectorAll("[data-conf], #btn-next, #btn-got, #btn-check, .mp-next, .mp-last .primary, #fx-check, #fx-next, .fx-opt")].filter((x) => x.getClientRects().length);
  const low = buttons.length ? Math.round(h - Math.max(...buttons.map((x) => x.getBoundingClientRect().bottom))) : null;
  const wide = [...host.querySelectorAll("button, p, textarea, input, .option-label, .fx-edit")].filter((x) => x.getClientRects().length && !x.closest(".sr-only") && getComputedStyle(x).position !== "absolute" && (x.getBoundingClientRect().right > innerWidth + 1 || x.getBoundingClientRect().left < -1)).map((x) => x.id || x.className || x.tagName);
  const cut = [...host.querySelectorAll("button")].filter((x) => x.getClientRects().length && x.scrollWidth > x.clientWidth + 2 && !x.closest(".rq-row")).map((x) => x.textContent.trim().slice(0, 20));
  const f = document.activeElement;
  const field = f && /INPUT|TEXTAREA/.test(f.tagName) ? f.getBoundingClientRect() : null;
  return { gap: Math.round(h - r.bottom), top: Math.round(r.top), inside, low, wide, cut, field: field ? field.top >= 40 && field.top < h - 80 : null };
};

async function run(br, phone, ui) {
  const P = PHONES[phone];
  const ctx = await br.newContext({ viewport: P.size, deviceScaleFactor: out ? 2 : 1, isMobile: true, hasTouch: true, serviceWorkers: "block", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
  await ctx.route("https://*.supabase.co/**", (rt) => rt.abort());
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: P.top, topMax: P.top, bottom: P.bottom, bottomMax: P.bottom, left: 0, right: 0 } }).catch(noop);
  p.on("pageerror", (e) => bad(`${phone} ${ui}: ${e}`));
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const ready = async () => {
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#tabs .tab-btn"));
    await p.waitForTimeout(450);
    await p.evaluate(() => Tutorial.isOpen() && Tutorial.close());
  };
  const open = async (what) => {
    await p.evaluate((x) => window.api.backupOpen({ text: x }), seeds[what]);
    await Promise.all([p.waitForEvent("load").catch(noop), p.evaluate(() => window.api.backupRestore().catch(() => {}))]);
    await ready();
  };
  let n = 0;
  const look = async (name, keyboard) => {
    await p.waitForTimeout(420);
    const m = await p.evaluate(LOOK);
    const at = `${phone} ${ui} ${name}`;
    counts[at] = 1;
    if (out) await p.screenshot({ path: path.join(out, `${phone}-${ui}-${String(++n).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "_")}.png`) });
    if (m.none) return bad(`${at}: no question page`);
    if (Math.abs(m.gap) > 2 || m.top > P.top + 52) bad(`${at}: the page doesn't fill the screen (${m.top}px free above, ${m.gap}px below)`);
    // With the keyboard open the smallest phone may scroll a little inside the question.
    if (m.inside.length && !(keyboard && phone === "small" && m.inside.every((x) => Number(/(\d+)px$/.exec(x)[1]) <= 60))) bad(`${at}: scrolls (${m.inside.join(", ")})`);
    if (m.wide.length) bad(`${at}: wider than the screen: ${m.wide.join(", ")}`);
    if (m.cut.length) bad(`${at}: text of a button is cut: ${m.cut.join(", ")}`);
    if (m.low == null || m.low < 0 || m.low > (keyboard ? 24 : 84 + P.bottom)) bad(`${at}: the button is ${m.low}px above the lower edge`);
    if (keyboard && m.field === false) bad(`${at}: the field is not in view`);
  };
  const typing = async (name, sel) => {
    await p.focus(sel);
    await p.setViewportSize({ width: P.size.width, height: P.size.height - P.keyboard });
    await look(`${name} keyboard`, true);
    await p.evaluate(() => document.activeElement.blur());
    await p.setViewportSize(P.size);
    await p.waitForTimeout(250);
  };

  await p.goto(url);
  await ready();
  if (ui !== "en") {
    await p.evaluate((x) => window.api.langSetUi(x), ui).catch(noop);
    await p.waitForTimeout(800);
    await p.goto(url);
    await ready();
  }

  // ---- Today: every kind of question, then the misses again ----
  await open("day");
  await p.evaluate(() => App.navigate("today"));
  await p.waitForTimeout(400);
  if (!(await p.locator("#today-card").count())) await p.locator(".tp-start").first().click();
  const seen = {};
  for (let i = 0; i < 30; i++) {
    await p.waitForSelector("#today-card, #btn-go, #btn-home, .tp-card");
    await p.waitForTimeout(250);
    if (!(await p.locator("#today-card").count())) break;
    const kind = await p.evaluate(() => (/\bt-(\w+)/.exec(document.querySelector("#today-card").className) || [])[1]);
    const again = seen[kind] ? " again" : "";
    seen[kind] = (seen[kind] || 0) + 1;
    const show = seen[kind] <= 2;
    if (show) await look(kind + again);
    if (await p.locator("#btn-got").count()) {
      await p.locator("#btn-got").click();
      continue;
    }
    const field = await p.evaluate(() => { const e = [...document.querySelectorAll("#tq-boxes .lb-cell, #tq-input, #tq-text")].find((x) => x.getClientRects().length); return e ? (e.id ? "#" + e.id : "#tq-boxes .lb-cell") : ""; });
    if (field && show && !again) await typing(kind, field);
    const radios = await p.locator('input[name="tq"]').count();
    if (radios) await p.evaluate(() => { const r = document.querySelectorAll('input[name="tq"]'); r[Math.min(1, r.length - 1)].click(); });
    if (radios) await p.locator('[data-conf="sure"]').first().click();
    else if (await p.locator("[data-idk]").count()) await p.locator("[data-idk]").first().click();
    else {
      await p.locator("#tq-input").fill("stubborn");
      await p.locator('[data-conf="sure"], #btn-check').first().click();
    }
    await p.waitForSelector("#btn-next");
    if (show) await look(`${kind}${again} answered`);
    await p.locator("#btn-next").click();
    await p.waitForTimeout(350);
  }
  const missing = KINDS.filter((k) => !seen[k]);
  if (missing.length) bad(`${phone} ${ui}: not shown: ${missing.join(", ")}`);
  // ---- an exam: one question per page ----
  await open("exam");
  await p.evaluate(() => App.navigate("exams"));
  await p.waitForSelector(".m-pages");
  for (let i = 1; i <= exam.length; i++) {
    const o = p.locator(".mp-cur .option-label").nth(1);
    if (await o.count()) await o.click();
    await look(`exam ${i}`);
    if (await p.locator(".mp-cur textarea").count()) await typing(`exam ${i}`, ".mp-cur textarea");
    await p.locator(".mp-next").click();
  }
  await look("exam end");
  if ((await p.locator(".mp-grid .done").count()) !== 3) bad(`${phone} ${ui}: the end of the exam shows which questions have an answer`);
  await p.locator(".mp-grid button").nth(1).click();
  if (!(await p.locator(".mp-cur input:checked").count())) bad(`${phone} ${ui}: back at question 2 its answer is still chosen`);
  await p.locator(".mp-leave").click();
  await p.waitForSelector("#history-list");
  await p.evaluate(() => App.navigate("inbox"));
  await p.waitForTimeout(300);
  await p.evaluate(() => App.navigate("exams"));
  await p.waitForSelector(".m-pages .mp-cur textarea");
  if (!/^4/.test(await p.locator(".mp-count").textContent())) bad(`${phone} ${ui}: an exam opens at the first question without an answer`);

  // ---- Fix my mistakes ----
  for (const what of ["fixchoice", "fixcorrect"]) {
    await open(what);
    await p.evaluate(() => { window.__openFix = {}; App.navigate("exams"); });
    await p.waitForSelector(".fx-q");
    await p.evaluate(() => document.activeElement.blur());
    await look(what);
    if (what === "fixcorrect") {
      await typing(what, "#fx-text");
      await p.locator("#fx-check").click();
    } else await p.locator(".fx-opt").nth(1).click();
    await p.waitForSelector("#fx-next");
    await look(`${what} answered`);
  }

  // ---- the monthly check ----
  await open("check");
  await p.evaluate(() => App.navigate("progress"));
  await p.waitForSelector(".m-pages");
  await look("check");
  await typing("check", ".mp-cur input");
  await p.fill(".mp-cur input", "alleviate");
  await p.press(".mp-cur input", "Enter");
  if (!/^2/.test(await p.locator(".mp-count").textContent())) bad(`${phone} ${ui}: Enter goes to the next word`);
  await p.locator(".mp-next").click();
  await p.locator(".mp-next").click();
  await look("check end");
  await p.locator("#check-submit").click();
  await p.waitForSelector(".check-result");
  if (!/1/.test(await p.locator(".check-result .today-lead").textContent())) bad(`${phone} ${ui}: the check counts the typed word`);
  await ctx.close();
}

(async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const br = await chromium.launch();
  for (const ui of langs) await Promise.all(Object.keys(PHONES).map((x) => run(br, x, ui)));
  await br.close();
  srv.close();
  console.log(failed ? `${failed} problems` : `PASS ${Object.keys(counts).length} pages fit the phone, with their buttons under the thumb`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 800));
  process.exit(1);
});
