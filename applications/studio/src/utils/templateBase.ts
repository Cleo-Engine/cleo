import { Scene, rewriteNodeTreeRefs } from 'cleo'
import { parseByType } from './nodeSubtree'
import { assignCopyIds } from './copyIds'
import { resolveMaterialRefs } from './materials'
import { resyncScene, type ResyncMaps } from './sceneResync'
import { extractNodeState } from './projectStorage'
import { buildGameData } from '../features/publish/buildGameData'
import { cloneJson } from './templateVariants'
import { copyBaseJson, isCopyStub } from './templateInstances'
import type { AssetLibs } from './assetHash'
import type { ScriptAsset } from './scripts'
import type { Template } from './templates'

// The live half of storing copies as stubs (templateInstances.ts is the pure half): what a copy looks like when a
// scene SAVES it, built for a template placed fresh.
//
// A copy in a saved scene is what the engine serializes, after Studio's resync has run its always-on passes over it
// (the rig data a model asset owns, the re-embedded animation machines, the script fields a script declares, the
// particle systems, sequences, music and dialogue linked by id). A template's stored JSON is older than all of that:
// it lacks what parsing fills in, keeps what the passes refresh. So a copy is compared with its template run through
// the same parse, passes and serialize — its BASE — and only what the copy really changed is left over.

const TEMPLATE_ID_VAR = '__templateId'
/** The root id a base is built under; each copy's base is re-derived from it onto the copy's own. */
const BASE_ROOT = 'copy-base'

/** What building bases reads: the libraries a resync takes, and the scripts (for their field values). */
export interface CopyBaseContext {
  libs: AssetLibs
  scriptAssets?: ScriptAsset[]
}

/**
 * A serialized copy (`json`, a subtree with its root id) as a scene save would store it: parsed into a scene of its
 * own, resynced with only the passes that always run (no asset reads as changed), and serialized as a save does.
 * Returns the copy's subtree, or null if it did not come back.
 */
export async function normalizeCopy(json: any, ctx: CopyBaseContext): Promise<any | null> {
  const scene = new Scene()
  scene.animationsEnabled = false
  scene.spawnRulesEnabled = false
  scene.soundsEnabled = false
  try {
    const maps: ResyncMaps = { scripts: new Map() }
    const copy = cloneJson(json)
    extractNodeState(copy, maps)
    parseByType(scene.root, copy)
    // Hashes that cannot be compared: nothing hash-gated is rebuilt, everything that always runs does.
    resyncScene(scene, maps, ctx.libs, {}, -1)
    const data = await buildGameData({ scene, scripts: maps.scripts, scriptAssets: ctx.scriptAssets, useCache: true })
    return (data.scene?.children ?? []).find((c: any) => c?.id === json.id) ?? null
  } finally {
    scene.dispose()
  }
}

/** `base` (built under {@link BASE_ROOT}) re-derived onto the copy `rootId`: the same content, on that copy's ids. */
function reroot(base: any, rootId: string): any {
  const json = cloneJson(base)
  const ids = new Map<string, string>()
  assignCopyIds(json, rootId, ids)
  rewriteNodeTreeRefs(json, id => ids.get(id) ?? id)
  const strip = (n: any) => { delete n.__sourceId; for (const c of n?.children ?? []) strip(c) }
  strip(json)
  return json
}

/**
 * The bases of one save: each template's built once (they are kept for the life of this object only, so a library
 * edit between two saves is never compared against), then handed to each copy on its own ids.
 */
export class CopyBases {
  private readonly built = new Map<string, Promise<any | null>>()

  constructor(private readonly ctx: CopyBaseContext) {}

  /** The template a serialized copy (or stub) places, if the library has it. */
  templateOf(copy: any): Template | undefined {
    const id = isCopyStub(copy) ? copy.instance.template : copy?.variables?.[TEMPLATE_ID_VAR]?.value
    return typeof id === 'string' ? this.ctx.libs.templates.find(t => t.id === id) : undefined
  }

  /** The base of a serialized copy, on its ids; null when its template is gone or would not build. */
  baseFor = async (copy: any): Promise<any | null> => {
    const template = this.templateOf(copy)
    if (!template) return null
    let pending = this.built.get(template.id)
    if (!pending) {
      const raw = copyBaseJson(template, BASE_ROOT, json => resolveMaterialRefs(json, this.ctx.libs.materials))
      pending = normalizeCopy(raw, this.ctx).catch(() => null)
      this.built.set(template.id, pending)
    }
    const base = await pending
    return base ? reroot(base, copy.id) : null
  }
}
