import type React from 'react'
import { SpriteNode, declaredClasses, type ClassDeclaration } from 'cleo'
import { SPRITE_ROW_GROUPS } from '../sprites/spriteRows'

// ROW GROUPS: declared properties a card draws as one row with an editor of its own, wherever the generated rows
// show them (DeclaredSections.tsx): the card itself, a template's tab (one eye exposes all of the row's keys) and a
// placed copy's exposed properties. A sprite's pivot is its numbers beside the nine points, and its two flips are
// one Flip row of two toggles. Each key stays declared on its own (its docs row, its override, its agent field).

/** What a group's editor is handed by the row drawing it. */
export interface RowGroupContext {
  /** A key's value, as its own row reads it. */
  value: (key: string) => unknown
  /** Write a key as its own row would: the scene hears of it, a placed copy records its override. */
  write: (key: string, value: unknown) => void
  /** The key's own field, as its row would draw it. */
  field: (key: string) => React.ReactNode
  /** The key's declared label (a toggle's name). */
  label: (key: string) => string
}

export interface RowGroup {
  /** The declared keys the row sets. It stands where the first of them would, and only when all of them show. */
  keys: readonly string[]
  /** The row's label; the first key's when absent. */
  label?: string
  render: (row: RowGroupContext) => React.ReactNode
}

/** Each declaring class's groups. */
const GROUPS: [Function, readonly RowGroup[]][] = [
  [SpriteNode, SPRITE_ROW_GROUPS],
]

/** The row groups of a declaration (a class's card), or none. */
export function rowGroupsOf(decl: ClassDeclaration | null | undefined): readonly RowGroup[] {
  if (!decl) return []
  const classes = declaredClasses()
  for (const [Class, groups] of GROUPS) if (classes.get(Class) === decl) return groups
  return []
}

/** One row of a table: a declared property on its own, or a group with its declarations in the group's order. */
export type ArrangedRow<D> = { decl: D } | { group: RowGroup; decls: D[] }

/**
 * The rows `shown` draws as, in order: each group whose keys all show stands where the first of them is, in place
 * of their own rows. A group missing a key (a copy exposing only one flip) leaves its keys on their own rows.
 */
export function arrangeRows<D extends { key: string }>(shown: readonly D[], groups: readonly RowGroup[]): ArrangedRow<D>[] {
  const byKey = new Map(shown.map(d => [d.key, d]))
  const whole = groups.filter(g => g.keys.length > 0 && g.keys.every(k => byKey.has(k)))
  const out: ArrangedRow<D>[] = []
  const placed = new Set<RowGroup>()
  for (const d of shown) {
    const group = whole.find(g => g.keys.includes(d.key))
    if (!group) out.push({ decl: d })
    else if (!placed.has(group)) {
      placed.add(group)
      out.push({ group, decls: group.keys.map(k => byKey.get(k)!) })
    }
  }
  return out
}
