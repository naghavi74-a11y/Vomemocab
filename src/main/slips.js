// v48: what kind of spelling mistake it was. "accomodate" for "accommodate" is a
// double letter, "recieve" for "receive" is ie and ei. The learner profile counts
// these kinds, because a learner makes the same kind of mistake in many words.
// No database and no AI in here.

const { _likeRight: likeRight } = require("./aim");

// [id, title on the Progress page]
const KINDS = {
  en: [
    ["double", "Double letters"],
    ["ie_ei", "“ie” and “ei”"],
    ["ending", "Word endings like -ance and -ence"],
    ["silent", "Letters you don't hear"],
    ["vowel", "Vowels that are hard to hear"],
    ["sound", "Letters that sound the same, like c and s"],
    ["swap", "Two letters in the wrong order"],
    ["missing", "A letter left out"],
    ["extra", "A letter too many"],
    ["other", "Other letters"],
  ],
  de: [
    ["double", "Double letters"],
    ["ie_ei", "“ie” and “ei”"],
    ["length", "Long vowels (ie, ih, ah)"],
    ["umlaut", "ä, ö, ü and äu"],
    ["ss", "ß, ss and s"],
    ["end", "The end of a word (d or t, b or p, g or k)"],
    ["vowel", "Vowels that are hard to hear"],
    ["sound", "Letters that sound the same, like v and f"],
    ["swap", "Two letters in the wrong order"],
    ["missing", "A letter left out"],
    ["extra", "A letter too many"],
    ["other", "Other letters"],
  ],
};
const listOf = (lang) => KINDS[lang] || KINDS.en;
const titleOf = (id, lang) => (listOf(lang).find((x) => x[0] === id) || ["", ""])[1];

const VOWEL = { en: /[aeiouy]/, de: /[aeiouyäöü]/ };
const ENDING = /(?:[ae]nce|[ae]ncy|[ae]nt|[ai]ble|[ai]bly|[ae]ntly|tion|sion|cian|[ei]ous|ous|us|[oea]r|[aeo]ry|[aei]l|le|i[sz]e|y[sz]e|c?eed|cede|sede|efy|ify)$/;
// Letters that are written but not heard: [pattern, where in it the silent letter is].
const SILENT = {
  en: [
    [/^kn/g, 0], [/^gn/g, 0], [/^wr/g, 0], [/^p(?=s|n|t)/g, 0], [/rh/g, 1], [/wh/g, 1], [/gh/g, 0], [/gh/g, 1], [/ch(?=[rl])/g, 1], [/sch/g, 2], [/mb$/g, 1], [/mn$/g, 1], [/bt/g, 0], [/st(?=le|en)/g, 1],
    [/sc(?=[eiy])/g, 0], [/sc(?=[eiy])/g, 1], [/al(?=[fkm])/g, 1], [/ould/g, 2], [/gu(?=[eia])/g, 1], [/ui(?=[lts])/g, 0], [/cq/g, 0], [/ex(?=h)/g, 2], [/xh/g, 1], [/isl/g, 1], [/e$/g, 0], [/e(?=ment|ly$|ful|less|able$)/g, 0], [/nm/g, 0], [/dg/g, 0], [/ck/g, 0],
  ],
  de: [],
};
// Pairs that sound alike.
const ALIKE = {
  en: ["cs", "ck", "sz", "gj", "cz", "kq", "vw", "fv", "td"],
  de: ["vf", "vw", "ck", "cz", "kq", "sz", "xs", "yi", "yü", "tz"],
};

/** What was done to get from r (right) to t (typed): matches, changes, letters left out or added, two swapped. */
function steps(r, t) {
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
  const out = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && r[i - 1] === t[j - 1] && d[i][j] === d[i - 1][j - 1]) i--, j--;
    else if (swap(i, j) && d[i][j] === d[i - 2][j - 2] + 1) out.push({ op: "swap", i: i - 2, j: j - 2 }), (i -= 2), (j -= 2);
    else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) out.push({ op: "change", i: i - 1, j: j - 1 }), i--, j--;
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) out.push({ op: "out", i: i - 1, j }), i--;
    else out.push({ op: "in", i, j: j - 1 }), j--;
  }
  return { list: out.reverse(), cost: d[m][n] };
}

/** "necessary" -> n1 e1 c1 e1 s2 a1 r1 y1 */
function runs(letters) {
  const out = [];
  for (const c of letters) {
    const last = out[out.length - 1];
    if (last && last[0] === c) last[1]++;
    else out.push([c, 1]);
  }
  return out;
}

function kindOf(s, r, t, lang) {
  const word = r.join("");
  const isVowel = (c) => !!c && VOWEL[lang].test(c);
  const near = (list, i) => [list[i - 1], list[i + 1]];
  if (s.op === "swap") return /^(ie|ei)$/.test(r[s.i] + r[s.i + 1]) ? "ie_ei" : "swap";
  const c = r[s.i];
  const x = t[s.j];
  if (s.op === "out" && near(r, s.i).includes(c)) return lang === "de" && c === "s" ? "ss" : "double";
  if (s.op === "in" && near(t, s.j).includes(x)) return lang === "de" && x === "s" ? "ss" : "double";
  if (lang === "de") {
    const both = (s.op === "change" ? [c, x] : [s.op === "out" ? c : x]).join("");
    if (s.op === "change" && /[ßsz]/.test(c) && /[ßs]/.test(x + c) && /[ßsz]/.test(x)) return "ss";
    if (s.op !== "change" && /[sß]/.test(both) && /[sß]/.test((r[s.i - 1] || "") + (r[s.i + 1] || "") + (r[s.i] || ""))) return "ss";
    if (s.op === "change" && /[äöü]/.test(both) && isVowel(c) && isVowel(x)) return "umlaut";
    if (s.op !== "change" && both === "h" && isVowel(r[s.i - 1])) return "length";
    if (s.op !== "change" && both === "e" && (r[s.i - 1] === "i" || t[s.j - 1] === "i")) return "length";
    if (s.op === "change" && ["dt", "td", "bp", "pb", "gk", "kg"].includes(both)) return "end";
  }
  if (s.op !== "in")
    for (const [re, at] of SILENT[lang]) for (const m of word.matchAll(re)) if (m.index + at === s.i && s.op === "out") return "silent";
  if (s.op === "in" && x === "e" && lang === "en" && /^(ment|ly|ful|less|able|ing)$|^$/.test(word.slice(s.i))) return "silent";
  const end = lang === "en" && word.match(ENDING);
  if (end && s.i >= end.index && s.op === "change" && (isVowel(c) === isVowel(x))) return "ending";
  if (s.op === "change" && isVowel(c) && isVowel(x)) return "vowel";
  if (s.op === "change" && ALIKE[lang].some((p) => p.includes(c) && p.includes(x))) return "sound";
  return s.op === "out" ? "missing" : s.op === "in" ? "extra" : "other";
}

/**
 * The kinds of mistakes in `typed`, each once: ["double", "ending"]. Empty when it
 * is right, or when too much is different to be a slip of spelling.
 */
function kinds(right, typed, lang = "en") {
  const L = KINDS[lang] ? lang : "en";
  const r = [...String(right || "").toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim()];
  const t = [...likeRight(right, typed, L)];
  if (!r.length || !t.length) return [];
  const { list, cost } = steps(r, t);
  if (!cost || cost > Math.max(1, Math.round(r.length * 0.34))) return [];
  // Only doubled letters differ ("neccesary"): however many, it is that one kind.
  const [a, b] = [runs(r), runs(t)];
  if (a.map((x) => x[0]).join("") === b.map((x) => x[0]).join("")) return [L === "de" && a.every((x, i) => x[1] === b[i][1] || x[0] === "s") ? "ss" : "double"];
  // f for ph: one mistake, not two
  const joined = r.join("");
  const out = new Set();
  for (const s of list) out.add(/ph/.test(joined.slice(Math.max(0, s.i - 1), s.i + 2)) && t.includes("f") ? "sound" : kindOf(s, r, t, L));
  return [...out];
}

const PLACE = {
  double: /(\p{L})\1/u,
  ie_ei: /ie|ei/,
  ending: ENDING,
  silent: /^(kn|gn|wr|p[snt])|rh|wh|gh|m[bn]$|bt|sc[eiy]|st(le|en)|cq|xh/,
  umlaut: /[äöü]/,
  ss: /ß|ss/,
  end: /[dbg]$/,
  length: /ie|[aeiouäöü]h/,
};
/** Has a word the place where this kind of mistake happens? (Other words to train it with.) */
const carries = (id, word) => !!PLACE[id] && PLACE[id].test(String(word || "").toLowerCase());

module.exports = { kinds, carries, listOf, titleOf, _internal: { steps } };
