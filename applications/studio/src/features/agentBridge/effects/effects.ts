// The Effects block a change tool's answer ends with (scene_edit, script_write, project, asset_write, material_write):
// what the change does to the application, in a few lines, the most important first, each a fact and what to do about
// it. The agent reads them in the same answer, so it does not need a test run (or a guess) to learn that a box will
// fall through the world or that a script reads an action the project lacks.

/** Most lines a block holds: past that, the count of the rest. */
export const EFFECTS_MAX = 8

/** One effect, and how much it matters: a `warn` is something the application will get wrong, a `note` what it will do. */
export interface Effect {
  level: 'warn' | 'note'
  text: string
}

export const warn = (text: string): Effect => ({ level: 'warn', text })
export const note = (text: string): Effect => ({ level: 'note', text })

/** The block's text, or '' when there is nothing to say: warnings first, the same line once, at most EFFECTS_MAX. */
export function effectsBlock(effects: readonly Effect[]): string {
  const seen = new Set<string>()
  const ordered = [...effects.filter(e => e.level === 'warn'), ...effects.filter(e => e.level === 'note')]
    .filter(e => (seen.has(e.text) ? false : (seen.add(e.text), true)))
  if (!ordered.length) return ''
  const shown = ordered.slice(0, EFFECTS_MAX).map(e => `- ${e.level === 'warn' ? 'Problem: ' : ''}${e.text}`)
  if (ordered.length > EFFECTS_MAX) shown.push(`- … ${ordered.length - EFFECTS_MAX} more of the same kind.`)
  return `Effects:\n${shown.join('\n')}`
}

/** `text` with the effects block appended (or as it was when there is none). */
export function withEffects(text: string | undefined, effects: readonly Effect[]): string {
  const block = effectsBlock(effects)
  if (!block) return text ?? ''
  return text ? `${text}\n${block}` : block
}

/** "1 node", "3 nodes". */
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
