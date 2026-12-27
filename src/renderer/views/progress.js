// Progress — what you really keep (Phase 5 of the learning-science audit).
// The measures from the audit, the monthly retention check, problem words.

window.Views = window.Views || {};

window.Views.progress = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view progress-view";
    root.appendChild(container);
    const view = { container, ctx, alive: true };
    await renderProgress(view);
    return () => {
      view.alive = false;
    };
  },
};

async function renderProgress(view) {
  const { container, ctx } = view;
  const [m, check, problems] = await Promise.all([window.api.progressMetrics(), window.api.checkStatus(), window.api.problemWords()]);
  if (!view.alive) return;
  const e = ctx.esc;
  const last = check.last;
  const lead = last
    ? `Your true retention is ${last.rate}%: in the monthly check on ${new Date(last.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })} you recalled ${last.correct} of ${last.total} well-known words with no hints.`
    : "Your true retention isn't measured yet. The monthly retention check tests words you know well, typed from memory with no hints.";

  const rows = m.rows
    .map((r) => {
      const v = r.value == null ? "—" : `${r.value}${r.unit}`;
      const dot = r.ok == null ? "none" : r.ok ? "ok" : "low";
      const dotLabel = r.ok == null ? "Not enough data yet" : r.ok ? "On target" : "Below target";
      return `<tr>
        <td><div class="pm-label">${e(r.label)}</div><div class="pm-detail">${e(r.detail)}</div></td>
        <td class="pm-value">${e(v)}</td>
        <td class="pm-target">${e(r.target)}</td>
        <td><span class="pm-dot ${dot}" title="${dotLabel}"></span><span class="pm-dot-label">${dotLabel}</span></td>
      </tr>`;
    })
    .join("");
  const days = m.days14
    .map((d) => `<span class="pd-day ${d.practised ? "on" : ""}" title="${e(d.day)}${d.practised ? ": practised" : ""}"></span>`)
    .join("");
  const practisedDays = m.days14.filter((d) => d.practised).length;
  const daysRow = m.rows.find((r) => r.key === "days") || {};
  const daysPill = daysRow.ok == null ? "" : daysRow.ok ? `<span class="pg-pill ok">On target</span>` : `<span class="pg-pill low">Below target</span>`;

  // v14: memory strength as five brains, New to Mastered.
  const L = window.Brain.LEVELS;
  const counts = m.depth || [0, 0, 0, 0, 0];
  const total = counts.reduce((a, b) => a + b, 0);
  const column = L.map(
    (l, i) => `<div class="pg-lv${counts[i] ? "" : " zero"}">${window.Brain.big(i, 84, { anim: i >= 3, label: `${counts[i]} ${l.label.toLowerCase()}` })}<div class="pg-lv-text"><strong>${l.label}</strong><span>${l.note}</span></div><b class="pg-lv-n">${counts[i]}</b></div>`
  ).join("");
  const strongN = counts[3] + counts[4];
  const depthLine = !total
    ? "Add words to see their memory grow."
    : `${strongN} of your ${total} words ${strongN === 1 ? "is" : "are"} strong or mastered. ${
        counts[2] >= counts[1] ? "Most of the rest are connecting: a few more spaced reviews will make them strong." : "Many are still forming: practising on most days strengthens them."
      }`;

  // The five skills, and one sentence on what to do about the weakest.
  const SK = window.Art.SK;
  const sk = m.skills || {};
  const skRows = Object.keys(SK)
    .map((k) => {
      const v = sk[k] && sk[k].avg;
      return `<span class="pg-sk-name"><span class="skill-dot" style="background:${SK[k].solid}"></span>${SK[k].label}</span><span class="pg-sk-track"><span style="width:${v || 0}%;background:${SK[k].solid}"></span></span><span class="pg-sk-val">${v == null ? "—" : v}</span>`;
    })
    .join("");
  const ADVICE = {
    meaning: "Read the core card of each new word carefully, and say it aloud once.",
    recall: "Typing words from memory on Today is what builds it; try not to look at the hints.",
    use: "This week's Writing and Speaking tasks, and writing your own sentences on study sheets, build it.",
    spelling: "Type each word fully; the dictation items on Today help most.",
    listening: "The listening items on Today will close the gap; setting the voice to \"Both\" in Settings adds British practice too.",
  };
  const measured = Object.keys(SK).filter((k) => sk[k] && sk[k].avg != null && sk[k].words >= 3);
  const weakest = measured.sort((a, b) => sk[a].avg - sk[b].avg)[0];
  const skLine = weakest
    ? `<p class="pg-insight" style="background:${SK[weakest].soft}">${SK[weakest].label} is your weakest skill. ${e(ADVICE[weakest])}</p>`
    : `<p class="text-muted">Each skill shows once a few words have been practised with it.</p>`;

  let checkHtml;
  if (check.current) {
    checkHtml = `
      <p class="text-muted">Type each word from memory. There are no hints, and nothing is marked until you finish. A small spelling slip still counts as remembered.</p>
      <div class="check-items">
        ${check.current.items
          .map(
            (it, i) => `
          <div class="check-item">
            <div class="check-n">${i + 1}</div>
            <div class="check-body">
              <div class="check-meaning">${e(it.meaning)} ${it.pos ? `<span class="pos-tag">${e(it.pos)}</span>` : ""}</div>
              ${it.cloze ? `<div class="today-cloze">${e(it.cloze)}</div>` : ""}
              <input type="text" class="check-input" data-i="${i}" autocomplete="off" spellcheck="false" placeholder="Type the word" />
              ${window.Report.link(`data-id="${e(it.id)}"`)}
            </div>
          </div>`
          )
          .join("")}
      </div>
      <div class="today-actions"><button class="primary" id="check-submit">Finish the check</button></div>`;
  } else {
    const hist = check.history
      .slice()
      .reverse()
      .map((h) => `<li>${new Date(h.date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}: <strong>${h.rate}%</strong> (${h.correct} of ${h.total})</li>`)
      .join("");
    checkHtml = `
      <p>${check.due ? "<strong>Due now.</strong> " : `Next check after ${new Date(new Date(last.date).getTime() + 30 * 864e5).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. `}It takes about 5 minutes: up to 10 words you know well and haven't reviewed for a week${check.mastered ? `, mastered words first` : ""}.</p>
      ${check.canRun ? `<div class="today-actions"><button class="${check.due ? "primary" : "secondary"}" id="check-start">${check.due ? "Start the retention check" : "Run a check now"}</button></div>` : `<p class="text-muted">Not ready yet: it needs at least 3 well-known words you haven't reviewed for a week (now ${check.eligible}).</p>`}
      ${hist ? `<ul class="check-hist">${hist}</ul>` : ""}`;
  }

  const probHtml = problems.length
    ? problems
        .map(
          (p) => `
      <div class="problem" data-id="${p.id}">
        <div class="problem-head">
          <span class="problem-word">${e(p.word)}</span>
          <span class="problem-flag">Forgotten ${p.lapses}×</span>
          <span class="text-muted">${p.bySkill.map((b) => `${e(b.skill)} ${b.lapses}`).join(", ")}</span>
        </div>
        ${p.mistakes.length ? `<details><summary>Mistake history (${p.mistakes.length})</summary><ul class="problem-hist">${p.mistakes
          .map((x) => `<li><span class="text-muted">${new Date(x.date).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${e(String(x.task || "").replace(/:/g, " "))}</span> — you answered “${e(x.answer || "—")}”${x.correct ? `, right: “${e(x.correct)}”` : ""}</li>`)
          .join("")}</ul></details>` : ""}
        <div class="problem-help">${p.help ? helpHtml(p.help, e) : ""}</div>
        <div class="btn-row"><button class="secondary small" data-act="help">${p.help ? "Try another explanation" : "Get a fresh explanation"}</button></div>
      </div>`
        )
        .join("")
    : `<p class="text-muted">No problem words. A word lands here when you forget it 3 or more times.</p>`;

  container.innerHTML = `
    <header class="pg-head">
      <h1>Progress</h1>
      <p class="pg-lead">${e(lead)}</p>
    </header>
    <div class="pg-grid">
      <section class="card pg-depth" aria-labelledby="pg-depth-title">
        <h2 id="pg-depth-title">Memory strength</h2>
        <div class="pg-levels">${column}</div>
        <p class="depth-line">${depthLine}</p>
      </section>
      <div class="pg-side">
        <section class="card" aria-labelledby="pg-sk-title">
          <h2 id="pg-sk-title">Skills</h2>
          <div class="pg-skills">${skRows}</div>
          ${skLine}
        </section>
        <section class="card" aria-labelledby="pg-days-title">
          <div class="card-title-row"><h2 id="pg-days-title">Days practised</h2>${daysPill}</div>
          <div class="pd-days big" role="img" aria-label="Practised on ${practisedDays} of the last 14 days">${days}</div>
          <p class="pg-days-line">${practisedDays} of the last 14 days. Short and regular beats long and rare.</p>
        </section>
      </div>
    </div>
    <div class="card">
      <div class="card-title-row"><h2>Monthly retention check</h2></div>
      <div id="check-area">${checkHtml}</div>
    </div>
    <div class="card">
      <div class="card-title-row"><h2>How it's going</h2><span class="text-muted">Targets from the learning-science audit</span></div>
      <table class="pm-table"><thead><tr><th>Measure</th><th>Now</th><th>Target</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
    </div>
    <div class="card">
      <div class="card-title-row"><h2>Words that keep slipping</h2><span class="text-muted">${problems.length ? `${problems.length} forgotten 3 or more times` : "Forgotten 3 or more times"}</span></div>
      ${probHtml}
    </div>
    <p class="text-muted progress-note">When more new words are waiting than your daily limit allows, Today picks the most valuable first: common words, academic words and words that fit ${window.LANG.exam} topics.</p>
  `;

  const start = container.querySelector("#check-start");
  if (start)
    start.addEventListener("click", async () => {
      const r = await window.api.checkStart();
      if (r.error) {
        container.querySelector("#check-area").insertAdjacentHTML("beforeend", `<div class="banner error">${e(r.error)}</div>`);
        return;
      }
      renderProgress(view);
    });
  container.querySelectorAll("#check-area [data-report]").forEach((b) =>
    b.addEventListener("click", async () => {
      const r = await window.Report.send({ place: "check", itemId: b.dataset.id }, { reasons: ["other_meaning", "two_correct", "unnatural"] });
      if (!r || !r.ok) return;
      b.closest(".check-item").remove();
      container.querySelectorAll(".check-n").forEach((x, i) => (x.textContent = i + 1));
      if (!container.querySelector(".check-item")) renderProgress(view);
    })
  );
  // On the phone: one word on each page (web.js).
  const words = Array.from(container.querySelectorAll("#check-area .check-item"));
  if (words.length && window.PhonePages) {
    const area = container.querySelector("#check-area");
    window.PhonePages(area, {
      pages: words,
      last: area.querySelector(".today-actions"),
      name: () => "Retention check",
      done: (i) => !!words[i].querySelector("input").value.trim(),
      start: view.checkPage,
      onShow: (i) => (view.checkPage = i),
      leave: () => ctx.app.navigate("today"),
    });
  }
  const submit = container.querySelector("#check-submit");
  if (submit)
    submit.addEventListener("click", async () => {
      const answers = Array.from(container.querySelectorAll(".check-input")).map((i) => i.value);
      submit.disabled = true;
      const r = await window.api.checkSubmit(answers);
      if (r.error) {
        container.querySelector("#check-area").insertAdjacentHTML("beforeend", `<div class="banner error">${e(r.error)}</div>`);
        submit.disabled = false;
        return;
      }
      await renderProgress(view);
      const res = r.result;
      container.querySelector("#check-area").insertAdjacentHTML(
        "afterbegin",
        `<div class="check-result">
          <p class="today-lead" style="font-size:20px;">You recalled ${res.correct} of ${res.total} (${res.rate}%).</p>
          <ul class="check-res-list">${res.results
            .map((x) => `<li class="${x.recalled ? "ok" : "bad"}"><strong>${e(x.answer)}</strong> — ${e(x.meaning)}${x.recalled ? (x.spelling ? ` <span class="text-muted">(you wrote “${e(x.given)}” — check the spelling)</span>` : "") : ` <span class="text-muted">(you wrote “${e(x.given || "—")}”)</span>`}</li>`)
            .join("")}</ul>
          <p class="text-muted">Forgotten words come back on Today soon.</p>
        </div>`
      );
    });
  container.querySelectorAll('.problem [data-act="help"]').forEach((b) =>
    b.addEventListener("click", async () => {
      const box = b.closest(".problem");
      const out = box.querySelector(".problem-help");
      b.disabled = true;
      out.innerHTML = `<p class="text-muted"><span class="spinner"></span> Asking your AI model for a fresh angle…</p>`;
      const r = await window.api.problemHelp(Number(box.dataset.id));
      b.disabled = false;
      out.innerHTML = r.error ? `<div class="banner error">${e(r.error)}</div>` : helpHtml(r.help, e);
      if (!r.error) b.textContent = "Try another explanation";
    })
  );
  // Fill missing word value (frequency, academic, IELTS topic) in the background.
  if (!view.valueAsked) {
    view.valueAsked = true;
    window.api.fillValue().catch(() => {});
  }
}

function helpHtml(h, e) {
  return `
    <div class="help-box">
      ${h.explanation ? `<p>${e(h.explanation)}</p>` : ""}
      ${h.memoryHook ? `<p><strong>New memory hook:</strong> ${e(h.memoryHook)}</p>` : ""}
      ${(h.examples || []).length ? `<ul>${h.examples.map((x) => `<li>“${e(x)}”</li>`).join("")}</ul>` : ""}
      ${h.tip ? `<p class="text-muted"><strong>Tip:</strong> ${e(h.tip)}</p>` : ""}
      <p class="text-muted" style="font-size:12px;">Saved. Today uses this hook and these examples for this word from now on.</p>
    </div>`;
}
