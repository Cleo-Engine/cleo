import type { Node } from 'cleo'

/** What the Inspector says about a node, in words: its type, and the lines of its card. */

/** A node's type in words: 'instancedModel' is "Instanced Model", a plain node a "Group" (or an "Empty"). */
export function kindOf(node: Node): string {
  const type = node.nodeType
  if (type === 'node') return node.children.length ? 'Group' : 'Empty'
  const words = type.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A variable's value, short. */
export function valueText(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
  if (Array.isArray(value)) return value.map(v => (typeof v === 'number' ? +v.toFixed(2) : v)).join(', ')
  if (value && typeof value === 'object') return '…'
  return String(value)
}

/**
 * The card's lines for `node`, as rich text: its parent (unless it sits at the top of the scene), its children, and
 * up to `maxVariables` of its public variables (0: none).
 */
export function detailsOf(node: Node, maxVariables: number): string {
  const lines: string[] = []
  const parent = node.parent
  if (parent && parent.parent) lines.push(`<b>Parent</b>  ${parent.name}`)
  const children = node.children.filter(c => !c.name.startsWith('__')).length
  lines.push(children ? `<b>Children</b>  ${children}` : 'No children')
  if (maxVariables > 0) {
    const vars = [...(node.variables?.entries() ?? [])].filter(([name, v]) => !name.startsWith('__') && (v.access ?? 'public') === 'public')
    if (vars.length) {
      lines.push('', '<b>Variables</b>')
      for (const [name, v] of vars.slice(0, maxVariables)) lines.push(`${name}  <color=$accent>${valueText(v.value)}</color>`)
      if (vars.length > maxVariables) lines.push(`and ${vars.length - maxVariables} more`)
    }
  }
  return lines.join('<br>')
}
