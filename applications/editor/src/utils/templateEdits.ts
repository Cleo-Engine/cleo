import { mat4, quat, vec3 } from 'gl-matrix'
import { Node, Scene, decomposeTRS, eulerFromQuatDeg } from 'cleo'
import {
  TEMPLATE_ID_VAR, buildTemplateFromNode, instantiateTemplate, isWithinTemplateInstance,
  type EngineMaps, type Template,
} from './templates'
import { regenerateIds } from './nodeSubtree'
import { saveVariant } from './templateVariants'
import { setNameOverride } from './templateOverrides'
import { uiPlacementRefusal, uniqueChildName, type OpHistory } from './sceneNodeOps'
import type { CopiedNode } from './nodeClipboard'
import type { ScriptAsset } from './scripts'

// Changing a template's definition from outside its tab: a scene node dropped onto a placed copy joins the
// template (every copy gets it), and a node ejected in the template's tab leaves it for the open scene. Free of
// React so they run headless; the editor's history, dialogs and tabs are the caller's (useSceneNodeActions).

/** Where a node stands relative to another: what it would be as that one's child. */
export interface RelativePose {
  position: vec3
  rotation: quat
  scale: vec3
}

function topOf(node: Node): Node {
  let n = node
  while (n.parent) n = n.parent
  return n
}

/** `node`'s pose in `frame`'s space (its world pose when `frame` is null), from up-to-date world matrices. */
export function relativePose(node: Node, frame: Node | null): RelativePose {
  topOf(node).updateTransforms()
  if (frame && topOf(frame) !== topOf(node)) topOf(frame).updateTransforms()
  const m = mat4.clone(node.worldTransform)
  if (frame) {
    const inv = mat4.invert(mat4.create(), frame.worldTransform)
    if (inv) mat4.multiply(m, inv, m)
  }
  const out: RelativePose = { position: vec3.create(), rotation: quat.create(), scale: vec3.create() }
  decomposeTRS(m, out.position, out.rotation, out.scale)
  return out
}

/** The template a placed-copy variable names (a variable record or, in old files, a bare string). */
function copyIdOf(json: any): string | null {
  const v = json?.variables?.[TEMPLATE_ID_VAR]
  const id = typeof v === 'string' ? v : v?.value
  return typeof id === 'string' && id ? id : null
}

/** The templates placed as copies anywhere in a serialized tree, its root included. */
function copiesIn(json: any, out = new Set<string>()): Set<string> {
  const id = copyIdOf(json)
  if (id) out.add(id)
  for (const c of json?.children ?? []) copiesIn(c, out)
  return out
}

/** The templates placed as copies anywhere under a live node, the node included. */
function liveCopiesIn(node: Node, out = new Set<string>()): Set<string> {
  const id = node.getVariable(TEMPLATE_ID_VAR)
  if (typeof id === 'string' && id) out.add(id)
  for (const c of node.children) liveCopiesIn(c, out)
  return out
}

/**
 * Whether a copy of template `id` placed inside template `targetId` would put `targetId` inside itself: `id` is
 * the target, or is based on it (a variant takes its base's content), or holds a copy of one that is.
 */
export function wouldNest(templates: readonly Template[], id: string, targetId: string): boolean {
  const byId = new Map(templates.map(t => [t.id, t]))
  const seen = new Set<string>()
  const reaches = (x: string): boolean => {
    if (x === targetId) return true
    if (seen.has(x)) return false
    seen.add(x)
    const t = byId.get(x)
    if (!t) return false
    if (t.variant && reaches(t.variant.baseTemplateId)) return true
    for (const y of copiesIn(t.nodeJson)) if (reaches(y)) return true
    return false
  }
  return reaches(id)
}

function isAncestorOf(a: Node, b: Node): boolean {
  for (let p = b.parent; p; p = p.parent) if (p === a) return true
  return false
}

/** Why `nodes` cannot be added to the template `copyRoot` is a placed copy of, or null. */
export function addToTemplateRefusal(nodes: readonly Node[], copyRoot: Node, templates: readonly Template[]): string | null {
  const tid = copyRoot.getVariable(TEMPLATE_ID_VAR)
  const template = typeof tid === 'string' ? templates.find(t => t.id === tid) : undefined
  if (!template) return 'Its template is gone'
  if (!nodes.length) return 'Nothing to add'
  for (const n of nodes) {
    if (!n.parent) return 'The root stays where it is'
    if (n.isEditorOwned) return 'The editor owns this node'
    if (n === copyRoot || isAncestorOf(n, copyRoot)) return `"${n.name}" holds this copy: it cannot go inside it`
    if (isWithinTemplateInstance(n.parent)) return `"${n.name}" is inside a placed template: change it in that template`
    const ui = uiPlacementRefusal(n, copyRoot)
    if (ui) return ui
    for (const inner of liveCopiesIn(n)) {
      if (!wouldNest(templates, inner, template.id)) continue
      const name = templates.find(t => t.id === inner)?.name ?? inner
      return inner === template.id
        ? `"${n.name}" is a copy of "${template.name}": a template cannot hold itself`
        : `"${n.name}" holds "${name}", which holds "${template.name}": a template cannot hold itself`
    }
  }
  return null
}

/** `base` made unique among `taken`, as uniqueChildName does among a node's children. */
function uniqueAmong(taken: ReadonlySet<string>, base: string): string {
  if (!taken.has(base)) return base
  const stem = base.replace(/\s+\d+$/, '')
  for (let k = 2; ; k++) if (!taken.has(`${stem} ${k}`)) return `${stem} ${k}`
}

/** A node's subtree as a template holds a child: fresh ids, scripts by them, its texture ids. */
export interface TemplateChild {
  nodeJson: any
  scripts: Record<string, string>
  textureIds: string[]
}

/**
 * `node` (and everything under it) as a child of `template`'s root: fresh ids with its scripts re-keyed, standing
 * at `pose` (where it is relative to the copy it was dropped on), named apart from the root's other children. A
 * placed copy of another template stays one.
 */
export async function templateChildFrom(
  node: Node, template: Template, pose: RelativePose, maps: EngineMaps, scriptAssets?: ScriptAsset[],
): Promise<TemplateChild> {
  const built = await buildTemplateFromNode(node, maps, scriptAssets)
  const json = built.nodeJson
  // buildTemplateFromNode drops the root's copy link (a template is no copy of anything); a child keeps it.
  const link = node.variables.get(TEMPLATE_ID_VAR)
  if (link && typeof link.value === 'string')
    json.variables = { ...(json.variables ?? {}), [TEMPLATE_ID_VAR]: { type: 'string', value: link.value, access: link.access ?? 'public' } }
  const ids = new Map<string, string>()
  regenerateIds(json, ids)
  const scripts: Record<string, string> = {}
  for (const [from, to] of ids) if (built.scripts[from] !== undefined) scripts[to] = built.scripts[from]
  json.position = Array.from(pose.position)
  json.rotation = Array.from(eulerFromQuatDeg(vec3.create(), pose.rotation))
  json.scale = Array.from(pose.scale)
  delete json.quaternion
  const taken = new Set<string>(((template.nodeJson?.children ?? []) as any[]).map(c => String(c?.name ?? '')))
  json.name = uniqueAmong(taken, String(json.name ?? node.name))
  return { nodeJson: json, scripts, textureIds: built.textureIds ?? [] }
}

/**
 * `template` with `child` added as the last child of its root. A plain template takes it into its tree; a VARIANT
 * records it as a subtree of its own (its diff against its base), as saving its tab does, so its base is untouched.
 */
export function withChildAdded(template: Template, library: readonly Template[], child: TemplateChild): Template {
  const nodeJson = { ...template.nodeJson, children: [...(template.nodeJson?.children ?? []), child.nodeJson] }
  const scripts = { ...template.scripts, ...child.scripts }
  const textureIds = [...new Set([...(template.textureIds ?? []), ...child.textureIds])]
  const base = template.variant ? library.find(t => t.id === template.variant!.baseTemplateId) : undefined
  if (template.variant && base) return saveVariant(template, { ...template, nodeJson, scripts, textureIds }, base, base)
  return { ...template, nodeJson, scripts, textureIds }
}

/**
 * The nodes leave `scene` and the template goes from `before` to `after` (`apply` commits one to the library and
 * rebuilds the copies), as ONE undo step. Undone, the template goes back first, so the copies are rebuilt without
 * the nodes, and then the nodes come back where they were; redone, the other way round.
 */
export function recordTemplateAdd(
  scene: Scene, nodes: readonly Node[], history: OpHistory, apply: (t: Template) => void,
  before: Template, after: Template, label: string,
): void {
  history.beginBatch(label)
  try {
    // removeNode, not Node.remove(): the scene unwinds its own bookkeeping around the tree link.
    for (const n of nodes) scene.removeNode(n)
    history.silently(() => apply(after))
    history.push({ label, undo: () => apply(before), redo: () => apply(after) })
  } finally { history.endBatch() }
}

/**
 * Place a node ejected from a template under `parent`: as it was in the template (a placed copy of another
 * template stays one), at `pose`, named apart from `parent`'s children. Returns it.
 */
export function placeEjected(copied: CopiedNode, parent: Node, maps: EngineMaps, pose: RelativePose): Node | null {
  const name = uniqueChildName(parent, copied.template.name)
  const id = instantiateTemplate(copied.template, parent, maps, undefined, { instanceOf: copied.instanceOf, name })
  const node = parent.children.find(n => n.id === id)
  if (!node) return null
  // A placement's name is its override: a rebuild from its template would put the template's back.
  if (copied.instanceOf) setNameOverride(node, name)
  node.setPosition(vec3.clone(pose.position))
  node.setQuaternion(quat.clone(pose.rotation))
  node.setScale(vec3.clone(pose.scale))
  return node
}

/** Why `node` cannot be ejected from the template whose tab shows `root`, or null (not the tab's unsaved state). */
export function ejectRefusal(node: Node, root: Node): string | null {
  if (node === root) return 'The root is the template'
  if (!isAncestorOf(root, node)) return 'Not in this template'
  if (node.isEditorOwned) return 'The editor owns this node'
  // A placed copy inside the template shows its insides in the template's tab, but they are its own template's.
  for (let p = node.parent; p && p !== root; p = p.parent)
    if (p.getVariable(TEMPLATE_ID_VAR)) return `Inside "${p.name}", a placed copy: eject it from its own template`
  return null
}
