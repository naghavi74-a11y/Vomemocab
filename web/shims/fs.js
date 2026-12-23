// Web version of Node's "fs": files live in memory and are saved to IndexedDB
// shortly after every change. Only what the app uses is provided.
const store = require("./store");

const files = new Map(); // path -> Uint8Array | string
const assets = new Map(); // read-only files fetched at start (translations)
const mtimes = new Map();
const timers = new Map();

function norm(p) {
  return String(p).replace(/\\/g, "/").replace(/\/+/g, "/");
}
// Saves under way: a restart waits for these too (v32), so a restore that is
// still being written can never be cut off by the reload that follows it.
const saving = new Set();
function persistNow(p) {
  const job = store.put(p, files.has(p) ? files.get(p) : undefined).catch((e) => console.error("Saving failed:", p, e));
  saving.add(job);
  job.then(() => saving.delete(job));
}
function persistSoon(p) {
  clearTimeout(timers.get(p));
  timers.set(
    p,
    setTimeout(() => {
      timers.delete(p);
      persistNow(p);
    }, 150)
  );
}
// Save everything now (the page is being hidden, closed or restarted).
function flush() {
  for (const [p, t] of timers) {
    clearTimeout(t);
    persistNow(p);
  }
  timers.clear();
  return Promise.all([...saving]);
}
async function load() {
  const m = await store.all();
  for (const [k, v] of m) {
    files.set(k, v);
    mtimes.set(k, Date.now());
  }
}
function addAsset(p, content) {
  assets.set(norm(p), content);
}

const enc = new TextEncoder();
const dec = new TextDecoder();
function toOut(v, opt) {
  const e = typeof opt === "string" ? opt : opt && opt.encoding;
  if (e) return typeof v === "string" ? v : dec.decode(v);
  if (typeof v === "string") return Buffer.from(enc.encode(v));
  return Buffer.from(v);
}
function noent(p) {
  const err = new Error(`ENOENT: no such file or directory, '${p}'`);
  err.code = "ENOENT";
  return err;
}

const fs = {
  existsSync(p) {
    p = norm(p);
    if (files.has(p) || assets.has(p)) return true;
    const dir = p.endsWith("/") ? p : p + "/";
    for (const k of files.keys()) if (k.startsWith(dir)) return true;
    return false;
  },
  readFileSync(p, opt) {
    p = norm(p);
    if (files.has(p)) return toOut(files.get(p), opt);
    if (assets.has(p)) return toOut(assets.get(p), opt);
    throw noent(p);
  },
  writeFileSync(p, data) {
    p = norm(p);
    files.set(p, typeof data === "string" ? data : new Uint8Array(data));
    mtimes.set(p, Date.now());
    persistSoon(p);
  },
  appendFileSync(p, data) {
    p = norm(p);
    const prev = files.has(p) ? files.get(p) : "";
    let s = (typeof prev === "string" ? prev : dec.decode(prev)) + String(data);
    if (s.length > 600000) s = s.slice(-400000); // keep the log small on a phone
    files.set(p, s);
    mtimes.set(p, Date.now());
    persistSoon(p);
  },
  unlinkSync(p) {
    p = norm(p);
    if (!files.has(p)) throw noent(p);
    files.delete(p);
    persistSoon(p);
  },
  renameSync(a, b) {
    a = norm(a);
    b = norm(b);
    if (!files.has(a)) throw noent(a);
    files.set(b, files.get(a));
    files.delete(a);
    persistSoon(a);
    persistSoon(b);
  },
  mkdirSync() {},
  rmSync(p) {
    p = norm(p);
    files.delete(p);
    persistSoon(p);
  },
  statSync(p) {
    p = norm(p);
    const v = files.has(p) ? files.get(p) : assets.get(p);
    if (v === undefined) throw noent(p);
    return { size: typeof v === "string" ? v.length : v.byteLength, mtimeMs: mtimes.get(p) || 0, isFile: () => true, isDirectory: () => false };
  },
  readdirSync(p) {
    const dir = norm(p).replace(/\/$/, "") + "/";
    const out = new Set();
    for (const k of files.keys()) if (k.startsWith(dir)) out.add(k.slice(dir.length).split("/")[0]);
    return [...out];
  },
  copyFileSync(a, b) {
    fs.writeFileSync(b, fs.readFileSync(a));
  },
  // web only
  _load: load,
  _flush: flush,
  _addAsset: addAsset,
  _files: files,
};
fs.promises = {
  readFile: async (p, o) => fs.readFileSync(p, o),
  writeFile: async (p, d) => fs.writeFileSync(p, d),
  unlink: async (p) => fs.unlinkSync(p),
};
module.exports = fs;
