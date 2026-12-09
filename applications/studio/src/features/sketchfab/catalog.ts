import type {
  AssetAuthor, AssetLicense, ItemLicense, SourceCategory, SourceFact, SourceFilter, SourceItem, SourceOption, SourceSort,
} from '../assetSources/types'
import { SKETCHFAB_ID, type SfArchive, type SfArchives, type SfCategory, type SfImage, type SfLicense, type SfModel, type SfSort, type SfUser } from './api'

// Sketchfab's catalogue as the asset-source browser shows it: cards, licenses, the detail pane's facts, the sorts
// and filters it offers. Pure, over what api.ts read.
//
// Each model carries its own license. A search names it only by uid and label; the model's details, and
// /v3/licenses, by slug, with its full name, URL and the requirements Sketchfab sums it up with. LICENSES is what
// Studio knows of each by itself (its SPDX id and what it allows), so a license reads right even before
// /licenses has answered, or should it fail.

export const SKETCHFAB_NAME = 'Sketchfab'

interface KnownLicense {
  /** The SPDX id, or a LicenseRef- id for Sketchfab's own licenses. */
  readonly spdx: string
  /** Its uid on Sketchfab, as a search result names it. */
  readonly uid: string
  readonly label: string
  readonly fullName: string
  readonly url: string
  readonly attributionRequired: boolean
  readonly commercialUse: boolean
  readonly noDerivatives?: boolean
  readonly shareAlike?: boolean
  readonly editorialOnly?: boolean
}

const cc = (path: string) => `https://creativecommons.org/licenses/${path}/4.0/`

/** Sketchfab's licenses by slug, as /v3/licenses listed them on 2026-12-08. */
export const LICENSES: Readonly<Record<string, KnownLicense>> = {
  'by': { spdx: 'CC-BY-4.0', uid: '322a749bcfa841b29dff1e8a1bb74b0b', label: 'CC Attribution', fullName: 'Creative Commons Attribution 4.0', url: cc('by'), attributionRequired: true, commercialUse: true },
  'by-sa': { spdx: 'CC-BY-SA-4.0', uid: 'b9ddc40b93e34cdca1fc152f39b9f375', label: 'CC Attribution-ShareAlike', fullName: 'Creative Commons Attribution-ShareAlike 4.0', url: cc('by-sa'), attributionRequired: true, commercialUse: true, shareAlike: true },
  'by-nd': { spdx: 'CC-BY-ND-4.0', uid: '72360ff1740d419791934298b8b6d270', label: 'CC Attribution-NoDerivs', fullName: 'Creative Commons Attribution-NoDerivs 4.0', url: cc('by-nd'), attributionRequired: true, commercialUse: true, noDerivatives: true },
  'by-nc': { spdx: 'CC-BY-NC-4.0', uid: 'bbfe3f7dbcdd4122b966b85b9786a989', label: 'CC Attribution-NonCommercial', fullName: 'Creative Commons Attribution-NonCommercial 4.0', url: cc('by-nc'), attributionRequired: true, commercialUse: false },
  'by-nc-sa': { spdx: 'CC-BY-NC-SA-4.0', uid: '2628dbe5140a4e9592126c8df566c0b7', label: 'CC Attribution-NonCommercial-ShareAlike', fullName: 'Creative Commons Attribution-NonCommercial-ShareAlike 4.0', url: cc('by-nc-sa'), attributionRequired: true, commercialUse: false, shareAlike: true },
  'by-nc-nd': { spdx: 'CC-BY-NC-ND-4.0', uid: '34b725081a6a4184957efaec2cb84ed3', label: 'CC Attribution-NonCommercial-NoDerivs', fullName: 'Creative Commons Attribution-NonCommercial-NoDerivs 4.0', url: cc('by-nc-nd'), attributionRequired: true, commercialUse: false, noDerivatives: true },
  'cc0': { spdx: 'CC0-1.0', uid: '7c23a1ba438d4306920229c12afcb5f9', label: 'CC0 Public Domain', fullName: 'CC0 1.0 Universal Public Domain Dedication', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false, commercialUse: true },
  'free-st': { spdx: 'LicenseRef-Sketchfab-Free-Standard', uid: '72eb2b1960364637901eacce19283624', label: 'Free Standard', fullName: 'Sketchfab Free Standard License', url: 'https://sketchfab.com/licenses', attributionRequired: false, commercialUse: true },
  'st': { spdx: 'LicenseRef-Sketchfab-Standard', uid: '783b685da9bf457d81e829fa283f3567', label: 'Standard', fullName: 'Sketchfab Standard License', url: 'https://sketchfab.com/licenses', attributionRequired: false, commercialUse: true },
  'ed': { spdx: 'LicenseRef-Sketchfab-Editorial', uid: '5b54cf13b1a4422ca439696eb152070d', label: 'Editorial', fullName: 'Sketchfab Editorial License', url: 'https://sketchfab.com/licenses', attributionRequired: false, commercialUse: false, editorialOnly: true },
}

/** The order the License filter lists them in: the most permissive first. */
const LICENSE_ORDER = ['cc0', 'by', 'by-sa', 'free-st', 'st', 'by-nd', 'by-nc', 'by-nc-sa', 'by-nc-nd', 'ed']

const uidOf = (l: SfLicense): string | undefined => l.uid ?? l.uri?.split('/').filter(Boolean).pop()

/** Which of LICENSES `license` is: by slug, then uid, then label. */
export function licenseSlug(license: SfLicense | string | null | undefined, live: readonly SfLicense[] = []): string | undefined {
  if (!license) return undefined
  const l: SfLicense = typeof license === 'string' ? { slug: license } : license
  if (l.slug && LICENSES[l.slug]) return l.slug
  const uid = uidOf(l)
  if (uid) {
    const known = Object.entries(LICENSES).find(([, k]) => k.uid === uid)?.[0]
    if (known) return known
    const fromLive = live.find(x => uidOf(x) === uid)?.slug
    if (fromLive) return fromLive
  }
  const label = l.label?.trim().toLowerCase()
  if (label) return Object.entries(LICENSES).find(([, k]) => k.label.toLowerCase() === label)?.[0] ?? live.find(x => x.label?.toLowerCase() === label)?.slug
  return undefined
}

/** A license Studio does not know: taken as asking credit and allowing nothing else, until someone reads it. */
const unknownLicense = (l: SfLicense | undefined): AssetLicense => ({
  id: 'LicenseRef-Sketchfab-Unknown',
  name: l?.label || 'Unknown license',
  url: l?.url || 'https://sketchfab.com/licenses',
  attributionRequired: true,
  commercialUse: false,
  ...(l?.requirements ? { requirements: l.requirements } : {}),
})

/** `license` in full, with what Sketchfab's own /licenses says of it (`live`) over what Studio knows. */
export function licenseOf(license: SfLicense | string | null | undefined, live: readonly SfLicense[] = []): AssetLicense {
  const slug = licenseSlug(license, live)
  const known = slug ? LICENSES[slug] : undefined
  const given = typeof license === 'object' && license ? license : undefined
  if (!known) return unknownLicense(given ?? live.find(x => x.slug === slug))
  const fromLive = live.find(x => x.slug === slug)
  const requirements = given?.requirements ?? fromLive?.requirements
  return {
    id: known.spdx,
    name: given?.label ?? fromLive?.label ?? known.label,
    // Creative Commons' own page over Sketchfab's http:// link to it.
    url: known.url,
    attributionRequired: known.attributionRequired,
    commercialUse: known.commercialUse,
    ...(known.noDerivatives ? { noDerivatives: true } : {}),
    ...(known.shareAlike ? { shareAlike: true } : {}),
    ...(known.editorialOnly ? { editorialOnly: true } : {}),
    fullName: known.fullName,
    ...(requirements ? { requirements } : {}),
  }
}

/** What a card shows of `license`. */
export function itemLicenseOf(license: SfLicense | string | null | undefined, live: readonly SfLicense[] = []): ItemLicense | undefined {
  if (!license) return undefined
  const { id, name, attributionRequired, commercialUse, noDerivatives, shareAlike, editorialOnly } = licenseOf(license, live)
  return { id, name, attributionRequired, commercialUse, noDerivatives, shareAlike, editorialOnly }
}

/** The image of `images` closest above `minWidth` (the smallest that is at least that wide), else the widest. */
export function pickThumbnail(images: readonly SfImage[] | undefined, minWidth: number): string {
  const usable = (images ?? []).filter(i => typeof i?.url === 'string' && i.width > 0).sort((a, b) => a.width - b.width)
  return (usable.find(i => i.width >= minWidth) ?? usable[usable.length - 1])?.url ?? ''
}

export function authorsOf(user: SfUser | undefined): AssetAuthor[] {
  if (!user?.username) return []
  const name = user.displayName && user.displayName !== user.username ? `${user.displayName} (${user.username})` : user.username
  return [{ name, ...(user.profileUrl ? { url: user.profileUrl } : {}) }]
}

/** A model's page on sketchfab.com. */
export function pageUrlOf(model: Pick<SfModel, 'uid' | 'viewerUrl'>): string {
  return model.viewerUrl || `https://sketchfab.com/3d-models/${encodeURIComponent(model.uid)}`
}

const time = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? undefined : t
}

/** A search result as a browser card. */
export function toItem(m: SfModel, live: readonly SfLicense[] = []): SourceItem {
  return {
    sourceId: SKETCHFAB_ID,
    id: m.uid,
    kind: 'model',
    name: m.name?.trim() || m.uid,
    thumbnailUrl: pickThumbnail(m.thumbnails?.images, 200),
    categories: (m.categories ?? []).map(c => c.slug ?? c.name ?? '').filter(Boolean),
    tags: (m.tags ?? []).map(t => t.name ?? t.slug ?? '').filter(Boolean),
    popularity: m.likeCount,
    publishedAt: time(m.publishedAt),
    license: itemLicenseOf(m.license, live),
    author: m.user?.displayName || m.user?.username,
  }
}

export function categoriesFrom(list: readonly SfCategory[]): SourceCategory[] {
  return list.map(c => ({ id: c.slug, label: c.name })).sort((a, b) => a.label.localeCompare(b.label))
}

/** The versions of `type` a search listed (one, or several with archives_flavours). */
export function archivesOf(archives: SfArchives | undefined, type: 'gltf' | 'glb'): SfArchive[] {
  const a = archives?.[type]
  return (Array.isArray(a) ? a : a ? [a] : []).filter(x => !!x && typeof x === 'object')
}

/** The glTF download's facts: what a download at its original size brings. */
export function gltfArchive(archives: SfArchives | undefined): SfArchive | undefined {
  return archivesOf(archives, 'gltf').sort((a, b) => (b.textureMaxResolution ?? 0) - (a.textureMaxResolution ?? 0))[0]
}

const count = (n: number | null | undefined) => (typeof n === 'number' && n >= 0 ? n.toLocaleString('en-US') : undefined)

export const formatBytes = (bytes: number): string =>
  bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** The detail pane's facts about a model, with what its download weighs when a search said. */
export function factsFor(model: SfModel, archive?: SfArchive): SourceFact[] {
  const facts: SourceFact[] = []
  const push = (label: string, value: string | undefined) => { if (value) facts.push({ label, value }) }
  push('Triangles', count(model.faceCount ?? archive?.faceCount))
  push('Vertices', count(model.vertexCount ?? archive?.vertexCount))
  const textures = model.textureCount ?? archive?.textureCount ?? undefined
  const largest = archive?.textureMaxResolution
  if (typeof textures === 'number') push('Textures', largest ? `${textures} (largest ${largest} px)` : String(textures))
  push('Materials', count(model.materialCount))
  if (model.animationCount) push('Animations', String(model.animationCount))
  if (model.pbrType) push('PBR', model.pbrType === 'metalness' ? 'Metal / roughness' : model.pbrType === 'specular' ? 'Specular / glossiness' : model.pbrType)
  if (archive?.size) push('Download', formatBytes(archive.size))
  const published = time(model.publishedAt)
  if (published !== undefined) push('Published', new Date(published).toISOString().slice(0, 10))
  push('Likes', count(model.likeCount))
  return facts
}

/** The orders Sketchfab can sort a search by. Its best match needs no `sort_by`. */
export const SORTS: readonly SourceOption<SourceSort>[] = [
  { id: 'popular', label: 'Most liked' },
  { id: 'viewed', label: 'Most viewed' },
  { id: 'newest', label: 'Newest' },
  { id: 'relevance', label: 'Best match' },
]

export const SORT_BY: Partial<Record<SourceSort, SfSort>> = { popular: '-likeCount', viewed: '-viewCount', newest: '-publishedAt' }

/** Face budgets the Triangles filter offers, as `max_face_count`. */
export const FACE_LIMITS = [10000, 50000, 100000, 500000] as const

/** The filters the browser shows for Sketchfab's models. */
export const FILTERS: readonly SourceFilter[] = [
  {
    id: 'license',
    anyLabel: 'Any license',
    title: 'Show one license only',
    options: LICENSE_ORDER.map(slug => ({ id: slug, label: LICENSES[slug].label })),
  },
  {
    id: 'faces',
    anyLabel: 'Any size',
    title: 'Show models of at most this many triangles',
    options: FACE_LIMITS.map(n => ({ id: String(n), label: `Under ${n >= 1000 ? `${n / 1000}k` : n} triangles` })),
  },
  {
    id: 'animated',
    anyLabel: 'Animated or not',
    title: 'Show animated models, or models without animation',
    options: [{ id: 'yes', label: 'Animated' }, { id: 'no', label: 'Not animated' }],
  },
]
