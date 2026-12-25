// v27: app language for the screens. Every text the app shows is written in
// English in the code; when another app language is chosen, this file swaps
// each text (and placeholder, tooltip, label) for its translation as soon as
// it appears — before it is painted. Learning content is never touched: the
// dictionary only holds the app's own sentences, and anything inside
// [data-i18n-skip], text boxes or editable areas is left as it is.
(function () {
  const I18N = (window.I18N = { code: "en", t: (s) => s, active: false });
  // Learning content: words, sentences and corrections are never translated.
  const SKIP =
    "script,style,textarea,code,pre,[contenteditable='true'],[data-i18n-skip],.no-i18n," +
    // sentences and corrections
    ".lf-text,.cmp-text,.ex-diff,.fx-sent,.inbox-sentence,.tok,.nm-ex-sent,.nm-ex-fix,.nm-ex-rule,.sfb-fix,.own-sentence," +
    // the learning words themselves
    ".sheet-word,.today-word,.wd-w,.inbox-word,.nm-word,.problem-word,.miss-word,.lb-word,.match-word,.cc-word,.chip-w,.tp-words span";
  // Answer options can be single learning words ("strong", "use"): there only
  // whole phrases of the app are translated, never a single word.
  const SOFT = ".option-label:not(.option-idk),.use-q-text";
  const ATTRS = ["placeholder", "title", "aria-label"];
  const CLICKABLE = "button,a,[role='button'],summary,label,.chip,.tab";
  const done = new WeakMap(); // text node -> the text we put there

  function textNode(node) {
    const v = node.nodeValue;
    if (!v || !/[A-Za-z]/.test(v)) return;
    if (done.get(node) === v) return;
    const p = node.parentElement;
    if (!p || p.closest(SKIP)) return;
    if (!/\s/.test(v.trim()) && p.closest(SOFT)) return;
    const out = I18N.t(v);
    if (out !== v) {
      done.set(node, out);
      node.nodeValue = out;
      const c = p.closest(CLICKABLE) || p;
      if (!c.dataset.i18nSrc) c.dataset.i18nSrc = v.trim(); // for the sound effects
    } else done.set(node, v);
  }
  function attrs(el) {
    if (el.closest(SKIP) && !el.matches("textarea,input")) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v || !/[A-Za-z]/.test(v)) continue;
      const key = "i18n" + a.replace(/-(\w)/, (_m, c) => c.toUpperCase()).replace(/^\w/, (c) => c.toUpperCase());
      if (el.dataset[key + "Out"] === v) continue;
      const out = I18N.t(v);
      if (out !== v) {
        el.dataset[key] = v; // original (data-i18n-aria-label etc.)
        el.dataset[key + "Out"] = out;
        el.setAttribute(a, out);
      }
    }
    if (el.tagName === "INPUT" && /^(button|submit|reset)$/.test(el.type) && el.value) {
      const out = I18N.t(el.value);
      if (out !== el.value) el.value = out;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (root.matches(SKIP) && !root.matches("textarea")) return;
      attrs(root);
    }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) textNode(n);
      else attrs(n);
    }
  }

  I18N.start = function start(code, dict) {
    if (!code || code === "en" || !dict || !window.I18nEngine) return;
    I18N.code = code;
    I18N.t = window.I18nEngine.make(dict);
    I18N.active = true;
    document.documentElement.dataset.ui = code;
    document.title = I18N.t(document.title);
    walk(document.body);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") textNode(m.target);
        else if (m.type === "attributes") attrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    // Dates and times in the app language ("12. Dez." instead of "Dec 12").
    const locale = { de: "de-DE" }[code] || code;
    for (const name of ["toLocaleDateString", "toLocaleTimeString", "toLocaleString"]) {
      const orig = Date.prototype[name];
      Date.prototype[name] = function (_loc, opts) {
        return orig.call(this, locale, opts);
      };
    }
    // Pop-up messages (confirm / alert / prompt).
    for (const name of ["alert", "confirm", "prompt"]) {
      const orig = window[name].bind(window);
      window[name] = (msg, ...rest) => orig(I18N.t(msg), ...rest);
    }
  };
  // For code that builds a message itself: t("Saved")
  window.t = (s) => I18N.t(s);
})();
