// Web version of the parts of Electron the app uses. The "main process" runs
// in the same page as the screens; IPC becomes plain function calls.
let readyResolve;
const readyPromise = new Promise((r) => (readyResolve = r));
let bootDone;
const booted = new Promise((r) => (bootDone = r));

const handlers = new Map(); // ipcMain.handle
const mainListeners = new Map(); // ipcMain.on
const rendererListeners = new Map(); // ipcRenderer.on

function add(map, ch, fn) {
  if (!map.has(ch)) map.set(ch, new Set());
  map.get(ch).add(fn);
}
function del(map, ch, fn) {
  if (map.has(ch)) map.get(ch).delete(fn);
}
const clone = (v) => {
  if (v === undefined) return v;
  try {
    return structuredClone(v);
  } catch (e) {
    return JSON.parse(JSON.stringify(v));
  }
};

const ipcMain = {
  handle(ch, fn) {
    handlers.set(ch, fn);
  },
  removeHandler(ch) {
    handlers.delete(ch);
  },
  on(ch, fn) {
    add(mainListeners, ch, fn);
  },
  once(ch, fn) {
    const w = (...a) => {
      del(mainListeners, ch, w);
      fn(...a);
    };
    add(mainListeners, ch, w);
  },
  removeListener(ch, fn) {
    del(mainListeners, ch, fn);
  },
};

const fakeEvent = () => ({ sender: webContents, reply() {} });

const ipcRenderer = {
  async invoke(ch, ...args) {
    await booted;
    const fn = handlers.get(ch);
    if (!fn) throw new Error(`Error invoking remote method '${ch}': No handler registered for '${ch}'`);
    try {
      return clone(await fn(fakeEvent(), ...clone(args)));
    } catch (e) {
      const err = new Error(`Error invoking remote method '${ch}': ${e && e.message ? (e.name || "Error") + ": " + e.message : e}`);
      throw err;
    }
  },
  send(ch, ...args) {
    booted.then(() => {
      const set = mainListeners.get(ch);
      if (set) [...set].forEach((fn) => fn(fakeEvent(), ...clone(args)));
    });
  },
  on(ch, fn) {
    add(rendererListeners, ch, fn);
  },
  removeListener(ch, fn) {
    del(rendererListeners, ch, fn);
  },
};

// One window: the page itself.
const winListeners = new Map();
const webContents = {
  send(ch, payload) {
    const set = rendererListeners.get(ch);
    if (!set) return;
    const p = clone(payload);
    setTimeout(() => [...set].forEach((fn) => fn({}, p)), 0);
  },
  isLoading: () => false,
  isCrashed: () => false,
  setWindowOpenHandler() {},
  on() {},
  once() {},
};
class BrowserWindow {
  constructor() {
    this.webContents = webContents;
    BrowserWindow._all.push(this);
  }
  static getAllWindows() {
    return BrowserWindow._all;
  }
  on(ev, fn) {
    add(winListeners, ev, fn);
  }
  once(ev, fn) {
    add(winListeners, ev, fn);
  }
  removeListener(ev, fn) {
    del(winListeners, ev, fn);
  }
  isDestroyed() {
    return false;
  }
  isMinimized() {
    return false;
  }
  isVisible() {
    return true;
  }
  restore() {}
  show() {}
  focus() {}
  hide() {}
  loadFile() {}
  loadURL() {}
  setMenuBarVisibility() {}
}
BrowserWindow._all = [];

const appListeners = new Map();
const app = {
  isPackaged: true,
  getPath: () => "/data",
  setPath() {},
  getAppPath: () => "/app",
  getVersion: () => "web",
  getName: () => "Vomemocab",
  whenReady: () => readyPromise,
  requestSingleInstanceLock: () => true,
  on(ev, fn) {
    add(appListeners, ev, fn);
  },
  quit() {},
  exit() {},
  relaunch() {
    // Everything is saved first, then the page starts again.
    setTimeout(async () => {
      try {
        if (window.__vmFlush) await window.__vmFlush();
      } catch (e) {
        /* ignore */
      }
      location.reload();
    }, 0);
  },
};

const dialog = {
  async showMessageBox(a, b) {
    const opts = b || a || {};
    if (window.AppDialog && window.AppDialog.show) {
      const r = await window.AppDialog.show(opts);
      return { response: typeof r === "number" ? r : r && typeof r.response === "number" ? r.response : 0 };
    }
    return { response: window.confirm([opts.message, opts.detail].filter(Boolean).join("\n\n")) ? 0 : opts.cancelId || 1 };
  },
  showMessageBoxSync(a, b) {
    const opts = b || a || {};
    return window.confirm([opts.message, opts.detail].filter(Boolean).join("\n\n")) ? 0 : opts.cancelId || 1;
  },
  showErrorBox(title, msg) {
    window.alert(`${title}\n\n${msg}`);
  },
};

const shell = {
  openExternal(url) {
    window.open(url, "_blank", "noopener");
    return Promise.resolve();
  },
};

class Notification {
  static isSupported() {
    return false;
  }
  on() {}
  show() {}
}

// API keys stay on this phone, in the app's own storage.
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(String(s), "utf8"),
  decryptString: (b) => Buffer.from(b).toString("utf8"),
};

const contextBridge = {
  exposeInMainWorld(key, obj) {
    window[key] = obj;
  },
};

module.exports = {
  app,
  BrowserWindow,
  ipcMain,
  ipcRenderer,
  dialog,
  shell,
  Notification,
  safeStorage,
  contextBridge,
  // web boot hooks
  _start: () => readyResolve(),
  _booted: () => bootDone(),
};
