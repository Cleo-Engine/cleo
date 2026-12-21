// The engine's real declaration tree (dist/**/*.d.ts, reachable as the 'cleo' package), served to the
// in-Studio Monaco worker and to the on-disk script workspace an external IDE opens.
//
// Note this reads dist, NOT the engine source vite.config.ts aliases `cleo` to: declarations are what
// Monaco and tsc consume, and only `npm run build` at the repo root produces them.
import type * as Monaco from 'monaco-editor/esm/vs/editor/editor.api';

// gl-matrix is not reachable through the engine's own tree, and without it the dist declarations importing
// it resolve to `any`, silently, because skipLibCheck swallows it. It ships a single ambient-declaration
// file, so being present in the program is enough; no resolution entry point. (cannon-es used to ship
// here too, while node bodies were cannon bodies. The public declarations no longer reach it: the physics
// backend is behind the engine's own types, see docs/reference/physics-backends.md.)
import glMatrixDeclaration from 'gl-matrix/index.d.ts?raw';
import { PROJECT_TYPES_REL, getProjectTypes, subscribeProjectTypes } from './projectTypes';

/** One declaration file, at the path it must live at for module resolution to find it. */
export type TypeFile = { rel: string; content: string }

// The declarations themselves (engineDeclarations.ts) load on first use, never with Studio: they are about nine
// hundred files, a quarter of every module Studio's page fetched to open, and a dev start rewrites all of them
// (`npm run watch:types`) while that page is loading.
let declarations: Promise<{ files: Record<string, string>; prefix: string }> | null = null
const engineDeclarations = () =>
  (declarations ??= import('./engineDeclarations').then(m => ({ files: m.engineDeclarations, prefix: m.DECLARATIONS_PREFIX })))

/** The workspace tree is gathered from a glob of .d.ts files, so it carries no manifest of its own; this
 *  is what makes a bare `import … from 'cleo'` resolve inside it. (The real dist/package.json does have
 *  a "types" field -- see tools/buildDist.mjs -- but it is not part of the glob.) */
const CLEO_PACKAGE_JSON = JSON.stringify({ name: 'cleo', version: '1.0.0', types: 'cleo.d.ts' }, null, 2);

/**
 * Every declaration file the script workspace needs, at paths relative to the workspace root. The engine
 * tree goes under a real `node_modules/cleo` so plain Node resolution applies and F12 walks it for real.
 * Declarations only -- the workspace is types-only, dist/cleo.js is not copied.
 */
export async function workspaceTypeFiles(): Promise<TypeFile[]> {
  const files: TypeFile[] = [{ rel: 'node_modules/cleo/package.json', content: CLEO_PACKAGE_JSON }];

  const { files: declared, prefix } = await engineDeclarations();
  for (const key of Object.keys(declared)) {
    const rel = key.slice(prefix.length);
    files.push({ rel: `node_modules/cleo/${rel}`, content: declared[key] });
  }

  // Referenced explicitly from the generated tsconfig "include": a dot-directory is not matched by "**/*.ts".
  files.push({ rel: '.cleo/types/gl-matrix.d.ts', content: glMatrixDeclaration });

  return files;
}

let loaded = false;
let engineLibs: Promise<void> = Promise.resolve();

/**
 * Settles once the engine's declarations are in Monaco (they load after the editor opens, see `loadCleoTypes`). A
 * check that reads diagnostics at once awaits it, or every `cleo` import would read as unresolved.
 */
export function cleoTypesLoaded(): Promise<void> {
  return engineLibs;
}

/** Idempotent -- safe to call every time the script editor mounts. */
export function loadCleoTypes(monaco: typeof Monaco): void {
  if (loaded) return;
  loaded = true;

  const defaults = monaco.languages.typescript.typescriptDefaults;

  // The project's own declarations (projectTypes.ts: its animators' trigger names), at the path the
  // workspace writes them to, swapped whenever Studio publishes new ones.
  let projectLib: { dispose(): void } | null = null;
  const applyProjectTypes = () => {
    projectLib?.dispose();
    const content = getProjectTypes();
    projectLib = content ? defaults.addExtraLib(content, `file:///${PROJECT_TYPES_REL}`) : null;
  };
  applyProjectTypes();
  subscribeProjectTypes(applyProjectTypes);

  // The engine's tree a moment after the editor opens: until it has loaded, `cleo` imports read as unresolved.
  engineLibs = engineDeclarations().then(({ files, prefix }) => {
    for (const key of Object.keys(files)) {
      const rel = key.slice(prefix.length);
      // Re-homed at the URI each file would have inside node_modules, so relative imports between engine
      // files resolve exactly as they do for Studio's real dependency.
      defaults.addExtraLib(files[key], `file:///node_modules/cleo/${rel}`);
    }
  });
  defaults.addExtraLib(CLEO_PACKAGE_JSON, 'file:///node_modules/cleo/package.json');

  // Ambient, so its location is irrelevant -- being in the program is what counts.
  defaults.addExtraLib(glMatrixDeclaration, 'file:///node_modules/gl-matrix/index.d.ts');
}
