// The agent host (applications/mcp/src/host.mjs), run by the companion as an Electron utility process: the same host
// a dev checkout runs on Node, in companion mode (CLEO_COMPANION=1, host.mjs header). It talks to this process over
// the utility process's port (mcp/src/companionLink.mjs): the questions about web editors come here, the tray's
// changes go there. This keeps it running: restarted when it crashes, never fought over its port.
//
//   state: 'starting' | 'ready' | 'port-busy' | 'restarting' | 'stopped'

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

/** host.mjs exit codes. */
const EXIT_HOST_RUNNING = 3;
const EXIT_PORT_IN_USE = 4;
/** A crash restarts the host after this, doubling up to MAX; a host that ran a while starts the count again. */
const RESTART_MS = 1000;
const RESTART_MAX_MS = 60_000;
const STEADY_MS = 5 * 60_000;
/** Something else holds the port: look again this often. */
const PORT_RETRY_MS = 60_000;
/** A host asked to stop gets this long before it is killed. */
const STOP_MS = 3000;

class HostProcess extends EventEmitter {
  /**
   * @param {{ fork: (entry: string, args: string[], opts: object) => any, entry: string, env: Record<string, string>,
   *   discoveryFile: string, log: (m: string) => void, logStream?: (chunk: string) => void,
   *   setTimer?: typeof setTimeout, killPid?: (pid: number) => void }} opts
   *   `fork` is Electron's utilityProcess.fork (a fake in tests).
   */
  constructor(opts) {
    super();
    this.fork = opts.fork;
    this.entry = opts.entry;
    this.env = opts.env;
    this.discoveryFile = opts.discoveryFile;
    this.log = opts.log;
    this.logStream = opts.logStream ?? (() => {});
    this.setTimer = opts.setTimer ?? setTimeout;
    this.killPid = opts.killPid ?? ((pid) => process.kill(pid));
    this.child = null;
    this.state = 'stopped';
    this.port = null;
    this.version = null;
    this.status = null;
    this.problem = null;
    this.delay = RESTART_MS;
    this.startedAt = 0;
    this.stopping = false;
    this.timer = null;
  }

  setState(state, problem = null) {
    this.state = state;
    this.problem = problem;
    this.emit('state', state);
  }

  start() {
    if (this.child) return;
    this.stopping = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.setState('starting');
    this.startedAt = Date.now();
    const child = this.fork(this.entry, [], {
      cwd: path.dirname(this.entry), env: this.env, stdio: 'pipe', serviceName: 'Cleo agent host',
    });
    this.child = child;
    child.stdout?.on('data', (d) => this.logStream(String(d)));
    child.stderr?.on('data', (d) => this.logStream(String(d)));
    child.on('message', (msg) => this.onMessage(msg));
    child.on('exit', (code) => this.onExit(child, code));
    child.once?.('spawn', () => this.log(`agent host started (pid ${child.pid})`));
  }

  onMessage(msg) {
    if (msg?.type === 'ready') {
      this.port = msg.port;
      this.version = msg.version;
      this.setState('ready');
    } else if (msg?.type === 'status') {
      this.status = msg;
      this.emit('status', msg);
    } else if (msg?.type === 'fatal') {
      this.log(`agent host: ${msg.message}`);
      this.fatal = msg;
    }
    this.emit('message', msg);
  }

  onExit(child, code) {
    if (this.child !== child) return;
    this.child = null;
    this.status = null;
    this.emit('status', null);
    if (this.stopping) { this.setState('stopped'); this.log('agent host stopped'); return; }
    const fatal = this.fatal;
    this.fatal = null;
    if (code === EXIT_PORT_IN_USE) {
      this.setState('port-busy', fatal?.message ?? 'The port is taken by another program.');
      this.later(PORT_RETRY_MS);
      return;
    }
    if (code === EXIT_HOST_RUNNING) {
      // Ours, left over (the companion crashed and its host lived on): stop it, then take over.
      const pid = fatal?.pid ?? readPid(this.discoveryFile);
      if (pid && pid !== process.pid) {
        this.log(`stopping the agent host a previous run left behind (pid ${pid})`);
        try { this.killPid(pid); } catch { /* gone already */ }
      }
      this.setState('restarting');
      this.later(RESTART_MS);
      return;
    }
    if (Date.now() - this.startedAt > STEADY_MS) this.delay = RESTART_MS;
    this.log(`agent host exited (code ${code}); restarting in ${Math.round(this.delay / 1000)} s`);
    this.setState('restarting', `The agent host stopped (code ${code}).`);
    this.later(this.delay);
    this.delay = Math.min(RESTART_MAX_MS, this.delay * 2);
  }

  later(ms) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.setTimer(() => { this.timer = null; this.start(); }, ms);
  }

  send(msg) {
    try { this.child?.postMessage(msg); return !!this.child; } catch { return false; }
  }

  /** Stop the host: asked to shut down (it removes its discovery file and ends Claude Code), then killed. */
  stop() {
    this.stopping = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const child = this.child;
    if (!child) { this.setState('stopped'); return Promise.resolve(); }
    return new Promise((resolve) => {
      const done = () => { clearTimeout(kill); resolve(); };
      const kill = this.setTimer(() => { try { child.kill(); } catch { /* gone */ } resolve(); }, STOP_MS);
      child.once('exit', done);
      this.send({ type: 'shutdown' });
    });
  }
}

function readPid(file) {
  try {
    const info = JSON.parse(fs.readFileSync(file, 'utf8'));
    return info?.companion && typeof info.pid === 'number' ? info.pid : null;
  } catch { return null; }
}

module.exports = { HostProcess, EXIT_HOST_RUNNING, EXIT_PORT_IN_USE };
