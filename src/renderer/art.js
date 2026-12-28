// Shared illustrations for the v13 "Depth" design.
// One ink line (round caps, small gaps), flat solid + tint pairs, motion
// lines. Everything is inline SVG, so it scales, works offline and can
// animate. Decorative art is aria-hidden.

window.Art = (() => {
  const INK = "#17213A";
  const SK = {
    meaning: { solid: "#3D9BE9", tint: "#A9D3F7", soft: "#DCEEFD", label: "Meaning" },
    recall: { solid: "#F2704E", tint: "#FFB49E", soft: "#FFE4DB", label: "Recall" },
    use: { solid: "#22B07D", tint: "#8EE0C0", soft: "#D5F3E7", label: "Use" },
    spelling: { solid: "#8466E8", tint: "#C6B8F7", soft: "#E9E3FD", label: "Spelling" },
    listening: { solid: "#E5578C", tint: "#F5A9C4", soft: "#FCE0EA", label: "Listening" },
  };
  // Depth bands: surface (new) -> bedrock (mastered).
  const DEPTHS = [
    { id: "surface", label: "Surface", color: "#CFE8F5", text: INK, note: "new" },
    { id: "shallows", label: "Shallows", color: "#8CC6E6", text: INK, note: "days" },
    { id: "mid", label: "Mid-water", color: "#4A97C9", text: "#FFFFFF", note: "weeks" },
    { id: "deep", label: "Deep", color: "#24639B", text: "#FFFFFF", note: "a month" },
    { id: "bedrock", label: "Bedrock", color: "#123B66", text: "#FFFFFF", note: "mastered" },
  ];

  const sw = (w) => `stroke="${INK}" stroke-width="${w}" stroke-linecap="round"`;

  // v26: native pixel sprites (24 x 24) for the parts of the daily practice, drawn
  // pixel by pixel instead of a line drawing squeezed into pixels.
  // One letter per pixel; "." is empty. Colours: PX_PAL.
  const PX_PAL = {"K": "#17213A", "W": "#FFFFFF", "S": "#E6ECF3", "r": "#F2704E", "R": "#C9512F", "q": "#FFB49E", "Q": "#FFE4DB", "b": "#3D9BE9", "B": "#2373BD", "t": "#A9D3F7", "T": "#DCEEFD", "p": "#E5578C", "P": "#B83A6A", "m": "#F5A9C4", "g": "#22B07D", "G": "#16805A", "l": "#8EE0C0", "y": "#FFC23D", "o": "#D99A00", "Y": "#FFE3A1"};
  const PX = {
    recall: [
      "........................",
      "........................",
      "........................",
      "......KKKKKKKKKKKKK.....",
      "......KrrrrrrrrrrrK.....",
      "......KrrrrrrrrrrrK.....",
      "......KrrrrrrrrrrrK.....",
      ".KKKKKKRRRRRRRRRRRK.....",
      ".KrrrrKWWWWWWWWWWWK.....",
      ".KrrrrKWWWWWWWWWWWK.....",
      ".KqqqqKWKKKKKKKWWWK.....",
      ".KqqqqKWWWWWWWWWWWK.....",
      ".KqqqqKWSSSSSSSSSWK.....",
      ".KqqqqKWWWWWWWWWWKKK....",
      ".KqqqqKWSSSSSSWKKyyyKK..",
      ".KqqqqKWWWWWWWWKyWKWyK..",
      ".KqqqqKWWWWWWWKyWWKWWyK.",
      ".KqqqqKKKKKKKKKyWWKKKyK.",
      ".KqqqqqqqqqqqKKyWWWWWyK.",
      ".KqqqqqqqqqqqK.KyWWWyK..",
      ".KqqqqqqqqqqqK.KKyyyKK..",
      ".KKKKKKKKKKKKK...KKK....",
      "........................",
      "........................",
    ],
    meaning: [
      "........................",
      ".................y......",
      ".................y......",
      "................oyo.....",
      "......y.......yyyWyyy...",
      ".....yWy........oyo.....",
      "......y..........y......",
      ".................y......",
      "........................",
      "..KKKKKKKKKKKKKKKKKKKK..",
      "..KTTTTTTTTKKTTTTTTTTK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      "..KWbbbbbbWKKWttttttWK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      "..KWtttttWWKKWtttttWWK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      "..KWttttttWKKWttttttWK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      "..KWWWWWWWWKKWWWWWWWWK..",
      ".BKKKKKKKKKKKKKKKKKKKKB.",
      ".BBBBBBBBBBBBBBBBBBBBBB.",
      "..bbbbbbbbbbbbbbbbbbbb..",
      "........................",
    ],
    listening: [
      "........................",
      ".....KKKKKK.............",
      "...KKppppppKK...........",
      "..Kpp......ppK..........",
      ".Kp..........pK.........",
      ".Kp..........pK.........",
      ".Kp..........pK.........",
      ".Kp..........pK.........",
      "KKKKK......KKKKK........",
      "KmmpK......KpmmK........",
      "KmmpK......KpmmK........",
      "KmmpK......KpmmK........",
      "KmmpK....KKKKKKKKKKKKKKK",
      "KmmpK....KWWWWWWWWWWWWWK",
      "KKKKK....KlllllllllllllK",
      ".........KlGGGGGGGGGlllK",
      ".........KlllllllllllllK",
      ".........KlGGGGGGlGGlllK",
      ".........KlllllllllllllK",
      ".........KlllllllllllllK",
      ".........KKKKKKKKKKKKKKK",
      "...........KlK..........",
      "...........KK...........",
      "..........KK............",
    ],
    send: [
      "........................",
      "........................",
      "..KKKKKKKKKKKKKKK.......",
      ".KWWWWWWWWWWWWWWWK......",
      ".KWWWWWWWWWWWWWWWK......",
      ".KWSSSSSSSSSSSWWWK......",
      ".KWWWWWWWWWWWWWWWK......",
      ".KWSSSSSSSSWWWWWWK......",
      ".KWWWWWWWWWWWWWWWK......",
      ".KWWWWWWWWWWWWWWWK......",
      "..KKWWKKKKKKKKKKK.......",
      "...KWK..KKKKKKKKKKKKKK..",
      "...KK..KllllllllllllllK.",
      ".......KllllllllllGGllK.",
      ".......KlllllllllGGlllK.",
      ".......KlGGlllllGGllllK.",
      ".......KllGGlllGGlllllK.",
      ".......KlllGGlGGllllllK.",
      ".......KllllGGGlllllllK.",
      ".......KllllllllllllllK.",
      "........KKKKKKKKKKKllK..",
      "..................KllK..",
      "...................KlK..",
      "....................KK..",
    ],
  };

  // Draw a sprite as crisp SVG squares (runs of one colour in a row are merged).
  function sprite(kind, size) {
    const rows = PX[kind];
    size = Math.max(24, Math.round(size / 24) * 24); // whole pixels only (60 -> 72)
    let rects = "";
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; ) {
        const c = row[x];
        let e = x;
        while (e < row.length && row[e] === c) e++;
        if (c !== ".") rects += `<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${PX_PAL[c]}"/>`;
        x = e;
      }
    });
    return `<svg class="spot-sprite" width="${size}" height="${size}" viewBox="0 0 24 24" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
  }

  // Small illustration per skill (and a few states), 120x120 artboard.
  function spot(kind, size = 64, w = 2.8) {
    if (PX[kind]) return sprite(kind, size); // v26: hand-drawn pixel sprites
    const open = `<svg class="spot" width="${size}" height="${size}" viewBox="0 0 120 120" fill="none" aria-hidden="true">`;
    let body = "";
    switch (kind) {
      case "meaning":
        body = `<circle cx="44" cy="60" r="20" fill="${SK.meaning.tint}"/><circle cx="47" cy="63" r="17" fill="${SK.meaning.solid}"/>
          <circle cx="80" cy="60" r="20" ${sw(w)}/><path d="M44 32 Q62 14 80 32" ${sw(w)} stroke-dasharray="1 8"/>
          <path d="M22 98 H70 M80 98 H96" ${sw(w)}/>`;
        break;
      case "recall":
        body = `<path d="M12 92 Q24 86 36 92 T60 92 T84 92 T108 92" ${sw(w)}/><path d="M30 104 H62 M72 104 H80" ${sw(w)}/>
          <circle cx="64" cy="40" r="17" fill="${SK.recall.tint}"/><circle cx="67" cy="43" r="14" fill="${SK.recall.solid}"/>
          <path d="M56 64 V80 M68 66 V84" stroke="${SK.recall.solid}" stroke-width="${w}" stroke-linecap="round"/>
          <path d="M78 64 V74" stroke="${SK.recall.tint}" stroke-width="${w}" stroke-linecap="round"/>`;
        break;
      case "use":
        body = `<path d="M16 96 C30 70 44 100 58 78 S82 56 88 46" ${sw(w)}/><path d="M16 108 H44 M54 108 H60" ${sw(w)}/>
          <circle cx="92" cy="38" r="15" fill="${SK.use.tint}"/><circle cx="95" cy="41" r="12" fill="${SK.use.solid}"/>
          <path d="M74 28 L68 22 M84 20 L82 12" stroke="${SK.use.solid}" stroke-width="${w}" stroke-linecap="round"/>`;
        break;
      case "spelling":
        body = `<rect x="12" y="44" width="26" height="32" rx="7" ${sw(w)}/>
          <rect x="46" y="44" width="26" height="32" rx="7" fill="${SK.spelling.tint}"/><rect x="49" y="47" width="23" height="29" rx="6" fill="${SK.spelling.solid}"/>
          <rect x="80" y="44" width="26" height="32" rx="7" ${sw(w)} stroke-dasharray="7 5"/>
          <path d="M18 90 H32 M52 90 H66 M86 90 H100" ${sw(w)}/><path d="M93 52 V68" stroke="${SK.spelling.solid}" stroke-width="${w}" stroke-linecap="round"/>`;
        break;
      case "listening":
        body = `<circle cx="30" cy="60" r="15" fill="${SK.listening.tint}"/><circle cx="33" cy="63" r="12" fill="${SK.listening.solid}"/>
          <path d="M56 42 Q68 60 56 78" ${sw(w)}/><path d="M72 32 Q90 60 72 88" ${sw(w)} stroke-dasharray="44 9"/><path d="M88 22 Q112 60 88 98" ${sw(w)}/>`;
        break;
      case "depth":
        body = `<path d="M10 34 H50 M60 34 H110" stroke="#8CC6E6" stroke-width="${w}" stroke-linecap="round"/>
          <path d="M10 62 H34 M44 62 H110" stroke="#4A97C9" stroke-width="${w}" stroke-linecap="round"/>
          <path d="M10 98 H78 M88 98 H110" ${sw(w)}/><path d="M62 12 V20 M62 44 V50" stroke="#24639B" stroke-width="${w}" stroke-linecap="round"/>
          <circle cx="62" cy="80" r="11" fill="#8CC6E6"/><circle cx="64" cy="82" r="9" fill="#24639B"/>`;
        break;
      case "sun":
      default:
        body = `<path d="M30 74 A30 30 0 0 1 90 74 Z" fill="#FFE3A1"/><path d="M37 74 A23 23 0 0 1 83 74 Z" fill="#FFC23D"/>
          <path d="M10 74 H52 M62 74 H110" ${sw(w)}/><path d="M24 90 Q34 85 44 90 T64 90 M74 90 Q84 85 94 90" stroke="#4A97C9" stroke-width="${w}" stroke-linecap="round"/>
          <path d="M60 20 V30 M28 34 L34 41 M92 34 L86 41" ${sw(w)}/>`;
    }
    return open + body + "</svg>";
  }

  // The sea band across the top of the Today card (sun on the right).
  function seaBand(height = 150) {
    return `<svg class="sea-band" width="100%" height="${height}" viewBox="0 0 1000 150" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <circle class="sun-halo" cx="850" cy="96" r="62" fill="#FFE3A1"/>
      <path d="M796 96 A54 54 0 0 1 904 96 Z" fill="#FFC23D"/>
      <path d="M0 96 Q60 88 120 96 T240 96 T360 96 T480 96 T600 96 T720 96 T840 96 T960 96 T1080 96 V150 H0 Z" fill="#CFE8F5"/>
      <path d="M0 116 Q70 109 140 116 T280 116 T420 116 T560 116 T700 116 T840 116 T980 116 T1120 116 V150 H0 Z" fill="#8CC6E6"/>
      <path d="M0 134 Q80 128 160 134 T320 134 T480 134 T640 134 T800 134 T960 134 T1120 134 V150 H0 Z" fill="#4A97C9"/>
      <path d="M560 96 H760 M776 96 H790 M910 96 H990" ${sw(2.6)}/>
      <path d="M850 22 V32 M800 40 L807 47 M900 40 L893 47" ${sw(2.6)}/>
    </svg>`;
  }

  // Gentle waves along the bottom of the practice screen.
  function seaFloor() {
    return `<svg class="sea-floor" width="100%" height="110" viewBox="0 0 1280 110" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 34 Q80 26 160 34 T320 34 T480 34 T640 34 T800 34 T960 34 T1120 34 T1280 34 V110 H0 Z" fill="#E3F1FA"/>
      <path d="M0 64 Q90 56 180 64 T360 64 T540 64 T720 64 T900 64 T1080 64 T1260 64 T1440 64 V110 H0 Z" fill="#CFE8F5"/>
      <path d="M0 92 Q100 86 200 92 T400 92 T600 92 T800 92 T1000 92 T1200 92 T1400 92 V110 H0 Z" fill="#8CC6E6"/>
    </svg>`;
  }

  function chip(skill, text) {
    const s = SK[skill];
    if (!s) return "";
    return `<span class="skill-pill" style="background:${s.soft}"><span class="skill-dot" style="background:${s.solid}"></span>${text || s.label}</span>`;
  }

  /** A tick, drawn in pixels like the letters of the app. */
  function tick(size = 14, color = "currentColor") {
    return `<svg class="px-tick" width="${size}" height="${Math.round((size * 6) / 7)}" viewBox="0 0 7 6" shape-rendering="crispEdges" aria-hidden="true"><path fill="${color}" d="M6 0h1v2h-1v1h-1v1h-1v1h-1v1h-1v-1h-1v-1h-1v-2h1v1h1v1h1v-1h1v-1h1v-1h1z"/></svg>`;
  }

  return { SK, DEPTHS, spot, seaBand, seaFloor, chip, tick };
})();
