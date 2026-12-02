import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from 'dockview-react'
import {
  FLIP_IDENTITY, MOTION, boxesDiffer, boxesOverlap, flipTransform, mapRect, motionEnabled, scaleBox, type Box,
} from '../ui/motion'

// Docking that glides instead of snapping.
//
// dockview rearranges its DOM in one go when a panel is dropped (docked), floated (undocked) or a group moved. Every
// such change by the user is bracketed by onWillMutateLayout / onDidMutateLayout, so the groups are measured just
// before, and once the new layout is in place each group's frame plays a FLIP from where it was: the neighbours slide
// and resize into their new cells, and the panel that moved settles out of the drop preview it was dropped on (a new
// floating window, which has no preview, grows in under the pointer). The animations are transforms on dockview's own
// frames, played through the Web Animations API, so the layout is final from the first frame and a panel's
// ResizeObserver (the viewport canvas) fires once, at the start, never mid-glide.
//
// A `renderer: 'always'` panel's content lives outside its group, in a `.dv-render-overlay` that dockview positions a
// frame or two after the change by measuring the group's content with getBoundingClientRect, which reads a glide's
// transform. So the overlay plays its group's motion mapped onto its content box, holds its final box for the length
// of the glide (an animation outranks dockview's inline styles), writes that box back when it ends, and dockview is
// asked to measure again once nothing moves.
//
// Switching tabs fades the new tab's content in. Programmatic layout (a mode's layout restored, Reset Layout, a
// panel focused by an event) never animates: only mutations whose origin is the user, and nothing while the host's
// `isSuppressed` says it is rearranging the dock itself, nor while the application's motion is off (ui/motion.ts).

export interface DockMotionOptions {
  /** True while the host rearranges the dock itself: nothing animates then. */
  isSuppressed?: () => boolean
}

/** The layout changes a user makes by dragging: a drop (move) and an undock (float). */
const ANIMATED_KINDS = new Set(['move', 'float'])
/** A drop preview older than this was not the one the panel was dropped on. */
const PREVIEW_FRESH_MS = 250
/** A new group with no preview to come out of grows out of this fraction of itself. */
const SETTLE_SCALE = 0.96
/** ... and fades up from this. */
const SETTLE_OPACITY = 0.5

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}
const hasArea = (b: Box) => b.width > 0 && b.height > 0

/** The element that carries a group's place: its floating window, else its grid cell. */
const frameOf = (group: DockviewGroupPanel): HTMLElement =>
  (group.element.closest('.dv-resize-container') ?? group.element.closest('.dv-view') ?? group.element) as HTMLElement

/** A `renderer: 'always'` panel's overlay (its content lives outside its group), else null. */
function overlayOf(panel: IDockviewPanel): HTMLElement | null {
  if (panel.api.renderer !== 'always') return null
  const host = panel.view.content.element.parentElement
  return host?.classList.contains('dv-render-overlay') ? host : null
}

/** Where dockview puts a group's content: the box a `renderer: 'always'` overlay is laid over. */
function contentBoxOf(group: DockviewGroupPanel): Box | null {
  const el = group.element.querySelector(':scope > .dv-content-container')
  return el ? boxOf(el) : null
}

/** The drop preview on screen: the anchored one (dndOverlayMounting 'absolute') or a group's own. */
function visiblePreview(): Box | null {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.dv-drop-target-anchor, .dv-drop-target-selection'))) {
    if (el.style.visibility === 'hidden' || el.classList.contains('dv-drop-target-anchor-container-changed')) continue
    const box = boxOf(el)
    if (hasArea(box)) return box
  }
  return null
}

interface Snapshot {
  /** Each group's frame, by its element (stable across moves, unlike the grid cell that holds it). */
  frames: Map<HTMLElement, Box>
  /** Each group's tab in front. */
  active: Map<HTMLElement, string | undefined>
  /** Panels the change moved (a drop; a float reports none). */
  moved: Set<string>
}

interface Playing {
  animation: Animation
  /** Run once when it ends, however it ends: what the glide held is made permanent. */
  settle?: () => void
}

const px = (n: number) => `${n}px`
const withOpacity = (opacity: number | undefined, to: number) => (opacity !== undefined ? { opacity: to } : {})

export function attachDockMotion(api: DockviewApi, options: DockMotionOptions = {}): { dispose(): void } {
  const running = new Set<Playing>()
  /** Each group's tab in front, as last seen: a tab switch is a change of it. */
  const active = new Map<HTMLElement, string | undefined>()
  let snapshot: Snapshot | null = null
  let mutating = 0
  let preview: { box: Box; at: number } | null = null
  let previewFrame = 0
  let passFrame = 0
  let disposed = false

  const quiet = () => !motionEnabled() || !!options.isSuppressed?.()

  const play = (el: HTMLElement, keyframes: Keyframe[], duration: number, easing: string, settle?: () => void) => {
    const entry: Playing = { animation: el.animate(keyframes, { duration, easing }), settle }
    running.add(entry)
    entry.animation.onfinish = () => {
      if (!running.delete(entry)) return
      if (entry.settle) { entry.settle(); overlaysMoved = true }
      if (running.size === 0 && overlaysMoved) { overlaysMoved = false; remeasure() }
    }
    entry.animation.oncancel = () => { running.delete(entry) }
  }
  const glide = (el: HTMLElement, from: Box, to: Box, opacity?: number) => play(el, [
    { transformOrigin: '0 0', transform: flipTransform(from, to), ...withOpacity(opacity, opacity ?? 1) },
    { transformOrigin: '0 0', transform: FLIP_IDENTITY, ...withOpacity(opacity, 1) },
  ], MOTION.ms, MOTION.easing)
  /** An overlay's share of its group's glide, holding (then writing back) the box dockview would give it. */
  const glideOverlay = (overlay: HTMLElement, final: Box, from: Box, opacity?: number) => {
    // dockview's frame of reference for the overlay's inline left/top, read off where it sits now.
    const now = boxOf(overlay)
    const originX = now.left - (parseFloat(overlay.style.left) || 0)
    const originY = now.top - (parseFloat(overlay.style.top) || 0)
    const at = { left: px(final.left - originX), top: px(final.top - originY), width: px(final.width), height: px(final.height) }
    play(overlay, [
      { ...at, transformOrigin: '0 0', transform: flipTransform(from, final), ...withOpacity(opacity, opacity ?? 1) },
      { ...at, transformOrigin: '0 0', transform: FLIP_IDENTITY, ...withOpacity(opacity, 1) },
    ], MOTION.ms, MOTION.easing, () => { Object.assign(overlay.style, at) })
  }
  const fadeIn = (panel: IDockviewPanel) =>
    play(overlayOf(panel) ?? panel.view.content.element, [{ opacity: 0 }, { opacity: 1 }], MOTION.fadeMs, 'ease-out')

  /** Once nothing moves, dockview positions its overlays again, now that no transform skews what it measures. */
  let remeasureFrame = 0
  let overlaysMoved = false
  const remeasure = () => {
    cancelAnimationFrame(remeasureFrame)
    remeasureFrame = requestAnimationFrame(() => {
      remeasureFrame = 0
      if (disposed || running.size) return
      try { api.layout(api.width, api.height, true) } catch { /* torn down */ }
    })
  }

  /** Jump every glide to its end: a new change is measured against the layout as it really is. */
  const finishAll = () => {
    for (const entry of [...running]) {
      running.delete(entry)
      entry.animation.finish()
      entry.settle?.()
    }
  }
  const recordActive = () => {
    active.clear()
    for (const g of api.groups) active.set(g.element, g.activePanel?.id)
  }

  const disposables = [
    // Where the drop preview is while a panel is dragged: dockview removes it before the drop lands.
    api.onWillShowOverlay(() => {
      if (previewFrame) return
      previewFrame = requestAnimationFrame(() => {
        previewFrame = 0
        const box = visiblePreview()
        if (box) preview = { box, at: performance.now() }
      })
    }),

    api.onDidMovePanel(e => { snapshot?.moved.add(e.panel.id) }),

    api.onWillMutateLayout(e => {
      mutating++
      snapshot = null
      if (!ANIMATED_KINDS.has(e.kind) || e.origin !== 'user' || quiet()) return
      cancelAnimationFrame(passFrame)
      passFrame = 0
      finishAll()
      const frames = new Map<HTMLElement, Box>()
      const was = new Map<HTMLElement, string | undefined>()
      for (const g of api.groups) {
        const frame = frameOf(g)
        if (frame.isConnected) frames.set(g.element, boxOf(frame))
        was.set(g.element, g.activePanel?.id)
      }
      snapshot = { frames, active: was, moved: new Set() }
    }),

    api.onDidMutateLayout(() => {
      mutating = Math.max(0, mutating - 1)
      const snap = snapshot
      snapshot = null
      if (!snap) { recordActive(); return }
      const dropped = preview && performance.now() - preview.at < PREVIEW_FRESH_MS ? preview.box : null
      preview = null
      // After dockview's own follow-ups: its layout events are microtask-buffered and its overlays reposition in a
      // frame, so this frame's callbacks queue behind theirs and the first painted frame already holds the FLIP.
      queueMicrotask(() => {
        if (disposed) return
        passFrame = requestAnimationFrame(() => {
          passFrame = 0
          animate(snap, dropped)
          recordActive()
        })
      })
    }),

    // A tab the user brings to the front fades in; one focused by code (an event, a mode's layout) just appears.
    api.onDidActivePanelChange(({ panel, origin }) => {
      if (!panel) return
      const group = panel.group
      const was = active.get(group.element)
      active.set(group.element, panel.id)
      if (origin !== 'user' || mutating || was === undefined || was === panel.id || quiet()) return
      fadeIn(panel)
    }),

    // Programmatic switches are recorded without a fade, so the next user switch compares against the truth.
    api.onDidLayoutChange(() => { if (!mutating && !passFrame) recordActive() }),
  ]

  function animate(snap: Snapshot, dropped: Box | null) {
    if (quiet()) return
    // Everything is measured before anything plays: an animation applies from the moment it is created, and every
    // box read after that would read its transform.
    const glides: { frame: HTMLElement; from: Box; to: Box; opacity?: number; overlay?: { el: HTMLElement; final: Box; from: Box } }[] = []
    const fades: IDockviewPanel[] = []
    const seen = new Set<HTMLElement>()
    for (const g of api.groups) {
      const frame = frameOf(g)
      if (!frame.isConnected || seen.has(frame)) continue
      seen.add(frame)
      const to = boxOf(frame)
      if (!hasArea(to)) continue
      const old = snap.frames.get(g.element)
      const front = g.activePanel
      if (old && !boxesDiffer(old, to)) {
        // Same place; a panel dropped into it (or one revealed when another left) comes to the front.
        if (front && snap.active.get(g.element) !== front.id) fades.push(front)
        continue
      }
      // A floating window follows the pointer from its first frame (dockview reads its box to keep the grab point),
      // so it only grows in where it is, and never fades: it is half transparent while dragged (dockview's class).
      const floating = frame.classList.contains('dv-resize-container')
      const droppedHere = !floating && !!front && snap.moved.has(front.id) && !!dropped && boxesOverlap(dropped, to)
      let from: Box
      let fade = false
      if (droppedHere) { from = dropped!; fade = true }       // out of the preview it was dropped on
      else if (old && !floating) from = old                  // slid or resized to make room
      else { from = scaleBox(to, SETTLE_SCALE); fade = !floating }
      const opacity = fade ? SETTLE_OPACITY : undefined
      // The panel's content, when it lives outside the group, rides along with the frame.
      const overlay = front && front.api.isVisible ? overlayOf(front) : null
      const content = overlay ? contentBoxOf(g) : null
      glides.push({
        frame, from, to, opacity,
        overlay: overlay && content && hasArea(content) ? { el: overlay, final: content, from: mapRect(content, to, from) } : undefined,
      })
    }
    for (const p of glides) {
      glide(p.frame, p.from, p.to, p.opacity)
      if (p.overlay) glideOverlay(p.overlay.el, p.overlay.final, p.overlay.from, p.opacity)
    }
    for (const panel of fades) fadeIn(panel)
  }

  recordActive()
  return {
    dispose() {
      disposed = true
      cancelAnimationFrame(previewFrame)
      cancelAnimationFrame(passFrame)
      cancelAnimationFrame(remeasureFrame)
      finishAll()
      for (const d of disposables) d.dispose()
    },
  }
}
