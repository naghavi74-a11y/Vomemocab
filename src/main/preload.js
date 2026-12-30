const { contextBridge, ipcRenderer } = require("electron");

function on(channel) {
  return (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("api", {
  // v31: the phone app (PWA) runs the same code in one web page.
  isWeb: process.platform === "web",
  // providers / models / connection
  listProviders: () => ipcRenderer.invoke("providers:list"),
  providersWithKeys: () => ipcRenderer.invoke("providers:withKeys"),
  aiConfig: () => ipcRenderer.invoke("ai:config"),
  saveProviderKey: (payload) => ipcRenderer.invoke("ai:saveKey", payload),
  listModels: (payload) => ipcRenderer.invoke("ai:listModels", payload),
  selectModel: (payload) => ipcRenderer.invoke("ai:selectModel", payload),
  clearProviderKey: (providerId) => ipcRenderer.invoke("ai:clearProviderKey", providerId),
  checkConnection: (opts) => ipcRenderer.invoke("connection:check", opts || {}),
  onConnectionStatus: on("connection:status"),

  // jobs & activity log
  logScreen: (e) => ipcRenderer.invoke("log:screen", e),
  currentJob: () => ipcRenderer.invoke("job:current"),
  onJobUpdate: on("job:update"),
  logAll: () => ipcRenderer.invoke("log:all"),
  logClear: () => ipcRenderer.invoke("log:clear"),
  onLogEntry: on("log:entry"),

  // sessions / words
  listSessions: () => ipcRenderer.invoke("sessions:list"),
  addWords: (payload) => ipcRenderer.invoke("words:add", payload),
  wordsBySession: (sessionId) => ipcRenderer.invoke("words:bySession", sessionId),
  allWords: () => ipcRenderer.invoke("words:all"),
  dueWords: (limit) => ipcRenderer.invoke("words:due", limit),
  weakWords: (limit) => ipcRenderer.invoke("words:weak", limit),
  overallStats: () => ipcRenderer.invoke("stats:overall"),

  // today (daily practice)
  todaySummary: () => ipcRenderer.invoke("today:summary"),
  todayStart: () => ipcRenderer.invoke("today:start"),
  todayPrepare: () => ipcRenderer.invoke("today:prepare"),
  todayTexts: () => ipcRenderer.invoke("today:texts"),
  todayMarkTexts: () => ipcRenderer.invoke("today:markTexts"),
  onTextMarked: on("today:textMarked"),
  todaySkipListening: () => ipcRenderer.invoke("today:skipListening"),
  todayOtherSituation: () => ipcRenderer.invoke("today:otherSituation"),
  todayAnswer: (payload) => ipcRenderer.invoke("today:answer", payload),
  todayDraft: (payload) => ipcRenderer.invoke("today:draft", payload),
  appVersion: () => ipcRenderer.invoke("app:version"),
  langInfo: () => ipcRenderer.invoke("lang:info"),
  langDict: () => ipcRenderer.invoke("lang:dict"),
  // v27b: the app's own message boxes, asked for by the main process
  onDialog: (cb) => ipcRenderer.on("ui:dialog", (_e, req) => cb(req)),
  dialogReply: (id, response) => ipcRenderer.send("ui:dialog-reply", id, response),
  langSetUi: (code) => ipcRenderer.invoke("lang:setUi", code),
  langSet: (code) => ipcRenderer.invoke("lang:set", code),
  startAsk: (known) => ipcRenderer.invoke("start:ask", known),
  startChoose: (x) => ipcRenderer.invoke("start:choose", x),
  voiceStatus: () => ipcRenderer.invoke("voice:status"),
  voiceDownload: (id) => ipcRenderer.invoke("voice:download", id),
  onVoiceProgress: on("voice:progress"),
  aiBusy: () => ipcRenderer.invoke("ai:busy"),
  onAiBusy: on("ai:busy"),
  reportQuestion: (payload) => ipcRenderer.invoke("report:question", payload),
  todayNext: () => ipcRenderer.invoke("today:next"),
  todayGetSettings: () => ipcRenderer.invoke("today:getSettings"),
  todaySetSettings: (s) => ipcRenderer.invoke("today:setSettings", s),
  todayWriteMissingSheets: (ids) => ipcRenderer.invoke("today:writeMissingSheets", ids),
  onTodaySheetsDone: on("today:sheetsDone"),
  todayAudio: (itemId, opts) => ipcRenderer.invoke("today:audio", itemId, opts),
  useStatus: () => ipcRenderer.invoke("use:status"),
  useGenerate: (kind) => ipcRenderer.invoke("use:generate", kind),
  useSubmit: (payload) => ipcRenderer.invoke("use:submit", payload),
  useDiscard: (kind) => ipcRenderer.invoke("use:discard", kind),
  useFillRegister: () => ipcRenderer.invoke("use:fillRegister"),
  // v22: New mistakes and the Fix my mistakes exam
  mistakesOverview: () => ipcRenderer.invoke("mistakes:overview"),
  mistakesCloseReport: () => ipcRenderer.invoke("mistakes:closeReport"),
  onMistakesChanged: on("mistakes:changed"),
  mistakesDismiss: (id) => ipcRenderer.invoke("mistakes:dismiss", id),
  mistakesAnalyse: () => ipcRenderer.invoke("mistakes:analyse"),
  mistakesMakeSheet: (topicId) => ipcRenderer.invoke("mistakes:makeSheet", topicId),
  mistakesGetSheet: (topicId) => ipcRenderer.invoke("mistakes:getSheet", topicId),
  mistakesAddWord: (word) => ipcRenderer.invoke("mistakes:addWord", word),
  fixPlan: () => ipcRenderer.invoke("fix:plan"),
  fixGet: () => ipcRenderer.invoke("fix:get"),
  fixStart: (topicIds) => ipcRenderer.invoke("fix:start", topicIds),
  fixAnswer: (p) => ipcRenderer.invoke("fix:answer", p),
  fixNext: () => ipcRenderer.invoke("fix:next"),
  fixDiscard: () => ipcRenderer.invoke("fix:discard"),
  progressMetrics: () => ipcRenderer.invoke("progress:metrics"),
  learnerOverview: () => ipcRenderer.invoke("learner:overview"),
  trainNeed: (need) => ipcRenderer.invoke("learner:train", need),
  onCoachReady: on("coach:ready"),
  checkStatus: () => ipcRenderer.invoke("progress:checkStatus"),
  checkStart: () => ipcRenderer.invoke("progress:startCheck"),
  checkSubmit: (answers) => ipcRenderer.invoke("progress:submitCheck", answers),
  problemWords: () => ipcRenderer.invoke("progress:problems"),
  problemHelp: (wordId) => ipcRenderer.invoke("progress:help", wordId),
  fillValue: () => ipcRenderer.invoke("progress:fillValue"),
  onNavigate: on("app:navigate"),

  // sheets
  sheetBySession: (sessionId) => ipcRenderer.invoke("sheet:bySession", sessionId),
  openSheetWindow: (sessionId) => ipcRenderer.invoke("sheet:openWindow", sessionId),
  getSheetNotes: (sessionId) => ipcRenderer.invoke("sheet:getNotes", sessionId),
  setSheetNotes: (payload) => ipcRenderer.invoke("sheet:setNotes", payload),
  regenerateSheet: (sessionId) => ipcRenderer.invoke("sheet:regenerate", sessionId),
  sheetCheckSentence: (payload) => ipcRenderer.invoke("sheet:checkSentence", payload),
  onSheetReady: on("sheet:ready"),
  onSheetError: on("sheet:error"),

  // exams (fire-and-forget; results arrive via events)
  planExam: (req) => ipcRenderer.invoke("exam:plan", req),
  examOverview: () => ipcRenderer.invoke("exam:overview"),
  generateExam: (payload) => ipcRenderer.invoke("exam:generate", payload),
  flagQuestion: (payload) => ipcRenderer.invoke("exam:flag", payload),
  explainExamQuestion: (payload) => ipcRenderer.invoke("exam:explainMore", payload),
  examFeedback: (examId) => ipcRenderer.invoke("exam:feedback", examId),
  submitExam: (payload) => ipcRenderer.invoke("exam:submit", payload),
  listExams: () => ipcRenderer.invoke("exam:list"),
  getExam: (id) => ipcRenderer.invoke("exam:get", id),
  saveExamDraft: (payload) => ipcRenderer.invoke("exam:saveDraft", payload),
  examTimerStart: (examId) => ipcRenderer.invoke("exam:timerStart", examId),
  latestDraftExam: () => ipcRenderer.invoke("exam:latestDraft"),
  deleteExams: (ids) => ipcRenderer.invoke("exam:delete", ids),
  deleteSessions: (ids) => ipcRenderer.invoke("session:delete", ids),
  wordsToInbox: (ids) => ipcRenderer.invoke("word:toInbox", ids),
  getExamConfig: () => ipcRenderer.invoke("exam:getConfig"),
  examConfigMeta: () => ipcRenderer.invoke("exam:configMeta"),
  setExamConfig: (config) => ipcRenderer.invoke("exam:setConfig", config),
  onExamReady: on("exam:ready"),
  onExamError: on("exam:error"),
  onExamGraded: on("exam:graded"),
  onExamGradeError: on("exam:gradeError"),

  // chat
  chatHistory: (payload) => ipcRenderer.invoke("chat:history", payload),
  chatSend: (payload) => ipcRenderer.invoke("chat:send", payload),
  chatClear: (payload) => ipcRenderer.invoke("chat:clear", payload),

  // editable prompts, standing notes, history preview
  describePrompts: () => ipcRenderer.invoke("prompts:describe"),
  setPrompt: (payload) => ipcRenderer.invoke("prompts:set", payload),
  resetPrompt: (key) => ipcRenderer.invoke("prompts:reset", key),
  getNotes: () => ipcRenderer.invoke("notes:get"),
  setNotes: (text) => ipcRenderer.invoke("notes:set", text),
  profilePreview: (scope) => ipcRenderer.invoke("profile:preview", scope),

  // inbox (words captured from other apps)
  inboxList: () => ipcRenderer.invoke("inbox:list"),
  inboxCount: () => ipcRenderer.invoke("inbox:count"),
  inboxDelete: (ids) => ipcRenderer.invoke("inbox:delete", ids),
  inboxToSession: (payload) => ipcRenderer.invoke("inbox:toSession", payload),
  inboxUpdate: (payload) => ipcRenderer.invoke("inbox:update", payload),
  inboxAddText: (payload) => ipcRenderer.invoke("inbox:addText", payload),
  // v32: account
  accountPlan: () => ipcRenderer.invoke("account:plan"),
  accountStatus: () => ipcRenderer.invoke("account:status"),
  accountSendCode: (email) => ipcRenderer.invoke("account:sendCode", email),
  accountVerify: (payload) => ipcRenderer.invoke("account:verify", payload),
  accountLogIn: (payload) => ipcRenderer.invoke("account:logIn", payload),
  accountSetPassword: (password) => ipcRenderer.invoke("account:setPassword", password),
  accountPasswordLater: () => ipcRenderer.invoke("account:passwordLater"),
  accountSignOut: () => ipcRenderer.invoke("account:signOut"),
  accountSyncNow: () => ipcRenderer.invoke("account:syncNow"),
  onAccountStatus: on("account:status"),
  // v31: backup file
  backupExport: () => ipcRenderer.invoke("backup:export"),
  backupOpen: (payload) => ipcRenderer.invoke("backup:open", payload || {}),
  backupRestore: () => ipcRenderer.invoke("backup:restore"),
  inboxFillValue: () => ipcRenderer.invoke("inbox:fillValue"),
  onInboxValueStatus: on("inbox:valueStatus"),
  onInboxChanged: on("inbox:changed"),
  onDataChanged: on("data:changed"),

  // pronunciation (offline audio + IPA)
  pronAudio: (payload) => ipcRenderer.invoke("pron:audio", payload),
  pronIpa: (payload) => ipcRenderer.invoke("pron:ipa", payload),
  pronSettings: () => ipcRenderer.invoke("pron:settings"),

  // capture settings
  captureGet: () => ipcRenderer.invoke("capture:get"),
  captureSetEnabled: (enabled) => ipcRenderer.invoke("capture:setEnabled", enabled),
  captureSetHotkey: (accelerator) => ipcRenderer.invoke("capture:setHotkey", accelerator),

  // import of the earlier Claude-chat vocabulary history
  importStatus: () => ipcRenderer.invoke("history:importStatus"),
  importHistory: () => ipcRenderer.invoke("history:import"),

  // danger zone
  deleteAllData: (payload) => ipcRenderer.invoke("data:deleteAll", payload || {}),
});
