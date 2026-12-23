// Update check of the phone app (run before every publish, from taps.cjs):
//   1. opening the app after a release shows the new version at that opening;
//   2. if the app is already in use, it asks, and "Update" switches to it;
//   3. words added just before the switch are still there.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium, devices } = require("playwright");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

module.exports = async function checkUpdates(distDir, pass, fail) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-update-"));
  fs.cpSync(distDir, dir, { recursive: true });
  const swFile = path.join(dir, "sw.js");
  const page = path.join(dir, "index.html");
  const sw0 = fs.readFileSync(swFile, "utf8");
  const html0 = fs.readFileSync(page, "utf8");
  const release = (n) => {
    for (const f of [swFile, page]) fs.chmodSync(f, 0o644);
    fs.writeFileSync(swFile, sw0.replace(/const VERSION = "[^"]*"/, `const VERSION = "test-${n}"`));
    fs.writeFileSync(page, html0.replace("<head>", `<head><meta name="test-version" content="${n}">`));
  };
  // Files may be kept 10 minutes by the browser, as on GitHub Pages.
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = path.join(dir, p);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "max-age=600" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await chromium.launch();
  try {
    release(1);
    const dev = { ...devices["iPhone 13"] };
    delete dev.defaultBrowserType;
    const ctx = await browser.newContext(dev);
    const open = async () => {
      const pg = await ctx.newPage();
      await pg.goto(url);
      await pg.waitForFunction(() => typeof App !== "undefined" && App.state && document.querySelector(".m-tabs [data-tab]"), null, { timeout: 20000 });
      return pg;
    };
    // Someone new sees the tutorial first; here it is about what comes after.
    await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1"));
    const has = (pg, n) =>
      pg
        .waitForFunction((v) => document.querySelector('meta[name="test-version"]')?.content === String(v) && typeof App !== "undefined" && App.state && document.querySelector(".m-tabs [data-tab]"), n, { timeout: 25000 })
        .then(() => true, () => false);

    let pg = await open();
    await pg.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 });
    await pg.close();

    release(2);
    pg = await open();
    if (await has(pg, 2)) pass("update: the first opening after a release shows the new version");
    else fail("update: the first opening after a release still shows the old version");

    await pg.waitForTimeout(500);
    await pg.tap('.m-tabs [data-tab="inbox"]');
    release(3);
    await pg.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
    const asked = await pg.waitForSelector(".m-update", { timeout: 25000 }).then(() => true, () => false);
    if (asked) pass("update: an app in use asks first");
    else fail("update: an app in use does not offer the new version");
    if (asked) {
      if (process.env.VM_SHOT) await pg.screenshot({ path: process.env.VM_SHOT });
      await pg.evaluate(() => window.api.inboxAddText({ text: "perseverance", source: "pasted" }));
      await pg.tap(".m-update [data-now]");
      if (await has(pg, 3)) pass('update: "Update" switches to the new version');
      else fail('update: "Update" did not switch to the new version');
      await pg.tap('.m-tabs [data-tab="inbox"]');
      const kept = await pg.waitForFunction(() => document.querySelector("#view-root")?.innerText.toLowerCase().includes("perseverance"), null, { timeout: 8000 }).then(() => true, () => false);
      if (kept) pass("update: a word added just before is still there");
      else fail("update: a word added just before was lost");
    }
    await ctx.close();
  } finally {
    await browser.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
