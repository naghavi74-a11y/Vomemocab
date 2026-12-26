// May a person use an API key of his own? The owner decides in his panel, and the
// app follows. Run before every publish:
//   node test/ownkey.cjs dist
// With invented servers: the account server and one AI company.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");

const dist = path.resolve(process.argv[2] || "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http
  .createServer((q, r) => {
    const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
    fs.readFile(f, (e, b) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(b))));
  })
  .listen(0, "127.0.0.1");

let bad = 0;
const ok = (c, m) => {
  if (!c) bad++;
  console.log(c ? "PASS" : "FAIL", m);
};
const HEAD = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-type": "application/json" };
const answer = { id: "x", object: "chat.completion", model: "m", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "OK" } }] };

(async () => {
  const br = await chromium.launch();
  const { defaultBrowserType, ...phone } = devices["iPhone 13"];
  for (const [size, opt] of [["PC", { viewport: { width: 1180, height: 860 } }], ["phone", phone]]) {
    const say = (c, m) => ok(c, `${size}: ${m}`);
    const ctx = await br.newContext({ ...opt, serviceWorkers: "block" });
    let may = true; // what the owner's panel says
    let paused = false;
    let own = 0; // requests to the person's own company
    const reply = (rt, b, status = 200) => rt.fulfill({ status, headers: HEAD, body: JSON.stringify(b) });
    await ctx.route("https://api.openai.com/**", (rt) => {
      if (rt.request().method() !== "OPTIONS") own++;
      return reply(rt, /models$/.test(rt.request().url()) ? { object: "list", data: [{ id: "gpt-test", object: "model" }] } : answer);
    });
    await ctx.route("https://*.supabase.co/**", (rt) => {
      const u = new URL(rt.request().url());
      if (rt.request().method() === "OPTIONS") return reply(rt, {});
      if (u.pathname.startsWith("/auth/")) return reply(rt, { access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "u1", email: "friend@example.com" } });
      const me = { owner: false, paused, pages: { aisetup: false, log: false, ownkey: may && !paused }, setup: 0 };
      if (/\/ai\/config/.test(u.pathname) && paused) return reply(rt, { error: { type: "vomemocab", message: "The AI is switched off for your account." }, me }, 403);
      if (/\/ai\/config/.test(u.pathname)) return reply(rt, { ok: true, kind: "openai", model: "shared-model", jsonMode: "object", me, plan: { id: "free", name: "Free", off: {}, limits: { requests: 25, tokens: 80000 }, used: { requests: 0, tokens: 0 } } });
      if (/chat\/completions/.test(u.pathname)) return reply(rt, answer);
      return reply(rt, {}, u.pathname.startsWith("/storage/") && rt.request().method() === "GET" ? 404 : 200);
    });
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
    await p.waitForFunction(() => typeof App !== "undefined" && document.querySelector("#tabs .tab-btn"));
    await p.waitForTimeout(600);
    await p.evaluate(() => Tutorial.isOpen() && Tutorial.close());
    const cfg = () => p.evaluate(() => window.api.aiConfig());
    const ask = async () => {
      await p.evaluate(() => window.api.accountPlan());
      await p.waitForTimeout(500);
    };
    const login = async () => {
      await p.fill("#acc-email", "friend@example.com");
      await p.click("#btn-acc-send");
      await p.fill("#acc-code", "123456");
      await p.click("#btn-acc-verify");
      await p.waitForSelector("#btn-acc-out");
      await p.waitForTimeout(400);
    };
    const useOwn = async () => {
      await p.selectOption("#provider-select", "openai");
      if (!(await p.evaluate(() => window.api.providersWithKeys())).includes("openai")) await p.fill("#key-input", "test-key");
      await p.click("#btn-load-models");
      await p.waitForSelector("#model-select");
      await p.click("#btn-use-model");
      await p.waitForFunction(() => window.api.aiConfig().then((c) => c.providerId === "openai"));
      await p.waitForTimeout(400);
    };

    await p.evaluate(() => App.navigate("settings"));
    await p.waitForSelector("#provider-select");
    await useOwn();
    await login();
    say((await cfg()).providerId === "openai" && (await p.locator("#key-input").count()) === 1, "a person who may, uses his own key");

    may = false;
    await ask();
    say((await cfg()).providerId === "vomemocab", "after the owner's no, the AI of the account answers");
    say(!(await p.locator("#provider-select, #key-input").count()), "the open Settings page has no place for a key any more");
    say((await p.textContent("#view-root")).includes("Own API keys are switched off for your account."), "and says why");
    say(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page fits the screen");
    const before = own;
    const r = await p.evaluate(async () => [await window.api.saveProviderKey({ providerId: "openai", apiKey: "x" }), await window.api.listModels({ providerId: "openai" }), await window.api.selectModel({ providerId: "openai", modelId: "gpt-test" })]);
    say(r.every((x) => x.ok === false && /switched off/.test(x.error)) && own === before, "a key cannot be saved or used another way");
    await p.evaluate(() => Tutorial.close && Tutorial.isOpen() && Tutorial.close());

    await p.evaluate(() => window.api.accountSignOut());
    await p.evaluate(() => App.navigate("today"));
    await p.evaluate(() => App.navigate("settings"));
    await p.waitForSelector("#acc-email");
    say(!(await p.locator("#key-input").count()), "logging out does not bring it back");

    may = true;
    await login();
    await ask();
    say((await p.locator("#provider-select").count()) === 1, "after the owner's yes, the choice is back");
    await useOwn();
    say((await cfg()).providerId === "openai", "and the saved key works again");
    paused = true;
    await ask();
    say((await cfg()).providerId === "vomemocab" && !(await p.locator("#key-input").count()), "AI switched off means no own key either");
    say(!errs.length, `no page errors ${errs.join(" | ").slice(0, 300)}`);
    await ctx.close();
  }
  await br.close();
  srv.close();
  console.log(bad ? `${bad} FAILED` : "Own API keys follow the owner's choice.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", e.message.slice(0, 700));
  process.exit(1);
});
