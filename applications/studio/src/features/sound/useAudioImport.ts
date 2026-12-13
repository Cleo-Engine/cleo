import { useCallback, useRef } from 'react'
import { Logger } from 'cleo'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { useCleoEngine } from '../EngineContext'
import { AUDIO_IMPORT_STAGES, type AudioImportStage } from '../importStages'
import { extractPeaks } from './waveform'
import { cancelAudioImport, defaultAudioChoice, requestAudioImport, type AudioImportItem } from './audioImport'
import { importAudioFiles, type ImportedAudio } from './importAudio'

// Audio files into the project through the import window (AudioImportModal), as a model goes through its review: each
// is read and decoded, the window asks what it is for, and only then is anything made (importAudio.ts). The progress
// window shows every file, "Waiting for you" while the window is open; its Cancel closes the window and makes nothing.

/** Import `files` (audio) through the window; what each became, in order. Empty when the window is cancelled. */
export function useAudioImport(): (files: File[]) => Promise<ImportedAudio[]> {
  const engine = useCleoEngine()
  // Read fresh while the import runs: the libraries change as it adds to them.
  const latest = useRef(engine)
  latest.current = engine
  return useCallback(async (files: File[]) => {
    if (!files.length) return []
    const task = startTask({
      title: files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} sounds`,
      steps: files.map(f => ({ name: f.name, status: 'pending' as StepStatus, detail: 'Queued' })),
      cancellable: true,
      onCancel: () => cancelAudioImport(),
    })
    const setStage = (index: number, stage: AudioImportStage, detail?: string, error?: string) => {
      const s = AUDIO_IMPORT_STAGES[stage]
      task.setStep(index, { status: s.status, progress: s.progress, detail: detail ?? (s.status === 'running' || s.status === 'paused' ? s.label : undefined), error })
    }

    const items: AudioImportItem[] = []
    const rows: number[] = []
    for (let i = 0; i < files.length; i++) {
      setStage(i, 'reading')
      const file = files[i]
      const peaks = await extractPeaks(new Uint8Array(await file.arrayBuffer())).catch(() => null)
      if (!peaks) {
        // Still importable: howler may play what this browser will not decode to a buffer. The window says so.
        Logger.warn(`"${file.name}" could not be decoded here: no length, slices or first sound to read`, 'Studio')
      }
      items.push({ file, url: URL.createObjectURL(file), duration: peaks?.duration ?? 0, channels: peaks?.channels ?? 0, sampleRate: peaks?.sampleRate ?? 0, peaks })
      rows.push(i)
      setStage(i, 'review')
    }

    try {
      const choices = await requestAudioImport(items, defaultAudioChoice)
      if (!choices || task.cancelled) {
        rows.forEach(i => setStage(i, 'skipped', 'Cancelled at review'))
        Logger.log(`Import of ${files.length === 1 ? files[0].name : `${files.length} sounds`} cancelled`, 'Studio')
        return []
      }
      return await importAudioFiles(items, choices, {
        engine: () => latest.current,
        onStep: (i, stage, detail) => setStage(rows[i], stage, detail, stage === 'failed' ? detail : undefined),
      })
    } finally {
      items.forEach(item => URL.revokeObjectURL(item.url))
      task.finish()
    }
  }, [])
}
