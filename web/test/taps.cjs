// Real-tap check of the phone app (run before every publish):
//   node test/taps.cjs dist
// It taps like a finger does (the browser decides what is under the finger),
// so a panel that looks open but lets taps fall through to the page below
// fails here. Script clicks (element.click()) would not catch that.
//
// Checks, at iPhone size:
//   1. every bottom tab opens its page;
//   2. "More" opens, every item in it opens its page and closes the panel,
//      and tapping outside the panel closes it;
//   3. on every page, every visible button, link and field can be reached by
//      a tap (nothing covers it: not the tab bar, the top bar or a panel).
// And at PC size: every side-menu tab opens its page.
// Then update.cjs checks that a new version reaches a phone that has the old one.
// Exit code 1 if anything fails.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(dist, p);
      if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

const fails = [];
const fail = (m) => {
  fails.push(m);
  console.log("FAIL", m);
};
const pass = (m) => console.log("PASS", m);

// Is the element reachable by a tap at its centre?
const REACH = `(sel) => {
  const out = [];
  const seen = new Set();
  document.querySelectorAll(sel).forEach((el) => {
    if (seen.has(el)) return;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (el.disabled || cs.visibility === "hidden" || cs.display === "none" || cs.pointerEvents === "none") return;
    if (el.closest("[hidden], .sr-only, .visually-hidden")) return;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return;
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
    if (r.bottom < 0 || r.top > innerHeight) return;
    const hit = document.elementFromPoint(x, y);
    const ok = hit && (hit === el || el.contains(hit) || hit.closest("label") === el.closest("label") && el.closest("label"));
    if (!ok) {
      const name = (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "") || el.tagName;
      const by = hit ? (hit.id ? "#" + hit.id : "") + (typeof hit.className === "string" && hit.className ? "." + hit.className.trim().split(/\\s+/)[0] : hit.tagName) : "nothing";
      out.push(name + " (" + (el.textContent || el.value || "").trim().slice(0, 30) + ") is covered by " + by);
    }
  });
  return out;
}`;

(async () => {
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const browser = await chromium.launch();
  try {
    // ---------------- phone ----------------
    const dev = { ...devices["iPhone 13"] };
    delete dev.defaultBrowserType;
    const ctx = await browser.newContext({ ...dev, serviceWorkers: "block" });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on("pageerror", (e) => errors.push(String(e)));
    await pg.goto(url);
    await pg.waitForFunction(() => typeof App !== "undefined" && App.state && document.querySelector(".m-tabs [data-tab]"), null, { timeout: 20000 });
    await pg.waitForTimeout(800);

    const tab = () => pg.evaluate(() => App.state.tab);
    const isOpen = () => pg.evaluate(() => document.querySelector(".m-more").classList.contains("open"));

    // 1. bottom tabs
    const mainTabs = await pg.$$eval(".m-tabs [data-tab]", (bs) => bs.map((b) => b.dataset.tab));
    for (const id of mainTabs) {
      await pg.tap(`.m-tabs [data-tab="${id}"]`, { timeout: 4000 }).catch((e) => fail(`tab bar "${id}" cannot be tapped: ${e.message.split("\n")[0]}`));
      await pg.waitForTimeout(400);
      if ((await tab()) === id) pass(`tab bar opens "${id}"`);
      else fail(`tab bar "${id}" did not open its page`);
    }

    // 2. More
    await pg.tap(".m-tabs [data-more]", { timeout: 4000 });
    await pg.waitForTimeout(400);
    if (await isOpen()) pass(`"More" opens`);
    else fail(`"More" did not open`);
    const moreItems = await pg.$$eval(".m-more-item[data-tab]", (bs) => bs.map((b) => b.dataset.tab));
    if (!moreItems.length) fail(`"More" has no pages in it`);
    for (const id of moreItems) {
      if (!(await isOpen())) {
        await pg.tap(".m-tabs [data-more]", { timeout: 4000 });
        await pg.waitForTimeout(400);
      }
      let tapped = true;
      await pg.tap(`.m-more-item[data-tab="${id}"]`, { timeout: 4000 }).catch((e) => {
        tapped = false;
        fail(`"More" → "${id}" cannot be tapped: ${e.message.split("\n").find((l) => /intercepts|not visible|Timeout/.test(l)) || e.message.split("\n")[0]}`);
      });
      await pg.waitForTimeout(400);
      if (!tapped) continue;
      if ((await tab()) === id && !(await isOpen())) pass(`"More" → "${id}" opens its page and closes the panel`);
      else fail(`"More" → "${id}": page ${await tab()}, panel ${(await isOpen()) ? "still open" : "closed"}`);
    }
    // tap outside the panel closes it
    await pg.tap(".m-tabs [data-more]", { timeout: 4000 });
    await pg.waitForTimeout(400);
    await pg.touchscreen.tap(195, 60);
    await pg.waitForTimeout(400);
    if (!(await isOpen())) pass("tapping outside closes \"More\"");
    else fail("tapping outside does not close \"More\"");
    // tapping "More" again closes it
    await pg.tap(".m-tabs [data-more]");
    await pg.waitForTimeout(300);
    await pg.tap(".m-tabs [data-more]");
    await pg.waitForTimeout(400);
    if (!(await isOpen())) pass("tapping \"More\" again closes it");
    else fail("tapping \"More\" again does not close it");

    // 3. everything on every page can be tapped
    const all = [...mainTabs, ...moreItems];
    for (const id of all) {
      await pg.evaluate((t) => App.navigate(t), id);
      await pg.waitForTimeout(700);
      const covered = await pg.evaluate(`(${REACH})("#view-root button, #view-root a[href], #view-root input, #view-root select, #view-root textarea, #view-root [data-tab], .rail button, .m-tabs button")`);
      if (covered.length) covered.forEach((c) => fail(`page "${id}": ${c}`));
      else pass(`page "${id}": every button and field can be tapped`);
    }
    if (errors.length) errors.forEach((e) => fail("page error: " + e));
    await ctx.close();

    // ---------------- PC size ----------------
    const pc = await browser.newContext({ viewport: { width: 1180, height: 800 }, serviceWorkers: "block" });
    const p2 = await pc.newPage();
    await p2.goto(url);
    await p2.waitForFunction(() => typeof App !== "undefined" && App.state && document.querySelector("#tabs .tab-btn"), null, { timeout: 20000 });
    await p2.waitForTimeout(600);
    const railTabs = await p2.evaluate(() => TABS.map((t) => t.id));
    const count = await p2.locator("#tabs .tab-btn").count();
    for (let i = 0; i < count; i++) {
      await p2.locator("#tabs .tab-btn").nth(i).click({ timeout: 4000 }).catch((e) => fail(`side menu "${railTabs[i]}" cannot be clicked: ${e.message.split("\n")[0]}`));
      await p2.waitForTimeout(300);
      if ((await p2.evaluate(() => App.state.tab)) !== railTabs[i]) fail(`side menu "${railTabs[i]}" did not open its page`);
    }
    if (count !== railTabs.length) fail(`side menu shows ${count} of ${railTabs.length} pages`);
    if (!(await p2.isVisible(".m-tabs"))) pass(`wide screen: side menu works (${railTabs.length} pages), no tab bar`);
    else fail("wide screen shows the phone tab bar");
    await pc.close();
  } finally {
    await browser.close();
    srv.close();
  }
  await require("./update.cjs")(dist, pass, fail);
  console.log(fails.length ? `\n${fails.length} problem(s) found.` : "\nAll taps work, and updates arrive.");
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
