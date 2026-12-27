// The phone app (PWA): starts the app's "main process" inside the page.
// core.js is loaded before the screens' scripts; window.api exists at once,
// and every call to it waits until the data has been opened. Before that,
// start.js looks for a newer version of the app.
const electron = require("electron");
const fs = require("fs");
const sqlite = require("node:sqlite");
require("../src/main/preload.js");

function flushAll() {
  try {
    sqlite.DatabaseSync.flushAll();
  } catch (e) {
    /* ignore */
  }
  try {
    return fs._flush();
  } catch (e) {
    return Promise.resolve();
  }
}
window.__vmFlush = flushAll;
addEventListener("pagehide", flushAll);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushAll();
});

function bootError(e) {
  console.error(e);
  const show = () => {
    const d = document.createElement("div");
    d.className = "banner error boot-error";
    d.textContent = "The app could not open its data: " + (e && e.message ? e.message : e);
    document.body.prepend(d);
  };
  if (document.body) show();
  else addEventListener("DOMContentLoaded", show);
}

(async () => {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const initSqlJs = require("sql.js/dist/sql-wasm-browser.js");
    const [SQL] = await Promise.all([initSqlJs({ locateFile: () => "sql-wasm.wasm" }), fs._load()]);
    sqlite.setEngine(SQL);
    for (const code of ["de"]) {
      try {
        const r = await fetch(`i18n/${code}.json`);
        if (r.ok) fs._addAsset(`/app/src/renderer/i18n/${code}.json`, await r.text());
      } catch (e) {
        /* the app stays in English */
      }
    }
    await window.__vmStart;
    require("../src/main/main.js");
    electron._start();
    await new Promise((r) => setTimeout(r, 0));
  } catch (e) {
    bootError(e);
  }
  electron._booted();
})();
