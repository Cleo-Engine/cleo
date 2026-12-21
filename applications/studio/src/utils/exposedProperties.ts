import {
  Node, declarationsOf, declaredClasses, readProperty, resolveProperty,
  type ClassDeclaration, type PropertyDeclaration, type SectionDeclaration,
} from 'cleo'
import { TEMPLATE_ID_VAR } from './templates'

// EXPOSED properties of a template: which of a node's built-in (declared) properties a placed copy may set, the
// way a public script attribute is settable on a copy. Chosen in the template's tab with the eye beside each row,
// set per copy from the copy's root in the scene (its Properties show every exposed row of its nodes).
//
// Kept on each node of the template, as a private variable holding the exposed keys: it travels with the node
// through buildTemplateFromNode, a variant diffs and inherits it like any other node data, and a placed copy carries
// it in, so the copy knows what it may set. A rename inside the template does not lose it (no name paths). It is
// inert in a published application.
//
// A copy's values are its overrides (templateOverrides.ts, the `props` of each node path): replayed on every rebuild
// for the keys the node still exposes. A key the template stops exposing goes back to the template's value.

export const EXPOSED_VAR = '__exposed'

/** The declared keys `node` exposes to placed copies, in the order they were exposed. */
export function exposedKeys(node: Node): string[] {
  const raw = node.getVariable(EXPOSED_VAR)
  if (typeof raw !== 'string' || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

export function isExposed(node: Node, key: string): boolean {
  return exposedKeys(node).includes(key)
}

/** Expose `key` of `node` to placed copies, or stop. No variable is left on a node exposing nothing. */
export function setExposed(node: Node, key: string, exposed: boolean): void {
  const keys = exposedKeys(node).filter(k => k !== key)
  if (exposed) keys.push(key)
  if (keys.length) node.setVariable(EXPOSED_VAR, JSON.stringify(keys), 'string', 'private')
  else node.removeVariable(EXPOSED_VAR)
}

/** The declared row of `node` with `key` (the nearest card's first), or null. */
export function declaredRow(node: Node, key: string): PropertyDeclaration | null {
  for (const decl of declarationsOf(node)) for (const section of decl.sections) {
    const row = section.props.find(p => p.key === key)
    if (row) return row
  }
  return null
}

/** Whether a declared row can be exposed: one a placed copy could write (not shown-only). */
export function canExpose(row: PropertyDeclaration, node: Node): boolean {
  const p = resolveProperty(row, node)
  return !p.readonly && (!row.get || !!row.set)
}

/**
 * Whether the eye shows on `node`'s rows in a template's tab rooted at `templateRoot`: the template's own nodes, a
 * copy placed inside it included (its root is the template's to set), but not what is inside that copy (its own
 * template's).
 */
export function exposableInTemplate(node: Node, templateRoot: Node | null | undefined): boolean {
  if (!templateRoot) return false
  if (node === templateRoot) return true
  for (let n: Node | null = node.parent; n; n = n.parent) {
    if (n === templateRoot) return true
    if (n.getVariable(TEMPLATE_ID_VAR)) return false
  }
  return false
}

/** The class that declared `decl`, for DeclaredSection's `of`. */
export function declaringClass(decl: ClassDeclaration): Function | undefined {
  for (const [Class, d] of declaredClasses()) if (d === decl) return Class
  return undefined
}

/** One card section of one node of a placed copy, with the rows of it that are exposed. */
export interface ExposedSection {
  node: Node
  /** Its name path below the copy's root ('' for the root). */
  path: string
  decl: ClassDeclaration
  of: Function | undefined
  section: SectionDeclaration
  keys: string[]
}

/**
 * Every exposed row of a placed copy, by node (tree order) and card section: what its root's Properties show. Not
 * into a copy placed inside it, whose own copy settings are its template's.
 */
export function exposedSectionsOf(root: Node, pathOf: (root: Node, node: Node) => string | null): ExposedSection[] {
  const out: ExposedSection[] = []
  const collect = (node: Node) => {
    const keys = exposedKeys(node)
    if (!keys.length) return
    const path = pathOf(root, node) ?? ''
    for (const decl of declarationsOf(node)) for (const section of decl.sections) {
      if (section.when && !section.when(node)) continue
      const here = section.props.filter(p => keys.includes(p.key) && (!p.when || p.when(node))).map(p => p.key)
      if (here.length) out.push({ node, path, decl, of: declaringClass(decl), section, keys: here })
    }
  }
  const visit = (node: Node) => {
    collect(node)
    for (const child of node.children) {
      if (child.isEditorOwned) continue
      // A copy placed inside this one: its root is this copy's (exposed by this template), its insides are not.
      if (child.getVariable(TEMPLATE_ID_VAR)) collect(child)
      else visit(child)
    }
  }
  visit(root)
  return out
}

/** A property's value as an override stores it: plain JSON (a vector or colour as an array). */
export function overrideValue(node: Node, row: PropertyDeclaration): unknown {
  const v = readProperty(node, row)
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v as unknown as ArrayLike<number>)
  return v === undefined ? null : JSON.parse(JSON.stringify(v))
}
