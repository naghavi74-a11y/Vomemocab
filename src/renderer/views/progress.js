// Progress — what to train now and why, how each part of knowing a word goes, what the
// app has learned about the learner (v48, main/learner.js), and what you really
// keep: the monthly retention check, the measures of the audit, problem words.

window.Views = window.Views || {};

window.Views.progress = {
  async mount(root, ctx) {
    const container = document.createElement("div");
    container.className = "view progress-view";
    root.appendChild(container);
    const view = { container, ctx, alive: true };
    await renderProgress(view);
    // The coach has looked at the newest answers: its message is new.
    const off = window.api.onCoachReady(async () => {
      if (!view.alive || container.querySelector(".check-items")) return;
      const o = await window.api.learnerOverview();
      const card = view.alive && container.querySelector(".fo-card");
      if (card) (card.outerHTML = focusCard(o, ctx.esc)), bindFocus(view, o);
    });
    return () => {
      view.alive = false;
      if (off) off();
    };
  },
};

async function renderProgress(view) {
  const { container, ctx } = view;
  const [m, check, problems, o] = await Promise.all([window.api.progressMetrics(), window.api.checkStatus(), window.api.problemWords(), window.api.learnerOverview()]);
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
    ${focusCard(o, e)}
    <div class="pg-grid">
      <section class="card pg-depth" aria-labelledby="pg-depth-title">
        <h2 id="pg-depth-title">Memory strength</h2>
        <div class="pg-levels">${column}</div>
        <p class="depth-line">${depthLine}</p>
      </section>
      <div class="pg-side">
        <section class="card" aria-labelledby="pg-sk-title">
          <h2 id="pg-sk-title">Skills</h2>
          <p class="pg-sk-sub">How many answers are right. The newest count most.</p>
          <div class="pg-skills">${skillRows(o.areas, e)}</div>
        </section>
        <section class="card" aria-labelledby="pg-days-title">
          <div class="card-title-row"><h2 id="pg-days-title">Days practised</h2>${daysPill}</div>
          <div class="pd-days big" role="img" aria-label="Practised on ${practisedDays} of the last 14 days">${days}</div>
          <p class="pg-days-line">${practisedDays} of the last 14 days. Short and regular beats long and rare.</p>
        </section>
      </div>
    </div>
    ${profileCard(o, e)}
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

  bindFocus(view, o);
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

// ---- what to train now ----

function focusCard(o, e) {
  const N = window.Needs;
  const say = o.coach && o.coach.message;
  const list = o.focus
    .map(
      (f, i) => `
      <li class="fo-item">
        <div class="fo-body">
          <h3>${e(N.title(f))}</h3>
          <p>${e(N.line(f))}</p>
          ${N.examples(f) ? `<p class="fo-ex">${N.examples(f)}</p>` : ""}
          <p class="fo-err" role="status"></p>
        </div>
        ${f.train ? `<button class="${i ? "secondary" : "primary"}" data-train="${i}">Train it</button>` : ""}
      </li>`
    )
    .join("");
  const none = o.answers < 40 ? "Practise for a few days. Then you see here what helps you most." : "Nothing stands out right now. When something goes wrong more often, you see it here.";
  return `
    <section class="card fo-card" aria-labelledby="fo-title">
      <h2 id="fo-title">Focus now</h2>
      ${say ? `<div class="fo-say"><span class="fo-face" aria-hidden="true">${window.Mascot.svg(window.Mascot.active(), "idle")}</span><p data-i18n-skip>${e(o.coach.message)}</p></div>` : ""}
      ${list ? `<ol class="fo-list">${list}</ol>` : `<p class="text-muted">${none}</p>`}
    </section>`;
}

function bindFocus(view, o) {
  view.container.querySelectorAll("[data-train]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      const err = await window.Needs.train(o.focus[Number(b.dataset.train)], view.ctx.app);
      if (!err || !view.alive) return;
      b.disabled = false;
      b.closest(".fo-item").querySelector(".fo-err").textContent = err;
    })
  );
}

// ---- how each part of knowing a word goes ----

const ARROW = (up) =>
  `<svg class="pg-arrow ${up ? "up" : "down"}" width="12" height="12" viewBox="0 0 6 6" shape-rendering="crispEdges" role="img" aria-label="${up ? "Better than before" : "Worse than before"}"><title>${up ? "Better than before" : "Worse than before"}</title>${(up
    ? [[2, 1, 2], [1, 2, 4], [0, 3, 6]]
    : [[0, 2, 6], [1, 3, 4], [2, 4, 2]]
  )
    .map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="1.05" fill="currentColor"/>`)
    .join("")}</svg>`;

function skillRows(areas, e) {
  const SK = window.Art.SK;
  return areas
    .map((a) => {
      const [name, skill] = window.Needs.AREA[a.id];
      const c = SK[skill].solid;
      return `<span class="pg-sk-name"><span class="skill-dot" style="background:${c}"></span>${e(name)}</span><span class="pg-sk-track"><span style="width:${a.known ? a.rate : 0}%;background:${c}"></span></span><span class="pg-sk-val"${a.known ? "" : ` title="Not enough answers yet"`}>${a.known ? `${a.trend === "same" ? "" : ARROW(a.trend === "up")}${a.rate}%` : "—"}</span>`;
    })
    .join("");
}

// ---- what the app has learned about the learner ----

function profileCard(o, e) {
  const N = window.Needs;
  const more = (x) => (x ? ` <span class="me-ex">${N.pair(x)}</span>` : "");
  const DAY = { morning: "in the morning", afternoon: "in the afternoon", evening: "in the evening" };
  const rows = [
    o.level && ["Level", `<p>Sentences and questions for you are written at about ${e(o.level)}.</p>`],
    o.pace && ["Memory", `<p>${o.pace > 0 ? "Your words stay longer than usual, so they come back later." : "Your words fade a little faster than usual, so they come back earlier."}</p>`],
    o.mixUps.length && ["Words you mix up", `<p>${N.chips(o.mixUps.map((m) => `${m.a} / ${m.b}`))}</p>`],
    o.spelling.length && ["Spelling", o.spelling.map((k) => `<p><span>${e(k.title)}</span>${more(k.example)}</p>`).join("")],
    o.grammar.length && ["Your own sentences", o.grammar.map((t) => `<p><span>${e(t.title)}</span>${more(t.example)}</p>`).join("")],
    o.hours && ["Time of day", `<p>You do best ${DAY[o.hours.best.id]}: ${o.hours.best.rate}% right. ${DAY[o.hours.worst.id].replace(/^./, (c) => c.toUpperCase())} it is ${o.hours.worst.rate}%.</p>`],
    (o.better.healed || o.better.topics.length) && [
      "Getting better",
      `${o.better.healed ? `<p>${o.better.healed === 1 ? "1 word that went wrong is right again:" : `${o.better.healed} words that went wrong are right again:`} ${N.chips(o.better.words)}</p>` : ""}${o.better.topics
        .map((t) => `<p><span>${e(t.title)}</span>: <span>${t.fixed ? "fixed" : t.month ? `${t.month} times in the last 30 days, ${t.before} before` : "not once in the last 30 days"}</span></p>`)
        .join("")}`,
    ],
  ].filter(Boolean);
  if (!rows.length) return "";
  return `
    <section class="card" aria-labelledby="me-title">
      <h2 id="me-title">Your learning profile</h2>
      <dl class="me-list">${rows.map(([name, html]) => `<div><dt>${name}</dt><dd>${html}</dd></div>`).join("")}</dl>
    </section>`;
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
