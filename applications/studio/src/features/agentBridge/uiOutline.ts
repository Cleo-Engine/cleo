import type { Node, Scene, UINode, UIRootNode } from 'cleo'
import { nodePath } from './nodeRefs'

// game_ui tree: the scene's game UI as an agent reads it. One line per element: its name, [type], what it shows
// (text, a value, on/off), where it is on screen (UI pixels, which are play_control's canvas pixels) and how a
// player can reach it (interactive, disabled, focused, open as a screen). Pure: read from the nodes, no page.

export interface UIOutlineOptions {
  /** Only this subtree. */
  root?: UINode
  /** Also list what is under hidden elements (a hidden element's own line is always there). */
  all?: boolean
  /** Most lines (default 300). */
  limit?: number
}

const isUINode = (n: Node | null | undefined): n is UINode => !!n && typeof n.nodeType === 'string' && n.nodeType.startsWith('ui')

/** At most `max` characters of `s`, JSON-quoted. */
function quote(s: string, max = 40): string {
  return JSON.stringify(s.length > max ? `${s.slice(0, max - 1)}…` : s)
}

const num = (v: number) => String(Math.round(v * 1000) / 1000)

/** What an element shows or holds, as one short phrase; empty for a plain box. */
export function uiValueText(node: UINode): string {
  const n = node as any
  switch (node.nodeType) {
    case 'uiText': return quote(n.displayText ?? n.text ?? '')
    case 'uiButton': return n.label ? quote(n.label) : ''
    case 'uiToggle': return `${n.checked ? 'on' : 'off'}${n.label ? ` ${quote(n.label)}` : ''}`
    case 'uiSlider': return `value=${num(n.value)} (${num(n.min)}..${num(n.max)}${n.step > 0 ? ` step ${num(n.step)}` : ''})`
    case 'uiProgressBar': return `value=${num(n.value)} (${num(n.min)}..${num(n.max)})`
    case 'uiTextInput': return `value=${n.password ? '"***"' : quote(n.value ?? '')}${n.editing ? ' editing' : ''}`
    case 'uiKeyCapture': return `action=${quote(n.action ?? '')}${n.capturing ? ' capturing' : ''}`
    case 'uiImage': return n.textureId ? 'image' : ''
    default: return ''
  }
}

/** Where a player meets an element: its rect, and the states that decide whether a click or a key reaches it. */
export function uiFlags(node: UINode): string[] {
  const n = node as any
  const flags: string[] = []
  if (!node.resolvedVisible) flags.push('hidden')
  else {
    const r = node.screenRect
    flags.push(`@${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`)
    if (!node.onScreen) flags.push('offscreen')
  }
  if (node.nodeType === 'uiRoot') {
    if (n.space === 'world') flags.push('world')
    if (n.screenOrder > 0) flags.push(`screen#${n.screenOrder}${n.blocksPointer ? ' blocks' : ''}`)
  }
  if (node.interactive) flags.push('interactive')
  if (n.disabled) flags.push('disabled')
  if (node.focused) flags.push('focused')
  return flags
}

/** One element's line, without indent: `Name [uiButton] "Play" @860,400 200x50 interactive focused`. */
export function uiLine(node: UINode): string {
  const value = uiValueText(node)
  return [`${node.name} [${node.nodeType}]`, value, ...uiFlags(node)].filter(Boolean).join(' ')
}

/** The scene's top-level UI roots, as the UI layer draws them. */
export function uiRootsOf(scene: Scene): UIRootNode[] {
  return Array.from(scene.uiRoots).filter(root => root.isTopLevelRoot)
}

/** The scene's game UI (or one subtree) as an outline, paths relative to the scene root. */
export function uiOutline(scene: Scene, opts: UIOutlineOptions = {}): { text: string; shown: number; total: number } {
  const limit = opts.limit ?? 300
  const lines: string[] = []
  let total = 0
  const visit = (node: UINode, depth: number) => {
    total++
    if (lines.length < limit) lines.push(depth === 0 ? `${nodePath(node, scene.root)} ${uiLine(node).slice(node.name.length + 1)}` : `${'  '.repeat(depth)}${uiLine(node)}`)
    if (!node.resolvedVisible && !opts.all) {
      // Counted, not listed: what a hidden element holds is not on screen.
      const count = (n: UINode): number => n.uiChildren.reduce((s, c) => s + 1 + count(c), 0)
      const under = count(node)
      if (under && lines.length < limit) lines.push(`${'  '.repeat(depth + 1)}(${under} more inside, hidden)`)
      total += under
      return
    }
    for (const child of node.uiChildren) visit(child, depth + 1)
  }
  const roots = opts.root ? [opts.root] : uiRootsOf(scene)
  for (const root of roots) visit(root, 0)
  return { text: lines.join('\n'), shown: Math.min(lines.length, limit), total }
}

/** "Path (Name [type])" of a UI element, or "none". */
export function uiRef(node: UINode | null | undefined, scene: Scene): string {
  return isUINode(node) ? `${nodePath(node, scene.root)} [${node.nodeType}]` : 'none'
}

/** The screen stack and the focus, as one line each. */
export function uiStateLines(scene: Scene, screens: readonly UIRootNode[], focused: UINode | null): string[] {
  return [
    `Screens: ${screens.length ? screens.map((s, i) => `${nodePath(s, scene.root)}${i === screens.length - 1 ? ' (top)' : ''}`).join(', ') : 'none open'}.`,
    `Focus: ${focused ? `${uiRef(focused, scene)}${focused.focusVisible ? '' : ' (by pointer, no ring)'}` : 'none'}.`,
  ]
}

export { isUINode }
