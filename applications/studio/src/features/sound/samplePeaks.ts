import { useEffect, useState } from 'react'
import { AudioManager } from 'cleo'
import { extractPeaks, type Peaks } from './waveform'

// Decoded peaks for a sample by id, shared by every small waveform (a Sound node's slot, a music stem's lane) and kept
// for the few most recently shown: decoding a file again for each inspector that opens would be the costly part.

const MAX = 12
const cache = new Map<string, Promise<Peaks | null>>()

/** The peaks of sample `id`, decoded once (the last few kept). Null when it has no bytes or cannot decode. */
export function samplePeaks(id: string): Promise<Peaks | null> {
  const hit = cache.get(id)
  if (hit) {
    cache.delete(id)
    cache.set(id, hit)
    return hit
  }
  const bytes = AudioManager.Instance.getSource(id)
  const job = bytes ? extractPeaks(bytes.bytes) : Promise.resolve(null)
  cache.set(id, job)
  while (cache.size > MAX) cache.delete(cache.keys().next().value as string)
  return job
}

/** Forget a sample's peaks (its audio was replaced). */
export function forgetSamplePeaks(id: string): void { cache.delete(id) }

export function useSamplePeaks(id: string | null | undefined): Peaks | null {
  const [peaks, setPeaks] = useState<Peaks | null>(null)
  useEffect(() => {
    setPeaks(null)
    if (!id) return
    let cancelled = false
    void samplePeaks(id).then(p => { if (!cancelled) setPeaks(p) })
    return () => { cancelled = true }
  }, [id])
  return peaks
}
