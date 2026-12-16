// Web version of main/pronunciation.js (the phone app).
// Audio: the phone's own built-in voices (speechSynthesis), spoken in the page
// by renderer/audio.js. getAudio() returns a "tts:" source that names the text,
// the voice (British / American / German) and the speed.
// IPA: the same offline dictionaries as the PC app, split into small files by
// first letter and fetched the first time a letter is needed.

const db = require("../src/main/db");
const lang = require("../src/main/lang");

const VOICES = {
  en_GB: { label: "British" },
  en_US: { label: "American" },
  de_DE: { label: "German" },
};
const DEFAULT_ACCENT = "en_GB";
const SLOW_RATE = 0.6;
const langVoices = () => lang.profile().voices.filter((v) => VOICES[v]);

function isAvailable() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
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

function voiceStatus() {
  return langVoices().map((id) => ({ id, label: VOICES[id].label, installed: true, needsUpdate: false, downloadable: false, sizeMB: 0 }));
}

async function getAudio(word, accentOverride, opts = {}) {
  const accent = langVoices().includes(accentOverride) ? accentOverride : getAccent();
  const clean = String(word || "").trim();
  if (!clean) return { ok: false, error: "No word given." };
  if (!isAvailable()) return { ok: false, error: "This browser cannot speak." };
  const spec = { t: clean, l: accent, r: opts.slow ? SLOW_RATE : 1 };
  return { ok: true, audio: "tts:" + encodeURIComponent(JSON.stringify(spec)), cached: true, accent };
}

async function warm() {
  return 0;
}
async function downloadVoice() {
  throw new Error("The phone's own voices are used.");
}
function shutdown() {}
function wavComplete() {
  return false;
}

// ------------------------------------------------------------------- IPA

const IPA_DIRS = { en_GB: "en_UK", en_US: "en_US", de_DE: "de" };
const shards = new Map(); // "dir/key" -> Promise<Map>

function shardKey(word) {
  const c = String(word).trim().toLowerCase().charAt(0);
  return /[a-z]/.test(c) ? c : "_";
}

function loadShard(which, word) {
  const id = `${IPA_DIRS[which]}/${shardKey(word)}`;
  if (shards.has(id)) return shards.get(id);
  const p = fetch(`ipa/${id}.txt`)
    .then((r) => (r.ok ? r.text() : ""))
    .catch(() => "")
    .then((text) => {
      const map = new Map();
      const exact = which === "de_DE" ? new Map() : null;
      for (const line of text.split(/\r?\n/)) {
        const tab = line.indexOf("\t");
        if (tab === -1) continue;
        const key = line.slice(0, tab).trim().toLowerCase();
        const val = line.slice(tab + 1).trim();
        if (key && val && !map.has(key)) map.set(key, val);
        if (exact) exact.set(line.slice(0, tab).trim(), val);
      }
      if (exact) map.exact = exact;
      if (!text) shards.delete(id); // try again next time (offline)
      return map;
    });
  shards.set(id, p);
  return p;
}

async function getIpa(word, accentOverride) {
  if (!lang.profile().hasIpaDictionary) return null;
  if (lang.profile().code === "de") {
    const w = String(word || "").trim().replace(/^(der|die|das|sich)\s+/i, "");
    if (!w) return null;
    const dict = await loadShard("de_DE", w);
    const hit = (dict.exact && dict.exact.get(w)) || dict.get(w.toLowerCase());
    return hit ? { ipa: hit, source: "de_DE", isFallback: false } : null;
  }
  const accent = ["en_GB", "en_US"].includes(accentOverride) ? accentOverride : DEFAULT_ACCENT;
  const clean = String(word || "").trim().toLowerCase();
  if (!clean) return null;
  const hit = (await loadShard(accent, clean)).get(clean);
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
  _internal: { workers: {}, inflight: new Map(), cacheFileFor: () => "" },
};
