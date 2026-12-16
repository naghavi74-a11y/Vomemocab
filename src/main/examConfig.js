// Exam settings.
//
// Exams always follow the four-level format from Ali's Claude chat sessions:
//   Level 1  — Word meanings       (easy; 4 choices: meaning → word and word → meaning)
//   Level 2  — Multiple choice    (medium)
//   Level 3A — Error correction   (hard; every sentence has exactly one error)
//   Level 3B — Free writing       (hard; given words + a subject)
//
// The user makes only two choices: WHAT to practise (see examPlanner.js) and
// HOW BIG the exam is (a size preset). Everything else — how many items per
// level, which word goes where, the difficulty of the sentences — is worked
// out by the app from the word list and his learning record, so options can
// never contradict each other.

const db = require("./db");

const SECTIONS = [
  { id: "definitions", label: "Level 1 — Word meanings", short: "Word meanings", level: "easy" },
  { id: "mcq", label: "Level 2 — Multiple choice", short: "Multiple choice", level: "medium" },
  { id: "error_correction", label: "Level 3A — Error correction", short: "Error correction", level: "hard" },
  { id: "writing", label: "Level 3B — Free writing", short: "Free writing", level: "hard" },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);

// Maximum items per level for each size. Real counts are capped by the number
// of words in the exam (a word is never asked twice in the same level).
const PRESETS = {
  quick: { label: "Quick", words: 8, definitions: 8, mcq: 4, error_correction: 3, writing: 1 },
  standard: { label: "Standard", words: 15, definitions: 12, mcq: 8, error_correction: 5, writing: 2 },
  full: { label: "Full", words: 25, definitions: 20, mcq: 12, error_correction: 7, writing: 3 },
};

// Minutes per item, for the time estimate and the suggested time limit.
const MINUTES = { definitions: 0.75, mcq: 1, error_correction: 1.5, writing: 4 };

const MAX_DEFINITIONS = 20;

const DEFAULT_CONFIG = { size: "standard", timeLimitEnabled: false };

function normalize(input) {
  const raw = input || {};
  return {
    size: PRESETS[raw.size] ? raw.size : DEFAULT_CONFIG.size,
    timeLimitEnabled: !!raw.timeLimitEnabled,
  };
}

function getConfig() {
  const raw = db.getSetting("exam_config_v3");
  if (!raw) return Object.assign({}, DEFAULT_CONFIG);
  try {
    return normalize(JSON.parse(raw));
  } catch (e) {
    return Object.assign({}, DEFAULT_CONFIG);
  }
}

function setConfig(input) {
  const c = normalize(input);
  db.setSetting("exam_config_v3", JSON.stringify(c));
  return c;
}

function complexityText(complexity) {
  if (complexity === "simple") return "Sentence difficulty: keep sentences short and clear (B1–B2). The student has been struggling recently.";
  if (complexity === "advanced") return "Sentence difficulty: use challenging, academic, band 7+ IELTS contexts. The student has been scoring highly.";
  return "Sentence difficulty: standard IELTS register (B2–C1).";
}

module.exports = {
  SECTIONS,
  SECTION_IDS,
  PRESETS,
  MINUTES,
  MAX_DEFINITIONS,
  DEFAULT_CONFIG,
  normalize,
  getConfig,
  setConfig,
  complexityText,
};
