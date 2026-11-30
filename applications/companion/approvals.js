// Which web editors may use this computer's agent host, as the user answered. A web page cannot hold the host's
// token, so the host asks here (mcp/src/companionLink.mjs) the first time an origin connects, and the answer is
// remembered:
//
//   approvals.json   {version: 1, origins: {"https://studio.cleoengine.com": {terminal: true, at: "<iso>"}}}
//
// `terminal` is the Claude Code terminal, a permission of its own: it is this computer (Claude Code reads and
// changes files and runs commands), while the MCP server alone acts only on the project open in the editor. A "no"
// is not remembered: the editor waits until its user clicks Connect again, and is asked again then.
//
// Dependencies are injected (the dialog, the clock, the file system) so the store and its questions are testable
// without Electron.

const fs = require('fs');
const path = require('path');

/** What the dialog says for a question. Pure: the tests read it. */
function questionFor({ origin, client, want, ask }) {
  let host = origin;
  try { host = new URL(origin).host || origin; } catch { /* not a URL: say it as it is */ }
  const project = client?.project?.name ? ` (project "${client.project.name}")` : '';
  if (ask === 'terminal') {
    return {
      message: `Let ${host} run Claude Code on this computer?`,
      detail: `The Cleo editor at ${origin}${project} wants to start Claude Code here, with your own Claude account. `
        + 'Claude Code can read and change files and run commands on this computer.',
      checkboxLabel: null,
      checkboxChecked: false,
    };
  }
  return {
    message: `Let ${host} use the Cleo Companion?`,
    detail: `The Cleo editor at ${origin}${project} wants to connect. AI agents such as Claude Code can then build and `
      + 'change the project open in it, through the MCP server. You can take this back from the tray (Allowed editors).',
    checkboxLabel: 'Also let it run Claude Code on this computer (Claude Code can read and change files and run commands)',
    checkboxChecked: Array.isArray(want) && want.includes('terminal'),
  };
}

class Approvals {
  /**
   * @param {{ file: string, showMessageBox?: (opts: object) => Promise<{response: number, checkboxChecked: boolean}>,
   *   log?: (m: string) => void, now?: () => Date, testAnswer?: string | null, onChange?: () => void }} opts
   *   `testAnswer` ('allow', 'allow,terminal' or 'deny') answers without a dialog: unpackaged test runs only.
   */
  constructor(opts) {
    this.file = opts.file;
    this.showMessageBox = opts.showMessageBox;
    this.log = opts.log ?? (() => {});
    this.now = opts.now ?? (() => new Date());
    this.testAnswer = opts.testAnswer ?? null;
    this.onChange = opts.onChange ?? (() => {});
    /** @type {Record<string, {terminal: boolean, at: string}>} */
    this.origins = this.read();
    /** One question per origin at a time: a second tab of the same site waits for the same answer. */
    this.asking = new Map();
  }

  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data?.version !== 1 || typeof data.origins !== 'object' || !data.origins) return {};
      const out = {};
      for (const [origin, g] of Object.entries(data.origins)) out[origin] = { terminal: !!g?.terminal, at: String(g?.at ?? '') };
      return out;
    } catch { return {}; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, origins: this.origins }, null, 2));
    fs.renameSync(tmp, this.file);
    this.onChange();
  }

  /** The allowed editors, for the tray. */
  list() {
    return Object.entries(this.origins).map(([origin, g]) => ({ origin, terminal: g.terminal, at: g.at })).sort((a, b) => a.origin.localeCompare(b.origin));
  }

  grantOf(origin) {
    const g = this.origins[origin];
    return g ? { terminal: g.terminal } : null;
  }

  /** Allow `origin`, with or without the terminal. Returns its grant. */
  set(origin, { terminal }) {
    this.origins[origin] = { terminal: !!terminal, at: this.now().toISOString() };
    this.save();
    return this.grantOf(origin);
  }

  /** Take `origin` back altogether. */
  remove(origin) {
    if (!(origin in this.origins)) return;
    delete this.origins[origin];
    this.save();
  }

  /**
   * The host's question (`approve`): what may this editor do? Answered from what the user said before, else by
   * asking them. Resolves to {allow: true|false|null, terminal}.
   * @param {{ origin: string, client: any, want: string[], ask: 'connect' | 'terminal' }} req
   * @param {AbortSignal} [signal] aborted when the editor stops waiting: the dialog closes
   */
  decide(req, signal) {
    const known = this.grantOf(req.origin);
    if (req.ask === 'connect' && known) return Promise.resolve({ allow: true, terminal: known.terminal });
    if (req.ask === 'terminal' && known?.terminal) return Promise.resolve({ allow: true, terminal: true });
    const key = `${req.origin}\n${req.ask}`;
    const pending = this.asking.get(key);
    if (pending) return pending;
    const answer = this.put(req, signal).finally(() => this.asking.delete(key));
    this.asking.set(key, answer);
    return answer;
  }

  async put(req, signal) {
    const said = await this.question(req, signal);
    if (said === null) return { allow: null, terminal: false };
    if (!said.allow) { this.log(`the user did not allow ${req.origin} (${req.ask})`); return { allow: false, terminal: false }; }
    // Asked for the terminal: a yes adds it; asked to connect: the checkbox decides it.
    const terminal = req.ask === 'terminal' ? true : said.terminal;
    this.set(req.origin, { terminal });
    this.log(`the user allowed ${req.origin}${terminal ? ' with Claude Code' : ''}`);
    return { allow: true, terminal };
  }

  /** The user's answer: {allow, terminal}, or null when the dialog was closed unanswered (the editor gave up). */
  async question(req, signal) {
    if (this.testAnswer) {
      const parts = this.testAnswer.split(',');
      return { allow: parts.includes('allow'), terminal: parts.includes('terminal') };
    }
    if (!this.showMessageBox) return null;
    const q = questionFor(req);
    try {
      const res = await this.showMessageBox({
        type: 'question', title: 'Cleo Companion', message: q.message, detail: q.detail,
        ...(q.checkboxLabel ? { checkboxLabel: q.checkboxLabel, checkboxChecked: q.checkboxChecked } : {}),
        buttons: ['Allow', "Don't allow"], defaultId: 1, cancelId: 1, noLink: true,
        ...(signal ? { signal } : {}),
      });
      if (signal?.aborted) return null;
      return { allow: res.response === 0, terminal: !!res.checkboxChecked };
    } catch (err) {
      this.log(`the question could not be shown: ${err?.message ?? err}`);
      return null;
    }
  }
}

module.exports = { Approvals, questionFor };
