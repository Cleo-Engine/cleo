import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioManager, ClickScheduler, MusicPlayer, Rhythm, parseMusic, tempoMap } from 'cleo'
import type { MusicChart, MusicData } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { MusicAsset } from '../../utils/musicAssets'
import { addNote, noteKey, setNoteLength } from './chartEdit'
import { beatOfPress, holdLength, laneOfKey } from './recordNotes'
import { previewTicks } from './previewClicks'

// The music tab's working copy: edited here (every change an undo step; drags coalesce), saved back into the library by
// Ctrl+S, which re-embeds it into the Music nodes that link it. A preview player plays the working copy as it is,
// whatever the scene's sound setting, so a section, a move or a stinger can be heard while it is being shaped. The
// chart being edited is picked here too, with the preview's metronome and assist ticks and recording by playing along.

/**
 * What is selected in the arrangement, for the Properties cards. Notes by their keys (`beat:lane`), event-track events
 * by theirs (eventEdit.ts: track, beat and name).
 */
export type MusicSelection =
  | { kind: 'section'; id: string }
  | { kind: 'stem'; id: string }
  | { kind: 'stinger'; id: string }
  | { kind: 'note'; keys: string[] }
  | { kind: 'event'; keys: string[] }
  | null

/** The divisions of a beat notes snap to: whole beats to eighths of a beat (32nd notes in 4/4), triplets too. */
export const SNAP_DIVISIONS = [1, 2, 3, 4, 6, 8] as const

export interface MusicSession {
  asset: MusicAsset | null
  music: MusicData | null
  /** Change the song (an undo step; drags pass `coalesce` with a key of their own). */
  edit: (change: (m: MusicData) => MusicData, opts?: { label?: string; coalesce?: string }) => void
  rename: (name: string) => void
  selection: MusicSelection
  select: (s: MusicSelection) => void
  /** The chart being edited (its id; the song's first when none is chosen), and it. */
  chartId: string | null
  chart: MusicChart | null
  setChartId: (id: string | null) => void
  /** Notes snap to 1/`snap` of a beat. */
  snap: number
  setSnap: (division: number) => void
  /** The preview: play from a section (or the start), move, stop, a stinger, the intensity. */
  preview: {
    playing: boolean
    play: (section?: string) => void
    /** Play from song seconds `t` (a click on the ruler). */
    playFrom: (t: number) => void
    goTo: (section: string) => void
    stop: () => void
    stinger: (name: string) => void
    intensity: number
    setIntensity: (v: number) => void
    /** Song seconds (from bar 1) heard now, or null when silent: the arrangement's playhead. */
    songTime: () => number | null
    /** The section heard now, '' when silent. */
    section: () => string
    /** A tick on every beat, and on every note of the chart, while it plays. */
    metronome: boolean
    setMetronome: (on: boolean) => void
    assist: boolean
    setAssist: (on: boolean) => void
    /** Keys 1-9 add notes to the chart's lanes where they are heard, while it plays. */
    recording: boolean
    setRecording: (on: boolean) => void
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
  const [chartPick, setChartId] = useState<string | null>(null)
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
    setChartId(null)
  }, [editingMusicId, musicAssets])

  const charts = asset?.music.charts ?? []
  const chart = charts.find(c => c.id === chartPick) ?? charts[0] ?? null
  const chartRef = useRef<MusicChart | null>(null)
  chartRef.current = chart

  const tabId = activeTab.kind === 'music' ? activeTab.id : null
  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'music-edit') }, [tabId, markTabDirty])

  // ---- The preview ------------------------------------------------------------------------------
  const playerRef = useRef<MusicPlayer | null>(null)
  const clicksRef = useRef<ClickScheduler | null>(null)
  const [playing, setPlaying] = useState(false)
  const [intensity, setIntensityState] = useState(1)
  const [metronome, setMetronome] = useState(false)
  const [assist, setAssist] = useState(false)
  const [recording, setRecording] = useState(false)
  const ticksRef = useRef({ metronome, assist })
  ticksRef.current = { metronome, assist }

  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      const p = playerRef.current, a = assetRef.current
      if (p) {
        p.update()
        if (!p.isPlaying) setPlaying(false)
        // The metronome and assist ticks a moment ahead, on the preview's own playback.
        const ctx = AudioManager.Instance.musicHost().ctx()
        const want = ticksRef.current
        if (ctx && a && (want.metronome || want.assist)) {
          const clicks = clicksRef.current ??= new ClickScheduler({
            ctx: () => AudioManager.Instance.musicHost().ctx(), output: () => AudioManager.Instance.mixer.inputFor('sfx'),
          })
          const now = ctx.currentTime
          const keep = new Set<string>()
          for (const t of previewTicks(a.music, p.timeline(now, now + 0.3), now, now + 0.3, { ...want, chart: chartRef.current })) {
            keep.add(t.key)
            clicks.schedule(t.key, t.at, { accent: t.accent, volume: t.key.startsWith('n.') ? 0.8 : 0.5 })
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

  // ---- Recording: keys 1-9 while the preview plays add notes where they are heard ---------------
  // A take (from recording on, or the preview starting, to either ending) is one undo step.
  useEffect(() => {
    if (!recording || !playing) return
    const before = assetRef.current
    let recorded = false
    const change = (fn: (m: MusicData) => MusicData) => {
      const a = assetRef.current
      if (!a) return
      const next = { ...a, music: parseMusic(fn(structuredClone(a.music))) }
      assetRef.current = next
      apply(next)
      recorded = true
    }
    const held = new Map<number, number>()     // lane -> the beat its key went down at
    const clockOf = () => {
      const p = playerRef.current, a = assetRef.current
      if (!p || !a) return null
      const map = tempoMap(a.music)
      const clock = AudioManager.Instance.clock
      return { ctxAtPerf: (ms: number) => clock.ctxAtPerf(ms), songTimeAt: (t: number) => p.songTimeAt(t), beatAtSeconds: (t: number) => map.beatAtSeconds(t) }
    }
    const onDown = (e: KeyboardEvent) => {
      const c = chartRef.current, clock = clockOf()
      if (!c || !clock || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const lane = laneOfKey(e.code, c.lanes.length)
      if (lane < 0) return
      e.preventDefault()
      const beat = beatOfPress(clock, e.timeStamp, Rhythm.audioOffset, snap)
      if (beat === null) return
      held.set(lane, beat)
      change(m => addNote(m, c.id, { beat, lane }))
    }
    const onUp = (e: KeyboardEvent) => {
      const c = chartRef.current, clock = clockOf()
      if (!c || !clock) return
      const lane = laneOfKey(e.code, c.lanes.length)
      const start = held.get(lane)
      if (lane < 0 || start === undefined) return
      held.delete(lane)
      const length = holdLength(start, beatOfPress(clock, e.timeStamp, Rhythm.audioOffset, snap), snap)
      if (length > 0) change(m => setNoteLength(m, c.id, noteKey({ beat: start, lane }), length))
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      const after = assetRef.current
      if (recorded && before && after && after !== before) push({ label: 'Record notes', undo: () => apply(before), redo: () => apply(after) })
    }
  }, [recording, playing, snap, apply, push])

  const preview = useMemo<MusicSession['preview']>(() => ({
    playing, intensity, metronome, assist, recording, setMetronome, setAssist, setRecording,
    play: section => { const p = ensurePlayer(); if (!p) return; p.stop(0.05); p.play(section ?? null); setPlaying(true) },
    playFrom: t => { const p = ensurePlayer(); if (!p) return; p.playFrom(t); setPlaying(true) },
    goTo: section => { const p = ensurePlayer(); if (!p) return; if (p.isPlaying) p.goTo(section); else { p.play(section); setPlaying(true) } },
    stop: () => { playerRef.current?.stop(0.4); clicksRef.current?.stopAll(); setPlaying(false) },
    stinger: name => { const p = ensurePlayer(); p?.stinger(name) },
    setIntensity: v => { setIntensityState(v); if (playerRef.current) playerRef.current.intensity = v },
    // The song's time as heard: continuous across a loop going round, where the section's own clock starts over.
    songTime: () => {
      const p = playerRef.current
      return p && p.isPlaying ? p.songTime : null
    },
    section: () => playerRef.current?.section ?? '',
  }), [playing, intensity, metronome, assist, recording, ensurePlayer])

  const save = useCallback(() => { if (assetRef.current) saveMusicAsset(assetRef.current) }, [saveMusicAsset])
  useEffect(() => {
    if (!tabId) return
    registerMusicApply({ tabId, apply: save })
    return () => registerMusicApply(null)
  }, [tabId, save, registerMusicApply])

  const value = useMemo<MusicSession>(() => ({
    asset, music: asset?.music ?? null, edit, rename, selection, select,
    chartId: chart?.id ?? null, chart, setChartId, snap, setSnap, preview,
  }), [asset, edit, rename, selection, chart, snap, preview])
  return <MusicContext.Provider value={value}>{children}</MusicContext.Provider>
}
