// @ts-check
// The engine's declarations and docs, from Studio. A host with no engine checkout beside it (the Cleo
// Companion) has nothing for `engine_api` to index or `cleo://docs/` to list -- but the Studio it is linked to
// carries both in its bundle (the script workspace's .d.ts tree, the docs viewer's markdown), and they are exactly
// the engine that editor runs. So the host asks Studio (`engine.files`) and keeps a mirror:
//
//   <root>/dist/**/*.d.ts     the engine's declarations (what `engine_api` indexes)
//   <root>/docs/**/*.md       the docs
//   <root>/CLAUDE.md          the guide for the agent that starts here: how to build an application through the cleo
//   tools, <root>/AGENTS.md          and the engine API at a glance (CLAUDE.md for Claude Code, AGENTS.md for Codex)
//   <root>/.engine-stamp      Studio's stamp of those files: a Studio with the same files sends none
//
// Files are rewritten in place, never by swapping the folder: the hosted Claude Code runs in it (its cwd), and
// Windows refuses to rename a folder some process stands in. engineApi.mjs notices the change on its own (it
// re-fingerprints dist/ and docs/ every 30 s).

import fs from 'node:fs';
import path from 'node:path';

const STAMP = '.engine-stamp';
const TOPS = /** @type {const} */ (['dist', 'docs']);
/** A relative path Studio may name: plain segments only. */
const SAFE_REL = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9@_][A-Za-z0-9@_. +-]*(?:\/[A-Za-z0-9@_][A-Za-z0-9@_. +-]*)*$/;

/** The guide's file names: Claude Code reads CLAUDE.md, Codex AGENTS.md. */
export const GUIDE_FILES = /** @type {const} */ (['CLAUDE.md', 'AGENTS.md']);

/**
 * What the agent that starts in this folder (Studio's Agent window: Claude Code or Codex) reads first. It builds an
 * application in the project open in Studio, through the `cleo` tools: this says how to do that without researching the
 * engine files here, and ends with the engine API at a glance (`digest`, from the engine_api index).
 * @param {string} [digest]
 */
export function workspaceGuide(digest = '') {
    return `# Cleo workspace

This folder is kept by the Cleo Companion for the agent working in Cleo Studio's Agent window. The game is the
project open in Studio: change it only through the \`cleo\` MCP tools, which act on it live (each call one undo
step) while the user watches the viewport.

## Work from the tools, not from these files

- **The engine's systems first:** Cleo is a framework, not a renderer with scripts. \`engine_systems
  {"need":["cpu opponent","sparks","camera shake"]}\` says which system does each part of a request (AI brains,
  particles, camera rigs, physics, animators, sequences, UI, audio, saves...) and the calls that make it. Script only
  the rules that are the application's own.
- **The project first:** \`editor_status {"brief":true}\` gives the whole project in one call: its scenes, its
  scripts (base, fields, handlers, the actions they read, where they are used), templates, input actions and
  layers. Then \`scene_tree\` and \`node_get\` for the scene you change.
- **The engine:** \`engine_api\` answers from the declarations and docs mirrored here, in small answers:
  - API: \`{"symbol":"CharacterNode"}\`, several at once \`{"symbols":["Animator.playAction","Input"]}\`, words
    \`{"query":"play animation action"}\`;
  - documentation: \`{"docs":"enemy patrol"}\` returns the passages that match from the scripting guide, the cookbook,
    the Studio manual and the reference (\`"area":"studio"\` narrows it); a section whole:
    \`{"doc":"scripting/cookbook.md#health-and-damage"}\`, several \`{"sections":[...]}\`.
  Reading \`dist/\` or \`docs/\` files whole costs far more than asking.
- **What a change does:** every change tool answers with **Effects**: a body that will fall, a node the application camera
  cannot see, meshes nothing lights, an input action a script reads that the project lacks, the scenes a template
  change reaches. Fix what they flag before moving on.
- **Look at it:** \`capture\` on a change, \`{"camera":"app"}\` for what the player will see, \`{"compare":true}\` for
  before and after; \`play_control\` runs the game and answers with numbers, logs and a capture.
- **Type errors** from \`script_write\` come with the API members that were probably meant: fix and write again.

## Building

One job per script, on the node it is about (Health, Pickup, Spawner); shared behaviour in a base class others
extend; repeated things are templates, their kinds variants; tuning numbers are \`@attribute\`s. Give everything a
feature folder (\`folder:"/Characters/Player/Scripts"\`), never the root. The cookbook
(\`engine_api {"doc":"scripting/cookbook.md"}\`) has a recipe for most gameplay.

## This folder

\`dist/\` holds the engine's type declarations (\`cleo.d.ts\` is the \`cleo\` module scripts import) and \`docs/\` the
documentation, both mirrored from Studio and replaced when its engine changes. Files written here are not part of
any project.
${digest ? `\n## Engine API at a glance\n\n${digest}\n` : ''}`;
}

/**
 * Write the guide (both names) when it differs from what is there.
 * @param {string} root @param {string} [digest]
 */
export function writeWorkspaceGuide(root, digest = '') {
    const text = workspaceGuide(digest);
    for (const name of GUIDE_FILES) {
        const file = path.join(root, name);
        let current = null;
        try { current = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
        if (current !== text) fs.writeFileSync(file, text);
    }
}

/**
 * Bring `root` up to Studio's files, then the guide up to them: `digest` gives the engine API at a glance for the
 * guide's end (from an engine_api index of `root`). 'unchanged' when Studio has the same stamp, 'failed' when it could
 * not answer (a Studio older than the command, a timeout).
 * @param {{ call: (method: string, params: unknown, opts?: object) => Promise<any> }} bridge
 * @param {string} root
 * @param {(m: string) => void} [log]
 * @param {{ digest?: (root: string) => Promise<string> }} [opts]
 * @returns {Promise<'written' | 'unchanged' | 'failed'>}
 */
export async function syncEngineFiles(bridge, root, log = () => {}, opts = {}) {
    const outcome = await syncFiles(bridge, root, log);
    if (outcome !== 'failed' && opts.digest) {
        try {
            writeWorkspaceGuide(root, await opts.digest(root));
        } catch (err) {
            log(`engine files: no API digest for the guide (${/** @type {any} */ (err)?.message ?? err})`);
        }
    }
    return outcome;
}

/** @param {{ call: (method: string, params: unknown, opts?: object) => Promise<any> }} bridge @param {string} root @param {(m: string) => void} log */
async function syncFiles(bridge, root, log) {
    const since = readStamp(root);
    let result;
    try {
        result = await bridge.call('engine.files', since ? { since } : {}, { timeoutMs: 60_000, waitForEditorMs: 0 });
    } catch (err) {
        log(`engine files: Studio did not send them (${/** @type {any} */ (err)?.message ?? err})`);
        return 'failed';
    }
    const data = result?.data;
    if (!data || typeof data.stamp !== 'string') { log('engine files: Studio answered without them'); return 'failed'; }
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
    // The guide without its digest until the host has indexed the files (syncEngineFiles).
    if (!GUIDE_FILES.every(name => fs.existsSync(path.join(root, name)))) writeWorkspaceGuide(root);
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
