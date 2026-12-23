// v32: keeps the user's learning data in their Vomemocab account, so every
// device they log in on has the same words, sessions, exams and progress.
//
// The whole learning data (the same thing as a backup file) is uploaded a few
// seconds after each change, as one private file in the user's own folder on
// the server, with a small "meta" file that counts versions (rev).
//
// At start, and from time to time:
//   - the account has a newer version and nothing here is unsaved → load it
//     (the app restarts with it);
//   - both changed → the user chooses which copy to keep;
//   - only this device changed → upload.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const cfg = require("./cloudConfig");
const account = require("./account");
const backup = require("./backup");
const db = require("./db");
const logger = require("./logger");

let ask = null; // ({title, message, detail, buttons}) => Promise<index>
let restart = null;
let onStatus = null;
let pushTimer = null;
let checkTimer = null;
let busy = false;
let askedFor = 0; // a newer account version already offered (not again until a newer one)
let postponed = false; // "Decide later": no more questions or uploads until the next start or "Save now"
let asking = false;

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

// ---- upload ----
async function push({ force } = {}) {
  if (!account.isSignedIn() || busy) return { ok: false };
  busy = true;
  status();
  try {
    const snap = backup.collect();
    const h = hashOf(snap.files);
    const s = account.state();
    if (!force && !s.dirty && h === s.lastHash) {
      account.update({ lastSync: new Date().toISOString(), syncError: null });
      return { ok: true, unchanged: true };
    }
    const meta = await getMeta();
    // Another device saved in between, or this device was emptied while the
    // account still has words: never overwrite the account without asking.
    if (!force && meta && (meta.rev !== (s.lastRev || 0) || (meta.words > 0 && !localHasWords()))) {
      busy = false;
      return resolveBoth(meta);
    }
    const rev = (meta ? meta.rev : 0) + 1;
    await storage("POST", "backup.json", JSON.stringify(snap));
    await storage("POST", "meta.json", JSON.stringify({ rev, hash: h, words: localWordCount(), device: s.deviceId, updatedAt: new Date().toISOString() }));
    account.update({ lastRev: rev, lastHash: h, dirty: false, lastSync: new Date().toISOString(), syncError: null, otherAccountData: false });
    logger.ok("sync", `Saved to your account (version ${rev}).`);
    return { ok: true, rev };
  } catch (e) {
    account.update({ syncError: e.offline ? "Offline — changes are saved here and will go to your account later." : e.message });
    if (!e.offline) logger.warn("sync", `Saving to your account failed: ${e.message}`);
    return { ok: false, error: e.message };
  } finally {
    busy = false;
    status();
  }
}

// ---- download ----
async function applyRemote(meta) {
  const text = await storage("GET", "backup.json");
  if (!text) throw new Error("The account's copy is missing.");
  const r = backup.restore(text);
  if (!r.ok) throw new Error(r.error || "The account's copy could not be loaded.");
  account.update({ lastRev: meta.rev, lastHash: meta.hash || null, dirty: false, lastSync: new Date().toISOString(), syncError: null, otherAccountData: false, justLoaded: true });
  logger.ok("sync", `Loaded your account's learning data (version ${meta.rev}); restarting.`);
  if (restart) setTimeout(restart, 300);
  return { ok: true, restarting: true };
}

// Both this device and the account changed: the user decides. Closing the
// question changes nothing.
async function resolveBoth(meta) {
  if (!ask || asking || postponed) return { ok: false, conflict: true };
  asking = true;
  let i;
  try {
    const when = meta.updatedAt ? new Date(meta.updatedAt).toLocaleString() : "";
    i = await ask({
      type: "question",
      title: "Which copy should be kept?",
      message: "Your account has learning data from another device, and this device has changes that aren't in your account.",
      detail: `The account's copy is from ${when}. The copy you don't keep is replaced.`,
      buttons: ["Use the account's copy", "Keep this device's copy", "Decide later"],
      defaultId: 2,
      cancelId: 2,
    });
  } finally {
    asking = false;
  }
  if (i === 1) return push({ force: true });
  if (i === 0) {
    // On the PC, the replaced copy is kept as a normal backup file.
    if (process.platform !== "web" && localHasWords()) {
      try {
        const f = path.join(app.getPath("userData"), "before-sync-backup.json");
        fs.writeFileSync(f, backup.make());
        logger.info("sync", `This device's copy was kept as a backup file: ${f}`);
      } catch (e) {
        logger.warn("sync", `The replaced copy could not be kept as a backup: ${e.message}`);
      }
    }
    return applyRemote(meta);
  }
  postponed = true;
  account.update({ syncError: "Not saved to your account yet: press Save now to choose which copy to keep." });
  return { ok: false, conflict: true };
}

// This device still has the words of the account that was logged in before.
async function resolveOtherAccount() {
  if (!ask || asking) return { ok: false };
  asking = true;
  let i;
  try {
    i = await ask({
      type: "question",
      title: "Whose words are these?",
      message: "This device has learning data that was used with another account.",
      detail: "Add it to this account only if it is yours.",
      buttons: ["Add it to this account", "Log out"],
      defaultId: 1,
      cancelId: 1,
    });
  } finally {
    asking = false;
  }
  if (i === 0) return push({ force: true });
  await account.signOut();
  return { ok: false };
}

/** Compare this device with the account and do what is needed. */
async function check({ atStart, manual } = {}) {
  if (!account.isSignedIn()) return status();
  if (manual) {
    postponed = false;
    askedFor = 0;
  }
  try {
    const s = account.state();
    if (s.justLoaded) {
      // Just restarted with the account's copy: this is the synced state now.
      account.update({ justLoaded: false, dirty: false, lastHash: hashOf(backup.collect().files) });
    }
    const meta = await getMeta();
    const st = account.state();
    if (!meta) {
      // A new account: this device's data becomes the account's.
      if (st.otherAccountData && localHasWords()) await resolveOtherAccount();
      else await push({ force: true });
    } else if (meta.rev > (st.lastRev || 0)) {
      if (!st.lastRev && !localHasWords()) await applyRemote(meta);
      else if (!st.dirty && !st.otherAccountData && st.lastRev) {
        if (atStart) await applyRemote(meta);
        else if (askedFor < meta.rev && ask) {
          askedFor = meta.rev;
          const i = await ask({
            type: "info",
            title: "New learning data",
            message: "Your words were changed on another device.",
            detail: "Load them now? The app restarts.",
            buttons: ["Load now", "Later"],
            defaultId: 0,
            cancelId: 1,
          });
          if (i === 0) await applyRemote(meta);
        }
      } else await resolveBoth(meta);
    } else if (st.dirty || manual) await push();
    else account.update({ lastSync: new Date().toISOString(), syncError: null });
  } catch (e) {
    account.update({ syncError: e.offline ? "Offline — changes are saved here and will go to your account later." : e.message });
  }
  return status();
}

function markDirty() {
  const s = account.state();
  if (!account.isSignedIn()) return;
  if (!s.dirty) account.update({ dirty: true });
  clearTimeout(pushTimer);
  if (postponed) return;
  pushTimer = setTimeout(() => push(), 4000);
}

/** Called once the database is open. */
function start(opts) {
  ask = opts.ask;
  restart = opts.restart;
  onStatus = opts.onStatus;
  db.watchWrites(markDirty);
  if (!account.available()) return;
  check({ atStart: true });
  // The phone app: save to the account when it goes to the background, look
  // for changes from other devices when it comes back.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush(3000);
      else check();
    });
  }
  clearInterval(checkTimer);
  checkTimer = setInterval(() => check(), 2 * 60 * 1000);
}

/** Before the app closes: upload what is not uploaded yet (best effort). */
async function flush(timeoutMs = 4000) {
  if (!account.isSignedIn() || !account.state().dirty) return;
  clearTimeout(pushTimer);
  await Promise.race([push(), new Promise((r) => setTimeout(r, timeoutMs))]);
}

module.exports = { start, check, push, flush, markDirty, hashOf };
