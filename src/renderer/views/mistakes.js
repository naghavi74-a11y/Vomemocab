// Wrapped in its own scope: plain scripts share one global namespace, and a
// top-level render() here once replaced the Settings page's render().
(function () {
window.Views = window.Views || {};

// v22 — "New mistakes": mistakes found in the learner's own sentences that are
// NOT about the word being tested (grammar, structure, other word choices,
// spelling…). Grouped into topics; each topic has an active study sheet and is
// practised in the Exam center's "Fix my mistakes" exam.

window.Views.mistakes = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view nm-view";
    root.appendChild(container);
    const view = { container, ctx, open: new Set(), sheets: {}, showAll: false, alive: true };

    const reload = async () => {
      const ov = await window.api.mistakesOverview();
      if (!view.alive) return;
      view.ov = ov;
      render(view);
    };
    view.reload = reload;
    container.innerHTML = `<div class="empty-state"><span class="spinner"></span> Loading…</div>`;
    await reload();
    bind(view);
    // Not while a removed example can still be brought back.
    const off = window.api.onMistakesChanged && window.api.onMistakesChanged(() => view.alive && !(view.pending && view.pending.size) && reload());
    return () => {
      view.alive = false;
      if (off) off();
      if (window.Motion) window.Motion.flushToast(); // leaving the page makes a pending remove final
    };
  },
};

const NM_STATUS = (t, ctx) =>
  t.status === "fixed"
    ? `<span class="nm-state fixed">Fixed</span>`
    : t.isDue
    ? `<span class="nm-state due">Due</span>`
    : `<span class="nm-state next">Next ${ctx.esc(nmShortDate(t.due))}</span>`;

function nmShortDate(d) {
  if (!d) return "";
  const x = new Date(d.length === 10 ? `${d}T12:00:00` : d);
  return x.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function nmAgo(iso) {
  if (!iso) return "";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

function nmPips(t) {
  return `<span class="nm-pips" title="Good practice days: ${t.fixDays} of ${t.fixNeeded}">${Array.from({ length: t.fixNeeded }, (_, i) => `<i class="${i < t.fixDays ? "on" : ""}"></i>`).join("")}</span>`;
}

function nmTrend(now, before, lowerIsBetter = true) {
  if (now == null || before == null) return "";
  if (now === before) return `<span class="nm-trend same">same as before</span>`;
  const better = lowerIsBetter ? now < before : now > before;
  return `<span class="nm-trend ${better ? "good" : "bad"}">${now < before ? "▼" : "▲"} from ${before}</span>`;
}

function topicHtml(t, view) {
  const { ctx } = view;
  const open = view.open.has(t.id);
  const sheet = view.sheets[t.id];
  const examples = t.examples
    .map(
      (e) => `
      <li class="nm-ex">
        <div class="nm-ex-fix"><s>${ctx.esc(e.wrong)}</s> → <b>${ctx.esc(e.right)}</b></div>
        ${e.rule ? `<div class="nm-ex-rule">${ctx.esc(e.rule)}</div>` : ""}
        ${e.sentence ? `<div class="nm-ex-sent">“${ctx.esc(e.sentence)}”</div>` : ""}
        <div class="nm-ex-meta">${ctx.esc(nmSource(e.source))} · ${ctx.esc(nmAgo(e.at))}
          <button class="link-btn nm-dismiss" data-dismiss="${e.id}" title="Remove it if the AI was wrong">This isn't a mistake</button></div>
      </li>`
    )
    .join("");
  return `
    <article class="nm-topic ${open ? "open" : ""} ${t.status}" data-topic="${t.id}">
      <button class="nm-topic-head" data-toggle="${t.id}" aria-expanded="${open}">
        <span class="nm-topic-main">
          <span class="nm-topic-title">${ctx.esc(t.title)}</span>
          <span class="nm-topic-meta"><span class="nm-cat">${ctx.esc(t.categoryLabel)}</span> ${t.count}× · last ${ctx.esc(nmAgo(t.lastSeen))}${t.reopened ? " · came back" : ""}</span>
        </span>
        <span class="nm-topic-side">${nmPips(t)} ${NM_STATUS(t, ctx)}</span>
      </button>
      ${
        open
          ? `<div class="nm-topic-body">
              ${t.rule ? `<p class="nm-rule">${ctx.esc(t.rule)}</p>` : ""}
              <div class="nm-sub">Your sentences</div>
              <ul class="nm-exs">${examples}</ul>
              <div class="btn-row">
                <button class="secondary small" data-sheet="${t.id}">${sheet ? "Hide study sheet" : t.hasSheet ? "Open study sheet" : "Make study sheet"}</button>
                ${t.status === "open" ? `<button class="primary small" data-practise="${t.id}">Practise this</button>` : ""}
              </div>
              <div class="nm-sheet-slot">${sheet ? sheetHtml(sheet, t, view) : ""}</div>
            </div>`
          : ""
      }
    </article>`;
}

function nmSource(s) {
  return (
    { today: "Today's practice", sheet: "Study sheet", exam: "Exam", fix: "Fix my mistakes", "weekly-writing": "Weekly writing", "weekly-speaking": "Weekly speaking" }[s] || "Practice"
  );
}

function sheetHtml(sheet, t, view) {
  const { ctx } = view;
  if (sheet.loading) return `<div class="nm-sheet">${window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", 44) : ""} Writing the study sheet…</div>`;
  if (sheet.error) return `<div class="banner error">${ctx.esc(sheet.error)}</div>`;
  return `
    <div class="nm-sheet">
      <div class="nm-sheet-head"><span class="nm-sub">Study sheet</span><span class="text-muted">${ctx.esc(sheet.model || "")}${sheet.at ? ` · ${ctx.esc(nmShortDate(sheet.at))}` : ""}</span>
        <button class="link-btn" data-remake="${t.id}">Write it again</button></div>
      <div class="nm-sheet-sec"><div class="nm-sheet-label">The rule</div><p>${ctx.esc(sheet.rule)}</p></div>
      ${
        sheet.yourSentences && sheet.yourSentences.length
          ? `<div class="nm-sheet-sec"><div class="nm-sheet-label">Your sentences, fixed</div><ul class="nm-fixlist">${sheet.yourSentences
              .map((x) => `<li><div class="nm-wrong">${ctx.esc(x.wrong)}</div><div class="nm-right">${ctx.esc(x.right)}</div>${x.why ? `<div class="nm-why">${ctx.esc(x.why)}</div>` : ""}</li>`)
              .join("")}</ul></div>`
          : ""
      }
      ${
        sheet.examples && sheet.examples.length
          ? `<div class="nm-sheet-sec"><div class="nm-sheet-label">Correct examples</div><ul class="nm-plain">${sheet.examples.map((x) => `<li>${ctx.esc(x)}</li>`).join("")}</ul></div>`
          : ""
      }
      ${sheet.trap ? `<div class="nm-sheet-sec nm-trap"><div class="nm-sheet-label">The usual trap</div><p>${ctx.esc(sheet.trap)}</p></div>` : ""}
      ${
        sheet.selfTest && sheet.selfTest.length
          ? `<div class="nm-sheet-sec"><div class="nm-sheet-label">Test yourself: find the mistake</div><ol class="nm-test">${sheet.selfTest
              .map(
                (x) => `<li><div>${ctx.esc(x.question)}</div><button class="link-btn" data-reveal>Show answer</button><div class="nm-answer" hidden>${ctx.esc(x.answer)}</div></li>`
              )
              .join("")}</ol></div>`
          : ""
      }
    </div>`;
}

// v39: older corrections are checked again; what changed is listed once.
function recheckHtml(ov, ctx) {
  const c = ov.recheck || {};
  if (c.left) return `<div class="banner info nm-check"><span>Your older corrections are being checked again. ${c.left === 1 ? "1 sentence is" : `${c.left} sentences are`} left.</span></div>`;
  if (ov.waiting) return `<div class="banner info nm-check"><span>New corrections are being checked. They appear here soon.</span></div>`;
  const r = c.report;
  if (!r) return "";
  return `<section class="card nm-report">
      <div class="card-title-row"><h2>Your older corrections were checked again</h2><button class="secondary small" id="nm-close">Close</button></div>
      <p class="nm-report-n"><span><b>${r.kept}</b> checked and right</span><span><b>${r.gone.length}</b> wrong and gone</span>${r.added ? `<span><b>${r.added}</b> newly found</span>` : ""}</p>
      ${r.gone.length ? `<div class="nm-sub">Corrections that are gone</div><ul class="nm-exs">${r.gone.map((x) => `<li class="nm-ex"><div class="nm-ex-fix"><b>${ctx.esc(x.wrong)}</b> → <s>${ctx.esc(x.right)}</s></div><div class="nm-ex-sent">“${ctx.esc(x.sentence)}”</div></li>`).join("")}</ul>` : ""}
      ${r.words.length ? `<div class="nm-sub">Words you had used correctly</div><p class="nm-report-words" data-i18n-skip>${r.words.map((w) => `<span class="nm-cat">${ctx.esc(w)}</span>`).join(" ")}</p><p class="text-muted">Marked as wrong before, now corrected.</p>` : ""}
    </section>`;
}

function render(view) {
  const { container, ctx, ov } = view;
  const T = ov.totals;
  if (!T.mistakes) {
    container.innerHTML = `
      <header class="nm-head"><div><h1>New mistakes</h1><p class="ex-sub">Mistakes in your own sentences that are not about the word being tested.</p></div></header>
      ${recheckHtml(ov, ctx)}
      <div class="card nm-empty">
        <h2>Nothing here yet</h2>
        <p>When the AI marks something you write — a sentence in Today, your own sentence on a study sheet, the free writing in an exam, or a weekly writing task — it checks the word being tested for the mark. Every other mistake it finds (grammar, sentence structure, another word chosen badly, spelling) is saved here, grouped into topics you can study and practise.</p>
      </div>`;
    return;
  }
  const open = ov.topics.filter((t) => t.status === "open");
  const fixed = ov.topics.filter((t) => t.status === "fixed");
  const weakest = open.slice(0, 5);
  const rest = open.slice(5);
  const maxWeek = Math.max(1, ...ov.weeks.map((w) => w.mistakes));
  const a = ov.analysis;
  const dueCount = open.filter((t) => t.isDue).length;

  container.innerHTML = `
    <header class="nm-head">
      <div>
        <h1>New mistakes</h1>
        <p class="ex-sub">Mistakes in your own sentences that are not about the word being tested. They never change a word's mark.</p>
      </div>
      <div class="btn-row">
        ${open.length ? `<button class="primary" id="nm-practise">Practise ${dueCount ? "due" : "weakest"} topics</button>` : ""}
      </div>
    </header>

    ${recheckHtml(ov, ctx)}
    <section class="nm-stats" aria-label="Statistics">
      <div class="nm-stat"><strong>${T.mistakes}</strong><span>mistakes saved</span><em>${T.thisWeek} this week · ${T.lastWeek} last week</em></div>
      <div class="nm-stat"><strong>${T.per100 == null ? "—" : T.per100}</strong><span>errors per 100 words</span><em>${T.per100 == null ? "last 30 days" : nmTrend(T.per100, T.per100Before) || "last 30 days"}</em></div>
      <div class="nm-stat"><strong>${T.texts30 ? Math.round((T.textsWithErrors30 / T.texts30) * 100) : 0}%</strong><span>of your texts had a mistake</span><em>${T.textsWithErrors30} of ${T.texts30}, last 30 days</em></div>
      <div class="nm-stat"><strong>${T.openTopics}<small> / ${T.fixedTopics}</small></strong><span>topics open / fixed</span><em>${dueCount} due for practice</em></div>
    </section>

    <div class="nm-grid">
      <div class="nm-main">
        <section class="card">
          <div class="card-title-row"><h2>Your weakest topics</h2><span class="text-muted">ranked by how often and how recently</span></div>
          ${weakest.length ? `<div class="nm-topics">${weakest.map((t) => topicHtml(t, view)).join("")}</div>` : `<p class="text-muted">No open topics — every topic is fixed.</p>`}
          ${
            rest.length || fixed.length
              ? `<button class="link-btn nm-more" id="nm-all">${view.showAll ? "Hide the other topics" : `Show ${[rest.length ? `${rest.length} more open` : "", fixed.length ? `${fixed.length} fixed` : ""].filter(Boolean).join(" and ")} topic${rest.length + fixed.length === 1 ? "" : "s"}`}</button>
                 ${
                   view.showAll
                     ? `${rest.length ? `<div class="nm-sub nm-gap">Other open topics</div><div class="nm-topics">${rest.map((t) => topicHtml(t, view)).join("")}</div>` : ""}
                        ${fixed.length ? `<div class="nm-sub nm-gap">Fixed</div><div class="nm-topics">${fixed.map((t) => topicHtml(t, view)).join("")}</div>` : ""}`
                     : ""
                 }`
              : ""
          }
        </section>

        <section class="card">
          <div class="card-title-row"><h2>Common mistakes by type</h2><span class="text-muted">last 30 days, compared with the 30 days before</span></div>
          <ul class="nm-cats">
            ${ov.categories
              .sort((x, y) => y.recent - x.recent || y.total - x.total)
              .map(
                (c) => `<li><span class="nm-cat-name">${ctx.esc(c.label)}</span>
                  <span class="nm-cat-bar"><i style="width:${Math.round((c.recent / Math.max(1, ...ov.categories.map((x) => x.recent))) * 100)}%"></i></span>
                  <span class="nm-cat-n">${c.recent}</span>
                  <span class="nm-trend ${c.trend === "up" ? "bad" : c.trend === "down" ? "good" : "same"}">${c.trend === "up" ? "▲" : c.trend === "down" ? "▼" : "="} ${c.before}</span></li>`
              )
              .join("")}
          </ul>
        </section>
      </div>

      <aside class="nm-side">
        <section class="card nm-analysis">
          <div class="card-title-row"><h2>Analysis</h2>${ov.aiOn ? `<button class="secondary small" id="nm-analyse">Analyse now</button>` : ""}</div>
          <div id="nm-analysis-body">
          ${
            a
              ? `<p class="nm-summary">${ctx.esc(a.summary)}</p>
                 ${a.weaknesses && a.weaknesses.length ? `<div class="nm-sub">Work on</div><ul class="nm-plain">${a.weaknesses.map((w) => `<li><b>${ctx.esc(w.title)}</b> — ${ctx.esc(w.why)}</li>`).join("")}</ul>` : ""}
                 ${a.advice && a.advice.length ? `<div class="nm-sub">What to do</div><ul class="nm-plain">${a.advice.map((x) => `<li>${ctx.esc(x)}</li>`).join("")}</ul>` : ""}
                 <p class="nm-small">${ctx.esc(nmShortDate(a.at))}${a.model ? ` · ${ctx.esc(a.model)}` : ""} · ${ov.newSinceAnalysis} new mistake${ov.newSinceAnalysis === 1 ? "" : "s"} since. It updates by itself after every 10.</p>`
              : `<p class="text-muted">${ov.aiOn ? "Press “Analyse now” for a written analysis of your patterns. It also runs by itself after every 10 new mistakes." : "Connect an AI in Settings to get a written analysis."}</p>`
          }
          </div>
        </section>

        <section class="card">
          <h2>Mistakes per week</h2>
          <div class="nm-weeks" role="img" aria-label="Mistakes in each of the last 8 weeks">
            ${ov.weeks
              .map(
                (w) => `<div class="nm-week" title="Week of ${ctx.esc(nmShortDate(w.start))}: ${w.mistakes} mistakes${w.per100 != null ? `, ${w.per100} per 100 words` : ""}">
                  <span class="nm-week-n">${w.mistakes || ""}</span>
                  <span class="nm-week-bar"><i style="height:${Math.round((w.mistakes / maxWeek) * 100)}%"></i></span>
                  <span class="nm-week-d">${ctx.esc(nmShortDate(w.start))}</span></div>`
              )
              .join("")}
          </div>
        </section>

        <section class="card">
          <h2>Words to practise</h2>
          ${
            ov.words.suggest.length
              ? `<p class="text-muted nm-small">Words you needed in your own sentences.</p><ul class="nm-words">${ov.words.suggest
                  .map(
                    (w) => `<li><div><b class="nm-word">${ctx.esc(w.word)}</b><div class="nm-why">${ctx.esc(w.why)}</div></div>
                      ${w.inInbox ? `<span class="nm-state next">In Inbox</span>` : `<button class="secondary small" data-addword="${ctx.esc(w.word)}">Add to Inbox</button>`}</li>`
                  )
                  .join("")}</ul>`
              : `<p class="text-muted">No new words suggested yet.</p>`
          }
          ${
            ov.words.watch.length
              ? `<div class="nm-sub nm-gap">Your words to watch</div><p class="text-muted nm-small">Something else about these words went wrong; their next sentence question checks it.</p>
                 <ul class="nm-words">${ov.words.watch
                   .slice(0, 8)
                   .map((w) => `<li><div><b class="nm-word">${ctx.esc(w.word || "")}</b> <span class="nm-cat">${ctx.esc(w.aspectLabel)}</span><div class="nm-why">${ctx.esc(w.note)}</div></div></li>`)
                   .join("")}</ul>`
              : ""
          }
        </section>
      </aside>
    </div>`;
  hidePending(view);
}

// v24: a removed example stays hidden while its Undo is still offered.
function hidePending(view) {
  if (!view.pending) return;
  view.pending.forEach((_, id) => {
    const b = view.container.querySelector(`[data-dismiss="${id}"]`);
    if (b && b.closest("li")) b.closest("li").hidden = true;
  });
}

function bind(view) {
  const { container, ctx } = view;
  container.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.toggle) {
      const id = Number(b.dataset.toggle);
      const opening = !view.open.has(id);
      // v24: the topic opens and closes from where it is.
      if (!opening && window.Motion) {
        const bodyEl = container.querySelector(`[data-topic="${id}"] .nm-topic-body`);
        await window.Motion.collapse(bodyEl);
      }
      opening ? view.open.add(id) : view.open.delete(id);
      render(view);
      const el = container.querySelector(`[data-topic="${id}"]`);
      if (opening && el && window.Motion) window.Motion.expand(el.querySelector(".nm-topic-body"));
      if (el) el.scrollIntoView({ block: "nearest" });
      return;
    }
    if (b.id === "nm-close") {
      await window.api.mistakesCloseReport();
      const box = b.closest(".nm-report");
      if (window.Motion) await window.Motion.collapse(box);
      if (view.alive) await view.reload();
      return;
    }
    if (b.id === "nm-all") {
      view.showAll = !view.showAll;
      render(view);
      return;
    }
    if (b.dataset.dismiss) {
      // v24: the example folds away and an Undo shows for a few seconds; it
      // is only removed for good when that time runs out or you leave the page.
      const id = Number(b.dataset.dismiss);
      const li = b.closest("li");
      view.pending = view.pending || new Map();
      view.pending.set(id, true);
      if (window.Sfx) window.Sfx.play("delete");
      if (window.Motion) await window.Motion.collapse(li, true);
      li.hidden = true;
      if (li._anim) li._anim.cancel();
      const commit = async () => {
        if (!view.pending.has(id)) return;
        view.pending.delete(id);
        await window.api.mistakesDismiss(id);
        if (view.alive && !view.pending.size) await view.reload();
      };
      if (!window.Motion) return commit();
      window.Motion.toast("Removed from this topic.", {
        onExpire: commit,
        onAction: () => {
          view.pending.delete(id);
          const again = container.querySelector(`[data-dismiss="${id}"]`);
          const row = again && again.closest("li");
          if (row) {
            row.hidden = false;
            window.Motion.expand(row);
          }
        },
      });
      return;
    }
    if (b.dataset.sheet || b.dataset.remake) {
      const id = Number(b.dataset.sheet || b.dataset.remake);
      const t = view.ov.topics.find((x) => x.id === id);
      const slotOf = () => container.querySelector(`[data-topic="${id}"] .nm-sheet-slot`);
      if (b.dataset.sheet && view.sheets[id] && !view.sheets[id].loading) {
        if (window.Motion) await window.Motion.collapse(slotOf());
        delete view.sheets[id];
        render(view);
        return;
      }
      if (b.dataset.sheet && t && t.hasSheet) {
        const r = await window.api.mistakesGetSheet(id);
        view.sheets[id] = r.sheet || { error: "The sheet could not be opened." };
        render(view);
        if (window.Motion) window.Motion.expand(slotOf());
        return;
      }
      view.sheets[id] = { loading: true };
      render(view);
      const r = await window.api.mistakesMakeSheet(id);
      if (!view.alive) return;
      view.sheets[id] = r.busy ? { error: "Another process is still running. Try again when it has finished." } : r.error ? { error: r.error } : r.sheet;
      if (r.sheet) {
        const ov = await window.api.mistakesOverview();
        view.ov = ov;
      }
      render(view);
      return;
    }
    if (b.hasAttribute("data-reveal")) {
      const ans = b.nextElementSibling;
      ans.hidden = !ans.hidden;
      b.textContent = ans.hidden ? "Show answer" : "Hide answer";
      return;
    }
    if (b.dataset.practise || b.id === "nm-practise") {
      window.__openFix = { topicIds: b.dataset.practise ? [Number(b.dataset.practise)] : null };
      ctx.app.navigate("exams");
      return;
    }
    if (b.dataset.addword) {
      b.disabled = true;
      const r = await window.api.mistakesAddWord(b.dataset.addword);
      const html = `<span class="nm-state next">${r.result === "added" || r.result === "duplicate" ? "In Inbox ✓" : "Could not add"}</span>`;
      if (window.Motion) window.Motion.swap(b, html);
      else b.outerHTML = html;
      return;
    }
    if (b.id === "nm-analyse") {
      b.disabled = true;
      const slot = container.querySelector("#nm-analysis-body");
      slot.innerHTML = `<div class="ai-wait">${window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", 56) : ""}<p>Analysing your mistakes…</p></div>`;
      const r = await window.api.mistakesAnalyse();
      if (!view.alive) return;
      if (r.error || r.busy) {
        slot.innerHTML = `<div class="banner error">${ctx.esc(r.error || "Another process is still running. Try again when it has finished.")}</div>`;
        b.disabled = false;
        return;
      }
      await view.reload();
    }
  });
}
})();
