// Silence in the background, on a real Android (an emulator with adb):
//   node android/test/quiet.cjs web/dist <probe.apk>
// Android's own list says who is playing. The page is asked with plain DevTools
// messages: Playwright would keep it "visible" while the app is in the background.
const { execFileSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");
const [, , distArg, apk] = process.argv;
const dist = path.resolve(distArg);
const PKG = "app.vomemocab";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync("adb", a, { maxBuffer: 1 << 26 });
const sh = (cmd) => adb("shell", cmd).toString().trim();
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : JSON.stringify(more).slice(0, 500));
};
let loads = 0; // a page that starts asks for the newest version
const srv = http.createServer((q, r) => {
  if (/version\.json/.test(q.url)) loads++;
  const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(x))));
});

let ws = null;
let n = 0;
const waiting = new Map();
async function attach() {
  for (let i = 0; i < 25; i++, await wait(1500)) {
    try {
      const sock = /webview_devtools_remote_\d+/.exec(sh(`cat /proc/net/unix | grep webview_devtools_remote_$(pidof ${PKG}) || true`));
      if (!sock) continue;
      adb("forward", "tcp:9333", `localabstract:${sock[0]}`);
      const page = (await (await fetch("http://127.0.0.1:9333/json")).json()).find((x) => /8098/.test(x.url));
      if (!page) continue;
      ws = new WebSocket(page.webSocketDebuggerUrl.replace(/ws:\/\/[^/]+/, "ws://127.0.0.1:9333"));
      await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (waiting.has(d.id)) waiting.get(d.id)(d.result && d.result.result && d.result.result.value);
        waiting.delete(d.id);
      };
      for (let k = 0; k < 60; k++, await wait(500)) if (await ask(`typeof App !== "undefined" && !!document.querySelector("#view-root > *")`)) return;
    } catch (e) {
      /* not ready yet */
    }
  }
  throw new Error("the page cannot be reached");
}
const ask = (expression) =>
  Promise.race([
    new Promise((r) => {
      waiting.set(++n, r);
      ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    }),
    wait(5000),
  ]);

(async () => {
  await new Promise((r) => srv.listen(8098, "127.0.0.1", r));
  adb("reverse", "tcp:8098", "tcp:8098");
  adb("install", "-r", apk);
  sh(`pm clear ${PKG}`);
  const start = () => sh(`am start -W -n ${PKG}/.MainActivity`);
  const home = () => sh("input keyevent 3");
  const uid = /userId=(\d+)|uid=(\d+)/.exec(sh(`dumpsys package ${PKG} | grep -E 'userId=|uid=' | head -1`)).slice(1).find(Boolean);
  const plays = () => sh("dumpsys audio | grep AudioPlaybackConfiguration || true").split("\n").some((l) => l.includes(`u/pid:${uid}/`) && /state:started/.test(l));
  /** Is there a sound (or silence) within this time? */
  const within = async (ms, want) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (plays() === want) return true;
    return false;
  };
  const tune = () => ask(`Sfx.music("fanfare", { force: true })`);

  start();
  await attach();
  await ask(`(FirstStart.isOpen() && FirstStart.close(), Tutorial.isOpen() && Tutorial.close(), 1)`);
  await tune();
  say(await within(3000, true), "a tune is heard while the app is open");
  home();
  say(await within(3000, false), "leaving the app ends it");
  await ask(`(Sfx.play("done"), 1)`);
  await tune();
  say(!(await within(4000, true)), "nothing begins in the background");
  start();
  await wait(1500);
  await tune();
  say(await within(3000, true), "back in the app its sounds are there again");

  // Android takes the memory of an app in the background: the page is gone, and
  // the app loads it again at once.
  home();
  await wait(3000);
  await ask(`localStorage.setItem("vmSeen", "0")`); // (as if it was used long ago)
  await wait(1500);
  ws.close();
  loads = 0;
  sh("for x in $(ps -A -o PID,NAME | grep -i 'webview.*sandboxed' | awk '{print $1}'); do su 0 kill -9 $x; done");
  const noise = await within(15000, true);
  say(loads > 0, "(the page was taken away and loaded again in the background)", loads);
  say(!noise, "and no title tune is heard");
  start();
  say(!(await within(4000, true)), "coming back is silent too");
  srv.close();
  console.log(bad ? `${bad} problems` : "Silent in the background.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", String(e.stack || e).slice(0, 900));
  process.exit(1);
});
