// The installed editor's line to the Cleo Companion (applications/companion): the small app that runs the agent
// host -- the MCP server and the Claude panel's Claude Code -- for editors with no dev server behind them. The page
// cannot read files, so this reads the companion's discovery file for it (the editor then links with the token,
// trusted like a dev server's page: no question in the companion), and starts the companion when it is installed
// but not running. A dev run (desktop:dev) never comes here: its editor finds the checkout's host through the dev
// server (app-kit vite.preset.ts).
//
// Paths: the companion keeps its data in ~/.cleo/companion/ (CLEO_COMPANION_DIR moves it, for tests): its
// discovery file agent-bridge.json ({role:'host', port, token, pid, version, companion:true}) and companion.json
// ({exe, version, pid}), which it rewrites on every start so its launchers know where it is installed.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

/** The companion host's port: applications/mcp/src/discovery.mjs COMPANION_PORT, and the editor's companion.ts. */
const COMPANION_PORT = 47616;
const START_TIMEOUT_MS = 20000;

function companionDir(env = process.env) {
  return env.CLEO_COMPANION_DIR || path.join(os.homedir(), '.cleo', 'companion');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/** The running companion host's `{port, token, version}`, or null. */
function discovery(env = process.env) {
  const info = readJson(path.join(companionDir(env), 'agent-bridge.json'));
  if (info?.role !== 'host' || typeof info.port !== 'number' || typeof info.token !== 'string' || typeof info.pid !== 'number') return null;
  if (!alive(info.pid)) return null;
  return { port: info.port, token: info.token, version: info.version ?? null };
}

/** Where the companion is installed, from its own record, or null when it never ran here. */
function installed(env = process.env) {
  const record = readJson(path.join(companionDir(env), 'companion.json'));
  if (typeof record?.exe !== 'string' || !fs.existsSync(record.exe)) return null;
  return { exe: record.exe, version: record.version ?? null };
}

/**
 * Start the companion unless its host already runs, and wait for the host. `{ok}`, or `{ok:false, code, error}`
 * with code 'not-installed' (the editor then offers the download) or 'no-start'.
 */
async function startCompanion(env = process.env) {
  if (discovery(env)) return { ok: true };
  const app = installed(env);
  if (!app) return { ok: false, code: 'not-installed', error: 'The Cleo Companion is not installed on this computer.' };
  const childEnv = { ...env };
  // A Claude Code or VS Code that started this editor may have left it: the companion would run as plain Node.
  delete childEnv.ELECTRON_RUN_AS_NODE;
  try {
    const child = spawn(app.exe, ['--background'], { detached: true, stdio: 'ignore', windowsHide: true, env: childEnv });
    child.on('error', () => { /* reported as a start that did not come up */ });
    child.unref();
  } catch (err) {
    return { ok: false, code: 'no-start', error: `The Cleo Companion could not be started: ${err?.message ?? err}` };
  }
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    if (discovery(env)) return { ok: true };
  }
  return { ok: false, code: 'no-start', error: 'The Cleo Companion did not start its agent host. Open it from the Start menu (or your apps) to see why.' };
}

function registerIpc({ ipcMain }) {
  ipcMain.handle('agent:discovery', () => discovery());
  ipcMain.handle('agent:start-companion', () => startCompanion());
}

module.exports = { COMPANION_PORT, companionDir, discovery, installed, startCompanion, registerIpc };
