// dist/package.json: the root manifest verbatim, with "types" repointed at the declaration tree's own
// root. Copied rather than hand-written because "dependencies" is load-bearing: `npm i file:../dist` in
// editor/ is what puts howler, uuid and sucrase into applications/studio/node_modules, and Studio builds engine
// source that imports all three. Shared by buildDist.mjs (full build) and watchTypes.mjs (dev watch),
// with the orphan sweep below.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Extensions a dist/X.d.ts can have been emitted from (allowJs brings in .js). */
const SOURCE_EXTS = ['.ts', '.tsx', '.js', '.d.ts'];

/**
 * `tsc --emitDeclarationOnly` overwrites but never deletes, so a declaration whose source was renamed or
 * removed lingers, and Studio (which holds the whole tree in its module graph as raw imports) reports it
 * as "Can't resolve './core/....d.ts'". This removes those, plus anything else that is not the manifest or
 * a declaration, file by file. Never `rm -rf dist` instead: a running Studio dev server serves this tree,
 * and every file missing while tsc writes the new one is an ENOENT for it.
 * @returns how many files were removed.
 */
export function pruneOrphanDeclarations(root, dist = path.join(root, 'dist')) {
    if (!existsSync(dist)) return 0;
    const src = path.join(root, 'src');
    const sweep = dir => {
        let removed = 0;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                removed += sweep(full);
                if (readdirSync(full).length === 0) rmSync(full, { recursive: true });
                continue;
            }
            if (dir === dist && entry.name === 'package.json') continue;
            const stem = path.join(src, path.relative(dist, full)).slice(0, -'.d.ts'.length);
            const live = entry.name.endsWith('.d.ts') && SOURCE_EXTS.some(ext => existsSync(stem + ext));
            if (!live) { rmSync(full); removed++; }
        }
        return removed;
    };
    return sweep(dist);
}

export function writeDistManifest(root, dist = path.join(root, 'dist')) {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8'));
    delete pkg.main;
    pkg.types = 'cleo.d.ts';
    mkdirSync(dist, { recursive: true });
    writeFileSync(path.join(dist, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8');
}
