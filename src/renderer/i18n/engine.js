// v27: app-language engine, shared by the screens (window.I18N) and the main
// process (require). A dictionary is { exact: {english: translated},
// patterns: {english with {x}: translated} }. {n} in a key stands for any
// number; {x} for any text. A translation may use {1}, {2}… to reorder the
// pieces, or {x}/{n} to keep their order.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.I18nEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const NUM = /\d+(?:[.,:]\d+)*/g;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function compile(dict) {
    const exact = new Map();
    for (const [k, v] of Object.entries((dict && dict.exact) || {})) if (v) exact.set(k, v);
    const pats = [];
    for (const [k, v] of Object.entries((dict && dict.patterns) || {})) {
      if (!v) continue;
      const parts = k.split(/(\{x\}|\{n\})/);
      const re = new RegExp(
        "^" + parts.map((p) => (p === "{x}" ? "(.+?)" : p === "{n}" ? "(\\d+(?:[.,:]\\d+)*)" : esc(p))).join("") + "$",
        "s"
      );
      const lit = parts.filter((p) => p && p !== "{x}" && p !== "{n}").sort((a, b) => b.length - a.length)[0] || "";
      const litLen = parts.filter((p) => p !== "{x}" && p !== "{n}").join("").trim().length;
      pats.push({ re, out: v, lit, len: k.length, litLen });
    }
    pats.sort((a, b) => b.len - a.len); // most specific first
    return { exact, pats };
  }

  function fill(out, groups, sub) {
    let i = 0;
    return out.replace(/\{(\d+|x|n)\}/g, (m, k) => {
      const g = /^\d+$/.test(k) ? groups[Number(k) - 1] : groups[i++];
      return g == null ? "" : sub(g);
    });
  }

  function make(dict) {
    const c = compile(dict);
    function one(text, deep) {
      const n = text.replace(/\s+/g, " ").trim();
      if (!n) return null;
      if (c.exact.has(n)) return c.exact.get(n);
      const nums = [];
      const k = n.replace(NUM, (m) => (nums.push(m), "{n}"));
      if (nums.length && c.exact.has(k)) return fill(c.exact.get(k), nums, (g) => g);
      // A piece that is a list: "meaning, recall, use"
      if (deep && n.includes(", ")) {
        const list = n.split(", ");
        if (list.every((x) => c.exact.has(x))) return list.map((x) => c.exact.get(x)).join(", ");
      }
      if (deep > 1) return null; // a pattern piece may match one more pattern, no deeper
      for (const p of c.pats) {
        if (p.lit && !n.includes(p.lit)) continue;
        const m = p.re.exec(n);
        if (!m) continue;
        // A pattern with little fixed text ("{x} of {x}") must not swallow a
        // whole English sentence: its pieces must be short or numbers.
        if (p.litLen < 12) {
          const free = m.slice(1).filter((g) => !/^[\d.,:%\s/]+$/.test(g)).join("").length;
          if (free > Math.max(24, p.litLen * 2)) continue;
        }
        return fill(p.out, m.slice(1), (g) => {
          const r = one(g, deep + 1);
          return r == null ? g : /^\s*/.exec(g)[0] + r + /\s*$/.exec(g)[0]; // keep the spaces around a piece
        });
      }
      return null;
    }
    // Multi-line text (dialogs): translate line by line, keeping bullets.
    function t(text) {
      if (text == null || text === "") return text;
      const s = String(text);
      const whole = one(s, 0);
      if (whole != null) {
        const lead = /^\s*/.exec(s)[0], trail = /\s*$/.exec(s)[0];
        return lead.replace(/\n\s*/g, " ") === lead ? lead + whole + trail : " " + whole + " ";
      }
      if (s.includes("\n") && s.trim().includes("\n")) {
        return s
          .split("\n")
          .map((line) => {
            const m = /^(\s*(?:[•\-–]\s+)?)(.*?)(\s*)$/.exec(line);
            const r = m[2] ? one(m[2], 0) : null;
            return r ? m[1] + r + m[3] : line;
          })
          .join("\n");
      }
      return s;
    }
    t.has = (text) => one(String(text || ""), 0) != null;
    return t;
  }

  return { make };
});
