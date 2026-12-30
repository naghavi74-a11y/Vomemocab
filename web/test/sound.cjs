// Sounds of the phone app (run before every publish):
//   node test/sound.cjs dist [webkit]
// A phone lets no sound out before the first touch. Checked with an
// output that keeps this rule, and a voice that notes what it says:
//   1. the title tune that could not play at the start does not come out later
//      (it came with the first letter typed);
//   2. the first touch opens the output, also a touch on a text field, and the
//      sound of a key follows at once;
//   3. after the background the output works again, also when its clock stopped;
//   4. a question that speaks by itself speaks at the first touch, not later,
//      and shows no error meanwhile;
//   5. in the background there is no sound at all: what plays ends, nothing new
//      begins, also when the phone loads the page again there; and the title
//      tune is only for a user who opens the app.
const http = require("http");
const fs = require("fs");
const path = require("path");
const playwright = require("playwright");
const dist = path.resolve(process.argv[2] || "dist");
const engine = process.argv[3] || "chromium";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : more);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(x))));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const br = await playwright[engine].launch();
  const dev = { ...playwright.devices["iPhone 13"], serviceWorkers: "block" };
  delete dev.defaultBrowserType;
  const ctx = await br.newContext(dev);
  await ctx.addInitScript(() => {
    localStorage.setItem("vmTutorial", "1");
    let touched = false;
    for (const ev of ["touchend", "click", "keydown"]) addEventListener(ev, () => (touched = true), true);
    // Every note: when it was asked for, and whether the output was open.
    window.__notes = [];
    window.__outs = [];
    const AC = window.AudioContext || window.webkitAudioContext;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (t) {
      window.__notes.push({ at: Math.round(performance.now()), open: this.context.state === "running" });
      return start.call(this, t);
    };
    const Out = class extends AC {
      constructor(...a) {
        super(...a);
        window.__outs.push(this);
        if (!touched) super.suspend();
      }
      resume() {
        return touched ? super.resume() : new Promise(() => {});
      }
    };
    window.AudioContext = window.webkitAudioContext = Out;
    // A phone's voice: silent (and without a word about it) before the first touch.
    window.__said = [];
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    const synth = {
      speaking: false,
      pending: false,
      getVoices: () => [{ name: "Daniel", lang: "en-GB", localService: true, default: true }],
      cancel() {},
      addEventListener() {},
      removeEventListener() {},
      speak(u) {
        if (!touched) return;
        if (u.text.trim()) window.__said.push({ text: u.text, at: Math.round(performance.now()) });
        setTimeout(() => u.onstart && u.onstart(), 20);
        setTimeout(() => u.onend && u.onend(), 200);
      },
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, get: () => synth });
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => say(false, "no error in the page", String(e)));
  await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"));
  await wait(1500);
  const notes = () => p.evaluate(() => window.__notes.splice(0));
  const state = () => p.evaluate(() => window.__outs.map((x) => x.state).join(" "));
  say(!/running/.test(await state()), "(the output is closed before the first touch)", await state());
  say(!(await notes()).length, "nothing is kept for later while the output is closed");

  // A question that speaks, and a field to type in.
  await p.evaluate(() => {
    document.getElementById("view-root").insertAdjacentHTML("afterbegin", '<input type="text" id="try" style="font-size:16px" />');
    window.__done = "";
    const src = "tts:" + encodeURIComponent(JSON.stringify({ t: "a prudent decision", l: "en_GB", r: 1 }));
    window.Pron.playSrc(src).then(() => (window.__done = "spoken"), (e) => (window.__done = "error: " + e.message));
  });
  await wait(4600);
  say((await p.evaluate(() => window.__done)) === "", "a question that speaks by itself waits for the first touch", await p.evaluate(() => window.__done));
  await p.tap("#try");
  const touchedAt = await p.evaluate(() => performance.now());
  await wait(500);
  const said = await p.evaluate(() => window.__said);
  say(said.length === 1 && said[0].at - touchedAt < 250, "and speaks at that touch, before anything is typed", JSON.stringify(said));
  say(/running/.test(await state()), "a touch on a text field opens the output", await state());
  say(!(await notes()).length, "the title tune does not come out late");
  const before = await p.evaluate(() => performance.now());
  await p.keyboard.type("p");
  await wait(150);
  const key = await notes();
  say(key.length > 0 && key.length < 4 && key.every((n) => n.open) && key[0].at - before < 120, "a key sounds at once, and only the key", JSON.stringify(key));

  // The background: the output is stopped, the app comes back.
  await p.evaluate(async () => {
    await window.__outs[window.__outs.length - 1].suspend();
    window.Sfx.play("done"); // (asked for while the output is closed for a moment)
  });
  await wait(700);
  await notes();
  await p.evaluate(() => window.__outs[window.__outs.length - 1].suspend());
  await p.tap("#try");
  await wait(400);
  say(/running$/.test(await state()), "after the background the next touch opens the output again", await state());
  // An output that says "running" while its clock stands still.
  await p.evaluate(() => {
    const o = window.__outs[window.__outs.length - 1];
    const t = o.currentTime;
    Object.defineProperty(o, "currentTime", { get: () => t });
  });
  await p.tap("#try");
  await wait(500);
  await p.tap("#try");
  await wait(300);
  await notes();
  await p.keyboard.type("r");
  await wait(150);
  const outs = await p.evaluate(() => window.__outs.length);
  say(outs === 2 && (await notes()).some((n) => n.open), "an output whose clock stopped is replaced", `${outs} outputs`);

  // ---- in the background (v49) ----
  // This phone lets sounds out without a touch, as the Android app does.
  const loose = await playwright[engine].launch(engine === "chromium" ? { args: ["--autoplay-policy=no-user-gesture-required"] } : {});
  const free = await loose.newContext(dev);
  await free.addInitScript(() => {
    localStorage.setItem("vmTutorial", "1");
    window.__notes = [];
    window.__outs = [];
    const AC = window.AudioContext || window.webkitAudioContext;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (t) {
      window.__notes.push({ hidden: document.visibilityState !== "visible" });
      return start.call(this, t);
    };
    window.AudioContext = window.webkitAudioContext = class extends AC {
      constructor(...a) {
        super(...a);
        window.__outs.push(this);
      }
    };
    window.__said = [];
    window.__cut = 0;
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    const synth = { speaking: false, pending: false, free: true, getVoices: () => [{ name: "Daniel", lang: "en-GB", localService: true, default: true }], cancel: () => window.__cut++, addEventListener() {}, removeEventListener() {}, speak(u) { window.__said.push(u.text); setTimeout(() => u.onstart && u.onstart(), 10); } };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, get: () => synth });
    let where = sessionStorage.getItem("where") || "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => where });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => where !== "visible" });
    window.__put = (w) => {
      where = w;
      sessionStorage.setItem("where", w);
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  const q = await free.newPage();
  q.on("pageerror", (e) => say(false, "no error in the page", String(e)));
  const ready = async () => {
    await q.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"), null, { polling: 100 });
    await wait(1200);
  };
  const took = () => q.evaluate(() => window.__notes.splice(0).length);
  await q.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  await ready();
  say(engine !== "chromium" || (await took()) > 0, "the title tune plays when the user opens the app");
  if (engine !== "chromium") await q.tap("#view-root");
  await q.evaluate(() => {
    window.Sfx.music("fanfare");
    window.Sfx.waiting(true);
    window.Pron.playSrc("tts:" + encodeURIComponent(JSON.stringify({ t: "a prudent decision", l: "en_GB", r: 1 }))).catch(() => {});
  });
  await wait(500);
  await took();
  const cut = await q.evaluate(() => window.__cut);
  await q.evaluate(() => window.__put("hidden"));
  await wait(400);
  const quiet = await q.evaluate(() => ({ out: window.__outs.map((o) => o.state), cut: window.__cut, tune: window.Sfx.musicPlaying() }));
  say(!quiet.out.slice(0, 1).includes("running") && quiet.cut > cut && !quiet.tune, "leaving the app ends tune, sounds and voice", JSON.stringify(quiet));
  await q.evaluate(() => {
    window.Sfx.play("done");
    window.Sfx.music("ready");
    window.__said = [];
    window.Pron.playSrc("tts:" + encodeURIComponent(JSON.stringify({ t: "dwell", l: "en_GB", r: 1 }))).catch(() => {});
  });
  await wait(1500);
  say(!(await took()) && !(await q.evaluate(() => window.__said.length)), "in the background nothing begins, not even at the end of AI work");
  await q.reload();
  await ready();
  say(!(await took()), "a page that is loaded again in the background is silent");
  await q.evaluate(() => window.__put("visible"));
  await wait(900);
  say(!(await took()), "nothing is made up for when the app comes back");
  await q.tap('.m-tabs [data-tab="words"]');
  await wait(400);
  say((await took()) > 0, "then the sounds are there again");
  await q.reload();
  await ready();
  say(!(await took()), "no title tune when only the page is loaded again");
  const later = await free.newPage();
  await q.close();
  await later.addInitScript(() => localStorage.setItem("vmSeen", String(Date.now() - 2 * 3600000)));
  await later.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  await later.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#view-root > *"), null, { polling: 100 });
  await wait(1200);
  say(engine !== "chromium" || (await later.evaluate(() => window.__notes.length)) > 0, "two hours later the title tune plays again");

  await loose.close();
  await br.close();
  srv.close();
  console.log(bad ? `${bad} problems` : "Sounds come at their moment.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 800));
  process.exit(1);
});
