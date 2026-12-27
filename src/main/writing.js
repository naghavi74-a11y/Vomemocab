// v39: one way of marking for everything the learner writes (Today, study
// sheets, exams, weekly tasks).
//
// The AI returns a list of mistakes: the wrong words, the right words, the rule.
// Nothing else counts. The app itself finds each one in the text, builds the
// corrected text from the list, and has every entry checked by a second request
// that is not told which version is the learner's. What does not pass is dropped.
// So the list, the corrected text, the study sheets and the exams always agree.
//
// A text that was checked is kept (checked_texts). Written again, it gets the same
// result; questions are built from it, with all its other mistakes corrected.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const topics = require("./topics");
const logger = require("./logger");

const ASPECTS = ["meaning", "preposition", "collocation", "form", "register"];
const clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);

// ------------------------------------------------------------ the list of mistakes

/** The JSON form of "mistakes" in every marking request. */
function mistakeSchema(desc) {
  return {
    type: "array",
    description: desc || "every real mistake in the learner's text, in the order of the text; empty array if there is none",
    items: {
      type: "object",
      properties: {
        wrong: { type: "string", description: "the wrong words, copied exactly from the text; enough words to be found only once" },
        right: { type: "string", description: "the words that must stand there instead" },
        rule: { type: "string", description: "the rule behind it, one short sentence to the learner" },
        topic: { type: "string", enum: topics.ids() },
        word: { type: "string", description: "the target word, when the mistake is about how that word is used; otherwise empty" },
        aspect: { type: "string", enum: ["none", ...ASPECTS], description: "only with word; otherwise none" },
        newWord: { type: "string", description: "topic word_choice only: the word the learner needed; otherwise empty" },
      },
      required: ["wrong", "right", "rule", "topic", "word", "aspect", "newWord"],
      additionalProperties: false,
    },
  };
}

/** A marking instruction plus the shared part: how mistakes are listed, and the topics. */
const system = (key) => `${prompts.getPrompt(key)}\n\n${prompts.getPrompt("writing_mistakes")}\n\n${topics.text()}`;

// ------------------------------------------------------------ finding the words in the text

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isWordChar = (c) => /[\p{L}\p{N}]/u.test(c || "");
function pattern(wrong, flags) {
  const w = String(wrong).trim();
  const body = esc(w)
    .replace(/\s+/g, "\\s+")
    .replace(/['’‘]/g, "['’‘]")
    .replace(/["“”]/g, '["“”]');
  return new RegExp(`${isWordChar(w[0]) ? "(?<![\\p{L}\\p{N}])" : ""}${body}${isWordChar(w[w.length - 1]) ? "(?![\\p{L}\\p{N}])" : ""}`, flags);
}
/** Every place of these words in the text: [[start, end], …]. */
function places(text, wrong) {
  if (!String(wrong || "").trim()) return [];
  for (const flags of ["gu", "giu"]) {
    const found = [...String(text).matchAll(pattern(wrong, flags))].map((m) => [m.index, m.index + m[0].length]);
    if (found.length) return found;
  }
  return [];
}
const has = (text, words) => places(text, words).length > 0;

/** Where a word stands in the text, in any of its forms. */
function formAt(text, word) {
  const parts = String(word || "").replace(/\(.*?\)/g, "").trim().replace(/^(to|a|an|the) (?=\S)/i, "").split(/\s+/);
  const end = parts.pop() || "";
  if (!end) return null;
  const stem = end.length > 5 ? end.slice(0, -2) : end.length > 3 ? end.replace(/[ey]$/i, "") : end;
  const m = new RegExp(`(?<![\\p{L}\\p{N}])${[...parts, stem].map(esc).join("\\s+")}\\p{L}*`, "iu").exec(String(text || ""));
  return m ? [m.index, m.index + m[0].length] : null;
}

/** The AI's list, cleaned: only entries whose words are really in the text, none twice. */
function locate(text, raw) {
  const t = String(text || "");
  const out = [];
  for (const x of Array.isArray(raw) ? raw : []) {
    const wrong = clip(x && x.wrong, 300);
    const right = clip(x && x.right, 300);
    if (!wrong || !right || wrong === right) continue;
    const at = places(t, wrong).find(([a, b]) => !out.some((y) => a < y.end && y.start < b));
    if (!at) continue;
    const topic = topics.get(x.topic) ? x.topic : "other";
    const word = clip(x.word, 80);
    out.push({
      start: at[0],
      end: at[1],
      wrong: t.slice(at[0], at[1]),
      right,
      rule: clip(x.rule, 400),
      topic,
      word,
      aspect: word ? (ASPECTS.includes(x.aspect) ? x.aspect : "form") : "",
      newWord: topic === "word_choice" ? clip(x.newWord, 60) : "",
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

const live = (edits) => (edits || []).filter((e) => !e.no);

/** The text with these mistakes corrected. */
function apply(text, edits) {
  let out = "";
  let pos = 0;
  for (const e of live(edits)) {
    out += text.slice(pos, e.start) + e.right;
    pos = e.end;
  }
  return out + text.slice(pos);
}

// Where a sentence ends: not after "Mr.", "e.g." or "a.m."
const SHORT = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|Prof|No|Nr|Hr|Fr|vs|etc|bzw|usw|ca|[A-Z]|(?:[A-Za-z]\.)+[A-Za-z])\.$/;
function sentenceStart(before) {
  let at = 0;
  for (const m of before.matchAll(/[.!?…]["”'’)]*\s+|\n+/g)) if (m[0][0] === "\n" || !SHORT.test(before.slice(0, m.index + 1))) at = m.index + m[0].length;
  return at;
}
function sentenceEnd(before, after) {
  for (const m of after.matchAll(/[.!?…]["”'’)]*(?=\s|$)|\n/g)) {
    if (m[0] === "\n") return m.index;
    if (!SHORT.test((before + after.slice(0, m.index + 1)).slice(-12))) return m.index + m[0].length;
  }
  return after.length;
}

/**
 * One mistake in its sentence, with every OTHER mistake corrected:
 * { head, tail } around it, { wrong: the sentence with only this mistake,
 * right: the fully correct sentence }.
 */
function single(text, edits, e) {
  const others = live(edits).filter((x) => x !== e);
  const head = apply(text.slice(0, e.start), others.filter((x) => x.end <= e.start));
  const tail = apply(
    text.slice(e.end),
    others.filter((x) => x.start >= e.end).map((x) => ({ ...x, start: x.start - e.end, end: x.end - e.end }))
  );
  const h = head.slice(sentenceStart(head));
  const t = /[.!?…]["”'’)]*$/.test(e.right) && /^\s/.test(tail) ? "" : tail.slice(0, sentenceEnd(h + e.right, tail));
  return { head: h, tail: t, wrong: (h + e.wrong + t).trim(), right: (h + e.right + t).trim() };
}

// ------------------------------------------------------------ the second check

const CHECK_SCHEMA = {
  type: "object",
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          answer: { type: "string", description: "PART: A, B, both or neither. WORD and CLEAN: yes or no. GAP: the numbers of all right options." },
          better: { type: "string", description: "PART with the answer neither: the words that must stand in the brackets; otherwise empty" },
        },
        required: ["id", "answer", "better"],
        additionalProperties: false,
      },
    },
  },
  required: ["answers"],
  additionalProperties: false,
};

const timed = (p, ms) => {
  let t;
  const late = new Promise((_, no) => (t = setTimeout(() => no(new Error("The AI took too long to answer.")), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(t));
};

// Which version comes first is mixed, but always the same for the same words.
const flip = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 2 === 1;

const LINES = {
  part: (x) => {
    const [a, b] = flip(x.head + x.wrong + x.right) ? [x.wrong, x.right] : [x.right, x.wrong];
    return `PART\nA: ${x.head}[${a}]${x.tail}\nB: ${x.head}[${b}]${x.tail}`;
  },
  word: (x) => `WORD "${x.word}" (meaning: ${x.meaning || "its usual meaning"})\n${x.sentence}`,
  gap: (x) => `GAP\n${x.sentence}\n${x.options.map((o, i) => `${i + 1}. ${o}`).join("\n")}`,
  clean: (x) => `CLEAN\n${x.sentence}`,
};
const READ = {
  // true: only the "right" version is correct English.
  part: (x, a) => {
    const v = a.answer.toUpperCase();
    const rightIs = flip(x.head + x.wrong + x.right) ? "B" : "A";
    return { pass: v === rightIs, neither: v === "NEITHER", better: a.better };
  },
  word: (x, a) => ({ pass: /^y/i.test(a.answer) }),
  gap: (x, a) => ({ pass: (a.answer.match(/\d+/g) || []).join() === String(x.options.indexOf(x.answer) + 1) }),
  clean: (x, a) => ({ pass: /^y/i.test(a.answer) }),
};

/**
 * Ask about finished sentences without saying where they come from.
 * items: [{ kind: "part" | "word" | "gap" | "clean", … }]; returns one
 * { pass } per item (null: no answer for it). Throws when the AI cannot be asked.
 */
async function review(items) {
  const out = items.map(() => null);
  const ask = async (idx) => {
    const data = await timed(
      ai.callJson({
        feature: "writing",
        system: prompts.getPrompt("writing_check"),
        user: idx.map((i) => `[${i + 1}] ${LINES[items[i].kind](items[i])}`).join("\n\n"),
        schema: CHECK_SCHEMA,
        maxTokens: 4000,
      }),
      75000
    );
    for (const r of (data && data.answers) || []) {
      const i = Number(String(r.id || "").replace(/\D/g, "")) - 1;
      if (idx.includes(i) && !out[i]) out[i] = READ[items[i].kind](items[i], { answer: String(r.answer || "").trim(), better: clip(r.better, 300) });
    }
  };
  const all = items.map((_, i) => i);
  for (let at = 0; at < all.length; at += 24) await ask(all.slice(at, at + 24));
  const missing = all.filter((i) => !out[i]);
  if (missing.length) await ask(missing.slice(0, 24));
  return out;
}

// ------------------------------------------------------------ texts that were checked

let ready = null;
function h() {
  const d = db.handle();
  if (ready !== d) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS checked_texts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text_key TEXT NOT NULL UNIQUE,
        text TEXT NOT NULL,
        edits TEXT NOT NULL,
        source TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS texts_to_check (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text TEXT NOT NULL,
        source TEXT,
        word_id INTEGER,
        word TEXT,
        created_at TEXT NOT NULL
      );
    `);
    require("./merge").track(d);
    ready = d;
  }
  return d;
}
const keyOf = (text) => String(text || "").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const unpack = (r) => r && { id: r.id, text: r.text, edits: JSON.parse(r.edits), source: r.source, at: r.created_at };

const known = (text) => unpack(h().prepare(`SELECT * FROM checked_texts WHERE text_key = ?`).get(keyOf(text)));
const byId = (id) => unpack(h().prepare(`SELECT * FROM checked_texts WHERE id = ?`).get(Number(id)));

function keep(text, edits, source, at) {
  h()
    .prepare(
      `INSERT INTO checked_texts (text_key, text, edits, source, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (text_key) DO UPDATE SET text = excluded.text, edits = excluded.edits`
    )
    .run(keyOf(text), text, JSON.stringify(edits), source || "", at || new Date().toISOString());
  return known(text);
}

/** The learner says that an entry is not a mistake: it leaves the corrected text too. */
function dismiss(textId, start) {
  const t = byId(textId);
  if (!t) return;
  const e = t.edits.find((x) => x.start === start);
  if (!e) return;
  e.no = true;
  h().prepare(`UPDATE checked_texts SET edits = ? WHERE id = ?`).run(JSON.stringify(t.edits), t.id);
}

/** A text whose second check failed: it is marked again in the background. */
function later({ text, source, wordId, word, at }) {
  const d = h();
  if (d.prepare(`SELECT 1 FROM texts_to_check WHERE text = ?`).get(text)) return;
  d.prepare(`INSERT INTO texts_to_check (text, source, word_id, word, created_at) VALUES (?, ?, ?, ?, ?)`).run(text, source || "", wordId || null, word || null, at || new Date().toISOString());
}
const waiting = () => h().prepare(`SELECT * FROM texts_to_check ORDER BY id`).all();
const done = (id) => h().prepare(`DELETE FROM texts_to_check WHERE id = ?`).run(id);

/**
 * Check what a marking request returned, for one or more texts together.
 * jobs: [{ text, mistakes (raw), words: [{ word, meaning, ok }], source, at, store, not: [[wrong, right]] }]
 * Returns per job { ok, id, text, edits, corrected, words: { word: usedRight }, dropped }.
 * ok = false: the second check was not possible; nothing may be shown as a mistake.
 */
async function check(jobs) {
  const list = jobs.map((j) => {
    const old = known(j.text);
    // (the same words with other spaces: the places belong to the text that is kept)
    const text = old ? old.text : String(j.text || "").trim();
    const near = (a, b) => keyOf(a).includes(keyOf(b)) || keyOf(b).includes(keyOf(a));
    const refused = (e) => (j.not || []).some(([w, r]) => near(w, e.wrong) && near(r, e.right));
    const edits = old ? old.edits : locate(text, j.mistakes).filter((e) => !refused(e));
    return { ...j, text, old, edits, words: j.words || [] };
  });
  const items = [];
  for (const j of list) {
    if (!j.old) for (const e of j.edits) items.push({ kind: "part", ...single(j.text, j.edits, e), wrong: e.wrong, right: e.right, j, e });
    // A word that was marked as wrong is looked at again, in its own sentence.
    for (const w of j.words.filter((x) => !x.ok)) {
      const at = formAt(j.text, w.word);
      if (!at) continue;
      const e = { start: at[0], end: at[1], wrong: j.text.slice(at[0], at[1]), right: j.text.slice(at[0], at[1]) };
      const s = single(j.text, j.edits.filter((x) => x.word.toLowerCase() !== w.word.toLowerCase() && (x.end <= e.start || x.start >= e.end)), e);
      items.push({ kind: "word", word: w.word, meaning: w.meaning, sentence: `${s.head}[${e.wrong}]${s.tail}`.trim(), j, w });
    }
  }
  let ok = true;
  const words = new Map(list.map((j) => [j, {}]));
  const pass = new Set();
  if (items.length) {
    try {
      const res = await review(items);
      const again = [];
      items.forEach((x, i) => {
        const r = res[i];
        if (x.kind === "word") return r && (words.get(x.j)[x.w.word] = r.pass);
        if (r && r.pass) pass.add(x.e);
        // Something is wrong there, but the correction was too: the examiner's own
        // words, if they pass the same test.
        else if (r && r.neither && r.better && keyOf(r.better) !== keyOf(x.e.wrong) && keyOf(r.better) !== keyOf(x.e.right)) again.push({ ...x, right: r.better });
      });
      if (again.length) {
        const second = await review(again.map((x) => ({ kind: "part", head: x.head, tail: x.tail, wrong: x.e.wrong, right: x.right })));
        again.forEach((x, i) => {
          if (second[i] && second[i].pass) {
            x.e.right = x.right;
            x.e.rule = "";
            pass.add(x.e);
          }
        });
      }
    } catch (e) {
      ok = false;
      logger.warn("writing", `The corrections could not be checked: ${e.message}`);
    }
  }
  return list.map((j) => {
    if (!ok && !j.old && j.edits.length) return { ok: false, id: null, text: j.text, edits: [], corrected: "", words: words.get(j), dropped: 0 };
    const edits = j.old ? j.edits : j.edits.filter((e) => pass.has(e));
    const dropped = j.old ? 0 : j.edits.length - edits.length;
    if (dropped) logger.info("writing", `${dropped} of ${j.edits.length} corrections did not pass the second check and were left out.`);
    const kept = j.old || (j.text && j.store !== false ? keep(j.text, edits, j.source, j.at) : null);
    return { ok: true, id: kept && kept.id, text: j.text, edits: live(edits), corrected: apply(j.text, edits), words: words.get(j), dropped };
  });
}

/**
 * The marks of the target words after the check. verdicts: [{ word, verdict, note }].
 * Wrong only if the examiner agrees; a mistake about the word that passed counts.
 */
function settle(verdicts, c) {
  return verdicts.map((v) => {
    const own = c.edits.filter((e) => e.word && e.word.toLowerCase() === v.word.toLowerCase());
    if (v.verdict === "missing") return v;
    if (own.length) {
      const meaning = own.some((e) => e.aspect === "meaning");
      return { ...v, verdict: meaning ? "incorrect" : v.verdict === "incorrect" && c.words[v.word] === false ? "incorrect" : "partial", note: own.map((e) => e.rule || `${e.wrong} → ${e.right}`).join(" ") };
    }
    if (v.verdict !== "correct" && c.words[v.word] === true) return { ...v, verdict: "correct", note: "" };
    return v.verdict === "correct" ? { ...v, note: "" } : v;
  });
}

/**
 * A sentence with one known mistake was written again. Is that mistake gone?
 * it: { head, wrong, right, tail }. true / false, or null when only the AI can tell.
 */
function isFixed(it, answer) {
  const before = (String(it.head || "").match(/\S+\s*$/) || [""])[0];
  const after = (String(it.tail || "").match(/^\s*\S+/) || [""])[0];
  if (has(answer, before + it.right + after)) return true;
  if (has(answer, before + it.wrong + after)) return false;
  // The words around it were changed: look for the words alone, unless they also
  // stand somewhere else in the correct sentence.
  const rest = `${it.head || ""} ${it.tail || ""}`;
  if (has(rest, it.wrong) || has(rest, it.right)) return null;
  const [long, short] = it.right.length >= it.wrong.length ? [it.right, it.wrong] : [it.wrong, it.right];
  if (has(answer, long)) return long === it.right;
  if (has(answer, short)) return short === it.right;
  return null;
}

const line = (e) => `“${e.wrong}” → “${e.right}”${e.rule ? `: ${e.rule}` : ""}`;

module.exports = { ASPECTS, mistakeSchema, system, places, formAt, has, locate, apply, single, review, check, settle, isFixed, line, known, byId, keep, dismiss, later, waiting, done, live, keyOf, handle: h };
