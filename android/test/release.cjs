// The app as people get it (signed with a throwaway key): it opens the live
// address, and opens again without internet.
//   node android/test/release.cjs <folder with unsigned.apk and apksigner.jar> <folder for pictures>
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const [, , dir, out] = process.argv;
fs.mkdirSync(out, { recursive: true });
const PKG = "app.vomemocab";
const run = (cmd, ...a) => execFileSync(cmd, a, { maxBuffer: 1 << 26 });
const sh = (cmd) => run("adb", "shell", cmd).toString().trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pic = (name) => fs.writeFileSync(path.join(out, name), run("adb", "exec-out", "screencap", "-p"));
const screen = () => {
  try {
    sh("uiautomator dump /sdcard/u.xml");
    return sh("cat /sdcard/u.xml");
  } catch (e) {
    return "";
  }
};
const until = async (re) => {
  for (let i = 0; i < 25; i++) {
    if (re.test(screen())) return true;
    await wait(1500);
  }
  return false;
};
let bad = 0;
const say = (ok, text) => (ok || bad++, console.log(ok ? "PASS" : "FAIL", text));
(async () => {
  const key = path.join(dir, "throwaway.jks");
  fs.rmSync(key, { force: true });
  run("keytool", "-genkeypair", "-keystore", key, "-storepass", "throwaway", "-alias", "t", "-keyalg", "RSA", "-keysize", "2048", "-validity", "2", "-dname", "CN=Test");
  const apk = path.join(dir, "test-signed.apk");
  run("java", "-jar", path.join(dir, "apksigner.jar"), "sign", "--ks", key, "--ks-pass", "pass:throwaway", "--out", apk, path.join(dir, "unsigned.apk"));
  try {
    run("adb", "uninstall", PKG);
  } catch (e) {
    /* it was not there */
  }
  run("adb", "install", apk);
  sh("settings put global hide_error_dialogs 1");
  for (let i = 0; i < 6; i++) {
    // (a message of another app of the slow test phone)
    const m = /text="(?:Close app|Wait)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(screen());
    if (!m) break;
    sh(`input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`);
    await wait(2500);
  }
  sh("logcat -c");
  sh(`am start -W -n ${PKG}/.MainActivity`);
  say(await until(/Welcome to Vomemocab|Willkommen/), "the app opens the live pages");
  pic("release-1.png");
  await wait(6000); // (the pages are kept for the time without internet)
  sh(`am force-stop ${PKG}`);
  sh("cmd connectivity airplane-mode enable");
  await wait(2500);
  sh(`am start -W -n ${PKG}/.MainActivity`);
  say(await until(/Welcome to Vomemocab|Willkommen|Today|Heute/), "it opens without internet too");
  pic("release-2.png");
  sh("cmd connectivity airplane-mode disable");
  // (other apps on the test phone crash now and then; only ours counts)
  const log = sh("logcat -d -b crash,main,system | grep -E -A12 'Process: app.vomemocab|ANR in app.vomemocab|>>> app.vomemocab' || true");
  say(!log, "no crash");
  if (log) console.log(log.slice(0, 5000));
  console.log(bad ? `${bad} problems` : "The app for people works.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", String(e.stack || e).slice(0, 1200));
  process.exit(1);
});
