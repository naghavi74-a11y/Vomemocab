// Update check of the phone app (run before every publish, from taps.cjs):
//   node test/update.cjs dist [webkit]
//   1. opening the app after a release: the newest version comes first, then the app;
//   2. coming back to the app from the background does the same;
//   3. on a question page and while typing it asks, also there it can be seen,
//      and nothing typed is lost;
//   4. only what changed is fetched; a broken download is finished the next time;
//   5. without internet, or with a server that does not answer, the app still opens;
//   6. files of two versions never mix;
//   7. internet that needs long to wake up (version 50): the app opens, keeps
//      asking, fetches the files meanwhile and changes or asks; a version that
//      is complete on the phone is used at the next start without internet;
//   8. pages from before version 50, which don't do that, are changed by the
//      service worker, and they ask.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const playwright = require("playwright");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function checkUpdates(distDir, pass, fail, engine = "chromium") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-update-"));
  fs.cpSync(distDir, dir, { recursive: true });
  const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
  const first = { sw: read("sw.js"), html: read("index.html"), start: read("start.js") };
  const write = (f, text) => {
    fs.chmodSync(path.join(dir, f), 0o644);
    fs.writeFileSync(path.join(dir, f), text);
  };
  const print = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
  const build = /const VERSION = "([^"]+)"/.exec(first.sw)[1];
  const stamp = (n) => (n < 0 ? "2026-12-30T10:13:58.455Z" : `2099-01-01T00:00:${String(n).padStart(2, "0")}.000Z`);
  // Before version 48 a page asked for the change while it was still loading.
  const older = first.start.replace(/^.*readyState !== "complete".*$/m, "").replace(", loaded: true", "");
  // A release: another time, and a page that shows its number.
  const release = (n, start0 = first.start) => {
    const html = first.html.replace("<head>", `<head><meta name="test-version" content="${n}">`);
    const start = start0.replace(build, stamp(n));
    write("index.html", html);
    write("start.js", start);
    write(
      "sw.js",
      first.sw
        .replace(build, stamp(n))
        .replace(/"\.\/":"\w+"/, `"./":"${print(html)}"`)
        .replace(/"index\.html":"\w+"/, `"index.html":"${print(html)}"`)
        .replace(/"start\.js":"\w+"/, `"start.js":"${print(start)}"`)
    );
    write("version.json", JSON.stringify({ build: stamp(n), version: `t${n}` }));
  };
  let mode = "ok"; // "broken": some files fail; "silent": version.json gets no answer; "mixed": an old file comes for a new one
  let asked = [];
  let slow = 0; // the answers that tell of a new version need so long
  let dead = false; // they don't come at all
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    asked.push(p.slice(1));
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end();
    if (mode === "silent" && p === "/version.json") return; // no answer at all
    const news = p === "/version.json" || p === "/sw.js";
    if (news && dead) return req.socket.destroy();
    if (news && slow && !req.late) return (req.late = true), setTimeout(() => srv.emit("request", req, res), slow);
    if (mode === "broken" && p === "/start.js") return res.writeHead(503).end();
    if (mode === "mixed" && p === "/start.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(first.start);
    // Files may be kept 10 minutes by the browser, as on GitHub Pages.
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "max-age=600" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await playwright[engine].launch();
  const say = (ok, good, badText) => (ok ? pass(`update: ${good}`) : fail(`update: NOT TRUE: ${badText || good}`));
  try {
    release(1, older);
    const dev = { ...playwright.devices["iPhone 13"] };
    delete dev.defaultBrowserType;
    const ctx = await browser.newContext(dev);
    // Someone new sees the tutorial first; here it is about what comes after.
    // `seen` notes which version drew a page of the app, and when it was started.
    await ctx.addInitScript(() => {
      localStorage.setItem("vmTutorial", "1");
      addEventListener("DOMContentLoaded", () =>
        new MutationObserver(() => {
          const v = document.querySelector('meta[name="test-version"]')?.content;
          if (document.querySelector("#view-root > *")) {
            const all = JSON.parse(localStorage.getItem("seen") || "[]");
            if (all[all.length - 1] !== v) localStorage.setItem("seen", JSON.stringify([...all, v]));
          }
        }).observe(document.body, { childList: true, subtree: true })
      );
    });
    const ready = (pg) => pg.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"), null, { timeout: 25000 });
    const open = async () => {
      const pg = await ctx.newPage();
      await pg.goto(url);
      return pg;
    };
    const has = (pg, n, ms = 25000) =>
      pg
        .waitForFunction((v) => document.querySelector('meta[name="test-version"]')?.content === String(v) && typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"), n, { timeout: ms })
        .then(() => true, () => false);
    const seen = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem("seen") || "[]").join(" "));
    // The app goes to the background and comes back.
    const back = (pg) =>
      pg.evaluate(async () => {
        for (const v of ["hidden", "visible"]) {
          Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
          document.dispatchEvent(new Event("visibilitychange"));
          await new Promise((r) => setTimeout(r, 50));
        }
      });

    let pg = await open();
    await ready(pg);
    await pg.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
    await pg.close();

    // 1. closed and opened again
    release(2);
    asked = [];
    pg = await open();
    say((await has(pg, 2)) && (await seen(pg)) === "1 2", "an opened app gets the newest version before anything else starts", `after opening: ${await seen(pg)}`);
    const got = asked.filter((f) => !/^(sw\.js|version\.json|$)/.test(f)).sort();
    say(got.every((f) => ["index.html", "start.js"].includes(f)), "only the changed files are fetched", `fetched: ${got.join(", ")}`);

    // 2. back from the background
    await pg.tap('.m-tabs [data-tab="inbox"]');
    release(3);
    await back(pg);
    say(await has(pg, 3), "an app that comes back to the front changes to the newest version");
    say(await pg.evaluate(() => App.state.tab === "inbox"), "it opens at the same page");

    // 3. in use: on a question page, with something typed
    await pg.evaluate(() => {
      const d = document.createElement("div");
      d.className = "today-session";
      d.innerHTML = '<div class="card" id="today-card"><div id="today-item"><input type="text" id="typed" /></div></div>';
      document.getElementById("view-root").append(d);
    });
    await pg.fill("#typed", "persever");
    release(4);
    await back(pg);
    const box = await pg.waitForSelector(".m-update", { timeout: 15000 }).then((b) => b.boundingBox(), () => null);
    const onTop = box && (await pg.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".m-update"), { x: box.x + 20, y: box.y + box.height / 2 }));
    say(onTop, "in the middle of typing it asks, and the question page doesn't hide it");
    if (process.env.VM_SHOT) await pg.screenshot({ path: process.env.VM_SHOT });
    say((await pg.inputValue("#typed")) === "persever" && !(await has(pg, 4, 1500)), "nothing typed is lost");
    await pg.evaluate(() => window.api.inboxAddText({ text: "perseverance", source: "pasted" }));
    if (box) await pg.tap(".m-update [data-now]");
    say(await has(pg, 4), '"Update" changes to the new version');
    const kept = await pg.waitForFunction(() => document.querySelector("#view-root")?.innerText.toLowerCase().includes("perseverance"), null, { timeout: 8000 }).then(() => true, () => false);
    say(kept, "a word added just before is still there");

    // 4. a download that breaks, then a server that mixes versions
    for (const [m, n, text] of [["broken", 5, "a broken download"], ["mixed", 6, "a file of another version"]]) {
      await pg.close();
      mode = m;
      release(n);
      pg = await open();
      await pg.waitForSelector(".vm-start", { timeout: 8000 }).catch(() => {});
      if (process.env.VM_SHOT && m === "broken") await pg.screenshot({ path: process.env.VM_SHOT.replace(".png", "-start.png") });
      const old = await has(pg, m === "broken" ? 4 : 5, 60000);
      say(old && !(await pg.locator(".vm-start").count()), `${text}: the version on the phone opens`);
      await pg.close();
      mode = "ok";
      asked = [];
      pg = await open();
      say(await has(pg, n), `${text}: the next opening finishes the update`);
    }

    // 5. a server that doesn't answer; no internet
    await pg.close();
    mode = "silent";
    let t = Date.now();
    pg = await open();
    say((await has(pg, 6)) && Date.now() - t < 9000, "a server without an answer holds the app up for a few seconds only", `it took ${Date.now() - t} ms`);
    await pg.close();
    mode = "ok";
    if (engine === "chromium") {
      await ctx.setOffline(true);
      t = Date.now();
      pg = await open();
      say((await has(pg, 6)) && Date.now() - t < 5000, "it opens without internet", `it took ${Date.now() - t} ms`);
      await ctx.setOffline(false);
    }

    // 7. an answer that comes long after the app has opened
    const covered = () => pg.evaluate(() => !!document.querySelector(".vm-start"));
    await pg.close();
    release(7);
    slow = 7000;
    pg = await open();
    say((await has(pg, 6, 6500)) && (await has(pg, 7)), "a late answer: the app opens, then changes by itself while nothing was touched");
    await pg.close();
    release(8);
    pg = await open();
    await has(pg, 7);
    await pg.tap('.m-tabs [data-tab="words"]');
    await pg.waitForTimeout(400);
    const hid = [];
    const asks = async (ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
        hid.push(await covered());
        if (await pg.locator(".m-update").count()) return true;
      }
      return false;
    };
    say((await asks(20000)) && !hid.includes(true), "a late answer while the app is in use: the files come quietly, then it asks");
    asked = [];
    await pg.tap(".m-update [data-now]");
    t = Date.now();
    say((await has(pg, 8, 8000)) && !asked.some((f) => /\.(css|wasm|woff2)$|core\.js/.test(f)), '"Update" then only takes a moment', `it took ${Date.now() - t} ms; fetched: ${asked.join(" ")}`);

    // no answer at all, several times
    await pg.close();
    slow = 0;
    dead = true;
    release(9);
    pg = await open();
    await has(pg, 8, 15000);
    await wait(4000);
    dead = false;
    say(await has(pg, 9, 30000), "without an answer it asks again by itself");

    // the app is paused while a question is open, and that question never gets an answer
    mode = "silent";
    await pg.evaluate(() => void window.__vmUpdate.look());
    await wait(500);
    mode = "ok";
    release(10);
    t = Date.now();
    await back(pg);
    say(await has(pg, 10, 12000), "back in the app it asks again at once, not after the old question", `not there after ${Date.now() - t} ms`);

    // the files are here, the user says "Later", and the next start has no answer
    release(11);
    await pg.tap('.m-tabs [data-tab="words"]');
    await pg.evaluate(() => void window.__vmUpdate.look());
    await pg.waitForSelector(".m-update", { timeout: 15000 });
    await pg.tap(".m-update [data-later]");
    await pg.close();
    mode = "silent";
    t = Date.now();
    pg = await open();
    say((await has(pg, 11, 9000)) && Date.now() - t < 9000, "a version that is complete on the phone is used without any answer", `it took ${Date.now() - t} ms`);

    // the button in Settings
    mode = "ok";
    await pg.evaluate(() => App.navigate("settings"));
    await pg.locator("#btn-look").tap();
    say(await pg.waitForFunction(() => /newest version/.test(document.querySelector("#look-msg")?.textContent), null, { timeout: 35000 }).then(() => true, () => false), "the button in Settings says that this is the newest version");
    release(12);
    await pg.locator("#btn-look").tap();
    say(await pg.waitForSelector(".m-update", { timeout: 15000 }).then(() => true, () => false), "and finds a newer one");
    await ctx.close();

    // 8. a page that never notices a waiting version, as before version 50
    const deaf = first.start.replace("async function newest() {", "async function newest() {\n    return null;").replace("async function isReady() {", "async function isReady() {\n    return false;");
    release(-1, deaf);
    const ctx2 = await browser.newContext(dev);
    await ctx2.addInitScript(() => localStorage.setItem("vmTutorial", "1"));
    const pg2 = await ctx2.newPage();
    await pg2.goto(url);
    await ready(pg2);
    await pg2.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
    release(13);
    await pg2.reload();
    say((await has(pg2, -1)) && (await has(pg2, 13, 30000)), "an app from before version 50 is changed although it doesn't notice");
    await ctx2.close();
  } finally {
    await browser.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

if (require.main === module) {
  let bad = 0;
  module.exports(path.resolve(process.argv[2] || "dist"), (m) => console.log("PASS", m), (m) => (bad++, console.log("FAIL", m)), process.argv[3] || "chromium").then(
    () => process.exit(bad ? 1 : 0),
    (e) => (console.error("STOPPED", e.message.slice(0, 800)), process.exit(1))
  );
}
