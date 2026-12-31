// The study sheets, in a real browser window (version 50):
//   node test/sheets.cjs dist [webkit]
// A tapped sheet must be seen at once: its first card stands on the screen
// without scrolling, one word at a time, with "Next" always at the same place.
// Only invented words and sentences.
const http = require("http");
const fs = require("fs");
const path = require("path");
const playwright = require("playwright");
const dist = path.resolve(process.argv[2] || "dist");
const engine = process.argv[3] || "chromium";
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => {
  const f = path.join(dist, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  fs.readFile(f, (e, x) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": T[path.extname(f)] || "application/octet-stream" }), r.end(x))));
});
let bad = 0;
const say = (ok, text, more = "") => {
  if (!ok) bad++;
  console.log(ok ? "PASS" : "FAIL", text, ok ? "" : JSON.stringify(more).slice(0, 500));
};
const SIZES = { phone: { width: 390, height: 844 }, small: { width: 360, height: 600 }, pc: { width: 1240, height: 860 } };

// Eight sessions; the fifth has no sheet yet. The second word of a sheet is a core card.
function invent() {
  const words = ["harbour", "lantern", "to drift", "sturdy", "ferry", "to anchor", "tide", "gull", "to mend", "rope", "misty", "compass"];
  const entry = (w) => ({
    word: w,
    partsOfSpeech: ["noun"],
    register: "neutral",
    memoryHook: `Think of the old picture when you read this word: a boat, a storm and somebody who waits.`,
    mainMeanings: [1, 2].map((i) => ({ partOfSpeech: "noun", meaning: `the ${i === 1 ? "first" : "second"} meaning, told in one plain line`, example: "The people of the village met there every single evening." })),
    collocations: [1, 2, 3].map((i) => ({ phrase: `a phrase number ${i}`, meaning: "what the phrase says", example: "They used the phrase in a letter to a friend." })),
    prepositions: [{ correctForm: "near the shore", example: "They live near the shore.", commonMistake: "not: near to shore" }],
    otherForms: [{ form: "another form", note: "an adjective" }],
    criticalNotes: ["Only used in stories."],
    connections: ["Close to a word that you know."],
  });
  const stages = Object.fromEntries(words.map((w, i) => [w, { wordId: i + 1, unlocked: i !== 1, context: "They reached it before the storm.", source: "A short story", nextReview: "2020-01-01T10:00:00Z" }]));
  const list = Array.from({ length: 8 }, (_x, i) => ({ id: 900 + i, name: i === 1 ? "A story of the sea, with a name that is much too long for one line" : `Session ${i + 1}`, word_count: 3 + i, has_sheet: i === 4 ? 0 : 1, created_at: "2026-01-05T10:00:00Z" }));
  window.api.listSessions = async () => list;
  window.api.sheetBySession = async (id) => (id === 904 ? null : { id, session_id: id, created_at: "2026-01-05T10:00:00Z", model_id: "a-model", stages, entries: words.slice(0, 3 + (id - 900)).map(entry) });
  window.api.regenerateSheet = async () => ({ ok: true });
  window.api.getSheetNotes = async () => "";
}

(async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const br = await playwright[engine].launch();
  for (const size of ["phone", "small", "pc"]) {
    const mob = size !== "pc";
    const ctx = await br.newContext({ viewport: SIZES[size], locale: "en-GB", isMobile: mob, hasTouch: mob, serviceWorkers: "block" });
    await ctx.route("https://*.supabase.co/**", (rt) => rt.abort());
    await ctx.addInitScript(() => localStorage.setItem("vmTutorial", "1"));
    const p = await ctx.newPage();
    p.on("pageerror", (e) => say(false, `${size}: no error in the page`, String(e)));
    await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
    await p.waitForFunction(() => typeof App !== "undefined" && window.LANG && document.querySelector("#tabs .tab-btn") && document.querySelector("#view-root > *"), null, { timeout: 25000 });
    await p.evaluate(async () => window.FirstStart && FirstStart.isOpen() && document.querySelector(".fs").remove());
    await p.evaluate(invent);
    const press = (sel, n = 0) => (mob ? p.locator(sel).nth(n).tap() : p.locator(sel).nth(n).click());
    await p.evaluate(() => App.navigate("sheets"));
    await p.waitForSelector("#session-list .list-item");

    // what stands on the screen, not behind the menu or outside
    const look = () =>
      p.evaluate(() => {
        const free = (sel) => {
          const e = [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length);
          if (!e) return null;
          const r = e.getBoundingClientRect();
          const at = (y) => document.elementFromPoint(r.left + Math.min(20, r.width / 2), y);
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), seen: r.top >= 0 && r.bottom <= innerHeight && e.contains(at(r.top + 5)) && e.contains(at(r.bottom - 5)) };
        };
        const root = document.getElementById("view-root");
        const cards = [...document.querySelectorAll(".sheet-entry")].filter((x) => x.getClientRects().length);
        return {
          words: cards.map((c) => c.dataset.word),
          word: free(".sheet-entry .entry-full .sheet-word, .sheet-entry .entry-core .sheet-word"),
          first: free(".sheet-section"),
          next: free(".st-next"),
          back: free("#sheet-back"),
          name: free(".st-name"),
          list: !!document.querySelector("#session-list .list-item").getClientRects().length,
          count: (document.querySelector(".st-count") || {}).textContent,
          top: Math.round(root.scrollTop),
          wide: root.scrollWidth - root.clientWidth,
          outside: [...document.querySelectorAll("#sheet-detail *")].filter((x) => x.getClientRects().length && x.getBoundingClientRect().right > document.querySelector("#sheet-detail").getBoundingClientRect().right).length,
        };
      });

    if (!mob) {
      await press("#session-list .list-item", 1);
      await p.waitForSelector(".sheet-entry");
      const s = await look();
      say(s.list && s.words.length === 4 && s.word.seen && !s.next && !s.back, "pc: the list and the whole sheet stand side by side", s);
      say((await p.locator("#session-list .sel").count()) === 1, "pc: the list shows which sheet is open");
      await ctx.close();
      continue;
    }

    await p.evaluate(() => (document.getElementById("view-root").scrollTop = 120));
    const before = await p.evaluate(() => document.getElementById("view-root").scrollTop);
    await press("#session-list .list-item", 5);
    await p.waitForSelector(".sheet-entry.cur");
    await p.waitForTimeout(150);
    let s = await look();
    const place = s.next;
    say(!s.list && s.top === 0 && s.word.seen && s.first.top < SIZES[size].height * 0.6, `${size}: a tapped sheet opens at its first card, without scrolling`, s);
    say(s.words.join() === "harbour" && s.count === "1 / 8", `${size}: one word at a time`, s);
    say(s.next.seen && s.back.seen && s.name.seen, `${size}: Next, back and the name can be pressed and read`, s);
    say(s.wide <= 0 && s.outside === 0, `${size}: nothing is wider than the card`, s);

    // a long card is scrolled; the buttons stay
    await p.evaluate(() => (document.getElementById("view-root").scrollTop = 300));
    await p.waitForTimeout(100);
    s = await look();
    say(s.next.seen && s.back.seen && s.next.top === place.top, `${size}: they stay there while a long card is scrolled`, s);
    await press(".st-next");
    s = await look();
    // (a pressed button moves by a pixel or two)
    say(s.words.join() === "lantern" && s.top === 0 && s.word.seen && Math.abs(s.next.top - place.top) < 5, `${size}: Next shows the start of the next word, and stays under the finger`, { was: place.top, s });
    await press(".st-words button", 0);
    await press(".st-all");
    say(await p.evaluate(() => [...document.querySelectorAll(".sheet-entry.cur .qa-a")].every((x) => x.getClientRects().length)), `${size}: "Show all" opens every answer`);
    await press(".st-words button", 8);
    s = await look();
    say(!s.words.length && !s.next?.seen && (await p.locator("#sheet-notes").isVisible()) && (await p.locator("#btn-regen").isVisible()), `${size}: the notes and "Regenerate" come last`, s);

    // coming back to the page, and back to the list
    await p.evaluate(() => App.navigate("today"));
    await p.evaluate(() => App.navigate("sheets"));
    await p.waitForSelector(".st-notes.cur");
    say(true, `${size}: the page opens again where it was`);
    say(size === "small" ? await p.evaluate(() => (window.__vmBack ? window.__vmBack() : (document.querySelector("#sheet-back").click(), true))) : (await press("#sheet-back"), true), `${size}: back`);
    s = await look();
    say(s.list && !s.words.length, `${size}: back leads to the list`, s);
    await press("#session-list .list-item", 7);
    await p.waitForSelector(".sheet-entry.cur");
    await press("#sheet-back");
    say((await look()).top > 0 || before === 0, `${size}: the list is where it was`);

    // no sheet yet, one that is being written, and an error
    await press("#session-list .list-item", 4);
    await p.waitForSelector("#sheet-detail #btn-regen");
    s = await look();
    say(s.back.seen && !s.next && (await p.locator("#btn-regen").isVisible()), `${size}: a session without a sheet can get one`, s);
    await press("#btn-regen");
    await p.waitForSelector("#sheet-detail .ai-wait");
    await p.evaluate(() => window.dispatchEvent(new CustomEvent("app:sheet-error", { detail: { sessionId: 904, error: "No answer." } })));
    say(await p.locator("#sheet-detail .banner.error").isVisible(), `${size}: an error is shown there`);

    // from the Words page
    await p.evaluate(() => App.navigate("words"));
    await p.evaluate(() => {
      App.state.openSheet = 902;
      App.navigate("sheets");
    });
    await p.waitForSelector(".sheet-entry.cur");
    s = await look();
    say(s.words.join() === "harbour" && s.count === "1 / 5" && s.word.seen, `${size}: a sheet opened from Words shows its first card too`, s);
    await ctx.close();
  }
  await br.close();
  srv.close();
  console.log(bad ? `\n${bad} problems.` : "\nThe study sheets work.");
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error("STOPPED", String(e.stack || e).slice(0, 1500));
  process.exit(1);
});
