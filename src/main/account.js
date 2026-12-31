// v32: the user's Vomemocab account — log in, keep the login fresh, and reach
// the app's AI with it. The same code runs in the PC app and the phone app.
// v49: the first login is with a code by email, then the user chooses a password
// and logs in with that. A code also helps when it is forgotten. The password
// goes to the server only: it is not kept on the device and not in the log.

const fs = require("fs");
const path = require("path");
const { app } = require("electron");
const cfg = require("./cloudConfig");
const logger = require("./logger");
const ownerSetup = require("./ownerSetup");

const FILE = () => path.join(app.getPath("userData"), "account.json");

let state = null;
function load() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(FILE(), "utf8"));
  } catch (e) {
    state = {};
  }
  if (!state.deviceId) {
    state.deviceId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    save();
  }
  return state;
}
function save() {
  try {
    fs.writeFileSync(FILE(), JSON.stringify(state, null, 2));
  } catch (e) {
    logger.warn("account", `Could not save the login on this device: ${e.message}`);
  }
}
function update(patch) {
  load();
  Object.assign(state, patch);
  save();
}

const available = () => !!(cfg.url && cfg.anonKey);
const isSignedIn = () => available() && !!load().refresh;
const userId = () => load().userId || null;

async function authCall(p, body, token, method = "POST") {
  const headers = { apikey: cfg.anonKey, "content-type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let r;
  try {
    r = await fetch(`${cfg.url}/auth/v1/${p}`, { method, headers, body: JSON.stringify(body || {}) });
  } catch (e) {
    const err = new Error("No internet connection.");
    err.offline = true;
    throw err;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j.msg || j.error_description || j.message || `HTTP ${r.status}`);
    err.status = r.status;
    err.code = j.error_code || j.code || "";
    throw err;
  }
  return j;
}

// Has this person chosen a password? The server doesn't say it by itself (it
// gives everyone a secret one), so it is noted there when one is saved.
const chosen = (user) => (user ? { hasPassword: !!(user.user_metadata && user.user_metadata.has_password) } : {});

function keep(j) {
  update({
    ...chosen(j.user),
    ended: false,
    email: (j.user && j.user.email) || state.email,
    userId: (j.user && j.user.id) || state.userId,
    access: j.access_token,
    refresh: j.refresh_token,
    expires: Date.now() + (j.expires_in || 3600) * 1000,
  });
}

/** Step 1: email a login code. */
async function sendCode(email) {
  email = String(email || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter your email address.");
  try {
    await authCall("otp", { email, create_user: true });
  } catch (e) {
    if (/rate limit|security purposes/i.test(e.message)) throw new Error("Too many codes were sent. Wait a few minutes and try again.");
    throw e;
  }
  logger.info("account", `Login code sent to ${email}.`);
  return { ok: true };
}

/** Step 2: the code from the email logs this device in. */
async function verifyCode(email, code) {
  email = String(email || "").trim().toLowerCase();
  code = String(code || "").replace(/\s+/g, "");
  if (!code) throw new Error("Enter the code from the email.");
  let j;
  try {
    j = await authCall("verify", { type: "email", email, token: code });
  } catch (e) {
    if (/expired|invalid/i.test(e.message)) throw new Error("That code is wrong or has expired. Ask for a new one.");
    throw e;
  }
  return loggedIn(j);
}

/** Or with the password. */
async function logIn(email, password) {
  email = String(email || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter your email address.");
  if (!password) throw new Error("Enter your password.");
  let j;
  try {
    j = await authCall("token?grant_type=password", { email, password });
  } catch (e) {
    if (e.status === 429) throw new Error("Too many tries. Wait a few minutes and try again.");
    if (e.status === 400) throw new Error("The email or the password is wrong. If you have no password yet, get a code by email.");
    throw e;
  }
  return loggedIn(j);
}

function loggedIn(j) {
  const before = load().userId;
  keep(j);
  update({ passwordLater: false });
  if (before && before !== state.userId) update({ lastRev: 0, lastHash: null, lastSync: null, dirty: false, otherAccountData: true, otherUser: before, otherDirty: !!state.dirty });
  logger.ok("account", `Logged in as ${state.email}.`);
  return { ok: true, email: state.email };
}

/** The user's own password, the first one or a new one. */
const SHORTEST = 8;
async function setPassword(password) {
  password = String(password || "");
  if (password.length < SHORTEST) throw new Error(`Use at least ${SHORTEST} characters.`);
  const token = await accessToken();
  const note = { data: { has_password: true } };
  let j;
  try {
    j = await authCall("user", { password, ...note }, token, "PUT");
  } catch (e) {
    if (e.code === "same_password") j = await authCall("user", note, token, "PUT");
    else if (e.code === "reauthentication_needed" || e.code === "session_not_found") throw new Error("Log out, log in with a code by email, and choose the password again.");
    else if (e.code === "weak_password") throw new Error("This password is too easy to guess. Choose another one.");
    else throw e;
  }
  update({ ...chosen(j), hasPassword: true, passwordLater: false });
  logger.ok("account", "The password was saved.");
  return { ok: true };
}
function passwordLater() {
  update({ passwordLater: true });
  return { ok: true };
}

/** A login token that is still valid (refreshed when needed). */
let refreshing = null; // everybody waits for the same new login
async function accessToken() {
  const s = load();
  if (!s.refresh) throw new Error("Log in to your Vomemocab account first (Settings → Account).");
  if (s.access && Date.now() < (s.expires || 0) - 60000) return s.access;
  refreshing = refreshing || refresh(s).finally(() => (refreshing = null));
  return refreshing;
}
async function refresh(s) {
  try {
    keep(await authCall("token?grant_type=refresh_token", { refresh_token: s.refresh }));
  } catch (e) {
    // Only a "no" from the server ends the login, not a server that has trouble.
    if (e.offline || e.status >= 500 || e.status === 429) throw e;
    update({ access: null, refresh: null, ended: true });
    onEnded();
    logger.warn("account", "The login expired; please log in again.");
    throw new Error("Your login expired. Log in again in Settings → Account.");
  }
  return state.access;
}

async function signOut() {
  const s = load();
  try {
    // (this device; without "local" the server logs out all of them)
    if (s.access) await authCall("logout?scope=local", {}, s.access);
  } catch (e) {
    /* logged out on this device anyway */
  }
  update({ access: null, refresh: null, expires: 0 });
  aiCache = null;
  update({ plan: null, me: null });
  logger.info("account", "Logged out.");
  return { ok: true };
}

// Is the app's own AI (the one with Free and Pro limits) the AI in use? Set by
// aiService; with a personal API key the plans do not limit anything.
let usesAccountAi = () => false;
let onPlanChange = () => {};
let onEnded = () => {}; // the server ended the login (a new password logs out the other devices)
function setHooks(h) {
  if (h.onEnded) onEnded = h.onEnded;
  if (h.usesAccountAi) usesAccountAi = h.usesAccountAi;
  if (h.onPlanChange) onPlanChange = h.onPlanChange;
}

// v36: one app for everyone; the server says what this account is. The owner
// has every page. "AI setup" and "Activity log" are his, unless he gives one of
// them to a user (his panel → Users). The last answer is kept for offline use.
const PAGES = ["aisetup", "log"];
const me = () => (isSignedIn() && load().me) || null;
const isOwner = () => !!(me() && me().owner);
const can = (page) => !PAGES.includes(page) || isOwner() || !!(me() && me().pages && me().pages[page]);
// v41: may this person use an API key of his own? The owner decides (his panel).
// After "no", logging out does not bring it back on this device.
const NO_OWN_KEY = "Own API keys are switched off for your account.";
const ownKey = () => isOwner() || (me() ? !(me().pages && me().pages.ownkey === false) : !load().noOwnKey);

function status() {
  const s = load();
  return {
    available: available(),
    signedIn: isSignedIn(),
    ended: !!s.ended && !isSignedIn(),
    hasPassword: !!s.hasPassword,
    askPassword: isSignedIn() && !s.hasPassword && !s.passwordLater,
    email: s.email || null,
    lastSync: s.lastSync || null,
    syncError: s.syncError || null,
    plan: isSignedIn() ? s.plan || null : null, // v34: { id, name, off, limits, used, day }
    usesAccountAi: usesAccountAi(),
    owner: isOwner(),
    paused: !!(me() && me().paused), // no AI for this account
    pages: Object.fromEntries(PAGES.map((p) => [p, can(p)])),
    ownKey: ownKey(),
  };
}

// ---- the app's AI, reached with the login (see server/functions/ai) ----
let aiCache = null; // { at, cfg }
async function aiConfig(fresh) {
  if (!fresh && aiCache && Date.now() - aiCache.at < 5 * 60000) return aiCache.cfg;
  const token = await accessToken();
  let r;
  try {
    r = await fetch(`${cfg.url}/functions/v1/ai/config`, { headers: { Authorization: `Bearer ${token}`, apikey: cfg.anonKey } });
  } catch (e) {
    throw Object.assign(new Error("No internet connection, or the Vomemocab server is unreachable."), { offline: true });
  }
  const j = await r.json().catch(() => ({}));
  if (j.me) {
    const { setup, ...mine } = j.me;
    if (JSON.stringify(mine) !== JSON.stringify(load().me || null)) {
      update({ me: mine, noOwnKey: !mine.owner && !!mine.pages && mine.pages.ownkey === false });
      onPlanChange();
    }
    if (!mine.owner) await ownerSetup.follow(setup, token);
  }
  if (!r.ok) throw new Error((j.error && j.error.message) || `HTTP ${r.status}`);
  aiCache = { at: Date.now(), cfg: j };
  if (j.plan) {
    const plan = Object.assign({ day: new Date().toISOString().slice(0, 10) }, j.plan);
    if (JSON.stringify(plan) !== JSON.stringify(load().plan)) {
      update({ plan });
      onPlanChange();
    }
  }
  return j;
}

// v34: why a feature cannot be used now with the app's AI ("" when it can).
// need: what a big job like an exam will take, so that it is not started when
// it could not be finished today.
async function whyNot(feature, need) {
  if (!usesAccountAi() || !isSignedIn()) return "";
  let plan;
  try {
    plan = (await aiConfig(true)).plan;
  } catch (e) {
    return ""; // the request itself will say what is wrong
  }
  if (!plan) return "";
  if (plan.off && plan.off[feature]) return plan.off[feature];
  if (!need) return "";
  const { limits, used } = plan;
  if (need.requests > limits.requests || need.tokens > limits.tokens)
    return `This is too big for a ${plan.name} account. Choose fewer questions.`;
  if (used.requests + need.requests > limits.requests || used.tokens + need.tokens > limits.tokens)
    return "There is not enough AI left today for this. Choose fewer questions, or try again tomorrow.";
  return "";
}
/** Has the owner switched this off for the account? (as far as it is known now) */
const isOff = (feature) => !!(usesAccountAi() && isSignedIn() && ((load().plan || {}).off || {})[feature]);
const cachedMarking = () => (aiCache && aiCache.cfg && aiCache.cfg.marking) || null;
const cachedAiModel = () => (aiCache && aiCache.cfg && aiCache.cfg.model) || null;

/** What aiService needs to call the app's AI: kind, model, address and token. */
async function aiAccess() {
  const c = await aiConfig(false);
  const token = await accessToken();
  return {
    kind: c.kind,
    model: c.model,
    marking: c.marking || null,
    jsonMode: c.jsonMode,
    baseURL: `${cfg.url}/functions/v1/ai/${c.kind === "anthropic" ? "anthropic" : "openai"}`,
    token,
  };
}
function forgetAiConfig() {
  aiCache = null;
}

// With the app's own AI the account is asked about twice a minute (the light in
// the menu). With a personal API key it is asked here.
function watch() {
  const ask = () => isSignedIn() && (!aiCache || Date.now() - aiCache.at > 50000) && aiConfig(true).catch(() => {});
  ask();
  setInterval(ask, 60000);
}

module.exports = {
  available,
  isSignedIn,
  userId,
  sendCode,
  verifyCode,
  logIn,
  setPassword,
  passwordLater,
  accessToken,
  signOut,
  status,
  aiConfig,
  aiAccess,
  cachedAiModel,
  cachedMarking,
  forgetAiConfig,
  whyNot,
  isOff,
  isOwner,
  can,
  ownKey,
  NO_OWN_KEY,
  watch,
  setHooks,
  state: () => load(),
  update,
};
