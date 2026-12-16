import type { ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'
import type { TextureAsset } from '../../utils/textureAssets'
import { licenseLimits, licenseRestrictionSummary } from './licenseText'
import { provenanceKey, type SourceLibraries } from './provenance'
import type { AssetProvenance } from './types'

// Who made the downloaded assets a project uses, and under which license: the credits. Most of Sketchfab's models
// are Creative Commons Attribution, whose license asks that whoever meets the work can see who made it; Sketchfab's
// own terms ask that the attribution of what a user builds and shares reaches everyone who uses it. For an application,
// that is its players. So a publish writes CREDITS.txt beside the application (MenuBar's runPublish), listing every
// downloaded asset the application ships, Project ▸ Credits lists them in Studio, and the Publish window warns about
// the licenses that limit what the application may be (not for sale, no changed versions).
//
// One credit per downloaded asset (its provenance key), however many models, materials and textures the download
// made. It "ships" when any of them is in the application: what the built application data names
// (collectPublishedAssetIds, for the file) or, before a build, what the scenes that ship reach through the asset graph
// (shippedIdsFromGraph, for the window and Project ▸ Credits).

/** The ids of the models, materials and textures an application ships. */
export interface ShippedIds {
  readonly models: ReadonlySet<string>
  readonly materials: ReadonlySet<string>
  readonly textures: ReadonlySet<string>
}

export interface SourceCredit {
  /** The download's provenanceKey. */
  readonly key: string
  readonly provenance: AssetProvenance
  /** Whether the application ships any asset made from it (true when what ships was not asked). */
  readonly ships: boolean
}

type Provenanced = { readonly id: string; readonly provenance?: AssetProvenance }

const withProvenance = <T extends Provenanced>(list: readonly T[]) => list.filter(a => !!a.provenance)

/**
 * The downloaded assets a built application's data (buildMultiSceneGameData's output) names: every string in its
 * scenes, templates and asset table that is the id of a library model or material with a provenance (a JSON list in a
 * string, `__materialIds`, read too), and the textures whose bytes it carries.
 */
export function collectPublishedAssetIds(data: any, libs: SourceLibraries): ShippedIds {
  const modelIds = new Set(withProvenance(libs.models).map(m => m.id))
  const materialIds = new Set(withProvenance(libs.materials).map(m => m.id))
  const models = new Set<string>()
  const materials = new Set<string>()
  const see = (s: string) => {
    if (modelIds.has(s)) models.add(s)
    if (materialIds.has(s)) materials.add(s)
  }
  const visited = new Set<object>()
  const walk = (v: unknown, depth: number): void => {
    if (depth > 400) return
    if (typeof v === 'string') {
      see(v)
      if (v.length > 2 && v.length < 100000 && v.startsWith('[') && v.endsWith(']')) {
        try { const list = JSON.parse(v); if (Array.isArray(list)) for (const x of list) if (typeof x === 'string') see(x) } catch { /* not a list */ }
      }
      return
    }
    if (!v || typeof v !== 'object' || visited.has(v)) return
    // Bulk bytes (terrain, tile grids, geometry) hold no ids.
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return
    visited.add(v)
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return }
    for (const x of Object.values(v)) walk(x, depth + 1)
  }
  for (const entry of Object.values(data?.scenes ?? {})) walk((entry as any)?.scene, 0)
  for (const t of data?.templates ?? []) walk(t, 0)
  walk(data?.assets, 0)
  const textures = new Set<string>()
  for (const t of data?.textureBytes ?? []) if (typeof t?.id === 'string') textures.add(t.id)
  return { models, materials, textures }
}

/**
 * Before a build: the models, materials and textures the asset graph says `roots` (asset keys: the scenes that
 * ship and every template) reach. `dependencies` is the graph's (assetGraph.dependencies).
 */
export function shippedIdsFromGraph(roots: readonly string[], dependencies: (key: string) => readonly string[]): ShippedIds {
  const models = new Set<string>()
  const materials = new Set<string>()
  const textures = new Set<string>()
  const take = (key: string) => {
    const at = key.indexOf(':')
    const kind = key.slice(0, at)
    const id = key.slice(at + 1)
    if (kind === 'model') models.add(id)
    else if (kind === 'material') materials.add(id)
    else if (kind === 'texture') textures.add(id)
  }
  for (const root of roots) {
    take(root)
    for (const key of dependencies(root)) take(key)
  }
  return { models, materials, textures }
}

/**
 * The project's credits: one per downloaded asset, from the provenance its models, materials and textures keep,
 * marked by whether the application ships it when `ships` is given. Sorted by source, then name.
 */
export function sourceCredits(libs: SourceLibraries, ships?: ShippedIds): SourceCredit[] {
  const byKey = new Map<string, { provenance: AssetProvenance; ships: boolean }>()
  const add = (asset: Provenanced, shipped: boolean) => {
    const p = asset.provenance
    if (!p) return
    const key = provenanceKey(p)
    const had = byKey.get(key)
    if (had) had.ships ||= shipped
    else byKey.set(key, { provenance: p, ships: shipped })
  }
  for (const m of libs.models as readonly ModelAsset[]) add(m, !ships || ships.models.has(m.id))
  for (const m of libs.materials as readonly MaterialAsset[]) add(m, !ships || ships.materials.has(m.id))
  for (const t of libs.textures as readonly TextureAsset[]) add(t, !ships || ships.textures.has(t.id))
  return [...byKey.entries()]
    .map(([key, v]) => ({ key, provenance: v.provenance, ships: v.ships }))
    .sort((a, b) => a.provenance.sourceName.localeCompare(b.provenance.sourceName) || a.provenance.name.localeCompare(b.provenance.name))
}

/** Who made it, as a credit names them: 'Mehdi Shahsavan (ahmagh2e)', each with their page when the source gave one. */
export function authorsLine(p: AssetProvenance): string {
  return p.authors.map(a => (a.url ? `${a.name} <${a.url}>` : a.name)).join(', ') || 'an unnamed author'
}

/**
 * One asset's entry in CREDITS.txt, in the order Creative Commons recommends (title, author, source, license),
 * and what was changed in it:
 *
 *   "Wooden Chair" by Mehdi Shahsavan (ahmagh2e) <https://sketchfab.com/ahmagh2e>
 *     https://sketchfab.com/3d-models/wooden-chair-…
 *     Creative Commons Attribution 4.0 (CC-BY-4.0): https://creativecommons.org/licenses/by/4.0/
 *     Textures reduced to at most 2K by Cleo Studio.
 */
export function creditEntry(p: AssetProvenance): string {
  const license = p.license
  const lines = [
    `"${p.name}" by ${authorsLine(p)}`,
    `  ${p.pageUrl}`,
    `  ${license.fullName ?? license.name}${license.id && license.id !== license.name ? ` (${license.id})` : ''}: ${license.url}`,
  ]
  if (p.changes) lines.push(`  ${p.changes.replace(/\.?$/, '.')}`)
  return lines.join('\n')
}

/**
 * CREDITS.txt for `game`: the credits that ship, grouped by source under the line each source asks for. Empty
 * when nothing downloaded ships (and then no file is written).
 */
export function creditsText(credits: readonly SourceCredit[], game: { name: string }): string {
  const shipped = credits.filter(c => c.ships)
  if (!shipped.length) return ''
  const groups = new Map<string, SourceCredit[]>()
  for (const c of shipped) {
    const list = groups.get(c.provenance.sourceName) ?? []
    list.push(c)
    groups.set(c.provenance.sourceName, list)
  }
  const out = [
    `Credits: ${game.name}`,
    '',
    'Assets made by others that this application uses, who made them, and the licenses they are used under.',
  ]
  for (const [sourceName, list] of groups) {
    const heading = list.find(c => c.provenance.sourceCredit)?.provenance.sourceCredit ?? `From ${sourceName}`
    out.push('', heading, '-'.repeat(Math.min(80, heading.length)), '')
    out.push(list.map(c => creditEntry(c.provenance)).join('\n\n'))
  }
  return `${out.join('\n')}\n`
}

const names = (list: readonly SourceCredit[]) => {
  const shown = list.slice(0, 3).map(c => `"${c.provenance.name}"`)
  return list.length > 3 ? `${shown.join(', ')} and ${list.length - 3} more` : shown.join(list.length === 2 ? ' and ' : ', ')
}

/** The Publish window's lines about the downloaded assets an application ships (PublishCheck's shape: publishChecks.ts). */
export function licenseChecks(credits: readonly SourceCredit[]): { severity: 'warning' | 'info'; message: string }[] {
  const shipped = credits.filter(c => c.ships)
  if (!shipped.length) return []
  const out: { severity: 'warning' | 'info'; message: string }[] = []
  const l = (c: SourceCredit) => c.provenance.license
  const editorial = shipped.filter(c => l(c).editorialOnly)
  const nonCommercial = shipped.filter(c => !l(c).editorialOnly && !l(c).commercialUse)
  const noDerivatives = shipped.filter(c => l(c).noDerivatives)
  const shareAlike = shipped.filter(c => l(c).shareAlike)
  if (editorial.length)
    out.push({ severity: 'warning', message: `${names(editorial)} ${editorial.length === 1 ? 'has' : 'have'} an editorial license: only for news and events of public interest, not for an application.` })
  if (nonCommercial.length)
    out.push({ severity: 'warning', message: `${names(nonCommercial)} ${nonCommercial.length === 1 ? 'is' : 'are'} not for commercial use: the application may not be sold or earn money while it ships ${nonCommercial.length === 1 ? 'it' : 'them'}.` })
  if (noDerivatives.length)
    out.push({ severity: 'warning', message: `${names(noDerivatives)} may not be shared changed (NoDerivatives): ship ${noDerivatives.length === 1 ? 'it' : 'them'} as downloaded, at the original texture size.` })
  if (shareAlike.length)
    out.push({ severity: 'info', message: `${names(shareAlike)} ${shareAlike.length === 1 ? 'is' : 'are'} ShareAlike: a changed version must be shared under the same license.` })
  const credited = shipped.filter(c => l(c).attributionRequired).length
  out.push({
    severity: 'info',
    message: `CREDITS.txt, beside the application, names the ${shipped.length} downloaded asset${shipped.length === 1 ? '' : 's'} it ships${credited ? ` (${credited} of them must be credited)` : ''}. Keep it with the application.`,
  })
  return out
}

/** A credit's license limits as one line, for a tooltip (Project ▸ Credits). */
export const creditLimits = (c: SourceCredit): string => licenseRestrictionSummary(c.provenance.license) || licenseLimits(c.provenance.license).join(' ')
