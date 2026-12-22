const { app, BrowserWindow, Menu, ipcMain, dialog, protocol, net, shell, screen, utilityProcess, session, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const fsp = fs.promises;
const { pathToFileURL } = require('url');
const {
  APP_INSTALLER_NSH, WEB_HEADERS, appPackageJson, appReadme, writeDesktopShell, appIdFor, isAppId, isAppVersion,
} = require('./appTemplates');
const { serveDiskTile } = require('./appProtocol');
const projectFolder = require('./projectFolder');
const controlPipe = require('./controlPipe');
const movieFiles = require('./movieFiles');
const sourceTokens = require('./sourceTokens');
const sourceFetch = require('./sourceFetch');
const playWindow = require('./playWindow');
const devHostProcess = require('./devHostProcess');
const agentCompanion = require('./agentCompanion');
const debugPort = require('./debugPort');
const windowControls = require('./windowControls');
const crashRecovery = require('./crashRecovery');
const desktopUpdater = require('./desktopUpdater');
const dataLocation = require('./dataLocation');
const { createDialogFolders } = require('./dialogFolders');
const { ensureDxcompiler } = require('./dxcompiler');
const { ensureWinCodeSign } = require('./winCodeSign');

const isDev = process.env.CLEO_DEV === '1';

// HTML-in-Canvas (`<canvas layoutsubtree>`, `drawElementImage`): a movie's frames and an agent's screenshots draw the
// application UI the page shows into the captured frame (studio ui/uiElementCapture.ts). Chromium ships it behind
// this switch until Electron 46; it only adds the API, so nothing else on the page changes.
app.commandLine.appendSwitch('enable-blink-features', 'CanvasDrawElement');

// The WebGPU adapter then names the GPU, its driver and the native API under WebGPU (Options ▸ Engine ▸ Runtime shows
// them), which Chromium keeps from ordinary pages. Studio's shell only: a published build has its own
// (appTemplates.js), without it.
app.commandLine.appendSwitch('enable-webgpu-developer-features');

// --- The data folder ----------------------------------------------------------------------------
//
// Where the Windows installer was told to keep Studio's data (cleo-studio.ini beside the executable): userData
// and the default projects folder move inside it. First, before anything reads userData: the single-instance
// lock below lives there. A folder that cannot be made (an unplugged drive) is said and Studio stops, rather than
// quietly writing everything somewhere the user did not choose.
const dataFolder = dataLocation.apply(app);
if (dataFolder?.error) {
  dialog.showErrorBox('Cleo Studio cannot reach its data folder',
    `Cleo Studio keeps its projects and settings in\n${dataFolder.folder}\n\nbut could not open it (${dataFolder.error}). `
    + `Reconnect the drive it is on, or reinstall Cleo Studio to choose another folder.\n\n`
    + `The folder is named in ${path.join(path.dirname(app.getPath('exe')), dataLocation.INI_NAME)}.`);
  app.exit(1);
} else if (dataFolder?.migrateError) {
  dialog.showErrorBox('Cleo Studio started with fresh settings',
    `Cleo Studio could not copy its earlier settings, projects list and Creator library into its data folder\n`
    + `${dataFolder.userData}\n\n(${dataFolder.migrateError})\n\nNothing was lost: they are still in ${dataFolder.legacy}.`);
}

// --- Hosted application ------------------------------------------------------------------------
//
// The shell lives in the app-kit and hosts the Editor. Cleo Creator rides along on the SAME origin, at
// /creator/ (its build lands in studio/dist/creator; in dev Studio's server proxies it), so the two
// share IndexedDB and the Creator library syncs into Studio. Studio opens it with window.open,
// which `openCreatorWindows` below turns into a second window.
const HOSTED_APP = {
  /** Host of the app:// origin the built bundle is served from. */
  name: 'studio',
  /** The app's Vite build, relative to this folder (applications/app-kit/desktop -> applications/studio/dist). */
  devDist: path.join(__dirname, '..', '..', 'studio', 'dist'),
  /** Where electron-builder's extraResources puts that build in a packaged app. */
  packagedDist: () => path.join(process.resourcesPath, 'studio'),
  /**
   * The app's dev server (applications/studio/vite.config.ts pins this port with strictPort). CLEO_DEV_URL points a
   * dev run at another one: a second checkout's editor, on a port of its own, beside the usual one.
   */
  devUrl: process.env.CLEO_DEV_URL || 'http://localhost:8080',
};

// --- Studio window -----------------------------------------------------------------------------

// Window icons (macOS ignores these and uses the bundle's): the blue glass logo for Studio, the clear glass
// one for Creator windows, as their favicons. Made by tools/brandIcons.mjs; package.json packs
// icons/ into the app, and electron-builder builds the installer and executable icons from the same files.
const APP_ICON = path.join(__dirname, 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const CREATOR_ICON = path.join(__dirname, 'icons', 'icon-creator.png');

// The built editor references assets by root-absolute URLs (e.g. "/assets/...") that only resolve
// correctly when served from an origin root. Under file:// those point at the drive root, so we
// serve Studio's dist/ over a custom "app://" scheme where "/assets/..." maps to dist/assets/...
const APP_SCHEME = 'app';
const APP_ORIGIN = `${APP_SCHEME}://${HOSTED_APP.name}`;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// Every app:// response is cross-origin isolated, as the dev server's are (`crossOriginIsolation` in
// app-kit/vite.preset.ts): the page then has SharedArrayBuffer, and the physics worker hands each step back
// through shared memory instead of a message the busy main thread can only take between frames.
const ISOLATION_HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };

/** `response` with the isolation headers added. */
function isolated(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function editorRoot() {
  return app.isPackaged ? HOSTED_APP.packagedDist() : HOSTED_APP.devDist;
}

// --- The examples ------------------------------------------------------------------------------
//
// Studio's gallery reads examples/index.json and the zips it names (applications/studio/src/utils/examples.ts).
// A packaged Studio ships none: they are on the repository's rolling `examples` release (tools/examples/release.mjs),
// and this process fetches them from there. The page sees them on its own origin, so GitHub's release downloads --
// which send no CORS headers, and so cannot be read by a page on another origin -- are no obstacle. (The web
// Studio goes through the examples Worker instead.)

// Cleo's prefabs (the Prefabs tab, src/addons/cleoPrefabs) come the same way, from the rolling `prefabs` release
// (tools/prefabs/release.mjs), under `prefabs/`.

const RELEASES = `https://github.com/${desktopUpdater.REPO.owner}/${desktopUpdater.REPO.repo}/releases/download/`;
const EXAMPLE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EXAMPLE_TYPES = { '.json': 'application/json', '.zip': 'application/zip', '.png': 'image/png' };
const PREFAB_TYPES = { '.json': 'application/json', '.cleoprefab': 'application/zip', '.png': 'image/png' };

/** `examples/<name>`, from the release: a 404 for a name the release does not hold, a 502 when it cannot be reached. */
async function exampleFromRelease(name, release = 'examples', types = EXAMPLE_TYPES) {
  const type = types[path.extname(name).toLowerCase()];
  if (!EXAMPLE_NAME.test(name) || !type) return new Response('Not found', { status: 404 });
  let res;
  try {
    res = await net.fetch(`${RELEASES}${release}/${name}`, { redirect: 'follow' });
  } catch (e) {
    return new Response(`The ${release} could not be reached: ${e?.message ?? e}`, { status: 502 });
  }
  if (!res.ok) return new Response('Not found', { status: res.status === 404 ? 404 : 502 });
  const headers = new Headers({ 'Content-Type': type, 'Cache-Control': name === 'index.json' ? 'no-cache' : 'max-age=31536000, immutable' });
  const length = res.headers.get('content-length');
  if (length) headers.set('Content-Length', length);
  return new Response(res.body, { status: 200, headers });
}

function registerAppProtocol() {
  const root = editorRoot();
  protocol.handle(APP_SCHEME, async (request) => {
    const asked = new URL(request.url).pathname;
    // Map tiles in a folder of this computer, for a Map Tiles node that draws them.
    if (asked.startsWith('/cleo-disk/')) return serveDiskTile(asked);
    let pathname = decodeURIComponent(asked);
    if (!pathname || pathname === '/') pathname = '/index.html';
    // The gallery's examples, from the release (an unpackaged run serves whatever the local build has).
    else if (app.isPackaged && pathname.startsWith('/examples/')) return isolated(await exampleFromRelease(pathname.slice('/examples/'.length)));
    // The Prefabs tab's catalogue and packs, from theirs.
    else if (app.isPackaged && pathname.startsWith('/prefabs/')) return isolated(await exampleFromRelease(pathname.slice('/prefabs/'.length), 'prefabs', PREFAB_TYPES));
    // The Creator's page, however it is linked.
    else if (pathname === '/creator' || pathname === '/creator/') pathname = '/creator/index.html';
    // Resolve within root and block path traversal outside it.
    const filePath = path.join(root, pathname);
    if (!filePath.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
    // A missing file is a 404, as the dev server answers it. net.fetch of a file:// URL that is not there
    // REJECTS, which the page sees as a network failure (net::ERR_UNEXPECTED) rather than an absent file --
    // and Studio probes for optional files (an example's libraries/projectSettings.json), so that broke
    // opening an example in the packaged app.
    if (!fs.existsSync(filePath)) return isolated(new Response('Not found', { status: 404 }));
    return isolated(await net.fetch(pathToFileURL(filePath).toString()));
  });
}

// --- Unload guard ------------------------------------------------------------------------------
//
// Studio's `beforeunload` handler blocks a close or a reload while a tab has unsaved edits. What it
// CANNOT do is ask about it: the host owns that dialog. In a browser that is Chrome's "Leave site?" box.
// Here it is worse than a box — Chromium just cancels the attempt, so the window refuses to close and
// says nothing at all.
//
// `will-prevent-unload` is where the shell gets to answer for itself. Handling it suppresses the default
// entirely; we bounce the question into Studio, which asks it with `confirmDialog` like every other
// question, and then carry out or abandon what the user was doing. It fires for a window close AND for a
// reload, which is why this replaced an earlier close-only guard.
//
// Keyed by `webContents.id` rather than by window, so a closed window leaves nothing behind to leak.

/** Renderers cleared to unload exactly once: the confirm came back yes and the retry must go through. */
const clearedToUnload = new Set();
/** Renderers whose window close is what triggered the pending unload (as opposed to a reload). */
const closeAttempts = new Set();
/** Renderer id -> { action, timer }: the confirm in flight, and the watchdog for one that never answers. */
const awaitingAnswer = new Map();
/** How long a hung renderer may hold the window. Long enough for a GC pause, short enough to escape. */
const UNLOAD_ANSWER_TIMEOUT_MS = 5000;

/** Carry out what the user asked for, with the guard stood down for this one attempt. */
function proceedWithUnload(win, id, action) {
  if (!win || win.isDestroyed()) return;
  clearedToUnload.add(id);
  if (action === 'close') win.close();
  else win.webContents.reload();
}

// The renderer is alive and still answering (its dialog is up, or it is keeping the unsaved work for a reload):
// the watchdog starts over. Only a renderer that stops saying so is taken for hung.
ipcMain.on('shell:unload-hold', (event) => {
  const id = event.sender.id;
  const pending = awaitingAnswer.get(id);
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.timer = setTimeout(() => {
    awaitingAnswer.delete(id);
    proceedWithUnload(BrowserWindow.fromWebContents(event.sender), id, pending.action);
  }, UNLOAD_ANSWER_TIMEOUT_MS);
});

ipcMain.on('shell:unload-response', (event, allow) => {
  const id = event.sender.id;
  const pending = awaitingAnswer.get(id);
  if (!pending) return;                      // watchdog already fired, or a stray answer
  clearTimeout(pending.timer);
  awaitingAnswer.delete(id);
  if (!allow) return;                        // the user chose to keep editing
  proceedWithUnload(BrowserWindow.fromWebContents(event.sender), id, pending.action);
});

// --- Application menu --------------------------------------------------------------------------
//
// Studio draws its own chrome, so Electron's default File/Edit/View/Window/Help bar is just noise.
// It cannot simply be removed, though: the menu is also where the keyboard accelerators live. In dev,
// DevTools has no other way in, and on macOS Cmd+C/V/X/Z only reach text inputs and Monaco through
// Edit-menu roles. So the shell installs a minimal menu carrying exactly those, and every window hides the
// bar (`setMenuBarVisibility(false)` keeps the accelerators live on Windows/Linux; macOS has no per-window
// bar to hide).
//
// There is deliberately no Reload (Ctrl/Cmd+R): a stray press threw the whole page away. Studio's own
// View ▸ Reload Studio does it, asking about unsaved work first.
//
// The OS frame goes too, on Windows and Linux: Studio's menu bar is the window's title bar, with its
// own minimize, maximize and close buttons (windowControls.js).

function installAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...(isDev ? [{ role: 'forceReload' }, { role: 'toggleDevTools' }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    ...(isMac ? [{ role: 'windowMenu' }] : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** The app's own origin, in dev or packaged. */
const appOrigin = () => isDev ? new URL(HOSTED_APP.devUrl).origin : APP_ORIGIN;

/**
 * A URL's scheme and host, the way the app compares origins. Not `URL.origin`: Node's URL knows nothing of the
 * schemes registered with Electron, so an app:// URL has an opaque origin, "null", which matched nothing and left
 * the built app's Creator button doing nothing at all.
 */
const originOf = (u) => `${u.protocol}//${u.host}`;

/**
 * window.open from a window: a page of the app's own origin (the Creator at /creator/, or Studio from
 * the Creator) opens as another app window that keeps the shell's preload and isolation; anything else
 * is a link and goes to the system browser.
 */
function openCreatorWindows(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    let parsed;
    try { parsed = new URL(url); } catch { return { action: 'deny' }; }
    if (originOf(parsed) === appOrigin()) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: windowControls.withFrame({
          width: 1600, height: 900, backgroundColor: '#252525', autoHideMenuBar: true,
          icon: parsed.pathname.startsWith('/creator') ? CREATOR_ICON : APP_ICON,
          webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
        }),
      };
    }
    if (/^https?:$/.test(parsed.protocol)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // The Creator window can open Studio's links too.
  win.webContents.on('did-create-window', (child, details) => {
    child.setMenuBarVisibility(false);
    windowControls.track(child);
    openCreatorWindows(child);
    // A crashed Creator page loads again and brings its unsaved work back, as Studio's does.
    let creator = false;
    try { creator = new URL(details && details.url).pathname.startsWith('/creator'); } catch { /* not a URL */ }
    crashRecovery.watch(child, creator ? 'Cleo Creator' : 'Cleo Studio');
  });
}

function createWindow() {
  // Frameless on Windows and Linux: the menu bar is the title bar (windowControls.js).
  const win = new BrowserWindow(windowControls.withFrame({
    width: 1600,
    height: 900,
    backgroundColor: '#252525',
    icon: APP_ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  }));
  win.setMenuBarVisibility(false);
  windowControls.track(win);
  openCreatorWindows(win);
  // The project's `cleo` CLI (npm run play / debug) talks to this window through the control pipe.
  controlPipe.attach(win.webContents);

  // Optional: forward renderer console + failed loads to the terminal (CLEO_LOG_CONSOLE=1).
  if (process.env.CLEO_LOG_CONSOLE === '1') {
    win.webContents.on('console-message', ({ level, message }) => console.log(`[renderer:${level}] ${message}`));
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log(`[did-fail-load] ${code} ${desc} ${url}`));
  }

  // Captured rather than read off `win` inside the handlers: `webContents.id` is not readable once the
  // window is gone, and 'closed' has to clean up under that same id.
  const rendererId = win.webContents.id;

  // 'close' fires BEFORE 'will-prevent-unload', so this is how the guard knows which of the two things
  // it is about to ask about. Left set when the close is not blocked — the window is going anyway, and
  // 'closed' clears it.
  win.on('close', () => { closeAttempts.add(rendererId); });

  // `beforeunload` said no. Deciding here is what stops Chromium deciding: with this handled there is no
  // default behaviour, so Studio gets to ask instead of the window silently refusing to close.
  win.webContents.on('will-prevent-unload', (event) => {
    const action = closeAttempts.delete(rendererId) ? 'close' : 'reload';
    // Already confirmed: ignore `beforeunload` and let this one through.
    if (clearedToUnload.delete(rendererId)) { event.preventDefault(); return; }
    // Already asking. Leaving the event alone cancels the repeat rather than stacking a second dialog.
    if (awaitingAnswer.has(rendererId)) return;

    win.webContents.send('shell:confirm-unload', action);
    awaitingAnswer.set(rendererId, {
      action,
      // The renderer never answered — hung, or crashed with the listener attached. Trapping the window
      // behind a dialog that will never appear is worse than doing what was asked.
      timer: setTimeout(() => {
        awaitingAnswer.delete(rendererId);
        proceedWithUnload(win, rendererId, action);
      }, UNLOAD_ANSWER_TIMEOUT_MS),
    });
  });

  win.on('closed', () => {
    const pending = awaitingAnswer.get(rendererId);
    if (pending) clearTimeout(pending.timer);
    awaitingAnswer.delete(rendererId);
    closeAttempts.delete(rendererId);
    clearedToUnload.delete(rendererId);
    // Its application window goes with it (Play in window).
    play.closeOwnedBy(rendererId);
  });
  // ...and so it does when Studio's page goes away under it: a reload (only once the unload guard let it
  // through -- a navigation starts after `beforeunload`), or a crash. Studio's own pagehide does the same,
  // and so does the application page once Studio's session lock frees; this one needs no page to be alive.
  win.webContents.on('did-start-navigation', (details) => {
    if (details && details.isMainFrame && !details.isSameDocument) play.closeOwnedBy(rendererId);
  });
  win.webContents.on('render-process-gone', () => play.closeOwnedBy(rendererId));
  // ...and the page loads again, its unsaved work recovered. Not while a close or reload is waiting for an
  // answer the crashed page will never give: the watchdog above carries that one out.
  crashRecovery.watch(win, 'Cleo Studio', () => !awaitingAnswer.has(rendererId));

  // Dev: Studio's Vite dev server. Prod: the built editor bundle over app://.
  // `desktop:dev` starts Vite and Electron side by side, so on a cold start the window can open before the
  // server listens. Retry instead of leaving a blank window that needs a manual reload.
  if (isDev) {
    const DEV_URL = HOSTED_APP.devUrl;
    win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
      // -102 ERR_CONNECTION_REFUSED / -105 name not resolved: the server is not up yet. -21 ERR_NETWORK_CHANGED,
      // -101 ERR_CONNECTION_RESET, -324 ERR_EMPTY_RESPONSE: the request was cut off (a network adapter came or went,
      // the server was still starting). The page's own code is retried by its boot guard (studio/index.html).
      if (isMainFrame && url.startsWith(DEV_URL) && [-102, -105, -21, -101, -324].includes(code)) {
        setTimeout(() => { if (!win.isDestroyed()) win.loadURL(DEV_URL); }, 500);
      }
    });
    win.loadURL(DEV_URL);
  } else win.loadURL(`${APP_ORIGIN}/index.html`);
}

// --- One editor per build, and requests to open a project -------------------------------------
//
// A project can be opened from outside: `--cleo-open <folder>` (what `npm run play` in a project relaunches
// Studio with), or a `project.cleo` passed on the command line (the file association; macOS sends it as
// 'open-file'). A second launch of the same build hands its request to the running editor instead of
// starting a second one on the same projects. The dev and packaged builds share one userData folder (both
// are named cleo-desktop) unless the installer gave the packaged one a data folder (dataLocation.js), and so
// one lock: while either runs, a launch of the other hands its request over to it. A `--user-data-dir` gives a
// launch a profile and lock of its own; the folder's own lock file still keeps two editors off one project.

const gotSingleInstance = app.requestSingleInstanceLock();
if (!gotSingleInstance) app.quit();

/** The project a launch asks for, or null. `--cleo-play` / `--cleo-debug` ask to play it once it is open. */
function parseLaunchArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  let root = null;
  const at = args.indexOf('--cleo-open');
  if (at >= 0 && typeof args[at + 1] === 'string') root = args[at + 1];
  if (!root) {
    const file = args.find(a => typeof a === 'string' && /(^|[\\/])project\.cleo$/i.test(a));
    if (file) root = path.dirname(file);
  }
  if (!root) return null;
  root = path.resolve(root);
  if (!fs.existsSync(path.join(root, 'project.cleo'))) return null;
  return { root, play: args.includes('--cleo-play'), debug: args.includes('--cleo-debug') };
}

const launchRequests = [];
function deliverLaunch(request) {
  if (!request) return;
  // The command line is the user's own act: the folder becomes reachable.
  request.root = projectFolder.allow(request.root);
  const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().indexOf('play.html') < 0);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
    win.webContents.send('project:launch-request', request);
  } else {
    launchRequests.push(request);
  }
}

app.on('second-instance', (_event, argv) => deliverLaunch(parseLaunchArgs(argv)));
app.on('open-file', (event, file) => {
  event.preventDefault();
  const request = parseLaunchArgs([file]);
  if (app.isReady()) deliverLaunch(request); else if (request) launchRequests.push(request);
});
{
  const first = parseLaunchArgs(process.argv);
  if (first) launchRequests.push(first);
}
// The renderer asks for the request that started the app once it has booted far enough to act on it.
ipcMain.handle('project:take-launch-request', () => {
  const request = launchRequests.shift() || null;
  if (request) request.root = projectFolder.allow(request.root);
  return request;
});

// The online asset libraries Studio's asset-source addons read (features/assetSources). Poly Haven's API terms
// ask that every call name the software making it, by User-Agent or Referer. A page served from app:// sends no
// Referer a server can use, and a page cannot set its own User-Agent, so the shell names Cleo for those hosts.
const ASSET_SOURCE_HOSTS = ['https://*.polyhaven.com/*', 'https://*.polyhaven.org/*'];

function installAssetSourceHeaders() {
  const agent = `CleoEngine/${app.getVersion()} (+https://cleoengine.com)`;
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ASSET_SOURCE_HOSTS }, (details, callback) => {
    details.requestHeaders['User-Agent'] = agent;
    callback({ requestHeaders: details.requestHeaders });
  });
}

app.whenReady().then(() => {
  if (!gotSingleInstance) return;
  installAssetSourceHeaders();
  if (!isDev) registerAppProtocol();
  installAppMenu();
  createWindow();
  updater.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// --- Publish IPC -------------------------------------------------------------------------------

async function pickDirectory(win, title, defaultPath) {
  const res = await dialog.showOpenDialog(win, {
    title,
    ...(defaultPath ? { defaultPath } : {}),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  return res.filePaths[0];
}

// The application's name as a folder name: Windows rejects <>:"/\|?*, control characters, trailing dots/spaces
// and device names (CON, NUL, COM1…), and every platform rejects separators.
function safeFolderName(name) {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 100)
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  return s || 'Cleo App';
}

// The folder each kind of dialog last ended in (dialogFolders.js): since Electron 43 a dialog with no default
// opens in Downloads, every time. Made on first use: userData is only final once dataLocation has run.
let dialogFoldersMemo = null;
const dialogFolders = () => dialogFoldersMemo ??= createDialogFolders(path.join(app.getPath('userData'), 'dialog-folders.json'));

// Ask where to save the application, then save it in a folder named after the application inside that location. It
// opens where the last publish went.
async function pickAppDirectory(win, kind, name) {
  const folder = safeFolderName(name);
  const parent = await pickDirectory(win, `Choose where to save the ${kind} build ("${folder}" folder)`, dialogFolders().get('publish'));
  if (parent) dialogFolders().set('publish', parent);
  return parent ? { dir: path.join(parent, folder), name: folder } : null;
}

// Write the files that make up a published application into `dir`: index.html, the player's modules, app.scripts.js,
// data.bin and the pack files beside it. All application data — scenes, meshes and textures — is in data.bin (an
// index) and its packs/; only scripts are a separate file.
// A player module's path inside the application folder (app.js, chunks/x-1a2b.js): relative, forward slashes, no
// dot segments. The paths arrive over IPC from the renderer, so they are checked before anything is written.
const PLAYER_FILE = /^(?:[\w-]+\/)*[\w-][\w.-]*\.js$/;
/** A pack file's path (Studio's features/publish/pack.ts names them by their content's hash). Checked like the above. */
const PACK_FILE = /^packs\/[0-9a-f]{20}\.bin$/;

/**
 * The folders pack files are staged in before a publish moves them into place, by token: the renderer sends a large
 * application's packs one at a time (publish:stage-pack), so none of its messages carries them all at once.
 */
const PACK_STAGES = new Map();

ipcMain.handle('publish:stage', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cleo-packs-'));
  const token = path.basename(dir);
  PACK_STAGES.set(token, dir);
  return token;
});

ipcMain.handle('publish:stage-pack', async (_event, token, file, bytes) => {
  const dir = PACK_STAGES.get(token);
  if (!dir) throw new Error('No such publish stage');
  if (typeof file !== 'string' || !PACK_FILE.test(file)) throw new Error(`Refusing to stage an unexpected pack file: ${file}`);
  const target = path.join(dir, ...file.split('/'));
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, Buffer.from(bytes));
  return true;
});

/** Let go of a stage and its files: after the publish that took it, a cancelled one, or one that failed. */
async function dropPackStage(token) {
  const dir = token && PACK_STAGES.get(token);
  if (!dir) return;
  PACK_STAGES.delete(token);
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}

app.on('will-quit', () => {
  for (const dir of PACK_STAGES.values()) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the OS cleans its temp */ } }
});

/** Move `from` to `to`, copying where the two are on different volumes. */
async function moveFile(from, to) {
  try { await fsp.rename(from, to); } catch (e) {
    if (!e || e.code !== 'EXDEV') throw e;
    await fsp.copyFile(from, to);
    await fsp.rm(from, { force: true });
  }
}

async function writeWebFiles(dir, files) {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'index.html'), files.indexHtml, 'utf-8');
  // The player: app.js, physics-worker.js and the chunks this application needs (see Studio's playerManifest.ts).
  for (const [file, text] of Object.entries(files.playerFiles || {})) {
    if (!PLAYER_FILE.test(file) || file.split('/').some(part => part.startsWith('.')))
      throw new Error(`Refusing to write an unexpected player file: ${file}`);
    const target = path.join(dir, ...file.split('/'));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, text, 'utf-8');
  }
  await fsp.writeFile(path.join(dir, 'app.scripts.js'), files.scriptsJs || 'window.CLEO_APP_SCRIPTS = {};\nwindow.CLEO_APP_MODULES = {};\n', 'utf-8');
  await fsp.writeFile(path.join(dir, 'data.bin'), Buffer.from(files.dataBin));
  const packs = files.packs || [];
  // Packs staged first (publish:stage-pack) arrive here by name only, and are moved in from the stage.
  const stage = files.packsStage ? PACK_STAGES.get(files.packsStage) : null;
  if (files.packsStage && !stage) throw new Error('The pack files staged for this publish are gone');
  for (const pack of packs) {
    if (!pack || !PACK_FILE.test(pack.file)) throw new Error(`Refusing to write an unexpected pack file: ${pack && pack.file}`);
    const target = path.join(dir, ...pack.file.split('/'));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    if (pack.bytes) await fsp.writeFile(target, Buffer.from(pack.bytes));
    else if (stage) await moveFile(path.join(stage, ...pack.file.split('/')), target);
    else throw new Error(`No bytes were sent for ${pack.file}`);
  }
  // A folder published again keeps no pack of an earlier publish the new data.bin does not name: only files named as
  // a publish names its packs are touched.
  const wanted = new Set(packs.map(p => p.file));
  const old = await fsp.readdir(path.join(dir, 'packs')).catch(() => []);
  for (const name of old) {
    if (PACK_FILE.test(`packs/${name}`) && !wanted.has(`packs/${name}`)) await fsp.rm(path.join(dir, 'packs', name), { force: true });
  }
  // The application's icon (Options ▸ Project ▸ Publishing ▸ Icon), made in Studio: the web page's favicon, the
  // desktop window's icon, and the executable's and installer's.
  for (const [file, bytes] of Object.entries(appIconFiles(files.icons))) await fsp.writeFile(path.join(dir, file), bytes);
  // What the page's splash shows: Cleo's logo and typeface, and the project's splash pictures (Studio's splashFiles.ts).
  for (const [file, bytes] of Object.entries(splashImageFiles(files.images))) {
    const target = path.join(dir, ...file.split('/'));
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, bytes);
  }
  // Who made the downloaded assets the application ships, and under which license (Studio's assetSources/credits.ts).
  const credits = creditsText(files.credits);
  if (credits) await fsp.writeFile(path.join(dir, CREDITS_FILE), credits, 'utf-8');
}

/** The credits' file beside index.html (and, in an installed application, beside its executable). */
const CREDITS_FILE = 'CREDITS.txt';
const CREDITS_MAX_BYTES = 1024 * 1024;

/** The credits a publish writes, or null: plain text under a megabyte. Checked: it arrives over IPC. */
function creditsText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  if (Buffer.byteLength(text, 'utf-8') > CREDITS_MAX_BYTES || text.includes('\0')) throw new Error('Refusing credits that are not plain text');
  return text;
}

/** Where a splash image may go: cleo/ or splash/, one plain name, an image type's extension. */
const SPLASH_IMAGE_FILE = /^(cleo|splash)\/[\w-]+\.(png|jpe?g|webp|gif)$/;
/** Cleo's typeface (a TrueType font) and its licence (plain text), at the only paths the page loads them from. */
const SPLASH_FONT_FILES = {
  'cleo/outfit.ttf': (b) => b.length > 12 && b.length < 4 * 1024 * 1024
    && ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || b.toString('latin1', 0, 4) === 'true'),
  'cleo/outfit-OFL.txt': (b) => b.length < 64 * 1024 && !b.includes(0),
};
/** What each extension's bytes start with. */
const IMAGE_MAGIC = {
  png: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  gif: (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8',
};
const SPLASH_IMAGE_MAX_BYTES = 32 * 1024 * 1024;

/** The splash images a publish writes, `{ 'cleo/logo.png': Buffer, ... }`, from what Studio sent. Checked: they arrive over IPC. */
function splashImageFiles(images) {
  const out = {};
  if (!images || typeof images !== 'object') return out;
  for (const [file, raw] of Object.entries(images)) {
    if (Object.prototype.hasOwnProperty.call(SPLASH_FONT_FILES, file)) {
      const bytes = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
      if (!SPLASH_FONT_FILES[file](bytes)) throw new Error(`Refusing a splash file that is not what its name says: ${file}`);
      out[file] = bytes;
      continue;
    }
    const match = SPLASH_IMAGE_FILE.exec(file);
    if (!match) throw new Error(`Refusing to write an unexpected splash image: ${file}`);
    const bytes = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    const kind = match[2] === 'jpeg' ? 'jpg' : match[2];
    if (bytes.length > SPLASH_IMAGE_MAX_BYTES || !IMAGE_MAGIC[kind](bytes)) throw new Error(`Refusing a splash image that is not a ${kind.toUpperCase()}: ${file}`);
    out[file] = bytes;
  }
  return out;
}

/** What an icon may be: PNG or ICO bytes, under a size no icon needs to reach. Checked: they arrive over IPC. */
const ICON_FILES = {
  'icon.png': (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'icon.ico': (b) => b.length > 6 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0,
};
const ICON_MAX_BYTES = 8 * 1024 * 1024;

/** The icon files a publish writes, `{ 'icon.png': Buffer, 'icon.ico': Buffer }`, from what Studio sent. */
function appIconFiles(icons) {
  const out = {};
  if (!icons || typeof icons !== 'object') return out;
  for (const [key, file] of [['png', 'icon.png'], ['ico', 'icon.ico']]) {
    const raw = icons[key];
    if (!raw) continue;
    const bytes = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    if (bytes.length > ICON_MAX_BYTES || !ICON_FILES[file](bytes)) throw new Error(`Refusing an icon that is not a ${file.slice(5).toUpperCase()}: ${file}`);
    out[file] = bytes;
  }
  return out;
}

ipcMain.handle('publish:web', async (event, files, options) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const picked = await pickAppDirectory(win, 'web', options && options.name);
    if (!picked) return { ok: false, canceled: true };
    const { dir } = picked;
    await writeWebFiles(dir, files);
    // The isolation headers for hosts that read a _headers file (Netlify, Cloudflare Pages): see the README.
    await fsp.writeFile(path.join(dir, '_headers'), WEB_HEADERS, 'utf-8');
    await fsp.writeFile(
      path.join(dir, 'README.txt'),
      'Cleo web build. Serve this folder over HTTP (e.g. `npx http-server`) and open index.html.\n\n' +
      'data.bin is the index of the application\'s data, which is in packs/: keep the two together. Every pack file is\n' +
      'named by its content, so a host may let browsers keep them for good; data.bin, index.html and app.scripts.js\n' +
      'change with each publish. No file is larger than 24 MiB (Cloudflare Pages takes up to 25 MiB a file).\n\n' +
      'The application runs smoother where the host sends two headers with every file, which give the page\n' +
      'SharedArrayBuffer (the physics worker then hands its results back through shared memory):\n' +
      '  Cross-Origin-Opener-Policy: same-origin\n' +
      '  Cross-Origin-Embedder-Policy: credentialless\n' +
      'Netlify and Cloudflare Pages read them from the _headers file in this folder. Without them the\n' +
      'application runs all the same.\n' +
      (creditsText(files.credits)
        ? '\nCREDITS.txt names who made the downloaded assets the application uses and their licenses. Keep it with\n' +
          'the application wherever it is hosted: those licenses ask that players can read it.\n'
        : ''),
      'utf-8',
    );
    return { ok: true, path: dir };
  } catch (e) {
    return { ok: false, error: String(e && e.stack ? e.stack : e) };
  } finally {
    await dropPackStage(files && files.packsStage);
  }
});

// electron-builder packs an application's installer from inside this process, so it is one of the shell's dependencies
// rather than a build tool. Packaged Studio keeps its dependencies unpacked beside app.asar (`asarUnpack` in
// package.json), and loads it, and the tools it brings, from there: the build runs with `process.noAsar` set (see below),
// under which nothing inside the archive can be read -- electron-builder's own lazily required modules included.
function loadBuildModule(name) {
  if (!app.isPackaged) return require(name);
  return require(path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', name));
}

/**
 * Windows: put electron-builder's winCodeSign tools in its cache, which it cannot do itself for a user who may not make
 * symbolic links (winCodeSign.js). Failing is only said: electron-builder then tries, and its error is the publish's.
 */
async function prepareWinCodeSign() {
  if (process.platform !== 'win32') return;
  try {
    const result = await ensureWinCodeSign({
      appBuilder: loadBuildModule('app-builder-bin').appBuilderPath, sevenZip: loadBuildModule('7zip-bin').path7za,
    });
    console.log(`[publish] winCodeSign: ${result}`);
  } catch (e) {
    console.warn(`[publish] winCodeSign: ${e && e.message ? e.message : e}`);
  }
}

ipcMain.handle('publish:desktop', async (event, files, options) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const picked = await pickAppDirectory(win, 'desktop', options && options.name);
    if (!picked) return { ok: false, canceled: true };
    const { dir, name } = picked;
    const installer = !!(options && options.installer);

    // The installer is built from a scratch copy of the runnable application, so the application folder ends up holding
    // only the installer — nothing electron-builder needed along the way (scaffold, win-unpacked, logs).
    const stage = installer ? await fsp.mkdtemp(path.join(os.tmpdir(), 'cleo-publish-')) : dir;
    try {
      // 1) The web files + Electron scaffold. main.js serves the folder over app:// (appProtocol.js), data.bin
      // a byte range at a time; its preload (appPreload.js) only lends the page its save files (appSaves.js).
      await writeWebFiles(stage, files);
      // The running shell's Electron: its npm package is a devDependency, absent from packaged Studio.
      const electronVersion = process.versions.electron;
      const win0 = (options && options.window) || {};
      const title = typeof win0.title === 'string' && win0.title.trim() ? win0.title.trim().slice(0, 120) : '';
      // Who the application is (Options ▸ Project ▸ Publishing): its app id, which every installer of it
      // must share to install over the last one, and its version. A project from before them sends none: the id is then
      // the one its installers were always given, made from its name.
      const appId = isAppId(options && options.appId) ? options.appId : appIdFor(name);
      const appVersion = isAppVersion(options && options.version) ? options.version : '1.0.0';
      // The project's window options (size, fullscreen, title), and the data folder its saves go in
      // (Options ▸ Project ▸ Saves); the application's main.js reads them at launch.
      writeDesktopShell(stage, {
        window: { ...win0, title },
        savesFolder: safeFolderName((options && options.savesFolder) || title || name),
        appId, version: appVersion,
      });
      // A folder published before had a preload that read all of data.bin into the page; nothing loads it now.
      await fsp.rm(path.join(stage, 'preload.js'), { force: true });
      await fsp.writeFile(path.join(stage, 'package.json'), appPackageJson(name, electronVersion, appVersion), 'utf-8');

      // The runnable folder is played with `npm install && npm start`, which its README explains.
      if (!installer) {
        await fsp.writeFile(path.join(dir, 'README.md'), appReadme(name), 'utf-8');
        return { ok: true, path: dir };
      }

      // 2) Package a native installer with electron-builder (downloads Electron; needs network).
      // electron-builder runs inside this Electron process, whose patched fs treats any path through an
      // `.asar` as an archive to read — so writing the application's app.asar fails with "Invalid package …".
      // noAsar makes fs plain for the duration of the build.
      const outDir = path.join(stage, 'installer');
      const nsisInclude = path.join(stage, 'installer.nsh');
      await fsp.writeFile(nsisInclude, APP_INSTALLER_NSH, 'utf-8');
      const prevNoAsar = process.noAsar;
      process.noAsar = true;
      try {
        const builder = loadBuildModule('electron-builder');
        await prepareWinCodeSign();
        const hasIcon = (file) => fs.existsSync(path.join(stage, file));
        const winIcon = hasIcon('icon.ico') ? path.join(stage, 'icon.ico') : undefined;
        const pngIcon = hasIcon('icon.png') ? path.join(stage, 'icon.png') : undefined;
        const hasCredits = hasIcon(CREDITS_FILE);
        await builder.build({
          projectDir: stage,
          // Nothing is uploaded from here: the publish block below exists so electron-builder writes the update
          // files (latest.yml, the block map) a future updater reads. See docs/design/app-updates.md.
          publish: 'never',
          config: {
            appId,
            productName: title || name,
            electronVersion,
            npmRebuild: false,
            directories: { output: outDir },
            files: ['**/*', '!installer/**', '!installer.nsh', '!node_modules/**'],
            // A plain file beside app.asar, not an entry inside it: appProtocol.js reads byte ranges of it, which
            // a file inside the archive does not reliably give.
            asarUnpack: ['data.bin', 'packs/**'],
            // The credits beside the installed executable, where a player can open them (not only inside app.asar).
            ...(hasCredits ? { extraFiles: [{ from: CREDITS_FILE, to: CREDITS_FILE }] } : {}),
            // Windows: a wizard, not one-click — the player picks the install folder, then which shortcuts
            // to create (installer.nsh). electron-builder creates both; the page's choice prunes them.
            nsis: {
              oneClick: false,
              allowToChangeInstallationDirectory: true,
              createDesktopShortcut: true,
              createStartMenuShortcut: true,
              include: nsisInclude,
              ...(winIcon ? { installerIcon: winIcon, uninstallerIcon: winIcon, installerHeaderIcon: winIcon } : {}),
            },
            ...(winIcon ? { win: { icon: winIcon } } : {}),
            ...(pngIcon ? { mac: { icon: pngIcon }, linux: { icon: pngIcon } } : {}),
            // A placeholder feed that never resolves (.invalid): the shell has no updater yet, but with a publish
            // provider electron-builder writes latest.yml and app-update.yml, which an update needs to be offered.
            publish: [{ provider: 'generic', url: `https://updates.invalid/${appId}/` }],
            // Windows: the application's WebGPU compiles its shaders with DXC, which needs dxcompiler.dll beside the
            // exe (without it Chromium falls back to FXC, many times slower, and a cache that misses big shaders).
            // The Electron electron-builder downloaded ships it; this one's own (the same version) stands in if not.
            afterPack: async (ctx) => {
              if (ctx.electronPlatformName !== 'win32') return;
              const result = ensureDxcompiler(ctx.appOutDir, [path.dirname(process.execPath)]);
              console.log(`[publish] dxcompiler.dll: ${result}`);
            },
          },
        });
      } catch (e) {
        return {
          ok: false,
          error: 'Installer packaging failed: ' + String(e && e.message ? e.message : e) +
            '\n(If this is a download error: installer packaging needs network access to download Electron.)',
        };
      } finally {
        process.noAsar = prevNoAsar;
      }

      // The installer itself (Setup .exe / .dmg / .AppImage) sits at the top of the output, with what a release
      // of it needs for updates: its latest*.yml and its block map. electron-builder's own logs stay behind.
      const artifacts = (await fsp.readdir(outDir, { withFileTypes: true }))
        .filter(f => f.isFile() && isInstallerArtifact(f.name))
        .map(f => f.name);
      const setup = artifacts.find(f => INSTALLER_FILE.test(f));
      if (!setup) return { ok: false, error: 'Installer packaging produced no installer.' };
      await fsp.mkdir(dir, { recursive: true });
      for (const f of artifacts) await fsp.copyFile(path.join(outDir, f), path.join(dir, f));
      // And beside the installer, for wherever it is offered from.
      if (fs.existsSync(path.join(stage, CREDITS_FILE))) await fsp.copyFile(path.join(stage, CREDITS_FILE), path.join(dir, CREDITS_FILE));
      return { ok: true, path: path.join(dir, setup) };
    } finally {
      if (installer) await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  } catch (e) {
    return { ok: false, error: String(e && e.stack ? e.stack : e) };
  } finally {
    await dropPackStage(files && files.packsStage);
  }
});

/** An installer electron-builder made. */
const INSTALLER_FILE = /\.(exe|dmg|AppImage|deb|rpm|zip|pkg)$/i;
/** What of an installer build a publish keeps: the installer, its update feed (latest*.yml) and its block map. */
function isInstallerArtifact(name) {
  return INSTALLER_FILE.test(name) || /^latest(-[a-z0-9]+)?\.yml$/i.test(name) || /\.blockmap$/i.test(name);
}

// --- Project folder IPC ------------------------------------------------------------------------
//
// A desktop project is a folder: its files are the truth and Studio's IndexedDB only caches them. Every
// read and write of one goes through projectFolder.js (snapshot, watcher, atomic writes, the allowlist).
// `CLEO_PICK_DIRECTORY` lets a test harness answer the folder dialogs without a native one.

const pickProjectDirectory = process.env.CLEO_PICK_DIRECTORY
  ? async () => {
      const queue = process.env.CLEO_PICK_DIRECTORY.split(path.delimiter);
      const next = queue.shift() || null;
      process.env.CLEO_PICK_DIRECTORY = queue.join(path.delimiter);
      return next;
    }
  : pickDirectory;
// The project's `cleo` package: the headless runtime this build ships (app-kit SDK build), and the CLI.
const sdkDir = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'sdk', 'cleo')
  : path.join(__dirname, '..', '..', 'sdk', 'dist', 'cleo'));
if (gotSingleInstance) controlPipe.start(app.getPath('userData'));
controlPipe.registerIpc({ ipcMain, allow: (root) => projectFolder.allow(root) });
projectFolder.registerIpc({
  ipcMain, BrowserWindow, app, pickDirectory: pickProjectDirectory,
  editorRecord: () => controlPipe.editorRecord(app), sdkDir, cliFile: path.join(__dirname, 'sdk', 'cleo.mjs'),
});

// --- Movie output IPC --------------------------------------------------------------------------
//
// Studio's Render Movie streams its file (or folder of frames) through here; see movieFiles.js.

movieFiles.registerIpc({ ipcMain, BrowserWindow, dialog, pickDirectory, app, folders: dialogFolders });

// --- Asset source tokens IPC -------------------------------------------------------------------
//
// The tokens Studio signs in to asset sources with (Sketchfab), encrypted per user on this computer; see
// sourceTokens.js.

sourceTokens.registerIpc({ ipcMain, app, safeStorage, appOrigin });
// Addons' requests to servers a page cannot read (no CORS: ambientCG), naming Cleo as Poly Haven's terms ask of all.
sourceFetch.registerIpc({ ipcMain, appOrigin, userAgent: `CleoEngine/${app.getVersion()} (+https://cleoengine.com)` });

// --- Window controls IPC -----------------------------------------------------------------------
//
// The menu bar's minimize, maximize / restore and close buttons, and dragging the window by the bar, in the
// frameless app windows; see windowControls.js.

windowControls.registerIpc({ ipcMain, BrowserWindow, screen });

// --- Play window IPC ---------------------------------------------------------------------------
//
// Play ▸ Play in window: the application in a window, and a renderer process, of its own; see playWindow.js.
// Registered before any window exists (this runs at load), so `play` is there for createWindow's handlers.

const play = playWindow.registerIpc({ ipcMain, BrowserWindow, app, screen, shell, appOrigin, icon: APP_ICON });
// Their debug port for VS Code (Options ▸ Studio ▸ Scripts ▸ Debug scripts with), only while Studio asks.
debugPort.registerIpc({ ipcMain, play, product: `Cleo/${app.getVersion()}` });

// --- Dev host IPC ------------------------------------------------------------------------------
//
// Play › Multiplayer's local NetSync host, started by Studio instead of in a terminal; see devHostProcess.js.

devHostProcess.registerIpc({ ipcMain, app, BrowserWindow, utilityProcess });

// --- Agent host IPC ----------------------------------------------------------------------------
//
// The MCP server addon's agent host, which for an installed editor is the Cleo Companion; see agentCompanion.js.

agentCompanion.registerIpc({ ipcMain });

// --- Updater IPC -------------------------------------------------------------------------------
//
// Studio updating itself from GitHub Releases, and the menu bar's Update button; see desktopUpdater.js.
// Installing restarts the app: Studio has saved by then, so every window's unload guard stands down.

const updater = desktopUpdater.registerIpc({
  ipcMain, BrowserWindow, app, shell,
  standDownUnloadGuards: () => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed() && !w.webContents.isDestroyed()) clearedToUnload.add(w.webContents.id);
    }
  },
});
