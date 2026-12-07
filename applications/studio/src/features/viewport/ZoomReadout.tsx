import { useEffect, useState } from 'react'
import { CameraNode, type CleoEngine, type Scene } from 'cleo'
import { orthoPointAt, pixelZoomOf, setPixelZoom } from '@cleo/app-kit/engine/viewCamera'
import { findGridMap, type GridNodeLike } from '../../utils/grid2D'
import { mapCellAt } from '../../utils/gridCells2D'
import { view2DContext } from './view2D'
import { chordLabel } from '../keymap/studioKeymap'

// The 2D view's zoom and cursor, in a chip in the bottom-right corner: the zoom as screen pixels per art pixel (100%
// is 1:1), and the point under the cursor in world units, art pixels and (over a tilemap) its cell. A click shows the
// art 1:1, as Alt+0 does.

interface Reading {
  zoom: number
  world: [number, number] | null
  pixel: [number, number] | null
  cell: [number, number] | null
}

/** How often the chip reads the view: often enough to follow the cursor, rarely enough to cost nothing. */
const READ_MS = 100

function formatZoom(zoom: number): string {
  const pct = zoom * 100
  return `${pct >= 100 ? Math.round(pct) : pct >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%`
}

const fmt = (v: number) => (Math.abs(v) < 1000 ? v.toFixed(2) : v.toFixed(0))

function editingOrthoCamera(instance: CleoEngine | null): CameraNode | null {
  const camera = instance?.scene?.activeCamera
  return camera instanceof CameraNode && camera.isEditorOwned && camera.camera.type === 'orthographic' ? camera : null
}

export default function ZoomReadout({ instance, scene, ppu, selectedNode, enabled, raised = false }: {
  instance: CleoEngine | null
  /** The scene being edited, whose tilemap the cell is read from. */
  scene: Scene | null
  /** The scene's art pixels per unit, read each time the chip reads the view. */
  ppu: () => number
  selectedNode: string | null
  enabled: boolean
  /** Sit above a mode's toolbar along the bottom of the view (Tilemap mode's) rather than beside it. */
  raised?: boolean
}) {
  const [reading, setReading] = useState<Reading | null>(null)

  useEffect(() => {
    if (!enabled || !instance) { setReading(null); return }
    let last: string | null = null
    const read = () => {
      const camera = editingOrthoCamera(instance)
      if (!camera) { if (last !== '') { last = ''; setReading(null) } return }
      const { heightPx, cursor } = view2DContext(instance, 0)
      const art = ppu()
      const zoom = pixelZoomOf(camera.camera, heightPx, art)
      let world: [number, number] | null = null, pixel: [number, number] | null = null, cell: [number, number] | null = null
      if (cursor) {
        const p = orthoPointAt(camera, cursor)
        world = [p[0], p[1]]
        if (art > 0) pixel = [Math.floor(p[0] * art), Math.floor(p[1] * art)]
        const selected = selectedNode ? scene?.getNodeById(selectedNode) ?? null : null
        const map = scene ? findGridMap([selected as GridNodeLike | null], scene.nodes as Iterable<any>) : null
        // The cell of any grid kind (square, isometric, hexagonal), by the engine's cell maths.
        cell = map ? mapCellAt(map as any, p[0], p[1]) : null
      }
      const next: Reading = { zoom, world, pixel, cell }
      const key = JSON.stringify([formatZoom(zoom), world && world.map(fmt), pixel, cell])
      if (key !== last) { last = key; setReading(next) }
    }
    read()
    const timer = window.setInterval(read, READ_MS)
    return () => window.clearInterval(timer)
  }, [enabled, instance, scene, selectedNode, ppu])

  if (!enabled || !reading) return null
  const actual = () => {
    const camera = editingOrthoCamera(instance)
    const art = ppu()
    if (!instance || !camera || !(art > 0)) return
    setPixelZoom(camera, 1, view2DContext(instance, 0).heightPx, art, null)
  }
  const keys = chordLabel('zoomActualPixels')
  return (
    <button type='button' data-cleo-overlay onMouseDown={e => e.stopPropagation()} onClick={actual}
      title={`Zoom: screen pixels per art pixel (100% is 1:1), and the point under the cursor. Click to show the art 1:1${keys ? ` (${keys})` : ''}`}
      className={`absolute ${raised ? 'bottom-12' : 'bottom-2'} right-2 z-20 inline-flex h-6 items-center gap-2 rounded-md border border-border-subtle bg-surface-raised/80 px-2 text-ui-xs tabular-nums text-muted shadow hover:bg-surface-raised hover:text-fg`}>
      <span className='text-fg'>{formatZoom(reading.zoom)}</span>
      {reading.world && <span>{fmt(reading.world[0])}, {fmt(reading.world[1])}</span>}
      {reading.pixel && <span>px {reading.pixel[0]}, {reading.pixel[1]}</span>}
      {reading.cell && <span>cell {reading.cell[0]}, {reading.cell[1]}</span>}
    </button>
  )
}
