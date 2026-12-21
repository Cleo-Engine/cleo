// The engine's declaration tree (dist/**/*.d.ts) as text, by path: what cleoTypes.ts serves to Monaco and writes into
// a project's script workspace. On its own, and imported only dynamically (cleoTypes.ts), so Studio opens without
// it: in a dev server every file is a request of its own.

// Counting up to applications/node_modules (the workspace root's, where npm links `cleo`): code -> src -> app-kit -> applications.
// The path runs through the `cleo` symlink into ../dist, which Vite's glob follows; the URLs it emits
// are the real ../dist ones, which is why vite.config.ts widens server.fs.allow to the repo root.
//
// This replaces webpack's require.context. Two things about it are load-bearing:
//   - `exhaustive`, because import.meta.glob skips **/node_modules/** without it, and this glob is
//     aimed squarely inside node_modules;
//   - the pattern spells the whole path out instead of using the `base` option, which would have given
//     the './core/base64.d.ts' keys require.context used to. `base` is broken on Windows: Vite resolves
//     it with posix.resolve, and a 'D:/...' importer directory does not start with '/', so posix
//     prepends the cwd and the glob goes looking under '/Users/.../studio/D:/...'. It matches nothing,
//     silently. Hence DECLARATIONS_PREFIX below rather than a leading-'./' strip.
export const DECLARATIONS_PREFIX = '../../../node_modules/cleo/';

export const engineDeclarations = import.meta.glob('../../../node_modules/cleo/**/*.d.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
  exhaustive: true,
}) as Record<string, string>;

// A silently empty tree is exactly the failure this file exists to prevent: every engine type quietly
// degrades to `any` and nothing else says so.
if (import.meta.env.DEV && Object.keys(engineDeclarations).length === 0)
  console.error('[cleo] No engine declarations found. Run `npm run build` at the repo root.');

// An update boundary: `npm run watch:types` rewrites every declaration as a dev server starts, and a rewrite must not
// reach (and reload) the page. Monaco keeps what it was given; the next load reads the new text.
if (import.meta.hot) import.meta.hot.accept();
