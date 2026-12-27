// What the app does with an AI's answer that is cut off, not quite JSON, or does
// not come: the real AI code against an invented AI company on this computer.
//   node test/answers.cjs
const Module = require("module");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const assert = require("assert");

const SRC = path.join(__dirname, "..", "..", "src", "main");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vomemocab-answers-"));
const noop = () => {};
const electron = { app: { getPath: () => tmp, getVersion: () => "test", isPackaged: false, on: noop, getAppPath: () => tmp }, safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() }, ipcMain: { handle: noop, on: noop }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, Notification: class {} };
const load = Module._load;
Module._load = function (id, ...rest) {
  if (id === "electron") return electron;
  if (id === "openai" || id === "@anthropic-ai/sdk") return load.call(this, require.resolve(id, { paths: [path.join(__dirname, "..")] }), ...rest);
  try {
    return load.call(this, id, ...rest);
  } catch (e) {
    if (e.code === "MODULE_NOT_FOUND" && !/^[./]/.test(id)) return class {};
    throw e;
  }
};
const { readAnswer } = require(path.join(SRC, "jsonAnswer.js"));
let passed = 0;
const ok = (m) => (passed++, console.log("PASS", m));

// ---- reading ----
const S = { type: "object", required: ["entries"], properties: { entries: { type: "array", items: { type: "object", required: ["word", "notes", "n"], properties: { word: { type: "string" }, notes: { type: "array", items: { type: "string" } }, n: { type: "number" } } } } } };
const right = { entries: [{ word: "suburbs", notes: ['say "in the suburbs", never "in suburbs"', "line one\nline two", "\\ and é and 🏡"], n: 2.5 }, { word: "scrutiny", notes: [], n: -1 }] };
const good = JSON.stringify(right);
assert.deepEqual(readAnswer(good, S), { data: right, mended: false });
assert.deepEqual(readAnswer("Here it is:\n```json\n" + good + "\n```\nGood luck!", S).data, right);
ok("clean answers, also with words around them");
for (const [what, text] of [
  ["quotation marks that were not escaped", good.replace(/\\"/g, '"')],
  ["line breaks inside a text", good.replace(/\\n/g, "\n")],
  ["commas before a bracket", good.replace(/\]/g, ",]").replace(/\[,/g, "[").replace(/\}/g, ",}")],
  ["all of it, with words around", "Sure!\n" + good.replace(/\\"/g, '"').replace(/\\n/g, "\n") + "\nDone."],
]) {
  assert.throws(() => JSON.parse(text));
  assert.deepEqual(readAnswer(text, S), { data: right, mended: true }, what);
}
ok("quotation marks, line breaks and commas in the wrong place");
for (let k = 1; k < good.length; k++) assert.throws(() => readAnswer(good.slice(0, k), S), `cut at ${k}`);
ok("an answer that was cut off is never taken for a whole one");
assert.throws(() => readAnswer('{"entries":[{"word":"a "b"","n":1}]}', S));
ok("a mended answer that lacks something is not used");

// ---- the whole way ----
const asked = [];
let company = () => ({});
let holes = 0; // how many connections are cut
const srv = http.createServer((q, r) => {
  let b = "";
  q.on("data", (c) => (b += c));
  q.on("end", async () => {
    const body = JSON.parse(b || "{}");
    asked.push(body);
    if (holes > 0) return holes--, q.socket.destroy();
    const a = await company(body);
    r.writeHead(a.status || 200, { "content-type": "application/json" });
    if (a.status) return r.end(JSON.stringify({ error: { message: a.message } }));
    r.end(JSON.stringify({ id: "x", object: "chat.completion", model: body.model, choices: [{ index: 0, finish_reason: a.cut ? "length" : "stop", message: { role: "assistant", content: a.text } }] }));
  });
});
srv.listen(0, "127.0.0.1", async () => {
  const db = require(path.join(SRC, "db.js"));
  db.init();
  const logger = require(path.join(SRC, "logger.js"));
  const lines = [];
  for (const l of ["info", "ok", "warn", "error"]) {
    const was = logger[l];
    logger[l] = (...a) => (lines.push(`${l} ${a[1]}`), was && l === "never" && was(...a));
  }
  const account = require(path.join(SRC, "account.js"));
  account.ownKey = () => true;
  const keys = require(path.join(SRC, "keyStorage.js"));
  const ai = require(path.join(SRC, "aiService.js"));
  keys.setKey ? keys.setKey("custom", "k") : keys.saveKey("custom", "k");
  const use = (modelId) => ai.setConfig({ providerId: "custom", modelId, baseUrl: `http://127.0.0.1:${srv.address().port}/v1` });
  const fresh = () => ((asked.length = 0), (lines.length = 0));
  const max = (b) => b.max_completion_tokens || b.max_tokens;

  use("claude-haiku-5-5");
  company = () => ({ text: good });
  assert.deepEqual(await ai.callJson({ system: "s", user: "u", schema: S, maxTokens: 300 }), right);
  assert.equal(max(asked[0]), 6300);
  use("llama-3.3-70b");
  fresh();
  await ai.callJson({ system: "s", user: "u", schema: S, maxTokens: 300 });
  assert.equal(max(asked[0]), 300);
  ok("a model that thinks gets room for it, others don't");

  use("claude-haiku-5-5");
  fresh();
  company = (b) => (max(b) < 12000 ? { text: good.slice(0, 60), cut: true } : { text: good });
  assert.deepEqual(await ai.callJson({ system: "s", user: "u", schema: S, maxTokens: 3000 }), right);
  assert.equal(asked.length, 2);
  assert(max(asked[1]) > max(asked[0]) && lines.some((l) => /cut off at its length limit \(9000 tokens/.test(l)));
  ok("cut off: asked once more, with more room");

  fresh();
  company = () => ({ text: "", cut: true });
  await assert.rejects(ai.callJson({ system: "s", user: "u", schema: S, maxTokens: 3000 }), /too long and was cut off/);
  assert.equal(asked.length, 2);
  ok("cut off again: a message that says so, no endless asking");

  fresh();
  let n = 0;
  company = () => ({ text: n++ ? good : "I cannot do that." });
  assert.deepEqual(await ai.callJson({ system: "s", user: "u", schema: S }), right);
  ok("not readable: asked once more");

  // ---- a study sheet ----
  const entryOf = (word) => ({ word, partsOfSpeech: ["noun"], memoryHook: `a "hook" for ${word}` });
  const wordsOf = (b) => /for these words: (.*)/.exec(b.messages[1].content)[1].split(", ");
  const sheet = (ws) => JSON.stringify({ entries: ws.map(entryOf) });
  const six = ["suburbs", "scrutiny", "tedious", "refuge", "candid", "obsolete"];
  fresh();
  company = (b) => ({ text: sheet(wordsOf(b)) });
  let s = await ai.generateStudySheet(six, "", { tedious: "It was a tedious job." });
  assert.deepEqual(s.map((e) => e.word), six);
  assert.deepEqual(asked.map((b) => wordsOf(b).length), [3, 3]);
  assert(asked.every((b) => /explained separately/.test(b.messages[1].content)) && asked.filter((b) => /tedious job/.test(b.messages[1].content)).length === 1);
  ok("six words are asked for in two parts, and come back in their order");
  fresh();
  await ai.generateStudySheet(six.slice(0, 4), "", {});
  assert.equal(asked.length, 1);
  assert(!/explained separately/.test(asked[0].messages[1].content));
  ok("four words are one request");

  fresh();
  company = (b) => ({ text: wordsOf(b).includes("scrutiny") ? sheet(wordsOf(b)).slice(0, 80) : sheet(wordsOf(b)) });
  await assert.rejects(ai.generateStudySheet(six, "", {}), /could not be read/);
  const before = asked.length;
  fresh();
  company = (b) => ({ text: sheet(wordsOf(b)) });
  s = await ai.generateStudySheet(six, "", {});
  assert.deepEqual(s.map((e) => e.word), six);
  assert.deepEqual(asked.map((b) => wordsOf(b).join()), ["scrutiny,refuge,obsolete"]);
  assert(before === 5, `requests before: ${before}`);
  ok("after a failure only the missing words are asked for");
  fresh();
  await ai.generateStudySheet(six, "", {});
  assert.equal(asked.length, 2);
  ok("a sheet that is made anew is really new");

  fresh();
  company = (b) => ({ text: sheet(wordsOf(b).filter((w) => w !== "candid" || asked.length > 2).map((w) => (w === "suburbs" ? "suburb" : w))) });
  s = await ai.generateStudySheet(six, "", {});
  assert.deepEqual(s.map((e) => e.word), six);
  ok("a word that the model left out is asked for again");

  // ---- the connection ----
  fresh();
  company = () => ({ text: good });
  const OpenAI = require("openai").default || require("openai");
  const create = OpenAI.Chat.Completions.prototype.create;
  let slow = 1;
  OpenAI.Chat.Completions.prototype.create = function (...a) {
    if (slow-- > 0) return Promise.reject(new Error("Request timed out."));
    return create.apply(this, a);
  };
  assert.deepEqual(await ai.callJson({ system: "s", user: "u", schema: S }), right);
  assert.deepEqual(asked[0].response_format, { type: "json_object" });
  assert(lines.some((l) => /No connection after/.test(l)));
  slow = 9;
  await assert.rejects(ai.callJson({ system: "s", user: "u", schema: S }), (e) => /No internet connection/.test(e.message) && e.offline);
  OpenAI.Chat.Completions.prototype.create = create;
  ok("a lost connection is not taken for a problem of the model");

  srv.close();
  console.log(`All ${passed} checks of the AI's answers passed.`);
  process.exit(0);
});
process.on("unhandledRejection", (e) => (console.error("FAIL", e), process.exit(1)));
