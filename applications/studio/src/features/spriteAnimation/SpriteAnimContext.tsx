import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import { readSpriteAnimAsset, type SpriteAnimAsset } from '../../utils/spriteAnimAssets'
import { renameClip, renameState } from '../../utils/spriteClipEdits'
import type { TilesetAsset } from '../../utils/tilesets'
import {
  createSpritePreview, resetSpritePreview, startPreviewClip, syncSpritePreview, type SpritePreview,
} from '../../utils/spriteAnimPreview'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

// The sprite animation tab's working copy, shared by the tab's view (preview, frames, graph) and its cards in the
// Properties panel: every change an undo step (scrubbing a value one step), saved back into the library by Ctrl+S,
// which re-embeds it into the sprites that link it. The preview plays the working copy as a sprite would.

export type SpriteAnimView = 'clips' | 'states'

/** What the graph has selected: a state by name, or a line (the transitions between two states, spriteMachineGraph). */
export type GraphSelection = { kind: 'state'; name: string } | { kind: 'link'; key: string } | null

export interface SpriteAnimSession {
  asset: SpriteAnimAsset | null
  /** The library tileset the frames are tiles of, or null. */
  tileset: TilesetAsset | null
  update: (fn: (prev: SpriteAnimAsset) => SpriteAnimAsset, label: string, coalesce?: string) => void
  /** Unsaved edits: the tab is dirty. */
  dirty: boolean
  /** Save into the library (Ctrl+S), re-embedding into every sprite that links it. */
  save: () => void
  /** Rename a clip or a state, the selection following it. */
  renameClipTo: (from: string, to: string) => void
  renameStateTo: (from: string, to: string) => void
  view: SpriteAnimView
  setView: (view: SpriteAnimView) => void
  /** The clip being edited, by name. */
  clip: string | null
  selectClip: (name: string | null) => void
  /** The selected frames of that clip, by index. */
  frames: number[]
  selectFrames: (indices: number[]) => void
  graph: GraphSelection
  selectGraph: (sel: GraphSelection) => void
  preview: {
    /** The player, stepped by the view's canvas each frame. */
    player: SpritePreview
    playing: boolean
    setPlaying: (on: boolean) => void
    /** Play from the start: the selected clip on its own (Clips), or the machine from its entry (States). */
    restart: () => void
    /** Bumped when a parameter is set from the cards, so the readouts redraw. */
    paramsVersion: number
    setParam: (name: string, value: number | boolean) => void
  }
}

const SpriteAnimContext = createContext<SpriteAnimSession | null>(null)

export function useSpriteAnim(): SpriteAnimSession {
  const ctx = useContext(SpriteAnimContext)
  if (!ctx) throw new Error('useSpriteAnim outside SpriteAnimProvider')
  return ctx
}

export function SpriteAnimProvider({ children }: { children: React.ReactNode }) {
  const { editingSpriteAnimId, spriteAnimAssets, tilesets, saveSpriteAnimAsset, activeTab, registerSpriteAnimApply } = useCleoEngine()
  const { markTabDirty, dirtyTabs } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<SpriteAnimAsset | null>(null)
  const assetRef = useRef<SpriteAnimAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  const [view, setView] = useState<SpriteAnimView>('clips')
  const [clip, selectClip] = useState<string | null>(null)
  const [frames, selectFrames] = useState<number[]>([])
  const [graph, selectGraph] = useState<GraphSelection>(null)
  const playerRef = useRef<SpritePreview>(createSpritePreview())
  const [playing, setPlaying] = useState(true)
  const [paramsVersion, setParamsVersion] = useState(0)

  useEffect(() => {
    if (!editingSpriteAnimId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingSpriteAnimId) return
    const found = spriteAnimAssets.find(a => a.id === editingSpriteAnimId)
    if (!found) return
    loadedIdRef.current = editingSpriteAnimId
    const copy = adoptDraft('spriteAnim', editingSpriteAnimId, () => readSpriteAnimAsset(structuredClone(found)) ?? structuredClone(found))
    setAsset(copy)
    selectClip(copy.set.defaultClip)
    selectFrames([])
    selectGraph(null)
    playerRef.current = createSpritePreview()
    resetSpritePreview(playerRef.current, copy.set)
    setPlaying(true)
  }, [editingSpriteAnimId, spriteAnimAssets])
  useSessionDraft('spriteAnim', asset?.id, asset)

  const tabId = activeTab.kind === 'spriteAnim' ? activeTab.id : null
  const apply = useCallback((next: SpriteAnimAsset) => {
    assetRef.current = next
    setAsset(next)
    syncSpritePreview(playerRef.current, next.set)
    if (tabId) markTabDirty(tabId, 'spriteanim-edit')
  }, [tabId, markTabDirty])

  const update = useCallback((fn: (prev: SpriteAnimAsset) => SpriteAnimAsset, label: string, coalesce?: string) => {
    const before = assetRef.current
    if (!before) return
    const after = fn(before)
    if (after === before) return
    apply(after)
    const id = before.id
    // An undo for a set no longer open would write it over whichever one is: do nothing instead.
    const guard = (target: SpriteAnimAsset) => () => { if (loadedIdRef.current === id) apply(target) }
    push({ label, undo: guard(before), redo: guard(after), ...(coalesce ? { coalesceKey: `spriteanim:${id}:${coalesce}` } : {}) })
  }, [apply, push])

  const renameClipTo = useCallback((from: string, to: string) => {
    const before = assetRef.current
    update(prev => renameClip(prev, from, to), 'Rename clip')
    if (before !== assetRef.current && clip === from) selectClip(to.trim())
  }, [update, clip])

  const renameStateTo = useCallback((from: string, to: string) => {
    const before = assetRef.current
    update(prev => renameState(prev, from, to), 'Rename state')
    if (before === assetRef.current) return
    if (graph?.kind === 'state' && graph.name === from) selectGraph({ kind: 'state', name: to.trim() })
    else if (graph?.kind === 'link' && graph.key.split('>').includes(from)) selectGraph(null)
  }, [update, graph])

  // The clip edited follows the clip list: a removed or renamed-away clip falls back to the default.
  useEffect(() => {
    if (!asset) return
    if (clip === null || !asset.set.clips.some(c => c.name === clip)) { selectClip(asset.set.defaultClip); selectFrames([]) }
  }, [asset, clip])

  const restart = useCallback(() => {
    const a = assetRef.current
    if (!a) return
    const p = playerRef.current
    if (view === 'states' && a.set.machine) resetSpritePreview(p, a.set)
    else { p.state = null; if (clip) startPreviewClip(p, a.set, clip) }
    p.fired.length = 0
    setPlaying(true)
  }, [view, clip])

  // Switching clip or view starts the preview over on what is now in front.
  useEffect(() => { restart() }, [view, clip]) // eslint-disable-line react-hooks/exhaustive-deps

  const setParam = useCallback((name: string, value: number | boolean) => {
    playerRef.current.params.values.set(name, value)
    setParamsVersion(v => v + 1)
  }, [])

  const save = useCallback(() => { if (assetRef.current) saveSpriteAnimAsset(assetRef.current) }, [saveSpriteAnimAsset])
  useEffect(() => {
    if (!tabId) return
    registerSpriteAnimApply({ tabId, apply: save })
    return () => registerSpriteAnimApply(null)
  }, [tabId, save, registerSpriteAnimApply])

  const tileset = useMemo(() => (asset?.tilesetId ? tilesets.find(t => t.id === asset.tilesetId) ?? null : null), [asset?.tilesetId, tilesets])

  const dirty = !!(tabId && dirtyTabs[tabId])
  const value = useMemo<SpriteAnimSession>(() => ({
    asset, tileset, update, dirty, save, renameClipTo, renameStateTo, view, setView, clip, selectClip, frames, selectFrames, graph, selectGraph,
    preview: { player: playerRef.current, playing, setPlaying, restart, paramsVersion, setParam },
  }), [asset, tileset, update, dirty, save, renameClipTo, renameStateTo, view, clip, frames, graph, playing, restart, paramsVersion, setParam])
  return <SpriteAnimContext.Provider value={value}>{children}</SpriteAnimContext.Provider>
}
