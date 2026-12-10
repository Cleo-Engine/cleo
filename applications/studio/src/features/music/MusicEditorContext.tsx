import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioManager, MusicPlayer, parseMusic } from 'cleo'
import type { MusicData } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { MusicAsset } from '../../utils/musicAssets'
import { ClickScheduler } from './clickScheduler'
import { metronomeTicks } from './previewClicks'

// The music tab's working copy: edited here (every change an undo step; drags coalesce), saved back into the library by
// Ctrl+S, which re-embeds it into the Music nodes that link it. A preview player plays the working copy as it is,
// whatever the scene's sound setting, so a section, a move or a stinger can be heard while it is being shaped, with a
// metronome ticking its beats.

/** What is selected in the arrangement, for the Properties cards. Event-track events by their keys (eventEdit.ts). */
export type MusicSelection =
  | { kind: 'section'; id: string }
  | { kind: 'stem'; id: string }
  | { kind: 'stinger'; id: string }
  | { kind: 'event'; keys: string[] }
  | null

/** The divisions of a beat events snap to: whole beats to eighths of a beat (32nd notes in 4/4), triplets too. */
export const SNAP_DIVISIONS = [1, 2, 3, 4, 6, 8] as const

export interface MusicSession {
  asset: MusicAsset | null
  music: MusicData | null
  /** Change the music (an undo step; drags pass `coalesce` with a key of their own). */
  edit: (change: (m: MusicData) => MusicData, opts?: { label?: string; coalesce?: string }) => void
  rename: (name: string) => void
  selection: MusicSelection
  select: (s: MusicSelection) => void
  /** Events snap to 1/`snap` of a beat. */
  snap: number
  setSnap: (division: number) => void
  /** The preview: play from a section (or the start), move, stop, a stinger, the intensity. */
  preview: {
    playing: boolean
    play: (section?: string) => void
    /** Play from music seconds `t` (a click on the ruler). */
    playFrom: (t: number) => void
    goTo: (section: string) => void
    stop: () => void
    stinger: (name: string) => void
    intensity: number
    setIntensity: (v: number) => void
    /** Music seconds (from bar 1) heard now, or null when silent: the arrangement's playhead. */
    musicTime: () => number | null
    /** The section heard now, '' when silent. */
    section: () => string
    /** A tick on every beat while it plays, the first of each bar higher. */
    metronome: boolean
    setMetronome: (on: boolean) => void
  }
}

const MusicContext = createContext<MusicSession | null>(null)

export function useMusic(): MusicSession {
  const ctx = useContext(MusicContext)
  if (!ctx) throw new Error('useMusic outside MusicEditorProvider')
  return ctx
}

export function MusicEditorProvider({ children }: { children: React.ReactNode }) {
  const { editingMusicId, musicAssets, saveMusicAsset, activeTab, registerMusicApply } = useCleoEngine()
  const { markTabDirty } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<MusicAsset | null>(null)
  const assetRef = useRef<MusicAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  const [selection, select] = useState<MusicSelection>(null)
  const [snap, setSnap] = useState(4)

  // Adopt the tab's asset when the tab changes, never on a library change (a save rewrites the library).
  useEffect(() => {
    if (!editingMusicId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingMusicId) return
    const found = musicAssets.find(m => m.id === editingMusicId)
    if (!found) return
    loadedIdRef.current = editingMusicId
    setAsset({ ...structuredClone(found), music: parseMusic(found.music) })
    select(null)
  }, [editingMusicId, musicAssets])

  const tabId = activeTab.kind === 'music' ? activeTab.id : null
  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'music-edit') }, [tabId, markTabDirty])

  // ---- The preview ------------------------------------------------------------------------------
  const playerRef = useRef<MusicPlayer | null>(null)
  const clicksRef = useRef<ClickScheduler | null>(null)
  const [playing, setPlaying] = useState(false)
  const [intensity, setIntensityState] = useState(1)
  const [metronome, setMetronome] = useState(false)
  const metronomeRef = useRef(metronome)
  metronomeRef.current = metronome

  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      const p = playerRef.current, a = assetRef.current
      if (p) {
        p.update()
        if (!p.isPlaying) setPlaying(false)
        // The metronome's ticks a moment ahead, on the preview's own playback.
        const ctx = AudioManager.Instance.musicHost().ctx()
        if (ctx && a && metronomeRef.current) {
          const clicks = clicksRef.current ??= new ClickScheduler({
            ctx: () => AudioManager.Instance.musicHost().ctx(), output: () => AudioManager.Instance.mixer.inputFor('sfx'),
          })
          const now = ctx.currentTime
          const keep = new Set<string>()
          for (const t of metronomeTicks(a.music, p.timeline(now, now + 0.3), now, now + 0.3)) {
            keep.add(t.key)
            clicks.schedule(t.key, t.at, { accent: t.accent, volume: 0.5 })
          }
          clicks.update(now, keep)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); clicksRef.current?.stopAll() }
  }, [playing])
  // A tab switch or close stops it.
  useEffect(() => () => { playerRef.current?.dispose(); playerRef.current = null; clicksRef.current?.stopAll() }, [editingMusicId])

  const apply = useCallback((next: MusicAsset) => {
    setAsset(next)
    playerRef.current?.setData(next.music)
    dirty()
  }, [dirty])

  const edit = useCallback((change: (m: MusicData) => MusicData, opts: { label?: string; coalesce?: string } = {}) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, music: parseMusic(change(structuredClone(before.music))) }
    apply(after)
    push({
      label: opts.label ?? 'Music',
      undo: () => apply(before),
      redo: () => apply(after),
      ...(opts.coalesce ? { coalesceKey: `music:${before.id}:${opts.coalesce}` } : {}),
    })
  }, [apply, push])

  const rename = useCallback((name: string) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, name: name || 'Music' }
    apply(after)
    push({ label: 'Rename', undo: () => apply(before), redo: () => apply(after), coalesceKey: `music:${before.id}:name` })
  }, [apply, push])

  const ensurePlayer = useCallback((): MusicPlayer | null => {
    const a = assetRef.current
    if (!a) return null
    if (!playerRef.current) playerRef.current = new MusicPlayer(a.music, AudioManager.Instance.musicHost(), a.name, null)
    playerRef.current.intensity = intensity
    return playerRef.current
  }, [intensity])

  const preview = useMemo<MusicSession['preview']>(() => ({
    playing, intensity, metronome, setMetronome,
    play: section => { const p = ensurePlayer(); if (!p) return; p.stop(0.05); p.play(section ?? null); setPlaying(true) },
    playFrom: t => { const p = ensurePlayer(); if (!p) return; p.playFrom(t); setPlaying(true) },
    goTo: section => { const p = ensurePlayer(); if (!p) return; if (p.isPlaying) p.goTo(section); else { p.play(section); setPlaying(true) } },
    stop: () => { playerRef.current?.stop(0.4); clicksRef.current?.stopAll(); setPlaying(false) },
    stinger: name => { const p = ensurePlayer(); p?.stinger(name) },
    setIntensity: v => { setIntensityState(v); if (playerRef.current) playerRef.current.intensity = v },
    // The music's time as heard: continuous across a loop going round, where the section's own clock starts over.
    musicTime: () => {
      const p = playerRef.current
      return p && p.isPlaying ? p.musicTime : null
    },
    section: () => playerRef.current?.section ?? '',
  }), [playing, intensity, metronome, ensurePlayer])

  const save = useCallback(() => { if (assetRef.current) saveMusicAsset(assetRef.current) }, [saveMusicAsset])
  useEffect(() => {
    if (!tabId) return
    registerMusicApply({ tabId, apply: save })
    return () => registerMusicApply(null)
  }, [tabId, save, registerMusicApply])

  const value = useMemo<MusicSession>(() => ({
    asset, music: asset?.music ?? null, edit, rename, selection, select,
    snap, setSnap, preview,
  }), [asset, edit, rename, selection, snap, preview])
  return <MusicContext.Provider value={value}>{children}</MusicContext.Provider>
}
