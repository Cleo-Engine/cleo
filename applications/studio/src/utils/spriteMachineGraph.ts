import { isConditionGroup } from 'cleo'
import type { Condition, ConditionNode, SpriteMachineTransition, SpriteStateMachine } from 'cleo'

// The sprite state machine as the graph draws it: one line per pair of states (either way), a label saying when it is
// taken, and where each state sits. Pure, so the graph and its tests read the same thing.

/** The "Any state" node: transitions from it are tried after the current state's own. */
export const ANY_STATE = '*'

/** A drawn line: the transitions (by their place in the list) from `a` to `b` and back. */
export interface SpriteMachineLink {
  a: string
  b: string
  key: string
  forward: number[]
  backward: number[]
}

const GRID_COLS = 4
const GRID_DX = 220
const GRID_DY = 120

/** Where a state with no stored place sits: a grid in list order, below the Any state node. */
export function defaultStatePos(index: number): [number, number] {
  return [(index % GRID_COLS) * GRID_DX + 40, Math.floor(index / GRID_COLS) * GRID_DY + 160]
}

/** Where the Any state node sits when it has no stored place. */
export const ANY_STATE_POS: [number, number] = [40, 20]

/** The line a transition belongs to. Any state is always the line's first end (nothing goes into it). */
export function linkEnds(from: string, to: string): [string, string] {
  if (from === ANY_STATE) return [from, to]
  if (to === ANY_STATE) return [to, from]
  return from < to ? [from, to] : [to, from]
}

export function linkKeyOf(from: string, to: string): string {
  const [a, b] = linkEnds(from, to)
  return `${a}>${b}`
}

/** Every line of the machine, in the order their first transition comes in the list. */
export function spriteMachineLinks(machine: SpriteStateMachine | undefined): SpriteMachineLink[] {
  const out = new Map<string, SpriteMachineLink>()
  machine?.transitions.forEach((t, i) => {
    const [a, b] = linkEnds(t.from, t.to)
    const key = `${a}>${b}`
    let link = out.get(key)
    if (!link) { link = { a, b, key, forward: [], backward: [] }; out.set(key, link) }
    ;(t.from === a ? link.forward : link.backward).push(i)
  })
  return [...out.values()]
}

/** The transitions of the line `key`, in list order. */
export function transitionsOfLink(machine: SpriteStateMachine | undefined, key: string): number[] {
  const out: number[] = []
  machine?.transitions.forEach((t, i) => { if (linkKeyOf(t.from, t.to) === key) out.push(i) })
  return out
}

const OP: Record<string, string> = { gt: '>', lt: '<', eq: '=', neq: '≠' }

function leavesOf(node: ConditionNode | undefined, out: Condition[] = []): Condition[] {
  if (!node) return out
  if (isConditionGroup(node)) for (const c of node.children) leavesOf(c, out)
  else out.push(node)
  return out
}

/** One condition in a few characters: `speedX > 0.1`, `grounded`, `not grounded`, `attack!`. */
export function conditionLabel(c: Condition): string {
  if (c.op in OP) return `${c.param} ${OP[c.op]} ${c.value ?? 0}`
  if (c.op === 'true') return c.param
  if (c.op === 'false') return `not ${c.param}`
  return `${c.param}!`
}

/** When a transition is taken, in a few words: its first conditions and its exit time; "always" with neither. */
export function spriteTransitionLabel(t: SpriteMachineTransition): string {
  const leaves = leavesOf(t.condition)
  const parts = leaves.slice(0, 2).map(conditionLabel)
  const joiner = t.condition && isConditionGroup(t.condition) && t.condition.op === 'or' ? ' or ' : ', '
  const gate = parts.join(joiner) + (leaves.length > 2 ? ` +${leaves.length - 2}` : '')
  const exit = typeof t.exitTime === 'number' ? (t.exitTime >= 1 ? 'at end' : `at ${Math.round(t.exitTime * 100)}%`) : ''
  return [gate, exit].filter(Boolean).join(' · ') || 'always'
}

/** What a line says: the one transition each way, or how many it stands for. */
export function linkLabel(machine: SpriteStateMachine, link: SpriteMachineLink): string {
  const one = (ix: number[]) => (ix.length === 1 ? spriteTransitionLabel(machine.transitions[ix[0]]) : ix.length ? `${ix.length} ways` : '')
  return [one(link.forward), one(link.backward)].filter(Boolean).join(' ⇄ ')
}
