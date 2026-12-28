// One account on two devices: everything is brought together by itself.
//   node test/sync.cjs dist
// With an invented account server that keeps the files of each user.
const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
let bad = 0;
const ok = (c, m) => {
  if (!c) bad++;
  console.log(c ? "PASS" : "FAIL", m);
};
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http
  .createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, b) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(b))));
  })
  .listen(0, "127.0.0.1");
const HEAD = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-type": "application/json" };
const store = {}; // user/file -> text
let slow = 0; // the server answers after up to so many ms
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function device(br, name) {
  const ctx = await br.newContext({ viewport: { width: 1100, height: 820 }, serviceWorkers: "block" });
  const d = { name, down: false, asked: [], loads: 0, uploads: 0, errs: [] };
  const reply = (rt, b, status = 200) => rt.fulfill({ status, headers: HEAD, body: typeof b === "string" ? b : JSON.stringify(b) });
  await ctx.route("https://*.supabase.co/**", async (rt) => {
    const q = rt.request();
    const u = new URL(q.url());
    if (q.method() === "OPTIONS") return reply(rt, {});
    if (d.down) return rt.abort();
    if (u.pathname.endsWith("/verify")) {
      const email = JSON.parse(q.postData()).email;
      return reply(rt, { access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: email.split("@")[0], email } });
    }
    const f = u.pathname.split("/userdata/")[1];
    if (f && slow) await wait(Math.random() * slow);
    if (f && q.method() === "GET") return f in store ? reply(rt, store[f]) : reply(rt, { error: "not_found" }, 404);
    if (f) {
      if (/backup/.test(f)) d.uploads++;
      store[f] = q.postData();
      return reply(rt, {});
    }
    return reply(rt, {}, /\/ai\//.test(u.pathname) ? 503 : 200);
  });
  await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1")); // (somebody who knows the app)
  const p = (d.p = await ctx.newPage());
  p.on("pageerror", (e) => d.errs.push(String(e)));
  p.on("load", () => d.loads++);
  d.ready = async () => {
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#tabs .tab-btn"));
    await wait(700);
    await p.evaluate(() => {
      if (!window.asked) {
        window.asked = [];
        const show = AppDialog.show;
        AppDialog.show = (o) => (window.asked.push(o.title), show(o));
      }
    });
  };
  await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  await d.ready();
  d.login = async (email) => {
    const n = d.loads;
    await p.evaluate(() => App.navigate("settings"));
    await p.waitForSelector("#acc-email");
    await p.fill("#acc-email", email);
    await p.click("#btn-acc-send");
    await p.fill("#acc-code", "123456");
    await p.click("#btn-acc-verify");
    await wait(2500);
    if (d.loads !== n) await d.ready();
  };
  d.sync = () => p.evaluate(() => window.api.accountSyncNow());
  d.add = (name, words) => p.evaluate(({ name, words }) => window.api.addWords({ sessionName: name, text: words.join("\n") }), { name, words });
  d.words = () => p.evaluate(async () => (await window.api.allWords()).map((w) => w.word).sort().join(" "));
  // The learner's own text about the first session.
  const first = `(await window.api.listSessions()).find((x) => x.name === "First words").id`;
  d.notes = () => p.evaluate(`(async () => await window.api.getSheetNotes(${first}))()`);
  d.setNotes = (x) => p.evaluate(`(async () => await window.api.setSheetNotes({ sessionId: ${first}, notes: ${JSON.stringify(x)} }))()`);
  d.asks = () => p.evaluate(() => window.asked.join("|"));
  return d;
}

(async () => {
  const br = await chromium.launch();
  const pc = await device(br, "PC");
  // Words from before the first login come along.
  await pc.add("First words", ["alleviate", "prudent"]);
  await pc.login("ann@example.com");
  ok(!!store["ann/meta.json"], "a new account gets the words of the first device");
  const phone = await device(br, "phone");
  await phone.login("ann@example.com");
  ok((await phone.words()) === "alleviate prudent", "the phone has them after logging in: " + (await phone.words()));

  // Both change something at the same time, the phone without a connection.
  const loads = [pc.loads, phone.loads];
  phone.down = true;
  await phone.add("On the way", ["verdict", "dwell"]);
  await pc.add("At the desk", ["stubborn", "verdict"]);
  await wait(6500); // uploads by itself
  ok(JSON.parse(store["ann/meta.json"]).words === 4, "the PC saves by itself: " + store["ann/meta.json"]);
  phone.down = false;
  await phone.p.evaluate(() => App.navigate("words"));
  await wait(400);
  await phone.p.evaluate(() => window.dispatchEvent(new Event("online")));
  await wait(3500);
  const all = "alleviate dwell prudent stubborn verdict";
  ok((await phone.words()) === all, "the phone has the words of both: " + (await phone.words()));
  ok(/stubborn/.test(await phone.p.textContent("#view-root")), "and shows them on the open page");
  await wait(1200);
  await pc.p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await wait(2500);
  ok((await pc.words()) === all, "the PC too, when it is looked at again: " + (await pc.words()));
  ok((await pc.asks()) === "" && (await phone.asks()) === "", `nobody was asked anything ${await pc.asks()}${await phone.asks()}`);
  ok(pc.loads === loads[0] && phone.loads === loads[1], "and nothing started again");

  // In step: no more uploads back and forth.
  const n = pc.uploads + phone.uploads;
  for (let i = 0; i < 3; i++) await Promise.all([pc.sync(), phone.sync()]);
  await wait(5000);
  ok(pc.uploads + phone.uploads === n, `then it is quiet (${pc.uploads + phone.uploads - n} more uploads)`);
  // Both save in the same moment, again and again, with a slow server: whose file
  // comes last is luck, but nothing is lost, also not a changed text.
  slow = 250;
  let added = "alleviate dwell prudent stubborn verdict".split(" ");
  const A = ["reluctant", "obsolete", "tedious", "vivid", "hinder"];
  const B = ["sufficient", "candid", "endorse", "futile", "lenient"];
  let same = 0;
  for (let i = 0; i < A.length; i++) {
    added = [...added, A[i], B[i]].sort();
    await Promise.all([
      pc.add("Same moment A" + i, [A[i]]),
      phone.add("Same moment B" + i, [B[i]]),
      phone.setNotes("note " + i),
    ]);
    await Promise.all([pc.sync(), phone.sync()]);
    for (let k = 0; k < 3; k++) for (const x of [phone, pc]) await x.sync();
    const now = [await pc.words(), await phone.words()];
    const notes = [await pc.notes(), await phone.notes()];
    const good = now.every((x) => x === added.join(" ")) && notes.every((x) => (x && x.notes != null ? x.notes : x) === "note " + i);
    if (good) same++;
    else console.log("  round", i, now, notes);
  }
  slow = 0;
  ok(same === A.length, `uploads in the same moment lose nothing (${same} of ${A.length} rounds)`);
  const text = JSON.parse(store["ann/backup.json"]);
  const quietAt = pc.uploads + phone.uploads;
  await wait(5000);
  for (const x of [pc, phone, pc]) await x.sync();
  ok(pc.uploads + phone.uploads === quietAt && text.past.length > 1, `and then it is quiet again (${pc.uploads + phone.uploads - quietAt} more uploads)`);

  // A page that is being used is not drawn again.
  await phone.p.evaluate(() => App.navigate("inbox"));
  await phone.p.waitForSelector("#view-root input, #view-root textarea");
  const box = phone.p.locator("#view-root input:visible, #view-root textarea:visible").first();
  await box.fill("half a wor");
  await pc.add("More", ["deprive"]);
  await pc.sync();
  await phone.sync();
  await wait(500);
  ok((await box.inputValue()) === "half a wor" && /deprive/.test(await phone.words()), "what somebody is typing stays, the new word is there");

  // The learner restarts without a connection, learns, and comes back.
  pc.down = true;
  await pc.add("Offline", ["cumbersome"]);
  await wait(1500);
  await pc.p.reload();
  await pc.ready();
  ok(/cumbersome/.test(await pc.words()), "kept over a restart without a connection");
  pc.down = false;
  await pc.sync();
  await phone.sync();
  ok(/cumbersome/.test(await phone.words()), "and it arrives later");

  // Another person logs in on this device.
  await phone.add("Not yet saved", ["adhere"]);
  phone.down = true;
  await phone.p.evaluate(() => window.api.accountSignOut());
  phone.down = false;
  await phone.login("ben@example.com");
  await wait(1500);
  await phone.ready();
  ok((await phone.words()) === "", "another account doesn't see the first one's words: " + (await phone.words()));
  await phone.add("Ben", ["thorough"]);
  await phone.sync();
  ok(JSON.parse(store["ben/meta.json"]).words === 1 && !/adhere/.test(await pc.words()), "and has its own");
  await phone.p.evaluate(() => window.api.accountSignOut());
  await phone.login("ann@example.com");
  await wait(1500);
  await phone.ready();
  await phone.sync();
  await pc.sync();
  ok(/adhere/.test(await phone.words()) && !/thorough/.test(await phone.words()) && /adhere/.test(await pc.words()), "back again: also what was not saved yet: " + (await phone.words()));
  ok((await pc.asks()) === "" && (await phone.asks()) === "", "still no questions");
  ok(!pc.errs.length && !phone.errs.length, "no page errors " + [...pc.errs, ...phone.errs].join("|").slice(0, 300));
  await br.close();
  srv.close();
  console.log(bad ? `${bad} FAILED` : "The account keeps every device up to date by itself.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 900));
  process.exit(1);
});
