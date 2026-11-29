// The companion updating itself: electron-updater, from the rolling `companion` release (package.json `publish`,
// a generic feed: latest.yml / latest-linux.yml beside the installers, written by electron-builder and uploaded by
// tools/companion/release.mjs). The same shape as the desktop editor's (app-kit/desktop/desktopUpdater.js): a first
// check after a while, then every few hours; downloaded in the background, installed on quit or from the tray.

const STARTUP_DELAY_MS = 30_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60_000;

/**
 * @param {{ app: any, log: (m: string) => void, onReady: (version: string) => void, env?: NodeJS.ProcessEnv }} opts
 * @returns {{ check: () => void, install: () => void } | null} null where it cannot update (from the repository,
 *   a Linux run that is not an AppImage)
 */
function startUpdater({ app, log, onReady, env = process.env }) {
  if (!app.isPackaged || env.CLEO_UPDATES === '0') return null;
  if (process.platform === 'linux' && !env.APPIMAGE) return null;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch (err) { log(`updates unavailable: ${err?.message ?? err}`); return null; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = { info: (m) => log(`updater: ${m}`), warn: (m) => log(`updater: ${m}`), error: (m) => log(`updater: ${m}`), debug: () => {} };
  autoUpdater.on('update-downloaded', (info) => { log(`update ${info?.version} downloaded`); onReady(String(info?.version ?? '')); });
  autoUpdater.on('error', (err) => log(`update failed: ${err?.message ?? err}`));
  const check = () => { autoUpdater.checkForUpdates().catch((err) => log(`update check failed: ${err?.message ?? err}`)); };
  setTimeout(check, STARTUP_DELAY_MS).unref?.();
  setInterval(check, CHECK_INTERVAL_MS).unref?.();
  return { check, install: () => autoUpdater.quitAndInstall(true, true) };
}

module.exports = { startUpdater };
