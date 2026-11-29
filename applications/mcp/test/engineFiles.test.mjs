// The engine mirror a host without a checkout (the Cleo Companion) keeps from its editor (engineFiles.mjs): what
// engine_api indexes there, and that the editor's paths never leave the folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readStamp, syncEngineFiles, writeEngineFiles } from '../src/engineFiles.mjs';
import { EngineApi } from '../src/engineApi.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-engine-files-'));

const PACK = {
    stamp: 's1',
    declarations: [
        { rel: 'cleo.d.ts', content: "export { Node } from './node';\n" },
        { rel: 'node.d.ts', content: '/** The base of everything in a scene. */\nexport declare class Node {\n    /** Rotates by DEGREES around Y. */\n    rotateY(value: number): Node;\n}\n' },
    ],
    docs: [{ rel: 'scripting/node-api.md', content: '# Node API\n\n## Transform\n\nrotateY turns a node.\n' }],
};

test('the mirror holds the declarations under dist/ and the docs under docs/, and engine_api indexes it', async () => {
    const root = tmp();
    writeEngineFiles(root, PACK);
    assert.equal(readStamp(root), 's1');
    assert.ok(fs.existsSync(path.join(root, 'dist', 'node.d.ts')));
    assert.ok(fs.existsSync(path.join(root, 'docs', 'scripting', 'node-api.md')));
    assert.match(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'), /Cleo Companion/);
    const api = new EngineApi({ engineRoot: root, cacheDir: path.join(root, '.cache') });
    assert.match((await api.answer({ symbol: 'Node.rotateY' })).text, /DEGREES/);
    assert.match((await api.answer({ doc: 'scripting/node-api.md#transform' })).text, /rotateY turns a node/);
});

test('a newer editor: files it no longer has go, unchanged ones are not rewritten, and paths stay inside', () => {
    const root = tmp();
    writeEngineFiles(root, PACK);
    const kept = path.join(root, 'dist', 'cleo.d.ts');
    const before = fs.statSync(kept).mtimeMs;
    fs.writeFileSync(path.join(root, 'notes.txt'), 'mine');
    const n = writeEngineFiles(root, {
        stamp: 's2',
        declarations: [
            PACK.declarations[0],
            { rel: '../escape.d.ts', content: 'x' },
            { rel: 'a/../../escape2.d.ts', content: 'x' },
            { rel: '/abs.d.ts', content: 'x' },
            { rel: 'C:/abs.d.ts', content: 'x' },
        ],
        docs: [],
    });
    assert.deepEqual(n, { written: 0, removed: 2 });
    assert.equal(fs.statSync(kept).mtimeMs, before);
    assert.equal(fs.existsSync(path.join(root, 'dist', 'node.d.ts')), false);
    assert.equal(fs.existsSync(path.join(root, '..', 'escape.d.ts')), false);
    assert.equal(fs.existsSync(path.join(root, 'escape2.d.ts')), false);
    assert.equal(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8'), 'mine', 'only dist/ and docs/ are the mirror');
    assert.equal(readStamp(root), 's2');
});

test('sync asks the editor with the stamp it has, and leaves the mirror alone when the editor is older or the same', async () => {
    const root = tmp();
    /** @type {any[]} */
    const calls = [];
    const editor = (/** @type {any} */ answer) => ({ call: async (/** @type {string} */ method, /** @type {any} */ params) => { calls.push([method, params]); return answer(params); } });
    assert.equal(await syncEngineFiles(editor(() => ({ data: PACK })), root), 'written');
    assert.deepEqual(calls[0], ['engine.files', {}]);
    assert.equal(await syncEngineFiles(editor((/** @type {any} */ p) => ({ data: { stamp: p.since, unchanged: true } })), root), 'unchanged');
    assert.deepEqual(calls[1], ['engine.files', { since: 's1' }]);
    const older = { call: async () => { throw new Error('This editor does not know the command "engine.files".'); } };
    assert.equal(await syncEngineFiles(older, root), 'failed');
    assert.equal(readStamp(root), 's1');
});
