import { useLayoutEffect, useRef, type RefObject } from 'react'
import { MOTION, motionEnabled } from './motion'

/**
 * A horizontal strip whose items glide instead of snapping when the list changes: a reordered item slides from its
 * old place to its new one, its neighbours make room, a closed item's neighbours close the gap, and a new item fades
 * in. Mark each item (a direct child of the container) with `data-flip-key`; pass the keys in display order.
 *
 * The items' layout positions are read after every commit (offsetLeft: unaffected by scrolling and by a glide still
 * playing), so the positions compared are always the ones on screen just before the change. A list replaced
 * wholesale (no key in common: another project) appears as it is.
 */
export function useFlipList(containerRef: RefObject<HTMLElement | null>, keys: readonly string[]): void {
  const last = useRef<{ signature: string; at: Map<string, number> } | null>(null)
  const signature = keys.join('\u0000')
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const items = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-flip-key]'))
    const at = new Map(items.map(item => [item.dataset.flipKey ?? '', item.offsetLeft]))
    const prev = last.current
    last.current = { signature, at }
    if (!prev || prev.signature === signature || !motionEnabled()) return
    if (![...at.keys()].some(k => prev.at.has(k))) return
    for (const item of items) {
      const key = item.dataset.flipKey ?? ''
      const was = prev.at.get(key)
      if (was === undefined) {
        item.animate([{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'scale(1)' }],
          { duration: MOTION.fadeMs, easing: MOTION.easing })
        continue
      }
      const dx = was - (at.get(key) ?? was)
      if (Math.abs(dx) < 0.5) continue
      item.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0px)' }],
        { duration: MOTION.ms, easing: MOTION.easing })
    }
  })
}
