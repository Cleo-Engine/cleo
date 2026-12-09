import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

/**
 * Where each kind of file dialog opens (applications/app-kit/desktop/dialogFolders.js): since Electron 43 a dialog given
 * no `defaultPath` opens in Downloads every time, so the shell remembers the folder each purpose (publish, a movie, its
 * frames) last ended in, across sessions, and offers it next time.
 */
const ROOT = join(__dirname, '..');
const DESKTOP = join(ROOT, 'applications', 'app-kit', 'desktop');
const require = createRequire(import.meta.url);
const { createDialogFolders } = require(join(DESKTOP, 'dialogFolders.js'));
const { nativeWayland } = require(join(DESKTOP, 'windowControls.js'));
const read = (name: string) => readFileSync(join(DESKTOP, name), 'utf-8').replace(/\r\n/g, '\n');

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cleo-dialog-folders-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('dialog folders', () => {
    it('remembers each purpose apart, across sessions', () => {
        const file = join(dir, 'userData', 'dialog-folders.json');
        const games = join(dir, 'Games'), movies = join(dir, 'Movies');
        mkdirSync(games); mkdirSync(movies);
        const first = createDialogFolders(file);
        expect(first.get('publish')).toBeUndefined();
        first.set('publish', games);
        first.set('movie-file', movies);
        const next = createDialogFolders(file);
        expect(next.get('publish')).toBe(games);
        expect(next.get('movie-file')).toBe(movies);
        expect(next.get('movie-frames')).toBeUndefined();
    });

    it('offers no folder that is gone, and reads a damaged file as empty', () => {
        const file = join(dir, 'dialog-folders.json');
        writeFileSync(file, JSON.stringify({ publish: join(dir, 'gone') }));
        expect(createDialogFolders(file).get('publish')).toBeUndefined();
        writeFileSync(file, '{ not json');
        const folders = createDialogFolders(file);
        expect(folders.get('publish')).toBeUndefined();
        folders.set('publish', dir);
        expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ publish: dir });
    });

    it('is what the publish, movie and screenshot dialogs start in, and what they remember', () => {
        const main = read('main.js'), movie = read('movieFiles.js');
        expect(main).toMatch(/pickDirectory\(win, `Choose where to save the \$\{kind\} build[^`]*`, dialogFolders\(\)\.get\('publish'\)\)/);
        expect(main).toContain("if (parent) dialogFolders().set('publish', parent);");
        expect(main).toContain('movieFiles.registerIpc({ ipcMain, BrowserWindow, dialog, pickDirectory, app, folders: dialogFolders });');
        expect(movie).toContain("defaultPath: path.join(startIn, path.basename(String(suggestedName || `${still ? 'screenshot' : 'movie'}.${ext}`))),");
        // A screenshot (View > High-Fidelity Screenshot) keeps a folder of its own, Pictures to start.
        expect(movie).toContain("const key = still ? 'screenshot-file' : 'movie-file';");
        expect(movie).toContain("(folders && folders().get(key)) || (app ? app.getPath(still ? 'pictures' : 'videos') : '')");
        expect(movie).toContain('if (folders) folders().set(key, path.dirname(res.filePath));');
        expect(movie).toContain("folders().get('movie-frames')");
    });
});

describe('the frameless window on Linux', () => {
    it('keeps the OS frame on a native Wayland session, where a window cannot move itself', () => {
        expect(nativeWayland('linux', { WAYLAND_DISPLAY: 'wayland-0' }, ['electron', '.'])).toBe(true);
        expect(nativeWayland('linux', { WAYLAND_DISPLAY: 'wayland-0' }, ['electron', '.', '--ozone-platform=x11'])).toBe(false);
        expect(nativeWayland('linux', { WAYLAND_DISPLAY: 'wayland-0' }, ['electron', '--ozone-platform', 'x11', '.'])).toBe(false);
        expect(nativeWayland('linux', {}, ['electron', '.'])).toBe(false);
        expect(nativeWayland('win32', { WAYLAND_DISPLAY: 'wayland-0' }, ['electron', '.'])).toBe(false);
    });

    it('asks for X11 in the AppImage and in npm run dev', () => {
        const pkg = JSON.parse(read('package.json'));
        expect(pkg.build.linux.executableArgs).toEqual(['--ozone-platform=x11']);
        expect(read('dev.js')).toContain("process.platform === 'linux' ? ['.', '--ozone-platform=x11'] : ['.']");
    });
});
