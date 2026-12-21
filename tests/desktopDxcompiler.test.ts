import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

/**
 * dxcompiler.dll beside every packaged Windows build, Studio's and each application's (applications/app-kit/desktop/
 * dxcompiler.js): without it Chromium's WebGPU compiles shaders with FXC, many times slower, and the Valley paid ~85 s
 * of compiles on every launch. Electron 45's runtime ships it; the afterPack hooks copy it in if a build lacks it, and
 * Studio's own build fails rather than ship without it.
 */
const ROOT = join(__dirname, '..');
const DESKTOP = join(ROOT, 'applications', 'app-kit', 'desktop');
const require = createRequire(import.meta.url);
const { ensureDxcompiler } = require(join(DESKTOP, 'dxcompiler.js'));
const afterPack = require(join(DESKTOP, 'afterPack.js')).default;
const PKG = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf-8'));
const MAIN = readFileSync(join(DESKTOP, 'main.js'), 'utf-8').replace(/\r\n/g, '\n');

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-dxc-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const folder = (name: string, withDll: boolean) => {
    const p = join(dir, name);
    mkdirSync(p, { recursive: true });
    if (withDll) writeFileSync(join(p, 'dxcompiler.dll'), name);
    return p;
};

describe('ensureDxcompiler', () => {
    it('leaves a build that has it alone', () => {
        const app = folder('app', true);
        expect(ensureDxcompiler(app, [folder('src', true)])).toBe('present');
        expect(readFileSync(join(app, 'dxcompiler.dll'), 'utf-8')).toBe('app');
    });

    it('copies it from the first source that has it', () => {
        const app = folder('app', false);
        expect(ensureDxcompiler(app, ['', folder('none', false), folder('first', true), folder('second', true)])).toBe('copied');
        expect(readFileSync(join(app, 'dxcompiler.dll'), 'utf-8')).toBe('first');
    });

    it('says when no source has it', () => {
        const app = folder('app', false);
        expect(ensureDxcompiler(app, [folder('none', false)])).toBe('missing');
        expect(existsSync(join(app, 'dxcompiler.dll'))).toBe(false);
    });
});

describe("Studio's build", () => {
    it('runs the check after packaging, which is never packaged itself; the modules main.js needs are', () => {
        expect(PKG.build.afterPack).toBe('./afterPack.js');
        expect(PKG.build.files).not.toContain('afterPack.js');
        expect(PKG.build.files).toEqual(expect.arrayContaining(['dxcompiler.js', 'dialogFolders.js']));
    });

    it('fails a Windows build with no dxcompiler.dll anywhere, and checks only Windows builds', async () => {
        const app = folder('app', false);
        const nodeModules = join(DESKTOP, 'node_modules', 'electron', 'dist', 'dxcompiler.dll');
        if (!existsSync(nodeModules)) await expect(afterPack({ electronPlatformName: 'win32', appOutDir: app })).rejects.toThrow(/dxcompiler\.dll/);
        else await expect(afterPack({ electronPlatformName: 'win32', appOutDir: app })).resolves.toBeUndefined();
        await expect(afterPack({ electronPlatformName: 'linux', appOutDir: folder('linux', false) })).resolves.toBeUndefined();
        expect(existsSync(join(dir, 'linux', 'dxcompiler.dll'))).toBe(false);
    });

    it('runs on Electron 45 or later, the first whose runtime ships dxcompiler.dll', () => {
        const major = Number(/\^(\d+)\./.exec(PKG.devDependencies.electron)?.[1]);
        expect(major).toBeGreaterThanOrEqual(45);
    });
});

describe("a game's installer", () => {
    it("checks for it after packaging, from Studio's own Electron folder (the same version), on Windows only", () => {
        const start = MAIN.indexOf("ipcMain.handle('publish:desktop'");
        const body = MAIN.slice(start, MAIN.indexOf('\n});', start));
        expect(body).toMatch(/afterPack: async \(ctx\) => \{\s*if \(ctx\.electronPlatformName !== 'win32'\) return;\s*const result = ensureDxcompiler\(ctx\.appOutDir, \[path\.dirname\(process\.execPath\)\]\);/);
        // An application without it still runs (with FXC): it is reported, never a failed publish.
        expect(body).not.toMatch(/dxcompiler[^\n]*throw/);
    });
});
