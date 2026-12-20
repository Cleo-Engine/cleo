import { useMemo } from 'react'
import { MAX_MOTION_TAGS } from 'cleo'
import type { ComboChoice } from '@cleo/app-kit/ui'
import { useAssetLibrary } from '../AssetLibraryContext'
import { machinesInNodeJson } from '../../utils/projectTriggers'
import { tagUse, type NamedMachine, type TagUse } from './tagUse'

// What the motion database tab's tag pickers share: who searches the database's tags (every animator asset's machine
// and every template's), the tags they offer, and whether the database has room for another.

export function useDatabaseTagUse(databaseId: string | undefined): TagUse {
  const { animControllers, templates } = useAssetLibrary()
  return useMemo<TagUse>(() => {
    const machines: NamedMachine[] = animControllers.map(c => ({ name: c.name, machine: c.machine }))
    for (const t of templates) for (const m of machinesInNodeJson(t.nodeJson)) machines.push({ name: t.name, machine: m })
    return tagUse(databaseId ?? '', machines)
  }, [databaseId, animControllers, templates])
}

/** The tags a picker offers: the database's own first, then the ones animators search that no entry carries yet. */
export function tagSuggestions(tags: readonly string[], use: TagUse): ComboChoice[] {
  return [
    ...tags.map(t => ({ value: t, group: 'In this database' })),
    ...[...use.byTag.keys()].filter(t => !tags.includes(t)).sort().map(t => ({ value: t, group: 'Searched by animators' })),
  ]
}

/** Why the database can take no new tag (it has as many as a frame can carry), or null when it can. */
export function tagsFull(tags: readonly string[]): string | null {
  return tags.length >= MAX_MOTION_TAGS
    ? `This database has ${tags.length} tags, the most its frames can carry (${MAX_MOTION_TAGS}): reuse one, or take one off every clip first.`
    : null
}

/** Why `tag` tags no frame because it is past the limit, or null. */
export function overLimitReason(tag: string, tags: readonly string[]): string | null {
  const i = tags.indexOf(tag)
  return i >= MAX_MOTION_TAGS
    ? `"${tag}" is tag ${i + 1} of this database, past the ${MAX_MOTION_TAGS} its frames can carry: it tags no frame. Take another tag off every clip, or use one this database already has.`
    : null
}
