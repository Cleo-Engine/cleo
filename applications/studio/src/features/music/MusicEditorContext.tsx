import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioManager, MusicPlayer, parseMusic, sectionStart } from 'cleo'
import type { MusicData } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { MusicAsset } from '../../utils/musicAssets'
import { ClickScheduler } from './clickScheduler'
import { metronomeTicks } from './previewClicks'
import { draftMap } from '../recovery/sessionDrafts'

// The music tab's working copy: edited here (every change an undo step; drags coalesce), saved back into the library by
// Ctrl+S, which re-embeds it into the Music nodes that link it. A preview player plays the working copy as it is,
// whatever the scene's sound setting, so a section, a move or a stinger can be heard while it is being shaped, with a
// metronome ticking its beats.
//
// The tab's unsaved mark says whether the working copy differs from what was saved: an edit that changes nothing (a drag
// let go where it began) leaves it alone, and one that brings the music back to the saved state (an undo) clears it.
// An unsaved working copy outlives the tab being left (another tab, a Play): coming back finds the edits.

/** What a working copy is compared by: its name and its music. */
const contentOf = (a: MusicAsset): string => JSON.stringify([a.name, a.music])

/**
 * What is selected in the arrangement, for the Properties cards. Event-track events by their keys (eventEdit.ts). Ctrl +
 * click picks several sections, or several tempo and meter changes: `ids` lists them all (the one the cards show among
 * them), and is absent while there is one.
 */
export type MusicSelection =
  | { kind: 'section'; id: string; ids?: string[] }
  | { kind: 'stem'; id: string }
  | { kind: 'stinger'; id: string }
  | { kind: 'event'; keys: string[] }
  /** A tempo change in the tempo lane, by its beat (0: the opening tempo); `ids` the lane's markers (`tempo:<beat>`, `meter:<bar>`). */
  | { kind: 'tempo'; beat: number; ids?: string[] }
  /** A meter change in the tempo lane, by its bar (1: the opening meter). */
  | { kind: 'meter'; bar: number; ids?: string[] }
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
  /** Events snap to 1/`snap` of a beat, while `snapOn`; off, they go anywhere (sections keep to whole bars). */
  snap: number
  setSnap: (division: number) => void
  snapOn: boolean
  setSnapOn: (on: boolean) => void
  /**
   * The preview: play from a section, the cursor or anywhere, pause and resume, move, stop, a stinger, the intensity.
   * The cursor is where Play starts and a pause holds: the transport's steps and the ruler move it.
   */
  preview: {
    playing: boolean
    paused: boolean
    play: (section?: string) => void
    /** Play from music seconds `t` (a click on the ruler). */
    playFrom: (t: number) => void
    /** Space: pause what plays, go on from a pause (or from the cursor, if it moved), else play from the cursor. */
    toggle: () => void
    pause: () => void
    /** Move the cursor to music seconds `t`: what plays goes on from there, a pause holds there. */
    seek: (t: number) => void
    /** The cursor (music seconds). */
    cursor: () => number
    goTo: (section: string) => void
    /** Fade out and stop; the cursor goes back to where the playback began. */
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
  const { markTabDirty, clearTabDirty, dirtyTabs, tabs } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<MusicAsset | null>(null)
  const assetRef = useRef<MusicAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  const [selection, select] = useState<MusicSelection>(null)
  const [snap, setSnap] = useState(4)
  const [snapOn, setSnapOn] = useState(true)

  const tabId = activeTab.kind === 'music' ? activeTab.id : null
  const dirtyRef = useRef(dirtyTabs)
  dirtyRef.current = dirtyTabs
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  /** Unsaved working copies by music id, so leaving the tab and coming back does not reload the library's copy. */
  // The tabs' drafts (recovery/sessionDrafts.ts), which crash recovery copies too.
  const workingCopiesRef = useRef(draftMap<MusicAsset>('music'))
  /** What each piece of music was when it was last read from the library or saved (contentOf), to tell an edit from none. */
  const savedRef = useRef(new Map<string, string>())

  // Adopt the tab's asset when the tab changes, never on a library change (a save rewrites the library). A tab still
  // marked unsaved gets its working copy back.
  useEffect(() => {
    if (!editingMusicId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingMusicId) return
    const found = musicAssets.find(m => m.id === editingMusicId)
    if (!found) return
    loadedIdRef.current = editingMusicId
    const unsaved = tabId && dirtyRef.current[tabId] ? workingCopiesRef.current.get(editingMusicId) : undefined
    const next = unsaved ?? { ...structuredClone(found), music: parseMusic(found.music) }
    if (!unsaved) { savedRef.current.set(next.id, contentOf(next)); workingCopiesRef.current.delete(next.id) }
    setAsset(next)
    select(null)
  }, [editingMusicId, musicAssets, tabId])

  // ---- The preview ------------------------------------------------------------------------------
  const playerRef = useRef<MusicPlayer | null>(null)
  const clicksRef = useRef<ClickScheduler | null>(null)
  const [playing, setPlaying] = useState(false)
  const [paused, setPaused] = useState(false)
  // Where Play starts and a pause holds; where the playback began, which Stop goes back to.
  const cursorRef = useRef(0)
  const startedRef = useRef(0)
  // The pause's own position, so a resume can tell a cursor moved meanwhile (play from there) from one left alone.
  const pausedAtRef = useRef<number | null>(null)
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
  useEffect(() => () => {
    playerRef.current?.dispose(); playerRef.current = null; clicksRef.current?.stopAll()
    setPaused(false); cursorRef.current = 0; startedRef.current = 0; pausedAtRef.current = null
  }, [editingMusicId])

  /**
   * Make `next` its music's working copy (an edit, an undo, a redo), and mark its tab unsaved, or saved again when it is
   * what was saved. The tab is found by the music, not by the tab on screen: an undo can reach music whose tab is not.
   */
  const apply = useCallback((next: MusicAsset) => {
    if (loadedIdRef.current === next.id) {
      assetRef.current = next
      setAsset(next)
      playerRef.current?.setData(next.music)
    }
    workingCopiesRef.current.set(next.id, next)
    const tab = tabsRef.current.find(t => t.kind === 'music' && t.musicId === next.id)
    if (!tab) return
    if (savedRef.current.get(next.id) === contentOf(next)) clearTabDirty(tab.id)
    else markTabDirty(tab.id, 'music-edit')
  }, [markTabDirty, clearTabDirty])

  const edit = useCallback((change: (m: MusicData) => MusicData, opts: { label?: string; coalesce?: string } = {}) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, music: parseMusic(change(structuredClone(before.music))) }
    // Nothing changed (a drag let go where it began, a field set to what it held): no undo step, no unsaved mark.
    if (JSON.stringify(after.music) === JSON.stringify(before.music)) return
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
    if (after.name === before.name) return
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

  const preview = useMemo<MusicSession['preview']>(() => {
    const playFrom = (t: number) => {
      const p = ensurePlayer(); if (!p) return
      const at = Math.max(0, t)
      p.playFrom(at); cursorRef.current = at; startedRef.current = at; pausedAtRef.current = null
      setPaused(false); setPlaying(true)
    }
    const pause = () => {
      const p = playerRef.current
      if (!p?.isPlaying) return
      p.pause()
      const at = p.pausedTime ?? p.musicTime ?? cursorRef.current
      cursorRef.current = at; pausedAtRef.current = at
      clicksRef.current?.stopAll(); setPlaying(false); setPaused(true)
    }
    const resume = () => {
      const p = playerRef.current
      if (!p || !p.isPaused) { playFrom(cursorRef.current); return }
      if (pausedAtRef.current !== null && Math.abs(pausedAtRef.current - cursorRef.current) > 1e-6) { playFrom(cursorRef.current); return }
      p.resume(); pausedAtRef.current = null; setPaused(false); setPlaying(true)
    }
    return {
      playing, paused, intensity, metronome, setMetronome,
      play: section => {
        const p = ensurePlayer(); if (!p) return
        p.stop(0.05); p.play(section ?? null)
        // The cursor at that section's start (the music's start section by default).
        const m = assetRef.current?.music
        const s = m ? (section ? m.sections.find(x => x.id === section || x.name === section) : m.sections.find(x => x.id === m.start) ?? m.sections[0]) : undefined
        const at = m && s ? sectionStart(m, s) : 0
        cursorRef.current = at; startedRef.current = at; pausedAtRef.current = null
        setPaused(false); setPlaying(true)
      },
      playFrom, pause,
      toggle: () => {
        const p = playerRef.current
        if (p?.isPlaying) pause()
        else resume()
      },
      seek: t => {
        const at = Math.max(0, t)
        const p = playerRef.current
        if (p?.isPlaying) { playFrom(at); return }
        cursorRef.current = at
      },
      cursor: () => cursorRef.current,
      goTo: section => { const p = ensurePlayer(); if (!p) return; if (p.isPlaying) p.goTo(section); else { p.play(section); setPaused(false); setPlaying(true) } },
      stop: () => {
        playerRef.current?.stop(0.4); clicksRef.current?.stopAll()
        cursorRef.current = startedRef.current; pausedAtRef.current = null
        setPaused(false); setPlaying(false)
      },
    stinger: name => { const p = ensurePlayer(); p?.stinger(name) },
    setIntensity: v => { setIntensityState(v); if (playerRef.current) playerRef.current.intensity = v },
      // The music's time as heard: continuous across a loop going round, where the section's own clock starts over.
      // Paused, where it holds.
      musicTime: () => {
        const p = playerRef.current
        if (p?.isPlaying) return p.musicTime
        return p?.isPaused ? cursorRef.current : null
      },
      section: () => playerRef.current?.section ?? '',
    }
  }, [playing, paused, intensity, metronome, ensurePlayer])

  const save = useCallback(() => {
    const a = assetRef.current
    if (!a) return
    savedRef.current.set(a.id, contentOf(a))
    workingCopiesRef.current.delete(a.id)
    saveMusicAsset(a)
  }, [saveMusicAsset])
  useEffect(() => {
    if (!tabId) return
    registerMusicApply({ tabId, apply: save })
    return () => registerMusicApply(null)
  }, [tabId, save, registerMusicApply])

  const value = useMemo<MusicSession>(() => ({
    asset, music: asset?.music ?? null, edit, rename, selection, select,
    snap, setSnap, snapOn, setSnapOn, preview,
  }), [asset, edit, rename, selection, snap, snapOn, preview])
  return <MusicContext.Provider value={value}>{children}</MusicContext.Provider>
}
