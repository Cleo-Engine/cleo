import { assetSources } from '../assetSources/registry'
import { findSourceAssets, type SourceLibraries } from '../assetSources/provenance'
import { licenseRestrictionSummary, licenseRestricts } from '../assetSources/licenseText'
import { sourceToken } from '../assetSources/sourceAccounts'
import { isSignInRequired, type AssetLicense, type AssetSource, type ItemLicense, type SourceAssetKind, type SourceItem, type SourceItemDetails } from '../assetSources/types'
import { canReachWithoutCors } from '../addons/addonFetch'
import { addonById } from '../addons/registry'
import { setSceneSky } from '../viewportPlacement'
import { CancelledError, editScene, inSceneTab, ready, throwIfAborted, type BridgeHost, type CommandResult, type GetHost } from './bridgeHost'
import { filedNote } from './placement'
import { committedVfs } from '../assets/VfsContext'
import type { ProgressReporter } from './bridgeClient'
import { placeForAgent, prefabImportLines, prefabSearchLines, projectPrefabs } from './prefabs'

// The asset-source addons, for the agent: asset_search finds models, materials, HDRI skies and prefabs in every source
// whose addon the project has on (the registry holds only those: AddonHost registers a source when its addon starts),
// and asset_import's `source` brings one in through the browser's own ingest (assetSources/useSourceIngest.ts), with no
// window: the model review is answered by the call, a sign-in is never asked for (the user signs in from the source's
// tab), and the progress card still shows. A download lands where the browser's do, under the source's own root
// (`/Sketchfab/Models/<Name>`): what is not the application's own stays out of its folders until someone moves it in.
// While it downloads, the call reports progress, so the agent's server keeps waiting for as long as it moves.
// Everything goes through the AssetSource contract, so a source addon added later is the agent's too with nothing
// written here.
//
// Licences: the agent keeps to ones an application may be sold with and changed in (no non-commercial, no-derivatives
// or editorial licence: licenseRestricts) unless the call says `restricted`, which it does only when the user asked.

/** The largest download the agent may start without picking a smaller variant. */
export const AGENT_DOWNLOAD_CAP = 200 * 1024 * 1024

const SEARCH_TIMEOUT_MS = 20_000
const MAX_THUMBNAILS = 6
const THUMBNAIL_SIZE = 256

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const mb = (n: number) => `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB`

/** A source the project has on, by id or name, loosely: "polyhaven", "poly-haven" and "Poly Haven" are one. */
export function resolveSource(from: string): AssetSource {
  const on = assetSources()
  const want = fold(String(from))
  const found = on.find(s => s.id === from) ?? on.find(s => fold(s.id) === want || fold(s.name) === want)
  if (found) return found
  // A word of its name ("prefabs" for Cleo Prefabs), when that names only one.
  const partial = want.length >= 3 ? on.filter(s => fold(s.id).includes(want) || fold(s.name).includes(want)) : []
  if (partial.length === 1) return partial[0]
  throw new Error(`No asset source "${from}" is on in this project${on.length ? `: it has ${on.map(s => `${s.id} (${s.name})`).join(', ')}` : ''}. `
    + 'Source addons are turned on by the user in Project ▸ Addons.')
}

/** Whether `source` cannot be reached from here: an addon that needs the desktop app, in a browser. */
export function unreachable(source: AssetSource): boolean {
  return !!addonById(source.id)?.network?.desktopOnly && !canReachWithoutCors()
}

const licenceText = (l: ItemLicense | AssetLicense | undefined) => (l ? (l.id === 'CC0-1.0' ? 'CC0' : l.name || l.id) : '')

function librariesOf(h: BridgeHost): SourceLibraries {
  return { models: h.engine.models ?? [], materials: h.engine.materials ?? [], textures: h.engine.textures ?? [] }
}

/** What the project holds of `item` already, as the line's tail, or ''. */
function inProject(libs: SourceLibraries, item: SourceItem): string {
  if (item.kind === 'prefab') return ''
  const found = findSourceAssets(libs, { sourceId: item.sourceId, kind: item.kind, assetId: item.id })
  if (!found) return ''
  const name = found.kind === 'model' ? found.models[0]?.name : found.kind === 'material' ? found.material.name : found.name
  return ` · in project as "${name}"`
}

/** One search, cut off after SEARCH_TIMEOUT_MS or when the agent cancels. */
async function searchOne(source: AssetSource, kind: SourceAssetKind, text: string, offset: number, limit: number, signal?: AbortSignal) {
  const ctl = new AbortController()
  const stop = () => ctl.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, SEARCH_TIMEOUT_MS)
  try {
    return await source.search({ kind: kind as never, text, offset, limit }, ctl.signal)
  } catch (e) {
    if (ctl.signal.aborted && !signal?.aborted) throw new Error(`no answer within ${SEARCH_TIMEOUT_MS / 1000} s`)
    throw e
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

/** A thumbnail as a small JPEG for the agent to look at, or null when it cannot be fetched (CORS, gone). */
async function thumbnail(url: string, signal?: AbortSignal): Promise<{ data: string; mimeType: string } | null> {
  try {
    const res = await fetch(url, { signal })
    if (!res.ok) return null
    const bitmap = await createImageBitmap(await res.blob())
    const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const url64 = canvas.toDataURL('image/jpeg', 0.8)
    return { data: url64.slice(url64.indexOf(',') + 1), mimeType: 'image/jpeg' }
  } catch {
    return null
  }
}

async function describeSources(sources: readonly AssetSource[]): Promise<string> {
  if (!sources.length) return 'No asset-source addon is on in this project. The user turns them on in Project ▸ Addons; until then, import files (asset_import path/url).'
  const lines = await Promise.all(sources.map(async s => {
    const notes: string[] = []
    if (s.account) notes.push(await sourceToken(s.id) ? 'signed in' : 'downloads need the user to sign in from its tab in Studio (searching works without)')
    if (unreachable(s)) notes.push('desktop app only: not reachable from this Studio')
    return `  ${s.id} (${s.name}): ${s.kinds.join(', ')}${notes.length ? ` · ${notes.join(' · ')}` : ''}`
  }))
  return `Asset sources on in this project:\n${lines.join('\n')}\n`
    + 'Search with query and kind (every source that has the kind, or from: one); asset_import source {from, id, kind} brings one in. '
    + 'Other source addons are turned on by the user in Project ▸ Addons.'
}

/**
 * asset_search: the asset sources the project has on, or what they hold for a query. Several sources (and kinds) are
 * searched at once; one that fails or does not answer is reported on its line and never sinks the others.
 */
export async function assetSearch(p: any, getHost: GetHost, signal?: AbortSignal): Promise<CommandResult> {
  const h = ready(getHost)
  const query = typeof p.query === 'string' ? p.query.trim() : ''
  const kind = p.kind as SourceAssetKind | undefined
  const on = assetSources()
  if (!query && !kind && !p.from) return { text: await describeSources(on) }

  const sources = p.from ? [resolveSource(p.from)] : on.filter(s => !kind || s.kinds.includes(kind as never))
  if (!sources.length) {
    return { text: on.length
      ? `No asset source on in this project has ${kind}s: ${on.map(s => `${s.name} (${s.kinds.join(', ')})`).join(', ')}.`
      : await describeSources(on) }
  }
  const pairs = sources.flatMap(s => (kind ? [kind] : (s.kinds as readonly SourceAssetKind[])).filter(k => s.kinds.includes(k as never)).map(k => ({ source: s, kind: k })))
  if (!pairs.length) throw new Error(`${sources[0].name} has ${sources[0].kinds.join(', ')}, not ${kind}.`)
  const limit = pairs.length === 1 ? 12 : kind ? 8 : 5
  const offset = Math.max(0, Math.floor(Number(p.offset) || 0))
  const restricted = !!p.restricted
  const libs = librariesOf(h)

  const results = await Promise.allSettled(pairs.map(({ source, kind: k }) => unreachable(source)
    ? Promise.reject(new Error('needs the desktop app: not reachable from this Studio'))
    : searchOne(source, k, query, offset, limit, signal)))
  throwIfAborted(signal)
  // A prefab is chosen by what it places and how it plays, which only its details say (a catalogue source has them in
  // memory; another's are read now, under the same time limit).
  const prefabDetails = await detailsOfPrefabs(pairs.map(p => p.source), results, signal)
  const installedPrefabs = prefabDetails.size ? projectPrefabs() : new Map()

  const blocks: string[] = []
  const shown: SourceItem[] = []
  results.forEach((r, i) => {
    const { source, kind: k } = pairs[i]
    const head = `${source.name} ${k}s`
    if (r.status === 'rejected') { blocks.push(`${head}: failed, ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`); return }
    const page = r.value
    const allowed = page.items.filter(item => restricted || !item.license || !licenseRestricts(item.license))
    const hidden = page.items.length - allowed.length
    const total = page.total !== undefined ? `${page.total} in all` : page.more ? 'more follow' : ''
    const tail = [total, hidden ? `${hidden} hidden for a non-commercial, no-derivatives or editorial licence (restricted: true shows them, only when the user asked)` : '']
      .filter(Boolean).join('; ')
    if (!allowed.length) { blocks.push(`${head}: nothing${hidden ? ' free to use' : ''}${tail ? ` (${tail})` : ''}.`); return }
    const lines = allowed.map(item => {
      shown.push(item)
      const tags = item.tags.length ? ` [${item.tags.slice(0, 5).join(', ')}]` : ''
      const licence = licenceText(item.license)
      const flag = item.license && licenseRestricts(item.license) ? ` (${licenseRestrictionSummary(item.license)})` : ''
      const head = `  ${item.id}: ${item.name}${tags}${licence ? ` · ${licence}${flag}` : ''}${inProject(libs, item)}`
      const details = item.kind === 'prefab' ? prefabDetails.get(`${item.sourceId}:${item.id}`) : undefined
      return details ? [head, ...prefabSearchLines(details, installedPrefabs).map(l => `      ${l}`)].join('\n') : head
    })
    blocks.push(`${head}${tail ? ` (${tail})` : ''}, from:"${source.id}":\n${lines.join('\n')}`)
  })

  const result: CommandResult = {
    text: `${query ? `"${query}"` : 'Everything'}${offset ? `, from result ${offset}` : ''}:\n${blocks.join('\n')}\n`
      + 'asset_import source {from, id, kind} brings one in (reuses what is already in the project); offset pages on.',
  }
  if (p.thumbnails && shown.length) {
    const picked = shown.filter(i => i.thumbnailUrl).slice(0, MAX_THUMBNAILS)
    const images = await Promise.all(picked.map(i => thumbnail(i.thumbnailUrl, signal)))
    const got = picked.map((item, n) => ({ item, image: images[n] })).filter((x): x is { item: SourceItem; image: { data: string; mimeType: string } } => !!x.image)
    result.text += `\nPreviews, in order: ${got.map(x => x.item.id).join(', ') || 'none could be fetched'}.`
    if (picked.length > got.length && got.length) result.text += ` (${picked.length - got.length} could not be fetched.)`
    if (got.length) result.images = got.map(x => x.image)
  }
  return result
}

/** The details of every prefab the searches found, by `<sourceId>:<id>`; one that cannot be read is left out. */
async function detailsOfPrefabs(sources: readonly AssetSource[], results: readonly PromiseSettledResult<{ items: readonly SourceItem[] }>[], signal?: AbortSignal) {
  const wanted: { source: AssetSource; item: SourceItem }[] = []
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    for (const item of r.value.items) if (item.kind === 'prefab') wanted.push({ source: sources[i], item })
  })
  const out = new Map<string, SourceItemDetails>()
  if (!wanted.length) return out
  const ctl = new AbortController()
  const stop = () => ctl.abort()
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, SEARCH_TIMEOUT_MS)
  try {
    const got = await Promise.allSettled(wanted.map(w => w.source.details('prefab' as never, w.item.id, ctl.signal)))
    got.forEach((g, i) => { if (g.status === 'fulfilled' && g.value.prefab) out.set(`${wanted[i].item.sourceId}:${wanted[i].item.id}`, g.value) })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
  return out
}

// --- import ------------------------------------------------------------------------------------------------------

/** The variant the agent downloads: the one asked for, else the project's last pick, else the source's default. */
function variantFor(source: AssetSource, kind: SourceAssetKind, details: SourceItemDetails, asked?: string) {
  const ids = details.variants.map(v => v.id)
  if (asked !== undefined) {
    if (!ids.includes(asked)) throw new Error(`"${asked}" is no download of "${details.name}": ${variantList(details)}.`)
    return details.variants.find(v => v.id === asked)!
  }
  const remembered = source.preferredVariant?.(kind as never)
  const id = remembered && ids.includes(remembered) ? remembered : details.defaultVariant
  return details.variants.find(v => v.id === id) ?? details.variants[0]
}

const variantList = (details: SourceItemDetails) =>
  details.variants.map(v => `${v.id}${v.bytes ? ` (${mb(v.bytes)})` : ''}`).join(', ')

/** The review answer a model download is imported with: the call's, else (normalize left out) the source's default. */
function modelDecision(p: any) {
  const normalize = p.normalize === false ? { normalize: false }
    : typeof p.normalize === 'number' ? { normalize: true, targetSize: p.normalize } : {}
  return { ...normalize, separate: !!p.separate, merge: !!p.merge }
}

/** What the agent is told while a download moves: the stage, and how far, in MB, when the source says. */
export function progressText(stage: string, loaded?: number, total?: number): string {
  if (loaded === undefined) return stage
  return total ? `${stage}: ${mb(loaded)} of ${mb(total)}` : `${stage}: ${mb(loaded)}`
}

/** The folder of an explorer path (`/Sketchfab/Models/Crate/Crate.model` → `/Sketchfab/Models/Crate`). */
const folderOfPath = (path: string) => path.slice(0, Math.max(1, path.lastIndexOf('/')))

/** "filed under /X" for the reply, from where the explorer indexed `id`, or its note that it has not yet. */
async function filedUnder(kind: string, id: string): Promise<string> {
  // No explorer index at all (a Studio still starting): nothing to wait for.
  if (!committedVfs()) return 'filed (the explorer indexes it in a moment)'
  const note = await filedNote(kind, id)
  const m = /^filed as (.+)$/.exec(note)
  return m ? `filed under ${folderOfPath(m[1])}` : note
}

/** asset_import's `source`: download one asset of a source the project has on, and import it as its browser does. */
export async function importFromSource(h: BridgeHost, getHost: GetHost, p: any, signal?: AbortSignal, progress?: ProgressReporter): Promise<CommandResult> {
  const s = p.source
  const source = resolveSource(s.from)
  const kind = (s.kind ?? (source.kinds.length === 1 ? source.kinds[0] : 'model')) as SourceAssetKind
  if (!source.kinds.includes(kind as never)) throw new Error(`${source.name} has ${source.kinds.join(', ')}, not ${kind}.`)
  if (!s.id) throw new Error(`Name the asset: source {from:"${source.id}", id}. asset_search finds ids.`)
  if (unreachable(source)) throw new Error(`${source.name} needs the desktop app: it cannot be reached from this Studio.`)
  if (s.sky && kind !== 'hdri') throw new Error('sky is for an hdri: it makes the download the scene\'s sky.')
  if ((s.place !== undefined || s.entry !== undefined) && kind !== 'prefab') throw new Error('place and entry are for a prefab.')
  if (!h.ingest) throw new Error('Studio cannot download from asset sources here.')
  // Model imports run one at a time: behind a review window the user has open, this one would wait unseen (one the
  // project holds already is reused, with no import).
  if (kind === 'model' && h.engine.pendingModelImport && !findSourceAssets(librariesOf(h), { sourceId: source.id, kind, assetId: s.id }))
    throw new Error('A model import is waiting for its review in Studio: the user finishes or cancels it first.')
  if (source.account && !(await sourceToken(source.id)))
    throw new Error(signInText(source))

  const details = await source.details(kind as never, s.id, signal)
  throwIfAborted(signal)
  if (details.license && licenseRestricts(details.license) && !s.restricted) {
    throw new Error(`"${details.name}" is under ${licenceText(details.license)}: ${licenseRestrictionSummary(details.license)}. `
      + 'Pick a free-to-use one (asset_search lists them), or pass restricted: true only when the user asked for such assets.')
  }
  const variant = variantFor(source, kind, details, s.variant)
  if (variant.bytes !== undefined && variant.bytes > AGENT_DOWNLOAD_CAP) {
    throw new Error(`The ${variant.id} download of "${details.name}" is ${mb(variant.bytes)}, over the agent's ${mb(AGENT_DOWNLOAD_CAP)}: `
      + `pick a smaller variant (${variantList(details)}).`)
  }
  // No folder: a download lands under its source's root, as the browser's do (the call's `folder` is for files).
  const onProgress = progress
    ? (u: { stage: string; loaded?: number; total?: number }) => progress({ message: progressText(u.stage, u.loaded, u.total), progress: u.loaded, total: u.total })
    : undefined

  let res: Awaited<ReturnType<NonNullable<BridgeHost['ingest']>>>
  try {
    res = await h.ingest(
      { sourceId: source.id, kind, itemId: s.id, variant: variant.id, name: details.name, ...(s.entry ? { entry: String(s.entry) } : {}) },
      { decision: kind === 'model' ? modelDecision(p) : undefined, signal, prompt: false, throwErrors: true, ...(onProgress ? { onProgress } : {}) },
    )
  } catch (e) {
    if (signal?.aborted) throw new CancelledError('The download')
    if (isSignInRequired(e)) throw new Error(signInText(source))
    if ((e as Error)?.name === 'AbortError') throw new Error(`The user cancelled the download of "${details.name}" in Studio.`)
    throw new Error(`The download of "${details.name}" from ${source.name} failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (!res) throw new Error('The download was cancelled in Studio, or made nothing (logs_read says why).')

  const by = details.authors.map(a => a.name).join(', ') || source.name
  const licence = `Licence: ${licenceText(details.license) || 'see its page'} by ${by}${details.pageUrl ? ` (${details.pageUrl})` : ''}; credited in the published application's CREDITS.txt.`
  const verb = res.reused ? 'Already in the project' : 'Imported'
  if (res.kind === 'prefab') {
    const templateName = (id: string) => getHost().engine.templates.find(t => t.id === id)?.name
    const lines = prefabImportLines(details, res.prefabId, templateName)
    if (s.place) lines.unshift(...await placeForAgent(getHost, res, { place: s.place, at: s.at }))
    else if (res.place) lines.unshift(`not placed: source.place: true puts "${res.place.label}" in the scene (${res.place.placement === 'spawn' ? 'a Start Point making it' : res.place.placement === 'autoload' ? 'as an autoload' : 'a copy'})`)
    return { text: `${verb} from ${source.name} (${res.reused ? 'the version the project has' : variant.id}): prefab "${res.name}" under /Prefabs.\n  ${lines.join('\n  ')}\n${licence}` }
  }
  const lines: string[] = []
  if (res.kind === 'model') {
    for (const m of res.models) lines.push(`model "${m.name}" (id ${m.id}): scene_edit {op:"create", model:"${m.name}"} places it`)
    if (res.materials.length) lines.push(`${res.materials.length} material${res.materials.length === 1 ? '' : 's'}: ${res.materials.slice(0, 8).map(m => `"${m.name}"`).join(', ')}`)
    if (res.models[0]) lines.push(await filedUnder('model', res.models[0].id))
  } else if (res.kind === 'material') {
    lines.push(`material "${res.material.name}" (id ${res.material.id}): scene_edit {op:"update", node, material:"${res.material.name}"} applies it`)
    lines.push(await filedUnder('material', res.material.id))
  } else {
    lines.push(`sky "${res.name}" (six face textures: ${res.faceTextureIds.join(', ')})`)
    if (res.faceTextureIds[0]) lines.push(await filedUnder('texture', res.faceTextureIds[0]))
    if (s.sky) lines.push(await makeSky(getHost, res.name, res.faces))
    else lines.push('source.sky: true makes it the scene\'s sky')
  }
  if (p.folder) lines.push(`left in ${source.name}'s own folder, as downloads are (folder is for imported files): asset_files {action:"move"} moves it into an application folder when the application needs it there`)
  return { text: `${verb} from ${source.name} (${variant.id}):\n  ${lines.join('\n  ')}\n${licence}` }
}

const signInText = (source: AssetSource) =>
  `${source.name} downloads need the user's own sign-in, which only they can give: ask them to sign in from ${source.name}'s tab in Studio, then try again. Searching works without it.`

/** Make six faces the open scene's sky, as a drop of an HDRI on the viewport does: one undo step. */
async function makeSky(getHost: GetHost, name: string, faces: Parameters<typeof setSceneSky>[2]): Promise<string> {
  const h = getHost()
  if (!inSceneTab(h)) return 'not made the sky: a sky is set on a scene, and the active tab is not one (workspace switchTab scene, then import again: it is reused)'
  const scene = editScene(h)
  const node = await h.history.transaction(`Sky: ${name}`, async () => setSceneSky({ editorScene: scene, eventEmitter: h.engine.eventEmitter }, name, faces))
  return `made the scene's sky (Skybox node "${node.name}", lighting reflections too; one undo step)`
}
