// v18e AI characters (with change animations) — small pixel-art creatures, one per AI.
// Each is an original character that takes its colours and mood from the
// company behind the AI (no company logos are drawn):
//   Claude      clay-orange owl (warm, bookish)
//   GPT         black cat with ChatGPT-green eyes and collar (minimal)
//   Gemini      blue and purple twins sharing a Google-colours scarf
//   DeepSeek    blue anglerfish with a glowing lure (seeks in the deep)
//   Grok        black alien with a white visor (stark, sci-fi)
//   Groq        orange chip-beetle with metal pins for legs (fast hardware)
//   OpenRouter  indigo octopus whose arms reach many places (routes to many models)
//   Custom      green turtle that carries its home with it (your own server)
//   Llama       cream llama with a Meta-blue blanket      (v29, by model)
//   Mistral     orange fox in the colours of the wind      (v29, by model)
//   Qwen        white-and-violet panda                     (v29, by model)
//   No model    an egg with eyes peeking out of the crack (nothing hatched yet)
// Inline SVG only: no image files, works offline.

window.Mascot = (function () {
  const INK = "#17213A";

  const PROVIDERS = {
    anthropic: {
      name: "Claude", eye: "#2B1D16", accent: "#D97757",
      pal: { a: "#D97757", b: "#A8502F", c: "#F6DCC2", f: "#E3B796", d: "#F2B33D", k: "#7A3E26", p: "#FFFFFF", r: "#3B5B8C" },
      grid: [
        "................",
        "..b..........b..",
        "..bb........bb..",
        "..aaaaaaaaaaaa..",
        ".aaaaaaaaaaaaaa.",
        ".accccaaaacccca.",
        ".acEEcaaaacEEca.",
        ".acEEcaddacEEca.",
        ".accccaddacccca.",
        ".aaaaaaaaaaaaaa.",
        ".baaccccccccaarr",
        ".bbacfccccfcabrp",
        ".bbaccfccfccabrp",
        "..bbaaaaaaaabbrr",
        "....kk....kk....",
        "................",
      ],
    },
    openai: {
      name: "GPT", eye: "#10A37F", closed: "#6B717B", accent: "#10A37F", bubble: true,
      pal: { a: "#16181C", h: "#3A3F47", n: "#5B616B", g: "#10A37F" },
      grid: [
        "................",
        "..a........a....",
        "..ah......ha....",
        "..aaaaaaaaaa....",
        ".aaaaaaaaaaaa...",
        ".aaEEaaaaEEaa...",
        ".aaEEaaaaEEaa...",
        ".aaaaaannaaaa...",
        "..aaaaaaaaaa....",
        "...gggggggg.....",
        "..aaaaaaaaaa..a.",
        ".aaaaaaaaaaaa..a",
        ".aaaaaaaaaaaa..a",
        ".aaaaaaaaaaaa.a.",
        "..aaaaaaaaaaaa..",
        "................",
      ],
    },
    google: {
      name: "Gemini", eye: "#0F1B3A", accent: "#4285F4",
      pal: { a: "#4285F4", h: "#8AB4F8", p: "#9B72CB", q: "#C9A9EE", r: "#EA4335", y: "#FBBC04", g: "#34A853", b: "#1A73E8" },
      grid: [
        "................",
        "................",
        "................",
        "..aaaa....pppp..",
        ".ahaaaa..pqpppp.",
        ".aEaaEa..pEppEp.",
        ".aEaaEa..pEppEp.",
        ".aaaaaa..pppppp.",
        ".rryyggbbrryygg.",
        ".aaaaaa..pppppp.",
        ".aaaaaa..pppppp.",
        ".aaaaaa..pppppp.",
        "..aaaa....pppp..",
        "..r..y....g..b..",
        "................",
        "................",
      ],
    },
    deepseek: {
      name: "DeepSeek", eye: "#0E1430", accent: "#4D6BFE",
      pal: { a: "#4D6BFE", b: "#3049C9", c: "#A9B8FF", d: "#3049C9", k: "#101848", o: "#9FB4FF", y: "#FFE066", q: "rgba(255,224,102,.35)" },
      think: { y: "#FFF6B8", q: "rgba(255,230,120,.7)" },
      grid: [
        ".........qyyq...",
        ".........qyyq...",
        ".........d....o.",
        "........d....o..",
        ".....aaaaaa.....",
        "...aaaaaaaaaa...",
        "..aaEEaaaaEEaa..",
        ".baaEEaaaaEEaab.",
        "bbaaaaaaaaaaaabb",
        "bbaaakkkkkkaaabb",
        ".baaaakkkkaaaab.",
        "..aaccccccccaa..",
        "...aaaaaaaaaa...",
        "....bb....bb....",
        "................",
        "................",
      ],
    },
    xai: {
      name: "Grok", eye: "#F4F4F4", closed: "#8A8F98", accent: "#5B616B",
      pal: { a: "#1C1C1E", h: "#3A3A3F", t: "#EDE6D6", u: "#C9A86A" },
      grid: [
        "................",
        "....aaaaaaaa....",
        "..ahhaaaaaaaaa..",
        ".ahaaaaaaaaaaaa.",
        ".aaaaaaaaaaaaaa.",
        ".aaEEEaaaaEEEaa.",
        ".aaEEEaaaaEEEaa.",
        "..aaaaaaaaaaaa..",
        "...aaaaaaaaaa...",
        ".....aaaaaa.....",
        "......aaaa......",
        "....tuaaaaaa....",
        "...atuaaaaaa.a..",
        "....tua..aa.....",
        "....tu..........",
        "................",
      ],
    },
    groq: {
      name: "Groq", eye: "#FFFFFF", accent: "#F55036",
      pal: { a: "#F55036", b: "#C2381F", h: "#FF8A6B", k: "#1F1F23", p: "#A6AEB8", g: "#F7C948" },
      grid: [
        "................",
        "....k......k....",
        ".....k....k.....",
        "......kkkk......",
        ".....kEkkEk.....",
        ".....kkkkkk.....",
        "....aaabbaaa....",
        "...ahhabbaaaa...",
        ".ppahaabbaaaapp.",
        "...aaaabbagaa...",
        ".ppaaaabbaggapp.",
        "...aaaabbgaaa...",
        ".ppaaaabbagaapp.",
        "....aaabbaaa....",
        ".....aabbaa.....",
        "................",
      ],
    },
    openrouter: {
      name: "OpenRouter", eye: "#FFFFFF", accent: "#6566F1", signal: true,
      pal: { a: "#6566F1", h: "#A5A6FA", b: "#4B4CC4", n: "#C7C8FB" },
      think: { n: "#FBBF24" },
      grid: [
        "................",
        ".....aaaaaa.....",
        "...aaaaaaaaaa...",
        "..aaaaaaaaaaaa..",
        "..ahaaaaaaaaaa..",
        "..aaEEaaaaEEaa..",
        "..aaEEaaaaEEaa..",
        "..aaaaaaaaaaaa..",
        "...aaaaaaaaaa...",
        "..abaaaaaaaaba..",
        ".aa.aa.aa.aa.aa.",
        ".a..a..aa..a..a.",
        "a....a.aa.a....a",
        "n....n.nn.n....n",
        "................",
        "................",
      ],
    },
    custom: {
      name: "Custom server", eye: "#14241C", accent: "#1E9E6E",
      pal: { s: "#A3D977", b: "#15784F", c: "#2FBF85" },
      grid: [
        "................",
        ".....ssssss.....",
        "....ssssssss....",
        "....sEEssEEs....",
        "....ssssssss....",
        "..ss.bbbbbb.ss..",
        "...bccbbbbccb...",
        "..bcccbccbcccb..",
        "..bccbccccbccb..",
        "..bcccbccbcccb..",
        "...bccbbbbccb...",
        "..ssbbbbbbbbss..",
        ".......ss.......",
        "................",
        "................",
        "................",
      ],
    },
    // v29: characters for model families that are often reached through a
    // gateway or a custom server (the mascot follows the MODEL, not the server).
    meta: {
      name: "Llama", eye: "#1C2B4A", accent: "#0866FF",
      pal: { w: "#F3E9D7", a: "#C9B79C", n: "#8C7A62", b: "#0866FF", h: "#7FB0FF", k: "#5A4A3A" },
      grid: [
        "................",
        "...a....a.......",
        "...aa..aa.......",
        "..wwwwwwww......",
        "..wEEwwEEw......",
        "..wEEwwEEw......",
        "..wwwnnwww......",
        "...wwwwww.......",
        "...wwwww........",
        "...wwwwwwwwwwww.",
        "..wwwwwwwwwwwwww",
        "..bbbbbbbbbbbbbb",
        "..bhbbhbbhbbhbbb",
        "..wwwwwwwwwwwwww",
        "...kk.kk...kk.kk",
        "................",
      ],
    },
    mistral: {
      name: "Mistral", eye: "#2B1A10", accent: "#FA520F",
      pal: { a: "#FA520F", c: "#FFF3E6", k: "#2B1A10", r: "#E10500", o: "#FF8205", y: "#FFD800" },
      grid: [
        "................",
        "..a..........a..",
        "..aa........aa..",
        "..aaaaaaaaaaaa..",
        ".aaaaaaaaaaaaaa.",
        ".aaEEaaaaaaEEaa.",
        ".aaEEaaaaaaEEaa.",
        ".acccaaaaaaccca.",
        "..ccccckkccccc..",
        "...cccccccccc...",
        "....rrrrrrrr....",
        "...oooooooooo...",
        "...yyyyyyyyyy...",
        "...rrr....rrr...",
        "................",
        "................",
      ],
    },
    qwen: {
      name: "Qwen", eye: "#14123A", accent: "#615CED",
      pal: { a: "#D9D5FF", p: "#615CED", k: "#2A2560" },
      grid: [
        "................",
        "..pp........pp..",
        "..ppaaaaaaaapp..",
        "...aaaaaaaaaa...",
        "..aaaaaaaaaaaa..",
        "..apEEaaaaEEpa..",
        "..apEEaaaaEEpa..",
        "..aaaaakkaaaaa..",
        "...aaaaaaaaaa...",
        "....pppppppp....",
        "...ppaaaaaapp...",
        "..ppaaaaaaaapp..",
        "..ppaaaaaaaapp..",
        "...ppp....ppp...",
        "................",
        "................",
      ],
    },
    none: {
      name: "No model", eye: "#3A4558", accent: "#8C98A9",
      pal: { e: "#D5DCE4", f: "#B7C1CE", k: "#7D8899", w: "#FFFFFF" },
      grid: [
        "................",
        "......eeee......",
        ".....eweeee.....",
        "....eweeeeee....",
        "...eeekeeeeee...",
        "...eekekeekee...",
        "..eeeeeekkekee..",
        "..eeeeeeeeeeee..",
        "..eeeEeeeeEeee..",
        "..eeeEeeeeEeee..",
        "..feeeeeeeeeef..",
        "...ffeeeeeeff...",
        "....ffffffff....",
        "................",
        "................",
        "................",
      ],
    },
  };

  // v35: the app's own AI. When it uses a model without a character of its own,
  // the server's turtle stands in, so the egg always means "no AI yet".
  PROVIDERS.vomemocab = Object.assign({}, PROVIDERS.custom, { name: "Vomemocab AI" });

  function get(id) {
    return PROVIDERS[id] || PROVIDERS.none;
  }

  // Offline colours: each colour turned into a soft blue-grey of similar lightness.
  function grey(col) {
    const m = /^#([0-9a-f]{6})$/i.exec(col);
    if (!m) return "rgba(160,170,184,.35)";
    const n = parseInt(m[1], 16);
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    const v = Math.round(118 + lum * 110);
    return `rgb(${v - 8},${v},${v + 12})`;
  }

  // Bounding box of the drawn cells, so every sprite stands centred on the same ground.
  function box(grid) {
    let minR = 99, maxR = -1, minC = 99, maxC = -1;
    grid.forEach((row, r) => [...row].forEach((ch, c) => {
      if (ch !== ".") { minR = Math.min(minR, r); maxR = Math.max(maxR, r); minC = Math.min(minC, c); maxC = Math.max(maxC, c); }
    }));
    return { minR, maxR, minC, maxC, dx: Math.round(8 - (minC + maxC + 1) / 2), dy: 14 - maxR };
  }

  // Merge runs of the same colour on a row into one rect (fewer seams, smaller SVG).
  function rects(cells) {
    const rows = {};
    cells.forEach(([x, y, f]) => ((rows[y] = rows[y] || []).push([x, f])));
    let out = "";
    for (const y in rows) {
      const r = rows[y].sort((a, b) => a[0] - b[0]);
      let i = 0;
      while (i < r.length) {
        let j = i;
        while (j + 1 < r.length && r[j + 1][0] === r[j][0] + 1 && r[j + 1][1] === r[i][1]) j++;
        out += `<rect x="${r[i][0]}" y="${y}" width="${j - i + 1}" height="1.05" fill="${r[i][1]}"/>`;
        i = j + 1;
      }
    }
    return out;
  }

  // All pixels of one character in one state.
  function cells(p, st) {
    const off = st === "offline";
    const pal = Object.assign({}, p.pal, st === "thinking" ? p.think : null);
    const colour = (ch) => (off ? grey(pal[ch]) : pal[ch]);
    const b = box(p.grid);
    const body = [], open = [], closed = [], eyeCells = [];
    p.grid.forEach((row, r) => [...row].forEach((ch, c) => {
      const x = c + b.dx, y = r + b.dy;
      if (ch === ".") return;
      if (ch === "E") {
        eyeCells.push([x, y]);
        const below = (p.grid[r + 1] || "")[c] === "E";
        open.push([x, y, off ? grey(p.eye) : p.eye]);
        // closed eyes: only the bottom row of each eye, drawn as a dark line
        if (!below) closed.push([x, y, off ? "#5B6577" : p.closed || INK]);
        // the skin behind the eye shows when it blinks
        const left = p.grid[r][c - 1], right = p.grid[r][c + 1];
        const skin = left && left !== "E" && left !== "." ? left : right;
        if (skin && skin !== "E" && skin !== ".") body.push([x, y, colour(skin)]);
        return;
      }
      body.push([x, y, colour(ch)]);
    }));
    return { b, body, open, closed, eyeCells };
  }

  // Happy "^ ^" eyes for the moment a job finishes.
  function happyEyes(eyeCells, col) {
    const key = (x, y) => x + "," + y;
    const left = new Set(eyeCells.map(([x, y]) => key(x, y)));
    const out = [];
    for (const [sx, sy] of eyeCells) {
      if (!left.has(key(sx, sy))) continue;
      const stack = [[sx, sy]], blk = [];
      left.delete(key(sx, sy));
      while (stack.length) {
        const [x, y] = stack.pop();
        blk.push([x, y]);
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (left.has(key(nx, ny))) { left.delete(key(nx, ny)); stack.push([nx, ny]); }
        }
      }
      const minX = Math.min(...blk.map((c) => c[0])), maxX = Math.max(...blk.map((c) => c[0]));
      const minY = Math.min(...blk.map((c) => c[1]));
      for (let x = minX; x <= maxX; x++) out.push([x, minY, col]);
      out.push([minX - 1, minY + 1, col], [maxX + 1, minY + 1, col]);
    }
    return out;
  }

  /**
   * SVG for one character.
   * @param {string} providerId
   * @param {"idle"|"thinking"|"offline"} state
   * @param {""|"wake"|"work"|"done"|"sleep"|"sleep2"|"swap"} [trans]  one-off change animation
   */
  function svg(providerId, state, trans) {
    const p = get(providerId);
    const st = state || "idle";
    const off = st === "offline";
    const t = trans || "";
    const c = cells(p, st);
    const b = c.b;
    const top = b.minR + b.dy;
    const w = b.maxC - b.minC + 1;
    const ground = `<rect class="px-ground" x="${8 - Math.round((w - 2) / 2)}" y="15.2" width="${w - 2}" height="1" fill="${INK}" opacity=".1"/>`;
    let dots = st === "thinking" && !p.bubble
      ? `<g fill="${p.accent}">${[0, 2, 4].map((k, i) => `<rect class="px-dot px-dot${i + 1}" x="${11 + k}" y="${top - 3}" width="1.3" height="1.3"/>`).join("")}</g>`
      : "";
    if (p.bubble && !off) {
      // a little chat bubble; its dots tick while the AI writes
      const y0 = top - 6;
      dots = `<g class="px-bubble">
        <rect x="10" y="${y0}" width="7" height="4" fill="${INK}"/><rect x="11" y="${y0 + 1}" width="5" height="2" fill="#FFFFFF"/>
        <rect x="11" y="${y0 + 4}" width="1" height="1" fill="${INK}"/>
        <g fill="${st === "thinking" ? p.accent : "#B9C1CC"}">${[0, 1.7, 3.4].map((k, i) => `<rect class="${st === "thinking" ? `px-dot px-dot${i + 1}` : ""}" x="${11.3 + k}" y="${y0 + 1.5}" width="1" height="1"/>`).join("")}</g></g>`;
    }
    if (p.signal) {
      const col = off ? "#B7C1CE" : st === "thinking" ? "#FBBF24" : "#A5A6FA";
      const cls = st === "thinking" ? "px-dot px-dot" : "";
      dots += `<g fill="${col}"><rect class="${cls ? cls + 1 : ""}" x="7" y="${top - 2}" width="2" height="1"/>
        <g class="${cls ? cls + 2 : ""}"><rect x="5" y="${top - 3}" width="1" height="1"/><rect x="10" y="${top - 3}" width="1" height="1"/><rect x="6" y="${top - 4}" width="4" height="1"/></g></g>`;
    }
    const z = off
      ? `<g class="px-zin"><g class="px-z" fill="#8C98A9"><rect x="13" y="${top - 5}" width="4" height="1"/><rect x="15" y="${top - 4}" width="1" height="1"/><rect x="14" y="${top - 3}" width="1" height="1"/><rect x="13" y="${top - 2}" width="4" height="1"/></g></g>`
      : "";
    const eyes = off
      ? `<g class="eyes">${rects(c.closed)}</g>`
      : `<g class="eyes"><g class="eyes-open">${rects(c.open)}</g><g class="eyes-closed">${rects(c.closed)}</g></g>`;

    // ---- one-off change animations ----
    let inner = "", fx = "";
    if (t === "wake") {
      // grey drains away from the bottom up, an "!" pops, gold twinkles
      const g = cells(p, "offline");
      inner = `<g class="px-drain-up">${rects(g.body)}${rects(g.closed)}</g>`;
      fx = `<g class="px-bang" fill="${p.accent === "#E8E8E8" ? INK : p.accent}"><rect x="1" y="${top - 5}" width="1" height="3"/><rect x="1" y="${top - 1}" width="1" height="1"/></g>
        <g fill="#FBBF24">${[[-1, 3], [16, 2], [0, 9], [15, 10]].map(([x, y], i) => `<rect class="px-twinkle px-tw${i + 1}" x="${x}" y="${top + y}" width="1" height="1"/>`).join("")}</g>`;
    } else if (t === "sleep" || t === "sleep2") {
      // colour drains from the top down
      const g = cells(p, "idle");
      inner = `<g class="px-drain-down">${rects(g.body)}${rects(g.open)}</g>`;
    } else if (t === "done") {
      // little jump, ^ ^ eyes, confetti and a tick
      inner = `<g class="px-happy">${rects(happyEyes(c.eyeCells, p.closed || INK))}</g>`;
      const cols = [p.accent === "#5B616B" ? "#9AA3AE" : p.accent, "#FBBF24", "#FF6B8B", "#4FD1C5"];
      const bits = [[-7, -5], [-4, -8], [0, -9], [4, -8], [7, -5], [-9, -1], [9, -1], [-5, -3], [5, -3], [2, -6]];
      fx = `<g class="px-confetti">${bits.map(([dx, dy], i) => `<rect x="8" y="${top + 3}" width="1" height="1" fill="${cols[i % 4]}" style="--dx:${dx}px;--dy:${dy}px"/>`).join("")}</g>`;
      const cx = p.bubble ? 2 : p.signal ? 10 : 4, cy = top - 8;
      fx += `<g class="px-check" fill="#22B07D">${[[6, 0], [5, 1], [6, 1], [0, 2], [4, 2], [5, 2], [0, 3], [1, 3], [3, 3], [4, 3], [1, 4], [2, 4], [3, 4], [2, 5]].map(([x, y]) => `<rect x="${cx + x}" y="${cy + y}" width="1" height="1.05"/>`).join("")}</g>`;
    } else if (t === "work" || t === "swap") {
      fx = `<g class="px-puff" fill="#C3CBD5"><rect x="2" y="14" width="1" height="1" style="--dx:-2px"/><rect x="13" y="14" width="1" height="1" style="--dx:2px"/><rect x="1" y="13" width="1" height="1" style="--dx:-2px"/><rect x="14" y="13" width="1" height="1" style="--dx:2px"/></g>`;
    }
    const tcls = t ? ` mascot--t-${t === "sleep2" ? "sleep mascot--t-shake" : t}` : "";
    return `
      <svg class="mascot mascot--${st}${tcls} mascot-${providerId in PROVIDERS ? providerId : "none"}" viewBox="-3 -6 22 22" shape-rendering="crispEdges" aria-hidden="true" focusable="false">
        ${ground}
        <g class="px-trans"><g class="px-sprite"${off ? ' opacity=".9"' : ""}>${rects(c.body)}${eyes}${inner}</g></g>
        ${dots}${z}${fx}
      </svg>`;
  }

  function label(providerId) {
    return get(providerId).name;
  }

  // Draw a character into an element. When the AI or its state changed since the
  // last draw, a short one-off animation plays for that change:
  //   not connected -> connected   wake   (colour fills in, "!" and a hop)
  //   ready -> working             work   (crouch and spring)
  //   working -> ready             done   (jump, ^ ^ eyes, confetti, a tick)
  //   ready -> not connected       sleep  (colour drains, "z" appears)
  //   working -> not connected     sleep2 (a shake first, then sleep)
  //   another AI selected          swap   (the new character drops in)
  // Returns false when nothing changed (so nothing is redrawn).
  // plain: no celebration at the end (background work, or another AI goes on).
  function paint(el, providerId, state, plain) {
    const prevP = el.dataset.mprov, prevS = el.dataset.mstate;
    let trans = "";
    if (prevS) {
      if (prevS === state && prevP === providerId) return false;
      if (prevP !== providerId && state !== "offline") trans = "swap";
      else if (prevS === "offline") trans = "wake";
      else if (state === "offline") trans = prevS === "thinking" ? "sleep2" : "sleep";
      else if (prevS === "idle" && state === "thinking") trans = "work";
      else if (prevS === "thinking" && state === "idle") trans = plain ? "" : "done";
    }
    el.dataset.mprov = providerId;
    el.dataset.mstate = state;
    el.innerHTML = svg(providerId, state, trans);
    return true;
  }

  let lastProvider = "none";
  // The current AI's character in a given state, for "the AI is writing…" screens.
  function current(state, size) {
    const px = size || 56;
    return `<span class="mascot-wait" data-mprov="${lastProvider}" data-mstate="${state || "thinking"}" style="width:${px}px;height:${px}px">${svg(lastProvider, state || "thinking")}</span>`;
  }
  // The pictures on "please wait" screens follow the AI that is asked now.
  function follow(id) {
    lastProvider = id;
    document.querySelectorAll(".mascot-wait[data-mprov]").forEach((el) => {
      if (el.dataset.mprov === id) return;
      el.dataset.mprov = id;
      el.innerHTML = svg(id, el.dataset.mstate);
    });
  }
  function show(modelId) {
    const id = familyOf(modelId);
    if (id) follow(id);
  }

  /**
   * Paint both characters from the current app state.
   * @param {{providerId?:string, modelId?:string, connected:boolean, working:boolean, detail?:string}} s
   */
  // v29: which character to show is decided by the MODEL, so a gateway or a
  // custom server that offers many companies' models shows the right one
  // ("anthropic/claude-3.5-sonnet" → Claude, "llama-3.1-70b" → Llama). A model
  // the app does not recognise keeps the character of the server it came from.
  function familyOf(modelId) {
    const m = String(modelId || "").toLowerCase();
    if (!m) return null;
    if (/claude|anthropic/.test(m)) return "anthropic";
    if (/gemini|gemma|(^|\/)google\//.test(m)) return "google";
    if (/deepseek/.test(m)) return "deepseek";
    if (/grok|(^|\/)x-?ai\//.test(m)) return "xai";
    if (/llama|(^|\/)meta[-/]/.test(m)) return "meta";
    if (/mistral|mixtral|codestral|ministral|pixtral|magistral|devstral|voxtral/.test(m)) return "mistral";
    if (/qwen|qwq/.test(m)) return "qwen";
    if (/(^|[\/:])(gpt|chatgpt|o1|o3|o4|davinci|openai)([-.:/_]|$)|(^|\/)openai\//.test(m)) return "openai";
    return null;
  }
  function characterFor(providerId, modelId) {
    return familyOf(modelId) || providerId || "none";
  }

  function update(s) {
    const providerId = s.connected || s.providerId ? characterFor(s.providerId, s.modelId) || "none" : "none";
    follow(providerId);
    const state = !s.connected ? "offline" : s.working ? "thinking" : "idle";
    const mini = document.getElementById("mascot-mini");
    if (mini) {
      paint(mini, providerId, state, s.plain);
      mini.title = s.modelId ? `${label(providerId)} — ${s.modelId}` : "No AI model selected";
    }
    const float = document.getElementById("mascot-float");
    if (float) {
      const hidden = localStorage.getItem("mascotFloating") !== "on";
      float.style.display = hidden ? "none" : "";
      if (!float.querySelector(".mascot-float-art")) {
        float.innerHTML = `<span class="mascot-float-art"></span><div class="mascot-badge"></div>`;
      }
      paint(float.querySelector(".mascot-float-art"), providerId, state, s.plain);
      float.querySelector(".mascot-badge").innerHTML = `
          <div class="mascot-name">${escapeHtml(label(providerId))}</div>
          <div class="mascot-model">${escapeHtml(s.modelId || "not connected")}</div>
          ${s.detail ? `<div class="mascot-detail">${escapeHtml(s.detail)}</div>` : ""}`;
    }
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // v23: the thinking character with a line of text, for short waits inside a
  // card ("Checking your sentence…"), so a wait never looks like a freeze.
  function wait(msg, size) {
    return `<div class="ai-wait ai-wait-inline" role="status" aria-live="polite">${current("thinking", size || 44)}<p>${escapeHtml(msg || "Thinking…")}</p></div>`;
  }

  function setProvider(id, modelId) {
    if (id) lastProvider = characterFor(id, modelId);
  }

  return { svg, paint, label, update, show, current, wait, setProvider, familyOf, active: () => lastProvider, PROVIDERS };
})();
