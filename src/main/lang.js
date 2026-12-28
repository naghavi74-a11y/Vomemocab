// v26 — Learning languages.
//
// Each language you learn has its OWN database (words, sheets, exams,
// mistakes, history and its own practice settings). English keeps the
// original file "vocab.db"; any other language uses "vocab-<code>.db".
// Switching language restarts the app on that language's database, so two
// languages never mix.
//
// A few settings belong to the person, not to a language, and are shared by
// all of them: the AI provider and model, the capture hotkey. They live in
// "languages.json" next to the databases, together with the active language.
//
// For a language other than English, every AI instruction is adapted here in
// one place (aiService.callJson): the exam it aims at, the language of all
// learning content, and the grammar that matters for that language.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");

const PROFILES = {
  en: {
    code: "en",
    name: "English",
    native: "English",
    flag: "🇬🇧",
    exam: "IELTS",
    examLong: "IELTS (Academic and General Training)",
    examTasks: { reading: "IELTS Reading", writing: "IELTS Writing Task 2", speaking: "IELTS Speaking Part 2" },
    voices: ["en_GB", "en_US"],
    defaultVoice: "en_GB",
    hasIpaDictionary: true,
    historyImport: true,
  },
  de: {
    code: "de",
    name: "German",
    native: "Deutsch",
    flag: "🇩🇪",
    exam: "Goethe-Zertifikat",
    examLong: "Goethe-Zertifikat (B1–C2)",
    examTasks: { reading: "Goethe-Zertifikat Lesen", writing: "Goethe-Zertifikat Schreiben", speaking: "Goethe-Zertifikat Sprechen" },
    voices: ["de_DE"],
    defaultVoice: "de_DE",
    hasIpaDictionary: true, // vendor/ipa/de.txt (open-dict-data ipa-dict, MIT)
    ipaFile: "de.txt",
    historyImport: false,
  },
};

const GLOBAL_KEYS = new Set(["provider_id", "model_id", "base_url", "capture_hotkey", "capture_enabled"]);

let cfg = null;
function cfgFile() {
  return path.join(app.getPath("userData"), "languages.json");
}
function load() {
  if (cfg) return cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(cfgFile(), "utf8"));
  } catch (e) {
    cfg = {};
  }
  if (!PROFILES[cfg.active]) cfg.active = "en";
  if (!Array.isArray(cfg.learning) || !cfg.learning.length) cfg.learning = ["en"];
  if (!cfg.learning.includes(cfg.active)) cfg.learning.push(cfg.active);
  cfg.global = cfg.global || {};
  return cfg;
}
function save() {
  try {
    fs.writeFileSync(cfgFile(), JSON.stringify(load(), null, 2));
  } catch (e) {
    /* the next start uses the defaults */
  }
}

const active = () => load().active;
const profile = (code) => PROFILES[code || active()] || PROFILES.en;
const dbFile = (code) => path.join(app.getPath("userData"), (code || active()) === "en" ? "vocab.db" : `vocab-${code || active()}.db`);

/** Languages offered, with whether each has data on this PC yet. */
function list() {
  return Object.values(PROFILES).map((p) => ({
    code: p.code,
    name: p.name,
    native: p.native,
    flag: p.flag,
    exam: p.exam,
    active: p.code === active(),
    started: fs.existsSync(dbFile(p.code)),
  }));
}

function setActive(code) {
  if (!PROFILES[code]) throw new Error("This language is not available yet.");
  const c = load();
  c.active = code;
  if (!c.learning.includes(code)) c.learning.push(code);
  save();
}

/** Languages that are learned on another device too (v43). This device stays on its own. */
function alsoLearning(codes) {
  const c = load();
  const more = (codes || []).filter((x) => PROFILES[x] && !c.learning.includes(x));
  if (!more.length) return false;
  c.learning.push(...more);
  save();
  return true;
}
const learning = () => [...load().learning];
function setLearning(codes) {
  load().learning = codes.filter((x) => PROFILES[x]);
  save();
}

// ---- the app (interface) language: menus, buttons, AI explanations ----
// Shared by every learning language. v27: English and German.
const UI_LANGS = {
  en: { code: "en", name: "English", native: "English" },
  de: { code: "de", name: "German", native: "Deutsch" },
};
function uiLanguage() {
  const c = load().global.ui_language;
  return UI_LANGS[c] ? c : "en";
}
function setUiLanguage(code) {
  if (!UI_LANGS[code]) throw new Error("This app language is not available yet.");
  load().global.ui_language = code;
  save();
}

// ---- settings shared by every language ----
function isGlobal(key) {
  return GLOBAL_KEYS.has(key);
}
function getGlobal(key) {
  const g = load().global;
  return Object.prototype.hasOwnProperty.call(g, key) ? g[key] : undefined;
}
function setGlobal(key, value) {
  load().global[key] = value;
  save();
}

// ---- adapting the AI instructions ----
const DE_PREAMBLE = `LANGUAGE — READ FIRST: the learner is studying GERMAN (Deutsch), aiming at the
Goethe-Zertifikat (B1–C2) and at real life and work in Germany. Everything the
learner must learn, read or answer is in German: words, example
sentences, collocations, test items, options, model answers, corrected texts.
Use standard German (Hochdeutsch) with the current official spelling (ß, ä, ö, ü).
Explanations, definitions, notes, rules and feedback are written in clear
{UI}, the learner's interface language. The example words in the
instructions below are English only to show the idea; apply the same idea to
German. Always treat German grammar as part of knowing a word:
- nouns: gender with the article (der/die/das), plural, and capital letter;
- verbs: irregular present forms, Präteritum, Partizip II with haben or sein,
  separable or inseparable prefix, reflexive use;
- case (Rektion): the case a verb, adjective or preposition takes
  (warten auf + Akkusativ, helfen + Dativ, wegen + Genitiv);
- word order (verb second; verb at the end in subordinate clauses) and
  adjective endings, whenever they matter for using the word correctly.
`;

// Ordered: longer phrases first.
const DE_SWAPS = [
  [/band 7\+ IELTS contexts/g, "C1-level Goethe-Zertifikat contexts"],
  [/standard IELTS register \(B2–C1\)/g, "standard Goethe-Zertifikat register (B2–C1)"],
  [/Standard IELTS level/g, "Standard Goethe-Zertifikat level"],
  [/IELTS Academic Reading/g, "Goethe-Zertifikat Lesen (B2–C1)"],
  [/IELTS Writing Task 2/g, "Goethe-Zertifikat Schreiben (an opinion text or forum post, B2–C1)"],
  [/IELTS Task 2/g, "Goethe-Zertifikat Schreiben"],
  [/IELTS Speaking Part 2/g, "Goethe-Zertifikat Sprechen (a short talk on a topic, B2–C1)"],
  [/IELTS Part 2/g, "Goethe-Zertifikat Sprechen"],
  [/IELTS Writing and Speaking/g, "Goethe-Zertifikat Schreiben and Sprechen"],
  [/IELTS band score/g, "Goethe-Zertifikat score or level"],
  [/IELTS essays and reports/g, "formal German texts (essays, reports, formal letters)"],
  [/IELTS essays/g, "formal German writing"],
  [/IELTS-type topics?/g, "Goethe-Zertifikat topics"],
  [/IELTS-type/g, "Goethe-Zertifikat-type"],
  [/IELTS-relevant/g, "relevant for the Goethe-Zertifikat and life in Germany"],
  [/IELTS-style/g, "Goethe-Zertifikat-style"],
  [/IELTS topics?/g, "Goethe-Zertifikat topics"],
  [/an adult IELTS(\s+)learner/g, "an adult learner$1of German"],
  [/adult IELTS(\s+)learner/g, "adult learner$1of German"],
  [/an adult IELTS(\s+)candidate/g, "an adult Goethe-Zertifikat$1candidate"],
  [/for an IELTS(\s+)student/g, "for a Goethe-Zertifikat$1student"],
  [/Write a realistic Task 2 prompt/g, "Write a realistic Goethe-Zertifikat Schreiben prompt (in German)"],
  [/Write at least 250 words\./g, "Schreiben Sie mindestens 150 Wörter."],
  [/an IELTS vocabulary exam/g, "a German vocabulary exam"],
  [/an IELTS/g, "a Goethe-Zertifikat"],
  [/IELTS/g, "the Goethe-Zertifikat"],
  [/the Academic Word List/g, "the Goethe-Institut word lists for B1 and B2"],
  [/2,000 most common English words/g, "2,000 most common German words"],
  [/plain-English/g, "simple-German"],
  // tidy-ups after the swaps above
  [/\b(the|a|an) the Goethe-Zertifikat/g, "the Goethe-Zertifikat"],
  [/\b(the|a|an)(\s+)the Goethe-Zertifikat/g, "$1$2Goethe-Zertifikat"],
  [/adult(\s+)the Goethe-Zertifikat(\s+)learner/g, "adult$1learner$2of German"],
  [/adult(\s+)the Goethe-Zertifikat/g, "adult$1Goethe-Zertifikat"],
];

function adaptText(text) {
  const p = profile();
  if (p.code === "en" || !text) return text;
  if (uiLanguage() === "de") {
    // German learner with a German interface: definitions in simple German too.
    text = String(text).replace(/plain English/g, "simple German");
  }
  let t = String(text);
  for (const [re, to] of DE_SWAPS) t = t.replace(re, to);
  // "plain English" (explanations) stays English; every other "English" becomes German.
  t = t.replace(/plain English/g, "\u0000PLAIN\u0000").replace(/English/g, "German").replace(/\u0000PLAIN\u0000/g, "plain English");
  return t;
}

// v27: the language every explanation for the learner is written in.
const UI_NOTE_EN_LEARNER = `INTERFACE LANGUAGE — READ FIRST: the learner's interface language is GERMAN.
Write everything that explains or talks to the learner in clear, natural German:
explanations, notes, rules, tips, "why" texts, feedback, memory hooks, chat
replies, analysis and advice. Keep all English learning content in English:
the target words, definitions and meanings, example sentences, collocations,
test items, options, model answers and corrected texts. Field names and the
JSON format stay exactly as specified.
`;

// v27b: the language notes are put in front of a prompt once. A prompt the
// learner edited on the AI setup page may already start with them; they are
// taken off first, so they never repeat and always match the current settings.
const PREAMBLES = () => [UI_NOTE_EN_LEARNER, DE_PREAMBLE.replace("{UI}", "German"), DE_PREAMBLE.replace("{UI}", "English")];
function stripPreamble(text) {
  let s = String(text == null ? "" : text);
  for (let again = true; again; ) {
    again = false;
    for (const p of PREAMBLES()) {
      const t = s.replace(/^\s+/, "");
      if (t.startsWith(p.trim())) {
        s = t.slice(p.trim().length).replace(/^\s*\n/, "");
        again = true;
      }
    }
  }
  return s;
}
function adaptSystem(system) {
  const p = profile();
  const ui = uiLanguage();
  const body = stripPreamble(system);
  if (p.code === "en") return ui === "de" ? `${UI_NOTE_EN_LEARNER}\n${body}` : body;
  const uiName = ui === "de" ? "German" : "English";
  return `${DE_PREAMBLE.replace("{UI}", uiName)}\n${adaptText(body)}`;
}

// German study sheets get a grammar block (gender, plural, verb forms, case, IPA).
const DE_GRAMMAR = {
  type: "object",
  description: "German grammar the learner needs to USE this word; empty strings for what does not apply",
  properties: {
    article: { type: "string", description: "nouns: der, die or das (or 'der/das' if both are used); empty otherwise" },
    plural: { type: "string", description: "nouns: the plural with its article, e.g. 'die Wohnungen'; '—' if none; empty for non-nouns" },
    genitive: { type: "string", description: "nouns: genitive singular, e.g. 'des Vertrags'; empty otherwise" },
    verbForms: {
      type: "string",
      description: "verbs: 3rd person present (if irregular), Präteritum, Perfekt with its auxiliary — e.g. 'er nimmt · nahm · hat genommen'; empty otherwise",
    },
    separable: { type: "string", description: "verbs: 'separable: ich rufe … an' or 'inseparable' or 'reflexive: sich …'; empty if not relevant" },
    cases: {
      type: "string",
      description: "the case(s) this word takes or governs, with a pattern, e.g. 'helfen + Dativ (jemandem helfen)', 'sich erinnern an + Akkusativ'; empty if none",
    },
    ipa: { type: "string", description: "IPA pronunciation of the base form, e.g. /ˈvoːnʊŋ/" },
  },
  required: ["article", "plural", "genitive", "verbForms", "separable", "cases", "ipa"],
  additionalProperties: false,
};

function adaptSchema(schema) {
  const p = profile();
  if (p.code === "en" || !schema) return schema;
  const copy = JSON.parse(JSON.stringify(schema), (k, v) => (typeof v === "string" && (k === "description") ? adaptText(v) : v));
  // The study-sheet entry: add the German grammar block.
  const entry = copy.properties && copy.properties.entries && copy.properties.entries.items;
  if (entry && entry.properties && entry.properties.partsOfSpeech && entry.properties.mainMeanings) {
    entry.properties.grammar = DE_GRAMMAR;
    entry.required = [...(entry.required || []), "grammar"];
  }
  return copy;
}

/** What the screens need to know about the language being learned. */
function info() {
  const p = profile();
  return {
    code: p.code,
    name: p.name,
    native: p.native,
    flag: p.flag,
    exam: p.exam,
    examLong: p.examLong,
    examTasks: p.examTasks,
    voices: p.voices,
    // v27c: only where the personal chat history is part of the app
    historyImport: p.historyImport && fs.existsSync(path.join(__dirname, "seed", "chatHistory.js")),
    hasIpaDictionary: p.hasIpaDictionary,
    ui: uiLanguage(),
    uiLanguages: Object.values(UI_LANGS),
  };
}

module.exports = { PROFILES, UI_LANGS, uiLanguage, setUiLanguage, stripPreamble, active, profile, dbFile, list, setActive, alsoLearning, learning, setLearning, isGlobal, getGlobal, setGlobal, adaptText, adaptSystem, adaptSchema, info };
