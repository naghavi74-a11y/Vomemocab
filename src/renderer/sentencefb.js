// v22: feedback on a sentence the learner wrote with a word (Today and the
// study sheets). The mark comes only from the question's focus; the other
// mistakes are shown too, but clearly as "not counted for this word".
window.SentenceFeedback = (() => {
  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  // v25: the learner's own answer above the corrected one, word by word:
  // what was removed or changed is struck through in red in "yours", and what
  // was added or changed is green in "corrected".
  const TOKENS = /\s+|[\p{L}\p{N}’'_-]+|[^\s\p{L}\p{N}]/gu;
  const norm = (t) => t.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  function diff(a, b) {
    const A = a.match(TOKENS) || [];
    const B = b.match(TOKENS) || [];
    const wa = A.map((t, i) => [t, i]).filter(([t]) => !/^\s+$/.test(t));
    const wb = B.map((t, i) => [t, i]).filter(([t]) => !/^\s+$/.test(t));
    const n = wa.length;
    const m = wb.length;
    const keepA = new Set();
    const keepB = new Set();
    if (n * m <= 2500000) {
      const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--)
          L[i][j] = norm(wa[i][0]) === norm(wb[j][0]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (norm(wa[i][0]) === norm(wb[j][0])) {
          keepA.add(wa[i][1]);
          keepB.add(wb[j][1]);
          i++;
          j++;
        } else if (L[i + 1][j] >= L[i][j + 1]) i++;
        else j++;
      }
    } else {
      wa.forEach(([, i]) => keepA.add(i));
      wb.forEach(([, i]) => keepB.add(i));
    }
    return { A, B, keepA, keepB };
  }
  // Changed words next to each other (with the spaces between them) form one mark.
  function paint(tokens, keep, tag) {
    let out = "";
    let run = "";
    let pendingSpace = "";
    const flush = () => {
      if (run) out += `<${tag}>${run}</${tag}>`;
      run = "";
    };
    tokens.forEach((t, i) => {
      const text = esc(t).replace(/\n/g, "<br>");
      if (/^\s+$/.test(t)) {
        if (run) pendingSpace += text;
        else out += text;
        return;
      }
      if (keep.has(i)) {
        flush();
        out += pendingSpace + text;
        pendingSpace = "";
      } else {
        run += pendingSpace + text;
        pendingSpace = "";
      }
    });
    flush();
    return out + pendingSpace;
  }
  /**
   * @param {string} original what the learner wrote
   * @param {string} corrected the same text with the mistakes fixed ("" = nothing to fix)
   */
  function compare(original, corrected, labels = {}) {
    const yoursL = labels.yours || "Your answer";
    const fixedL = labels.fixed || "Corrected";
    const a = String(original || "").trim();
    const b = String(corrected || "").trim();
    if (!a) return "";
    if (!b || norm(a) === norm(b)) {
      return `<div class="cmp">
        <div class="cmp-row ${labels.noFix === false ? "" : "cmp-same"}"><div class="cmp-lab">${esc(yoursL)}</div><div class="cmp-text">${esc(a).replace(/\n/g, "<br>")}</div></div>
        ${labels.noFix === false ? "" : `<div class="cmp-ok">✓ ${esc(labels.okText || "Nothing to correct")}</div>`}
      </div>`;
    }
    const d = diff(a, b);
    return `<div class="cmp">
      <div class="cmp-row cmp-yours"><div class="cmp-lab">${esc(yoursL)}</div><div class="cmp-text">${paint(d.A, d.keepA, "del")}</div></div>
      <div class="cmp-row cmp-fixed"><div class="cmp-lab">${esc(fixedL)}</div><div class="cmp-text">${paint(d.B, d.keepB, "ins")}</div></div>
    </div>`;
  }

  /** Mistakes that are not about the word: what, which kind, the rule, and how often it happened lately. */
  function issues(list, heading, note, saved) {
    if (!list || !list.length) return "";
    return `<div class="sfb-block sfb-other">
          <div class="sfb-h">${heading} <span>· ${note}</span></div>
          <ul>${list
            .map(
              (x) => `<li><span class="sfb-fix"><s>${esc(x.wrong)}</s> → <b>${esc(x.right)}</b></span> <span class="sfb-cat">${esc(x.categoryLabel || "")}</span>${x.times > 1 ? ` <span class="sfb-times">${x.times} times in 30 days</span>` : ""}${x.rule ? `<div class="sfb-rule">${esc(x.rule)}</div>` : ""}</li>`
            )
            .join("")}</ul>
          <p class="sfb-saved">${saved}</p>
        </div>`;
  }

  /** @param {{focus?:any[], explanation?:string, wordIssues?:any[], otherIssues?:any[], corrected?:string}} r */
  function html(r, word, { explanation } = {}) {
    if (!r) return "";
    const focus = r.focus || [];
    const expl = explanation != null ? explanation : r.explanation;
    const checks = focus.length
      ? `<ul class="sfb-checks">${focus
          .map(
            (f) => `<li class="${f.ok ? "ok" : "bad"}"><span class="sfb-mark" aria-label="${f.ok ? "right" : "wrong"}">${f.ok ? "✓" : "✗"}</span><span><b>${esc(cap(f.label))}</b>${f.note ? ` — ${esc(f.note)}` : ""}</span></li>`
          )
          .join("")}</ul>`
      : "";
    const more = (r.wordIssues || []).length
      ? `<div class="sfb-block sfb-more">
          <div class="sfb-h">Also about “${esc(word)}” <span>· checked in a later question</span></div>
          <ul>${r.wordIssues.map((x) => `<li><b>${esc(cap(x.aspectLabel || x.aspect))}:</b> ${esc(x.note)}</li>`).join("")}</ul>
        </div>`
      : "";
    const other = issues(r.otherIssues, "Other things to fix in your sentence", "not counted for this word", "Saved to New mistakes, so you can practise them later.");
    return `
      <div class="sfb">
        ${r.original ? compare(r.original, r.corrected, { yours: "Your sentence" }) : ""}
        <div class="sfb-block sfb-focus">
          <div class="sfb-h">Your use of “${esc(word)}”</div>
          ${checks}
          ${expl ? `<p class="fb-expl">${esc(expl).replace(/\n/g, "<br>")}</p>` : ""}
        </div>
        ${more}
        ${other}
        ${r.later ? `<p class="sfb-saved">The corrections of your sentence are being checked. You'll find them in New mistakes.</p>` : ""}
        ${r.corrected && !r.original ? `<p class="sfb-corrected"><b>Corrected:</b> ${esc(r.corrected)}</p>` : ""}
      </div>`;
  }
  /** How many words differ between two texts (0 = the same). */
  function changes(a, b) {
    const d = diff(String(a || ""), String(b || ""));
    const count = (toks, keep) => toks.filter((t, i) => !/^\s+$/.test(t) && !keep.has(i)).length;
    return Math.max(count(d.A, d.keepA), count(d.B, d.keepB));
  }

  return { html, compare, changes, issues };
})();
