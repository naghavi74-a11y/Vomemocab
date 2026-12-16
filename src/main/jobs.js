// Single-flight job manager for long-running AI operations.
//
// Rules the user asked for:
//  1. A running process keeps running no matter which tab is open — it lives
//     here in the main process, and its result is broadcast when done.
//  2. Only ONE AI operation may run at a time. Attempting to start another
//     surfaces a warning naming the process that is still running.

let current = null; // { type, label, startedAt }
let broadcastFn = null;

function setBroadcast(fn) {
  broadcastFn = fn;
}

function emit() {
  if (broadcastFn) {
    try {
      broadcastFn("job:update", current);
    } catch (e) {
      /* window may be closing */
    }
  }
}

function isBusy() {
  return current !== null;
}

function getCurrent() {
  return current;
}

/** Start a job. Throws (with .busyJob) if one is already running. */
function begin(type, label) {
  if (current) {
    const err = new Error(`Another process is still running: ${current.label}`);
    err.busyJob = current;
    throw err;
  }
  current = { type, label, startedAt: new Date().toISOString() };
  emit();
  return current;
}

function end() {
  current = null;
  emit();
}

module.exports = { setBroadcast, isBusy, getCurrent, begin, end };
