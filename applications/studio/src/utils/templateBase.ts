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
 * The bases copies are compared with, each template's built once and handed to each copy on its own ids. A base
 * stays as long as its template is the same object and the other libraries are too: every edit replaces the record
 * it edits, so a template edited since is built again, and any other library change (a material, a script, a model,
 * which a base embeds or is resynced against) starts over.
 */
export class CopyBases {
  private readonly built = new Map<string, { template: Template; pending: Promise<any | null> }>()
  private ctx: CopyBaseContext
  private key: readonly unknown[]

  constructor(ctx: CopyBaseContext) {
    this.ctx = ctx
    this.key = librariesKey(ctx)
  }

  /** Read from `ctx` from now on; the bases built so far are dropped if any library but the templates changed. */
  update(ctx: CopyBaseContext): void {
    const key = librariesKey(ctx)
    if (key.length !== this.key.length || key.some((v, i) => v !== this.key[i])) this.built.clear()
    this.ctx = ctx
    this.key = key
  }

  /** The template a serialized copy (or stub) places, if the library has it. */
  templateOf(copy: any): Template | undefined {
    const id = isCopyStub(copy) ? copy.instance.template : copy?.variables?.[TEMPLATE_ID_VAR]?.value
    return typeof id === 'string' ? this.ctx.libs.templates.find(t => t.id === id) : undefined
  }

  /** The base of a serialized copy, on its ids; null when its template is gone or would not build. */
  baseFor = async (copy: any): Promise<any | null> => {
    const template = this.templateOf(copy)
    if (!template) return null
    let entry = this.built.get(template.id)
    if (!entry || entry.template !== template) {
      const raw = copyBaseJson(template, BASE_ROOT, json => resolveMaterialRefs(json, this.ctx.libs.materials))
      entry = { template, pending: normalizeCopy(raw, this.ctx).catch(() => null) }
      this.built.set(template.id, entry)
    }
    const base = await entry.pending
    return base ? reroot(base, copy.id) : null
  }
}

/** Every library a base depends on but the templates (each base checks its own), as the objects they are now. */
function librariesKey(ctx: CopyBaseContext): unknown[] {
  const libs = ctx.libs as unknown as Record<string, unknown>
  return [...Object.keys(libs).filter(k => k !== 'templates').sort().map(k => libs[k]), ctx.scriptAssets]
}
