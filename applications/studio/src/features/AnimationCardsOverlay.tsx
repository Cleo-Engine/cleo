import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ModelNode, Vec, isEditorOwnedName } from 'cleo'
import type { Animator } from 'cleo'
import { fitOverlayToView, viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { cn } from '@cleo/app-kit/ui/cn'
import { useCleoEngine } from './EngineContext'
import { usePlayback } from './PlaybackContext'
import { useDebugVisibility, debugCategoryApplies } from './DebugVisibilityContext'
import { overlayDimensionOf } from '../utils/sceneDimension'
import {
  CARD_WIDTH, FlipHistory, animationCardOf, cardAnchorOf, cardTitleOf, placeCards,
  type AnimationCard, type CardAnchor, type PlacedCard,
} from './animationCards'

// The eye menu's Animation cards: while the application runs (Play or Simulate) and the row's Runtime switch is on, a
// small card over each model that plays an animation, the nearest few on screen, following it. What a card says is
// animationCards.ts's. A DOM layer over the view; it takes no clicks.

/** How often the cards' text is redrawn: sampling and placing run every frame, the text need not. */
const RENDER_MS = 100
/** How often the scene is looked through for models that play: a character can be spawned at any time. */
const SCAN_MS = 1000

interface Target { id: string; node: ModelNode; animator: Animator; flips: FlipHistory }

/** Whether a node is drawn: it and every node above it shown (a first-person viewmodel hidden in third person is not). */
function drawn(node: { visible: boolean; parent: any }): boolean {
  for (let n: any = node; n; n = n.parent) if (!n.visible) return false
  return true
}

/** The models in `scene` that play an animation. */
function playingModels(scene: any): { id: string; node: ModelNode; animator: Animator }[] {
  const out: { id: string; node: ModelNode; animator: Animator }[] = []
  if (!scene) return out
  for (const node of scene.nodes) {
    if (!(node instanceof ModelNode) || !node.animator || node.markForRemoval || isEditorOwnedName(node.name)) continue
    const a = node.animator
    if (a.isPlaying || a.hasStateMachine) out.push({ id: node.id, node, animator: a })
  }
  return out
}

export default function AnimationCardsOverlay() {
  const { instance } = useCleoEngine()
  const { isPlayMode } = usePlayback()
  const { visibility } = useDebugVisibility()
  const active = isPlayMode && visibility.animation.runtime &&
    debugCategoryApplies('animation', overlayDimensionOf(instance?.scene, instance?.renderer))

  const layerRef = useRef<HTMLDivElement>(null)
  const targets = useRef(new Map<string, Target>())
  const placed = useRef(new Map<string, PlacedCard>())
  const heights = useRef(new Map<string, number>())
  const cards = useRef(new Map<string, HTMLDivElement>())
  const [shown, setShown] = useState<string[]>([])
  const [, tick] = useState(0)

  useEffect(() => {
    if (!instance || !active) { targets.current.clear(); setShown([]); return }
    const viewProj = Vec.mat4.create()
    const world = Vec.vec3.create()
    let raf = 0, lastRender = 0, lastScan = -Infinity
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const now = performance.now()
      // The play scene is rebuilt on every entry, and a script can load another: look again now and then.
      if (now - lastScan >= SCAN_MS) {
        lastScan = now
        const found = playingModels(instance.scene)
        const next = new Map<string, Target>()
        for (const m of found) {
          const had = targets.current.get(m.id)
          next.set(m.id, had && had.animator === m.animator ? had : { ...m, flips: new FlipHistory() })
        }
        targets.current = next
      }
      for (const t of targets.current.values()) t.flips.sample(t.animator.currentStateName, now)

      const layer = layerRef.current
      const camera = instance.scene?.activeCamera?.camera
      const rect = viewRectOf(instance, layer?.parentElement)
      let next: PlacedCard[] = []
      if (layer && camera && rect && rect.width > 0 && rect.height > 0) {
        fitOverlayToView(layer, layer.parentElement, rect)
        Vec.mat4.multiply(viewProj, camera.projectionMatrix, camera.viewMatrix)
        const anchors: CardAnchor[] = []
        for (const t of targets.current.values()) {
          if (!drawn(t.node)) continue
          const [x, y, z] = cardAnchorOf(t.node.getBoundingBox())
          Vec.vec3.set(world, x, y, z)
          anchors.push({ id: t.id, ...project(viewProj, world, rect.width, rect.height) })
        }
        next = placeCards(anchors, rect, heights.current)
      }
      placed.current = new Map(next.map(p => [p.id, p]))
      for (const [id, el] of cards.current) place(el, placed.current.get(id))

      if (now - lastRender >= RENDER_MS) {
        lastRender = now
        const ids = next.map(p => p.id)
        setShown(prev => prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids)
        tick(x => x + 1)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [instance, active, isPlayMode])

  // Each card's height, once it is drawn: where it goes above the head depends on it.
  useLayoutEffect(() => {
    for (const [id, el] of cards.current) heights.current.set(id, el.offsetHeight)
  })

  if (!active) return null
  const now = performance.now()
  return (
    <div ref={layerRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-20 overflow-hidden'>
      {shown.map(id => {
        const t = targets.current.get(id)
        if (!t) return null
        const card = animationCardOf(cardTitleOf(t.node), t.animator, t.flips, now)
        return (
          <div key={id} data-animation-card ref={el => { if (el) { cards.current.set(id, el); place(el, placed.current.get(id)) } else cards.current.delete(id) }}
            className='absolute left-0 top-0 select-none rounded-md border border-control bg-surface-raised/95 px-2 py-1.5 text-ui-xs text-fg shadow-lg'
            style={{ width: CARD_WIDTH }}>
            <CardBody card={card} />
          </div>
        )
      })}
    </div>
  )
}

/** A world point on the view, through `viewProj` (projection times view). */
function project(viewProj: ArrayLike<number>, p: ArrayLike<number>, width: number, height: number) {
  const m = viewProj
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  if (w <= 1e-6) return { x: 0, y: 0, distance: w, inFront: false }
  const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w
  const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w
  return { x: (x + 1) / 2 * width, y: (1 - y) / 2 * height, distance: w, inFront: true }
}

function place(el: HTMLDivElement, at: PlacedCard | undefined) {
  if (!at) { el.style.display = 'none'; return }
  el.style.display = ''
  el.style.transform = `translate(${at.left}px, ${at.top}px)`
  el.style.zIndex = String(at.z)
}

function CardBody({ card }: { card: AnimationCard }) {
  const section = 'mt-1 border-t border-control pt-1 flex flex-col gap-0.5'
  return (
    <>
      <div className='flex items-center gap-1.5'>
        <span className='min-w-0 truncate font-semibold'>{card.title}</span>
        {card.blending && <span className='ml-auto shrink-0 text-dim'>blending</span>}
      </div>
      <div className='flex items-baseline gap-1.5 tabular-nums'>
        <span className='min-w-0 truncate text-highlight'>{card.playing}</span>
        {card.clip && <span className='min-w-0 truncate text-muted'>{card.clip}</span>}
        <span className='ml-auto shrink-0 text-dim'>{card.time}</span>
      </div>

      {(card.axes.length > 0 || card.weights.length > 0) && (
        <div className={section}>
          {card.axes.length > 0 && (
            <div className='flex flex-wrap gap-x-2 text-muted tabular-nums'>
              {card.axes.map(a => <span key={a.name}>{a.name} <span className='text-fg'>{a.value.toFixed(2)}</span></span>)}
            </div>
          )}
          {card.weights.map(w => (
            <div key={w.clip} className='flex items-center gap-1.5 tabular-nums'>
              <span className={cn('w-[72px] shrink-0 truncate', w.dominant ? 'text-highlight' : 'text-muted')}>{w.clip}</span>
              <span className='h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-control'>
                <span className='block h-full rounded-full bg-primary' style={{ width: `${Math.round(w.weight * 100)}%` }} />
              </span>
              <span className='w-[32px] shrink-0 text-right'>{Math.round(w.weight * 100)}%</span>
            </div>
          ))}
        </div>
      )}

      {(card.layers.length > 0 || card.actions.length > 0) && (
        <div className={section}>
          {card.layers.map(l => (
            <div key={l.name} className='flex gap-1.5 tabular-nums'>
              <span className='min-w-0 truncate text-muted'>{l.name}</span>
              <span className='ml-auto flex min-w-0 gap-1.5'>
                {l.state && <span className='min-w-0 truncate'>{l.state}</span>}
                {l.weight < 0.99 && <span className='shrink-0 text-dim'>{Math.round(l.weight * 100)}%</span>}
              </span>
            </div>
          ))}
          {card.actions.map(a => (
            <div key={a.slot} className='flex gap-1.5'>
              <span className='min-w-0 truncate text-muted'>{a.slot}</span>
              <span className='ml-auto min-w-0 truncate'>{a.clip}</span>
            </div>
          ))}
        </div>
      )}

      {(card.reaction || card.warnings.length > 0) && (
        <div className={section}>
          {card.reaction && <div className='text-highlight'>{card.reaction}</div>}
          {card.warnings.map(w => <div key={w} className='text-warning'>{w}</div>)}
        </div>
      )}
    </>
  )
}
