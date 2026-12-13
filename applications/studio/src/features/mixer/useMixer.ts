import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioManager, defaultBus, parseMixerConfig } from 'cleo'
import type { BusConfig, MixerConfig } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'

/**
 * The project's mixer as the Mixer panel edits it: the authored config (ProjectSettings/audio.json) and one undo step
 * per edit. A slider drag passes `final` false until its release and coalesces into one step.
 */
export function useMixerEdit() {
  const { audioSettings, setAudioSettings } = useCleoEngine()
  const { push } = useHistory()
  const mixer = audioSettings.mixer
  // The config before the drag that is under way, so its whole run is one step.
  const dragFrom = useRef<MixerConfig | null>(null)

  const write = useCallback((next: MixerConfig) => {
    setAudioSettings(prev => ({ ...prev, mixer: next }))
  }, [setAudioSettings])

  const edit = useCallback((label: string, fn: (config: MixerConfig) => MixerConfig, final = true) => {
    const before = dragFrom.current ?? mixer
    const after = parseMixerConfig(fn(structuredClone(mixer)))
    write(after)
    if (!final) { dragFrom.current = before; return }
    dragFrom.current = null
    push({ label, undo: () => write(before), redo: () => write(after) })
  }, [mixer, write, push])

  /** Change one bus. */
  const editBus = useCallback((id: string, label: string, fn: (bus: BusConfig) => void, final = true) =>
    edit(label, config => {
      const bus = config.buses.find(b => b.id === id)
      if (bus) fn(bus)
      return config
    }, final), [edit])

  /** A new bus (or aux), with an id made from its name that no bus has. */
  const addBus = useCallback((kind: 'bus' | 'aux') => {
    const base = kind === 'aux' ? 'aux' : 'bus'
    let n = 1
    while (mixer.buses.some(b => b.id === `${base}-${n}`)) n++
    const id = `${base}-${n}`
    edit(kind === 'aux' ? 'Add aux' : 'Add bus', config => ({
      ...config,
      buses: [...config.buses, defaultBus(id, { kind, name: `${kind === 'aux' ? 'Aux' : 'Bus'} ${n}` })],
    }))
    return id
  }, [mixer, edit])

  const removeBus = useCallback((id: string) => edit('Delete bus', config => ({
    ...config,
    buses: config.buses
      .filter(b => b.id !== id)
      // What fed it feeds master instead; sends to it go.
      .map(b => ({ ...b, output: b.output === id ? 'master' : b.output, sends: b.sends.filter(s => s.to !== id) })),
    ducking: config.ducking.filter(r => r.trigger !== id && r.target !== id),
  })), [edit])

  return { mixer, edit, editBus, addBus, removeBus }
}

/** A bus's live values, as the running mixer plays them (a script or a snapshot may have moved them). */
export interface LiveBus { volume: number; muted: boolean; solo: boolean; soloMuted: boolean; duckDb: number; sends: Record<string, number> }

/**
 * The running mixer's live values, read every `ms` (a fader a script moves shows it), and the solo, which lives there
 * only (an audition, never saved).
 */
export function useLiveMixer(ids: readonly string[], ms = 200): { live: Record<string, LiveBus>; refresh: () => void } {
  const [live, setLive] = useState<Record<string, LiveBus>>({})
  const key = ids.join('|')
  const readRef = useRef<() => void>(() => {})
  useEffect(() => {
    const read = () => {
      const mixer = AudioManager.Instance.mixer
      const out: Record<string, LiveBus> = {}
      for (const id of ids) {
        const bus = mixer.config.buses.find(b => b.id === id)
        const sends: Record<string, number> = {}
        for (const s of bus?.sends ?? []) sends[s.to] = mixer.effectiveSend(id, s.to)
        const duck = mixer.duckGain(id)
        out[id] = {
          volume: mixer.effectiveVolume(id), muted: mixer.effectiveMuted(id), solo: mixer.soloed(id), soloMuted: mixer.soloMutedBy(id),
          duckDb: duck > 0 ? 20 * Math.log10(duck) : -80, sends,
        }
      }
      setLive(prev => (JSON.stringify(prev) === JSON.stringify(out) ? prev : out))
    }
    readRef.current = read
    read()
    const timer = setInterval(read, ms)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms])
  const refresh = useCallback(() => readRef.current(), [])
  return { live, refresh }
}
