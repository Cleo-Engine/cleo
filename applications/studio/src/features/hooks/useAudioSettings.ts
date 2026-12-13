import { useEffect, useRef, useState } from 'react'
import { AudioManager, defaultAudioProjectSettings, parseAudioProjectSettings } from 'cleo'
import type { AudioProjectSettings } from 'cleo'
import { idbGet } from '@cleo/app-kit/utils/idb'
import { audioSettingsKey } from '../../utils/storageKeys'
import { usePersistedLibrary } from '../persistLibrary'

/**
 * The project's audio settings (ProjectSettings/audio.json: the mixer, the spatial budget), held the way the input
 * map is: project-wide, under its own key, persisted on change, and pushed into the running engine at once, so a fader
 * moved in the Mixer panel is heard on the next frame, in Studio and in Play alike.
 */
export function useAudioSettings(): {
  audioSettings: AudioProjectSettings
  setAudioSettings: React.Dispatch<React.SetStateAction<AudioProjectSettings>>
} {
  const [audioSettings, setAudioSettings] = useState<AudioProjectSettings>(() => defaultAudioProjectSettings())
  const loadedRef = useRef(false)
  useEffect(() => {
    (async () => {
      try {
        const stored = await idbGet<AudioProjectSettings>(audioSettingsKey())
        setAudioSettings(parseAudioProjectSettings(stored))
      } catch (e) { console.warn('Failed to load the audio settings:', e) }
      finally { loadedRef.current = true }
    })()
  }, [])
  usePersistedLibrary(audioSettingsKey(), audioSettings, loadedRef)
  useEffect(() => { AudioManager.Instance.configure(audioSettings) }, [audioSettings])
  return { audioSettings, setAudioSettings }
}
