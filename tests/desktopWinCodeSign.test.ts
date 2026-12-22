import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { createRequire } from 'module';

/**
 * electron-builder's winCodeSign tools, unpacked into its cache before an application's Windows installer is built
 * (applications/app-kit/desktop/winCodeSign.js): electron-builder unpacks the whole archive, and the two symbolic
 * links among its macOS tools fail for a Windows user who may not make them, and the publish with them.
 */
const DESKTOP = join(__dirname, '..', 'applications', 'app-kit', 'desktop');
const { ensureWinCodeSign, winCodeSignFolder } = createRequire(import.meta.url)(join(DESKTOP, 'winCodeSign.js'));
const PKG = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf-8'));
const MAIN = readFileSync(join(DESKTOP, 'main.js'), 'utf-8').replace(/\r\n/g, '\n');

let cache = '';
beforeEach(() => { cache = mkdtempSync(join(tmpdir(), 'cleo-wcs-')); });
afterEach(() => rmSync(cache, { recursive: true, force: true }));

const env = () => ({ ELECTRON_BUILDER_CACHE: cache });

/** Stands in for app-builder and 7-Zip: writes what each would, and keeps the calls. */
function tools(fail?: 'download' | 'unpack') {
    const calls: { exe: string; args: string[] }[] = [];
    const run = async (exe: string, args: string[]) => {
        calls.push({ exe, args });
        if (exe === 'app-builder') {
            if (fail === 'download') throw new Error('no network');
            writeFileSync(args[args.indexOf('--output') + 1], 'archive');
        } else {
            const out = args.find(a => a.startsWith('-o'))!.slice(2);
            mkdirSync(out, { recursive: true });
            writeFileSync(join(out, 'rcedit-x64.exe'), 'rcedit');
            if (fail === 'unpack') throw new Error('cannot unpack');
        }
    };
    return { calls, options: { appBuilder: 'app-builder', sevenZip: '7za', env: env(), run } };
}

describe('ensureWinCodeSign', () => {
    it("finds electron-builder's cache as its app-builder does", () => {
        expect(winCodeSignFolder({ ELECTRON_BUILDER_CACHE: 'C', LOCALAPPDATA: 'L' })).toBe(join('C', 'winCodeSign', 'winCodeSign-2.6.0'));
        expect(winCodeSignFolder({ LOCALAPPDATA: 'L' })).toBe(join('L', 'electron-builder', 'Cache', 'winCodeSign', 'winCodeSign-2.6.0'));
        expect(winCodeSignFolder({})).toBe('');
    });

    it('unpacks the archive there without the macOS tools, its checksum checked', async () => {
        const { calls, options } = tools();
        expect(await ensureWinCodeSign(options)).toBe('unpacked');
        const folder = winCodeSignFolder(env());
        expect(readdirSync(folder)).toEqual(['rcedit-x64.exe']);
        expect(calls.map(c => c.exe)).toEqual(['app-builder', '7za']);
        expect(calls[0].args).toContain('--sha512');
        expect(calls[1].args).toContain('-x!darwin');
        // Nothing of the work is left beside it.
        expect(readdirSync(dirname(folder))).toEqual(['winCodeSign-2.6.0']);
    });

    it('leaves a cache that has it alone', async () => {
        mkdirSync(winCodeSignFolder(env()), { recursive: true });
        const { calls, options } = tools();
        expect(await ensureWinCodeSign(options)).toBe('present');
        expect(calls).toEqual([]);
    });

    it.each(['download', 'unpack'] as const)('leaves nothing behind when the %s fails: a folder there counts as whole', async step => {
        await expect(ensureWinCodeSign(tools(step).options)).rejects.toThrow();
        expect(existsSync(winCodeSignFolder(env()))).toBe(false);
        expect(readdirSync(join(cache, 'winCodeSign'))).toEqual([]);
    });
});

describe("an application's installer", () => {
    it('has it ready before electron-builder runs, in a packaged Studio too', () => {
        const start = MAIN.indexOf("ipcMain.handle('publish:desktop'");
        const body = MAIN.slice(start, MAIN.indexOf('\n});', start));
        const ready = body.indexOf('await prepareWinCodeSign();');
        expect(ready).toBeGreaterThan(0);
        expect(ready).toBeLessThan(body.indexOf('await builder.build('));
        expect(PKG.build.files).toContain('winCodeSign.js');
    });
});
