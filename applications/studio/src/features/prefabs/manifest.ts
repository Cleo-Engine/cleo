import type { InputAction } from 'cleo'
import type { AssetAuthor, AssetLicense } from '../assetSources/types'
import type { AssetKind } from '../../utils/vfs'

// A prefab is ready-made gameplay: a template, or a set of them, packed with everything they need (their scripts
// and every module those import, the models, clips, materials and sounds they draw on, the input actions they
// read) so that dropping it into a project gives a working player, enemy or system at once. It travels as one
// `.cleoprefab` file: a bundle (utils/bundle.ts, format 2, kind 'assetpack') holding only the prefab's own assets
// at the paths they install at, plus this manifest (`prefab.json`), its docs page (`README.md`) and a picture
// (`thumbnail.png`).
//
// The manifest is written by the packer (pack.ts) from an author's draft and read by the installer
// (installPlan.ts) and by every prefab source's browser. Pure data and DOM-free: the repo's build tool reads it
// too. Its shape is the same for Cleo's own prefabs and for the ones people make and share, which is why
// nothing in it says who may be trusted (`official` is the source's to say, never the file's).

/** The file extension of a packed prefab. */
export const PREFAB_EXT = '.cleoprefab'
/** The entries a pack adds beside the bundle's own. */
export const PREFAB_FILES = { manifest: 'prefab.json', readme: 'README.md', thumbnail: 'thumbnail.png' } as const
/** The folder every prefab installs under, one child folder each. */
export const PREFABS_ROOT = '/Prefabs'
export const PREFAB_FORMAT = 1

export type PrefabCategory = 'player' | 'camera' | 'tool' | 'gameplay' | 'ui' | 'ai' | 'fx' | 'kit'

export const PREFAB_CATEGORIES: readonly { id: PrefabCategory; label: string }[] = [
  { id: 'player', label: 'Players' },
  // How a view is moved (orbit, fly, map, walk) and what is done in it (inspect, measure, viewpoints, hotspots).
  // An older Studio lists neither: its catalogue skips a category it does not know.
  { id: 'camera', label: 'Cameras' },
  { id: 'tool', label: 'Tools' },
  // Logic: the id stays 'gameplay', since published prefab manifests carry it.
  { id: 'gameplay', label: 'Logic' },
  { id: 'ai', label: 'AI' },
  { id: 'ui', label: 'UI' },
  { id: 'fx', label: 'Effects' },
  { id: 'kit', label: 'Kits' },
]

/**
 * How a dropped entry enters the application:
 * - `spawn`: a player. A Start Point naming the template is placed where it is dropped (or the scene's Player
 *   Spawn is re-pointed at it), so the player is made there when the scene starts.
 * - `copy`: a copy of the template, placed where it is dropped, as a template dragged from the Assets explorer.
 * - `autoload`: the template joins the application's autoloads (made once when the application starts, kept across
 *   scenes).
 */
export type PrefabPlacement = 'spawn' | 'copy' | 'autoload'
export const PREFAB_PLACEMENTS: readonly PrefabPlacement[] = ['spawn', 'copy', 'autoload']

/** A template the prefab offers to drop into a scene. */
export interface PrefabEntry {
  /** The template's `contents` key (its key in the kit it is from, with `from`). */
  readonly key: string
  /** The prefab this template is in, when it is a kit's (one of `requires`) rather than this prefab's own. */
  readonly from?: string
  /** What the browser calls it ('First Person Player'). */
  readonly label: string
  readonly summary?: string
  readonly placement: PrefabPlacement
  /** The one a drop of the whole prefab places. Exactly one entry is primary (the first, when none says so). */
  readonly primary?: boolean
}

/**
 * A template that goes with an entry but that a drop of the prefab does not place: a game manager, a target to
 * shoot. Its docs page says when to drag it in; the browser offers it to drag on its own.
 */
export interface PrefabCompanion {
  readonly key: string
  /** The prefab this template is in, when it is a kit's (one of `requires`) rather than this prefab's own. */
  readonly from?: string
  readonly label: string
  readonly placement: PrefabPlacement
  /** Why it is there, one sentence ('Respawns the player when it dies; drag it into the scene once.'). */
  readonly why: string
}

/** Another prefab this one is built on (a kit): installed first, never packed into this one. */
export interface PrefabRequirement {
  readonly id: string
  /** A version range: `1.2.0` (exactly), `^1.2.0`, `~1.2.0`, `>=1.2.0` or `*`. */
  readonly range: string
  /** Its name, for a browser that has not read its manifest. */
  readonly name?: string
}

/** The input actions a prefab's scripts and controllers read, with the bindings they ship with, by action map. */
export interface PrefabInputMap {
  readonly map: string
  readonly actions: readonly InputAction[]
}

/** The art a prefab carries that was made by someone else: shown with the prefab, written into an application's credits. */
export interface PrefabCredit {
  readonly id: string
  /** What it is ('Universal Animation Library'). */
  readonly title: string
  readonly authors: readonly AssetAuthor[]
  readonly license: AssetLicense
  readonly url: string
  /** The `contents` keys it covers (an image and the texture made of it share one). */
  readonly assets: readonly string[]
}

/** One asset of the pack. */
export interface PrefabContent {
  /** Its id in the project the prefab was made in: stable across versions, which is what updates match on. */
  readonly key: string
  readonly kind: AssetKind
  /** Where it installs, folder-relative to the prefab's folder ('/Scripts/Interactor.script'). */
  readonly path: string
  /** Its content hash (installPlan.ts contentHash), so an update can tell an untouched copy from an edited one. */
  readonly hash: string
}

/**
 * Clips the prefab adds to a skeleton one of its kits installed: a prefab built on Third Person that plays more clips
 * on its mannequin. The installer links them to that skeleton (rig `animationIds`), as the author's project had them.
 */
export interface PrefabRigLink {
  /** The kit the skeleton is from (one of `requires`). */
  readonly prefab: string
  /** The skeleton's key in that kit. */
  readonly rig: string
  /** The prefab's own animations (their `contents` keys) the skeleton plays. */
  readonly animations: readonly string[]
  /**
   * The postures the skeleton adds to clips from the prefab's own source skeletons (`RigAsset.retargetPostures`), by
   * the source skeleton's `contents` key: a pose of the prefab's (`pose`, its key) and the pose in it.
   */
  readonly postures?: Readonly<Record<string, RigLinkPosture>>
}

/** One posture of a {@link PrefabRigLink}. */
export interface RigLinkPosture {
  readonly pose: string
  readonly poseId: string
  readonly weight?: number
}

export interface PrefabControl {
  /** The action ('Jump'). */
  readonly action: string
  /** What it does in this prefab ('Jump'). */
  readonly does: string
}

export interface PrefabManifest {
  readonly format: typeof PREFAB_FORMAT
  /** Lower-case words joined by dots or dashes: `cleo.first-person`. A shared prefab of one's own: `u.<uuid>`. */
  readonly id: string
  /** Semver: `1.0.0`. */
  readonly version: string
  readonly name: string
  readonly summary: string
  readonly category: PrefabCategory
  readonly tags: readonly string[]
  readonly author: { readonly name: string; readonly url?: string }
  /** The license of the prefab's own templates and scripts. Its art may carry others (`credits`). */
  readonly license: AssetLicense
  /** The folder it installs to, under /Prefabs: 'First Person'. */
  readonly folder: string
  /** The oldest Studio that can install it. */
  readonly cleo: { readonly minStudio: string }
  readonly entries: readonly PrefabEntry[]
  readonly companions?: readonly PrefabCompanion[]
  readonly requires?: readonly PrefabRequirement[]
  readonly input?: readonly PrefabInputMap[]
  /** The project features (src/modules/catalog.ts ids) its nodes need: a disabled one is turned back on. */
  readonly features?: readonly string[]
  /** The controls its docs list, for the browser's details. */
  readonly controls?: readonly PrefabControl[]
  readonly credits?: readonly PrefabCredit[]
  readonly rigLinks?: readonly PrefabRigLink[]
  readonly contents: readonly PrefabContent[]
}

/**
 * What every asset a prefab installed carries (`prefab` on its record), beside any provenance of its own (a model the
 * prefab's author downloaded from Poly Haven keeps saying so): which prefab put it there, which of its assets it is,
 * where the prefab files it (the path a kit's dependents import it by), and two hashes, so an update can tell an
 * untouched copy (replaced) from an edited one (kept).
 */
export interface PrefabStamp {
  /** The prefab's id and name, and the version installed. */
  readonly id: string
  readonly name: string
  readonly version: string
  /** The asset's key in the prefab (PrefabContent.key). */
  readonly key: string
  /** Its canonical path: /Prefabs/<folder> + PrefabContent.path. */
  readonly path: string
  /** The prefab's hash of it (PrefabContent.hash). */
  readonly hash: string
  /** Its content hash as installed: a record that no longer has it was edited. */
  readonly installed: string
  /** The source it came from (AssetSource.id), when one served it. */
  readonly sourceId?: string
}

// ---------------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/

export function isVersion(v: unknown): v is string {
  return typeof v === 'string' && SEMVER.test(v)
}

function parts(v: string): [number, number, number] {
  const m = SEMVER.exec(v)
  return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]
}

/** Negative when `a` is older than `b`, positive when newer, 0 when the same release (pre-release tags ignored). */
export function compareVersions(a: string, b: string): number {
  const x = parts(a), y = parts(b)
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

export function isRange(range: unknown): range is string {
  if (typeof range !== 'string') return false
  const r = range.trim()
  return r === '*' || isVersion(r.replace(/^(\^|~|>=)/, ''))
}

/** Whether `version` falls in `range` (see PrefabRequirement.range). */
export function satisfiesRange(version: string, range: string): boolean {
  const r = range.trim()
  if (r === '*') return isVersion(version)
  if (!isVersion(version)) return false
  const op = /^(\^|~|>=)/.exec(r)?.[1] ?? ''
  const base = r.slice(op.length)
  if (!isVersion(base)) return false
  const v = parts(version), b = parts(base)
  if (compareVersions(version, base) < 0) return false
  if (op === '>=') return true
  if (op === '') return compareVersions(version, base) === 0
  if (op === '~') return v[0] === b[0] && v[1] === b[1]
  // ^: the left-most non-zero part is fixed (npm's rule).
  if (b[0] > 0) return v[0] === b[0]
  if (b[1] > 0) return v[0] === 0 && v[1] === b[1]
  return v[0] === 0 && v[1] === 0 && v[2] === b[2]
}

// ---------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/
/** A folder name that is safe as one path segment on every file system. */
const FOLDER = /^[^/\\:*?"<>|]+$/

export function isPrefabId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 80 && ID.test(id)
}

/** The entry a drop of the whole prefab places: the one marked primary, else the first. */
export function primaryEntry(m: Pick<PrefabManifest, 'entries'>): PrefabEntry | undefined {
  return m.entries.find(e => e.primary) ?? m.entries[0]
}

/** The entry or companion with `key`. */
export function placeableOf(m: Pick<PrefabManifest, 'entries' | 'companions'>, key: string): PrefabEntry | PrefabCompanion | undefined {
  return m.entries.find(e => e.key === key) ?? m.companions?.find(c => c.key === key)
}

const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const isLicense = (v: any): v is AssetLicense =>
  !!v && str(v.id) && str(v.name) && typeof v.url === 'string'
  && typeof v.attributionRequired === 'boolean' && typeof v.commercialUse === 'boolean'

/**
 * Check a manifest read from a file. Returns the problems, each a sentence a person can act on; none means it is
 * a manifest this Studio can install. Unknown fields are allowed (a newer packer's), unknown formats are not.
 */
export function validatePrefabManifest(raw: unknown): string[] {
  const m = raw as Partial<PrefabManifest> | null
  const errors: string[] = []
  if (!m || typeof m !== 'object') return ['The prefab has no manifest.']
  if (m.format !== PREFAB_FORMAT) return [`The prefab was packed for a newer Studio (format ${String(m.format)}).`]
  if (!isPrefabId(m.id)) errors.push(`The prefab's id "${String(m.id)}" is not lower-case words joined by dots or dashes.`)
  if (!isVersion(m.version)) errors.push(`The prefab's version "${String(m.version)}" is not a version like 1.0.0.`)
  if (!str(m.name)) errors.push('The prefab has no name.')
  if (typeof m.summary !== 'string') errors.push('The prefab has no summary.')
  if (!PREFAB_CATEGORIES.some(c => c.id === m.category)) errors.push(`The prefab's category "${String(m.category)}" is not one Studio knows.`)
  if (!Array.isArray(m.tags) || !m.tags.every(t => typeof t === 'string')) errors.push('The prefab\'s tags are not a list of words.')
  if (!m.author || !str(m.author.name)) errors.push('The prefab names no author.')
  if (!isLicense(m.license)) errors.push('The prefab states no license.')
  if (!str(m.folder) || !FOLDER.test(m.folder) || m.folder.startsWith('.')) errors.push(`The prefab's folder "${String(m.folder)}" cannot be a folder name.`)
  if (!m.cleo || !isVersion(m.cleo.minStudio)) errors.push('The prefab does not say which Studio it needs.')

  const contents = Array.isArray(m.contents) ? m.contents : []
  if (!Array.isArray(m.contents)) errors.push('The prefab lists no contents.')
  const keys = new Map<string, PrefabContent>()
  for (const c of contents) {
    if (!c || !str(c.key) || !str(c.kind) || !str(c.path) || typeof c.hash !== 'string') { errors.push('A content row is incomplete.'); continue }
    if (!c.path.startsWith('/') || c.path.split('/').some((seg: string) => seg === '..' || seg === '.')) errors.push(`"${c.path}" is not a path inside the prefab's folder.`)
    if (keys.has(`${c.kind}:${c.key}`)) errors.push(`The ${c.kind} "${c.key}" is listed twice.`)
    keys.set(`${c.kind}:${c.key}`, c)
  }

  const entries = Array.isArray(m.entries) ? m.entries : []
  if (!entries.length) errors.push('The prefab offers nothing to place.')
  for (const e of entries) checkPlaceable(e, 'entry')
  if (entries.filter(e => e?.primary).length > 1) errors.push('More than one entry is marked primary.')
  if (m.companions !== undefined && !Array.isArray(m.companions)) errors.push('The prefab\'s companions are not a list.')
  for (const c of m.companions ?? []) {
    checkPlaceable(c, 'companion')
    if (!str((c as PrefabCompanion).why)) errors.push(`The companion "${String(c?.label)}" does not say why it is there.`)
  }

  for (const r of m.requires ?? []) {
    if (!isPrefabId(r?.id)) errors.push(`A requirement names no prefab ("${String(r?.id)}").`)
    else if (r.id === m.id) errors.push('The prefab requires itself.')
    if (!isRange(r?.range)) errors.push(`The requirement on "${String(r?.id)}" has no version range.`)
  }
  for (const map of m.input ?? []) {
    if (!str(map?.map) || !Array.isArray(map.actions)) { errors.push('An input map of the prefab is incomplete.'); continue }
    for (const a of map.actions) if (!str(a?.name) || !str(a?.kind) || !Array.isArray(a?.bindings)) errors.push(`The input action "${String(a?.name)}" is incomplete.`)
  }
  for (const c of m.credits ?? []) {
    if (!str(c?.id) || !str(c?.title) || !isLicense(c?.license) || !Array.isArray(c?.assets)) errors.push(`The credit "${String(c?.title ?? c?.id)}" is incomplete.`)
  }
  for (const l of m.rigLinks ?? []) {
    if (!str(l?.rig) || !Array.isArray(l?.animations)) { errors.push('A skeleton link of the prefab is incomplete.'); continue }
    if (!(m.requires ?? []).some(r => r.id === l.prefab)) errors.push(`A skeleton link is to "${String(l.prefab)}", which the prefab does not build on.`)
    for (const a of l.animations) if (!keys.has(`animation:${a}`)) errors.push(`A skeleton link names the animation "${String(a)}", which the prefab does not carry.`)
    for (const [source, p] of Object.entries(l.postures ?? {})) {
      if (!keys.has(`rig:${source}`)) errors.push(`A skeleton link gives a posture for the skeleton "${source}", which the prefab does not carry.`)
      if (!str(p?.poseId) || !keys.has(`pose:${String(p?.pose)}`)) errors.push(`A skeleton link's posture names the pose "${String(p?.pose)}", which the prefab does not carry.`)
    }
  }
  return errors

  function checkPlaceable(e: any, what: string): void {
    if (!e || !str(e.key) || !str(e.label)) { errors.push(`An ${what} is incomplete.`); return }
    if (e.from !== undefined) {
      if (!(m!.requires ?? []).some(r => r.id === e.from)) errors.push(`The ${what} "${e.label}" is from "${String(e.from)}", which the prefab does not build on.`)
    } else if (!keys.has(`template:${e.key}`)) errors.push(`The ${what} "${e.label}" names no template the prefab carries.`)
    if (!PREFAB_PLACEMENTS.includes(e.placement)) errors.push(`The ${what} "${e.label}" has no placement.`)
  }
}
