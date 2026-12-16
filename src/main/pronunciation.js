// Offline pronunciation.
//
// Audio: Piper (a local neural text-to-speech engine) bundled in vendor/piper
// with a British and an American voice. Nothing is sent over the internet.
// The first time a word is spoken its WAV is generated and cached in the app's
// data folder, so every later click is instant and works with no network.
//
// IPA: offline dictionaries (open-dict-data/ipa-dict, MIT licence): en_UK.txt,
// en_US.txt and (v26b) de.txt with about 279,000 German words. If a word is
// not in the dictionary, the screen shows the IPA from the AI study sheet.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const { spawn } = require("child_process");
const db = require("./db");
const logger = require("./logger");

const VOICES = {
  en_GB: { file: "en_GB-alan-medium.onnx", label: "British" },
  en_US: { file: "en_US-lessac-medium.onnx", label: "American" },
  // v26: the German voice is not bundled; Settings downloads it once (about 63 MB)
  // into the app's data folder.
  de_DE: {
    file: "de_DE-thorsten-medium.onnx",
    label: "German",
    // v27: pinned to the v1.0.0 release. The newest copy ("main") lists sounds
    // made of several characters, which the bundled Piper (2023.11.14-2)
    // cannot read: it crashed with exit 3221226505.
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx",
    sizeMB: 63,
  },
};
const DEFAULT_ACCENT = "en_GB";
const lang = require("./lang");
// The voices of the language being learned.
const langVoices = () => lang.profile().voices.filter((v) => VOICES[v]);

// vendor/ lives next to the app in development, and in resources/ once packaged
// (binaries and 180MB of models must stay outside app.asar).
function vendorDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "vendor")
    : path.join(__dirname, "..", "..", "vendor");
}

function piperExe() {
  return path.join(vendorDir(), "piper", "piper.exe");
}

function downloadedVoicesDir() {
  const dir = path.join(app.getPath("userData"), "voices");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function voicePath(accent) {
  const v = VOICES[accent] || VOICES[DEFAULT_ACCENT];
  if (v.url) return path.join(downloadedVoicesDir(), v.file);
  return path.join(vendorDir(), "piper", "voices", v.file);
}

/** v26: is each voice of the learning language on this PC? */
function voiceStatus() {
  return langVoices().map((id) => {
    const v = VOICES[id];
    const ok = fs.existsSync(voicePath(id)) && fs.existsSync(voicePath(id) + ".json");
    const needsUpdate = ok && !!v.url && !voiceCompatible(id);
    return { id, label: v.label, installed: ok && !needsUpdate, needsUpdate, downloadable: !!v.url, sizeMB: v.sizeMB || 0 };
  });
}

// v27: the bundled Piper can only read voices whose sounds are single
// characters. A voice downloaded before v27 came from the newest copy, which
// is not; it must be downloaded again (from the pinned v1.0.0 release).
const compatCache = {};
function voiceCompatible(id) {
  const file = voicePath(id) + ".json";
  try {
    const st = fs.statSync(file);
    const key = `${file}:${st.mtimeMs}`;
    if (compatCache[id] && compatCache[id].key === key) return compatCache[id].ok;
    const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
    const map = cfg.phoneme_id_map || {};
    const ok = Object.keys(map).every((p) => Array.from(p).length === 1);
    compatCache[id] = { key, ok };
    return ok;
  } catch (e) {
    return false;
  }
}

// Download a file with progress (follows redirects); writes to .part first.
async function fetchToFile(url, file, onBytes) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`The download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get("content-length")) || 0;
  const part = file + ".part";
  const out = fs.createWriteStream(part);
  let got = 0;
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
      if (onBytes) onBytes(got, total);
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    fs.renameSync(part, file);
  } catch (e) {
    out.destroy();
    try { fs.unlinkSync(part); } catch (x) { /* none */ }
    throw e;
  }
}

let downloading = null;
/** v26: download a voice that is not bundled. onProgress(0..1). */
function downloadVoice(id, onProgress) {
  const v = VOICES[id];
  if (!v || !v.url) return Promise.reject(new Error("This voice comes with the app."));
  if (downloading) return downloading;
  const file = voicePath(id);
  downloading = (async () => {
    try {
      // Stop the engine for this voice so its old files can be replaced.
      if (workers[id]) {
        try { workers[id].stop(); } catch (e) { /* ignore */ }
        delete workers[id];
      }
      await fetchToFile(v.url + ".json", file + ".json");
      if (!voiceCompatible(id)) throw new Error("The downloaded voice is not in a format this app can read.");
      await fetchToFile(v.url, file, (got, total) => onProgress && onProgress(total ? got / total : 0));
      logger.ok("audio", `Downloaded the ${v.label} voice.`);
      return { ok: true };
    } finally {
      downloading = null;
    }
  })();
  return downloading;
}

function audioCacheDir(accent) {
  const dir = path.join(app.getPath("userData"), "audio", accent);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Safe, collision-free filename for any word (words can contain spaces, etc.)
function cacheFileFor(word, accent) {
  const safe = String(word)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  // Long texts (whole sentences for listening practice) need a real hash so
  // two sentences that start the same never share a file.
  const hash =
    String(word).length > 40 || /[^\x00-\x7f]/.test(String(word)) // v26: ä, ö, ü, ß need a real hash too
      ? require("crypto").createHash("sha1").update(String(word).toLowerCase()).digest("hex").slice(0, 16)
      : Buffer.from(String(word).toLowerCase()).toString("hex").slice(0, 12);
  return path.join(audioCacheDir(accent), `${safe || "w"}_${hash}.wav`);
}

function isAvailable() {
  try {
    return fs.existsSync(piperExe()) && langVoices().length > 0 && langVoices().every((a) => fs.existsSync(voicePath(a)) && (!VOICES[a].url || voiceCompatible(a)));
  } catch (e) {
    return false;
  }
}

function getAccent() {
  const a = db.getSetting("pron_accent");
  return langVoices().includes(a) ? a : lang.profile().defaultVoice;
}

function setAccent(accent) {
  if (!langVoices().includes(accent)) throw new Error(`Unknown accent: ${accent}`);
  db.setSetting("pron_accent", accent);
  return accent;
}

function listAccents() {
  return langVoices().map((id) => ({ id, label: VOICES[id].label }));
}

// ---------------------------------------------------------------- synthesis
//
// Why this is built the way it is (v12):
// - Starting piper.exe loads a 60 MB voice every time, which was the lag on
//   every new word. Now ONE Piper process per accent stays running
//   (--json-input) with its voice loaded, and words are sent to it one per
//   line; it goes away after 5 idle minutes and restarts when needed.
// - Two requests for the same word share ONE synthesis (no two processes ever
//   write the same file).
// - Audio is written to a temporary file and renamed only when complete, so a
//   half-written file is never played or cached.
// - Clicks jump ahead of background pre-generation.
// If the long-running process fails, the old one-process-per-word way is used.

const IDLE_MS = 5 * 60 * 1000;
const JOB_TIMEOUT_MS = 15000;
let partCounter = 0;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// A WAV is complete when the file is as long as its header says.
function wavComplete(file) {
  try {
    const size = fs.statSync(file).size;
    if (size <= 44) return false;
    const fd = fs.openSync(file, "r");
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    if (head.toString("ascii", 0, 4) !== "RIFF") return false;
    return size >= head.readUInt32LE(4) + 8;
  } catch (e) {
    return false;
  }
}

// Piper prints the file name a moment before it closes the file.
async function waitForWav(file, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (wavComplete(file)) return true;
    await sleep(20);
  }
  return wavComplete(file);
}

function engineCheck(accent) {
  if (!fs.existsSync(piperExe())) throw new Error("The pronunciation engine is missing from the app folder.");
  if (!fs.existsSync(voicePath(accent))) throw new Error(`The ${accent} voice file is missing from the app folder.`);
}

class VoiceWorker {
  constructor(accent) {
    this.accent = accent;
    this.proc = null;
    this.high = [];
    this.low = [];
    this.current = null;
    this.buf = "";
    this.failures = 0; // consecutive; 2 = give up and use one-shot mode
    this.idleTimer = null;
  }

  get broken() {
    return this.failures >= 2;
  }

  run(text, outFile, priority) {
    return new Promise((resolve, reject) => {
      const job = { text, outFile, resolve, reject };
      (priority === "low" ? this.low : this.high).push(job);
      this._pump();
    });
  }

  _start() {
    engineCheck(this.accent);
    const proc = spawn(
      piperExe(),
      ["--model", voicePath(this.accent), "--json-input", "--output_dir", audioCacheDir(this.accent), "--quiet"],
      { cwd: path.join(vendorDir(), "piper"), windowsHide: true }
    );
    this.proc = proc;
    this.buf = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this._finished(line);
      }
    });
    proc.stderr.on("data", () => {});
    proc.stdin.on("error", () => {}); // process gone; handled on exit
    const gone = (why) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this._fail(new Error(why));
    };
    proc.on("error", (e) => gone(`Could not start the pronunciation engine: ${e.message}`));
    proc.on("exit", (code) => gone(`The pronunciation engine stopped (exit ${code}).`));
    logger.info("audio", `Started the ${VOICES[this.accent].label} voice.`);
  }

  _pump() {
    clearTimeout(this.idleTimer);
    if (this.current) return;
    const job = this.high.shift() || this.low.shift();
    if (!job) {
      this.idleTimer = setTimeout(() => this.stop(), IDLE_MS);
      if (this.idleTimer.unref) this.idleTimer.unref();
      return;
    }
    this.current = job;
    try {
      if (!this.proc) this._start();
      this.proc.stdin.write(JSON.stringify({ text: job.text, output_file: job.outFile }) + "\n");
    } catch (e) {
      this.current = null;
      this.failures++;
      job.reject(e);
      return this._pump();
    }
    // First word after a start also loads the voice, so allow extra time.
    job.timer = setTimeout(() => {
      if (this.current !== job) return;
      const p = this.proc;
      this.proc = null;
      try { p && p.kill(); } catch (e) { /* already gone */ }
      this._fail(new Error("The pronunciation engine took too long."));
    }, JOB_TIMEOUT_MS);
  }

  async _finished() {
    const job = this.current;
    if (!job) return;
    clearTimeout(job.timer);
    const ok = await waitForWav(job.outFile);
    if (this.current !== job) return;
    this.current = null;
    if (ok) {
      this.failures = 0;
      job.resolve(job.outFile);
    } else {
      this.failures++;
      job.reject(new Error("The pronunciation engine wrote an incomplete file."));
    }
    this._pump();
  }

  _fail(err) {
    const job = this.current;
    this.current = null;
    if (job) {
      clearTimeout(job.timer);
      this.failures++;
      job.reject(err);
    }
    if (this.broken) {
      // Hand the queue back; callers fall back to one-shot mode.
      for (const j of this.high.splice(0).concat(this.low.splice(0))) j.reject(err);
      return;
    }
    this._pump();
  }

  stop() {
    clearTimeout(this.idleTimer);
    const p = this.proc;
    this.proc = null;
    if (p) {
      try { p.stdin.end(); } catch (e) { /* ignore */ }
      setTimeout(() => { try { p.kill(); } catch (e) { /* gone */ } }, 2000).unref?.();
    }
  }
}

const workers = {};
function workerFor(accent) {
  if (!workers[accent]) workers[accent] = new VoiceWorker(accent);
  return workers[accent];
}

// The old way: one piper.exe per word (used only if the worker fails).
function synthesizeOnce(text, accent, outFile, extraArgs = []) {
  return new Promise((resolve, reject) => {
    try { engineCheck(accent); } catch (e) { return reject(e); }
    const proc = spawn(piperExe(), ["--model", voicePath(accent), "--output_file", outFile, "--quiet", ...extraArgs], {
      cwd: path.join(vendorDir(), "piper"),
      windowsHide: true,
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.stdin.on("error", () => {});
    proc.on("error", (e) => reject(new Error(`Could not start the pronunciation engine: ${e.message}`)));
    proc.on("close", (code) => {
      clearTimeout(killer);
      if (wavComplete(outFile)) return resolve(outFile);
      reject(new Error(`The pronunciation engine failed (exit ${code}). ${stderr.slice(0, 200)}`));
    });
    proc.stdin.write(text);
    proc.stdin.end();
    const killer = setTimeout(() => {
      try { proc.kill(); } catch (e) { /* already gone */ }
    }, 20000);
  });
}

const inflight = new Map(); // final file -> promise

/**
 * Make the WAV for a word (or sentence). Resolves with the cached file path.
 * priority "high" = someone clicked; "low" = background pre-generation.
 */
function synthesize(word, accent, priority = "high") {
  const outFile = cacheFileFor(word, accent);
  const running = inflight.get(outFile);
  if (running) {
    // A click on a word that is being pre-generated: move it to the front.
    if (priority === "high") {
      const w = workers[accent];
      const i = w ? w.low.findIndex((j) => j.outFile.startsWith(outFile)) : -1;
      if (i >= 0) w.high.push(...w.low.splice(i, 1));
    }
    return running;
  }
  const text = String(word).replace(/[\r\n]+/g, " ").trim();
  const part = `${outFile}.part${process.pid}_${++partCounter}.wav`;
  const p = (async () => {
    try {
      const w = workerFor(accent);
      let done = false;
      if (!w.broken) {
        try {
          await w.run(text, part, priority);
          done = true;
        } catch (e) {
          logger.warn("audio", `${e.message} Trying the slower way for "${text.slice(0, 40)}".`);
        }
      }
      if (!done) await synthesizeOnce(text, accent, part);
      try {
        fs.renameSync(part, outFile);
      } catch (e) {
        if (!wavComplete(outFile)) throw e; // a twin finished first: fine
      }
      return outFile;
    } finally {
      try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (e) { /* ignore */ }
      inflight.delete(outFile);
    }
  })();
  inflight.set(outFile, p);
  return p;
}

// v27d: slow mode for listening practice. The voice itself speaks slower
// (Piper's length_scale stretches every sound naturally, and pauses between
// sentences get longer), so the pitch stays the same — unlike speeding a
// recording down. Kept in its own file next to the normal one.
const SLOW_ARGS = ["--length_scale", "1.65", "--sentence_silence", "0.45"];
function slowFileFor(word, accent) {
  return cacheFileFor(word, accent).replace(/\.wav$/, "_slow.wav");
}
function synthesizeSlow(word, accent) {
  const outFile = slowFileFor(word, accent);
  const running = inflight.get(outFile);
  if (running) return running;
  const text = String(word).replace(/[\r\n]+/g, " ").trim();
  const part = `${outFile}.part${process.pid}_${++partCounter}.wav`;
  const p = (async () => {
    try {
      await synthesizeOnce(text, accent, part, SLOW_ARGS);
      try {
        fs.renameSync(part, outFile);
      } catch (e) {
        if (!wavComplete(outFile)) throw e;
      }
      return outFile;
    } finally {
      try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (e) { /* ignore */ }
      inflight.delete(outFile);
    }
  })();
  inflight.set(outFile, p);
  return p;
}

/**
 * Audio for a word as a base64 data URL, generating and caching on first use.
 * refresh = the player could not play the cached file: make it again.
 * @returns {Promise<{ok:boolean, audio?:string, cached?:boolean, error?:string}>}
 */
async function getAudio(word, accentOverride, opts = {}) {
  const accent = langVoices().includes(accentOverride) ? accentOverride : getAccent();
  const clean = String(word || "").trim();
  if (!clean) return { ok: false, error: "No word given." };
  if (!fs.existsSync(voicePath(accent)))
    return { ok: false, error: `The ${VOICES[accent].label} voice is not on this PC yet. Download it in Settings → Language.` };
  if (VOICES[accent].url && !voiceCompatible(accent))
    return { ok: false, error: `The ${VOICES[accent].label} voice needs a quick update. Download it again in Settings → Language.` };

  const cached = opts.slow ? slowFileFor(clean, accent) : cacheFileFor(clean, accent);
  try {
    if (opts.refresh && !inflight.has(cached)) {
      try { fs.unlinkSync(cached); } catch (e) { /* not there */ }
    }
    let fromCache = true;
    if (!wavComplete(cached)) {
      fromCache = false;
      const t0 = Date.now();
      if (opts.slow) await synthesizeSlow(clean, accent);
      else await synthesize(clean, accent, "high");
      logger.info("audio", `Generated ${opts.slow ? "slow " : ""}${accent} pronunciation for "${clean.slice(0, 60)}" in ${Date.now() - t0}ms.`);
    }
    const b64 = fs.readFileSync(cached).toString("base64");
    return { ok: true, audio: `data:audio/wav;base64,${b64}`, cached: fromCache, accent };
  } catch (err) {
    logger.error("audio", `Pronunciation for "${clean.slice(0, 60)}" failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// Pre-generate audio for several words (new sessions, and all words once at
// start-up) so the first click is instant. Runs behind any click. Failures
// are logged, never thrown.
async function warm(words) {
  let made = 0;
  const list = [...new Set((words || []).map((w) => String(w || "").trim()).filter(Boolean))];
  outer: for (const w of list) {
    for (const acc of langVoices()) {
      if (!fs.existsSync(voicePath(acc))) break outer; // the voice is not downloaded yet
      if (wavComplete(cacheFileFor(w, acc))) continue;
      try {
        await synthesize(w, acc, "low");
        made++;
      } catch (e) {
        logger.warn("audio", `Could not pre-generate "${w}": ${e.message}`);
        break outer; // engine is broken; stop trying the rest
      }
    }
  }
  if (made) logger.ok("audio", `Pre-generated ${made} pronunciation file(s).`);
  return made;
}

function shutdown() {
  for (const w of Object.values(workers)) w.stop();
}

// ------------------------------------------------------------------- IPA

const ipaCache = { en_GB: null, en_US: null, de_DE: null };
const IPA_FILES = { en_GB: "en_UK.txt", en_US: "en_US.txt", de_DE: "de.txt" };

function loadIpa(which) {
  if (ipaCache[which]) return ipaCache[which];
  const file = path.join(vendorDir(), "ipa", IPA_FILES[which]);
  const map = new Map();
  const exact = which === "de_DE" ? new Map() : null; // German: "Weg" and "weg" differ
  try {
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const tab = line.indexOf("\t");
      if (tab === -1) continue;
      const key = line.slice(0, tab).trim().toLowerCase();
      const val = line.slice(tab + 1).trim();
      if (key && val && !map.has(key)) map.set(key, val);
      if (exact) exact.set(line.slice(0, tab).trim(), val);
    }
    logger.info("audio", `Loaded ${map.size} ${which} IPA entries.`);
  } catch (err) {
    logger.warn("audio", `Could not load the ${which} IPA dictionary: ${err.message}`);
  }
  if (exact) map.exact = exact;
  ipaCache[which] = map;
  return map;
}

/**
 * IPA transcription of a word in the REQUESTED accent only (British and
 * American are shown side by side, so one must never stand in for the other).
 * Returns null when that accent's dictionary has no entry.
 */
function getIpa(word, accentOverride) {
  if (!lang.profile().hasIpaDictionary) return null;
  if (lang.profile().code === "de") {
    // "die Umwelt" → "Umwelt"; "sich erinnern" → "erinnern"
    const w = String(word || "").trim().replace(/^(der|die|das|sich)\s+/i, "");
    if (!w) return null;
    const dict = loadIpa("de_DE");
    const hit = (dict.exact && dict.exact.get(w)) || dict.get(w.toLowerCase());
    return hit ? { ipa: hit, source: "de_DE", isFallback: false } : null;
  }
  const accent = ["en_GB", "en_US"].includes(accentOverride) ? accentOverride : DEFAULT_ACCENT;
  const clean = String(word || "").trim().toLowerCase();
  if (!clean) return null;
  const hit = loadIpa(accent).get(clean);
  // Entries can list several variants: "/ˈkɑnvɪkt/, /kənˈvɪkt/"
  return hit ? { ipa: hit, source: accent, isFallback: false } : null;
}

module.exports = {
  isAvailable,
  getAccent,
  setAccent,
  listAccents,
  getAudio,
  getIpa,
  warm,
  voiceStatus,
  downloadVoice,
  shutdown,
  wavComplete,
  DEFAULT_ACCENT,
  _internal: { workers, inflight, cacheFileFor },
};
