// v48: the needs of the learner's profile (main/learner.js) in words, the same on
// Progress, on Today and in a training round.
window.Needs = (() => {
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // The parts of knowing a word: [name, the skill colour it belongs to]
  const AREA = {
    meaning: ["Meaning", "meaning"],
    recall: ["Recall", "recall"],
    listening: ["Listening", "listening"],
    spelling: ["Spelling", "spelling"],
    preposition: ["Prepositions", "use"],
    collocation: ["Word partners", "use"],
    form: ["Word forms", "use"],
    register: ["Formal or informal", "use"],
    use: ["Own sentences", "use"],
  };
  const times = (n) => (n === 1 ? "Once" : `${n} times`);

  function title(f) {
    if (f.kind === "area") return (AREA[f.key] || [""])[0];
    if (f.kind === "spelling") return f.title ? `Spelling: ${f.title}` : "Spelling";
    return { grammar: f.title, mixed: "Words you mix up", sure: "Sure, but wrong", hard: "Words that keep slipping" }[f.kind] || "";
  }

  /** What the app has seen, in one line. */
  function line(f) {
    if (f.kind === "area") return `${f.wrong} of ${f.n} answers went wrong lately.${f.trend === "up" ? " It's getting better." : f.trend === "down" ? " It's getting worse." : ""}`;
    if (f.kind === "grammar") return f.month ? `${times(f.month)} in your own sentences in the last 30 days${f.before ? `, ${f.before} in the 30 days before` : ""}.` : `${times(f.n)} in your own sentences.`;
    if (f.kind === "spelling") return `${times(f.n)} lately.`;
    if (f.kind === "mixed") return "You took one for the other more than once.";
    if (f.kind === "sure") return `${f.wrong} of ${f.n} answers you were sure about were wrong.`;
    if (f.kind === "hard") return "Forgotten 3 times or more.";
    return "";
  }

  const pair = ([wrong, right]) => `<span class="sfb-fix"><s>${esc(wrong)}</s> → <b>${esc(right)}</b></span>`;
  const chips = (list) => `<span class="fo-chips" data-i18n-skip>${list.map((x) => `<span>${esc(x)}</span>`).join("")}</span>`;
  /** The learner's own examples. */
  function examples(f, most = 2) {
    if (f.kind === "mixed") return chips(f.pairs.slice(0, 4).map((p) => `${p.a} / ${p.b}`));
    if (f.kind === "hard") return chips(f.words);
    return (f.examples || []).slice(0, most).map(pair).join(" ");
  }

  /** Starts the training of one need. Returns a message when that isn't possible now. */
  async function train(f, app) {
    if (f.train === "fix") {
      window.__openFix = { topicIds: [f.id] };
      app.navigate("exams");
    } else if (f.train === "exam") {
      window.__openExam = { source: "mistakes", size: "quick", excludeIds: [] };
      app.navigate("exams");
    } else {
      const r = await window.api.trainNeed({ kind: f.kind, key: f.key });
      if (r.error) return r.error;
      app.navigate("today");
    }
    return "";
  }

  return { AREA, title, line, examples, pair, chips, train };
})();
