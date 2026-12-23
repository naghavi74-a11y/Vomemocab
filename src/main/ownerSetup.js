// v36: the AI instructions the owner writes on his panel ("AI setup"), for
// everyone but himself. The server sends only what he changed, for each learning
// language; the last copy is kept on the device, so it also counts offline.
const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const cfg = require("./cloudConfig");
const logger = require("./logger");

const FILE = () => path.join(app.getPath("userData"), "owner-setup.json");
let copy = null; // { rev, prompts: { en: { sheet: "…", notes: "…" }, de: {…} } }
let loading = null;

function load() {
  if (copy) return copy;
  try {
    copy = JSON.parse(fs.readFileSync(FILE(), "utf8"));
  } catch (e) {
    copy = {};
  }
  return copy;
}

/** Get the owner's instructions if they changed since the copy on this device. */
async function follow(rev, token) {
  if (rev === undefined || rev === (load().rev || 0)) return;
  loading =
    loading ||
    (async () => {
      try {
        const r = await fetch(`${cfg.url}/functions/v1/ai/setup`, { headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        copy = { rev: j.rev, prompts: j.prompts || {} };
        fs.writeFileSync(FILE(), JSON.stringify(copy));
        logger.info("settings", `The AI instructions were updated (version ${j.rev}).`);
      } catch (e) {
        logger.warn("settings", `The new AI instructions could not be loaded: ${e.message}`);
      } finally {
        loading = null;
      }
    })();
  await loading;
}

/** The owner's text for a prompt ("notes" = standing notes), or "". */
const text = (lang, key) => ((load().prompts || {})[lang] || {})[key] || "";

module.exports = { follow, text };
