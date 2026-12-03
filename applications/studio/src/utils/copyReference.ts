import { Scene, declarationsOf, readProperty, writeProperty, type Node } from 'cleo'
import { parseByType } from './nodeSubtree'
import { resolveMaterialRefs } from './materials'
import { resyncScene } from './sceneResync'
import { extractNodeState } from './projectStorage'
import { copyBaseJson, sameValue } from './templateInstances'
import { cloneJson } from './templateVariants'
import { templateInstanceRootOf, TEMPLATE_ID_VAR, type Template } from './templates'
import { pathOf, nodeAtPath } from './templateOverrides'
import { declaredRow } from './exposedProperties'
import { getScriptIdOf, type ScriptAsset } from './scripts'
import type { AssetLibs } from './assetHash'

// What a placed copy's node would be without the copy's own changes: the same node in its template placed fresh. A
// copy keeps no record of what it changed (a scene stores the copy as one diff against its template, worked out when
// it is saved), so the inspector compares instead: a value that differs from the reference's is the copy's own, and
// reverting it writes the reference's value back.
//
// One reference per template, built the way a copy is read (the template's JSON, materials resolved, parsed, the
// resync's always-on passes run over it) and kept until the template or any other library changes. They live in
// scenes of their own that nothing draws; `disposeCopyReferences` frees them (a project switch).

/** The root id a reference copy is built under. */
const REFERENCE_ROOT = 'copy-reference'

interface Reference { template: Template; key: readonly unknown[]; scene: Scene; root: Node }
const references = new Map<string, Reference>()

function librariesKey(libs: AssetLibs): unknown[] {
  const all = libs as unknown as Record<string, unknown>
  return Object.keys(all).filter(k => k !== 'templates').sort().map(k => all[k])
}

function build(template: Template, libs: AssetLibs): Reference {
  const scene = new Scene()
  scene.animationsEnabled = false
  scene.spawnRulesEnabled = false
  scene.soundsEnabled = false
  const maps = { scripts: new Map<string, string>() }
  const json = copyBaseJson(template, REFERENCE_ROOT, j => resolveMaterialRefs(j, libs.materials))
  extractNodeState(json, maps)
  parseByType(scene.root, json)
  // Only the passes that always run: nothing hash-gated is rebuilt (the hashes cannot be compared).
  resyncScene(scene, maps, libs, {}, -1)
  const root = scene.getNodeById(REFERENCE_ROOT)!
  return { template, key: librariesKey(libs), scene, root }
}

/** The reference copy of `template` against `libs`, built (or rebuilt) as needed. */
function referenceOf(template: Template, libs: AssetLibs): Reference {
  const key = librariesKey(libs)
  let ref = references.get(template.id)
  if (ref && (ref.template !== template || ref.key.length !== key.length || ref.key.some((v, i) => v !== key[i]))) {
    ref.scene.dispose()
    ref = undefined
  }
  if (!ref) {
    ref = build(template, libs)
    references.set(template.id, ref)
  }
  return ref
}

/** Free every reference copy (they are rebuilt when next needed). */
export function disposeCopyReferences(): void {
  for (const ref of references.values()) ref.scene.dispose()
  references.clear()
}

/** A node of a placed copy with its counterpart in the copy's template placed fresh. */
export interface CopyCounterpart {
  /** The copy's root. */
  root: Node
  /** The node's name path below it ('' for the root). */
  path: string
  /** The same node in the template placed fresh, or null: a node the copy added. */
  reference: Node | null
}

/**
 * `node`'s counterpart in its copy's template placed fresh, or null when `node` is in no copy or the template is not in
 * `libs`. The copy is the nearest one above (or at) `node`.
 */
export function counterpartOf(node: Node, libs: AssetLibs): CopyCounterpart | null {
  const root = templateInstanceRootOf(node)
  const templateId = root?.getVariable(TEMPLATE_ID_VAR)
  const template = typeof templateId === 'string' ? libs.templates.find(t => t.id === templateId) : undefined
  const path = root ? pathOf(root, node) : null
  if (!root || !template || path === null) return null
  const reference = nodeAtPath(referenceOf(template, libs).root, path)
  return { root, path, reference: reference && reference.nodeType === node.nodeType ? reference : null }
}

const fieldsOf = (node: Node): Record<string, unknown> => node as unknown as Record<string, unknown>

/** Whether a copy's root goes by a name of its own (not its template's). */
export function isNameChanged(root: Node, libs: AssetLibs): boolean {
  const c = counterpartOf(root, libs)
  return !!c?.reference && c.path === '' && c.reference.name !== root.name
}

/** Whether a script field of a node in a copy holds a value of the copy's own. */
export function isFieldChanged(node: Node, field: string, libs: AssetLibs): boolean {
  const ref = counterpartOf(node, libs)?.reference
  return !!ref && !sameValue(fieldsOf(node)[field], fieldsOf(ref)[field])
}

/** Whether a declared property of a node in a copy holds a value of the copy's own. */
export function isPropChanged(node: Node, key: string, libs: AssetLibs): boolean {
  const ref = counterpartOf(node, libs)?.reference
  const row = declaredRow(node, key)
  return !!ref && !!row && !sameValue(readProperty(node, row), readProperty(ref, row))
}

/** A copy's root back on its template's name. */
export function revertName(root: Node, libs: AssetLibs): void {
  const c = counterpartOf(root, libs)
  if (c?.reference && c.path === '') root.name = c.reference.name
}

/** A script field of a node in a copy back on its template's value. */
export function revertField(node: Node, field: string, libs: AssetLibs): void {
  const ref = counterpartOf(node, libs)?.reference
  if (ref) fieldsOf(node)[field] = cloneJson(fieldsOf(ref)[field])
}

/** A declared property of a node in a copy back on its template's value. */
export function revertProp(node: Node, key: string, libs: AssetLibs): void {
  const ref = counterpartOf(node, libs)?.reference
  const row = declaredRow(node, key)
  if (ref && row) writeProperty(node, row, cloneJson(readProperty(ref, row)))
}

/**
 * How many of a copy's nodes hold anything of the copy's own that the inspector shows: a name (the root's), a
 * declared property, a script attribute, or the node itself (one the copy added). Copies placed inside it count once
 * each, for their own name and placement.
 */
export function changeCount(root: Node, libs: AssetLibs): number {
  const top = counterpartOf(root, libs)
  if (!top?.reference) return 0
  const scripts = new Map((libs.scripts ?? []).map(s => [s.id, s] as [string, ScriptAsset]))
  let count = 0
  const changed = (node: Node, ref: Node, isRoot: boolean): boolean => {
    if (isRoot && node.name !== ref.name) return true
    for (const decl of declarationsOf(node)) for (const section of decl.sections) for (const row of section.props) {
      if (row.get && !row.set) continue
      if (!sameValue(readProperty(node, row), readProperty(ref, row))) return true
    }
    const asset = scripts.get(getScriptIdOf(node) ?? '')
    for (const v of asset?.variables ?? []) if (!v.hidden && !sameValue(fieldsOf(node)[v.name], fieldsOf(ref)[v.name])) return true
    return false
  }
  const visit = (node: Node, ref: Node | null, isRoot: boolean) => {
    if (!ref || ref.nodeType !== node.nodeType) { count++; return }
    if (changed(node, ref, isRoot)) count++
    // A copy placed inside this one: its insides are its own template's.
    if (!isRoot && node.getVariable(TEMPLATE_ID_VAR)) return
    const seen = new Map<string, number>()
    for (const child of node.children as Node[]) {
      if (child.isEditorOwned) continue
      const k = seen.get(child.name) ?? 0
      seen.set(child.name, k + 1)
      const same = (ref.children as Node[]).filter(c => c.name === child.name)[k] ?? null
      visit(child, same, false)
    }
  }
  visit(root, top.reference, true)
  return count
}
