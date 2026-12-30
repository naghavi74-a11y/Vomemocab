// Shared pronunciation helper for the renderer.
//
// Every word shows BOTH a British and an American pronunciation, each with its
// flag, a speaker button and its phonetic spelling (IPA):
//   [UK flag] 🔊 /ˈskruːtɪni/    [US flag] 🔊 /ˈskruːtəni/
// Views call Pron.button(word) for that markup, then Pron.bind(container) once
// to make the buttons playable and fill in the IPA. Audio is generated and
// cached offline by the bundled voice engine in the main process.
//
// Flags are drawn as small SVG pictures because Windows does not render flag
// emoji (it shows the letters "GB" / "US" instead).

window.Pron = {
  ACCENTS: [
    { id: "en_GB", label: "British" },
    { id: "en_US", label: "American" },
  ],

  _ukFlag:
    '<svg class="flag" viewBox="0 0 60 40" aria-hidden="true"><rect width="60" height="40" fill="#012169"/>' +
    '<path d="M0,0 L60,40 M60,0 L0,40" stroke="#fff" stroke-width="8"/>' +
    '<path d="M0,0 L60,40 M60,0 L0,40" stroke="#C8102E" stroke-width="3"/>' +
    '<path d="M30,0 V40 M0,20 H60" stroke="#fff" stroke-width="12"/>' +
    '<path d="M30,0 V40 M0,20 H60" stroke="#C8102E" stroke-width="7"/></svg>',

  _usFlag: (() => {
    const h = 40 / 13;
    let s = '<svg class="flag" viewBox="0 0 60 40" aria-hidden="true">';
    for (let i = 0; i < 13; i++) s += `<rect x="0" y="${(i * h).toFixed(2)}" width="60" height="${(h + 0.1).toFixed(2)}" fill="${i % 2 ? "#fff" : "#B22234"}"/>`;
    s += `<rect width="26" height="${(7 * h).toFixed(2)}" fill="#3C3B6E"/>`;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) s += `<circle cx="${(3.6 + c * 6.2 + (r % 2) * 3).toFixed(1)}" cy="${(3.3 + r * 5.5).toFixed(1)}" r="1.2" fill="#fff"/>`;
    return s + "</svg>";
  })(),

  _deFlag:
    '<svg class="flag" viewBox="0 0 60 40" aria-hidden="true"><rect width="60" height="13.4" fill="#000"/>' +
    '<rect y="13.3" width="60" height="13.4" fill="#DD0000"/><rect y="26.6" width="60" height="13.4" fill="#FFCE00"/></svg>',

  // The flag picture for an accent id ("en_GB", "en_US" or "de_DE").
  flag(accent) {
    if (accent === "de_DE") return this._deFlag;
    return accent === "en_US" ? this._usFlag : this._ukFlag;
  },

  // Markup for the British + American pronunciation of a word.
  button(word, opts = {}) {
    const w = String(word).replace(/"/g, "&quot;");
    // v26b: opts.ipa = IPA from the AI study sheet, shown when the dictionary has no entry.
    const fb = opts.ipa ? ` data-ipa-fallback="${String(opts.ipa).replace(/"/g, "&quot;")}"` : "";
    const size = opts.small ? " pron-btn-sm" : "";
    const group = (a) => `
      <span class="pron-group">
        <button class="pron-btn pron-flagbtn${size}" data-pron-word="${w}" data-accent="${a.id}"
          title="${a.label} pronunciation" aria-label="Hear ${a.label} pronunciation of ${w}">${this.flag(a.id)}<span class="pron-ico">🔊</span></button>
        <span class="ipa" data-ipa-word="${w}" data-accent="${a.id}"${fb} title="${a.label} phonetic spelling"></span>
      </span>`;
    return `<span class="pron-pair">${this.ACCENTS.map(group).join("")}</span>`;
  },

  // The IPA now sits inside Pron.button(), next to each flag.
  ipaSpan() {
    return "";
  },

  // ---- One shared player (v12) ----
  // Only one sound plays at a time: a new click stops the current sound, and
  // when several clicks come quickly only the LAST one plays. Audio already
  // fetched is kept here, so playing a word again is instant. Hovering a
  // button fetches its audio early, so the click usually plays at once.
  _player: null,
  _playingBtn: null,
  _token: 0,
  _cache: new Map(), // "accent|word" -> data URL
  _pending: new Map(), // "accent|word" -> promise

  _key(word, accent) {
    return `${accent}|${String(word).toLowerCase()}`;
  },

  fetch(word, accent, refresh = false) {
    const key = this._key(word, accent);
    if (!refresh && this._cache.has(key)) return Promise.resolve({ ok: true, audio: this._cache.get(key) });
    if (!refresh && this._pending.has(key)) return this._pending.get(key);
    const p = window.api
      .pronAudio({ word, accent, refresh })
      .then((res) => {
        if (res && res.ok) {
          this._cache.delete(key);
          this._cache.set(key, res.audio);
          if (this._cache.size > 150) this._cache.delete(this._cache.keys().next().value);
        }
        return res || { ok: false, error: "No answer from the app." };
      })
      .catch((err) => ({ ok: false, error: err.message }))
      .finally(() => {
        if (this._pending.get(key) === p) this._pending.delete(key);
      });
    this._pending.set(key, p);
    return p;
  },

  // ---- Output (v12c) ----
  // Windows puts the sound output to sleep after a few seconds of silence, and
  // waking it swallowed the first part of a word ("starts from the middle").
  // So sound now goes through ONE Web Audio output that is opened early (on
  // the first hover/click) and kept open, and every clip starts with a short
  // silence that absorbs any remaining wake-up delay. If Web Audio is not
  // available, a plain <audio> element is used as before.
  LEAD_IN: 0.25, // seconds of silence before each clip
  _ctx: null,
  _source: null,
  _decoded: new Map(), // data URL -> AudioBuffer with the lead-in (recent 60)

  _context() {
    try {
      if (!this._ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this._ctx = new AC();
      }
      if (this._ctx.state !== "running") this._ctx.resume().catch(() => {});
      return this._ctx;
    } catch (e) {
      return null;
    }
  },

  // Open the sound output ahead of the first click.
  warmUp() {
    if (window.api && window.api.isWeb) return; // the phone's own voices speak there
    this._context();
  },

  async _decode(ctx, src) {
    const hit = this._decoded.get(src);
    if (hit) return hit;
    const b64 = String(src).slice(String(src).indexOf(",") + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const raw = await ctx.decodeAudioData(bytes.buffer);
    const pad = Math.round(this.LEAD_IN * raw.sampleRate);
    const buf = ctx.createBuffer(raw.numberOfChannels, raw.length + pad, raw.sampleRate);
    for (let c = 0; c < raw.numberOfChannels; c++) buf.getChannelData(c).set(raw.getChannelData(c), pad);
    this._decoded.set(src, buf);
    if (this._decoded.size > 60) this._decoded.delete(this._decoded.keys().next().value);
    return buf;
  },

  // The phone app says nothing while it is not on the screen (sfx.js, v49).
  _away: () => !!(window.api && window.api.isWeb) && document.visibilityState !== "visible",

  // Stop whatever is playing (speaker buttons and Today's listening items).
  stop() {
    this._playId = (this._playId || 0) + 1;
    if (this._speaking) {
      this._speaking = false;
      try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
      this._cut = performance.now();
    }
    const src = this._source;
    this._source = null;
    if (src) {
      src.onended = null;
      try { src.stop(); } catch (e) { /* already stopped */ }
    }
    const a = this._player;
    this._player = null;
    if (a) {
      try { a.pause(); } catch (e) { /* ignore */ }
    }
    if (this._playingBtn) this._playingBtn.classList.remove("playing");
    this._playingBtn = null;
  },

  // Play a data URL through the shared output. Rejects if it cannot be played
  // (but not when a newer sound interrupted it).
  async playSrc(src, btn) {
    this.stop();
    if (this._away()) return;
    const id = this._playId;
    this._playingBtn = btn || null;
    if (btn) btn.classList.add("playing");
    const done = () => {
      if (this._playId !== id) return;
      this._source = null;
      this._player = null;
      if (btn) btn.classList.remove("playing");
      this._playingBtn = null;
    };
    if (this._isTts(src)) {
      try {
        await this._speak(this._ttsSpec(src), id);
      } finally {
        done();
      }
      return;
    }
    const ctx = this._context();
    if (ctx) {
      let buf;
      try {
        buf = await this._decode(ctx, src);
      } catch (err) {
        if (this._playId !== id) return;
        done();
        throw err; // a broken file: the caller makes it again
      }
      if (this._playId !== id) return; // a newer click came in while decoding
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(ctx.destination);
      node.onended = done;
      this._source = node;
      node.start();
      return;
    }
    // Fallback: plain <audio> element.
    const a = new Audio(src);
    this._player = a;
    a.addEventListener("ended", done);
    a.addEventListener("error", done);
    try {
      await a.play();
    } catch (err) {
      if (this._playId !== id) return;
      done();
      throw err;
    }
  },

  // ---- v25e: play a clip and light up each word as it is spoken ----
  // The voice engine gives no word timings, so they are worked out from the
  // sound itself: the quiet gaps in the audio are matched to the commas and
  // full stops in the text, and inside each stretch of speech every word gets
  // time in proportion to its syllables. Good enough to read along with.
  _wordTimes(buf, words) {
    const data = buf.getChannelData(0);
    const sr = buf.sampleRate;
    const hop = Math.round(sr * 0.01); // 10 ms frames
    const n = Math.floor(data.length / hop);
    const rms = new Float32Array(n);
    let max = 0;
    for (let f = 0; f < n; f++) {
      let s = 0;
      for (let i = f * hop; i < (f + 1) * hop; i++) s += data[i] * data[i];
      rms[f] = Math.sqrt(s / hop);
      if (rms[f] > max) max = rms[f];
    }
    const thr = Math.max(0.004, max * 0.08);
    let a = 0;
    while (a < n && rms[a] < thr) a++;
    let b = n - 1;
    while (b > a && rms[b] < thr) b--;
    if (a >= b) {
      a = 0;
      b = n - 1;
    }
    // Quiet gaps of 110 ms or more inside the speech.
    const gaps = [];
    for (let f = a, run = 0; f <= b; f++) {
      if (rms[f] < thr) run++;
      else {
        if (run >= 11) gaps.push({ s: f - run, e: f, len: run });
        run = 0;
      }
    }
    const syl = (w) => {
      const t = String(w).toLowerCase().replace(/[^a-z0-9']/g, "");
      if (!t) return 0.4;
      if (/^\d+$/.test(t)) return t.length;
      const groups = t.replace(/e$/, "").match(/[aeiouy]+/g);
      return Math.max(1, groups ? groups.length : 1) + 0.15 * Math.min(4, t.length / 4);
    };
    // Phrases end at punctuation; the longest gaps are their boundaries.
    const phrases = [];
    let cur = [];
    words.forEach((w, i) => {
      cur.push(i);
      if (/[,.;:!?—–)]$/.test(w) && i < words.length - 1) {
        phrases.push(cur);
        cur = [];
      }
    });
    if (cur.length) phrases.push(cur);
    const k = Math.min(phrases.length - 1, gaps.length);
    const cuts = gaps
      .slice()
      .sort((x, y) => y.len - x.len)
      .slice(0, k)
      .sort((x, y) => x.s - y.s);
    // Merge phrases so there is one per stretch of speech.
    const groups = [];
    if (k === phrases.length - 1) phrases.forEach((p) => groups.push(p));
    else groups.push(words.map((_, i) => i));
    const spans = [];
    let start = a;
    (groups.length > 1 ? cuts : []).forEach((c) => {
      spans.push([start, c.s]);
      start = c.e;
    });
    spans.push([start, b + 1]);
    const out = new Array(words.length);
    groups.forEach((g, gi) => {
      const [s, e] = spans[gi] || [a, b + 1];
      const total = g.reduce((t, i) => t + syl(words[i]), 0) || 1;
      let at = s;
      g.forEach((i) => {
        const len = ((e - s) * syl(words[i])) / total;
        out[i] = { start: at / 100, end: (at + len) / 100 };
        at += len;
      });
    });
    return out;
  },

  /** Play `src` and follow along in `el` (its .lf-w spans light up word by word). */
  async playFollow(src, el, btn) {
    if (this._away()) return this.stop();
    if (this._isTts(src)) return this._speakFollow(src, el, btn);
    const ctx = this._context();
    const words = el ? Array.from(el.querySelectorAll(".lf-w")) : [];
    if (!ctx || !words.length) return this.playSrc(src, btn);
    this.stop();
    const id = this._playId;
    if (btn) btn.classList.add("playing");
    const clear = () => {
      el.classList.remove("following");
      words.forEach((w) => w.classList.remove("on", "past"));
      if (btn) btn.classList.remove("playing");
    };
    let buf;
    try {
      buf = await this._decode(ctx, src);
    } catch (err) {
      clear();
      throw err;
    }
    if (this._playId !== id) return clear();
    const times = this._wordTimes(buf, words.map((w) => w.textContent));
    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(ctx.destination);
    this._source = node;
    this._playingBtn = btn || null;
    const t0 = ctx.currentTime + 0.03;
    node.onended = () => {
      if (this._playId !== id) return;
      this._source = null;
      this._playingBtn = null;
    };
    node.start(t0);
    el.classList.add("following");
    const tick = () => {
      if (this._playId !== id) return clear();
      const t = ctx.currentTime - t0;
      let cur = -1;
      times.forEach((x, i) => {
        if (t >= x.start) cur = i;
      });
      words.forEach((w, i) => {
        const done = i < cur || (i === cur && t > times[i].end + 0.12);
        w.classList.toggle("past", done);
        w.classList.toggle("on", i === cur && !done);
      });
      if (t < buf.duration + 0.05) requestAnimationFrame(tick);
      else setTimeout(() => this._playId === id && clear(), 500);
    };
    requestAnimationFrame(tick);
  },

  // ---- v31: the phone app speaks with the phone's own voices ----
  // The phone app's pronunciation gives a "tts:" source (text, voice, speed)
  // instead of a sound file; it is spoken here with the built-in voices.
  _isTts(src) {
    return typeof src === "string" && src.startsWith("tts:");
  },
  _ttsSpec(src) {
    try {
      return JSON.parse(decodeURIComponent(String(src).slice(4)));
    } catch (e) {
      return { t: "", l: "en_GB", r: 1 };
    }
  },
  _ttsLang: { en_GB: "en-GB", en_US: "en-US", de_DE: "de-DE" },
  // Joke voices that ship with the phone, never used for words.
  _ttsSilly: /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i,
  _voices() {
    const synth = window.speechSynthesis;
    const now = synth.getVoices();
    if (now.length) return Promise.resolve(now);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(synth.getVoices()), 1200);
      synth.addEventListener("voiceschanged", function once() {
        synth.removeEventListener("voiceschanged", once);
        clearTimeout(t);
        resolve(synth.getVoices());
      });
    });
  },
  async _voiceFor(accent) {
    const want = (this._ttsLang[accent] || "en-GB").toLowerCase();
    const norm = (l) => String(l || "").replace("_", "-").toLowerCase();
    const all = await this._voices();
    let pool = all.filter((v) => norm(v.lang) === want);
    if (!pool.length) pool = all.filter((v) => norm(v.lang).startsWith(want.slice(0, 2)));
    const score = (v) =>
      (/premium/i.test(v.name) ? 4 : 0) + (/enhanced/i.test(v.name) ? 3 : 0) + (v.localService ? 1 : 0) + (v.default ? 0.5 : 0) - (this._ttsSilly.test(v.name) ? 10 : 0);
    return { voice: pool.sort((a, b) => score(b) - score(a))[0] || null, lang: this._ttsLang[accent] || "en-GB" };
  },
  /** Speak spec = {t: text, l: accent, r: rate}. Resolves when finished or stopped. */
  async _speak(spec, id, onWord) {
    const synth = window.speechSynthesis;
    if (!synth || !spec || !spec.t) throw new Error("This device cannot speak.");
    const { voice, lang } = await this._voiceFor(spec.l);
    if (this._playId !== id) return;
    // A question that speaks by itself when the app opens: the phone allows
    // speech only after the first touch, so it is spoken at that touch.
    if (this._firstTouch) {
      const btn = this._playingBtn;
      if (btn) btn.classList.remove("playing");
      await this._firstTouch;
      if (this._playId !== id) return;
      if (btn) btn.classList.add("playing");
    }
    if (synth.speaking || synth.pending) {
      synth.cancel();
      this._cut = performance.now();
    }
    // What follows a cancel at once would be swallowed.
    const rest = 60 - (performance.now() - (this._cut || -1000));
    if (rest > 0) await new Promise((r) => setTimeout(r, rest));
    if (this._playId !== id) return;
    const u = new SpeechSynthesisUtterance(spec.t);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = spec.r || 1;
    let wait = null;
    return new Promise((resolve, reject) => {
      // A voice that never starts (none installed for this language) must not hang the button.
      // (The Android app says so itself; its voices may need a moment after the start.)
      const none = "This device has no voice for this language.";
      wait = setTimeout(() => (this._playId !== id ? resolve() : reject(new Error(none))), synth.free ? 12000 : 4000);
      u.onstart = () => clearTimeout(wait);
      u.onend = () => resolve();
      u.onerror = (e) => (e.error === "interrupted" || e.error === "canceled" || this._playId !== id ? resolve() : reject(new Error(/unavailable/.test(e.error) ? none : e.error || "The voice could not speak.")));
      if (onWord) u.onboundary = (e) => onWord(e);
      this._speaking = true;
      synth.speak(u);
    }).finally(() => {
      clearTimeout(wait);
      if (this._playId === id) this._speaking = false;
    });
  },
  /** Speak and light up each word of `el` (.lf-w spans) as it is spoken. */
  async _speakFollow(src, el, btn) {
    const spec = this._ttsSpec(src);
    const words = el ? Array.from(el.querySelectorAll(".lf-w")) : [];
    this.stop();
    const id = this._playId;
    this._playingBtn = btn || null;
    if (btn) btn.classList.add("playing");
    // Where each word starts in the spoken text.
    const text = String(spec.t || "");
    const starts = [];
    let at = 0;
    words.forEach((w) => {
      const k = text.indexOf(w.textContent.trim(), at);
      starts.push(k === -1 ? at : k);
      at = k === -1 ? at : k + w.textContent.trim().length;
    });
    let cur = -1;
    const show = (i) => {
      cur = i;
      words.forEach((w, j) => {
        w.classList.toggle("past", j < i);
        w.classList.toggle("on", j === i);
      });
    };
    const clear = () => {
      if (el) el.classList.remove("following");
      words.forEach((w) => w.classList.remove("on", "past"));
      if (btn) btn.classList.remove("playing");
      if (this._playId === id) this._playingBtn = null;
    };
    if (el && words.length) el.classList.add("following");
    // Some voices report no word positions: then the words are timed by length.
    let gotBoundary = false;
    let timer = null;
    const fallback = setTimeout(() => {
      if (gotBoundary || this._playId !== id) return;
      const syl = (w) => Math.max(1, (String(w).toLowerCase().match(/[aeiouyäöü]+/g) || []).length);
      const per = 0.26 / (spec.r || 1);
      let i = Math.max(0, cur);
      const step = () => {
        if (this._playId !== id || gotBoundary || i >= words.length) return;
        show(i);
        timer = setTimeout(step, syl(words[i].textContent) * per * 1000 + 40);
        i++;
      };
      step();
    }, 450);
    try {
      await this._speak(spec, id, (e) => {
        if (e.name && e.name !== "word") return;
        gotBoundary = true;
        let i = 0;
        while (i + 1 < starts.length && starts[i + 1] <= e.charIndex) i++;
        if (this._playId === id) show(i);
      });
      if (this._playId === id) show(words.length);
      await new Promise((r) => setTimeout(r, 400));
    } finally {
      clearTimeout(fallback);
      clearTimeout(timer);
      clear();
    }
  },

  async play(word, accent, btn) {
    const token = ++this._token;
    this.stop();
    const key = this._key(word, accent);
    const slow = !this._cache.has(key);
    if (slow && btn) btn.classList.add("loading");
    let res = await this.fetch(word, accent);
    if (btn) btn.classList.remove("loading");
    if (token !== this._token) return; // a newer click won
    if (res.ok) {
      try {
        return await this.playSrc(res.audio, btn);
      } catch (err) {
        // The saved file could not be played: make it again, once.
        this._cache.delete(key);
        if (btn) btn.classList.add("loading");
        res = await this.fetch(word, accent, true);
        if (btn) btn.classList.remove("loading");
        if (token !== this._token) return;
        if (res.ok) {
          try {
            return await this.playSrc(res.audio, btn);
          } catch (err2) {
            res = { ok: false, error: "The sound could not be played." };
          }
        }
      }
    }
    if (btn) {
      btn.classList.add("failed");
      btn.title = (res && res.error) || "Pronunciation unavailable";
      setTimeout(() => btn.classList.remove("failed"), 2500);
    }
  },

  // Wire every speaker button and IPA placeholder inside `container`.
  bind(container) {
    if (!container) return;

    container.querySelectorAll("[data-pron-word]").forEach((btn) => {
      if (btn.dataset.pronBound) return;
      btn.dataset.pronBound = "1";
      const word = btn.dataset.pronWord;
      const accent = btn.dataset.accent;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.play(word, accent, btn);
      });
      const early = () => {
        this.warmUp();
        this.fetch(word, accent);
      };
      btn.addEventListener("pointerenter", early);
      btn.addEventListener("focus", early);
    });

    container.querySelectorAll("[data-ipa-word]").forEach(async (span) => {
      if (span.dataset.ipaBound) return;
      span.dataset.ipaBound = "1";
      const res = await window.api.pronIpa({ word: span.dataset.ipaWord, accent: span.dataset.accent });
      if (res && res.ipa) span.textContent = res.ipa;
      else if (span.dataset.ipaFallback) {
        const f = span.dataset.ipaFallback.trim();
        span.textContent = /^[\/\[]/.test(f) ? f : `/${f}/`;
      }
    });
  },
};

// v31: on the phone, speech is allowed once the page has been touched: say
// nothing on the first tap so later words (spoken after a short wait) play.
// v44: with the voice that is needed later, so the first word comes without delay.
if (window.api && window.api.isWeb && window.speechSynthesis && !window.speechSynthesis.free) {
  let voice = null;
  let touched;
  window.Pron._firstTouch = new Promise((r) => (touched = r));
  window.api
    .pronSettings()
    .then((s) => window.Pron._voiceFor(s && s.accent))
    .then((v) => (voice = v.voice))
    .catch(() => {});
  const unlock = () => {
    for (const ev of ["touchend", "click", "keydown"]) removeEventListener(ev, unlock, true);
    try {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      u.rate = 2;
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      window.speechSynthesis.speak(u);
    } catch (e) {
      /* ignore */
    }
    window.Pron._firstTouch = null;
    touched();
  };
  for (const ev of ["touchend", "click", "keydown"]) addEventListener(ev, unlock, true);
}
