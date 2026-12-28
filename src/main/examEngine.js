// Sectioned exam engine — generation, automatic quality checks, and marking.
//
// Why it is built this way: when one AI writes a whole exam in one go, quality
// depends entirely on how carefully that particular model follows a long list
// of rules — and every model skips some. So here:
//   1. The APP decides the exam's structure (which words go into which section,
//      how many items, which focus each item has).
//   2. The AI writes each section in its own small, focused request.
//   3. CODE checks every item against the student's rules (one correct MCQ
//      option, three distinct wrong ones; every error-correction sentence really
//      contains an error; no word leaked into its own definition; no hints…).
//      Failing items go back to the AI once with the exact problems listed;
//      items that still fail are dropped rather than shown.
//   4. MCQ options are shuffled by code, and MCQ answers are marked by code, so
//      the marking can never contradict the question.
// This keeps the exams consistent whichever AI company/model is selected.

const db = require("./db");
const ai = require("./aiService");
const prompts = require("./prompts");
const examConfig = require("./examConfig");
const learnerContext = require("./learnerContext");
const learner = require("./learner");
const logger = require("./logger");
const memory = require("./memory");
const similarity = require("./similarity");
const writing = require("./writing");

// ------------------------------------------------------------------ helpers

function norm(s) {
  return String(s == null ? "" : s)
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Compare free answers: ignore case, outer quotes and final punctuation.
function normAnswer(s) {
  return norm(s)
    .replace(/^["'(\[\s]+/, "")
    .replace(/["'.!?,;:)\]\s]+$/, "")
    .trim();
}

// "to appoint" / "the verdict" / "a gig" -> the bare word
function bareWord(s) {
  return normAnswer(s).replace(/^(to|a|an|the)\s+/, "").trim();
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// "fine (penalty)" -> "fine"; "sanctuary city" stays as is
function headword(word) {
  return String(word).replace(/\(.*?\)/g, "").trim();
}

// Loose stem used to check that an option/sentence contains the target word in
// some form: first word, first 4 letters (deprive -> depr: deprived,
// deprivation; deceive -> dece: deceptive, deceived).
function looseStem(word) {
  const first = headword(word).toLowerCase().split(/\s+/)[0] || "";
  return first.length <= 4 ? first : first.slice(0, 4);
}

// Stricter stem used to catch a definition clue that gives away its own
// answer: insolvent -> "insol", gig -> "gig" (whole word only).
function leakRegex(word) {
  const first = headword(word).toLowerCase().split(/\s+/)[0] || "";
  if (!first) return null;
  if (first.length < 6) return new RegExp(`\\b${escRe(first)}`, "i");
  return new RegExp(`\\b${escRe(first.slice(0, 5))}`, "i");
}

function containsWord(text, word) {
  const stem = looseStem(word);
  return !stem || norm(text).includes(stem);
}

// Hints and meta-commentary are never allowed inside questions or options.
// (Only real hints are caught — the word "careful" in an ordinary sentence is fine.)
const HINT_PATTERNS = [
  /\(\s*(?:careful|tricky|trick|hint|note|tip|think)[^)]*\)/i, // "(careful!)", "(note: …)"
  /\bcareful\s*!/i,
  /\bthink carefully\b/i,
  /\btrick(?:y)? question\b/i,
  /\b(?:all|none) of the above\b/i,
  /\bboth [A-E]\b/, // "both B and C" (capital option letters only)
  /\bboth (?:options|answers|choices)\b/i,
];
const HINT_RE = { test: (t) => HINT_PATTERNS.some((re) => re.test(String(t || ""))) };

function countOccurrences(hay, needle) {
  if (!needle) return 0;
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    n++;
    i = hay.indexOf(needle, i + needle.length);
  }
  return n;
}

/** The meaning studied: the learner's note, or what the study sheet says for the sentence met. */
function meaningOf(w) {
  if (!w) return "";
  if (w.note && String(w.note).trim()) return String(w.note).trim();
  const info = require("./today")._internal.infoFor(w, {});
  return (info && info.meaning) || "";
}
function wordLabel(w) {
  const m = meaningOf(w);
  return m ? `"${w.word}" (meaning studied: ${m})` : `"${w.word}"`;
}

/** What the learner's record says about a word, as far as it helps with this level. */
function recordOf(w, section) {
  const areas = section === "definitions" ? ["meaning", "recall"] : ["preposition", "collocation", "form", "register", "use", "meaning"];
  const t = learnerContext.troubleText(w, { areas });
  return t ? `went wrong: ${t}` : w.times_tested ? "nothing wrong lately" : "new word";
}

// ------------------------------------------------------- word selection

// How much a word deserves a place in an exam. Higher = more important:
// weak mastery, mistakes that are not healed yet (from every exercise, not only
// from exams), never tested, misunderstood, or overdue.
function importanceScore(w) {
  const t = learner.ofWord(w.id);
  let score = 100 - (w.mastery_score || 0) + Math.min(60, 30 * t.weight) + 4 * t.list.length;
  if (w.state === "misunderstood") score += 25;
  if (w.state === "new" || !w.times_tested) score += 15;
  if (w.next_review_date) {
    const overdueDays = (Date.now() - new Date(w.next_review_date).getTime()) / 86400000;
    if (overdueDays > 0) score += Math.min(Math.round(overdueDays), 30);
  }
  return score;
}

const FOCUS_ROTATION = ["collocation", "form", "preposition", "meaning", "grammar"];

/** What went wrong with a word and is still open, the worst first. */
const weakDimensions = (w) => learner.weakUse(w.id);

/**
 * What multiple choice asks about a word without a mistake of its own: what the
 * learner is weakest at, as far as the word has it (its study sheet knows its
 * preposition and its partners). given: how often each focus was handed out.
 */
function focusFor(w, given) {
  const areas = learner.profile().areas;
  const info = require("./today")._internal.infoFor(w, {});
  const can = FOCUS_ROTATION.filter((f) => !info || (f === "preposition" ? info.preposition : f === "collocation" ? info.collocation : true));
  const lack = (f) => {
    const a = areas[f === "grammar" ? "form" : f];
    return a && a.known ? Math.max(0, 92 - a.rate) / 10 : 1;
  };
  // Every focus gets its turn, a weak one more often.
  return can.slice().sort((a, b) => (given[a] || 0) / (1 + lack(a)) - (given[b] || 0) / (1 + lack(b)) || lack(b) - lack(a))[0] || "meaning";
}

// ------------------------------------------------------------ schemas

const ERROR_TYPES = ["meaning", "form", "collocation", "preposition", "grammar", "spelling"];

const POS_LIST = ["noun", "verb", "adjective", "adverb", "phrase", "other"];
const DISTRACTOR_KINDS = ["lookalike", "same_topic", "near_miss", "studied_word", "unrelated"];

// Level 1: 4-choice word-meaning items, written in two directions.
//   def_to_word: the stem is a meaning; the four options are words.
//   word_to_def: the stem shows the word; the four options are definitions.
const DEF_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          slot: { type: "integer", description: "the slot number given for this target" },
          word: { type: "string" },
          direction: { type: "string", enum: ["def_to_word", "word_to_def"], description: "copy the DIRECTION given for the slot" },
          stem: { type: "string", description: "the question shown to the student" },
          correct: { type: "string", description: "the single correct option" },
          correctPos: { type: "string", enum: POS_LIST, description: "part of speech of the correct word (or of the word the correct definition defines)" },
          whyCorrect: { type: "string", description: "one sentence: the meaning plus one natural collocation or example phrase" },
          distractors: {
            type: "array",
            description: "exactly three definitely-wrong options",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                pos: { type: "string", enum: POS_LIST, description: "part of speech of this option's word (or the word this definition describes)" },
                kind: { type: "string", enum: DISTRACTOR_KINDS },
                note: { type: "string", description: "def_to_word: this distractor word's own short meaning. word_to_def: the word this definition really describes and why it does not fit" },
              },
              required: ["text", "pos", "kind", "note"],
              additionalProperties: false,
            },
          },
        },
        required: ["slot", "word", "direction", "stem", "correct", "correctPos", "whyCorrect", "distractors"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const MCQ_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          slot: { type: "integer" },
          word: { type: "string" },
          focus: { type: "string", enum: ["collocation", "preposition", "form", "meaning", "grammar"] },
          format: { type: "string", enum: ["sentence", "gap"] },
          stem: { type: "string", description: "the question; for 'gap' it contains one blank written as _____" },
          correct: { type: "string", description: "the single correct option" },
          whyCorrect: { type: "string", description: "one sentence teaching the rule" },
          distractors: {
            type: "array",
            description: "exactly three definitely-wrong options",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                whyWrong: { type: "string" },
                errorType: { type: "string", enum: ERROR_TYPES },
                patternKey: { type: "string", description: "short label of this mistake, e.g. 'deprive + OF'" },
              },
              required: ["text", "whyWrong", "errorType", "patternKey"],
              additionalProperties: false,
            },
          },
        },
        required: ["slot", "word", "focus", "format", "stem", "correct", "whyCorrect", "distractors"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const EC_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          slot: { type: "integer" },
          word: { type: "string" },
          sentence: { type: "string", description: "the sentence shown, containing exactly one error" },
          errorText: { type: "string", description: "the wrong fragment, copied exactly from the sentence" },
          correction: { type: "string", description: "the text that replaces errorText" },
          rule: { type: "string" },
          errorType: { type: "string", enum: ERROR_TYPES },
          patternKey: { type: "string" },
        },
        required: ["slot", "word", "sentence", "errorText", "correction", "rule", "errorType", "patternKey"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const WRITING_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          slot: { type: "integer" },
          scenario: { type: "string", description: "a short topic idea: a noun phrase of 2–6 words, not a sentence, without the given words" },
        },
        required: ["slot", "scenario"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const SECTION_DEF = {
  definitions: { promptKey: "exam_definitions", schema: DEF_SCHEMA, maxTokens: 9000, crossCheck: true },
  mcq: { promptKey: "exam_mcq", schema: MCQ_SCHEMA, maxTokens: 10000, crossCheck: true },
  error_correction: { promptKey: "exam_error", schema: EC_SCHEMA, maxTokens: 6000, crossCheck: true },
  writing: { promptKey: "exam_writing", schema: WRITING_SCHEMA, maxTokens: 2500 },
};

// ------------------------------------------------------------ validators
// Each returns a list of problems (empty = item is acceptable).

// The target's word text (targets hold the database row in .word).
function tw(target) {
  const w = target && target.word;
  return w && typeof w === "object" ? String(w.word) : String(w || "");
}

function validateDefinition(item, target) {
  const p = [];
  const word = tw(target);
  const dir = target.direction;
  const stem = String(item.stem || "").trim();
  const correct = String(item.correct || "").trim();
  const ds = Array.isArray(item.distractors) ? item.distractors : [];
  const wc = (t) => String(t).split(/\s+/).filter(Boolean).length;

  if (item.direction && item.direction !== dir) p.push(`This slot must use direction "${dir}", not "${item.direction}".`);
  if (stem.length < 12) p.push("The question (stem) is missing or too short.");
  if (!correct) p.push("The correct option is missing.");
  if (ds.length !== 3) p.push(`There must be exactly 3 distractors (got ${ds.length}).`);
  const texts = [correct, ...ds.map((d) => String((d && d.text) || "").trim())];
  if (texts.some((t) => !t)) p.push("An option is empty.");
  const normed = texts.map(normAnswer);
  if (new Set(normed).size !== normed.length) p.push("Two options are identical — every option must be different.");
  ds.forEach((d, i) => {
    if (!d || !String(d.note || "").trim()) p.push(`Distractor ${i + 1} has no note.`);
  });
  if (texts.some((t) => HINT_RE.test(t)) || HINT_RE.test(stem))
    p.push("A hint, 'both', 'all/none of the above' or meta-comment appears in the question or options.");
  if (texts.some((t) => /\((?:[^)]*\b(?:correct|wrong|incorrect|right)\b[^)]*)\)/i.test(t)))
    p.push("An option contains a bracketed note revealing correctness.");
  if (/session\s*\d|\bS\d{1,2}\b/i.test(stem)) p.push("Never mention sessions.");

  const leak = leakRegex(word);
  if (dir === "def_to_word") {
    if (leak && leak.test(stem)) p.push(`The question contains the target word "${word}" (or a form of it) — it would give the answer away.`);
    if (!containsWord(correct, word)) p.push(`The correct option must be the target word "${word}" (or the form the question asks for).`);
    ds.forEach((d, i) => {
      if (leak && leak.test(String((d && d.text) || "")))
        p.push(`Distractor ${i + 1} ("${d.text}") is a form of the target word — a distractor must be a different word.`);
    });
    if (texts.some((t) => wc(t) > 3)) p.push("Every option must be a single word or a short phrase (at most 3 words).");
  } else if (dir === "word_to_def") {
    if (!containsWord(stem, word)) p.push(`The question must show the target word "${word}".`);
    texts.forEach((t, i) => {
      if (leak && leak.test(t)) p.push(`Option ${i === 0 ? "(the correct one)" : i} uses the target word — a definition must not contain the word it defines.`);
    });
    if (texts.some((t) => wc(t) < 3 || wc(t) > 28)) p.push("Every option must be a definition of 3–28 words.");
    const lens = texts.map((t) => t.length);
    const maxOther = Math.max(...lens.slice(1));
    if (texts.length === 4 && lens[0] > maxOther * 1.35 && lens[0] - maxOther > 15)
      p.push("The correct definition is much longer than the others — make all four definitions similar in length and detail.");
  } else {
    p.push("This slot has no valid direction.");
  }

  if (target.early) {
    ds.forEach((d, i) => {
      if (!d) return;
      if (["lookalike", "near_miss"].includes(d.kind))
        p.push(`This is an EARLY word: distractor ${i + 1} must be an unrelated, clearly different word or definition (kind "unrelated"), not "${d.kind}".`);
      if (dir === "def_to_word" && similarity.lookalike(String(d.text || ""), word))
        p.push(`This is an EARLY word: distractor ${i + 1} ("${d.text}") looks too much like "${word}" — use an unrelated word.`);
      if (dir === "def_to_word" && (target.similarNames || []).map((x) => x.toLowerCase()).includes(normAnswer(d.text)))
        p.push(`This is an EARLY word: "${d.text}" is easily confused with "${word}" — use an unrelated word.`);
    });
  }

  const poss = [item.correctPos, ...ds.map((d) => d && d.pos)];
  if (poss.every(Boolean) && !poss.includes("other") && !poss.includes("phrase") && new Set(poss).size > 1)
    p.push("All four options must belong to the same part of speech (the correct option and the distractors).");
  return p;
}

function validateMcq(item, target) {
  const p = [];
  const stem = String(item.stem || "").trim();
  const correct = String(item.correct || "").trim();
  const ds = Array.isArray(item.distractors) ? item.distractors : [];
  if (stem.length < 10) p.push("The stem is missing or too short.");
  if (!correct) p.push("The correct option is missing.");
  if (ds.length !== 3) p.push(`There must be exactly 3 distractors (got ${ds.length}).`);
  const texts = [correct, ...ds.map((d) => String((d && d.text) || "").trim())];
  if (texts.some((t) => !t)) p.push("An option is empty.");
  const normed = texts.map(normAnswer);
  if (new Set(normed).size !== normed.length) p.push("Two options are identical — every option must be different.");
  ds.forEach((d, i) => {
    if (!d || !String(d.whyWrong || "").trim()) p.push(`Distractor ${i + 1} has no reason why it is wrong.`);
  });
  if (texts.some((t) => HINT_RE.test(t)) || HINT_RE.test(stem)) p.push("A hint, 'both', 'all/none of the above' or meta-comment appears in the stem or options.");
  if (texts.some((t) => /\((?:[^)]*\b(?:correct|wrong|incorrect|right)\b[^)]*)\)/i.test(t)))
    p.push("An option contains a bracketed note revealing correctness.");
  if (item.format === "sentence") {
    const missing = texts.filter((t) => !containsWord(t, tw(target)));
    if (missing.length)
      p.push(
        `Format is "sentence" but ${missing.length} option(s) do not contain the tested word "${tw(target)}" — all four options must contain it.`
      );
  } else if (item.format === "gap") {
    if (!/_{3,}/.test(stem)) p.push('Format is "gap" but the stem has no blank written as _____.');
    if ((stem.match(/_{3,}/g) || []).length > 1) p.push("The stem must contain exactly ONE blank.");
    if (texts.some((t) => t.split(/\s+/).length > 6)) p.push("Gap options must be short (1–5 words).");
  } else {
    p.push('format must be "sentence" or "gap".');
  }
  // The correct option should not stand out as by far the longest.
  const lens = texts.map((t) => t.length);
  const maxOther = Math.max(...lens.slice(1));
  if (texts.length === 4 && lens[0] > maxOther * 1.35 && lens[0] - maxOther > 12)
    p.push("The correct option is much longer than the others — make the options similar in length.");
  return p;
}

function validateError(item, target) {
  const p = [];
  const sentence = String(item.sentence || "").trim();
  const errorText = String(item.errorText || "").trim();
  const correction = String(item.correction || "").trim();
  if (sentence.split(/\s+/).length < 8) p.push("The sentence is missing or too short.");
  if (!errorText) p.push("errorText is empty.");
  if (!String(item.rule || "").trim()) p.push("rule is empty.");
  if (errorText) {
    const n = countOccurrences(sentence, errorText);
    if (n === 0) p.push(`errorText "${errorText}" does not appear in the sentence exactly as written — copy it character-for-character.`);
    if (n > 1) p.push(`errorText "${errorText}" appears more than once — include more words so it is unique.`);
  }
  if (norm(errorText) === norm(correction)) p.push("correction is identical to errorText — the sentence would contain no error. Every sentence MUST contain an error.");
  if (!containsWord(sentence, tw(target))) p.push(`The sentence must use the target word "${tw(target)}".`);
  if (HINT_RE.test(sentence)) p.push("The sentence contains a hint.");
  if (/["“”]/.test(errorText) && !/["“”]/.test(sentence)) p.push("Do not mark the error with quotes.");
  return p;
}

// v28: the writing task gives only a short topic idea (an optional hint), so
// the student cannot copy a ready-made sentence from the question.
function validateWriting(item, target) {
  const p = [];
  const sc = String(item.scenario || "").trim().replace(/[.!]+$/, "");
  if (sc.length < 3) p.push("The topic idea is missing.");
  if (sc.split(/\s+/).length > 8 || sc.length > 70) p.push("The topic idea must be a short noun phrase of 2–6 words, not a sentence.");
  if (/^(write|describe|imagine|tell|explain|discuss)\b/i.test(sc)) p.push("The topic idea must not be an instruction; give only the subject (e.g. \"Working from home\").");
  if (/session\s*\d|\bS\d{1,2}\b/i.test(sc)) p.push("Never mention sessions.");
  const words = (target && target.words) || [];
  for (const w of words) {
    const stem = String(w.word || "").toLowerCase().replace(/(e|es|s|ed|ing)$/, "");
    if (stem.length >= 4 && sc.toLowerCase().includes(stem)) p.push(`The topic idea must not contain the given word "${w.word}".`);
  }
  return p;
}

const VALIDATORS = {
  definitions: validateDefinition,
  mcq: validateMcq,
  error_correction: validateError,
  writing: validateWriting,
};

// ------------------------------------------------------------ prompt text

function targetLines(section, targets) {
  return targets
    .map((t, i) => {
      const slot = i + 1;
      if (section === "writing") {
        return `Slot ${slot}: words ${t.words.map((w) => wordLabel(w)).join(", ")}`;
      }
      const w = t.word;
      let line = `Slot ${slot}: ${wordLabel(w)} — ${recordOf(w, section)}`;
      if (section === "mcq") line += ` — suggested focus: ${t.focus}`;
      if (section === "definitions") line += ` — DIRECTION: ${t.direction}`;
      // Keep similar words apart while a word is new; contrasts once stable.
      if (t.early) {
        const avoid = t.similarNames && t.similarNames.length ? ` Do not use: ${t.similarNames.join(", ")}.` : "";
        if (section === "definitions")
          line += ` — EARLY WORD: every distractor must be kind "unrelated" (or a clearly different well-known studied word): no look-alikes, no near-synonyms, no same-topic words.${avoid}`;
        if (section === "mcq") line += ` — EARLY WORD: never use a confusable or similar word as an option; test only the focus.${avoid}`;
        if (section === "error_correction")
          line += ` — EARLY WORD: do NOT build the error from a confusable word; use a preposition, form, collocation or countability error.${avoid}`;
      } else if (t.rival) {
        line +=
          section === "mcq"
            ? ` — TAKEN FOR "${t.rival}" BEFORE: use the format "gap" with a sentence in which only "${tw(t)}" is right; "${t.rival}" (in the same form) is one of the distractors, the other two are clearly different words`
            : ` — TAKEN FOR "${t.rival}" BEFORE: "${t.rival}" (or its definition) must be one of the distractors, the other two are clearly different words`;
      } else if (t.similarNames && t.similarNames.length && (section === "definitions" || section === "error_correction")) {
        line += ` — STABLE WORD: a contrast with one of these confusable words is welcome: ${t.similarNames.join(", ")}`;
      }
      if (section === "error_correction" && t.pattern) {
        line +=
          ` — ${t.pattern.optional ? "if it fits naturally, build the error from" : "re-test this known mistake pattern"}: ` +
          `[${t.pattern.pattern_key}] ${t.pattern.rule || ""}`;
      }
      return line;
    })
    .join("\n");
}

function sectionSystem(section, config) {
  return (
    prompts.getPrompt("exam_base") +
    "\n\n" +
    prompts.getPrompt(SECTION_DEF[section].promptKey) +
    "\n\n" +
    examConfig.complexityText(config.complexity)
  );
}

// Place returned items by slot (1-based); items without a usable slot fill the
// remaining gaps in order.
function placeBySlot(items, n) {
  const out = new Array(n).fill(null);
  const leftovers = [];
  (items || []).forEach((it) => {
    const s = Number(it && it.slot);
    if (Number.isInteger(s) && s >= 1 && s <= n && !out[s - 1]) out[s - 1] = it;
    else leftovers.push(it);
  });
  for (let i = 0; i < n && leftovers.length; i++) if (!out[i]) out[i] = leftovers.shift();
  return out;
}

// ------------------------------------------------------------ generation

// ---- blind cross-check (v39: every section with a fixed answer)
// A second, independent request answers each finished question WITHOUT seeing
// the answer key. If it picks a different option, or says another option could
// also be correct, the item is sent back for rewriting. This is what catches
// distractors that are secretly synonyms of the answer.
const SOLVER_SYSTEM =
  "You are a strict English-language examiner checking vocabulary questions. For each numbered question, " +
  "decide which ONE lettered option correctly answers it. Then list every OTHER option that a fluent native " +
  "speaker could also defend as a correct answer (synonyms, near-synonyms, another valid sense). Be strict: " +
  "if no other option fits, return an empty list. Judge the English itself, not what the author may have intended.";

const SOLVER_SCHEMA = {
  type: "object",
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          n: { type: "integer" },
          best: { type: "string", enum: ["A", "B", "C", "D"] },
          alsoCorrect: { type: "array", items: { type: "string", enum: ["A", "B", "C", "D"] } },
        },
        required: ["n", "best", "alsoCorrect"],
        additionalProperties: false,
      },
    },
  },
  required: ["answers"],
  additionalProperties: false,
};

// Returns one list of problems per item (empty list = passed or not checked).
async function crossCheckDefinitions(items) {
  const out = items.map(() => []);
  if (!items.length) return out;
  const shuffled = items.map((it) => shuffle([String(it.correct).trim(), ...it.distractors.map((d) => String(d.text).trim())]));
  const text = items
    .map((it, k) => `[${k + 1}] ${it.stem}\n` + shuffled[k].map((o, j) => `  ${"ABCD"[j]}. ${o}`).join("\n"))
    .join("\n\n");
  try {
    const data = await ai.callJson({ feature: "writing", system: SOLVER_SYSTEM, user: text, schema: SOLVER_SCHEMA, maxTokens: 3000 });
    (data.answers || []).forEach((a) => {
      const k = Number(a.n) - 1;
      if (!(k >= 0 && k < items.length)) return;
      const opts = shuffled[k];
      const best = opts["ABCD".indexOf(a.best)];
      const correct = String(items[k].correct).trim();
      if (best !== undefined && normAnswer(best) !== normAnswer(correct)) {
        out[k].push(
          `An independent examiner chose "${best}" instead of the intended answer "${correct}", so the question is ambiguous or misleading. ` +
            "Rewrite it so that only the intended answer fits and every distractor is clearly wrong."
        );
      }
      (a.alsoCorrect || []).forEach((l) => {
        const o = opts["ABCD".indexOf(l)];
        if (o !== undefined && normAnswer(o) !== normAnswer(correct) && normAnswer(o) !== normAnswer(best || "")) {
          out[k].push(`An independent examiner judged that the distractor "${o}" could ALSO be correct. Replace it with an option that is definitely wrong.`);
        }
      });
    });
  } catch (err) {
    logger.warn("exam", `The independent answer check could not run (${err.message}); items were used without it.`);
  }
  return out;
}

// Level 3A: the deliberate error must be a real one, and the sentence must have
// no mistake left once it is corrected.
async function crossCheckErrors(items, targets) {
  const out = items.map(() => []);
  if (!items.length) return out;
  try {
    const parts = items.map(errorParts);
    const uses = items.map((_, k) => usesMeaning(parts[k].head + parts[k].right + parts[k].tail, targets[k].word));
    const asked = uses.filter(Boolean);
    const res = await writing.review([...parts.flatMap((x) => [{ kind: "part", ...x }, { kind: "clean", sentence: x.head + x.right + x.tail }]), ...asked]);
    items.forEach((_, k) => {
      const use = uses[k] && res[2 * items.length + asked.indexOf(uses[k])];
      if (use && !use.pass) out[k].push(otherMeaning(targets[k].word));
      const [part, clean] = [res[2 * k], res[2 * k + 1]];
      if (part && !part.pass) out[k].push(`An independent examiner did not agree that "${parts[k].wrong}" is wrong and "${parts[k].right}" is right in this sentence. Build a new sentence with an error that every teacher marks as wrong.`);
      if (clean && !clean.pass) out[k].push("An independent examiner found another mistake, or unnatural English, in the corrected sentence. Everything outside the one error must be correct and natural.");
    });
  } catch (err) {
    logger.warn("exam", `The independent sentence check could not run (${err.message}); items were used without it.`);
  }
  return out;
}
// The sentence must use the meaning the student learns, not another one of the same word.
const otherMeaning = (w) => `An independent examiner found that this sentence does not use "${w.word}" with the meaning studied: ${meaningOf(w)}. Write another item with exactly this meaning.`;
function usesMeaning(sentence, w) {
  const meaning = meaningOf(w);
  const at = meaning && writing.formAt(sentence, headword(w.word));
  return at ? { kind: "word", word: headword(w.word), meaning, sentence: `${sentence.slice(0, at[0])}[${sentence.slice(at[0], at[1])}]${sentence.slice(at[1])}` } : null;
}
async function crossCheckMeaning(items, targets) {
  const out = items.map(() => []);
  const list = items.map((it, k) => {
    const correct = String(it.correct || "").trim();
    const stem = String(it.stem || "").trim();
    return usesMeaning(it.format === "sentence" ? correct : /_{2,}/.test(stem) ? stem.replace(/_{2,}/, correct) : stem, targets[k].word);
  });
  const asked = list.filter(Boolean);
  if (!asked.length) return out;
  try {
    const res = await writing.review(asked);
    list.forEach((x, k) => {
      const r = x && res[asked.indexOf(x)];
      if (r && !r.pass) out[k].push(otherMeaning(targets[k].word));
    });
  } catch (err) {
    logger.warn("exam", `The check of the meanings could not run (${err.message}); items were used without it.`);
  }
  return out;
}

/** An error sentence taken apart: what stands before and after its error. */
function errorParts(m) {
  const sentence = String(m.sentence || "").trim();
  const wrong = String(m.errorText || "").trim();
  const at = Math.max(0, sentence.indexOf(wrong));
  return { head: sentence.slice(0, at), wrong, right: String(m.correction || "").trim(), tail: sentence.slice(at + wrong.length) };
}

async function runSection(section, targets, ctx) {
  const def = SECTION_DEF[section];
  const system = sectionSystem(section, ctx.config);
  const extra = section === "definitions" && ctx.pool ? `\n\n${ctx.pool}` : "";
  const header =
    section === "writing"
      ? `Write ${targets.length} free-writing task(s):`
      : `Write ${targets.length} item(s), one per slot:`;

  const data = await ai.callJson({
    feature: "exam",
    system,
    user: `${ctx.profile(section, targets)}${extra}\n\n${header}\n${targetLines(section, targets)}`,
    schema: def.schema,
    maxTokens: def.maxTokens,
  });

  let items = placeBySlot(data && data.items, targets.length);
  const validate = VALIDATORS[section];

  // Rule check (code) + optional blind cross-check (second AI request).
  const checkAll = async (list, tgts) => {
    const probs = list.map((it, i) => (it ? validate(it, tgts[i]) : ["No item was returned for this slot."]));
    if (def.crossCheck) {
      const idx = list.map((it, i) => (it && !probs[i].length ? i : -1)).filter((i) => i >= 0);
      if (idx.length) {
        const check = { error_correction: crossCheckErrors, mcq: crossCheckMeaning }[section] || crossCheckDefinitions;
        const more = await check(idx.map((i) => list[i]), idx.map((i) => tgts[i]));
        idx.forEach((i, k) => probs[i].push(...more[k]));
      }
    }
    return probs;
  };

  const firstProbs = await checkAll(items, targets);
  const failures = [];
  items.forEach((it, i) => {
    if (firstProbs[i].length) failures.push({ i, problems: firstProbs[i], item: it });
  });

  // One repair round: send back only the failing items with the exact problems.
  if (failures.length) {
    logger.warn(
      "exam",
      `${section}: ${failures.length} item(s) failed the automatic checks — asking the AI to rewrite them.`,
      failures.map((f) => `Slot ${f.i + 1}: ${f.problems.join(" ")}`).join("\n")
    );
    const repairTargets = failures.map((f) => targets[f.i]);
    const lines = failures
      .map((f, k) => {
        const slotLine = targetLines(section, [targets[f.i]]).replace(/^Slot 1:/, `Slot ${k + 1}:`);
        return (
          `${slotLine}\n  Your previous version: ${JSON.stringify(f.item || {})}\n` +
          `  Problems found by the automatic check — fix ALL of them:\n  - ${f.problems.join("\n  - ")}`
        );
      })
      .join("\n\n");
    try {
      const fix = await ai.callJson({
        feature: "exam",
        system,
        user:
          `${ctx.profile(section, repairTargets)}${extra}\n\nSome items you wrote broke the rules. Rewrite ONLY these ${failures.length} item(s), ` +
          `numbering slots 1..${failures.length} as below:\n\n${lines}`,
        schema: def.schema,
        maxTokens: def.maxTokens,
      });
      const fixed = placeBySlot(fix && fix.items, failures.length);
      const fixedProbs = await checkAll(fixed, repairTargets);
      const still = [];
      failures.forEach((f, k) => {
        if (!fixedProbs[k].length) items[f.i] = fixed[k];
        else {
          items[f.i] = null;
          still.push(`Slot ${f.i + 1} (${(repairTargets[k].word && repairTargets[k].word.word) || "writing"}): ${fixedProbs[k].join(" ")}`);
        }
      });
      if (still.length) {
        logger.warn("exam", `${section}: ${still.length} item(s) still broke the rules and were left out.`, still.join("\n"));
      } else {
        logger.ok("exam", `${section}: all rewritten items now pass the checks.`);
      }
    } catch (err) {
      logger.warn("exam", `${section}: the rewrite request failed (${err.message}); broken items were left out.`);
      failures.forEach((f) => (items[f.i] = null));
    }
  }

  return items.map((it, i) => (it ? toQuestion(section, it, targets[i]) : null)).filter(Boolean);
}

function toQuestion(section, it, target) {
  if (section === "definitions") {
    const w = target.word;
    const dir = target.direction;
    const hw = headword(w.word);
    const opts = [
      { text: String(it.correct).trim(), correct: true },
      ...it.distractors.map((d) => ({ text: String(d.text).trim(), correct: false, note: String(d.note || "").trim() })),
    ];
    const shuffled = shuffle(opts);
    const notes = {};
    shuffled.forEach((o) => {
      if (o.correct) return;
      notes[o.text] =
        dir === "def_to_word"
          ? { whyWrong: `"${o.text}" means: ${o.note.replace(/[.\s]+$/, "")}.`, errorType: "meaning", patternKey: `"${hw}" mixed up with "${o.text}"` }
          : { whyWrong: o.note, errorType: "meaning", patternKey: `meaning of "${hw}"` };
    });
    return {
      section,
      type: "meaning_choice",
      focus: "meaning",
      difficulty: "recognition",
      word: w.word,
      wordId: w.id,
      prompt: String(it.stem).trim(),
      options: shuffled.map((o) => o.text),
      answerKey: String(it.correct).trim(),
      group: "",
      meta: { format: dir, direction: dir, whyCorrect: it.whyCorrect, optionNotes: notes },
    };
  }
  if (section === "mcq") {
    const w = target.word;
    const opts = [
      { text: String(it.correct).trim(), correct: true },
      ...it.distractors.map((d) => ({
        text: String(d.text).trim(),
        correct: false,
        whyWrong: d.whyWrong,
        errorType: d.errorType,
        patternKey: d.patternKey || "",
      })),
    ];
    const shuffled = shuffle(opts);
    const notes = {};
    shuffled.forEach((o) => {
      if (!o.correct) notes[o.text] = { whyWrong: o.whyWrong, errorType: o.errorType, patternKey: o.patternKey };
    });
    return {
      section,
      type: it.focus === "grammar" ? "form" : it.focus,
      focus: it.focus,
      difficulty: "recognition",
      word: w.word,
      wordId: w.id,
      prompt: String(it.stem).trim(),
      options: shuffled.map((o) => o.text),
      answerKey: String(it.correct).trim(),
      group: "",
      meta: { format: it.format, whyCorrect: it.whyCorrect, optionNotes: notes },
    };
  }
  if (section === "error_correction") {
    const w = target.word;
    const sentence = String(it.sentence).trim();
    const corrected = sentence.replace(String(it.errorText).trim(), () => String(it.correction).trim());
    return {
      section,
      type: "error_correction",
      difficulty: "production",
      word: w.word,
      wordId: w.id,
      prompt: sentence,
      options: [],
      answerKey: corrected,
      group: "",
      meta: {
        sentence,
        errorText: String(it.errorText).trim(),
        correction: String(it.correction).trim(),
        correctedSentence: corrected,
        rule: it.rule,
        errorType: it.errorType,
        patternKey: (target.pattern && !target.pattern.optional && target.pattern.pattern_key) || it.patternKey || "",
      },
    };
  }
  // writing
  const ws = target.words;
  return {
    section: "writing",
    type: "production",
    difficulty: "production",
    word: ws.map((w) => w.word).join(", "),
    wordId: ws[0] ? ws[0].id : null,
    wordIds: ws.map((w) => w.id),
    words: ws.map((w) => w.word),
    prompt: String(it.scenario).trim(),
    options: [],
    answerKey: "",
    group: "",
    meta: { scenario: String(it.scenario).trim() },
  };
}

// Problems the student reported on earlier questions — sent with every
// generation request so the AI stops repeating them. This is how the exam
// maker learns from the student's feedback, not only from his answers.
function feedbackLessons(section) {
  let rows = [];
  try {
    rows = db.getRecentFeedback(40).filter((f) => f.section === section).slice(0, 8);
  } catch (e) {
    return "";
  }
  if (!rows.length) return "";
  const REASONS = {
    two_correct: "more than one option was correct",
    no_correct: "no option was correct",
    no_error: "the 'error' sentence actually had no error",
    extra_error: "the sentence contained more than one error",
    other_meaning: "the question used another meaning of the word than the one studied",
    ambiguous: "the question was ambiguous",
    unnatural: "the English in the question was unnatural",
    wrong_marking: "the marking was wrong",
    too_easy: "the question was too easy / gave the answer away",
    other: "other problem",
  };
  return (
    "\n\nPROBLEMS THE STUDENT REPORTED IN EARLIER EXAMS — never repeat these mistakes:\n" +
    rows
      .map((f) => {
        let q = {};
        try {
          q = JSON.parse(f.question_json || "{}");
        } catch (e) {
          /* ignore */
        }
        return (
          `- [${f.section}] ${REASONS[f.reason] || f.reason}${f.note ? ` — student's note: "${f.note}"` : ""}` +
          (q.prompt ? `\n    question was: ${String(q.prompt).slice(0, 160)}` : "") +
          (q.options && q.options.length ? `\n    options: ${q.options.join(" | ").slice(0, 200)}` : "")
        );
      })
      .join("\n")
  );
}

/** Subjects of the last writing tasks, so that none comes twice. */
function earlierTopics() {
  const list = [];
  for (const e of db.getExams().slice(0, 6))
    for (const q of (db.getExamById(e.id) || { questions: [] }).questions) if (q.section === "writing" && q.prompt) list.push(q.prompt);
  return list.length ? `\n\nTopic ideas already used (choose others): ${[...new Set(list)].slice(0, 12).join("; ")}.` : "";
}

// Which direction each Level 1 question takes. New / weak words are tested
// word → meaning (recognise the meaning); known words meaning → word (recall
// the right word among look-alikes). At least 40% of each direction appears.
function assignDirections(words) {
  const n = words.length;
  const dirs = words.map((w) => {
    const m = Number(w.mastery_score) || 0;
    if (!w.times_tested || m < 30) return "word_to_def";
    if (m >= 60) return "def_to_word";
    return null;
  });
  let flip = 0;
  for (let i = 0; i < n; i++) if (!dirs[i]) dirs[i] = flip++ % 2 === 0 ? "def_to_word" : "word_to_def";
  const minEach = n >= 2 ? Math.ceil(n * 0.4) : 0;
  const idxOf = (d) => dirs.map((x, i) => (x === d ? i : -1)).filter((i) => i >= 0);
  const ensure = (want, from, sortFn) => {
    let have = idxOf(want).length;
    const cand = idxOf(from).sort(sortFn);
    while (have < minEach && cand.length) {
      dirs[cand.shift()] = want;
      have++;
    }
  };
  const mastery = (i) => Number(words[i].mastery_score) || 0;
  ensure("def_to_word", "word_to_def", (a, b) => mastery(b) - mastery(a));
  ensure("word_to_def", "def_to_word", (a, b) => mastery(a) - mastery(b));
  return words.map((w, i) => ({ word: w, direction: dirs[i] }));
}

// Phase 3: a word is EARLY until its meaning or recall memory lasts 14+ days.
// Early words get unrelated distractors; stable words may get contrasts with
// their confusable words. Adds t.early and t.similarNames to each target.
function markEarly(plan2) {
  let skills = {};
  let sim = new Map();
  let all = [];
  try {
    skills = memory.skillsByWord();
    all = db.getAllWords();
    sim = similarity.similarMap(all);
  } catch (e) {
    return;
  }
  const byId = new Map(all.map((w) => [w.id, w]));
  for (const [section, targets] of plan2) {
    if (section === "writing") continue;
    for (const t of targets) {
      if (!t || !t.word) continue;
      // Two words that were taken for each other already have to be told apart.
      const rival = (section === "definitions" || (section === "mcq" && t.focus === "meaning")) && learner.rivalOf(t.word.id);
      t.rival = rival ? headword(rival.word) : "";
      t.early = !t.rival && !similarity.isStable(skills[t.word.id] || []);
      t.similarNames = Array.from(sim.get(t.word.id) || [])
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((w) => headword(w.word))
        .slice(0, 6);
    }
  }
}

// Other words the student has studied: an optional source of distractors that
// doubles as extra practice. (Only a suggestion — the AI must still make sure
// each one is clearly wrong for the item.)
function distractorPool(examWords) {
  try {
    const inExam = new Set(examWords.map((w) => w.id));
    const everyone = db.getAllWords();
    // Never offer a word that is easily confused with a word in this exam;
    // well-known words first (they make good "unrelated" distractors).
    let sim = new Map();
    try {
      sim = similarity.similarMap(everyone);
    } catch (e) {
      sim = new Map();
    }
    const clash = new Set();
    examWords.forEach((w) => (sim.get(w.id) || new Set()).forEach((id) => clash.add(id)));
    const all = everyone.filter((w) => !inExam.has(w.id) && !clash.has(w.id));
    if (!all.length) return "";
    const known = shuffle(all.filter((w) => (w.mastery_score || 0) >= 60 || ["learned", "mastered"].includes(w.state)));
    const rest = shuffle(all.filter((w) => !known.includes(w)));
    const picked = [...known, ...rest].slice(0, 30).map((w) => headword(w.word));
    return (
      "OPTIONAL DISTRACTOR POOL — other words this student has studied. You may use one as a distractor (kind \"studied_word\") " +
      "ONLY if it is a plausible but DEFINITELY wrong choice for that slot: " +
      picked.join(", ")
    );
  } catch (e) {
    return "";
  }
}

/**
 * Write the exam for a plan made by examPlanner (the same plan the student
 * previewed). Returns { questions, warnings }.
 */
// v34: roughly what writing this exam takes (measured on real exams): each
// level is one request with the learner's profile, Level 1 has a second request
// that checks it, and some items are written again.
function estimate(plan) {
  const levels = Object.values(plan.levels || {}).filter((t) => t && t.length);
  const items = levels.reduce((n, t) => n + t.length, 0);
  return { requests: levels.length + 2, tokens: levels.length * 4500 + items * 400 + 2500 };
}

async function generate(plan) {
  const words = plan.words;
  const mode = plan.source;
  const complexity = (plan.difficulty && plan.difficulty.level) || "standard";
  // Each level gets the part of the learner's profile that it can use.
  const profile = (section, targets) =>
    learnerContext.build(targets.flatMap((t) => t.words || [t.word]), { job: `exam_${section}` }) +
    feedbackLessons(section) +
    (section === "writing"
      ? earlierTopics()
      : mode === "mistakes" || mode === "exam"
      ? "\n\nThis is a MISTAKE-PRACTICE exam: aim every item at the student's recorded mistakes."
      : mode === "smart"
      ? "\n\nThis is a SMART REVIEW exam mixing new words, words due for review, words with recent mistakes and well-known words for consolidation."
      : "");
  const ctx = { config: { complexity }, profile, pool: distractorPool(words) };

  const plan2 = [
    ["definitions", assignDirections(plan.levels.definitions)],
    ["mcq", plan.levels.mcq],
    ["error_correction", plan.levels.error_correction],
    ["writing", plan.levels.writing],
  ].filter(([, t]) => t.length);
  markEarly(plan2);

  logger.info(
    "exam",
    `Exam plan: ${plan2.map(([s, t]) => `${s} ${t.length}`).join(", ")} (difficulty: ${complexity}). Writing each level in a separate request…`
  );

  // Levels are independent, so request them in parallel.
  const settled = await Promise.allSettled(plan2.map(([section, targets]) => runSection(section, targets, ctx)));

  const questions = [];
  const warnings = [];
  settled.forEach((r, i) => {
    const section = plan2[i][0];
    if (r.status === "fulfilled") {
      questions.push(...r.value);
      if (r.value.length < plan2[i][1].length)
        warnings.push(`${section}: ${plan2[i][1].length - r.value.length} item(s) were left out because they broke the exam rules.`);
    } else {
      warnings.push(`${section} could not be written: ${r.reason && r.reason.message}`);
      logger.error("exam", `Section ${section} FAILED: ${r.reason && r.reason.message}`);
    }
  });

  if (!questions.length) {
    const firstErr = settled.find((r) => r.status === "rejected");
    throw new Error(firstErr ? firstErr.reason.message : "The AI returned no usable questions.");
  }
  return { questions, warnings };
}

// ------------------------------------------------------------ marking

const GRADE_SCHEMA = () => ({
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "the item id given, e.g. Q7" },
          verdict: { type: "string", enum: ["correct", "partial", "incorrect"] },
          correctAnswer: { type: "string" },
          explanation: { type: "string" },
          errorType: { type: "string", enum: [...ERROR_TYPES, "none"] },
          mistakes: writing.mistakeSchema("writing and error_correction items: every mistake in the student's own answer; empty array otherwise"),
          wordResults: {
            type: "array",
            description: "writing items only: one entry per target word; empty array otherwise",
            items: {
              type: "object",
              properties: {
                word: { type: "string" },
                verdict: { type: "string", enum: ["correct", "partial", "incorrect"] },
                errorType: { type: "string", enum: [...ERROR_TYPES, "none"] },
              },
              required: ["word", "verdict", "errorType"],
              additionalProperties: false,
            },
          },
        },
        required: ["id", "verdict", "correctAnswer", "explanation", "errorType", "wordResults", "mistakes"],
        additionalProperties: false,
      },
    },
    summary: { type: "string" },
  },
  required: ["results", "summary"],
  additionalProperties: false,
});

const NO_ERROR_ANSWERS = new Set(["correct", "no error", "no mistake", "it is correct", "ok", "okay", "none", "no errors"]);

// The "I don't know" option of every choice item. Choosing it is an honest
// miss: marked incorrect, but it records no mistake pattern, raises no error
// counter and does not count as a misunderstanding of the word.
const IDK = "__idk__";

function gradeMcqByCode(q, answer) {
  const a = String(answer || "").trim();
  const notes = (q.meta && q.meta.optionNotes) || {};
  const why = (q.meta && q.meta.whyCorrect) || "";
  if (a === IDK) {
    return {
      verdict: "incorrect",
      idk: true,
      correctAnswer: q.answerKey,
      explanation: `You chose "I don't know" — honest, and better than a guess. The answer is "${q.answerKey}". ${why}`.trim(),
      errorType: "none",
      patternKey: "",
      gradedBy: "app",
    };
  }
  if (!a) {
    return { verdict: "incorrect", correctAnswer: q.answerKey, explanation: `Not answered. ${why}`.trim(), errorType: "none", gradedBy: "app" };
  }
  if (normAnswer(a) === normAnswer(q.answerKey)) {
    return { verdict: "correct", correctAnswer: q.answerKey, explanation: why, errorType: "none", gradedBy: "app" };
  }
  const note = notes[a] || Object.entries(notes).find(([t]) => normAnswer(t) === normAnswer(a))?.[1] || {};
  return {
    verdict: "incorrect",
    correctAnswer: q.answerKey,
    explanation: [note.whyWrong, why].filter(Boolean).join(" "),
    errorType: note.errorType || "none",
    patternKey: note.patternKey || "",
    patternRule: note.whyWrong || "",
    gradedBy: "app",
  };
}

// Returns a result, or null when the AI has to judge.
function gradeByCode(q, answer) {
  const a = String(answer == null ? "" : answer).trim();
  if (q.section === "mcq") return gradeMcqByCode(q, a);

  // New Level 1 items are 4-choice; marked by code exactly like Level 2.
  if (q.section === "definitions" && q.options && q.options.length) return gradeMcqByCode(q, a);

  if (q.section === "definitions") {
    const accepted = ((q.meta && q.meta.acceptedAnswers) || [q.answerKey]).map(bareWord);
    if (!a) return { verdict: "incorrect", correctAnswer: accepted[0], explanation: `Not answered — the answer is "${accepted[0]}".`, errorType: "meaning", gradedBy: "app" };
    if (accepted.includes(bareWord(a))) return { verdict: "correct", correctAnswer: accepted[0], explanation: "", errorType: "none", gradedBy: "app" };
    return null;
  }

  if (q.section === "error_correction") {
    const m = q.meta || {};
    const fix = `The error was "${m.errorText}" → "${m.correction}". ${m.rule || ""}`.trim();
    if (!a || NO_ERROR_ANSWERS.has(normAnswer(a)) || normAnswer(a) === normAnswer(m.sentence)) {
      return {
        verdict: "incorrect",
        correctAnswer: m.correctedSentence,
        explanation: `Every sentence in this section contains one error, so this one needed fixing. ${fix}`,
        errorType: m.errorType || "grammar",
        gradedBy: "app",
      };
    }
    if (normAnswer(a) === normAnswer(m.correctedSentence)) {
      return { verdict: "correct", correctAnswer: m.correctedSentence, explanation: m.rule || "", errorType: "none", gradedBy: "app" };
    }
    return null;
  }

  if (q.section === "writing") {
    if (!a) return { verdict: "incorrect", correctAnswer: "", explanation: "Not answered.", errorType: "none", gradedBy: "app", wordResults: [] };
    return null;
  }
  return null;
}

function aiItemText(q, i, answer) {
  const id = `Q${i + 1}`;
  if (q.section === "definitions") {
    return (
      `[${id}] type: definition | target word: "${q.word}"\n` +
      `Clue shown: ${q.prompt}\nAccepted answers: ${(q.meta.acceptedAnswers || []).join(", ")}\n` +
      `Student's answer: ${answer}`
    );
  }
  if (q.section === "error_correction") {
    const m = q.meta;
    return (
      `[${id}] type: error_correction | target word: "${q.word}"\n` +
      `Sentence shown (contains exactly one deliberate error): ${m.sentence}\n` +
      `Deliberate error: "${m.errorText}" → should be "${m.correction}"\nRule: ${m.rule}\n` +
      `Fully corrected sentence: ${m.correctedSentence}\n` +
      `Student's rewritten sentence: ${answer}`
    );
  }
  return (
    `[${id}] type: writing | target words: ${q.words.join(", ")}\n` +
    `Task: use all these words. Topic idea given (optional — the student may write about any subject; never mark down for ignoring it): ${q.prompt}\n` +
    `Student's text: ${answer}`
  );
}

// ------------------------------------------------------------ explain more

// v28: a full, on-demand explanation of ONE answered question ("Explain more"
// on the answer sheet). Made once, then kept with the exam's corrections.
const EXPLAIN_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    choices: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, isCorrect: { type: "boolean" }, why: { type: "string" } },
        required: ["text", "isCorrect", "why"],
        additionalProperties: false,
      },
    },
    yourAnswer: { type: "string" },
    rule: { type: "string" },
    examples: { type: "array", items: { type: "string" } },
    commonMistakes: {
      type: "array",
      items: {
        type: "object",
        properties: { wrong: { type: "string" }, right: { type: "string" } },
        required: ["wrong", "right"],
        additionalProperties: false,
      },
    },
    memoryTip: { type: "string" },
  },
  required: ["summary", "choices", "yourAnswer", "rule", "examples", "commonMistakes", "memoryTip"],
  additionalProperties: false,
};

function explainItemText(q, i, answer, c) {
  const a = answer == null || answer === "" ? "(no answer)" : answer === IDK ? "(I don't know)" : String(answer);
  const lines = [];
  if (q.options && q.options.length) {
    const kind = q.section === "definitions" ? "word meaning (4 choices)" : "multiple choice";
    lines.push(`Question type: ${kind} | target word: "${q.word}"`);
    lines.push(`Question shown: ${q.prompt}`);
    lines.push(`Options, in the order shown:\n${q.options.map((o, k) => `${"ABCDEFG"[k]}) ${o}`).join("\n")}`);
    lines.push(`Right answer: ${q.answerKey}`);
    if (q.meta && q.meta.whyCorrect) lines.push(`Why it is right (from the exam design): ${q.meta.whyCorrect}`);
    if (q.meta && q.meta.optionNotes) lines.push(`Notes on the options (from the exam design): ${JSON.stringify(q.meta.optionNotes)}`);
    lines.push(`Learner's answer: ${a}`);
  } else {
    lines.push(aiItemText(q, i, a));
  }
  lines.push(`Verdict: ${c ? c.verdict || (c.correct ? "correct" : "incorrect") : "unknown"}`);
  if (c && c.correctAnswer) lines.push(`Correct answer given on the sheet: ${c.correctAnswer}`);
  if (c && c.explanation) lines.push(`Short explanation already shown: ${c.explanation}`);
  if (c && c.corrected) lines.push(`The learner's text with its mistakes corrected (checked; never contradict it): ${c.corrected}`);
  if (c && (c.otherIssues || []).length) lines.push(`Its other mistakes: ${c.otherIssues.map((x) => `"${x.wrong}" → "${x.right}"`).join("; ")}`);
  return lines.join("\n");
}

async function explainMore(examId, questionIndex, { refresh = false } = {}) {
  const exam = db.getExamById(examId);
  if (!exam) return { ok: false, error: "Exam not found." };
  const q = exam.questions[questionIndex];
  if (!q) return { ok: false, error: "Question not found." };
  const corrections = (exam.corrections || []).slice();
  const ci = corrections.findIndex((c) => c.questionIndex === questionIndex);
  const c = ci >= 0 ? corrections[ci] : null;
  if (c && c.more && !refresh) return { ok: true, more: c.more, cached: true };
  const answer = (exam.answers || [])[questionIndex];
  try {
    const data = await ai.callJson({
      feature: "explain",
      system: prompts.getPrompt("exam_explain"),
      user: `${learnerContext.build(db.getWordsByIds(q.wordIds || (q.wordId != null ? [q.wordId] : [])), { job: "explain" })}\n\n${explainItemText(q, questionIndex, answer, c)}\n\nExplain this question in full.`,
      schema: EXPLAIN_SCHEMA,
      maxTokens: 2200,
    });
    if (!data || !String(data.summary || data.yourAnswer || "").trim()) throw new Error("The AI returned an empty explanation.");
    const more = {
      summary: String(data.summary || "").trim(),
      choices: (data.choices || []).filter((x) => x && x.text).slice(0, 6),
      yourAnswer: String(data.yourAnswer || "").trim(),
      rule: String(data.rule || "").trim(),
      examples: (data.examples || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6),
      commonMistakes: (data.commonMistakes || []).filter((x) => x && x.wrong && x.right).slice(0, 4),
      memoryTip: String(data.memoryTip || "").trim(),
      at: new Date().toISOString(),
    };
    if (ci >= 0) {
      corrections[ci] = { ...c, more };
      db.updateExamCorrections(examId, corrections, exam.score);
    }
    return { ok: true, more };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Mark a sectioned exam. Returns
 * { results: [ {questionIndex, verdict, correctAnswer, explanation, errorType, patternKey, patternRule, wordResults, gradedBy} ],
 *   scorePercent, sectionScores, summary }
 */
// v39: what the student sees comes from the checked list of mistakes, not from
// the AI's free text. r: the AI's result; c: its mistakes after the second check.
function settleWriting(q, r, c, answer) {
  const said = (q.words || []).map((word) => {
    const x = (r.wordResults || []).find((y) => String(y.word || "").toLowerCase() === String(word).toLowerCase()) || {};
    const verdict = !writing.formAt(answer, word) ? "missing" : ["correct", "partial", "incorrect"].includes(x.verdict) ? x.verdict : "correct";
    return { word, verdict, errorType: x.errorType || "none", note: "" };
  });
  const wordResults = writing.settle(said, c).map((x) => {
    const own = c.edits.find((e) => e.word.toLowerCase() === x.word.toLowerCase());
    const missing = x.verdict === "missing";
    return { word: x.word, verdict: missing ? "incorrect" : x.verdict, errorType: x.verdict === "correct" || missing ? "none" : own ? own.aspect : x.errorType, missing, note: missing ? `You did not use “${x.word}”.` : own ? writing.line(own) : "" };
  });
  const rank = { correct: 0, partial: 1, incorrect: 2 };
  const worst = wordResults.map((x) => x.verdict).sort((a, b) => rank[b] - rank[a])[0] || "correct";
  const lines = [...wordResults.filter((x) => x.missing).map((x) => `You did not use “${x.word}”.`), ...c.edits.filter((e) => e.word).map(writing.line)];
  return { verdict: worst, wordResults, explanation: lines.join("\n"), corrected: c.corrected, errorType: (wordResults.find((x) => x.errorType !== "none") || {}).errorType || "none", check: c, later: !c.ok };
}
function settleCorrection(q, r, c, answer) {
  const m = q.meta || {};
  const code = writing.isFixed(errorParts(m), answer);
  const fixed = code === null ? r.verdict !== "incorrect" || (c.ok && !c.edits.length) : code;
  const verdict = !fixed ? "incorrect" : !c.ok ? (r.verdict === "partial" ? "partial" : "correct") : c.edits.length ? "partial" : "correct";
  const fix = `The error was "${m.errorText}" → "${m.correction}". ${m.rule || ""}`.trim();
  const explanation = verdict === "correct" ? r.explanation || "" : [fixed ? "" : fix, ...c.edits.filter((e) => !e.given).map(writing.line)].filter(Boolean).join("\n");
  return { verdict, explanation, corrected: fixed && c.edits.length ? c.corrected : "", errorType: verdict === "correct" ? "none" : m.errorType || "grammar", fixed, check: c };
}

/**
 * The mistake pattern behind a wrong answer. It is named after the word and the
 * kind of mistake, so a rule about one word never lands on another one.
 */
function patternOf(q, r, answer) {
  if (!q || !q.word || q.section === "writing" || (r && r.idk)) return null;
  const m = q.meta || {};
  const a = String(answer || "").trim();
  if (q.section === "definitions") {
    const key = q.options && q.options.length ? r && r.patternKey : `meaning of "${q.word}"`;
    return key ? { key, rule: (r && r.patternRule) || "", word: q.word, exampleWrong: a, exampleRight: q.answerKey } : null;
  }
  const error = q.section === "error_correction";
  const type = (error ? m.errorType : r && r.errorType) || "";
  if (!type || type === "none") return null;
  return { key: `${q.word}: ${type}`, rule: (error ? m.rule : m.whyCorrect) || (r && r.patternRule) || "", word: q.word, exampleWrong: error ? m.errorText : a, exampleRight: error ? m.correction : q.answerKey };
}

async function grade(exam, answers, words) {
  const questions = exam.questions;
  const results = new Array(questions.length).fill(null);
  const aiIdx = [];

  questions.forEach((q, i) => {
    const r = gradeByCode(q, answers[i]);
    if (r) results[i] = { questionIndex: i, ...r };
    else aiIdx.push(i);
  });

  let summary = "";
  if (aiIdx.length) {
    const ask = async (idxs) => {
      const text = idxs.map((i) => aiItemText(questions[i], i, String(answers[i] || "").trim())).join("\n\n");
      return ai.callJson({
        feature: "writing",
        system: writing.system("grading"),
        user: `Mark these ${idxs.length} item(s):\n\n${text}`,
        schema: GRADE_SCHEMA(),
        maxTokens: 8000,
      });
    };
    const absorb = (data) => {
      (data.results || []).forEach((r) => {
        const n = Number(String(r.id || "").replace(/\D/g, "")) - 1;
        if (!aiIdx.includes(n) || results[n]) return;
        const section = questions[n].section;
        results[n] = {
          questionIndex: n,
          verdict: ["correct", "partial", "incorrect"].includes(r.verdict) ? r.verdict : "incorrect",
          correctAnswer: section === "error_correction" ? questions[n].meta.correctedSentence : r.correctAnswer || questions[n].answerKey || "",
          explanation: r.explanation || "",
          errorType: r.errorType || "none",
          wordResults: r.wordResults || [],
          mistakes: r.mistakes || [],
          gradedBy: "ai",
        };
      });
      if (data.summary) summary = data.summary;
    };

    logger.info("exam", `The app marked ${questions.length - aiIdx.length} item(s) itself; sending ${aiIdx.length} to the AI to mark.`);
    absorb(await ask(aiIdx));
    const missing = aiIdx.filter((i) => !results[i]);
    if (missing.length) {
      logger.warn("exam", `The AI skipped ${missing.length} item(s) — asking again for those.`);
      absorb(await ask(missing));
    }
    const stillMissing = aiIdx.filter((i) => !results[i]);
    if (stillMissing.length) {
      throw new Error(`The AI did not mark question(s) ${stillMissing.map((i) => i + 1).join(", ")}. Try again, or choose a stronger model.`);
    }
  }

  // The second check, for all the texts of the exam together.
  const texts = aiIdx.filter((i) => ["writing", "error_correction"].includes(questions[i].section));
  if (texts.length) {
    const jobs = texts.map((i) => {
      const q = questions[i];
      const text = String(answers[i] || "").trim();
      const r = results[i];
      if (q.section === "error_correction") return { text, mistakes: writing.locate(text, r.mistakes).filter((e) => !writing.has(q.meta.correctedSentence, e.wrong)), store: false };
      const bad = (w) => (r.wordResults || []).some((x) => String(x.word || "").toLowerCase() === String(w).toLowerCase() && x.verdict !== "correct");
      const meaning = (k) => meaningOf((words || []).find((w) => w.id === (q.wordIds || [])[k]));
      return { text, mistakes: r.mistakes, words: (q.words || []).map((word, k) => ({ word, meaning: meaning(k), ok: !bad(word) })), source: "exam" };
    });
    const checked = await writing.check(jobs);
    texts.forEach((i, k) => {
      const settle = questions[i].section === "writing" ? settleWriting : settleCorrection;
      Object.assign(results[i], settle(questions[i], results[i], checked[k], jobs[k].text));
    });
  }
  results.forEach((r) => delete r.mistakes);

  const { scorePercent, sectionScores } = computeScore(questions, results);

  if (!summary) {
    const wrong = results.filter((r) => r.verdict !== "correct").length;
    summary = wrong
      ? `You got ${questions.length - wrong} of ${questions.length} fully right. Read the reminders below — they are the rules behind your mistakes.`
      : "Every answer was fully correct.";
  }

  return { results, scorePercent, sectionScores, summary };
}

// Scores are always computed here, never taken from the AI. Items the student
// reported as flawed (voided) count for nothing either way.
function computeScore(questions, results) {
  const value = { correct: 1, partial: 0.5, incorrect: 0 };
  const sectionScores = {};
  examConfig.SECTIONS.forEach((s) => {
    const idx = questions
      .map((q, i) => (q.section === s.id && results[i] && !results[i].voided ? i : -1))
      .filter((i) => i >= 0);
    if (!idx.length) return;
    const pts = idx.reduce((sum, i) => sum + value[results[i].verdict], 0);
    sectionScores[s.id] = { points: pts, total: idx.length };
  });
  const counted = results.filter((r) => r && !r.voided);
  const totalPts = counted.reduce((s, r) => s + value[r.verdict], 0);
  const scorePercent = counted.length ? Math.round((totalPts / counted.length) * 100) : 0;
  return { scorePercent, sectionScores };
}

module.exports = {
  IDK,
  meaningOf,
  generate,
  grade,
  computeScore,
  explainMore,
  patternOf,
  estimate,
  importanceScore,
  weakDimensions,
  focusFor,
  // exported for tests
  _internal: { crossCheckMeaning, markEarly, assignDirections, distractorPool, crossCheckDefinitions, validateDefinition, validateMcq, validateError, validateWriting, gradeByCode, placeBySlot, toQuestion, norm, normAnswer, bareWord, leakRegex, containsWord },
};
