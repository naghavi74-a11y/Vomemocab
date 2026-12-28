// v22 — Exam center › "Fix my mistakes": a short exam on 1–3 mistake topics
// from the New mistakes tab. Correction, choice and rewrite items; a miss comes
// back later in the same exam until it is right (successive relearning). A
// topic counts as fixed after a good result on 3 different days.

window.FixExam = (() => {
  let poll = null;
  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const short = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");
  const pips = (n, of) => `<span class="nm-pips" title="Good practice days: ${n} of ${of}">${Array.from({ length: of }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</span>`;
  const mascot = (size) => (window.Mascot && window.Mascot.current ? window.Mascot.current("thinking", size) : '<span class="spinner"></span>');

  function stopPoll() {
    if (poll) clearInterval(poll);
    poll = null;
  }

  async function render(view, preselect) {
    stopPoll();
    const job = await window.api.currentJob();
    if (job && job.type === "fix-generate") return busy(view);
    const plan = await window.api.fixPlan();
    if (plan.session && !plan.session.finished) return question(view, plan.session);
    if (plan.session && plan.session.finished) return results(view, plan.session);
    choose(view, plan, preselect);
  }

  function busy(view) {
    view.setChrome("fix", "Writing your exam…");
    view.body.innerHTML = `<div class="card ex-busy">${mascot(60)}<p>Writing your Fix my mistakes exam…</p></div>`;
    stopPoll();
    poll = setInterval(async () => {
      if (!view.body.isConnected) return stopPoll();
      const job = await window.api.currentJob();
      if (!job || job.type !== "fix-generate") {
        stopPoll();
        render(view);
      }
    }, 1500);
  }

  function choose(view, plan, preselect) {
    const { body } = view;
    const topics = plan.topics;
    const sel = new Set((preselect && preselect.length ? preselect : plan.suggested.length ? plan.suggested : topics.slice(0, 3).map((t) => t.id)).filter((id) => topics.some((t) => t.id === id)));
    view.setChrome("fix", topics.length ? `${topics.length} open topic${topics.length === 1 ? "" : "s"} · ${topics.filter((t) => t.isDue).length} due · ${plan.fixed.length} fixed` : "");
    if (!topics.length) {
      body.innerHTML = `
        <div class="card nm-empty">
          <h2>No mistake topics to practise</h2>
          <p>This exam practises the grammar and writing mistakes saved in the <b>New mistakes</b> tab — the ones found in sentences you write, apart from the word being tested. ${plan.fixed.length ? `You have fixed ${plan.fixed.length} topic${plan.fixed.length === 1 ? "" : "s"} so far.` : "Write sentences in Today or on a study sheet, and they will appear here."}</p>
          <div class="btn-row"><button class="secondary" id="fx-goto">Open New mistakes</button></div>
        </div>
        ${historyHtml(plan)}`;
      body.querySelector("#fx-goto").addEventListener("click", () => view.ctx.app.navigate("mistakes"));
      return;
    }
    const draw = () => {
      body.innerHTML = `
        <div class="ex-create">
          <section class="card">
            <h2><span class="ex-step">1</span>Choose 1–3 topics</h2>
            <p class="text-muted">Due topics come first. Practising a few at a time works better than everything at once.</p>
            <div class="fx-topics">
              ${topics
                .map(
                  (t) => `
                <button class="fx-topic ${sel.has(t.id) ? "selected" : ""}" data-id="${t.id}" aria-pressed="${sel.has(t.id)}" ${!sel.has(t.id) && sel.size >= 3 ? "disabled" : ""}>
                  <span class="fx-check" aria-hidden="true"></span>
                  <span class="fx-topic-main"><span class="nm-topic-title">${esc(t.title)}</span>
                    <span class="nm-topic-meta"><span class="nm-cat">${esc(t.categoryLabel)}</span> ${t.count}× in your writing</span></span>
                  <span class="nm-topic-side">${pips(t.fixDays, t.fixNeeded)} ${t.isDue ? `<span class="nm-state due">Due</span>` : `<span class="nm-state next">Next ${esc(short(t.due))}</span>`}</span>
                </button>`
                )
                .join("")}
            </div>
          </section>
          <aside class="card ex-plan">
            <h2><span class="ex-step">2</span>Your exam</h2>
            <div class="ex-stats">
              <div><strong>${sel.size}</strong><span>topic${sel.size === 1 ? "" : "s"}</span></div>
              <div><strong>${sel.size * 4}</strong><span>questions</span></div>
              <div><strong>${Math.max(1, sel.size * 4)}</strong><span>minutes, about</span></div>
            </div>
            <ul class="fx-how">
              <li>Each topic gets 4 questions: fix <b>your own</b> sentences, fix new sentences, and choose the right words.</li>
              <li>A wrong answer comes back later in the exam until you get it right.</li>
              <li>A topic is <b>fixed</b> after a good result (3 of 4 right the first time) on 3 different days. If the mistake shows up again in your writing, it reopens.</li>
            </ul>
            ${plan.aiOn ? "" : `<div class="banner error">Connect an AI in Settings first.</div>`}
            <button class="primary fx-start" id="fx-start" ${sel.size && plan.aiOn ? "" : "disabled"}>Start the exam</button>
            <div id="fx-err"></div>
          </aside>
        </div>
        ${historyHtml(plan)}`;
      body.querySelectorAll(".fx-topic").forEach((b) =>
        b.addEventListener("click", () => {
          const id = Number(b.dataset.id);
          sel.has(id) ? sel.delete(id) : sel.size < 3 && sel.add(id);
          draw();
        })
      );
      body.querySelector("#fx-start").addEventListener("click", async () => {
        busy(view);
        stopPoll();
        const r = await window.api.fixStart([...sel]);
        if (!body.isConnected) return;
        if (r.busy || r.error) {
          choose(view, plan, [...sel]);
          body.querySelector("#fx-err").innerHTML = `<div class="banner error" style="margin-top:10px;">${esc(r.error || "Another process is still running. Try again when it has finished.")}</div>`;
          return;
        }
        question(view, r.session);
      });
    };
    draw();
  }

  function historyHtml(plan) {
    if (!plan.history.length) return "";
    return `
      <section class="card fx-history">
        <h2>Past Fix my mistakes exams</h2>
        <table class="word-table"><thead><tr><th>Date</th><th>Topics</th><th class="num">Right first time</th></tr></thead>
        <tbody>${plan.history
          .map(
            (h) => `<tr><td class="nowrap">${esc(short(h.at))}</td><td>${h.topics
              .map((t) => `${esc(t.title)} ${t.fixed ? `<span class="nm-state fixed">Fixed</span>` : t.passed ? `<span class="nm-state next">Good</span>` : ""}`)
              .join("<br>")}</td><td class="num">${h.score}%</td></tr>`
          )
          .join("")}</tbody></table>
      </section>`;
  }

  function question(view, s) {
    const { body } = view;
    const it = s.item;
    if (!it) return results(view, s);
    view.setChrome("fix", `Fix my mistakes · ${s.topics.map((t) => t.title).join(" · ")}`);
    const kind = { correct: "Fix the sentence", choice: "Choose" }[it.type];
    const fb = it.feedback;
    body.innerHTML = `
      <div class="card fx-q${fb ? " is-answered" : ""}" data-fit>
        <div class="fx-q-top">
          <span class="fx-progress">Question ${s.pos + 1} of ${s.total}</span>
          <span class="nm-cat">${esc(it.topic)}</span>
          ${it.retry ? `<span class="nm-state due">Again</span>` : ""}
          ${it.ownSentence ? `<span class="nm-state next">Your own sentence</span>` : ""}
          <button class="link-btn fx-quit" id="fx-quit"><svg class="fx-x" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6 L18 18 M18 6 L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg><span>Stop this exam</span></button>
        </div>
        <div class="fx-bar"><i style="width:${Math.round((s.pos / s.total) * 100)}%"></i></div>
        <div class="fx-kind">${kind}</div>
        <p class="fx-instr">${esc(it.instruction)}</p>
        ${
          // v26: "Fix the sentence" shows the sentence once, as the place you fix it.
          it.type === "correct" ? "" : `<p class="fx-sent">${esc(it.sentence)}</p>`
        }
        ${
          it.type === "choice"
            ? `<div class="fx-options">${it.options
                .map(
                  (o) =>
                    `<button class="fx-opt ${fb && o === fb.answer ? "right" : ""} ${fb && o === fb.yours && !fb.correct ? "wrong" : ""}" data-opt="${esc(o)}" ${fb ? "disabled" : ""}>${esc(o)}</button>`
                )
                .join("")}</div>`
            : fb
            ? "" // your answer and the correct one are compared in the feedback below
            : it.type === "correct"
            ? `<div class="fx-edit">
                 <div class="fx-edit-head">
                   <span class="fx-edit-lab">✎ Fix it right here</span>
                   <span class="fx-edit-count" id="fx-count">Nothing changed yet</span>
                   <button class="link-btn fx-reset" id="fx-reset" hidden>Start again</button>
                 </div>
                 <textarea id="fx-text" class="fx-edit-area" rows="1" spellcheck="false" aria-label="The sentence — edit it to fix the mistake">${esc(it.sentence)}</textarea>
               </div>
               <div class="today-actions"><button class="primary" id="fx-check">Check <kbd>Ctrl+Enter</kbd></button></div>`
            : `<textarea id="fx-text" rows="3" placeholder="Write the whole sentence…"></textarea>
               <div class="today-actions"><button class="primary" id="fx-check">Check <kbd>Ctrl+Enter</kbd></button></div>`
        }
        <div id="fx-fb">${fb ? feedbackHtml(fb, it) : ""}</div>
        ${it.reported ? "" : window.Report.link()}
      </div>`;
    // v24: a new question slides in from the right; feedback opens below it.
    if (window.Motion) {
      if (view.fxLast && view.fxLast !== it.id) {
        window.Motion.enter(body.querySelector(".fx-q"), 1);
        if (window.Sfx) window.Sfx.play("next");
      }
      else if (fb && view.fxLast === it.id && !view.fxHadFb) if (!(window.api.isWeb && matchMedia("(max-width: 760px)").matches)) window.Motion.expand(body.querySelector("#fx-fb"));
    }
    view.fxLast = it.id;
    view.fxHadFb = !!fb;
    const ta = body.querySelector("#fx-text");
    // v26: the sentence editor grows with its text, counts your changes and can start again.
    if (ta && !fb && it.type === "correct") {
      const count = body.querySelector("#fx-count");
      const reset = body.querySelector("#fx-reset");
      const grow = () => {
        ta.style.height = "auto";
        ta.style.height = `${ta.scrollHeight + 4}px`;
      };
      const update = () => {
        grow();
        const n = window.SentenceFeedback ? window.SentenceFeedback.changes(it.sentence, ta.value) : ta.value === it.sentence ? 0 : 1;
        count.textContent = n ? `${n} word${n === 1 ? "" : "s"} changed` : "Nothing changed yet";
        count.classList.toggle("on", n > 0);
        reset.hidden = !n;
      };
      ta.addEventListener("input", update);
      reset.addEventListener("click", () => {
        ta.value = it.sentence;
        update();
        ta.focus();
      });
      requestAnimationFrame(grow);
    }
    if (ta && !fb) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      ta.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          send(ta.value);
        }
      });
    }
    const send = async (answer) => {
      body.querySelectorAll("button, textarea").forEach((x) => (x.disabled = true));
      const fbSlot = body.querySelector("#fx-fb");
      const waitT = setTimeout(() => {
        fbSlot.innerHTML = (window.Mascot && window.Mascot.wait ? window.Mascot.wait("Checking your answer…", 44) : `<p class="text-muted"><span class="spinner"></span> ${"Checking your answer…"}</p>`);
      }, 150);
      const r = await window.api.fixAnswer({ itemId: it.id, answer });
      clearTimeout(waitT);
      if (!body.isConnected) return;
      if (r.error && !r.result) {
        if (window.Sfx) window.Sfx.play("error");
        if (r.session) question(view, r.session);
        const slot = body.querySelector("#fx-fb");
        if (slot) slot.innerHTML = `<div class="banner error">${esc(r.error)}</div>`;
        return;
      }
      // v25: the answer's sound; a miss that comes back says "Try again".
      if (window.Sfx && r.result) {
        window.Sfx.play(r.result.correct ? "correct" : "wrong");
      }
      question(view, r.session);
    };
    const chk = body.querySelector("#fx-check");
    if (chk) chk.addEventListener("click", () => send(ta.value));
    body.querySelectorAll(".fx-opt").forEach((b) => b.addEventListener("click", () => send(b.dataset.opt)));
    const nx = body.querySelector("#fx-next");
    if (nx) {
      nx.focus();
      nx.addEventListener("click", async () => {
        const r = await window.api.fixNext();
        r.session && r.session.finished ? results(view, r.session) : question(view, r.session);
      });
    }
    const rq = body.querySelector("[data-report]");
    if (rq)
      rq.addEventListener("click", async () => {
        const reasons = it.type === "choice" ? ["two_correct", fb && "no_correct", "unnatural"] : ["no_error", "extra_error", fb && "wrong_marking", "unnatural"];
        const r = await window.Report.send({ place: "mistakes", itemId: it.id }, { reasons: reasons.filter(Boolean) });
        if (!r || !r.ok || !body.isConnected) return;
        r.session && r.session.finished ? results(view, r.session) : question(view, r.session);
      });
    body.querySelector("#fx-quit").addEventListener("click", async () => {
      if (!(await window.AppDialog.confirm("Your answers so far will not count.", { title: "Stop this exam?", ok: "Stop", danger: true }))) return;
      await window.api.fixDiscard();
      render(view);
    });
  }

  function feedbackHtml(fb, it) {
    // v25: for written answers, yours first and then the correct one, with the changes marked.
    const written = it && it.type !== "choice" && fb.yours && window.SentenceFeedback;
    return `
      <div class="today-feedback fb-${fb.correct ? "good" : "bad"}">
        <div class="fb-verdict">${fb.correct ? "Correct" : "Not quite"}</div>
        ${
          written
            ? window.SentenceFeedback.compare(fb.yours, fb.correct ? "" : fb.answer, { yours: "Your answer", fixed: "Correct", okText: "Correct" })
            : fb.correct
              ? ""
              : `<div class="fx-model"><span class="nm-sub">Correct</span> ${esc(fb.answer)}</div>`
        }
        ${fb.explanation ? `<p class="fb-expl">${esc(fb.explanation)}</p>` : ""}
        ${fb.saved ? `<p class="sfb-saved">${fb.saved === 1 ? "One new mistake is" : "The new mistakes are"} saved to New mistakes.</p>` : ""}
        ${it && it.reported ? `<p class="fb-note">You reported this question. It doesn't count.</p>` : ""}
        ${fb.retry ? `<p class="fb-note">It comes back later in this exam, so you can get it right once.</p>` : ""}
        <div class="today-actions"><button class="primary" id="fx-next">Next <kbd>Enter</kbd></button></div>
      </div>`;
  }

  function results(view, s) {
    const { body } = view;
    const r = s.results;
    view.setChrome("fix", "Results");
    // v25: a fixed topic gets its own tune.
    if (window.Sfx && view.fxSounded !== s.id) {
      view.fxSounded = s.id;
      const anyFixed = (r.topics || []).some((t) => t.fixed);
      window.Sfx.music(anyFixed ? "fixed" : r.score >= 90 ? "fanfare" : "results") || window.Sfx.play(anyFixed ? "fixed" : "done");
    }
    body.innerHTML = `
      <div class="card fx-results">
        <div class="fx-score"><strong>${r.score}%</strong><span>right the first time (${r.firstTry} of ${r.total})</span></div>
        <ul class="fx-res">
          ${r.topics
            .map(
              (t) => `<li class="${t.fixed ? "fixed" : t.passed ? "good" : "again"}">
                <div class="fx-res-main"><span class="nm-topic-title">${esc(t.title)}</span>
                  <span class="nm-topic-meta">${t.firstTry} of ${t.total} right the first time</span></div>
                <div class="fx-res-side">${pips(t.fixDays, t.fixNeeded)}
                  ${
                    t.fixed
                      ? `<span class="nm-state fixed">Fixed!</span>`
                      : t.passed
                      ? `<span class="nm-state next">Good · next ${esc(short(t.due))}</span>`
                      : `<span class="nm-state due">Again ${esc(short(t.due))}</span>`
                  }</div>
              </li>`
            )
            .join("")}
        </ul>
        <p class="text-muted">A topic is fixed after a good result (3 of 4 right the first time) on ${r.topics[0] ? r.topics[0].fixNeeded : 3} different days.</p>
        <div class="btn-row"><button class="primary" id="fx-done">Done</button><button class="secondary" id="fx-mist">Open New mistakes</button></div>
      </div>`;
    body.querySelector("#fx-done").addEventListener("click", async () => {
      await window.api.fixDiscard();
      render(view);
    });
    body.querySelector("#fx-mist").addEventListener("click", async () => {
      await window.api.fixDiscard();
      view.ctx.app.navigate("mistakes");
    });
  }

  // Enter = Next after an answer (when the textarea is not focused).
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
    const nx = document.querySelector("#fx-next");
    if (nx && document.activeElement && document.activeElement.tagName !== "TEXTAREA") {
      e.preventDefault();
      nx.click();
    }
  });

  return { render };
})();
