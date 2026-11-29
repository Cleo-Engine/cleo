// What the companion registers with the system: the cleo-companion:// link (a web editor starts the companion with
// it), starting at login, and its record (companion.json: where it is installed, for the desktop editor and the
// agent host's own MCP server to start it). Only an installed companion registers anything, so running it from the
// repository never takes over the link or the login item -- unless CLEO_COMPANION_INTEGRATE=1 says so; and
// CLEO_COMPANION_INTEGRATE=0 keeps a packaged build under test from registering itself.
//
// Windows: Electron registers the link and the login item itself. Linux (an AppImage): Electron's login item does
// nothing there, and the link needs a .desktop file naming the AppImage, which moves wherever the user keeps it; so
// both are .desktop files this writes, the link one on every start (the path may have changed).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SCHEME = 'cleo-companion';
const DESKTOP_FILE = 'cleo-companion.desktop';

/** The executable to start the companion with: the AppImage itself on Linux, not its mounted copy. */
function executable(env = process.env, execPath = process.execPath) {
  return env.APPIMAGE || execPath;
}

/** A freedesktop entry. Pure: the tests read it. */
function desktopEntry({ exe, args = '', name = 'Cleo Companion', handlesLink = false, icon }) {
  const quoted = `"${exe.replace(/(["\\$`])/g, '\\$1')}"`;
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    'Comment=Runs the Cleo agent host for the Cleo editor',
    `Exec=${quoted}${args ? ` ${args}` : ''}${handlesLink ? ' %u' : ''}`,
    ...(icon ? [`Icon=${icon}`] : []),
    'Terminal=false',
    'Categories=Development;',
    ...(handlesLink ? [`MimeType=x-scheme-handler/${SCHEME};`, 'NoDisplay=true'] : []),
    '',
  ].join('\n');
}

/** Whether this run registers anything. */
function integrates(app, env = process.env) {
  if (env.CLEO_COMPANION_INTEGRATE === '0') return false;
  return app.isPackaged || env.CLEO_COMPANION_INTEGRATE === '1';
}

/** Make cleo-companion:// start this companion. */
function registerLink({ app, log, env = process.env, home = os.homedir() }) {
  if (!integrates(app, env)) return;
  if (process.platform === 'linux') {
    const dir = path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'applications');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, DESKTOP_FILE), desktopEntry({ exe: executable(env), handlesLink: true }));
      const xdg = spawn('xdg-mime', ['default', DESKTOP_FILE, `x-scheme-handler/${SCHEME}`], { stdio: 'ignore' });
      xdg.on('error', () => log('xdg-mime is not available: the cleo-companion link may not open the companion'));
    } catch (err) { log(`could not register the cleo-companion link: ${err?.message ?? err}`); }
    return;
  }
  if (!app.isDefaultProtocolClient(SCHEME)) app.setAsDefaultProtocolClient(SCHEME);
}

function autostartFile(env = process.env, home = os.homedir()) {
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', DESKTOP_FILE);
}

/** Does the companion start at login? */
function startsAtLogin({ app, env = process.env }) {
  if (process.platform === 'linux') return fs.existsSync(autostartFile(env));
  return app.getLoginItemSettings({ args: ['--background'] }).openAtLogin;
}

function setStartAtLogin({ app, on, log, env = process.env }) {
  if (!integrates(app, env)) return;
  if (process.platform === 'linux') {
    const file = autostartFile(env);
    try {
      if (on) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, desktopEntry({ exe: executable(env), args: '--background' })); }
      else if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (err) { log(`could not change start at login: ${err?.message ?? err}`); }
    return;
  }
  app.setLoginItemSettings({ openAtLogin: !!on, args: ['--background'] });
}

/**
 * Record where this companion runs from. The first run of an installed companion also turns start at login on:
 * a web editor cannot start it, so it is there when the editor is. Returns whether this was the first run.
 */
function writeRecord({ app, file, version, log, env = process.env }) {
  if (!integrates(app, env)) return false;
  const first = !fs.existsSync(file);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ exe: executable(env), version, pid: process.pid, at: new Date().toISOString() }, null, 2));
  } catch (err) { log(`could not write ${file}: ${err?.message ?? err}`); }
  if (first) setStartAtLogin({ app, on: true, log, env });
  return first;
}

/** Was this launch a cleo-companion:// link, or a start at login? */
function launchKind(argv) {
  if (argv.some((a) => typeof a === 'string' && a.startsWith(`${SCHEME}:`))) return 'link';
  if (argv.includes('--background')) return 'background';
  return 'user';
}

module.exports = { SCHEME, desktopEntry, executable, integrates, registerLink, startsAtLogin, setStartAtLogin, writeRecord, launchKind };
