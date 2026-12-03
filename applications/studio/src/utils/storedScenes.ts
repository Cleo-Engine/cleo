import { expandSceneJson, hasCopyStubs } from './templateInstances'
import { resolveMaterialRefs, type MaterialAsset } from './materials'
import type { Template } from './templates'

const TEMPLATE_ID_VAR = '__templateId'

// Reading a stored scene: every reader of a scene's saved JSON (opening it, Studio's boot, Play's scene switch,
// Publish, Detect from Project, duplicating it) first rebuilds the placed copies the scene keeps as links
// (templateInstances.ts) from the current templates, then reads it exactly as it read whole copies before.

/** The libraries a stored scene's copies are rebuilt from. */
export interface StoredSceneLibs {
  templates: readonly Template[]
  materials: readonly MaterialAsset[]
}

/**
 * Rebuild the copies a stored scene's tree keeps as links (`data.scene`, in place) from the current templates, their
 * materials resolved from the library as a placement's are. Returns the rebuilt copies' ids: pass them to
 * `resyncScene`, which must not rebuild them again from their templates alone. A copy whose template is gone stays a
 * link (the engine parses it as an empty stand-in that keeps it).
 */
export function expandStoredScene(data: { scene?: any } | null | undefined, libs: StoredSceneLibs): Set<string> {
  if (!data?.scene || !hasCopyStubs(data.scene)) return new Set()
  const templates = new Map(libs.templates.map(t => [t.id, t]))
  const materials = libs.materials as MaterialAsset[]
  const result = expandSceneJson(data.scene, id => templates.get(id), json => resolveMaterialRefs(json, materials))
  return new Set(result.ids)
}

/**
 * A template's copies in a stored scene's tree (`data.scene`, in place) unpacked, as deleting the template unpacks the
 * open scene's: each rebuilt whole from `template` (it is about to be gone, and a link to it would then hold only what
 * the copy changes) and its link to it dropped. Copies of other templates stay as they are. Returns how many.
 */
export function unpackStoredCopies(data: { scene?: any } | null | undefined, template: Template, materials: readonly MaterialAsset[]): number {
  if (!data?.scene || !hasCopyStubs(data.scene)) return 0
  const all = materials as MaterialAsset[]
  const result = expandSceneJson(data.scene, id => id === template.id ? template : undefined, json => resolveMaterialRefs(json, all))
  const unpacked = new Set(result.ids)
  const unlink = (n: any) => {
    if (unpacked.has(n?.id) && n.variables) delete n.variables[TEMPLATE_ID_VAR]
    for (const c of n?.children ?? []) unlink(c)
  }
  if (unpacked.size) unlink(data.scene)
  return result.expanded
}

/** Whether a stored scene keeps any copy as a link (and so needs the template library before it can be read). */
export function storedSceneHasLinks(data: { scene?: any } | null | undefined): boolean {
  return !!data?.scene && hasCopyStubs(data.scene)
}
