// Phone layout check (run before every publish):
//   node test/phone.cjs dist [folder for pictures] [en|de]
// On a small iPhone (375 x 667) and a usual one (390 x 844), with notch and home
// bar, and on two Android sizes, in English and German, every kind of question page
//   - fits the screen: nothing scrolls, nothing is wider than the screen;
//   - has its buttons at the lower edge, under the thumb;
//   - keeps its field and its button in view above the keyboard.
// Pages: the 13 kinds of questions on Today (new, answered, and again after a
// miss), an exam (one question per page), Fix my mistakes, the monthly check.
// Exit code 1 if anything fails. All words and sentences here are invented.

const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
const out = process.argv[3] || "";
const langs = process.argv[4] ? [process.argv[4]] : ["en", "de"];
if (out) fs.mkdirSync(out, { recursive: true });

const { seeds, KINDS, exam } = require("./seeds.cjs");

const noop = () => {};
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
  // Android: what is left of the screen between the phone's bars.
  android: { size: { width: 360, height: 716 }, top: 0, bottom: 0, keyboard: 290, android: true }, // 360 x 800
  tiny: { size: { width: 360, height: 568 }, top: 0, bottom: 0, keyboard: 250, android: true }, // 360 x 640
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
  const ctx = await br.newContext({ viewport: P.size, deviceScaleFactor: out ? 2 : 1, isMobile: true, hasTouch: true, serviceWorkers: "block", userAgent: P.android ? "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" : "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
  await ctx.route("https://*.supabase.co/**", (rt) => rt.abort());
  await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1")); // (somebody who knows the app)
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: P.top, topMax: P.top, bottom: P.bottom, bottomMax: P.bottom, left: 0, right: 0 } }).catch(noop);
  p.on("pageerror", (e) => bad(`${phone} ${ui}: ${e}`));
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const ready = async () => {
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#tabs .tab-btn"));
    await p.waitForTimeout(450);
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
  // Every repeated question with a gap has a tip here, a long one (it comes from the AI).
  await p.evaluate(() => {
    for (const k of Object.keys(window.api).filter((x) => /^today/.test(x) && typeof window.api[x] === "function")) {
      const real = window.api[k];
      window.api[k] = async (...a) => {
        const r = await real(...a);
        const it = r && r.session && r.session.item;
        if (it && it.retry && it.cue && !it.answered) it.tip = "Say it slowly: the letter that you left out is the one that you can hardly hear in the middle.";
        return r;
      };
    }
  });
  if (!(await p.locator("#today-card").count())) await p.locator(".tp-start").first().click();
  const seen = {};
  for (let i = 0; i < 40; i++) {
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
    const field = await p.evaluate(() => { const e = document.querySelector("#tq-boxes .lb-field, #tq-boxes .lb-cell:not([readonly]), #tq-input, #tq-text"); return e ? (e.id ? "#" + e.id : `#tq-boxes .${e.classList[0]}`) : ""; });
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
    // The options are mixed at random; the longest ones must fit too.
    if (radios && kind !== "choose_word" && kind !== "spot")
      await p.evaluate((long) => {
        for (const l of document.querySelectorAll("#today-item .option-label:is(.is-right, .is-wrong)")) {
          const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
          let t = null;
          while (w.nextNode()) if (w.currentNode.data.trim().length > 3) t = w.currentNode;
          if (t && t.data.length < long.length) t.data = ` ${long}`;
        }
      }, "to make pain or a problem less severe, without removing its cause completely");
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
