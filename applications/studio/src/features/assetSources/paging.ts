import type { SourcePage } from './types'

// The browser's paging (AssetSourceBrowser): a source either knows how many assets match (Poly Haven filters its
// whole catalogue locally) or only whether more follow (Sketchfab searches on its servers, page by page).

/** Whether more results follow the `shown` already listed: past the total when the source knows it, else as it says. */
export function hasMore(shown: number, page: Pick<SourcePage, 'total' | 'more'>): boolean {
  return page.total !== undefined ? shown < page.total : !!page.more
}

/**
 * The count the toolbar shows: '1,234 assets', or '96+ assets' while a source that knows no total has more. `noun` names
 * what is counted ('prefab').
 */
export function countLabel(shown: number, total: number | undefined, more: boolean, noun = 'asset'): string {
  const n = total ?? shown
  const plus = total === undefined && more ? '+' : ''
  return `${n.toLocaleString('en-US')}${plus} ${n === 1 && !plus ? noun : `${noun}s`}`
}
