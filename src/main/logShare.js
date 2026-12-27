// v36: while someone is logged in, the app's activity log also goes to the
// owner's panel, so that he can see what went wrong and help.
//   - in small batches: once a minute, a few seconds after a failure, and when
//     the app closes or goes to the background;
//   - without keys, login tokens, the name of the Windows user, or text that was
//     selected in other apps;
//   - nothing is sent while logged out, and what happened with the words then
//     is not sent later either.
const { app } = require("electron");
const cfg = require("./cloudConfig");
const account = require("./account");
const logger = require("./logger");
const version = require("./version");

const BATCH = 200;
const RUN = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ALWAYS = new Set(["account", "app", "connection", "sync"]); // sent even if logged before the login
let queue = [];
let timer = null;
let soon = null;
let sending = null;

function clean(s) {
  if (!s) return s;
  return String(s)
    .replace(/\beyJ[\w-]{10,}(\.[\w-]+)*/g, "[login]")
    .replace(/\b(sk|gsk|xai|pplx|nvapi|hf|key|AIza|AQ)[-_.]?[A-Za-z0-9*][-\w*.]{10,}/g, "[key]")
    .replace(/(bearer\s+)[\w.-]{12,}/gi, "$1[login]")
    .replace(/([A-Z]:\\+Users\\+)[^\\"'\n]+/gi, "$1…")
    .replace(/(\/(?:Users|home)\/)[^/"'\n]+/g, "$1…");
}

function add(e) {
  if (e.source === "audio" && e.level === "info") return; // one line per spoken word: no help
  if (!account.isSignedIn() && !ALWAYS.has(e.source)) return;
  let message = clean(e.message);
  if (e.source === "capture") message = message.replace(/"[^"]*…"/g, "“…”"); // sentences and other selected text
  queue.push({ id: e.id, ts: e.ts, level: e.level, source: e.source, message, detail: e.detail ? clean(e.detail).slice(0, 2000) : null });
  if (queue.length > 600) queue.shift();
  if (e.level === "error") {
    clearTimeout(soon);
    soon = setTimeout(send, 4000);
  }
}

function platform() {
  if (process.platform === "win32") return "Windows";
  if (process.platform !== "web") return process.platform;
  const ua = navigator.userAgent;
  const where = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /VomemocabAndroid/.test(ua) ? "Android app" : /Android/.test(ua) ? "Android" : "Browser";
  return where;
}

async function send({ closing } = {}) {
  if (sending || !account.isSignedIn()) return sending;
  clearTimeout(soon);
  const lines = queue.slice(0, BATCH);
  if (!lines.length) return;
  sending = (async () => {
    try {
      const token = await account.accessToken();
      const body = JSON.stringify({ device: account.state().deviceId, platform: platform(), version, run: RUN, lines });
      const r = await fetch(`${cfg.url}/functions/v1/ai/log`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey, "content-type": "application/json" },
        body,
        // A page that is being closed may still send a small body.
        keepalive: !!closing && process.platform === "web" && body.length < 60000,
      });
      // (a line the server cannot read is not offered again and again)
      if (r.ok || r.status === 400 || r.status === 413) queue = queue.filter((l) => !lines.includes(l));
    } catch (e) {
      /* offline: the next round sends them */
    }
  })();
  await sending;
  sending = null;
  if (queue.length >= BATCH && !closing) soon = setTimeout(send, 2000);
}

function start() {
  if (!account.available() || timer) return;
  logger.all().forEach(add);
  logger.setShare(add);
  timer = setInterval(send, 60 * 1000);
  setTimeout(send, 8000);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && send({ closing: true }));
}

/** Before closing or logging out: at most this long. */
async function flush(ms = 2000) {
  await Promise.race([send({ closing: true }), new Promise((r) => setTimeout(r, ms))]);
}
/** After logging out: the rest belongs to nobody. */
function forget() {
  queue = [];
}

module.exports = { start, send, flush, forget, clean, platform };
