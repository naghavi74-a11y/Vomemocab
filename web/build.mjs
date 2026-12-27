// Builds the phone app (PWA) from the same src/ as the PC app.
//   node web/build.mjs [outDir]       (default: web/dist)
// Needs: esbuild, sql.js, path-browserify, buffer, @anthropic-ai/sdk, openai
import * as esbuild from "esbuild";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const out = path.resolve(process.argv[2] || path.join(here, "dist"));
const nodePaths = [path.join(here, "node_modules"), path.join(root, "node_modules"), ...(process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean)];
const req = createRequire(path.join(nodePaths.find((p) => fs.existsSync(path.join(p, "sql.js"))) || root, "x.js"));

const S = (f) => path.join(here, "shims", f);
const alias = {
  electron: S("electron.js"),
  "node:sqlite": S("sqlite.js"),
  fs: S("fs.js"),
  "node:fs": S("fs.js"),
  path: req.resolve("path-browserify"),
  "node:path": req.resolve("path-browserify"),
  child_process: S("empty.js"),
  crypto: S("empty.js"),
  "node:crypto": S("empty.js"),
  os: S("empty.js"),
};
const mainDir = path.join(root, "src", "main");
const swap = {
  [path.join(mainDir, "pronunciation")]: path.join(here, "pronunciation.web.js"),
  [path.join(mainDir, "capture")]: path.join(here, "capture.web.js"),
  [path.join(mainDir, "tray")]: path.join(here, "tray.web.js"),
  [path.join(mainDir, "seed", "chatHistory")]: S("noseed.js"),
};

const webPlugin = {
  name: "vomemocab-web",
  setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      if (alias[a.path]) return { path: alias[a.path] };
      if (a.path.startsWith(".") && a.resolveDir) {
        const abs = path.resolve(a.resolveDir, a.path).replace(/\.js$/, "");
        if (swap[abs]) return { path: swap[abs] };
      }
      return undefined;
    });
    // Node's __dirname, as the app's files expect it ("/app/src/main").
    b.onLoad({ filter: /[\\/]src[\\/].*\.js$/ }, (a) => {
      const rel = path.relative(root, path.dirname(a.path)).split(path.sep).join("/");
      const code = fs.readFileSync(a.path, "utf8");
      return { contents: `var __dirname = "/app/${rel}", __filename = "/app/${rel}/${path.basename(a.path)}";\n${code}`, loader: "js" };
    });
  },
};

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(here, "core-entry.js")],
  bundle: true,
  outfile: path.join(out, "core.js"),
  format: "iife",
  platform: "browser",
  target: ["safari15"],
  nodePaths,
  inject: [S("process.js")],
  define: { global: "globalThis" },
  plugins: [webPlugin],
  minify: true,
  sourcemap: false,
  logLevel: "warning",
});

// ---- the screens: renderer/ as it is, plus core.js and the web shell ----
const rdir = path.join(root, "src", "renderer");
function copyDir(src, dst, skip = () => false) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (skip(s, e)) continue;
    if (e.isDirectory()) copyDir(s, d, skip);
    else fs.copyFileSync(s, d);
  }
}
copyDir(rdir, out, (s, e) => e.name === "sheet-window.html" || e.name === "sheet-window.js");

let html = fs.readFileSync(path.join(rdir, "index.html"), "utf8");
const CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; " +
  "media-src 'self' data: blob:; connect-src 'self' https: http:; worker-src 'self'; manifest-src 'self'";
html = html.replace(/<meta[^>]+Content-Security-Policy[^>]+>/i, `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
html = html.replace(/<meta name="viewport"[^>]*>/i, "");
const head = `
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="apple-mobile-web-app-title" content="Vomemocab" />
    <meta name="theme-color" content="#FFFFFF" />
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="apple-touch-icon" href="icons/icon-180.png" />
    <link rel="icon" href="icons/icon-192.png" />
    <link rel="stylesheet" href="web.css" />
    <script src="start.js"></script>
    <script src="android.js"></script>`;
html = html.replace(/<\/title>/i, (m) => `${m}${head}`);
html = html.replace(/(<script\s+src="[^"]+"><\/script>)/i, `<script src="core.js"></script>\n    $1`);
html = html.replace(/<\/body>/i, `    <script src="web.js"></script>\n  </body>`);
html = html.replace("<html", '<html class="is-web"');
fs.writeFileSync(path.join(out, "index.html"), html);

fs.copyFileSync(req.resolve("sql.js/dist/sql-wasm-browser.wasm"), path.join(out, "sql-wasm.wasm"));
for (const f of ["start.js", "android.js", "web.css", "web.js", "manifest.webmanifest", "sw.js"]) {
  if (fs.existsSync(path.join(here, "public", f))) fs.copyFileSync(path.join(here, "public", f), path.join(out, f));
}
if (fs.existsSync(path.join(here, "public", "icons"))) copyDir(path.join(here, "public", "icons"), path.join(out, "icons"));

// ---- v32: the owner's AI-key page (admin.html) and the account server's address ----
const cloud = req(path.join(root, "src", "main", "cloudConfig.js"));
fs.writeFileSync(path.join(out, "admin-config.js"), `window.VOMEMOCAB_CLOUD = ${JSON.stringify({ url: cloud.url, anonKey: cloud.anonKey })};\n`);
// v36: the app's own AI instructions for the panel's "AI setup" page, as learners of each language get them.
{
  const Module = req("node:module");
  const load = Module._load;
  const nowhere = path.join(os.tmpdir(), "vomemocab-build");
  fs.mkdirSync(nowhere, { recursive: true });
  Module._load = (r, ...a) => (r === "electron" ? { app: { getPath: () => nowhere } } : load(r, ...a));
  const lang = req(path.join(mainDir, "lang.js"));
  const { DEFAULTS, LABELS } = req(path.join(mainDir, "promptTexts.js"));
  const texts = {};
  // (the lines of a paragraph are joined: in the panel the text box wraps them)
  const joined = (t) => t.split("\n").reduce((all, line, i, lines) => all + (i && lines[i - 1].length >= 60 && /^[^\s\-*•\d#]/.test(line) ? " " : i ? "\n" : "") + line, "");
  for (const code of ["en", "de"]) {
    lang.setActive(code);
    texts[code] = Object.keys(DEFAULTS).map((key) => ({ key, label: lang.adaptText(LABELS[key]), text: joined(lang.adaptText(DEFAULTS[key])) }));
  }
  Module._load = load;
  fs.writeFileSync(path.join(out, "admin-prompts.js"), `window.VOMEMOCAB_PROMPTS = ${JSON.stringify(texts)};\n`);
}
for (const f of ["admin.html", "admin.js", "admin.css"]) fs.copyFileSync(path.join(here, "admin", f), path.join(out, f));

// ---- IPA dictionaries, split by first letter ----
const IPA = { "en_UK.txt": "en_UK", "en_US.txt": "en_US", "de.txt": "de" };
const ipaSrc = path.join(root, "vendor", "ipa");
for (const [file, dir] of Object.entries(IPA)) {
  const p = path.join(ipaSrc, file);
  if (!fs.existsSync(p)) continue;
  const parts = {};
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    if (tab < 1) continue;
    const c = line.slice(0, tab).trim().toLowerCase().charAt(0);
    const k = /[a-z]/.test(c) ? c : "_";
    (parts[k] = parts[k] || []).push(line);
  }
  fs.mkdirSync(path.join(out, "ipa", dir), { recursive: true });
  for (const [k, lines] of Object.entries(parts)) fs.writeFileSync(path.join(out, "ipa", dir, `${k}.txt`), lines.join("\n"));
}

// ---- offline cache list for the service worker ----
// The version is the time of the build. start.js compares it with version.json.
const stamp = new Date().toISOString();
{
  const start = path.join(out, "start.js");
  fs.writeFileSync(start, fs.readFileSync(start, "utf8").replace("__VERSION__", stamp));
  fs.writeFileSync(path.join(out, "version.json"), JSON.stringify({ build: stamp, version: req(path.join(mainDir, "version.js")) }));
}
const files = [];
(function walk(d, rel = "") {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (r === "ipa") continue; // fetched when needed, then kept
      walk(path.join(d, e.name), r);
    } else if (r !== "sw.js" && r !== "version.json" && !r.startsWith("admin")) files.push(r);
  }
})(out);
const sw = path.join(out, "sw.js");
const print = (f) => crypto.createHash("sha256").update(fs.readFileSync(path.join(out, f))).digest("hex").slice(0, 16);
const list = { "./": print("index.html"), ...Object.fromEntries(files.map((f) => [f, print(f)])) };
if (fs.existsSync(sw)) {
  fs.writeFileSync(sw, fs.readFileSync(sw, "utf8").replace("__FILES__", JSON.stringify(list)).replace("__VERSION__", stamp));
}
console.log(`Built ${files.length} files into ${out}`);
