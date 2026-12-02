// Dev startup guard for the Electron shell (applications/app-kit/desktop). The shell is its own npm project,
// outside the applications/ workspace (electron-builder wants electron in a local node_modules), so neither
// the root install nor `npm ci` in applications/ installs it. Without it `desktop:dev` starts the dev server
// and then the Electron launch fails on a missing binary -- no window, one easily-missed line in the log. That is
// what happened after the shell moved from desktop/ to applications/app-kit/desktop: its node_modules stayed
// behind in the old folder. So install it here, once -- the same install `npm run desktop:install` does -- and again
// whenever the installed Electron is not the version package.json asks for.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const shell = path.join(root, 'applications', 'app-kit', 'desktop');
const electronDir = path.join(shell, 'node_modules', 'electron');
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf-8')); } catch { return null; } };

/** Whether `version` satisfies a caret range (`^45.5.0`): the same major, and no older. Anything else counts as met. */
export function satisfiesCaret(version, range) {
    const want = /^\^(\d+)\.(\d+)\.(\d+)/.exec(String(range || ''));
    const have = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ''));
    if (!want) return true;
    if (!have) return false;
    const [w, h] = [want.slice(1).map(Number), have.slice(1).map(Number)];
    if (h[0] !== w[0]) return false;
    return h[1] > w[1] || (h[1] === w[1] && h[2] >= w[2]);
}

// The installed electron package, at the version package.json asks for: a checkout that moved to a newer Electron
// still has the old one installed, and would go on launching it.
const wanted = readJson(path.join(shell, 'package.json'))?.devDependencies?.electron;
const installedVersion = readJson(path.join(electronDir, 'package.json'))?.version;
if (installedVersion && satisfiesCaret(installedVersion, wanted)) {
    console.log(`cleo: desktop shell dependencies are installed (Electron ${installedVersion})`);
} else {
    console.log(installedVersion
        ? `cleo: updating the desktop shell dependencies (Electron ${installedVersion} installed, ${wanted} wanted)`
        : 'cleo: installing the desktop shell dependencies (applications/app-kit/desktop, first run only)');
    // One command string: an args array with `shell: true` is deprecated (DEP0190).
    const res = spawnSync(process.platform === 'win32' ? 'npm.cmd install' : 'npm install',
        { cwd: shell, stdio: 'inherit', shell: true });
    if (res.status !== 0) process.exit(res.status ?? 1);
}

// The Electron runtime itself. Since Electron 42 `npm install` no longer downloads it: the package fetches it the
// first time it is run or required (node_modules/electron/install.js, which writes dist/ and path.txt). Fetched
// here, once, so the first `desktop:dev` does not stall in the middle of starting on a 100 MB download.
const runtimeVersion = (() => { try { return readFileSync(path.join(electronDir, 'dist', 'version'), 'utf-8').trim().replace(/^v/, ''); } catch { return null; } })();
const version = readJson(path.join(electronDir, 'package.json'))?.version;
if (runtimeVersion && runtimeVersion === version && existsSync(path.join(electronDir, 'path.txt'))) {
    console.log(`cleo: the Electron ${version} runtime is downloaded`);
} else {
    console.log(`cleo: downloading the Electron ${version} runtime (first run only)`);
    const res = spawnSync(process.execPath, [path.join(electronDir, 'install.js')], { cwd: shell, stdio: 'inherit' });
    if (res.status !== 0) process.exit(res.status ?? 1);
}

// The project SDK every folder project gets (.cleo/sdk/cleo: the headless engine and cleo/testing for
// `npm test`). Built once; `npm run build:sdk` rebuilds it after engine changes.
if (existsSync(path.join(root, 'applications', 'sdk', 'dist', 'cleo', 'runtime', 'testing.mjs'))) {
    console.log('cleo: the project SDK is built');
} else {
    console.log('cleo: building the project SDK (applications/sdk, first run only)');
    const res = spawnSync(process.execPath, [path.join(root, 'tools', 'buildSdk.mjs')], { cwd: root, stdio: 'inherit' });
    if (res.status !== 0) process.exit(res.status ?? 1);
}
