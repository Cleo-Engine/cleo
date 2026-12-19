import { LightNode, isAssetRef, isEditorOwnedName, isNodePathRef, readProperty, resolveProperty, type Node, type PropertyType } from 'cleo'
import { ICON_CATEGORY_HEX, readableLightColor, rgb01ToHex } from '@cleo/app-kit/ui/iconCategories'
import { colorToHex } from '@cleo/app-kit/ui/ColorInput'
import { formatDb, formatUnit, gainToDb, type AudioUnit } from '@cleo/app-kit/audio/audioMath'
import { nodeTypeLabel } from '../sceneInspector/nodeTypeCatalog'
import { nodeCategoryOf } from '../sceneInspector/nodeCategories'
import { TEMPLATE_ID_VAR } from '../../utils/templates'
import { copyAround, hasEditableChildren } from '../../utils/copyEditing'
import { exposedSectionsOf } from '../../utils/exposedProperties'
import { pathOf } from '../../utils/templateOverrides'
import { BASE_TYPE_LABEL } from '../../utils/scripts'

// What the scene and template viewport's hover card (NodeHoverCard.tsx) says about the node under a resting pointer:
// its name and type, the template it is a copy of (and what the copy made its own), its script, its parent and its
// children. Pure: the project's names come in through a HoverCardContext, so the card is read without a Studio.

/** The most exposed rows a card lists; the rest are counted. */
export const MAX_EXPOSED_ROWS = 6

/** How a value is put into words where the project has to name it. */
export interface ValueNames {
  /** An asset's name by its kind and id, or null when the project has no such asset. */
  asset(kind: string, id: string): string | null
  /** A collision layer (`mask` false: one bit) or a set of them, in the project's names; with `render`, a set of render layers. */
  layers(value: number, mask: boolean, render?: boolean): string
}

export interface HoverCardContext {
  /** The node at the top of the Scene tree: the scene's root, or in a template's tab the template's root. */
  top: Node | null
  /** A template by id: its name, and its base's when it is a variant. Null when the project has none by that id. */
  templateOf(id: string): { name: string; baseName?: string } | null
  /** How many nodes of a placed copy hold anything of the copy's own (copyReference.ts changeCount). */
  changedCount(root: Node): number
  /** The name of the script on `node`, or null when it has none. */
  scriptOf(node: Node): string | null
  names: ValueNames
}

/** One exposed property of a copy, in words: a colour also as a swatch. */
export interface ExposedRow { label: string; text: string; swatch?: string }

export interface HoverCard {
  name: string
  /** The node's type in words, and the colour its icon takes. */
  type: string
  typeColor: string
  /** The node's own type, for its glyph. */
  nodeType: string
  /** When it is a placed copy's root: what it is a copy of, and what this copy made its own. */
  template?: {
    id: string
    name: string
    baseName?: string
    changed: number
    editableChildren: boolean
    exposed: ExposedRow[]
    /** Exposed rows past {@link MAX_EXPOSED_ROWS}, not listed. */
    moreExposed: number
  }
  /** When it is inside a placed copy (one whose children are editable, or one inside a template): that copy. */
  inside?: { copy: string; template: string }
  /** Its script's name. */
  script?: string
  /** Its parent's name, unless the parent is the top of the tree. */
  parent?: string
  /** Its children, Studio's own left out. */
  children: number
}

/** The children of `node` that are the project's (not Studio's own icons and helpers). */
export function ownChildCount(node: Node): number {
  return node.children.filter(child => !isEditorOwnedName(child.name)).length
}

/** A node type in words: as scripts name the bases (`giVolume`: GI Volume), else the type spelt out. */
export function typeWords(nodeType: string): string {
  const named = (BASE_TYPE_LABEL as Record<string, string>)[nodeType]
  if (named) return named
  const label = nodeTypeLabel(nodeType)
  return label === nodeType.charAt(0).toUpperCase() + nodeType.slice(1) ? label.replace(/([a-z0-9])([A-Z])/g, '$1 $2') : label
}

/** The colour a node's icon takes (nodeCategories.ts): its category's, or a light's own colour. */
export function typeColorOf(node: Node): string {
  if (node instanceof LightNode) return rgb01ToHex(readableLightColor(node.light.diffuse))
  return ICON_CATEGORY_HEX[nodeCategoryOf(node.nodeType)]
}

/** A plain node by what it does in the tree, as its glyph shows it: a group holds others, an empty one marks a place. */
function typeOf(node: Node): string {
  if (node.nodeType === 'node') return ownChildCount(node) > 0 ? 'Group' : 'Empty'
  return typeWords(node.nodeType)
}

/** A number in a few characters: up to two decimals, no trailing zeros. */
function numberText(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  return String(Number(v.toFixed(2)))
}

const MAX_TEXT = 32

/** How a declared row shows its value: its type, and for a number its readout, unit or dB display (declare.ts). */
export interface ShownRow {
  type: PropertyType
  readout?: (value: number) => string
  unit?: AudioUnit
  display?: 'db'
}

/** A number as its row shows it: a gain in dB, in its unit, through its readout, else up to two decimals. */
function numberAsShown(row: ShownRow, v: number): string {
  if (row.display === 'db') return formatDb(gainToDb(v))
  if (row.unit) return formatUnit(v, row.unit)
  if (row.readout) return row.readout(v)
  return row.type.kind === 'number' && row.type.integer ? String(Math.round(v)) : numberText(v)
}

/** A value of a declared property in a few words, as its row shows it. */
export function exposedValueText(row: ShownRow, value: unknown, names: ValueNames): { text: string; swatch?: string } {
  const type = row.type
  if (value === null || value === undefined) return { text: 'None' }
  switch (type.kind) {
    case 'number': return { text: typeof value === 'number' ? numberAsShown(row, value) : String(value) }
    case 'boolean': return { text: value ? 'On' : 'Off' }
    case 'choice': {
      const at = type.values.indexOf(String(value))
      return { text: at >= 0 && type.labels?.[at] ? type.labels[at] : String(value) }
    }
    case 'vector': {
      const v = value as ArrayLike<number>
      return { text: Array.from({ length: type.size }, (_, i) => numberText(Number(v[i] ?? 0))).join(', ') }
    }
    case 'color': {
      const hex = colorToHex(value as ArrayLike<number>)
      return { text: hex, swatch: hex }
    }
    case 'asset': {
      if (isAssetRef(value)) return { text: names.asset(value.$asset, value.id) ?? 'Missing' }
      const named = (value as { name?: unknown }).name
      return { text: typeof named === 'string' && named ? named : 'Set' }
    }
    case 'node': {
      if (isNodePathRef(value)) return { text: value.$nodePath.split('/').filter(Boolean).pop() ?? 'None' }
      const named = (value as { name?: unknown }).name
      return { text: typeof named === 'string' && named ? named : 'Set' }
    }
    case 'layers': return { text: typeof value === 'number' ? names.layers(value, !!type.mask, type.table === 'render') : String(value) }
    case 'list': {
      const n = Array.isArray(value) ? value.length : 0
      return { text: n === 1 ? '1 item' : `${n} items` }
    }
    default: {
      const s = String(value)
      return { text: s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s }
    }
  }
}

/** Every property a copy's template exposes, as the copy holds it, in tree order. */
function exposedRowsOf(root: Node, names: ValueNames): ExposedRow[] {
  const rows: ExposedRow[] = []
  for (const section of exposedSectionsOf(root, pathOf)) {
    for (const key of section.keys) {
      const decl = section.section.props.find(p => p.key === key)
      if (!decl) continue
      const prop = resolveProperty(decl, section.node)
      rows.push({ label: prop.label, ...exposedValueText(prop, readProperty(section.node, decl), names) })
    }
  }
  return rows
}

/** Whether `node` is a placed copy's root: it carries its template's id, and it is not the template a tab edits. */
function isCopyRoot(node: Node, ctx: HoverCardContext): boolean {
  return !!node.getVariable(TEMPLATE_ID_VAR) && node !== ctx.top
}

/** What the hover card says about `node`. */
export function hoverCardOf(node: Node, ctx: HoverCardContext): HoverCard {
  const card: HoverCard = {
    name: node.name,
    type: typeOf(node),
    typeColor: typeColorOf(node),
    nodeType: node.nodeType,
    children: ownChildCount(node),
  }

  if (isCopyRoot(node, ctx)) {
    const id = String(node.getVariable(TEMPLATE_ID_VAR))
    const template = ctx.templateOf(id)
    const rows = exposedRowsOf(node, ctx.names)
    card.template = {
      id,
      name: template?.name ?? 'a missing template',
      baseName: template?.baseName,
      changed: ctx.changedCount(node),
      editableChildren: hasEditableChildren(node),
      exposed: rows.slice(0, MAX_EXPOSED_ROWS),
      moreExposed: Math.max(0, rows.length - MAX_EXPOSED_ROWS),
    }
  } else {
    const around = copyAround(node)
    if (around && around !== ctx.top) {
      const id = String(around.getVariable(TEMPLATE_ID_VAR))
      card.inside = { copy: around.name, template: ctx.templateOf(id)?.name ?? 'a missing template' }
    }
  }

  const script = ctx.scriptOf(node)
  if (script) card.script = script

  const parent = node.parent
  if (parent && parent !== ctx.top && node !== ctx.top) card.parent = parent.name

  return card
}

/** How far a resting pointer may drift, in pixels, and still be resting. */
export const HOVER_STILL_PX = 3

/** Where the card sits from the pointer: right of it and below the cursor's tip. */
const OFFSET_X = 14
const OFFSET_Y = 18
/** The card keeps this far inside the view. */
const MARGIN = 4

/**
 * Where the card goes (its top-left, in pixels of the view): right of and below the pointer at (`x`, `y`), flipped to
 * its left or above it where it would leave a view `width` by `height`, and kept inside it.
 */
export function placeHoverCard(x: number, y: number, cardWidth: number, cardHeight: number, width: number, height: number): { left: number; top: number } {
  let left = x + OFFSET_X
  if (left + cardWidth > width - MARGIN) left = x - OFFSET_X - cardWidth
  let top = y + OFFSET_Y
  if (top + cardHeight > height - MARGIN) top = y - MARGIN * 2 - cardHeight
  left = Math.max(MARGIN, Math.min(left, width - MARGIN - cardWidth))
  top = Math.max(MARGIN, Math.min(top, height - MARGIN - cardHeight))
  return { left, top }
}
