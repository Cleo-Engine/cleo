// The local prefab catalogue: applications/studio/public/prefabs/ (gitignored), which the dev server serves and a dev
// Studio's Prefabs tab reads (features/prefabs/catalogBase.ts), packed from the prefab folders (prefabs/<slug>/) by
// tools/prefabs/pack.ts. A pack in it is current while its folder, its docs page and the tools that pack it are as
// they were when it was packed: a stamp of each file's path, size and time, as the example gallery keeps
// (tools/examples/gallery.mjs). Plain Node, so tools/ensurePrefabs.mjs can tell what to repack in a moment.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { ROOT, missingData, projectFiles } from '../exampleKit/folder.mjs'
import { TOOL_SOURCES } from '../examples/toolSources.mjs'

export const PREFABS_DIR = path.join(ROOT, 'prefabs')
export const LOCAL_CATALOGUE = path.join(ROOT, 'applications', 'studio', 'public', 'prefabs')
const STAMPS = '.stamps.json'

/** What packs a prefab, beside the folder reader the examples share: a change to any repacks every prefab. */
export const PACK_SOURCES = [
  ...TOOL_SOURCES.filter(f => !f.startsWith('tools/examples/')),
  'tools/prefabs/pack.ts', 'tools/prefabs/local.mjs',
  'applications/studio/src/features/prefabs/pack.ts', 'applications/studio/src/features/prefabs/packFile.ts',
  'applications/studio/src/features/prefabs/manifest.ts', 'applications/studio/src/features/prefabs/libraries.ts',
]

/** The prefab folders: every child of prefabs/ with a prefab.json, by slug. */
export function listPrefabFolders() {
  if (!fs.existsSync(PREFABS_DIR)) return []
  return fs.readdirSync(PREFABS_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(PREFABS_DIR, e.name, 'prefab.json')))
    .map(e => ({ slug: e.name, dir: path.join(PREFABS_DIR, e.name) }))
    .sort((a, b) => a.slug.localeCompare(b.slug))
}

/** What a prefab's pack is made from: the packing tools, every file of its folder, and its docs page. */
export function prefabStamp(dir) {
  const h = crypto.createHash('sha256')
  for (const rel of PACK_SOURCES) {
    const f = path.join(ROOT, rel)
    if (fs.existsSync(f)) h.update(rel).update(fs.readFileSync(f))
  }
  let docsPage = null
  try { docsPage = JSON.parse(fs.readFileSync(path.join(dir, 'prefab.json'), 'utf8')).docsPage ?? null } catch { /* stamped as it is */ }
  const files = [...projectFiles(dir), 'prefab.json', 'data.lock.json', 'thumbnail.png'].map(rel => path.join(dir, ...rel.split('/')))
  if (docsPage) files.push(path.join(ROOT, 'docs', `${docsPage}.md`))
  for (const f of files) {
    if (!fs.existsSync(f)) continue
    const st = fs.statSync(f)
    h.update(`${path.relative(ROOT, f)}\0${st.size}\0${Math.round(st.mtimeMs)}\n`)
  }
  return h.digest('hex')
}

/** The stamps of the packs in a catalogue folder, by slug. */
export function readStamps(out = LOCAL_CATALOGUE) {
  try { return JSON.parse(fs.readFileSync(path.join(out, STAMPS), 'utf8')) ?? {} } catch { return {} }
}

/** Record the stamps of `slugs` (just packed) in the catalogue folder, keeping the others'. */
export function writeStamps(out, stamps) {
  fs.mkdirSync(out, { recursive: true })
  fs.writeFileSync(path.join(out, STAMPS), JSON.stringify({ ...readStamps(out), ...stamps }, null, 2) + '\n')
}

/** The slugs the local catalogue lists, and the pack file each names. */
function catalogueRows(out) {
  try { return JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).prefabs ?? [] } catch { return [] }
}

/**
 * Which prefab folders the local catalogue is behind: `stale` (new, changed, or its pack gone), and `noData` (a
 * folder whose binary data has not been fetched: packing it would fail, so it is left out).
 */
export function localCatalogueState(out = LOCAL_CATALOGUE) {
  const stamps = readStamps(out)
  const rows = catalogueRows(out)
  const stale = []
  const noData = []
  for (const p of listPrefabFolders()) {
    if (missingData(p.dir).length) { noData.push(p.slug); continue }
    const row = rows.find(r => r.slug === p.slug)
    const packed = row && fs.existsSync(path.join(out, row.zip))
    if (!packed || stamps[p.slug] !== prefabStamp(p.dir)) stale.push(p.slug)
  }
  return { stale, noData }
}
