// What a captured or pasted text becomes in the Inbox (shared by the PC's
// capture hotkey and the phone's Paste button / Shortcut).

// "She agreed at last." is a sentence, however short.
const isShortSentence = (s) => s.split(" ").length >= 3 && /[.!?][”"'’»“]?$/.test(s) && !/\.\.\.$|\b(sb|sth|etc|jmd|jdn|jdm|etw)\.$/i.test(s);

// A word or a short phrase (up to 5 words).
function cleanCandidate(text) {
  if (!text) return null;
  let s = text.replace(/\s+/g, " ").trim();
  if (isShortSentence(s)) return null;
  s = s.replace(/^[\s"“”„«»‚‘]+|[\s"“”„«»,;:!?]+$/g, "").replace(/^\(([^()]*)\)$/, "$1");
  if (/^[^.]*\.$/.test(s) && !/\b(sb|sth|etc|jmd|jdn|jdm|etw)\.$/i.test(s)) s = s.slice(0, -1);
  if (!s) return null;
  if (s.length > 60) return null;
  if (!/[A-Za-zÀ-ɏ]/.test(s)) return null; // must contain a letter
  if (/https?:\/\//i.test(s)) return null;
  const tokens = s.split(" ");
  if (tokens.length > 5) return null;
  return s;
}

// A longer selection (a sentence, up to ~400 characters / 70 words) is kept
// whole: the learner picks the word to learn from it in the Inbox, and the
// sentence becomes the word's first example (Phase 3: keep the context).
function sentenceCandidate(text) {
  if (!text) return null;
  const s = text.replace(/\s+/g, " ").trim();
  if (!s || s.length > 400) return null;
  if (!/[A-Za-zÀ-ɏ]/.test(s)) return null;
  if (/https?:\/\//i.test(s)) return null;
  const tokens = s.split(" ");
  if ((tokens.length <= 5 && !isShortSentence(s)) || tokens.length > 70) return null;
  return s;
}

module.exports = { cleanCandidate, sentenceCandidate };
