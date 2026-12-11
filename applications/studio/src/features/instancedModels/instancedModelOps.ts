// Studio's operations on Instanced Models (engine core/scene/nodes/instancedModelNode.ts): making one for a model,
// pointing it at another, keeping its flattened prototype in step with the model it came from, merging placed copies
// of a model into one, and breaking instances back out into placed copies. Undo is the caller's (each is one step).
import { InstancedModelNode, Node, isEditorOwnedName, type InstancedModelPrototype } from 'cleo'
import { mat4 } from 'gl-matrix'
import { buildInstancedPrototype, instancedSourceHash, instancingRefusal, isWrappedCopy } from './instancedPrototype'
import { STRIDE, assetRootMatrix, copyLocalFromRecord, recordFromCopy } from './instancePlacement'
import { LEGACY_MODEL_ID_VAR, MODEL_ID_VAR, instantiateModelAsset, modelInstanceShape, type ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'
import type { AnimationAsset } from '../../utils/animationAssets'
import { TEMPLATE_ID_VAR } from '../../utils/templates'
import { SCRIPT_ID_VAR } from '../../utils/scripts'
import { isLockedInCopy } from '../../utils/copyEditing'
import { hashAsset } from '../../utils/assetHash'

/** The libraries these operations read. */
export interface InstancingLibs {
  models: readonly ModelAsset[]
  materials: readonly MaterialAsset[]
  animations?: readonly AnimationAsset[]
}

/** Whether `node` is an Instanced Model. */
export const isInstancedModel = (node: Node | null | undefined): node is InstancedModelNode =>
  !!node && node.nodeType === 'instancedModel'

/**
 * A new Instanced Model of `asset`, with no instances, not yet in a scene. Throws (with a reason a person can read)
 * when the model cannot be instanced.
 */
export function newInstancedModel(asset: ModelAsset, libs: InstancingLibs): InstancedModelNode {
  const node = new InstancedModelNode(asset.name)
  setInstancedModelAsset(node, asset, libs)
  // The model's own cull distance, as a placed copy of it would have; the node's to change from there.
  node.cullDistance = asset.cullDistance ?? 0
  return node
}

/** Point `node` at `asset`: its prototype is flattened from it. The instances stay where they are. Throws as above. */
export function setInstancedModelAsset(node: InstancedModelNode, asset: ModelAsset, libs: InstancingLibs): void {
  const refusal = instancingRefusal(asset)
  if (refusal) throw new Error(refusal)
  const prototype = buildInstancedPrototype(asset, [...libs.models], [...libs.materials])
  node.modelId = asset.id
  node.setPrototype(prototype)
}

/**
 * Re-flatten the prototype of every Instanced Model under `root` whose model (or a LOD level's model, or a material
 * either links) has changed since it was flattened, `onlyModelId` restricting it to one model. Returns how many
 * changed. A model that is gone, or no longer instanceable, leaves the node drawing what it had.
 */
export function refreshInstancedPrototypes(root: Node, libs: InstancingLibs, onlyModelId?: string,
                                           hashOf: (a: any) => string = memoHash()): number {
  let changed = 0
  const visit = (node: Node) => {
    if (isInstancedModel(node)) {
      const proto = refreshedPrototype(node.modelId, node.prototype, libs, onlyModelId, hashOf)
      if (proto) { node.setPrototype(proto); changed++ }
    }
    for (const child of node.children) visit(child)
  }
  visit(root)
  return changed
}

/** {@link refreshInstancedPrototypes} over serialized nodes (a template's tree, a scene blob), in place. */
export function refreshInstancedPrototypesJson(json: any, libs: InstancingLibs, hashOf: (a: any) => string = memoHash()): number {
  let changed = 0
  const visit = (n: any) => {
    if (!n || typeof n !== 'object') return
    if (n.type === 'instancedModel' && n.instancedModel) {
      const proto = refreshedPrototype(n.instancedModel.modelId, n.instancedModel.prototype, libs, undefined, hashOf)
      if (proto) { n.instancedModel = { ...n.instancedModel, prototype: proto }; changed++ }
    }
    for (const child of n.children ?? []) visit(child)
  }
  visit(json)
  return changed
}

/** A fresh prototype for `modelId` when `current` is stale (or missing), else null. */
function refreshedPrototype(modelId: string | undefined, current: InstancedModelPrototype | null | undefined, libs: InstancingLibs,
                            onlyModelId: string | undefined, hashOf: (a: any) => string): InstancedModelPrototype | null {
  if (!modelId || (onlyModelId && modelId !== onlyModelId)) return null
  const asset = libs.models.find(m => m.id === modelId)
  if (!asset || instancingRefusal(asset)) return null
  const hash = instancedSourceHash(asset, [...libs.models], [...libs.materials], hashOf)
  if (current?.sourceHash === hash) return null
  try {
    return buildInstancedPrototype(asset, [...libs.models], [...libs.materials], hashOf)
  } catch {
    return null
  }
}

/** hashAsset memoised by object, for one pass over many nodes of the same models. */
function memoHash(): (a: any) => string {
  const cache = new Map<any, string>()
  return a => { let h = cache.get(a); if (h === undefined) { h = hashAsset(a); cache.set(a, h) } return h }
}

// --- Merging placed copies ---------------------------------------------------------------------------------------

/** A merge of placed copies into one Instanced Model: what it takes, or why it cannot. */
export type MergePlan =
  | { kind: 'merge'; asset: ModelAsset; copies: Node[]; parent: Node }
  | { kind: 'refused'; reason: string }

/** How far a copy's transform may be from rotation-and-uniform-scale and still become an instance. */
const SIMILARITY_TOLERANCE = 1e-3

/** The model id a placed copy's root carries, or undefined for any other node. */
function copyModelId(node: Node): string | undefined {
  return node.getVariable(MODEL_ID_VAR) ?? node.getVariable(LEGACY_MODEL_ID_VAR)
}

/** How many nodes a serialized tree holds. */
function countJson(json: any): number {
  if (!json || typeof json !== 'object') return 0
  let n = 1
  for (const c of json.children ?? []) n += countJson(c)
  return n
}

/** How many of the user's nodes a live subtree holds (Studio's helpers left out). */
function countLive(node: Node): number {
  let n = 1
  for (const c of node.children) if (!c.isEditorOwned && !isEditorOwnedName(c.name)) n += countLive(c)
  return n
}

/** Whether a script is on any node of the subtree. */
function hasScript(node: Node): boolean {
  if (node.getVariable(SCRIPT_ID_VAR)) return true
  return node.children.some(hasScript)
}

/**
 * What merging `nodes` would do: null when they are not all placed copies of models (the menu row is not offered),
 * else the merge or why it cannot be made. They must be copies of ONE static model, each just the model (no
 * children, scripts or template of their own, which an instance cannot carry), under one parent, standing at an
 * even scale, and not locked inside a placed template.
 */
export function mergePlan(nodes: readonly Node[], models: readonly ModelAsset[]): MergePlan | null {
  if (!nodes.length || !nodes.every(n => !!copyModelId(n))) return null
  const ids = new Set(nodes.map(copyModelId))
  if (ids.size > 1) return { kind: 'refused', reason: 'They are copies of different models: an Instanced Model draws one.' }
  const asset = models.find(m => m.id === [...ids][0])
  const refusal = instancingRefusal(asset)
  if (refusal || !asset) return { kind: 'refused', reason: refusal ?? 'That model is gone from the library.' }
  const parent = nodes[0].parent
  if (!parent || nodes.some(n => n.parent !== parent))
    return { kind: 'refused', reason: 'They must have the same parent.' }
  if (nodes.some(n => isLockedInCopy(n)))
    return { kind: 'refused', reason: 'Inside a placed template: turn on Editable Children, or change it in the template.' }
  const shape = countJson(modelInstanceShape(asset, [...models]))
  for (const n of nodes) {
    if (n.getVariable(TEMPLATE_ID_VAR)) return { kind: 'refused', reason: `"${n.name}" is a template copy.` }
    if (hasScript(n)) return { kind: 'refused', reason: `"${n.name}" has a script: an instance cannot run one.` }
    if (countLive(n) > shape) return { kind: 'refused', reason: `"${n.name}" has children of its own: an instance cannot carry them.` }
  }
  // Each copy must stand at an even scale: an instance is turned and scaled evenly.
  const wrapped = isWrappedCopy(asset, [...models])
  const rootMatrix = assetRootMatrix(asset.nodeJson)
  for (const n of nodes) {
    n.updateTransforms(n.parent?.worldTransform)
    const rootNode = wrapped ? n.children[0] : n
    if (!rootNode) return { kind: 'refused', reason: `"${n.name}" is missing its model.` }
    const res = recordFromCopy(mat4.create(), rootNode.worldTransform, rootMatrix, [0, 0, 0])
    if (!res || res.error > SIMILARITY_TOLERANCE)
      return { kind: 'refused', reason: `"${n.name}" is stretched (scaled unevenly): an instance is scaled evenly.` }
  }
  return { kind: 'merge', asset, copies: [...nodes], parent }
}

/**
 * Make the Instanced Model a merge plan describes: a new node under the copies' parent, at the middle of them, with one
 * instance where each copy stands. The copies are left for the caller to remove (inside the same undo step).
 */
export function mergedInstancedModel(plan: Extract<MergePlan, { kind: 'merge' }>, libs: InstancingLibs): InstancedModelNode {
  const node = newInstancedModel(plan.asset, libs)
  // At the copies' middle, in the parent's space, square to it.
  const mid = [0, 0, 0]
  for (const c of plan.copies) { mid[0] += c.position[0]; mid[1] += c.position[1]; mid[2] += c.position[2] }
  node.setPosition([mid[0] / plan.copies.length, mid[1] / plan.copies.length, mid[2] / plan.copies.length])
  plan.parent.addChild(node)
  node.updateTransforms(plan.parent.worldTransform)
  const wrapped = isWrappedCopy(plan.asset, [...libs.models])
  const rootMatrix = assetRootMatrix(plan.asset.nodeJson)
  const pivot = node.prototype?.pivot ?? [0, 0, 0]
  const records: number[] = []
  for (const c of plan.copies) {
    c.updateTransforms(plan.parent.worldTransform)
    const rootNode = wrapped ? c.children[0] : c
    const res = rootNode ? recordFromCopy(node.worldTransform, rootNode.worldTransform, rootMatrix, pivot) : null
    if (res) records.push(...res.record)
  }
  node.setRecords(records)
  return node
}

// --- Breaking instances out --------------------------------------------------------------------------------------

/**
 * Placed copies of the model standing where instances `indices` of `node` stand, under the node's parent (each one
 * a model copy like any other, with its own transform, children and scripts to come). Returns them in order; the
 * caller takes the instances out of the node (inside the same undo step). Throws when the model is gone.
 */
export function brokenOutCopies(node: InstancedModelNode, indices: readonly number[], libs: InstancingLibs): Node[] {
  const asset = libs.models.find(m => m.id === node.modelId)
  if (!asset) throw new Error('The model this Instanced Model draws is gone from the library.')
  const parent = node.parent
  if (!parent) throw new Error('The Instanced Model is not in a scene.')
  const records = node.getRecords()
  const wrapped = isWrappedCopy(asset, [...libs.models])
  const rootMatrix = wrapped ? null : assetRootMatrix(asset.nodeJson)
  const pivot = node.prototype?.pivot ?? [0, 0, 0]
  const local = node.localTransform
  const out: Node[] = []
  for (const i of indices) {
    if (!(i >= 0 && i * STRIDE < records.length)) continue
    const id = instantiateModelAsset(asset, parent, [...libs.materials], [...libs.models], [...(libs.animations ?? [])])
    const copy = parent.children.find(c => c.id === id)
    if (!copy) continue
    const t = copyLocalFromRecord(local, records, i, pivot, rootMatrix)
    copy.setPosition([t.position[0], t.position[1], t.position[2]])
    copy.setQuaternion(t.quaternion)
    copy.setScale([t.scale[0], t.scale[1], t.scale[2]])
    out.push(copy)
  }
  return out
}
