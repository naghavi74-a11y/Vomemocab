// The learner's profile in words, for the AI.
//
// No AI remembers anything between two requests, so each one brings along what
// it needs to know about the learner. This is what makes the app independent of
// the model: change GPT for Gemini in the middle of a course, and the new one
// still knows which words are weak and what goes wrong again and again.
//
// v48: the facts come from learner.js, which works them out from every answer the
// learner ever gave. Here they are put into words: the most important first, and
// for each job only what helps with it, because every word costs tokens.
//
// Marking gets nothing of this (writing.js): whether something is a mistake must
// not depend on who wrote it.

const db = require("./db");
const memory = require("./memory");
const learner = require("./learner");

const NAME = {
  meaning: "meanings",
  recall: "finding the word from memory",
  listening: "listening",
  spelling: "spelling",
  preposition: "prepositions",
  collocation: "word partners (collocations)",
  form: "word forms and grammar around the word",
  register: "formal or informal style",
  use: "using words in own sentences",
};

function truncate(str, n) {
  const s = String(str == null ? "" : str).replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
const quote = (s, n = 60) => `"${truncate(s, n)}"`;
const headword = (w) => String(w || "").replace(/\(.*?\)/g, "").trim();
const pairText = ([wrong, right]) => `${quote(wrong, 50)} for ${quote(right, 50)}`;
const titleText = (t) => t.replace(/[“”]/g, '"');
const wrote = (list, most) => (list && list.length ? `. Wrote ${list.slice(0, most).map(pairText).join(", ")}` : "");

/** One need of the learner in one line. */
function needText(f) {
  if (f.kind === "area") return `${NAME[f.key]}: ${f.wrong} of ${f.n} wrong in the last weeks${f.trend === "up" ? ", getting better" : f.trend === "down" ? ", getting worse" : ""}${f.key === "meaning" ? "" : wrote(f.examples, 2)}`;
  if (f.kind === "grammar") return `grammar in own texts, ${titleText(f.title)}: ${f.month ? `${f.month} times in the last 30 days` : `${f.n} times`}${wrote(f.examples, 3)}`;
  if (f.kind === "mixed") return `takes words for each other: ${f.pairs.map((p) => `${p.a} / ${p.b} (${p.n} times)`).join(", ")}`;
  if (f.kind === "spelling") return `spelling, ${titleText(f.title)}${wrote(f.examples, 3)}`;
  if (f.kind === "sure") return `is often sure and wrong: ${f.wrong} of ${f.n} answers given as "I'm sure"`;
  if (f.kind === "hard") return `keeps forgetting: ${f.words.map((w) => headword(w.word)).join(", ")}`;
  return "";
}

/**
 * The person as a whole. kinds, areas: only these needs; most: how many of them;
 * rates: how much goes right (of the areas that matter for the job), writing: own texts.
 */
function person({ kinds = null, areas = null, most = 5, rates = true, writing = true } = {}) {
  const p = learner.profile();
  const out = [`Level: write for a learner at about ${p.level.name}.`];
  const w = p.writing;
  if (writing && w.per100 != null) out.push(`Own texts: ${w.per100} mistakes per 100 words in the last 30 days${w.before != null ? ` (before: ${w.before})` : ""}${w.sentence ? `, ${w.sentence} words in a sentence` : ""}.`);
  const known = Object.values(p.areas).filter((a) => a.known && (!areas || areas.includes(a.id)));
  if (rates && known.length) out.push(`Right answers lately: ${known.map((a) => `${NAME[a.id]} ${a.rate}%${a.trend === "up" ? " (rising)" : a.trend === "down" ? " (falling)" : ""}`).join(", ")}.`);
  const needs = p.focus.filter((f) => (!kinds || kinds.includes(f.kind)) && (f.kind !== "area" || !areas || areas.includes(f.key))).slice(0, most);
  if (needs.length) out.push(`Needs most, the most important first:\n${needs.map((f, i) => `${i + 1}. ${needText(f)}.`).join("\n")}`);
  else if (!p.all) out.push("No answers yet: a new learner.");
  return out;
}

/** How the learner works, for whoever looks at everything. */
function habits() {
  const p = learner.profile();
  const percent = (x) => `${Math.round(100 * x)}%`;
  const slow = [...p.words.values()].filter((w) => w.slow > 1).map((w) => w.word);
  const pace = memory.pace();
  const out = [
    p.idk != null && `says "I don't know" in ${percent(p.idk)} of the answers`,
    p.guess.share != null && `is right in ${percent(p.guess.share)} of the answers given as a guess`,
    p.slowAudio >= 0.15 && `needs the slow voice in ${percent(p.slowAudio)} of the listening questions`,
    p.skips.listening > 1 && `switched listening off ${p.skips.listening} times in 30 days`,
    p.skips.text > 1 && `left out the short text ${p.skips.text} times in 30 days`,
    slow.length && `is right but slow with: ${slow.slice(0, 8).join(", ")}`,
    p.synonyms.length && `wrote a right synonym instead of the word studied: ${p.synonyms.slice(-5).map(([a, b]) => `${quote(a)} for ${quote(b)}`).join(", ")}`,
    p.hours && `answers best in the ${p.hours.best.id} (${p.hours.best.rate}% right) and worst in the ${p.hours.worst.id} (${p.hours.worst.rate}%)`,
    Math.abs(pace - 1) >= 0.08 && `${pace > 1 ? "remembers words longer" : "forgets words faster"} than the average learner`,
  ].filter(Boolean);
  return out.length ? [`Habits: ${out.join("; ")}.`] : [];
}

/** What went wrong with one word and is not healed yet. "" when nothing is. */
function troubleText(w, { most = 3, areas = null } = {}) {
  const t = learner.ofWord(w.id);
  const rival = learner.rivalOf(w.id);
  const out = [];
  if (rival && (!areas || areas.includes("meaning"))) out.push(`taken for ${quote(rival.word)} ${rival.n > 1 ? `${rival.n} times` : "once"}`);
  for (const x of t.list.filter((y) => !areas || areas.includes(y.area)).slice(0, most)) {
    const pair = x.example && !(rival && x.area !== "spelling") ? `: ${pairText(x.example)}` : "";
    if (rival && x.area === "meaning") continue;
    out.push(`${NAME[x.area]} ${x.n > 1 ? `${x.n} times` : "once"}${pair}${x.healing ? " (better since)" : ""}`);
  }
  if (out.length && t.tries > 1) out.push("still wrong when asked again");
  return out.join("; ");
}

/** "meaning 62 (due), use 30, recall not tested yet" */
function skillText(rows) {
  return memory
    .describeSkills(rows || [])
    .filter((s) => s.measured || s.skill === "recall")
    .map((s) => (s.measured ? `${s.skill} ${s.strength}${s.isDue ? " (due)" : ""}` : `${s.skill} not tested yet`))
    .join(", ");
}

function wordLine(w, rows, { areas, met = true } = {}) {
  const trouble = troubleText(w, { areas });
  const meaning = require("./examEngine").meaningOf(w);
  return (
    `- ${quote(w.word)}${meaning ? ` (meaning studied: ${truncate(meaning, 120)})` : ""}${met && w.context ? ` (met in: ${quote(w.context, 140)})` : ""}: ` +
    (w.times_tested ? `strength 0 to 100: ${skillText(rows)}` : "new, never tested") +
    (trouble ? `. Went wrong: ${trouble}` : "")
  );
}

/** Mistakes that come back, with their rule. */
function patternLines(words, most) {
  const own = new Set((words || []).map((w) => w.word.toLowerCase()));
  const all = learner.patterns(80);
  const mine = (p) => own.has(String(p.word || "").toLowerCase());
  return [...all.filter(mine), ...all.filter((p) => !mine(p))]
    .slice(0, most)
    .map((p) => `- [${p.pattern_key}] ${truncate(p.rule, 110)}${p.example_wrong && p.example_right ? ` | wrong: ${quote(p.example_wrong, 50)}, right: ${quote(p.example_right, 50)}` : ""}`);
}

/** Words the learner knows, the best known first (to connect new ones with). */
function knownWords(not, most) {
  const skip = new Set((not || []).map((w) => w.id));
  return db
    .getAllWords()
    .filter((w) => w.times_tested && !skip.has(w.id))
    .sort((a, b) => (b.mastery_score || 0) - (a.mastery_score || 0))
    .slice(0, most)
    .map((w) => headword(w.word));
}

/** Words that are being learned now: good to meet again in other sentences. */
function studiedWords(most) {
  return db
    .getAllWords()
    .filter((w) => w.times_tested && w.state !== "mastered")
    .sort((a, b) => String(a.plan_due || "9").localeCompare(String(b.plan_due || "9")))
    .slice(0, most)
    .map((w) => headword(w.word));
}

const USE = ["preposition", "collocation", "form", "register", "use"];
// Requests that write exercises or explanations get the coach's notes too (coach.js).
const WITH_NOTES = new Set(["exam_mcq", "exam_error_correction", "sheet", "practice_write", "use_reading", "use_writing", "mistakes", "explain", "chat"]);
// What each job needs, and how it should use it.
const JOBS = {
  // (in exams, what is known about a word stands in its slot: examEngine.recordOf)
  exam_definitions: {
    person: { kinds: ["mixed", "area", "hard"], areas: ["meaning"], most: 3, writing: false },
    words: false,
    how: "Build the distractors from what this learner mixes up, wherever the slot allows it. A word that went wrong gets the clearest, most telling definition.",
  },
  exam_mcq: {
    person: { kinds: ["area", "grammar"], areas: USE, most: 4 },
    words: false,
    how: "Aim every item at what went wrong with its word. A word without a record is tested in what this learner needs most.",
  },
  exam_error_correction: {
    person: { kinds: ["area", "grammar"], areas: USE, most: 5 },
    words: false,
    how: "Build the errors from the mistakes this learner really makes, each time in a new sentence about another subject.",
  },
  exam_writing: { person: { kinds: [], rates: false, writing: false }, words: false, how: "" },
  sheet: {
    person: { most: 5 },
    known: 120,
    how: "Give the most room to what this learner needs: where prepositions, partners or forms are weak, those parts of the sheet must be the best ones. When a new word looks like one that is mixed up or known, say how the two differ. Never mention this profile.",
  },
  practice_write: {
    person: { kinds: ["grammar", "area"], areas: USE, most: 3, rates: false, writing: false },
    areas: ["meaning", ...USE],
    how: "For a word that went wrong, write at least two sentences and one question that turn on exactly that point (the preposition, the partner, the form, or the difference to the word it is taken for). Use the grammar this learner gets wrong correctly in some of the sentences. Never mention mistakes.",
  },
  use_reading: {
    person: { kinds: ["grammar", "area"], areas: ["meaning", ...USE], most: 4 },
    areas: ["meaning", ...USE],
    how: "Let the passage show the grammar and the prepositions this learner gets wrong several times, always correct, without pointing at them. Ask about the words that went wrong.",
  },
  use_writing: {
    person: { kinds: ["grammar", "area"], areas: USE, most: 3 },
    areas: USE,
    how: "Choose a question whose answer naturally needs the grammar this learner has to practise.",
  },
  mistakes: {
    person: { kinds: ["grammar", "area"], areas: USE, most: 3, rates: false },
    words: false,
    studied: 24,
    how: "Where it fits naturally, use some of the words the learner studies in the sentences.",
  },
  explain: {
    person: { most: 4 },
    how: "Explain at this learner's level. If this answer repeats something that went wrong before, say so in one friendly sentence and make the difference unmistakable. Compare with a word it was taken for.",
  },
  problem_word: { person: { kinds: ["mixed", "spelling", "area"], most: 3 }, how: "" },
  chat: { person: { most: 6 }, habits: true, patterns: 15, how: "" },
  analysis: { person: { most: 8 }, how: "" },
  coach: { person: { most: 12 }, habits: true, trouble: 15, how: "" },
};

/** Free notes that go with every request: the owner's for everyone, and the learner's own. */
function notes() {
  const prompts = require("./prompts");
  const general = prompts.getOwnersNotes();
  const own = prompts.getStandingNotes();
  return [
    general && `=== STANDING INSTRUCTIONS (always follow these) ===\n${general}\n=== END STANDING INSTRUCTIONS ===`,
    own && `=== STANDING NOTES FROM THE STUDENT (always honour these) ===\n${own.trim()}\n=== END STANDING NOTES ===`,
  ].filter(Boolean);
}

/**
 * The learner's profile for one request.
 * @param {Array} words the word rows this request is about
 * @param {{job?: string}} opts job: a key of JOBS
 */
function build(words, { job = "chat" } = {}) {
  const j = JOBS[job] || JOBS.chat;
  const list = words || [];
  const out = [];
  try {
    out.push("=== LEARNER PROFILE (from the app's own records and up to date; you have no other memory of this learner) ===");
    out.push(...person(j.person));
    if (j.habits) out.push(...habits());
    if (list.length && j.words !== false) {
      const skills = memory.skillsByWord();
      out.push(`Words of this request:\n${list.map((w) => wordLine(w, skills[w.id] || [], { areas: j.areas })).join("\n")}`);
    }
    if (j.patterns) {
      const lines = patternLines(list, j.patterns);
      if (lines.length) out.push(`Mistakes that come back:\n${lines.join("\n")}`);
    }
    if (j.known) {
      const known = knownWords(list, j.known);
      if (known.length) out.push(`Words this learner already knows: ${known.join(", ")}.`);
    }
    if (j.studied) {
      const studied = studiedWords(j.studied);
      if (studied.length) out.push(`Words this learner studies now: ${studied.join(", ")}.`);
    }
    if (j.trouble) {
      const worst = [...learner.profile().words.values()].filter((x) => x.list.some((t) => !t.healing)).sort((a, b) => b.weight - a.weight).slice(0, j.trouble);
      const lines = worst.map((x) => db.getWordById(x.id)).map((w) => [w, troubleText(w)]).filter(([, t]) => t);
      if (lines.length) out.push(`Words with the most trouble:\n${lines.map(([w, t]) => `- ${quote(headword(w.word))}: ${t}`).join("\n")}`);
    }
    const tips = WITH_NOTES.has(job) ? require("./coach").notes() : [];
    if (tips.length) out.push(`Notes of the learner's coach, who has read all the answers:\n${tips.map((n) => `- ${n}`).join("\n")}`);
    if (j.how) out.push(`How to use this: ${j.how}`);
    out.push("=== END LEARNER PROFILE ===");
  } catch (e) {
    // The profile helps, but no request may fail because of it.
    require("./logger").warn("learner", `The learner's profile could not be added: ${e.message}`);
    out.length = 0;
  }
  return [...out, ...notes()].join("\n\n");
}

// A preview for the "AI setup" tab. scope: "all" (every word) or a session id.
function preview(scope) {
  return build(scope === "all" || scope == null ? db.getAllWords() : db.getWordsBySession(Number(scope)), { job: "chat" });
}

module.exports = { build, preview, person, troubleText, NAME };
