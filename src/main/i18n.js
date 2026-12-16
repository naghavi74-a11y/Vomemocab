// v27: the app (interface) language in the main process: tray menu, system
// dialogs and notifications. The screens use the same dictionary.
const fs = require("fs");
const path = require("path");
const engine = require("../renderer/i18n/engine.js");
const lang = require("./lang");

let cache = null;
function dict() {
  const code = lang.uiLanguage();
  if (cache && cache.code === code) return cache.dict;
  let d = null;
  if (code !== "en") {
    try {
      d = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "renderer", "i18n", `${code}.json`), "utf8"));
    } catch (e) {
      d = null;
    }
  }
  cache = { code, dict: d, t: d ? engine.make(d) : (s) => s };
  return d;
}
function t(s) {
  dict();
  return cache.t(s);
}

// Translate every message box the app shows.
function patchDialogs(dialog) {
  for (const name of ["showMessageBox", "showMessageBoxSync"]) {
    const orig = dialog[name].bind(dialog);
    dialog[name] = (...args) => {
      const i = args[0] && typeof args[0] === "object" && !args[0].type && args[1] ? 1 : 0;
      const o = args[i];
      if (o && typeof o === "object") {
        args[i] = { ...o, title: t(o.title), message: t(o.message), detail: t(o.detail), buttons: (o.buttons || []).map(t), checkboxLabel: t(o.checkboxLabel) };
      }
      return orig(...args);
    };
  }
}

module.exports = { t, dict, patchDialogs };
