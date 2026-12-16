// Which words are easy to CONFUSE with each other (Phase 3 of the audit:
// "keep similar words apart at first").
//
// Two words count as similar when:
//  - they look alike: edit distance of 1–2 letters, or the same first 5
//    letters (deprive / deprave, adopt / adapt), or
//  - a study sheet names one of them as a confusable word ("similarWords"),
//    or mentions it in its connections or critical notes.
// While a word is still new (its meaning and recall memories are under 14
// days), the app does not introduce its similar words in the same week and
// does not use them as wrong options; contrasts come in once it is stable.

const db = require("./db");

const STABLE_DAYS = 14;
const APART_DAYS = 7;

function headword(word) {
  return String(word || "").replace(/\(.*?\)/g, "").trim().toLowerCase();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/** True when two words look alike enough to be confused. */
function lookalike(a, b) {
  const x = headword(a);
  const y = headword(b);
  if (!x || !y || x === y) return false;
  if (x.length >= 5 && y.length >= 5 && levenshtein(x, y) <= 2) return true;
  if (x.length >= 6 && y.length >= 6 && x.slice(0, 5) === y.slice(0, 5)) return true;
  return false;
}

function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sheetEntryMap() {
  const map = {}; // word_lower -> entry
  const sessions = db.getSessions();
  for (const s of sessions) {
    const row = db.getSheetBySession(s.id);
    if (!row) continue;
    let entries = [];
    try {
      const c = JSON.parse(row.content);
      entries = Array.isArray(c) ? c : c.entries || [];
    } catch (e) {
      entries = [];
    }
    for (const e of entries) if (e && e.word) map[String(e.word).toLowerCase().trim()] = e;
  }
  return map;
}

/**
 * Map word id -> Set of similar word ids, over all the learner's words.
 * @param {Array} [words] word rows (default: all)
 */
function similarMap(words) {
  const all = words || db.getAllWords();
  const byHead = new Map(all.map((w) => [headword(w.word), w]));
  const entries = sheetEntryMap();
  const map = new Map(all.map((w) => [w.id, new Set()]));
  const link = (a, b) => {
    if (!a || !b || a.id === b.id) return;
    map.get(a.id).add(b.id);
    map.get(b.id).add(a.id);
  };
  // Look-alikes.
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) if (lookalike(all[i].word, all[j].word)) link(all[i], all[j]);
  // Named by the study sheets.
  const heads = Array.from(byHead.keys()).filter((h) => h.length >= 3);
  for (const w of all) {
    const e = entries[w.word_lower];
    if (!e) continue;
    for (const s of e.similarWords || []) link(w, byHead.get(headword(s)));
    const text = [...(e.connections || []), ...(e.criticalNotes || [])].join(" ").toLowerCase();
    if (!text) continue;
    for (const h of heads) {
      if (h === headword(w.word)) continue;
      if (new RegExp(`\\b${escRe(h)}\\b`).test(text)) link(w, byHead.get(h));
    }
  }
  return map;
}

/** A word is stable once its meaning or recall memory lasts 14+ days. */
function isStable(rows) {
  return (rows || []).some((r) => (r.skill === "meaning" || r.skill === "recall") && r.stability >= STABLE_DAYS);
}

module.exports = { STABLE_DAYS, APART_DAYS, lookalike, levenshtein, similarMap, isStable, headword };
