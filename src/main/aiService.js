// Provider-agnostic AI layer.
//
// The app's own database is the single source of truth for the learner's
// history, scores and weaknesses. Every request carries that profile in the
// prompt, so any model — from any company, with no memory of past sessions —
// answers with the full picture. Switching models never loses learning data.

const registry = require("./providers/registry");
const anthropicProvider = require("./providers/anthropicProvider");
const openaiProvider = require("./providers/openaiProvider");
const keyStorage = require("./keyStorage");
const account = require("./account");
const db = require("./db");
const logger = require("./logger");
const prompts = require("./prompts");
const examConfig = require("./examConfig");
const { readAnswer } = require("./jsonAnswer");

let config = { providerId: null, modelId: null, baseUrl: null };

function driverFor(provider) {
  return provider.kind === "anthropic" ? anthropicProvider : openaiProvider;
}

// v32: "vomemocab" is the AI that comes with the user's account: no key here,
// the login is used instead, and the server decides the company and model.
const isAccount = (id) => id === "vomemocab";
account.setHooks({ usesAccountAi: () => isAccount(config.providerId) });

function isConfigured() {
  if (isAccount(config.providerId)) return !!(config.modelId && account.isSignedIn());
  return !!(config.providerId && config.modelId && keyStorage.getKey(config.providerId));
}

function getConfig() {
  const provider = config.providerId ? registry.getProvider(config.providerId) : null;
  return {
    providerId: config.providerId,
    providerLabel: provider ? provider.shortLabel || provider.label : null,
    modelId: isAccount(config.providerId) ? account.cachedAiModel() || "Vomemocab AI" : config.modelId,
    baseUrl: config.baseUrl,
    configured: isConfigured(),
  };
}

function loadFromStorage() {
  const providerId = db.getSetting("provider_id");
  const modelId = db.getSetting("model_id");
  const baseUrl = db.getSetting("base_url");
  if (providerId && modelId && (isAccount(providerId) || keyStorage.getKey(providerId))) {
    config = { providerId, modelId, baseUrl: baseUrl || null };
    return true;
  }
  return false;
}

function setConfig({ providerId, modelId, baseUrl }) {
  const provider = registry.getProvider(providerId);
  if (!provider) throw new Error(`Unknown provider: ${providerId}`);
  config = { providerId, modelId, baseUrl: baseUrl || provider.baseURL || null };
  db.setSetting("provider_id", providerId);
  db.setSetting("model_id", modelId);
  db.setSetting("base_url", config.baseUrl || "");
}

/** v41: a personal key that this person may no longer use gives way to the account's AI. */
function followAccount() {
  if (!config.providerId || isAccount(config.providerId) || account.ownKey()) return false;
  setConfig({ providerId: "vomemocab", modelId: "server" });
  logger.info("settings", `${account.NO_OWN_KEY} Vomemocab AI is used now.`);
  return true;
}

function clearConfig() {
  config = { providerId: null, modelId: null, baseUrl: null };
  db.setSetting("provider_id", "");
  db.setSetting("model_id", "");
  db.setSetting("base_url", "");
}

function resolve(providerId, baseUrlOverride) {
  const provider = registry.getProvider(providerId);
  if (!provider) throw new Error(`Unknown provider: ${providerId}`);
  const apiKey = keyStorage.getKey(providerId);
  const baseURL = baseUrlOverride || config.baseUrl || provider.baseURL || undefined;
  if (provider.needsBaseUrl && !baseURL) {
    throw new Error("The server address is empty. Enter it in Settings → AI model (it usually ends in /v1).");
  }
  return { provider, driver: driverFor(provider), apiKey, baseURL };
}

// v32: like resolve(), for any provider including the account AI (which needs
// the server's current choice and a fresh login token).
async function resolveFor(providerId, baseUrlOverride, feature) {
  if (isAccount(providerId)) {
    const a = await account.aiAccess();
    const provider = { id: "vomemocab", label: "Vomemocab AI", shortLabel: "Vomemocab AI", kind: a.kind, jsonMode: a.jsonMode, fallbackModels: [] };
    return { provider, driver: driverFor(provider), apiKey: a.token, baseURL: a.baseURL, headers: { "x-vm-wait": "1", ...(feature ? { "x-vm-feature": feature } : {}) }, model: expectedModel(a, feature), isAccount: true };
  }
  if (!account.ownKey()) throw new Error(account.NO_OWN_KEY);
  return Object.assign(resolve(providerId, baseUrlOverride), { model: config.modelId });
}

// The server's own messages (daily limit, login) are shown as they are.
function friendlyError(r, err) {
  if (r && r.isAccount) {
    const body = err && err.error;
    const m = body && (body.message || (body.error && body.error.message));
    if (m) return m;
    if (err && err.status === 401) return "Please log in to your Vomemocab account again (Settings → Account).";
  }
  return r.driver.describeError(err);
}

// Google's model list carries no price information, but its free tier covers
// the Flash / Flash-Lite models (with daily limits; Pro models usually need
// billing). Mark those so the picker can show them as "free tier".
function markFreeTier(providerId, models) {
  if (providerId !== "google" && providerId !== "groq") return;
  models.forEach((m) => {
    // Groq's whole catalogue is on its free tier (daily limits); for Google only Flash models are.
    if (providerId === "groq" || /flash/i.test(m.id)) {
      m.free = true;
      m.freeNote = "free tier";
    }
  });
}

// Fetches the provider's real, current model list so model IDs are never stale.
async function listModels(providerId, baseUrlOverride) {
  if (isAccount(providerId)) {
    const c = await account.aiConfig(true);
    return [{ id: c.model, label: c.model }];
  }
  const { provider, driver, apiKey, baseURL } = resolve(providerId, baseUrlOverride);
  if (!apiKey) throw new Error("Enter an API key for this provider first.");
  try {
    const models = await driver.listModels({ apiKey, baseURL });
    markFreeTier(providerId, models);
    if (models.length) return models;
    return provider.fallbackModels.map((id) => ({ id, label: id }));
  } catch (err) {
    // Some providers restrict the model-listing endpoint; fall back to a
    // curated list rather than blocking the user entirely.
    if (provider.fallbackModels.length) {
      return provider.fallbackModels.map((id) => ({ id, label: id }));
    }
    throw new Error(driver.describeError(err));
  }
}

// deep=true actually generates a tiny answer with the SELECTED model — the
// only way to prove the model is usable (a key can list models it has no
// quota for; observed live with Gemini free tier). Used when the user picks a
// model and on manual re-checks. The 30-second background poll uses the cheap
// shallow check so it doesn't consume quota.
async function checkConnection(deep = false) {
  if (!config.providerId || !config.modelId) {
    return { connected: false, error: "No AI model selected yet — open Settings." };
  }
  if (isAccount(config.providerId)) {
    if (!account.isSignedIn()) {
      return { connected: false, providerId: "vomemocab", providerLabel: "Vomemocab AI", error: "Log in to your Vomemocab account (Settings → Account)." };
    }
    try {
      const c = await account.aiConfig(true);
      return {
        connected: true,
        providerId: "vomemocab",
        providerLabel: "Vomemocab AI",
        modelId: c.model,
        verified: true,
        usage: { used: c.usedToday, limit: c.dailyLimit },
      };
    } catch (err) {
      return { connected: false, providerId: "vomemocab", providerLabel: "Vomemocab AI", error: err.message };
    }
  }
  const { provider, driver, apiKey, baseURL } = resolve(config.providerId);
  if (!apiKey) {
    return { connected: false, error: `No API key saved for ${provider.label}.` };
  }
  try {
    if (deep) {
      logger.info("connection", `Testing model ${config.modelId} with a real request…`);
      await driver.verifyModel({ apiKey, baseURL, model: config.modelId });
      logger.ok("connection", `Model ${config.modelId} answered — it is usable with this key.`);
    } else {
      await driver.ping({ apiKey, baseURL });
    }
    return {
      connected: true,
      providerId: provider.id,
      providerLabel: provider.shortLabel || provider.label,
      modelId: config.modelId,
      verified: deep,
    };
  } catch (err) {
    const friendly = driver.describeError(err);
    logger.error(
      "connection",
      deep
        ? `Model ${config.modelId} FAILED the test: ${friendly}`
        : `Connection check to ${provider.label} failed: ${friendly}`,
      logger.errDetail(err)
    );
    return {
      connected: false,
      providerId: provider.id,
      providerLabel: provider.shortLabel || provider.label,
      modelId: config.modelId,
      error: friendly,
    };
  }
}

// v23: how many AI calls are waiting for an answer right now. The renderer
// shows the mascot "thinking" while this is above zero, so a wait never looks
// like a frozen app.
// v42: with the model that is being asked, so that its own mascot is shown.
// quiet: work in the background that nobody waits for (no sounds).
const calls = new Set();
let lastModel = null;
let busyListener = null;
function setBusyListener(fn) {
  busyListener = fn;
}
/** { busy, count, model, quiet }: the newest request somebody waits for comes first. */
function busyState() {
  const all = [...calls];
  const shown = all.filter((c) => !c.quiet).pop() || all[all.length - 1];
  return { busy: all.length > 0, count: all.length, model: (shown && shown.model) || (all.length ? null : lastModel), quiet: !!all.length && all.every((c) => c.quiet) };
}
function busyChange() {
  if (!busyListener) return;
  try {
    busyListener(busyState());
  } catch (e) {
    /* window may be closing */
  }
}
async function tracked({ quiet, feature }, fn) {
  const model = isAccount(config.providerId) ? expectedModel({ model: account.cachedAiModel(), marking: account.cachedMarking() }, feature) : config.modelId;
  const call = { quiet: !!quiet, model: model || null };
  calls.add(call);
  busyChange();
  try {
    return await fn((model) => {
      if (!model || call.model === model) return;
      call.model = lastModel = model;
      busyChange();
    });
  } finally {
    calls.delete(call);
    busyChange();
  }
}
const busyCount = () => calls.size;

// Which model answers written work is the server's choice. The last one that
// really answered is expected again; before that, the one the server names.
let marker = { at: 0, model: null };
const isMarking = (feature) => feature === "writing";
function expectedModel(a, feature) {
  if (!isMarking(feature)) return a.model;
  return Date.now() - marker.at < 10 * 60000 && marker.model ? marker.model : a.marking || a.model;
}

function callJson(args) {
  return tracked(args, (onModel) => callJsonInner(args, onModel));
}

// v34: `feature` says what the request is for (sheet, exam, explain, mark,
// practice, tasks, mistakes, auto, chat). The server uses it for the Free and
// Pro accounts; it is not sent to any AI company.
async function callJsonInner({ system, user, schema, maxTokens, feature }, onModel) {
  if (!isConfigured()) throw new Error("No AI model is configured. Open Settings and select one.");
  // v26: every instruction is adapted to the language being learned, here, in one place.
  const lang = require("./lang");
  system = lang.adaptSystem(system);
  schema = lang.adaptSchema(schema);
  const r = await resolveFor(config.providerId, null, feature);
  const { provider, model } = r;
  onModel(model);

  // Belt-and-braces: describe the required shape in the prompt too, so even
  // providers with weak/no JSON mode still return the right structure.
  const systemWithJson =
    system +
    "\n\nReturn ONLY a single JSON object matching this JSON Schema. No prose, no markdown fences:\n" +
    JSON.stringify(schema);

  // v46: an answer that cannot be read is asked for once more, with more room
  // when it was cut off at its length limit.
  let room = roomFor(model, maxTokens || 8000);
  let why = "";
  for (let round = 1; round <= 2; round++) {
    const { text, cut } = await request(r, { system: systemWithJson, user, schema, maxTokens: room, feature }, onModel);
    try {
      const { data, mended } = readAnswer(text, schema);
      if (mended) logger.info("ai", "The answer was not quite valid JSON. The app could read it all the same.");
      return data;
    } catch (err) {
      why = cut ? "The AI's answer was too long and was cut off." : "The AI's answer could not be read.";
      const again = round === 1;
      logger[again ? "warn" : "error"](
        "ai",
        (cut
          ? `The answer was cut off at its length limit (${room} tokens, the model's own thinking included).`
          : `${model} answered, but the answer was not valid JSON — cannot use it.`) + (again ? " Asking once more…" : ""),
        `${err.message}\nThe beginning and the end of what the model actually returned:\n${String(text).slice(0, 700)}\n[…]\n${String(text).slice(-700)}`
      );
      if (cut) room = Math.min(MOST_ROOM, room * 2);
    }
  }
  if (r.isAccount) throw new Error(`${why} Please try again.`);
  throw new Error(`${why} Please try again, or choose a stronger model in Settings. (${provider.label}, ${model})`);
}

// Newer models think before they answer, and their thinking counts as part of
// the answer's length. They get room for it; only what is used is paid for.
const MOST_ROOM = 16000; // (the server allows no more)
const THINKS = /claude-(?:[a-z]+-)?(?:[5-9]|\d\d)|claude-(?:opus|sonnet)-4-[6-9]|gpt-[5-9]|(?:^|\/)o\d|gemini-(?:2\.5|[3-9])|deepseek-(?:r|v[4-9])|grok-[4-9]|qwen-?[3-9]|glm-[5-9]|reason|think/i;
const roomFor = (model, tokens) => (THINKS.test(model || "") ? Math.max(tokens, Math.min(MOST_ROOM, tokens + 6000)) : tokens);

// One request. Busy/overloaded servers (HTTP 500, 502, 503, 504, 529) often answer
// a few seconds later, so such failures are retried twice before giving up.
async function request(r, { system, user, schema, maxTokens, feature }, onModel) {
  const { provider, driver, apiKey, baseURL, headers, model } = r;
  const waits = [3000, 8000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await driver.chatJson({
        apiKey,
        baseURL,
        headers,
        model,
        system,
        user,
        schema,
        maxTokens,
        jsonMode: provider.jsonMode,
        // (another key may have answered than the one expected)
        onAnswer: (real) => {
          if (r.isAccount && isMarking(feature)) marker = { at: Date.now(), model: real };
          onModel(real);
        },
      });
    } catch (err) {
      const status = Number(err && (err.status || err.httpStatus));
      if ([500, 502, 503, 504, 529].includes(status) && attempt < waits.length) {
        logger.warn("ai", `${model} is busy (HTTP ${status}) — trying again in ${waits[attempt] / 1000} s…`);
        await new Promise((res) => setTimeout(res, waits[attempt]));
        continue;
      }
      if (r.isAccount && status === 409) account.forgetAiConfig(); // the owner just changed the AI
      // Without an HTTP status there was no answer at all: no connection.
      throw Object.assign(new Error(friendlyError(r, err)), { offline: !status });
    }
  }
}

// ---------------------------------------------------------------- study sheet

const SHEET_SCHEMA = {
  type: "object",
  properties: {
    entries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: { type: "string" },
          partsOfSpeech: {
            type: "array",
            items: { type: "string" },
            description:
              "every part of speech this word functions as, lower case, e.g. [\"noun\",\"verb\"] for 'convict'. Never empty.",
          },
          memoryHook: {
            type: "string",
            description: "one vivid one-line memory anchor that makes the meaning stick; at most one emoji",
          },
          mainMeanings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                partOfSpeech: {
                  type: "string",
                  description: "the part of speech for THIS meaning, e.g. 'verb' — meanings often differ by word class",
                },
                meaning: { type: "string", description: "The most practical, IELTS-relevant meaning, precisely defined in plain English" },
                example: { type: "string", description: "A natural example sentence using the word this way" },
              },
              required: ["partOfSpeech", "meaning", "example"],
              additionalProperties: false,
            },
          },
          otherForms: {
            type: "array",
            items: {
              type: "object",
              properties: {
                form: { type: "string", description: "e.g. 'noun: conviction' or 'adverb: unanimously'" },
                note: { type: "string", description: "one-line explanation; flag irregular forms and stress shifts" },
              },
              required: ["form", "note"],
              additionalProperties: false,
            },
          },
          criticalNotes: {
            type: "array",
            items: { type: "string" },
            description:
              "precise warnings: multiple distinct meanings, confusable forms or near-synonyms, irregular grammar (e.g. intransitive), pronunciation traps, register notes; empty array if none apply",
          },
          collocations: {
            type: "array",
            items: {
              type: "object",
              properties: {
                phrase: { type: "string", description: "the natural collocation, e.g. 'strong conviction'" },
                meaning: {
                  type: "string",
                  description:
                    "what the collocation actually MEANS, whenever its meaning is not simply the sum of its words (idiomatic or shifted sense), e.g. 'carry out a raid' = conduct a sudden planned attack. Empty string only when the phrase is completely transparent.",
                },
                example: { type: "string" },
                avoid: {
                  type: "string",
                  description: "a typical unnatural learner version and WHY it is wrong, e.g. \"NOT 'do a pledge' — pledge takes make\"; empty string if none",
                },
              },
              required: ["phrase", "meaning", "example", "avoid"],
              additionalProperties: false,
            },
          },
          prepositions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                correctForm: { type: "string", description: "e.g. 'convict someone of a crime'" },
                example: { type: "string" },
                commonMistake: { type: "string", description: "e.g. 'NOT: convict someone for a crime'" },
              },
              required: ["correctForm", "example", "commonMistake"],
              additionalProperties: false,
            },
          },
          connections: {
            type: "array",
            items: { type: "string" },
            description:
              "one-line links to words from the learner's provided history with the key difference; empty array if none of their known words relate",
          },
          register: {
            type: "string",
            enum: ["academic", "neutral", "informal"],
            description:
              "where the word is at home: academic = formal writing and IELTS essays; neutral = fine everywhere; informal = everyday conversation, avoid in essays",
          },
          registerNote: { type: "string", description: "one short line on where to use it and what to use instead in the other register; empty if neutral and obvious" },
          frequencyBand: {
            type: "integer",
            enum: [1, 2, 3, 4, 5],
            description: "how common the word is in English: 1 = among the 2,000 most common words, 2 = top 5,000, 3 = top 10,000, 4 = top 20,000, 5 = rarer",
          },
          academicWord: { type: "boolean", description: "true if it is typical of academic English (like the Academic Word List)" },
          ieltsTopic: { type: "boolean", description: "true if it is useful for common IELTS topics (education, work, environment, technology, health, society, government, crime, media, cities)" },
          similarWords: {
            type: "array",
            items: { type: "string" },
            description:
              "single words a learner could easily CONFUSE with this one: near-synonyms and look-alikes in form or sound (deprive -> deprave, rob, strip). Plain words only, at most 6; empty array if none",
          },
        },
        required: ["word", "partsOfSpeech", "memoryHook", "mainMeanings", "otherForms", "criticalNotes", "collocations", "prepositions", "connections", "register", "registerNote", "frequencyBand", "academicWord", "ieltsTopic", "similarWords"],
        additionalProperties: false,
      },
    },
  },
  required: ["entries"],
  additionalProperties: false,
};

// v46: a few words per request. A long answer takes minutes, and one fault in it
// would cost all the words. What has arrived is kept until the whole sheet is there,
// so after a failure only the missing words are asked for.
const WORDS_AT_ONCE = 4;
const arrived = new Map(); // word and its sentence -> entry
const lower = (w) => String(w || "").toLowerCase().trim();

async function generateStudySheet(words, learnerContext, contexts) {
  const id = (w) => JSON.stringify([require("./lang").active(), w, (contexts || {})[w] || ""]);
  const missing = () => words.filter((w) => !arrived.has(id(w)));
  const model = getConfig().modelId;
  for (let round = 1; round <= 2 && missing().length; round++) {
    const left = missing();
    const parts = Math.ceil(left.length / WORDS_AT_ONCE);
    const groups = Array.from({ length: parts }, (_, k) => left.filter((_w, i) => i % parts === k));
    let failed = null;
    const next = async () => {
      for (let g = groups.shift(); g; g = groups.shift()) {
        try {
          const entries = (await sheetFor(g, words, learnerContext, contexts)).filter((e) => e && e.word);
          const rest = entries.filter((e) => !g.some((w) => lower(w) === lower(e.word)));
          for (const w of g) {
            // (a model may write "suburb" for "suburbs": then the order decides)
            const e = entries.find((x) => lower(x.word) === lower(w)) || (entries.length === g.length && rest.length === 1 ? rest[0] : null);
            if (e) arrived.set(id(w), { ...e, word: w });
          }
          if (parts > 1) logger.info("sheet", `${words.length - missing().length} of ${words.length} words are ready.`);
        } catch (e) {
          failed = failed || e;
        }
      }
    };
    await Promise.all([next(), next()]);
    if (failed && (round === 2 || failed.offline || missing().length === words.length)) throw failed;
  }
  const none = missing();
  if (none.length) throw new Error(`${model} left out ${none.length === 1 ? `"${none[0]}"` : `${none.length} words`}. Please try again.`);
  const entries = words.map((w) => arrived.get(id(w)));
  words.forEach((w) => arrived.delete(id(w)));
  return entries;
}

async function sheetFor(words, all, learnerContext, contexts) {
  // The sentence where the student met each word (when known): the sheet must
  // teach THAT sense first and use the student's sentence as its first example.
  const met = (contexts || {});
  const metLines = words
    .filter((w) => met[w] && String(met[w]).trim())
    .map((w) => `- ${w}: "${String(met[w]).trim()}"`);
  const data = await callJson({
    feature: "sheet",
    system: prompts.getPrompt("sheet"),
    user:
      (learnerContext ? learnerContext + "\n\n" : "") +
      `Create a study sheet for these words: ${words.join(", ")}` +
      (all.length > words.length ? `\n(Words of the same session that are explained separately: ${all.filter((w) => !words.includes(w)).join(", ")}.)` : "") +
      (metLines.length
        ? `\n\nTHE STUDENT MET THESE WORDS IN THESE SENTENCES. For each one, the FIRST main meaning must be the sense used in the ` +
          `student's sentence, and its example must be the student's sentence exactly as given (other meanings and examples may follow):\n` +
          metLines.join("\n")
        : ""),
    schema: SHEET_SCHEMA,
  });
  return data.entries;
}

// ----------------------------------------------------------------------- exam

const EXAM_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: { type: "string" },
          type: {
            type: "string",
            enum: [
              "meaning",
              "form",
              "collocation",
              "preposition",
              "production",
              "synonym_antonym",
              "reverse_definition",
              "odd_one_out",
              "matching",
              "error_correction",
            ],
          },
          difficulty: { type: "string", enum: ["recognition", "production"] },
          prompt: { type: "string", description: "the question text shown to the student" },
          options: {
            type: "array",
            items: { type: "string" },
            description: "multiple-choice options; empty array if this is a free-text / production question",
          },
          group: {
            type: "string",
            description: "for matching questions, a shared id linking the rows of one matching block; \"\" otherwise",
          },
          answerKey: {
            type: "string",
            description: "the correct answer for recognition questions (used for grading); \"\" for free-production questions",
          },
        },
        required: ["word", "type", "difficulty", "prompt", "options", "group", "answerKey"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

async function generateExam(words, mode, learnerContext, config, priorityWords) {
  const wordBrief = words
    .map((w) => {
      const errors = [];
      if (w.err_meaning) errors.push(`meaning x${w.err_meaning}`);
      if (w.err_form) errors.push(`form x${w.err_form}`);
      if (w.err_collocation) errors.push(`collocation x${w.err_collocation}`);
      if (w.err_preposition) errors.push(`preposition x${w.err_preposition}`);
      const errText = errors.length ? `, past errors: ${errors.join(", ")}` : "";
      return `- "${w.word}" (state: ${w.state}, mastery: ${w.mastery_score}/100${errText})`;
    })
    .join("\n");

  const modeGuidance =
    mode === "weakness"
      ? "This is a WEAKNESS-FOCUSED exam — for each word, target the dimension (meaning, form, collocation, or preposition) where past errors are listed, within the allowed question types."
      : mode === "review"
      ? "This is a REVIEW / CONSOLIDATION exam for words the student hasn't seen in a while, including some already well-known words — keep it fair but genuinely testing so consolidation is meaningful."
      : "Choose question types and difficulty sensibly based on each word's current state, within the configuration below.";

  const guidance = examConfig.buildGuidance(config, words.length, priorityWords);

  const data = await callJson({
    feature: "exam",
    system: prompts.getPrompt("exam") + " " + modeGuidance + guidance,
    user:
      (learnerContext ? learnerContext + "\n\n" : "") +
      `Generate the exam for these words:\n${wordBrief}`,
    schema: EXAM_SCHEMA,
    maxTokens: 12000,
  });
  return data.questions;
}

// -------------------------------------------------------------------- grading

const GRADE_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          questionIndex: { type: "integer", description: "0-based index matching the question order given" },
          verdict: {
            type: "string",
            enum: ["correct", "partial", "incorrect"],
            description: "partial = the core idea is right but execution has a real flaw (wrong form, unnatural collocation)",
          },
          correctAnswer: { type: "string", description: "the correct answer, stated plainly" },
          explanation: {
            type: "string",
            description: "why the student's answer was right or wrong — teach the underlying rule, not just judge",
          },
          errorType: { type: "string", enum: ["meaning", "form", "collocation", "preposition", "none"] },
        },
        required: ["questionIndex", "verdict", "correctAnswer", "explanation", "errorType"],
        additionalProperties: false,
      },
    },
    overallScorePercent: { type: "integer", description: "0-100; count partial verdicts as half credit" },
    summary: { type: "string", description: "one encouraging but honest paragraph on overall performance" },
  },
  required: ["results", "overallScorePercent", "summary"],
  additionalProperties: false,
};

async function gradeExam(questions, answers, learnerContext) {
  const qa = questions
    .map((q, i) => {
      const key = q.answerKey ? `\nIntended correct answer: ${q.answerKey}` : "";
      return `Q${i}. [${q.word} / ${q.type}] ${q.prompt}${key}\nStudent's answer: ${answers[i] ?? "(no answer)"}`;
    })
    .join("\n\n");

  return callJson({
    feature: "writing", // (the strong model marks everything that was written)
    system: prompts.getPrompt("grade"),
    user: (learnerContext ? learnerContext + "\n\n" : "") + `Grade this exam:\n\n${qa}`,
    schema: GRADE_SCHEMA,
  });
}

// -------------------------------------------------------------------- chat

// Freeform Q&A about a study sheet or exam. `contextText` describes what the
// student is looking at; `learnerContext` is their history; `history` is the
// prior turns of this conversation; `userMessage` is the new question.
function chat(args) {
  return tracked({ feature: "chat" }, (onModel) => chatInner(args, onModel));
}

const CHAT_MEMORY = 8;
async function chatInner({ contextText, learnerContext, history, userMessage }, onModel) {
  if (!isConfigured()) throw new Error("No AI model is configured. Open Settings and select one.");
  const r = await resolveFor(config.providerId, null, "chat");
  const { provider, driver, apiKey, baseURL, headers, model } = r;
  onModel(model);

  const systemParts = [require("./lang").adaptSystem(prompts.getPrompt("chat"))];
  if (learnerContext) systemParts.push(learnerContext);
  if (contextText) {
    systemParts.push(
      "The student is currently looking at this material:\n" + contextText
    );
  }
  const system = systemParts.join("\n\n");

  // v34: only the last messages are sent again; every message costs tokens.
  let recent = (history || []).slice(-CHAT_MEMORY);
  while (recent.length && recent[0].role !== "user") recent = recent.slice(1);
  const priorTurns = recent.map((m) => ({ role: m.role, content: m.content }));
  const convo = [...priorTurns, { role: "user", content: userMessage }];

  try {
    if (provider.kind === "anthropic") {
      return await driver.chatText({ apiKey, baseURL, headers, model, system, messages: convo, maxTokens: roomFor(model, 1500) });
    }
    // OpenAI-compatible: system goes in as the first message.
    return await driver.chatText({
      apiKey,
      baseURL,
      headers,
      model,
      messages: [{ role: "system", content: system }, ...convo],
      maxTokens: roomFor(model, 1500),
    });
  } catch (err) {
    if (r.isAccount && err && err.status === 409) account.forgetAiConfig();
    throw new Error(friendlyError(r, err));
  }
}

module.exports = {
  callJson,
  isConfigured,
  getConfig,
  loadFromStorage,
  setConfig,
  clearConfig,
  followAccount,
  listModels,
  checkConnection,
  generateStudySheet,
  generateExam,
  gradeExam,
  chat,
  setBusyListener,
  busyCount,
  busyState,
};
