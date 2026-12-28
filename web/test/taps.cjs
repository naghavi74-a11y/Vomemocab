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
// At both sizes the tutorial: it starts once for someone new, explains every
// section with the light on its place in the menu, and never uses the pixel
// font; every page has a Help button that explains only that page.
// v36: "AI setup" and "Activity log" are missing for a normal user; an account
// that has them gets them in the menu, and they work.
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

// The tour, as someone new sees it. press = a tap or a click.
async function checkTour(pg, size, press) {
  // (first the two questions about the languages: library.cjs)
  await pg.waitForSelector(".fs-card", { timeout: 8000 });
  (await pg.evaluate(`(${REACH})(".fs button, .fs-card")`)).forEach((c) => fail(`${size}: first start: ${c}`));
  await press('.fs-card:has(input[value="en"])');
  await press('[data-fs="next"]');
  await press('[data-fs="next"]');
  const open = await pg.waitForSelector(".tu .tu-box", { timeout: 8000 }).then(() => true, () => false);
  if (!open) return fail(`${size}: the tutorial does not start for someone new`);
  pass(`${size}: the tutorial starts by itself for someone new`);
  const steps = await pg.evaluate(() => Tutorial.tour());
  const before = fails.length;
  for (let i = 0; i < steps.length; i++) {
    await pg.waitForTimeout(550);
    const s = await pg.evaluate(() => {
      const el = document.querySelector(".tu");
      const id = el.dataset.step;
      const n = TABS.findIndex((t) => t.id === id);
      const seen = (x) => x && x.getClientRects().length > 0;
      const phone = document.querySelector(`.m-tabs [data-tab="${id}"]`) || document.querySelector(".m-tabs [data-more]");
      const item = n < 0 ? null : seen(phone) ? phone : document.querySelectorAll("#tabs .tab-btn")[n];
      const light = el.querySelector(".tu-light");
      const a = light.getBoundingClientRect();
      const b = item && item.getBoundingClientRect();
      const box = el.querySelector(".tu-box").getBoundingClientRect();
      return {
        id,
        title: el.querySelector("h2").textContent.trim(),
        lead: el.querySelector(".tu-lead").textContent.trim(),
        points: el.querySelectorAll(".tu-points > div, .tu-steps li").length,
        guide: !!el.querySelector(".tu-mascot svg.mascot"),
        picture: !!el.querySelector(".tu-pic").firstElementChild,
        light: item ? light.classList.contains("on") && Math.abs(a.left - b.left) < 2 && Math.abs(a.top - b.top) < 2 : !light.classList.contains("on"),
        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        pixel: [...el.querySelectorAll("*")].some((x) => /pixelify/i.test(getComputedStyle(x).fontFamily)),
      };
    });
    const say = (m) => fail(`${size}: tutorial "${steps[i]}": ${m}`);
    if (s.id !== steps[i]) say(`shows "${s.id}"`);
    if (!s.title || s.lead.length < 20 || s.points < 3) say("text is missing");
    if (!s.guide || !s.picture) say("the character or the picture is missing");
    if (!s.light) say("the light is not on its place in the menu");
    if (!s.inside) say("the panel does not fit on the screen");
    if (s.pixel) say("uses the pixel font");
    (await pg.evaluate(`(${REACH})(".tu button")`)).forEach((c) => say(c));
    if (i < steps.length - 1) await press('.tu [data-tu="next"]');
  }
  if (fails.length === before) pass(`${size}: the tutorial explains ${steps.length - 2} sections, each with its place in the menu`);
  const goal = await pg.evaluate(() => (App.state.configured ? null : "settings"));
  await press('.tu [data-tu="go"]');
  await pg.waitForTimeout(500);
  const end = await pg.evaluate(() => ({ open: Tutorial.isOpen(), left: document.querySelectorAll(".tu").length, inert: document.querySelectorAll("[inert]").length, tab: App.state.tab }));
  if (!end.open && !end.left && !end.inert && (!goal || end.tab === goal)) pass(`${size}: the last button closes it and opens "${end.tab}"`);
  else fail(`${size}: after the last button: ${JSON.stringify(end)}`);
  await pg.reload();
  await pg.waitForFunction(() => typeof App !== "undefined" && App.state && document.querySelector("#tabs .tab-btn"), null, { timeout: 20000 });
  await pg.waitForTimeout(1500);
  if (!(await pg.evaluate(() => Tutorial.isOpen()))) pass(`${size}: it does not start a second time`);
  else fail(`${size}: it starts again at the next opening`);
}

// The Help button of one page explains that page, and only that page.
async function checkHelp(pg, size, id, press) {
  const n = await pg.locator("#view-root .help-btn").count();
  if (n !== 1) return fail(`${size}: page "${id}" has ${n} Help buttons`);
  await press("#view-root .help-btn");
  await pg.waitForTimeout(350);
  const s = await pg.evaluate(() => {
    const el = document.querySelector(".tu");
    return el && { id: el.dataset.step, help: el.classList.contains("tu-help"), next: !!el.querySelector('[data-tu="next"]') };
  });
  if (!s || s.id !== id || !s.help || s.next) return fail(`${size}: Help on "${id}" shows ${JSON.stringify(s)}`);
  await press('.tu [data-tu="close"]');
  await pg.waitForTimeout(300);
  if (await pg.evaluate(() => Tutorial.isOpen() || document.querySelector(".tu"))) return fail(`${size}: Help on "${id}" does not close`);
  return true;
}

// "AI setup" and "Activity log": away for a normal user, there for the owner.
const OWN_PAGES = ["aisetup", "log"];
async function checkOwnerPages(pg, size, shown, press, open) {
  const before = fails.length;
  const mine = await shown();
  if (mine.some((id) => OWN_PAGES.includes(id))) fail(`${size}: a normal user sees ${mine.join(", ")}`);
  if (await pg.evaluate((ids) => Tutorial.tour().some((x) => ids.includes(x)), OWN_PAGES)) fail(`${size}: the tutorial of a normal user explains the owner's pages`);
  await pg.evaluate(() => App.navigate("settings"));
  await pg.evaluate(() => App.navigate("log"));
  if ((await pg.evaluate(() => App.state.tab)) !== "settings") fail(`${size}: a normal user can open the activity log`);
  // the server says: this is the owner
  await pg.evaluate(() => (setPages({ pages: { aisetup: true, log: true } }), App.renderTabs()));
  const all = await shown();
  if (!OWN_PAGES.every((id) => all.includes(id)) || all.length !== mine.length + 2) fail(`${size}: the owner sees ${all.join(", ")}`);
  if (!(await pg.evaluate((ids) => ids.every((x) => Tutorial.tour().includes(x)), OWN_PAGES))) fail(`${size}: the owner's tutorial misses his pages`);
  for (const id of OWN_PAGES) {
    await open(id);
    await pg.waitForTimeout(600);
    if ((await pg.evaluate(() => App.state.tab)) !== id) fail(`${size}: "${id}" does not open for the owner`);
    (await pg.evaluate(`(${REACH})("#view-root button, #view-root input, #view-root select, #view-root textarea")`)).forEach((c) => fail(`${size}: page "${id}": ${c}`));
    await checkHelp(pg, size, id, press);
  }
  await pg.evaluate(() => (setPages(null), App.renderTabs()));
  if (fails.length === before) pass(`${size}: AI setup and Activity log only for the owner`);
}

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

    // 0. the tutorial
    const tap = (sel) => pg.tap(sel, { timeout: 4000 }).catch((e) => fail(`phone: ${sel} cannot be tapped: ${e.message.split("\n")[0]}`));
    await checkTour(pg, "phone", tap);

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
    // ...and every page explains itself
    let helped = 0;
    for (const id of all) {
      await pg.evaluate((t) => App.navigate(t), id);
      await pg.waitForTimeout(500);
      if (await checkHelp(pg, "phone", id, tap)) helped++;
    }
    if (helped === all.length) pass(`phone: Help explains each of the ${helped} pages`);
    // Help while typing: the keyboard hides the tab bar, the panel still fits
    await pg.evaluate(() => App.navigate("inbox"));
    await pg.waitForTimeout(500);
    await tap("#paste-sentence");
    await pg.waitForTimeout(150);
    await tap("#view-root .help-btn");
    await pg.waitForTimeout(500);
    const typed = await pg.evaluate(() => {
      const el = document.querySelector(".tu");
      const bar = document.querySelector(".m-tabs").getBoundingClientRect();
      return el && el.classList.contains("phone") && bar.height > 0 && el.querySelector(".tu-box").getBoundingClientRect().bottom <= bar.top;
    });
    if (typed) pass("phone: Help while typing fits above the tab bar");
    else fail("phone: Help while typing does not fit");
    await tap('.tu [data-tu="close"]');
    await pg.waitForTimeout(300);
    await pg.evaluate(() => App.navigate("settings"));
    await pg.waitForTimeout(500);
    await tap("#btn-tutorial");
    await pg.waitForTimeout(400);
    if (await pg.evaluate(() => Tutorial.isOpen() && document.querySelector(".tu").dataset.step === "welcome")) pass("phone: Settings starts the tutorial");
    else fail("phone: Settings does not start the tutorial");
    await tap('.tu [data-tu="close"]');
    await pg.waitForTimeout(300);
    await checkOwnerPages(
      pg,
      "phone",
      () => pg.$$eval(".m-tabs [data-tab], .m-more-item[data-tab]", (bs) => bs.map((b) => b.dataset.tab)),
      tap,
      async (id) => {
        await tap(".m-tabs [data-more]");
        await pg.waitForTimeout(350);
        await tap(`.m-more-item[data-tab="${id}"]`);
      }
    );
    if (errors.length) errors.forEach((e) => fail("page error: " + e));
    await ctx.close();

    // ---------------- PC size ----------------
    const pc = await browser.newContext({ viewport: { width: 1180, height: 800 }, serviceWorkers: "block" });
    const p2 = await pc.newPage();
    await p2.goto(url);
    await p2.waitForFunction(() => typeof App !== "undefined" && App.state && document.querySelector("#tabs .tab-btn"), null, { timeout: 20000 });
    await p2.waitForTimeout(600);
    const click = (sel) => p2.click(sel, { timeout: 4000 }).catch((e) => fail(`PC: ${sel} cannot be clicked: ${e.message.split("\n")[0]}`));
    await checkTour(p2, "PC", click);
    const railTabs = await p2.evaluate(() => TABS.map((t) => t.id));
    const count = await p2.locator("#tabs .tab-btn").count();
    for (let i = 0; i < count; i++) {
      await p2.locator("#tabs .tab-btn").nth(i).click({ timeout: 4000 }).catch((e) => fail(`side menu "${railTabs[i]}" cannot be clicked: ${e.message.split("\n")[0]}`));
      await p2.waitForTimeout(300);
      if ((await p2.evaluate(() => App.state.tab)) !== railTabs[i]) fail(`side menu "${railTabs[i]}" did not open its page`);
    }
    if (count !== railTabs.length) fail(`side menu shows ${count} of ${railTabs.length} pages`);
    let helpedPc = 0;
    for (const id of railTabs) {
      await p2.evaluate((t) => App.navigate(t), id);
      await p2.waitForTimeout(400);
      if (await checkHelp(p2, "PC", id, click)) helpedPc++;
    }
    if (helpedPc === railTabs.length) pass(`PC: Help explains each of the ${helpedPc} pages`);
    await checkOwnerPages(
      p2,
      "PC",
      () => p2.evaluate(() => TABS.slice(0, document.querySelectorAll("#tabs .tab-btn").length).map((t) => t.id)),
      click,
      async (id) => p2.locator("#tabs .tab-btn").nth(await p2.evaluate((x) => TABS.findIndex((t) => t.id === x), id)).click()
    );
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
