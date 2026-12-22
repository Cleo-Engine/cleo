import { useEffect, useRef, useState } from 'react'
import { Camera2DNode, CameraNode } from 'cleo'
import type { CameraPreviewView } from 'cleo'
import { fitOverlayToView, viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { ensureWgslTranslator } from '@cleo/app-kit/engine/wgslTranslator'
import { gizmoReachPixels } from '@cleo/app-kit/gizmo/gizmoMath'
import { useCleoEngine } from './EngineContext'
import { usePlayback } from './PlaybackContext'
import { useDebugVisibility, debugCategoryApplies } from './DebugVisibilityContext'
import { overlayDimensionOf } from '../utils/sceneDimension'
import { editorCameraOf } from './viewport/cameraBookmarks'
import { usePlayTarget } from './playWindow/playTarget'
import { CameraIcon } from './nodeInspector/sectionIcons'
import { CARD_EDGE, CARD_EDGE_2D, CARD_HEADER, aspectLabel, cardPictureSize, placeCameraCard, projectToView } from './cameraPreviewPlacement'

// The eye menu's Camera preview: while a camera is selected, a card beside it (in the view's corner for a Camera 2D)
// showing what it shows, drawn as the application will draw it (Renderer.setCameraPreview). The renderer draws the picture on the canvas and calls
// `place` in the same frame, which moves this card's frame to it, so the two stay together while the view moves.
// The card's picture area is a hole: the canvas shows through it. It takes no clicks.

/** The aspect Play last had in Studio's viewport (kept as the viewport's size changes during Play). */
const PLAY_ASPECT_KEY = 'cleo_play_viewport_aspect'

function readPlayAspect(): number | null {
  try {
    const v = Number(localStorage.getItem(PLAY_ASPECT_KEY))
    return v > 0 && Number.isFinite(v) ? v : null
  } catch { return null }
}

/** How long the card stays up without the renderer placing it (a frame it did not draw the card in). */
const STALE_MS = 150

export default function CameraPreviewOverlay() {
  const { instance, selectedNode, editorMode, projectSettings } = useCleoEngine()
  const { isPlayMode, isSimulating } = usePlayback()
  const { visibility } = useDebugVisibility()
  const playTarget = usePlayTarget()
  const layerRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<CameraNode | null>(null)
  const [picture, setPicture] = useState<{ width: number; height: number } | null>(null)

  const dim = overlayDimensionOf(instance?.scene, instance?.renderer)
  const switchedOn = isPlayMode ? isSimulating && visibility.cameraPreview.runtime : visibility.cameraPreview.editor
  const active = switchedOn && debugCategoryApplies('cameraPreview', dim) && (editorMode === 'scene' || editorMode === 'template')

  // Play in Studio's viewport: remember the aspect it had, which is the aspect the card shows the camera at.
  useEffect(() => {
    if (!instance || !isPlayMode || isSimulating || playTarget === 'window') return
    const canvas = instance.renderer.canvas
    const keep = () => {
      if (canvas.width > 0 && canvas.height > 0) try { localStorage.setItem(PLAY_ASPECT_KEY, String(canvas.width / canvas.height)) } catch { /* no storage */ }
    }
    keep()
    const observer = new ResizeObserver(keep)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [instance, isPlayMode, isSimulating, playTarget])

  // The selected camera: one the application draws through, not the one this view looks through.
  useEffect(() => {
    if (!instance || !active || !selectedNode) { setCamera(null); return }
    const pick = () => {
      const node = instance.scene?.getNodeById(selectedNode)
      const ok = node instanceof CameraNode && !node.isEditorOwned && editorCameraOf(instance) !== null && node !== instance.scene?.activeCamera
      setCamera(prev => (ok ? node : null) === prev ? prev : ok ? node : null)
    }
    pick()
    // The view's camera can change under it (a pane focused, a pane looking through this camera).
    const timer = setInterval(pick, 500)
    return () => clearInterval(timer)
  }, [instance, active, selectedNode, isPlayMode])

  // A camera with screen materials needs the shader translator on WebGPU, as Play's start loads it.
  useEffect(() => {
    if (camera && camera.screenMaterials.length > 0) void ensureWgslTranslator()
  }, [camera])

  // The card's picture size: the camera at Play's aspect, fitted to the view.
  useEffect(() => {
    if (!instance || !camera) { setPicture(null); return }
    const size = () => {
      const rect = viewRectOf(instance, layerRef.current?.parentElement)
      if (!rect) return
      const canvas = instance.renderer.canvas
      const aspect = playTarget === 'window'
        ? projectSettings.publish.width / projectSettings.publish.height
        : readPlayAspect() ?? (canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 16 / 9)
      const next = cardPictureSize(aspect, rect.width, rect.height)
      setPicture(prev => prev && next && prev.width === next.width && prev.height === next.height ? prev : next)
    }
    size()
    const observer = new ResizeObserver(size)
    observer.observe(instance.renderer.canvas)
    return () => observer.disconnect()
  }, [instance, camera, playTarget, projectSettings.publish.width, projectSettings.publish.height])

  // Hand the card to the renderer: it calls `place` each frame it draws it.
  useEffect(() => {
    if (!instance || !camera || !picture) return
    const renderer = instance.renderer
    let placedAt = -Infinity
    const height = picture.height + CARD_HEADER
    renderer.setCameraPreview({
      camera, width: picture.width, height: picture.height,
      place: (view: CameraPreviewView) => {
        const layer = layerRef.current, card = cardRef.current
        if (!layer || !card) return null
        const rect = viewRectOf(instance, layer.parentElement)
        if (rect) fitOverlayToView(layer, layer.parentElement, rect)
        const flat = overlayDimensionOf(instance.scene, instance.renderer) === '2D'
        // A Camera 2D stands in the middle of what it shows: beside it the card would cover the level.
        const anchor = camera instanceof Camera2DNode ? null : projectToView(view.viewProj, camera.worldPosition, view.width, view.height)
        // Clear of the camera's transform gizmo, which is drawn on it while it is selected.
        const ortho = instance.scene?.activeCamera?.camera.type === 'orthographic'
        const at = placeCameraCard(anchor, picture.width, height, view.width, view.height, gizmoReachPixels(view.height, ortho), flat ? CARD_EDGE_2D : CARD_EDGE)
        if (!at) { card.style.visibility = 'hidden'; return null }
        card.style.visibility = 'visible'
        card.style.transform = `translate(${at.left}px, ${at.top}px)`
        placedAt = performance.now()
        return { x: at.left, y: at.top + CARD_HEADER }
      },
    })
    // A frame the renderer did not draw the card in leaves the hole over the scene: hide the frame until it does.
    let raf = 0
    const watch = () => {
      raf = requestAnimationFrame(watch)
      const card = cardRef.current
      if (card && performance.now() - placedAt > STALE_MS) card.style.visibility = 'hidden'
    }
    raf = requestAnimationFrame(watch)
    return () => {
      cancelAnimationFrame(raf)
      if (renderer.cameraPreviewCamera === camera) renderer.setCameraPreview(null)
    }
  }, [instance, camera, picture])

  if (!camera || !picture) return null
  return (
    <div ref={layerRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-20 overflow-hidden'>
      <div ref={cardRef} data-camera-preview className='absolute left-0 top-0 select-none rounded-md shadow-lg'
        style={{ width: picture.width, visibility: 'hidden' }}>
        <div className='flex items-center gap-1.5 rounded-t-md border border-b-0 border-control bg-surface-raised/95 px-2 text-ui-xs text-fg'
          style={{ height: CARD_HEADER }}>
          <span className='shrink-0 text-muted [&>svg]:h-3.5 [&>svg]:w-3.5'><CameraIcon /></span>
          <span className='min-w-0 truncate font-semibold'>{camera.name}</span>
          <span className='ml-auto shrink-0 tabular-nums text-dim'
            title={playTarget === 'window' ? 'The Play window’s shape (Options ▸ Publish)' : 'The viewport’s shape when you last played'}>
            {aspectLabel(picture.width, picture.height)}
          </span>
        </div>
        {/* The picture: the renderer draws it on the canvas under this outline. */}
        <div className='rounded-b-sm outline outline-1 outline-control' style={{ width: picture.width, height: picture.height }} />
      </div>
    </div>
  )
}
