// @ts-check
// The engine's declarations and docs, from the editor. A host with no engine checkout beside it (the Cleo
// Companion) has nothing for `engine_api` to index or `cleo://docs/` to list -- but the editor it is linked to
// carries both in its bundle (the script workspace's .d.ts tree, the docs viewer's markdown), and they are exactly
// the engine that editor runs. So the host asks the editor (`engine.files`) and keeps a mirror:
//
//   <root>/dist/**/*.d.ts     the engine's declarations (what `engine_api` indexes)
//   <root>/docs/**/*.md       the docs
//   <root>/CLAUDE.md          what this folder is, for the Claude Code that starts here
//   <root>/.engine-stamp      the editor's stamp of those files: an editor with the same files sends none
//
// Files are rewritten in place, never by swapping the folder: the hosted Claude Code runs in it (its cwd), and
// Windows refuses to rename a folder some process stands in. engineApi.mjs notices the change on its own (it
// re-fingerprints dist/ and docs/ every 30 s).

import fs from 'node:fs';
import path from 'node:path';

const STAMP = '.engine-stamp';
const TOPS = /** @type {const} */ (['dist', 'docs']);
/** A relative path the editor may name: plain segments only. */
const SAFE_REL = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9@_][A-Za-z0-9@_. +-]*(?:\/[A-Za-z0-9@_][A-Za-z0-9@_. +-]*)*$/;

export const WORKSPACE_README = `# Cleo engine reference

This folder is kept by the Cleo Companion. It mirrors the engine of the Cleo editor connected to it:

- \`dist/\`: the engine's type declarations (\`cleo.d.ts\` is the \`cleo\` module scripts import)
- \`docs/\`: the engine and editor documentation

Change the project through the \`cleo\` MCP tools, which act on the project open in the editor. Files written
here are not part of any project and are replaced when the editor's engine changes.
`;

/**
 * Bring `root` up to the editor's files. 'unchanged' when the editor has the same stamp, 'failed' when it could
 * not answer (an editor older than the command, a timeout).
 * @param {{ call: (method: string, params: unknown, opts?: object) => Promise<any> }} bridge
 * @param {string} root
 * @param {(m: string) => void} [log]
 * @returns {Promise<'written' | 'unchanged' | 'failed'>}
 */
export async function syncEngineFiles(bridge, root, log = () => {}) {
    const since = readStamp(root);
    let result;
    try {
        result = await bridge.call('engine.files', since ? { since } : {}, { timeoutMs: 60_000, waitForEditorMs: 0 });
    } catch (err) {
        log(`engine files: the editor did not send them (${/** @type {any} */ (err)?.message ?? err})`);
        return 'failed';
    }
    const data = result?.data;
    if (!data || typeof data.stamp !== 'string') { log('engine files: the editor answered without them'); return 'failed'; }
    if (data.unchanged) return 'unchanged';
    const n = writeEngineFiles(root, data);
    log(`engine files: ${n.written} written, ${n.removed} removed (stamp ${data.stamp})`);
    return 'written';
}

/** @param {string} root */
export function readStamp(root) {
    try { return fs.readFileSync(path.join(root, STAMP), 'utf8').trim() || null; } catch { return null; }
}

/**
 * Make `root` hold exactly `declarations` under dist/ and `docs` under docs/. A path that is not a plain relative
 * one is skipped, never written outside `root`.
 * @param {string} root
 * @param {{ stamp: string, declarations?: { rel: string, content: string }[], docs?: { rel: string, content: string }[] }} files
 */
export function writeEngineFiles(root, files) {
    /** @type {Map<string, string>} posix path under root -> content */
    const want = new Map();
    const add = (/** @type {string} */ top, /** @type {any} */ f) => {
        if (!f || typeof f.rel !== 'string' || typeof f.content !== 'string') return;
        const rel = f.rel.replace(/\\/g, '/');
        if (!SAFE_REL.test(rel)) return;
        want.set(`${top}/${rel}`, f.content);
    };
    for (const f of files.declarations ?? []) add('dist', f);
    for (const f of files.docs ?? []) add('docs', f);

    let removed = 0;
    for (const top of TOPS) {
        for (const rel of listFiles(path.join(root, top))) {
            const key = `${top}/${rel}`;
            if (want.has(key)) continue;
            try { fs.unlinkSync(path.join(root, top, ...rel.split('/'))); removed++; } catch { /* in use: next time */ }
        }
    }
    let written = 0;
    for (const [key, content] of want) {
        const file = path.join(root, ...key.split('/'));
        let current = null;
        try { current = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
        if (current === content) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        written++;
    }
    const readme = path.join(root, 'CLAUDE.md');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, WORKSPACE_README);
    fs.writeFileSync(path.join(root, STAMP), files.stamp);
    return { written, removed };
}

/** Every file under `dir`, as posix paths relative to it. @param {string} dir @returns {string[]} */
function listFiles(dir) {
    /** @type {string[]} */
    const out = [];
    const visit = (/** @type {string} */ d, /** @type {string} */ prefix) => {
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) visit(path.join(d, e.name), rel);
            else out.push(rel);
        }
    };
    visit(dir, '');
    return out;
}
