// Turns the app's stored history into a compact text profile that is attached
// to every AI request.
//
// This is the mechanism that makes the app model-independent: no AI provider
// remembers anything between calls, so the app re-sends the complete relevant
// history every time. Swap GPT for Gemini for Claude mid-course and the new
// model still knows exactly which words are weak and which mistakes recur.

const db = require("./db");
const memory = require("./memory");

// "meaning 62 (due), use 30, recall not tested yet"
function skillText(rows) {
  const parts = memory
    .describeSkills(rows || [])
    .filter((s) => s.measured || s.skill === "recall")
    .map((s) => (s.measured ? `${s.skill} ${s.strength}${s.isDue ? " (due)" : ""}` : `${s.skill} not tested yet`));
  return parts.join(", ");
}

function statLine(w, skillRows) {
  const errs = [];
  if (w.err_meaning) errs.push(`meaning x${w.err_meaning}`);
  if (w.err_form) errs.push(`form x${w.err_form}`);
  if (w.err_collocation) errs.push(`collocation x${w.err_collocation}`);
  if (w.err_preposition) errs.push(`preposition x${w.err_preposition}`);
  const accuracy =
    w.times_tested > 0 ? `${w.times_correct}/${w.times_tested} correct` : "never tested";
  return (
    `- "${w.word}"${w.note ? ` (meaning studied: ${w.note})` : ""}${w.context ? ` (met in: "${truncate(w.context, 140)}")` : ""}: state=${w.state}, memory=${w.mastery_score}/100` +
    (skillRows ? ` [skills: ${skillText(skillRows)}]` : "") +
    `, ${accuracy}` +
    (errs.length ? `, past errors: ${errs.join(", ")}` : "") +
    (w.last_reviewed ? `, last reviewed ${w.last_reviewed.slice(0, 10)}` : "")
  );
}

function truncate(str, n) {
  if (!str) return "";
  const s = String(str).replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/**
 * Build the learner profile for a set of words.
 * @param {Array} words word rows the current request is about
 * @param {object} opts { includeGlobal: boolean, eventLimit: number }
 */
function build(words, opts = {}) {
  const { includeGlobal = true, eventLimit = 30 } = opts;
  const parts = [];

  parts.push(
    "=== LEARNER PROFILE (from the app's own database — you have no memory of " +
      "this student, so use this as the complete record) ==="
  );

  if (includeGlobal) {
    try {
      const s = db.getOverallStats();
      const weakest = Object.entries(s.errors)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k} (${n})`);
      parts.push(
        `Overall: ${s.totalWords} words tracked, ${s.testedWords} tested, ` +
          `average mastery ${s.avgMastery}/100, ${s.gradedExams} exams completed.` +
          (weakest.length ? ` Recurring weak areas overall: ${weakest.join(", ")}.` : "")
      );
    } catch (e) {
      /* stats are advisory only — never block a request on them */
    }
  }

  if (words && words.length) {
    parts.push("\nWords in scope for this request:");
    let skills = {};
    try {
      skills = memory.skillsByWord();
    } catch (e) {
      skills = {};
    }
    parts.push(words.map((w) => statLine(w, skills[w.id] || [])).join("\n"));

    try {
      const events = db.getEventsForWords(words.map((w) => w.id), eventLimit);
      const mistakes = events.filter((e) => !e.correct);
      if (mistakes.length) {
        parts.push("\nRecent actual mistakes by this student (most recent first):");
        parts.push(
          mistakes
            .map(
              (e) =>
                `- "${e.word}" [${e.error_type || "unknown"}] Q: ${truncate(e.prompt, 110)} ` +
                `| answered: "${truncate(e.user_answer, 60)}" | correct: "${truncate(e.correct_answer, 60)}"`
            )
            .join("\n")
        );
      }
      const recentCorrect = events.filter((e) => e.correct).slice(0, 8);
      if (recentCorrect.length) {
        parts.push(
          "\nRecently answered correctly (don't re-test these the same way): " +
            recentCorrect.map((e) => `"${e.word}" (${e.question_type})`).join(", ")
        );
      }
    } catch (e) {
      /* history is advisory only */
    }
  }

  // Recurring mistake patterns — the most useful thing any model can know
  // about this student. Active ones (wrong more often than right) first.
  try {
    const patterns = db.getPatterns(opts.patternLimit || 30);
    if (patterns.length) {
      parts.push(
        "\nKnown mistake PATTERNS of this student (reuse these exact keys; re-test active ones):"
      );
      parts.push(
        patterns
          .map((p) => {
            const status = p.wrong_count > p.right_count ? "ACTIVE" : "improving";
            const ex =
              p.example_wrong || p.example_right
                ? ` | e.g. wrong: "${truncate(p.example_wrong, 50)}" → right: "${truncate(p.example_right, 50)}"`
                : "";
            return (
              `- [${p.pattern_key}] ${truncate(p.rule, 120)} (wrong ×${p.wrong_count}, right ×${p.right_count}, ${status})` +
              ex
            );
          })
          .join("\n")
      );
    }
  } catch (e) {
    /* advisory only */
  }

  parts.push("=== END LEARNER PROFILE ===");

  // Standing notes: what the app's owner wants for every learner, and what this
  // learner wrote (see prompts.js).
  const prompts = require("./prompts");
  const general = prompts.getOwnersNotes();
  if (general) parts.push("\n=== STANDING INSTRUCTIONS (always follow these) ===\n" + general + "\n=== END STANDING INSTRUCTIONS ===");
  const notes = prompts.getStandingNotes();
  if (notes) {
    parts.push(
      "\n=== STANDING NOTES FROM THE STUDENT (always honour these) ===\n" +
        notes.trim() +
        "\n=== END STANDING NOTES ==="
    );
  }

  return parts.join("\n");
}

// A preview for the "AI setup" tab: the exact history text the AI would receive
// for a given scope. scope: "all" (every word) or a session id.
function preview(scope) {
  let words;
  if (scope === "all" || scope == null) {
    words = db.getAllWords();
  } else {
    words = db.getWordsBySession(Number(scope));
  }
  return build(words, { includeGlobal: true });
}

module.exports = { build, preview };
