// System-tray presence so word-capture keeps working when the window is closed.

const { Tray, Menu, nativeImage } = require("electron");
const { t } = require("./i18n"); // v27
const path = require("path");
const capture = require("./capture");

let tray = null;

function iconImage() {
  const img = nativeImage.createFromPath(path.join(__dirname, "assets", "tray.png"));
  return img.isEmpty() ? undefined : img;
}

let todayHandler = null;

function build({ onOpen, onQuit, onToday }) {
  if (tray) return tray;
  todayHandler = onToday || null;
  tray = new Tray(iconImage() || nativeImage.createEmpty());
  tray.setToolTip("Vomemocab");
  tray.on("double-click", onOpen);
  refresh({ onOpen, onQuit });
  return tray;
}

// Rebuild the context menu (call after the capture on/off state changes).
function refresh({ onOpen, onQuit }) {
  if (!tray) return;
  const enabled = capture.isEnabled();
  const hotkey = capture.getHotkey().replace("CommandOrControl", "Ctrl");
  const menu = Menu.buildFromTemplate([
    { label: t("Open Vomemocab"), click: onOpen },
    ...(todayHandler ? [{ label: t("Start today's practice"), click: todayHandler }] : []),
    { type: "separator" },
    {
      label: `${t("Word capture:")} ${t(enabled ? "ON" : "OFF")}  (${hotkey})`,
      type: "checkbox",
      checked: enabled,
      click: () => {
        capture.setEnabled(!enabled);
        refresh({ onOpen, onQuit });
      },
    },
    { type: "separator" },
    { label: t("Quit Vomemocab"), click: onQuit },
  ]);
  tray.setContextMenu(menu);
}

function destroy() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

module.exports = { build, refresh, destroy };
