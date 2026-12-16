import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioManager } from 'cleo'
import type { SoundSettings } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import { withSoundSource } from '../../utils/soundSamples'
import type { SoundSampleAsset, SoundSource } from '../../utils/soundSamples'
import { buildAudioSourceAsset } from '../../utils/audioSources'
import type { AudioSourceAsset } from '../../utils/audioSources'
import { putAudio } from '../../utils/audioStore'
import { extractPeaks } from './waveform'
import { forgetSamplePeaks } from './samplePeaks'
import type { Peaks } from './waveform'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

// The sound editing session: one working copy of the open sample, shared by the timeline in the viewport slot and
// the settings in Properties. The direct twin of TextureProvider.
//
// It wraps the whole dock (Editor.tsx) so either panel can be dragged anywhere without tying the working copy to one
// panel's mount.
//
// IT ALSO OWNS THE PREVIEW VOICE, the cursor and the selection. Only one sample previews at a time and only from
// this tab, so the voice belongs to the session rather than to either panel — a panel that unmounts mid-playback must
// not leave a note sounding, and both panels need to see the same playhead.
//
// Every edit is an undo step on the tab's history; a slider drag (`coalesce`) is one step for the whole drag.

export type TimeRange = { start: number; end: number }

type SoundContextValue = {
  /** The working copy, or null when no sound tab is active. */
  asset: SoundSampleAsset | null
  /** The audio source behind it, when it has one. Null for a runtime sample. */
  source: AudioSourceAsset | null
  /** The decoded sound: its envelope, peak pyramid and samples; null while decoding or when it cannot decode. */
  peaks: Peaks | null
  /**
   * Patch the playback settings, mark the tab dirty, retune the LIVE sound so the preview follows, and record an undo
   * step labelled `label` (`coalesce`: merge with the last step of the same fields, a slider drag).
   */
  patch: (p: Partial<SoundSettings>, opts?: { label?: string; coalesce?: boolean }) => void
  rename: (name: string) => void
  /** Re-point the sample at another audio source. */
  setSource: (source: SoundSource) => void
  /** Read `file` into a new audio source and make it the one this sample plays, its settings kept. */
  replaceFile: (file: File) => Promise<void>
  save: () => void
  dirty: boolean

  // Transport
  playing: boolean
  /** Playhead in seconds. Polled off the live voice while playing. */
  position: number
  /** The playing voice's playhead now, read on demand (a playhead drawn every frame). Null when stopped. */
  readPosition: () => number | null
  duration: number
  /** Play from the selection's start (stopping at its end), else from the cursor. */
  play: () => void
  /** Play one slice of the sample by its name (its own start and end), as a Sound node playing it would. */
  playSlice: (name: string) => void
  /** The slice chosen in the panel and on the timeline (a click on either picks it), by name: the last one chosen. */
  chosenSlice: string | null
  /** Choose one slice alone, or none. */
  chooseSlice: (name: string | null) => void
  /** Every slice chosen (Ctrl + click on the timeline chooses several), by name; the last is `chosenSlice`. */
  chosenSlices: readonly string[]
  chooseSlices: (names: readonly string[]) => void
  stop: () => void
  pause: () => void
  /** Where play starts, seconds. */
  cursor: number
  setCursor: (t: number) => void
  /** A span of the file picked on the timeline: what plays, and what a new slice or loop region takes. */
  selection: TimeRange | null
  setSelection: (range: TimeRange | null) => void
}

const SoundContext = createContext<SoundContextValue | null>(null)

export function useSound(): SoundContextValue {
  const ctx = useContext(SoundContext)
  if (!ctx) throw new Error('useSound must be used within a SoundProvider')
  return ctx
}

export function SoundProvider({ children }: { children: React.ReactNode }) {
  const {
    editingSoundId, soundSamples, audioSources, saveSoundSample, previewSoundSettings, activeTab,
    registerSoundApply, updateAudioSource, addAudioSource,
  } = useCleoEngine()
  const { markTabDirty, dirtyTabs } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<SoundSampleAsset | null>(null)
  const assetRef = useRef<SoundSampleAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  // Bumped when the sample's audio is replaced, so the decode runs again for the same sample id.
  const [audioVersion, setAudioVersion] = useState(0)

  // Adopt the tab's asset when it changes. Guarded on the id rather than on the library array, so saving —
  // which rewrites the library — does not discard the working copy still being edited.
  useEffect(() => {
    if (!editingSoundId) {
      loadedIdRef.current = null
      setAsset(null)
      return
    }
    if (loadedIdRef.current === editingSoundId) return
    const found = soundSamples.find(s => s.id === editingSoundId)
    if (!found) return
    loadedIdRef.current = editingSoundId
    // Its unsaved working copy when it has one (left by a tab switch, or brought back after a crash), which the
    // live sample follows as well: after a crash it still plays as saved.
    let fresh = false
    const adopted = adoptDraft('soundSample', editingSoundId, () => { fresh = true; return structuredClone(found) })
    if (!fresh) previewSoundSettings(adopted)
    setAsset(adopted)
  }, [editingSoundId, soundSamples])
  useSessionDraft('soundSample', asset?.id, asset)

  const tabId = activeTab.kind === 'soundSample' ? activeTab.id : null

  const source = useMemo(() => {
    if (!asset) return null
    const id = asset.source.kind === 'audio' ? asset.source.audioId : undefined
    return id ? audioSources.find(a => a.id === id) ?? null : null
  }, [asset, audioSources])

  // ---- Waveform ---------------------------------------------------------------------------------

  const [peaks, setPeaks] = useState<Peaks | null>(null)
  const sampleId = asset?.id ?? null

  useEffect(() => {
    setPeaks(null)
    if (!sampleId) return
    const bytes = AudioManager.Instance.getSource(sampleId)
    if (!bytes) return

    // Guarded against the tab switching mid-decode: a stale result must not overwrite the new sample's.
    let cancelled = false
    void extractPeaks(bytes.bytes).then(result => {
      if (cancelled) return
      setPeaks(result)
    })
    return () => { cancelled = true }
  }, [sampleId, audioVersion])

  // Backfill the audio source's decoded properties, which the reconciler could not know. Runs off the
  // decode we already paid for rather than triggering a second one.
  const sourceId = source?.id
  const sourceNeedsInfo = !!source && !source.duration
  useEffect(() => {
    if (!peaks || !sourceId || !sourceNeedsInfo) return
    const record = audioSources.find(a => a.id === sourceId)
    if (!record) return
    updateAudioSource(sourceId, {
      ...record,
      duration: peaks.duration,
      sampleRate: peaks.sampleRate,
      channels: peaks.channels,
    })
  }, [peaks, sourceId, sourceNeedsInfo, audioSources, updateAudioSource])

  // ---- Editing ----------------------------------------------------------------------------------

  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'sound-edit') }, [tabId, markTabDirty])

  /** Put `settings` on the working copy and the live sound, as an edit or as an undo/redo. */
  const applySettings = useCallback((settings: SoundSettings) => {
    setAsset(prev => {
      if (!prev) return prev
      const next = { ...prev, settings }
      // Straight to howler, before the save. Volume, filter cutoff and reverb mix are things you cannot
      // judge from a form field, so the preview has to follow the control rather than the commit.
      previewSoundSettings(next)
      return next
    })
    dirty()
  }, [previewSoundSettings, dirty])

  const patch = useCallback((p: Partial<SoundSettings>, opts: { label?: string; coalesce?: boolean } = {}) => {
    const prev = assetRef.current
    if (!prev) return
    const before = prev.settings
    const after = { ...before, ...p }
    applySettings(after)
    const keys = Object.keys(p).sort().join(',')
    push({
      label: opts.label ?? `Sound ${keys}`,
      undo: () => applySettings(before),
      redo: () => applySettings(after),
      ...(opts.coalesce ? { coalesceKey: `sound:${prev.id}:${keys}` } : {}),
    })
  }, [applySettings, push])

  const rename = useCallback((name: string) => {
    setAsset(prev => (prev ? { ...prev, name } : prev))
    dirty()
  }, [dirty])

  const setSource = useCallback((next: SoundSource) => {
    // withSoundSource, not a spread: the duplicated `audioIds` the reference walkers scan have to be
    // re-derived, or a bundle ships the bytes of the file this sample no longer reads.
    setAsset(prev => (prev ? withSoundSource(prev, next) : prev))
    dirty()
  }, [dirty])

  const replaceFile = useCallback(async (file: File) => {
    const current = assetRef.current
    if (!current) return
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mime = file.type || 'audio/mpeg'
    const record = buildAudioSourceAsset({ mime, name: file.name.replace(/\.[^.]+$/, ''), byteSize: bytes.byteLength, origin: 'upload' })
    await putAudio([{ id: record.id, blob: new Blob([bytes as unknown as BlobPart], { type: mime }), mime }])
    addAudioSource(record)
    // The live sound is rebuilt on the new bytes under the sample's own id, so every node playing it hears the new file.
    AudioManager.Instance.addSoundFromBytes(bytes, mime, current.settings, current.id)
    forgetSamplePeaks(current.id)
    setSource({ kind: 'audio', audioId: record.id })
    setAudioVersion(v => v + 1)
  }, [addAudioSource, setSource])

  const save = useCallback(() => { if (asset) saveSoundSample(asset) }, [asset, saveSoundSample])

  // Hand the save back to EngineContext so Ctrl+S, Save All and the close-tab prompt can reach the working
  // copy — they only know tab ids.
  useEffect(() => {
    if (!tabId) return
    registerSoundApply({ tabId, apply: save })
    return () => registerSoundApply(null)
  }, [tabId, save, registerSoundApply])

  // ---- Transport --------------------------------------------------------------------------------

  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [chosenSlices, setChosenSlices] = useState<readonly string[]>([])
  const chosenSlice = chosenSlices[chosenSlices.length - 1] ?? null
  const chooseSlice = useCallback((name: string | null) => setChosenSlices(name ? [name] : []), [])
  const chooseSlices = useCallback((names: readonly string[]) => setChosenSlices([...new Set(names)]), [])
  const [cursor, setCursorState] = useState(0)
  const [selection, setSelection] = useState<TimeRange | null>(null)
  useEffect(() => { setChosenSlices([]); setCursorState(0); setSelection(null) }, [sampleId])
  const voiceRef = useRef<number | null>(null)
  const stopTimer = useRef<number | null>(null)

  const clearStopTimer = () => { if (stopTimer.current !== null) { window.clearTimeout(stopTimer.current); stopTimer.current = null } }

  const stop = useCallback(() => {
    clearStopTimer()
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (sound && voiceRef.current !== null) sound.stop(voiceRef.current)
    voiceRef.current = null
    setPlaying(false)
    setPosition(0)
  }, [sampleId])

  const play = useCallback(() => {
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (!sound) return
    clearStopTimer()
    if (voiceRef.current !== null) sound.stop(voiceRef.current)
    const voice = sound.play()
    if (voice === null) return
    const from = selection ? selection.start : cursor
    if (from > 0) sound.seekVoice(voice, from)
    // A selection plays once, from its start to its end.
    if (selection && selection.end > selection.start) {
      sound.setVoiceLoop(voice, false)
      const rate = sound.settings.rate || 1
      stopTimer.current = window.setTimeout(() => {
        if (voiceRef.current === voice) { sound.stopVoice(voice, 0.01); voiceRef.current = null; setPlaying(false) }
      }, ((selection.end - selection.start) / rate) * 1000)
    }
    voiceRef.current = voice
    setPlaying(true)
  }, [sampleId, cursor, selection])

  const playSlice = useCallback((name: string) => {
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (!sound) return
    clearStopTimer()
    if (voiceRef.current !== null) sound.stop(voiceRef.current)
    const voice = sound.play(name)
    if (voice === null) return
    sound.fadeSliceEnd(voice, name)
    voiceRef.current = voice
    setPlaying(true)
  }, [sampleId])

  const pause = useCallback(() => {
    clearStopTimer()
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (sound && voiceRef.current !== null) {
      // Paused is stopped with the cursor where it got to: Play carries on from there.
      setCursorState(sound.seek(voiceRef.current))
      sound.stop(voiceRef.current)
    }
    voiceRef.current = null
    setPlaying(false)
  }, [sampleId])

  const setCursor = useCallback((t: number) => setCursorState(Math.max(0, t)), [])

  const readPosition = useCallback((): number | null => {
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (!sound || voiceRef.current === null) return null
    return sound.seek(voiceRef.current)
  }, [sampleId])

  // Poll the playhead. An interval rather than rAF: this drives the readouts at ~30 Hz; the timeline draws its
  // own playhead every frame from readPosition.
  useEffect(() => {
    if (!playing || !sampleId) return
    const timer = window.setInterval(() => {
      const sound = AudioManager.Instance.getSound(sampleId)
      if (!sound || voiceRef.current === null) return
      // A one-shot ends on its own; notice and reset rather than leaving the button stuck on "playing".
      if (!sound.isPlaying(voiceRef.current)) {
        voiceRef.current = null
        setPlaying(false)
        setPosition(0)
        return
      }
      setPosition(sound.seek(voiceRef.current))
    }, 33)
    return () => window.clearInterval(timer)
  }, [playing, sampleId])

  // Never leave a preview sounding after the tab closes or the sample changes.
  useEffect(() => () => {
    clearStopTimer()
    const sound = sampleId ? AudioManager.Instance.getSound(sampleId) : undefined
    if (sound && voiceRef.current !== null) sound.stop(voiceRef.current)
    voiceRef.current = null
  }, [sampleId])

  const duration = peaks?.duration
    ?? (sampleId ? AudioManager.Instance.getSound(sampleId)?.duration ?? 0 : 0)

  const value = useMemo<SoundContextValue>(() => ({
    asset, source, peaks, patch, rename, setSource, replaceFile, save,
    dirty: !!(tabId && dirtyTabs[tabId]),
    playing, position, readPosition, duration, play, playSlice, stop, pause, chosenSlice, chooseSlice, chosenSlices, chooseSlices,
    cursor, setCursor, selection, setSelection,
  }), [asset, source, peaks, patch, rename, setSource, replaceFile, save, tabId, dirtyTabs,
       playing, position, readPosition, duration, play, playSlice, stop, pause, chosenSlice, chooseSlice, chosenSlices, chooseSlices,
       cursor, setCursor, selection])

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>
}
