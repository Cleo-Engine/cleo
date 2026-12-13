import { rewriteNodeTreeRefs, type Node, type Scene } from 'cleo'
import { parseByType } from './nodeSubtree'
import { reinstantiate } from './sceneResync'
import { instantiateTemplate, type Template } from './templates'
import { resolveMaterialRefs } from './materials'
import { CopyBases } from './templateBase'
import type { AssetLibs } from './assetHash'
import { extractNodeState } from './projectStorage'
import { fanOutScripts, type ScriptAsset } from './scripts'
import { clearDebuggingNodes, injectScripts, injectScriptVars } from '../features/publish/buildGameData'
import { alignCopyIds, captureCopy, expandCopy, stubOf, type CopyStub } from './templateInstances'

// A LIVE placed copy taken down to its link (templateInstances.ts) and built back up: what a template save does to
// every copy of the template open anywhere. The copy is captured against the template it was BUILT from, so what it
// changed is exactly what the template does not have, then rebuilt from the new template with those changes laid
// over it. A template edit reaches every copy, and nothing a copy changed is lost to it.

function subtree(node: Node, out: Node[] = []): Node[] {
  out.push(node)
  for (const child of node.children as Node[]) subtree(child, out)
  return out
}

/**
 * A live copy serialized as a scene save serializes it (buildGameData's steps for one subtree): the engine's own
 * serialize, Studio's helpers left out, each node's script source and script field values put on it.
 */
export async function serializeLiveCopy(node: Node, scripts: Map<string, string>, scriptAssets?: ScriptAsset[]): Promise<any> {
  const scriptVars = scriptAssets ? fanOutScripts(subtree(node), scriptAssets, scripts) : new Map<string, Record<string, any>>()
  const json = await node.serialize()
  clearDebuggingNodes(json)
  injectScripts(json, scripts)
  injectScriptVars(json, scriptVars)
  return json
}

/**
 * A live copy as its link: what it changes from the base `bases` gives for it (its template placed fresh). Null when
 * there is no base (the template is gone). Nodes it has under ids its base names differently (a copy built before
 * ids were derived) are compared under the base's: the link is laid over the template, whose ids those are.
 */
export async function captureLiveCopy(
  node: Node, bases: CopyBases, scripts: Map<string, string>, scriptAssets?: ScriptAsset[],
): Promise<CopyStub | null> {
  const json = await serializeLiveCopy(node, scripts, scriptAssets)
  const base = await bases.baseFor(json)
  if (!base) return null
  const remap = alignCopyIds(json, base)
  if (remap.size) {
    const renumber = (n: any) => { if (remap.has(n.id)) n.id = remap.get(n.id); for (const c of n.children ?? []) renumber(c) }
    renumber(json)
    rewriteNodeTreeRefs(json, id => remap.get(id) ?? id)
  }
  return stubOf(json, captureCopy(json, base))
}

/** Parse a copy's JSON (an expanded link) under `parent`, its script sources into `maps`. Returns its root id. */
export function parseCopy(parent: Node, json: any, maps: { scripts: Map<string, string> }): string {
  extractNodeState(json, maps)
  parseByType(parent, json)
  return json.id
}

/** A placed copy to rebuild, and the scene it is in. */
export interface CopyTarget { scene: Scene; inst: Node }

/** What rebuilding copies reads: the libraries (the new template among them), the script map and scripts. */
export interface RebuildContext {
  libs: AssetLibs
  scripts: Map<string, string>
  scriptAssets?: ScriptAsset[]
  /** Runs the synchronous rebuild (Studio brackets it so it is not the user's edit). Default: as it is. */
  bracket?: (rebuild: () => void) => void
  /** Told about a copy whose changes could not be read: it is rebuilt from the template alone. */
  onUnread?: (inst: Node, error: unknown) => void
}

/**
 * Rebuild copies of `template` after it changed, each keeping what it changes: every copy is first taken down to its
 * link against `previous` (the template as it was, which is what it was built from), and only once all are read is
 * each rebuilt from `template` with its changes laid over it, in place (reinstantiate: same id, same transform and
 * place). Without `previous`, each is rebuilt from `template` alone. Returns the rebuilt roots.
 */
export async function rebuildCopies(targets: CopyTarget[], template: Template, previous: Template | undefined, ctx: RebuildContext): Promise<Node[]> {
  const links = new Map<Node, CopyStub>()
  if (previous) {
    const bases = new CopyBases({ libs: { ...ctx.libs, templates: [previous] }, scriptAssets: ctx.scriptAssets })
    for (const { inst } of targets) {
      try {
        const link = await captureLiveCopy(inst, bases, ctx.scripts, ctx.scriptAssets)
        if (link) links.set(inst, link)
      } catch (e) {
        ctx.onUnread?.(inst, e)
      }
    }
  }
  const maps = { scripts: ctx.scripts }
  const materials = ctx.libs.materials
  const rebuilt: Node[] = []
  const run = () => {
    for (const { scene, inst } of targets) {
      if (!inst.scene) continue // gone while the links were read
      const link = links.get(inst)
      const node = reinstantiate(scene, inst, maps, (parent, rootId) => link
        ? parseCopy(parent, expandCopy({ ...link, id: rootId }, template, json => resolveMaterialRefs(json, materials)), maps)
        : instantiateTemplate(template, parent, maps, materials, { rootId }),
        undefined, undefined, !!link)
      if (node) rebuilt.push(node)
    }
  }
  if (ctx.bracket) ctx.bracket(run)
  else run()
  return rebuilt
}
