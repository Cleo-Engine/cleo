import { derivedNodeId, pathSegment } from './templateVariants'

// Ids a rebuild gives back. A placed copy of a template (or of a model) is rebuilt from its asset whenever that
// asset changes, its own overrides are reverted, or (later) its scene is loaded from a stub. Each rebuild used to
// mint random ids for every node in it, so anything that pointed into the copy by id had to be patched up after
// it, and the patching missed undo steps, the selection and any reference kind nobody had listed.
//
// Now a copy's root keeps its own id across rebuilds, and every node inside it is named by WHERE it is:
// `derivedNodeId(owner, path)`, the owner being the copy's root and the path the node's name path below it
// (`Body/Light#1`). The same copy rebuilt from the same template gets the same ids. A template copy placed inside
// another one owns the ids below it (its own rebuild must find them), and so does a placed model outside any
// template copy. A model inside a template copy does not: its nodes came from the template.
//
// The variable names are spelled out here rather than imported: templates.ts and models.ts import this module.
const TEMPLATE_ID_VAR = '__templateId'
const MODEL_ID_VAR = '__modelId'

const linkOf = (json: any, name: string): string | null => {
  const v = json?.variables?.[name]?.value
  return typeof v === 'string' && v ? v : null
}

/** Whether a serialized node is the root of a placed template copy. */
export const isCopyRootJson = (json: any): boolean => !!linkOf(json, TEMPLATE_ID_VAR)

/** Whether a serialized node is the root of a placed model. */
export const isModelRootJson = (json: any): boolean => !!linkOf(json, MODEL_ID_VAR)

/**
 * Renumber one node, remembering its old id in `map` (old -> new) and, as the engine's renumbering does, the id it
 * was copied from in `__sourceId` (a published application finds precompiled scripts by it).
 */
function renumber(json: any, id: string, map: Map<string, string>): void {
  if (json.id) {
    map.set(json.id, id)
    json.__sourceId = json.__sourceId ?? json.id
  }
  json.id = id
}

/**
 * Give a copy's serialized subtree the ids its rebuilds reproduce: the root takes `rootId`, every node below it
 * `derivedNodeId(owner, path)`, and a template copy nested inside starts over from its own root. Fills `map` with
 * old -> new ids. Node references are NOT rewritten here: the caller remaps once the whole map exists.
 *
 * `owner` and `basePath` place the subtree inside a copy that owns it: a model rebuilt inside a template copy is
 * named below that copy's root (`owner`), at the model's own path in it (`basePath`). Without them the subtree owns
 * itself.
 */
export function assignCopyIds(json: any, rootId: string, map: Map<string, string>, owner?: string, basePath = ''): void {
  if (!json || typeof json !== 'object') return
  renumber(json, rootId, map)
  const walk = (node: any, ownerId: string, path: string) => {
    const kids: any[] = Array.isArray(node.children) ? node.children : []
    for (const child of kids) {
      if (!child || typeof child !== 'object') continue
      const here = path ? `${path}/${pathSegment(kids, child)}` : pathSegment(kids, child)
      const id = derivedNodeId(ownerId, here)
      renumber(child, id, map)
      if (isCopyRootJson(child)) walk(child, id, '')
      else walk(child, ownerId, here)
    }
  }
  walk(json, owner ?? rootId, owner ? basePath : '')
}

/**
 * Fresh ids for a serialized subtree that is being COPIED (a duplicated scene, merged scenes, a node added to a
 * template): every plain node gets `newId()`, and each copy root found in it gets one too, from which the copy's
 * own nodes are derived ({@link assignCopyIds}), so the duplicate's copies rebuild onto the ids they were given.
 * A placed model outside any copy is treated the same way. Fills `map` with old -> new ids; references are not
 * rewritten here.
 */
export function assignFreshIds(json: any, map: Map<string, string>, newId: () => string): void {
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (isCopyRootJson(node) || isModelRootJson(node)) { assignCopyIds(node, newId(), map); return }
    renumber(node, newId(), map)
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child)
  }
  walk(json)
}
