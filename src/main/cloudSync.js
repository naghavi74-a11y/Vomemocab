// v32: keeps the user's learning data in their Vomemocab account, so every
// device they log in on has the same words, sessions, exams and progress.
// v43: by itself, without questions and without a restart.
//
// The whole learning data (the same thing as a backup file) is one private file
// in the user's own folder on the server, with a small "meta" file that counts
// versions (rev). A device is in step when it has seen that version (rev and
// hash). Whenever it is not, the account's copy is merged into the data here
// (merge.js); what the account does not have yet is uploaded.
//
// When: at the start, when the app comes to the front or gets a connection,
// once a minute while it is on the screen, and a few seconds after a change.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const cfg = require("./cloudConfig");
const account = require("./account");
const backup = require("./backup");
const db = require("./db");
const logger = require("./logger");

let restart = null;
let onStatus = null;
let onData = null; // ({ replaced }) => … after something new came in
let visible = () => true;
let pushTimer = null;
let checkTimer = null;
let busy = false;
let applying = false; // our own writes while the account's copy is taken in
let writes = 0;
let rounds = 0; // uploads that no change of the user's caused
let running = Promise.resolve();

// ---- hashing (to skip uploads that change nothing) ----
function hashOf(files) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const name of Object.keys(files).sort()) {
    const s = name + ":" + files[name];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    }
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
}

// ---- the user's two files on the server ----
async function storage(method, name, body) {
  const token = await account.accessToken();
  const uid = account.userId();
  const url =
    method === "GET"
      ? `${cfg.url}/storage/v1/object/authenticated/userdata/${uid}/${name}?t=${Date.now()}`
      : `${cfg.url}/storage/v1/object/userdata/${uid}/${name}`;
  let r;
  try {
    r = await fetch(url, {
      method,
      headers: Object.assign(
        { Authorization: `Bearer ${token}`, apikey: cfg.anonKey },
        method === "GET" ? {} : { "content-type": "application/json", "x-upsert": "true", "cache-control": "no-cache" }
      ),
      body,
    });
  } catch (e) {
    const err = new Error("No internet connection.");
    err.offline = true;
    throw err;
  }
  if (method === "GET" && (r.status === 404 || r.status === 400)) {
    const t = await r.text();
    if (r.status === 404 || /not.?found/i.test(t)) return null;
    throw new Error(`The account could not be read (HTTP ${r.status}).`);
  }
  if (!r.ok) throw new Error(`The account could not be ${method === "GET" ? "read" : "saved"} (HTTP ${r.status}).`);
  return method === "GET" ? r.text() : true;
}
async function getMeta() {
  const t = await storage("GET", "meta.json");
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch (e) {
    return null;
  }
}

function status(extra) {
  const s = Object.assign(account.status(), { syncing: busy }, extra || {});
  if (onStatus) onStatus(s);
  return s;
}

const localWordCount = () => {
  try {
    return db.getAllWords().length + db.getPendingWords().length;
  } catch (e) {
    return 0;
  }
};
const localHasWords = () => localWordCount() > 0;

// ---- the copy that this device and the account had last (merge.js needs it) ----
// { user, files, hash, past, prev }. "past": the versions it was made from, newest
// first. "prev": the copy before it, for the case that another device saved in the
// same moment, on top of that older one.
const PAST = 40;
const BASE = () => path.join(app.getPath("userData"), "sync-base.json");
function readBase() {
  try {
    const b = JSON.parse(fs.readFileSync(BASE(), "utf8"));
    if (!b || b.user !== account.userId() || !b.files) return null;
    if (!b.hash) b.hash = hashOf(b.files);
    return b;
  } catch (e) {
    return null;
  }
}
function saveBase(files, past, name) {
  try {
    const old = readBase();
    const hash = name || hashOf(files);
    const prev = !old ? null : old.hash === hash ? old.prev : { files: old.files, hash: old.hash, past: old.past };
    fs.writeFileSync(BASE(), JSON.stringify({ user: account.userId(), files, hash, past: past || [], prev: prev || null }));
  } catch (e) {
    logger.warn("sync", `The common copy could not be kept: ${e.message}`);
  }
}
/** The copy that both have in common with this one of the account, or null. */
function commonCopy(hash, past) {
  const b = readBase();
  if (!b || !past) return b; // (saved by an older version of the app)
  return [b, b.prev].find((x) => x && (x.hash === hash || past.includes(x.hash))) || null;
}
const inStep = (meta) => {
  const s = account.state();
  return meta.rev === (s.lastRev || 0) && meta.hash === s.lastHash;
};

// ---- upload ----
/** Returns true when the account now has exactly this device's data. */
async function send(meta) {
  const at = writes;
  const { created, ...snap } = backup.collect();
  const h = hashOf(snap.files);
  const kept = { dirty: false, lastHash: h };
  if (meta && h === meta.hash) {
    account.update({ ...kept, lastRev: meta.rev });
    return true;
  }
  const s = account.state();
  const rev = (meta ? meta.rev : 0) + 1;
  const base = readBase();
  const past = base ? [base.hash, ...(base.past || [])].slice(0, PAST) : [];
  await storage("POST", "backup.json", JSON.stringify({ ...snap, created, past }));
  // Another device saved in the meantime: its part comes in first.
  const now = await getMeta();
  if ((now && now.hash) !== (meta && meta.hash)) return false;
  await storage("POST", "meta.json", JSON.stringify({ rev, hash: h, words: localWordCount(), device: s.deviceId, updatedAt: new Date().toISOString() }));
  const after = await getMeta();
  if (after && after.hash !== h) return false;
  account.update({ ...kept, lastRev: rev, dirty: writes !== at });
  saveBase(snap.files, past);
  logger.ok("sync", `Saved to your account (version ${rev}).`);
  return true;
}

// ---- download ----
/**
 * The account's copy. "whole": it belongs to its meta file. If not, two devices
 * saved in the same moment: the copy itself is good, but the account needs a new
 * one with the data of both.
 */
async function fetchCopy(meta) {
  for (let i = 0; ; i++) {
    const text = await storage("GET", "backup.json");
    if (!text) throw new Error("The account's copy is missing.");
    const theirs = backup.inspect(text);
    if (!theirs.ok) throw new Error(theirs.error || "The account's copy could not be loaded.");
    const files = theirs.backup.files;
    const copy = { text, backup: theirs.backup, files, hash: hashOf(files), past: Array.isArray(theirs.backup.past) ? theirs.backup.past : null, meta };
    copy.whole = !meta.hash || copy.hash === meta.hash;
    if (copy.whole || i === 1) return copy;
    // Perhaps the other device is just between its two files.
    await new Promise((r) => setTimeout(r, 1200));
    meta = (await getMeta()) || meta;
  }
}
/** Bring what another device saved into the data here. */
async function takeIn(seen) {
  const copy = await fetchCopy(seen);
  const meta = copy.meta;
  const st = account.state();
  keepCopy(st.dirty);
  const base = commonCopy(copy.hash, copy.past);
  let r;
  applying = true;
  try {
    r = backup.mergeIn(copy.backup, base && base.files, { since: base || !copy.past ? st.lastSync || "" : "" });
  } finally {
    applying = false;
  }
  // What could not be brought together keeps its old common copy and is tried
  // again; nothing is uploaded before that.
  const common = { ...copy.files };
  for (const name of r.failed) {
    if (base && base.files[name]) common[name] = base.files[name];
    else delete common[name];
  }
  saveBase(common, copy.past || [], copy.hash);
  if (!r.failed.length) account.update({ lastRev: meta.rev, lastHash: meta.hash || null, dirty: r.ahead || !copy.whole });
  if (r.ahead || !copy.whole) rounds++;
  if (r.changed) {
    logger.ok("sync", `Your data from another device came in (version ${meta.rev}).`);
    if (onData) onData({ replaced: r.replaced });
  }
  if (r.failed.length) throw r.error;
  return meta;
}

// On the PC, the last state before a merge stays as a normal backup file.
function keepCopy(changed) {
  if (process.platform === "web" || !changed || !localHasWords()) return;
  try {
    fs.writeFileSync(path.join(app.getPath("userData"), "before-sync-backup.json"), backup.make());
  } catch (e) {
    logger.warn("sync", `The copy before syncing could not be kept: ${e.message}`);
  }
}

/** A device without data (or with another account's) gets the account's copy as it is. */
async function replaceAll(seen) {
  const copy = await fetchCopy(seen);
  const meta = copy.meta;
  const r = backup.restore(copy.text);
  if (!r.ok) throw new Error(r.error || "The account's copy could not be loaded.");
  saveBase(copy.files, copy.past || []);
  account.update({ lastRev: meta.rev, lastHash: meta.hash || null, dirty: !copy.whole, lastSync: new Date().toISOString(), syncError: null, otherAccountData: false, otherUser: null });
  logger.ok("sync", `Loaded your account's learning data (version ${meta.rev}); restarting.`);
  startAgain();
}
function startAgain() {
  if (restart) setTimeout(restart, 300);
}

// Another account was used on this device before. Each account sees only its own
// words. What the other one had not saved yet waits here for its next login.
const LEFT = (user) => path.join(app.getPath("userData"), `unsaved-${String(user).replace(/[^\w-]/g, "")}.json`);
async function changeAccount(meta) {
  const st = account.state();
  if (st.otherUser && st.otherDirty && localHasWords()) fs.writeFileSync(LEFT(st.otherUser), backup.make());
  if (meta) return replaceAll(meta);
  backup.clear();
  account.update({ lastRev: 0, lastHash: null, dirty: false, otherAccountData: false, otherUser: null });
  logger.info("sync", "A new account starts without words; restarting.");
  startAgain();
}
function takeLeft() {
  const f = LEFT(account.userId());
  if (!fs.existsSync(f)) return;
  const left = backup.inspect(fs.readFileSync(f, "utf8"));
  applying = true;
  try {
    const r = left.ok ? backup.mergeIn(left.backup, null, {}) : { failed: [] };
    if (r.changed) {
      account.update({ dirty: true });
      if (onData) onData({ replaced: [] });
    }
    if (r.failed.length) throw r.error; // (kept for the next time)
  } finally {
    applying = false;
  }
  fs.unlinkSync(f);
}

// ---- one round: take in what is new, then upload what is new here ----
async function round() {
  if (!account.isSignedIn()) return { ok: false };
  busy = true;
  status();
  try {
    let meta = await getMeta();
    if (account.state().otherAccountData) {
      await changeAccount(meta);
      return { ok: true };
    }
    if (meta && !account.state().lastRev && !localHasWords()) {
      await replaceAll(meta);
      return { ok: true };
    }
    for (let i = 0; i < 4; i++) {
      if (meta && !inStep(meta)) meta = await takeIn(meta);
      takeLeft();
      const st = account.state();
      if (meta && !st.dirty && !fs.existsSync(BASE())) saveBase(backup.collect().files, [], meta.hash);
      if (meta && (!st.dirty || rounds > 4)) break;
      if (await send(meta)) break;
      meta = await getMeta();
    }
    account.update({ lastSync: account.state().dirty ? account.state().lastSync || null : new Date().toISOString(), syncError: null });
    return { ok: true };
  } catch (e) {
    account.update({ syncError: e.offline ? "Offline — changes are saved here and will go to your account later." : e.message });
    if (!e.offline) logger.warn("sync", `Syncing with your account failed: ${e.message}`);
    return { ok: false, error: e.message };
  } finally {
    busy = false;
    status();
  }
}

/** One round after the other, never two at once. */
let waitingRound = null;
function sync() {
  if (!waitingRound) {
    waitingRound = running.then(() => {
      waitingRound = null;
      return round();
    });
    running = waitingRound.catch(() => {});
  }
  return waitingRound;
}
async function check({ manual } = {}) {
  if (manual) rounds = 0;
  await sync();
  return status();
}

function markDirty() {
  if (applying || !account.isSignedIn()) return;
  writes++;
  rounds = 0;
  if (!account.state().dirty) account.update({ dirty: true });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(sync, 4000);
}

/** Called once the database is open. */
function start(opts) {
  restart = opts.restart;
  onStatus = opts.onStatus;
  onData = opts.onData;
  if (opts.visible) visible = opts.visible;
  db.watchWrites(markDirty);
  if (!account.available()) return;
  sync();
  let last = Date.now();
  const front = () => {
    if (!visible() || Date.now() - last < 5000) return;
    last = Date.now();
    sync();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => (document.visibilityState === "hidden" ? flush(3000) : front()));
    addEventListener("pageshow", front);
    addEventListener("online", () => sync());
  }
  app.on("browser-window-focus", front);
  clearInterval(checkTimer);
  checkTimer = setInterval(() => {
    // (hidden and nothing to upload: it is brought up to date when it is opened)
    if (visible() || (account.isSignedIn() && account.state().dirty)) sync();
  }, 60 * 1000);
}

/** Before the app closes: upload what is not uploaded yet (best effort). */
async function flush(timeoutMs = 4000) {
  if (!account.isSignedIn() || !account.state().dirty) return;
  clearTimeout(pushTimer);
  await Promise.race([sync(), new Promise((r) => setTimeout(r, timeoutMs))]);
}

module.exports = { start, check, flush, markDirty, hashOf };
