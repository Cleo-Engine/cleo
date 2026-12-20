import { motionDatabaseIdsOf } from '../../utils/motionDatabases'
import type { AnimationStateMachine } from 'cleo'

// Which of a motion database's tags something searches: the motion states that play the database (in the base
// machine and its layers) and the styles of those machines, across every animator asset and template of the
// project. A tag nothing searches tags frames no character ever plays, which the Clips list marks. Pure.

/** Who searches a database's tags: each tag's searchers, and the states that search every frame (no tags). */
export interface TagUse {
  /** tag -> where it is searched ("Locomotion: Stand", "Locomotion: style Hurt"). */
  readonly byTag: ReadonlyMap<string, readonly string[]>
  /** States that play the database with no tags: they search every frame, so every tag is used. */
  readonly everything: readonly string[]
  /** Whether any machine plays the database at all. */
  readonly played: boolean
}

/** A machine, with the name it is known by (its animator asset's, or its template's). */
export interface NamedMachine { readonly name: string; readonly machine: AnimationStateMachine | null | undefined }

export function tagUse(databaseId: string, machines: readonly NamedMachine[]): TagUse {
  const byTag = new Map<string, string[]>()
  const everything: string[] = []
  let played = false
  const note = (tag: string, who: string) => {
    const list = byTag.get(tag) ?? []
    if (!list.includes(who)) list.push(who)
    byTag.set(tag, list)
  }
  for (const { name, machine } of machines) {
    if (!machine) continue
    let plays = false
    for (const layer of [machine, ...(machine.layers ?? [])]) {
      for (const s of layer.states ?? []) {
        if (!s.motion || !motionDatabaseIdsOf(s.motion).includes(databaseId)) continue
        plays = true
        const who = `${name}: ${s.name}`
        if (!s.motion.tags?.length) { if (!everything.includes(who)) everything.push(who) }
        else for (const t of s.motion.tags) note(t, who)
      }
    }
    if (!plays) continue
    played = true
    // A style searches what it swaps in, and the tags it names as a row, while its conditions hold.
    for (const style of machine.styles ?? []) {
      for (const into of Object.values(style.tags ?? {})) for (const t of into) note(t, `${name}: style ${style.name}`)
      for (const t of style.searchTags ?? []) note(t, `${name}: style ${style.name}`)
    }
  }
  return { byTag, everything, played }
}

/** Why `tag` is marked unused, or null when something searches it. */
export function unusedTagReason(tag: string, use: TagUse): string | null {
  if (use.everything.length || use.byTag.has(tag)) return null
  if (!use.played) return 'No animator plays this database yet, so nothing searches this tag.'
  return `No state or style that plays this database searches "${tag}": these frames never play. Add it to a motion state's tags or to a style.`
}

/** Where `tag` is searched, for a chip's tooltip. */
export function tagUseText(tag: string, use: TagUse): string {
  const who = [...(use.byTag.get(tag) ?? []), ...use.everything]
  return who.length ? `Searched by ${who.slice(0, 4).join(', ')}${who.length > 4 ? ` and ${who.length - 4} more` : ''}` : (unusedTagReason(tag, use) ?? '')
}
