import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { layerLabel, singleLayerOf, type Node, type Scene } from 'cleo'
import { ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { isViewportCaptured } from '@cleo/app-kit/utils/pointerCapture'
import { gizmoHandleHovered } from '@cleo/app-kit/gizmo/gizmoHover'
import { useCleoEngine } from '../EngineContext'
import { usePlayback } from '../PlaybackContext'
import { getEditorPrefs } from '../options/editorPrefs'
import { NodeTypeGlyph, ScriptIcon, plainNodeRole } from '../sceneInspector/sceneNodeParts'
import { TemplateIcon } from '../sceneInspector/nodeIcons'
import { layerMaskSummary } from '../nodeInspector/physicsEditors/layerPickers'
import { renderLayerMaskSummary } from '../nodeInspector/renderLayerPickers'
import { renderLayersOf } from '../options/projectSettings'
import { getInstanceTool } from '../instancedModels/instanceStore'
import { changeCount } from '../../utils/copyReference'
import { pickNodeAt } from './pickNodeAt'
import { setViewportHover } from './hoverStore'
import { HOVER_STILL_PX, hoverCardOf, placeHoverCard, type HoverCard, type HoverCardContext } from './hoverCardContent'

// The scene and template viewport's hover card: the pointer resting still on a node (Options ▸ Studio ▸ Viewport ▸
// Hover cards ▸ Delay, 1 s by default) outlines it thin, as a model tab outlines the part under its pointer, and opens
// a card beside the cursor saying what it is (hoverCardContent.ts). It names what a click there would select
// (pickNodeAt.ts). Any move, button, wheel or key closes it; it never takes a click (pointer-events none).
//
// EngineViewport mounts it in the scene tab's and a template tab's Scene mode, outside Play, while the option is on.

/** The card as it is open: its content, and where the pointer rested (pixels from the viewport's top-left). */
interface OpenCard { card: HoverCard; x: number; y: number }

export default function NodeHoverCard({ viewportRef }: { viewportRef: React.RefObject<HTMLDivElement> }) {
  const engine = useCleoEngine()
  const { isPlayMode } = usePlayback()
  // Read when the pointer has rested, not when the listeners were made.
  const live = useRef({ engine, isPlayMode })
  live.current = { engine, isPlayMode }
  const [open, setOpen] = useState<OpenCard | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    let timer = 0
    // Where the pointer came to rest (client pixels), and its last move.
    let rest: { x: number; y: number } | null = null
    let last: MouseEvent | null = null
    let shown = false

    const close = () => {
      if (timer) { window.clearTimeout(timer); timer = 0 }
      if (!shown) return
      shown = false
      setOpen(null)
      setViewportHover(null)
    }

    /** The context the card is read in: the open scene or template, and the project's names. */
    const contextOf = (scene: Scene): HoverCardContext => {
      const e = live.current.engine
      const top = (e.templateRootId ? scene.getNodeById(e.templateRootId) : scene.root) ?? null
      const pick = <T extends { id: string; name: string }>(list: readonly T[] | undefined, id: string) => list?.find(a => a.id === id)?.name ?? null
      return {
        top,
        templateOf: id => {
          const t = e.templates.find(x => x.id === id)
          if (!t) return null
          const base = t.variant ? e.templates.find(x => x.id === t.variant!.baseTemplateId) : undefined
          return { name: t.name, baseName: base?.name }
        },
        changedCount: root => { try { return changeCount(root, e.assetLibs()) } catch { return 0 } },
        scriptOf: node => e.scriptAssetOf(node)?.name ?? null,
        names: {
          asset: (kind, id) => kind === 'material' ? pick(e.materials, id)
            : kind === 'texture' ? pick(e.textures, id)
            : kind === 'sound' ? pick(e.soundSamples, id)
            : kind === 'tileset' ? pick(e.tilesets, id)
            : kind === 'spriteEffect' ? pick(e.spriteEffects, id)
            : null,
          layers: (value, mask, render) => {
            if (render) return renderLayerMaskSummary(renderLayersOf(e.projectSettings), value)
            const names = e.projectSettings.collisionLayers
            if (mask) return layerMaskSummary(names, value)
            const index = singleLayerOf(value)
            return index === null ? 'Mixed' : layerLabel(names, index)
          },
        },
      }
    }

    /** The pointer has rested: open the card on what a click there would select, if anything. */
    const fire = () => {
      timer = 0
      const event = last
      const { engine: e, isPlayMode: playing } = live.current
      const instance = e.instance
      if (!event || !instance || playing || document.hidden) return
      if (e.editorMode !== 'scene' && e.editorMode !== 'template') return
      // Not over a handle, a menu or a card (the canvas alone), not while the camera has the pointer, not on a gizmo
      // handle, and not while an Instanced Model's placing tool is on.
      const target = event.target as HTMLElement | null
      if (target?.tagName !== 'CANVAS' || target.closest('[data-cleo-overlay]')) return
      if (event.buttons || isViewportCaptured() || gizmoHandleHovered() || getInstanceTool().tool !== 'none') return
      // The view the active camera draws into: the editing pane of a split viewport.
      const rect = viewRectOf(instance, viewport)
      if (!rect) return
      const x = event.clientX - rect.left, y = event.clientY - rect.top
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return
      const scene = e.inspectedScene
      let node: Node | null | undefined
      try {
        // With a placed copy (or a part of it) selected, the part under the pointer: what a click there would select.
        const selected = e.selectedNode ? scene.getNodeById(e.selectedNode) ?? null : null
        node = pickNodeAt(instance, scene, e.editorMode, x, y, rect.width, rect.height, selected)?.node
      } catch {
        return
      }
      if (!node || node === scene.root) return
      const host = viewport.getBoundingClientRect()
      shown = true
      setViewportHover(node.id)
      setOpen({ card: hoverCardOf(node, contextOf(scene)), x: event.clientX - host.left, y: event.clientY - host.top })
    }

    const onMove = (event: MouseEvent) => {
      last = event
      // A hand is never quite still: a drift of a few pixels is still resting.
      if (rest && Math.hypot(event.clientX - rest.x, event.clientY - rest.y) <= HOVER_STILL_PX) return
      rest = { x: event.clientX, y: event.clientY }
      close()
      // A drag (an orbit, a pan, a gizmo, a box) rests on nothing: the next move without a button arms it again.
      if (event.buttons) return
      timer = window.setTimeout(fire, getEditorPrefs().hoverCardDelay * 1000)
    }
    const onLeave = () => { last = null; rest = null; close() }
    // A click, the wheel, a key or the window losing focus: closed, and armed again only by the pointer moving.
    const onInterrupt = () => { rest = null; close() }
    const onVisibility = () => { if (document.hidden) onInterrupt() }

    viewport.addEventListener('mousemove', onMove)
    viewport.addEventListener('mouseleave', onLeave)
    viewport.addEventListener('mousedown', onInterrupt)
    viewport.addEventListener('wheel', onInterrupt, { passive: true })
    viewport.addEventListener('contextmenu', onInterrupt)
    window.addEventListener('keydown', onInterrupt)
    window.addEventListener('blur', onInterrupt)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      viewport.removeEventListener('mousemove', onMove)
      viewport.removeEventListener('mouseleave', onLeave)
      viewport.removeEventListener('mousedown', onInterrupt)
      viewport.removeEventListener('wheel', onInterrupt)
      viewport.removeEventListener('contextmenu', onInterrupt)
      window.removeEventListener('keydown', onInterrupt)
      window.removeEventListener('blur', onInterrupt)
      document.removeEventListener('visibilitychange', onVisibility)
      if (timer) window.clearTimeout(timer)
      setViewportHover(null)
    }
  }, [viewportRef])

  // Placed once its size is known: beside the pointer, flipped to stay inside the view.
  useLayoutEffect(() => {
    const el = cardRef.current
    const viewport = viewportRef.current
    if (!open || !el || !viewport) { setPlace(null); return }
    setPlace(placeHoverCard(open.x, open.y, el.offsetWidth, el.offsetHeight, viewport.clientWidth, viewport.clientHeight))
  }, [open, viewportRef])

  if (!open) return null
  const motion = document.documentElement.dataset.cleoMotion !== 'off'
  return (
    <div data-cleo-overlay className='pointer-events-none absolute inset-0 z-30 overflow-hidden'>
      <div ref={cardRef} data-hover-card
        className={`absolute left-0 top-0 max-w-[260px] select-none rounded-md border border-control bg-surface-raised/95 px-2 py-1.5 text-ui-xs text-fg shadow-lg ${motion ? 'transition-opacity duration-150' : ''}`}
        style={{ transform: place ? `translate(${place.left}px, ${place.top}px)` : undefined, opacity: place ? 1 : 0 }}>
        <CardBody card={open.card} />
      </div>
    </div>
  )
}

function CardBody({ card }: { card: HoverCard }) {
  const section = 'mt-1 border-t border-control/60 pt-1'
  const footer = [card.parent ? `Parent: ${card.parent}` : null,
    card.children === 0 ? 'No children' : card.children === 1 ? '1 child' : `${card.children} children`].filter(Boolean).join(' · ')
  return <>
    <div className='flex min-w-0 items-center'>
      <NodeTypeGlyph type={card.nodeType} templateId={card.template?.id} className='shrink-0'
        tint={card.nodeType === 'light' ? card.typeColor : undefined}
        role={card.nodeType === 'node' ? plainNodeRole(false, card.children) : undefined} />
      <span className='min-w-0 truncate font-semibold'>{card.name}</span>
    </div>
    <div className='truncate pl-[22px]' style={{ color: card.typeColor }}>{card.type}</div>

    {card.template && (
      <div className={section}>
        <div className='flex min-w-0 items-center gap-1.5'>
          <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${ICON_CATEGORY_TEXT.template}`}><TemplateIcon /></span>
          <span className='min-w-0 truncate'>
            <span className='text-muted'>Copy of </span>
            <span className={ICON_CATEGORY_TEXT.template}>{card.template.name}</span>
            {card.template.baseName && <span className='text-muted'>, variant of {card.template.baseName}</span>}
          </span>
        </div>
        {(card.template.changed > 0 || card.template.editableChildren) && (
          <div className='truncate pl-[22px] text-muted'>
            {[card.template.changed > 0 ? `${card.template.changed} node${card.template.changed === 1 ? '' : 's'} changed` : null,
              card.template.editableChildren ? 'Editable children' : null].filter(Boolean).join(' · ')}
          </div>
        )}
        {card.template.exposed.length > 0 && (
          <div className='mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pl-[22px] tabular-nums'>
            {card.template.exposed.map((row, i) => (
              <div key={i} className='contents'>
                <span className='truncate text-muted'>{row.label}</span>
                <span className='flex min-w-0 items-center gap-1'>
                  {row.swatch && <span className='inline-block h-2.5 w-2.5 shrink-0 rounded-sm border border-control' style={{ background: row.swatch }} />}
                  <span className='truncate'>{row.text}</span>
                </span>
              </div>
            ))}
            {card.template.moreExposed > 0 && <span className='col-span-2 text-dim'>+{card.template.moreExposed} more</span>}
          </div>
        )}
      </div>
    )}

    {card.inside && (
      <div className={`${section} flex min-w-0 items-center gap-1.5`}>
        <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${ICON_CATEGORY_TEXT.template}`}><TemplateIcon /></span>
        <span className='min-w-0 truncate text-muted'>Inside {card.inside.copy}, a copy of <span className={ICON_CATEGORY_TEXT.template}>{card.inside.template}</span></span>
      </div>
    )}

    {card.script && (
      <div className={`${section} flex min-w-0 items-center gap-1.5`}>
        <span className={`inline-flex h-4 w-4 shrink-0 items-center justify-center ${ICON_CATEGORY_TEXT.gameplay}`}><ScriptIcon /></span>
        <span className='min-w-0 truncate'>{card.script}</span>
      </div>
    )}

    <div className={`${section} truncate text-muted`}>{footer}</div>
  </>
}
