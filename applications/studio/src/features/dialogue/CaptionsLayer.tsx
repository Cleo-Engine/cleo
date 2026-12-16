import { useEffect, useRef } from 'react'
import { captionStore, loadPlayerPrefs, mountCaptions } from 'cleo'

// The application's captions over the viewport while it plays: the engine's own overlay
// (core/screens/captionsOverlay.ts), as the published player shows it, with the player's caption choice read from
// Play's save storage first.

export default function CaptionsLayer() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    void loadPlayerPrefs()
    const off = mountCaptions(el)
    return () => { off(); captionStore.clear() }
  }, [])
  return <div ref={ref} className='pointer-events-none absolute inset-0' />
}
