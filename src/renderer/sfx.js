// v25 — Sounds and music in the style of the pixel skin: an 8-bit console.
// Pulse waves (12.5%, 25%, 50%), a triangle bass, 1-bit noise drums, and a
// volume that steps 60 times a second like an old sound chip. No speech.
//
// Short sound effects follow every action (clicks, tabs, toggles, answers,
// saving, errors, finished AI work), and short original chiptune pieces play
// at the big moments (opening the app, starting and finishing a practice,
// an exam ready or marked, a mistake fixed).
//
// Everything is made by the computer as it plays (no files) and goes through
// one volume control. Settings live in localStorage ("vmcSound"). While a
// word's pronunciation is playing, sounds are much quieter and music waits.
window.Sfx = (() => {
  const KEY = "vmcSound";
  const DEFAULTS = { fx: true, music: true, typing: true, waiting: true, volume: 0.5 };
  let prefs = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    prefs = { ...DEFAULTS, fx: saved.fx !== false, music: saved.music !== false, typing: saved.typing !== false, waiting: saved.waiting !== false, volume: typeof saved.volume === "number" ? saved.volume : DEFAULTS.volume };
  } catch (e) {
    /* defaults */
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch (e) {
      /* not kept, still works */
    }
  };

  // v49: a phone (and a browser page) makes no sound while it is not on the
  // screen. On the PC, sounds from the tray stay: a word sent to the Inbox, an
  // exam that is ready.
  const web = !!(window.api && window.api.isWeb);
  const away = () => web && document.visibilityState !== "visible";

  let ctx = null;
  let master = null;
  let waves = {};
  let noiseBuf = null;
  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      waves = {};
      noiseBuf = null;
      connect();
    }
    if (ctx.state !== "running") ctx.resume().catch(() => {}); // "suspended", or "interrupted" on the iPhone
    return ctx;
  }

  function connect() {
    master = ctx.createGain();
    master.gain.value = prefs.volume;
    // A soft low-pass takes the harsh edge off, like a TV speaker.
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 7000;
    master.connect(lp);
    lp.connect(ctx.destination);
  }

  // v44: a sound belongs to its moment. A phone lets no sound out before the
  // first touch, and stops the output while the app is in the background. What
  // is asked for meanwhile was kept and came out together, much too late (with
  // the first letter typed). Now it plays if the output is ready within `late`
  // seconds, and otherwise not at all.
  function inTime(late, fn) {
    if (away() || !ac()) return false;
    if (ctx.state === "running") {
      fn();
      return true;
    }
    const mine = ctx;
    const asked = performance.now();
    ctx
      .resume()
      .then(() => ctx === mine && !away() && ctx.state === "running" && performance.now() - asked < late * 1000 && fn())
      .catch(() => {});
    return true;
  }

  // The output is opened by the first touch or key, wherever it is, so that the
  // sound of that very action is on time. After a pause in the background an
  // iPhone sometimes says "running" although its clock stands still: then a new
  // output is made.
  let clock = null; // { t, at }: the output's time, and when it was read
  function awake() {
    if (!prefs.fx && !prefs.music) return;
    const now = performance.now();
    if (ctx && ctx.state === "running" && clock && clock.ctx === ctx && now - clock.at > 300 && ctx.currentTime === clock.t) {
      const old = ctx;
      ctx = null;
      bus = null;
      musicUntil = 0;
      old.close().catch(() => {});
    }
    if (ac()) clock = { ctx, t: ctx.currentTime, at: now };
  }
  for (const ev of ["pointerdown", "touchend", "pointerup", "click", "keydown"]) window.addEventListener(ev, awake, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    if (away()) hush();
    else if (document.visibilityState === "visible" && ctx) awake();
  });
  // Everything that is playing or about to play ends here, a spoken word too.
  function hush() {
    if (window.Pron && window.Pron.stop) window.Pron.stop();
    if (!ctx) return;
    master.disconnect();
    connect();
    bus = null;
    musicUntil = 0;
    ctx.suspend().catch(() => {});
  }

  // Pulse waves with the classic duty cycles.
  function pulse(duty) {
    if (waves[duty]) return waves[duty];
    const n = 64;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let k = 1; k < n; k++) im[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    waves[duty] = ctx.createPeriodicWave(re, im);
    return waves[duty];
  }
  // 1-bit noise like the noise channel of an old console.
  function noise() {
    if (noiseBuf) return noiseBuf;
    const len = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    let lfsr = 1;
    let v = 1;
    const hold = Math.max(1, Math.round(ctx.sampleRate / 16000));
    for (let i = 0; i < len; i++) {
      if (i % hold === 0) {
        const bit = (lfsr ^ (lfsr >> 1)) & 1;
        lfsr = (lfsr >> 1) | (bit << 14);
        v = lfsr & 1 ? 1 : -1;
      }
      d[i] = v;
    }
    return noiseBuf;
  }

  // Volume steps at 60 Hz with 15 levels, like an old sound chip.
  function stepEnv(g, t, dur, vol, sustain = 0) {
    const frames = Math.max(1, Math.round(dur * 60));
    g.gain.setValueAtTime(vol, t);
    for (let f = 1; f <= frames; f++) {
      const lv = sustain + (1 - sustain) * (1 - f / frames);
      g.gain.setValueAtTime((vol * Math.round(lv * 15)) / 15, t + f / 60);
    }
    g.gain.setValueAtTime(0, t + dur + 1 / 60);
  }

  const NOTE = (name) => {
    const m = /^([A-G])(#?)(\d)$/.exec(name);
    const base = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1]] + (m[2] ? 1 : 0) + (Number(m[3]) - 4) * 12;
    return 440 * Math.pow(2, base / 12);
  };
  const f = (x) => (typeof x === "number" ? x : NOTE(x));

  // One note: { n: "C5" | Hz, at: s, d: s, v: 0..1, w: "p12"|"p25"|"p50"|"tri"|"noise", to: slide target, vib: Hz depth, sus: 0..1 }
  function tone(t0, o, gainScale, dest) {
    const t = t0 + (o.at || 0);
    const d = o.d || 0.08;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(dest || master);
    const vol = (o.v == null ? 0.3 : o.v) * gainScale * 2.4; // effects at a comfortable level
    stepEnv(g, t, d, vol, o.sus || 0);
    if (o.w === "noise") {
      const src = ctx.createBufferSource();
      src.buffer = noise();
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(f(o.n || 2000), t);
      if (o.to) bp.frequency.exponentialRampToValueAtTime(f(o.to), t + d);
      bp.Q.value = 0.8;
      src.connect(bp);
      bp.connect(g);
      src.start(t);
      src.stop(t + d + 0.05);
      return;
    }
    const osc = ctx.createOscillator();
    if (o.w === "tri") osc.type = "triangle";
    else osc.setPeriodicWave(pulse(o.w === "p12" ? 0.125 : o.w === "p25" ? 0.25 : 0.5));
    const hz = f(o.n);
    osc.frequency.setValueAtTime(hz, t);
    if (o.to) {
      // Pitch slides move in 60 Hz steps too.
      const to = f(o.to);
      const frames = Math.max(1, Math.round(d * 60));
      for (let k = 1; k <= frames; k++) osc.frequency.setValueAtTime(hz * Math.pow(to / hz, k / frames), t + k / 60);
    }
    if (o.vib) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 7;
      lg.gain.value = o.vib;
      lfo.connect(lg);
      lg.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + d + 0.05);
    }
    osc.connect(g);
    osc.start(t);
    osc.stop(t + d + 0.05);
  }

  const seq = (notes, step, extra = {}) => notes.map((n, i) => ({ n, at: i * step, d: step, ...extra }));

  // ---------------------------------------------------------------- effects
  // Short for everyday actions, a little longer for moments worth noticing.
  const SOUNDS = {
    click: [{ n: "A5", d: 0.03, v: 0.12, w: "p12" }],
    nav: [
      { n: "E5", d: 0.035, v: 0.14, w: "p25" },
      { n: "B5", at: 0.035, d: 0.05, v: 0.12, w: "p25" },
    ],
    toggleOn: [
      { n: "C5", d: 0.03, v: 0.12, w: "p25" },
      { n: "G5", at: 0.03, d: 0.05, v: 0.12, w: "p25" },
    ],
    toggleOff: [
      { n: "G5", d: 0.03, v: 0.11, w: "p25" },
      { n: "C5", at: 0.03, d: 0.05, v: 0.11, w: "p25" },
    ],
    select: [{ n: "D6", d: 0.025, v: 0.1, w: "p12" }, { n: "D6", at: 0.05, d: 0.025, v: 0.08, w: "p12" }],
    open: seq(["C5", "G5", "C6"], 0.03, { v: 0.13, w: "p25" }),
    close: seq(["C6", "G5", "C5"], 0.03, { v: 0.11, w: "p25" }),
    next: [{ n: "G4", to: "D5", d: 0.07, v: 0.1, w: "p25" }],
    save: [
      { n: "C6", d: 0.05, v: 0.14, w: "p50" },
      { n: "G6", at: 0.06, d: 0.12, v: 0.13, w: "p50" },
    ],
    submit: [...seq(["E5", "A5"], 0.05, { v: 0.15, w: "p25" }), { n: "E6", at: 0.1, d: 0.16, v: 0.14, w: "p25" }],
    pause: seq(["G5", "E5", "C5"], 0.06, { v: 0.12, w: "tri" }),
    shuffle: seq(["C6", "E6", "D6", "F6", "E6", "G6"], 0.025, { v: 0.09, w: "p12" }),
    create: [...seq(["C5", "E5", "G5", "B5"], 0.04, { v: 0.14, w: "p50" }), { n: "C6", at: 0.16, d: 0.16, v: 0.14, w: "p50" }],
    copy: [{ n: "B5", d: 0.03, v: 0.11, w: "p12" }, { n: "B6", at: 0.04, d: 0.05, v: 0.1, w: "p12" }],
    correct: [
      { n: "B5", d: 0.07, v: 0.22, w: "p50" },
      { n: "E6", at: 0.07, d: 0.32, v: 0.22, w: "p50" },
    ],
    partial: [
      { n: "E5", d: 0.09, v: 0.2, w: "p25" },
      { n: "C5", at: 0.11, d: 0.16, v: 0.18, w: "p25" },
    ],
    wrong: [
      { n: "D#3", to: "A2", d: 0.28, v: 0.26, w: "p25" },
      { n: 900, to: 200, d: 0.12, v: 0.12, w: "noise" },
    ],
    think: seq(["C6", "G6", "E6", "A6", "D6"], 0.045, { v: 0.08, w: "p12" }),
    done: [...seq(["C5", "E5", "G5"], 0.06, { v: 0.16, w: "p25" }), { n: "C6", at: 0.18, d: 0.26, v: 0.18, w: "p25", vib: 6 }],
    connect: [{ n: "C4", to: "C6", d: 0.3, v: 0.16, w: "p25" }, { n: "G6", at: 0.3, d: 0.12, v: 0.12, w: "p12" }],
    disconnect: [{ n: "C6", to: "C3", d: 0.4, v: 0.16, w: "p25" }],
    item: seq(["G5", "A5", "B5", "D6", "G6"], 0.045, { v: 0.15, w: "p50" }),
    delete: [{ n: 4000, to: 300, d: 0.22, v: 0.2, w: "noise" }, { n: "G4", to: "C4", d: 0.12, v: 0.1, w: "p12" }],
    undo: seq(["C5", "E5", "C5", "E5", "G5"], 0.035, { v: 0.12, w: "p12" }),
    notify: [
      { n: "A5", d: 0.06, v: 0.14, w: "tri" },
      { n: "E6", at: 0.07, d: 0.14, v: 0.14, w: "tri" },
    ],
    error: [
      { n: "A2", d: 0.1, v: 0.22, w: "p50" },
      { n: "A2", at: 0.14, d: 0.16, v: 0.22, w: "p50" },
    ],
    levelup: [...seq(["C5", "E5", "G5", "C6"], 0.05, { v: 0.16, w: "p25" }), { n: "E6", at: 0.2, d: 0.22, v: 0.16, w: "p25", vib: 8 }],
    mastered: [
      ...seq(["G5", "C6", "E6", "G6"], 0.06, { v: 0.17, w: "p50" }),
      { n: "C7", at: 0.24, d: 0.5, v: 0.16, w: "p25", vib: 10 },
      { n: "C4", at: 0, d: 0.7, v: 0.18, w: "tri" },
      { n: 6000, to: 9000, at: 0.24, d: 0.35, v: 0.05, w: "noise" },
    ],
    fixed: [
      ...seq(["E5", "G5", "B5", "E6"], 0.055, { v: 0.16, w: "p25" }),
      { n: "B6", at: 0.22, d: 0.3, v: 0.13, w: "p12", vib: 9 },
    ],
    combo: seq(["C6", "D6", "E6", "G6", "C7"], 0.04, { v: 0.12, w: "p12" }),
    talk: seq(["E4", "G4", "E4", "A4", "F#4", "E4"], 0.06, { v: 0.08, w: "p25" }), // v35: the guide of the tutorial speaks
    send: [{ n: "E6", d: 0.025, v: 0.1, w: "p25" }],
    enter: [{ n: "C6", d: 0.03, v: 0.11, w: "p25" }, { n: "E6", at: 0.03, d: 0.04, v: 0.09, w: "p25" }],
    back: [{ n: "B5", d: 0.03, v: 0.11, w: "p25" }, { n: "E5", at: 0.03, d: 0.05, v: 0.1, w: "p25" }],
    ask: [{ n: "G5", d: 0.06, v: 0.13, w: "tri" }, { n: "D6", at: 0.07, d: 0.1, v: 0.13, w: "tri" }, { n: "G6", at: 0.17, d: 0.08, v: 0.1, w: "tri" }],
    paste: [{ n: "B6", d: 0.03, v: 0.1, w: "p12" }, { n: "B5", at: 0.04, d: 0.05, v: 0.1, w: "p12" }],
    tick: [{ n: "A6", d: 0.015, v: 0.07, w: "p12" }],
    type: [{ n: 5200, d: 0.012, v: 0.05, w: "noise" }, { n: "A6", d: 0.01, v: 0.03, w: "p12" }],
    type2: [{ n: 4400, d: 0.012, v: 0.05, w: "noise" }, { n: "G6", d: 0.01, v: 0.03, w: "p12" }],
    erase: [{ n: 2600, d: 0.02, v: 0.05, w: "noise" }, { n: "D5", d: 0.015, v: 0.03, w: "p12" }],
  };

  // ------------------------------------------------------------------ music
  // Tiny original chiptune pieces, written like a tracker: one string per
  // channel, one token per step. A note lasts until the next token; "." holds
  // it, "-" is silence, "|" is only there to make bars readable. Drums:
  // k = kick, s = snare, h = hi-hat.
  const CH = {
    lead: { w: "p50", v: 0.15, sus: 0.45 },
    harm: { w: "p25", v: 0.08, sus: 0.35 },
    bass: { w: "tri", v: 0.24, sus: 0.7 },
  };
  const DRUM = {
    k: [{ n: "C3", to: "C1", d: 0.09, v: 0.3, w: "tri" }, { n: 180, d: 0.05, v: 0.1, w: "noise" }],
    s: [{ n: 2200, to: 900, d: 0.1, v: 0.16, w: "noise" }],
    h: [{ n: 9000, d: 0.025, v: 0.06, w: "noise" }],
  };
  const MUSIC = {
    // Opening the app: a bright, short title tune.
    intro: {
      bpm: 150,
      lead: "C5 . E5 G5 | C6 . B5 G5 | A5 . F5 A5 | G5 . . . | E5 G5 C6 E6 | D6 . B5 . | C6 . . . | - - - -",
      harm: "E4 . G4 C5 | E5 . D5 B4 | F4 . C5 F5 | B4 . . . | C5 E5 G5 C6 | G5 . G5 . | E5 . . . | - - - -",
      bass: "C3 . C3 . | E3 . E3 . | F3 . F3 . | G3 . G2 . | A2 . A2 . | G2 . G2 . | C3 . . . | - - - -",
      drum: "k - h - | s - h - | k - h k | s - s s | k - h - | s - h - | k - - - | - - - -",
    },
    // Starting today's practice: "ready, go".
    start: {
      bpm: 160,
      lead: "G4 C5 E5 G5 | C6 . . . | - -",
      harm: "- - - - | E5 . . . | - -",
      bass: "C3 - C3 - | C3 . . . | - -",
      drum: "s s s s | k - h - | - -",
    },
    // Finishing today's practice: a victory tune.
    victory: {
      bpm: 140,
      lead: "E5 G5 C6 . | B5 G5 E5 . | F5 A5 D6 . | C6 B5 A5 G5 | E5 G5 C6 E6 | D6 . G5 . | C6 . . . | . . - -",
      harm: "C5 E5 G5 . | G4 E5 C5 . | A4 F5 A5 . | E5 D5 C5 B4 | C5 E5 G5 C6 | B5 . D5 . | E5 . . . | . . - -",
      bass: "C3 . G2 . | E3 . C3 . | F3 . C3 . | G3 . G2 . | A2 . E3 . | G2 . G3 . | C3 . G2 . | C3 . - -",
      drum: "k - h - | s - h - | k - h k | s - h s | k - h - | s - h s | k - s - | k - - -",
    },
    // An exam was made and is ready to start.
    ready: {
      bpm: 150,
      lead: "A4 C#5 E5 A5 | E5 . A5 . | . . - -",
      harm: "- - - - | C#5 . E5 . | . . - -",
      bass: "A2 . E3 . | A2 . . . | . . - -",
      drum: "k - h - | s - k - | - - - -",
    },
    // An exam was marked (below 90%).
    results: {
      bpm: 140,
      lead: "D5 G5 B5 D6 | C6 . A5 . | B5 G5 A5 F#5 | G5 . . . | . - - -",
      harm: "B4 D5 G5 B5 | A5 . F#5 . | G5 D5 C5 D5 | D5 . . . | . - - -",
      bass: "G2 . G3 . | D3 . D2 . | E3 . D3 . | G2 . . . | . - - -",
      drum: "k - h - | s - h - | k - h k | s - - - | - - - -",
    },
    // A big win: 90% or more in an exam, or a perfect practice.
    fanfare: {
      bpm: 150,
      lead: "G4 C5 E5 G5 | E5 G5 C6 . | . . A5 B5 | C6 . E6 . | D6 . . C6 | . . . . | - - - -",
      harm: "E4 G4 C5 E5 | C5 E5 G5 . | . . F5 G5 | E5 . G5 . | F5 . . E5 | . . . . | - - - -",
      bass: "C3 . . . | C3 . G2 . | F2 . F2 . | C3 . C3 . | G2 . . C3 | . . . . | - - - -",
      drum: "s s s s | k - s - | k - s s | k - s - | k - s s | k - - - | - - - -",
    },
    // A mistake topic is fixed for good.
    fixed: {
      bpm: 150,
      lead: "E5 G#5 B5 E6 | D#6 . B5 . | E6 . . . | - -",
      harm: "B4 E5 G#5 B5 | F#5 . F#5 . | G#5 . . . | - -",
      bass: "E3 . B2 . | B2 . B2 . | E3 . . . | - -",
      drum: "k - h - | s - h s | k - - - | - -",
    },
  };
  const parse = (str) => String(str || "").split(/\s+/).filter((t) => t && t !== "|");
  function compose(piece) {
    const step = 60 / piece.bpm / 4;
    const notes = [];
    ["lead", "harm", "bass"].forEach((ch) => {
      const toks = parse(piece[ch]);
      toks.forEach((tk, i) => {
        if (tk === "." || tk === "-") return;
        let len = 1;
        while (toks[i + len] === ".") len++;
        notes.push({ ...CH[ch], n: tk, at: i * step, d: len * step * 0.95 });
      });
    });
    parse(piece.drum).forEach((tk, i) => {
      (DRUM[tk] || []).forEach((o) => notes.push({ ...o, at: i * step + (o.at || 0) }));
    });
    const length = Math.max(...["lead", "harm", "bass", "drum"].map((ch) => parse(piece[ch]).length)) * step;
    return { notes, length };
  }

  function pronPlaying() {
    const p = window.Pron;
    return !!(p && (p._source || p._player || p._speaking));
  }

  const lastAt = {};
  function play(name, force) {
    if ((!prefs.fx && !force) || !SOUNDS[name]) return;
    // The same sound twice within a moment is one sound (e.g. a click that also re-renders).
    const now = performance.now();
    if (!force && lastAt[name] && now - lastAt[name] < (name === "item" ? 1500 : name === "think" ? 1200 : name.startsWith("type") ? 20 : 40)) return;
    lastAt[name] = now;
    inTime(0.3, () => {
      const t0 = ctx.currentTime + 0.01;
      const scale = pronPlaying() ? 0.35 : 1;
      SOUNDS[name].forEach((o) => tone(t0, o, scale));
    });
  }

  // One piece of music at a time: a new one fades the old one out.
  let bus = null;
  let musicUntil = 0;
  function stopMusic() {
    if (!bus || !ctx) return;
    const old = bus;
    bus = null;
    musicUntil = 0;
    old.gain.setValueAtTime(old.gain.value, ctx.currentTime);
    old.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.12);
    setTimeout(() => old.disconnect(), 300);
  }
  /** Play a piece; returns its length in seconds (0 when music is off). */
  function music(name, { delay = 0, force = false } = {}) {
    const piece = MUSIC[name];
    if (!piece || (!prefs.music && !force)) return 0;
    if (pronPlaying() && !force) return 0; // never over a word
    const { notes, length } = compose(piece);
    musicUntil = performance.now() + 800; // (perhaps it starts in a moment)
    const ok = inTime(0.8, () => {
      stopMusic();
      bus = ctx.createGain();
      bus.gain.value = 0.38; // music sits at the same loudness as the effects
      bus.connect(master);
      const t0 = ctx.currentTime + 0.02 + delay;
      notes.forEach((o) => tone(t0, o, 1, bus));
      musicUntil = performance.now() + (delay + length) * 1000;
    });
    return ok ? length : 0;
  }
  const musicPlaying = () => performance.now() < musicUntil;

  // ---------------------------------------------- while the AI is thinking
  // A soft "computer at work" loop: little high blips over a quiet ticking
  // bass, one step every 0.3 s, for as long as the mascot is thinking. It
  // pauses while music or a pronunciation plays, gets quieter after 20 s on a
  // long job, and stops the moment the answer arrives.
  const WAIT_LEAD = ["C6", "G6", "E6", "G6", "D6", "A6", "F6", "A6"];
  const WAIT_BASS = ["C3", null, "G2", null, "D3", null, "A2", null];
  let waitTimer = null;
  let waitStep = 0;
  let waitStart = 0;
  function waitTick() {
    if (away() || !ctx || ctx.state !== "running" || musicPlaying() || pronPlaying()) return;
    const quiet = performance.now() - waitStart > 20000 ? 0.5 : 1;
    const t0 = ctx.currentTime + 0.01;
    const i = waitStep++ % WAIT_LEAD.length;
    tone(t0, { n: WAIT_LEAD[i], d: 0.04, v: 0.045, w: "p12" }, quiet);
    if (WAIT_BASS[i]) tone(t0, { n: WAIT_BASS[i], d: 0.06, v: 0.08, w: "tri" }, quiet);
    if (i === 0) tone(t0, { n: 7000, d: 0.02, v: 0.03, w: "noise" }, quiet);
  }
  function waiting(on) {
    if (on) {
      if (waitTimer || !prefs.fx || !prefs.waiting || !ac()) return;
      waitStep = 0;
      waitStart = performance.now();
      waitTimer = setInterval(waitTick, 300);
      setTimeout(waitTick, 380); // after the "think" bleeps
    } else if (waitTimer) {
      clearInterval(waitTimer);
      waitTimer = null;
    }
  }

  // ---------------------------------------------- sounds for every action
  // Every way of doing something makes a sound: a click on anything that can
  // be clicked, a key that does something (Enter, Ctrl+Enter, Escape), typing,
  // ticking, choosing, sliding, copying and pasting, a question box, an error.
  // Buttons whose result has its own sound (Undo, "This isn't a mistake",
  // "Add to Inbox") leave the sound to that result.
  const QUIET = "[data-sfx='none'], [data-dismiss], .mo-toast-btn";
  // Answer buttons: a short "sent" blip now, the result's sound when it comes.
  const ANSWER = "[data-conf], #fx-check, .fx-opt, [data-idk]";
  const CLICKABLE = "button, a, [role='button'], [role='tab'], [role='option'], .option-label, .wd-row-main, .source-card, summary, label, .tok, [data-toggle], [data-sheet], [tabindex='0']";
  const SAVE_RE = /^(save|keep|apply|update|rename|done|ok\b)/i;
  const SUBMIT_RE = /^(submit|finish|hand in|check|mark|send|report)\b/i;
  const START_RE = /^(start|begin|continue|resume|go\b|try again|practise)/i;
  const CREATE_RE = /^(make|create|generate|add|new|write|import)\b/i;
  const COPY_RE = /^copy\b/i;
  const DELETE_RE = /^(delete|remove|clear|discard|stop this|forget)\b/i;
  const BACK_RE = /^(back|cancel|close|hide|end for now|←)/i;

  function soundFor(el) {
    if (el.dataset && el.dataset.sfx && SOUNDS[el.dataset.sfx]) return el.dataset.sfx;
    if (el.matches(ANSWER)) return "send";
    if (el.matches(".tab-btn, .ex-tab, .wd-chip, [role='tab']")) return "nav";
    if (el.matches("summary")) return el.parentElement && el.parentElement.open ? "close" : "open";
    if (el.matches("[data-addword]")) return "item";
    if (el.matches("label")) {
      const f = el.htmlFor ? document.getElementById(el.htmlFor) : el.querySelector("input, select, textarea");
      return f && f.matches("input[type='checkbox'], input[type='radio']") ? null : "click"; // a box makes its own sound
    }
    if (el.matches("[data-play], .pron-btn, .listen-btn")) return "click"; // the word itself follows
    // v27: with another app language, read the original English label.
    const label = (el.dataset.i18nAriaLabel || el.getAttribute("aria-label") || el.dataset.i18nSrc || el.textContent || "").trim();
    if (el.matches(".primary")) {
      if (START_RE.test(label)) return "@start";
      if (SUBMIT_RE.test(label)) return "submit";
      if (CREATE_RE.test(label)) return "create";
      if (SAVE_RE.test(label)) return "save";
    }
    if (DELETE_RE.test(label)) return "delete";
    if (COPY_RE.test(label)) return "copy";
    if (BACK_RE.test(label)) return "back";
    if (SAVE_RE.test(label)) return "save";
    if (CREATE_RE.test(label)) return "create";
    if (/^(show|open|more|see|view|expand)\b/i.test(label)) return "open";
    return "click";
  }
  function pointerTarget(start) {
    if (!start || !start.closest || start.closest("input, select, textarea, option")) return null; // their change / typing sounds
    let el = start.closest(CLICKABLE);
    if (el) return el;
    // Anything else that shows the hand cursor is clickable too.
    for (let n = start, i = 0; n && n !== document.body && i < 6; n = n.parentElement, i++) {
      if (n.nodeType === 1 && getComputedStyle(n).cursor === "pointer") return n;
    }
    return null;
  }
  document.addEventListener(
    "click",
    (e) => {
      const el = pointerTarget(e.target);
      if (!el || el.disabled || el.closest(QUIET)) return;
      const name = soundFor(el);
      if (name === "@start") return music("start") || play("submit"); // a little "ready, go" tune
      if (name) play(name);
    },
    true
  );
  // Keys that do something. Enter on a button is already a click.
  const TYPING = "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='password'], input[type='number'], input[type='url'], textarea, [contenteditable='true']";
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing || e.repeat && e.key !== "Backspace") return;
      const t = e.target;
      const inText = t && t.matches && t.matches(TYPING);
      if (e.key === "Enter") {
        if (t && t.matches && t.matches("button, a, summary, [role='button']")) return; // the click sounds
        if (t && t.matches && t.matches("textarea") && !(e.ctrlKey || e.metaKey)) return typed(); // a new line
        return play("enter");
      }
      if (e.key === "Escape") return play("back");
      if (!inText) return;
      unnamedKey = e.key === "Unidentified" || e.keyCode === 229;
      if (e.key === "Backspace" || e.key === "Delete") return typed(true);
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typed();
    },
    true
  );
  // The keyboards of Android phones don't name their keys: what was typed says it.
  let unnamedKey = false;
  document.addEventListener(
    "beforeinput",
    (e) => {
      if (!unnamedKey || !e.target.matches || !e.target.matches(TYPING)) return;
      unnamedKey = false;
      typed(/^delete/.test(e.inputType || ""));
    },
    true
  );
  let typeFlip = false;
  function typed(erase) {
    if (!prefs.typing) return;
    typeFlip = !typeFlip;
    play(erase ? "erase" : typeFlip ? "type" : "type2");
  }
  // Ticking a box, choosing an option, moving a slider.
  document.addEventListener(
    "change",
    (e) => {
      const el = e.target;
      if (!el || !el.matches || el.closest("[data-sfx='none']")) return;
      if (el.matches("input[type='checkbox']")) play(el.checked ? "toggleOn" : "toggleOff");
      else if (el.matches("input[type='radio'], select")) play("select");
      else if (el.matches("input[type='file']")) play("item");
    },
    true
  );
  document.addEventListener(
    "input",
    (e) => {
      if (e.target && e.target.matches && e.target.matches("input[type='range']")) play("tick");
    },
    true
  );
  // Copy, cut and paste.
  document.addEventListener("copy", () => play("copy"), true);
  document.addEventListener("cut", () => play("copy"), true);
  document.addEventListener("paste", () => play("paste"), true);
  // Question boxes ("Stop this exam?") get a sound when they open and when answered.
  // v27b: alert() is the app's own dialog now and plays its own sound.
  ["confirm", "prompt"].forEach((fn) => {
    const orig = window[fn] && window[fn].bind(window);
    if (!orig) return;
    window[fn] = (...args) => {
      play(fn === "alert" ? "notify" : "ask");
      const r = orig(...args);
      if (fn !== "alert") play(r ? "click" : "back");
      return r;
    };
  });
  // Error messages anywhere in the app get the error sound; success messages a chime.
  const ERR = ".banner.error, .error-msg, .form-error, [role='alert']";
  const OK = ".banner.success, .banner.ok, .saved-msg";
  function watchBanners() {
    if (!window.MutationObserver || !document.body) return;
    new MutationObserver((list) => {
      let err = false;
      let ok = false;
      for (const m of list) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.matches(ERR) || (n.querySelector && n.querySelector(ERR))) err = true;
          else if (n.matches(OK) || (n.querySelector && n.querySelector(OK))) ok = true;
        }
      }
      if (err) play("error");
      else if (ok) play("save");
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchBanners);
  else watchBanners();

  function set(p) {
    prefs = { ...prefs, ...p };
    if (master) master.gain.value = prefs.volume;
    if (p.music === false) stopMusic();
    if (p.waiting === false || p.fx === false) waiting(false);
    save();
  }

  return {
    play,
    waiting,
    music,
    stopMusic,
    musicPlaying,
    set,
    get prefs() {
      return { ...prefs };
    },
    SOUNDS: Object.keys(SOUNDS),
    MUSIC: Object.keys(MUSIC),
  };
})();
