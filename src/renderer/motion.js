// v24 — Microinteractions. Small, quick motion that shows what changed:
// a highlight that slides to the chosen tab, numbers that count to their
// value, boxes that open from where they are, questions that slide in from
// the side they come from, rows that move to their new place when sorted, and
// an Undo toast instead of an instant, final remove.
//
// Every animation is interruptible: a new one starts from wherever the old
// one is on screen. Everything is skipped when Windows asks for less motion.
window.Motion = (() => {
  const SPRING = "cubic-bezier(0.32, 1.32, 0.56, 1)"; // a little overshoot, then settles
  const OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)";
  const reduced = () => {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      return false;
    }
  };

  // ---- 02 Sliding highlight for tabs, the side menu and filter chips ----
  // The highlight is one element per group that moves; the buttons above it
  // only change their text colour.
  const lastRect = new Map();
  function rectIn(container, el) {
    const c = container.getBoundingClientRect();
    const a = el.getBoundingClientRect();
    return { x: Math.round(a.left - c.left), y: Math.round(a.top - c.top), w: Math.round(a.width), h: Math.round(a.height) };
  }
  function nowRect(ind) {
    // Where the highlight is on screen right now (also mid-animation).
    const m = new DOMMatrixReadOnly(getComputedStyle(ind).transform);
    const b = ind.getBoundingClientRect();
    return { x: Math.round(m.m41), y: Math.round(m.m42), w: Math.round(b.width), h: Math.round(b.height) };
  }
  function indicator(container, activeEl, key) {
    if (!container) return;
    container.classList.add("mo-host");
    let ind = container.querySelector(":scope > .mo-ind");
    if (!ind) {
      ind = document.createElement("span");
      ind.className = "mo-ind";
      ind.setAttribute("aria-hidden", "true");
      container.prepend(ind);
    }
    if (!activeEl || !activeEl.offsetParent) {
      ind.style.opacity = "0";
      lastRect.delete(key);
      return;
    }
    const to = rectIn(container, activeEl);
    let from = lastRect.get(key);
    if (ind._anim && ind._anim.playState === "running") {
      from = nowRect(ind);
      ind._anim.cancel();
    }
    const frame = (r) => ({ transform: `translate(${r.x}px, ${r.y}px)`, width: `${r.w}px`, height: `${r.h}px` });
    Object.assign(ind.style, frame(to), { opacity: "1" });
    lastRect.set(key, to);
    if (!from || reduced() || (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h)) return;
    ind._anim = ind.animate([frame(from), frame(to)], { duration: 340, easing: SPRING });
  }

  // ---- 03 Numbers that count to their value ----
  // The first time a page is opened they count up from 0; after that only a
  // number that changed counts, from its old value to the new one.
  const COUNT_SEL = [
    ".pg-lv-n",
    ".ms-cell > strong",
    ".nm-stat > strong",
    ".fx-score > strong",
    ".ex-score > strong",
    ".ex-tile > strong",
    ".ex-stats strong",
    ".fx-stats strong",
  ].join(", ");
  const shown = new Map();
  function firstText(el) {
    for (const n of el.childNodes) if (n.nodeType === 3 && /\d/.test(n.nodeValue)) return n;
    return null;
  }
  function countIn(root, scope) {
    if (!root) return;
    const groups = {};
    root.querySelectorAll(COUNT_SEL).forEach((el) => {
      if (el.dataset.moCount) return;
      el.dataset.moCount = "1";
      const tn = firstText(el);
      if (!tn) return;
      const m = tn.nodeValue.match(/^(\D*?)(\d+(?:\.\d+)?)(.*)$/s);
      if (!m) return;
      const to = parseFloat(m[2]);
      const dec = (m[2].split(".")[1] || "").length;
      const cls = el.parentElement ? el.parentElement.className : "";
      groups[cls] = (groups[cls] || 0) + 1;
      const key = `${scope}|${cls}|${groups[cls]}`;
      const from = shown.has(key) ? shown.get(key) : 0;
      shown.set(key, to);
      if (from === to || reduced()) return;
      const dur = Math.min(900, 450 + Math.abs(to - from) * 12);
      const t0 = performance.now();
      el.setAttribute("aria-label", tn.nodeValue.trim());
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur);
        const e = 1 - Math.pow(1 - p, 3);
        tn.nodeValue = m[1] + (from + (to - from) * e).toFixed(dec) + m[3];
        if (p < 1 && tn.isConnected) requestAnimationFrame(step);
        else el.removeAttribute("aria-label");
      };
      tn.nodeValue = m[1] + from.toFixed(dec) + m[3];
      requestAnimationFrame(step);
    });
  }
  function watchCounts(root, scopeFn) {
    if (!root || !window.MutationObserver) return;
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        countIn(root, scopeFn());
      });
    }).observe(root, { childList: true, subtree: true });
  }

  // ---- 04 Boxes that open and close from where they are ----
  function expand(el, quiet) {
    if (!el) return;
    if (!quiet && window.Sfx) window.Sfx.play("open");
    if (reduced()) return;
    const h = el.scrollHeight;
    if (el._anim) el._anim.cancel();
    el._anim = el.animate(
      [
        { height: "0px", opacity: 0, overflow: "hidden" },
        { height: `${h}px`, opacity: 1, overflow: "hidden" },
      ],
      { duration: Math.min(420, 220 + h / 6), easing: OUT }
    );
  }
  function collapse(el, quiet) {
    if (el && !quiet && window.Sfx) window.Sfx.play("close");
    if (!el || reduced()) return Promise.resolve();
    const h = el.getBoundingClientRect().height;
    if (el._anim) el._anim.cancel();
    el._anim = el.animate(
      [
        { height: `${h}px`, opacity: 1, overflow: "hidden" },
        { height: "0px", opacity: 0, overflow: "hidden" },
      ],
      { duration: Math.min(320, 180 + h / 8), easing: OUT, fill: "forwards" }
    );
    return el._anim.finished.catch(() => {});
  }

  // ---- 09 New content slides in from the side it comes from ----
  // dir: 1 = from the right (next), -1 = from the left (back),
  // "up" / "down" for a small vertical move (changing page).
  function enter(el, dir) {
    if (!el || reduced()) return;
    const from = dir === "up" ? "translateY(14px)" : dir === "down" ? "translateY(-14px)" : `translateX(${(dir || 1) * 28}px)`;
    if (el._enter) el._enter.cancel();
    el._enter = el.animate([{ transform: from, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: OUT });
  }

  // ---- 10 Rows move to their new place when the order changes (FLIP) ----
  function flip(container, rowSel, keyAttr, change) {
    if (window.Sfx) window.Sfx.play("shuffle");
    if (!container || reduced()) return change();
    const before = new Map();
    container.querySelectorAll(rowSel).forEach((r) => before.set(r.getAttribute(keyAttr), r.getBoundingClientRect().top));
    change();
    const rows = Array.from(container.querySelectorAll(rowSel));
    rows.forEach((r, i) => {
      const old = before.get(r.getAttribute(keyAttr));
      if (old == null) {
        r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: Math.min(i, 12) * 12, easing: OUT, fill: "backwards" });
        return;
      }
      const dy = old - r.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) return;
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: SPRING });
    });
  }

  // ---- 08 A button turns into its result without jumping ----
  function swap(el, html) {
    if (!el) return null;
    const w = el.getBoundingClientRect().width;
    const tpl = document.createElement("template");
    tpl.innerHTML = html.trim();
    const next = tpl.content.firstElementChild;
    el.replaceWith(next);
    if (window.Sfx) window.Sfx.play("item");
    if (!reduced()) {
      const w2 = next.getBoundingClientRect().width;
      next.animate(
        [
          { width: `${w}px`, opacity: 0.4, overflow: "hidden", whiteSpace: "nowrap" },
          { width: `${w2}px`, opacity: 1, overflow: "hidden", whiteSpace: "nowrap" },
        ],
        { duration: 300, easing: SPRING }
      );
    }
    return next;
  }

  // ---- 13 Undo instead of an instant remove ----
  // Shows "<message>  Undo" at the bottom for a few seconds. The real change
  // happens when the time runs out (or the page is left); Undo cancels it.
  let current = null;
  function toast(message, { action = "Undo", ms = 6000, onAction, onExpire } = {}) {
    if (current) current.flush();
    const el = document.createElement("div");
    el.className = "mo-toast";
    el.setAttribute("role", "status");
    el.innerHTML = `<span class="mo-toast-msg"></span><button type="button" class="mo-toast-btn"></button><i class="mo-toast-bar" style="animation-duration:${ms}ms"></i>`;
    el.querySelector(".mo-toast-msg").textContent = message;
    el.querySelector(".mo-toast-btn").textContent = action;
    document.body.appendChild(el);
    if (!reduced()) el.animate([{ transform: "translate(-50%, 24px)", opacity: 0 }, { transform: "translate(-50%, 0)", opacity: 1 }], { duration: 260, easing: SPRING });
    let done = false;
    const close = () => {
      if (current === handle) current = null;
      if (reduced()) return el.remove();
      el.animate([{ opacity: 1 }, { transform: "translate(-50%, 16px)", opacity: 0 }], { duration: 180, easing: OUT, fill: "forwards" }).finished.then(
        () => el.remove(),
        () => el.remove()
      );
    };
    const finish = (undo) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      close();
      try {
        if (undo && window.Sfx) window.Sfx.play("undo");
        if (undo) onAction && onAction();
        else onExpire && onExpire();
      } catch (e) {
        /* keep the page working */
      }
    };
    const timer = setTimeout(() => finish(false), ms);
    el.querySelector(".mo-toast-btn").addEventListener("click", () => finish(true));
    const handle = { flush: () => finish(false), undo: () => finish(true) };
    current = handle;
    return handle;
  }
  function flushToast() {
    if (current) current.flush();
  }

  return { indicator, countIn, watchCounts, expand, collapse, enter, flip, swap, toast, flushToast, reduced };
})();
