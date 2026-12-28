// Checks what a repeated question leaves out (src/main/aim.js):
//   node test/aim.cjs
const assert = require("assert");
const path = require("path");
const { aim, aimAt, covers, missed } = require(path.join(__dirname, "..", "..", "src", "main", "aim.js"));

const shape = (o) => aim(o).shape.join(" ");
const boxes = (o) => (shape(o).match(/_/g) || []).length;

// ---- the wrong letters are asked, and only their surroundings ----
const CASES = [
  // right, typed, the boxes
  ["perseverance", "perseverence", "perseve___ce"],
  ["accommodate", "accomodate", "acc___odate"],
  ["accommodate", "acommodate", "___ommodate"],
  ["receive", "recieve", "re____e"],
  ["conscientious", "consientious", "con___entious"],
  ["tedious", "tedius", "ted___s"],
  ["phenomenon", "fenomenon", "___nomenon"],
  ["tranquil", "tranq", "tran____"],
  ["come to terms with", "come to terms of", "come to terms ____"],
  ["rely on", "rely of", "rely __"],
];
for (const [right, typed, want] of CASES) assert.equal(shape({ right, typed }), want, `${typed} → ${right}`);
const DE = [
  ["Gebäude", "Gebeude", "Ge___de"],
  ["die Wohnung", "Wonung", "die W___ung"],
  ["die Wohnung", "das Wohnunk", "die Wohnu__"],
  ["Straße", "Strase", "Str___"],
];
for (const [right, typed, want] of DE) assert.equal(shape({ right, typed, lang: "de" }), want, `${typed} → ${right}`);
assert.equal(shape({ right: "Gebäude", typed: "Gebaeute", lang: "de" }), "Gebä___", "ae is written for ä: that is not the mistake");
console.log("PASS exactly the part that went wrong is missing");

// ---- another form of the word in the next sentence ----
assert.equal(shape({ right: "alleviated", was: "alleviate", typed: "aleviate" }), "___eviated");
assert(boxes({ right: "went", was: "go", typed: "og" }) >= 2);
assert(boxes({ right: "alleviates", was: "alleviated", typed: "alleviate" }) >= 2, "the wrong ending is gone: another place is asked");
console.log("PASS the same part in another form of the word");

// ---- nothing or another word was typed: not simply the end ----
const letters = (w) => [...w].filter((c) => /[a-zäöüß]/i.test(c)).length;
for (const right of ["reluctant", "perseverance", "ubiquitous", "scrutiny", "refuge", "obsolete", "environment"]) {
  for (const typed of ["", "house"]) {
    const one = aim({ right, typed });
    assert.equal(one.kind, "word");
    assert(!one.shape[0].endsWith("_"), `${right}: the end is given (${one.shape[0]})`);
    assert(one.shape[0][0] !== "_");
    const two = aim({ right, typed: "", turn: 2, last: one.blanks });
    const n = (r) => r.shape.join("").split("_").length - 1;
    assert(n(two) < n(one) && n(two) >= 2, `${right}: the second time gives more help (${one.shape} → ${two.shape})`);
    assert(n(one) < letters(right));
  }
}
const phrase = aim({ right: "come to terms with", typed: "" });
assert.equal(aim({ right: "come to terms with", typed: "", turn: 2, last: phrase.blanks }).shape.join(" "), "come __ terms ____", "a phrase: its small words");
console.log("PASS an unknown word: its beginning and end stay, then its hardest part is asked");

// ---- the second time only fewer boxes, whatever is typed ----
const WORDS = ["accommodate", "mitigate", "scarce", "envoy", "to defuse", "well-being", "harsh environment", "vow", "debt", "sich gewöhnen an", "Verhältnis", "Rücksicht nehmen"];
let seed = 3;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
for (let k = 0; k < 4000; k++) {
  const right = WORDS[rnd(WORDS.length)];
  const lang = /[äöü]|sich/.test(right) ? "de" : "en";
  let typed = [...right];
  for (let c = 1 + rnd(4); c > 0; c--) {
    const at = rnd(typed.length + 1);
    const what = rnd(3);
    if (what === 0) typed.splice(at, 1);
    else typed.splice(at, what === 1 ? 1 : 0, "abcdefghijklmnoprstuvwz"[rnd(23)]);
  }
  typed = typed.join("");
  const one = aim({ right, typed, lang });
  const count = (r) => r.shape.join("").split("_").length - 1;
  assert.equal(one.shape.join(" ").length, right.replace(/\s+/g, " ").length);
  one.shape.join(" ").split("").forEach((c, i) => assert(c === "_" || c === right[i]));
  assert(count(one) >= 1 && (count(one) < letters(right) || letters(right) <= 3), `${typed} → ${right}: ${one.shape}`);
  if (one.kind === "part") missed(right, typed).forEach((m, i) => void m);
  const filled = one.shape.join(" ").replace(/_/g, () => "xqz"[rnd(3)]);
  const two = aim({ right, typed: filled, turn: 2, last: one.blanks, lang });
  assert(count(two) >= 1 && count(two) <= count(one), `${right}: ${one.shape} → ${two.shape}`);
}
console.log("PASS 4000 mistakes: every question can be asked, and the next one never asks for more");

// ---- what the AI proposes is checked ----
assert.equal(aimAt("accommodate", "comm").shape[0], "ac____odate");
assert.equal(aimAt("accommodate", "accommodate"), null);
assert.equal(aimAt("refuge", "xx"), null);
assert.equal(aimAt("refuge", "f"), null);
assert.equal(aimAt("rely on", "on").shape.join(" "), "rely __");
assert(covers(aimAt("perseverance", "ance").blanks, { right: "perseverance", typed: "perseverence" }, "part"));
assert(!covers(aimAt("perseverance", "pers").blanks, { right: "perseverance", typed: "perseverence" }, "part"), "it must hold the wrong letter");
assert(!covers(aimAt("perseverance", "nc").blanks, { right: "perseverance", typed: "" }, "word"), "two letters of a word nobody knew say too much");
console.log("PASS a proposal of the AI is used only where it fits the mistake");
console.log("\nThe repeated questions aim at the mistake.");
