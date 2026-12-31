// Keeps the phone app on the phone, so it opens without internet. Every version
// has its own box of files. The box of a new version is filled completely, then
// it replaces the old one (start.js asks for it when the app is opened).
//
// Files that did not change are taken from the old box, and what was fetched
// before an interruption is kept, so an update is small and gets finished.
// Every fetched file is compared with its fingerprint: versions never mix.
// The IPA dictionary parts are saved the first time they are used.
const VERSION = "__VERSION__";
const CACHE = "vomemocab-" + VERSION;
const FILES = __FILES__; // file -> fingerprint
const LIST = "files.json";

const others = async () => (await caches.keys()).filter((k) => k.startsWith("vomemocab-") && k !== CACHE && k !== "vomemocab-ipa");

async function fingerprint(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d.slice(0, 8), (x) => x.toString(16).padStart(2, "0")).join("");
}
async function tell(done, all) {
  for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) c.postMessage({ vm: "files", done, all });
}

async function getFile(file, print) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(new Request(`${file}?v=${print}`, { cache: "no-store" }));
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      const bytes = await r.arrayBuffer();
      if ((await fingerprint(bytes)) !== print) throw new Error(`${file}: not this version`);
      return new Response(bytes, { headers: { "content-type": r.headers.get("content-type") || "application/octet-stream" } });
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
}

async function fill() {
  const box = await caches.open(CACHE);
  const old = [];
  for (const k of await others()) {
    const c = await caches.open(k);
    const list = await c.match(LIST);
    if (list) old.push({ c, list: await list.json() });
  }
  const names = Object.keys(FILES);
  let done = 0;
  const one = async (file) => {
    if (!(await box.match(file))) {
      let same = null;
      for (const o of old) if (!same && o.list[file] === FILES[file]) same = await o.c.match(file);
      await box.put(file, same || (await getFile(file, FILES[file])));
    }
    await tell(++done, names.length);
  };
  const queue = names.slice();
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (queue.length) await one(queue.shift());
    })
  );
  await box.put(LIST, new Response(JSON.stringify(FILES), { headers: { "content-type": "application/json" } }));
}

// Pages from before version 50 don't notice a version that waits, when their
// question to the server got no answer. For them it takes over by itself, and
// they ask the user (they hear "controllerchange").
const NOTICED_FROM = "2026-12-31T15";
const oldPages = async () => (await others()).some((k) => k.slice(10) < NOTICED_FROM);

async function install() {
  await fill();
  if (!(await oldPages())) return;
  await new Promise((r) => setTimeout(r, 1500)); // (they may still be loading)
  self.skipWaiting();
}
self.addEventListener("install", (e) => e.waitUntil(install()));
// The page says when: it must not be fetching files from the old worker any more.
// Pages from before version 48 ask while they are still loading, so they get a moment.
self.addEventListener("message", (e) => {
  if (!e.data || e.data.vm !== "go") return;
  if (e.data.loaded) self.skipWaiting();
  else e.waitUntil(new Promise((r) => setTimeout(r, 1500)).then(() => void self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    others()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // AI services: straight to the network
  if (/\/(admin[^/]*|version\.json|sw\.js)$/.test(url.pathname)) return; // always from the server
  if (url.pathname.includes("/ipa/")) {
    e.respondWith(
      caches.open("vomemocab-ipa").then((c) =>
        c.match(e.request).then(
          (hit) =>
            hit ||
            fetch(e.request).then((r) => {
              if (r.ok) c.put(e.request, r.clone());
              return r;
            })
        )
      )
    );
    return;
  }
  const req = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(req, { ignoreSearch: true }))
      .then((hit) => hit || fetch(e.request))
  );
});
