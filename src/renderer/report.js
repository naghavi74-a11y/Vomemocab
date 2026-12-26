// v42: "Something is wrong with this question". The same link and the same
// window for every kind of question. What is sent goes to the app's maker.
(function () {
  const FLAG = `<svg class="rq-flag" viewBox="0 0 10 12" shape-rendering="crispEdges" aria-hidden="true"><path d="M1 0h2v12H1zM3 1h6v2H8v2h1v2H3z"/></svg>`;
  const REASONS = {
    other_meaning: "It uses another meaning of the word",
    two_correct: "More than one answer is right",
    no_correct: "The answer shown as right is wrong",
    no_error: "The sentence had no error",
    extra_error: "It had more than one error",
    wrong_marking: "My answer was marked wrongly",
    unnatural: "The sentence is wrong or unnatural",
    ambiguous: "The question is unclear",
    audio: "The audio is wrong or unclear",
    too_easy: "It gives the answer away",
    other: "Something else",
  };

  const link = (attrs = "", label = "Something is wrong with this question") =>
    `<div class="rq-row"><button type="button" class="rq-link" data-report ${attrs}>${FLAG}<span>${label}</span></button></div>`;

  /** Ask for the reason. Resolves with { reason, note }, or null when it was closed. */
  async function ask({ reasons, counts = true } = {}) {
    const list = [...(reasons || ["other_meaning", "two_correct", "no_correct", "unnatural"]).filter((r) => r !== "other"), "other"];
    let picked = null;
    const ok = await window.AppDialog.show({
      kind: "ask",
      title: "What is wrong with it?",
      message: counts ? "The question won't count, and Vomemocab's maker gets it to fix it." : "Vomemocab's maker gets it to fix it.",
      body: `
        <div class="option-row rq-reasons" role="radiogroup" aria-label="What is wrong with it?">
          ${list.map((r) => `<label class="option-label"><input type="radio" name="rq-reason" value="${r}" /><span>${REASONS[r]}</span></label>`).join("")}
        </div>
        <label class="rq-note"><span>Note (optional)</span><textarea rows="2" maxlength="1000"></textarea></label>
        <p class="rq-privacy">Sent with it: the question, your answer and your note.</p>`,
      cancelValue: false,
      buttons: [
        { label: "Cancel", value: false, kind: "secondary" },
        { label: "Send report", value: true },
      ],
      ready: (box) => {
        const send = box.querySelectorAll(".app-dialog-btns button")[1];
        send.disabled = true;
        picked = () => ({ reason: (box.querySelector("input[name='rq-reason']:checked") || {}).value || "other", note: box.querySelector("textarea").value.trim() });
        box.querySelectorAll("input[name='rq-reason']").forEach((x) => x.addEventListener("change", () => (send.disabled = false)));
        return box.querySelector("input[name='rq-reason']");
      },
      read: () => picked(),
    });
    return ok || null;
  }

  function thanks(r) {
    if (window.Motion) window.Motion.toast(r && r.sent ? "Thank you. Your report was sent." : "Thank you. Your report is sent when you are online and logged in.", { action: "OK", ms: 5000 });
  }

  /** Ask, send, and say thank you. Returns the answer of the app, or null. */
  async function send(about, options) {
    const x = await ask(options);
    if (!x) return null;
    const r = await window.api.reportQuestion({ ...about, ...x });
    if (r && r.ok) thanks(r);
    else await window.AppDialog.alert((r && r.error) || "The report could not be saved.");
    return r;
  }

  window.Report = { link, ask, send, thanks, FLAG };
})();
