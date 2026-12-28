// The app's real main program without a window (a helper for tests, not a test):
// its functions are called the way the pages call them, the clock can be moved,
// and the AI is a function of the test.
//   const app = await require("./app.cjs")({ start: new Date(2026, 0, 5, 19), ai: (request) => answer });
//   await app.call("exam:submit", { … }); await app.event("exam:graded");
const Module = require("module");
const fs = require("fs");
const os = require("os");
const path = require("path");

const SRC = path.join(__dirname, "..", "..", "src", "main");
const RealDate = Date;

module.exports = async function startApp({ start = new Date(2026, 0, 5, 19), ai: brain = () => ({}), seed = 7, voice = true, dir } = {}) {
  const tmp = dir || fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-app-"));
  let now = start.getTime();
  global.Date = class extends RealDate {
    constructor(...a) {
      if (a.length) super(...a);
      else super(now);
    }
    static now() {
      return now;
    }
  };
  let s = seed;
  const random = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  Math.random = random;

  const handlers = new Map();
  const waiting = []; // { channel, resolve }
  const events = [];
  const listeners = new Map();
  const heard = (channel) => listeners.get(channel) || [];
  const noop = () => {};
  const send = (channel, payload) => {
    events.push({ channel, payload });
    // A question of the app is answered with its second button ("Delete everything").
    if (channel === "ui:dialog") setTimeout(() => heard("ui:dialog-reply").forEach((fn) => fn({}, payload.id, 1)));
    for (const w of waiting.filter((x) => x.channel === channel)) {
      waiting.splice(waiting.indexOf(w), 1);
      w.resolve(payload);
    }
  };
  const win = () => ({ setMenuBarVisibility: noop, loadFile: noop, on: noop, once: noop, removeListener: noop, isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, show: noop, focus: noop, restore: noop, hide: noop, webContents: { send, setWindowOpenHandler: noop, once: noop, on: noop, isLoading: () => false, isCrashed: () => false } });
  const electron = {
    app: { getPath: () => tmp, setPath: noop, getVersion: () => "test", isPackaged: false, on: noop, getAppPath: () => tmp, requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), quit: noop, relaunch: noop, exit: noop },
    safeStorage: { isEncryptionAvailable: () => false },
    ipcMain: { handle: (c, fn) => handlers.set(c, fn), on: (c, fn) => listeners.set(c, [...heard(c), fn]), removeListener: (c, fn) => listeners.set(c, heard(c).filter((x) => x !== fn)) },
    BrowserWindow: Object.assign(function () { return win(); }, { getAllWindows: () => [] }),
    dialog: { showMessageBox: async () => ({ response: 1 }), showMessageBoxSync: () => 1 },
    shell: {},
    globalShortcut: { register: () => true, unregister: noop, unregisterAll: noop },
    clipboard: {},
    Tray: class { setToolTip() {} on() {} setContextMenu() {} destroy() {} },
    Menu: { buildFromTemplate: () => ({}) },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false }), createEmpty: () => ({}) },
    Notification: Object.assign(class { on() {} show() {} }, { isSupported: () => false }),
  };
  const load = Module._load;
  Module._load = function (id, ...rest) {
    if (id === "electron") return electron;
    try {
      return load.call(this, id, ...rest);
    } catch (e) {
      if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {}; // the AI companies' packages
      throw e;
    }
  };

  const m = (name) => require(path.join(SRC, `${name}.js`));
  const ai = m("aiService");
  const asked = [];
  let on = true;
  ai.isConfigured = () => on;
  ai.getConfig = () => ({ configured: on, providerId: "test", modelId: "test-model" });
  ai.checkConnection = async () => ({ connected: on });
  ai.loadFromStorage = () => false;
  ai.callJson = async (r) => {
    asked.push(r);
    const a = await brain(r);
    if (a instanceof Error) throw a;
    return a;
  };
  m("main");
  await new Promise((r) => setTimeout(r, 20));
  m("today")._internal.setAudioAvailable(voice);

  const app = {
    dir: tmp,
    m,
    asked,
    random,
    events,
    ai: (yes) => (on = yes),
    /** What a page asks for; the answer is a copy, as it is there. */
    call: async (channel, ...args) => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`No handler for ${channel}`);
      const r = await fn({}, ...args);
      return r === undefined ? r : JSON.parse(JSON.stringify(r));
    },
    /** The next message of this kind to the pages (or the last one, if it came already). */
    event: (channel) => new Promise((resolve) => waiting.push({ channel, resolve })),
    now: () => now,
    wait: (ms) => (now += ms),
    /** The next day, at this hour. */
    nextDay: (hour = 19, days = 1) => {
      const d = new RealDate(now);
      d.setDate(d.getDate() + days);
      d.setHours(hour, 0, 0, 0);
      now = d.getTime();
    },
  };
  return app;
};
