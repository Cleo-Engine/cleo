// Static templates for a published desktop (Electron) application folder.
// main.js serves the folder over app://app with the two cross-origin isolation headers (appProtocol.js,
// copied beside it), so the page has SharedArrayBuffer (the physics worker's results come back through
// shared memory) without an HTTP server. The page reads data.bin over the same scheme, a byte range at a
// time (applications/studio/src/player/dataBinSource.ts). The page is sandboxed; its one preload
// (appPreload.js) lends it the application's save files, which appSaves.js keeps in <app data>/<folder>/saves.

const fs = require('fs');
const path = require('path');

const APP_MAIN_JS = `const { app, BrowserWindow, protocol, net, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
// The app:// scheme: this folder, cross-origin isolated, data.bin readable a range at a time.
const appProtocol = require('./appProtocol');
// The save files the page writes through window.cleoSaves (appPreload.js).
const appSaves = require('./appSaves');

appProtocol.registerAppScheme(protocol);

// HTML-in-Canvas (a canvas with layoutsubtree, drawElementImage): world UI panels that are Hidden by the world are
// drawn into the application's frame, where walls in front of them hide them. Chromium ships it behind this switch
// until Electron 46; it only adds the API, so nothing else on the page changes.
app.commandLine.appendSwitch('enable-blink-features', 'CanvasDrawElement');

// Window options from the project (Options ▸ Project ▸ General), written at publish time.
function windowOptions() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'window.json'), 'utf-8')) || {}; }
  catch { return {}; }
}

// The application's data folder, <app data>/<savesFolder>: fixed at publish time (Options ▸ Project ▸ Saves), so a
// player's saves stay put whatever the application folder or installer is called. Before the app is ready, as Electron
// requires. A --user-data-dir on the command line (a test, a portable launch) wins.
const savesFolder = windowOptions().savesFolder;
if (typeof savesFolder === 'string' && savesFolder && !app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', path.join(app.getPath('appData'), savesFolder));

// Windows groups a taskbar button with its Start Menu shortcut by this id, which the installer gives the application's
// app id (Options > Project > Publishing > App id).
const appId = windowOptions().appId;
if (process.platform === 'win32' && typeof appId === 'string' && appId) app.setAppUserModelId(appId);

// The application's icon (Options > Project > Publishing > Icon), when it has one: Publish writes icon.ico
// and icon.png beside this file. macOS ignores a window icon and uses the bundle's.
function windowIcon() {
  const file = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(file) ? file : undefined;
}

function createWindow() {
  const opts = windowOptions();
  const win = new BrowserWindow({
    width: opts.width || 1280,
    height: opts.height || 720,
    fullscreen: !!opts.fullscreen,
    resizable: opts.resizable !== false,
    title: opts.title || undefined,
    icon: windowIcon(),
    backgroundColor: '#000000',
    webPreferences: {
      // The page fetches everything over app:// and needs no Node; the preload only lends it the save files.
      preload: path.join(__dirname, 'appPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.setMenuBarVisibility(false);
  // --shader-profile: the player times every shader build with a GPU finish after each (CLEO_SHADER_STATS).
  const url = new URL('app://app/index.html');
  if (process.argv.includes('--shader-profile')) url.searchParams.set('shaderProfile', '1');
  win.loadURL(url.toString());
}

app.whenReady().then(() => {
  appProtocol.serveApp({ protocol, net }, __dirname);
  appSaves.register(ipcMain, path.join(app.getPath('userData'), 'saves'));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
`;

// The app:// handler main.js requires, written beside it as appProtocol.js. Read once, here, so Publish
// writes the very file Studio ships (and its tests load). The same for the save files and the preload.
const APP_PROTOCOL_JS = fs.readFileSync(path.join(__dirname, 'appProtocol.js'), 'utf-8');
const APP_SAVES_JS = fs.readFileSync(path.join(__dirname, 'appSaves.js'), 'utf-8');
const APP_PRELOAD_JS = fs.readFileSync(path.join(__dirname, 'appPreload.js'), 'utf-8');

/**
 * Write the Electron half of a desktop application into `dir`, beside its web files: main.js and the files it needs,
 * and window.json. Shared by Publish (main.js) and the player smoke test, so both run the same shell.
 *   window: { title, width, height, fullscreen, resizable }; savesFolder: the data folder's name;
 *   appId: the application's app id (`appIdFor`, or the project's own); version: the application's version.
 */
function writeDesktopShell(dir, { window: win = {}, savesFolder = '', appId = '', version = '' } = {}) {
  fs.writeFileSync(path.join(dir, 'window.json'), JSON.stringify({
    title: typeof win.title === 'string' ? win.title : '',
    width: Number(win.width) || 1280,
    height: Number(win.height) || 720,
    fullscreen: !!win.fullscreen,
    resizable: win.resizable !== false,
    ...(savesFolder ? { savesFolder } : {}),
    ...(isAppId(appId) ? { appId } : {}),
    ...(isAppVersion(version) ? { version } : {}),
  }, null, 2), 'utf-8');
  fs.writeFileSync(path.join(dir, 'main.js'), APP_MAIN_JS, 'utf-8');
  fs.writeFileSync(path.join(dir, 'appProtocol.js'), APP_PROTOCOL_JS, 'utf-8');
  fs.writeFileSync(path.join(dir, 'appSaves.js'), APP_SAVES_JS, 'utf-8');
  fs.writeFileSync(path.join(dir, 'appPreload.js'), APP_PRELOAD_JS, 'utf-8');
}

// npm (and electron-builder, which validates package.json) only accepts lowercase URL-safe names, so a
// folder like "New folder" or "My Application!" has to be slugged. The original stays as productName.
function npmPackageName(name) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 214);
  return slug || 'cleo-app';
}

// The app id an application had before projects kept their own (Options > Project > Publishing > App id):
// made from its name, so renaming the application made the next installer a different app. A project from before keeps
// it (projectSettings.ts `legacyAppId`, which mirrors this; tests/desktopAppProtocol.test.ts holds them together).
const LEGACY_APP_ID_PREFIX = 'com.cleo.game.';
function appIdFor(name) {
  return LEGACY_APP_ID_PREFIX + (String(name || '').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'cleogame');
}

/** A reverse-DNS application id (`com.studio.game`), as projectSettings.ts `cleanAppId` accepts. */
function isAppId(id) {
  return typeof id === 'string' && id.length <= 128 && /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(id);
}

/** An application version: semver with an optional pre-release, as projectSettings.ts `cleanAppVersion` accepts. */
function isAppVersion(v) {
  return typeof v === 'string' && v.length <= 64
    && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(v);
}

function appPackageJson(name, electronVersion, version = '1.0.0') {
  return JSON.stringify({
    name: npmPackageName(name),
    productName: name || 'Cleo App',
    version: isAppVersion(version) ? version : '1.0.0',
    description: 'An application built with the Cleo engine',
    main: 'main.js',
    scripts: { start: 'electron .' },
    devDependencies: { electron: '^' + (electronVersion || '45.5.0') }
  }, null, 2);
}

function appReadme(name) {
  return [
    '# ' + (name || 'Cleo App'),
    '',
    'A desktop application built with the Cleo engine.',
    '',
    '## Run it',
    '',
    '```',
    'npm install',
    'npm start',
    '```',
    '',
    'It needs Node.js 22.12 or later. The first `npm start` downloads the Electron runtime (over 100 MB).',
    '',
    'This opens the application in an Electron window. All application data — scenes, meshes and textures —',
    'is packed into `data.bin` and the `packs/` beside it, which `app.js` reads over the `app://` scheme `main.js` serves.',
    '',
    'Saves are kept outside this folder, in the player\'s app data (`saves/` under the folder',
    '`window.json` names as `savesFolder`), so an update or a reinstall keeps them.',
    ''
  ].join('\n');
}

// NSIS include for the Windows installer (electron-builder `nsis.include`). The assisted installer already
// offers the install location; this adds a page after it with a checkbox per shortcut. electron-builder
// creates both shortcuts and removes whichever exist on uninstall, so customInstall (which runs after they
// are created) deletes the ones left unticked. Unset (a silent /S install never shows the page) = keep.
// Everything is installer-only: the uninstaller build never inserts these macros, and an unreferenced
// Var or Function there would fail the build (warnings are errors).
const APP_INSTALLER_NSH = `!include nsDialogs.nsh
!include LogicLib.nsh

!macro customPageAfterChangeDir
  Var cleoWantDesktop
  Var cleoWantMenu
  Var cleoDesktopBox
  Var cleoMenuBox

  Page custom cleoShortcutsCreate cleoShortcutsLeave

  Function cleoShortcutsCreate
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose where \${PRODUCT_NAME} can be started from."
    nsDialogs::Create 1018
    Pop $0
    \${If} $0 == error
      Abort
    \${EndIf}
    \${NSD_CreateLabel} 0 0 100% 24u "Create shortcuts to \${PRODUCT_NAME}:"
    Pop $0
    \${NSD_CreateCheckbox} 0 30u 100% 12u "Create a &desktop shortcut"
    Pop $cleoDesktopBox
    \${If} $cleoWantDesktop != "0"
      \${NSD_Check} $cleoDesktopBox
    \${EndIf}
    \${NSD_CreateCheckbox} 0 46u 100% 12u "Create a &Start Menu shortcut"
    Pop $cleoMenuBox
    \${If} $cleoWantMenu != "0"
      \${NSD_Check} $cleoMenuBox
    \${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function cleoShortcutsLeave
    \${NSD_GetState} $cleoDesktopBox $cleoWantDesktop
    \${NSD_GetState} $cleoMenuBox $cleoWantMenu
  FunctionEnd
!macroend

!macro customInstall
  \${If} $cleoWantDesktop == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  \${EndIf}
  \${If} $cleoWantMenu == "0"
    WinShell::UninstShortcut "$newStartMenuLink"
    Delete "$newStartMenuLink"
  \${EndIf}
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend
`;

// A web build's _headers (Netlify, Cloudflare Pages): the cross-origin isolation the desktop application gets from
// main.js, for hosts that read the file.
const WEB_HEADERS = `/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: credentialless
/packs/*
  Cache-Control: public, max-age=31536000, immutable
/data.bin
  Cache-Control: no-cache
`;

module.exports = {
  APP_MAIN_JS, APP_PROTOCOL_JS, APP_SAVES_JS, APP_PRELOAD_JS, APP_INSTALLER_NSH, WEB_HEADERS,
  appPackageJson, appReadme, writeDesktopShell, appIdFor, isAppId, isAppVersion, LEGACY_APP_ID_PREFIX,
};
