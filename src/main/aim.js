// v47: what a repeated question leaves out.
//
// A word that went wrong comes back with exactly the part missing that the
// learner did not know: "perseverence" → "persever_ _ _e". Nothing or another
// word typed → the part of the word that is hardest to write; in a phrase, its
// small words ("come _ _ terms _ _ _ _"). No database and no AI in here.

const isLetter = (c) => /[\p{L}\p{N}]/u.test(c);
const low = (s) => String(s || "").toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim();

const ARTICLES = { en: /^(to|a|an|the)\s+/i, de: /^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines)\s+/i };
const SMALL_WORDS = {
  en: "about above across after against ahead along among around as at away back before behind by down for forward from in into of off on onto out over through to together towards under up upon with within without".split(" "),
  de: "ab an auf aus außer bei bis durch für gegen her hin hinter in mit nach neben ohne seit über um unter von vor vorbei weg wegen zu zum zur zurück zusammen zwischen am im ins vom beim aufs ans sich".split(" "),
};

// Where words are usually misspelled, with how hard each place is.
const TRAPS = {
  en: [
    [/([bcdfgklmnprstz])\1/g, 4], [/ie|ei/g, 4], [/ough|augh/g, 5], [/[ae]n(?:ce|cy|t)$/g, 4], [/[ai]ble$|[ai]bly$/g, 3],
    [/^(?:ps|pn|gn|kn|wr|rh)|ph|gh|rh|sch/g, 4], [/sc(?=[eiy])|xc|cq|cc/g, 4], [/mb$|mn$|bt|gue$|que$/g, 4], [/[ct]ious|eous|uous|ious/g, 4],
    [/tion|sion|cian|cion/g, 2], [/eau|ui|oe|ae|ua|eu/g, 3], [/ea|oi|ou|au|ai/g, 2], [/y(?!$)/g, 2], [/c(?=[eiy])/g, 2], [/(?<=[^aeiou])[aeiou](?=[^aeiou]+[aeiou])/g, 1],
  ],
  de: [
    [/([bdfgklmnprst])\1/g, 4], [/ck|tz|dt/g, 3], [/ie|ih|eh|äh|öh|üh|ah|oh|uh/g, 4], [/ß|ss/g, 4], [/äu|eu/g, 4], [/ei|ai/g, 2], [/[äöü]/g, 3],
    [/[bdg]$|ig$/g, 3], [/v|ph|th|rh|qu|chs|x/g, 3], [/tsch|sch|ch/g, 2], [/y/g, 3], [/tion|ität/g, 2], [/(?<=[^aeiouäöü])e(?=[rnl](?:$|[^aeiouäöü]))/g, 1],
  ],
};

/** The typed answer, written the way the right one is (articles, ä for ae). */
function likeRight(right, typed, lang) {
  let r = low(right);
  let t = low(typed).replace(/^["'(]+|["'.!?,;:)]+$/g, "");
  const art = ARTICLES[lang] || ARTICLES.en;
  const ra = (r.match(art) || [""])[0];
  t = ra + t.replace(art, "");
  if (lang === "de")
    for (const [u, two] of [["ä", "ae"], ["ö", "oe"], ["ü", "ue"], ["ß", "ss"]]) if (r.includes(u) && !r.includes(two)) t = t.split(two).join(u);
  return t;
}

/** Which letters of `right` were missed in `typed` (an extra letter marks both neighbours). */
function missed(right, typed) {
  const r = [...low(right)];
  const t = [...typed];
  const m = r.length;
  const n = t.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  const swap = (i, j) => i > 1 && j > 1 && r[i - 1] === t[j - 2] && r[i - 2] === t[j - 1] && r[i - 1] !== r[i - 2];
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === t[j - 1] ? 0 : 1));
      if (swap(i, j)) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  const miss = Array(m).fill(false);
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && r[i - 1] === t[j - 1] && d[i][j] === d[i - 1][j - 1]) i--, j--;
    else if (swap(i, j) && d[i][j] === d[i - 2][j - 2] + 1) (miss[i - 1] = miss[i - 2] = true), (i -= 2), (j -= 2);
    else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) (miss[i - 1] = true), i--, j--;
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) (miss[i - 1] = true), i--;
    else {
      if (i > 0) miss[i - 1] = true;
      if (i < m) miss[i] = true;
      j--;
    }
  }
  return miss;
}

/** The words of an answer: [from, to) of each. */
function wordsOf(text) {
  const out = [];
  let from = -1;
  [...text].forEach((c, i) => {
    if (/\s/.test(c)) {
      if (from >= 0) out.push([from, i]);
      from = -1;
    } else if (from < 0) from = i;
  });
  if (from >= 0) out.push([from, [...text].length]);
  return out;
}

/** The hardest stretch of `n` letters in one word (never its first letter when it can be helped). */
function trap(word, n, lang) {
  const w = [...low(word)];
  const L = w.length;
  if (L <= n) return [0, L];
  const score = Array(L).fill(0);
  for (const [re, pts] of TRAPS[lang] || TRAPS.en) for (const m of w.join("").matchAll(re)) for (let k = 0; k < m[0].length; k++) score[m.index + k] = Math.max(score[m.index + k], pts);
  let best = null;
  for (let a = L > n ? 1 : 0; a + n <= L; a++) {
    let v = 0;
    for (let k = a; k < a + n; k++) v += score[k];
    v -= a + n === L ? 0.4 : 0; // the same difficulty: rather the middle than the end
    if (!best || v > best.v) best = { a, v };
  }
  return [best.a, best.a + n];
}

/**
 * The boxes of a repeated question.
 * right  the answer that is asked now (in the form its sentence needs)
 * was    the answer that was asked before (may be another form)
 * typed  what the learner typed then ("" = nothing)
 * turn   1 = asked again for the first time, 2 = for the second time (more help)
 * last   the blanks of the question before: [[from, to)], for turn 2
 * Returns { shape, blanks, kind }: kind "part" = exactly what went wrong,
 * "word" = the word was not known.
 */
function aim({ right, was = right, typed = "", turn = 1, last = null, lang = "en" }) {
  const R = [...String(right)];
  const words = wordsOf(right);
  const blank = Array(R.length).fill(false);
  const cover = (a, b) => {
    for (let k = Math.max(0, a); k < Math.min(R.length, b); k++) if (isLetter(R[k])) blank[k] = true;
  };
  let kind = "part";

  // ---- what was typed, letter by letter ----
  const old = [...low(was)];
  const mine = likeRight(was, typed, lang);
  const same = low(was) === low(right);
  let miss = mine ? missed(was, mine) : old.map(() => true);
  if (!same) {
    // Another form of the word: only what both forms share can be compared.
    let shared = 0;
    const now = [...low(right)];
    while (shared < old.length && shared < now.length && old[shared] === now[shared]) shared++;
    miss = shared >= Math.min(3, old.length) ? now.map((_, k) => k < shared && miss[k]) : now.map(() => true);
  }

  const small = SMALL_WORDS[lang] || SMALL_WORDS.en;
  const unknown = []; // words of the answer that were not known at all
  const nothing = !mine || mine === (low(was).match(ARTICLES[lang] || ARTICLES.en) || [""])[0];
  const narrow = turn > 1 && last && !(nothing && words.length > 1); // the boxes of before get fewer
  for (const [a, b] of words) {
    const letters = R.slice(a, b).filter(isLetter).length;
    let bad = 0;
    for (let k = a; k < b; k++) if (miss[k] && isLetter(R[k])) bad++;
    if (!bad) continue;
    // Known in part: its beginning was right, or most of it (another word may end the same way).
    let begun = 0;
    while (begun < b - a && !miss[a + begun]) begun++;
    if (!narrow && begun < Math.max(3, letters * 0.3) && bad > letters * (begun ? 0.5 : 0.4)) {
      unknown.push([a, b]);
      continue;
    }
    // Each stretch that went wrong, with a letter on either side.
    const stretches = (room) => {
      let from = -1;
      for (let k = a; k <= b; k++) {
        const on = k < b && miss[k];
        if (on && from < 0) from = k;
        if (!on && from >= 0) {
          cover(Math.max(a, from - room), Math.min(b, k + room));
          if (k - from === 1 && !room) (from > a ? cover(from - 1, from) : cover(k, Math.min(b, k + 1))); // one box alone says too much
          from = -1;
        }
      }
    };
    const whole = () => R.slice(a, b).every((c, k) => blank[a + k] || !isLetter(c));
    stretches(turn > 1 ? 0 : 1);
    if (whole() && !(words.length > 1 && small.includes(low(R.slice(a, b).join(""))))) {
      blank.fill(false, a, b);
      stretches(0);
      if (whole()) blank[a] = false;
    }
  }

  // ---- the word (or a word of the phrase) was not known ----
  const all = unknown.length === words.length;
  if (all) kind = "word";
  if (unknown.length) {
    if (all && words.length > 1 && turn > 1) {
      // A phrase: its small words are what is usually missed.
      const little = words.filter(([a, b]) => small.includes(low(R.slice(a, b).join(""))));
      const use = little.length && little.length < words.length ? little : words;
      for (const [a, b] of use) {
        if (use === little) cover(a, b);
        else cover(a + 1, b);
      }
    } else
      for (const [a, b] of unknown) {
        const n = b - a;
        const w = R.slice(a, b).join("");
        if (words.length > 1) cover(turn > 1 || !all ? (small.includes(low(w)) ? a : a + 1) : a + 1, b);
        else if (turn > 1) {
          const [x, y] = trap(w, Math.max(2, Math.min(5, Math.round(n * 0.4))), lang);
          cover(a + x, a + y);
        } else if (n <= 4) cover(a + 1, b);
        else if (n <= 6) cover(a + 1, b - 1);
        else cover(a + 2, b - (n >= 9 ? 2 : 1));
      }
  }

  // ---- the second time: never more boxes than before ----
  if (narrow && same) {
    const before = Array(R.length).fill(false);
    for (const [a, b] of last) for (let k = a; k < b; k++) before[k] = true;
    const inside = blank.map((x, k) => x && before[k]);
    const was0 = before.filter(Boolean).length;
    if (inside.some(Boolean)) inside.forEach((x, k) => (blank[k] = x));
    if (blank.filter(Boolean).length >= was0 && was0 > 2) {
      // No letter of it was known: its first ones are given.
      let give = Math.floor(was0 / 2);
      for (let k = 0; k < R.length && give > 0; k++) if (blank[k]) (blank[k] = false), give--;
    }
  }

  if (!blank.some(Boolean)) {
    // (the form has changed and the wrong part is gone from it)
    const [a, b] = words.reduce((x, y) => (y[1] - y[0] > x[1] - x[0] ? y : x));
    const [x, y] = trap(R.slice(a, b).join(""), Math.max(2, Math.min(5, Math.round((b - a) * 0.4))), lang);
    cover(a + x, a + y);
  }
  return { ...shapeOf(right, blank), kind };
}

function shapeOf(right, blank) {
  const R = [...String(right)];
  const blanks = [];
  blank.forEach((x, k) => {
    if (!x) return;
    const l = blanks[blanks.length - 1];
    if (l && l[1] === k) l[1]++;
    else blanks.push([k, k + 1]);
  });
  return { shape: wordsOf(right).map(([a, b]) => R.slice(a, b).map((c, k) => (blank[a + k] ? "_" : c)).join("")), blanks };
}

/** Boxes for one part of the answer that somebody (the AI) names; null when it does not fit. */
function aimAt(right, part) {
  const R = [...String(right)];
  const p = [...String(part || "").trim()];
  const letters = R.filter(isLetter).length;
  if (p.length < 2 || p.filter(isLetter).length > Math.max(3, letters * 0.7)) return null;
  const at = low(right).indexOf(low(part));
  if (at < 0 || low(right).length !== R.length) return null;
  const blank = R.map((c, k) => k >= at && k < at + p.length && isLetter(c));
  if (blank.filter(Boolean).length < 2 || blank.filter(Boolean).length === letters) return null;
  return shapeOf(right, blank);
}

/** A preposition or another small word of a phrase. */
const isSmall = (word, lang = "en") => (SMALL_WORDS[lang] || SMALL_WORDS.en).includes(low(word));

/** Do these boxes hold what the learner got wrong? A word that was not known needs enough of them. */
function covers(blanks, { right, was = right, typed = "", lang = "en" }, kind) {
  const inside = (k) => blanks.some(([a, b]) => k >= a && k < b);
  const n = [...String(right)].filter(isLetter).length;
  if (kind !== "part" || low(was) !== low(right)) return blanks.reduce((x, [a, b]) => x + b - a, 0) >= Math.max(2, n * 0.35);
  return missed(right, likeRight(right, typed, lang)).every((x, k) => !x || !isLetter([...String(right)][k]) || inside(k));
}

module.exports = { aim, aimAt, covers, missed, trap, isSmall, _likeRight: likeRight };
