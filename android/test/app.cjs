// The Android app on a real Android (an emulator with adb):
//   node android/test/app.cjs web/dist <probe.apk> <folder for pictures> [old]
// The "probe" APK is the same app; it takes its pages from this computer.
// "old": a phone whose WebView part is too old; only that message is checked.
const { execFileSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");
const web = path.resolve(__dirname, "../../web");
const { _android } = require(web + "/node_modules/playwright");
const { seeds } = require(web + "/test/seeds.cjs");
const [, , distArg, apk, out, old] = process.argv;
const dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const PKG = "app.vomemocab";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1 << 26 });
const sh = (cmd) => adb("shell", cmd).toString().trim();
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : JSON.stringify(more).slice(0, 600));
  return ok;
};
let n = 0;
const pic = (name) => fs.writeFileSync(path.join(out, `${String(++n).padStart(2, "0")}-${name}.png`), adb("exec-out", "screencap", "-p"));
const screen = () => {
  try {
    sh("uiautomator dump /sdcard/u.xml");
    return sh("cat /sdcard/u.xml");
  } catch (e) {
    return "";
  }
};
// Taps something that Android itself shows, by its text.
const tapText = async (re, tries = 12) => {
  for (let i = 0; i < tries; i++) {
    const hit = [...screen().matchAll(/<node [^>]*?(?:text|content-desc)="([^"]*)"[^>]*?>/g)].find((m) => re.test(/ text="([^"]*)"/.exec(m[0])?.[1] || "") || re.test(/content-desc="([^"]*)"/.exec(m[0])?.[1] || ""));
    if (hit) {
      const [, a, b, c, d] = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(hit[0]).map(Number);
      sh(`input tap ${(a + c) >> 1} ${(b + d) >> 1}`);
      return true;
    }
    await wait(700);
  }
  return false;
};
const front = () => /ResumedActivity[^\n]*app\.vomemocab/.test(sh("dumpsys activity activities | grep -i ResumedActivity"));

let up = true;
const srv = http.createServer((q, r) => {
  if (!up) return q.socket.destroy();
  const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "max-age=600" }), r.end(x))));
});

(async () => {
  await new Promise((r) => srv.listen(8098, "127.0.0.1", r));
  console.log("Android", sh("getprop ro.build.version.release"), "API", sh("getprop ro.build.version.sdk"), "|", sh("dumpsys webviewupdate | grep -i 'current webview package'"));
  adb("reverse", "tcp:8098", "tcp:8098");
  adb("install", "-r", apk);
  // A slow test phone: its own apps may hang while it starts. Their messages go first.
  sh("settings put global hide_error_dialogs 1");
  for (let i = 0; i < 12; i++) {
    if (/isn(&apos;|'|’)t responding/.test(screen())) await tapText(/^(Close app|Wait)$/, 1);
    else if (i > 3) break;
    await wait(2500);
  }
  sh("logcat -c");
  sh("settings put secure show_ime_with_hard_keyboard 1");
  const start = () => sh(`am start -W -n ${PKG}/.MainActivity`);
  const stop = () => sh(`am force-stop ${PKG}`);

  if (old) {
    start();
    await wait(5000);
    pic("too-old");
    say(/newer version of/.test(screen()), "a phone with an old WebView says what to do");
    // The quick button works on older phones too.
    sh("input keyevent 3");
    sh(`cmd statusbar add-tile ${PKG}/.AddTile`);
    await wait(2500);
    sh(`cmd statusbar click-tile ${PKG}/.AddTile`);
    await wait(1200);
    pic("old-quick-button");
    await wait(4000);
    const crash = sh("logcat -d -b crash,main,system | grep -E -A12 'Process: app.vomemocab|ANR in app.vomemocab' || true");
    say(!front() && !crash, "the quick button runs there without opening the app", crash.slice(0, 900));
    process.exit(bad ? 1 : 0);
  }

  // ---- the first start without internet, then with it ----
  up = false;
  start();
  await wait(6000);
  pic("no-internet");
  say(/first start needs the internet/.test(screen()), "without internet the first start says so");
  up = true;
  say(await tapText(/^Try again$/), "there is a button to try again");

  const [device] = await _android.devices();
  device.setDefaultTimeout(60000);
  const attach = async () => {
    for (let i = 0; ; i++) {
      try {
        const view = await device.webView({ pkg: PKG });
        const p = await view.page();
        await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"), null, { timeout: 60000 });
        return p;
      } catch (e) {
        // (the connection to the app that was just closed)
        if (i === 6) throw e;
        await wait(2500);
      }
    }
  };
  const back1 = async () => (sh("input keyevent 4"), await wait(900));
  let p = await attach();
  await wait(2500);
  pic("first-start");
  say(await p.evaluate(() => /VomemocabAndroid\/2/.test(navigator.userAgent) && document.documentElement.classList.contains("is-android") && isSecureContext), "the pages run in the app");
  say(await p.evaluate(() => FirstStart.isOpen() && /IELTS/.test(document.querySelector(".fs").innerText)), "a new user is first asked for his languages");
  await p.evaluate(() => document.querySelector('.fs-card input[value="en"]').click());
  await wait(400);
  await p.evaluate(() => document.querySelector('[data-fs="next"]').click());
  await wait(700);
  pic("first-start-2");
  await back1();
  say(await p.evaluate(() => FirstStart.isOpen() && !!document.querySelector('[data-fs="account"]')) && front(), "back goes to the first question");
  await p.evaluate(() => document.querySelector('[data-fs="next"]').click());
  await wait(300);
  await p.evaluate(() => document.querySelector('[data-fs="next"]').click());
  await p.waitForFunction(() => !FirstStart.isOpen() && Tutorial.isOpen());
  await wait(500);
  await p.evaluate(() => Tutorial.close());

  // ---- space ----
  const place = await p.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, wide: document.scrollingElement.scrollWidth - innerWidth }));
  const size = /(\d+)x(\d+)/.exec(sh("wm size")).slice(1).map(Number);
  say(Math.abs(place.w * place.dpr - size[0]) < 3 && place.h * place.dpr < size[1] - 40 && place.wide <= 0, "the pages fill the space between the phone's bars", { place, size });

  // ---- sounds and voices ----
  say(await p.evaluate(async () => { const c = new AudioContext(); await new Promise((r) => setTimeout(r, 600)); return c.state === "running"; }), "sounds need no touch before");
  let voices = [];
  for (let i = 0; i < 30 && !voices.length; i++) (await wait(1000), (voices = await p.evaluate(() => speechSynthesis.getVoices().map((v) => v.lang))));
  console.log("     voices:", voices.join(" ") || "none on this Android");
  const speak = (lang, text) =>
    p.evaluate(
      ([lang, text]) =>
        new Promise((ok) => {
          const u = new SpeechSynthesisUtterance(text);
          const all = [];
          const t = performance.now();
          u.lang = lang;
          u.onstart = () => all.push(`start ${Math.round(performance.now() - t)}`);
          u.onboundary = () => all.push("word");
          u.onend = () => ok([...all, "end"]);
          u.onerror = (e) => ok([...all, "error " + e.error]);
          speechSynthesis.speak(u);
          setTimeout(() => ok([...all, "nothing"]), 45000);
        }),
      [lang, text]
    );
  if (voices.length) {
    const a = await speak("en-GB", "a prudent decision");
    say(a.includes("end") && /^start/.test(a[0]), "the phone's voice reads a phrase", a);
    const b = await speak("en-US", "alleviate");
    say(b.includes("end"), "and again", b);
    console.log("     ", a.join(", "), "|", b.join(", "));
    const c = await p.evaluate(() => new Promise((ok) => {
      const u = new SpeechSynthesisUtterance("this long sentence is stopped before it can come to its end");
      u.onstart = () => speechSynthesis.cancel();
      u.onerror = (e) => ok(e.error);
      u.onend = () => ok("end");
      speechSynthesis.speak(u);
      setTimeout(() => ok("nothing"), 20000);
    }));
    say(c === "canceled", "it stops when it should", c);
  } else {
    const a = await speak("en-GB", "a prudent decision");
    say(/unavailable|failed/.test(a.join()), "an Android without voices answers at once", a);
  }

  // ---- the back button ----
  const back = async () => (sh("input keyevent 4"), await wait(900));
  const tab = () => p.evaluate(() => App.state.tab);
  await p.evaluate(() => App.navigate("progress"));
  await wait(900);
  await back();
  say((await tab()) === "today" && front(), "back leads to Today");
  await back();
  const left = Date.now();
  while (front() && Date.now() - left < 8000) await wait(300);
  say(!front(), "on Today, back leaves the app", sh("dumpsys activity activities | grep -i ResumedActivity"));
  start();
  await wait(1200);
  say((await tab()) === "today" && front(), "it comes back as it was");

  // ---- text from other apps ----
  sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "perseverance" -n ${PKG}/.AddActivity`);
  await wait(1500);
  pic("shared");
  await wait(1500);
  const inbox = () => p.evaluate(async () => (await window.api.inboxList()).map((x) => x.word || x.context));
  say((await inbox()).includes("perseverance"), "a shared word goes to the Inbox while the app is open", await inbox());
  sh("input keyevent 3");
  await wait(800);
  sh(`am start -a android.intent.action.PROCESS_TEXT -t text/plain --es android.intent.extra.PROCESS_TEXT "tedious" -n ${PKG}/.AddActivity`);
  await wait(1200);
  say(!front(), "text from the menu of another app doesn't open Vomemocab");
  start();
  await wait(2500);
  say((await inbox()).includes("tedious"), "but it waits in the Inbox", await inbox());
  const menu = sh("cmd package query-activities --brief -a android.intent.action.PROCESS_TEXT -t text/plain");
  const share = sh("cmd package query-activities --brief -a android.intent.action.SEND -t text/plain");
  say(menu.includes(PKG) && share.includes(PKG), "Vomemocab is in the text menu and under Share", { menu, share });
  await p.evaluate(() => App.navigate("inbox"));
  await wait(3000);
  pic("inbox");

  // ---- clipboard ----
  await p.evaluate(() => navigator.clipboard.writeText("obsolete"));
  await p.evaluate(() => document.querySelector("#btn-clip").click());
  await wait(900);
  say((await inbox()).includes("obsolete"), "copy and paste work");

  // ---- the quick button: copied text, without opening the app ----
  await p.evaluate(() => navigator.clipboard.writeText("resilient"));
  const asked = p.evaluate(() => window.__vmAndroid.addTile());
  await wait(2500);
  pic("add-quick-button");
  const offered = await tapText(/^(Add tile|ADD TILE)$/);
  say(offered && (await Promise.race([asked, wait(15000)])) === "added", "Android offers to add the quick button");
  sh("input keyevent 3");
  await wait(1200);
  sh("cmd statusbar expand-settings");
  await wait(2500);
  pic("quick-settings");
  sh(`cmd statusbar click-tile ${PKG}/.AddTile`);
  await wait(1000);
  pic("quick-button-tapped");
  await wait(2500);
  say(!front(), "the quick button doesn't open Vomemocab");
  sh("cmd statusbar collapse");
  start();
  await wait(2500);
  say((await inbox()).includes("resilient"), "the copied word is in the Inbox", await inbox());
  say(/id=paste\b/.test(sh("dumpsys shortcut | grep -i 'id=paste' || true")), "the app's icon offers to add copied text");

  // ---- a day of questions, typed with a phone's keyboard ----
  const load = async (what) => {
    await p.evaluate((x) => window.api.backupOpen({ text: x }), seeds[what]);
    await Promise.all([p.waitForEvent("load"), p.evaluate(() => void window.api.backupRestore())]);
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"));
    await wait(800);
    await p.evaluate(() => Tutorial.isOpen() && Tutorial.close());
  };
  sh(`ime enable ${PKG}/.TestKeyboard`);
  sh(`ime set ${PKG}/.TestKeyboard`);
  const key = async (how, text = "") => (sh(`am broadcast -a vm.type --es how ${how} --es text '${text}'`), await wait(250));
  const tapOn = async (sel) => {
    const b = await p.evaluate((s) => { const r = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
    sh(`input tap ${Math.round(b[0] * place.dpr)} ${Math.round(b[1] * place.dpr + top)}`);
    await wait(700);
  };
  const top = Number(/class="android\.webkit\.WebView"[^>]*?bounds="\[\d+,(\d+)\]/.exec(screen())?.[1] || 0);
  console.log("     the pages start at", top, "px");
  // Every time after the pages were loaded again, the keyboard comes and can delete.
  const wrong = [];
  for (let i = 0; i < 10; i++) {
    await Promise.all([p.waitForEvent("load"), p.evaluate(() => void location.reload())]);
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"));
    await wait(1200);
    await p.evaluate(() => { Tutorial.isOpen() && Tutorial.close(); const e = document.createElement("textarea"); e.id = "field"; e.style.cssText = "position:fixed;left:40px;top:200px;width:250px;height:60px;z-index:99999"; document.body.append(e); });
    if (i % 3 !== 1) await p.evaluate(() => document.querySelector("#field").focus());
    if (i % 3 === 2) await wait(200);
    if (i % 3) await tapOn("#field");
    let low = place.h;
    for (let k = 0; k < 20 && low > place.h - 200; k++) (await wait(300), (low = await p.evaluate(() => visualViewport.height)));
    await wait(900);
    for (const [how, c] of [["commit", "a"], ["commit", "b"], ["delete"], ["compose", "x"], ["compose", "xy"]]) await key(how, c);
    const v = await p.evaluate(() => document.querySelector("#field").value);
    if (v !== "axy" || low > place.h - 200) wrong.push([i, v, low]);
  }
  say(!wrong.length, "after the pages were loaded again, the keyboard comes and works (10 times)", wrong);
  await load("day");
  await p.evaluate(() => App.navigate("today"));
  await wait(900);
  pic("today");
  if (!(await p.locator("#today-card").count())) await tapOn(".tp-start");
  const fits = async (name, typing) => {
    // (a slow test phone needs a moment until its keyboard is there)
    const up = () => p.evaluate(() => document.documentElement.classList.contains("kb-up"));
    for (let i = 0; typing && i < 16 && !(await up()); i++) await wait(300);
    if (typing) await wait(500);
    const keys = !typing || (await up());
    const m = await p.evaluate(() => {
      const host = document.querySelector("#today-card, .m-pages, .fx-q");
      const h = visualViewport.height;
      const over = [host, ...host.querySelectorAll("*")].filter((x) => x.tagName !== "TEXTAREA" && x.scrollHeight > x.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(x).overflowY)).map((x) => `${x.id || x.className} ${x.scrollHeight - x.clientHeight}`);
      const b = [...host.querySelectorAll("[data-conf], #btn-next, #btn-got, #btn-check, .mp-next, .mp-last .primary, #fx-check, #fx-next, .fx-opt")].filter((x) => x.getClientRects().length).map((x) => x.getBoundingClientRect().bottom);
      const f = document.activeElement.getBoundingClientRect();
      return { h, over, low: Math.round(h - Math.max(...b)), field: f.top >= 0 && f.bottom <= h };
    });
    say(keys && !m.over.length && m.low >= 0 && m.low < 60 && (!typing || m.field), `${name}: fits the screen, buttons under the thumb`, { keys, ...m });
  };
  const seen = {};
  let own = false;
  for (let i = 0; i < 12; i++) {
    await p.waitForSelector("#today-card");
    await wait(700);
    const kind = await p.evaluate(() => (/\bt-(\w+)/.exec(document.querySelector("#today-card").className) || [])[1]);
    if (seen[kind]) break;
    seen[kind] = 1;
    await fits(kind);
    pic(`question-${kind}`);
    if (await p.locator("#btn-got").count()) {
      await tapOn("#btn-got");
      continue;
    }
    if (await p.locator("#tq-boxes").count()) {
      await tapOn("#tq-boxes .lb-cell");
      await fits(`${kind} with the keyboard`, true);
      const boxes = () => p.evaluate(() => [...document.querySelectorAll("#tq-boxes .lb-cell")].map((c) => c.value || "_").join(""));
      for (const c of "lle") await key("commit", c);
      say(/^lle_/.test(await boxes()), "letters are typed one by one", await boxes());
      await key("delete");
      await key("delete");
      say(/^l__/.test(await boxes()), "the delete key goes back letter by letter", await boxes());
      for (const c of ["l", "le", "lev"]) await key("compose", c);
      await wait(200);
      say(/^llev_/.test(await boxes()), "also with a keyboard that suggests words", await boxes());
      await wait(500);
      pic(`typing-${kind}`);
      await key("finish");
      await key("fast", "iate");
      await wait(300);
      say(/^lleviate$/.test(await boxes()), "the whole word is there", await boxes());
      await p.evaluate(() => document.activeElement.blur());
      await wait(600);
      await tapOn('[data-conf="sure"]');
      await p.waitForSelector("#btn-next");
      await wait(600);
      say(await p.evaluate(() => /Correct/.test(document.querySelector("#today-fb").innerText)), "and it is right");
      // The same page with the keyboard that this phone came with.
      own = true;
    } else if (await p.locator("#tq-input").count()) {
      if (own) {
        sh("ime reset");
        await wait(1500);
        await tapOn("#tq-input");
        await wait(1500);
        pic("own-keyboard");
        const h = await p.evaluate(() => visualViewport.height);
        say(h < place.h - 120, "the page makes room for the phone's own keyboard", { h, place });
        await fits(`${kind} with the phone's own keyboard`, true);
        own = false;
        await p.evaluate(() => document.activeElement.blur());
        sh(`ime enable ${PKG}/.TestKeyboard`);
        sh(`ime set ${PKG}/.TestKeyboard`);
        await wait(1500);
      }
      await tapOn("#tq-input");
      await fits(`${kind} with the keyboard`, true);
      await key("compose", "stub");
      await key("compose", "stubborn");
      await key("finish");
      say((await p.inputValue("#tq-input")) === "stubborn", `${kind}: a word is typed`, await p.inputValue("#tq-input"));
      await key("enter");
      await p.waitForSelector("#btn-next");
    } else if (await p.locator("#tq-text").count()) {
      await tapOn("#tq-text");
      await key("commit", "The jury");
      await fits(`${kind} with the keyboard`, true);
      pic(`typing-${kind}`);
      await p.evaluate(() => document.activeElement.blur());
      await wait(600);
      await tapOn("[data-idk]");
      await p.waitForSelector("#btn-next");
    } else {
      await tapOn('label:has(input[name="tq"])');
      await tapOn('[data-conf="sure"]');
      await p.waitForSelector("#btn-next");
    }
    await wait(700);
    await fits(`${kind} answered`);
    pic(`answer-${kind}`);
    await tapOn("#btn-next");
  }
  say(Object.keys(seen).length === 12, "all 12 kinds of questions were shown", Object.keys(seen));
  // With the keyboard open, "back" closes the keyboard first, as everywhere on Android.
  await wait(2500);
  const keys = () => p.evaluate(() => document.documentElement.classList.contains("kb-up"));
  if (await keys()) {
    await back();
    say(!(await keys()) && (await p.locator("#today-card").count()) === 1, "back closes the keyboard first");
  }
  await back();
  say(!(await p.locator("#today-card").count()) && front(), "back leaves the questions, not the app", { cards: await p.locator("#today-card").count(), front: front() });

  await load("exam");
  await p.evaluate(() => App.navigate("exams"));
  await p.waitForSelector(".m-pages");
  await wait(600);
  await fits("exam");
  pic("exam");
  await back();
  say(!!(await p.locator("#history-list").count()), "back leaves the exam page; the exam is kept");

  // ---- a backup file, there and back ----
  await p.evaluate(() => App.navigate("settings"));
  await wait(900);
  pic("settings");
  await p.evaluate(() => document.querySelector("#btn-backup-save").click());
  await wait(2500);
  pic("save-file");
  say(await tapText(/^save$/i), "Android asks where to save the backup");
  await wait(2500);
  say(/Backup saved/.test(await p.locator("#backup-msg").innerText()), "the backup is saved", await p.locator("#backup-msg").innerText());
  const files = sh("ls /sdcard/Download /sdcard/Documents 2>/dev/null");
  say(/Vomemocab.*\.json/i.test(files), "the file is there", files);
  sh("input keyevent 0");
  await p.evaluate(() => document.querySelector("#btn-backup-open").scrollIntoView({ block: "center" }));
  await wait(400);
  await tapOn("#btn-backup-open");
  await wait(2500);
  pic("open-file");
  if (!(await tapText(/^Vomemocab.*\.json$/i, 4))) {
    await tapText(/show roots/i, 2);
    await tapText(/^downloads$/i, 3);
    await tapText(/^Vomemocab.*\.json$/i, 4);
  }
  await wait(2500);
  pic("restore");
  say(/Replace everything on this phone/.test(await p.evaluate(() => document.body.innerText)), "a backup file can be opened again");
  await back();
  say(!(await p.locator(".app-dialog-wrap").count()), "back closes the question");
  sh("input keyevent 0");

  // ---- other websites ----
  await p.evaluate(() => window.open("https://example.com/", "_blank"));
  await wait(3000);
  say(!front() && (await p.evaluate(() => location.host)) === "localhost:8098", "other websites open in the browser");
  start();
  await wait(1000);

  // ---- internet on and off ----
  const online = () => p.evaluate(() => navigator.onLine);
  sh("cmd connectivity airplane-mode enable");
  await wait(4000);
  say((await online()) === false, "the pages know when the internet is gone");
  sh("cmd connectivity airplane-mode disable");
  for (let i = 0; i < 20 && !(await online()); i++) await wait(1000);
  say(await online(), "and when it is back");

  // ---- closed and opened again, without internet ----
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
  await wait(1500);
  stop();
  up = false;
  start();
  p = await attach();
  say((await inbox()).length > 0 || (await p.evaluate(async () => (await window.api.allWords()).length)) > 0, "without internet the app opens with all its words");
  up = true;

  // ---- a new version of the pages ----
  stop();
  const swFile = path.join(dist, "sw.js");
  const keep = Object.fromEntries(["sw.js", "start.js", "version.json"].map((f) => [f, fs.readFileSync(path.join(dist, f), "utf8")]));
  const build = JSON.parse(keep["version.json"]).build;
  const next = "2099-01-01T00:00:01.000Z";
  const startJs = keep["start.js"].replace(build, next);
  const print = require("crypto").createHash("sha256").update(startJs).digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(dist, "start.js"), startJs);
  fs.writeFileSync(swFile, keep["sw.js"].replace(build, next).replace(/"start\.js":"\w+"/, `"start.js":"${print}"`));
  fs.writeFileSync(path.join(dist, "version.json"), JSON.stringify({ build: next, version: "99" }));
  start();
  await wait(6000);
  p = await attach();
  say(await p.evaluate((b) => window.__vmUpdate.build === b, next), "a new version of the pages comes first when the app is opened");
  for (const [f, x] of Object.entries(keep)) fs.writeFileSync(path.join(dist, f), x);

  // ---- a phone with large text, dark mode, another size ----
  sh("settings put system font_scale 1.3");
  sh("cmd uimode night yes");
  await wait(2500);
  await p.evaluate(() => App.navigate("today"));
  await wait(900);
  pic("large-text-dark-mode");
  say(await p.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth && !!App.state), "large text and dark mode don't disturb it");
  sh("settings put system font_scale 1.0");
  sh("cmd uimode night no");

  // ---- a small, simple phone ----
  stop();
  sh("wm size 720x1440");
  sh("wm density 320");
  await wait(2000);
  start();
  await wait(3000);
  p = await attach();
  await load("day");
  await p.evaluate(() => App.navigate("today"));
  await wait(1200);
  pic("small-today");
  if (!(await p.locator("#today-card").count())) await p.evaluate(() => document.querySelector(".tp-start").click());
  const again = {};
  for (let i = 0; i < 12; i++) {
    await p.waitForSelector("#today-card");
    await wait(900);
    const kind = await p.evaluate(() => (/\bt-(\w+)/.exec(document.querySelector("#today-card").className) || [])[1]);
    if (again[kind]) break;
    again[kind] = 1;
    const field = await p.evaluate(() => { const e = document.querySelector("#tq-boxes .lb-field, #tq-input, #tq-text"); if (e) (e.blur(), e.focus()); return !!e; });
    await wait(700);
    await fits(`small phone, ${kind}`, field);
    pic(`small-${kind}`);
    await p.evaluate(() => {
      document.activeElement.blur();
      const r = document.querySelectorAll('input[name="tq"]');
      if (document.querySelector("#btn-got")) document.querySelector("#btn-got").click();
      else if (document.querySelector("[data-idk]")) document.querySelector("[data-idk]").click();
      else {
        if (r.length) r[1].click();
        const f = document.querySelector("#tq-input");
        if (f) f.value = "stubborn";
        document.querySelector('[data-conf="sure"], #btn-check').click();
      }
    });
    if (kind === "intro") continue;
    await p.waitForSelector("#btn-next");
    await wait(900);
    await fits(`small phone, ${kind} answered`);
    await p.evaluate(() => document.querySelector("#btn-next").click());
  }
  say(Object.keys(again).length === 12, "small phone: all 12 kinds of questions", Object.keys(again));
  sh("wm size reset");
  sh("wm density reset");

  const log = sh("logcat -d -b crash,main | grep -E 'Process: app.vomemocab|ANR in app.vomemocab|Force finishing activity app.vomemocab' || true");
  say(!log, "Android notes no crash", log);
  srv.close();
  console.log(bad ? `${bad} problems` : "The Android app works.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  try {
    pic("stopped");
    fs.writeFileSync(path.join(out, "log.txt"), sh("logcat -d -t 600"));
  } catch (x) {
    /* no phone any more */
  }
  console.error("STOPPED", String(e.stack || e).slice(0, 1500));
  process.exit(1);
});
