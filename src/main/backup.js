// v31: a backup file of everything the app has learned about the learner —
// every learning language's words, sessions, study sheets, exams, mistakes,
// progress and settings — to move between the PC app and the phone app.
// API keys are never put in it.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const { DatabaseSync } = require("node:sqlite");
const lang = require("./lang");
const db = require("./db");

const KIND = "vomemocab-backup";
const DB_NAME = /^vocab(-[a-z]{2})?\.db$/;
const dataDir = () => app.getPath("userData");

// A consistent copy of one language's database.
function dbBytes(code) {
  const file = lang.dbFile(code);
  if (!fs.existsSync(file)) return null;
  const tmp = path.join(dataDir(), `backup-${code}-${Date.now()}.tmp.db`);
  try {
    if (code === lang.active()) db.vacuumInto(tmp);
    else {
      const h = new DatabaseSync(file);
      try {
        h.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      } finally {
        h.close();
      }
    }
    return fs.readFileSync(tmp);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch (e) {
      /* not made */
    }
  }
}

/** The backup as an object (v32: the account sync uploads the same thing). */
function collect() {
  const files = {};
  const counts = {};
  for (const code of Object.keys(lang.PROFILES)) {
    const bytes = dbBytes(code);
    if (!bytes) continue;
    files[path.basename(lang.dbFile(code))] = Buffer.from(bytes).toString("base64");
    counts[code] = true;
  }
  let languages = {};
  try {
    languages = JSON.parse(fs.readFileSync(path.join(dataDir(), "languages.json"), "utf8"));
  } catch (e) {
    languages = {};
  }
  return {
    kind: KIND,
    version: 1,
    created: new Date().toISOString(),
    from: process.platform === "web" ? "phone" : "pc",
    languages,
    files,
  };
}

/** The backup as a JSON string. */
function make() {
  return JSON.stringify(collect());
}

function fileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `Vomemocab backup ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

/** Check a backup before anything is replaced. */
function inspect(text) {
  let b;
  try {
    b = JSON.parse(String(text || ""));
  } catch (e) {
    return { ok: false, error: "This file is not a Vomemocab backup." };
  }
  if (!b || b.kind !== KIND || !b.files || typeof b.files !== "object")
    return { ok: false, error: "This file is not a Vomemocab backup." };
  const names = Object.keys(b.files).filter((n) => DB_NAME.test(n));
  if (!names.length) return { ok: false, error: "This backup has no words in it." };
  return { ok: true, backup: b, names, created: b.created || null };
}

/** Replace this device's learning data with the backup's. The app must restart after. */
function restore(text) {
  const r = inspect(text);
  if (!r.ok) return r;
  const b = r.backup;
  db.close();
  const dir = dataDir();
  // Languages that are not in the backup start empty.
  for (const code of Object.keys(lang.PROFILES)) {
    const f = lang.dbFile(code);
    if (r.names.includes(path.basename(f))) continue;
    for (const x of [f, f + "-wal", f + "-shm"]) {
      try {
        fs.unlinkSync(x);
      } catch (e) {
        /* not there */
      }
    }
  }
  for (const name of r.names) {
    const f = path.join(dir, name);
    for (const x of [f + "-wal", f + "-shm"]) {
      try {
        fs.unlinkSync(x);
      } catch (e) {
        /* not there */
      }
    }
    fs.writeFileSync(f, Buffer.from(b.files[name], "base64"));
  }
  // Which languages are being learned (and the app language) come with it;
  // the model choice of this device is kept.
  try {
    const file = path.join(dir, "languages.json");
    let cur = {};
    try {
      cur = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      cur = {};
    }
    const src = b.languages || {};
    const next = { ...cur, active: src.active || cur.active, learning: src.learning || cur.learning, global: { ...(cur.global || {}) } };
    if (src.global && src.global.ui_language) next.global.ui_language = src.global.ui_language;
    if (!next.active || !r.names.includes(path.basename(lang.dbFile(next.active)))) next.active = cur.active || "en";
    fs.writeFileSync(file, JSON.stringify(next, null, 2));
  } catch (e) {
    /* the learning data itself is restored */
  }
  return { ok: true };
}

module.exports = { collect, make, fileName, inspect, restore };
