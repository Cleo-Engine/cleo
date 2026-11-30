#!/usr/bin/env node
// The single place that knows the product-version scheme.
//
// The product version is FOUR components -- 1.<breaking>.<feature>.<fix> -- but npm's `version` field
// must be valid semver, which is three. The leading `1.` is therefore a fixed product-line prefix that
// lives nowhere but here: package.json stores the remainder `x.y.z`, whose major/minor/patch already
// mean exactly breaking/feature/fix. Display strings and git tags prepend the `1.`.
//
//   package.json "0.156.26"   <->   v1.0.156.26
//
// Four things must agree at all times: every package.json (root, applications/*, the desktop shell; kept in
// lockstep so the Electron installer version tracks releases too), their lockfiles, and src/version.ts
// -- which is what the engine exports and what Studio's splash renders. `--check` runs in CI.
//
// Edits are surgical regex replacements rather than JSON.parse/stringify round-trips: the lockfiles are
// tens of thousands of lines and a re-serialize would produce an unreviewable diff. Every replacement
// asserts the value it is replacing, so a drifted file fails loudly instead of being silently rewritten.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Root first -- it is the one read to decide the bump; the others only follow it. `lock` names the entries of
// that folder's package-lock.json whose version is ours: its top-level `version`, then `packages[key].version` for
// each key ('' is the project itself). applications/ is an npm workspace root: its one lockfile carries the root,
// the linked ../dist engine package and one entry per workspace, and the workspaces have no lockfile of their own.
// They are found by key, not by position: npm sorts the entries by name, so `studio` comes after every
// `node_modules/…` entry (where `editor` came before them), and a count of leading "version" keys took a
// dependency's for it.
const PACKAGES = [
    { dir: '.', lock: [''] },
    { dir: 'applications', lock: ['', '../dist', 'app-kit', 'creator', 'studio'] },
    { dir: 'applications/app-kit', lock: null },
    { dir: 'applications/creator', lock: null },
    { dir: 'applications/studio', lock: null },
    { dir: 'applications/app-kit/desktop', lock: [''] },
    // The Cleo Companion (its own npm project): its updater takes a version only if it is higher than its own.
    { dir: 'applications/companion', lock: [''] },
];
const VERSION_TS = join(ROOT, 'src', 'version.ts');

// Matches a "version" key. Line-anchored and searched in order, so the first match in a package.json is
// the top-level one. (Lockfiles are read by key instead: lockVersions.)
const VERSION_KEY = /^(\s*"version":\s*")([^"]+)(")/gm;

const LEVELS = { breaking: 0, feature: 1, fix: 2 };

const pkgPath = (dir, file) => (dir === '.' ? join(ROOT, file) : join(ROOT, dir, file));

function readVersionTs() {
    const m = readFileSync(VERSION_TS, 'utf8').match(/export const VERSION = '([^']+)'/);
    if (!m) throw new Error("src/version.ts: no `export const VERSION = '...'` found");
    return m[1];
}

// The first `count` "version" keys in `file`, in file order.
function readVersions(file, count) {
    const found = [...readFileSync(file, 'utf8').matchAll(VERSION_KEY)].slice(0, count).map((m) => m[2]);
    if (found.length !== count) throw new Error(`${file}: expected ${count} "version" key(s), found ${found.length}`);
    return found;
}

/**
 * The version values a lockfile holds for `keys` (see PACKAGES), with where each sits in the text: its top-level
 * `version` (two spaces in, as npm writes it), then each `packages[key]`'s own `version` (six spaces in: an
 * entry's fields, never a nested object's).
 */
function lockVersions(text, keys, file) {
    const spans = [];
    const top = /^ {2}"version": "([^"]+)"/m.exec(text);
    if (!top) throw new Error(`${file}: no top-level "version"`);
    spans.push({ label: 'version', value: top[1], at: top.index + top[0].length - top[1].length - 1 });
    for (const key of keys) {
        const quoted = JSON.stringify(key).replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
        const head = new RegExp('^ {4}' + quoted + ': \\{\\r?\\n', 'm').exec(text);
        if (!head) throw new Error(`${file}: no packages[${JSON.stringify(key)}] entry`);
        const rest = text.slice(head.index + head[0].length);
        // The entry's own lines, up to its closing brace four spaces in.
        const body = rest.slice(0, rest.search(/^ {4}\}/m));
        const v = /^ {6}"version": "([^"]+)"/m.exec(body);
        if (!v) throw new Error(`${file}: packages[${JSON.stringify(key)}] has no "version"`);
        spans.push({ label: `packages[${JSON.stringify(key)}]`, value: v[1], at: head.index + head[0].length + v.index + v[0].length - v[1].length - 1 });
    }
    return spans;
}

// Rewrites a lockfile's versions for `keys`, asserting each currently holds `from`.
function replaceLockVersions(file, from, to, keys) {
    let text = readFileSync(file, 'utf8');
    // Back to front, so each span's offset still holds after the ones behind it change length.
    for (const s of lockVersions(text, keys, file).sort((a, b) => b.at - a.at)) {
        if (s.value !== from) throw new Error(`${file}: ${s.label} is "${s.value}", expected "${from}"`);
        text = text.slice(0, s.at) + to + text.slice(s.at + from.length);
    }
    writeFileSync(file, text);
}

// Rewrites the first `count` "version" keys, asserting each currently holds `from`.
function replaceVersions(file, from, to, count) {
    let n = 0;
    const text = readFileSync(file, 'utf8').replace(VERSION_KEY, (full, pre, cur, post) => {
        if (n >= count) return full;
        if (cur !== from) throw new Error(`${file}: occurrence ${n + 1} of "version" is "${cur}", expected "${from}"`);
        n++;
        return `${pre}${to}${post}`;
    });
    if (n !== count) throw new Error(`${file}: expected ${count} "version" key(s), found ${n}`);
    writeFileSync(file, text);
}

function check() {
    const root = readVersions(pkgPath('.', 'package.json'), 1)[0];
    const problems = [];

    for (const { dir, lock } of PACKAGES) {
        if (dir !== '.') {
            const v = readVersions(pkgPath(dir, 'package.json'), 1)[0];
            if (v !== root) problems.push(`${dir}/package.json is "${v}" but package.json is "${root}"`);
        }
        // npm ci compares the lockfile's version against package.json's, so both copies must move too.
        if (lock) {
            const file = pkgPath(dir, 'package-lock.json');
            for (const s of lockVersions(readFileSync(file, 'utf8'), lock, file))
                if (s.value !== root) problems.push(`${dir}/package-lock.json ${s.label} is "${s.value}", expected "${root}"`);
        }
    }

    const display = readVersionTs();
    if (display !== `1.${root}`) problems.push(`src/version.ts is "${display}" but package.json implies "1.${root}"`);

    if (problems.length) {
        console.error('Version drift:\n' + problems.map((p) => `  - ${p}`).join('\n'));
        console.error('\nAll of these are rewritten together by `node tools/bump-version.mjs <breaking|feature|fix>`.');
        process.exit(1);
    }
    console.log(`Version consistent: v${display} (package.json "${root}")`);
}

function bump(level) {
    const from = readVersions(pkgPath('.', 'package.json'), 1)[0];
    const parts = from.split('.').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) throw new Error(`package.json version "${from}" is not x.y.z`);

    const i = LEVELS[level];
    parts[i]++;
    // A bump zeroes everything below it: without this, v1.0.156.26 + feature would read v1.0.157.26.
    for (let j = i + 1; j < parts.length; j++) parts[j] = 0;

    const to = parts.join('.');
    const display = `1.${to}`;

    for (const { dir, lock } of PACKAGES) {
        replaceVersions(pkgPath(dir, 'package.json'), from, to, 1);
        if (lock) replaceLockVersions(pkgPath(dir, 'package-lock.json'), from, to, lock);
    }
    writeFileSync(VERSION_TS, versionTsSource(display));

    console.log(display);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${display}\n`);
}

export function versionTsSource(display) {
    return `// Product version, scheme 1.<breaking>.<feature>.<fix>: breaking changes, major features, fixes/refactors.
//
// Rewritten by tools/bump-version.mjs alongside the three package.json files, which hold the same number
// WITHOUT the fixed \`1.\` product-line prefix (npm requires three-component semver). CI runs
// \`bump-version.mjs --check\` so the two representations can never drift.
export const VERSION = '${display}';
`;
}

const arg = process.argv[2];
if (arg === '--check') check();
else if (arg in LEVELS) bump(arg);
else {
    console.error('usage: node tools/bump-version.mjs <breaking|feature|fix>\n       node tools/bump-version.mjs --check');
    process.exit(2);
}
