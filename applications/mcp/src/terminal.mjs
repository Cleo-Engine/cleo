// @ts-check
// The AI agents hosted inside Studio. The agent host runs the user's own agent CLI, unmodified, in a
// pseudo-terminal (node-pty) and streams it to Studio's Agent window
// (applications/studio/src/features/agentChat/AgentTerminalView.tsx). Two agents run this way, each in a
// terminal of its own, side by side:
//   - `claude`: Claude Code (TerminalManager, below);
//   - `codex`: OpenAI's Codex CLI (codexTerminal.mjs).
//
// Each signs in the way it always does, through its own login, so it runs on the user's own plan. Nothing here
// reads, stores or passes on a credential, and nothing limits how it signs in. The `cleo` MCP server goes in
// through each CLI's own configuration, so the session works on the open project through the same tools as
// that agent anywhere else.
//
// A headless terminal mirrors each screen, so a Studio that reloads (or a second tab) gets the exact screen
// back as a snapshot instead of a replay of the raw stream.
//
// Wire protocol, on Studio's bridge socket (bridge.mjs). `provider` names the agent, 'claude' when it is left
// out (a Studio from before there were two):
//   editor -> host   {type:'term', provider, op:'attach'}                 the screen as a snapshot, then live output
//   editor -> host   {type:'term', provider, op:'start', cols, rows, resume?, auto?}   start the agent (see start())
//   editor -> host   {type:'term', provider, op:'input', data} | {op:'resize', cols, rows} | {op:'stop'}
//   editor -> host   {type:'term', provider, op:'sessions', reqId}         the saved conversations, for the picker
//   editor -> host   {type:'term', provider, op:'auth', quiet?}            check again whether the agent is signed in
//                                                                         (quiet: the sign-in screen's own polling)
//   editor -> host   {type:'term', provider, op:'login', method} | {op:'login-code', code} | {op:'login-cancel'}
//                                                                         sign it in through its own login (agentLogin.mjs)
//   host -> editor   {type:'term-event', event: {provider, kind:'snapshot', data, state} | {provider, kind:'output', data}
//                                                | {provider, kind:'state', ...state}
//                                                | {provider, kind:'sessions', reqId, sessions, error?}}
//
// The conversation a session is on is followed and remembered in the host's data folder, so a host that starts
// again (Studio's dev server restarted, the machine rebooted) picks the window's conversation back up instead of
// opening a blank one.
//
// Whether each agent is signed in is its own status command's answer (`auth` in the state), asked when the program
// is found, after a session or a sign-in ends, and when Studio asks: its sign-in screen asks every few seconds,
// so a sign-in made elsewhere ends it. Signed out, Studio shows that screen instead of starting the agent; its
// buttons run the agent's own login command (`login`).

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withoutAgentSession } from './env.mjs';
import { LoginRun, UNKNOWN_AUTH, cleanTerminalText, lastLine, parseClaudeAuth } from './agentLogin.mjs';
import {
    SESSION_ID, claudeConfigDir, isClaudeProcess, isSaved, listConversations, liveSessions, openElsewhere, processRecord,
} from './claudeSessions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MCP_ENTRY = path.join(HERE, 'index.mjs');
const PACKAGE_DIR = path.dirname(HERE);
/** The engine checkout this host runs from: where the agents start, so they see the docs and the code. */
export const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

const SCROLLBACK = 10000;
/** Output is batched this long before it goes to Studio: a redraw arrives as many small writes. */
const FLUSH_MS = 8;
export const IS_WIN = process.platform === 'win32';
/** How often the running session's record is read: it names the conversation (/clear moves to a new one). */
const SESSION_POLL_MS = 1500;
/** The window's own conversations remembered for the picker (the newest). */
export const HOSTED_KEPT = 300;

/** How long a status command may take: a program that starts cold takes a second or two. */
const AUTH_TIMEOUT_MS = 15000;

/** The agents Studio can host, by the `provider` its frames carry. */
export const PROVIDERS = /** @type {const} */ (['claude', 'codex']);

/**
 * Added to the agent's own system prompt (an ordinary CLI flag or configuration key). Kept free of characters
 * cmd.exe treats specially, since a .cmd install runs through it.
 */
export const TERMINAL_PROMPT = 'You are running in a terminal panel inside the Cleo game editor. The cleo MCP '
    + 'tools act on the project open in that editor, live, and the user watches each change in the viewport '
    + 'as you make it. Prefer those tools for anything in the project; the files in this folder are the '
    + 'engine and its docs.';

/** The same, for the Cleo Companion: its folder holds only Studio's engine declarations and docs (engineFiles.mjs). */
export const COMPANION_PROMPT = 'You are running in a terminal panel inside the Cleo game editor. The cleo MCP '
    + 'tools act on the project open in that editor, live, and the user watches each change in the viewport '
    + 'as you make it. Use those tools for anything in the project; this folder only holds a reference copy of '
    + 'the engine type declarations (dist) and docs (docs).';

/** Is this host the Cleo Companion's (host.mjs companion mode)? @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env */
export const inCompanion = env => env.CLEO_COMPANION === '1';

/**
 * The hosted Claude Code runs the Cleo tools without asking (an ordinary CLI permission flag): each change is one
 * undo step in Studio the user is watching. execute_js included: Studio's Allow code execution switch
 * (the Agent chip) is what gates it.
 */
export const ALLOWED_TOOLS = 'mcp__cleo__*';

/** The PATH of `env`, whatever its case. @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env */
export function pathDirs(env) {
    const pathVar = env.PATH ?? env.Path ?? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
    return String(pathVar).split(path.delimiter).filter(Boolean);
}

/**
 * The first of `names` in `dirs`.
 * @param {string[]} dirs @param {string[]} names @returns {string | null}
 */
export function firstIn(dirs, names) {
    for (const dir of dirs) {
        for (const name of names) {
            const file = path.join(dir, name);
            if (isFile(file)) return file;
        }
    }
    return null;
}

/**
 * Where the user's `claude` is: CLEO_CLAUDE_PATH, then PATH, then where the native installer puts it.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function findClaude(env = process.env) {
    const override = env.CLEO_CLAUDE_PATH;
    if (override) return isFile(override) ? override : null;
    const names = IS_WIN ? ['claude.exe', 'claude.cmd', 'claude.bat'] : ['claude'];
    const dirs = pathDirs(env);
    dirs.push(path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), '.claude', 'local'));
    // An npm global install: on the PATH of a terminal, not always of a program started at login (the companion).
    if (IS_WIN && env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'));
    return firstIn(dirs, names);
}

/** @param {string} file */
export function isFile(file) {
    try { return fs.statSync(file).isFile(); } catch { return false; }
}

/** @param {string} s cmd.exe quoting: our arguments never hold a double quote (see TERMINAL_PROMPT). */
const cmdQuote = s => /[\s&|<>^()]/.test(s) ? `"${s}"` : s;

/**
 * How to run a CLI with `args`. A .cmd shim (an npm install) has to go through cmd.exe; node-pty takes a
 * ready command line on Windows, so it gets one.
 * @param {string} program @param {string[]} args
 * @returns {{ file: string, args: string[] | string }}
 */
export function cliCommand(program, args) {
    if (IS_WIN && /\.(cmd|bat)$/i.test(program)) {
        return { file: process.env.ComSpec || 'cmd.exe', args: `/d /s /c "${[program, ...args].map(cmdQuote).join(' ')}"` };
    }
    return { file: program, args };
}

/** The name it had while Claude Code was the only agent. */
export const claudeCommand = cliCommand;

/**
 * @typedef {{ code: 'not-installed' | 'no-claude' | 'no-codex' | 'start-failed' | 'resume-failed', message: string }} Problem
 * @typedef {{ provider: string, available: boolean, problem: Problem | null, running: boolean, pid: number | null, started: boolean,
 *   exitCode: number | null, cols: number, rows: number, cwd: string, program: { path: string, version: string | null } | null,
 *   claude?: { path: string, version: string | null } | null,
 *   windowsBuild: number | null, sessionId: string | null, resumable: boolean, busy: boolean, title: string | null,
 *   auth: import('./agentLogin.mjs').AgentAuth, login: LoginState | null }} TerminalState
 * @typedef {{ method: string, url: string | null, needsCode: boolean, error: string | null, running: boolean }} LoginState
 *   A sign-in through the agent's own login: running (the sign-in page's address once printed, whether it asks for
 *   a code from that page), or ended without signing in (`error`).
 * @typedef {{ spawn: (file: string, args: string[] | string, opts: object) => any }} PtyModule
 * @typedef {{ pty: PtyModule, Terminal: any, SerializeAddon: any }} TerminalModules
 * @typedef {{ bridge: import('./bridge.mjs').EditorBridge, dataDir: string, discoveryFile: string,
 *   log?: (m: string) => void, cwd?: string, env?: NodeJS.ProcessEnv | Record<string, string | undefined>, modules?: TerminalModules,
 *   electron?: boolean }} AgentTerminalOptions
 *   `modules` replaces the real node-pty / xterm (tests); `electron`, whether this host runs on Electron (the companion).
 * @typedef {{ args: string[], sessionId?: string | null, log?: string }} StartPlan
 */

/** The provider a `term` frame is for. @param {any} msg @returns {string} */
export const providerOf = msg => typeof msg?.provider === 'string' ? msg.provider : 'claude';

/**
 * One hosted agent CLI: its pseudo-terminal, the mirror of its screen, and Studio's end of the wire. What differs
 * between agents (where the program is, how it is started, how its conversations are followed) is the subclass's.
 */
export class AgentTerminal {
    /**
     * @param {AgentTerminalOptions} opts
     * @param {{ provider: string, label: string, fixedPath?: string | null }} who
     *   `label` names the program in the log and its messages; `fixedPath` replaces the PATH lookup (tests).
     */
    constructor(opts, who) {
        this.provider = who.provider;
        this.label = who.label;
        this.bridge = opts.bridge;
        this.dataDir = opts.dataDir;
        this.discoveryFile = opts.discoveryFile;
        this.log = opts.log ?? (() => {});
        this.env = opts.env ?? process.env;
        this.cwd = opts.cwd ?? this.env.CLEO_CLAUDE_CWD ?? REPO_ROOT;
        this.electron = opts.electron ?? !!process.versions.electron;
        /** @type {TerminalModules | null} */
        this.modules = opts.modules ?? null;
        this.fixedPath = who.fixedPath ?? null;
        /** @type {string | null} */
        this.programPath = null;
        /** @type {string | null} */
        this.programVersion = null;
        /** @type {Problem | null} */
        this.problem = null;
        /** @type {any} the node-pty process */
        this.proc = null;
        /** @type {WeakSet<object>} the processes stop() has killed already (it kills each one once) */
        this.killed = new WeakSet();
        /** @type {any} the headless mirror of the screen */
        this.mirror = null;
        /** @type {any} */
        this.serializer = null;
        this.cols = 100;
        this.rows = 30;
        this.started = false;
        /** @type {number | null} */
        this.exitCode = null;
        this.pending = '';
        /** @type {NodeJS.Timeout | null} */
        this.flushTimer = null;
        /** @type {string[] | null} output that arrived while a snapshot was being taken */
        this.held = null;
        /** @type {Promise<void>} snapshots one at a time */
        this.snapshots = Promise.resolve();
        /** @type {string | null} the conversation the session is on, or was on when it ended */
        this.sessionId = null;
        /** The agent is working on a turn, not waiting for the user. */
        this.busy = false;
        /** @type {string | null} the terminal title the agent set last: Studio's header after a reload */
        this.title = null;
        /**
         * @type {import('./agentLogin.mjs').AgentAuth} whether it is signed in. Checking from the start: Studio waits
         * for the answer before it starts the agent.
         */
        this.auth = { state: 'checking' };
        /** Bumped per status check: only the last one's answer counts. */
        this.authCheck = 0;
        /** A status check runs: a quiet one waits for the next turn instead of starting a second. */
        this.authRunning = false;
        /** @type {LoginState | null} */
        this.loginState = null;
        /** @type {LoginRun | null} the login command running for Studio's sign-in screen */
        this.loginRun = null;
        this.disposed = false;
        this.bridge.on('term', msg => {
            if (providerOf(msg) !== this.provider) return;
            this.onMessage(msg).catch(err => this.log(`${this.provider} terminal: ${err?.stack ?? err}`));
        });
    }

    // --- what each agent says for itself -----------------------------------------------------------------

    /** Where the program is, or null. @returns {string | null} */
    findProgram() { return null; }

    /** Why the program cannot be run when it is not found. @returns {Problem} */
    missingProblem() { return { code: 'no-claude', message: `${this.label} is not installed on this machine.` }; }

    /** The version in what `--version` printed. @param {string} out */
    parseVersion(out) { return /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null; }

    /**
     * How to start it for `opts` (start()), or why it cannot be.
     * @param {{ resume?: unknown, auto?: boolean }} _opts @returns {StartPlan | { refuse: string }}
     */
    plan(_opts) { return { args: [] }; }

    /** It started on `plan`. @param {any} _proc @param {StartPlan} _plan */
    onStart(_proc, _plan) {}

    /** It exited. */
    onExit() {}

    /** The terminal title changed (an OSC sequence in its output). @param {string} raw */
    onTitle(raw) { this.title = raw; }

    /** Whether the conversation it is on is saved, so it can be picked up. */
    resumable() { return false; }

    /** The saved conversations, for Studio's picker. @param {unknown} reqId */
    async sendSessions(reqId) { this.send({ kind: 'sessions', reqId, sessions: [] }); }

    /** Extra fields of its state. @returns {Record<string, unknown>} */
    extraState() { return {}; }

    /** The arguments of its status command, or null when it has none (its auth then stays unknown). @returns {string[] | null} */
    authCommand() { return null; }

    /**
     * What its status command said.
     * @param {string} _stdout @param {string} _stderr @param {number | null} _code
     * @returns {import('./agentLogin.mjs').AgentAuth}
     */
    parseAuth(_stdout, _stderr, _code) { return UNKNOWN_AUTH; }

    /** The arguments of its login command for a sign-in `method`, or null for one it does not have. @param {string} _method @returns {string[] | null} */
    loginArgs(_method) { return null; }

    // --- the terminal --------------------------------------------------------------------------------------

    /** Load node-pty and the headless terminal, and find the program. Never throws: problems go in the state. */
    async init() {
        if (!this.modules) {
            try {
                const ptyMod = await import('node-pty');
                const headless = await import('@xterm/headless');
                const serialize = await import('@xterm/addon-serialize');
                this.modules = {
                    pty: /** @type {any} */ (ptyMod).default ?? ptyMod,
                    Terminal: (/** @type {any} */ (headless).default ?? headless).Terminal,
                    SerializeAddon: (/** @type {any} */ (serialize).default ?? serialize).SerializeAddon,
                };
            } catch (err) {
                const fix = inCompanion(this.env) ? 'Reinstall the Cleo Companion.' : `Run "npm install" in ${PACKAGE_DIR}.`;
                this.problem = { code: 'not-installed', message: `The terminal packages are not installed (${/** @type {any} */ (err)?.message ?? err}). ${fix}` };
                this.log(`terminal unavailable: ${this.problem.message}`);
                return;
            }
        }
        this.locate();
    }

    /** (Re)find the program; a user who installs it while Studio is open just presses Check again. */
    locate() {
        if (!this.modules) return;
        const missing = this.missingProblem();
        this.programPath = this.fixedPath ?? this.findProgram();
        if (!this.programPath) {
            this.problem = missing;
            this.auth = UNKNOWN_AUTH;
            return;
        }
        if (this.problem?.code === missing.code) this.problem = null;
        const found = this.programPath;
        this.checkAuth();
        const { file, args } = cliCommand(found, ['--version']);
        execFile(file, typeof args === 'string' ? [args] : args,
            { windowsHide: true, timeout: 15000, env: withoutAgentSession(this.env), windowsVerbatimArguments: typeof args === 'string' },
            (err, stdout) => {
                if (err || this.programPath !== found) return;
                const v = this.parseVersion(String(stdout));
                if (v && v !== this.programVersion) { this.programVersion = v; this.sendState(); }
            });
    }

    get running() { return !!this.proc; }

    /** @returns {TerminalState} */
    state() {
        return {
            provider: this.provider,
            available: !!this.modules && !!this.programPath,
            problem: this.problem,
            running: !!this.proc,
            pid: this.proc?.pid ?? null,
            started: this.started,
            exitCode: this.exitCode,
            cols: this.cols,
            rows: this.rows,
            cwd: this.cwd,
            program: this.programPath ? { path: this.programPath, version: this.programVersion } : null,
            // Studio's terminal adapts to a ConPTY (its reflow and wrapping differ): xterm's windowsPty.
            windowsBuild: IS_WIN ? Number(os.release().split('.')[2]) || null : null,
            sessionId: this.sessionId,
            resumable: this.resumable(),
            busy: !!this.proc && this.busy,
            title: this.title,
            auth: this.auth,
            login: this.loginState,
            ...this.extraState(),
        };
    }

    // --- signing in (agentLogin.mjs) -------------------------------------------------------------------------

    /**
     * Ask the program whether it is signed in, with its own status command. Signed in, it stays so while it is
     * asked again (nothing flickers, nothing waits); otherwise the state says it is checking. A failed or slow
     * check says `unknown`, which never stops a start.
     *
     * `quiet`: the sign-in screen asking every few seconds, so a sign-in made elsewhere (another editor, a
     * terminal) is seen without a click. It never says `checking`, never runs beside another check, and an
     * answer that changes nothing is neither sent nor logged.
     * @param {{ quiet?: boolean }} [opts]
     */
    checkAuth(opts = {}) {
        if (this.disposed || !this.modules) return;
        const quiet = !!opts.quiet;
        if (quiet && (this.authRunning || this.loginRun)) return;
        const args = this.authCommand();
        const program = this.programPath;
        if (!args || !program) { this.auth = UNKNOWN_AUTH; this.sendState(); return; }
        const check = ++this.authCheck;
        if (!quiet && this.auth.state !== 'signed-in') { this.auth = { state: 'checking' }; this.sendState(); }
        this.authRunning = true;
        const { file, args: argv } = cliCommand(program, args);
        execFile(file, typeof argv === 'string' ? [argv] : argv,
            { windowsHide: true, timeout: AUTH_TIMEOUT_MS, cwd: this.cwd, env: this.spawnEnv(), windowsVerbatimArguments: typeof argv === 'string' },
            (err, stdout, stderr) => {
                if (check !== this.authCheck) return;
                this.authRunning = false;
                if (this.programPath !== program || this.disposed) return;
                const e = /** @type {any} */ (err);
                const code = !e ? 0 : typeof e.code === 'number' ? e.code : null;
                const auth = e?.killed ? UNKNOWN_AUTH : this.parseAuth(String(stdout ?? ''), String(stderr ?? ''), code);
                const same = auth.state === this.auth.state && (auth.method ?? null) === (this.auth.method ?? null)
                    && (auth.account ?? null) === (this.auth.account ?? null);
                this.auth = auth;
                if (quiet && same) return;
                this.log(`${this.label} sign-in: ${auth.state}${auth.method ? ` (${auth.method})` : ''}`);
                this.sendState();
            });
    }

    /**
     * Sign in through the program's own login command, for Studio's sign-in screen: it opens the browser and
     * finishes on its own; the state carries the page's address (to offer it again) and whether it wants a code.
     * Not while a session or another sign-in runs.
     * @param {string} method
     */
    startLogin(method) {
        if (this.proc || this.loginRun || !this.modules || !this.programPath) { this.sendState(); return; }
        const args = this.loginArgs(method);
        if (!args) {
            this.loginState = { method, url: null, needsCode: false, error: `${this.label} has no "${method}" sign-in.`, running: false };
            this.sendState();
            return;
        }
        const { file, args: argv } = cliCommand(this.programPath, args);
        this.loginState = { method, url: null, needsCode: false, error: null, running: true };
        try {
            this.loginRun = new LoginRun({
                pty: this.modules.pty, file, args: argv, cwd: this.cwd, env: this.spawnEnv(), release: releaseExited,
                onChange: run => {
                    if (this.loginRun !== run || !this.loginState) return;
                    this.loginState = { ...this.loginState, url: run.url, needsCode: run.needsCode };
                    this.sendState();
                },
                onExit: (code, run) => this.onLoginExit(code, run),
            });
        } catch (err) {
            this.loginRun = null;
            this.loginState = { method, url: null, needsCode: false, error: `Could not start the ${this.label} sign-in: ${/** @type {any} */ (err)?.message ?? err}`, running: false };
            this.log(this.loginState.error ?? '');
            this.sendState();
            return;
        }
        this.log(`${this.label} sign-in started (${method}): ${args.join(' ')}`);
        this.sendState();
    }

    /** @param {number | null} code @param {LoginRun} run */
    onLoginExit(code, run) {
        if (this.loginRun !== run) return;
        this.loginRun = null;
        const method = this.loginState?.method ?? '';
        if (run.cancelled || code === 0) {
            this.loginState = null;
            this.log(`${this.label} sign-in ${run.cancelled ? 'cancelled' : 'finished'}`);
        } else {
            const why = lastLine(cleanTerminalText(run.output));
            this.loginState = { method, url: null, needsCode: false, running: false,
                error: why || `The ${this.label} sign-in ended without signing in (code ${code ?? '?'}).` };
            this.log(`${this.label} sign-in failed (code ${code}): ${why}`);
        }
        this.sendState();
        if (!this.disposed) this.checkAuth();
    }

    /** @param {any} msg */
    async onMessage(msg) {
        switch (msg?.op) {
            case 'attach': await this.snapshot(); return;
            case 'start': this.start({ cols: msg.cols, rows: msg.rows, resume: msg.resume, auto: !!msg.auto }); return;
            case 'input': if (this.proc && typeof msg.data === 'string') this.proc.write(msg.data); return;
            case 'resize': this.resize(msg.cols, msg.rows); return;
            case 'stop': this.stop('stopped from Studio'); return;
            case 'sessions': await this.sendSessions(msg.reqId); return;
            case 'auth':
                // The sign-in screen watching for a sign-in made elsewhere: what it shows stays as it is.
                if (msg.quiet) { if (this.programPath) this.checkAuth({ quiet: true }); return; }
                // Check again (the sign-in screen's button): a sign-in that failed is put away first.
                if (this.loginState && !this.loginState.running) this.loginState = null;
                if (!this.programPath) this.locate(); else this.checkAuth();
                this.sendState();
                return;
            case 'login': this.startLogin(String(msg.method ?? '')); return;
            case 'login-code': if (typeof msg.code === 'string') this.loginRun?.submitCode(msg.code); return;
            case 'login-cancel': this.loginRun?.cancel(); return;
            default: return;
        }
    }

    /** Send Studio the whole screen, then go on streaming. */
    snapshot() {
        this.snapshots = this.snapshots.then(() => this._snapshot(), () => this._snapshot());
        return this.snapshots;
    }

    async _snapshot() {
        const mirror = this.mirror;
        if (!mirror) { this.send({ kind: 'snapshot', data: '', state: this.state() }); return; }
        // Hold new output while the mirror catches up, so nothing is both in the snapshot and sent again.
        this.held = [];
        this.pending = '';
        if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
        try {
            await new Promise(resolve => mirror.write('', resolve));
            const data = mirror === this.mirror ? this.serializer.serialize({ scrollback: SCROLLBACK }) : '';
            this.send({ kind: 'snapshot', data, state: this.state() });
        } finally {
            const held = this.held ?? [];
            this.held = null;
            for (const d of held) this.onOutput(d);
        }
    }

    /** @param {string} data */
    onOutput(data) {
        if (this.held) { this.held.push(data); return; }
        this.mirror?.write(data);
        this.pending += data;
        if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS);
    }

    flush() {
        if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
        if (!this.pending) return;
        const data = this.pending;
        this.pending = '';
        // No editor: dropped from the stream, but the mirror has it for the next attach.
        this.send({ kind: 'output', data });
    }

    /**
     * Start the agent, on a fresh conversation unless told otherwise:
     * - `resume: true`: the conversation the window was last on (Continue last);
     * - `resume: '<id>'`: that saved conversation (the picker);
     * - `auto`: the last one if it can be picked up, else a fresh one. Studio asks this of a host that
     *   has not run a session yet, so a host that started again carries on where the window was.
     * @param {{ cols?: unknown, rows?: unknown, resume?: unknown, auto?: boolean }} opts
     */
    start(opts = {}) {
        // Not over a sign-in that runs: the session starts once it is done (Studio asks then).
        if (this.proc || this.loginRun) { this.sendState(); return; }
        // Not found, or gone since (an extension that ships the program updated, and took the old folder with it).
        const gone = !!this.programPath && !this.fixedPath && !isFile(this.programPath);
        if (this.modules && (!this.programPath || gone || this.problem?.code === this.missingProblem().code)) this.locate();
        if (!this.modules || !this.programPath) { this.sendState(); return; }
        this.cols = size(opts.cols, 20, 500, this.cols);
        this.rows = size(opts.rows, 5, 300, this.rows);

        const plan = this.plan(opts);
        if ('refuse' in plan) { this.refuse(plan.refuse); return; }

        this.mirror?.dispose();
        this.mirror = new this.modules.Terminal({ cols: this.cols, rows: this.rows, scrollback: SCROLLBACK, allowProposedApi: true });
        this.serializer = new this.modules.SerializeAddon();
        this.mirror.loadAddon(this.serializer);

        const { file, args: argv } = cliCommand(this.programPath, plan.args);
        let proc;
        try {
            proc = this.modules.pty.spawn(file, argv, { name: 'xterm-256color', cols: this.cols, rows: this.rows, cwd: this.cwd, env: this.spawnEnv() });
        } catch (err) {
            this.problem = { code: 'start-failed', message: `Could not start ${this.label}: ${/** @type {any} */ (err)?.message ?? err}` };
            this.log(this.problem.message);
            this.sendState();
            return;
        }
        this.proc = proc;
        this.started = true;
        this.exitCode = null;
        this.problem = null;
        this.pending = '';
        this.busy = false;
        this.title = null;
        this.mirror.onTitleChange?.((/** @type {string} */ t) => { if (this.proc === proc) this.onTitle(t); });
        this.onStart(proc, plan);
        this.log(`${this.label} started (pid ${proc.pid}, ${this.cols}x${this.rows}) in ${this.cwd}: ${plan.log ?? plan.args.join(' ')}`);
        proc.onData((/** @type {string} */ d) => { if (this.proc === proc) this.onOutput(d); });
        proc.onExit((/** @type {{ exitCode: number }} */ e) => {
            releaseExited(proc);
            if (this.proc !== proc) return;
            this.flush();
            this.proc = null;
            this.exitCode = e?.exitCode ?? null;
            this.onExit();
            this.log(`${this.label} exited (code ${this.exitCode})`);
            this.sendState();
            // It may have signed out on the way (its own /logout): Studio then shows its sign-in screen.
            this.checkAuth();
        });
        // A clean screen for the new session, then its output.
        this.send({ kind: 'snapshot', data: '', state: this.state() });
    }

    /** The environment the agent runs in: the host's, without the markers of a session it may have come from. */
    spawnEnv() {
        const env = {
            ...withoutAgentSession(this.env),
            TERM: 'xterm-256color', COLORTERM: 'truecolor', FORCE_HYPERLINK: '1',
            CLEO_AGENT_BRIDGE_FILE: this.discoveryFile,
        };
        // Set by VS Code for what its extensions start, or by a host running on Electron as Node: it would turn
        // every Electron app the agent starts (code, Studio itself) into Node.
        delete env.ELECTRON_RUN_AS_NODE;
        return env;
    }

    /** @param {unknown} cols @param {unknown} rows */
    resize(cols, rows) {
        const c = size(cols, 20, 500, this.cols), r = size(rows, 5, 300, this.rows);
        if (c === this.cols && r === this.rows) return;
        this.cols = c;
        this.rows = r;
        try { this.proc?.resize(c, r); } catch { /* it just exited */ }
        this.mirror?.resize(c, r);
    }

    /**
     * End the session. Once per process: on Windows a second kill() of a pty node-pty is still closing ends the agent
     * host itself, at once, with no exception and no exit event (two stops arrive together when an agent addon is
     * turned off: the addon's own and the agent link's).
     * @param {string} why
     */
    stop(why) {
        if (!this.proc || this.killed.has(this.proc)) return;
        this.killed.add(this.proc);
        this.log(`stopping ${this.label} (${why})`);
        try { this.proc.kill(); } catch { /* gone already */ }
    }

    dispose() {
        this.disposed = true;
        this.loginRun?.cancel();
        this.stop('the agent host is shutting down');
        this.onExit();
        this.proc = null;
        this.mirror?.dispose();
        this.mirror = null;
    }

    /**
     * The `cleo` server for the hosted session: this checkout's stdio server, talking to this host.
     * CLEO_HOSTED_BY tells it so: it must never replace the host it runs inside (index.mjs).
     *
     * In the Cleo Companion `process.execPath` is the companion itself, an Electron app: ELECTRON_RUN_AS_NODE makes
     * it run the server as Node, so no Node install is needed. The engine mirror and the companion's own markers go
     * along, so the server indexes the mirror and, should the host be gone, starts the companion (ensureHost.mjs).
     * @returns {{ command: string, args: string[], env: Record<string, string> }}
     */
    cleoServer() {
        /** @type {Record<string, string>} */
        const env = { CLEO_AGENT_BRIDGE_FILE: this.discoveryFile, CLEO_HOSTED_BY: String(process.pid) };
        if (this.electron) env.ELECTRON_RUN_AS_NODE = '1';
        for (const name of ['CLEO_ENGINE_ROOT', 'CLEO_COMPANION', 'CLEO_COMPANION_EXE']) {
            const value = this.env[name];
            if (value) env[name] = value;
        }
        return { command: process.execPath, args: [MCP_ENTRY], env };
    }

    /** The prompt added to the agent's own. */
    systemPrompt() { return inCompanion(this.env) ? COMPANION_PROMPT : TERMINAL_PROMPT; }

    sendState() { this.send({ kind: 'state', ...this.state() }); }

    /** A start that cannot go ahead: said in the state, nothing started. @param {string} message */
    refuse(message) {
        this.problem = { code: 'resume-failed', message };
        this.log(`not started: ${message}`);
        this.sendState();
    }

    /** @param {object} event */
    send(event) { this.bridge.sendToEditor({ type: 'term-event', event: { provider: this.provider, ...event } }); }
}

/**
 * Claude Code, hosted in Studio. It is started with an id the host chose (`--session-id`) and followed through
 * Claude Code's own record of the process (claudeSessions.mjs), so the host knows which conversation it is on.
 */
export class TerminalManager extends AgentTerminal {
    /**
     * @param {AgentTerminalOptions & { claudePath?: string, claudeDir?: string }} opts
     *   `claudePath` and `claudeDir` replace the PATH lookup and Claude Code's configuration folder (tests).
     */
    constructor(opts) {
        super(opts, { provider: 'claude', label: 'Claude Code', fixedPath: opts.claudePath ?? null });
        /** Claude Code's configuration folder: its per-process records and saved conversations. */
        this.claudeDir = opts.claudeDir ?? claudeConfigDir(this.env);
        this.sessionFile = path.join(this.dataDir, 'claude-code-session.json');
        /** @type {Set<string>} the conversations this window ran, oldest first, for the picker */
        this.hosted = new Set();
        this.loadSession();
        /** @type {number | null} the process whose record names the conversation (Claude Code's own pid) */
        this.recordPid = null;
        /** @type {NodeJS.Timeout | null} */
        this.sessionTimer = null;
    }

    findProgram() { return findClaude(this.env); }

    /** @returns {Problem} */
    missingProblem() { return { code: 'no-claude', message: 'Claude Code is not installed on this machine: there is no "claude" on the PATH.' }; }

    // Kept under their old names: the host and the tests read them.
    get claudePath() { return this.programPath; }
    get claudeVersion() { return this.programVersion; }
    locateClaude() { this.locate(); }

    resumable() { return isSaved(this.claudeDir, this.cwd, this.sessionId); }

    /** The state, with `claude` for a Studio from before there were two agents. */
    extraState() { return { claude: this.programPath ? { path: this.programPath, version: this.programVersion } : null }; }

    authCommand() { return ['auth', 'status', '--json']; }

    /** @param {string} stdout */
    parseAuth(stdout) { return parseClaudeAuth(stdout); }

    /** A Claude subscription, or an Anthropic Console account (API billing). @param {string} method */
    loginArgs(method) {
        if (method === 'claudeai') return ['auth', 'login', '--claudeai'];
        if (method === 'console') return ['auth', 'login', '--console'];
        return null;
    }

    /**
     * A conversation open in another Claude Code is not picked up: two programs would write it at once.
     * @param {{ resume?: unknown, auto?: boolean }} opts
     */
    plan(opts) {
        const asked = typeof opts.resume === 'string' || opts.resume === true;
        const wanted = typeof opts.resume === 'string' ? opts.resume : asked || opts.auto ? this.sessionId : null;
        let resumeId = /** @type {string | null} */ (null);
        if (wanted) {
            const elsewhere = SESSION_ID.test(wanted) ? openElsewhere(this.claudeDir, wanted) : null;
            const why = !isSaved(this.claudeDir, this.cwd, wanted) ? 'That conversation is not saved, so it cannot be picked up.'
                : elsewhere ? `That conversation is open in another Claude Code (process ${elsewhere.pid}): close it there first.`
                : null;
            if (!why) resumeId = wanted;
            else if (asked) return { refuse: why };
        } else if (asked) {
            return { refuse: 'There is no earlier conversation to pick up.' };
        }
        const sessionId = resumeId ?? crypto.randomUUID();
        const prompt = this.systemPrompt();
        const args = ['--mcp-config', this.writeMcpConfig(), '--allowedTools', ALLOWED_TOOLS, '--append-system-prompt', prompt];
        // An id the host chose for a fresh one: it knows which conversation the session is on from the start.
        args.push(resumeId ? '--resume' : '--session-id', sessionId);
        return { args, sessionId, log: args.filter(a => a !== prompt).join(' ') };
    }

    /** @param {any} proc @param {StartPlan} plan */
    onStart(proc, plan) {
        this.recordPid = null;
        if (plan.sessionId) this.onSession(plan.sessionId);
        this.watchSession(proc);
    }

    onExit() { this.unwatchSession(); }

    /** The `cleo` server for Claude Code, as its --mcp-config file. */
    writeMcpConfig() {
        const file = path.join(this.dataDir, 'claude-code-mcp.json');
        const config = { mcpServers: { cleo: { type: 'stdio', ...this.cleoServer() } } };
        fs.writeFileSync(file, JSON.stringify(config, null, 2));
        return file;
    }

    /** Follow the running session's record: /clear and /resume move it to another conversation. @param {any} proc */
    watchSession(proc) {
        this.unwatchSession();
        this.sessionTimer = setInterval(() => { if (this.proc === proc) this.readRecord(proc); }, SESSION_POLL_MS);
        this.sessionTimer.unref?.();
    }

    unwatchSession() {
        if (this.sessionTimer) { clearInterval(this.sessionTimer); this.sessionTimer = null; }
    }

    /**
     * Read the session's record. It is filed under Claude Code's pid, which is the terminal's own process
     * unless claude runs through a shim (cmd.exe): then the record naming the conversation the host gave it
     * is found once, and followed by its pid from then on.
     * @param {any} proc
     */
    readRecord(proc) {
        let record = processRecord(this.claudeDir, this.recordPid ?? proc.pid);
        if (!record && this.recordPid === null && this.sessionId) {
            const found = liveSessions(this.claudeDir).get(this.sessionId);
            if (found && isClaudeProcess(found.pid)) record = found;
        }
        if (!record) return;
        this.recordPid = record.pid;
        const busy = record.status === 'busy';
        const moved = record.sessionId !== this.sessionId && SESSION_ID.test(record.sessionId);
        if (moved) this.onSession(record.sessionId);
        if (moved || busy !== this.busy) { this.busy = busy; this.sendState(); }
    }

    /** The session is on conversation `id` now: remembered, so a host that starts again picks it up. @param {string} id */
    onSession(id) {
        this.sessionId = id;
        this.hosted.delete(id);
        this.hosted.add(id);
        while (this.hosted.size > HOSTED_KEPT) this.hosted.delete(/** @type {string} */ (this.hosted.values().next().value));
        try {
            fs.writeFileSync(this.sessionFile, JSON.stringify({ cwd: this.cwd, sessionId: id, hosted: [...this.hosted] }, null, 2));
        } catch (err) {
            this.log(`could not remember the conversation: ${/** @type {any} */ (err)?.message ?? err}`);
        }
    }

    /** What an earlier host remembered, when it ran Claude Code in the same folder. */
    loadSession() {
        try {
            const saved = JSON.parse(fs.readFileSync(this.sessionFile, 'utf8'));
            if (!saved || !samePath(String(saved.cwd ?? ''), this.cwd)) return;
            if (Array.isArray(saved.hosted)) for (const id of saved.hosted) if (SESSION_ID.test(String(id))) this.hosted.add(String(id));
            if (SESSION_ID.test(String(saved.sessionId ?? ''))) this.sessionId = String(saved.sessionId);
        } catch { /* none yet */ }
    }

    /** The saved conversations of the folder Claude Code runs in, for Studio's picker. @param {unknown} reqId */
    async sendSessions(reqId) {
        try {
            const sessions = await listConversations({
                configDir: this.claudeDir, cwd: this.cwd, hosted: this.hosted,
                ownPid: this.proc ? (this.recordPid ?? this.proc.pid) : null,
            });
            this.send({ kind: 'sessions', reqId, sessions });
        } catch (err) {
            this.send({ kind: 'sessions', reqId, sessions: [], error: String(/** @type {any} */ (err)?.message ?? err) });
        }
    }
}

/**
 * Free what a pty holds once its program has exited. On Windows node-pty keeps the pseudo console and a
 * reader thread until kill(), and kill() after an exit also hunts for the gone process tree: it forks a
 * helper that fails, waits 5 s, then signals the old pid, which by then may belong to another process. So
 * the console and the reader are closed directly when node-pty's internals are the expected ones.
 * @param {any} proc
 */
function releaseExited(proc) {
    if (!IS_WIN || !proc || released.has(proc)) return; // elsewhere the pty closes with its program
    released.add(proc);
    const agent = proc._agent;
    if (agent && typeof agent._ptyNative?.kill === 'function' && agent._conoutSocketWorker) {
        try { agent._ptyNative.kill(agent._pty, agent._useConptyDll); } catch { /* closed already */ }
        try { agent._conoutSocketWorker.dispose(); } catch { /* ditto */ }
        try { agent._inSocket?.destroy(); } catch { /* ditto */ }
        return;
    }
    try { proc.kill(); } catch { /* gone */ }
}
const released = new WeakSet();

/** @param {string} a @param {string} b */
export function samePath(a, b) {
    if (!a || !b) return false;
    const [pa, pb] = [path.resolve(a), path.resolve(b)];
    return IS_WIN ? pa.toLowerCase() === pb.toLowerCase() : pa === pb;
}

/** @param {unknown} v @param {number} min @param {number} max @param {number} fallback */
function size(v, min, max, fallback) {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.max(min, Math.min(max, n)) : fallback;
}
