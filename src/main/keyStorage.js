// Stores one API key per provider, encrypted at rest with Windows' credential
// encryption (Electron safeStorage). Keys never leave this PC.

const fs = require("fs");
const path = require("path");
const { app, safeStorage } = require("electron");

function keysFilePath() {
  return path.join(app.getPath("userData"), "keys.enc");
}

// Pre-multi-provider builds stored a single Anthropic key here.
function legacyKeyFilePath() {
  return path.join(app.getPath("userData"), "apikey.enc");
}

function requireEncryption() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "Windows credential encryption is unavailable on this account. Cannot store API keys securely."
    );
  }
}

function readAll() {
  const file = keysFilePath();
  if (!fs.existsSync(file)) return migrateLegacy();
  try {
    const decrypted = safeStorage.decryptString(fs.readFileSync(file));
    const parsed = JSON.parse(decrypted);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    // Corrupt or written under a different OS account — start clean rather than
    // wedging the app on every launch.
    return {};
  }
}

function migrateLegacy() {
  const legacy = legacyKeyFilePath();
  if (!fs.existsSync(legacy)) return {};
  try {
    const key = safeStorage.decryptString(fs.readFileSync(legacy));
    const map = { anthropic: key };
    writeAll(map);
    fs.unlinkSync(legacy);
    return map;
  } catch (err) {
    return {};
  }
}

function writeAll(map) {
  requireEncryption();
  fs.writeFileSync(keysFilePath(), safeStorage.encryptString(JSON.stringify(map)));
}

function getKey(providerId) {
  const map = readAll();
  return map[providerId] || null;
}

function setKey(providerId, apiKey) {
  const map = readAll();
  map[providerId] = apiKey;
  writeAll(map);
}

function clearKey(providerId) {
  const map = readAll();
  delete map[providerId];
  writeAll(map);
}

function clearAllKeys() {
  const file = keysFilePath();
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

// Which providers currently have a key saved (never returns the keys themselves).
function providersWithKeys() {
  return Object.keys(readAll());
}

module.exports = { getKey, setKey, clearKey, clearAllKeys, providersWithKeys };
