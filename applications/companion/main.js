// The Cleo Companion: a tray app that runs the Cleo agent host (applications/mcp: the MCP server and the Claude
// panel's Claude Code) for the editors that have no dev server behind them -- the web editor and the installed
// desktop app. It has no window: a tray icon and its menu, and the questions it puts to the user.
//
//   - The agent host runs as a utility process (hostProcess.js) in companion mode, on its own port (47616) with its
//     own files (paths.js), so a dev checkout's host and this one never meet.
//   - A web editor cannot read the host's token, so the host asks here whether to let it in (approvals.js), with
//     Claude Code as a separate permission; the desktop editor reads the token through its main process and is let
//     in as a dev page is.
//   - It starts at login (on by default), and from its link, cleo-companion://start, which a web editor opens
//     (osIntegration.js). It updates itself from the rolling `companion` release (companionUpdater.js).
//
// Test runs from the repository: CLEO_COMPANION_DIR moves every file (and Electron's own profile) to a scratch
// folder, CLEO_MCP_PORT moves the port, CLEO_COMPANION_TEST_ANSWER answers the questions, and nothing is
// registered with the system (osIntegration.js).

const fs = require('fs');
const path = require('path');
const { app, Tray, Menu, dialog, shell, nativeImage, utilityProcess, Notification } = require('electron');
const paths = require('./paths');
const { HostProcess } = require('./hostProcess');
const { Approvals } = require('./approvals');
const osi = require('./osIntegration');
const { menuTemplate, tooltip } = require('./trayMenu');
const { startUpdater } = require('./companionUpdater');

const env = process.env;
const files = paths.files(env);
fs.mkdirSync(files.dir, { recursive: true });
if (env.CLEO_COMPANION_DIR) app.setPath('userData', path.join(files.dir, 'electron'));
const PORT = Number(env.CLEO_MCP_PORT) || paths.COMPANION_PORT;
const RELEASES = 'https://github.com/arielriveros/cleo/releases/tag/companion';

function log(msg) {
  const line = `${new Date().toISOString()} [companion ${process.pid}] ${msg}\n`;
  try { fs.appendFileSync(files.log, line); } catch { /* best effort */ }
  if (!app.isPackaged) process.stdout.write(line);
}

let tray = null;
let host = null;
let approvals = null;
let updater = null;
/** A downloaded update's version, waiting for a restart. */
let update = null;
let quitting = false;
/** The questions being asked, by the host's id: its cancel closes the dialog. */
const asking = new Map();

if (!app.requestSingleInstanceLock()) {
  // Already running: that one gets our arguments (second-instance) and makes sure its host runs.
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => onLaunch(argv, false));
  // A tray app: no window closing ends it.
  app.on('window-all-closed', () => {});
  app.on('before-quit', (event) => {
    if (quitting || !host) return;
    event.preventDefault();
    quitting = true;
    host.stop().finally(() => app.quit());
  });
  app.whenReady().then(boot).catch((err) => { log(`could not start: ${err?.stack ?? err}`); app.exit(1); });
}

function boot() {
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.cleo.companion' : process.execPath);
  log(`Cleo Companion ${app.getVersion()} starting (${app.isPackaged ? 'installed' : 'from the repository'})`);
  osi.registerLink({ app, log });
  const first = osi.writeRecord({ app, file: files.record, version: app.getVersion(), log });
  fs.mkdirSync(files.workspace, { recursive: true });

  approvals = new Approvals({
    file: files.approvals,
    showMessageBox: (opts) => dialog.showMessageBox(opts),
    log,
    testAnswer: app.isPackaged ? null : env.CLEO_COMPANION_TEST_ANSWER || null,
    onChange: refresh,
  });

  const mcp = paths.mcpDir({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, env });
  const askable = paths.askableOrigins({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, env });
  log(`web editors that may ask: ${askable.join(', ') || '(loopback pages only)'}`);
  host = new HostProcess({
    fork: (entry, args, opts) => utilityProcess.fork(entry, args, opts),
    entry: path.join(mcp, 'src', 'host.mjs'),
    env: hostEnv(askable),
    discoveryFile: files.discovery,
    log,
    logStream: (chunk) => { try { fs.appendFileSync(files.log, chunk); } catch { /* best effort */ } },
  });
  host.on('message', onHostMessage);
  host.on('state', refresh);
  host.on('status', refresh);

  tray = new Tray(trayIcon());
  // Windows and most Linux trays open the menu on a right click; a left click opens it too.
  tray.on('click', () => tray.popUpContextMenu());
  refresh();
  host.start();
  updater = startUpdater({ app, log, onReady: (v) => { update = v; refresh(); } });
  onLaunch(process.argv, first);
}

/** The host's environment: companion mode, its port and files, the web editors that may ask. */
function hostEnv(askable) {
  const e = { ...env };
  // VS Code (or a Claude Code) that started this would otherwise turn every Electron app the host starts into Node.
  delete e.ELECTRON_RUN_AS_NODE;
  Object.assign(e, {
    CLEO_COMPANION: '1',
    CLEO_AGENT_BRIDGE_FILE: files.discovery,
    CLEO_MCP_PORT: String(PORT),
    CLEO_MCP_ASKABLE_ORIGINS: askable.join(','),
    CLEO_ENGINE_FROM_STUDIO: '1',
    CLEO_ENGINE_ROOT: files.workspace,
    CLEO_CLAUDE_CWD: files.workspace,
  });
  // How the host's own MCP server starts the companion should the host be gone (mcp/src/ensureHost.mjs). Not from
  // the repository: there the executable is a bare Electron.
  if (app.isPackaged) e.CLEO_COMPANION_EXE = osi.executable(env);
  return e;
}

function trayIcon() {
  const file = path.join(__dirname, 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const image = nativeImage.createFromPath(file);
  return process.platform === 'win32' ? image : image.resize({ width: 22, height: 22 });
}

function onHostMessage(msg) {
  if (msg?.type === 'approve' && typeof msg.id === 'number') {
    const controller = new AbortController();
    asking.set(msg.id, controller);
    notify(msg.ask === 'terminal' ? 'An editor asks to run Claude Code' : 'An editor asks to connect', `${msg.origin}: answer in the Cleo Companion's window.`);
    approvals.decide({ origin: msg.origin, client: msg.client, want: msg.want ?? [], ask: msg.ask === 'terminal' ? 'terminal' : 'connect' }, controller.signal)
      .then((answer) => host.send({ type: 'answer', id: msg.id, allow: answer.allow, terminal: answer.terminal }))
      .finally(() => asking.delete(msg.id));
  } else if (msg?.type === 'approve-cancel') {
    asking.get(msg.id)?.abort();
  }
}

function notify(title, body) {
  try { if (Notification.isSupported()) new Notification({ title, body, silent: true }).show(); } catch { /* not here */ }
}

/** A launch: this one, or another the system started (the link, a second click on the app, the login start). */
function onLaunch(argv, first) {
  const kind = osi.launchKind(argv);
  if (host && (host.state === 'stopped' || host.state === 'port-busy')) host.start();
  if (kind === 'user' || first) notify('Cleo Companion is running', 'It runs in the tray. Connect the Cleo editor from its Agent chip.');
}

function state() {
  return {
    version: app.getVersion(),
    host: host?.state ?? 'stopped',
    port: host?.port ?? PORT,
    problem: host?.problem ?? null,
    status: host?.status ?? null,
    allowed: approvals?.list() ?? [],
    atLogin: osi.integrates(app) ? osi.startsAtLogin({ app }) : null,
    update,
  };
}

const actions = {
  setTerminal(origin, on) {
    host.send({ type: 'grant', origin, grant: approvals.set(origin, { terminal: on }) });
  },
  remove(origin) {
    approvals.remove(origin);
    host.send({ type: 'grant', origin, grant: null });
  },
  setAtLogin(on) { osi.setStartAtLogin({ app, on, log }); refresh(); },
  openLog() { void shell.openPath(files.log); },
  openFolder() { void shell.openPath(files.dir); },
  checkUpdates() { if (updater) updater.check(); else void shell.openExternal(RELEASES); },
  async installUpdate() {
    if (updater && (await mayEndClaudeCode('Restart to update'))) updater.install();
  },
  async quit() {
    if (await mayEndClaudeCode('Quit')) app.quit();
  },
};

/** Ending the companion ends a running Claude Code: say so first. */
async function mayEndClaudeCode(verb) {
  if (!host?.status?.terminal?.running) return true;
  const res = await dialog.showMessageBox({
    type: 'warning', title: 'Cleo Companion', message: 'Claude Code is running for an editor.',
    detail: `${verb} ends it. Its conversation is saved and the Claude panel can pick it up again.`,
    buttons: [verb, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
  });
  return res.response === 0;
}

function refresh() {
  if (!tray) return;
  const s = state();
  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate(s, actions)));
  tray.setToolTip(tooltip(s));
}
