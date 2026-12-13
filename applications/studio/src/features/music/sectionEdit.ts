// Edits of a piece of music's sections, pure, as eventEdit.ts is for its events: what the arrangement's section menu
// and keys do. Each takes the music and returns the changed music (the Music tab's `edit` parses it again).

import { musicPartId } from 'cleo'
import type { MusicData, MusicSection } from 'cleo'

/** The bar after the last section ends (1-based): where a section added at the end starts. */
export function barAfterSections(m: MusicData): number {
  return m.sections.reduce((end, s) => Math.max(end, s.startBar + s.bars), 1)
}

/** A name free among the sections: `name 2`, `name 3`... */
function freeSectionName(m: MusicData, name: string): string {
  const taken = new Set(m.sections.map(s => s.name))
  const base = name.replace(/ \d+$/, '')
  let n = 2
  while (taken.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/**
 * A copy of section `id` after the last section, same length, loop and next, named `<name> 2`. Moves that name it are
 * not copied (they are the original's). Returns the music and the copy's id.
 */
export function duplicateSection(m: MusicData, id: string): { music: MusicData; id: string } {
  const s = m.sections.find(x => x.id === id)
  if (!s) return { music: m, id: '' }
  const copy: MusicSection = { ...s, id: musicPartId('section'), name: freeSectionName(m, s.name), startBar: barAfterSections(m) }
  return { music: { ...m, sections: [...m.sections, copy] }, id: copy.id }
}

/**
 * Section `id` removed, with the moves that name it (from it or to it) and every `next` pointing at it; the start
 * goes to the first one left when it was the start. The last section cannot be removed: null.
 */
export function removeSection(m: MusicData, id: string): MusicData | null {
  if (m.sections.length <= 1 || !m.sections.some(s => s.id === id)) return null
  const sections = m.sections.filter(s => s.id !== id).map(s => (s.next === id ? { ...s, next: null } : s))
  const transitions = (m.transitions ?? []).filter(t => t.from !== id && t.to !== id)
  return { ...m, sections, transitions, start: m.start === id ? sections[0].id : m.start }
}

/** Section `id` made the one the music starts from. */
export function setStartSection(m: MusicData, id: string): MusicData {
  return m.sections.some(s => s.id === id) ? { ...m, start: id } : m
}

/** Section `id`'s loop turned on or off. */
export function setSectionLoop(m: MusicData, id: string, loop: boolean): MusicData {
  return { ...m, sections: m.sections.map(s => (s.id === id ? { ...s, loop } : s)) }
}

/** Section `id`'s loop bars (1 its first bar, both inclusive), kept inside it, from before to. */
export function loopBarsOf(s: MusicSection): { from: number; to: number } {
  const from = Math.min(Math.max(1, s.loopFrom ?? 1), s.bars)
  return { from, to: Math.min(Math.max(from, s.loopTo ?? s.bars), s.bars) }
}

/**
 * Section `id` set to loop bars `from` to `to` (1 its first bar, both inclusive; kept inside it, the two swapped when
 * given the wrong way round). The whole section leaves no loop bars written.
 */
export function setSectionLoopBars(m: MusicData, id: string, from: number, to: number): MusicData {
  return {
    ...m,
    sections: m.sections.map(s => {
      if (s.id !== id) return s
      const clampBar = (v: number) => Math.min(Math.max(1, Math.round(v)), s.bars)
      const a = clampBar(Math.min(from, to)), b = clampBar(Math.max(from, to))
      const next: MusicSection = { ...s }
      delete next.loopFrom
      delete next.loopTo
      if (a > 1) next.loopFrom = a
      if (b < s.bars) next.loopTo = b
      return next
    }),
  }
}
