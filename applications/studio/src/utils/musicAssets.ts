import { defaultMusic, musicSampleIds, parseMusic } from 'cleo'
import type { MusicData, MusicNode, Scene } from 'cleo'
import { cryptoRandomId } from './ids'

/**
 * A piece of adaptive music as Studio keeps it: one `.music` asset each (engine: src/audio/music). A Music node
 * EMBEDS a copy of the music it plays, as a Sequence node does its timeline, and records `musicId` as the link: the
 * library is the authoring source, re-embedded into the nodes that link it when it is saved.
 */
export type MusicAsset = { id: string; name: string; music: MusicData }

/** The drag payload a piece of music carries from the Assets panel onto a Music node's slot. */
export const MUSIC_DRAG_MIME = 'text/cleo-music'

/** New music: one 8-bar looping section, no stems yet. */
export function buildMusicAsset(name = 'Music', id?: string): MusicAsset {
  return { id: id ?? cryptoRandomId(), name, music: defaultMusic() }
}

/** Stored music read back through the engine's tolerant parser. */
export function readMusicAsset(raw: any): MusicAsset | null {
  if (!raw || typeof raw.id !== 'string') return null
  return { id: raw.id, name: typeof raw.name === 'string' && raw.name ? raw.name : 'Music', music: parseMusic(raw.music) }
}

/** Every sample a list of music assets plays (stems and stingers). */
export function musicAssetsSampleIds(list: readonly MusicAsset[]): string[] {
  const out = new Set<string>()
  for (const m of list) for (const id of musicSampleIds(m.music)) out.add(id)
  return [...out]
}

/** Copy library music onto a node and record the link (null unlinks, keeping the copy). */
export function linkMusicToNode(node: MusicNode, asset: MusicAsset | null): void {
  node.musicId = asset ? asset.id : null
  if (asset) { node.music = structuredClone(asset.music); node.musicName = asset.name }
}

/** Push saved music into every Music node of `scene` that links it. Returns how many took it. */
export function reembedMusic(scene: Scene | null | undefined, asset: MusicAsset): number {
  let n = 0
  for (const node of scene?.musics ?? []) {
    if (node.musicId !== asset.id) continue
    node.music = structuredClone(asset.music)
    node.musicName = asset.name
    n++
  }
  return n
}

/** Unlink every Music node of `scene` from deleted music (each keeps the copy it plays). */
export function detachMusic(scene: Scene | null | undefined, id: string): boolean {
  let changed = false
  for (const node of scene?.musics ?? []) if (node.musicId === id) { node.musicId = null; changed = true }
  return changed
}
