// v43: two devices, one learner. Brings what another device saved in the
// account into the database that is open here, row by row, without losing what
// was added on this device in the meantime. Nobody is asked anything.
//
// The numbers (ids) of rows differ between devices, so rows are matched by what
// they are: a word by the word itself, an answer by its word and time, and so
// on. This device keeps its own numbers; the screens can stay open.
//
// "base" is the copy both devices had last. With it, a change on one side is
// taken as it is, and counters of both sides are added up. Without it (the
// first time), the newer side wins and counters take the higher number.
//
// A row that was deleted leaves a note in deleted_rows (written by triggers, so
// no code can forget it). Without a note, a missing row was never seen by the
// other device and is added there.

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const KEEP_NOTES_DAYS = 400;

// key: what a row is (without its number). Written once in SQL for the
// triggers, with R for the row; `parent` rows go with the row they belong to.
// Numbers of other rows: refs = always there, weak = emptied when that row is
// gone, goes = may be empty, otherwise the row goes with the one it names.
const TABLES = [
  { t: "sessions", key: "R.created_at", at: "created_at" },
  {
    t: "words", key: "R.word_lower", at: "created_at", refs: { session_id: "sessions" },
    sum: ["times_tested", "times_correct", "err_meaning", "err_form", "err_collocation", "err_preposition"],
    // Worked out again from the answers (memory.js).
    derived: ["state", "mastery_score", "review_step", "next_review_date", "last_reviewed", "plan_due", "plan_stability", "plan_last", "consecutive_meaning_errors"],
    newer: (r) => r.plan_last || r.last_reviewed || "",
  },
  { t: "sheets", key: "R.created_at", at: "created_at", refs: { session_id: "sessions" } },
  { t: "exams", key: "R.created_at", at: "created_at", json: ["word_ids", "questions", "corrections", "config"], newer: (r) => (r.status === "graded" ? "2" : "1") + String(String(r.draft_answers || r.answers || "").length).padStart(9, "0") },
  { t: "word_events", at: "created_at", refs: { word_id: "words" }, weak: { exam_id: "exams" }, parent: "word_id", parts: ["created_at", "question_type", "skill", "question_index"], max: ["voided"] },
  { t: "chats", key: "R.context_type || '|' || R.role || '|' || R.created_at", at: "created_at", context: true },
  { t: "pending_words", key: "R.word_lower", at: "created_at" },
  { t: "mistake_patterns", key: "R.key_lower", at: "first_seen", sum: ["wrong_count", "right_count"], newer: (r) => r.last_seen || "" },
  { t: "question_feedback", key: "R.created_at || '|' || IFNULL(R.question_index, '')", at: "created_at", weak: { exam_id: "exams" } },
  { t: "mistake_topics", key: "R.topic_key", at: "created_at", max: ["reopened"], newer: (r) => `${String((r.fix_days || "").length).padStart(6, "0")}${r.fixed_at || ""}${r.sheet_at || ""}` },
  { t: "writing_log", key: "R.created_at || '|' || IFNULL(R.source, '')", at: "created_at" },
  { t: "learner_log", key: "R.created_at || '|' || R.kind || '|' || IFNULL(R.item, '') || '|' || IFNULL(R.topic, '') || '|' || IFNULL(R.n, '')", at: "created_at", goes: { word_id: "words" }, max: ["voided"] },
  { t: "checked_texts", key: "R.text_key", at: "created_at" },
  { t: "texts_to_check", key: "R.text", at: "created_at", weak: { word_id: "words" } },
  { t: "found_mistakes", key: "R.created_at || '|' || R.kind || '|' || R.category || '|' || IFNULL(R.wrong_part, '') || '|' || IFNULL(R.fix_part, '') || '|' || IFNULL(R.start, '')", at: "created_at", weak: { word_id: "words", text_id: "checked_texts" }, max: ["dismissed", "resolved"] },
];

// ------------------------------------------------------------ notes about deleted rows

const columns = (d, t) => d.prepare(`PRAGMA table_info(${t})`).all();
const keyColumns = (T) => [...T.key.matchAll(/\bR\.(\w+)/g)].map((m) => m[1]);
/** The key in SQL. A file of an older version may not have every column yet. */
const keySql = (T, names) => T.key.replace(/\bR\.(\w+)/g, (_, c) => (names.includes(c) ? c : "NULL"));

const tableNames = (d) => new Set(d.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name));

/** Called whenever the tables are opened or made. Safe to call again. */
function track(d) {
  const have = tableNames(d);
  if (!have.has("deleted_rows")) d.exec(`CREATE TABLE IF NOT EXISTS deleted_rows (tbl TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (tbl, key))`);
  const triggers = new Set(d.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger'`).all().map((r) => r.name));
  for (const T of TABLES) {
    if (!T.key || !have.has(T.t)) continue;
    const names = columns(d, T.t).map((c) => c.name);
    if (!keyColumns(T).every((c) => names.includes(c))) {
      // Its module adds the column, then calls this again.
      for (const x of ["gone", "back", "other"]) if (triggers.has(`${x}_${T.t}`)) d.exec(`DROP TRIGGER ${x}_${T.t}`);
      continue;
    }
    const key = (row) => T.key.replace(/\bR\./g, `${row}.`);
    const note = `INSERT OR REPLACE INTO deleted_rows (tbl, key, at) VALUES ('${T.t}', ${key("OLD")}, ${NOW});`;
    const make = (name, sql) => !triggers.has(name) && d.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${sql}`);
    make(`gone_${T.t}`, `AFTER DELETE ON ${T.t} WHEN ${key("OLD")} IS NOT NULL BEGIN ${note} END`);
    // Put back with its old date: it is not deleted any more.
    make(`back_${T.t}`, `AFTER INSERT ON ${T.t} BEGIN DELETE FROM deleted_rows WHERE tbl = '${T.t}' AND key = ${key("NEW")} AND at >= NEW.${T.at}; END`);
    // Another word in the same row (a word picked from a sentence in the Inbox).
    if (T.key === "R.word_lower") make(`other_${T.t}`, `AFTER UPDATE OF word_lower ON ${T.t} WHEN OLD.word_lower <> NEW.word_lower BEGIN ${note} END`);
  }
}

// ------------------------------------------------------------ reading a copy

const norm = (v) => (typeof v === "bigint" ? Number(v) : v === undefined ? null : v);

/** All rows of a database, by table and key; rows with the same key get #1, #2 … */
function read(d) {
  if (!d) return null;
  const have = tableNames(d);
  const out = { rows: {}, keyOf: {}, idOf: {}, cols: {}, gone: new Map(), tracks: have.has("deleted_rows"), have };
  if (out.tracks) for (const r of d.prepare(`SELECT tbl, key, at FROM deleted_rows`).all()) out.gone.set(`${r.tbl}\n${r.key}`, r.at);
  for (const T of TABLES) {
    const rows = new Map();
    const keyOf = new Map();
    out.rows[T.t] = rows;
    out.keyOf[T.t] = keyOf;
    if (!have.has(T.t)) continue;
    out.cols[T.t] = columns(d, T.t).map((c) => c.name);
    const list = d.prepare(T.key ? `SELECT *, (${keySql(T, out.cols[T.t])}) AS _key FROM ${T.t} ORDER BY id` : `SELECT * FROM ${T.t} ORDER BY id`).all();
    const seen = new Map();
    for (const raw of list) {
      const r = {};
      for (const c of out.cols[T.t]) r[c] = norm(raw[c]);
      let k = T.key ? String(raw._key) : [out.keyOf.words.get(r[T.parent]), ...T.parts.map((p) => r[p])].join("|");
      r._plain = k;
      const n = seen.get(k) || 0;
      seen.set(k, n + 1);
      if (n) k += `#${n}`;
      rows.set(k, r);
      keyOf.set(r.id, k);
    }
  }
  out.settings = new Map(have.has("settings") ? d.prepare(`SELECT key, value FROM settings`).all().map((r) => [r.key, r.value]) : []);
  return out;
}

// ------------------------------------------------------------ numbers of another copy → ours

/** Numbers inside saved JSON (a practice, an exam). `map(table, id)` gives ours, or null. */
function renumber(text, map, own = {}) {
  if (typeof text !== "string" || !/^\s*[[{]/.test(text)) return text;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return text;
  }
  let changed = false;
  const one = (table, id) => {
    if (typeof id !== "number") return id;
    const to = map(table, id);
    if (to === id || to == null) return id; // (gone everywhere: the number means nothing any more)
    changed = true;
    return to;
  };
  const NAMES = { wordId: "words", word_id: "words", wordIds: "words", word_ids: "words", eventId: "word_events", eventIds: "word_events", logId: "learner_log", logIds: "learner_log", examId: "exams", exam_id: "exams", sessionId: "sessions", session_id: "sessions", ...own };
  const walk = (v, name) => {
    if (Array.isArray(v)) return v.map((x) => (NAMES[name] && typeof x === "number" ? one(NAMES[name], x) : walk(x, name)));
    if (!v || typeof v !== "object") return v;
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (NAMES[k] && typeof x === "number") o[k] = one(NAMES[k], x);
      else if (k === "id" && typeof x === "number" && name === "words" && typeof v.word === "string") o[k] = one("words", x);
      else if (k === "id" && typeof x === "number" && name === "topics" && own.topicId) o[k] = one(own.topicId, x);
      else o[k] = walk(x, k);
    }
    return o;
  };
  const list = Array.isArray(data) && own.list ? data.map((x) => (typeof x === "number" ? one(own.list, x) : walk(x))) : walk(data);
  return changed ? JSON.stringify(list) : text;
}

// ------------------------------------------------------------ settings (saved practices, lists)

const parse = (t) => {
  try {
    return JSON.parse(t || "null");
  } catch (e) {
    return null;
  }
};
/** One list out of two: every entry once, the fuller one when both have it. */
function union(keyOf, better, order) {
  return (m, t) => {
    const by = new Map();
    for (const x of [...(m || []), ...(t || [])]) {
      const k = keyOf(x);
      by.set(k, by.has(k) ? better(by.get(k), x) : x);
    }
    return [...by.values()].sort((a, b) => String(order(a) || "").localeCompare(String(order(b) || "")));
  };
}
const answered = (s) => (s && Array.isArray(s.items) ? s.items.filter((x) => x.answered || (x.attempts || []).length).length : 0);
/** The practice that is further on: a newer day first, then more answers, then the last one touched. */
function furtherOn(m, t) {
  if (!m || !t) return m ? "m" : "t";
  for (const f of [(s) => s.day || String(s.startedAt || "").slice(0, 10), (s) => (s.finished ? 1 : 0), answered, (s) => s.touchedAt || 0, (s) => s.startedAt || ""]) {
    const [a, b] = [f(m), f(t)];
    if (a !== b) return a > b ? "m" : "t";
  }
  return "t";
}
const day = union(
  (x) => `${x.day}|${x.parts != null}`,
  (a, b) => ({ ...a, ...((b.answered || 0) > (a.answered || 0) ? b : {}), full: a.full || b.full, extra: Math.max(a.extra || 0, b.extra || 0), parts: a.parts == null && b.parts == null ? undefined : Math.max(a.parts || 0, b.parts || 0) }),
  (x) => `${x.day}${x.finishedAt || ""}`
);
const byTime = (get) => (m, t) => (String(get(t) || "") >= String(get(m) || "") ? t : m);
const SETTINGS = {
  today_history: day,
  today_texts_v1: (m, t) => ({ list: union((x) => `${x.id}|${x.at}`, (a, b) => (b.status === "done" && a.status !== "done" ? b : a), (x) => x.at)((m || {}).list, (t || {}).list).slice(-12), used: [...new Set([...((m || {}).used || []), ...((t || {}).used || [])])].slice(-12) }),
  fix_exam_history: (m, t) => union((x) => x.at, (a, b) => (b.items ? b : a), (x) => x.at)(m, t).slice(-100),
  retention_checks: (m, t) => union((x) => x.at || JSON.stringify(x), (a) => a, (x) => x.at)(m, t).slice(-36),
  mistakes_analysis: byTime((x) => x && x.at),
  learner_coach: byTime((x) => x && x.at),
  pace_since: (m, t) => (m && t ? (m < t ? m : t) : m || t),
  practice_bank_day: (m, t) => ((m || {}).day === (t || {}).day && (m || {}).n > (t || {}).n ? m : t || m),
  sense_check_day: (m, t) => ((m || {}).day === (t || {}).day && (m || {}).n > (t || {}).n ? m : t || m),
  use_tasks_v1: (m, t) => {
    const out = { ...(m || {}) };
    const at = (s) => `${(s && s.doneAt) || ""}|${s && s.task ? 1 : 0}`;
    for (const [k, s] of Object.entries(t || {})) if (!out[k] || at(s) > at(out[k])) out[k] = s;
    return out;
  },
};
const SESSIONS = new Set(["today_session_v2", "today_extra_v1", "fix_exam_session_v1"]);
// Only about this device.
const OWN = new Set(["reports_waiting", "memory_model_v1", "memory_pace", "recompute_words", "today_reminder_last"]);

// ------------------------------------------------------------ the merge

/** A language that was not opened since an update lacks the columns that are new. */
function sameColumns(d, theirsDb) {
  const [here, there] = [tableNames(d), tableNames(theirsDb)];
  for (const { t } of TABLES) {
    if (!here.has(t) || !there.has(t)) continue;
    const names = columns(d, t).map((c) => c.name);
    for (const c of columns(theirsDb, t)) {
      if (names.includes(c.name) || c.pk) continue;
      const value = c.dflt_value != null ? ` DEFAULT ${c.dflt_value}` : "";
      d.exec(`ALTER TABLE ${t} ADD COLUMN ${c.name} ${c.type}${c.notnull && value ? " NOT NULL" : ""}${value}`);
    }
  }
}

/**
 * Brings `theirs` into `d` (the open database). `base`: the copy both had, or null.
 * since: when this device was last in step with the account (used without a base).
 * Returns { changed, ahead, words, replaced }:
 *   changed   something here is new;
 *   ahead     this device has something the account does not have yet;
 *   words     numbers of the words whose schedule must be worked out again;
 *   replaced  settings that were replaced (a practice that went on elsewhere).
 */
function merge(d, theirsDb, baseDb, { since = "" } = {}) {
  sameColumns(d, theirsDb);
  track(d);
  // Chats about an exam or a session that is gone can't be opened anywhere.
  d.exec(`DELETE FROM chats WHERE (context_type = 'exam' AND context_id NOT IN (SELECT id FROM exams)) OR (context_type = 'sheet' AND context_id NOT IN (SELECT id FROM sessions))`);
  const M = read(d);
  const T = read(theirsDb);
  const B = read(baseDb);
  // A number that points to a row that is gone means nothing.
  for (const X of TABLES) for (const [c, table] of Object.entries(X.weak || {})) for (const r of M.rows[X.t].values()) if (r[c] != null && !M.keyOf[table].has(r[c])) r[c] = null;
  const res = { changed: false, ahead: false, words: new Set(), replaced: [] };

  // Our number for a row of another copy.
  const ours = {};
  for (const X of TABLES) ours[X.t] = new Map([...M.rows[X.t]].map(([k, r]) => [k, r.id]));
  const mapFrom = (src) => (table, id) => {
    const k = src.keyOf[table] && src.keyOf[table].get(id);
    const to = k === undefined ? undefined : ours[table].get(k);
    return to === undefined ? null : to;
  };
  // In saved JSON: a row that is gone must not turn into another one of ours.
  const inJson = (map) => (table, id) => {
    const to = map(table, id);
    return to == null && id > 0 && M.keyOf[table].has(id) && ours[table].get(M.keyOf[table].get(id)) === id ? -id : to;
  };
  const tMap = mapFrom(T);
  const bMap = B && mapFrom(B);

  // When was it deleted? Notes of both sides; one that we took back (the row was
  // put in again) does not return from the other side.
  const goneAt = (id) => {
    const [m, t, b] = [M.gone.get(id), T.gone.get(id), B && B.gone.get(id)];
    if (b && !m && t === b) return "";
    return m && t ? (m > t ? m : t) : m || t || "";
  };
  const isGone = (X, r) => {
    if (X.t === "word_events") {
      // Answers go with their word: those from before it was deleted.
      const at = goneAt(`words\n${r._plain.split("|")[0]}`);
      return !!at && String(r.created_at) <= at;
    }
    const at = goneAt(`${X.t}\n${r._plain}`);
    return !!at && String(r[X.at] || "") <= at;
  };

  /** A row of another copy, with our numbers. null: what it belongs to is gone. */
  const translate = (X, r, map) => {
    const o = { ...r };
    for (const [c, table] of Object.entries(X.refs || {})) {
      o[c] = map(table, r[c]);
      if (o[c] == null) return null;
    }
    for (const [c, table] of Object.entries(X.weak || {})) if (r[c] != null) o[c] = map(table, r[c]);
    for (const [c, table] of Object.entries(X.goes || {})) {
      if (r[c] == null) continue;
      o[c] = map(table, r[c]);
      if (o[c] == null) return null;
    }
    if (X.context) {
      o.context_id = map(r.context_type === "exam" ? "exams" : "sessions", r.context_id);
      if (o.context_id == null) return null;
    }
    for (const c of X.json || []) o[c] = renumber(r[c], inJson(map), c === "word_ids" ? { list: "words" } : {});
    return o;
  };

  const inTx = [];
  const quiet = new Map(); // deleted by an older version, without a note
  d.exec("BEGIN");
  try {
    // First what is gone, children before parents.
    for (const X of [...TABLES].reverse()) {
      if (!M.have.has(X.t)) continue;
      for (const [k, r] of M.rows[X.t]) {
        if (T.rows[X.t].has(k) && !isGone(X, r)) continue;
        const b = B && B.rows[X.t].get(k);
        // An older version of the app left no note: we had it in step, it is missing there now.
        const silently = !T.tracks && !T.rows[X.t].has(k) && T.have.has(X.t) && (b ? true : !B && !!since && String(r[X.at] || "") <= since && X.t !== "word_events");
        if (isGone(X, r) || silently) {
          if (X.t === "sessions") {
            // Words that were moved into it, or its other rows, are never left alone.
            if (d.prepare(`SELECT 1 FROM words WHERE session_id = ? LIMIT 1`).get(r.id)) continue;
            d.prepare(`DELETE FROM sheets WHERE session_id = ?`).run(r.id);
          }
          if (X.t === "words") {
            d.prepare(`DELETE FROM word_events WHERE word_id = ?`).run(r.id);
            d.prepare(`DELETE FROM word_skills WHERE word_id = ?`).run(r.id);
            if (M.have.has("learner_log")) d.prepare(`DELETE FROM learner_log WHERE word_id = ?`).run(r.id);
          }
          d.prepare(`DELETE FROM ${X.t} WHERE id = ?`).run(r.id);
          if (silently) quiet.set(`${X.t}\n${r._plain}`, String(r[X.at] || ""));
          inTx.push([X.t, k]);
          ours[X.t].delete(k);
          res.changed = true;
        }
      }
    }
    for (const [t, k] of inTx) M.rows[t].delete(k);

    // Then what is new or different, parents before children.
    for (const X of TABLES) {
      if (!T.have.has(X.t)) continue;
      if (!M.have.has(X.t)) {
        d.exec(theirsDb.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(X.t).sql.replace(/^CREATE TABLE (IF NOT EXISTS )?/i, "CREATE TABLE IF NOT EXISTS "));
        M.cols[X.t] = columns(d, X.t).map((c) => c.name);
      }
      const cols = M.cols[X.t].filter((c) => c !== "id" && T.cols[X.t].includes(c));
      const insert = d.prepare(`INSERT INTO ${X.t} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
      for (const [k, raw] of T.rows[X.t]) {
        if (isGone(X, raw)) {
          res.ahead = res.ahead || !T.gone.has(`${X.t}\n${raw._plain}`);
          continue;
        }
        const mine = M.rows[X.t].get(k);
        const wasBoth = B && B.rows[X.t].get(k);
        if (!mine && wasBoth && !M.tracks) {
          res.ahead = true; // deleted here before notes were kept
          continue;
        }
        const t = translate(X, raw, tMap);
        if (!t) continue;
        if (!mine) {
          const info = insert.run(...cols.map((c) => t[c]));
          ours[X.t].set(k, Number(info.lastInsertRowid));
          res.changed = true;
          if (X.t === "words") res.words.add(ours.words.get(k));
          if (X.t === "word_events") res.words.add(t.word_id);
          continue;
        }
        const b = wasBoth ? translate(X, wasBoth, bMap) : null;
        const set = {};
        const theirsNewer = X.newer ? X.newer(raw) >= X.newer(mine) : true;
        for (const c of cols) {
          const [mv, tv] = [mine[c], t[c]];
          if (mv === tv) continue;
          const bv = b ? b[c] : undefined;
          let v;
          if ((X.max || []).includes(c)) v = Math.max(mv || 0, tv || 0);
          else if ((X.sum || []).includes(c)) v = b ? Math.max(0, (tv || 0) + (mv || 0) - (bv || 0)) : Math.max(mv || 0, tv || 0);
          else if (b && mv === bv) v = tv;
          else if (b && tv === bv) v = mv;
          else if (mv == null || tv == null) v = b ? (theirsNewer ? tv : mv) : mv == null ? tv : mv;
          else v = theirsNewer ? tv : mv;
          if (v !== mv) set[c] = v;
          if (v !== tv && !(X.derived || []).includes(c)) res.ahead = true;
        }
        const names = Object.keys(set);
        if (!names.length) continue;
        d.prepare(`UPDATE ${X.t} SET ${names.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...names.map((c) => set[c]), mine.id);
        res.changed = true;
        if (X.t === "words") res.words.add(mine.id);
        if (X.t === "word_events") res.words.add(mine.word_id);
      }
      for (const [k] of M.rows[X.t]) if (!T.rows[X.t].has(k)) res.ahead = true;
    }

    // The notes of both sides, each with the time of the real deletion.
    d.exec(`DELETE FROM deleted_rows`);
    const noteDown = d.prepare(`INSERT OR REPLACE INTO deleted_rows (tbl, key, at) VALUES (?, ?, ?)`);
    for (const id of new Set([...M.gone.keys(), ...T.gone.keys(), ...quiet.keys()])) {
      const at = goneAt(id) || quiet.get(id);
      const i = id.indexOf("\n");
      if (at) noteDown.run(id.slice(0, i), id.slice(i + 1), at);
    }
    for (const [id, at] of M.gone) if ((T.gone.get(id) || "") < at) res.ahead = true;

    // A word that is being learned leaves the Inbox.
    if (M.have.has("pending_words")) d.exec(`DELETE FROM pending_words WHERE EXISTS (SELECT 1 FROM words w WHERE w.word_lower = pending_words.word_lower AND w.created_at >= pending_words.created_at)`);
    // Both devices made a session out of the same words: the empty one goes.
    for (const [k, r] of T.rows.sessions) {
      const id = ours.sessions.get(k);
      if (id === undefined || M.rows.sessions.has(k)) continue;
      const hadWords = [...T.rows.words.values()].some((w) => w.session_id === r.id);
      if (hadWords && !d.prepare(`SELECT 1 FROM words WHERE session_id = ? LIMIT 1`).get(id)) {
        d.prepare(`DELETE FROM sheets WHERE session_id = ?`).run(id);
        d.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
        ours.sessions.delete(k);
        res.ahead = true;
      }
    }

    // Settings.
    const put = d.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    for (const [key, raw] of T.settings) {
      if (OWN.has(key)) continue;
      const own = key === "fix_exam_session_v1" ? { topicId: "mistake_topics" } : {};
      const mv = M.settings.has(key) ? M.settings.get(key) : undefined;
      const tv = renumber(raw, inJson(tMap), own);
      if (mv === tv) continue;
      const bv = B && B.settings.has(key) ? renumber(B.settings.get(key), inJson(bMap), own) : undefined;
      let v;
      if (mv === undefined || (B && mv === bv)) v = tv;
      else if (B && tv === bv) v = mv;
      else if (SESSIONS.has(key)) v = furtherOn(parse(mv), parse(tv)) === "m" ? mv : tv;
      else if (SETTINGS[key]) v = JSON.stringify(SETTINGS[key](parse(mv), parse(tv)));
      else v = tv;
      if (v !== mv) {
        put.run(key, v);
        res.changed = true;
        res.replaced.push(key);
      }
      if (v !== tv) res.ahead = true;
    }
    for (const key of M.settings.keys()) if (!OWN.has(key) && !T.settings.has(key)) res.ahead = true;

    d.prepare(`DELETE FROM deleted_rows WHERE at < ?`).run(new Date(Date.now() - KEEP_NOTES_DAYS * 86400000).toISOString());
    d.exec("COMMIT");
    track(d);
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  res.words = [...res.words];
  return res;
}

module.exports = { track, merge, _internal: { TABLES, read, renumber, furtherOn, SETTINGS } };
