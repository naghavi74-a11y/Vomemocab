// The pages inside the Android app (run before every publish):
//   node test/android.cjs dist
// The APK is not built again when the pages change, so the pages must go on
// understanding it. Here an invented phone stands on the other side of the
// messages. The real app is tested on real Android by android/test/app.cjs.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");
const { seeds } = require("./seeds.cjs");
const dist = path.resolve(process.argv[2] || "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : JSON.stringify(more));
};

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(x))));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const br = await chromium.launch();
  const dev = { ...devices["Pixel 7"], serviceWorkers: "block" };
  dev.userAgent += " VomemocabAndroid/2";
  delete dev.defaultBrowserType;
  const ctx = await br.newContext(dev);
  await ctx.route("https://*.supabase.co/**", (rt) => rt.abort());
  await ctx.addInitScript(() => {
    localStorage.setItem("vmTutorial", "1");
    delete window.speechSynthesis;
    window.__told = [];
    const send = (m) => setTimeout(() => window.VomemocabAndroid.onmessage({ data: JSON.stringify(m) }), 0);
    window.__send = send;
    window.VomemocabAndroid = {
      postMessage(s) {
        const m = JSON.parse(s);
        window.__told.push(m);
        if (m.do === "ready") send({ on: "voices", langs: ["en-GB", "en-US", "de-DE"] });
        if (m.do === "speak" && window.__mute !== true) {
          send({ on: "speech", id: m.id, what: "start" });
          send({ on: "speech", id: m.id, what: "word", at: 0 });
          setTimeout(() => send({ on: "speech", id: m.id, what: "end" }), 60);
        }
        if (m.do === "paste") send({ n: m.n, text: window.__clip || "" });
        if (m.do === "addTile") send({ n: m.n, result: window.__tile || "added" });
        if (m.do === "copy") send({ n: m.n, ok: ((window.__clip = m.text), true) });
        if (m.do === "save") send(window.__cancel ? { n: m.n, canceled: true } : { n: m.n, ok: true });
      },
    };
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => say(false, "no error in the page", String(e)));
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const ready = () => p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"));
  const told = (what) => p.evaluate((w) => window.__told.filter((m) => m.do === w), what);
  const tab = () => p.evaluate(() => App.state.tab);
  await p.goto(url);
  await ready();
  await wait(700);
  say((await told("speak")).every((m) => m.volume === 0) && (await told("speak")).length === 2, "the voices are loaded at the start, silently", await told("speak"));
  say((await told("ready")).length === 1, "the pages say when they are ready");

  // voices
  const r = await p.evaluate(async () => {
    window.__told.length = 0;
    const res = await window.api.pronAudio({ word: "prudent", accent: "en_US" });
    await window.Pron.playSrc(res.audio);
    return window.__told;
  });
  say(r.length === 1 && r[0].do === "speak" && r[0].text === "prudent" && r[0].lang === "en-US" && r[0].rate === 1, "a word is read by the phone's voice, without a touch before", r);
  const cut = await p.evaluate(async () => {
    window.__told.length = 0;
    const src = "tts:" + encodeURIComponent(JSON.stringify({ t: "one", l: "en_GB", r: 0.6 }));
    window.__mute = true;
    window.Pron.playSrc(src).catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
    window.__mute = false;
    await window.Pron.playSrc(src);
    return window.__told.map((m) => m.do).join(" ");
  });
  say(cut === "speak quiet speak", "a new word stops the one before", cut);
  const none = await p.evaluate(async () => {
    window.__mute = true;
    const src = "tts:" + encodeURIComponent(JSON.stringify({ t: "one", l: "en_GB", r: 1 }));
    setTimeout(() => window.__send({ on: "speech", id: window.__told.filter((m) => m.do === "speak").pop().id, what: "error", error: "language-unavailable" }), 200);
    const e = await window.Pron.playSrc(src).then(() => "spoken", (x) => x.message);
    window.__mute = false;
    return e;
  });
  say(none === "This device has no voice for this language.", "a missing voice is said in plain words", none);

  // words from other apps
  await p.evaluate(() => {
    window.__told.length = 0;
    window.__send({ on: "texts", list: [{ id: "a", text: " perseverance " }, { id: "b", text: "The verdict surprised nobody in the room." }] });
    window.__send({ on: "texts", list: [{ id: "a", text: " perseverance " }, { id: "b", text: "The verdict surprised nobody in the room." }] });
  });
  await wait(900);
  const got = await told("textsDone");
  const inbox = await p.evaluate(async () => (await window.api.inboxList()).length);
  say(inbox === 2 && got.length === 2 && got[0].ids.join() === "a,b", "words and sentences from other apps go to the Inbox, once", { inbox, got });
  say(/2 texts added to your Inbox/.test(await p.locator(".mo-toast").innerText()), "and a message says so");
  await p.locator(".mo-toast-btn").click();
  await wait(400);
  say((await tab()) === "inbox", "the message opens the Inbox");

  // clipboard
  await p.evaluate(() => navigator.clipboard.writeText("alleviate"));
  await p.locator("#btn-clip").first().click();
  await wait(500);
  say(await p.evaluate(async () => (await window.api.inboxList()).some((x) => x.word === "alleviate")), "Paste takes what was copied in another app");

  // the back button
  const back = () => p.evaluate(() => window.__vmBack());
  say((await back()) === true && (await tab()) === "today", "back leads from another page to Today");
  await wait(400);
  await p.locator(".m-tabs [data-more]").click();
  say((await back()) === true && !(await p.locator(".m-more.open").count()), "back closes the menu");
  await p.evaluate(() => void window.AppDialog.confirm("Really?"));
  await wait(100);
  say((await back()) === true, "back closes a question window");
  await wait(300);
  say(!(await p.locator(".app-dialog-wrap").count()), "(it is gone)");
  await p.evaluate(() => Tutorial.start());
  await wait(500);
  say((await back()) === true, "back closes the tutorial");
  await wait(600);
  say(!(await p.evaluate(() => Tutorial.isOpen())), "(it is gone)");
  say((await back()) === false, "on Today, back leaves the app");

  // settings
  await p.evaluate(() => App.navigate("settings"));
  await wait(700);
  const text = await p.locator("#view-root").innerText();
  say(/Hold a word until the menu/.test(text) && /App icon/.test(text) && !/Shortcut/.test(text), "Settings explains the Android ways to add words");
  await p.locator("#btn-tile").click();
  await wait(200);
  say(/The quick button is ready/.test(await p.locator("#tile-msg").innerText()), "the quick button can be set up");
  await p.evaluate(() => (window.__tile = "by hand"));
  await p.locator("#btn-tile").click();
  await wait(200);
  say(/tap the pencil/.test(await p.locator("#tile-msg").innerText()), "on older phones it says how to do it by hand");
  await p.locator("#btn-voices").click();
  say((await told("voiceSettings")).length === 1, "the phone's voice settings can be opened");
  await p.locator("#btn-backup-save").click();
  await wait(1200);
  const file = (await told("save"))[0];
  say(file && /\.json$/.test(file.name) && JSON.parse(file.text).files && /Backup saved/.test(await p.locator("#backup-msg").innerText()), "a backup is given to the phone to save", file && file.name);
  await p.evaluate(() => window.open("https://example.com/keys", "_blank"));
  say((await told("open")).length === 1, "other websites open outside the app");

  // letter boxes with a keyboard that doesn't name its keys
  await p.evaluate((x) => window.api.backupOpen({ text: x }), seeds.day);
  await Promise.all([p.waitForEvent("load").catch(() => {}), p.evaluate(() => window.api.backupRestore().catch(() => {}))]);
  await ready();
  await p.evaluate(() => App.navigate("today"));
  await wait(600);
  if (!(await p.locator("#today-card").count())) await p.locator(".tp-start").first().click();
  for (let i = 0; i < 14 && !(await p.locator("#tq-boxes").count()); i++) {
    await p.waitForSelector("#today-card");
    if (await p.locator("#btn-got").count()) await p.locator("#btn-got").click();
    else {
      if (await p.locator("[data-idk]").count()) await p.locator("[data-idk]").first().click();
      else {
        await p.evaluate(() => { const r = document.querySelectorAll('input[name="tq"]'); r.length && r[1].click(); });
        await p.locator('[data-conf="sure"], #btn-check').first().click();
      }
      await p.waitForSelector("#btn-next");
      await p.locator("#btn-next").click();
    }
    await wait(500);
  }
  const cdp = await ctx.newCDPSession(p);
  const unnamed = () => cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", windowsVirtualKeyCode: 229, key: "Unidentified", code: "" });
  const type = async (c) => (await unnamed(), await cdp.send("Input.insertText", { text: c }), await wait(120));
  const boxes = () => p.evaluate(() => [...document.querySelectorAll("#tq-boxes .lb-cell")].map((c) => c.value || "_").join(""));
  const at = () => p.evaluate(() => [...document.querySelectorAll("#tq-boxes .lb-cell")].findIndex((c) => c.classList.contains("now")));
  const is = async (want, now, text) => {
    await wait(80);
    const got = [(await boxes()).padEnd(8, "_"), await at()];
    say(got[0] === want.padEnd(8, "_") && got[1] === now, text, got);
  };
  // What a keyboard does: one piece of text in the place of another, in the field itself.
  const del = async () => (await unnamed(), await p.evaluate(() => document.execCommand("delete")), await wait(60));
  const compose = async (text) => (await unnamed(), await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }), await wait(60));
  const box = (i) => p.locator("#tq-boxes .lb-cell").nth(i).tap();
  await box(0);
  await is("", 0, "the first box waits for a letter");
  await type("a"); // (the first letter of "alleviate" is given)
  await is("", 0, "the letter that is given is skipped once");
  await compose("al");
  await is("l", 1, "also when the keyboard goes on with it");
  await del();
  await is("", 0, "(deleted)");
  for (const c of "lle") await type(c);
  await is("lle", 3, "an Android keyboard fills the letters one by one");
  await del(), await del();
  await is("l", 1, "its delete key goes back, letter by letter");
  await del(), await del();
  await is("", 0, "down to the first box");
  for (const t of ["l", "ll", "lle", "llev"]) await compose(t);
  await is("llev", 4, "also with a keyboard that suggests words");
  await compose("lle");
  await is("lle", 3, "which deletes in its own way");
  await compose("llevi");
  await cdp.send("Input.insertText", { text: "llevi" });
  await is("llevi", 5, "and writes the word when it is chosen");
  await type(" ");
  await is("llevi", 5, "a space changes nothing");
  await box(1);
  await is("llevi", 1, "a box can be tapped");
  await type("x");
  await is("lxevi", 2, "a new letter takes its place, then comes the next box");
  await del();
  await is("lx_vi", 2, "deleting there leaves an empty box");
  await del();
  await is("l__vi", 1, "and goes on to the left");
  await type("l"), await type("e");
  await is("llevi", 3, "the empty boxes are filled again");
  await box(7);
  await is("llevi", 7, "a box further on can be tapped");
  await type("e");
  await is("llevi__e", 7, "and keeps its letter");
  await p.locator("#tq-boxes .lb-fixed").first().tap();
  await is("llevi__e", 5, "the given letter leads to the first empty box");
  await type("a"), await type("t");
  await is("lleviate", 7, "the word is complete");
  await type("x");
  await is("lleviatx", 7, "typing on changes the last letter");
  await del(), await type("e");
  await is("lleviate", 7, "which can be put right");
  const kept = await p.evaluate(async () => { await new Promise((r) => setTimeout(r, 700)); return (await window.api.todaySummary()).session.item.draft; });
  say(kept === "lleviate", "the letters are kept", kept);
  await p.evaluate(() => App.navigate("words"));
  await wait(400);
  await p.evaluate(() => App.navigate("today"));
  await wait(700);
  if (!(await p.locator("#today-card").count())) await p.locator(".tp-start").first().click();
  await p.waitForSelector("#tq-boxes");
  await wait(200);
  await is("lleviate", 0, "and are there again");
  for (let i = 7; i >= 0; i--) (await box(i), await del());
  await is("", 0, "(all letters deleted)");
  await cdp.send("Input.insertText", { text: "alleviate" });
  await is("lleviate", 7, "a whole word fills the boxes");
  const asked = (await told("typing")).length;
  await p.evaluate(() => document.activeElement.blur());
  await wait(1000);
  say((await told("typing")).length === asked, "nothing is asked without a field");
  await box(0);
  await wait(1100);
  say((await told("typing")).length > asked, "the phone is asked to look at its keyboard when a field is entered");
  say((await back()) === true, "back leaves a question");
  await wait(700);
  say(!(await p.locator("#today-card").count()), "(and shows Today)");

  await br.close();
  srv.close();
  console.log(bad ? `${bad} problems` : "The pages work in the Android app.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 900));
  process.exit(1);
});
