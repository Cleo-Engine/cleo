// @ts-check
// Signing a hosted agent in (terminal.mjs): whether it is signed in, and its own login command run for Studio's
// sign-in screen (applications/studio/src/features/agentChat/LoginScreen.tsx).
//
// Each agent signs in the way it always does: its own status command says whether it is signed in, and its own
// login command (`claude auth login`, `codex login`) opens the browser and finishes the sign-in itself. Nothing here
// reads or stores a credential: the host only reads what those commands print, the sign-in page's address so
// Studio can offer it again, and whether the program asks for a code from that page.
//
// Kept free of the terminal module (which uses it): the pty module and the way to free an exited pty come in.

/**
 * - `checking`: the status command runs;
 * - `signed-in` / `signed-out`: what it said;
 * - `unknown`: it could not say (it failed, timed out, or is too old to have the command). Never stops a start:
 *   the agent then signs in on its own in its terminal, as before.
 * @typedef {{ state: 'checking' | 'signed-in' | 'signed-out' | 'unknown', method?: string | null, account?: string | null }} AgentAuth
 */

/** @type {AgentAuth} */
export const UNKNOWN_AUTH = Object.freeze({ state: 'unknown' });

/** Claude Code's `authMethod`, as Studio names it. */
const CLAUDE_METHODS = /** @type {Record<string, string>} */ ({
    'claude.ai': 'Claude subscription',
    console: 'Anthropic Console',
    api_key: 'API key',
    apiKey: 'API key',
});

/**
 * What `claude auth status --json` says. A model provider other than Anthropic's own, set up in Claude Code's
 * settings, needs no sign-in: it counts as signed in.
 * @param {string} stdout
 * @returns {AgentAuth}
 */
export function parseClaudeAuth(stdout) {
    const text = String(stdout ?? '');
    const start = text.indexOf('{');
    if (start < 0) return UNKNOWN_AUTH;
    let status;
    try { status = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1)); } catch { return UNKNOWN_AUTH; }
    if (!status || typeof status !== 'object' || typeof status.loggedIn !== 'boolean') return UNKNOWN_AUTH;
    const provider = typeof status.apiProvider === 'string' ? status.apiProvider : null;
    if (status.loggedIn) {
        const raw = typeof status.authMethod === 'string' ? status.authMethod : null;
        return { state: 'signed-in', method: raw ? CLAUDE_METHODS[raw] ?? raw : null, account: typeof status.email === 'string' ? status.email : null };
    }
    if (provider && provider !== 'firstParty') return { state: 'signed-in', method: provider, account: null };
    return { state: 'signed-out' };
}

/**
 * What `codex login status` says: it exits 0 signed in ("Logged in using ChatGPT", "... an API key"), and says
 * "Not logged in" otherwise.
 * @param {string} output its stdout and stderr together @param {number | null} code its exit code
 * @returns {AgentAuth}
 */
export function parseCodexAuth(output, code) {
    const text = String(output ?? '');
    if (/not logged in/i.test(text)) return { state: 'signed-out' };
    if (code !== 0) return UNKNOWN_AUTH;
    const method = /chatgpt/i.test(text) ? 'ChatGPT' : /api key/i.test(text) ? 'API key' : null;
    return { state: 'signed-in', method, account: null };
}

/**
 * What a program wrote to its terminal, as plain text: the screen-control sequences gone, a hyperlink's address
 * kept beside its text (the agents print their links as OSC 8 hyperlinks), and a jump to another place on the
 * screen read as a line break, so a redraw does not run two lines together.
 * @param {string} raw
 */
export function cleanTerminalText(raw) {
    return String(raw ?? '')
        // OSC 8 hyperlinks: the address, as text (the closing one has none).
        .replace(/\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, (_m, uri) => uri ? ` ${uri} ` : '')
        // Any other OSC (the title, colours).
        .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
        // CSI: a cursor jump is a new line, a move to the right a space, the rest nothing.
        .replace(/\x1b\[[0-?]*[ -/]*([@-~])/g, (_m, final) => final === 'H' || final === 'f' ? '\n' : final === 'C' ? ' ' : '')
        // Two-character escapes and character-set picks.
        .replace(/\x1b[()*+][0-9A-Za-z]|\x1b[=>78DEMc]/g, '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

/** Where the agents' own sign-in pages are: preferred over any other address in what a login prints. */
const SIGN_IN_HOSTS = /(^|\.)(claude\.ai|claude\.com|anthropic\.com|openai\.com|chatgpt\.com)$/i;

/**
 * The sign-in page's address in a login's output (cleanTerminalText's), or null before it printed one. Never the
 * program's own local callback.
 * @param {string} text
 */
export function signInUrl(text) {
    /** @type {string[]} */
    const found = [];
    for (const m of String(text ?? '').matchAll(/https:\/\/[^\s"'<>`]+/g)) {
        const url = m[0].replace(/[).,;:!?\]]+$/, '');
        let host;
        try { host = new URL(url).hostname; } catch { continue; }
        if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host)) continue;
        found.push(url);
    }
    return found.find(u => SIGN_IN_HOSTS.test(new URL(u).hostname)) ?? found[0] ?? null;
}

/** Whether the login asks for a code from the sign-in page (Claude Code: "Paste code here if prompted >"). @param {string} text */
export function asksForCode(text) {
    return /paste (the )?code here/i.test(String(text ?? ''));
}

/** The last line a login printed, to say why it failed. @param {string} text */
export function lastLine(text) {
    const lines = String(text ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const line = lines[lines.length - 1] ?? '';
    return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}

/** Wide enough that no sign-in address is ever wrapped onto a second line. */
const LOGIN_COLS = 1000;
/** The output kept: the address and the prompt come early, the error last. */
const OUTPUT_KEPT = 64 * 1024;

/**
 * One run of an agent's login command, in a pseudo-terminal of its own (as a user would run it). It says where the
 * sign-in page is once it printed it, and whether it asks for a code; a code is typed into it as a user would.
 */
export class LoginRun {
    /**
     * @param {{ pty: { spawn: (file: string, args: string[] | string, opts: object) => any }, file: string,
     *   args: string[] | string, cwd: string, env: Record<string, string | undefined>,
     *   release?: (proc: any) => void, onChange: (run: LoginRun) => void, onExit: (code: number | null, run: LoginRun) => void }} o
     *   `release` frees the pty once its program exited (terminal.mjs releaseExited).
     */
    constructor(o) {
        this.output = '';
        /** @type {string | null} */
        this.url = null;
        this.needsCode = false;
        this.done = false;
        /** Ended by cancel(), not by the program. */
        this.cancelled = false;
        this.killed = false;
        this.proc = o.pty.spawn(o.file, o.args, { name: 'xterm-256color', cols: LOGIN_COLS, rows: 30, cwd: o.cwd, env: o.env });
        const proc = this.proc;
        proc.onData((/** @type {string} */ d) => {
            this.output = (this.output + d).slice(-OUTPUT_KEPT);
            const text = cleanTerminalText(this.output);
            const url = this.url ?? signInUrl(text);
            const needsCode = asksForCode(text);
            if (url === this.url && needsCode === this.needsCode) return;
            this.url = url;
            this.needsCode = needsCode;
            o.onChange(this);
        });
        proc.onExit((/** @type {{ exitCode?: number }} */ e) => {
            o.release?.(proc);
            if (this.done) return;
            this.done = true;
            o.onExit(typeof e?.exitCode === 'number' ? e.exitCode : null, this);
        });
    }

    /** The text it printed, plain. */
    get text() { return cleanTerminalText(this.output); }

    /** Type the code the sign-in page showed, then Enter. Control characters are dropped. @param {string} code */
    submitCode(code) {
        if (this.done) return;
        const clean = String(code ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 2000);
        if (!clean) return;
        try { this.proc.write(`${clean}\r`); } catch { /* it just exited */ }
    }

    /** Stop it. Once: on Windows a second kill() of a closing pty ends the agent host itself (terminal.mjs stop()). */
    cancel() {
        if (this.done || this.killed) return;
        this.killed = true;
        this.cancelled = true;
        try { this.proc.kill(); } catch { /* gone already */ }
    }
}
