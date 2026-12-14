// @ts-check
// OpenAI's Codex CLI, hosted in Studio's Agent window beside Claude Code (terminal.mjs has the terminal itself).
// It signs in through its own login (with the user's ChatGPT account, or a key), so it runs on the user's plan.
//
// Its configuration for the session is a profile, `codex -p cleo-studio`, which Codex layers over the user's own
// config.toml: Codex reads it from `$CODEX_HOME/cleo-studio.config.toml`, which the host rewrites on every start. It
// carries the `cleo` MCP server (its tools run without a prompt each, as Claude Code's do), the prompt that tells
// Codex where it runs, and the terminal title the host follows the conversation by. The user's own
// configuration and sign-in are left as they are.
//
// Which conversation ("thread") the session is on comes from that title: it names the thread's id (Codex cuts
// it short once the thread has a title of its own: the full id is then looked up among the saved threads,
// codexThreads.mjs). It is remembered in the host's data folder, so a host that starts again picks it back up.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentTerminal, HOSTED_KEPT, IS_WIN, firstIn, isFile, pathDirs, samePath } from './terminal.mjs';
import { SESSION_ID } from './claudeSessions.mjs';
import { listCodexThreads, threadConversation } from './codexThreads.mjs';
import { withoutAgentSession } from './env.mjs';
import { parseCodexAuth } from './agentLogin.mjs';

/** The profile the hosted Codex runs with (`-p`): `$CODEX_HOME/<name>.config.toml`. */
export const CODEX_PROFILE = 'cleo-studio';
/**
 * What the hosted Codex titles its terminal with. The id comes first: the host follows the thread by it. Codex
 * cuts the `thread-id` item short, so an untitled thread's full id comes from `thread-title`, which is the id
 * until the thread has a title.
 */
export const CODEX_TITLE_ITEMS = ['thread-id', 'spinner', 'thread-title'];
/** How long one cleo tool call may run before Codex gives up on it: an import or a bake takes minutes. */
const TOOL_TIMEOUT_SEC = 600;

/**
 * Codex's home folder: CODEX_HOME, or ~/.codex.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env] @param {string} [home]
 */
export function codexHome(env = process.env, home = os.homedir()) {
    return env.CODEX_HOME || path.join(home, '.codex');
}

/** @param {string} v dotted numbers, compared as numbers */
const versionKey = v => v.split('.').map(n => parseInt(n, 10) || 0);

/**
 * The Codex the Codex extension for VS Code ships with (`openai.chatgpt-<version>-<platform>`), the newest one
 * installed: a user of the extension has no other. It sits in the extension's `bin/<platform>` folder.
 * @param {string} [home]
 * @returns {string | null}
 */
export function extensionCodex(home = os.homedir()) {
    const name = IS_WIN ? 'codex.exe' : 'codex';
    /** @type {{ dir: string, version: number[] }[]} */
    const found = [];
    for (const root of ['.vscode', '.vscode-insiders']) {
        const extensions = path.join(home, root, 'extensions');
        let entries = /** @type {string[]} */ ([]);
        try { entries = fs.readdirSync(extensions); } catch { continue; }
        for (const entry of entries) {
            const m = /^openai\.chatgpt-(\d+(?:\.\d+)+)/i.exec(entry);
            if (m) found.push({ dir: path.join(extensions, entry), version: versionKey(m[1]) });
        }
    }
    found.sort((a, b) => {
        for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
            const d = (b.version[i] ?? 0) - (a.version[i] ?? 0);
            if (d) return d;
        }
        return 0;
    });
    for (const { dir } of found) {
        let platforms = /** @type {string[]} */ ([]);
        try { platforms = fs.readdirSync(path.join(dir, 'bin')); } catch { continue; }
        for (const platform of platforms) {
            const file = path.join(dir, 'bin', platform, name);
            if (isFile(file)) return file;
        }
    }
    return null;
}

/**
 * Where the user's `codex` is: CLEO_CODEX_PATH, then PATH, then where an npm or a user install puts it, and last
 * the one the Codex extension for VS Code ships with.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} [env] @param {string} [home]
 * @returns {string | null}
 */
export function findCodex(env = process.env, home = os.homedir()) {
    const override = env.CLEO_CODEX_PATH;
    if (override) return isFile(override) ? override : null;
    const names = IS_WIN ? ['codex.exe', 'codex.cmd', 'codex.bat'] : ['codex'];
    const dirs = pathDirs(env);
    dirs.push(path.join(home, '.local', 'bin'));
    // An npm global install: on the PATH of a terminal, not always of a program started at login (the companion).
    if (IS_WIN && env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'));
    if (!IS_WIN) dirs.push('/opt/homebrew/bin', '/usr/local/bin');
    return firstIn(dirs, names) ?? extensionCodex(home);
}

/**
 * A TOML basic string. JSON's string escapes are a subset of TOML's, except that TOML also wants DEL escaped.
 * @param {unknown} v
 */
export const tomlString = v => JSON.stringify(String(v)).replace(/\x7f/g, '\\u007f');

/**
 * The profile the hosted Codex runs with.
 * @param {{ prompt: string, server: { command: string, args: string[], env: Record<string, string> } }} opts
 */
export function codexProfile({ prompt, server }) {
    return [
        "# Written by the Cleo agent host each time it starts Codex in Studio's Agent window (codex -p cleo-studio),",
        '# and read by that session only. Rewritten on every start: an edit made here is lost.',
        `developer_instructions = ${tomlString(prompt)}`,
        '',
        '[tui]',
        `terminal_title = [${CODEX_TITLE_ITEMS.map(tomlString).join(', ')}]`,
        '',
        '[mcp_servers.cleo]',
        `command = ${tomlString(server.command)}`,
        `args = [${server.args.map(tomlString).join(', ')}]`,
        'startup_timeout_sec = 30',
        `tool_timeout_sec = ${TOOL_TIMEOUT_SEC}`,
        // Each change is one undo step in the Studio the user is watching: no prompt per call.
        'default_tools_approval_mode = "approve"',
        '',
        '[mcp_servers.cleo.env]',
        ...Object.entries(server.env).map(([k, v]) => `${k} = ${tomlString(v)}`),
        '',
    ].join('\n');
}

const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUT_ID = /^([0-9a-f]{8}-[0-9a-f-]*)(?:\.\.\.|…)$/i;

/**
 * What the hosted Codex's terminal title says (CODEX_TITLE_ITEMS, joined by ` | `): the thread's id (in full, or
 * the start of it), whether it is working (the spinner), and the thread's own title. Null for a title that is
 * not Codex's (the console host names the window after the program until Codex titles it).
 * @param {unknown} raw
 * @returns {{ id: string | null, prefix: string, busy: boolean, title: string | null } | null}
 */
export function parseCodexTitle(raw) {
    const parts = String(raw ?? '').split(' | ').map(p => p.trim()).filter(Boolean);
    let id = /** @type {string | null} */ (null);
    let prefix = /** @type {string | null} */ (null);
    let busy = false;
    /** @type {string[]} */
    const rest = [];
    for (const p of parts) {
        if (FULL_ID.test(p)) { id ??= p.toLowerCase(); continue; }
        const cut = CUT_ID.exec(p);
        if (cut) { prefix ??= cut[1].toLowerCase(); continue; }
        // The spinner: a glyph or two, no word.
        if (!/[\p{L}\p{N}]/u.test(p) && [...p].length <= 3) { busy = true; continue; }
        rest.push(p);
    }
    if (!id && !prefix) return null;
    return { id, prefix: id ?? /** @type {string} */ (prefix), busy, title: rest.length ? rest.join(' | ') : null };
}

/**
 * @typedef {import('./codexThreads.mjs').CodexThread} CodexThread
 * @typedef {(q: { program: string, cwd: string, env: Record<string, string> }) => Promise<CodexThread[]>} ThreadLister
 */

export class CodexTerminal extends AgentTerminal {
    /**
     * @param {import('./terminal.mjs').AgentTerminalOptions & { codexPath?: string, codexHome?: string, listThreads?: ThreadLister }} opts
     *   `codexPath`, `codexHome` and `listThreads` replace the PATH lookup, Codex's home folder and its app server (tests).
     */
    constructor(opts) {
        super(opts, { provider: 'codex', label: 'Codex', fixedPath: opts.codexPath ?? null });
        this.home = opts.codexHome ?? codexHome(this.env);
        /** @type {ThreadLister} */
        this.listThreads = opts.listThreads ?? (q => listCodexThreads(q));
        this.sessionFile = path.join(this.dataDir, 'codex-session.json');
        /** @type {Set<string>} the threads this window ran, oldest first, for the picker */
        this.hosted = new Set();
        /** Whether something was said in the thread the session is on, so that it is saved and can be picked up. */
        this.saved = false;
        /** @type {string | null} the start of a thread id being looked up */
        this.resolving = null;
        this.loadSession();
    }

    findProgram() { return findCodex(this.env); }

    /** @returns {import('./terminal.mjs').Problem} */
    missingProblem() {
        return { code: 'no-codex', message: 'Codex is not installed on this machine: there is no "codex" on the PATH, and no Codex extension for VS Code that ships one.' };
    }

    resumable() { return !!this.sessionId && this.saved; }

    authCommand() { return ['login', 'status']; }

    /** @param {string} stdout @param {string} stderr @param {number | null} code */
    parseAuth(stdout, stderr, code) { return parseCodexAuth(`${stdout}\n${stderr}`, code); }

    /**
     * With the user's ChatGPT account, in the browser. An API key is not taken here: it would pass through Studio
     * (`codex login --with-api-key` in a terminal does it). @param {string} method
     */
    loginArgs(method) { return method === 'chatgpt' ? ['login'] : null; }

    /** The profile's file. */
    get profileFile() { return path.join(this.home, `${CODEX_PROFILE}.config.toml`); }

    /** @param {{ resume?: unknown, auto?: boolean }} opts */
    plan(opts) {
        const asked = typeof opts.resume === 'string' || opts.resume === true;
        const wanted = typeof opts.resume === 'string' ? opts.resume : asked || opts.auto ? this.sessionId : null;
        let resumeId = /** @type {string | null} */ (null);
        if (wanted) {
            const why = !SESSION_ID.test(wanted) ? 'That is not a Codex conversation.'
                : wanted === this.sessionId && !this.saved ? 'Nothing was said in that conversation, so there is nothing to pick up.'
                : null;
            if (!why) resumeId = wanted.toLowerCase();
            else if (asked) return { refuse: why };
        } else if (asked) {
            return { refuse: 'There is no earlier conversation to pick up.' };
        }
        try {
            this.writeProfile();
        } catch (err) {
            return { refuse: `Could not write Codex's profile for Studio (${this.profileFile}): ${/** @type {any} */ (err)?.message ?? err}` };
        }
        const base = ['-p', CODEX_PROFILE, '-C', this.cwd];
        return resumeId ? { args: ['resume', ...base, resumeId], sessionId: resumeId } : { args: base, sessionId: null };
    }

    /** @param {any} _proc @param {import('./terminal.mjs').StartPlan} plan */
    onStart(_proc, plan) {
        this.resolving = null;
        if (plan.sessionId) this.onSession(plan.sessionId, true);
    }

    onExit() { this.resolving = null; }

    writeProfile() {
        fs.mkdirSync(this.home, { recursive: true });
        fs.writeFileSync(this.profileFile, codexProfile({ prompt: this.systemPrompt(), server: this.cleoServer() }));
    }

    /**
     * Follow the thread through the title: a new id (a fresh thread, /new), the same one gaining a title (something
     * was said: it is saved now), or the start of another one's (/resume): looked up among the saved threads.
     * @param {string} raw
     */
    onTitle(raw) {
        const t = parseCodexTitle(raw);
        if (!t) return;
        let changed = false;
        if (t.id && t.id !== this.sessionId) {
            this.onSession(t.id, false);
            changed = true;
        } else if (!t.id && !this.sessionId?.startsWith(t.prefix)) {
            this.resolve(t.prefix);
        }
        if (t.title && this.sessionId?.startsWith(t.prefix) && !this.saved) {
            this.saved = true;
            this.remember();
            changed = true;
        }
        if (t.busy !== this.busy) { this.busy = t.busy; changed = true; }
        if (t.title !== this.title) { this.title = t.title; changed = true; }
        if (changed) this.sendState();
    }

    /** The full id of the saved thread whose id starts with `prefix`. @param {string} prefix */
    resolve(prefix) {
        if (this.resolving === prefix || !this.programPath) return;
        this.resolving = prefix;
        this.threads().then(list => {
            if (this.resolving !== prefix) return;
            this.resolving = null;
            const hit = list.find(t => t.id.toLowerCase().startsWith(prefix));
            if (!hit || hit.id.toLowerCase() === this.sessionId) return;
            this.onSession(hit.id.toLowerCase(), true);
            this.sendState();
        }, err => {
            if (this.resolving === prefix) this.resolving = null;
            this.log(`could not look the Codex conversation up: ${/** @type {any} */ (err)?.message ?? err}`);
        });
    }

    threads() {
        return this.listThreads({ program: /** @type {string} */ (this.programPath), cwd: this.cwd, env: withoutAgentSession(this.env) });
    }

    /**
     * The session is on thread `id` now: remembered, so a host that starts again picks it up.
     * @param {string} id @param {boolean} saved
     */
    onSession(id, saved) {
        this.sessionId = id;
        this.saved = saved;
        this.hosted.delete(id);
        this.hosted.add(id);
        while (this.hosted.size > HOSTED_KEPT) this.hosted.delete(/** @type {string} */ (this.hosted.values().next().value));
        this.remember();
    }

    remember() {
        try {
            fs.writeFileSync(this.sessionFile, JSON.stringify({ cwd: this.cwd, sessionId: this.sessionId, saved: this.saved, hosted: [...this.hosted] }, null, 2));
        } catch (err) {
            this.log(`could not remember the Codex conversation: ${/** @type {any} */ (err)?.message ?? err}`);
        }
    }

    /** What an earlier host remembered, when it ran Codex in the same folder. */
    loadSession() {
        try {
            const saved = JSON.parse(fs.readFileSync(this.sessionFile, 'utf8'));
            if (!saved || !samePath(String(saved.cwd ?? ''), this.cwd)) return;
            if (Array.isArray(saved.hosted)) for (const id of saved.hosted) if (SESSION_ID.test(String(id))) this.hosted.add(String(id).toLowerCase());
            if (SESSION_ID.test(String(saved.sessionId ?? ''))) {
                this.sessionId = String(saved.sessionId).toLowerCase();
                this.saved = saved.saved === true;
            }
        } catch { /* none yet */ }
    }

    /** The saved threads of the folder Codex runs in, for Studio's picker. @param {unknown} reqId */
    async sendSessions(reqId) {
        if (!this.programPath) {
            this.send({ kind: 'sessions', reqId, sessions: [], error: this.missingProblem().message });
            return;
        }
        try {
            const list = await this.threads();
            this.send({ kind: 'sessions', reqId, sessions: list.map(t => threadConversation(t, this.hosted)) });
        } catch (err) {
            this.send({ kind: 'sessions', reqId, sessions: [], error: String(/** @type {any} */ (err)?.message ?? err) });
        }
    }
}
