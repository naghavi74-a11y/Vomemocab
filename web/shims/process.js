// Web version of Node's "process" (only what the app and its libraries read).
const listeners = {};
export const process = {
  platform: "web",
  env: {},
  versions: {},
  version: "",
  argv: [],
  type: "renderer",
  resourcesPath: "/app",
  cwd: () => "/",
  nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
  on(ev, fn) {
    (listeners[ev] = listeners[ev] || []).push(fn);
    return process;
  },
  once(ev, fn) {
    return process.on(ev, fn);
  },
  off() {
    return process;
  },
  removeListener() {
    return process;
  },
  emitWarning() {},
  exit() {},
  memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0 }),
  hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
  uptime: () => performance.now() / 1000,
};
export { Buffer } from "buffer";
