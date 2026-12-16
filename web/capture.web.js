// Web version: there is no system-wide copy hotkey on a phone. Words come in
// through the Inbox's Paste button or a Shortcut link (?add=...).
module.exports = {
  DEFAULT_HOTKEY: "",
  init() {},
  apply() {},
  teardown() {},
  getHotkey: () => "",
  setHotkey: () => ({ ok: false, error: "Not available on the phone." }),
  isEnabled: () => false,
  setEnabled() {},
  captureNow() {},
  _internal: {},
};
