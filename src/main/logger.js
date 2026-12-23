// Application activity log.
//
// Every meaningful step (and every failure, with its FULL detail — HTTP status,
// provider, model, raw response body) is recorded here and streamed live to the
// renderer's "Activity log" page (the owner's version), and sent to the owner's
// panel (logShare.js), so it is always clear where and why something stopped.

const MAX_ENTRIES = 1000;

// The log is also saved to a text file, so it survives closing the app and can
// be read later (e.g. by Claude, or attached to a bug report). Developer runs
// (npm start / shortcut) write to "<app folder>/logs/activity.log"; an installed
// app writes to its data folder. The file is trimmed when it grows past ~2 MB.
const fs = require("fs");
const path = require("path");
let logFile = null;
function resolveLogFile() {
  if (logFile !== null) return logFile;
  logFile = "";
  try {
    const { app } = require("electron");
    const dir = app.isPackaged ? path.join(app.getPath("userData"), "logs") : path.join(app.getAppPath(), "logs");
    fs.mkdirSync(dir, { recursive: true });
    logFile = path.join(dir, "activity.log");
    try {
      if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, path.join(dir, "activity.old.log"));
    } catch (e) {
      /* no file yet */
    }
    fs.appendFileSync(logFile, `\n===== App started ${new Date().toISOString()} =====\n`);
  } catch (e) {
    logFile = "";
  }
  return logFile;
}
function writeToFile(entry) {
  const f = resolveLogFile();
  if (!f) return;
  try {
    fs.appendFileSync(
      f,
      `${entry.ts} [${entry.level.toUpperCase()}] ${entry.source}: ${entry.message}` + (entry.detail ? `\n${entry.detail}` : "") + "\n"
    );
  } catch (e) {
    /* never let logging break the app */
  }
}

const entries = [];
let seq = 0;
let broadcastFn = null;
let shareFn = null; // v36: logShare.js

function setBroadcast(fn) {
  broadcastFn = fn;
}

function setShare(fn) {
  shareFn = fn;
}

function toDetailString(detail) {
  if (detail === null || detail === undefined) return null;
  if (typeof detail === "string") return detail.slice(0, 6000);
  try {
    return JSON.stringify(detail, null, 2).slice(0, 6000);
  } catch (e) {
    return String(detail).slice(0, 6000);
  }
}

/**
 * @param {"info"|"ok"|"warn"|"error"} level
 * @param {string} source short area tag, e.g. "sheet", "exam", "connection"
 * @param {string} message one-line human description
 * @param {any} [detail] full technical detail (error body, payload sizes, ...)
 */
function log(level, source, message, detail) {
  const entry = {
    id: ++seq,
    ts: new Date().toISOString(),
    level,
    source,
    message: String(message).slice(0, 500),
    detail: toDetailString(detail),
  };
  entries.push(entry);
  writeToFile(entry);
  if (entries.length > MAX_ENTRIES) entries.shift();
  if (broadcastFn) {
    try {
      broadcastFn("log:entry", entry);
    } catch (e) {
      /* window may be closing */
    }
  }
  if (shareFn) {
    try {
      shareFn(entry);
    } catch (e) {
      /* the log itself goes on */
    }
  }
  return entry;
}

const info = (source, message, detail) => log("info", source, message, detail);
const ok = (source, message, detail) => log("ok", source, message, detail);
const warn = (source, message, detail) => log("warn", source, message, detail);
const error = (source, message, detail) => log("error", source, message, detail);

// Serialize an Error (incl. OpenAI/Anthropic SDK errors) into loggable detail.
function errDetail(err) {
  if (!err) return null;
  const out = {
    name: err.name,
    message: err.message,
  };
  if (err.status !== undefined) out.httpStatus = err.status;
  if (err.code) out.code = err.code;
  if (err.error) out.responseBody = err.error; // SDK-parsed API error body
  if (err.headers && err.headers["retry-after"]) out.retryAfter = err.headers["retry-after"];
  return out;
}

function all() {
  return entries;
}

function clear() {
  entries.length = 0;
  info("log", "Log cleared by user.");
}

module.exports = { setBroadcast, setShare, log, info, ok, warn, error, errDetail, all, clear };
