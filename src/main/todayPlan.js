// v37: which words the daily practice asks, and in which of its four parts.
//
//   1 Choose  cards of the new words, then 8 four-choice questions
//   2 Type    8 words from their meaning and a sentence with a gap
//   3 Listen  6 sentences to hear
//   4 Use     3 "Which would you send?" questions and 1 short text (3 words)
//
// That makes 28 places for words. The numbers are fixed: questions that come
// back because an answer was wrong are extra and never counted here.
//  - A word that is due takes one place, in the part it needs most, so no word
//    is asked twice on a day. A new word takes two (typed, then heard).
//  - The app chooses the number of new words: as many as fit next to the words
//    that are due, 5 at most.
//  - v48: up to two places move from the part the learner is best at to the part
//    that is weakest (ctx.lean), and whoever forgets most new words overnight
//    gets fewer of them (ctx.maxNew). The number of all questions stays the same.
//  - When new words run out, older words fill the free places. When there are
//    none of those either, the parts get shorter.
// This file only decides. today.js makes the questions.

const memory = require("./memory");

const PARTS = [
  { key: "choose", size: 8 },
  { key: "type", size: 8 },
  { key: "listen", size: 6 },
  { key: "use", size: 3 },
];
const TEXT_WORDS = 3;
const MAX_NEW = 5; // in the daily practice
const MAX_NEW_DAY = 10; // with extra rounds
const EXTRA_SIZE = 12;
const EXTRA_NEW = 3;
const FORM_KNOWN_DAYS = 3; // recall memory from which a word is ready to be heard and used
const REST_DAYS = 2; // an older word is not used as a filler sooner than this…
const REST_RECALL = 0.97; // …nor while it is this fresh: asked too often, it would never get the long gaps it needs to be mastered
const REST_MASTERED_DAYS = 4; // a mastered word has nothing to lose: it may fill a place again after some days

const DAY = 86400000;
const GROUP = {
  choose_meaning: "choose",
  choose_word: "choose",
  recall_cued: "type",
  recall_free: "type",
  listen_meaning: "listen",
  listen_gap: "listen",
  dictation: "listen",
  send: "send",
  spot: "send",
  write_text: "text",
};

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Decides between equals: different every day, but the same all day, so the
// numbers on the Today screen are the ones the practice then has.
function chance(ctx, id, salt) {
  let h = 2166136261;
  for (const c of `${ctx.day}|${id}|${salt}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const row = (rows, skill) => (rows || []).find((r) => r.skill === skill);

/** Is the word's form known, so that hearing and using it make sense? */
function formKnown(rows, step) {
  const r = row(rows, "recall");
  return !!(r && r.stability >= FORM_KNOWN_DAYS) || (step || 0) >= 3;
}

// How much each kind of question would help this word now (0–1 and more).
// The skill closest to being forgotten wins; one never tested counts as weak.
function needs(c, now) {
  const need = (skill, unknown) => {
    const r = row(c.rows, skill);
    if (!r) return unknown;
    const t = (now - new Date(r.last_review).getTime()) / DAY;
    return 1 - require("./fsrs").retrievability(t, r.stability);
  };
  const recall = row(c.rows, "recall");
  const weak = !recall || recall.stability < 1.5;
  const out = {
    choose: 0.85 * need("meaning", 0.35) + (weak ? 0.2 : 0),
    type: 1.15 * need("recall", 0.5) + 0.02,
  };
  if (formKnown(c.rows, c.w.step)) {
    out.listen = need("listening", 0.3);
    out.send = 1.05 * need("use", 0.3) - (c.hasSend ? 0 : 0.15); // a word whose questions are ready goes first
    out.text = need("use", 0.3);
  }
  // What went wrong with this word lately is asked again.
  for (const [kind, much] of Object.entries(c.needs || {})) if (out[kind] != null) out[kind] += 0.35 * much;
  const last = GROUP[c.lastType];
  if (last && out[last] != null) out[last] -= 0.5; // never the same kind of question twice in a row, if avoidable
  return out;
}

/** How many places each part has today. New words need a place in Type and in Listen. */
const LEAST = { choose: 5, type: MAX_NEW + 1 };
function sizes(ctx, due, simple) {
  const size = Object.fromEntries(PARTS.map((p) => [p.key, p.size]));
  // More words are due that can only be chosen or typed yet than those parts can take:
  // up to four places move there that the other parts can't fill with due words.
  const wait = simple - size.choose - size.type;
  if (wait > 0) {
    const empty = size.listen + size.use + (ctx.withText ? TEXT_WORDS : 0) - (due - simple);
    const n = Math.max(0, Math.min(4, wait, empty));
    size.listen -= Math.ceil(n / 2);
    size.type += Math.ceil(n / 2);
    size.use -= Math.floor(n / 2);
    size.choose += Math.floor(n / 2);
    return size;
  }
  const l = ctx.lean;
  if (!l || (l.to === "listen" && ctx.voice === false)) return size;
  const n = Math.min(l.n, size[l.from] - LEAST[l.from]);
  size[l.from] -= n;
  size[l.to] += n;
  return size;
}

/** Words that can share one short text: not easily confused, not from opposite registers. */
function canShareText(chosen, c, similar) {
  const sim = similar.get(c.w.id) || new Set();
  const reg = c.w.register || "neutral";
  return chosen.every((x) => {
    if (sim.has(x.w.id)) return false;
    const r = x.w.register || "neutral";
    return !((r === "academic" && reg === "informal") || (r === "informal" && reg === "academic"));
  });
}

// Fill the places with these words. `slots` = what is still free; every word
// goes where it helps most and there is room.
function assign(cands, slots, plan, ctx) {
  const pairs = [];
  for (const c of cands) {
    const n = needs(c, ctx.now);
    for (const kind of Object.keys(n)) pairs.push({ c, kind, score: n[kind] + 0.02 * chance(ctx, c.w.id, kind) });
  }
  pairs.sort((a, b) => b.score - a.score);
  const placed = new Set();
  for (const p of pairs) {
    if (placed.has(p.c.w.id) || !slots[p.kind]) continue;
    if (p.kind === "text" && !canShareText(plan.text, p.c, ctx.similar)) continue;
    slots[p.kind]--;
    placed.add(p.c.w.id);
    plan[p.kind].push(p.c);
  }
}

/** New words, the most valuable first; similar ones are kept apart for a week. */
function pickNew(ctx, max) {
  const chosen = [];
  const deferred = [];
  for (const c of ctx.fresh) {
    if (chosen.length >= max) break;
    const sim = ctx.similar.get(c.w.id) || new Set();
    const clash = [...sim].find((id) => ctx.recent.has(id) || chosen.some((x) => x.w.id === id));
    if (clash) deferred.push({ id: c.w.id, word: c.w.word, because: ctx.nameOf(clash) });
    else chosen.push(c);
  }
  return { chosen, deferred };
}

const isDue = (w, now) => !!w.next_review_date && new Date(w.next_review_date).getTime() <= now;

/** Words that are due, the ones closest to being forgotten first. */
function dueWords(ctx) {
  return ctx.known
    .filter((c) => isDue(c.w, ctx.now) && !ctx.answeredToday.has(c.w.id))
    .map((c) => ({ c, key: 100 * memory.planRecall(c.w, ctx.now) - 0.4 * c.value }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.c);
}

/**
 * Older words that are not due yet but rested long enough, weakest first.
 * few = only some places are free (new words still come every day): then a rest
 * of two days is enough to keep the numbers fixed.
 */
function olderWords(ctx, { few = false } = {}) {
  const rested = (w) => {
    const days = (ctx.now - new Date(w.plan_last || 0).getTime()) / DAY + 0.5;
    if (w.state === "mastered") return days > REST_MASTERED_DAYS;
    return days > REST_DAYS && (few || memory.planRecall(w, ctx.now) < REST_RECALL);
  };
  return ctx.known
    .filter((c) => !isDue(c.w, ctx.now) && !ctx.answeredToday.has(c.w.id) && rested(c.w))
    .map((c) => ({ c, key: memory.planRecall(c.w, ctx.now) - 0.06 * Math.min(1, c.trouble || 0) + 0.03 * chance(ctx, c.w.id, "older") }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.c);
}

/**
 * The plan of a day.
 * ctx: { now, day, words with info split into known[] and fresh[] ({w, info, rows,
 * value, lastType, hasSend, needs, trouble}), similar: Map, recent: Set,
 * answeredToday: Set, introducedToday, withText: boolean, nameOf(id), maxNew,
 * lean: { from, to, n }, voice: boolean, own: the learner's own sentence with a mistake, or null }
 */
function daily(ctx) {
  const due = dueWords(ctx);
  const simple = due.filter((c) => !formKnown(c.rows, c.w.step)).length; // (can only be chosen or typed yet)
  const size = sizes(ctx, due.length, simple);
  // One place of the last part is for a sentence of the learner's own (mistakes.ownQuestion).
  const slots = { choose: size.choose, type: size.type, listen: size.listen, send: size.use - (ctx.own ? 1 : 0), text: ctx.withText ? TEXT_WORDS : 0 };
  const places = Object.values(slots).reduce((a, b) => a + b, 0);
  const room = Math.max(0, Math.min(MAX_NEW, ctx.maxNew || MAX_NEW, MAX_NEW_DAY - ctx.introducedToday, Math.floor((places - due.length) / 2), size.choose + size.type - simple));
  const { chosen, deferred } = pickNew(ctx, room);
  slots.type -= chosen.length;
  slots.listen -= chosen.length;

  const plan = { cards: chosen, newType: chosen, newListen: chosen, newChoose: [], choose: [], type: [], listen: [], send: [], text: [] };
  const free = () => Object.values(slots).reduce((a, b) => a + b, 0);
  const urgent = free();
  assign(due.slice(0, urgent), slots, plan, ctx);
  // Many of them may need the same two parts. The other places go to the next words that are due.
  if (free()) assign(due.slice(urgent), slots, plan, ctx);
  const reviews = plan.choose.length + plan.type.length + plan.listen.length + plan.send.length + plan.text.length;
  // Free places: older words, as long as there are any.
  if (free()) assign(olderWords(ctx, { few: chosen.length > 0 }).slice(0, free() * 2), slots, plan, ctx);
  const older = plan.choose.length + plan.type.length + plan.listen.length + plan.send.length + plan.text.length - reviews;
  // Still room (someone just starting): the new words get a first quick choice,
  // and are the words of the text.
  if (slots.choose) plan.newChoose = chosen.slice(0, slots.choose);
  if (slots.text) {
    for (const c of chosen) {
      if (plan.text.length >= TEXT_WORDS) break;
      if (canShareText(plan.text, c, ctx.similar)) plan.text.push(c);
    }
  }
  return {
    ...plan,
    due: due.length,
    reviews,
    older,
    remainingDue: due.length - reviews, // these stay due and come first tomorrow, or in an extra round
    newWords: chosen.length,
    own: reviews + older + chosen.length ? ctx.own || null : null, // (never the only question of a day)
    deferred,
  };
}

/**
 * An extra round after the daily practice: words still due, then new words,
 * then words not seen today, each with a harder question than the last time.
 * Nothing is asked that was already asked today.
 */
function extra(ctx) {
  const due = dueWords(ctx).slice(0, EXTRA_SIZE - 2);
  const room = Math.floor((EXTRA_SIZE - due.length) / 2);
  const { chosen, deferred } = pickNew(ctx, Math.max(0, Math.min(EXTRA_NEW, room, MAX_NEW_DAY - ctx.introducedToday)));
  const free = EXTRA_SIZE - due.length - 2 * chosen.length;
  const older = olderWords(ctx).slice(0, Math.max(0, free));
  return { due, cards: chosen, older, deferred, size: due.length + 2 * chosen.length + older.length };
}

module.exports = { sizes, PARTS, TEXT_WORDS, MAX_NEW, MAX_NEW_DAY, EXTRA_SIZE, FORM_KNOWN_DAYS, GROUP, daily, extra, formKnown, shuffle };
