// @ts-check
// Codex's saved conversations ("threads"), as the hosted Codex needs them (codexTerminal.mjs): the list for the
// Agent window's conversation picker, and the full id of a thread its terminal title names only by a prefix.
//
// They are read through Codex's own app server (`codex app-server`: JSON-RPC 2.0 over stdio, one JSON object per
// line): `initialize`, then `thread/list` filtered to the folder the hosted Codex runs in. A short-lived server per
// question, so nothing of it stays running. Codex keeps its history in its own database; its app server is the
// interface Codex's other clients read it through, so nothing here reads Codex's files directly.

import { spawn } from 'node:child_process';
import { cliCommand, IS_WIN } from './terminal.mjs';

/**
 * @typedef {{ id: string, name?: string | null, preview?: string | null, createdAt?: number, updatedAt?: number,
 *   source?: unknown, cwd?: string, gitInfo?: { branch?: string | null } | null }} CodexThread
 * @typedef {{ id: string, title: string, prompt: string | null, modifiedAt: number, createdAt: number | null,
 *   entrypoint: string | null, branch: string | null, hosted: boolean, livePid: number | null }} Conversation
 */

/** The interactive sources listed: threads started in a terminal, in an IDE, or by an app over the app server. */
const SOURCES = ['cli', 'vscode', 'appServer'];
/** How long one question may take: the app server starts in well under a second, a cold first start in ~2 s. */
const TIMEOUT_MS = 15000;

/**
 * `cwd` as Codex may have recorded it: the filter matches exactly, and on Windows the same folder comes with its
 * drive letter in either case.
 * @param {string} cwd
 */
export function cwdVariants(cwd) {
    const out = new Set([cwd]);
    if (IS_WIN && /^[a-z]:/i.test(cwd)) {
        out.add(cwd[0].toUpperCase() + cwd.slice(1));
        out.add(cwd[0].toLowerCase() + cwd.slice(1));
    }
    return [...out];
}

/**
 * The saved threads of `cwd`, the most recently used first.
 * @param {{ program: string, cwd: string, env?: Record<string, string>, limit?: number, timeoutMs?: number,
 *   spawnImpl?: typeof spawn }} q
 * @returns {Promise<CodexThread[]>}
 */
export function listCodexThreads({ program, cwd, env, limit = 100, timeoutMs = TIMEOUT_MS, spawnImpl = spawn }) {
    return new Promise((resolve, reject) => {
        const { file, args } = cliCommand(program, ['app-server']);
        let child;
        try {
            child = spawnImpl(file, typeof args === 'string' ? [args] : args, {
                env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: typeof args === 'string',
            });
        } catch (err) { reject(err); return; }
        let done = false;
        let buf = '';
        const finish = (/** @type {Error | null} */ err, /** @type {CodexThread[]} */ threads = []) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { child.stdin?.end(); } catch { /* closed */ }
            try { child.kill(); } catch { /* gone */ }
            if (err) reject(err); else resolve(threads);
        };
        const timer = setTimeout(() => finish(new Error('Codex did not answer in time.')), timeoutMs);
        const send = (/** @type {object} */ m) => { try { child.stdin?.write(JSON.stringify(m) + '\n'); } catch { /* closed */ } };
        child.on('error', err => finish(err));
        child.on('exit', code => finish(new Error(`Codex's app server exited (code ${code}) before it answered.`)));
        child.stdout?.on('data', d => {
            buf += String(d);
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (!line) continue;
                let msg;
                try { msg = JSON.parse(line); } catch { continue; }
                if (msg?.id === 1) {
                    if (msg.error) { finish(new Error(String(msg.error.message ?? 'Codex refused the connection.'))); return; }
                    send({ method: 'initialized' });
                    send({ id: 2, method: 'thread/list', params: { cwd: cwdVariants(cwd), limit, sortKey: 'updated_at', sourceKinds: SOURCES } });
                } else if (msg?.id === 2) {
                    if (msg.error) finish(new Error(String(msg.error.message ?? 'Codex could not list its conversations.')));
                    else finish(null, Array.isArray(msg.result?.data) ? msg.result.data.filter((/** @type {any} */ t) => typeof t?.id === 'string') : []);
                    return;
                }
            }
        });
        send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'cleo_studio', title: 'Cleo Studio', version: '1' } } });
    });
}

/** @param {unknown} text */
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();

/**
 * A thread as Studio's picker lists it (terminalStore's Conversation, as Claude Code's are).
 * @param {CodexThread} t @param {Set<string>} hosted the threads the Agent window ran
 * @returns {Conversation}
 */
export function threadConversation(t, hosted) {
    const prompt = oneLine(t.preview) || null;
    const source = typeof t.source === 'string' ? t.source : null;
    const seconds = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v) ? v * 1000 : null;
    return {
        id: t.id,
        title: oneLine(t.name) || prompt || 'Untitled',
        prompt,
        modifiedAt: seconds(t.updatedAt) ?? seconds(t.createdAt) ?? 0,
        createdAt: seconds(t.createdAt),
        // An IDE's thread says so the way Claude Code's do, so the picker marks where it was started.
        entrypoint: source === 'vscode' ? 'codex-vscode' : source,
        branch: t.gitInfo?.branch ?? null,
        hosted: hosted.has(t.id.toLowerCase()),
        livePid: null,
    };
}
