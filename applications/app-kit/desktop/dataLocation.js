// Where desktop Studio keeps its data: the folder its Windows installer asked for (installer/installer.nsh), named in
// `cleo-studio.ini` beside Studio's executable:
//
//   [Data]
//   Folder=D:\Cleo Studio\Data
//
// Inside it, `User Data` is Electron's userData (the Chromium profile: IndexedDB with the Creator library and the
// project caches, localStorage preferences; projects.json, control.token, the dev host's cache) and `Projects` is
// where new projects and installed examples go by default. Without the file (an install from before the
// installer asked, macOS, Linux, a dev build) nothing changes: userData stays Electron's default and projects
// default to Documents\Cleo Projects.
//
// Read before anything touches userData: main.js applies it ahead of requestSingleInstanceLock, whose lock lives
// there. The installer writes the file as UTF-16LE with a byte-order mark (so a non-ASCII path survives); UTF-8 is
// read too.
const fs = require('fs');
const path = require('path');

/** The file the installer writes beside Studio's executable. Also named in installer/installer.nsh. */
const INI_NAME = 'cleo-studio.ini';
/** Electron's userData, inside the data folder. */
const USER_DATA = 'User Data';
/** The default folder for new projects and installed examples, inside the data folder. */
const PROJECTS = 'Projects';
/**
 * What the one-time move of an older profile leaves behind: Chromium's caches (rebuilt on demand) and its
 * per-process locks. Top-level names only.
 */
const NOT_MIGRATED = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'DawnWebGPUCache', 'DawnGraphiteCache', 'GrShaderCache', 'ShaderCache',
  'Crashpad', 'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket',
]);

let applied = null;

/** A file's text, from its byte-order mark: UTF-16LE (what the installer writes), UTF-8 with or without one. */
function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  return buf.toString('utf8');
}

/** `Folder` under `[Data]` in an INI's text, or null. */
function folderFromIni(text) {
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^\[(.+)\]$/.exec(line);
    if (head) { section = head[1].trim().toLowerCase(); continue; }
    const kv = /^([^=;#]+)=(.*)$/.exec(line);
    if (section === 'data' && kv && kv[1].trim().toLowerCase() === 'folder') return kv[2].trim() || null;
  }
  return null;
}

/** The data folder `installDir`'s `cleo-studio.ini` names, or null: no file, no `Folder`, or not a full path. */
function readDataFolder(installDir) {
  let text;
  try { text = decode(fs.readFileSync(path.join(installDir, INI_NAME))); } catch { return null; }
  const folder = folderFromIni(text);
  // A full path only: `D:\…` or `\\server\share\…` (and `/…` off Windows). `D:` alone, `D:foo` and `\foo` all
  // depend on a current folder.
  const full = /^[a-z]:[\\/]/i.test(folder ?? '') || /^\\\\[^\\]/.test(folder ?? '')
    || (process.platform !== 'win32' && (folder ?? '').startsWith('/'));
  if (!folder || !full) return null;
  // A Windows path stays one wherever this runs (path.resolve on Linux would take `D:\…` for a relative name).
  return /^([a-z]:[\\/]|\\\\)/i.test(folder) ? path.win32.normalize(folder) : path.resolve(folder);
}

/**
 * Copy an older userData (`from`) into a data folder's new one (`to`), once: only when `to` does not exist yet.
 * Copied into a sibling and renamed, so a copy cut short never counts as done. The projects list, preferences and
 * IndexedDB (the Creator library among them) come along; Chromium's caches and locks do not. Returns whether it
 * copied.
 */
function migrate(from, to) {
  if (!from || fs.existsSync(to) || !fs.existsSync(from)) return false;
  if (path.resolve(from) === path.resolve(to)) return false;
  const partial = `${to}.partial`;
  fs.rmSync(partial, { recursive: true, force: true });
  fs.cpSync(from, partial, {
    recursive: true,
    errorOnExist: false,
    filter: (src) => !(path.dirname(path.resolve(src)) === path.resolve(from) && NOT_MIGRATED.has(path.basename(src))),
  });
  fs.renameSync(partial, to);
  return true;
}

/**
 * Point userData at the data folder the installer recorded, before anything uses it. Nothing to do (null) in a dev
 * or unpackaged build, when `--user-data-dir` is given (the e2e harness's profile wins, as a published application's
 * does), or without the file. Returns `{ folder, userData, projects, migrated }`, or `{ error, folder }` when the
 * folder cannot be made (an unplugged drive, a folder that lost its permissions): main.js says so and quits.
 */
function apply(app, { env = process.env, installDir } = {}) {
  applied = null;
  if (!app.isPackaged || env.CLEO_DEV === '1' || app.commandLine.hasSwitch('user-data-dir')) return null;
  const folder = readDataFolder(installDir ?? path.dirname(app.getPath('exe')));
  if (!folder) return null;
  const userData = path.join(folder, USER_DATA);
  const projects = path.join(folder, PROJECTS);
  const legacy = app.getPath('userData');
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), folder };
  }
  // The profile an install from before this one used, copied once so nothing is missing when the data folder is
  // new (a copy, not a move: a dev build of Studio keeps using that profile). It can be large (the project caches
  // are IndexedDB), so this is the first start's one slow step. A copy that fails is not fatal: the old profile is
  // still where it was, and Studio starts with a fresh one (`migrateError` says so).
  let migrated = false, migrateError = null;
  try {
    migrated = migrate(legacy, userData);
  } catch (e) {
    migrateError = e instanceof Error ? e.message : String(e);
    try { fs.rmSync(`${userData}.partial`, { recursive: true, force: true }); } catch { /* left for the next start's copy to clear */ }
  }
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.mkdirSync(projects, { recursive: true });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), folder };
  }
  app.setPath('userData', userData);
  applied = { folder, userData, projects, migrated, migrateError, legacy };
  return applied;
}

/** The default folder for new projects when a data folder is in use, else null (Documents\Cleo Projects then). */
function projectsDir() {
  return applied?.projects ?? null;
}

module.exports = { INI_NAME, USER_DATA, PROJECTS, NOT_MIGRATED, decode, folderFromIni, readDataFolder, migrate, apply, projectsDir };
