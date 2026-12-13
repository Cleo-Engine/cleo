// asset_import's bytes: what the server reads for Studio (a file, a folder with a model's companions, a URL, base64),
// only asset files, and never more than the bridge can carry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { MAX_IMPORT_BYTES, readImport } from '../src/importFiles.mjs';

function folder() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-import-'));
    const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), data); };
    write('crate.gltf', '{"asset":{"version":"2.0"}}');
    write('crate.bin', Buffer.from([1, 2, 3]));
    write('textures/crate_diff.png', Buffer.from([137, 80, 78, 71]));
    write('notes.txt', 'not an asset');
    write('.git/x.png', 'hidden');
    return root;
}

test('a file comes as its name and bytes; a folder as every asset file by its path inside it', async () => {
    const root = folder();
    const one = await readImport({ path: path.join(root, 'crate.bin') });
    assert.deepEqual(one, [{ name: 'crate.bin', data: Buffer.from([1, 2, 3]).toString('base64') }]);
    const all = await readImport({ path: root });
    assert.deepEqual(all.map(f => f.name).sort(), ['crate.bin', 'crate.gltf', 'textures/crate_diff.png']);
});

test('only asset files, absolute paths, within the size cap', async () => {
    const root = folder();
    await assert.rejects(readImport({ path: path.join(root, 'notes.txt') }), /takes images, audio and models/);
    await assert.rejects(readImport({ path: 'relative/thing.png' }), /path is absolute/);
    await assert.rejects(readImport({ path: path.join(root, 'nothing.png') }), /Nothing at/);
    await assert.rejects(readImport({ base64: { name: 'x.exe', data: 'AA==' } }), /takes images, audio and models/);
    const big = Buffer.alloc(MAX_IMPORT_BYTES + 10).toString('base64');
    await assert.rejects(readImport({ base64: { name: 'big.png', data: big } }), /at most 40\.0 MB/);
    await assert.rejects(readImport({ path: root, url: 'http://x/y.png' }), /one of path/);
});

test('a URL is fetched, named by its path or its content type', async () => {
    const server = http.createServer((req, res) => {
        if (req.url === '/img/rock.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(Buffer.from([1, 2])); return; }
        if (req.url === '/download?id=7') { res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.end(Buffer.from([3])); return; }
        if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>'); return; }
        res.writeHead(404); res.end();
    });
    await new Promise(r => server.listen(0, '127.0.0.1', () => r(undefined)));
    const port = /** @type {any} */ (server.address()).port;
    try {
        const [png] = await readImport({ url: `http://127.0.0.1:${port}/img/rock.png` });
        assert.equal(png.name, 'rock.png');
        assert.equal(png.data, Buffer.from([1, 2]).toString('base64'));
        const [mp3] = await readImport({ url: `http://127.0.0.1:${port}/download?id=7` });
        assert.equal(mp3.name, 'download.mp3');
        await assert.rejects(readImport({ url: `http://127.0.0.1:${port}/page` }), /not an image, audio or model/);
        await assert.rejects(readImport({ url: `http://127.0.0.1:${port}/gone.png` }), /answered 404/);
        await assert.rejects(readImport({ url: 'file:///etc/passwd' }), /http\(s\)/);
    } finally {
        server.close();
    }
});
