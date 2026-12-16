// One-step word capture from any application.
//
// The user selects a word in any app (browser, PDF, Word, …) and presses a
// single global hotkey. This module then, in one shot:
//   1. remembers and clears the clipboard,
//   2. simulates Ctrl+C to copy the current selection (hidden PowerShell +
//      System.Windows.Forms.SendKeys — no native modules, works app-wide),
//   3. polls until the selection lands on the clipboard,
//   4. filters it to a sensible vocab word/short phrase,
//   5. adds it to the inbox and notifies the user,
//   6. restores the original clipboard.
//
// Admin/elevated foreground apps block simulated input (Windows UIPI) — that's
// the only common case where capture can't read the selection.

const { globalShortcut, clipboard, Notification } = require("electron");
const { spawn } = require("child_process");
const db = require("./db");
const logger = require("./logger");

const DEFAULT_HOTKEY = "CommandOrControl+Q";

let registeredAccelerator = null;
let onCaptured = null; // callback(word) so main can refresh the UI / tray

function getHotkey() {
  return db.getSetting("capture_hotkey") || DEFAULT_HOTKEY;
}

function isEnabled() {
  // default ON
  return db.getSetting("capture_enabled") !== "0";
}

function setEnabled(enabled) {
  db.setSetting("capture_enabled", enabled ? "1" : "0");
  apply();
}

// Change the hotkey. Returns {ok, error}. Reverts on failure so we never end
// up with capture silently off.
function setHotkey(accelerator) {
  const previous = getHotkey();
  db.setSetting("capture_hotkey", accelerator);
  const res = apply();
  if (!res.ok) {
    db.setSetting("capture_hotkey", previous);
    apply();
  }
  return res;
}

// (Re)register according to current settings. Returns {ok, error}.
function apply() {
  if (registeredAccelerator) {
    globalShortcut.unregister(registeredAccelerator);
    registeredAccelerator = null;
  }
  if (!isEnabled()) {
    logger.info("capture", "Word capture is turned OFF.");
    return { ok: true, disabled: true };
  }
  const accel = getHotkey();
  let ok = false;
  try {
    ok = globalShortcut.register(accel, () => {
      captureNow().catch((e) => logger.error("capture", "Capture failed.", logger.errDetail(e)));
    });
  } catch (e) {
    logger.error("capture", `Could not register hotkey "${accel}": ${e.message}`);
    return { ok: false, error: e.message };
  }
  if (!ok) {
    logger.error(
      "capture",
      `The hotkey "${accel}" is already taken by another program. Pick a different one in Settings.`
    );
    return { ok: false, error: `The hotkey "${accel}" is already in use by another program.` };
  }
  registeredAccelerator = accel;
  logger.ok("capture", `Word capture is ON. Press ${accel} to add a selected word.`);
  return { ok: true };
}

// Simulate Ctrl+C to the foreground window via hidden PowerShell. Resolves when
// the keystroke has been sent.
function simulateCopy() {
  return new Promise((resolve) => {
    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^c')",
      ],
      { windowsHide: true }
    );
    ps.on("exit", () => resolve());
    ps.on("error", (e) => {
      logger.error("capture", "Could not run the copy helper.", logger.errDetail(e));
      resolve();
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// v31: the rules for what a selection becomes live in captureText.js (the
// phone app's Paste button uses them too).
const { cleanCandidate, sentenceCandidate } = require("./captureText");

async function captureNow() {
  const previous = clipboard.readText();
  clipboard.writeText(""); // clear so we can detect the new selection reliably

  await simulateCopy();

  // Poll up to ~900ms for the selection to arrive.
  let grabbed = "";
  for (let i = 0; i < 15; i++) {
    await sleep(60);
    const now = clipboard.readText();
    if (now && now.trim()) {
      grabbed = now;
      break;
    }
  }

  // Restore whatever the user had before, regardless of outcome.
  clipboard.writeText(previous);

  if (!grabbed) {
    logger.warn(
      "capture",
      "Hotkey pressed but nothing was selected (or the app blocked the copy)."
    );
    notify("Nothing to add", "Select a word first, then press the hotkey.");
    return;
  }

  const word = cleanCandidate(grabbed);
  if (!word) {
    const sentence = sentenceCandidate(grabbed);
    if (sentence) {
      const r = db.addPendingSentence(sentence, "hotkey");
      if (r === "added") {
        logger.ok("capture", `Captured a sentence into the inbox: "${sentence.slice(0, 60)}…"`);
        notify("Sentence saved", "Open the Inbox and click the word you want to learn.");
      } else {
        notify("Already in inbox", "That sentence is already waiting in your inbox.");
      }
      if (onCaptured) onCaptured(sentence, r);
      return;
    }
    logger.warn("capture", `Ignored a selection that isn't a vocab word: "${grabbed.slice(0, 40)}…"`);
    notify("Not added", "That selection is too long. Select a word, a short phrase, or one sentence.");
    return;
  }

  const result = db.addPendingWord(word, "hotkey");
  if (result === "added") {
    logger.ok("capture", `Captured "${word}" into the inbox.`);
    notify("Added to Vocab inbox", `"${word}" — open the app's Inbox to turn it into a session.`);
  } else if (result === "duplicate") {
    logger.info("capture", `"${word}" is already in the inbox.`);
    notify("Already in inbox", `"${word}" is already waiting in your inbox.`);
  }
  if (onCaptured) onCaptured(word, result);
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: require("./i18n").t(title), body: require("./i18n").t(body), silent: true }).show();
    }
  } catch (e) {
    /* notifications are best-effort */
  }
}

function init(onCapturedCb) {
  onCaptured = onCapturedCb;
  return apply();
}

function teardown() {
  if (registeredAccelerator) globalShortcut.unregister(registeredAccelerator);
  registeredAccelerator = null;
}

module.exports = {
  DEFAULT_HOTKEY,
  init,
  apply,
  teardown,
  getHotkey,
  setHotkey,
  isEnabled,
  setEnabled,
  captureNow,
  _internal: { cleanCandidate, sentenceCandidate },
};
