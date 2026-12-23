// Keeps the phone app working offline. The app's files are saved on install;
// the IPA dictionary parts are saved the first time they are used. A new
// version replaces the old files; the page then restarts or asks (web.js).
const VERSION = "__VERSION__";
const CACHE = "vomemocab-" + VERSION;
const FILES = __FILES__;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("vomemocab-") && k !== CACHE && k !== "vomemocab-ipa").map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // AI services: straight to the network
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
  // Saved copies first, so every file comes from the same version. A newer
  // version is fetched in the background; web.js then switches to it.
  // Other pages (the owner's key page) always come from the network.
  if (/\/admin[^/]*$/.test(url.pathname)) return;
  const req = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
