import type { BundleLibraries } from '../../utils/bundle'
import { compareVersions } from './manifest'
import { PACK_KINDS, recordsOf } from './libraries'

// What prefabs a project holds, read from the stamps their assets carry (PrefabStamp): which version, and where
// each of their assets is. A drop of a prefab the project already has at that version places it again without a
// download; the browser marks its card, and says when an update is out.

export interface InstalledPrefab {
  readonly id: string
  readonly name: string
  /** The newest version any of its assets was installed at. */
  readonly version: string
  /** `<kind>:<key>` -> the asset's id in the project. */
  readonly assets: ReadonlyMap<string, string>
}

export function installedPrefabs(libs: Partial<BundleLibraries>): Map<string, InstalledPrefab> {
  const out = new Map<string, { id: string; name: string; version: string; assets: Map<string, string> }>()
  for (const kind of PACK_KINDS) for (const rec of recordsOf(libs, kind)) {
    const s = rec.prefab
    if (!s) continue
    let p = out.get(s.id)
    if (!p) out.set(s.id, p = { id: s.id, name: s.name, version: s.version, assets: new Map() })
    if (compareVersions(s.version, p.version) > 0) { p.version = s.version; p.name = s.name }
    p.assets.set(`${kind}:${s.key}`, rec.id)
  }
  return out
}

/** The project's template made from the prefab's template `key`, when it has it. */
export function installedTemplate(installed: ReadonlyMap<string, InstalledPrefab>, prefabId: string, key: string): string | undefined {
  return installed.get(prefabId)?.assets.get(`template:${key}`)
}
