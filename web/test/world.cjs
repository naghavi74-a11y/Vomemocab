// An invented small world for the tests of the learner's profile: thirty words, four
// of them easily mixed up, a handful of mistakes that this learner makes in own
// texts, and an AI that knows this world: it writes sheets, exams, sentences and
// tasks, finds the mistakes in FIX, and answers the second checks honestly.
const WORDS = {
  deprive: ["to take something important away from a person", "someone OF something", "of"],
  deprave: ["to make a person morally bad", "", ""],
  adopt: ["to take a plan and start using it", "", ""],
  adapt: ["to change so that a new situation is no problem", "TO something", "to"],
  accommodate: ["to give guests a room for the night", "", ""],
  commit: ["to do a crime or a serious mistake", "", ""],
  embarrass: ["to make somebody feel shy and stupid", "", ""],
  convict: ["to decide in court that somebody did a crime", "someone OF a crime", "of"],
  accuse: ["to say that a person did wrong", "someone OF something", "of"],
  insist: ["to say firmly that it must happen", "ON something", "on"],
  scrutiny: ["very careful looking at each detail", "", ""],
  verdict: ["what the jury decides at the end", "", ""],
  alleviate: ["to make pain less strong", "", ""],
  reluctant: ["not wanting to do it, slow to start", "", ""],
  meticulous: ["with great care for small things", "", ""],
  refuge: ["a safe place in danger", "", ""],
  dissent: ["a different opinion shown in public", "", ""],
  proclaim: ["to announce officially to everybody", "", ""],
  abolish: ["to end a law or custom for ever", "", ""],
  persist: ["to go on although it is difficult", "IN something", "in"],
  obscure: ["not known by many people", "", ""],
  plausible: ["likely enough to be true", "", ""],
  vivid: ["with bright colours or strong pictures", "", ""],
  fragile: ["easily broken when it falls", "", ""],
  abundant: ["there is more than enough", "", ""],
  hostile: ["like an enemy, very unfriendly", "", ""],
  diligent: ["working hard and well", "", ""],
  tedious: ["long, slow and boring", "", ""],
  lenient: ["not strict when punishing", "", ""],
  candid: ["honest and open in talking", "", ""],
};
const NAMES = Object.keys(WORDS);
const RIVAL = { deprive: "deprave", deprave: "deprive", adopt: "adapt", adapt: "adopt" };
const PLACES = ["in the park", "at the office", "near the river", "during lunch", "after school", "on Monday", "at the station", "in winter"];
const has = (t, w) => new RegExp(`(?<![A-Za-z])${w}`, "i").test(t);
const TRUTH = new Map(); // question text or option -> what is right
// The learner's own mistakes in texts, and what is right.
const FIX = { "maintenance of motor": ["the maintenance of the motor", "the_specific"], "in the TV": ["on TV", "prep_phrases"], informations: ["information", "uncountable"], recieve: ["receive", "spelling"], accomodation: ["accommodation", "spelling"] };

// What the coach says; a test can change it.
const coach = { message: "You often leave out a doubled letter. Say the word slowly before you type it.", notes: ["Put \"adapt\" and \"adopt\" into the same situation and let the sentence decide which one fits."] };

function brain(r) {
  const p = r.schema.properties;
  if (p.notes && p.message) return typeof coach.reply === "function" ? coach.reply(r) : { message: coach.message, notes: coach.notes };
  const it = p.items && p.items.items && p.items.items.properties;
  const slots = () => [...r.user.matchAll(/^\s*Slot (\d+): (.*)$/gm)].map((m) => ({ slot: Number(m[1]), text: m[2], word: (/"([^"]+)"/.exec(m[2]) || [])[1] }));
  if (p.entries) {
    const list = /Create a study sheet for these words: (.*)/.exec(r.user)[1].split(", ");
    return { entries: list.map((w) => entry(w)) };
  }
  if (it && it.direction)
    return {
      items: slots().map(({ slot, word, text }) => {
        const dir = /DIRECTION: (\w+)/.exec(text)[1];
        const forced = (/TAKEN FOR "([^"]+)"/.exec(text) || [])[1];
        const others = [...(forced ? [forced] : []), ...NAMES.filter((n) => n !== word && n !== forced && !(RIVAL[word] === n) && Math.abs(n.length - word.length) < 4)].slice(0, 3);
        const def = (w) => `${WORDS[w][0]} (number ${NAMES.indexOf(w) + 10})`.replace(/ \(number (\d+)\)/, ", as case $1");
        const q = dir === "def_to_word"
          ? { stem: `Which word means "${def(word)}"?`, correct: word, distractors: others.map((o) => ({ text: o, pos: "verb", kind: forced === o ? "lookalike" : "unrelated", note: def(o) })) }
          : { stem: `What does "${word}" mean?`, correct: def(word), distractors: others.map((o) => ({ text: def(o), pos: "verb", kind: "unrelated", note: `That is the meaning of "${o}".` })) };
        TRUTH.set(q.stem, q.correct);
        return { slot, word, direction: dir, ...q, correctPos: "verb", whyCorrect: "Because." };
      }),
    };
  if (it && it.format)
    return {
      items: slots().map(({ slot, word, text }) => {
        const focus = /suggested focus: (\w+)/.exec(text)[1];
        const k = `${focus} ${slot}`;
        const correct = `They ${word} it well ${k} today`;
        const stem = `Which sentence uses '${word}' correctly (${k})?`;
        TRUTH.set(stem, correct);
        return { slot, word, focus, format: "sentence", stem, correct, whyCorrect: "It goes like this.", distractors: ["once", "twice", "never"].map((x) => ({ text: `They ${word} it ${x} ${k} today`, whyWrong: "No.", errorType: focus, patternKey: `${word} + ${focus}` })) };
      }),
    };
  if (it && it.errorText)
    return { items: slots().map(({ slot, word }) => ({ slot, word, sentence: `After a very long day they ${word} from everything near the old bridge in town.`, errorText: `${word} from`, correction: `${word} of`, rule: `${word} takes of`, errorType: "preposition", patternKey: `${word} + of` })) };
  if (it && it.scenario) return { items: slots().map(({ slot }) => ({ slot, scenario: `A long journey ${["north", "south", "east"][slot % 3]}` })) };
  if (it && it.tip) return { items: [] };
  if (it && it.topic && it.right) {
    const known = (topic) => Object.entries(FIX).filter(([, [, t]]) => t === topic);
    const around = ["Last week we saw", "Nobody here understood", "My sister often talks about", "They wrote a letter about"];
    return { items: [...r.user.matchAll(/^TOPIC (\w+):/gm)].flatMap(([, topic]) => known(topic).flatMap(([wrong, [right]]) => around.map((x) => ({ topic, type: "correct", sentence: `${x} the new house ${wrong} near the bridge.`, wrong, options: [], right, rule: `Rule: ${right}.` })))) };
  }
  if (it && it.same) return { items: r.user.split(/\n\n(?=WORD \d)/).map((b) => ({ word: Number(/^WORD (\d+)/.exec(b)[1]), meaning: 1, same: [...(b.split("Sentences:")[1] || "").matchAll(/^\s+(\d+)\./gm)].map((x) => Number(x[1])), other: [] })) };
  if (it && it.sentences) {
    const list = [...r.user.matchAll(/^WORD: (.+?)(?: \(|$)/gm)].map((m) => m[1]);
    return {
      items: list.map((w) => ({
        word: w,
        sentences: PLACES.slice(0, 6).map((x) => `We often see people who [${w}] something ${x} with friends.`),
        send: [{ kind: "partners", situation: `You tell a colleague about ${w}.`, verb: "say", right: `They ${w} it at once here.`, wrong: [`They ${w} it to once here.`, `They ${w} it in once here.`], why: "At once." }],
        spot: { situation: "To a friend", message: `Hey, shall we ${w} the pizza tonight or tomorrow?`, wrongWord: w, better: "start", why: "Too stiff." },
      })),
    };
  }
  if (p.answers) {
    const a = p.answers.items.properties;
    if (a.best) return { answers: r.user.split(/\n\n(?=\[\d+\])/).map((b) => { const n = Number(/^\[(\d+)\]/.exec(b)[1]); const stem = b.split("\n")[0].replace(/^\[\d+\] /, ""); const opts = b.split("\n").slice(1).map((l) => l.trim().replace(/^[A-D]\. /, "")); return { n, best: "ABCD"[opts.indexOf(TRUTH.get(stem))] || "A", alsoCorrect: [] }; }) };
    if (a.clear) return { answers: r.user.split("\n").map((l) => { const [id, , , ...x] = l.split(" | "); const w = NAMES.find((n) => l.includes(` ${n}`)) || ""; return id[0] === "g" ? { id, answer: x.length ? gapWord(l) : w, clear: true } : id[0] === "s" ? { id, answer: "ABC"[x.findIndex((o) => / at once /.test(o))], clear: true } : { id, answer: w, clear: true }; }) };
    return { answers: r.user.split(/\n\n(?=\[\d+\] )/).map(examine) };
  }
  if (p.results) return { summary: "Fine.", results: r.user.split(/\n\n(?=\[Q\d+\])/).filter((b) => /\[Q\d+\]/.test(b)).map(mark) };
  if (p.words && p.comment) return { words: [...r.user.matchAll(/^- ([a-z]+)(?: \(\w+\))?: /gm)].map((m) => ({ word: m[1], used: true, verdict: "correct", note: "" })), comment: "Clear.", mistakes: found(r.user.split("The learner's text: ")[1]) };
  if (p.words && p.feedback) return { words: [...r.user.matchAll(/^- ([a-z]+): /gm)].map((m) => ({ word: m[1], verdict: "correct", note: "" })), feedback: ["Good."], mistakes: found(r.user.split("The learner's answer:\n")[1]) };
  if (p.focusResults) return { focusResults: [{ aspect: "meaning", ok: true, note: "" }], explanation: "", mistakes: found(r.user.split("The learner's sentence: ")[1]) };
  if (p.fixed) return { fixed: true, mistakes: found(r.user.split("The learner wrote: ")[1]) };
  if (p.synonym) return { synonym: false, note: "" };
  if (p.summary && p.choices) return { summary: "It asks for the preposition.", choices: [], yourAnswer: "Nearly.", rule: "It takes of.", examples: ["It was full of water."], commonMistakes: [], memoryTip: "" };
  if (p.summary && p.weaknesses) return { summary: "S", weaknesses: [], advice: [], words: [] };
  if (p.passage) return { title: "T", passage: `${"It was a long day in the town and many people talked about it. ".repeat(16)}${[...r.user.matchAll(/^- ([a-z]+)(?: \(\w+\))?: /gm)].map((m) => `They ${m[1]} it.`).join(" ")}`, questions: Array.from({ length: 6 }, (_, i) => ({ type: "tfng", question: `Question ${i}?`, options: [], answer: "TRUE", word: [...r.user.matchAll(/^- ([a-z]+)(?: \(\w+\))?: /gm)].map((m) => m[1])[i] || "", explanation: "E" })) };
  return {};
}
const gapWord = (l) => { const m = /meaning: (.+?) \| /.exec(l); return NAMES.find((n) => WORDS[n][0] === m[1]); };
function entry(w) {
  const [meaning, prep] = WORDS[w];
  return { word: w, partsOfSpeech: ["verb"], memoryHook: "h", mainMeanings: [{ partOfSpeech: "verb", meaning, example: `Some people ${w} it every single day.` }], otherForms: [], criticalNotes: [], collocations: [{ phrase: `${w} a lot`, meaning: "", example: `Many people ${w} a lot in the city.`, avoid: "" }], prepositions: prep ? [{ correctForm: `${w} ${prep}`, example: `They ${w} ${prep.toLowerCase()} here.`, commonMistake: "" }] : [], connections: [], register: "neutral", registerNote: "", frequencyBand: 3, academicWord: false, ieltsTopic: true, similarWords: RIVAL[w] ? [RIVAL[w]] : [] };
}
function found(text) {
  return Object.entries(FIX).filter(([w]) => has(String(text || ""), w)).map(([wrong, [right, topic]]) => ({ wrong, right, rule: `Rule: ${right}.`, topic, word: "", aspect: "none", newWord: "" }));
}
function examine(b) {
  const [, id, kind] = /^\[(\d+)\] (\w+)/.exec(b);
  const lines = b.split("\n").slice(1);
  if (kind === "PART") {
    const [x, y] = lines.map((l) => /\[(.*?)\]/.exec(l)[1]);
    const right = (a, c) => (FIX[c] && FIX[c][0] === a) || (/ of$/.test(a) && / from$/.test(c) && a.slice(0, -3) === c.slice(0, -5)) || (/ of/.test(a) && c === a.replace(" of", " from"));
    return { id, answer: right(x, y) ? "A" : right(y, x) ? "B" : "both", better: "" };
  }
  if (kind === "WORD") return { id, answer: "yes", better: "" };
  if (kind === "GAP") return { id, answer: "1", better: "" };
  return { id, answer: Object.keys(FIX).some((w) => has(lines.join(" "), w)) || / from everything/.test(lines.join(" ")) ? "no" : "yes", better: "" };
}
function mark(b) {
  const id = /\[(Q\d+)\]/.exec(b)[1];
  if (/type: writing/.test(b)) return { id, verdict: "correct", correctAnswer: "", explanation: "", errorType: "none", wordResults: /target words: (.*)/.exec(b)[1].split("\n")[0].split(", ").map((word) => ({ word, verdict: "correct", errorType: "none" })), mistakes: found(b.split("Student's text: ")[1]) };
  const wrote = b.split("Student's rewritten sentence: ")[1] || "";
  const still = / from everything/.test(wrote);
  return { id, verdict: still ? "incorrect" : "correct", correctAnswer: "", explanation: "", errorType: "preposition", wordResults: [], mistakes: found(wrote) };
}
module.exports = { WORDS, NAMES, RIVAL, FIX, brain, entry, coach };
