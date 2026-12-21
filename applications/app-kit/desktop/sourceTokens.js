// The tokens Studio signs in to asset sources with (Sketchfab's API token: applications/studio/src/features/
// assetSources/sourceAccounts.ts), kept for THIS computer's user, never in a project: in userData/source-tokens.json,
// each one encrypted with the operating system's key store through Electron's safeStorage (DPAPI on Windows, the
// Keychain on macOS, the secret service on Linux). Where the system has none (Linux without a keyring), nothing is
// written: `set` says so, and Studio keeps the token in memory for the session only.
//
// The page sees the token it set and the one it reads back (it sends it to the source itself); the file never holds
// it in the clear.

const fs = require('fs');
const path = require('path');

/** A source id: lower-case words and dashes, as AssetSource ids are ('sketchfab', 'poly-haven'). */
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A token: printable ASCII, at most 512 characters (Sketchfab's are 32 hex digits). */
const isToken = (t) => typeof t === 'string' && t.length > 0 && t.length <= 512 && /^[\x21-\x7e]+$/.test(t);
const isSourceId = (id) => typeof id === 'string' && SOURCE_ID.test(id);

/**
 * The store over `file`, encrypting with `safeStorage` (Electron's, or a stand-in with the same calls in tests).
 * Never throws for a bad file: a token that cannot be read is no token. Every call answers a promise: it uses
 * safeStorage's async API (the sync one is deprecated since Electron 45, and decrypts what it encrypted).
 */
function createSourceTokens(file, safeStorage) {
  const encryption = async () => {
    try { return !!(await safeStorage.isAsyncEncryptionAvailable()); } catch { return false; }
  };
  const readAll = () => {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  };
  const writeAll = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  return {
    /** Whether a token set now outlives this session. */
    persistent: encryption,

    /** The token kept for `id`, or null. */
    async get(id) {
      if (!isSourceId(id) || !(await encryption())) return null;
      const sealed = readAll()[id];
      if (typeof sealed !== 'string' || !sealed) return null;
      try {
        const { result: token, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'));
        if (!isToken(token)) return null;
        // The key store's key was rotated (or a stronger one is there): seal it again under the current one. Best
        // effort: the token read is good either way.
        if (shouldReEncrypt) {
          try {
            const all = readAll();
            all[id] = (await safeStorage.encryptStringAsync(token)).toString('base64');
            writeAll(all);
          } catch { /* kept as it was */ }
        }
        return token;
      } catch {
        return null;
      }
    },

    /** Keep `token` for `id`: `{ ok, persistent }`, ok false (and nothing written) without a key store. */
    async set(id, token) {
      if (!isSourceId(id)) return { ok: false, persistent: false, error: 'Not a source id' };
      if (!isToken(token)) return { ok: false, persistent: false, error: 'Not a token' };
      if (!(await encryption())) return { ok: false, persistent: false, error: 'This system keeps no encrypted secrets' };
      try {
        const sealed = (await safeStorage.encryptStringAsync(token)).toString('base64');
        const all = readAll();
        all[id] = sealed;
        writeAll(all);
        return { ok: true, persistent: true };
      } catch (e) {
        return { ok: false, persistent: true, error: String(e && e.message || e) };
      }
    },

    /** Forget the token of `id`. */
    clear(id) {
      if (!isSourceId(id)) return { ok: false };
      const all = readAll();
      if (!(id in all)) return { ok: true };
      delete all[id];
      try { writeAll(all); return { ok: true }; } catch { return { ok: false }; }
    },
  };
}

/**
 * Answer Studio's calls. Only a page of the app's own origin (Studio, not an application window or a site a window was
 * sent to) may read or change a token.
 */
function registerIpc({ ipcMain, app, safeStorage, appOrigin }) {
  let store = null;
  const tokens = () => store ??= createSourceTokens(path.join(app.getPath('userData'), 'source-tokens.json'), safeStorage);
  const fromStudio = (event) => {
    const url = (event && event.senderFrame && event.senderFrame.url) || '';
    try {
      const u = new URL(url);
      return `${u.protocol}//${u.host}` === appOrigin();
    } catch {
      return false;
    }
  };
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromStudio(event)) throw new Error('Source tokens are only for Studio');
    return fn(...args);
  });
  handle('source-tokens:get', (id) => tokens().get(id));
  handle('source-tokens:set', (id, token) => tokens().set(id, token));
  handle('source-tokens:clear', (id) => tokens().clear(id));
  handle('source-tokens:persistent', () => tokens().persistent());
}

module.exports = { createSourceTokens, registerIpc, isSourceId, isToken };
