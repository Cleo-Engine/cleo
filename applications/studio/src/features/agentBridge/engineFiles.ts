import { DOC_FILES } from '../docs/docsSource'

// The engine's declarations and docs as this Studio carries them (the script workspace's .d.ts tree, the docs
// viewer's markdown), for an agent host with no engine checkout beside it: the Cleo Companion mirrors them for its
// engine_api tool and docs resources (applications/mcp/src/engineFiles.mjs). They are exactly the engine this Studio
// runs, so an agent looks up the API it will really get.

export interface EngineFile { rel: string; content: string }
export interface EnginePack {
  /** Changes whenever any file does: the host sends the one it has and gets nothing back when it is current. */
  stamp: string
  /** Paths relative to the engine's dist/ (cleo.d.ts, core/math.d.ts, ...). */
  declarations: EngineFile[]
  /** Paths relative to docs/ (scripting/node-api.md, ...). */
  docs: EngineFile[]
}

const ENGINE_PREFIX = 'node_modules/cleo/'

/** A docs glob key ('../../../../../docs/studio/x.md') as a path under docs/, or null. */
export function docRel(key: string): string | null {
  const m = /^(?:\.\.\/)*docs\/(.+\.md)$/.exec(key.replace(/\\/g, '/'))
  return m ? m[1] : null
}

/** A 53-bit hash of the files, as hex: enough to tell one set of files from another. */
export function stampOf(files: readonly EngineFile[]): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      h1 = Math.imul(h1 ^ c, 2654435761)
      h2 = Math.imul(h2 ^ c, 1597334677)
    }
  }
  for (const f of files) { feed(f.rel); feed('\0'); feed(f.content); feed('\u0001') }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

const byRel = (a: EngineFile, b: EngineFile) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)

/** Gather the pack from what Studio carries; `types` is the script workspace's tree (cleoTypes.ts). */
export function buildEnginePack(types: readonly EngineFile[], docFiles: Record<string, string>): EnginePack {
  const declarations = types
    .filter(f => f.rel.startsWith(ENGINE_PREFIX) && f.rel.endsWith('.d.ts'))
    .map(f => ({ rel: f.rel.slice(ENGINE_PREFIX.length), content: f.content }))
    .sort(byRel)
  const docs = Object.entries(docFiles)
    .map(([key, content]) => ({ rel: docRel(key), content }))
    .filter((f): f is EngineFile => !!f.rel && typeof f.content === 'string')
    .sort(byRel)
  return { stamp: stampOf([...declarations, ...docs]), declarations, docs }
}

let pack: Promise<EnginePack> | null = null

/** This Studio's pack, gathered once (the declarations load on first use: they are a few MB of text). */
export function enginePack(): Promise<EnginePack> {
  pack ??= import('@cleo/app-kit/code/cleoTypes').then(async ({ workspaceTypeFiles }) => buildEnginePack(await workspaceTypeFiles(), DOC_FILES))
  return pack
}
