// Logging in (run before every publish):  node test/login.cjs dist [webkit]
// An invented server that keeps the rules of the real one: a code by email the
// first time, then a password; a new password logs out the other devices;
// logging out here leaves them alone.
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

// ---- the server ----
const EMAIL = "ann@example.com";
const user = { password: "secret-nobody-knows", meta: {} };
const sessions = new Map(); // refresh token -> true
const asked = []; // what the server was asked, without passwords
let codes = 0;
let down = false; // the server has trouble
let count = 0;
const session = () => {
  const id = `s${++count}`;
  sessions.set(id, true);
  return { access_token: `a-${id}`, refresh_token: id, expires_in: 3600, user: { id: "u1", email: EMAIL, user_metadata: user.meta } };
};
const no = (status, error_code, msg) => [status, { code: status, error_code, msg }];
function answer(method, u, body, token) {
  const p = u.pathname.replace("/auth/v1/", "") + u.search;
  asked.push(`${method} ${p}`);
  const mine = String(token || "").replace("Bearer a-", "");
  if (down) return no(503, "", "unavailable");
  if (p === "otp") return codes++, [200, {}];
  if (p === "verify") return body.token === "123456" ? [200, session()] : no(403, "otp_expired", "Token has expired or is invalid");
  if (p === "token?grant_type=password") return body.email === EMAIL && body.password === user.password ? [200, session()] : no(400, "invalid_credentials", "Invalid login credentials");
  if (p === "token?grant_type=refresh_token") return sessions.has(body.refresh_token) ? [200, session()] : no(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
  if (p === "user" && method === "PUT") {
    if (!sessions.has(mine)) return no(403, "session_not_found", "Session from session_id claim in JWT does not exist");
    if (body.password && body.password === user.password) return no(422, "same_password", "New password should be different from the old password.");
    if (body.password) {
      user.password = body.password;
      for (const s of [...sessions.keys()]) if (s !== mine) sessions.delete(s);
    }
    Object.assign(user.meta, body.data);
    return [200, { id: "u1", email: EMAIL, user_metadata: user.meta }];
  }
  if (p.startsWith("logout")) return /scope=local/.test(p) ? sessions.delete(mine) : sessions.clear(), [204, {}];
  return no(404, "", "?");
}

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(x))));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const br = await playwright[engine].launch();
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const open = async (what) => {
    const dev = { ...playwright.devices["iPhone 13"], serviceWorkers: "block" };
    delete dev.defaultBrowserType;
    const ctx = await br.newContext(dev);
    await ctx.route("https://*.supabase.co/**", (rt) => {
      const q = rt.request();
      const u = new URL(q.url());
      if (q.method() === "OPTIONS") return rt.fulfill({ status: 204, headers: cors });
      if (!u.pathname.startsWith("/auth/")) return rt.fulfill({ status: /\/ai\//.test(u.pathname) || q.method() === "GET" ? 404 : 200, headers: cors, contentType: "application/json", body: "{}" });
      const [status, body] = answer(q.method(), u, JSON.parse(q.postData() || "{}"), q.headers().authorization);
      return rt.fulfill({ status, headers: cors, contentType: "application/json", body: status === 204 ? "" : JSON.stringify(body) });
    });
    await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1"));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => say(false, `no error on the ${what}`, String(e)));
    await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector(".m-tabs [data-tab]") && document.querySelector("#view-root > *"));
    await wait(700);
    await p.evaluate(() => App.navigate("settings"));
    await p.waitForSelector("#acc-email");
    return p;
  };
  const status = (p) => p.evaluate(() => window.api.accountStatus());
  const msg = async (p) => (await wait(350), p.evaluate(() => (document.querySelector("#acc-msg") || {}).innerText || ""));

  // ---- the first time ----
  const phone = await open("phone");
  say(await phone.isVisible("#acc-password"), "the login asks for email and password");
  await phone.fill("#acc-email", EMAIL);
  await phone.press("#acc-email", "Enter");
  say(/Enter your password/.test(await msg(phone)) && !codes && (await phone.evaluate(() => document.activeElement.id)) === "acc-password", "without a password it asks for one, and sends no email");
  await phone.fill("#acc-password", "something");
  await phone.press("#acc-password", "Enter");
  say(/wrong.*get a code by email/i.test(await msg(phone)), "someone without a password is told to get a code", await msg(phone));
  await phone.tap("#btn-acc-send");
  await phone.fill("#acc-code", "123456");
  await phone.tap("#btn-acc-verify");
  await phone.waitForSelector("#acc-new");
  say(codes === 1, "the first login is with a code, then a password is chosen");
  await phone.fill("#acc-new", "short");
  await phone.tap("#btn-acc-pw-save");
  say(/at least 8/.test(await msg(phone)) && user.password === "secret-nobody-knows", "a short one is refused");
  await phone.tap("[data-show]");
  say((await phone.getAttribute("#acc-new", "type")) === "text", "it can be shown");
  await phone.fill("#acc-new", "blue-river-7");
  await phone.tap("#btn-acc-pw-save");
  say(/is saved/.test(await msg(phone)) && user.password === "blue-river-7" && (await phone.isVisible("#btn-acc-out")), "a good one is saved", await msg(phone));
  const s = await status(phone);
  say(s.hasPassword && !s.askPassword, "and it is not asked for again");

  // ---- from then on ----
  const pc = await open("second device");
  await pc.fill("#acc-email", ` ${EMAIL.toUpperCase()} `);
  await pc.fill("#acc-password", "blue-river-7");
  await pc.press("#acc-password", "Enter");
  await pc.waitForSelector("#btn-acc-out");
  say(codes === 1 && !(await pc.locator("#acc-new").count()), "the next device logs in with the password, no email is sent");
  const kept = await pc.evaluate(async () => {
    const all = [JSON.stringify(localStorage), JSON.stringify(await window.api.logAll?.())];
    for (const d of await (indexedDB.databases ? indexedDB.databases() : [])) {
      const db = await new Promise((r) => (indexedDB.open(d.name).onsuccess = (e) => r(e.target.result)));
      for (const n of db.objectStoreNames) all.push(await new Promise((r) => (db.transaction(n).objectStore(n).getAll().onsuccess = (e) => r(e.target.result.map((v) => (typeof v === "string" ? v : v instanceof Uint8Array ? new TextDecoder("latin1").decode(v) : JSON.stringify(v))).join()))));
    }
    return all.join();
  });
  say(/ann@example/.test(kept) && !/blue-river/.test(kept), "the password is not kept on the device and not in the log");

  // ---- logging out here leaves the other device alone ----
  await pc.tap("#btn-acc-out");
  await pc.tap(".app-dialog-wrap .primary, .app-dialog .primary");
  await pc.waitForSelector("#acc-password");
  say(sessions.size === 1 && (await pc.inputValue("#acc-email")) === EMAIL, "logging out ends only this device's login", `${sessions.size}`);
  await pc.fill("#acc-password", "blue-river-7");
  await pc.tap("#btn-acc-login");
  await pc.waitForSelector("#btn-acc-out");

  // Several parts of the app need the login at the same moment: it is made fresh once.
  const n0 = asked.filter((x) => /refresh_token/.test(x)).length;
  await pc.evaluate(async () => {
    const real = Date.now;
    Date.now = () => real() + 2 * 3600000;
    try {
      await Promise.all([1, 2, 3].map(() => window.api.accountSetPassword("blue-river-7").catch(() => {})).concat(window.api.accountSyncNow()));
    } finally {
      Date.now = real;
    }
  });
  const n1 = asked.filter((x) => /refresh_token/.test(x)).length - n0;
  say(n1 === 1, "the login is made fresh once, not once for every part of the app", n1);

  // ---- forgotten: a code, then a new one; the other device asks for it ----
  await phone.tap("#btn-acc-out");
  await phone.tap(".app-dialog-wrap .primary, .app-dialog .primary");
  await phone.waitForSelector("#btn-acc-send");
  await phone.tap("#btn-acc-send");
  await phone.fill("#acc-code", "123456");
  await phone.tap("#btn-acc-verify");
  await phone.waitForSelector("#acc-new");
  await phone.tap("#btn-acc-pw-later");
  say((await phone.isVisible("#btn-acc-pw")) && user.password === "blue-river-7", "after a code the old password can stay");
  await phone.tap("#btn-acc-pw");
  await phone.fill("#acc-new", "green-hill-8");
  await phone.tap("#btn-acc-pw-save");
  say(/is saved/.test(await msg(phone)) && user.password === "green-hill-8", "or be changed");
  // The other device's hour is over: first the server has trouble, then it says no.
  const late = () => pc.evaluate(async () => {
    const real = Date.now;
    Date.now = () => real() + 5 * 3600000;
    try {
      await window.api.accountSyncNow();
    } finally {
      Date.now = real;
    }
  });
  await pc.evaluate(() => App.navigate("today"));
  down = true;
  await late();
  say((await status(pc)).signedIn, "a server with trouble logs nobody out");
  down = false;
  await late();
  await wait(400);
  say(!(await status(pc)).signedIn && (await pc.isVisible(".mo-toast")), "the other device says that it was logged out");
  await pc.tap(".mo-toast-btn");
  await pc.waitForSelector("#acc-password");
  say(/logged out on this device/.test(await msg(pc)), "and leads to the login", await msg(pc));
  await pc.fill("#acc-password", "green-hill-8");
  await pc.tap("#btn-acc-login");
  await pc.waitForSelector("#btn-acc-out");
  say(!(await status(pc)).ended, "the new password logs it in again");
  say(!asked.some((x) => /logout$/.test(x)), "no request logs out all devices");
  await br.close();
  srv.close();
  console.log(bad ? `${bad} problems` : "Logging in works.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 900));
  process.exit(1);
});
