// electron-builder's winCodeSign tools on Windows, put in its cache before a build of an application's installer needs
// them.
//
// electron-builder writes the icon and the version into the application's exe with rcedit, which comes in this archive.
// The archive also holds macOS's tools, two of them symbolic links, and Windows lets only an administrator, or an
// account in Developer Mode, make those: for anyone else 7-Zip fails on the two, electron-builder takes the whole
// archive for broken, and the installer is never made. Its app-builder uses the folder below as it finds it, so the
// archive is unpacked there first, without the macOS tools, which no Windows build runs.

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { promisify } = require('util');
const { renameRetrying } = require('./safeFs');

/** The archive electron-builder 24's app-builder asks for, and the checksum it holds it to. */
const NAME = 'winCodeSign-2.6.0';
const URL = `https://github.com/electron-userland/electron-builder-binaries/releases/download/${NAME}/${NAME}.7z`;
const SHA512 = '6LQI2d9BPC3Xs0ZoTQe1o3tPiA28c7+PY69Q9i/pD8lY45psMtHuLwv3vRckiVr3Zx1cbNyLlBR8STwCdcHwtA==';

/** Where app-builder looks for the unpacked archive on Windows; '' when the environment names no cache. */
function winCodeSignFolder(env = process.env) {
  const cache = env.ELECTRON_BUILDER_CACHE
    || (env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'electron-builder', 'Cache') : '');
  return cache ? path.join(cache, 'winCodeSign', NAME) : '';
}

/**
 * Make sure electron-builder's cache holds the winCodeSign tools: 'present' when it does, 'unpacked' when they were
 * downloaded and unpacked now, 'no cache' when there is nowhere to put them. `appBuilder` and `sevenZip` are the
 * executables electron-builder itself runs. Rejects when the download or the unpacking fails, leaving nothing behind.
 */
async function ensureWinCodeSign({ appBuilder, sevenZip, env = process.env, run = promisify(execFile) }) {
  const target = winCodeSignFolder(env);
  if (!target) return 'no cache';
  if (fs.existsSync(target)) return 'present';
  await fsp.mkdir(path.dirname(target), { recursive: true });
  // Unpacked beside its place and renamed into it: app-builder takes any folder of that name for a whole one.
  const work = await fsp.mkdtemp(path.join(path.dirname(target), 'cleo-'));
  try {
    const archive = path.join(work, `${NAME}.7z`);
    const files = path.join(work, NAME);
    await run(appBuilder, ['download', '--url', URL, '--output', archive, '--sha512', SHA512], { windowsHide: true });
    await run(sevenZip, ['x', '-bd', '-y', '-x!darwin', archive, `-o${files}`], { windowsHide: true });
    try { await renameRetrying(files, target); }
    catch (e) {
      // Another publish put it there meanwhile.
      if (!fs.existsSync(target)) throw e;
      return 'present';
    }
    return 'unpacked';
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { ensureWinCodeSign, winCodeSignFolder };
