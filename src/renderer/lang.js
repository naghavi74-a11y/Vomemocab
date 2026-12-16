// v26: what the screens need to know about the language being learned.
// Filled at start-up from the main process (App.init); English until then.
window.LANG = {
  code: "en",
  name: "English",
  native: "English",
  exam: "IELTS",
  examLong: "IELTS (Academic and General Training)",
  examTasks: { reading: "IELTS Reading", writing: "IELTS Writing Task 2", speaking: "IELTS Speaking Part 2" },
  voices: ["en_GB", "en_US"],
  historyImport: true,
  ui: "en",
  uiLanguages: [{ code: "en", name: "English", native: "English" }],
  languages: [],
};
window.VOICE_LABELS = { en_GB: "British", en_US: "American", de_DE: "German" };

window.loadLang = async function loadLang() {
  try {
    const info = await window.api.langInfo();
    if (info && info.code) window.LANG = info;
  } catch (e) {
    /* keep English */
  }
  // v27: the app language (menus and buttons).
  try {
    if (window.LANG.ui && window.LANG.ui !== "en" && window.I18N && window.api.langDict) {
      window.I18N.start(window.LANG.ui, await window.api.langDict());
    }
  } catch (e) {
    /* stay in English */
  }
  if (window.Pron) window.Pron.ACCENTS = window.LANG.voices.map((id) => ({ id, label: window.VOICE_LABELS[id] || id }));
  document.documentElement.lang = window.LANG.code;
  document.body.dataset.learning = window.LANG.code;
  return window.LANG;
};
