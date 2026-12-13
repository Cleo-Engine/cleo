// Cleo's own prefabs, packed: each prefab's project folder (prefabs/<slug>/, edited in desktop Studio) read with
// Studio's folder codec, its closure packed by Studio's own packer (features/prefabs/pack.ts) and written as a
// `.cleoprefab`, named by its content, with the catalogue the Prefabs tab reads (index.json, version 1).
//
//   npx vite-node --config applications/studio/vitest.config.ts tools/prefabs/pack.ts [slug…] [--out <dir>] [--local]
//   (npm run prefabs:pack)
//
// Writes into build/prefabs-release/ (what tools/prefabs/release.mjs uploads) and copies it to
// applications/studio/public/prefabs/, the local catalogue the dev server serves, so a prefab's author sees their edit
// in the tab. Named slugs are packed again in place, the others kept. --local packs straight into the local catalogue
// alone (what the dev server's own check runs: tools/ensurePrefabs.mjs). Every pack's stamp is recorded beside the
// local catalogue (tools/prefabs/local.mjs), so a prefab is packed again only once its folder changes.
//
// A prefab folder holds, beside the project Studio writes:
//   prefab.json     the draft: what the packer cannot work out (features/prefabs/pack.ts PrefabDraft), plus `order`
//                   (its place in the tab) and `docsPage` (its page under docs/, packed as its README).
//   thumbnail.png   its card's picture.
import fs from 'node:fs'
import path from 'node:path'
import { readExampleFolder } from '../exampleKit/folder.mjs'
import { sourceLabel } from '../../src/input/inputSources'
import { DEFAULT_INPUT_MAP, type InputMap } from '../../src/input/actionMap'
import { buildPrefabPack, scriptsOf, type PrefabDraft } from '../../applications/studio/src/features/prefabs/pack'
import { sha256Hex, writePrefabPack } from '../../applications/studio/src/features/prefabs/packFile'
import type { PrefabManifest } from '../../applications/studio/src/features/prefabs/manifest'
import { LOCAL_CATALOGUE, listPrefabFolders, prefabStamp, writeStamps } from './local.mjs'

const ROOT = path.resolve(__dirname, '../..')
const DEFAULT_OUT = path.join(ROOT, 'build', 'prefabs-release')
const PUBLIC: string = LOCAL_CATALOGUE

interface FolderDraft extends PrefabDraft {
  readonly order?: number
  /** Its page id under docs/ ('prefabs/first-person'). */
  readonly docsPage?: string
}

/** The prefab folders: every child of prefabs/ with a prefab.json, by slug. */
const listPrefabs = (): { slug: string; dir: string }[] => listPrefabFolders()

/** The keys and buttons of `action` in `map`, as Studio's Input panel names them ('C, R3'). */
function keysOf(map: InputMap, action: string): string {
  for (const m of map.maps) {
    const a = m.actions.find(x => x.name === action)
    if (a) return [...new Set(a.bindings.map(b => sourceLabel(b.source)))].join(', ')
  }
  return ''
}

async function packOne(slug: string, dir: string, out: string) {
  const draft = JSON.parse(fs.readFileSync(path.join(dir, 'prefab.json'), 'utf8')) as FolderDraft
  const { bundle } = await readExampleFolder(dir)
  const project = { libraries: bundle.libraries, vfs: bundle.vfs, textures: bundle.textures, audio: bundle.audio }
  const res = buildPrefabPack(project, draft, { createdAt: 0 })
  for (const w of res.warnings) console.log(`  ${slug}: ${w}`)
  if (res.errors.length) throw new Error(`${slug}: ${res.errors.join(' ')}`)

  const readmeFile = draft.docsPage ? path.join(ROOT, 'docs', `${draft.docsPage}.md`) : null
  const readme = readmeFile && fs.existsSync(readmeFile) ? fs.readFileSync(readmeFile, 'utf8').replace(/\r\n?/g, '\n') : undefined
  if (draft.docsPage && !readme) throw new Error(`${slug}: its docs page docs/${draft.docsPage}.md is missing`)
  const thumbFile = path.join(dir, 'thumbnail.png')
  const thumbnail = fs.existsSync(thumbFile) ? new Uint8Array(fs.readFileSync(thumbFile)) : undefined

  const manifest: PrefabManifest = res.manifest
  const scripts = scriptsOf(res.bundle)
  const bytes = await writePrefabPack({ manifest, bundle: res.bundle, readme, thumbnail })
  const sha = await sha256Hex(bytes)
  const zip = `${slug}-${manifest.version}-${sha.slice(0, 8)}.cleoprefab`
  fs.writeFileSync(path.join(out, zip), bytes)
  let thumbName: string | undefined
  if (thumbnail) {
    thumbName = `${slug}-${(await sha256Hex(thumbnail)).slice(0, 8)}.png`
    fs.writeFileSync(path.join(out, thumbName), thumbnail)
  }

  const map = (bundle.libraries.inputMap ?? DEFAULT_INPUT_MAP) as InputMap
  const row = {
    id: manifest.id, slug, name: manifest.name, summary: manifest.summary, category: manifest.category, tags: manifest.tags,
    version: manifest.version, author: manifest.author, license: manifest.license, zip, sha256: sha, bytes: bytes.byteLength,
    ...(thumbName ? { thumbnail: thumbName } : {}),
    ...(draft.order !== undefined ? { order: draft.order } : {}),
    requires: (manifest.requires ?? []).map(r => ({ id: r.id, name: r.name ?? r.id, range: r.range })),
    entries: [
      ...manifest.entries.map(e => ({ key: e.key, label: e.label, placement: e.placement, ...(e.summary ? { summary: e.summary } : {}), ...(e.primary ? { primary: true } : {}), ...(e.from ? { from: e.from } : {}) })),
      ...(manifest.companions ?? []).map(c => ({ key: c.key, label: c.label, placement: c.placement, why: c.why, ...(c.from ? { from: c.from } : {}) })),
    ],
    controls: (manifest.controls ?? []).map(c => ({ action: c.action, keys: keysOf(map, c.action), does: c.does })),
    scripts,
    credits: (manifest.credits ?? []).map(c => ({ title: c.title, authors: c.authors, license: c.license, url: c.url })),
    ...(draft.docsPage ? { docsPage: draft.docsPage } : {}),
    publishedAt: Date.now(),
  }
  console.log(`  ${zip}  ${(bytes.byteLength / 1024).toFixed(0)} KB, ${manifest.contents.length} assets, ${scripts.length} scripts`)
  return row
}

/** Whether `file` is one a pack of `slug` wrote: its pack or its thumbnail (not another slug's that starts the same). */
function isPackFileOf(slug: string, file: string): boolean {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${esc}-\\d+\\.\\d+\\.\\d+(?:-[\\w.]+)?-[0-9a-f]{8}\\.cleoprefab$`).test(file)
    || new RegExp(`^${esc}-[0-9a-f]{8}\\.png$`).test(file)
}

/** The rows of the index a previous pack left in `out`, or none. */
function readIndexRows(out: string): any[] {
  try { return JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8')).prefabs ?? [] } catch { return [] }
}

async function main(args: string[]) {
  const flag = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
  const local = args.includes('--local')
  const out = path.resolve(local ? PUBLIC : flag('--out') ?? DEFAULT_OUT)
  const named = args.filter(a => !a.startsWith('--') && a !== flag('--out'))
  const all = listPrefabs()
  const chosen = named.length ? all.filter(p => named.includes(p.slug)) : all
  for (const n of named) if (!all.some(p => p.slug === n)) throw new Error(`${n}: no prefabs/${n}/prefab.json`)

  // Named prefabs are packed again in place: the others' files and index rows stay as the last pack left them, but for
  // a prefab whose folder is gone.
  const partial = named.length > 0
  const slugs = chosen.map(p => p.slug)
  const ownFile = (f: string) => slugs.some(slug => isPackFileOf(slug, f))
  const gone = (r: { slug: string }) => !all.some(p => p.slug === r.slug)
  const previous = partial ? readIndexRows(out) : []
  const kept: any[] = previous.filter(r => !slugs.includes(r.slug) && !gone(r))
  const goneFile = (f: string) => previous.filter(gone).some(r => isPackFileOf(r.slug, f))
  if (!partial) fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  if (partial) for (const f of fs.readdirSync(out).filter(f => ownFile(f) || goneFile(f))) fs.rmSync(path.join(out, f))
  const rows = [...kept]
  const stamps: Record<string, string> = {}
  for (const p of chosen) {
    // Stamped before it is read, so an edit made while it packs makes it stale again rather than lost.
    const stamp = prefabStamp(p.dir)
    rows.push(await packOne(p.slug, p.dir, out))
    stamps[p.slug] = stamp
  }
  rows.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name))
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ version: 1, prefabs: rows }, null, 2) + '\n')

  if (out !== path.resolve(PUBLIC)) {
    if (!partial) fs.rmSync(PUBLIC, { recursive: true, force: true })
    fs.mkdirSync(PUBLIC, { recursive: true })
    if (partial) for (const f of fs.readdirSync(PUBLIC).filter(f => ownFile(f) || goneFile(f))) fs.rmSync(path.join(PUBLIC, f))
    for (const f of fs.readdirSync(out)) fs.copyFileSync(path.join(out, f), path.join(PUBLIC, f))
  }
  writeStamps(PUBLIC, stamps)
  const where = local ? 'the local catalogue (applications/studio/public/prefabs)' : `${path.relative(ROOT, out)} (and applications/studio/public/prefabs)`
  console.log(`prefabs: ${chosen.length} packed into ${where}${partial ? `, ${kept.length} kept as they were` : ''}`)
}

main(process.argv.slice(2)).catch(e => { console.error(e?.message ?? e); process.exitCode = 1 })
