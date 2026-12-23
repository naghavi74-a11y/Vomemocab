// Editable system prompts.
//
// Each AI request uses a system prompt. These are the defaults. v36:
//   - the owner can change any of them on his "AI setup" page, for his own app
//     (stored in the settings table);
//   - everyone else gets the texts he writes on his panel (ownerSetup.js), and
//     has no "AI setup" page. A user to whom he gives the page can change them
//     further, also only for himself.
//
// The texts themselves are in promptTexts.js. Older custom overrides saved under
// the keys "exam" and "grade" belong to the previous flat exam format and are no
// longer used. The app's database supplies the learner history with each request.

const db = require("./db");
const account = require("./account");
const ownerSetup = require("./ownerSetup");
const { DEFAULTS, LABELS } = require("./promptTexts");

const KEYS = Object.keys(DEFAULTS);
const SETTING_PREFIX = "prompt_";

const own = (key) => {
  const t = account.can("aisetup") ? db.getSetting(key) : "";
  return t && t.trim() ? t : "";
};

function getPrompt(key) {
  if (!DEFAULTS[key]) throw new Error(`Unknown prompt key: ${key}`);
  return own(SETTING_PREFIX + key) || getDefault(key);
}

// What a prompt is without the changes made on this device.
function getDefault(key) {
  return (!account.isOwner() && ownerSetup.text(require("./lang").active(), key)) || DEFAULTS[key] || "";
}

function isCustom(key) {
  return !!own(SETTING_PREFIX + key);
}

function setPrompt(key, text) {
  if (!DEFAULTS[key]) throw new Error(`Unknown prompt key: ${key}`);
  // v27b: the page shows the language notes on top; they are added again
  // automatically, so they are not stored with your version.
  db.setSetting(SETTING_PREFIX + key, text == null ? "" : require("./lang").stripPreamble(String(text)));
}

function resetPrompt(key) {
  db.setSetting(SETTING_PREFIX + key, "");
}

// Full descriptor list for the settings UI.
function describe() {
  // v27b: show exactly what is sent for the language you are learning and
  // the app language (German learners see the German version).
  const lang = require("./lang");
  return KEYS.map((key) => ({
    key,
    label: lang.adaptText(LABELS[key]),
    value: lang.adaptSystem(getPrompt(key)),
    default: lang.adaptSystem(getDefault(key)),
    isCustom: isCustom(key),
  }));
}

// Standing notes: free text that is appended to the learner profile on every
// request. The ones written on this device, and the owner's ones for everyone.
function getStandingNotes() {
  return own("standing_notes");
}
function getOwnersNotes() {
  return account.isOwner() ? "" : ownerSetup.text(require("./lang").active(), "notes");
}

function setStandingNotes(text) {
  db.setSetting("standing_notes", text == null ? "" : String(text));
}

module.exports = {
  KEYS,
  DEFAULTS,
  getPrompt,
  getDefault,
  isCustom,
  setPrompt,
  resetPrompt,
  describe,
  getStandingNotes,
  getOwnersNotes,
  setStandingNotes,
};
