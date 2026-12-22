// @ts-check
// Engine knowledge as MCP resources, served straight from the checkout so they never drift from the code:
// the docs (docs/**/*.md) and the example projects' scripts and docs (examples/<slug>/). No editor needed. A Claude Code
// session inside the repo can read these files directly; the resources are for clients that cannot
// (Claude Desktop), and for discovery.

import fs from 'node:fs';
import path from 'node:path';
import { UNOFFERED_EXAMPLES } from './catalog.mjs';
import { ResourceTemplate } from '@modelcontextprotocol/server';

/** @param {string} dir @param {(name: string) => boolean} keep @returns {string[]} paths relative to dir, '/'-separated */
function walk(dir, keep) {
    /** @type {string[]} */
    const out = [];
    const visit = (/** @type {string} */ rel) => {
        let entries;
        try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const child = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) { if (!['media', 'node_modules', '.cleo', 'Blobs', 'Baked', 'Derived'].includes(e.name)) visit(child); }
            else if (keep(e.name)) out.push(child);
        }
    };
    visit('');
    return out.sort();
}

/** First Markdown heading, for the resource title. @param {string} file */
function titleOf(file) {
    try {
        const head = fs.readFileSync(file, 'utf8').slice(0, 2000);
        return head.match(/^#\s+(.+)$/m)?.[1]?.trim();
    } catch { return undefined; }
}

/**
 * @param {import('@modelcontextprotocol/server').McpServer} server
 * @param {string} engineRoot
 */
export function registerResources(server, engineRoot) {
    const docsDir = path.join(engineRoot, 'docs');
    const examplesDir = path.join(engineRoot, 'examples');

    /**
     * @param {string} name @param {string} base the resource URI prefix @param {string} dir
     * @param {(n: string) => boolean} keep @param {string} mimeOf @param {string} description
     */
    const folder = (name, base, dir, keep, mimeOf, description, skip = /** @type {string[]} */ ([])) => {
        const inside = (/** @type {string} */ rel) => {
            if (skip.includes(rel.split(/[\\/]/)[0])) return null;
            const file = path.resolve(dir, rel);
            return file.startsWith(path.resolve(dir) + path.sep) ? file : null;
        };
        server.registerResource(name, new ResourceTemplate(`${base}{+path}`, {
            list: async () => ({
                resources: walk(dir, keep).filter(rel => !skip.includes(rel.split('/')[0])).map(rel => ({
                    uri: `${base}${rel}`,
                    name: rel,
                    title: rel.endsWith('.md') ? titleOf(path.join(dir, rel)) : undefined,
                    mimeType: rel.endsWith('.md') ? 'text/markdown' : mimeOf,
                })),
            }),
        }), { title: name, description }, async (uri, vars) => {
            const rel = decodeURIComponent(String(vars.path ?? ''));
            const file = inside(rel);
            if (!file || !keep(path.basename(file)) || !fs.existsSync(file)) throw new Error(`No such resource: ${uri.href}`);
            return { contents: [{ uri: uri.href, mimeType: rel.endsWith('.md') ? 'text/markdown' : mimeOf, text: fs.readFileSync(file, 'utf8') }] };
        });
    };

    folder('docs', 'cleo://docs/', docsDir, n => n.endsWith('.md'), 'text/markdown',
        'Cleo documentation: scripting guide (scripting/), node types and file formats (reference/), editor manual (editor/).');
    folder('example-scripts', 'cleo://examples/', examplesDir, n => (n.endsWith('.ts') && !n.endsWith('.test.ts')) || n.endsWith('.md'), 'text/x-typescript',
        'Working scripts from the example projects (each a project folder: <slug>/Assets/…): a BIM viewer (element picking, properties, levels), scientific visualization (volume scans, point clouds, splats, probing, labels), a 2D platformer, UI, AI.', UNOFFERED_EXAMPLES);
}
